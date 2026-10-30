import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';
import { InvoiceStatus } from '@prisma/client';

const mocks = vi.hoisted(() => ({
	events: [] as string[],
	invoiceFindFirst: vi.fn(),
	invoiceFindMany: vi.fn(),
	invoiceFindUnique: vi.fn(),
	invoiceCreate: vi.fn(),
	invoiceUpdate: vi.fn(),
	invoiceFindUniqueOrThrow: vi.fn(),
	lineItemFindMany: vi.fn(),
	lineItemDeleteMany: vi.fn(),
	lineItemCreateMany: vi.fn(),
	workEntryUpdateMany: vi.fn(),
	clientFindUnique: vi.fn(),
	getCurrency: vi.fn(),
	sendInvoice: vi.fn(),
	sendInvoiceReceipt: vi.fn(),
	sendInvoicePaidOwner: vi.fn(),
	renderInvoicePDF: vi.fn(),
	invoicePaymentQr: vi.fn(),
	normalizeQrUpload: vi.fn(),
	qrCodeDeleteMany: vi.fn(),
}));

vi.mock('@/lib/prisma', () => {
	const client = {
		invoice: {
			findFirst: mocks.invoiceFindFirst,
			findMany: mocks.invoiceFindMany,
			findUnique: mocks.invoiceFindUnique,
			findUniqueOrThrow: mocks.invoiceFindUniqueOrThrow,
			create: mocks.invoiceCreate,
			update: mocks.invoiceUpdate,
		},
		invoiceLineItem: {
			findMany: mocks.lineItemFindMany,
			deleteMany: mocks.lineItemDeleteMany,
			createMany: mocks.lineItemCreateMany,
		},
		invoiceQrCode: { deleteMany: mocks.qrCodeDeleteMany },
		workEntry: { updateMany: mocks.workEntryUpdateMany },
		client: { findUnique: mocks.clientFindUnique },
		// Run the callback against the same mock client so `tx.*` resolves.
		$transaction: (fn: (tx: unknown) => unknown) => fn(client),
	};
	return { default: client };
});

vi.mock('@/server/modules/user/user.service', () => ({
	UserService: { getCurrency: mocks.getCurrency },
}));

vi.mock('@/server/modules/email/email.service', () => ({
	EmailService: {
		sendInvoice: mocks.sendInvoice,
		sendInvoiceReceipt: mocks.sendInvoiceReceipt,
	},
}));

vi.mock('@/server/modules/notification/notification.service', () => ({
	NotificationService: {
		sendInvoicePaidOwner: mocks.sendInvoicePaidOwner,
	},
}));

vi.mock('./invoice.templates', () => ({
	renderInvoicePDF: mocks.renderInvoicePDF,
}));

vi.mock('@/lib/qr', () => ({
	invoicePaymentQr: mocks.invoicePaymentQr,
}));

vi.mock('./invoice.qr', () => ({
	normalizeQrUpload: mocks.normalizeQrUpload,
}));

import {
	InvoiceService,
	resolveInvoiceExportStatuses,
} from './invoice.service';

const SENT_EMAIL_WARNING =
	'Invoice was marked as sent, but the email could not be delivered. You can retry from this invoice.';
const SENT_EMAIL_MISSING_WARNING =
	'Invoice was marked as sent, but no recipient email is available. Add a contact or company email before retrying.';
const PAID_EMAIL_WARNING =
	'Invoice was marked as paid, but the receipt email could not be delivered. You can retry from this invoice.';
const PAID_EMAIL_MISSING_WARNING =
	'Invoice was marked as paid, but no recipient email is available. Add a contact or company email before retrying.';

