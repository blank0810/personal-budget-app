import QRCode from 'qrcode';

const QR_SIZE = 256;

/** Generate a base64 PNG data URI QR for a URL, or null if none/invalid. */
export async function urlToQrDataUri(url: string | null | undefined): Promise<string | null> {
	if (!url) return null;
	try {
		return await QRCode.toDataURL(url, { margin: 1, width: QR_SIZE });
	} catch {
		return null;
	}
}

/** Base64 data URI for stored PNG bytes (an uploaded QR code). */
export function pngToDataUri(png: Uint8Array): string {
	return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

/**
 * The one QR an invoice shows. An uploaded code (GCash, Maya, bank QR) wins
 * over one generated from the payment link, so a client never has to pick
 * between two codes; the link itself stays clickable beside it.
 */
export async function invoicePaymentQr(invoice: {
	paymentLink: string | null;
	qrCode?: { image: Uint8Array } | null;
}): Promise<string | null> {
	if (invoice.qrCode) return pngToDataUri(invoice.qrCode.image);
	return urlToQrDataUri(invoice.paymentLink);
}
