import prisma from '@/lib/prisma';

import {
	CreateInvoiceInput,
	UpdateInvoiceInput,
	MarkAsSentInput,
	MarkAsPaidInput,
	GetInvoicesInput,
	ExportInvoicesInput,
	GenerateFromEntriesInput,
	InvoiceSummary,
} from './invoice.types';
import { UserService } from '@/server/modules/user/user.service';
import { EmailService } from '@/server/modules/email/email.service';
import { NotificationService } from '@/server/modules/notification/notification.service';
import { renderInvoicePDF } from './invoice.templates';
import { invoicePaymentQr } from '@/lib/qr';
import { normalizeQrUpload } from './invoice.qr';
import { formatCurrency } from '@/lib/formatters';
import {
	billedPartyName,
	greetingName,
	invoiceRecipientEmail,
} from '@/lib/invoice-party';
import {
	computeInvoiceTotals,
	lineAmount,
	normalizeTaxRate,
} from '@/lib/invoice-totals';
import { InvoiceStatus, type Prisma } from '@prisma/client';
import type { ExportRow } from '@/lib/invoice-csv';

const SENT_EMAIL_WARNING =
	'Invoice was marked as sent, but the email could not be delivered. You can retry from this invoice.';
const SENT_EMAIL_MISSING_WARNING =
	'Invoice was marked as sent, but no recipient email is available. Add a contact or company email before retrying.';
const PAID_EMAIL_WARNING =
	'Invoice was marked as paid, but the receipt email could not be delivered. You can retry from this invoice.';
const PAID_EMAIL_MISSING_WARNING =
	'Invoice was marked as paid, but no recipient email is available. Add a contact or company email before retrying.';

/** The last instant of the UTC day `value` falls on. */
function endOfUtcDay(value: Date): Date {
	const end = new Date(value);
	end.setUTCHours(23, 59, 59, 999);
	return end;
}

export function resolveInvoiceExportStatuses(
	input: Pick<
		ExportInvoicesInput,
		'payment' | 'includeDrafts' | 'includeCancelled'
	>
): InvoiceStatus[] {
	const statuses: InvoiceStatus[] =
		input.payment === 'PAID'
			? [InvoiceStatus.PAID]
			: input.payment === 'UNPAID'
				? [InvoiceStatus.SENT, InvoiceStatus.OVERDUE]
				: [
						InvoiceStatus.PAID,
						InvoiceStatus.SENT,
						InvoiceStatus.OVERDUE,
					];

	if (input.includeDrafts) {
		statuses.push(InvoiceStatus.DRAFT);
	}
	if (input.includeCancelled) {
		statuses.push(InvoiceStatus.CANCELLED);
	}

	return statuses;
}

function invoiceExportWhere(
	userId: string,
	input: ExportInvoicesInput
): Prisma.InvoiceWhereInput {
	return {
		userId,
		status: { in: resolveInvoiceExportStatuses(input) },
		issueDate: {
			gte: input.from,
			// End of the `to` day, not its midnight. Every issueDate today is
			// exactly UTC midnight so `lte: input.to` happens to work, but one
			// invoice with a time component would silently drop the last day
			// of every range.
			lte: endOfUtcDay(input.to),
		},
		...(input.clientId && { clientId: input.clientId }),
	};
}

function isRecordNotFoundError(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		'code' in error &&
		error.code === 'P2025'
	);
}

type InvoiceForEmail = Prisma.InvoiceGetPayload<{
	include: {
		lineItems: true;
		user: {
			select: {
				name: true;
				email: true;
				phoneNumber: true;
				businessName: true;
				businessAddress: true;
				businessTaxId: true;
				paymentInstructions: true;
			};
		};
		qrCode: { select: { image: true } };
	};
}>;

/**
 * Render an invoice PDF and email it to the client.
 * Caller decides which `status` is stamped on the rendered PDF (DRAFT / SENT /
 * PAID / OVERDUE / CANCELLED) so the watermark matches what the client receives.
 */