function makeInvoice(
	status: InvoiceStatus,
	clientEmail: string | null = 'client@example.com',
	overrides: Record<string, unknown> = {}
) {
	return {
		id: 'invoice-1',
		invoiceNumber: 'INV-0001',
		status,
		companyName: null,
		companyAddress: null,
		companyTaxId: null,
		companyEmail: null,
		companyPhone: null,
		clientName: 'Demo Client',
		clientEmail,
		clientAddress: null,
		clientPhone: null,
		currency: 'USD',
		issueDate: new Date('2026-08-01T00:00:00.000Z'),
		dueDate: new Date('2026-08-31T00:00:00.000Z'),
		subtotal: 100,
		taxRate: null,
		taxAmount: 0,
		totalAmount: 100,
		notes: null,
		paidAt: null,
		paymentLink: null,
		linkedIncomeId: null,
		clientId: null,
		userId: 'user-1',
		createdAt: new Date('2026-08-01T00:00:00.000Z'),
		updatedAt: new Date('2026-08-01T00:00:00.000Z'),
		lineItems: [
			{
				id: 'line-1',
				description: 'Consulting',
				quantity: 1,
				unitPrice: 100,
				amount: 100,
				date: null,
				sortOrder: 0,
				workEntryId: null,
				invoiceId: 'invoice-1',
				createdAt: new Date('2026-08-01T00:00:00.000Z'),
				updatedAt: new Date('2026-08-01T00:00:00.000Z'),
			},
		],
		user: {
			name: 'Demo User',
			email: 'demo@example.com',
			phoneNumber: null,
			businessName: null,
			businessAddress: null,
			businessTaxId: null,
			paymentInstructions: null,
		},
		linkedIncome: null,
		...overrides,
	};
}

