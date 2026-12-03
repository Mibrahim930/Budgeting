import { isDate } from '$lib/month';
import type { Db } from '../db/client';
import { billsDueBetween, type BillOccurrence } from './bills';
import { getPaySchedule } from './pay-schedule';
import {
	billsDueBeforePayday,
	draftPaycheck,
	getPaycheck,
	homeTarget,
	listPaychecks,
	pickHomeView,
	planWindows,
	type HomeEntry,
	type PaycheckDetail,
	type PaycheckDraft
} from './paychecks';

/** A bill in the "also due before this paycheck arrives" line, or counted on a row. */
export type GapBill = Pick<BillOccurrence, 'billId' | 'name' | 'dueDate' | 'amountMinor'>;

/** What leads home: a saved plan, or a paycheck not planned yet (nothing is written for it). */
export type HomeLead =
	| { kind: 'plan'; paycheck: PaycheckDetail; dueBeforePayday: GapBill[] }
	| {
			kind: 'draft';
			draft: PaycheckDraft;
			/** False for `/?plan=`: no gap list, no "other payday" link, and a "‹ Back" link. */
			offered: boolean;
			/** The plan whose window holds today, for the "Open your … plan" link under the gap. */
			currentPlan: { id: string; date: string } | null;
	  };

/** One row of the "Other paychecks" card (spec 4.8). */
export type OtherRow =
	| { kind: 'plan'; id: string; date: string; leftMinor: number; dueBeforePayday: GapBill[] }
	| {
			kind: 'draft';
			date: string;
			nextDate: string;
			/** The payday has passed and nothing planned it ("Paid Fri, Dec 11, not planned"). */
			late: boolean;
			amountMinor: number | null;
			billCount: number;
			billTotalMinor: number;
	  };

export interface HomeSheet {
	lead: HomeLead;
	others: OtherRow[];
	hasAnyBills: boolean;
	hasPlans: boolean;
}

const key = (b: { billId: string; dueDate: string }) => `${b.billId}|${b.dueDate}`;
export const gapBill = ({ billId, name, dueDate, amountMinor }: BillOccurrence): GapBill => ({
	billId,
	name,
	dueDate,
	amountMinor
});

/**
 * What home shows (spec 4.1, 4.2, 4.8, 5.3 and 5.4): the paycheck that leads, with its bills and
 * gap, and at most two "Other paychecks" rows. Writes nothing.
 *
 * `ask.plan` is `/?plan=<date>`: a plan dated exactly that day is opened instead (`redirect`);
 * otherwise the draft for that payday leads, with `ask.next` as its next payday when later.
 */
export function homeSheet(
	db: Db,
	userId: string,
	now: string,
	ask: { plan?: string | null; next?: string | null } = {}
): HomeSheet | { redirect: string } {
	const schedule = getPaySchedule(db, userId) ?? null;
	const plans = planWindows(db, userId);
	const offered = draftPaycheck(db, userId, now);
	const view = pickHomeView(plans, homeTarget(offered, !!schedule, plans, now), now);

	const asked = ask.plan?.trim() ?? '';
	let lead: HomeLead;
	let candidates: HomeEntry[];
	if (isDate(asked)) {
		const dated = plans.find((p) => p.date === asked);
		if (dated) return { redirect: `/paychecks/${dated.id}` };
		const draft = draftPaycheck(db, userId, now, { date: asked, nextDate: ask.next?.trim() });
		lead = { kind: 'draft', draft, offered: false, currentPlan: null };
		candidates = [view.lead, ...view.others].filter(
			(e): e is HomeEntry => !!e && !(e.kind === 'draft' && e.date === asked)
		);
	} else {
		const paycheck = view.lead?.kind === 'plan' ? getPaycheck(db, userId, view.lead.id) : undefined;
		const current = plans
			.filter((p) => p.date <= now && now < p.windowEnd)
			.sort((a, b) => a.date.localeCompare(b.date))
			.at(-1);
		lead = paycheck
			? {
					kind: 'plan',
					paycheck,
					dueBeforePayday:
						paycheck.date > now
							? billsDueBeforePayday(db, userId, now, paycheck.date).map(gapBill)
							: []
				}
			: {
					kind: 'draft',
					draft: offered,
					offered: true,
					currentPlan: current ? { id: current.id, date: current.date } : null
				};
		candidates = view.others;
	}

	// Bills the lead already lists are not repeated on the rows.
	const shown = new Set(
		lead.kind === 'plan'
			? [...lead.paycheck.billsDue, ...lead.dueBeforePayday].map(key)
			: [...lead.draft.billsDue, ...lead.draft.dueBeforePayday].map(key)
	);
	const rows = candidates.slice(0, 2);
	const planIds = rows.flatMap((e) => (e.kind === 'plan' ? [e.id] : []));
	const summaries = new Map(
		listPaychecks(db, userId, { ids: planIds, limit: planIds.length }).map(
			(s) => [s.id, s] as const
		)
	);
	const others = rows.flatMap((e): OtherRow[] => {
		if (e.kind === 'plan') {
			const s = summaries.get(e.id);
			if (!s) return [];
			const gap =
				s.date > now
					? billsDueBeforePayday(db, userId, now, s.date).filter((b) => !shown.has(key(b)))
					: [];
			return [
				{
					kind: 'plan',
					id: s.id,
					date: s.date,
					leftMinor: s.leftMinor,
					dueBeforePayday: gap.map(gapBill)
				}
			];
		}
		// Its own window, plus what falls due before it outside every plan's window and nowhere else
		// on home (a bill after a plan whose "Next payday" was moved earlier, amendment A17). A bill
		// inside another plan's window belongs to that plan, which warns about it itself.
		const inAPlan = (b: { dueDate: string }) =>
			plans.some((p) => p.date <= b.dueDate && b.dueDate < p.windowEnd);
		const open = [
			...billsDueBeforePayday(db, userId, now, e.date).filter(
				(b) => !shown.has(key(b)) && !inAPlan(b)
			),
			...billsDueBetween(db, userId, e.date, e.nextDate).filter((b) => !b.plannedLineId)
		];
		return [
			{
				kind: 'draft',
				date: e.date,
				nextDate: e.nextDate,
				late: e.date < now,
				amountMinor: offered.amountMinor,
				billCount: open.length,
				billTotalMinor: open.reduce((t, b) => t + b.amountMinor, 0)
			}
		];
	});

	return { lead, others, hasAnyBills: offered.hasAnyBills, hasPlans: plans.length > 0 };
}
