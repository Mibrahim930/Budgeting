import { formatMoney } from '$lib/money';
import { addDays, dateParts, dayDiff, weekdayOf } from '$lib/month';
import { nextOccurrences, type BillSchedule } from './occurrences';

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

/** What adding a bill did (the server's `BillAdded`). */
export interface BillAddedText {
	/** The new bill's id. */
	id: string;
	name: string;
	/** Its next due date on or after today; null when it has none left (a "Just once" in the past). */
	nextDue: string | null;
	/**
	 * The plans its due dates went into, earliest first: the first due date each took, and what
	 * each has left after the add.
	 */
	plans: { paycheckId: string; date: string; leftMinor: number; dueDate: string }[];
	/**
	 * A fully checked-off plan whose window holds `nextDue`: nothing is added to it, so the person is
	 * told to add it there themselves (amendment A12). Null otherwise.
	 */
	checkedOff: { paycheckId: string; date: string } | null;
	/**
	 * The payday of the next paycheck when `nextDue` comes before it arrives and is in no plan: no
	 * plan will ever list that charge. Null otherwise.
	 */
	beforePayday: string | null;
	/** The bill's schedule, to find a due date inside a not-yet-planned paycheck on screen. */
	schedule: BillSchedule;
}

/**
 * The status line after a bill is added (spec 4.5 and amendment A12): where its due dates landed.
 * `draft` is the window of the not-yet-planned paycheck on screen, if any: a due date inside it
 * (past days included, for a late paycheck) is said first when it is the earliest. `planOnScreen`
 * is the saved plan on screen, if any: when that is the checked-off plan the bill belongs to, the
 * person is pointed at its own "Add it" rather than told to go there.
 *
 * Each thing worth saying has a date: a plan it joined, a checked-off plan it would belong to, the
 * draft on screen, or "before your next paycheck arrives". The earliest leads, the others follow as
 * "It's also ..."; with none of them, it says when it is next due.
 */
export function describeBillAdded(
	r: BillAddedText,
	today: string,
	draft: { date: string; nextDate: string } | null = null,
	planOnScreen: string | null = null
): string {
	const day = (d: string) => dayLabelFor(d, today);
	const dueDay = (d: string) => (d === today ? 'today' : day(d));
	const added = `${r.name} added.`;
	const overBy = (p: { leftMinor: number }) => formatMoney(-p.leftMinor);

	const facts: { date: string; lead: string; also: string }[] = [];
	for (const p of r.plans) {
		const over = p.leftMinor < 0;
		facts.push({
			date: p.dueDate,
			lead:
				`Due ${day(p.dueDate)}, so it's in your ${day(p.date)} plan.` +
				(over ? ` That plan is now ${overBy(p)} over.` : ''),
			also: over
				? `It's also in your ${day(p.date)} plan, which is now ${overBy(p)} over.`
				: `It's also in your ${day(p.date)} plan.`
		});
	}
	if (r.checkedOff && r.nextDue) {
		const onIt = r.checkedOff.paycheckId === planOnScreen;
		const where = `inside your ${day(r.checkedOff.date)} plan, which is already checked off. ${
			onIt ? "Tap 'Add it' above" : 'Add it there'
		} if you still need to pay it.`;
		facts.push({
			date: r.nextDue,
			lead: `Due ${day(r.nextDue)}, ${where}`,
			also: `It's also due ${day(r.nextDue)}, ${where}`
		});
	}
	const inDraft = draft ? nextOccurrences(r.schedule, draft.date, draft.nextDate)[0] : undefined;
	if (inDraft) {
		facts.push({
			date: inDraft,
			lead: `Due ${dueDay(inDraft)}, before your next payday.`,
			also: `It's also due ${dueDay(inDraft)}, before your next payday.`
		});
	}
	if (r.beforePayday && r.nextDue) {
		const payday = day(r.beforePayday);
		facts.push({
			date: r.nextDue,
			lead: `Due ${dueDay(r.nextDue)}, before your ${payday} paycheck arrives, so it isn't in any plan.`,
			also: `It's also due ${dueDay(r.nextDue)}, before your ${payday} paycheck arrives, so that charge isn't in any plan.`
		});
	}

	// One sentence per due date (the first said about it wins), earliest first.
	const seen = new Set<string>();
	const said = facts
		.filter((f) => !seen.has(f.date) && !!seen.add(f.date))
		.sort((a, b) => a.date.localeCompare(b.date));
	if (said.length) return [added, said[0].lead, ...said.slice(1).map((f) => f.also)].join(' ');
	if (!r.nextDue) return added;
	return `${added} Next due ${day(r.nextDue)}. You'll see it when you plan that paycheck.`;
}

/**
 * The "Open that plan" link after a bill is added: only for a checked-off plan the sentence names,
 * and not when that plan is the one on screen (its own sheet already offers "Add it").
 */
export function billAddedLink(
	r: Pick<BillAddedText, 'checkedOff'>,
	planOnScreen: string | null = null
): { href: string; label: string } | null {
	if (!r.checkedOff || r.checkedOff.paycheckId === planOnScreen) return null;
	return { href: `/paychecks/${r.checkedOff.paycheckId}`, label: 'Open that plan' };
}

/** The line after a bill is edited (spec 4.7, amendment A14): which plans followed the change. */
export function describeBillSaved(touched: { date: string }[], today: string): string {
	if (touched.length === 0) return 'Bill saved.';
	if (touched.length === 1) {
		return `Bill saved. Your ${dayLabelFor(touched[0].date, today)} plan was updated too.`;
	}
	return `Bill saved. ${touched.length} plans were updated too.`;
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
