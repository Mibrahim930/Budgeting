import { isDate, today } from '$lib/month';
import { nextOccurrence, nextOccurrences } from '$lib/planner/occurrences';
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Db } from '../db/client';
import {
	BILL_FREQUENCIES,
	category,
	finAccount,
	paycheck,
	paycheckLine,
	recurringBill,
	type BillFrequency
} from '../db/schema';
import { newId } from '../id';
import { getAccount } from './accounts';
import { syncBillIntoPlans, type AddedBillLine } from './bill-sync';
import { windowEnd } from './paychecks';
import { assertCategory, ValidationError } from './transactions';

export type BillRow = typeof recurringBill.$inferSelect;

export interface BillInput {
	name: string;
	/** Positive cents. */
	amountMinor: number;
	frequency: BillFrequency;
	dayOfMonth?: number | null;
	monthOfYear?: number | null;
	intervalWeeks?: number | null;
	startDate: string;
	endedAt?: string | null;
	/** Paid from. */
	accountId: string;
	categoryId?: string | null;
	/** Credit card or loan this bill pays down. */
	payToAccountId?: string | null;
}

const inRange = (n: number | null | undefined, lo: number, hi: number): n is number =>
	Number.isInteger(n) && n! >= lo && n! <= hi;

/** Validate and normalise a bill: fields that don't apply to the frequency are stored as null. */
function billValues(db: Db, userId: string, input: BillInput) {
	const name = input.name.trim();
	if (!name) throw new ValidationError('Give the bill a name');
	if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
		throw new ValidationError('Amount must be more than zero');
	}
	if (!BILL_FREQUENCIES.includes(input.frequency)) throw new ValidationError('Choose how often');
	if (!isDate(input.startDate)) throw new ValidationError('First due date must be YYYY-MM-DD');
	const endedAt = input.endedAt || null;
	if (endedAt && !isDate(endedAt)) throw new ValidationError('End date must be YYYY-MM-DD');
	if (endedAt && endedAt < input.startDate) {
		throw new ValidationError('End date cannot be before the first due date');
	}

	const f = input.frequency;
	const monthlyish = f === 'monthly' || f === 'yearly';
	if (monthlyish && !inRange(input.dayOfMonth, 1, 31)) {
		throw new ValidationError('Day of month must be 1 to 31');
	}
	if (f === 'yearly' && !inRange(input.monthOfYear, 1, 12)) {
		throw new ValidationError('Month must be 1 to 12');
	}
	if (f === 'every_n_weeks' && !inRange(input.intervalWeeks, 1, 52)) {
		throw new ValidationError('Weeks must be 1 to 52');
	}

	if (!getAccount(db, userId, input.accountId)) throw new ValidationError('Unknown account');
	assertCategory(db, userId, input.categoryId);
	const payTo = input.payToAccountId || null;
	if (payTo) {
		const target = getAccount(db, userId, payTo);
		if (!target) throw new ValidationError('Unknown account');
		if (target.type !== 'credit' && target.type !== 'loan') {
			throw new ValidationError('A bill can only pay off a credit card or loan');
		}
		if (payTo === input.accountId) {
			throw new ValidationError('A bill cannot pay off the account it is paid from');
		}
	}

	return {
		name,
		amountMinor: input.amountMinor,
		frequency: f,
		dayOfMonth: monthlyish ? input.dayOfMonth! : null,
		monthOfYear: f === 'yearly' ? input.monthOfYear! : null,
		intervalWeeks: f === 'every_n_weeks' ? input.intervalWeeks! : null,
		startDate: input.startDate,
		endedAt,
		accountId: input.accountId,
		categoryId: input.categoryId || null,
		payToAccountId: payTo
	};
}

export function getBill(db: Db, userId: string, id: string): BillRow | undefined {
	return db
		.select()
		.from(recurringBill)
		.where(and(eq(recurringBill.id, id), eq(recurringBill.userId, userId)))
		.get();
}

/** `today` is the day plans' windows are judged against (see `syncBillIntoPlans`). */
interface SyncOptions {
	today?: string;
}

