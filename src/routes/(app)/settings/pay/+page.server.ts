import { isActionFailure } from '@sveltejs/kit';
import { today } from '$lib/month';
import { paydayOnOrAfter } from '$lib/planner/payday';
import { getDb } from '$lib/server/db/client';
import { parsePayScheduleForm } from '$lib/server/forms';
import { handleValidation, requireUserId } from '$lib/server/page-helpers';
import { paycheckActions } from '$lib/server/paycheck-actions';
import { listAccounts } from '$lib/server/repo/accounts';
import { listCategoryTree } from '$lib/server/repo/categories';
import {
	defaultIncomeCategoryId,
	getPaySchedule,
	upsertPaySchedule
} from '$lib/server/repo/pay-schedule';
import { getPaycheckRow, plansOffSchedule, windowEnd } from '$lib/server/repo/paychecks';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	const schedule = getPaySchedule(db, userId) ?? null;
	const depositAccounts = listAccounts(db, userId)
		.filter((a) => a.type !== 'credit' && a.type !== 'loan')
		.map((a) => ({ id: a.id, name: a.name }));
	const todayDate = today();
	// Twice a month, a saved date that is not one of the two days (allowed before that was checked)
	// would refuse an unchanged form: the field starts on the next payday instead.
	const anchorDate = !schedule
		? todayDate
		: schedule.frequency === 'semimonthly' &&
			  paydayOnOrAfter(schedule, schedule.anchorDate) !== schedule.anchorDate
			? paydayOnOrAfter(schedule, todayDate)
			: schedule.anchorDate;
	return {
		schedule,
		anchorDate,
		today: todayDate,
		// Plans a changed schedule left out of step, each with a one-tap move.
		moves: plansOffSchedule(db, userId),
		depositAccounts,
		defaultIncomeCategoryId: defaultIncomeCategoryId(db, userId),
		incomeGroups: listCategoryTree(db, userId)
			.filter((g) => g.isIncome)
			.map((g) => ({
				id: g.id,
				name: g.name,
				categories: g.categories.map((c) => ({ id: c.id, name: c.name }))
			}))
	};
};

export const actions: Actions = {
	save: async ({ locals, request }) => {
		const userId = requireUserId(locals);
		const form = await request.formData();
		return handleValidation(() => {
			upsertPaySchedule(getDb(), userId, parsePayScheduleForm(form));
			return { saved: true };
		});
	},
	/** "Move it": give a plan the schedule's dates (bills follow, as when its dates are edited). */
	movePlan: async (event) => {
		const userId = requireUserId(event.locals);
		const id = String((await event.request.clone().formData()).get('paycheckId') ?? '');
		const result = await paycheckActions.updatePaycheck(event);
		if (isActionFailure(result)) return result;
		const p = getPaycheckRow(getDb(), userId, id);
		return p ? { planMoved: { date: p.date, nextDate: windowEnd(p) } } : {};
	}
};
