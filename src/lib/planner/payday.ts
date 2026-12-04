import { addDays, dateParts, dayDiff, makeDate } from '$lib/month';

// Pure date logic, safe to import from the browser. Mirrors PAY_FREQUENCIES in the schema.
export type PayFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';

export interface PayScheduleInput {
	frequency: PayFrequency;
	/** A known payday: the cycle anchor, and the day-of-month for monthly pay. May be in the future. */
	anchorDate: string;
	/** Semimonthly only (defaults 1 and 15). */
	semiDay1?: number | null;
	semiDay2?: number | null;
}

/** The first payday strictly after `after`. */
export function nextPayday(s: PayScheduleInput, after: string): string {
	if (s.frequency === 'weekly' || s.frequency === 'biweekly') {
		const step = s.frequency === 'weekly' ? 7 : 14;
		const k = Math.floor(dayDiff(s.anchorDate, after) / step) + 1;
		return addDays(s.anchorDate, k * step);
	}
	const days =
		s.frequency === 'semimonthly'
			? [s.semiDay1 ?? 1, s.semiDay2 ?? 15]
			: [dateParts(s.anchorDate).d];
	const { y, m } = dateParts(after);
	const candidates = [m, m + 1]
		.flatMap((month) => days.map((d) => makeDate(y, month, d)))
		.filter((d) => d > after)
		.sort();
	return candidates[0];
}

/** `date` itself when it is a payday, else the next one. */
export const paydayOnOrAfter = (s: PayScheduleInput, date: string): string =>
	nextPayday(s, addDays(date, -1));

/** The last payday on or before `date`. */
export function paydayOnOrBefore(s: PayScheduleInput, date: string): string {
	if (s.frequency === 'weekly' || s.frequency === 'biweekly') {
		const step = s.frequency === 'weekly' ? 7 : 14;
		const k = Math.floor(dayDiff(s.anchorDate, date) / step);
		return addDays(s.anchorDate, k * step);
	}
	const days =
		s.frequency === 'semimonthly'
			? [s.semiDay1 ?? 1, s.semiDay2 ?? 15]
			: [dateParts(s.anchorDate).d];
	const { y, m } = dateParts(date);
	const candidates = [m - 1, m]
		.flatMap((month) => days.map((d) => makeDate(y, month, d)))
		.filter((d) => d <= date)
		.sort();
	return candidates[candidates.length - 1];
}

/** A plan's date and the exclusive end of the window it covers. */
export interface PlanWindow {
	date: string;
	windowEnd: string;
}

export interface PaydayOffer {
	date: string;
	nextDate: string;
	/** The offered payday is already in the past. */
	late: boolean;
	/** The other payday worth offering as a one-tap alternative, if any. */
	alternative: { date: string; nextDate: string } | null;
}

/** Pay that lands up to this many days after its scheduled payday is still that payday's paycheck. */
export const PAYDAY_SLIP_DAYS = 3;

/**
 * Whether the scheduled payday `d` counts as planned: a plan's window holds it (spec 5.1), or a
 * plan is dated a few days after it and before the next scheduled payday (the pay arrived late,
 * so the person planned it on the day it really came).
 */
export function paydayPlanned(s: PayScheduleInput, plans: PlanWindow[], d: string): boolean {
	const following = nextPayday(s, d);
	return plans.some(
		(p) =>
			(p.date <= d && d < p.windowEnd) ||
			(p.date > d && p.date < following && dayDiff(d, p.date) <= PAYDAY_SLIP_DAYS)
	);
}

/** Guards the "skip planned paydays" loop; no one has this many plans in a row. */
const MAX_STEPS = 10_000;

/**
 * Which payday to offer for planning (spec 5.2, with amendment A10 for the alternative).
 *
 * L is the last payday on or before today, P the first one after. L is offered when it is on or
 * after the anchor, no plan covers it, no plan is dated after it, and today is nearer L than P;
 * it is late when L is before today, and the alternative is then the next unplanned payday.
 * Otherwise the first unplanned payday on or after the later of today and the anchor is offered,
 * and L (if it qualified apart from distance) is the alternative.
 */
export function paydayToPlan(s: PayScheduleInput, plans: PlanWindow[], today: string): PaydayOffer {
	const covered = (d: string) => paydayPlanned(s, plans, d);
	const firstOpenFrom = (from: string) => {
		let d = paydayOnOrAfter(s, from);
		for (let i = 0; covered(d) && i < MAX_STEPS; i++) d = nextPayday(s, d);
		return d;
	};
	const at = (date: string) => ({ date, nextDate: nextPayday(s, date) });

	const last = paydayOnOrBefore(s, today);
	const next = nextPayday(s, today);
	const lastOpen = last >= s.anchorDate && !covered(last) && !plans.some((p) => p.date > last);

	if (lastOpen && dayDiff(last, today) < dayDiff(today, next)) {
		const late = last < today;
		return { ...at(last), late, alternative: late ? at(firstOpenFrom(next)) : null };
	}
	const start = today > s.anchorDate ? today : s.anchorDate;
	return {
		...at(firstOpenFrom(start)),
		late: false,
		alternative: lastOpen && last < today ? at(last) : null
	};
}

/** Paydays `d` with `from <= d < to`, ascending. */
export function paydaysBetween(s: PayScheduleInput, from: string, to: string): string[] {
	const out: string[] = [];
	for (let d = paydayOnOrAfter(s, from); d < to; d = nextPayday(s, d)) out.push(d);
	return out;
}