function makeRecordNotFoundError() {
	return Object.assign(new Error('Record to update not found'), {
		code: 'P2025',
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.events.length = 0;
	mocks.invoiceFindFirst.mockResolvedValue(null);
	mocks.invoiceFindMany.mockResolvedValue([]);
	mocks.clientFindUnique.mockResolvedValue(null);
	mocks.invoiceCreate.mockImplementation(async ({ data }) => ({
		id: 'invoice-1',
		...data,
	}));
	mocks.getCurrency.mockResolvedValue('USD');
	mocks.invoicePaymentQr.mockResolvedValue(null);
	mocks.normalizeQrUpload.mockResolvedValue(Buffer.from('normalized-png'));
	mocks.renderInvoicePDF.mockImplementation(async () => {
		mocks.events.push('render:pdf');
		return Buffer.from('invoice-pdf');
	});
	mocks.invoiceUpdate.mockImplementation(
		async ({ data }: { data: { status: InvoiceStatus; paidAt?: Date } }) => {
			await Promise.resolve();
			mocks.events.push(`update:${data.status}`);
			return { id: 'invoice-1', ...data };
		}
	);
	mocks.sendInvoice.mockImplementation(async () => {
		mocks.events.push('email:invoice');
		return { id: 'message-1' };
	});
	mocks.sendInvoiceReceipt.mockImplementation(async () => {
		mocks.events.push('email:receipt');
		return { id: 'message-2' };
	});
	mocks.sendInvoicePaidOwner.mockResolvedValue(undefined);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('InvoiceService.markAsSent', () => {
	it('records SENT without invoking email when delivery is not selected', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT)
		);

		const result = await InvoiceService.markAsSent('user-1', {
			invoiceId: 'invoice-1',
			sendEmail: false,
		});

		expect(mocks.invoiceUpdate).toHaveBeenCalledWith({
			where: {
				id: 'invoice-1',
				userId: 'user-1',
				status: InvoiceStatus.DRAFT,
			},
			data: { status: InvoiceStatus.SENT },
		});
		expect(mocks.sendInvoice).not.toHaveBeenCalled();
		expect(result.emailedTo).toBeNull();
		expect(result.emailWarning).toBeNull();
	});

	it('saves SENT before sending a selected invoice email', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT)
		);

		const result = await InvoiceService.markAsSent('user-1', {
			invoiceId: 'invoice-1',
			sendEmail: true,
		});

		expect(mocks.events).toEqual([
			'update:SENT',
			'render:pdf',
			'email:invoice',
		]);
		expect(result.emailedTo).toBe('client@example.com');
		expect(result.emailWarning).toBeNull();
	});

	it('renders a company-only invoice and emails the company address', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT, null, {
				companyName: 'Acme Co',
				companyEmail: 'billing@acme.com',
				clientName: null,
			})
		);

		const result = await InvoiceService.markAsSent('user-1', {
			invoiceId: 'invoice-1',
			sendEmail: true,
		});

		expect(mocks.renderInvoicePDF).toHaveBeenCalledWith(
			expect.objectContaining({
				companyName: 'Acme Co',
				companyEmail: 'billing@acme.com',
				clientName: null,
			}),
			'USD'
		);
		expect(mocks.sendInvoice).toHaveBeenCalledWith(
			expect.objectContaining({
				to: 'billing@acme.com',
				clientName: 'Acme Co',
			})
		);
		expect(result.emailedTo).toBe('billing@acme.com');
	});

	it('greets the point person while preserving the company PDF snapshot', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT, 'jane@acme.com', {
				companyName: 'Acme Co',
				companyEmail: 'billing@acme.com',
				clientName: 'Jane Dela Cruz',
			})
		);

		await InvoiceService.markAsSent('user-1', {
			invoiceId: 'invoice-1',
			sendEmail: true,
		});

		expect(mocks.renderInvoicePDF).toHaveBeenCalledWith(
			expect.objectContaining({
				companyName: 'Acme Co',
				clientName: 'Jane Dela Cruz',
			}),
			'USD'
		);
		expect(mocks.sendInvoice).toHaveBeenCalledWith(
			expect.objectContaining({
				to: 'jane@acme.com',
				clientName: 'Jane Dela Cruz',
			})
		);
	});

	it('keeps SENT and returns a warning when selected delivery fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT)
		);
		mocks.sendInvoice.mockImplementation(async () => {
			mocks.events.push('email:invoice');
			throw new Error('SMTP unavailable');
		});

		await expect(
			InvoiceService.markAsSent('user-1', {
				invoiceId: 'invoice-1',
				sendEmail: true,
			})
		).resolves.toMatchObject({
			emailedTo: null,
			emailWarning: SENT_EMAIL_WARNING,
		});
		expect(mocks.events).toEqual([
			'update:SENT',
			'render:pdf',
			'email:invoice',
		]);
	});

	it('keeps SENT and warns when selected delivery has no address', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT, null)
		);

		const result = await InvoiceService.markAsSent('user-1', {
			invoiceId: 'invoice-1',
			sendEmail: true,
		});

		expect(mocks.invoiceUpdate).toHaveBeenCalledOnce();
		expect(mocks.renderInvoicePDF).not.toHaveBeenCalled();
		expect(result.emailWarning).toBe(SENT_EMAIL_MISSING_WARNING);
	});

	it('does not email when the SENT database update fails', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT)
		);
		mocks.invoiceUpdate.mockRejectedValueOnce(
			new Error('Database unavailable')
		);

		await expect(
			InvoiceService.markAsSent('user-1', {
				invoiceId: 'invoice-1',
				sendEmail: true,
			})
		).rejects.toThrow('Database unavailable');
		expect(mocks.renderInvoicePDF).not.toHaveBeenCalled();
		expect(mocks.sendInvoice).not.toHaveBeenCalled();
	});

	it('allows only one concurrent SENT transition and delivery', async () => {
		let storedStatus = InvoiceStatus.DRAFT;
		mocks.invoiceFindUnique.mockImplementation(async () =>
			makeInvoice(storedStatus)
		);
		mocks.invoiceUpdate.mockImplementation(
			async ({
				where,
				data,
			}: {
				where: { status?: InvoiceStatus };
				data: { status: InvoiceStatus };
			}) => {
				if (where.status !== storedStatus) {
					throw makeRecordNotFoundError();
				}
				storedStatus = data.status;
				mocks.events.push(`update:${data.status}`);
				return { id: 'invoice-1', ...data };
			}
		);

		const results = await Promise.allSettled([
			InvoiceService.markAsSent('user-1', {
				invoiceId: 'invoice-1',
				sendEmail: true,
			}),
			InvoiceService.markAsSent('user-1', {
				invoiceId: 'invoice-1',
				sendEmail: true,
			}),
		]);

		expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
		expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1);
		expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
			reason: new Error('Only DRAFT invoices can be marked as sent'),
		});
		expect(storedStatus).toBe(InvoiceStatus.SENT);
		expect(mocks.sendInvoice).toHaveBeenCalledOnce();
	});

	it.each([
		InvoiceStatus.SENT,
		InvoiceStatus.PAID,
		InvoiceStatus.OVERDUE,
		InvoiceStatus.CANCELLED,
	])('rejects %s before updating or emailing', async (status) => {
		mocks.invoiceFindUnique.mockResolvedValue(makeInvoice(status));

		await expect(
			InvoiceService.markAsSent('user-1', {
				invoiceId: 'invoice-1',
				sendEmail: false,
			})
		).rejects.toThrow('Only DRAFT invoices can be marked as sent');
		expect(mocks.invoiceUpdate).not.toHaveBeenCalled();
		expect(mocks.sendInvoice).not.toHaveBeenCalled();
	});
});

