import prisma from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import type {
	CreateGoalInput,
	UpdateGoalInput,
	AddContributionInput,
	GoalHealthMetric,
	GoalHealthSummary,
	GoalHealthStatus,
} from './goal.types';
import { NotificationService } from '@/server/modules/notification/notification.service';
import { endOfMonth, startOfMonth, subMonths } from 'date-fns';

// Exclude the current month: partial-month dilution understates the expense
// baseline and flatters the emergency fund's months of coverage.
const BASELINE_MONTHS = 3;

/**
 * Translate a goal's before/after saved amount into a milestone notification.
 * A goal with no target has no percentage, so nothing to cross.
 */
async function notifyGoalMilestone(
	userId: string,
	goal: { name: string; target: number; before: number; after: number }
): Promise<void> {
	if (goal.target <= 0) return;

	const prevPct = (goal.before / goal.target) * 100;
	const newPct = (goal.after / goal.target) * 100;

	await NotificationService.sendGoalMilestone(
		userId,
		{
			name: goal.name,
			targetAmount: goal.target,
			currentAmount: goal.after,
		},
		prevPct,
		newPct
	);
}

export const GoalService = {
	async create(userId: string, data: CreateGoalInput) {
		const goalData: Parameters<typeof prisma.goal.create>[0]['data'] = {
			name: data.name,
			targetAmount: data.targetAmount,
			deadline: data.deadline,
			icon: data.icon,
			color: data.color,
			goalType: data.goalType ?? 'FIXED_AMOUNT',
			isEmergencyFund: data.isEmergencyFund ?? false,
			thresholdLow: data.thresholdLow,
			thresholdMid: data.thresholdMid,
			thresholdHigh: data.thresholdHigh,
			userId,
		};

		// If linking to an account, capture the baseline balance. Emergency
		// Fund goals must link to an asset — the EF-contribution flow on
		// income assumes the destination is an asset (income.service.ts:126-176),
		// so allowing a liability destination would invert the sign math and
		// corrupt both the account balance and the goal's currentAmount.
		if (data.linkedAccountId) {
			const account = await prisma.account.findUnique({
				where: { id: data.linkedAccountId, userId },
				select: { balance: true, isLiability: true },
			});
			if (!account) throw new Error('Account not found');
			if (data.isEmergencyFund && account.isLiability) {
				throw new Error(
					'Emergency Fund goals cannot link to liability accounts'
				);
			}

			goalData.linkedAccountId = data.linkedAccountId;
			goalData.baselineAmount = account.balance;
			goalData.currentAmount = 0; // Progress starts at 0
		}

		return prisma.goal.create({ data: goalData });
	},

	async update(userId: string, data: UpdateGoalInput) {
		const { id, ...rest } = data;
		return prisma.goal.update({
			where: { id, userId },
			data: rest,
		});
	},

	async delete(userId: string, id: string) {
		return prisma.goal.delete({
			where: { id, userId },
		});
	},

	async archive(userId: string, id: string) {
		return prisma.goal.update({
			where: { id, userId },
			data: { status: 'ARCHIVED' },
		});
	},

	async complete(userId: string, id: string) {
		return prisma.goal.update({
			where: { id, userId },
			data: { status: 'COMPLETED' },
		});
	},

	async getAll(userId: string) {
		const goals = await prisma.goal.findMany({
			where: { userId },
			include: {
				linkedAccount: { select: { id: true, name: true, balance: true } },
				_count: { select: { contributions: true } },
			},
			orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
		});

		return goals;
	},

	async getById(userId: string, id: string) {
		const goal = await prisma.goal.findUnique({
			where: { id, userId },
			include: {
				linkedAccount: {
					select: { id: true, name: true, balance: true },
				},
				contributions: {
					orderBy: { date: 'desc' },
					take: 50,
				},
			},
		});
		if (!goal) throw new Error('Goal not found');
		return goal;
	},

	async addContribution(userId: string, data: AddContributionInput) {
		const result = await prisma.$transaction(async (tx) => {
			// Verify ownership
			const goal = await tx.goal.findUnique({
				where: { id: data.goalId, userId },
				select: {
					id: true,
					linkedAccountId: true,
					name: true,
					currentAmount: true,
					targetAmount: true,
				},
			});
			if (!goal) throw new Error('Goal not found');
			if (goal.linkedAccountId) {
				throw new Error(
					'Cannot add manual contributions to account-linked goals'
				);
			}

			// Create contribution
			await tx.goalContribution.create({
				data: {
					goalId: data.goalId,
					amount: data.amount,
					note: data.note,
					date: data.date || new Date(),
				},
			});

			// Update currentAmount
			await tx.goal.update({
				where: { id: data.goalId },
				data: {
					currentAmount: { increment: data.amount },
				},
			});

			// Percentages only — never written back, so Number() is safe. The
			// balance itself is updated with Prisma's Decimal increment above.
			return {
				name: goal.name,
				target: Number(goal.targetAmount ?? 0),
				before: Number(goal.currentAmount),
				after: new Prisma.Decimal(goal.currentAmount)
					.plus(data.amount)
					.toNumber(),
			};
		});

		// Milestone check outside the transaction, on committed values. Crossing is
		// computed from the persisted amount, so it can only fire on the transition
		// — never again for the same goal.
		notifyGoalMilestone(userId, result).catch((error) =>
			console.error('Goal milestone notification failed:', error)
		);

		// Deliberately returns nothing, as before: the milestone data is internal,
		// and leaking it would change this method's public contract.
	},

	/**
	 * Sync linked account goals: progress = currentBalance - baselineAmount
	 */
	async syncLinkedAccounts(userId: string) {
		const linkedGoals = await prisma.goal.findMany({
			where: {
				userId,
				status: 'ACTIVE',
				linkedAccountId: { not: null },
			},
			include: {
				linkedAccount: { select: { balance: true } },
			},
		});

		for (const goal of linkedGoals) {
			if (!goal.linkedAccount) continue;

			// Decimal arithmetic, not float. This previously computed
			// Number(balance) - Number(baseline) and wrote the result straight into
			// a Decimal(12,2) money column; Prisma.Decimal keeps it exact.
			const progress = goal.linkedAccount.balance.minus(goal.baselineAmount);
			const afterDecimal = progress.isNegative()
				? new Prisma.Decimal(0)
				: progress;

			await prisma.goal.update({
				where: { id: goal.id },
				data: { currentAmount: afterDecimal },
			});

			// Percentages for the crossing check are display-layer maths, so
			// Number() is fine here — nothing is written back from these.
			const after = afterDecimal.toNumber();
			const before = Number(goal.currentAmount);

			// This method runs on every /goals page load, so the crossing check
			// must be based on the persisted amount rather than on "did we just
			// sync" — otherwise a milestone would re-send on every visit.
			if (after !== before) {
				notifyGoalMilestone(userId, {
					name: goal.name,
					target: Number(goal.targetAmount ?? 0),
					before,
					after,
				}).catch((error) =>
					console.error('Goal milestone notification failed:', error)
				);
			}
		}
	},

	/**
	 * Switch a goal to another account, or unlink it with null. The goal takes the
	 * new account's full balance as progress; unlinking keeps the progress it has.
	 */
	async linkAccount(userId: string, goalId: string, accountId: string | null) {
		return prisma.$transaction(async (tx) => {
			const goal = await tx.goal.findUnique({
				where: { id: goalId, userId },
				select: {
					status: true,
					goalType: true,
					isEmergencyFund: true,
					linkedAccountId: true,
				},
			});
			if (!goal) throw new Error('Goal not found');
			if (goal.status !== 'ACTIVE') {
				throw new Error('Only active goals can change their linked account');
			}
			if (goal.linkedAccountId === accountId) return;

			if (!accountId) {
				if (goal.goalType === 'MONTHS_COVERAGE' || goal.isEmergencyFund) {
					throw new Error('This goal needs a linked account');
				}
				await tx.goal.update({
					where: { id: goalId, userId },
					data: { linkedAccountId: null, baselineAmount: 0 },
				});
				return;
			}

			const account = await tx.account.findUnique({
				where: { id: accountId, userId },
				select: { balance: true, isLiability: true, isArchived: true },
			});
			if (!account || account.isArchived) throw new Error('Account not found');
			// A liability's balance is money owed, so it would count debt as savings.
			if (account.isLiability) {
				throw new Error(
					'Goals cannot use the balance of a liability account'
				);
			}

			await tx.goal.update({
				where: { id: goalId, userId },
				data: {
					linkedAccountId: accountId,
					baselineAmount: 0,
					currentAmount: Prisma.Decimal.max(account.balance, 0),
				},
			});
		});
	},

	/**
	 * Calculate projected completion date based on average monthly contribution velocity.
	 */
	async getProjectedCompletion(
		goalId: string
	): Promise<Date | null> {
		const goal = await prisma.goal.findUnique({
			where: { id: goalId },
			select: {
				targetAmount: true,
				currentAmount: true,
				createdAt: true,
			},
		});
		if (!goal) return null;

		const current = Number(goal.currentAmount);
		const target = Number(goal.targetAmount);
		if (current >= target) return new Date(); // Already completed

		const monthsElapsed =
			(Date.now() - goal.createdAt.getTime()) / (1000 * 60 * 60 * 24 * 30);
		if (monthsElapsed < 0.5 || current <= 0) return null; // Not enough data

		const monthlyRate = current / monthsElapsed;
		const remaining = target - current;
		const monthsToGo = remaining / monthlyRate;

		const projected = new Date();
		projected.setMonth(projected.getMonth() + Math.ceil(monthsToGo));
		return projected;
	},

	/**
	 * Get goal health metrics — replaces DashboardService.getFundHealthMetrics()
	 * For MONTHS_COVERAGE goals: months coverage from linked account balance / expense baseline
	 * For FIXED_AMOUNT goals with linked account: progress = currentAmount / targetAmount
	 */
	async getGoalHealthMetrics(userId: string): Promise<GoalHealthSummary> {
		// 1. Get all active goals with linked accounts
		const goals = await prisma.goal.findMany({
			where: { userId, status: 'ACTIVE' },
			include: {
				linkedAccount: { select: { id: true, balance: true } },
			},
		});

		if (goals.length === 0) {
			return {
				goals: [],
				totalGoalBalance: 0,
				hasEmergencyFund: false,
				emergencyFundMonths: null,
				emergencyFundHealth: null,
				emergencyFundExpenseSource: null,
				monthlyExpenseBaseline: 0,
			};
		}

		// 2. Get expense baseline (hybrid: actual trailing average, fallback to budget)
		const now = new Date();
		const currentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
		const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

		// One aggregate per complete month in the window. Averaging over the
		// months that actually contain data — rather than a fixed divisor —
		// stops a user with a single month of history from having their
		// baseline divided by 3, which would treble their apparent runway.
		const monthWindows = Array.from({ length: BASELINE_MONTHS }, (_, i) => {
			const month = subMonths(now, i + 1);
			return { gte: startOfMonth(month), lte: endOfMonth(month) };
		});

		const [monthlyAggs, budgets] = await Promise.all([
			Promise.all(
				monthWindows.map((date) =>
					prisma.expense.aggregate({
						where: { userId, date },
						_sum: { amount: true },
					})
				)
			),
			prisma.budget.findMany({
				where: { userId, month: { gte: currentMonth, lt: nextMonth } },
			}),
		]);

		const monthsWithData = monthlyAggs.filter((agg) =>
			(agg._sum.amount ?? new Prisma.Decimal(0)).greaterThan(0)
		);

		const avgMonthlyExpense = monthsWithData.length
			? monthsWithData
					.reduce(
						(sum, agg) => sum.plus(agg._sum.amount ?? 0),
						new Prisma.Decimal(0)
					)
					.div(monthsWithData.length)
					.toNumber()
			: 0;
		const totalMonthlyBudget = budgets
			.reduce(
				(sum, budget) => sum.plus(budget.amount),
				new Prisma.Decimal(0)
			)
			.toNumber();

		const expenseSource: 'actual' | 'budget' | null =
			avgMonthlyExpense > 0 ? 'actual' : totalMonthlyBudget > 0 ? 'budget' : null;
		const monthlyExpenseBaseline = avgMonthlyExpense > 0 ? avgMonthlyExpense : totalMonthlyBudget;

		// 3. Calculate metrics for each goal
		const goalMetrics: GoalHealthMetric[] = goals.map((goal) => {
			const balance = goal.linkedAccount
				? Number(goal.linkedAccount.balance)
				: Number(goal.currentAmount);
			const target = Number(goal.targetAmount);
			const goalType = goal.goalType as 'FIXED_AMOUNT' | 'MONTHS_COVERAGE';

			const thresholdLow = goal.thresholdLow ?? 2;
			const thresholdMid = goal.thresholdMid ?? 4;
			const thresholdHigh = goal.thresholdHigh ?? 6;

			let progressPercent = 0;
			let monthsCoverage: number | null = null;
			let healthStatus: GoalHealthStatus;

			if (goalType === 'MONTHS_COVERAGE') {
				monthsCoverage =
					monthlyExpenseBaseline > 0
						? balance / monthlyExpenseBaseline
						: null;

				if (monthsCoverage === null) {
					progressPercent = 0;
					healthStatus = 'insufficient_data';
				} else {
					progressPercent = (monthsCoverage / thresholdHigh) * 100;

					if (monthsCoverage < thresholdLow) {
						healthStatus = 'critical';
					} else if (monthsCoverage < thresholdMid) {
						healthStatus = 'underfunded';
					} else if (monthsCoverage < thresholdHigh) {
						healthStatus = 'building';
					} else {
						healthStatus = 'funded';
					}
				}
			} else {
				progressPercent = target > 0 ? (balance / target) * 100 : 0;

				if (progressPercent < 25) {
					healthStatus = 'critical';
				} else if (progressPercent < 50) {
					healthStatus = 'underfunded';
				} else if (progressPercent < 100) {
					healthStatus = 'building';
				} else {
					healthStatus = 'funded';
				}
			}

			return {
				id: goal.id,
				name: goal.name,
				goalType,
				isEmergencyFund: goal.isEmergencyFund,
				balance,
				targetAmount: target || null,
				progressPercent: Math.min(progressPercent, 100),
				monthsCoverage,
				healthStatus,
				thresholds: { low: thresholdLow, mid: thresholdMid, high: thresholdHigh },
			};
		});

		// 4. Calculate totals
		const totalGoalBalance = goalMetrics.reduce((sum, g) => sum + g.balance, 0);

		// 5. Find Emergency Fund goal
		const emergencyFund = goalMetrics.find((g) => g.isEmergencyFund);

		return {
			goals: goalMetrics,
			totalGoalBalance,
			hasEmergencyFund: !!emergencyFund,
			emergencyFundMonths: emergencyFund?.monthsCoverage ?? null,
			emergencyFundHealth: emergencyFund?.healthStatus ?? null,
			emergencyFundExpenseSource: expenseSource,
			monthlyExpenseBaseline,
		};
	},

	/**
	 * Get the user's emergency fund goal (for income auto-contribution)
	 */
	async getEmergencyFundGoal(userId: string) {
		return prisma.goal.findFirst({
			where: {
				userId,
				isEmergencyFund: true,
				status: 'ACTIVE',
				linkedAccountId: { not: null },
			},
			include: {
				linkedAccount: { select: { id: true, name: true, balance: true } },
			},
		});
	},
};
