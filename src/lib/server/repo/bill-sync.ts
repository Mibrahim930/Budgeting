import { addDays, dayDiff, today as todayDate } from '$lib/month';
import { nextOccurrence, nextOccurrences } from '$lib/planner/occurrences';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { paycheckLine, recurringBill } from '../db/schema';
import { addLine, getPaycheckRow, listPaychecks, windowEnd } from './paychecks';

/** A bill line that `syncBillIntoPlans` added to a plan. */
export interface AddedBillLine {
	paycheckId: string;
	lineId: string;
	dueDate: string;
}

/** The bill as it was before an edit, so items that still show those values can follow it. */
export interface PreviousBill {
	name: string;
	amountMinor: number;
}

/** Enough paychecks to cover every plan a person could still have open. */
const ALL_PLANS = 100_000;

/**
 * Keep a bill's planned lines in step with the bill, and put its due dates into every open plan
 * (not fully confirmed, and whose window `[date, windowEnd)` has not ended) that contains them.
 *
 * - Lines in a plan whose window has ended (`windowEnd <= today`) are history: never touched.
 * - Other planned lines whose due date is no longer an occurrence, or no longer inside their
 *   plan's window, are removed. The rest are refreshed: accounts and category always; the label
 *   only while it still equals `previous.name` and the amount only while it still equals
 *   `previous.amountMinor`, so a figure typed into a plan survives. Without `previous`, label and
 *   amount are left alone.
 * - Occurrences that aren't in any plan yet are added through `addLine`, earliest plan first. A
 *   done line whose day is no longer a due date counts as the due date nearest to it.
 * - Done lines are never touched.
 *
 * Returns the added lines and `touched`: ids of plans where a line was added, removed or changed.
 * Call it inside the transaction that wrote the bill.
 */
export function syncBillIntoPlans(
	db: Db,
	userId: string,
	billId: string,
	{ previous, today = todayDate() }: { previous?: PreviousBill; today?: string } = {}
): { added: AddedBillLine[]; touched: string[] } {
	const bill = db
		.select()
		.from(recurringBill)
		.where(and(eq(recurringBill.id, billId), eq(recurringBill.userId, userId)))
		.get();
	if (!bill) return { added: [], touched: [] };

	const isOccurrence = (date: string) => nextOccurrences(bill, date, addDays(date, 1)).length > 0;
	const touched = new Set<string>();

	const planned = db
		.select()
		.from(paycheckLine)
		.where(
			and(
				eq(paycheckLine.userId, userId),
				eq(paycheckLine.billId, billId),
				eq(paycheckLine.status, 'planned')
			)
		)
		.all();
	for (const line of planned) {
		const p = getPaycheckRow(db, userId, line.paycheckId);
		if (p && windowEnd(p) <= today) continue;
		const due = line.dueDate;
		const where = and(eq(paycheckLine.id, line.id), eq(paycheckLine.userId, userId));
		if (!p || !due || !isOccurrence(due) || due < p.date || due >= windowEnd(p)) {
			db.delete(paycheckLine).where(where).run();
			touched.add(line.paycheckId);
			continue;
		}
		const values = {
			label: previous && line.label === previous.name ? bill.name : line.label,
			amountMinor:
				previous && line.amountMinor === previous.amountMinor ? bill.amountMinor : line.amountMinor,
			fromAccountId: bill.accountId,
			toAccountId: bill.payToAccountId,
			categoryId: bill.categoryId
		};
		const changed = (Object.keys(values) as (keyof typeof values)[]).some(
			(k) => line[k] !== values[k]
		);
		if (!changed) continue;
		db.update(paycheckLine).set(values).where(where).run();
		touched.add(line.paycheckId);
	}

	const lines = db
		.select({ dueDate: paycheckLine.dueDate, status: paycheckLine.status })
		.from(paycheckLine)
		.where(and(eq(paycheckLine.userId, userId), eq(paycheckLine.billId, billId)))
		.all();
	const taken = new Set(lines.map((r) => r.dueDate));
	// A checked-off item whose day is no longer a due date (the bill's day was changed after it was
	// paid) still stands for that charge: the due date nearest to it is not added a second time.
	for (const { dueDate, status } of lines) {
		if (status !== 'done' || !dueDate || isOccurrence(dueDate)) continue;
		const before = nextOccurrences(bill, addDays(dueDate, -400), dueDate).at(-1);
		const after = nextOccurrence(bill, dueDate);
		const nearest =
			before && after
				? dayDiff(before, dueDate) <= dayDiff(dueDate, after)
					? before
					: after
				: (before ?? after);
		if (nearest) taken.add(nearest);
	}
	const open = listPaychecks(db, userId, { limit: ALL_PLANS })
		.filter((p) => p.status !== 'confirmed' && windowEnd(p) > today)
		.sort((a, b) => a.date.localeCompare(b.date));

	const added: AddedBillLine[] = [];
	for (const p of open) {
		for (const dueDate of nextOccurrences(bill, p.date, windowEnd(p))) {
			if (taken.has(dueDate)) continue;
			const lineId = addLine(db, userId, p.id, { kind: 'bill', billId, dueDate });
			taken.add(dueDate);
			added.push({ paycheckId: p.id, lineId, dueDate });
			touched.add(p.id);
		}
	}
	return { added, touched: [...touched] };
}
