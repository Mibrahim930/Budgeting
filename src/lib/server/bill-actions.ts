import type { BillAddedText } from '$lib/planner/describe';
import { nextOccurrence, type BillSchedule } from '$lib/planner/occurrences';
import type { Db } from './db/client';
import { parseBillForm, parseQuickBillForm } from './forms';
import { createBillAndPlan, endBill, getBill } from './repo/bills';
import {
	defaultDepositAccountId,
	listPaychecks,
	suggestNextPaycheck,
	windowEnd
} from './repo/paychecks';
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
export type BillAdded = BillAddedText;

/**
 * Add a bill from the quick form (when `repeat` is posted) or the full bill form, paid from the
 * default account when none was picked, put its due dates into the open plans that cover them, and
 * say where it landed.
 */
export function addBillFromForm(db: Db, userId: string, form: FormData, today: string): BillAdded {
	const input = form.has('repeat') ? parseQuickBillForm(form) : parseBillForm(form);
	if (!input.accountId) input.accountId = defaultBillAccountId(db, userId);
	const { id, added } = createBillAndPlan(db, userId, input, { today });
	const bill = getBill(db, userId, id)!;
	const schedule: BillSchedule = {
		frequency: bill.frequency,
		startDate: bill.startDate,
		dayOfMonth: bill.dayOfMonth,
		monthOfYear: bill.monthOfYear,
		intervalWeeks: bill.intervalWeeks,
		endedAt: bill.endedAt
	};

	// The first due date each plan took.
	const firstDue = new Map<string, string>();
	for (const a of [...added].sort((x, y) => x.dueDate.localeCompare(y.dueDate))) {
		if (!firstDue.has(a.paycheckId)) firstDue.set(a.paycheckId, a.dueDate);
	}
	const all = listPaychecks(db, userId, { limit: ALL_PLANS });
	const byId = new Map(all.map((p) => [p.id, p]));
	const plans = [...firstDue]
		.map(([paycheckId, dueDate]) => ({ p: byId.get(paycheckId), dueDate }))
		.filter((x) => x.p !== undefined)
		.map(({ p, dueDate }) => ({
			paycheckId: p!.id,
			date: p!.date,
			leftMinor: p!.leftMinor,
			dueDate
		}))
		.sort((a, b) => a.date.localeCompare(b.date));

	// The next charge from today on, when no plan took it: a checked-off plan whose window holds it
	// (nothing is added there), or else, when it comes before the next paycheck arrives, that payday.
	const nextDue = nextOccurrence(schedule, today);
	const unplanned = nextDue && !added.some((a) => a.dueDate === nextDue) ? nextDue : null;
	const done = unplanned
		? all
				.filter((p) => p.status === 'confirmed' && p.date <= unplanned && unplanned < windowEnd(p))
				.sort((a, b) => b.date.localeCompare(a.date))[0]
		: undefined;
	let beforePayday: string | null = null;
	if (unplanned && !done) {
		const offered = suggestNextPaycheck(db, userId, today).date;
		if (unplanned < offered) {
			beforePayday = [offered, ...all.map((p) => p.date).filter((d) => d > unplanned)].sort()[0];
		}
	}

	return {
		id,
		name: bill.name,
		nextDue,
		plans,
		checkedOff: done ? { paycheckId: done.id, date: done.date } : null,
		beforePayday,
		schedule
	};
}

/**
 * "Stop this bill": today becomes its last due date. A bill whose first due date is still ahead has
 * nothing to stop, so the person is told to delete it instead. (It may have been paid for years: the
 * form asked for its next charge, so it is never said to have "not charged yet".)
 */
export function stopBill(db: Db, userId: string, id: string, today: string): void {
	const bill = getBill(db, userId, id);
	if (!bill) throw new ValidationError('Bill not found');
	if (today < bill.startDate) {
		throw new ValidationError(
			`${bill.name}'s first due date is still ahead, so there is nothing to stop yet. Delete it instead.`
		);
	}
	endBill(db, userId, id, today, { today });
}
