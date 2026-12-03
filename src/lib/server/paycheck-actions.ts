import { today } from '$lib/month';
import { describeConfirm } from '$lib/planner/describe';
import { fail, type RequestEvent } from '@sveltejs/kit';
import { getDb, type Db } from './db/client';
import { parseLineForm, parseLinePatch } from './forms';
import { handleValidation, requireUserId } from './page-helpers';
import { createAccount, listAccounts } from './repo/accounts';
import {
	addLine,
	allocateLeftover,
	confirmIncome,
	confirmLine,
	getPaycheckRow,
	linkIncome,
	linkLine,
	removeLine,
	unconfirmIncome,
	unconfirmLine,
	updateLine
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
 * Form actions shared by every page that shows a paycheck plan (`/` and `/paychecks/[id]`).
 * Lines are addressed by `id`, paychecks by `paycheckId`.
 */
export const paycheckActions = {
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
