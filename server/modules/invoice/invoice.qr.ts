import sharp from 'sharp';

/** Longest side a stored QR keeps: crisp enough to scan from a printed page. */
const QR_MAX_SIDE = 1024;

/** Refuse decode bombs before sharp allocates for them (~40 megapixels). */
const QR_MAX_INPUT_PIXELS = 40_000_000;

const UNREADABLE_QR_ERROR =
	'Could not read the QR code image. Upload a PNG, JPG or WebP file.';

/**
 * Sniff the real format from magic bytes. The data URI's declared MIME type is
 * client-controlled, and sharp also decodes SVG, GIF and TIFF, so only these
 * three raster formats are ever handed to it.
 */
function isAllowedRaster(bytes: Buffer): boolean {
	const isPng =
		bytes.length > 8 &&
		bytes
			.subarray(0, 8)
			.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
	const isJpeg =
		bytes.length > 3 &&
		bytes[0] === 0xff &&
		bytes[1] === 0xd8 &&
		bytes[2] === 0xff;
	const isWebp =
		bytes.length > 12 &&
		bytes.toString('ascii', 0, 4) === 'RIFF' &&
		bytes.toString('ascii', 8, 12) === 'WEBP';
	return isPng || isJpeg || isWebp;
}

/**
 * Decode an uploaded QR data URI and re-encode it as a clean PNG.
 * Re-encoding is the safety step: whatever arrives, only pixels sharp could
 * decode are stored, with no metadata and no smuggled payload.
 */
export async function normalizeQrUpload(dataUri: string): Promise<Buffer> {
	const bytes = Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64');
	if (!isAllowedRaster(bytes)) {
		throw new Error(UNREADABLE_QR_ERROR);
	}

	try {
		return await sharp(bytes, { limitInputPixels: QR_MAX_INPUT_PIXELS })
			.rotate()
			.resize(QR_MAX_SIDE, QR_MAX_SIDE, {
				fit: 'inside',
				withoutEnlargement: true,
			})
			// QR scanners need dark-on-light; a transparent background renders
			// black-on-black in some viewers.
			.flatten({ background: '#ffffff' })
			.png({ compressionLevel: 9 })
			.toBuffer();
	} catch {
		throw new Error(UNREADABLE_QR_ERROR);
	}
}
