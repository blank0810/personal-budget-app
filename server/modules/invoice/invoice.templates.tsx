/* eslint-disable jsx-a11y/alt-text -- @react-pdf/renderer Image does not support an alt prop. */
import React from 'react';
import {
	Document,
	Page,
	Text,
	View,
	StyleSheet,
	Font,
	Image,
	Link,
	renderToBuffer,
} from '@react-pdf/renderer';
import { getCurrencyConfig } from '@/lib/currency';
import { billedPartyName, hasContactDetails } from '@/lib/invoice-party';
import { amountInWords } from '@/lib/amount-in-words';
import { letterheadName, paymentTerms } from '@/lib/invoice-document';
import path from 'path';

// Register fonts from local files (same as report.templates.tsx)
const fontsDir = path.join(process.cwd(), 'public', 'fonts');

Font.register({
	family: 'DM Serif Display',
	src: path.join(fontsDir, 'DMSerifDisplay-Regular.ttf'),
});

Font.register({
	family: 'DM Sans',
	fonts: [
		{
			src: path.join(fontsDir, 'DMSans-Regular.ttf'),
			fontWeight: 400,
		},
		{
			src: path.join(fontsDir, 'DMSans-Medium.ttf'),
			fontWeight: 500,
		},
		{
			src: path.join(fontsDir, 'DMSans-Bold.ttf'),
			fontWeight: 700,
		},
	],
});

// Currency-symbol fallback. DM Sans has no glyph for several currency signs
// (₱ peso, ₩ won, ฿ baht), which causes the symbol to render with zero advance
// width and collide with the first digit of the amount. This subset font (built
// from DejaVu Sans, Currency Symbols block + ฿) supplies only those glyphs.
// react-pdf resolves a fontFamily array as a per-glyph fallback, so DM Sans
// still renders everything it covers and only the missing signs fall through.
// Registered across weights so bold amounts don't lose the fallback.
const CURRENCY_FALLBACK = 'Currency Fallback';
Font.register({
	family: CURRENCY_FALLBACK,
	fonts: [
		{ src: path.join(fontsDir, 'CurrencyFallback.ttf'), fontWeight: 400 },
		{ src: path.join(fontsDir, 'CurrencyFallback.ttf'), fontWeight: 500 },
		{ src: path.join(fontsDir, 'CurrencyFallback.ttf'), fontWeight: 700 },
	],
});

const BODY_FONT = ['DM Sans', CURRENCY_FALLBACK];

// Colors — formal black-and-white document palette
const INK = '#111111';
const TEXT_MUTED = '#6b7280';
const TEXT_SECONDARY = '#4b5563';
const RULE_LIGHT = '#d4d4d4';
const PAYMENT_BG = '#f9fafb';
const WHITE = '#ffffff';
const GREEN = '#16a34a';
const RED = '#dc2626';
const GRAY_STAMP = '#9ca3af';

/** Right-hand column shared by the details block and the amount-due panel. */
const SIDE_COL_WIDTH = 200;

const label = {
	fontSize: 7.5,
	fontWeight: 700,
	color: TEXT_MUTED,
	textTransform: 'uppercase',
	letterSpacing: 0.9,
} as const;

