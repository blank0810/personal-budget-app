import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { normalizeQrUpload } from './invoice.qr';

const PNG_SIGNATURE = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

async function imageDataUri(
	format: 'png' | 'jpeg' | 'webp',
	width: number,
	height: number
): Promise<string> {
	const bytes = await sharp({
		create: { width, height, channels: 3, background: '#000000' },
	})
		.toFormat(format)
		.toBuffer();
	return `data:image/${format};base64,${bytes.toString('base64')}`;
}

describe('normalizeQrUpload', () => {
	it.each(['png', 'jpeg', 'webp'] as const)(
		're-encodes a %s upload as PNG',
		async (format) => {
			const output = await normalizeQrUpload(
				await imageDataUri(format, 40, 40)
			);

			expect(output.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
			const meta = await sharp(output).metadata();
			expect(meta.format).toBe('png');
			expect(meta.width).toBe(40);
		}
	);

	it('shrinks a large upload to at most 1024px on its longest side', async () => {
		const output = await normalizeQrUpload(
			await imageDataUri('png', 3000, 1500)
		);

		const meta = await sharp(output).metadata();
		expect(meta.width).toBe(1024);
		expect(meta.height).toBe(512);
	});

	it('flattens transparency onto white so the code stays scannable', async () => {
		const transparent = await sharp({
			create: {
				width: 4,
				height: 4,
				channels: 4,
				background: { r: 0, g: 0, b: 0, alpha: 0 },
			},
		})
			.png()
			.toBuffer();

		const output = await normalizeQrUpload(
			`data:image/png;base64,${transparent.toString('base64')}`
		);

		const { data, info } = await sharp(output)
			.raw()
			.toBuffer({ resolveWithObject: true });
		expect(info.channels).toBe(3);
		expect([...data.subarray(0, 3)]).toEqual([255, 255, 255]);
	});

	it('rejects an SVG even when labelled as PNG', async () => {
		const svg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>'
		);

		await expect(
			normalizeQrUpload(`data:image/png;base64,${svg.toString('base64')}`)
		).rejects.toThrow('Could not read the QR code image');
	});

	it('rejects bytes that only start like a PNG', async () => {
		const truncated = Buffer.concat([PNG_SIGNATURE, Buffer.from('garbage')]);

		await expect(
			normalizeQrUpload(
				`data:image/png;base64,${truncated.toString('base64')}`
			)
		).rejects.toThrow('Could not read the QR code image');
	});
});
