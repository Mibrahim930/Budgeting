import { today } from '$lib/month';
import { addBillFromForm } from '$lib/server/bill-actions';
import { getDb } from '$lib/server/db/client';
import { handleValidation, loadBillFormOptions, requireUserId } from '$lib/server/page-helpers';
import { listBills } from '$lib/server/repo/bills';
import { defaultDepositAccountId } from '$lib/server/repo/paychecks';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	const now = today();
	return {
		today: now,
		bills: listBills(db, userId, { includeEnded: true, asOf: now }),
		defaultAccountId: defaultDepositAccountId(db, userId),
		...loadBillFormOptions(userId)
	};
};

export const actions: Actions = {
	create: async ({ locals, request }) => {
		const userId = requireUserId(locals);
		const f = await request.formData();
		return handleValidation(() => ({ billAdded: addBillFromForm(getDb(), userId, f, today()) }));
	}
};
