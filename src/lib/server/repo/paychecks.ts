import { addDays, dayDiff, isDate, today } from '$lib/month';
import type { ConfirmResult } from '$lib/planner/describe';
import { nextOccurrences } from '$lib/planner/occurrences';
import {
	nextPayday,
	paydayOnOrAfter,
	paydayOnOrBefore,
	paydayPlanned,
	paydayToPlan,
	type PaydayOffer,
	type PlanWindow
} from '$lib/planner/payday';
import { planTotals, projectBalances, type PlanTotals } from '$lib/planner/plan-math';
import { and, asc, desc, eq, gte, inArray, lt, max, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { payee, paycheck, paycheckLine, txn, type LineKind } from '../db/schema';
import { newId } from '../id';
import { getAccount, listAccounts, type AccountRow } from './accounts';
import { billsDueBetween, getBill, listBills, type BillOccurrence } from './bills';
import { getCategory } from './categories';
import { defaultIncomeCategoryId, getPaySchedule } from './pay-schedule';
import { suggestMatches, type IncomeMatch, type LineMatch } from './plan-matching';
import {
	assertCategory,
	createTransaction,
	deleteTransaction,
	getTransaction,
	getTransferPartner,
	updateTransaction,
	ValidationError
} from './transactions';

export {
	linkIncome,
	linkLine,
	suggestIncomeMatch,
	suggestLineMatches,
	type IncomeMatch,
	type LineMatch
} from './plan-matching';

export type PaycheckRow = typeof paycheck.$inferSelect;
export type LineRow = typeof paycheckLine.$inferSelect;
export type PaycheckStatus = 'planned' | 'partial' | 'confirmed';

const INCOME_PAYEE = 'Paycheck';
const DEFAULT_WINDOW_DAYS = 14;
/** The longest a paycheck can cover: a next payday further out is almost surely a typo. */
const MAX_WINDOW_DAYS = 366;
/** Whether `nextDate` is a usable next payday for a paycheck on `date`. */
const nextDateFits = (date: string, nextDate: string) =>
	nextDate > date && dayDiff(date, nextDate) <= MAX_WINDOW_DAYS;

// ---------------------------------------------------------------------------
// Paychecks
// ---------------------------------------------------------------------------

export interface PaycheckInput {
	date: string;
	/** Net pay, positive cents. */
	amountMinor: number;
	/** Deposit account. */
	accountId: string;
	incomeCategoryId?: string | null;
	/** Expected next payday; defaults from the pay schedule (or +14 days). */
	nextDate?: string | null;
	note?: string | null;
}

/** One bill occurrence to add to a new plan. */
export interface BillPick {
	billId: string;
	dueDate: string;
}

export function getPaycheckRow(db: Db, userId: string, id: string): PaycheckRow | undefined {
	return db
		.select()
		.from(paycheck)
		.where(and(eq(paycheck.id, id), eq(paycheck.userId, userId)))
		.get();
}

function requirePaycheck(db: Db, userId: string, id: string): PaycheckRow {
	const row = getPaycheckRow(db, userId, id);
	if (!row) throw new ValidationError('Paycheck not found');
	return row;
}

/** The end (exclusive) of the bills window a paycheck covers. */
export const windowEnd = (p: { date: string; nextDate: string | null }) =>
	p.nextDate ?? addDays(p.date, DEFAULT_WINDOW_DAYS);

function validatePaycheck(db: Db, userId: string, p: PaycheckInput) {
	if (!isDate(p.date)) throw new ValidationError('Date must be YYYY-MM-DD');
	if (!Number.isSafeInteger(p.amountMinor) || p.amountMinor <= 0) {
		throw new ValidationError('Pay must be more than zero');
	}
	if (!getAccount(db, userId, p.accountId)) throw new ValidationError('Unknown account');
	assertCategory(db, userId, p.incomeCategoryId);
	if (p.nextDate) {
		if (!isDate(p.nextDate)) throw new ValidationError('Next payday must be YYYY-MM-DD');
		if (p.nextDate <= p.date) throw new ValidationError('Next payday must be after this one');
		if (!nextDateFits(p.date, p.nextDate)) {
			throw new ValidationError('Pick a next payday within a year of this payday');
		}
	}
}

/** Create a paycheck plan, optionally with bill lines for the chosen occurrences. */
export function createPaycheck(
	db: Db,
	userId: string,
	input: PaycheckInput,
	{ billOccurrences = [] }: { billOccurrences?: BillPick[] } = {}
): string {
	const schedule = getPaySchedule(db, userId);
	const values = {
		date: input.date,
		amountMinor: input.amountMinor,
		accountId: input.accountId,
		incomeCategoryId:
			input.incomeCategoryId ?? schedule?.incomeCategoryId ?? defaultIncomeCategoryId(db, userId),
		nextDate:
			input.nextDate ||
			(isDate(input.date)
				? schedule
					? nextPayday(schedule, input.date)
					: addDays(input.date, DEFAULT_WINDOW_DAYS)
				: null),
		note: input.note?.trim() || null
	};
	validatePaycheck(db, userId, values);
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		const id = newId();
		t.insert(paycheck)
			.values({ id, userId, ...values })
			.run();
		for (const b of billOccurrences) {
			addLine(t, userId, id, { kind: 'bill', billId: b.billId, dueDate: b.dueDate });
		}
		return id;
	});
}

/** A bill item that moved in or out of a plan when its dates changed. */
export interface MovedBill {
	label: string;
	dueDate: string;
}

/**
 * Edit a paycheck. A recorded income transaction is kept in sync. When the payday or next payday
 * changes, the plan's bills follow the new window `[date, windowEnd)`: planned (not done) bill
 * items now outside it are removed, and bill occurrences in no plan that the new window covers and
 * the old one did not are added. Returns what moved.
 */
