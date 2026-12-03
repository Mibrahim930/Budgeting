import { today } from '$lib/month';
import { getDb } from '$lib/server/db/client';
import { needsOnboarding } from '$lib/server/onboarding';
import { loadBillFormOptions, requireUserId } from '$lib/server/page-helpers';
import { paycheckActions } from '$lib/server/paycheck-actions';
import { homeSheet } from '$lib/server/repo/home';
import { getPaySchedule } from '$lib/server/repo/pay-schedule';
import { defaultDepositAccountId } from '$lib/server/repo/paychecks';
import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	if (needsOnboarding(db, userId)) redirect(303, '/welcome');

	const now = today();
	// `/?plan=<date>` asks for that payday: a plan dated that day opens; otherwise its draft leads.
	const sheet = homeSheet(db, userId, now, {
		plan: url.searchParams.get('plan'),
		next: url.searchParams.get('next')
	});
	if ('redirect' in sheet) redirect(303, sheet.redirect);

	const home = sheet.lead.kind === 'plan' ? sheet.lead.paycheck : null;
	const keep = home
		? [home.accountId, ...home.lines.flatMap((l) => [l.effectiveFromAccountId, l.toAccountId])]
		: [];
	const options = loadBillFormOptions(userId, keep);

	return {
		today: now,
		schedule: getPaySchedule(db, userId) ?? null,
		...sheet,
		// Accounts for the "Add to plan" chips (no category is asked while planning) and the bill form.
		lineAccounts: options.accounts,
		groups: options.groups,
		defaultAccountId: defaultDepositAccountId(db, userId)
	};
};

export const actions: Actions = { ...paycheckActions };
