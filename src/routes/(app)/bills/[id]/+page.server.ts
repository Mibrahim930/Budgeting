import { today } from '$lib/month';
import { getDb } from '$lib/server/db/client';
import { stopBill } from '$lib/server/bill-actions';
import { parseBillForm } from '$lib/server/forms';
import { handleValidation, loadBillFormOptions, requireUserId } from '$lib/server/page-helpers';
import { deleteBill, getBill, listBills, updateBill } from '$lib/server/repo/bills';
import { getPaycheckRow } from '$lib/server/repo/paychecks';
import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => {
	const userId = requireUserId(locals);
	const db = getDb();
	const now = today();
	const bill = getBill(db, userId, params.id);
	if (!bill) error(404, 'Bill not found');
	const item = listBills(db, userId, { includeEnded: true, asOf: now }).find(
		(b) => b.id === bill.id
	);
	return {
		today: now,
		bill,
		nextDue: item?.nextDue ?? null,
		ended: item?.ended ?? false,
		...loadBillFormOptions(userId, [bill.accountId, bill.payToAccountId])
	};
};

export const actions: Actions = {
	/** Save the bill; `touched` names the plans that followed the change (with their paydays). */
	update: async ({ locals, params, request }) => {
		const userId = requireUserId(locals);
		const f = await request.formData();
		return handleValidation(() => {
			const db = getDb();
			const { touched } = updateBill(db, userId, params.id, parseBillForm(f));
			return {
				saved: true,
				touched: touched
					.map((id) => getPaycheckRow(db, userId, id))
					.filter((p) => p !== undefined)
					.map((p) => ({ paycheckId: p.id, date: p.date }))
					.sort((a, b) => a.date.localeCompare(b.date))
			};
		});
	},
	/** "Stop this bill": today is its last due date (refused while its first charge is ahead). */
	end: async ({ locals, params }) => {
		const userId = requireUserId(locals);
		return handleValidation(() => {
			stopBill(getDb(), userId, params.id, today());
			return { ended: true };
		});
	},
	delete: async ({ locals, params }) => {
		deleteBill(getDb(), requireUserId(locals), params.id);
		redirect(303, '/bills');
	}
};
