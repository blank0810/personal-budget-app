const ONES = [
	'',
	'one',
	'two',
	'three',
	'four',
	'five',
	'six',
	'seven',
	'eight',
	'nine',
	'ten',
	'eleven',
	'twelve',
	'thirteen',
	'fourteen',
	'fifteen',
	'sixteen',
	'seventeen',
	'eighteen',
	'nineteen',
];
const TENS = [
	'',
	'',
	'twenty',
	'thirty',
	'forty',
	'fifty',
	'sixty',
	'seventy',
	'eighty',
	'ninety',
];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

function underThousandToWords(n: number): string {
	const hundreds = Math.floor(n / 100);
	const rest = n % 100;
	const parts: string[] = [];
	if (hundreds) parts.push(`${ONES[hundreds]} hundred`);
	if (rest < 20) {
		if (rest) parts.push(ONES[rest]);
	} else {
		const ones = rest % 10;
		parts.push(ones ? `${TENS[Math.floor(rest / 10)]}-${ONES[ones]}` : TENS[Math.floor(rest / 10)]);
	}
	return parts.join(' ');
}

/** English words for a non-negative whole number, e.g. 1120 → "one thousand one hundred twenty". */
export function integerToWords(value: number): string {
	if (value === 0) return 'zero';
	const groups: string[] = [];
	let rest = value;
	for (let scale = 0; rest > 0; scale++) {
		const group = rest % 1000;
		if (group) {
			groups.unshift(
				SCALES[scale]
					? `${underThousandToWords(group)} ${SCALES[scale]}`
					: underThousandToWords(group)
			);
		}
		rest = Math.floor(rest / 1000);
	}
	return groups.join(' ');
}

function titleCase(text: string): string {
	return text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

/**
 * The amount written out the way a formal invoice or cheque states it:
 * "One Thousand One Hundred Twenty and 00/100 Philippine Pesos Only".
 * The minor unit follows the currency (none for JPY), and the currency name
 * comes from Intl so every ISO code reads correctly without a lookup table.
 */
export function amountInWords(amount: number, currency: string): string {
	const format = new Intl.NumberFormat('en', {
		style: 'currency',
		currency,
		currencyDisplay: 'name',
	});
	const fractionDigits = format.resolvedOptions().maximumFractionDigits ?? 2;
	const factor = 10 ** fractionDigits;
	const minorUnits = Math.round(Math.abs(amount) * factor);
	const major = Math.floor(minorUnits / factor);
	const minor = minorUnits % factor;
	const currencyName =
		format.formatToParts(Math.abs(amount)).find((part) => part.type === 'currency')
			?.value ?? currency;

	const fraction =
		fractionDigits > 0
			? ` and ${String(minor).padStart(fractionDigits, '0')}/${factor}`
			: '';
	return `${titleCase(integerToWords(major))}${fraction} ${titleCase(currencyName)} Only`;
}
