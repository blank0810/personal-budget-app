'use client';

import { useRouter } from 'next/navigation';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useState, useTransition } from 'react';
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@/components/ui/table';
import {
	createInvoiceAction,
	updateInvoiceAction,
} from '@/server/modules/invoice/invoice.controller';
import { toast } from 'sonner';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { ClientSelectCombobox } from '@/components/modules/client/ClientSelectCombobox';
import { PaymentQrUpload } from './PaymentQrUpload';
import {
	computeInvoiceTotals,
	lineAmount,
} from '@/lib/invoice-totals';

// Client-side Zod schema
const lineItemSchema = z.object({
	description: z.string().min(1, 'Description is required'),
	quantity: z.number().positive('Quantity must be positive'),
	unitPrice: z.number().min(0, 'Unit price must be non-negative'),
	workEntryId: z.string().nullish(),
	date: z.string().nullish(),
});

const invoiceFormSchema = z
	.object({
		companyName: z.string().max(200).optional(),
		companyAddress: z.string().optional(),
		companyTaxId: z.string().max(100).optional(),
		companyEmail: z
			.string()
			.email('Invalid email')
			.optional()
			.or(z.literal('')),
		companyPhone: z.string().optional(),
		clientName: z.string().max(200).optional(),
		clientEmail: z.string().email('Invalid email').optional().or(z.literal('')),
		clientPhone: z.string().optional(),
		clientId: z.string().optional(),
		issueDate: z.string().min(1, 'Issue date is required'),
		dueDate: z.string().min(1, 'Due date is required'),
		taxRate: z.number().min(0).max(100).optional(),
		notes: z.string().optional(),
		paymentLink: z.string().optional(),
		lineItems: z
			.array(lineItemSchema)
			.min(1, 'At least one line item is required'),
	})
	.refine(
		(data) => Boolean(data.companyName?.trim() || data.clientName?.trim()),
		{
			message: 'Company name or contact name is required',
			path: ['companyName'],
		}
	);

type InvoiceFormValues = z.infer<typeof invoiceFormSchema>;

export interface ExistingInvoice {
	id: string;
	companyName: string | null;
	companyAddress: string | null;
	companyTaxId: string | null;
	companyEmail: string | null;
	companyPhone: string | null;
	clientName: string | null;
	clientEmail: string | null;
	clientPhone: string | null;
	clientId: string | null;
	issueDate: string | Date;
	dueDate: string | Date;
	taxRate: number | null;
	notes: string | null;
	paymentLink: string | null;
	/** Stored QR as a data URI; the edit page converts the bytes. */
	paymentQrImage?: string | null;
	lineItems: {
		description: string;
		quantity: number;
		unitPrice: number;
		workEntryId?: string | null;
		date?: string | Date | null;
	}[];
}

export interface ClientOption {
	id: string;
	name: string;
	email: string | null;
	phone: string | null;
	address: string | null;
	taxId: string | null;
	contactName: string | null;
	contactEmail: string | null;
	contactPhone: string | null;
	currency: string;
}

interface InvoiceFormProps {
	mode: 'create' | 'edit';
	invoice?: ExistingInvoice;
	clients: ClientOption[];
	userCurrency: string;
}

function formatDateInput(date: string | Date | null | undefined): string {
	if (!date) return '';
	const d = date instanceof Date ? date : new Date(date);
	return d.toISOString().slice(0, 10);
}

