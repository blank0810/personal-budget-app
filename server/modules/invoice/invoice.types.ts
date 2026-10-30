import { z } from 'zod';

const lineItemSchema = z.object({
	description: z.string().min(1, 'Description is required'),
	quantity: z.number().positive('Quantity must be positive').default(1),
	unitPrice: z.number().min(0, 'Unit price must be non-negative'),
});

/** Extended line item schema that preserves workEntryId and date during invoice edits */
const updateLineItemSchema = lineItemSchema.extend({
	workEntryId: z.string().nullish(),
	date: z.coerce.date().nullish(),
});

const paymentLinkSchema = z
	.string()
	.trim()
	.url()
	.startsWith('https://', 'Link must start with https://')
	.max(500)
	.optional()
	.or(z.literal(''));

/** Server-action bodies cap at 1 MB; the client downsizes well below this. */
export const MAX_QR_DATA_URI_LENGTH = 900_000;

/**
 * Uploaded pay-by-QR image as a data URI. This gates shape and size only; the
 * service sniffs the real bytes and re-encodes them. On update, omit to keep
 * the stored code and send '' to remove it.
 */
const paymentQrImageSchema = z
	.string()
	.max(MAX_QR_DATA_URI_LENGTH, 'QR code image is too large')
	.regex(
		/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/,
		'QR code must be a PNG, JPG or WebP image'
	)
	.optional()
	.or(z.literal(''));

const invoiceBaseSchema = z.object({
	companyName: z.string().max(200).optional(),
	companyAddress: z.string().optional(),
	companyTaxId: z.string().max(100).optional(),
	companyEmail: z.string().email().optional().or(z.literal('')),
	companyPhone: z.string().optional(),
	clientName: z.string().max(200).optional(),
	clientEmail: z.string().email().optional().or(z.literal('')),
	clientPhone: z.string().optional(),
	clientId: z.string().optional(),
	issueDate: z.coerce.date(),
	dueDate: z.coerce.date(),
	taxRate: z.number().min(0).max(100).optional(),
	notes: z.string().optional(),
	paymentLink: paymentLinkSchema,
	paymentQrImage: paymentQrImageSchema,
	lineItems: z.array(lineItemSchema).min(1, 'At least one line item is required'),
});

export const createInvoiceSchema = invoiceBaseSchema.refine(
	(data) => Boolean(data.companyName?.trim() || data.clientName?.trim()),
	{
		message: 'Company name or contact name is required',
		path: ['companyName'],
	}
);

export const updateInvoiceSchema = invoiceBaseSchema
	.partial()
	.extend({
		id: z.string(),
		lineItems: z.array(updateLineItemSchema).min(1).optional(),
	})
	.superRefine((data, ctx) => {
		// Only reject when both name keys are present; partial updates that omit either key must pass.
		if (
			Object.prototype.hasOwnProperty.call(data, 'companyName') &&
			Object.prototype.hasOwnProperty.call(data, 'clientName') &&
			!data.companyName?.trim() &&
			!data.clientName?.trim()
		) {
			ctx.addIssue({
				code: 'custom',
				message: 'Company name or contact name is required',
				path: ['companyName'],
			});
		}
	});

export const markAsSentSchema = z.object({
	invoiceId: z.string(),
	sendEmail: z.boolean().default(false),
});

export const markAsPaidSchema = z.object({
	invoiceId: z.string(),
	date: z.coerce.date().optional(),
	sendEmail: z.boolean().default(false),
});

export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>;
export type MarkAsSentInput = z.infer<typeof markAsSentSchema>;
export type MarkAsPaidInput = z.infer<typeof markAsPaidSchema>;

export const getInvoicesSchema = z.object({
	status: z
		.enum(['DRAFT', 'SENT', 'PAID', 'OVERDUE', 'CANCELLED'])
		.optional(),
	clientName: z.string().optional(),
	clientId: z.string().optional(),
});

export type GetInvoicesInput = z.infer<typeof getInvoicesSchema>;

// z.coerce.boolean() treats every non-empty query string, including 'false', as
// true. Normalize URL values explicitly so checkbox query params remain reliable.
const queryBooleanSchema = z.preprocess(
	(value) => value === true || value === 'true' || value === '1',
	z.boolean()
);

export const exportInvoicesSchema = z
	.object({
		from: z.coerce.date(),
		to: z.coerce.date(),
		payment: z.enum(['ALL', 'PAID', 'UNPAID']).default('ALL'),
		includeDrafts: queryBooleanSchema.default(false),
		includeCancelled: queryBooleanSchema.default(true),
		clientId: z.string().optional(),
	})
	.refine((data) => data.to >= data.from, {
		message: 'End date must be on or after start date',
		path: ['to'],
	});

export type ExportInvoicesInput = z.infer<typeof exportInvoicesSchema>;

export const generateFromEntriesSchema = z.object({
	clientId: z.string().min(1, 'Client is required'),
	workEntryIds: z.array(z.string()).min(1, 'Select at least one entry'),
	issueDate: z.coerce.date(),
	dueDate: z.coerce.date(),
	taxRate: z.number().min(0).max(100).optional(),
	notes: z.string().optional(),
	paymentLink: paymentLinkSchema,
	paymentQrImage: paymentQrImageSchema,
});

export type GenerateFromEntriesInput = z.infer<
	typeof generateFromEntriesSchema
>;

/** Summary data returned by InvoiceService.getSummary() */
export interface InvoiceSummary {
	/** Outstanding amounts (SENT + OVERDUE) keyed by currency code */
	outstanding: Record<string, number>;
	/** Paid amounts keyed by currency code */
	paid: Record<string, number>;
	/** Number of DRAFT invoices */
	draftCount: number;
	/** Number of OVERDUE invoices */
	overdueCount: number;
}