const styles = StyleSheet.create({
	page: {
		fontFamily: BODY_FONT,
		fontSize: 10,
		color: INK,
		paddingTop: 44,
		paddingBottom: 56,
		paddingHorizontal: 48,
		backgroundColor: WHITE,
	},
	// --- Letterhead ---
	header: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'flex-start',
	},
	letterhead: {
		flex: 1,
		paddingRight: 24,
	},
	letterheadName: {
		fontFamily: 'DM Serif Display',
		fontSize: 20,
		color: INK,
		lineHeight: 1.15,
		marginBottom: 4,
	},
	letterheadLine: {
		fontSize: 8.5,
		color: TEXT_SECONDARY,
		lineHeight: 1.55,
	},
	documentTitle: {
		fontFamily: 'DM Serif Display',
		fontSize: 28,
		letterSpacing: 5,
		color: INK,
		lineHeight: 1,
	},
	// Ruled details table: number, dates, terms, currency
	detailsTable: {
		width: SIDE_COL_WIDTH,
		borderTopWidth: 1.5,
		borderTopColor: INK,
		borderBottomWidth: 0.75,
		borderBottomColor: INK,
	},
	detailsRow: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		paddingVertical: 3.5,
		borderBottomWidth: 0.5,
		borderBottomColor: RULE_LIGHT,
	},
	detailsRowLast: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		paddingVertical: 3.5,
	},
	detailsLabel: {
		fontSize: 8,
		color: TEXT_MUTED,
	},
	detailsValue: {
		fontSize: 8.5,
		fontWeight: 500,
		color: INK,
	},
	// Double rule under the letterhead, the classic formal-document divider
	doubleRule: {
		marginTop: 14,
		marginBottom: 16,
		borderTopWidth: 2,
		borderTopColor: INK,
		paddingTop: 1.5,
	},
	doubleRuleInner: {
		borderTopWidth: 0.5,
		borderTopColor: INK,
	},
	// --- Bill To (left) + invoice details (right) ---
	partyRow: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'flex-start',
		marginBottom: 18,
	},
	partyCol: {
		flex: 1,
		paddingRight: 24,
	},
	sectionLabel: {
		...label,
		marginBottom: 6,
	},
	partyName: {
		fontSize: 12,
		fontWeight: 700,
		color: INK,
		marginBottom: 2,
	},
	partyDetail: {
		fontSize: 9,
		color: TEXT_SECONDARY,
		lineHeight: 1.5,
	},
	attnLine: {
		fontSize: 9,
		fontWeight: 500,
		color: INK,
		marginTop: 4,
	},
	// --- Line items ---
	table: {
		marginBottom: 20,
		borderBottomWidth: 1,
		borderBottomColor: INK,
	},
	tableHeader: {
		flexDirection: 'row',
		backgroundColor: INK,
		paddingVertical: 6,
		paddingHorizontal: 8,
	},
	tableHeaderText: {
		fontSize: 7.5,
		fontWeight: 700,
		color: WHITE,
		textTransform: 'uppercase',
		letterSpacing: 0.6,
	},
	tableRow: {
		flexDirection: 'row',
		paddingVertical: 7,
		paddingHorizontal: 8,
		borderBottomWidth: 0.5,
		borderBottomColor: RULE_LIGHT,
	},
	tableRowLast: {
		flexDirection: 'row',
		paddingVertical: 7,
		paddingHorizontal: 8,
	},
	colNo: { width: 22 },
	colDate: { width: 66 },
	colDesc: { flex: 1, paddingRight: 8 },
	colQty: { width: 44, textAlign: 'right' },
	colRate: { width: 78, textAlign: 'right' },
	colAmount: { width: 84, textAlign: 'right' },
	cellText: {
		fontSize: 9,
		color: TEXT_SECONDARY,
		lineHeight: 1.45,
	},
	cellTextStrong: {
		fontSize: 9,
		fontWeight: 700,
		color: INK,
	},
	// --- Summary row: words + notes (left), totals (right) ---
	summaryRow: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'flex-start',
		marginBottom: 14,
	},
	summaryLeft: {
		flex: 1,
		paddingRight: 28,
	},
	totalsBox: {
		width: SIDE_COL_WIDTH + 20,
	},
	totalRow: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		paddingVertical: 3.5,
		paddingHorizontal: 8,
	},
	totalLabel: {
		fontSize: 9,
		color: TEXT_SECONDARY,
	},
	totalValue: {
		fontSize: 9,
		fontWeight: 500,
		color: INK,
	},
	totalRule: {
		borderTopWidth: 0.75,
		borderTopColor: INK,
		marginTop: 4,
		marginBottom: 2,
	},
	grandTotalLabel: {
		fontSize: 10.5,
		fontWeight: 700,
		color: INK,
	},
	grandTotalValue: {
		fontSize: 10.5,
		fontWeight: 700,
		color: INK,
	},
	// The one number the reader acts on gets the only solid band on the page
	amountDueBand: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		backgroundColor: INK,
		paddingVertical: 7,
		paddingHorizontal: 8,
		marginTop: 6,
	},
	amountDueBandText: {
		fontSize: 10.5,
		fontWeight: 700,
		color: WHITE,
	},
	// --- Amount in words ---
	wordsBlock: {
		borderLeftWidth: 2,
		borderLeftColor: INK,
		paddingLeft: 8,
		paddingVertical: 2,
		marginBottom: 14,
	},
	wordsText: {
		fontSize: 9,
		fontWeight: 500,
		color: INK,
		lineHeight: 1.45,
	},
	// --- Notes ---
	notesText: {
		fontSize: 9,
		color: TEXT_SECONDARY,
		lineHeight: 1.55,
	},
	// --- Closing: thanks (left) + signature (right) ---
	closingRow: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'flex-end',
		marginTop: 26,
	},
	thanksText: {
		fontFamily: 'DM Serif Display',
		fontSize: 12,
		color: INK,
	},
	signatureBlock: {
		width: SIDE_COL_WIDTH,
		alignItems: 'center',
	},
	signatureLine: {
		alignSelf: 'stretch',
		borderTopWidth: 0.75,
		borderTopColor: INK,
		marginBottom: 4,
	},
	signatureName: {
		fontSize: 9,
		fontWeight: 700,
		color: INK,
	},
	signatureCaption: {
		fontSize: 7.5,
		color: TEXT_MUTED,
		marginTop: 1,
	},
	// --- How to pay: one full-width row, QR first, then each method ---
	paymentBox: {
		backgroundColor: PAYMENT_BG,
		borderWidth: 0.75,
		borderColor: RULE_LIGHT,
		paddingVertical: 12,
		paddingHorizontal: 14,
	},
	paymentMethods: {
		flexDirection: 'row',
		alignItems: 'flex-start',
	},
	paymentQrCol: {
		alignItems: 'center',
		marginRight: 16,
	},
	// 84pt (~30mm) keeps a dense e-wallet QR scannable from paper
	paymentQrFrame: {
		backgroundColor: WHITE,
		borderWidth: 0.75,
		borderColor: RULE_LIGHT,
		padding: 4,
	},
	paymentQrImage: {
		width: 84,
		height: 84,
		objectFit: 'contain',
	},
	paymentQrCaption: {
		fontSize: 8,
		fontWeight: 700,
		color: INK,
		marginTop: 5,
	},
	paymentQrHint: {
		fontSize: 7,
		color: TEXT_MUTED,
		marginTop: 1,
	},
	paymentMethod: {
		flex: 1,
		paddingRight: 12,
	},
	paymentMethodLabel: {
		fontSize: 8,
		fontWeight: 700,
		color: INK,
		marginBottom: 3,
	},
	paymentText: {
		fontSize: 9,
		color: TEXT_SECONDARY,
		lineHeight: 1.55,
	},
	paymentLinkText: {
		fontSize: 8.5,
		color: TEXT_SECONDARY,
		lineHeight: 1.5,
		textDecoration: 'underline',
	},
	// --- Footer ---
	footer: {
		position: 'absolute',
		bottom: 28,
		left: 48,
		right: 48,
		borderTopWidth: 0.75,
		borderTopColor: INK,
		paddingTop: 6,
		flexDirection: 'row',
		justifyContent: 'space-between',
	},
	footerText: {
		fontSize: 7,
		color: TEXT_MUTED,
	},
	// --- Status Stamps ---
	stampContainer: {
		position: 'absolute',
		top: 0,
		left: 0,
		right: 0,
		bottom: 0,
		justifyContent: 'center',
		alignItems: 'center',
	},
	stampBorder: {
		paddingHorizontal: 32,
		paddingVertical: 12,
		borderWidth: 4,
		borderRadius: 6,
		opacity: 0.12,
		transform: 'rotate(-12deg)',
	},
	stampText: {
		fontFamily: 'DM Sans',
		fontSize: 64,
		fontWeight: 700,
		letterSpacing: 8,
	},
	// Draft watermark — centered like the other stamps, just borderless + fainter
	draftWatermark: {
		transform: 'rotate(-12deg)',
		opacity: 0.06,
	},
	draftWatermarkText: {
		fontFamily: 'DM Sans',
		fontSize: 96,
		fontWeight: 700,
		color: INK,
		letterSpacing: 12,
	},
});

