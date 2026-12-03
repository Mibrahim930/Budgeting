import { today } from '$lib/month';
import { getDb } from '$lib/server/db/client';
import { loadBillFormOptions, requireUserId } from '$lib/server/page-helpers';
import { paycheckActions } from '$lib/server/paycheck-actions';
import { listBills } from '$lib/server/repo/bills';
import { gapBill } from '$lib/server/repo/home';
import {
	billsDueBeforePayday,
	defaultDepositAccountId,
	getPaycheck
} from '$lib/server/repo/paychecks';
import { error } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	const now = today();
	const paycheck = getPaycheck(db, userId, params.id);
	if (!paycheck) error(404, 'Paycheck not found');
	const keep = [
		paycheck.accountId,
		...paycheck.lines.flatMap((l) => [l.effectiveFromAccountId, l.toAccountId])
	];
	return {
		today: now,
		paycheck,
		// Bills due before a payday still to come that no plan has (amendment A2).
		dueBeforePayday:
			paycheck.date > now ? billsDueBeforePayday(db, userId, now, paycheck.date).map(gapBill) : [],
		hasAnyBills: listBills(db, userId, { asOf: now }).length > 0,
		defaultAccountId: defaultDepositAccountId(db, userId),
		...loadBillFormOptions(userId, keep)
	};
};

export const actions: Actions = { ...paycheckActions };
