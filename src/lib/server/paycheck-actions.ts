import { addDays, today } from '$lib/month';
import { describeConfirm } from '$lib/planner/describe';
import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { addBillFromForm } from './bill-actions';
import { getDb, type Db } from './db/client';
import { parseLineForm, parseLinePatch, parsePaycheckForm, parsePaycheckPatch } from './forms';
import { handleValidation, requireUserId } from './page-helpers';
import { createAccount, listAccounts } from './repo/accounts';
import { billsDueBetween } from './repo/bills';
import { getPaySchedule } from './repo/pay-schedule';
import {
	addLine,
	allocateLeftover,
	confirmIncome,
	confirmLine,
	createPaycheck,
	deletePaycheck,
	getPaycheckRow,
	homeTarget,
	linkIncome,
	linkLine,
	pickHomeView,
	planWindows,
	removeLine,
	suggestNextPaycheck,
	unconfirmIncome,
	unconfirmLine,
	updateLine,
	updatePaycheck,
	type BillPick
} from './repo/paychecks';
import { ValidationError } from './repo/transactions';

const field = (form: FormData, k: string) => String(form.get(k) ?? '').trim();

/** Run `fn` with the signed-in user and the posted form, turning validation errors into 400s. */
const action =
	<T>(fn: (userId: string, form: FormData) => T) =>
	async ({ locals, request }: RequestEvent) => {
		const userId = requireUserId(locals);
		const form = await request.formData();
		return handleValidation(() => fn(userId, form));
	};

/**
 * The account a "Savings" item goes to when none was chosen: the first open savings account other
 * than the paycheck's own, else a new one (no opening balance).
 *
 * The paycheck's own account is skipped on purpose (a deviation from the M1 brief's "first savings
 * account"): `addLine` refuses a savings item into the account the paycheck is paid into, so a
 * person paid into their only savings account gets a second one. That new account is called
 * `name` when one was posted; otherwise 'Savings', or 'Savings 2', 'Savings 3', ... when an account
 * (open or archived) already has that name.
 */
function savingsAccountFor(
	db: Db,
	userId: string,
	paycheckId: string,
	name: string | undefined
): string {
	const p = getPaycheckRow(db, userId, paycheckId);
	if (!p) throw new ValidationError('Paycheck not found');
	const existing = listAccounts(db, userId).find(
		(a) => a.type === 'savings' && a.id !== p.accountId
	);
	if (existing) return existing.id;
	return createAccount(db, userId, {
		name: name ?? defaultSavingsName(db, userId),
		type: 'savings'
	});
}

/** 'Savings', or the first of 'Savings 2', 'Savings 3', ... no account of this user is called. */
function defaultSavingsName(db: Db, userId: string): string {
	const taken = new Set(
		listAccounts(db, userId, { includeArchived: true }).map((a) => a.name.trim().toLowerCase())
	);
	let name = 'Savings';
	for (let n = 2; taken.has(name.toLowerCase()); n++) name = `Savings ${n}`;
	return name;
}

/**
 * Where a plan is shown: home (`/`) when it is what home leads with today, else its own page.
 */
export function planHref(db: Db, userId: string, paycheckId: string, now = today()): string {
	const plans = planWindows(db, userId);
	const target = homeTarget(
		suggestNextPaycheck(db, userId, now),
		!!getPaySchedule(db, userId),
		plans,
		now
	);
	const { lead } = pickHomeView(plans, target, now);
	return lead?.kind === 'plan' && lead.id === paycheckId ? '/' : `/paychecks/${paycheckId}`;
}

/** The posted bill occurrences that are still in no plan (a stale draft may list one that is). */
function freeBills(db: Db, userId: string, picks: BillPick[]): BillPick[] {
	const dates = picks.map((b) => b.dueDate).sort();
	if (dates.length === 0) return [];
	const free = new Set(
		billsDueBetween(db, userId, dates[0], addDays(dates.at(-1)!, 1))
			.filter((o) => !o.plannedLineId)
			.map((o) => `${o.billId}|${o.dueDate}`)
	);
	return picks.filter((b) => free.has(`${b.billId}|${b.dueDate}`));
}

/**
 * Form actions shared by every page that shows a paycheck plan (`/` and `/paychecks/[id]`).
 * Lines are addressed by `id`, paychecks by `paycheckId`.
 */