// --- Types ---

interface InvoiceLineItemData {
	id: string;
	description: string;
	quantity: number;
	unitPrice: number;
	amount: number;
	date: Date | null;
	sortOrder: number;
}

interface InvoicePDFData {
	id: string;
	invoiceNumber: string;
	status: string;
	variant?: 'invoice' | 'receipt';
	userName: string | null;
	userEmail: string | null;
	userPhone: string | null;
	businessName: string | null;
	businessAddress: string | null;
	businessTaxId: string | null;
	paymentInstructions: string | null;
	paymentLink?: string | null;
	paymentQr?: string | null;
	companyName: string | null;
	companyAddress: string | null;
	companyTaxId: string | null;
	companyEmail: string | null;
	companyPhone: string | null;
	clientName: string | null;
	clientEmail: string | null;
	clientAddress: string | null;
	clientPhone: string | null;
	issueDate: Date;
	dueDate: Date;
	subtotal: number;
	taxRate: number | null;
	taxAmount: number;
	totalAmount: number;
	notes: string | null;
	paidAt: Date | null;
	lineItems: InvoiceLineItemData[];
}

// --- Helpers ---

function createCurrencyFormatter(currencyCode: string) {
	const config = getCurrencyConfig(currencyCode);
	return (val: number): string =>
		new Intl.NumberFormat(config.locale, {
			style: 'currency',
			currency: currencyCode,
			minimumFractionDigits: 2,
			maximumFractionDigits: 2,
		})
			.format(val)
			// ja-JP emits the fullwidth yen sign (￥, U+FFE5), a CJK-block glyph
			// absent from DM Sans and the fallback. Normalize to the standard
			// half-width ¥ (U+00A5), which DM Sans renders and which reads better
			// in a Latin-typeset document.
			.replace(/￥/g, '¥');
}

