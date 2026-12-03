import { formatMoney } from '$lib/money';
import { addDays, dateParts, dayDiff, weekdayOf } from '$lib/month';
import type { BillSchedule } from './occurrences';

// Pure text helpers for bills, safe to import from the browser. No Intl, so output is the same
// on every server and phone.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
export function ordinal(n: number): string {
	const teen = n % 100 >= 11 && n % 100 <= 13;
	const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
	return `${n}${suffix}`;
}

/** Short month name for 1..12. */
export const monthName = (m: number): string => MONTHS[m - 1];

/** "Fri, Jan 3" */
export function dayLabel(date: string): string {
	const { m, d } = dateParts(date);
	return `${WEEKDAYS[weekdayOf(date)]}, ${MONTHS[m - 1]} ${d}`;
}

/**
 * "Fri, Dec 4" in the year of `today`, "Thu, Jan 3, 2030" in any other year. Every sentence the
 * paycheck sheet prints about a day uses this; pass the server's `today` so SSR and the browser
 * agree.
 */
export function dayLabelFor(date: string, today: string): string {
	const sameYear = date.slice(0, 4) === today.slice(0, 4);
	return sameYear ? dayLabel(date) : `${dayLabel(date)}, ${date.slice(0, 4)}`;
}

/** "May 5, 2030" */
export function dateLabel(date: string): string {
	const { y, m, d } = dateParts(date);
	return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** One sentence for a bill's cadence: "Monthly on the 16th", "Every 2 weeks from Fri, Jan 3". */
export function describeBill(bill: BillSchedule): string {
	const start = dateParts(bill.startDate);
	switch (bill.frequency) {
		case 'monthly':
			return `Monthly on the ${ordinal(bill.dayOfMonth ?? start.d)}`;
		case 'yearly':
			return `Yearly on ${monthName(bill.monthOfYear ?? start.m)} ${bill.dayOfMonth ?? start.d}`;
		case 'every_n_weeks': {
			const n = bill.intervalWeeks ?? 1;
			const every = n === 1 ? 'Every week' : `Every ${n} weeks`;
			return `${every} from ${dayLabel(bill.startDate)}`;
		}
		case 'once':
			return `Once on ${dateLabel(bill.startDate)}`;
	}
}

/**
 * The eyebrow over a paycheck that is not planned yet (spec 4.1 item 2): "Payday today",
 * "Payday tomorrow", "Payday in 3 days" (2 to 6), "Next payday" (7 or more), or "You were paid
 * Wed, Dec 2" once the day has passed. Without a pay schedule the draft is just dated today, so it
 * reads "No pay schedule yet" (amendment A10).
 */
export function paydayHeadline(
	today: string,
	date: string,
	{ hasSchedule = true }: { hasSchedule?: boolean } = {}
): string {
	if (!hasSchedule) return 'No pay schedule yet';
	const days = dayDiff(today, date);
	if (days < 0) return `You were paid ${dayLabelFor(date, today)}`;
	if (days === 0) return 'Payday today';
	if (days === 1) return 'Payday tomorrow';
	if (days < 7) return `Payday in ${days} days`;
	return 'Next payday';
}

/** What ticking an item or "Paycheck received" recorded. */
export interface ConfirmResult {
	/** `none`: nothing was recorded (earmarked spending, a $0 item, or it was already done). */
	type: 'transfer' | 'expense' | 'income' | 'none';
	amountMinor: number;
	label: string;
	fromAccountName: string | null;
	toAccountName: string | null;
	/** The recorded transaction's date. */
	date: string;
}

/** The status line after a tick (spec 4.3 item 3). */
export function describeConfirm(r: ConfirmResult, today: string): string {
	const money = formatMoney(r.amountMinor);
	const day = dayLabelFor(r.date, today);
	switch (r.type) {
		case 'transfer':
			return `Moved ${money} from ${r.fromAccountName ?? 'an account'} to ${r.toAccountName ?? 'an account'}.`;
		case 'expense':
			return `Recorded ${r.label}, ${money}, from ${r.fromAccountName ?? 'an account'}, dated ${day}.`;
		case 'income':
			return `Added ${money} to ${r.toAccountName ?? 'an account'}, dated ${day}.`;
		case 'none':
			return 'Marked done.';
	}
}

/**
 * The eyebrow over a saved plan (spec 4.2 item 1): as for a draft before payday, "Payday today" on
 * the day, then "Paid Fri, Dec 4 · next payday Fri, Dec 11".
 */
export function planHeadline(today: string, date: string, nextDate: string): string {
	if (date >= today) return paydayHeadline(today, date);
	return `Paid ${dayLabelFor(date, today)} · next payday ${dayLabelFor(nextDate, today)}`;
}

/** A bill that moved in or out of a plan when its dates were edited. */
export interface MovedBillText {
	label: string;
	dueDate: string;
}

/**
 * The line after "Edit dates or note" is saved (spec 4.2 item 10): "Saved." then one sentence per
 * bill that left or joined the plan. `date` is the plan's payday after the edit.
 */
export function describeSaved(
	moved: { removed: MovedBillText[]; added: MovedBillText[] },
	date: string
): string {
	const sentences = [
		...moved.removed.map((b) =>
			b.dueDate < date
				? `${b.label} is now before this payday and left this plan.`
				: `${b.label} is now after your next payday and left this plan.`
		),
		...moved.added.map((b) => `${b.label} is now before your next payday and joined this plan.`)
	];
	return ['Saved.', ...new Set(sentences)].join(' ');
}

/** How many day chips "When?" shows before "Later…" (amendment A9). */
export const DAY_CHIP_LIMIT = 7;

/** The "When?" choices for an item of the paycheck `[from, until)` (spec 4.2 item 6). */
export interface DayChoices {
	/** One chip per day from the payday, at most `DAY_CHIP_LIMIT`: "Fri 4", "Sat 5", ... */
	days: { date: string; label: string }[];
	/** The rest of the window, picked with a date field behind "Later…"; null when nothing is left. */
	later: { min: string; max: string } | null;
}

export function dayChoices(from: string, until: string, limit = DAY_CHIP_LIMIT): DayChoices {
	const days: DayChoices['days'] = [];
	for (let d = from; d < until && days.length < limit; d = addDays(d, 1)) {
		days.push({ date: d, label: `${WEEKDAYS[weekdayOf(d)]} ${dateParts(d).d}` });
	}
	const next = addDays(from, limit);
	return { days, later: next < until ? { min: next, max: addDays(until, -1) } : null };
}
