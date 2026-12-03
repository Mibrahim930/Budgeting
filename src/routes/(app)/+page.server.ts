import { isDate, today } from '$lib/month';
import { getDb } from '$lib/server/db/client';
import { needsOnboarding } from '$lib/server/onboarding';
import { loadBillFormOptions, requireUserId } from '$lib/server/page-helpers';
import { paycheckActions } from '$lib/server/paycheck-actions';
import type { GapBill, HomeLead, OtherRow } from '$lib/components/types';
import { billsDueBetween, type BillOccurrence } from '$lib/server/repo/bills';
import { getPaySchedule } from '$lib/server/repo/pay-schedule';
import {
	billsDueBeforePayday,
	draftPaycheck,
	getPaycheck,
	homeTarget,
	listPaychecks,
	pickHomeView,
	planWindows,
	type HomeEntry
} from '$lib/server/repo/paychecks';
import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

const key = (b: { billId: string; dueDate: string }) => `${b.billId}|${b.dueDate}`;
const gapBill = ({ billId, name, dueDate, amountMinor }: BillOccurrence): GapBill => ({
	billId,
	name,
	dueDate,
	amountMinor
});

export const load: PageServerLoad = ({ locals, url }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	if (needsOnboarding(db, userId)) redirect(303, '/welcome');

	const now = today();
	const schedule = getPaySchedule(db, userId) ?? null;
	const plans = planWindows(db, userId);
	const offered = draftPaycheck(db, userId, now);
	const view = pickHomeView(plans, homeTarget(offered, !!schedule, plans, now), now);
	const current = plans
		.filter((p) => p.date <= now && now < p.windowEnd)
		.sort((a, b) => a.date.localeCompare(b.date))
		.at(-1);

	// `/?plan=<date>` asks for that payday: a plan dated that day opens; otherwise its draft leads.
	const asked = url.searchParams.get('plan')?.trim() ?? '';
	let lead: HomeLead;
	let candidates: HomeEntry[];
	if (isDate(asked)) {
		const dated = plans.find((p) => p.date === asked);
		if (dated) redirect(303, `/paychecks/${dated.id}`);
		const draft = draftPaycheck(db, userId, now, {
			date: asked,
			nextDate: url.searchParams.get('next')?.trim()
		});
		lead = { kind: 'draft', draft, offered: false, currentPlan: null };
		candidates = [view.lead, ...view.others].filter(
			(e): e is HomeEntry => !!e && !(e.kind === 'draft' && e.date === asked)
		);
	} else {
		const paycheck = view.lead?.kind === 'plan' ? getPaycheck(db, userId, view.lead.id) : undefined;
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
	const summaries = new Map(
		listPaychecks(db, userId, { limit: 100_000 }).map((s) => [s.id, s] as const)
	);
	const others: OtherRow[] = candidates.slice(0, 2).flatMap((e): OtherRow[] => {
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
		const open = billsDueBetween(db, userId, e.date, e.nextDate).filter((b) => !b.plannedLineId);
		return [
			{
				kind: 'draft',
				date: e.date,
				nextDate: e.nextDate,
				amountMinor: offered.amountMinor,
				billCount: open.length,
				billTotalMinor: open.reduce((t, b) => t + b.amountMinor, 0)
			}
		];
	});

	const home = lead.kind === 'plan' ? lead.paycheck : null;
	const keep = home
		? [home.accountId, ...home.lines.flatMap((l) => [l.effectiveFromAccountId, l.toAccountId])]
		: [];
	const options = loadBillFormOptions(userId, keep);

	return {
		today: now,
		schedule,
		lead,
		others,
		hasAnyBills: offered.hasAnyBills,
		hasPlans: plans.length > 0,
		// Options for the "Add to plan" picker.
		lineAccounts: options.accounts,
		groups: options.groups
	};
};

export const actions: Actions = { ...paycheckActions };