function formatDate(date: Date): string {
	return new Date(date).toLocaleDateString('en-US', {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
	});
}

/** Render multi-line text (split on newlines) as stacked Text rows. */
function MultiLineText({
	text,
	style,
}: {
	text: string;
	style: (typeof styles)[keyof typeof styles];
}) {
	return (
		<>
			{text.split('\n').map((line, i) => (
				<Text key={i} style={style}>
					{line}
				</Text>
			))}
		</>
	);
}

// --- Section Components ---

function HeaderSection({ invoice }: { invoice: InvoicePDFData }) {
	const name = letterheadName(invoice);
	const showPersonUnderBrand =
		Boolean(invoice.businessName) &&
		Boolean(invoice.userName) &&
		invoice.userName !== invoice.businessName;
	const contact = [invoice.userEmail, invoice.userPhone]
		.filter(Boolean)
		.join('  ·  ');

	return (
		<View style={styles.header}>
			{/* Letterhead: who is billing, and how to reach them */}
			<View style={styles.letterhead}>
				{name ? <Text style={styles.letterheadName}>{name}</Text> : null}
				{showPersonUnderBrand ? (
					<Text style={styles.letterheadLine}>{invoice.userName}</Text>
				) : null}
				{invoice.businessAddress ? (
					<MultiLineText
						text={invoice.businessAddress}
						style={styles.letterheadLine}
					/>
				) : null}
				{invoice.businessTaxId ? (
					<Text style={styles.letterheadLine}>
						Tax ID: {invoice.businessTaxId}
					</Text>
				) : null}
				{contact ? (
					<Text style={styles.letterheadLine}>{contact}</Text>
				) : null}
			</View>
			<Text style={styles.documentTitle}>INVOICE</Text>
		</View>
	);
}

