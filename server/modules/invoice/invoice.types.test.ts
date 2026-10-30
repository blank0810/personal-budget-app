import { describe, expect, it } from 'vitest';
import {
	createInvoiceSchema,
	exportInvoicesSchema,
	generateFromEntriesSchema,
	MAX_QR_DATA_URI_LENGTH,
	markAsPaidSchema,
	markAsSentSchema,
	updateInvoiceSchema,
} from './invoice.types';

const validInvoice = {
	issueDate: new Date('2026-08-01T00:00:00.000Z'),
	dueDate: new Date('2026-08-31T00:00:00.000Z'),
	lineItems: [{ description: 'Consulting', quantity: 1, unitPrice: 100 }],
};

describe('invoice party schemas', () => {
	it('accepts a company name without a contact name', () => {
		expect(
			createInvoiceSchema.safeParse({
				...validInvoice,
				companyName: 'Acme Co',
				clientName: '',
			}).success
		).toBe(true);
	});

	it('rejects both names blank on create', () => {
		const result = createInvoiceSchema.safeParse({
			...validInvoice,
			companyName: '   ',
			clientName: '',
		});

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0]).toMatchObject({
				message: 'Company name or contact name is required',
				path: ['companyName'],
			});
		}
	});

	it('allows a partial update that omits one of the name keys', () => {
		expect(
			updateInvoiceSchema.safeParse({ id: 'invoice-1', companyName: '' })
				.success
		).toBe(true);
	});

	it('rejects an update that explicitly blanks both names', () => {
		expect(
			updateInvoiceSchema.safeParse({
				id: 'invoice-1',
				companyName: '',
				clientName: ' ',
			}).success
		).toBe(false);
	});
});

describe('invoice transition schemas', () => {
	it('defaults paid receipt delivery to false', () => {
		expect(
			markAsPaidSchema.parse({
				invoiceId: 'invoice-1',
				date: new Date('2026-08-17T00:00:00.000Z'),
			})
		).toEqual({
			invoiceId: 'invoice-1',
			date: new Date('2026-08-17T00:00:00.000Z'),
			sendEmail: false,
		});
	});

	it('defaults sent invoice delivery to false', () => {
		expect(markAsSentSchema.parse({ invoiceId: 'invoice-1' })).toEqual({
			invoiceId: 'invoice-1',
			sendEmail: false,
		});
	});

	it('rejects a non-boolean sent email choice', () => {
		expect(
			markAsSentSchema.safeParse({
				invoiceId: 'invoice-1',
				sendEmail: 'yes',
			}).success
		).toBe(false);
	});
});

describe('invoice export schema', () => {
	it('applies export defaults for omitted query filters', () => {
		const result = exportInvoicesSchema.parse({
			from: '2026-08-01',
			to: '2026-08-31',
		});

		expect(result).toMatchObject({
			payment: 'ALL',
			includeDrafts: false,
			includeCancelled: true,
		});
	});

	it('parses false-like checkbox query strings as false', () => {
		const result = exportInvoicesSchema.parse({
			from: '2026-08-01',
			to: '2026-08-31',
			includeDrafts: 'false',
			includeCancelled: '0',
		});

		expect(result.includeDrafts).toBe(false);
		expect(result.includeCancelled).toBe(false);
	});

	it.each(['true', '1'])('parses %s as true', (value) => {
		const result = exportInvoicesSchema.parse({
			from: '2026-08-01',
			to: '2026-08-31',
			includeDrafts: value,
		});

		expect(result.includeDrafts).toBe(true);
	});

	it('preserves boolean values from JSON request bodies', () => {
		const result = exportInvoicesSchema.parse({
			from: '2026-08-01',
			to: '2026-08-31',
			includeDrafts: true,
			includeCancelled: false,
		});

		expect(result.includeDrafts).toBe(true);
		expect(result.includeCancelled).toBe(false);
	});

	it('rejects an end date before the start date', () => {
		const result = exportInvoicesSchema.safeParse({
			from: '2026-08-31',
			to: '2026-08-01',
		});

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0]).toMatchObject({
				message: 'End date must be on or after start date',
				path: ['to'],
			});
		}
	});
});

describe('payment QR image schema', () => {
	const withCompany = { ...validInvoice, companyName: 'Acme Co' };
	const pngUri = 'data:image/png;base64,iVBORw0KGgo=';

	it.each([
		pngUri,
		'data:image/jpeg;base64,/9j/4AAQ',
		'data:image/webp;base64,UklGRg==',
		'',
	])('accepts %s', (paymentQrImage) => {
		expect(
			createInvoiceSchema.safeParse({ ...withCompany, paymentQrImage })
				.success
		).toBe(true);
	});

	it.each([
		'data:image/svg+xml;base64,PHN2Zz4=',
		'data:image/gif;base64,R0lGODlh',
		'data:text/html;base64,PGh0bWw+',
		'https://example.com/qr.png',
		'data:image/png;base64,not base64!',
	])('rejects %s', (paymentQrImage) => {
		expect(
			createInvoiceSchema.safeParse({ ...withCompany, paymentQrImage })
				.success
		).toBe(false);
	});

	it('rejects an image over the size cap', () => {
		const paymentQrImage = `data:image/png;base64,${'A'.repeat(MAX_QR_DATA_URI_LENGTH)}`;
		const result = createInvoiceSchema.safeParse({
			...withCompany,
			paymentQrImage,
		});

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0].message).toBe(
				'QR code image is too large'
			);
		}
	});

	it('lets an update omit the QR so the stored one is kept', () => {
		const result = updateInvoiceSchema.safeParse({ id: 'invoice-1' });

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data).not.toHaveProperty('paymentQrImage');
		}
	});

	it('accepts a QR and payment link when generating from entries', () => {
		const result = generateFromEntriesSchema.safeParse({
			clientId: 'client-1',
			workEntryIds: ['entry-1'],
			issueDate: '2026-10-01',
			dueDate: '2026-10-31',
			paymentLink: 'https://pay.example.com/i/42',
			paymentQrImage: pngUri,
		});

		expect(result.success).toBe(true);
	});

	it('rejects a non-https payment link when generating from entries', () => {
		const result = generateFromEntriesSchema.safeParse({
			clientId: 'client-1',
			workEntryIds: ['entry-1'],
			issueDate: '2026-10-01',
			dueDate: '2026-10-31',
			paymentLink: 'http://pay.example.com/i/42',
		});

		expect(result.success).toBe(false);
	});
});