/**
 * Create a bill and add its due dates to every open plan whose window contains them.
 * Returns the bill id and the lines that were added.
 */
export function createBillAndPlan(
	db: Db,
	userId: string,
	input: BillInput,
	{ today: asOf = today() }: SyncOptions = {}
): { id: string; added: AddedBillLine[] } {
	const values = billValues(db, userId, input);
	const id = newId();
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		t.insert(recurringBill)
			.values({ id, userId, ...values })
			.run();
		return { id, added: syncBillIntoPlans(t, userId, id, { today: asOf }).added };
	});
}

/** Create a bill (added to open plans as `createBillAndPlan` does). Returns its id. */
export function createBill(db: Db, userId: string, input: BillInput): string {
	return createBillAndPlan(db, userId, input).id;
}

/**
 * Edit a bill. Its planned lines in plans that haven't ended follow the change (moved, refreshed
 * or added to open plans); a name or amount typed into a plan is kept, and ticked lines and past
 * plans keep their snapshot. Returns the ids of the plans that changed.
 */
export function updateBill(
	db: Db,
	userId: string,
	id: string,
	input: BillInput,
	{ today: asOf = today() }: SyncOptions = {}
): { touched: string[] } {
	const old = getBill(db, userId, id);
	if (!old) throw new ValidationError('Bill not found');
	const values = billValues(db, userId, input);
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		t.update(recurringBill)
			.set(values)
			.where(and(eq(recurringBill.id, id), eq(recurringBill.userId, userId)))
			.run();
		const previous = { name: old.name, amountMinor: old.amountMinor };
		return { touched: syncBillIntoPlans(t, userId, id, { previous, today: asOf }).touched };
	});
}

/** Stop a bill: `endedAt` is its last due date (inclusive). Later planned lines are removed. */
export function endBill(
	db: Db,
	userId: string,
	id: string,
	endedAt: string,
	{ today: asOf = today() }: SyncOptions = {}
) {
	const bill = getBill(db, userId, id);
	if (!bill) throw new ValidationError('Bill not found');
	if (!isDate(endedAt)) throw new ValidationError('End date must be YYYY-MM-DD');
	if (endedAt < bill.startDate) {
		throw new ValidationError('End date cannot be before the first due date');
	}
	db.transaction((tx) => {
		const t = tx as unknown as Db;
		t.update(recurringBill)
			.set({ endedAt })
			.where(and(eq(recurringBill.id, id), eq(recurringBill.userId, userId)))
			.run();
		// Planned lines after the last due date are no longer occurrences, so they go (past plans
		// keep theirs). Name and amount don't change, so items typed by hand stay as they are.
		syncBillIntoPlans(t, userId, id, { previous: bill, today: asOf });
	});
}

/**
 * Delete a bill and its still-planned lines in plans whose window hasn't ended. Done lines, and
 * every line in a past plan, keep their snapshot (bill_id → null; a bill item is kind = 'bill').
 */
export function deleteBill(
	db: Db,
	userId: string,
	id: string,
	{ today: asOf = today() }: SyncOptions = {}
) {
	const doomed = db
		.select({ id: paycheckLine.id, date: paycheck.date, nextDate: paycheck.nextDate })
		.from(paycheckLine)
		.innerJoin(paycheck, eq(paycheck.id, paycheckLine.paycheckId))
		.where(
			and(
				eq(paycheckLine.userId, userId),
				eq(paycheckLine.billId, id),
				eq(paycheckLine.status, 'planned')
			)
		)
		.all()
		.filter((l) => windowEnd(l) > asOf)
		.map((l) => l.id);
	db.transaction((tx) => {
		if (doomed.length) {
			tx.delete(paycheckLine)
				.where(and(eq(paycheckLine.userId, userId), inArray(paycheckLine.id, doomed)))
				.run();
		}
		tx.delete(recurringBill)
			.where(and(eq(recurringBill.id, id), eq(recurringBill.userId, userId)))
			.run();
	});
}

const payTo = alias(finAccount, 'pay_to');

