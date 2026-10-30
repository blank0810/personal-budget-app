'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { Loader2, QrCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Longest side sent up; the server re-encodes to the same bound. */
const MAX_SIDE = 1024;
/** Keeps the whole save well under the 1 MB server-action body cap. */
const MAX_DATA_URI_LENGTH = 600_000;

/**
 * Downscale onto a white canvas so the upload stays small. PNG keeps QR edges
 * crisp; a photo of a QR that bloats as PNG falls back to high-quality JPEG.
 */
async function fileToQrDataUri(file: File): Promise<string> {
	const bitmap = await createImageBitmap(file);
	try {
		let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
		for (let attempt = 0; attempt < 4; attempt++) {
			const canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(bitmap.width * scale));
			canvas.height = Math.max(1, Math.round(bitmap.height * scale));
			const context = canvas.getContext('2d');
			if (!context) break;
			context.fillStyle = '#ffffff';
			context.fillRect(0, 0, canvas.width, canvas.height);
			context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

			const png = canvas.toDataURL('image/png');
			if (png.length <= MAX_DATA_URI_LENGTH) return png;
			const jpeg = canvas.toDataURL('image/jpeg', 0.92);
			if (jpeg.length <= MAX_DATA_URI_LENGTH) return jpeg;
			scale *= 0.75;
		}
		throw new Error('Image could not be reduced');
	} finally {
		bitmap.close();
	}
}

interface PaymentQrUploadProps {
	/** Data URI of the current QR image, or null for none. */
	value: string | null;
	onChange: (value: string | null) => void;
	disabled?: boolean;
}

/** Square drop target that previews the QR exactly as it will print. */
export function PaymentQrUpload({
	value,
	onChange,
	disabled,
}: PaymentQrUploadProps) {
	const inputRef = useRef<HTMLInputElement>(null);
	const [isReading, setIsReading] = useState(false);
	const [isDragging, setIsDragging] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function handleFile(file: File | undefined) {
		if (!file) return;
		setError(null);
		if (!ACCEPTED_TYPES.includes(file.type)) {
			setError('Use a PNG, JPG or WebP image.');
			return;
		}
		if (file.size > MAX_FILE_BYTES) {
			setError('Image must be under 10 MB.');
			return;
		}

		setIsReading(true);
		try {
			onChange(await fileToQrDataUri(file));
		} catch {
			setError("Couldn't read that image. Try another file.");
		} finally {
			setIsReading(false);
			// Let the same file be picked again after a Remove.
			if (inputRef.current) inputRef.current.value = '';
		}
	}

	function openPicker() {
		inputRef.current?.click();
	}

	return (
		<div className='space-y-1.5'>
			<input
				ref={inputRef}
				type='file'
				accept={ACCEPTED_TYPES.join(',')}
				className='sr-only'
				tabIndex={-1}
				aria-hidden
				disabled={disabled}
				onChange={(event) => handleFile(event.target.files?.[0])}
			/>
			<button
				type='button'
				onClick={openPicker}
				disabled={disabled || isReading}
				aria-label={value ? 'Replace QR code image' : 'Upload QR code image'}
				onDragOver={(event) => {
					event.preventDefault();
					setIsDragging(true);
				}}
				onDragLeave={() => setIsDragging(false)}
				onDrop={(event) => {
					event.preventDefault();
					setIsDragging(false);
					handleFile(event.dataTransfer.files?.[0]);
				}}
				className={cn(
					'relative flex size-32 items-center justify-center overflow-hidden rounded-lg border transition-colors outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
					// White behind the image, like paper: scanners need dark-on-light.
					value
						? 'border-border bg-white'
						: 'border-dashed border-muted-foreground/40 bg-muted/30 hover:border-primary/60 hover:bg-muted/60',
					isDragging && 'border-primary bg-primary/5'
				)}
			>
				{value ? (
					<Image
						src={value}
						alt='QR code preview'
						fill
						unoptimized
						className='object-contain p-1.5'
					/>
				) : (
					<span className='flex flex-col items-center gap-1.5 px-3 text-center'>
						<QrCode className='size-6 text-muted-foreground' aria-hidden />
						<span className='text-xs font-medium'>Upload QR</span>
						<span className='text-[11px] leading-tight text-muted-foreground'>
							or drop an image
						</span>
					</span>
				)}
				{isReading && (
					<span className='absolute inset-0 flex items-center justify-center bg-background/70'>
						<Loader2 className='size-5 animate-spin' aria-hidden />
					</span>
				)}
			</button>
			{value && (
				<div className='flex gap-1'>
					<Button
						type='button'
						variant='ghost'
						size='sm'
						className='h-7 px-2 text-xs'
						onClick={openPicker}
						disabled={disabled || isReading}
					>
						Replace
					</Button>
					<Button
						type='button'
						variant='ghost'
						size='sm'
						className='h-7 px-2 text-xs text-muted-foreground hover:text-destructive'
						onClick={() => {
							setError(null);
							onChange(null);
						}}
						disabled={disabled || isReading}
					>
						Remove
					</Button>
				</div>
			)}
			{error && (
				<p role='alert' className='text-xs text-destructive'>
					{error}
				</p>
			)}
		</div>
	);
}