describe('InvoiceService.create', () => {
	const createInput = {
		companyName: 'Acme Co',
		issueDate: new Date('2026-08-01T00:00:00.000Z'),
		dueDate: new Date('2026-08-31T00:00:00.000Z'),
		lineItems: [{ description: 'Consulting', quantity: 1, unitPrice: 100 }],
	};

	it('uses the selected client currency before the user default', async () => {
		mocks.clientFindUnique.mockResolvedValue({
			id: 'client-1',
			userId: 'user-1',
			currency: 'PHP',
		});

		await InvoiceService.create('user-1', {
			...createInput,
			clientId: 'client-1',
		});

		expect(mocks.clientFindUnique).toHaveBeenCalledWith({
			where: { id: 'client-1', userId: 'user-1' },
		});
		expect(mocks.invoiceCreate).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					clientId: 'client-1',
					currency: 'PHP',
				}),
			})
		);
		expect(mocks.getCurrency).not.toHaveBeenCalled();
	});

	it('rejects a selected client that does not belong to the user', async () => {
		mocks.clientFindUnique.mockResolvedValue(null);

		await expect(
			InvoiceService.create('user-1', {
				...createInput,
				clientId: 'other-users-client',
			})
		).rejects.toThrow('Client not found');

		expect(mocks.clientFindUnique).toHaveBeenCalledWith({
			where: { id: 'other-users-client', userId: 'user-1' },
		});
		expect(mocks.invoiceCreate).not.toHaveBeenCalled();
		expect(mocks.getCurrency).not.toHaveBeenCalled();
	});

	it('stores the re-encoded QR, never the uploaded bytes', async () => {
		await InvoiceService.create('user-1', {
			...createInput,
			paymentQrImage: 'data:image/png;base64,iVBORw0KGgo=',
		});

		expect(mocks.normalizeQrUpload).toHaveBeenCalledWith('data:image/png;base64,iVBORw0KGgo=');
		const data = mocks.invoiceCreate.mock.calls[0][0].data;
		expect(data.qrCode).toEqual({
			create: { image: Buffer.from('normalized-png') },
		});
		expect(data).not.toHaveProperty('paymentQrImage');
	});

	it('creates no QR row when none was uploaded', async () => {
		await InvoiceService.create('user-1', createInput);

		expect(mocks.normalizeQrUpload).not.toHaveBeenCalled();
		expect(mocks.invoiceCreate.mock.calls[0][0].data).not.toHaveProperty(
			'qrCode'
		);
	});
});

