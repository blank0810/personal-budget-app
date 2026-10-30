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

// --- How to pay (mirrors the PDF's box beside the totals) ---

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
		<div className='rounded-md border border-[#e5e5e5] bg-[#f9fafb] p-4'>
			<p className='mb-3 text-[11px] font-bold uppercase tracking-wider text-[#6b7280]'>
				How to pay
			</p>
			<div className='space-y-4'>
				{paymentQr && (
					<div className='flex items-center gap-4'>
						<div className='shrink-0 rounded border border-[#e5e5e5] bg-white p-1.5'>
							<Image
								src={paymentQr}
								alt='QR code to pay this invoice'
								width={112}
								height={112}
								unoptimized
								className='h-28 w-28 object-contain'
							/>
						</div>
						<div>
							<p className='text-xs font-semibold text-[#111111]'>
								Scan to pay
							</p>
							<p className='text-xs text-[#4b5563]'>
								Use your banking app, e-wallet or phone camera.
							</p>
						</div>
					</div>
				)}
				{paymentLink && (
					<div>
						<p className='mb-1.5 text-xs font-semibold text-[#111111]'>
							Pay online
						</p>
						<a
							href={paymentLink}
							target='_blank'
							rel='noopener noreferrer'
							className='inline-flex min-h-8 items-center gap-1.5 rounded-md bg-[#111111] px-3 text-xs font-medium text-white transition-colors hover:bg-[#333333] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2'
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
					<div>
						{(paymentQr || paymentLink) && (
							<p className='mb-1 text-xs font-semibold text-[#111111]'>
								Other options
							</p>
						)}
						<p className='whitespace-pre-line text-xs text-[#4b5563]'>
							{paymentInstructions}
						</p>
					</div>
				)}
			</div>
		</div>
	);
}

// --- Invoice Preview (document-style) ---

