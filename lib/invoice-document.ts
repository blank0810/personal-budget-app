const DAY_MS = 86_400_000;

/**
 * Payment terms implied by the issue and due dates: "Net 30", or "Due on
 * receipt" when they fall on the same day. Both dates are stored at UTC
 * midnight, so whole-day arithmetic in UTC is exact.
 */
export function paymentTerms(
	issueDate: Date | string,
	dueDate: Date | string
): string {
	const issue = new Date(issueDate);
	const due = new Date(dueDate);
	const days = Math.round(
		(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()) -
			Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth(), issue.getUTCDate())) /
			DAY_MS
	);
	return days > 0 ? `Net ${days}` : 'Due on receipt';
}

/** The name on the letterhead: the business when set, else the person. */
export function letterheadName(sender: {
	businessName?: string | null;
	userName?: string | null;
}): string | null {
	return sender.businessName?.trim() || sender.userName?.trim() || null;
}