describe('InvoiceService.markAsPaid', () => {
	it('records PAID without invoking receipt email when delivery is off', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.SENT)
		);
		const paidAt = new Date('2026-08-17T00:00:00.000Z');

		const result = await InvoiceService.markAsPaid('user-1', {
			invoiceId: 'invoice-1',
			date: paidAt,
			sendEmail: false,
		});

		expect(mocks.invoiceUpdate).toHaveBeenCalledWith({
			where: {
				id: 'invoice-1',
				userId: 'user-1',
				status: {
					in: [InvoiceStatus.SENT, InvoiceStatus.OVERDUE],
				},
			},
			data: { status: InvoiceStatus.PAID, paidAt },
		});
		expect(mocks.sendInvoiceReceipt).not.toHaveBeenCalled();
		expect(result.emailedTo).toBeNull();
		expect(result.emailWarning).toBeNull();
	});

	it('saves PAID before sending a selected receipt', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.OVERDUE)
		);

		const result = await InvoiceService.markAsPaid('user-1', {
			invoiceId: 'invoice-1',
			date: new Date('2026-08-17T00:00:00.000Z'),
			sendEmail: true,
		});

		expect(mocks.events).toEqual([
			'update:PAID',
			'render:pdf',
			'email:receipt',
		]);
		expect(result.emailedTo).toBe('client@example.com');
		expect(result.emailWarning).toBeNull();
	});

	it('keeps PAID and returns a warning when receipt delivery fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.SENT)
		);
		mocks.sendInvoiceReceipt.mockImplementation(async () => {
			mocks.events.push('email:receipt');
			throw new Error('SMTP unavailable');
		});

		await expect(
			InvoiceService.markAsPaid('user-1', {
				invoiceId: 'invoice-1',
				date: new Date('2026-08-17T00:00:00.000Z'),
				sendEmail: true,
			})
		).resolves.toMatchObject({
			emailedTo: null,
			emailWarning: PAID_EMAIL_WARNING,
		});
		expect(mocks.events).toEqual([
			'update:PAID',
			'render:pdf',
			'email:receipt',
		]);
	});

	it('keeps PAID and warns when selected receipt delivery has no address', async () => {
		mocks.invoiceFindUnique.mockResolvedValue(
			makeInvoice(InvoiceStatus.SENT, null)
		);

		const result = await InvoiceService.markAsPaid('user-1', {
			invoiceId: 'invoice-1',
			date: new Date('2026-08-17T00:00:00.000Z'),
			sendEmail: true,
		});

		expect(mocks.invoiceUpdate).toHaveBeenCalledOnce();
		expect(mocks.renderInvoicePDF).not.toHaveBeenCalled();
		expect(mocks.sendInvoiceReceipt).not.toHaveBeenCalled();
		expect(result.emailWarning).toBe(PAID_EMAIL_MISSING_WARNING);
	});

	it('allows only one concurrent PAID transition and receipt delivery', async () => {
		let storedStatus = InvoiceStatus.SENT;
		let storedPaidAt: Date | null = null;
		mocks.invoiceFindUnique.mockImplementation(async () =>
			makeInvoice(storedStatus)
		);
		mocks.invoiceUpdate.mockImplementation(
			async ({
				where,
				data,
			}: {
				where: {
					status?: InvoiceStatus | { in?: InvoiceStatus[] };
				};
				data: { status: InvoiceStatus; paidAt?: Date };
			}) => {
				const allowedStatuses =
					typeof where.status === 'object'
						? where.status.in ?? []
						: [where.status];
				if (!allowedStatuses.includes(storedStatus)) {
					throw makeRecordNotFoundError();
				}
				storedStatus = data.status;
				storedPaidAt = data.paidAt ?? null;
				mocks.events.push(`update:${data.status}`);
				return { id: 'invoice-1', ...data };
			}
		);
		const firstPaidAt = new Date('2026-08-17T00:00:00.000Z');
		const secondPaidAt = new Date('2026-08-18T00:00:00.000Z');

		const results = await Promise.allSettled([
			InvoiceService.markAsPaid('user-1', {
				invoiceId: 'invoice-1',
				date: firstPaidAt,
				sendEmail: true,
			}),
			InvoiceService.markAsPaid('user-1', {
				invoiceId: 'invoice-1',
				date: secondPaidAt,
				sendEmail: true,
			}),
		]);

		expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
		expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1);
		expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
			reason: new Error(
				'Only SENT or OVERDUE invoices can be marked as paid'
			),
		});
		expect(storedStatus).toBe(InvoiceStatus.PAID);
		expect([firstPaidAt, secondPaidAt]).toContainEqual(storedPaidAt);
		expect(mocks.sendInvoiceReceipt).toHaveBeenCalledOnce();
	});

	it.each([
		InvoiceStatus.DRAFT,
		InvoiceStatus.PAID,
		InvoiceStatus.CANCELLED,
	])('rejects %s before updating or emailing', async (status) => {
		mocks.invoiceFindUnique.mockResolvedValue(makeInvoice(status));

		await expect(
			InvoiceService.markAsPaid('user-1', {
				invoiceId: 'invoice-1',
				date: new Date('2026-08-17T00:00:00.000Z'),
				sendEmail: false,
			})
		).rejects.toThrow('Only SENT or OVERDUE invoices can be marked as paid');
		expect(mocks.invoiceUpdate).not.toHaveBeenCalled();
		expect(mocks.sendInvoiceReceipt).not.toHaveBeenCalled();
	});
});

