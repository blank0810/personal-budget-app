import { describe, expect, it } from 'vitest';
import { invoicePaymentQr, pngToDataUri } from './qr';

describe('invoicePaymentQr', () => {
	it('prefers the uploaded QR over one generated from the link', async () => {
		const image = Buffer.from('uploaded');

		await expect(
			invoicePaymentQr({
				paymentLink: 'https://pay.example.com/i/42',
				qrCode: { image },
			})
		).resolves.toBe(pngToDataUri(image));
	});

	it('generates a QR from the link when nothing was uploaded', async () => {
		const qr = await invoicePaymentQr({
			paymentLink: 'https://pay.example.com/i/42',
			qrCode: null,
		});

		expect(qr).toMatch(/^data:image\/png;base64,/);
	});

	it('returns null with neither an upload nor a link', async () => {
		await expect(
			invoicePaymentQr({ paymentLink: null, qrCode: null })
		).resolves.toBeNull();
	});
});
