import type { RequestEvent } from '@sveltejs/kit';
import { beforeAll, expect, it } from 'vitest';
import { createAuth } from './auth';
import { getDb } from './db/client';
import { paycheckActions } from './paycheck-actions';
import { createAccount, getAccountWithBalance, listAccounts } from './repo/accounts';
import { createInvite } from './repo/invites';
import { createPaycheck, getPaycheck } from './repo/paychecks';
import { makeUser, pinToday } from './testing/setup';

pinToday();

let userId: string;
let checking: string;
let savings: string;
let paycheckId: string;

beforeAll(async () => {
	process.env.DATABASE_PATH = ':memory:';
	process.env.BETTER_AUTH_SECRET ??= 'test-secret-test-secret-test-secret-123';
	const db = getDb();
	userId = await makeUser(db, createAuth(db, { withSvelteKitCookies: false }));
	checking = createAccount(db, userId, { name: 'Checking', type: 'checking' });
	savings = createAccount(db, userId, { name: 'Savings', type: 'savings' });
	paycheckId = createPaycheck(db, userId, {
		date: '2030-01-03',
		amountMinor: 100000,
		accountId: checking
	});
});

/** Call an action the way SvelteKit does. */
function post(name: keyof typeof paycheckActions, fields: Record<string, string>) {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.append(k, v);
	const event = {
		locals: { user: { id: userId } },
		request: new Request('http://test/', { method: 'POST', body })
	} as unknown as RequestEvent;
	return paycheckActions[name](event);
}

it('adds, ticks and unticks a line through the actions', async () => {
	expect(
		await post('addLine', { paycheckId, kind: 'savings', amount: '100', toAccountId: savings })
	).toEqual({ added: true });
	const line = getPaycheck(getDb(), userId, paycheckId)!.lines[0];
	expect(await post('confirmLine', { id: line.id })).toEqual({
		confirmed: true,
		message: 'Moved $100.00 from Checking to Savings.',
		undo: { action: 'unconfirmLine', id: line.id }
	});
	expect(getAccountWithBalance(getDb(), userId, savings)!.balanceMinor).toBe(10000);
	await post('updateLine', { id: line.id, amount: '5' });
	expect(getPaycheck(getDb(), userId, paycheckId)!.lines[0].amountMinor).toBe(10000);
	await post('unconfirmLine', { id: line.id });
	await post('updateLine', { id: line.id, amount: '5' });
	expect(getPaycheck(getDb(), userId, paycheckId)!.lines[0].amountMinor).toBe(500);
	expect(await post('confirmIncome', { paycheckId })).toEqual({
		confirmed: true,
		message: 'Added $1,000.00 to Checking, dated Thu, Jan 3, 2030.',
		undo: { action: 'unconfirmIncome', id: paycheckId }
	});
	expect(getAccountWithBalance(getDb(), userId, checking)!.balanceMinor).toBe(100000);
	await post('unconfirmIncome', { paycheckId });
	await post('allocateLeftover', { paycheckId });
	expect(getPaycheck(getDb(), userId, paycheckId)!.totals.left).toBe(0);
	await post('removeLine', { id: line.id });
	expect(getPaycheck(getDb(), userId, paycheckId)!.lines).toHaveLength(1);
});

it('turns validation errors into 400s', async () => {
	const res = await post('addLine', {
		paycheckId,
		kind: 'debt',
		amount: '1',
		toAccountId: savings
	});
	expect(res).toMatchObject({ status: 400, data: { error: 'Debt payments go to a card or loan' } });
	const edit = await post('confirmLine', { id: 'nope' });
	expect(edit).toMatchObject({ status: 400, data: { error: 'Line not found' } });
});

it('names the line when an edit is refused', async () => {
	await post('addLine', { paycheckId, kind: 'spending', label: 'Gift', amount: '10' });
	const gift = getPaycheck(getDb(), userId, paycheckId)!.lines.find((l) => l.label === 'Gift')!;
	expect(await post('updateLine', { id: gift.id, amount: 'lots' })).toMatchObject({
		status: 400,
		data: { error: 'Enter an amount', lineId: gift.id }
	});
	expect(await post('updateLine', { id: gift.id, dueDate: 'soon' })).toMatchObject({
		status: 400,
		data: { error: 'Pick a valid day', lineId: gift.id }
	});
	expect(await post('updateLine', { id: gift.id, dueDate: '2030-01-07' })).toEqual({
		updated: true
	});
	await post('updateLine', { id: gift.id, amount: '12' });
	expect(
		getPaycheck(getDb(), userId, paycheckId)!.lines.find((l) => l.id === gift.id)
	).toMatchObject({ amountMinor: 1200, dueDate: '2030-01-07' });
});

