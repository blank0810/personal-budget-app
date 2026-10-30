import { auth } from '@/auth';
import { redirect, notFound } from 'next/navigation';
import { InvoiceService } from '@/server/modules/invoice/invoice.service';
import { InvoiceDetail } from '@/components/modules/invoice/InvoiceDetail';
import type { InvoiceWithDetails } from '@/components/modules/invoice/InvoiceDetail';
import { serialize } from '@/lib/serialization';
import { invoicePaymentQr } from '@/lib/qr';

interface InvoiceDetailPageProps {
	params: Promise<{ id: string }>;
}

export default async function InvoiceDetailPage({
	params,
}: InvoiceDetailPageProps) {
	const session = await auth();
	if (!session?.user?.id) redirect('/login');

	const { id } = await params;

	const invoice = await InvoiceService.getById(session.user.id, id);

	if (!invoice) notFound();

	// Raw image bytes must not reach serialize(); the view gets a data URI.
	const { qrCode: _qrCode, ...invoiceFields } = invoice;
	const serialized = serialize(invoiceFields) as Record<string, unknown>;

	const user = serialized.user as
		| {
				name?: string | null;
				email?: string | null;
				phoneNumber?: string | null;
				businessName?: string | null;
				businessAddress?: string | null;
				businessTaxId?: string | null;
				paymentInstructions?: string | null;
		  }
		| null
		| undefined;
	// Hoist the sender's details so the preview's letterhead matches the PDF
	const invoiceWithDetails: InvoiceWithDetails = {
		...(serialized as unknown as InvoiceWithDetails),
		userName: user?.name ?? null,
		userEmail: user?.email ?? null,
		userPhone: user?.phoneNumber ?? null,
		businessName: user?.businessName ?? null,
		businessAddress: user?.businessAddress ?? null,
		businessTaxId: user?.businessTaxId ?? null,
		paymentInstructions: user?.paymentInstructions ?? null,
	};

	// Uploaded QR first, else one generated from the payment link
	const paymentQr = await invoicePaymentQr(invoice);

	return (
		<div className='container mx-auto py-6 md:py-10'>
			<InvoiceDetail invoice={invoiceWithDetails} paymentQr={paymentQr} />
		</div>
	);
}
