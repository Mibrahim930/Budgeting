import { today } from '$lib/month';
import { getDb } from '$lib/server/db/client';
import { needsOnboarding } from '$lib/server/onboarding';
import { loadBillFormOptions, requireUserId } from '$lib/server/page-helpers';
import { paycheckActions } from '$lib/server/paycheck-actions';
import { listAccounts } from '$lib/server/repo/accounts';
import { getPaySchedule } from '$lib/server/repo/pay-schedule';
import {
	draftPaycheck,
	getPaycheck,
	homeTarget,
	listPaychecks,
	pickHomeView,
	planWindows
} from '$lib/server/repo/paychecks';
import { uncategorizedSummary } from '$lib/server/repo/transactions';
import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	if (needsOnboarding(db, userId)) redirect(303, '/welcome');

	const now = today();
	const schedule = getPaySchedule(db, userId) ?? null;
	const paychecks = listPaychecks(db, userId);
	// The payday to plan next, its bills and the gap before it; nothing is written.
	const draft = draftPaycheck(db, userId, now);
	const plans = planWindows(db, userId);
	const { lead } = pickHomeView(plans, homeTarget(draft, !!schedule, plans, now), now);
	const home = lead?.kind === 'plan' ? (getPaycheck(db, userId, lead.id) ?? null) : null;
	const keep = home
		? [home.accountId, ...home.lines.flatMap((l) => [l.effectiveFromAccountId, l.toAccountId])]
		: [];
	const options = loadBillFormOptions(userId, keep);

	return {
		today: now,
		schedule,
		paychecks,
		home,
		suggestNext: draft,
		upcoming: draft.billsDue,
		upcomingEnd: draft.nextDate,
		accounts: listAccounts(db, userId),
		uncategorized: uncategorizedSummary(db, userId),
		// Options for the "Add to plan" picker.
		lineAccounts: options.accounts,
		groups: options.groups
	};
};

export const actions: Actions = { ...paycheckActions };