/** Ruled reference table: number, dates, terms, currency. */
function DetailsTable({
	invoice,
	currency,
}: {
	invoice: InvoicePDFData;
	currency: string;
}) {
	const details: [string, string][] = [
		['Invoice No.', invoice.invoiceNumber],
		['Date Issued', formatDate(invoice.issueDate)],
		['Due Date', formatDate(invoice.dueDate)],
		['Terms', paymentTerms(invoice.issueDate, invoice.dueDate)],
		...(invoice.paidAt
			? [['Date Paid', formatDate(invoice.paidAt)] as [string, string]]
			: []),
		['Currency', currency],
	];

	return (
		<View style={styles.detailsTable}>
			{details.map(([label, value], index) => (
				<View
					key={label}
					style={
						index === details.length - 1
							? styles.detailsRowLast
							: styles.detailsRow
					}
				>
					<Text style={styles.detailsLabel}>{label}</Text>
					<Text
						style={
							index === 0
								? { ...styles.detailsValue, fontWeight: 700 }
								: styles.detailsValue
						}
					>
						{value}
					</Text>
				</View>
			))}
		</View>
	);
}

function DoubleRule() {
	return (
		<View style={styles.doubleRule}>
			<View style={styles.doubleRuleInner} />
		</View>
	);
}

function StatusStamp({ status }: { status: string }) {
	if (status === 'DRAFT') {
		return (
			<View style={styles.stampContainer}>
				<View style={styles.draftWatermark}>
					<Text style={styles.draftWatermarkText}>DRAFT</Text>
				</View>
			</View>
		);
	}

	if (status === 'PAID') {
		return (
			<View style={styles.stampContainer}>
				<View style={{ ...styles.stampBorder, borderColor: GREEN }}>
					<Text style={{ ...styles.stampText, color: GREEN }}>
						PAID
					</Text>
				</View>
			</View>
		);
	}

	if (status === 'OVERDUE') {
		return (
			<View style={styles.stampContainer}>
				<View style={{ ...styles.stampBorder, borderColor: RED }}>
					<Text style={{ ...styles.stampText, fontSize: 56, letterSpacing: 6, color: RED }}>
						OVERDUE
					</Text>
				</View>
			</View>
		);
	}

	if (status === 'CANCELLED') {
		return (
			<View style={styles.stampContainer}>
				<View
					style={{ ...styles.stampBorder, borderColor: GRAY_STAMP }}
				>
					<Text
						style={{
							...styles.stampText,
							fontSize: 48,
							letterSpacing: 5,
							color: GRAY_STAMP,
						}}
					>
						CANCELLED
					</Text>
				</View>
			</View>
		);
	}

	// SENT status: no stamp
	return null;
}


