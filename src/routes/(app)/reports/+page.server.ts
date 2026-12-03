import { addMonths, currentMonth, isMonth, today } from '$lib/month';
import { getDb } from '$lib/server/db/client';
import { requireUserId } from '$lib/server/page-helpers';
import { getPaycheck, pickCurrentPlan, planWindows } from '$lib/server/repo/paychecks';
import { incomeVsSpending, paycheckBreakdown, spendingByCategory } from '$lib/server/repo/reports';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	const month = isMonth(url.searchParams.get('month'))
		? url.searchParams.get('month')!
		: currentMonth();
	const span = Number(url.searchParams.get('span')) || 1;
	const from = addMonths(month, -(span - 1));
	// The current plan (window holds today, else the next one, else the latest) for the
	// spending-money rings.
	const now = today();
	const picked = pickCurrentPlan(planWindows(db, userId), now);
	return {
		month,
		span,
		from,
		spending: spendingByCategory(db, userId, from, month),
		trend: incomeVsSpending(db, userId, month, 12),
		paychecks: paycheckBreakdown(db, userId),
		today: now,
		current: picked ? (getPaycheck(db, userId, picked.id) ?? null) : null
	};
};
