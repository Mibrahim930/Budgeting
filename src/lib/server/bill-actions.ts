import { nextOccurrence } from '$lib/planner/occurrences';
import type { Db } from './db/client';
import { parseBillForm, parseQuickBillForm } from './forms';
import { createBillAndPlan } from './repo/bills';
import { defaultDepositAccountId, listPaychecks, windowEnd } from './repo/paychecks';
import { ValidationError } from './repo/transactions';

/** Enough paychecks to cover every plan a person could have. */
const ALL_PLANS = 100_000;

/**
 * The account a new bill is paid from when none was picked: the pay schedule's deposit account
 * while it exists and is not archived, else the first checking account, else the first account
 * that is not a card or loan.
 */
export function defaultBillAccountId(db: Db, userId: string): string {
	const id = defaultDepositAccountId(db, userId);
	if (!id) throw new ValidationError('Add an account first');
	return id;
}

/** What adding a bill did, for the sentence the page shows (spec 4.5). */
export interface BillAdded {
	name: string;
	/**
	 * The due date the sentence is about: the first one put into a plan, else the next one on or
	 * after today. Null when the bill has no due date left (a "Just once" in the past).
	 */
	nextDue: string | null;
	/** The plans its due dates went into, earliest first, with what each has left after the add. */
	plans: { paycheckId: string; date: string; leftMinor: number }[];
	/**
	 * A fully checked-off plan whose window holds `nextDue`: nothing is added to it, so the person is
	 * told to add it there themselves (amendment A12). Null otherwise.
	 */
	checkedOff: { paycheckId: string; date: string } | null;
}

/**
 * Add a bill from the quick form (when `repeat` is posted) or the full bill form, paid from the
 * default account when none was picked, put its due dates into the open plans that cover them, and
 * say where it landed.
 */
export function addBillFromForm(db: Db, userId: string, form: FormData, today: string): BillAdded {
	const input = form.has('repeat') ? parseQuickBillForm(form) : parseBillForm(form);
	if (!input.accountId) input.accountId = defaultBillAccountId(db, userId);
	const { added } = createBillAndPlan(db, userId, input, { today });

	const ids = [...new Set(added.map((a) => a.paycheckId))];
	const all = listPaychecks(db, userId, { limit: ALL_PLANS });
	const byId = new Map(all.map((p) => [p.id, p]));
	const plans = ids
		.map((id) => byId.get(id))
		.filter((p) => p !== undefined)
		.sort((a, b) => a.date.localeCompare(b.date))
		.map((p) => ({ paycheckId: p.id, date: p.date, leftMinor: p.leftMinor }));

	const nextDue = added.map((a) => a.dueDate).sort()[0] ?? nextOccurrence(input, today);
	const done =
		plans.length === 0 && nextDue
			? all
					.filter((p) => p.status === 'confirmed' && p.date <= nextDue && nextDue < windowEnd(p))
					.sort((a, b) => b.date.localeCompare(a.date))[0]
			: undefined;

	return {
		name: input.name.trim(),
		nextDue,
		plans,
		checkedOff: done ? { paycheckId: done.id, date: done.date } : null
	};
}