async function emailInvoiceToClient(
	invoice: InvoiceForEmail,
	currency: string,
	options: {
		status: InvoiceStatus;
		paidAt: Date | null;
		variant: 'invoice' | 'receipt';
		/**
		 * Deduplication key for the send. Supplied only by the one-shot status
		 * transitions (markAsSent / markAsPaid), never by resendEmail — a resend
		 * is an explicit request to deliver again and must not be deduped away.
		 */
		dedupeKey?: string;
	}
): Promise<string> {
	const recipient = invoiceRecipientEmail(invoice);
	if (!recipient) {
		throw new Error('Cannot email invoice without a recipient email');
	}

	const paymentQr = await invoicePaymentQr(invoice);

	const pdfBuffer = await renderInvoicePDF(
		{
			id: invoice.id,
			invoiceNumber: invoice.invoiceNumber,
			status: options.status,
			variant: options.variant,
			paymentLink: invoice.paymentLink,
			paymentQr,
			userName: invoice.user?.name ?? null,
			userEmail: invoice.user?.email ?? null,
			userPhone: invoice.user?.phoneNumber ?? null,
			businessName: invoice.user?.businessName ?? null,
			businessAddress: invoice.user?.businessAddress ?? null,
			businessTaxId: invoice.user?.businessTaxId ?? null,
			paymentInstructions: invoice.user?.paymentInstructions ?? null,
			companyName: invoice.companyName,
			companyAddress: invoice.companyAddress,
			companyTaxId: invoice.companyTaxId,
			companyEmail: invoice.companyEmail,
			companyPhone: invoice.companyPhone,
			clientName: invoice.clientName,
			clientEmail: invoice.clientEmail,
			clientAddress: invoice.clientAddress,
			clientPhone: invoice.clientPhone,
			issueDate: invoice.issueDate,
			dueDate: invoice.dueDate,
			subtotal: Number(invoice.subtotal),
			taxRate: invoice.taxRate ? Number(invoice.taxRate) : null,
			taxAmount: Number(invoice.taxAmount),
			totalAmount: Number(invoice.totalAmount),
			notes: invoice.notes,
			paidAt: options.paidAt,
			lineItems: invoice.lineItems.map((li) => ({
				id: li.id,
				description: li.description,
				quantity: Number(li.quantity),
				unitPrice: Number(li.unitPrice),
				amount: Number(li.amount),
				date: li.date,
				sortOrder: li.sortOrder,
			})),
		},
		currency
	);

	const totalFormatted = formatCurrency(Number(invoice.totalAmount), {
		currency,
	});

	// Business name wins over the personal name: it is what the client
	// recognises on the invoice itself. The reply address routes client replies
	// to the freelancer instead of the app's mailbox.
	const senderName = invoice.user?.businessName ?? invoice.user?.name ?? null;

	if (options.variant === 'receipt') {
		await EmailService.sendInvoiceReceipt({
			to: recipient,
			invoiceNumber: invoice.invoiceNumber,
			fromName: senderName,
			fromEmail: invoice.user?.email ?? null,
			clientName: greetingName(invoice),
			totalFormatted,
			paidAt: options.paidAt ?? new Date(),
			pdfBuffer,
			userId: invoice.userId,
			dedupeKey: options.dedupeKey,
		});
	} else {
		await EmailService.sendInvoice({
			to: recipient,
			invoiceNumber: invoice.invoiceNumber,
			fromName: senderName,
			fromEmail: invoice.user?.email ?? null,
			clientName: greetingName(invoice),
			totalFormatted,
			dueDate: invoice.dueDate,
			notes: invoice.notes,
			pdfBuffer,
			userId: invoice.userId,
			dedupeKey: options.dedupeKey,
		});
	}

	return recipient;
}

