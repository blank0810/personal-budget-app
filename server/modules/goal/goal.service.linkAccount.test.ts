import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const mocks = vi.hoisted(() => ({
	goalFindUnique: vi.fn(),
	goalUpdate: vi.fn(),
	accountFindUnique: vi.fn(),
}));

vi.mock('@/lib/prisma', () => {
	const tx = {
		goal: { findUnique: mocks.goalFindUnique, update: mocks.goalUpdate },
		account: { findUnique: mocks.accountFindUnique },
	};
	return {
		default: {
			$transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
		},
	};
});

import { GoalService } from './goal.service';

const goal = (overrides = {}) => ({
	status: 'ACTIVE',
	goalType: 'FIXED_AMOUNT',
	isEmergencyFund: false,
	linkedAccountId: 'acc-old',
	...overrides,
});

const account = (balance: number | string, overrides = {}) => ({
	balance: new Prisma.Decimal(balance),
	isLiability: false,
	isArchived: false,
	...overrides,
});

describe('GoalService.linkAccount', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.goalFindUnique.mockResolvedValue(goal());
		mocks.accountFindUnique.mockResolvedValue(account('8000.10'));
	});

	it("takes the new account's full balance as progress", async () => {
		await GoalService.linkAccount('user-1', 'goal-1', 'acc-new');

		const { where, data } = mocks.goalUpdate.mock.calls[0][0];
		expect(where).toEqual({ id: 'goal-1', userId: 'user-1' });
		expect(data.linkedAccountId).toBe('acc-new');
		// Baseline 0 keeps later syncs (balance - baseline) on the full balance.
		expect(data.baselineAmount).toBe(0);
		expect(data.currentAmount.toString()).toBe('8000.1');
	});

	it('shows an overdrawn account as zero progress', async () => {
		mocks.accountFindUnique.mockResolvedValue(account(-50));

		await GoalService.linkAccount('user-1', 'goal-1', 'acc-new');

		expect(
			mocks.goalUpdate.mock.calls[0][0].data.currentAmount.toString()
		).toBe('0');
	});

	it('changes nothing when the account is already linked', async () => {
		await GoalService.linkAccount('user-1', 'goal-1', 'acc-old');

		expect(mocks.goalUpdate).not.toHaveBeenCalled();
	});

	it('keeps progress when a fixed-amount goal is unlinked', async () => {
		await GoalService.linkAccount('user-1', 'goal-1', null);

		expect(mocks.goalUpdate).toHaveBeenCalledWith({
			where: { id: 'goal-1', userId: 'user-1' },
			data: { linkedAccountId: null, baselineAmount: 0 },
		});
	});

	it.each([
		['months-of-coverage', { goalType: 'MONTHS_COVERAGE' }],
		['Emergency Fund', { isEmergencyFund: true }],
	])('refuses to unlink a %s goal', async (_label, overrides) => {
		mocks.goalFindUnique.mockResolvedValue(goal(overrides));

		await expect(
			GoalService.linkAccount('user-1', 'goal-1', null)
		).rejects.toThrow('This goal needs a linked account');
		expect(mocks.goalUpdate).not.toHaveBeenCalled();
	});

	it.each([
		['a missing goal', () => mocks.goalFindUnique.mockResolvedValue(null), 'Goal not found'],
		[
			'a completed goal',
			() => mocks.goalFindUnique.mockResolvedValue(goal({ status: 'COMPLETED' })),
			'Only active goals can change their linked account',
		],
		[
			"another user's account",
			() => mocks.accountFindUnique.mockResolvedValue(null),
			'Account not found',
		],
		[
			'an archived account',
			() => mocks.accountFindUnique.mockResolvedValue(account(1, { isArchived: true })),
			'Account not found',
		],
		[
			'a liability account',
			() => mocks.accountFindUnique.mockResolvedValue(account(5000, { isLiability: true })),
			'Goals cannot use the balance of a liability account',
		],
	])('rejects %s', async (_label, arrange, message) => {
		arrange();

		await expect(
			GoalService.linkAccount('user-1', 'goal-1', 'acc-new')
		).rejects.toThrow(message);
		expect(mocks.goalUpdate).not.toHaveBeenCalled();
	});
});