describe('InvoiceService.update — currency follows the linked client', () => {
	beforeEach(() => {
		mocks.invoiceFindUniqueOrThrow.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT, 'client@example.com', {
				clientId: 'client-1',
				currency: 'PHP',
			})
		);
		mocks.invoiceUpdate.mockResolvedValue(makeInvoice(InvoiceStatus.DRAFT));
		mocks.lineItemFindMany.mockResolvedValue([]);
	});

	it('re-resolves the currency when the invoice is pointed at another client', async () => {
		mocks.clientFindUnique.mockResolvedValue({
			id: 'client-2',
			userId: 'user-1',
			currency: 'USD',
		});

		await InvoiceService.update('user-1', {
			id: 'invoice-1',
			clientId: 'client-2',
		});

		expect(mocks.clientFindUnique).toHaveBeenCalledWith({
			where: { id: 'client-2', userId: 'user-1' },
		});
		expect(mocks.invoiceUpdate).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					clientId: 'client-2',
					currency: 'USD',
				}),
			})
		);
	});

	it('leaves the currency alone when the client is unchanged', async () => {
		await InvoiceService.update('user-1', {
			id: 'invoice-1',
			clientId: 'client-1',
			companyName: 'Acme Corporation',
		});

		expect(mocks.clientFindUnique).not.toHaveBeenCalled();
		const passed = mocks.invoiceUpdate.mock.calls[0][0].data;
		expect(passed).not.toHaveProperty('currency');
	});

	it('rejects a client that belongs to another user', async () => {
		mocks.clientFindUnique.mockResolvedValue(null);

		await expect(
			InvoiceService.update('user-1', {
				id: 'invoice-1',
				clientId: 'other-users-client',
			})
		).rejects.toThrow('Client not found');
		expect(mocks.invoiceUpdate).not.toHaveBeenCalled();
	});
});

describe('InvoiceService.update — uploaded QR code', () => {
	beforeEach(() => {
		mocks.invoiceFindUniqueOrThrow.mockResolvedValue(
			makeInvoice(InvoiceStatus.DRAFT)
		);
		mocks.invoiceUpdate.mockResolvedValue(makeInvoice(InvoiceStatus.DRAFT));
	});

	it('leaves the stored QR alone when the field is omitted', async () => {
		await InvoiceService.update('user-1', {
			id: 'invoice-1',
			notes: 'Updated',
		});

		expect(mocks.normalizeQrUpload).not.toHaveBeenCalled();
		expect(mocks.qrCodeDeleteMany).not.toHaveBeenCalled();
		expect(mocks.invoiceUpdate.mock.calls[0][0].data).not.toHaveProperty(
			'qrCode'
		);
	});

	it('replaces the QR with the re-encoded image', async () => {
		await InvoiceService.update('user-1', {
			id: 'invoice-1',
			paymentQrImage: 'data:image/png;base64,iVBORw0KGgo=',
		});

		const image = Buffer.from('normalized-png');
		expect(mocks.invoiceUpdate.mock.calls[0][0].data.qrCode).toEqual({
			upsert: { create: { image }, update: { image } },
		});
		expect(mocks.qrCodeDeleteMany).not.toHaveBeenCalled();
	});

	it('removes the QR when sent an empty string', async () => {
		await InvoiceService.update('user-1', {
			id: 'invoice-1',
			paymentQrImage: '',
		});

		expect(mocks.qrCodeDeleteMany).toHaveBeenCalledWith({
			where: { invoiceId: 'invoice-1' },
		});
		expect(mocks.invoiceUpdate.mock.calls[0][0].data).not.toHaveProperty(
			'qrCode'
		);
	});

	it('does not touch the QR of a non-draft invoice', async () => {
		mocks.invoiceFindUniqueOrThrow.mockResolvedValue(
			makeInvoice(InvoiceStatus.SENT)
		);

		await expect(
			InvoiceService.update('user-1', {
				id: 'invoice-1',
				paymentQrImage: '',
			})
		).rejects.toThrow('Only DRAFT invoices can be edited');
		expect(mocks.qrCodeDeleteMany).not.toHaveBeenCalled();
	});
});