export function updatePaycheck(
	db: Db,
	userId: string,
	id: string,
	patch: Partial<PaycheckInput>
): { removed: MovedBill[]; added: MovedBill[] } {
	const existing = requirePaycheck(db, userId, id);
	const next = {
		date: patch.date ?? existing.date,
		amountMinor: patch.amountMinor ?? existing.amountMinor,
		accountId: patch.accountId ?? existing.accountId,
		incomeCategoryId:
			patch.incomeCategoryId !== undefined ? patch.incomeCategoryId : existing.incomeCategoryId,
		nextDate: nextDateFor(db, userId, patch, existing),
		note: patch.note !== undefined ? patch.note?.trim() || null : existing.note
	};
	validatePaycheck(db, userId, next);
	const income = existing.incomeTxnId
		? getTransaction(db, userId, existing.incomeTxnId)
		: undefined;
	// What this edit changes on the plan. Only those fields are carried to the recorded income: a
	// linked bank deposit can be dated a few days from payday, or have been corrected by hand, and a
	// note or next-payday edit must never rewrite it.
	const changed = {
		date: next.date !== existing.date,
		amount: next.amountMinor !== existing.amountMinor,
		account: next.accountId !== existing.accountId,
		category: next.incomeCategoryId !== existing.incomeCategoryId
	};
	const incomeChanged =
		!!income && (changed.date || changed.amount || changed.account || changed.category);
	if (incomeChanged && income.reconciled) {
		throw new ValidationError('This paycheck’s income is reconciled and can’t change');
	}
	const datesChanged = next.date !== existing.date || next.nextDate !== existing.nextDate;
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		t.update(paycheck)
			.set(next)
			.where(and(eq(paycheck.id, id), eq(paycheck.userId, userId)))
			.run();
		if (income && incomeChanged) {
			updateTransaction(t, userId, income.id, {
				accountId: changed.account ? next.accountId : income.accountId,
				date: changed.date ? next.date : income.date,
				amountMinor: changed.amount ? next.amountMinor : income.amountMinor,
				payeeName: payeeName(t, userId, income.payeeId),
				categoryId: changed.category ? next.incomeCategoryId : income.categoryId,
				memo: income.memo
			});
		}
		if (!datesChanged) return { removed: [], added: [] };
		return syncPlanWindow(t, userId, id, existing, next);
	});
}

/** A transaction's payee name, so rewriting the transaction keeps it. */
function payeeName(db: Db, userId: string, payeeId: string | null): string | null {
	if (!payeeId) return null;
	return (
		db
			.select({ name: payee.name })
			.from(payee)
			.where(and(eq(payee.id, payeeId), eq(payee.userId, userId)))
			.get()?.name ?? null
	);
}

/**
 * The next payday an edit leaves a plan with: the one given; the saved one when the patch has none;
 * and, when the patch clears it (`''` or null), the schedule's next payday after the (new) date, or
 * date + 14 days without a schedule. A plan never loses its next payday by an edit (amendment A7):
 * a stored null would silently widen a weekly plan's window to 14 days.
 */
function nextDateFor(
	db: Db,
	userId: string,
	patch: Partial<PaycheckInput>,
	existing: PaycheckRow
): string | null {
	if (patch.nextDate === undefined) return existing.nextDate;
	if (patch.nextDate) return patch.nextDate;
	const date = patch.date ?? existing.date;
	if (!isDate(date)) return null;
	const schedule = getPaySchedule(db, userId);
	return schedule ? nextPayday(schedule, date) : addDays(date, DEFAULT_WINDOW_DAYS);
}

/** The bill half of `updatePaycheck`: run inside its transaction, after the dates are saved. */
function syncPlanWindow(
	db: Db,
	userId: string,
	id: string,
	before: { date: string; nextDate: string | null },
	after: { date: string; nextDate: string | null }
) {
	const oldEnd = windowEnd(before);
	const newEnd = windowEnd(after);
	const removed: MovedBill[] = [];
	for (const line of listLineRows(db, userId, id)) {
		if (line.kind !== 'bill' || line.status !== 'planned' || !line.dueDate) continue;
		if (line.dueDate >= after.date && line.dueDate < newEnd) continue;
		db.delete(paycheckLine)
			.where(and(eq(paycheckLine.id, line.id), eq(paycheckLine.userId, userId)))
			.run();
		removed.push({ label: line.label, dueDate: line.dueDate });
	}
	const added: MovedBill[] = [];
	for (const o of billsDueBetween(db, userId, after.date, newEnd)) {
		if (o.plannedLineId) continue;
		if (o.dueDate >= before.date && o.dueDate < oldEnd) continue;
		addLine(db, userId, id, { kind: 'bill', billId: o.billId, dueDate: o.dueDate });
		added.push({ label: o.name, dueDate: o.dueDate });
	}
	return { removed, added };
}

const hasTicks = (db: Db, userId: string, p: PaycheckRow) =>
	!!p.incomeTxnId ||
	!!db
		.select({ id: paycheckLine.id })
		.from(paycheckLine)
		.where(
			and(
				eq(paycheckLine.userId, userId),
				eq(paycheckLine.paycheckId, p.id),
				eq(paycheckLine.status, 'done')
			)
		)
		.get();

