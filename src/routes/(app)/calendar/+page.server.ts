import { currentMonth, isDate, isMonth, monthOf, today } from '$lib/month';
import { addBillFromForm } from '$lib/server/bill-actions';
import { getDb } from '$lib/server/db/client';
import { loadBillFormOptions, requireUserId } from '$lib/server/page-helpers';
import { getBill, listBills } from '$lib/server/repo/bills';
import { calendarMonth } from '$lib/server/repo/calendar';
import { defaultDepositAccountId, getPaycheckRow } from '$lib/server/repo/paychecks';
import { ValidationError } from '$lib/server/repo/transactions';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	const todayDate = today();
	const m = url.searchParams.get('month');
	const month = isMonth(m) ? m : currentMonth();
	const d = url.searchParams.get('day');
	const day =
		isDate(d) && monthOf(d) === month
			? d
			: monthOf(todayDate) === month
				? todayDate
				: `${month}-01`;
	const addedId = url.searchParams.get('added');
	const addedTo = addedId ? (getPaycheckRow(db, userId, addedId)?.date ?? null) : null;
	// A bill that joined no plan is named from the person's own bills (`bill=<id>`), never the URL.
	const billId = url.searchParams.get('bill');
	const addedBill =
		addedId === 'none' && billId ? (getBill(db, userId, billId)?.name ?? null) : null;
	return {
		today: todayDate,
		day,
		addedTo,
		addedId: addedTo ? addedId : null,
		addedBill,
		calendar: calendarMonth(db, userId, month),
		hasAnyBills: listBills(db, userId, { asOf: todayDate }).length > 0,
		defaultAccountId: defaultDepositAccountId(db, userId),
		...loadBillFormOptions(userId)
	};
};

export const actions: Actions = {
	/**
	 * "Add a bill on this day": back to that day, naming the plan it joined, or `added=none` with the
	 * new bill's id when it joined none.
	 */
	create: async ({ locals, request }) => {
		const userId = requireUserId(locals);
		const f = await request.formData();
		let target: string;
		try {
			const startDate = String(f.get('startDate') ?? '');
			const { id, plans } = addBillFromForm(getDb(), userId, f, today());
			const params = new URLSearchParams({
				month: monthOf(startDate),
				day: startDate,
				added: plans[0]?.paycheckId ?? 'none',
				...(plans.length ? {} : { bill: id })
			});
			target = `/calendar?${params}`;
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { error: e.message });
			throw e;
		}
		redirect(303, target);
	}
};