describe('InvoiceService.getForExport', () => {
	const from = new Date('2026-05-01T00:00:00.000Z');
	const to = new Date('2026-07-31T00:00:00.000Z');
	// The service widens the end bound to the last instant of that UTC day so an
	// invoice with a time component cannot fall out of the last day of a range.
	const toEndOfDay = new Date('2026-07-31T23:59:59.999Z');

	it.each([
		{
			payment: 'ALL' as const,
			includeDrafts: false,
			includeCancelled: false,
			expected: [
				InvoiceStatus.PAID,
				InvoiceStatus.SENT,
				InvoiceStatus.OVERDUE,
			],
		},
		{
			payment: 'ALL' as const,
			includeDrafts: false,
			includeCancelled: true,
			expected: [
				InvoiceStatus.PAID,
				InvoiceStatus.SENT,
				InvoiceStatus.OVERDUE,
				InvoiceStatus.CANCELLED,
			],
		},
		{
			payment: 'ALL' as const,
			includeDrafts: true,
			includeCancelled: false,
			expected: [
				InvoiceStatus.PAID,
				InvoiceStatus.SENT,
				InvoiceStatus.OVERDUE,
				InvoiceStatus.DRAFT,
			],
		},
		{
			payment: 'ALL' as const,
			includeDrafts: true,
			includeCancelled: true,
			expected: [
				InvoiceStatus.PAID,
				InvoiceStatus.SENT,
				InvoiceStatus.OVERDUE,
				InvoiceStatus.DRAFT,
				InvoiceStatus.CANCELLED,
			],
		},
		{
			payment: 'PAID' as const,
			includeDrafts: false,
			includeCancelled: false,
			expected: [InvoiceStatus.PAID],
		},
		{
			payment: 'PAID' as const,
			includeDrafts: false,
			includeCancelled: true,
			expected: [InvoiceStatus.PAID, InvoiceStatus.CANCELLED],
		},
		{
			payment: 'PAID' as const,
			includeDrafts: true,
			includeCancelled: false,
			expected: [InvoiceStatus.PAID, InvoiceStatus.DRAFT],
		},
		{
			payment: 'PAID' as const,
			includeDrafts: true,
			includeCancelled: true,
			expected: [
				InvoiceStatus.PAID,
				InvoiceStatus.DRAFT,
				InvoiceStatus.CANCELLED,
			],
		},
		{
			payment: 'UNPAID' as const,
			includeDrafts: false,
			includeCancelled: false,
			expected: [InvoiceStatus.SENT, InvoiceStatus.OVERDUE],
		},
		{
			payment: 'UNPAID' as const,
			includeDrafts: false,
			includeCancelled: true,
			expected: [
				InvoiceStatus.SENT,
				InvoiceStatus.OVERDUE,
				InvoiceStatus.CANCELLED,
			],
		},
		{
			payment: 'UNPAID' as const,
			includeDrafts: true,
			includeCancelled: false,
			expected: [
				InvoiceStatus.SENT,
				InvoiceStatus.OVERDUE,
				InvoiceStatus.DRAFT,
			],
		},
		{
			payment: 'UNPAID' as const,
			includeDrafts: true,
			includeCancelled: true,
			expected: [
				InvoiceStatus.SENT,
				InvoiceStatus.OVERDUE,
				InvoiceStatus.DRAFT,
				InvoiceStatus.CANCELLED,
			],
		},
	])(
		'resolves $payment with drafts=$includeDrafts and cancelled=$includeCancelled',
		async ({ payment, includeDrafts, includeCancelled, expected }) => {
			await InvoiceService.getForExport('user-1', {
				from,
				to,
				payment,
				includeDrafts,
				includeCancelled,
			});

			expect(
				mocks.invoiceFindMany.mock.calls[0][0].where.status.in
			).toEqual(expected);
		}
	);

	it('applies ownership, date, client, projection, and stable ordering', async () => {
		await InvoiceService.getForExport('user-1', {
			from,
			to,
			payment: 'ALL',
			includeDrafts: false,
			includeCancelled: true,
			clientId: 'client-1',
		});

		expect(mocks.invoiceFindMany).toHaveBeenCalledWith({
			where: {
				userId: 'user-1',
				status: {
					in: [
						InvoiceStatus.PAID,
						InvoiceStatus.SENT,
						InvoiceStatus.OVERDUE,
						InvoiceStatus.CANCELLED,
					],
				},
				issueDate: { gte: from, lte: toEndOfDay },
				clientId: 'client-1',
			},
			select: {
				invoiceNumber: true,
				status: true,
				companyName: true,
				clientName: true,
				issueDate: true,
				dueDate: true,
				paidAt: true,
				currency: true,
				subtotal: true,
				taxRate: true,
				taxAmount: true,
				totalAmount: true,
			},
			orderBy: [{ issueDate: 'asc' }, { invoiceNumber: 'asc' }],
		});
	});
});