it('creates one Savings account for a savings item without an account, then reuses it', async () => {
	const db = getDb();
	const other = await makeUser(
		db,
		createAuth(db, { withSvelteKitCookies: false }),
		createInvite(db, userId).code
	);
	const otherChecking = createAccount(db, other, { name: 'Checking', type: 'checking' });
	const plan = createPaycheck(db, other, {
		date: '2030-01-03',
		amountMinor: 100000,
		accountId: otherChecking
	});
	const postAs = (fields: Record<string, string>) => {
		const body = new FormData();
		for (const [k, v] of Object.entries(fields)) body.append(k, v);
		return paycheckActions.addLine({
			locals: { user: { id: other } },
			request: new Request('http://test/', { method: 'POST', body })
		} as unknown as RequestEvent);
	};
	const savingsAccounts = () => listAccounts(db, other).filter((a) => a.type === 'savings');

	expect(await postAs({ paycheckId: plan, kind: 'savings', amount: '500' })).toEqual({
		added: true
	});
	expect(savingsAccounts().map((a) => [a.name, a.balanceMinor])).toEqual([['Savings', 0]]);
	expect(await postAs({ paycheckId: plan, kind: 'savings', amount: '20' })).toEqual({
		added: true
	});
	expect(savingsAccounts()).toHaveLength(1);
	const lines = getPaycheck(db, other, plan)!.lines;
	expect(lines.map((l) => [l.kind, l.toAccountName, l.amountMinor])).toEqual([
		['savings', 'Savings', 50000],
		['savings', 'Savings', 2000]
	]);

	// A refused add (another user's plan) creates no account.
	expect(
		await postAs({ paycheckId, kind: 'savings', amount: '5', newAccountName: 'Rainy day' })
	).toMatchObject({ status: 400, data: { error: 'Paycheck not found' } });
	expect(savingsAccounts()).toHaveLength(1);
	// The first user already has a savings account, so theirs is used.
	await post('addLine', { paycheckId, kind: 'savings', amount: '1' });
	expect(listAccounts(db, userId).filter((a) => a.type === 'savings')).toHaveLength(1);
	expect(getPaycheck(db, userId, paycheckId)!.lines.at(-1)?.toAccountId).toBe(savings);
});

it('never sends a savings item back into the savings account the paycheck is paid into', async () => {
	const db = getDb();
	const other = await makeUser(
		db,
		createAuth(db, { withSvelteKitCookies: false }),
		createInvite(db, userId).code
	);
	// Paid straight into their only savings account, which is called 'Savings'.
	const paidInto = createAccount(db, other, { name: 'Savings', type: 'savings' });
	const plan = createPaycheck(db, other, {
		date: '2030-01-03',
		amountMinor: 100000,
		accountId: paidInto
	});
	const postAs = (fields: Record<string, string>) => {
		const body = new FormData();
		for (const [k, v] of Object.entries(fields)) body.append(k, v);
		return paycheckActions.addLine({
			locals: { user: { id: other } },
			request: new Request('http://test/', { method: 'POST', body })
		} as unknown as RequestEvent);
	};

	expect(await postAs({ paycheckId: plan, kind: 'savings', amount: '50' })).toEqual({
		added: true
	});
	const created = listAccounts(db, other).filter((a) => a.id !== paidInto);
	// A second savings account, with a name that tells the two apart.
	expect(created.map((a) => [a.name, a.type])).toEqual([['Savings 2', 'savings']]);
	expect(getPaycheck(db, other, plan)!.lines.map((l) => l.toAccountId)).toEqual([created[0].id]);
	// The next one reuses it rather than making a third.
	await postAs({ paycheckId: plan, kind: 'savings', amount: '5' });
	expect(listAccounts(db, other)).toHaveLength(2);
	// A plan paid into the new one sends its savings to the first, and creates nothing.
	const plan2 = createPaycheck(db, other, {
		date: '2030-01-17',
		amountMinor: 100000,
		accountId: created[0].id
	});
	await postAs({ paycheckId: plan2, kind: 'savings', amount: '5', newAccountName: 'Rainy day' });
	expect(listAccounts(db, other)).toHaveLength(2);
	expect(getPaycheck(db, other, plan2)!.lines[0].toAccountId).toBe(paidInto);
});