function BillToSection({
	invoice,
	currency,
}: {
	invoice: InvoicePDFData;
	currency: string;
}) {
	const hasCompany = Boolean(invoice.companyName?.trim());
	const hasContact = hasContactDetails(invoice);

	return (
		<View style={styles.partyRow}>
			<View style={styles.partyCol}>
				<Text style={styles.sectionLabel}>Bill To</Text>
				<Text style={styles.partyName}>{billedPartyName(invoice)}</Text>
				{hasCompany ? (
					<>
						{invoice.companyAddress ? (
							<MultiLineText
								text={invoice.companyAddress}
								style={styles.partyDetail}
							/>
						) : null}
						{invoice.companyTaxId ? (
							<Text style={styles.partyDetail}>
								Tax ID: {invoice.companyTaxId}
							</Text>
						) : null}
						{invoice.companyEmail ? (
							<Text style={styles.partyDetail}>{invoice.companyEmail}</Text>
						) : null}
						{invoice.companyPhone ? (
							<Text style={styles.partyDetail}>{invoice.companyPhone}</Text>
						) : null}
						{hasContact ? (
							<>
								{invoice.clientName?.trim() ? (
									<Text style={styles.attnLine}>
										Attn: {invoice.clientName}
									</Text>
								) : null}
								{invoice.clientEmail ? (
									<Text style={styles.partyDetail}>{invoice.clientEmail}</Text>
								) : null}
								{invoice.clientPhone ? (
									<Text style={styles.partyDetail}>{invoice.clientPhone}</Text>
								) : null}
							</>
						) : null}
					</>
				) : (
					// No company: clientAddress is this invoice's only address. Newer
					// invoices never set it, but historical ones carry it here.
					<>
						{invoice.clientEmail ? (
							<Text style={styles.partyDetail}>{invoice.clientEmail}</Text>
						) : null}
						{invoice.clientPhone ? (
							<Text style={styles.partyDetail}>{invoice.clientPhone}</Text>
						) : null}
						{invoice.clientAddress ? (
							<MultiLineText
								text={invoice.clientAddress}
								style={styles.partyDetail}
							/>
						) : null}
					</>
				)}
			</View>
			<DetailsTable invoice={invoice} currency={currency} />
		</View>
	);
}

function LineItemsTable({
	lineItems,
	fmt,
}: {
	lineItems: InvoiceLineItemData[];
	fmt: (val: number) => string;
}) {
	const hasAnyDate = lineItems.some((item) => item.date != null);

	return (
		<View style={styles.table}>
			{/* Repeats at the top of every page the table spans */}
			<View style={styles.tableHeader} fixed>
				<Text style={{ ...styles.tableHeaderText, ...styles.colNo }}>#</Text>
				{hasAnyDate && (
					<Text style={{ ...styles.tableHeaderText, ...styles.colDate }}>
						Date
					</Text>
				)}
				<Text style={{ ...styles.tableHeaderText, ...styles.colDesc }}>
					Description
				</Text>
				<Text style={{ ...styles.tableHeaderText, ...styles.colQty }}>
					Qty
				</Text>
				<Text style={{ ...styles.tableHeaderText, ...styles.colRate }}>
					Unit Price
				</Text>
				<Text style={{ ...styles.tableHeaderText, ...styles.colAmount }}>
					Amount
				</Text>
			</View>

			{lineItems.map((item, index) => (
				<View
					key={item.id}
					style={
						index === lineItems.length - 1
							? styles.tableRowLast
							: styles.tableRow
					}
					wrap={false}
				>
					<Text style={{ ...styles.cellText, ...styles.colNo }}>
						{index + 1}
					</Text>
					{hasAnyDate && (
						<Text style={{ ...styles.cellText, ...styles.colDate }}>
							{item.date ? formatDate(item.date) : ''}
						</Text>
					)}
					<View style={styles.colDesc}>
						<MultiLineText
							text={item.description}
							style={{ ...styles.cellText, color: INK }}
						/>
					</View>
					<Text style={{ ...styles.cellText, ...styles.colQty }}>
						{item.quantity}
					</Text>
					<Text style={{ ...styles.cellText, ...styles.colRate }}>
						{fmt(item.unitPrice)}
					</Text>
					<Text style={{ ...styles.cellTextStrong, ...styles.colAmount }}>
						{fmt(item.amount)}
					</Text>
				</View>
			))}
		</View>
	);
}