export const paycheckActions = {
	/**
	 * "Plan this paycheck": save the draft as a plan with the bills it listed. The account and income
	 * category are chosen here, never posted. A plan already dated that day (a double tap, or a stale
	 * page) is opened instead of creating a second one.
	 */
	startPlan: async ({ locals, request }: RequestEvent) => {
		const userId = requireUserId(locals);
		const form = await request.formData();
		const db = getDb();
		const now = today();
		const result = await handleValidation(() => {
			const { input, billOccurrences } = parsePaycheckForm(form);
			const existing = planWindows(db, userId).find((p) => p.date === input.date);
			if (existing) return { id: existing.id };
			const s = suggestNextPaycheck(db, userId, now);
			if (!s.accountId) throw new ValidationError('Add an account first');
			const id = createPaycheck(
				db,
				userId,
				{ ...input, accountId: s.accountId, incomeCategoryId: s.incomeCategoryId },
				{ billOccurrences: freeBills(db, userId, billOccurrences) }
			);
			return { id };
		});
		if ('id' in result) redirect(303, planHref(db, userId, result.id, now));
		return result;
	},
	/**
	 * Edit a saved plan (the pinned amount, or "Edit dates or note"). Once "Paycheck received" is
	 * checked off, the amount and payday are locked: changing them would rewrite the recorded income
	 * from Plan mode (amendment A3).
	 */
	updatePaycheck: action((userId, form) => {
		const db = getDb();
		const id = field(form, 'paycheckId');
		const patch = parsePaycheckPatch(form);
		const p = getPaycheckRow(db, userId, id);
		if (!p) throw new ValidationError('Paycheck not found');
		const changes =
			(patch.amountMinor !== undefined && patch.amountMinor !== p.amountMinor) ||
			(patch.date !== undefined && patch.date !== p.date);
		if (p.incomeTxnId && changes) {
			throw new ValidationError(
				'Uncheck “Paycheck received” first to change the amount or the payday'
			);
		}
		const moved = updatePaycheck(db, userId, id, patch);
		// New dates can hand home to another payday; the sheet then follows the plan to its own page.
		const datesChanged = patch.date !== undefined || patch.nextDate !== undefined;
		return datesChanged
			? { saved: true, moved, href: planHref(db, userId, id) }
			: { saved: true, moved };
	}),
	/** Delete a plan (refused while anything is checked off), then go home. */
	deletePaycheck: async (event: RequestEvent) => {
		const result = await action((userId, form) => {
			deletePaycheck(getDb(), userId, field(form, 'paycheckId'));
			return { deleted: true };
		})(event);
		if ('deleted' in result) redirect(303, '/');
		return result;
	},
	confirmLine: action((userId, form) => {
		const id = field(form, 'id');
		const now = today();
		const result = confirmLine(getDb(), userId, id, now);
		return {
			confirmed: true,
			message: describeConfirm(result, now),
			undo: { action: 'unconfirmLine' as const, id }
		};
	}),
	unconfirmLine: action((userId, form) => {
		unconfirmLine(getDb(), userId, field(form, 'id'));
		return { unconfirmed: true };
	}),
	confirmIncome: action((userId, form) => {
		const id = field(form, 'paycheckId');
		const result = confirmIncome(getDb(), userId, id);
		return {
			confirmed: true,
			message: describeConfirm(result, today()),
			undo: { action: 'unconfirmIncome' as const, id }
		};
	}),
	unconfirmIncome: action((userId, form) => {
		unconfirmIncome(getDb(), userId, field(form, 'paycheckId'));
		return { unconfirmed: true };
	}),
	linkLine: action((userId, form) => {
		linkLine(
			getDb(),
			userId,
			field(form, 'id'),
			field(form, 'txnId'),
			field(form, 'partnerTxnId') || null
		);
		return { linked: true };
	}),
	linkIncome: action((userId, form) => {
		linkIncome(getDb(), userId, field(form, 'paycheckId'), field(form, 'txnId'));
		return { linked: true };
	}),
	addLine: action((userId, form) => {
		const db = getDb();
		const paycheckId = field(form, 'paycheckId');
		const input = parseLineForm(form);
		if (input.kind === 'savings' && !input.toAccountId) {
			// The "Savings" chip: use (or create) a savings account in the same transaction.
			db.transaction((tx) => {
				const t = tx as unknown as Db;
				const name = field(form, 'newAccountName') || undefined;
				input.toAccountId = savingsAccountFor(t, userId, paycheckId, name);
				addLine(t, userId, paycheckId, input);
			});
		} else {
			addLine(db, userId, paycheckId, input);
		}
		return { added: true };
	}),
	/** A failure names the line, so the sheet can show the message under that row. */
	updateLine: async ({ locals, request }: RequestEvent) => {
		const userId = requireUserId(locals);
		const form = await request.formData();
		const id = field(form, 'id');
		try {
			updateLine(getDb(), userId, id, parseLinePatch(form));
			return { updated: true };
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { error: e.message, lineId: id });
			throw e;
		}
	},
	/**
	 * "Add a bill or subscription" on the sheet (draft or plan): the bill joins every open plan that
	 * covers its due dates, and `billAdded` says where it landed.
	 */
	addBill: async ({ locals, request }: RequestEvent) => {
		const userId = requireUserId(locals);
		const form = await request.formData();
		try {
			return { billAdded: addBillFromForm(getDb(), userId, form, today()) };
		} catch (e) {
			// `bill` marks the refusal as the bill form's, so the sheet shows it there.
			if (e instanceof ValidationError) return fail(400, { error: e.message, bill: true });
			throw e;
		}
	},
	removeLine: action((userId, form) => {
		removeLine(getDb(), userId, field(form, 'id'));
		return { removed: true };
	}),
	allocateLeftover: action((userId, form) => {
		allocateLeftover(
			getDb(),
			userId,
			field(form, 'paycheckId'),
			field(form, 'label') || undefined,
			field(form, 'categoryId') || null
		);
		return { added: true };
	})
};
