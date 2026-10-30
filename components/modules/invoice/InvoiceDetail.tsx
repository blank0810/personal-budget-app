'use client';

import { useState, useTransition, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { format } from 'date-fns';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { InvoiceStatusBadge } from './InvoiceStatusBadge';
import { MarkAsSentDialog } from './MarkAsSentDialog';
import { MarkAsPaidDialog } from './MarkAsPaidDialog';
import { formatCurrency as formatCurrencyUtil } from '@/lib/formatters';
import {
	cancelInvoiceAction,
	deleteInvoiceAction,
	resendInvoiceEmailAction,
} from '@/server/modules/invoice/invoice.controller';
import { toast } from 'sonner';
import {
	Loader2,
	Pencil,
	Download,
	XCircle,
	Trash2,
	Send,
	CheckCircle,
	ArrowLeft,
	Mail,
	ExternalLink,
} from 'lucide-react';
import { InvoiceStatus } from '@prisma/client';
import {
	billedPartyName,
	invoiceRecipientEmail,
	hasContactDetails,
} from '@/lib/invoice-party';
import { amountInWords } from '@/lib/amount-in-words';
import { letterheadName, paymentTerms } from '@/lib/invoice-document';
import { cn } from '@/lib/utils';

interface LineItem {
	id: string;
	description: string;
	quantity: number;
	unitPrice: number;
	amount: number;
	date: string | Date | null;
}

export interface InvoiceWithDetails {
	id: string;
	invoiceNumber: string;
	userName: string | null;
	userEmail: string | null;
	userPhone?: string | null;
	businessName?: string | null;
	businessAddress?: string | null;
	businessTaxId?: string | null;
	companyName: string | null;
	companyAddress: string | null;
	companyTaxId: string | null;
	companyEmail: string | null;
	companyPhone: string | null;
	clientName: string | null;
	clientEmail: string | null;
	clientAddress: string | null;
	clientPhone: string | null;
	currency?: string | null;
	issueDate: string | Date;
	dueDate: string | Date;
	paidAt: string | Date | null;
	subtotal: number;
	taxRate: number | null;
	taxAmount: number;
	totalAmount: number;
	notes: string | null;
	paymentLink?: string | null;
	paymentInstructions?: string | null;
	status: InvoiceStatus;
	lineItems: LineItem[];
	linkedIncome: {
		id: string;
		description: string;
		account: { name: string } | null;
	} | null;
}

interface InvoiceDetailProps {
	invoice: InvoiceWithDetails;
	paymentQr?: string | null;
}

// --- Invoice Preview Status Stamp ---

function InvoicePreviewStatusStamp({ status }: { status: InvoiceStatus }) {
	if (status === 'DRAFT') {
		return (
			<div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
				<span
					className="text-[80px] font-bold tracking-[12px] text-[#111111] select-none"
					style={{ opacity: 0.05, transform: 'rotate(-35deg)' }}
				>
					DRAFT
				</span>
			</div>
		);
	}

	if (status === 'PAID') {
		return (
			<div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
				<div
					className="rounded-md border-[4px] border-[#16a34a] px-8 py-3"
					style={{ transform: 'rotate(-12deg)', opacity: 0.15 }}
				>
					<span className="text-[64px] font-bold tracking-[8px] text-[#16a34a]">
						PAID
					</span>
				</div>
			</div>
		);
	}

	if (status === 'OVERDUE') {
		return (
			<div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
				<div
					className="rounded-md border-[4px] border-[#dc2626] px-8 py-3"
					style={{ transform: 'rotate(-12deg)', opacity: 0.15 }}
				>
					<span className="text-[56px] font-bold tracking-[6px] text-[#dc2626]">
						OVERDUE
					</span>
				</div>
			</div>
		);
	}

	if (status === 'CANCELLED') {
		return (
			<div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
				<div
					className="rounded-md border-[4px] border-[#9ca3af] px-8 py-3"
					style={{ transform: 'rotate(-12deg)', opacity: 0.12 }}
				>
					<span className="text-[48px] font-bold tracking-[5px] text-[#9ca3af]">
						CANCELLED
					</span>
				</div>
			</div>
		);
	}

	return null;
}

// --- How to pay (mirrors the PDF: one row under the totals) ---

const SECTION_LABEL =
	'text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b7280]';

function HowToPay({
	paymentQr,
	paymentLink,
	paymentInstructions,
}: {
	paymentQr?: string | null;
	paymentLink?: string | null;
	paymentInstructions?: string | null;
}) {
	return (
		<div className='rounded-sm border border-[#d4d4d4] bg-[#f9fafb] p-4'>
			<p className={cn(SECTION_LABEL, 'mb-3')}>How to pay</p>
			<div className='flex flex-col gap-5 sm:flex-row sm:items-start'>
				{paymentQr && (
					<div className='flex shrink-0 flex-col items-center text-center'>
						<div className='border border-[#d4d4d4] bg-white p-1.5'>
							<Image
								src={paymentQr}
								alt='QR code to pay this invoice'
								width={104}
								height={104}
								unoptimized
								className='h-26 w-26 object-contain'
							/>
						</div>
						<p className='mt-1.5 text-xs font-semibold text-[#111111]'>
							Scan to pay
						</p>
						<p className='text-[10px] text-[#6b7280]'>
							Banking app, e-wallet or camera
						</p>
					</div>
				)}
				{paymentLink && (
					<div className='min-w-0 flex-1'>
						<p className='mb-1.5 text-xs font-semibold text-[#111111]'>
							Pay online
						</p>
						<a
							href={paymentLink}
							target='_blank'
							rel='noopener noreferrer'
							className='inline-flex min-h-8 items-center gap-1.5 rounded-sm bg-[#111111] px-3 text-xs font-medium text-white transition-colors hover:bg-[#333333] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2'
						>
							Open payment link
							<ExternalLink className='h-3.5 w-3.5' aria-hidden />
						</a>
						<p className='mt-1.5 break-all text-[11px] text-[#6b7280]'>
							{paymentLink}
						</p>
					</div>
				)}
				{paymentInstructions && (
					<div className='min-w-0 flex-1'>
						{(paymentQr || paymentLink) && (
							<p className='mb-1.5 text-xs font-semibold text-[#111111]'>
								Other options
							</p>
						)}
						<p className='whitespace-pre-line text-xs leading-relaxed text-[#4b5563]'>
							{paymentInstructions}
						</p>
					</div>
				)}
			</div>
		</div>
	);
}

// --- Invoice Preview (document-style; mirrors invoice.templates.tsx) ---

function InvoicePreview({
	invoice,
	formatCurrency,
	paymentQr,
}: {
	invoice: InvoiceWithDetails;
	formatCurrency: (value: number) => string;
	paymentQr?: string | null;
}) {
	const currency = invoice.currency ?? 'USD';
	const hasCompany = Boolean(invoice.companyName?.trim());
	const hasContact = hasContactDetails(invoice);
	const name = letterheadName(invoice);
	const showPersonUnderBrand =
		Boolean(invoice.businessName) &&
		Boolean(invoice.userName) &&
		invoice.userName !== invoice.businessName;
	const contact = [invoice.userEmail, invoice.userPhone]
		.filter(Boolean)
		.join('  ·  ');
	const signer = invoice.userName ?? invoice.businessName;
	const isPaid = invoice.status === 'PAID';
	const isCancelled = invoice.status === 'CANCELLED';
	// Drafts show it too, so the owner previews what the client will get; a
	// paid or cancelled invoice must not invite another payment.
	const showHowToPay =
		!isPaid &&
		!isCancelled &&
		Boolean(paymentQr || invoice.paymentLink || invoice.paymentInstructions);
	const hasAnyDate = invoice.lineItems.some((item) => item.date != null);
	const details: [string, string][] = [
		['Invoice No.', invoice.invoiceNumber],
		['Date Issued', format(new Date(invoice.issueDate), 'MMM d, yyyy')],
		['Due Date', format(new Date(invoice.dueDate), 'MMM d, yyyy')],
		['Terms', paymentTerms(invoice.issueDate, invoice.dueDate)],
		...(invoice.paidAt
			? [
					[
						'Date Paid',
						format(new Date(invoice.paidAt), 'MMM d, yyyy'),
					] as [string, string],
				]
			: []),
		['Currency', currency],
	];

	return (
		<div className='mx-auto w-full max-w-[800px]'>
			<Card className='shadow-lg'>
				<CardContent className='p-0'>
					<div
						className='relative bg-white p-6 text-[#111111] sm:p-12'
						style={{ fontFamily: 'system-ui, sans-serif' }}
					>
						<InvoicePreviewStatusStamp status={invoice.status} />

						{/* Letterhead */}
						<header className='flex flex-col-reverse gap-4 sm:flex-row sm:items-start sm:justify-between'>
							<div className='min-w-0'>
								{name && (
									<p className='font-serif text-2xl font-bold leading-tight'>
										{name}
									</p>
								)}
								<div className='mt-1 space-y-0.5 text-xs leading-relaxed text-[#4b5563]'>
									{showPersonUnderBrand && <p>{invoice.userName}</p>}
									{invoice.businessAddress && (
										<p className='whitespace-pre-line'>
											{invoice.businessAddress}
										</p>
									)}
									{invoice.businessTaxId && (
										<p>Tax ID: {invoice.businessTaxId}</p>
									)}
									{contact && <p>{contact}</p>}
								</div>
							</div>
							<h2 className='font-serif text-3xl font-bold tracking-[0.2em] sm:text-4xl'>
								INVOICE
							</h2>
						</header>

						{/* Double rule */}
						<div className='mb-6 mt-5 border-t-2 border-[#111111] pt-[2px]'>
							<div className='border-t border-[#111111]' />
						</div>

						{/* Bill To + reference details */}
						<div className='mb-7 flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between'>
							<div className='min-w-0 flex-1'>
								<p className={cn(SECTION_LABEL, 'mb-1.5')}>Bill To</p>
								<p className='text-base font-bold'>
									{billedPartyName(invoice)}
								</p>
								<div className='space-y-0.5 text-xs leading-relaxed text-[#4b5563]'>
									{hasCompany ? (
										<>
											{invoice.companyAddress && (
												<p className='whitespace-pre-line'>
													{invoice.companyAddress}
												</p>
											)}
											{invoice.companyTaxId && (
												<p>Tax ID: {invoice.companyTaxId}</p>
											)}
											{invoice.companyEmail && <p>{invoice.companyEmail}</p>}
											{invoice.companyPhone && <p>{invoice.companyPhone}</p>}
											{hasContact && (
												<div className='pt-1.5'>
													{invoice.clientName?.trim() && (
														<p className='font-medium text-[#111111]'>
															Attn: {invoice.clientName}
														</p>
													)}
													{invoice.clientEmail && <p>{invoice.clientEmail}</p>}
													{invoice.clientPhone && <p>{invoice.clientPhone}</p>}
												</div>
											)}
										</>
									) : (
										<>
											{invoice.clientEmail && <p>{invoice.clientEmail}</p>}
											{invoice.clientPhone && <p>{invoice.clientPhone}</p>}
											{invoice.clientAddress && (
												<p className='whitespace-pre-line'>
													{invoice.clientAddress}
												</p>
											)}
										</>
									)}
								</div>
							</div>
							<dl className='w-full shrink-0 border-b border-t-[1.5px] border-[#111111] text-xs sm:w-64'>
								{details.map(([label, value], index) => (
									<div
										key={label}
										className={cn(
											'flex justify-between gap-4 py-1.5',
											index < details.length - 1 &&
												'border-b border-[#e5e5e5]'
										)}
									>
										<dt className='text-[#6b7280]'>{label}</dt>
										<dd
											className={cn(
												'font-medium tabular-nums',
												index === 0 && 'font-bold'
											)}
										>
											{value}
										</dd>
									</div>
								))}
							</dl>
						</div>

						{/* Line items */}
						<div className='mb-7 overflow-x-auto'>
							<table className='w-full border-b border-[#111111] text-sm'>
								<thead>
									<tr className='bg-[#111111] text-left text-[10px] font-bold uppercase tracking-wider text-white'>
										<th className='w-8 px-3 py-2'>#</th>
										{hasAnyDate && <th className='w-28 px-3 py-2'>Date</th>}
										<th className='px-3 py-2'>Description</th>
										<th className='w-16 px-3 py-2 text-right'>Qty</th>
										<th className='w-28 px-3 py-2 text-right'>Unit Price</th>
										<th className='w-28 px-3 py-2 text-right'>Amount</th>
									</tr>
								</thead>
								<tbody>
									{invoice.lineItems.map((item, index) => (
										<tr
											key={item.id}
											className='border-b border-[#e5e5e5] align-top last:border-0'
										>
											<td className='px-3 py-2.5 text-[#6b7280] tabular-nums'>
												{index + 1}
											</td>
											{hasAnyDate && (
												<td className='whitespace-nowrap px-3 py-2.5 text-[#4b5563] tabular-nums'>
													{item.date
														? format(new Date(item.date), 'MMM d, yyyy')
														: ''}
												</td>
											)}
											<td className='whitespace-pre-line px-3 py-2.5'>
												{item.description}
											</td>
											<td className='px-3 py-2.5 text-right text-[#4b5563] tabular-nums'>
												{item.quantity}
											</td>
											<td className='px-3 py-2.5 text-right text-[#4b5563] tabular-nums'>
												{formatCurrency(item.unitPrice)}
											</td>
											<td className='px-3 py-2.5 text-right font-bold tabular-nums'>
												{formatCurrency(item.amount)}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>

						{/* Totals, with the amount in words and notes beside them */}
						<div className='mb-6 flex flex-col gap-6 sm:flex-row-reverse sm:items-start sm:justify-between'>
							<div className='w-full text-sm sm:w-64 sm:shrink-0'>
								<div className='flex justify-between px-2 py-1'>
									<span className='text-[#4b5563]'>Subtotal</span>
									<span className='tabular-nums'>
										{formatCurrency(invoice.subtotal)}
									</span>
								</div>
								{invoice.taxRate != null && invoice.taxRate > 0 && (
									<div className='flex justify-between px-2 py-1'>
										<span className='text-[#4b5563]'>
											Tax ({invoice.taxRate}%)
										</span>
										<span className='tabular-nums'>
											{formatCurrency(invoice.taxAmount)}
										</span>
									</div>
								)}
								<div className='mt-1 flex justify-between border-t border-[#111111] px-2 pb-1 pt-2 font-bold'>
									<span>Total</span>
									<span className='tabular-nums'>
										{formatCurrency(invoice.totalAmount)}
									</span>
								</div>
								{isPaid && (
									<div className='flex justify-between px-2 py-1 text-[#16a34a]'>
										<span>Amount Paid</span>
										<span className='tabular-nums'>
											-{formatCurrency(invoice.totalAmount)}
										</span>
									</div>
								)}
								{!isCancelled && (
									<div className='mt-1.5 flex justify-between bg-[#111111] px-2 py-2 font-bold text-white'>
										<span>
											{isPaid ? 'Balance Due' : 'Amount Due'} ({currency})
										</span>
										<span className='tabular-nums'>
											{formatCurrency(isPaid ? 0 : invoice.totalAmount)}
										</span>
									</div>
								)}
							</div>
							<div className='min-w-0 flex-1 space-y-4'>
								{!isCancelled && (
									<div className='border-l-2 border-[#111111] pl-3'>
										<p className={cn(SECTION_LABEL, 'mb-0.5')}>
											Amount in words
										</p>
										<p className='text-xs font-medium leading-relaxed'>
											{amountInWords(invoice.totalAmount, currency)}
										</p>
									</div>
								)}
								{invoice.notes && (
									<div>
										<p className={cn(SECTION_LABEL, 'mb-1')}>Notes</p>
										<p className='whitespace-pre-line text-xs leading-relaxed text-[#4b5563]'>
											{invoice.notes}
										</p>
									</div>
								)}
							</div>
						</div>

						{showHowToPay && (
							<HowToPay
								paymentQr={paymentQr}
								paymentLink={invoice.paymentLink}
								paymentInstructions={invoice.paymentInstructions}
							/>
						)}

						{/* Closing: thanks + signature */}
						<div className='mt-10 flex flex-col-reverse gap-8 sm:flex-row sm:items-end sm:justify-between'>
							<p className='font-serif text-base font-bold'>
								Thank you for your business.
							</p>
							<div className='w-full text-center sm:w-64'>
								<div className='mb-1 border-t border-[#111111]' />
								{signer && <p className='text-xs font-bold'>{signer}</p>}
								<p className='text-[10px] text-[#6b7280]'>
									Authorized Signature
								</p>
							</div>
						</div>

						{/* Footer */}
						<div className='mt-8 border-t border-[#111111] pt-2 text-[10px] text-[#6b7280]'>
							{name ? `${name}  ·  ` : ''}Invoice {invoice.invoiceNumber}
						</div>
					</div>
				</CardContent>
			</Card>
		</div>
	);
}

// --- Main Component ---

export function InvoiceDetail({ invoice, paymentQr }: InvoiceDetailProps) {
	const router = useRouter();
	const [isPending, startTransition] = useTransition();
	const [sentDialogOpen, setSentDialogOpen] = useState(false);
	const [paidDialogOpen, setPaidDialogOpen] = useState(false);
	const recipientEmail = invoiceRecipientEmail(invoice);

	// Use the invoice's own currency for formatting, falling back to USD
	const formatCurrency = useCallback(
		(value: number) =>
			formatCurrencyUtil(value, { currency: invoice.currency ?? 'USD' }),
		[invoice.currency]
	);

	function handleCancel() {
		startTransition(async () => {
			const result = await cancelInvoiceAction(invoice.id);
			if (result?.error) {
				toast.error(result.error);
			} else {
				toast.success('Invoice cancelled');
				router.refresh();
			}
		});
	}

	function handleResend() {
		startTransition(async () => {
			const result = await resendInvoiceEmailAction(invoice.id);
			if (result?.error) {
				toast.error(result.error);
			} else {
				toast.success(
					result.emailedTo
						? `Invoice resent to ${result.emailedTo}`
						: 'Invoice resent'
				);
			}
		});
	}

	function handleDelete() {
		startTransition(async () => {
			const result = await deleteInvoiceAction(invoice.id);
			if (result?.error) {
				toast.error(result.error);
			} else {
				toast.success('Invoice deleted');
				router.push('/invoices');
			}
		});
	}

	return (
		<div className="space-y-6">
			{/* Back link */}
			<Link
				href="/invoices"
				className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
			>
				<ArrowLeft className="h-4 w-4" />
				Back to Invoices
			</Link>

			{/* Header bar: Invoice # + Status + Actions */}
			<div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
				<div className="flex items-center gap-3">
					<h2 className="text-xl font-bold font-mono">
						{invoice.invoiceNumber}
					</h2>
					<InvoiceStatusBadge status={invoice.status} />
					{invoice.paidAt && (
						<span className="text-sm text-muted-foreground">
							Paid {format(new Date(invoice.paidAt), 'MMM d, yyyy')}
						</span>
					)}
					{invoice.linkedIncome && (
						<span className="text-sm text-muted-foreground">
							via {invoice.linkedIncome.account?.name ?? 'Unknown'}
						</span>
					)}
				</div>

				<div className="flex flex-wrap gap-2">
					{invoice.status === 'DRAFT' && (
						<>
							<Button
								onClick={() => setSentDialogOpen(true)}
								disabled={isPending}
							>
								<Send className="mr-2 h-4 w-4" />
								Mark as Sent
							</Button>
							<Button variant="outline" asChild>
								<Link href={`/invoices/${invoice.id}/edit`}>
									<Pencil className="mr-2 h-4 w-4" />
									Edit
								</Link>
							</Button>
							<Button variant="outline" asChild>
								<a
									href={`/api/invoices/${invoice.id}/pdf`}
									target="_blank"
									rel="noopener noreferrer"
								>
									<Download className="mr-2 h-4 w-4" />
									Download PDF
								</a>
							</Button>
							<Button
								variant="destructive"
								onClick={handleDelete}
								disabled={isPending}
							>
								<Trash2 className="mr-2 h-4 w-4" />
								Delete
							</Button>
						</>
					)}

					{(invoice.status === 'SENT' ||
						invoice.status === 'OVERDUE') && (
						<>
							<Button onClick={() => setPaidDialogOpen(true)}>
								<CheckCircle className="mr-2 h-4 w-4" />
								Mark as Paid
							</Button>
							{recipientEmail && (
								<Button
									variant="outline"
									onClick={handleResend}
									disabled={isPending}
								>
									{isPending ? (
										<Loader2 className="mr-2 h-4 w-4 animate-spin" />
									) : (
										<Mail className="mr-2 h-4 w-4" />
									)}
									Resend Email
								</Button>
							)}
							<Button variant="outline" asChild>
								<a
									href={`/api/invoices/${invoice.id}/pdf`}
									target="_blank"
									rel="noopener noreferrer"
								>
									<Download className="mr-2 h-4 w-4" />
									Download PDF
								</a>
							</Button>
							<Button
								variant="outline"
								onClick={handleCancel}
								disabled={isPending}
							>
								<XCircle className="mr-2 h-4 w-4" />
								Cancel Invoice
							</Button>
						</>
					)}

					{invoice.status === 'PAID' && (
						<>
							{recipientEmail && (
								<Button
									variant="outline"
									onClick={handleResend}
									disabled={isPending}
								>
									{isPending ? (
										<Loader2 className="mr-2 h-4 w-4 animate-spin" />
									) : (
										<Mail className="mr-2 h-4 w-4" />
									)}
									Resend Receipt
								</Button>
							)}
							<Button variant="outline" asChild>
								<a
									href={`/api/invoices/${invoice.id}/pdf`}
									target="_blank"
									rel="noopener noreferrer"
								>
									<Download className="mr-2 h-4 w-4" />
									Download PDF
								</a>
							</Button>
						</>
					)}

					{invoice.status === 'CANCELLED' && (
						<Button variant="outline" asChild>
							<a
								href={`/api/invoices/${invoice.id}/pdf`}
								target="_blank"
								rel="noopener noreferrer"
							>
								<Download className="mr-2 h-4 w-4" />
								Download PDF
							</a>
						</Button>
					)}
				</div>
			</div>

			{/* Invoice Preview — the primary content */}
			<InvoicePreview
				invoice={invoice}
				formatCurrency={formatCurrency}
				paymentQr={paymentQr}
			/>

			<MarkAsSentDialog
				invoiceId={invoice.id}
				clientEmail={recipientEmail}
				open={sentDialogOpen}
				onSuccess={() => router.refresh()}
				onClose={() => setSentDialogOpen(false)}
			/>

			<MarkAsPaidDialog
				invoiceId={invoice.id}
				clientEmail={recipientEmail}
				open={paidDialogOpen}
				onSuccess={() => router.refresh()}
				onClose={() => setPaidDialogOpen(false)}
			/>
		</div>
	);
}