/** Delete a plan. Refused while anything on it is ticked. */
export function deletePaycheck(db: Db, userId: string, id: string) {
	const p = requirePaycheck(db, userId, id);
	if (hasTicks(db, userId, p)) {
		throw new ValidationError('Uncheck everything on this paycheck before deleting it');
	}
	db.transaction((tx) => {
		tx.delete(paycheckLine)
			.where(and(eq(paycheckLine.userId, userId), eq(paycheckLine.paycheckId, id)))
			.run();
		tx.delete(paycheck)
			.where(and(eq(paycheck.id, id), eq(paycheck.userId, userId)))
			.run();
	});
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

export interface LineInput {
	kind: LineKind;
	/** Cents, >= 0. Bill lines default to the bill's amount. */
	amountMinor?: number;
	/** Defaults to the target account, category or bill name. */
	label?: string | null;
	/** Null means the paycheck's deposit account. Ignored for bills (snapshot from the bill). */
	fromAccountId?: string | null;
	toAccountId?: string | null;
	categoryId?: string | null;
	billId?: string | null;
	dueDate?: string | null;
}

export function getLine(db: Db, userId: string, id: string): LineRow | undefined {
	return db
		.select()
		.from(paycheckLine)
		.where(and(eq(paycheckLine.id, id), eq(paycheckLine.userId, userId)))
		.get();
}

function requireLine(db: Db, userId: string, id: string): LineRow {
	const line = getLine(db, userId, id);
	if (!line) throw new ValidationError('Item not found');
	return line;
}

function checkAmount(n: number | undefined): number {
	if (n === undefined || !Number.isSafeInteger(n) || n < 0) {
		throw new ValidationError('Enter an amount of zero or more');
	}
	return n;
}

function ownedAccount(db: Db, userId: string, id: string | null | undefined): AccountRow | null {
	if (!id) return null;
	const a = getAccount(db, userId, id);
	if (!a) throw new ValidationError('Unknown account');
	return a;
}

const isDebtAccount = (a: AccountRow) => a.type === 'credit' || a.type === 'loan';

/**
 * Validate a line against the kind's rules and return the columns to store. `savedDueDate` is the
 * line's current day, which is kept even when the plan's dates have since moved away from it.
 */
function resolveLine(
	db: Db,
	userId: string,
	p: PaycheckRow,
	input: LineInput,
	savedDueDate: string | null = null
) {
	const label = input.label?.trim() || '';
	if (input.kind === 'bill') return resolveBillLine(db, userId, input, label);

	const amountMinor = checkAmount(input.amountMinor);
	const from = ownedAccount(db, userId, input.fromAccountId);
	const to = ownedAccount(db, userId, input.toAccountId);
	assertCategory(db, userId, input.categoryId);
	const fromId = from?.id ?? p.accountId;
	if (to && to.id === fromId) throw new ValidationError('Choose a different account');

	switch (input.kind) {
		case 'savings':
			if (!to) throw new ValidationError('Choose an account to save into');
			if (isDebtAccount(to))
				throw new ValidationError('Use a payment for cards and loans, not savings');
			if (to.id === p.accountId) throw new ValidationError('Choose a different account');
			break;
		case 'debt':
			if (!to) throw new ValidationError('Choose a card or loan to pay');
			if (!isDebtAccount(to)) throw new ValidationError('Debt payments go to a card or loan');
			break;
		case 'spending':
			if (to && to.type !== 'cash') {
				throw new ValidationError('Spending money can only be withdrawn to a cash account');
			}
			break;
		default:
			throw new ValidationError('Unknown kind of item');
	}

	const categoryName = input.categoryId ? getCategory(db, userId, input.categoryId)?.name : null;
	const fallback = input.kind === 'spending' ? categoryName : to?.name;
	if (!label && !fallback) throw new ValidationError('Give this item a name');
	// An optional day the item is needed by ("by Mon, Dec 7").
	const dueDate = input.dueDate || null;
	if (dueDate && !isDate(dueDate)) throw new ValidationError('Pick a valid day');
	if (dueDate && dueDate !== savedDueDate && (dueDate < p.date || dueDate >= windowEnd(p))) {
		throw new ValidationError('Pick a day between this payday and the next');
	}
	return {
		kind: input.kind,
		label: label || fallback!,
		amountMinor,
		fromAccountId: from?.id ?? null,
		toAccountId: to?.id ?? null,
		categoryId: input.categoryId || null,
		billId: null,
		dueDate
	};
}

/** A bill line snapshots the bill; the occurrence can be in only one plan. */
function resolveBillLine(db: Db, userId: string, input: LineInput, label: string) {
	if (!input.billId || !input.dueDate) throw new ValidationError('Choose a bill');
	const bill = getBill(db, userId, input.billId);
	if (!bill) throw new ValidationError('Unknown bill');
	if (
		!isDate(input.dueDate) ||
		!nextOccurrences(bill, input.dueDate, addDays(input.dueDate, 1))[0]
	) {
		throw new ValidationError('That bill isn’t due on that date');
	}
	const taken = db
		.select({ id: paycheckLine.id })
		.from(paycheckLine)
		.where(
			and(
				eq(paycheckLine.userId, userId),
				eq(paycheckLine.billId, bill.id),
				eq(paycheckLine.dueDate, input.dueDate)
			)
		)
		.get();
	if (taken) throw new ValidationError('That bill is already in a plan');
	return {
		kind: 'bill' as const,
		label: label || bill.name,
		amountMinor: checkAmount(input.amountMinor ?? bill.amountMinor),
		fromAccountId: bill.accountId,
		toAccountId: bill.payToAccountId,
		categoryId: bill.categoryId,
		billId: bill.id,
		dueDate: input.dueDate
	};
}

/** Add a planned line to a paycheck. Returns its id. */
export function addLine(db: Db, userId: string, paycheckId: string, input: LineInput): string {
	const p = requirePaycheck(db, userId, paycheckId);
	const values = resolveLine(db, userId, p, input);
	const sort =
		(db
			.select({ m: max(paycheckLine.sort) })
			.from(paycheckLine)
			.where(and(eq(paycheckLine.userId, userId), eq(paycheckLine.paycheckId, paycheckId)))
			.get()?.m ?? -1) + 1;
	const id = newId();
	db.insert(paycheckLine)
		.values({ id, userId, paycheckId, sort, ...values })
		.run();
	return id;
}

export type LinePatch = Omit<Partial<LineInput>, 'kind' | 'billId'>;

/**
 * Edit a planned line. Bill lines only change label and amount (the rest, due date included, is
 * the bill snapshot). Other lines keep any field the patch leaves out, their day included.
 */
export function updateLine(db: Db, userId: string, lineId: string, patch: LinePatch) {
	const line = requireLine(db, userId, lineId);
	if (line.status === 'done') throw new ValidationError('Uncheck this item before editing it');
	let values: Partial<LineRow>;
	if (line.kind === 'bill') {
		const label = patch.label !== undefined ? patch.label?.trim() : line.label;
		if (!label) throw new ValidationError('Give this item a name');
		values = { label, amountMinor: checkAmount(patch.amountMinor ?? line.amountMinor) };
	} else {
		const p = requirePaycheck(db, userId, line.paycheckId);
		const pick = <K extends keyof LinePatch>(k: K, current: LinePatch[K]) =>
			patch[k] !== undefined ? patch[k] : current;
		values = resolveLine(
			db,
			userId,
			p,
			{
				kind: line.kind,
				label: pick('label', line.label),
				amountMinor: pick('amountMinor', line.amountMinor),
				fromAccountId: pick('fromAccountId', line.fromAccountId),
				toAccountId: pick('toAccountId', line.toAccountId),
				categoryId: pick('categoryId', line.categoryId),
				dueDate: pick('dueDate', line.dueDate)
			},
			line.dueDate
		);
	}
	db.update(paycheckLine)
		.set(values)
		.where(and(eq(paycheckLine.id, lineId), eq(paycheckLine.userId, userId)))
		.run();
}

/** Remove a planned line. */
export function removeLine(db: Db, userId: string, lineId: string) {
	const line = requireLine(db, userId, lineId);
	if (line.status === 'done') throw new ValidationError('Uncheck this item before removing it');
	db.delete(paycheckLine)
		.where(and(eq(paycheckLine.id, lineId), eq(paycheckLine.userId, userId)))
		.run();
}

function listLineRows(db: Db, userId: string, paycheckId: string): LineRow[] {
	return db
		.select()
		.from(paycheckLine)
		.where(and(eq(paycheckLine.userId, userId), eq(paycheckLine.paycheckId, paycheckId)))
		.orderBy(asc(paycheckLine.sort), asc(paycheckLine.createdAt))
		.all();
}

/** Turn whatever is left to allocate into one spending line. Returns its id. */
export function allocateLeftover(
	db: Db,
	userId: string,
	paycheckId: string,
	label = 'Spending money',
	categoryId: string | null = null
): string {
	const p = requirePaycheck(db, userId, paycheckId);
	const { left } = planTotals(p, listLineRows(db, userId, paycheckId));
	if (left <= 0) throw new ValidationError('Nothing left to spend');
	return addLine(db, userId, paycheckId, {
		kind: 'spending',
		amountMinor: left,
		label: label.trim() || 'Spending money',
		categoryId
	});
}

// ---------------------------------------------------------------------------
// Confirming (ticking) income and lines
// ---------------------------------------------------------------------------

/** Refuse to remove a transaction (or its transfer partner) that has been reconciled. */
function assertNotReconciled(db: Db, userId: string, row: typeof txn.$inferSelect) {
	const partner = getTransferPartner(db, userId, row);
	if (row.reconciled || partner?.reconciled) {
		throw new ValidationError('That transaction is reconciled, so it can’t be unchecked');
	}
}

const accountName = (db: Db, userId: string, id: string | null) =>
	id ? (getAccount(db, userId, id)?.name ?? null) : null;

/**
 * Tick "Paycheck received": record the income on the deposit account. Returns what was recorded
 * (`none` when it already was).
 */
export function confirmIncome(db: Db, userId: string, paycheckId: string): ConfirmResult {
	const p = requirePaycheck(db, userId, paycheckId);
	const result: ConfirmResult = {
		type: p.incomeTxnId ? 'none' : 'income',
		amountMinor: p.amountMinor,
		label: 'Paycheck received',
		fromAccountName: null,
		toAccountName: accountName(db, userId, p.accountId),
		date: p.date
	};
	if (p.incomeTxnId) return result;
	db.transaction((tx) => {
		const t = tx as unknown as Db;
		const txnId = createTransaction(t, userId, {
			accountId: p.accountId,
			date: p.date,
			amountMinor: p.amountMinor,
			payeeName: INCOME_PAYEE,
			categoryId: p.incomeCategoryId
		});
		t.update(paycheck)
			.set({ incomeTxnId: txnId })
			.where(and(eq(paycheck.id, p.id), eq(paycheck.userId, userId)))
			.run();
	});
	return result;
}

/**
 * Untick "Paycheck received": delete the income transaction the app recorded. A linked one (it
 * came from an import or bank sync, so it isn't `manual`) is only unlinked.
 */
export function unconfirmIncome(db: Db, userId: string, paycheckId: string) {
	const p = requirePaycheck(db, userId, paycheckId);
	if (!p.incomeTxnId) return;
	const income = getTransaction(db, userId, p.incomeTxnId);
	const row = income?.source === 'manual' ? income : undefined;
	if (row) assertNotReconciled(db, userId, row);
	db.transaction((tx) => {
		const t = tx as unknown as Db;
		if (row) deleteTransaction(t, userId, row.id);
		t.update(paycheck)
			.set({ incomeTxnId: null })
			.where(and(eq(paycheck.id, p.id), eq(paycheck.userId, userId)))
			.run();
	});
}

/**
 * Tick a line, creating its ledger transaction. Lines that move money to another account become
 * transfers; a bill without a pay-to account is an expense on its due date; earmarked spending
 * (no cash account) and $0 lines create nothing. `date` is used for everything except bills.
 */
export function confirmLine(db: Db, userId: string, lineId: string, date = today()): ConfirmResult {
	const line = requireLine(db, userId, lineId);
	const describe = (type: ConfirmResult['type'], fromId: string | null, when: string) => ({
		type,
		amountMinor: line.amountMinor,
		label: line.label,
		fromAccountName: accountName(db, userId, fromId),
		toAccountName: accountName(db, userId, line.toAccountId),
		date: when
	});
	if (line.status === 'done') return describe('none', line.fromAccountId, date);
	if (!isDate(date)) throw new ValidationError('Date must be YYYY-MM-DD');
	const p = requirePaycheck(db, userId, line.paycheckId);
	const from = line.fromAccountId ?? p.accountId;
	const when = line.kind === 'bill' ? (line.dueDate ?? date) : date;
	if ((line.kind === 'savings' || line.kind === 'debt') && !line.toAccountId) {
		throw new ValidationError('This item’s account no longer exists');
	}
	const earmarked = line.kind === 'spending' && !line.toAccountId;
	const records = !earmarked && line.amountMinor > 0;

	db.transaction((tx) => {
		const t = tx as unknown as Db;
		let txnId: string | null = null;
		if (records) {
			txnId = createTransaction(
				t,
				userId,
				line.toAccountId
					? {
							accountId: from,
							date: when,
							amountMinor: -line.amountMinor,
							transferAccountId: line.toAccountId,
							categoryId: line.categoryId,
							memo: line.label
						}
					: {
							accountId: from,
							date: when,
							amountMinor: -line.amountMinor,
							payeeName: line.label,
							categoryId: line.categoryId
						}
			);
		}
		t.update(paycheckLine)
			.set({
				status: 'done',
				txnId,
				txnOrigin: txnId ? 'created' : null,
				doneAt: new Date()
			})
			.where(and(eq(paycheckLine.id, line.id), eq(paycheckLine.userId, userId)))
			.run();
	});
	return describe(!records ? 'none' : line.toAccountId ? 'transfer' : 'expense', from, when);
}

/**
 * Untick a line. A transaction the app created is deleted (both transfer legs) unless it is
 * reconciled; a linked one is only unlinked; one already deleted from the ledger just resets.
 */
export function unconfirmLine(db: Db, userId: string, lineId: string) {
	const line = requireLine(db, userId, lineId);
	if (line.status === 'planned') return;
	const row =
		line.txnId && line.txnOrigin !== 'linked' ? getTransaction(db, userId, line.txnId) : undefined;
	if (row) assertNotReconciled(db, userId, row);
	db.transaction((tx) => {
		const t = tx as unknown as Db;
		if (row) deleteTransaction(t, userId, row.id);
		t.update(paycheckLine)
			.set({ status: 'planned', txnId: null, txnOrigin: null, doneAt: null })
			.where(and(eq(paycheckLine.id, line.id), eq(paycheckLine.userId, userId)))
			.run();
	});
}

// ---------------------------------------------------------------------------
// Reading plans
// ---------------------------------------------------------------------------

export function paycheckStatus(
	incomeConfirmed: boolean,
	lineCount: number,
	doneCount: number
): PaycheckStatus {
	if (!incomeConfirmed && doneCount === 0) return 'planned';
	return incomeConfirmed && doneCount === lineCount ? 'confirmed' : 'partial';
}

export type LineDetail = LineRow & {
	/** The account money leaves: the line's own, else the deposit account. */
	effectiveFromAccountId: string;
	fromAccountName: string | null;
	toAccountName: string | null;
	categoryName: string | null;
	/** Spending lines with a category: expenses in that category during the paycheck's window. */
	spentMinor: number | null;
};

export interface ProjectedBalance {
	accountId: string;
	name: string;
	type: AccountRow['type'];
	before: number;
	after: number;
}

export type PaycheckDetail = PaycheckRow & {
	accountName: string;
	incomeCategoryName: string | null;
	incomeConfirmed: boolean;
	/** Exclusive end of the window this plan covers. */
	windowEnd: string;
	status: PaycheckStatus;
	lines: LineDetail[];
	totals: PlanTotals;
	/** Deposit account first, then accounts the plan touches, then the rest. */
	projected: ProjectedBalance[];
	/** Planned spending with no cash account: stays in the deposit account until spent. */
	spendingMoneyMinor: number;
	billsDue: BillOccurrence[];
	/** Synced transactions that look like planned lines being paid, and the paycheck arriving. */
	matches: { lines: Record<string, LineMatch>; income: IncomeMatch | null };
};

/** Expense totals per category in `[from, to)`. */
function spentByCategory(db: Db, userId: string, ids: string[], from: string, to: string) {
	if (ids.length === 0) return new Map<string, number>();
	const rows = db
		.select({
			categoryId: txn.categoryId,
			spent: sql<number>`coalesce(-sum(${txn.amountMinor}), 0)`
		})
		.from(txn)
		.where(
			and(
				eq(txn.userId, userId),
				eq(txn.isParent, false),
				inArray(txn.categoryId, ids),
				lt(txn.amountMinor, 0),
				gte(txn.date, from),
				lt(txn.date, to)
			)
		)
		.groupBy(txn.categoryId)
		.all();
	return new Map(rows.map((r) => [r.categoryId!, r.spent]));
}

/** A plan with names, totals, projected balances, bills due in its window and spending so far. */
export function getPaycheck(db: Db, userId: string, id: string): PaycheckDetail | undefined {
	const p = getPaycheckRow(db, userId, id);
	if (!p) return undefined;
	const end = windowEnd(p);
	const accounts = listAccounts(db, userId, { includeArchived: true });
	const accountById = new Map(accounts.map((a) => [a.id, a]));
	const categoryName = (cid: string | null) =>
		cid ? (getCategory(db, userId, cid)?.name ?? null) : null;
	const rows = listLineRows(db, userId, id);
	const spent = spentByCategory(
		db,
		userId,
		[
			...new Set(
				rows.filter((l) => l.kind === 'spending' && l.categoryId).map((l) => l.categoryId!)
			)
		],
		p.date,
		end
	);

	const lines: LineDetail[] = rows.map((l) => {
		const fromId = l.fromAccountId ?? p.accountId;
		return {
			...l,
			effectiveFromAccountId: fromId,
			fromAccountName: accountById.get(fromId)?.name ?? null,
			toAccountName: l.toAccountId ? (accountById.get(l.toAccountId)?.name ?? null) : null,
			categoryName: categoryName(l.categoryId),
			spentMinor: l.kind === 'spending' && l.categoryId ? (spent.get(l.categoryId) ?? 0) : null
		};
	});

	const incomeConfirmed = !!p.incomeTxnId;
	const totals = planTotals(p, lines);
	const projection = projectBalances(
		{ accountId: p.accountId, amountMinor: p.amountMinor, incomeConfirmed },
		lines,
		new Map(accounts.map((a) => [a.id, a.balanceMinor]))
	);
	const touched = new Set(lines.flatMap((l) => [l.effectiveFromAccountId, l.toAccountId]));
	const rank = (aid: string) => (aid === p.accountId ? 0 : touched.has(aid) ? 1 : 2);
	const projected: ProjectedBalance[] = [];
	for (const [accountId, b] of projection) {
		const a = accountById.get(accountId);
		if (!a || (a.archivedAt && rank(accountId) === 2)) continue;
		projected.push({ accountId, name: a.name, type: a.type, before: b.before, after: b.after });
	}
	projected.sort((x, y) => {
		const ax = accountById.get(x.accountId)!;
		const ay = accountById.get(y.accountId)!;
		return (
			rank(x.accountId) - rank(y.accountId) || ax.sort - ay.sort || x.name.localeCompare(y.name)
		);
	});

	return {
		...p,
		accountName: accountById.get(p.accountId)?.name ?? '',
		incomeCategoryName: categoryName(p.incomeCategoryId),
		incomeConfirmed,
		windowEnd: end,
		status: paycheckStatus(
			incomeConfirmed,
			totals.doneCount + totals.plannedCount,
			totals.doneCount
		),
		lines,
		totals,
		projected,
		spendingMoneyMinor: lines
			.filter((l) => l.kind === 'spending' && !l.toAccountId && l.status === 'planned')
			.reduce((a, l) => a + l.amountMinor, 0),
		billsDue: billsDueBetween(db, userId, p.date, end),
		matches: suggestMatches(db, userId, p.id)
	};
}

export interface PaycheckSummary {
	id: string;
	date: string;
	nextDate: string | null;
	amountMinor: number;
	accountId: string;
	allocatedMinor: number;
	leftMinor: number;
	lineCount: number;
	doneCount: number;
	incomeConfirmed: boolean;
	status: PaycheckStatus;
}

/** Most recent paychecks first, with totals and status; `ids` keeps only those plans. */
export function listPaychecks(
	db: Db,
	userId: string,
	{ limit = 24, ids }: { limit?: number; ids?: string[] } = {}
): PaycheckSummary[] {
	if (ids && ids.length === 0) return [];
	const rows = db
		.select({
			p: paycheck,
			allocated: sql<number>`coalesce(sum(${paycheckLine.amountMinor}), 0)`,
			lineCount: sql<number>`count(${paycheckLine.id})`,
			doneCount: sql<number>`coalesce(sum(case when ${paycheckLine.status} = 'done' then 1 else 0 end), 0)`
		})
		.from(paycheck)
		.leftJoin(
			paycheckLine,
			and(eq(paycheckLine.paycheckId, paycheck.id), eq(paycheckLine.userId, userId))
		)
		.where(and(eq(paycheck.userId, userId), ids ? inArray(paycheck.id, ids) : undefined))
		.groupBy(paycheck.id)
		.orderBy(desc(paycheck.date), desc(paycheck.createdAt))
		.limit(limit)
		.all();
	return rows.map(({ p, allocated, lineCount, doneCount }) => {
		const incomeConfirmed = !!p.incomeTxnId;
		return {
			id: p.id,
			date: p.date,
			nextDate: p.nextDate,
			amountMinor: p.amountMinor,
			accountId: p.accountId,
			allocatedMinor: allocated,
			leftMinor: p.amountMinor - allocated,
			lineCount,
			doneCount,
			incomeConfirmed,
			status: paycheckStatus(incomeConfirmed, lineCount, doneCount)
		};
	});
}

// ---------------------------------------------------------------------------
// Which paycheck home shows
// ---------------------------------------------------------------------------

/** Every plan's date and window, in no particular order. */
export function planWindows(db: Db, userId: string): (PlanWindow & { id: string })[] {
	return db
		.select({ id: paycheck.id, date: paycheck.date, nextDate: paycheck.nextDate })
		.from(paycheck)
		.where(eq(paycheck.userId, userId))
		.all()
		.map((p) => ({ id: p.id, date: p.date, windowEnd: windowEnd(p) }));
}

/** A plan that no longer matches the pay schedule, and the dates that would match it. */
export interface PlanMove {
	id: string;
	date: string;
	windowEnd: string;
	newDate: string;
	newNextDate: string;
}

/**
 * Plans still running (`windowEnd > today`) that a changed pay schedule leaves out of step: their
 * next payday is not the schedule's, or a plan still ahead is not dated on a payday. Without a fix
 * the old window covers a real payday, so home never offers it.
 *
 * Only plans made no later than the paydays last changed (the schedule's `updatedAt`) are looked
 * at: a plan made since then has the dates the person chose with this schedule in place, such as
 * pay that came late or a next payday set by hand, and is left as it is.
 *
 * A plan still ahead whose paycheck is not received moves to the nearer payday (the earlier one on
 * a tie), unless another plan is dated that day; any other plan keeps its date. Either way the next
 * payday becomes the schedule's next one. Writes nothing; the person moves each with one tap.
 */
export function plansOffSchedule(db: Db, userId: string, todayDate = today()): PlanMove[] {
	const schedule = getPaySchedule(db, userId);
	if (!schedule) return [];
	const rows = db.select().from(paycheck).where(eq(paycheck.userId, userId)).all();
	const dated = new Set(rows.map((p) => p.date));
	const changed = schedule.updatedAt.getTime();
	return rows
		.filter((p) => windowEnd(p) > todayDate && p.createdAt.getTime() <= changed)
		.sort((a, b) => a.date.localeCompare(b.date))
		.flatMap((p): PlanMove[] => {
			let newDate = p.date;
			if (p.date > todayDate && !p.incomeTxnId && paydayOnOrAfter(schedule, p.date) !== p.date) {
				const before = paydayOnOrBefore(schedule, p.date);
				const after = paydayOnOrAfter(schedule, p.date);
				const nearer = dayDiff(before, p.date) <= dayDiff(p.date, after) ? before : after;
				if (!dated.has(nearer)) newDate = nearer;
			}
			const newNextDate = nextPayday(schedule, newDate);
			if (newDate === p.date && newNextDate === windowEnd(p)) return [];
			return [{ id: p.id, date: p.date, windowEnd: windowEnd(p), newDate, newNextDate }];
		});
}

/** A paycheck that is not planned yet ends up leading home this many days before its payday. */
export const PLAN_LEAD_DAYS = 2;

export type HomeEntry =
	| { kind: 'plan'; id: string; date: string }
	| { kind: 'draft'; date: string; nextDate: string; late: boolean };

type PlanRef = { id: string; date: string; windowEnd: string };
type Target = { date: string; nextDate: string; late: boolean };

const byDate = <T extends { date: string }>(xs: T[]) =>
	[...xs].sort((a, b) => a.date.localeCompare(b.date));

/**
 * What leads home (spec 5.3). current: the latest plan whose window holds today; ahead: the
 * earliest plan after today; target: the payday `paydayToPlan` offers. The earlier of ahead and
 * target is "next up"; it leads when it is a late draft or at most PLAN_LEAD_DAYS away, or when
 * nothing is current. A plan whose window has ended never leads. The candidates that don't lead
 * (at most two) are `others`, by date. Check marks never matter. Pure.
 */
export function pickHomeView(
	plans: PlanRef[],
	target: Target | null,
	todayDate: string
): { lead: HomeEntry | null; others: HomeEntry[] } {
	const sorted = byDate(plans);
	const planEntry = (p: PlanRef): HomeEntry => ({ kind: 'plan', id: p.id, date: p.date });
	const current = sorted.filter((p) => p.date <= todayDate && todayDate < p.windowEnd).at(-1);
	const ahead = sorted.find((p) => p.date > todayDate);
	const draft: HomeEntry | null = target
		? { kind: 'draft', date: target.date, nextDate: target.nextDate, late: target.late }
		: null;
	const aheadEntry = ahead ? planEntry(ahead) : null;
	const nextUp =
		aheadEntry && draft
			? aheadEntry.date <= draft.date
				? aheadEntry
				: draft
			: (aheadEntry ?? draft);
	const currentEntry = current ? planEntry(current) : null;
	const nextUpLeads =
		!!nextUp &&
		((nextUp.kind === 'draft' && nextUp.late) || dayDiff(todayDate, nextUp.date) <= PLAN_LEAD_DAYS);
	const lead = currentEntry && !nextUpLeads ? currentEntry : nextUp;
	const others = byDate(
		[currentEntry, aheadEntry, draft].filter((e): e is HomeEntry => !!e && e !== lead)
	);
	return { lead, others };
}

/**
 * The target `pickHomeView` gets: the suggestion, except that without a pay schedule a plan that
 * is current or ahead replaces today's draft (amendment A10).
 */
export function homeTarget<T extends Target>(
	suggestion: T,
	hasSchedule: boolean,
	plans: PlanWindow[],
	todayDate: string
): T | null {
	if (!hasSchedule && plans.some((p) => p.windowEnd > todayDate)) return null;
	return suggestion;
}

/** The plan reports treat as current: window holds today, else the earliest ahead, else the latest. */
export function pickCurrentPlan<T extends PlanWindow>(plans: T[], todayDate: string): T | null {
	const sorted = byDate(plans);
	return (
		sorted.filter((p) => p.date <= todayDate && todayDate < p.windowEnd).at(-1) ??
		sorted.find((p) => p.date > todayDate) ??
		sorted.at(-1) ??
		null
	);
}

/**
 * The account a new plan is paid into (amendment A11): the pay schedule's deposit account while it
 * is open and not a card or loan, else the first checking account, else the first other account
 * that is not a debt. Null when there is none.
 */
export function defaultDepositAccountId(db: Db, userId: string): string | null {
	const open = listAccounts(db, userId).filter((a) => !isDebtAccount(a));
	const depositId = getPaySchedule(db, userId)?.depositAccountId;
	const pick =
		open.find((a) => a.id === depositId) ?? open.find((a) => a.type === 'checking') ?? open[0];
	return pick?.id ?? null;
}

export interface PaycheckSuggestion extends PaydayOffer {
	/** Null when there is no pay schedule to take a typical amount from. */
	amountMinor: number | null;
	accountId: string | null;
	incomeCategoryId: string | null;
}

/**
 * Defaults for the next new paycheck: the payday `paydayToPlan` offers (never before the
 * schedule's anchor), or today covering 14 days without a schedule.
 */
export function suggestNextPaycheck(
	db: Db,
	userId: string,
	todayDate = today()
): PaycheckSuggestion {
	const schedule = getPaySchedule(db, userId);
	const accountId = defaultDepositAccountId(db, userId);
	if (!schedule) {
		return {
			date: todayDate,
			nextDate: addDays(todayDate, DEFAULT_WINDOW_DAYS),
			late: false,
			alternative: null,
			amountMinor: null,
			accountId,
			incomeCategoryId: defaultIncomeCategoryId(db, userId)
		};
	}
	return {
		...paydayToPlan(schedule, planWindows(db, userId), todayDate),
		amountMinor: schedule.amountMinor,
		accountId,
		incomeCategoryId: schedule.incomeCategoryId ?? defaultIncomeCategoryId(db, userId)
	};
}

/**
 * Bills due before a payday that are in no plan (the "gap", spec 5.4 and amendments A2 and A13):
 * occurrences with `from <= due < payday`, empty once the payday has come. Used for the offered
 * draft and for a plan that is still ahead (leading home, or as a row under it).
 *
 * `from` is today, raised to the previous scheduled payday when there is one: bills from that day
 * on belong to that payday's paycheck. Two refinements keep the list from repeating what home
 * already shows:
 * - when that previous payday is still to come (or is today) and no plan covers it, its own draft
 *   lists those bills and the gap before it, so this list is empty;
 * - a "previous payday" before the schedule's anchor never happened, so it is ignored;
 * - a plan dated after the previous payday and before this one (pay that came late, see
 *   `paydayPlanned`) raises `from` to its date: what is due before it is in its own list.
 *
 * In every case the list looks back at most 14 days (the default window) before the payday, so a
 * payday weeks ahead (no schedule, a first payday far in the future, a monthly cadence) does not
 * list every bill until then (amendment A17).
 */
export function billsDueBeforePayday(
	db: Db,
	userId: string,
	todayDate: string,
	payday: string
): BillOccurrence[] {
	if (payday <= todayDate) return [];
	const schedule = getPaySchedule(db, userId);
	const windowStart = addDays(payday, -DEFAULT_WINDOW_DAYS);
	let from = windowStart > todayDate ? windowStart : todayDate;
	if (schedule) {
		const previous = paydayOnOrBefore(schedule, addDays(payday, -1));
		if (previous >= schedule.anchorDate) {
			const plans = planWindows(db, userId);
			const covered = paydayPlanned(schedule, plans, previous);
			if (previous >= todayDate && !covered) return [];
			if (previous > from) from = previous;
			// A plan dated between the two (pay that came a day or two late) lists what is due
			// before it itself.
			for (const p of plans) if (p.date > from && p.date < payday) from = p.date;
		}
	}
	return billsDueBetween(db, userId, from, payday).filter((o) => !o.plannedLineId);
}

export interface PaycheckDraft extends PaydayOffer {
	amountMinor: number | null;
	accountId: string | null;
	accountName: string | null;
	/** Every bill occurrence in `[date, nextDate)`, marked when already in a plan. */
	billsDue: BillOccurrence[];
	/** The gap: unplanned bills due before this payday arrives (only for the offered payday). */
	dueBeforePayday: BillOccurrence[];
	/** Whether the person has any bill that is still running. */
	hasAnyBills: boolean;
}

/**
 * The paycheck home shows before it is planned: the offered payday (or `ask.date`, with
 * `ask.nextDate` when it is later and within a year), its bills and the gap. Writes nothing.
 */
export function draftPaycheck(
	db: Db,
	userId: string,
	todayDate = today(),
	ask: { date?: string | null; nextDate?: string | null } = {}
): PaycheckDraft {
	const schedule = getPaySchedule(db, userId);
	const s = suggestNextPaycheck(db, userId, todayDate);
	const asked = isDate(ask.date) ? ask.date : null;
	const date = asked ?? s.date;
	const nextDate =
		isDate(ask.nextDate) && nextDateFits(date, ask.nextDate)
			? ask.nextDate
			: date === s.date
				? s.nextDate
				: schedule
					? nextPayday(schedule, date)
					: addDays(date, DEFAULT_WINDOW_DAYS);
	return {
		date,
		nextDate,
		late: asked ? date < todayDate : s.late,
		alternative: asked ? null : s.alternative,
		amountMinor: s.amountMinor,
		accountId: s.accountId,
		accountName: accountName(db, userId, s.accountId),
		billsDue: billsDueBetween(db, userId, date, nextDate),
		dueBeforePayday: asked || !schedule ? [] : billsDueBeforePayday(db, userId, todayDate, date),
		hasAnyBills: listBills(db, userId, { asOf: todayDate }).length > 0
	};
}