/**
 * Revert linked work entries back to UNBILLED when an invoice is cancelled or deleted.
 * Also nulls out workEntryId on the line items to release the unique constraint,
 * allowing those work entries to be linked to a future invoice.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function revertLinkedEntries(tx: any, invoiceId: string) {
	const linkedLineItems = await tx.invoiceLineItem.findMany({
		where: { invoiceId, workEntryId: { not: null } },
		select: { workEntryId: true },
	});

	const workEntryIds = linkedLineItems
		.map((li: { workEntryId: string | null }) => li.workEntryId)
		.filter(Boolean);

	if (workEntryIds.length > 0) {
		await tx.workEntry.updateMany({
			where: { id: { in: workEntryIds } },
			data: { status: 'UNBILLED' },
		});

		// Release the unique constraint on workEntryId so entries can be re-invoiced
		await tx.invoiceLineItem.updateMany({
			where: { invoiceId, workEntryId: { not: null } },
			data: { workEntryId: null },
		});
	}
}

export const InvoiceService = {
	/**
	 * Get the next sequential invoice number for a user (INV-0001, INV-0002, etc.)
	 */
	async getNextInvoiceNumber(userId: string): Promise<string> {
		const lastInvoice = await prisma.invoice.findFirst({
			where: { userId },
			orderBy: { invoiceNumber: 'desc' },
			select: { invoiceNumber: true },
		});

		if (!lastInvoice) {
			return 'INV-0001';
		}

		const lastNumber = parseInt(
			lastInvoice.invoiceNumber.replace('INV-', ''),
			10
		);
		const nextNumber = (lastNumber + 1).toString().padStart(4, '0');
		return `INV-${nextNumber}`;
	},

	/**
	 * Create a new invoice with line items.
	 * Accepts an optional currency; defaults to the user's currency.
	 */
	async create(userId: string, data: CreateInvoiceInput & { currency?: string }) {
		const invoiceNumber = await this.getNextInvoiceNumber(userId);

		const selectedClient = data.clientId
			? await prisma.client.findUnique({
					where: { id: data.clientId, userId },
				})
			: null;

		if (data.clientId && !selectedClient) {
			throw new Error('Client not found');
		}

		// Resolve currency: explicit param > selected client > user default
		const currency =
			data.currency ||
			selectedClient?.currency ||
			(await UserService.getCurrency(userId));

		// Compute line item amounts and totals
		const lineItems = data.lineItems.map((item, index) => ({
			description: item.description,
			quantity: item.quantity,
			unitPrice: item.unitPrice,
			amount: lineAmount(item.quantity, item.unitPrice),
			sortOrder: index,
		}));
		const normalizedTaxRate = normalizeTaxRate(data.taxRate ?? 0);

		const { subtotal, taxAmount, totalAmount } = computeInvoiceTotals(
			lineItems,
			normalizedTaxRate
		);
		const qrImage = data.paymentQrImage
			? await normalizeQrUpload(data.paymentQrImage)
			: null;

		return await prisma.invoice.create({
			data: {
				invoiceNumber,
				companyName: data.companyName || null,
				companyAddress: data.companyAddress || null,
				companyTaxId: data.companyTaxId || null,
				companyEmail: data.companyEmail || null,
				companyPhone: data.companyPhone || null,
				clientName: data.clientName || null,
				clientEmail: data.clientEmail || null,
				clientPhone: data.clientPhone,
				clientId: data.clientId || null,
				currency,
				issueDate: data.issueDate,
				dueDate: data.dueDate,
				subtotal,
				taxRate: data.taxRate === undefined ? null : normalizedTaxRate,
				taxAmount,
				totalAmount,
				notes: data.notes,
				paymentLink: data.paymentLink || null,
				userId,
				lineItems: {
					create: lineItems,
				},
				...(qrImage && { qrCode: { create: { image: qrImage } } }),
			},
			include: {
				lineItems: {
					orderBy: { sortOrder: 'asc' },
				},
			},
		});
	},

	/**
	 * Create an invoice from existing work entries.
	 * Marks entries as BILLED and links them via line items.
	 * Uses the client's billing currency for the invoice.
	 */
	async createFromWorkEntries(userId: string, data: GenerateFromEntriesInput) {
		// Generate invoice number before transaction — a gap in numbering is acceptable
		const invoiceNumber = await this.getNextInvoiceNumber(userId);
		// Re-encode before the transaction so image work never holds it open.
		const qrImage = data.paymentQrImage
			? await normalizeQrUpload(data.paymentQrImage)
			: null;

		return prisma.$transaction(
			async (tx) => {
				// 1. Fetch and validate client
				const client = await tx.client.findUniqueOrThrow({
					where: { id: data.clientId, userId },
				});

				// 2. Fetch and validate all work entries
				const entries = await tx.workEntry.findMany({
					where: {
						id: { in: data.workEntryIds },
						userId,
						clientId: data.clientId,
						status: 'UNBILLED',
					},
				});

				if (entries.length !== data.workEntryIds.length) {
					throw new Error(
						'Some entries are not available for invoicing (already billed, wrong client, or not found)'
					);
				}

				// 3. Clear any stale workEntryId references from old cancelled/deleted invoices
				//    This handles data created before the cancel-fix was deployed
				await tx.invoiceLineItem.updateMany({
					where: {
						workEntryId: { in: data.workEntryIds },
						invoice: {
							status: { in: [InvoiceStatus.CANCELLED] },
						},
					},
					data: { workEntryId: null },
				});

				// 4. Build line items from entries
				const lineItems = entries.map((entry, index) => ({
					description: entry.description,
					quantity: Number(entry.quantity),
					unitPrice: Number(entry.unitPrice),
					amount: lineAmount(
						Number(entry.quantity),
						Number(entry.unitPrice)
					),
					date: entry.date,
					sortOrder: index,
				}));
				const normalizedTaxRate = normalizeTaxRate(data.taxRate ?? 0);

				const { subtotal, taxAmount, totalAmount } =
					computeInvoiceTotals(lineItems, normalizedTaxRate);

				// 5. Create invoice with line items, linking workEntryId on each
				//    Use the client's billing currency
				const invoice = await tx.invoice.create({
					data: {
						invoiceNumber,
						userId,
						clientId: data.clientId,
						companyName: client.name,
						companyAddress: client.address,
						companyTaxId: client.taxId,
						companyEmail: client.email,
						companyPhone: client.phone,
						clientName: client.contactName,
						clientEmail: client.contactEmail,
						clientPhone: client.contactPhone,
						currency: client.currency,
						issueDate: data.issueDate,
						dueDate: data.dueDate,
						taxRate:
							data.taxRate === undefined ? null : normalizedTaxRate,
						notes: data.notes || null,
						paymentLink: data.paymentLink || null,
						subtotal,
						taxAmount,
						totalAmount,
						lineItems: {
							create: lineItems.map((item, idx) => ({
								...item,
								workEntryId: entries[idx].id,
							})),
						},
						...(qrImage && {
							qrCode: { create: { image: qrImage } },
						}),
					},
					include: {
						lineItems: { orderBy: { sortOrder: 'asc' } },
					},
				});

				// 6. Flip entries to BILLED and set audit trail
				await tx.workEntry.updateMany({
					where: { id: { in: data.workEntryIds } },
					data: {
						status: 'BILLED',
						lastInvoiceId: invoice.id,
						lastInvoiceNumber: invoice.invoiceNumber,
					},
				});

				return invoice;
			},
			{ timeout: 30000 }
		);
	},

	/**
	 * Update a DRAFT invoice — deletes old line items and recreates them
	 */
	async update(userId: string, data: UpdateInvoiceInput) {
		const { id, ...updateData } = data;
		// Re-encode before the transaction so image work never holds it open.
		const nextQrImage = updateData.paymentQrImage
			? await normalizeQrUpload(updateData.paymentQrImage)
			: null;

		return await prisma.$transaction(async (tx) => {
			const invoice = await tx.invoice.findUniqueOrThrow({
				where: { id, userId },
			});

			if (invoice.status !== InvoiceStatus.DRAFT) {
				throw new Error('Only DRAFT invoices can be edited');
			}
			const normalizedTaxRate = normalizeTaxRate(
				updateData.taxRate ?? invoice.taxRate?.toNumber() ?? 0
			);

			// Re-resolve the currency when the invoice is pointed at a different
			// client. Without this, switching a draft from a PHP client to a USD
			// one leaves the stored currency on PHP while the form shows USD.
			let nextCurrency: string | undefined;
			if (
				updateData.clientId !== undefined &&
				(updateData.clientId || null) !== invoice.clientId
			) {
				if (updateData.clientId) {
					const nextClient = await tx.client.findUnique({
						where: { id: updateData.clientId, userId },
					});
					if (!nextClient) {
						throw new Error('Client not found');
					}
					nextCurrency = nextClient.currency;
				}
			}

			// Compute new line items and totals if line items are provided
			let lineItemsData:
				| {
						description: string;
						quantity: number;
						unitPrice: number;
						amount: number;
						sortOrder: number;
				  }[]
				| undefined;
			let subtotal: number | undefined;
			let taxAmount: number | undefined;
			let totalAmount: number | undefined;

			if (updateData.lineItems) {
				const updatedLineItems = updateData.lineItems;
				lineItemsData = updatedLineItems.map((item, index) => ({
					description: item.description,
					quantity: item.quantity,
					unitPrice: item.unitPrice,
					amount: lineAmount(item.quantity, item.unitPrice),
					sortOrder: index,
				}));

				const totals = computeInvoiceTotals(lineItemsData, normalizedTaxRate);
				subtotal = totals.subtotal;
				taxAmount = totals.taxAmount;
				totalAmount = totals.totalAmount;

				// --- Revert removed work entries to UNBILLED ---
				// 1. Get old line items with linked work entries
				const oldLinkedItems = await tx.invoiceLineItem.findMany({
					where: { invoiceId: id, workEntryId: { not: null } },
					select: { workEntryId: true },
				});
				const oldWorkEntryIds = new Set(
					oldLinkedItems.map(
						(i: { workEntryId: string | null }) => i.workEntryId!
					)
				);

				// 2. Get new line items' workEntryIds (from the incoming data)
				const newWorkEntryIds = new Set(
					updatedLineItems
						.filter((i) => i.workEntryId)
						.map((i) => i.workEntryId!)
				);

				// 3. Find removed entries (in old but not in new)
				const removedWorkEntryIds = [...oldWorkEntryIds].filter(
					(wId) => !newWorkEntryIds.has(wId)
				);

				// 4. Revert removed entries to UNBILLED
				if (removedWorkEntryIds.length > 0) {
					await tx.workEntry.updateMany({
						where: { id: { in: removedWorkEntryIds } },
						data: { status: 'UNBILLED' },
					});
				}

				// Delete old line items
				await tx.invoiceLineItem.deleteMany({
					where: { invoiceId: id },
				});

				// Create new line items (preserving workEntryId and date links)
				await tx.invoiceLineItem.createMany({
					data: lineItemsData.map((item, index) => ({
						...item,
						invoiceId: id,
						...(updatedLineItems[index].workEntryId
							? { workEntryId: updatedLineItems[index].workEntryId }
							: {}),
						...(updatedLineItems[index].date
							? { date: updatedLineItems[index].date }
							: {}),
					})),
				});
			} else if (updateData.taxRate !== undefined) {
				// Tax rate changed but no new line items — recompute totals
				const totals = computeInvoiceTotals(
					[{ amount: invoice.subtotal.toNumber() }],
					normalizedTaxRate
				);
				subtotal = totals.subtotal;
				taxAmount = totals.taxAmount;
				totalAmount = totals.totalAmount;
			}

			// '' removes the uploaded QR; ownership was checked above.
			if (updateData.paymentQrImage === '') {
				await tx.invoiceQrCode.deleteMany({ where: { invoiceId: id } });
			}

			return await tx.invoice.update({
				where: { id, userId },
				data: {
					...(updateData.companyName !== undefined && {
						companyName: updateData.companyName || null,
					}),
					...(updateData.companyAddress !== undefined && {
						companyAddress: updateData.companyAddress || null,
					}),
					...(updateData.companyTaxId !== undefined && {
						companyTaxId: updateData.companyTaxId || null,
					}),
					...(updateData.companyEmail !== undefined && {
						companyEmail: updateData.companyEmail || null,
					}),
					...(updateData.companyPhone !== undefined && {
						companyPhone: updateData.companyPhone || null,
					}),
					...(updateData.clientName !== undefined && {
						clientName: updateData.clientName || null,
					}),
					...(updateData.clientEmail !== undefined && {
						clientEmail: updateData.clientEmail || null,
					}),
					...(updateData.clientPhone !== undefined && {
						clientPhone: updateData.clientPhone,
					}),
					...(updateData.clientId !== undefined && {
						clientId: updateData.clientId || null,
					}),
					...(nextCurrency && { currency: nextCurrency }),
					...(updateData.issueDate && {
						issueDate: updateData.issueDate,
					}),
					...(updateData.dueDate && { dueDate: updateData.dueDate }),
					...(updateData.taxRate !== undefined && {
						taxRate: normalizedTaxRate,
					}),
					...(updateData.notes !== undefined && {
						notes: updateData.notes,
					}),
					...(updateData.paymentLink !== undefined && {
						paymentLink: updateData.paymentLink || null,
					}),
					...(nextQrImage && {
						qrCode: {
							upsert: {
								create: { image: nextQrImage },
								update: { image: nextQrImage },
							},
						},
					}),
					...(subtotal !== undefined && { subtotal }),
					...(taxAmount !== undefined && { taxAmount }),
					...(totalAmount !== undefined && { totalAmount }),
				},
				include: {
					lineItems: {
						orderBy: { sortOrder: 'asc' },
					},
				},
			});
		});
	},

	/**
	 * Transition a DRAFT invoice to SENT, then optionally email its PDF.
	 * Delivery failure never rolls back the successful status transition.
	 */
	async markAsSent(userId: string, data: MarkAsSentInput) {
		const invoice = await prisma.invoice.findUnique({
			where: { id: data.invoiceId, userId },
			include: {
				lineItems: { orderBy: { sortOrder: 'asc' } },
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
		});

		if (!invoice) {
			throw new Error('Invoice not found');
		}

		if (invoice.status !== InvoiceStatus.DRAFT) {
			throw new Error('Only DRAFT invoices can be marked as sent');
		}

		const updated = await prisma.invoice
			.update({
				where: {
					id: data.invoiceId,
					userId,
					status: InvoiceStatus.DRAFT,
				},
				data: { status: InvoiceStatus.SENT },
			})
			.catch((error: unknown) => {
				if (isRecordNotFoundError(error)) {
					throw new Error('Only DRAFT invoices can be marked as sent');
				}
				throw error;
			});

		let emailedTo: string | null = null;
		let emailWarning: string | null = null;

		if (data.sendEmail) {
			if (!invoiceRecipientEmail(invoice)) {
				emailWarning = SENT_EMAIL_MISSING_WARNING;
			} else {
				try {
					const currency =
						invoice.currency || (await UserService.getCurrency(userId));
					emailedTo = await emailInvoiceToClient(invoice, currency, {
						status: InvoiceStatus.SENT,
						paidAt: null,
						variant: 'invoice',
						dedupeKey: `invoice:${invoice.id}:sent`,
					});
				} catch (error) {
					console.error(
						'Invoice marked as sent, but email delivery failed:',
						error
					);
					emailWarning = SENT_EMAIL_WARNING;
				}
			}
		}

		return { invoice: updated, emailedTo, emailWarning };
	},

	/**
	 * Transition a SENT or OVERDUE invoice to PAID, then optionally email its receipt.
	 * Delivery failure never rolls back the successful status transition.
	 */
	async markAsPaid(userId: string, data: MarkAsPaidInput) {
		const invoice = await prisma.invoice.findUnique({
			where: { id: data.invoiceId, userId },
			include: {
				lineItems: { orderBy: { sortOrder: 'asc' } },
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
				linkedIncome: {
					include: { account: { select: { name: true } } },
				},
			},
		});

		if (!invoice) {
			throw new Error('Invoice not found');
		}

		if (
			invoice.status !== InvoiceStatus.SENT &&
			invoice.status !== InvoiceStatus.OVERDUE
		) {
			throw new Error('Only SENT or OVERDUE invoices can be marked as paid');
		}

		const paidAt = data.date ?? new Date();
		const updated = await prisma.invoice
			.update({
				where: {
					id: data.invoiceId,
					userId,
					status: {
						in: [InvoiceStatus.SENT, InvoiceStatus.OVERDUE],
					},
				},
				data: { status: InvoiceStatus.PAID, paidAt },
			})
			.catch((error: unknown) => {
				if (isRecordNotFoundError(error)) {
					throw new Error(
						'Only SENT or OVERDUE invoices can be marked as paid'
					);
				}
				throw error;
			});

		// Owner-facing confirmation, independent of whether the client is emailed.
		// Fire-and-forget: a notification must never fail a recorded payment.
		NotificationService.sendInvoicePaidOwner(userId, {
			invoiceNumber: invoice.invoiceNumber,
			clientName: billedPartyName(invoice),
			amount: Number(invoice.totalAmount),
			paidAt,
		}).catch((error) =>
			console.error('Invoice paid confirmation failed:', error)
		);

		let emailedTo: string | null = null;
		let emailWarning: string | null = null;

		if (data.sendEmail) {
			if (!invoiceRecipientEmail(invoice)) {
				emailWarning = PAID_EMAIL_MISSING_WARNING;
			} else {
				try {
					const currency =
						invoice.currency || (await UserService.getCurrency(userId));
					emailedTo = await emailInvoiceToClient(
						{ ...invoice, paidAt },
						currency,
						{
							status: InvoiceStatus.PAID,
							paidAt,
							variant: 'receipt',
							dedupeKey: `invoice:${invoice.id}:paid`,
						}
					);
				} catch (error) {
					console.error(
						'Invoice marked as paid, but receipt delivery failed:',
						error
					);
					emailWarning = PAID_EMAIL_WARNING;
				}
			}
		}

		return { invoice: updated, emailedTo, emailWarning };
	},

	/**
	 * Resend the invoice email to the client without changing status.
	 * Renders the PDF with the invoice's current status stamp:
	 * - SENT / OVERDUE → standard invoice email
	 * - PAID → PAID receipt email (uses stored paidAt)
	 *
	 * Disallowed for DRAFT (use markAsSent) and CANCELLED.
	 */
	async resendEmail(userId: string, invoiceId: string): Promise<string> {
		const invoice = await prisma.invoice.findUnique({
			where: { id: invoiceId, userId },
			include: {
				lineItems: { orderBy: { sortOrder: 'asc' } },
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
		});

		if (!invoice) {
			throw new Error('Invoice not found');
		}

		if (!invoiceRecipientEmail(invoice)) {
			throw new Error('No client email on file for this invoice');
		}

		if (
			invoice.status !== InvoiceStatus.SENT &&
			invoice.status !== InvoiceStatus.OVERDUE &&
			invoice.status !== InvoiceStatus.PAID
		) {
			throw new Error(
				'Only SENT, OVERDUE, or PAID invoices can be resent'
			);
		}

		const currency =
			invoice.currency || (await UserService.getCurrency(userId));

		return await emailInvoiceToClient(invoice, currency, {
			status: invoice.status,
			paidAt: invoice.paidAt,
			variant: invoice.status === InvoiceStatus.PAID ? 'receipt' : 'invoice',
		});
	},

	/**
	 * Cancel an invoice (DRAFT, SENT, or OVERDUE).
	 * Reverts any linked work entries back to UNBILLED and unlinks them
	 * from the cancelled invoice's line items.
	 */
	async cancel(userId: string, invoiceId: string) {
		const invoice = await prisma.invoice.findUniqueOrThrow({
			where: { id: invoiceId, userId },
		});

		if (
			invoice.status !== InvoiceStatus.DRAFT &&
			invoice.status !== InvoiceStatus.SENT &&
			invoice.status !== InvoiceStatus.OVERDUE
		) {
			throw new Error('Only DRAFT, SENT, or OVERDUE invoices can be cancelled');
		}

		return await prisma.$transaction(async (tx) => {
			await revertLinkedEntries(tx, invoiceId);

			return await tx.invoice.update({
				where: { id: invoiceId, userId },
				data: { status: InvoiceStatus.CANCELLED },
			});
		});
	},

	/**
	 * Delete a DRAFT invoice.
	 * Reverts any linked work entries back to UNBILLED before deletion.
	 */
	async delete(userId: string, invoiceId: string) {
		const invoice = await prisma.invoice.findUniqueOrThrow({
			where: { id: invoiceId, userId },
		});

		if (invoice.status !== InvoiceStatus.DRAFT) {
			throw new Error('Only DRAFT invoices can be deleted');
		}

		return await prisma.$transaction(async (tx) => {
			await revertLinkedEntries(tx, invoiceId);

			return await tx.invoice.delete({
				where: { id: invoiceId, userId },
			});
		});
	},

	/**
	 * Get the narrow invoice projection shared by downloadable exports.
	 */
	async getForExport(
		userId: string,
		input: ExportInvoicesInput
	): Promise<ExportRow[]> {
		return await prisma.invoice.findMany({
			where: invoiceExportWhere(userId, input),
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
	},

	/**
	 * Get the complete invoice snapshots needed for background PDF exports.
	 */
	async getForZipExport(userId: string, input: ExportInvoicesInput) {
		return await prisma.invoice.findMany({
			where: invoiceExportWhere(userId, input),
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
	},

	/**
	 * Get all invoices for a user with optional filters
	 */
	async getAll(userId: string, filters?: GetInvoicesInput) {
		return await prisma.invoice.findMany({
			where: {
				userId,
				...(filters?.status && { status: filters.status }),
				...(filters?.clientName && {
					OR: [
						{
							clientName: {
								contains: filters.clientName,
								mode: 'insensitive' as const,
							},
						},
						{
							companyName: {
								contains: filters.clientName,
								mode: 'insensitive' as const,
							},
						},
					],
				}),
				...(filters?.clientId && { clientId: filters.clientId }),
			},
			include: {
				_count: {
					select: { lineItems: true },
				},
			},
			orderBy: { createdAt: 'desc' },
		});
	},

	/**
	 * Get a single invoice by ID with full details
	 */
	async getById(userId: string, invoiceId: string) {
		return await prisma.invoice.findUnique({
			where: { id: invoiceId, userId },
			include: {
				lineItems: {
					orderBy: { sortOrder: 'asc' },
				},
				linkedIncome: {
					include: {
						account: {
							select: { name: true },
						},
					},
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
		});
	},

	/**
	 * Bulk update SENT invoices past due date to OVERDUE
	 */
	async processOverdue(): Promise<{ processed: number }> {
		// Select before updating so the owners can be told which invoices lapsed.
		// The previous version was a bare updateMany, which flipped the status and
		// notified nobody — the detection existed, the email never did.
		const becomingOverdue = await prisma.invoice.findMany({
			where: {
				status: InvoiceStatus.SENT,
				dueDate: { lt: new Date() },
			},
			select: {
				id: true,
				userId: true,
				invoiceNumber: true,
				companyName: true,
				clientName: true,
				totalAmount: true,
				dueDate: true,
			},
		});

		if (becomingOverdue.length === 0) return { processed: 0 };

		const candidateIds = becomingOverdue.map((i) => i.id);

		// The status guard MUST be repeated here. Narrowing to `id IN (...)` alone
		// would flip an invoice the user paid between the select and this update
		// straight back to OVERDUE.
		const result = await prisma.invoice.updateMany({
			where: { id: { in: candidateIds }, status: InvoiceStatus.SENT },
			data: { status: InvoiceStatus.OVERDUE },
		});

		// Re-read so the digest describes what actually lapsed. Without this, an
		// invoice paid mid-run would be correctly skipped above but still emailed
		// about — telling the freelancer a paid invoice is overdue.
		const flippedIds = new Set(
			(
				await prisma.invoice.findMany({
					where: { id: { in: candidateIds }, status: InvoiceStatus.OVERDUE },
					select: { id: true },
				})
			).map((i) => i.id)
		);

		// One digest per owner rather than one email per invoice: a freelancer with
		// eight late clients wants a list, not eight emails. Fire-and-forget —
		// notification failure must never fail the status transition.
		const byUser = new Map<string, typeof becomingOverdue>();
		for (const invoice of becomingOverdue) {
			if (!flippedIds.has(invoice.id)) continue;
			const bucket = byUser.get(invoice.userId) ?? [];
			bucket.push(invoice);
			byUser.set(invoice.userId, bucket);
		}

		for (const [userId, invoices] of byUser) {
			NotificationService.sendInvoiceOverdueDigest(
				userId,
				invoices.map((i) => ({
					invoiceNumber: i.invoiceNumber,
					clientName: billedPartyName(i),
					amount: Number(i.totalAmount),
					dueDate: i.dueDate,
				}))
			).catch((error) =>
				console.error('Overdue invoice digest failed:', error)
			);
		}

		return { processed: result.count };
	},

	/**
	 * Get summary counts and amounts by status for dashboard cards.
	 * Groups by status AND currency so totals are never mixed across currencies.
	 */
	async getSummary(userId: string): Promise<InvoiceSummary> {
		const rows = await prisma.invoice.groupBy({
			by: ['status', 'currency'],
			where: { userId },
			_count: { id: true },
			_sum: { totalAmount: true },
		});

		const outstanding: Record<string, number> = {};
		const paid: Record<string, number> = {};
		let draftCount = 0;
		let overdueCount = 0;

		for (const row of rows) {
			const amount = row._sum.totalAmount?.toNumber() ?? 0;
			const currency = row.currency;

			switch (row.status) {
				case 'SENT':
					outstanding[currency] = (outstanding[currency] ?? 0) + amount;
					break;
				case 'OVERDUE':
					outstanding[currency] = (outstanding[currency] ?? 0) + amount;
					overdueCount += row._count.id;
					break;
				case 'PAID':
					paid[currency] = (paid[currency] ?? 0) + amount;
					break;
				case 'DRAFT':
					draftCount += row._count.id;
					break;
			}
		}

		return { outstanding, paid, draftCount, overdueCount };
	},
};