/** Bills joined with their account, category and pay-to names. */
function billsWithNames(db: Db, userId: string) {
	return db
		.select({
			bill: recurringBill,
			accountName: finAccount.name,
			categoryName: category.name,
			payToAccountName: payTo.name
		})
		.from(recurringBill)
		.innerJoin(finAccount, eq(finAccount.id, recurringBill.accountId))
		.leftJoin(category, eq(category.id, recurringBill.categoryId))
		.leftJoin(payTo, eq(payTo.id, recurringBill.payToAccountId))
		.where(eq(recurringBill.userId, userId))
		.orderBy(asc(recurringBill.name))
		.all()
		.map((r) => ({
			...r.bill,
			accountName: r.accountName,
			categoryName: r.categoryName,
			payToAccountName: r.payToAccountName
		}));
}

export type BillListItem = ReturnType<typeof billsWithNames>[number] & {
	/** Next due date on or after `asOf`; null once the bill has ended. */
	nextDue: string | null;
	ended: boolean;
};

/** Bills by name with their next due date. Ended bills (no more due dates) only on request. */
export function listBills(
	db: Db,
	userId: string,
	{ includeEnded = false, asOf = today() }: { includeEnded?: boolean; asOf?: string } = {}
): BillListItem[] {
	return billsWithNames(db, userId)
		.map((b) => {
			const nextDue = nextOccurrence(b, asOf);
			return { ...b, nextDue, ended: nextDue === null };
		})
		.filter((b) => includeEnded || !b.ended);
}

export interface BillOccurrence {
	billId: string;
	name: string;
	amountMinor: number;
	dueDate: string;
	accountId: string;
	accountName: string;
	categoryId: string | null;
	categoryName: string | null;
	payToAccountId: string | null;
	payToAccountName: string | null;
	/** Set when this occurrence is already a line in one of the user's plans. */
	plannedLineId: string | null;
	plannedPaycheckId: string | null;
	/** The payday of that plan. */
	plannedPaycheckDate: string | null;
	/** The amount that plan holds for it (the person may have changed it there). */
	plannedAmountMinor: number | null;
}

/** Every bill occurrence due in `[from, to)`, by due date then name, marked when already planned. */
export function billsDueBetween(
	db: Db,
	userId: string,
	from: string,
	to: string
): BillOccurrence[] {
	const occurrences = billsWithNames(db, userId).flatMap((b) =>
		nextOccurrences(b, from, to).map((dueDate) => ({ b, dueDate }))
	);
	if (occurrences.length === 0) return [];

	const planned = db
		.select({
			id: paycheckLine.id,
			paycheckId: paycheckLine.paycheckId,
			paycheckDate: paycheck.date,
			billId: paycheckLine.billId,
			dueDate: paycheckLine.dueDate,
			amountMinor: paycheckLine.amountMinor
		})
		.from(paycheckLine)
		.innerJoin(paycheck, and(eq(paycheck.id, paycheckLine.paycheckId), eq(paycheck.userId, userId)))
		.where(
			and(
				eq(paycheckLine.userId, userId),
				inArray(paycheckLine.billId, [...new Set(occurrences.map((o) => o.b.id))]),
				gte(paycheckLine.dueDate, from),
				lt(paycheckLine.dueDate, to)
			)
		)
		.all();
	const byKey = new Map(planned.map((p) => [`${p.billId}|${p.dueDate}`, p]));

	return occurrences
		.map(({ b, dueDate }) => {
			const line = byKey.get(`${b.id}|${dueDate}`);
			return {
				billId: b.id,
				name: b.name,
				amountMinor: b.amountMinor,
				dueDate,
				accountId: b.accountId,
				accountName: b.accountName,
				categoryId: b.categoryId,
				categoryName: b.categoryName,
				payToAccountId: b.payToAccountId,
				payToAccountName: b.payToAccountName,
				plannedLineId: line?.id ?? null,
				plannedPaycheckId: line?.paycheckId ?? null,
				plannedPaycheckDate: line?.paycheckDate ?? null,
				plannedAmountMinor: line?.amountMinor ?? null
			};
		})
		.sort((a, c) => a.dueDate.localeCompare(c.dueDate) || a.name.localeCompare(c.name));
}
