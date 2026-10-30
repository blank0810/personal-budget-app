import { describe, expect, it } from 'vitest';
import { letterheadName, paymentTerms } from './invoice-document';

describe('paymentTerms', () => {
	it('counts whole days from issue to due', () => {
		expect(
			paymentTerms(
				new Date('2026-10-01T00:00:00.000Z'),
				new Date('2026-10-31T00:00:00.000Z')
			)
		).toBe('Net 30');
	});

	it('reads a same-day due date as due on receipt', () => {
		expect(
			paymentTerms('2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')
		).toBe('Due on receipt');
	});

	it('does not invent negative terms for a due date before issue', () => {
		expect(
			paymentTerms('2026-10-05T00:00:00.000Z', '2026-10-01T00:00:00.000Z')
		).toBe('Due on receipt');
	});
});

describe('letterheadName', () => {
	it('prefers the business name', () => {
		expect(
			letterheadName({ businessName: 'Acme Studio', userName: 'Demo User' })
		).toBe('Acme Studio');
	});

	it('falls back to the person, then to nothing', () => {
		expect(letterheadName({ businessName: '  ', userName: 'Demo User' })).toBe(
			'Demo User'
		);
		expect(letterheadName({ businessName: null, userName: null })).toBeNull();
	});
});
