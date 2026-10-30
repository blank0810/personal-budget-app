import { describe, expect, it } from 'vitest';
import { amountInWords, integerToWords } from './amount-in-words';

describe('integerToWords', () => {
	it.each([
		[0, 'zero'],
		[7, 'seven'],
		[13, 'thirteen'],
		[40, 'forty'],
		[99, 'ninety-nine'],
		[100, 'one hundred'],
		[1120, 'one thousand one hundred twenty'],
		[20_005, 'twenty thousand five'],
		[1_000_000, 'one million'],
		[9_999_999_999, 'nine billion nine hundred ninety-nine million nine hundred ninety-nine thousand nine hundred ninety-nine'],
	])('%i → %s', (value, words) => {
		expect(integerToWords(value)).toBe(words);
	});
});

describe('amountInWords', () => {
	it('states pesos with centavos as a fraction of 100', () => {
		expect(amountInWords(1120, 'PHP')).toBe(
			'One Thousand One Hundred Twenty and 00/100 Philippine Pesos Only'
		);
	});

	it('keeps the cents exact for amounts that are inexact in binary', () => {
		expect(amountInWords(0.1 + 0.2, 'USD')).toBe(
			'Zero and 30/100 US Dollars Only'
		);
		expect(amountInWords(1234.56, 'USD')).toBe(
			'One Thousand Two Hundred Thirty-Four and 56/100 US Dollars Only'
		);
	});

	it('drops the fraction for a currency with no minor unit', () => {
		expect(amountInWords(5000, 'JPY')).toBe('Five Thousand Japanese Yen Only');
	});
});