describe('InvoiceService.getForZipExport', () => {
	const from = new Date('2026-05-01T00:00:00.000Z');
	const to = new Date('2026-07-31T00:00:00.000Z');
	const toEndOfDay = new Date('2026-07-31T23:59:59.999Z');

	it.each([
		{
			payment: 'ALL' as const,
			includeDrafts: false,
			includeCancelled: false,
		},
		{
			payment: 'PAID' as const,
			includeDrafts: true,
			includeCancelled: false,
		},
		{
			payment: 'UNPAID' as const,
			includeDrafts: false,
			includeCancelled: true,
		},
	])(
		'uses the shared status resolver for $payment exports',
		async ({ payment, includeDrafts, includeCancelled }) => {
			const input = {
				from,
				to,
				payment,
				includeDrafts,
				includeCancelled,
			};

			await InvoiceService.getForZipExport('user-1', input);

			expect(
				mocks.invoiceFindMany.mock.calls[0][0].where.status.in
			).toEqual(resolveInvoiceExportStatuses(input));
		}
	);

	it('loads all invoice scalars with ordered line items and PDF user fields', async () => {
		await InvoiceService.getForZipExport('user-1', {
			from,
			to,
			payment: 'ALL',
			includeDrafts: false,
			includeCancelled: true,
			clientId: 'client-1',
		});

		const query = mocks.invoiceFindMany.mock.calls[0][0];
		expect(query).not.toHaveProperty('select');
		expect(query).toEqual({
			where: {
				userId: 'user-1',
				status: {
					in: resolveInvoiceExportStatuses({
						payment: 'ALL',
						includeDrafts: false,
						includeCancelled: true,
					}),
				},
				issueDate: { gte: from, lte: toEndOfDay },
				clientId: 'client-1',
			},
			include: {
				lineItems: {
					orderBy: { sortOrder: 'asc' },
				},
				user: {
					select: {
						name: true,
						email: true,
						phoneNumber: true,
						businessName: true,
						businessAddress: true,
						businessTaxId: true,
						paymentInstructions: true,
					},
				},
				qrCode: { select: { image: true } },
			},
			orderBy: [{ issueDate: 'asc' }, { invoiceNumber: 'asc' }],
		});
	});
});