function InvoicePreview({
	invoice,
	formatCurrency,
	paymentQr,
}: {
	invoice: InvoiceWithDetails;
	formatCurrency: (value: number) => string;
	paymentQr?: string | null;
}) {
	const hasCompany = Boolean(invoice.companyName?.trim());
	const hasContact = hasContactDetails(invoice);
	// Drafts show it too, so the owner previews what the client will get; a
	// paid or cancelled invoice must not invite another payment.
	const isPayable =
		invoice.status !== 'PAID' && invoice.status !== 'CANCELLED';
	const showHowToPay =
		isPayable &&
		Boolean(paymentQr || invoice.paymentLink || invoice.paymentInstructions);

	return (
		<div className="mx-auto w-full max-w-[800px]">
			<Card className="shadow-lg">
				<CardContent className="p-0">
					<div
						className="relative bg-white p-10 sm:p-12"
						style={{ fontFamily: 'system-ui, sans-serif' }}
					>
						<InvoicePreviewStatusStamp status={invoice.status} />

						{/* Header: INVOICE title + metadata stack */}
						<div className="flex items-start justify-between mb-8">
							<h2 className="font-serif text-3xl font-bold text-[#111111]">
								INVOICE
							</h2>
							<div className="text-right space-y-0.5">
								<div className="flex items-baseline justify-end gap-2">
									<span className="text-xs text-[#6b7280]">
										Invoice #
									</span>
									<span className="text-sm font-bold text-[#111111]">
										{invoice.invoiceNumber}
									</span>
								</div>
								<div className="flex items-baseline justify-end gap-2">
									<span className="text-xs text-[#6b7280]">
										Issue Date
									</span>
									<span className="text-sm text-[#111111]">
										{format(new Date(invoice.issueDate), 'MMM d, yyyy')}
									</span>
								</div>
								<div className="flex items-baseline justify-end gap-2">
									<span className="text-xs text-[#6b7280]">
										Due Date
									</span>
									<span className="text-sm text-[#111111]">
										{format(new Date(invoice.dueDate), 'MMM d, yyyy')}
									</span>
								</div>
							</div>
						</div>

						{/* Separator */}
						<div className="border-b border-[#e5e5e5] mb-6" />

						{/* From / Bill To */}
						<div className="grid grid-cols-2 gap-8 mb-7">
							<div>
								<p className="text-[11px] font-bold uppercase tracking-wider text-[#6b7280] mb-1.5">
									From
								</p>
								{invoice.userName && (
									<p className="text-sm font-bold text-[#111111]">
										{invoice.userName}
									</p>
								)}
								{invoice.userEmail && (
									<p className="text-xs text-[#4b5563]">
										{invoice.userEmail}
									</p>
								)}
							</div>
							<div>
								<p className="text-[11px] font-bold uppercase tracking-wider text-[#6b7280] mb-1.5">
									Bill To
								</p>
								<p className='text-sm font-bold text-[#111111]'>
									{billedPartyName(invoice)}
								</p>
								{hasCompany ? (
									<>
										{invoice.companyAddress && (
											<p className='whitespace-pre-line text-xs text-[#4b5563]'>
												{invoice.companyAddress}
											</p>
										)}
										{invoice.companyTaxId && (
											<p className='text-xs text-[#4b5563]'>
												Tax ID: {invoice.companyTaxId}
											</p>
										)}
										{invoice.companyEmail && (
											<p className='text-xs text-[#4b5563]'>
												{invoice.companyEmail}
											</p>
										)}
										{invoice.companyPhone && (
											<p className='text-xs text-[#4b5563]'>
												{invoice.companyPhone}
											</p>
										)}
										{hasContact && (
											<div className='mt-2'>
												{invoice.clientName?.trim() && (
													<p className='text-xs font-medium text-[#111111]'>
														Attn: {invoice.clientName}
													</p>
												)}
												{invoice.clientEmail && (
													<p className='text-xs text-[#4b5563]'>
														{invoice.clientEmail}
													</p>
												)}
												{invoice.clientPhone && (
													<p className='text-xs text-[#4b5563]'>
														{invoice.clientPhone}
													</p>
												)}
											</div>
										)}
									</>
								) : (
									<>
										{invoice.clientEmail && (
											<p className="text-xs text-[#4b5563]">
												{invoice.clientEmail}
											</p>
										)}
										{invoice.clientPhone && (
											<p className="text-xs text-[#4b5563]">
												{invoice.clientPhone}
											</p>
										)}
										{invoice.clientAddress && (
											<p className="text-xs text-[#4b5563] whitespace-pre-line">
												{invoice.clientAddress}
											</p>
										)}
									</>
								)}
							</div>
						</div>

						{/* Line Items Table */}
						<div className="mb-7">
							{(() => {
								const hasAnyDate = invoice.lineItems.some((item) => item.date != null);
								return (
									<table className="w-full text-sm">
										<thead>
											<tr className="bg-[#f5f5f5] border-b border-[#e5e5e5]">
												{hasAnyDate && (
													<th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-[#4b5563] w-28">
														Date
													</th>
												)}
												<th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-[#4b5563]">
													Description
												</th>
												<th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-[#4b5563] w-20">
													Hrs/Qty
												</th>
												<th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-[#4b5563] w-24">
													Rate
												</th>
												<th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-[#4b5563] w-28">
													Amount
												</th>
											</tr>
										</thead>
										<tbody>
											{invoice.lineItems.map((item) => (
												<tr
													key={item.id}
													className="border-b border-[#e5e5e5]"
												>
													{hasAnyDate && (
														<td className="px-3 py-2.5 text-[#4b5563] tabular-nums whitespace-nowrap">
															{item.date
																? format(new Date(item.date), 'MMM d, yyyy')
																: ''}
														</td>
													)}
													<td className="px-3 py-2.5 text-[#4b5563] whitespace-pre-line">
														{item.description}
													</td>
													<td className="px-3 py-2.5 text-right text-[#4b5563] tabular-nums">
														{item.quantity}
													</td>
													<td className="px-3 py-2.5 text-right text-[#4b5563] tabular-nums">
														{formatCurrency(item.unitPrice)}
													</td>
													<td className="px-3 py-2.5 text-right font-bold text-[#111111] tabular-nums">
														{formatCurrency(item.amount)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								);
							})()}
						</div>

						{/* Totals, with how-to-pay beside them (below on mobile) */}
						<div className="mb-7 flex flex-col gap-6 sm:flex-row-reverse sm:items-start sm:justify-between">
							<div className="w-full space-y-1 sm:w-56 sm:shrink-0">
								<div className="flex justify-between py-1">
									<span className="text-sm text-[#6b7280]">Subtotal</span>
									<span className="text-sm text-[#111111] tabular-nums">
										{formatCurrency(invoice.subtotal)}
									</span>
								</div>
								{invoice.taxRate != null && invoice.taxRate > 0 && (
									<div className="flex justify-between py-1">
										<span className="text-sm text-[#6b7280]">
											Tax ({invoice.taxRate}%)
										</span>
										<span className="text-sm text-[#111111] tabular-nums">
											{formatCurrency(invoice.taxAmount)}
										</span>
									</div>
								)}
								<div className="border-t-2 border-[#111111] mt-2 pt-2">
									<div className="flex justify-between">
										<span className="text-base font-bold text-[#111111]">
											Total
										</span>
										<span className="text-base font-bold text-[#111111] tabular-nums">
											{formatCurrency(invoice.totalAmount)}
										</span>
									</div>
								</div>
								{invoice.status === 'PAID' && (
									<>
										<div className="flex justify-between py-1 mt-1">
											<span className="text-sm text-[#16a34a]">Paid</span>
											<span className="text-sm text-[#16a34a] tabular-nums">
												-{formatCurrency(invoice.totalAmount)}
											</span>
										</div>
										<div className="border-t border-[#e5e5e5] mt-1 pt-1">
											<div className="flex justify-between">
												<span className="text-sm font-semibold text-[#111111]">
													Balance Due
												</span>
												<span className="text-sm font-semibold text-[#16a34a] tabular-nums">
													{formatCurrency(0)}
												</span>
											</div>
										</div>
									</>
								)}
								{invoice.status !== 'PAID' && invoice.status !== 'CANCELLED' && (
									<div className="border-t border-[#e5e5e5] mt-2 pt-1">
										<div className="flex justify-between">
											<span className="text-sm font-semibold text-[#111111]">
												Balance Due
											</span>
											<span className="text-sm font-semibold text-[#111111] tabular-nums">
												{formatCurrency(invoice.totalAmount)}
											</span>
										</div>
									</div>
								)}
							</div>
							{showHowToPay && (
								<div className="w-full sm:max-w-sm">
									<HowToPay
										paymentQr={paymentQr}
										paymentLink={invoice.paymentLink}
										paymentInstructions={invoice.paymentInstructions}
									/>
								</div>
							)}
						</div>

						{/* Notes */}
						{invoice.notes && (
							<div className="mb-4">
								<p className="text-[11px] font-bold uppercase tracking-wider text-[#6b7280] mb-1">
									Notes
								</p>
								<p className="text-xs text-[#4b5563] leading-relaxed whitespace-pre-line">
									{invoice.notes}
								</p>
							</div>
						)}

						{/* Footer */}
						<div className="border-t border-[#e5e5e5] pt-3 flex justify-end">
							<span className="text-[10px] text-[#6b7280]">
								{invoice.invoiceNumber}
							</span>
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