function TotalsBox({
	invoice,
	currency,
	fmt,
}: {
	invoice: InvoicePDFData;
	currency: string;
	fmt: (val: number) => string;
}) {
	const isPaid = invoice.status === 'PAID';
	const isCancelled = invoice.status === 'CANCELLED';

	return (
		<View style={styles.totalsBox}>
			<View style={styles.totalRow}>
				<Text style={styles.totalLabel}>Subtotal</Text>
				<Text style={styles.totalValue}>{fmt(invoice.subtotal)}</Text>
			</View>
			{invoice.taxRate != null && invoice.taxRate > 0 && (
				<View style={styles.totalRow}>
					<Text style={styles.totalLabel}>Tax ({invoice.taxRate}%)</Text>
					<Text style={styles.totalValue}>{fmt(invoice.taxAmount)}</Text>
				</View>
			)}
			<View style={styles.totalRule} />
			<View style={styles.totalRow}>
				<Text style={styles.grandTotalLabel}>Total</Text>
				<Text style={styles.grandTotalValue}>{fmt(invoice.totalAmount)}</Text>
			</View>
			{isPaid && (
				<>
					<View style={styles.totalRow}>
						<Text style={{ ...styles.totalLabel, color: GREEN }}>
							Amount Paid
						</Text>
						<Text style={{ ...styles.totalValue, color: GREEN }}>
							-{fmt(invoice.totalAmount)}
						</Text>
					</View>
					<View style={styles.amountDueBand}>
						<Text style={styles.amountDueBandText}>
							Balance Due ({currency})
						</Text>
						<Text style={styles.amountDueBandText}>{fmt(0)}</Text>
					</View>
				</>
			)}
			{!isPaid && !isCancelled && (
				<View style={styles.amountDueBand}>
					<Text style={styles.amountDueBandText}>
						Amount Due ({currency})
					</Text>
					<Text style={styles.amountDueBandText}>
						{fmt(invoice.totalAmount)}
					</Text>
				</View>
			)}
		</View>
	);
}

const URL_LINE_CHARS = 34;
const URL_SEPARATORS = ['/', '?', '&', '=', '.', '-', '#'];

/**
 * Pre-split a URL into lines that fit the payment box. react-pdf breaks a word
 * only by inserting "-", and a hyphen printed inside a URL gets typed. Lines
 * prefer to end after a separator; the Link's src keeps the clean URL.
 */
function urlLines(url: string): string {
	const lines: string[] = [];
	let rest = url;
	while (rest.length > URL_LINE_CHARS) {
		const head = rest.slice(0, URL_LINE_CHARS);
		const cut = Math.max(...URL_SEPARATORS.map((c) => head.lastIndexOf(c)));
		const end = cut >= URL_LINE_CHARS / 2 ? cut + 1 : URL_LINE_CHARS;
		lines.push(rest.slice(0, end));
		rest = rest.slice(end);
	}
	lines.push(rest);
	return lines.join('\n');
}

const noHyphenation = (word: string) => [word];

/** One row under the totals: the QR, then each other way to pay. */
function HowToPayBox({ invoice }: { invoice: InvoicePDFData }) {
	const { paymentQr, paymentLink, paymentInstructions } = invoice;

	return (
		<View style={styles.paymentBox} wrap={false}>
			<Text style={styles.sectionLabel}>How to pay</Text>
			<View style={styles.paymentMethods}>
				{paymentQr ? (
					<View style={styles.paymentQrCol}>
						<View style={styles.paymentQrFrame}>
							<Image src={paymentQr} style={styles.paymentQrImage} />
						</View>
						<Text style={styles.paymentQrCaption}>Scan to pay</Text>
						<Text style={styles.paymentQrHint}>
							Banking app, e-wallet or camera
						</Text>
					</View>
				) : null}
				{paymentLink ? (
					<View style={styles.paymentMethod}>
						<Text style={styles.paymentMethodLabel}>Pay online</Text>
						<Text
							style={styles.paymentLinkText}
							hyphenationCallback={noHyphenation}
						>
							<Link src={paymentLink}>{urlLines(paymentLink)}</Link>
						</Text>
					</View>
				) : null}
				{paymentInstructions ? (
					<View style={styles.paymentMethod}>
						{paymentQr || paymentLink ? (
							<Text style={styles.paymentMethodLabel}>Other options</Text>
						) : null}
						<MultiLineText
							text={paymentInstructions}
							style={styles.paymentText}
						/>
					</View>
				) : null}
			</View>
		</View>
	);
}