export function InvoiceForm({
	mode,
	invoice,
	clients,
	userCurrency,
}: InvoiceFormProps) {
	const router = useRouter();
	const [isPending, startTransition] = useTransition();
	const initialQrImage = invoice?.paymentQrImage ?? null;
	const [qrImage, setQrImage] = useState<string | null>(initialQrImage);
	const hasLinkedClient = Boolean(
		invoice?.clientId && clients.some((client) => client.id === invoice.clientId)
	);
	const [partyMode, setPartyMode] = useState<'existing' | 'one-off'>(
		clients.length > 0 && (mode === 'create' || hasLinkedClient)
			? 'existing'
			: 'one-off'
	);

	const form = useForm<InvoiceFormValues>({
		resolver: zodResolver(invoiceFormSchema),
		defaultValues:
			mode === 'edit' && invoice
				? {
						companyName: invoice.companyName ?? '',
						companyAddress: invoice.companyAddress ?? '',
						companyTaxId: invoice.companyTaxId ?? '',
						companyEmail: invoice.companyEmail ?? '',
						companyPhone: invoice.companyPhone ?? '',
						clientName: invoice.clientName ?? '',
						clientEmail: invoice.clientEmail ?? '',
						clientPhone: invoice.clientPhone ?? '',
						clientId: invoice.clientId ?? '',
						issueDate: formatDateInput(invoice.issueDate),
						dueDate: formatDateInput(invoice.dueDate),
						taxRate: invoice.taxRate ?? undefined,
						notes: invoice.notes ?? '',
						paymentLink: invoice.paymentLink ?? '',
						lineItems: invoice.lineItems.map((li) => ({
							description: li.description,
							quantity: li.quantity,
							unitPrice: li.unitPrice,
							workEntryId: li.workEntryId ?? null,
							date: li.date
								? (typeof li.date === 'string' ? li.date : li.date.toISOString())
								: null,
						})),
					}
				: {
						companyName: '',
						companyAddress: '',
						companyTaxId: '',
						companyEmail: '',
						companyPhone: '',
						clientName: '',
						clientEmail: '',
						clientPhone: '',
						clientId: '',
						issueDate: new Date().toISOString().slice(0, 10),
						dueDate: '',
						taxRate: undefined,
						notes: '',
						paymentLink: '',
						lineItems: [{ description: '', quantity: 1, unitPrice: 0 }],
					},
	});

	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: 'lineItems',
	});

	// eslint-disable-next-line react-hooks/incompatible-library -- react-hook-form watch() is not memoizable but works correctly here
	const watchedLineItems = form.watch('lineItems');
	const watchedTaxRate = form.watch('taxRate');
	const watchedClientId = form.watch('clientId');
	const selectedClient = clients.find(
		(client) => client.id === watchedClientId
	);
	const effectiveCurrency = selectedClient?.currency ?? userCurrency;

	const previewLineItems = watchedLineItems.map((item) => ({
		amount: lineAmount(
			Number(item.quantity) || 0,
			Number(item.unitPrice) || 0
		),
	}));
	const {
		subtotal,
		taxAmount,
		totalAmount: total,
	} = computeInvoiceTotals(
		previewLineItems,
		Number(watchedTaxRate) || 0
	);

	function formatAmount(value: number): string {
		return value.toLocaleString(undefined, {
			minimumFractionDigits: 2,
			maximumFractionDigits: 2,
		});
	}

	function handlePartyModeChange(value: string) {
		if (value !== 'existing' && value !== 'one-off') return;

		setPartyMode(value);
		if (value === 'one-off') {
			form.setValue('clientId', '', { shouldDirty: true });
		}
	}

	function handleClientChange(clientId: string) {
		const client = clients.find((option) => option.id === clientId);
		if (!client) return;

		form.setValue('clientId', client.id, { shouldDirty: true });
		form.setValue('companyName', client.name, {
			shouldDirty: true,
			shouldValidate: true,
		});
		form.setValue('companyAddress', client.address ?? '', {
			shouldDirty: true,
		});
		form.setValue('companyTaxId', client.taxId ?? '', {
			shouldDirty: true,
		});
		form.setValue('companyEmail', client.email ?? '', { shouldDirty: true });
		form.setValue('companyPhone', client.phone ?? '', { shouldDirty: true });
		form.setValue('clientName', client.contactName ?? '', {
			shouldDirty: true,
			shouldValidate: true,
		});
		form.setValue('clientEmail', client.contactEmail ?? '', {
			shouldDirty: true,
		});
		form.setValue('clientPhone', client.contactPhone ?? '', {
			shouldDirty: true,
		});
	}

	function onSubmit(values: InvoiceFormValues) {
		startTransition(async () => {
			const payload = {
				...values,
				issueDate: new Date(values.issueDate),
				dueDate: new Date(values.dueDate),
				taxRate: values.taxRate ?? undefined,
				paymentLink: values.paymentLink?.trim() ?? '',
				// Send the image only when it changed: '' removes it on edit.
				...(qrImage !== initialQrImage && {
					paymentQrImage: qrImage ?? '',
				}),
				lineItems: values.lineItems.map((li) => ({
					description: li.description,
					quantity: Number(li.quantity),
					unitPrice: Number(li.unitPrice),
					...(li.workEntryId ? { workEntryId: li.workEntryId } : {}),
					...(li.date ? { date: new Date(li.date) } : {}),
				})),
			};

			let result;
			if (mode === 'edit' && invoice) {
				result = await updateInvoiceAction({ ...payload, id: invoice.id });
			} else {
				result = await createInvoiceAction(payload);
			}

			if (result?.error) {
				toast.error(result.error);
			} else {
				toast.success(mode === 'edit' ? 'Invoice updated' : 'Invoice created');
				router.push('/invoices');
			}
		});
	}

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className='space-y-6'>
				{clients.length > 0 && (
					<Card>
						<CardHeader>
							<CardTitle className='text-base'>Client Source</CardTitle>
						</CardHeader>
						<CardContent className='space-y-4'>
							<Tabs value={partyMode} onValueChange={handlePartyModeChange}>
								<TabsList className='grid w-full grid-cols-2'>
									<TabsTrigger value='existing'>Existing client</TabsTrigger>
									<TabsTrigger value='one-off'>One-off</TabsTrigger>
								</TabsList>
							</Tabs>
							{partyMode === 'existing' && (
								<FormField
									control={form.control}
									name='clientId'
									render={({ field }) => (
										<FormItem>
											<FormLabel>Saved Client</FormLabel>
											<FormControl>
												<ClientSelectCombobox
													clients={clients}
													value={field.value ?? ''}
													onChange={handleClientChange}
													placeholder='Select a client...'
												/>
											</FormControl>
											<p className='text-xs text-muted-foreground'>
												The invoice keeps an editable snapshot; changes here do not update the saved client.
											</p>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
						</CardContent>
					</Card>
				)}

				<Card>
					<CardHeader>
						<CardTitle className='text-base'>Company</CardTitle>
					</CardHeader>
					<CardContent className='space-y-4'>
						<FormField
							control={form.control}
							name='companyName'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Company Name *</FormLabel>
									<FormControl>
										<Input
											placeholder='Acme Corporation'
											{...field}
											value={field.value ?? ''}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
							<FormField
								control={form.control}
								name='companyEmail'
								render={({ field }) => (
									<FormItem>
										<FormLabel>Company Email</FormLabel>
										<FormControl>
											<Input
												type='email'
												placeholder='billing@acme.com'
												{...field}
												value={field.value ?? ''}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name='companyPhone'
								render={({ field }) => (
									<FormItem>
										<FormLabel>Company Phone</FormLabel>
										<FormControl>
											<Input
												placeholder='+1 (555) 000-0000'
												{...field}
												value={field.value ?? ''}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						<FormField
							control={form.control}
							name='companyAddress'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Company Address</FormLabel>
									<FormControl>
										<Textarea
											placeholder='123 Main St, City, State 12345'
											rows={3}
											{...field}
											value={field.value ?? ''}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name='companyTaxId'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Tax ID</FormLabel>
									<FormControl>
										<Input
											placeholder='123-456-789'
											{...field}
											value={field.value ?? ''}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle className='text-base'>Contact Person (optional)</CardTitle>
					</CardHeader>
					<CardContent className='space-y-4'>
						<FormField
							control={form.control}
							name='clientName'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Contact Name</FormLabel>
									<FormControl>
										<Input
											placeholder='Jane Dela Cruz'
											{...field}
											value={field.value ?? ''}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
							<FormField
								control={form.control}
								name='clientEmail'
								render={({ field }) => (
									<FormItem>
										<FormLabel>Contact Email</FormLabel>
										<FormControl>
											<Input
												type='email'
												placeholder='jane@acme.com'
												{...field}
												value={field.value ?? ''}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name='clientPhone'
								render={({ field }) => (
									<FormItem>
										<FormLabel>Contact Phone</FormLabel>
										<FormControl>
											<Input
												placeholder='+1 (555) 000-0001'
												{...field}
												value={field.value ?? ''}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
					</CardContent>
				</Card>

				{/* Invoice Dates */}
				<Card>
					<CardHeader>
						<CardTitle className='text-base'>Invoice Dates</CardTitle>
					</CardHeader>
					<CardContent className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
						<FormField
							control={form.control}
							name='issueDate'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Issue Date *</FormLabel>
									<FormControl>
										<Input type='date' {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name='dueDate'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Due Date *</FormLabel>
									<FormControl>
										<Input type='date' {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</CardContent>
				</Card>

				{/* Line Items */}
				<Card>
					<CardHeader>
						<CardTitle className='text-base'>Line Items</CardTitle>
					</CardHeader>
					<CardContent className='space-y-4'>
						<div className='rounded-md border'>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Description</TableHead>
										<TableHead className='w-[100px]'>Qty</TableHead>
										<TableHead className='w-[130px]'>Rate</TableHead>
										<TableHead className='w-[120px]'>Amount</TableHead>
										<TableHead className='w-[50px]'></TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{fields.map((field, index) => {
										const amount = previewLineItems[index]?.amount ?? 0;
										return (
											<TableRow key={field.id}>
												<TableCell>
													<FormField
														control={form.control}
														name={`lineItems.${index}.description`}
														render={({ field: f }) => (
															<FormItem>
																<FormControl>
																	<Textarea
																		placeholder='Service description'
																		rows={2}
																		className='min-h-0 resize-none'
																		{...f}
																	/>
																</FormControl>
																<FormMessage />
															</FormItem>
														)}
													/>
												</TableCell>
												<TableCell>
													<FormField
														control={form.control}
														name={`lineItems.${index}.quantity`}
														render={({ field: f }) => (
															<FormItem>
																<FormControl>
																	<Input
																		type='number'
																		min={0}
																		step='any'
																		value={f.value}
																		onChange={(e) =>
																			f.onChange(
																				parseFloat(
																					e.target.value
																				) || 0
																			)
																		}
																	/>
																</FormControl>
																<FormMessage />
															</FormItem>
														)}
													/>
												</TableCell>
												<TableCell>
													<FormField
														control={form.control}
														name={`lineItems.${index}.unitPrice`}
														render={({ field: f }) => (
															<FormItem>
																<FormControl>
																	<Input
																		type='number'
																		min={0}
																		step='any'
																		placeholder='0.00'
																		value={f.value}
																		onChange={(e) =>
																			f.onChange(
																				parseFloat(
																					e.target.value
																				) || 0
																			)
																		}
																	/>
																</FormControl>
																<FormMessage />
															</FormItem>
														)}
													/>
												</TableCell>
												<TableCell className='text-sm font-medium tabular-nums'>
													{formatAmount(amount)}
												</TableCell>
												<TableCell>
													<Button
														type='button'
														variant='ghost'
														size='icon'
														onClick={() => remove(index)}
														disabled={fields.length === 1}
													>
														<Trash2 className='h-4 w-4 text-muted-foreground' />
													</Button>
												</TableCell>
											</TableRow>
										);
									})}
								</TableBody>
							</Table>
						</div>

						<Button
							type='button'
							variant='outline'
							size='sm'
							onClick={() =>
								append({ description: '', quantity: 1, unitPrice: 0 })
							}
						>
							<Plus className='mr-2 h-4 w-4' />
							Add Line Item
						</Button>

						{/* Totals */}
						<div className='flex justify-end'>
							<div className='w-full max-w-xs space-y-2 rounded-md border p-4'>
								<p className='text-xs font-medium text-muted-foreground'>
									Billed in {effectiveCurrency}
								</p>
								<div className='flex justify-between text-sm'>
									<span className='text-muted-foreground'>Subtotal</span>
									<span className='tabular-nums'>
										{formatAmount(subtotal)}
									</span>
								</div>
								<div className='flex items-center justify-between gap-4 text-sm'>
									<div className='flex items-center gap-2'>
										<span className='text-muted-foreground'>Tax Rate</span>
										<FormField
											control={form.control}
											name='taxRate'
											render={({ field }) => (
												<FormItem>
													<FormControl>
														<Input
															type='number'
															min={0}
															max={100}
															step='0.01'
															placeholder='0'
															className='h-7 w-16 text-xs'
															value={field.value ?? ''}
															onChange={(e) =>
																field.onChange(
																	e.target.value === ''
																		? undefined
																		: parseFloat(e.target.value)
																)
															}
														/>
													</FormControl>
												</FormItem>
											)}
										/>
										<span className='text-muted-foreground'>%</span>
									</div>
									<span className='tabular-nums'>
										{formatAmount(taxAmount)}
									</span>
								</div>
								<div className='flex justify-between border-t pt-2 font-semibold'>
									<span>Total</span>
									<span className='tabular-nums'>{formatAmount(total)}</span>
								</div>
							</div>
						</div>
					</CardContent>
				</Card>

				{/* Payment: sits right after the totals it pays off */}
				<Card>
					<CardHeader>
						<CardTitle className='text-base'>Payment (optional)</CardTitle>
						<CardDescription>
							Shown on the invoice beside the balance due. Upload the
							QR your bank or e-wallet gives you, add a link, or both.
						</CardDescription>
					</CardHeader>
					<CardContent className='grid grid-cols-1 items-start gap-6 sm:grid-cols-[auto_1fr]'>
						<div className='space-y-2'>
							<Label>QR code</Label>
							<PaymentQrUpload
								value={qrImage}
								onChange={setQrImage}
								disabled={isPending}
							/>
						</div>
						<FormField
							control={form.control}
							name='paymentLink'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Payment link</FormLabel>
									<FormControl>
										<Input
											type='url'
											placeholder='https://...'
											{...field}
										/>
									</FormControl>
									<p className='text-xs text-muted-foreground'>
										Wise, PayPal, Stripe or any gateway. With no
										uploaded QR, one is made from this link.
									</p>
									<FormMessage />
								</FormItem>
							)}
						/>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle className='text-base'>Notes (optional)</CardTitle>
					</CardHeader>
					<CardContent>
						<FormField
							control={form.control}
							name='notes'
							render={({ field }) => (
								<FormItem>
									<FormControl>
										<Textarea
											aria-label='Notes'
											placeholder='Payment terms, thank-you note, or anything else...'
											rows={4}
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</CardContent>
				</Card>

				<div className='flex gap-3'>
					<Button
						type='button'
						variant='outline'
						onClick={() => router.push('/invoices')}
					>
						Cancel
					</Button>
					<Button type='submit' disabled={isPending}>
						{isPending && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
						{mode === 'edit' ? 'Save Changes' : 'Create Invoice'}
					</Button>
				</div>
			</form>
		</Form>
	);
}