/** Words and notes beside the totals they explain. */
function SummarySection({
	invoice,
	currency,
	fmt,
}: {
	invoice: InvoicePDFData;
	currency: string;
	fmt: (val: number) => string;
}) {
	const showWords = invoice.status !== 'CANCELLED';

	return (
		<View style={styles.summaryRow} wrap={false}>
			<View style={styles.summaryLeft}>
				{showWords ? (
					<View style={styles.wordsBlock}>
						<Text style={{ ...styles.sectionLabel, marginBottom: 3 }}>
							Amount in words
						</Text>
						<Text style={styles.wordsText}>
							{amountInWords(invoice.totalAmount, currency)}
						</Text>
					</View>
				) : null}
				{invoice.notes ? (
					<View>
						<Text style={styles.sectionLabel}>Notes</Text>
						<MultiLineText text={invoice.notes} style={styles.notesText} />
					</View>
				) : null}
			</View>
			<TotalsBox invoice={invoice} currency={currency} fmt={fmt} />
		</View>
	);
}

/** Shown only while payment is still possible. */
function HowToPaySection({ invoice }: { invoice: InvoicePDFData }) {
	// A receipt or a cancelled invoice must never invite another payment.
	const isPayable =
		invoice.variant !== 'receipt' && invoice.status !== 'CANCELLED';
	const hasMethod = Boolean(
		invoice.paymentQr || invoice.paymentLink || invoice.paymentInstructions
	);
	return isPayable && hasMethod ? <HowToPayBox invoice={invoice} /> : null;
}

function ClosingSection({ invoice }: { invoice: InvoicePDFData }) {
	const signer = invoice.userName ?? invoice.businessName;
	return (
		<View style={styles.closingRow} wrap={false}>
			<Text style={styles.thanksText}>Thank you for your business.</Text>
			<View style={styles.signatureBlock}>
				<View style={styles.signatureLine} />
				{signer ? <Text style={styles.signatureName}>{signer}</Text> : null}
				<Text style={styles.signatureCaption}>Authorized Signature</Text>
			</View>
		</View>
	);
}

function FooterSection({ invoice }: { invoice: InvoicePDFData }) {
	const name = letterheadName(invoice);
	return (
		<View style={styles.footer} fixed>
			<Text style={styles.footerText}>
				{name ? `${name}  ·  ` : ''}Invoice {invoice.invoiceNumber}
			</Text>
			<Text
				style={styles.footerText}
				render={({ pageNumber, totalPages }) =>
					`Page ${pageNumber} of ${totalPages}`
				}
			/>
		</View>
	);
}

// --- Main Document ---

function InvoiceDocument({
	invoice,
	currency,
}: {
	invoice: InvoicePDFData;
	currency: string;
}) {
	const fmt = createCurrencyFormatter(currency);

	return (
		<Document title={`Invoice ${invoice.invoiceNumber}`}>
			<Page size="A4" style={styles.page}>
				<StatusStamp status={invoice.status} />
				<HeaderSection invoice={invoice} />
				<DoubleRule />
				<BillToSection invoice={invoice} currency={currency} />
				<LineItemsTable lineItems={invoice.lineItems} fmt={fmt} />
				<SummarySection invoice={invoice} currency={currency} fmt={fmt} />
				<HowToPaySection invoice={invoice} />
				<ClosingSection invoice={invoice} />
				<FooterSection invoice={invoice} />
			</Page>
		</Document>
	);
}

/**
 * Render an invoice PDF to a buffer.
 * All Decimal fields on the invoice should be converted to numbers before calling.
 */
export async function renderInvoicePDF(
	invoice: InvoicePDFData,
	currency: string
): Promise<Buffer> {
	const buffer = await renderToBuffer(
		<InvoiceDocument invoice={invoice} currency={currency} />
	);
	return Buffer.from(buffer);
}
