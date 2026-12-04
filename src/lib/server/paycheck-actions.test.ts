import type { RequestEvent } from '@sveltejs/kit';
import { beforeAll, describe, expect, it } from 'vitest';
import { createAuth } from './auth';
import { getDb } from './db/client';
import { paycheckActions } from './paycheck-actions';
import {
	createAccount,
	getAccountWithBalance,
	listAccounts,
	setAccountArchived
} from './repo/accounts';
import { createBill } from './repo/bills';
import { createInvite } from './repo/invites';
import { upsertPaySchedule } from './repo/pay-schedule';
import { createTransaction, getTransaction } from './repo/transactions';
import {
	createPaycheck,
	defaultDepositAccountId,
	getPaycheck,
	listPaychecks
} from './repo/paychecks';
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
	expect(edit).toMatchObject({ status: 400, data: { error: 'Item not found' } });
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

/** The redirect an action throws (SvelteKit's `redirect()`), or a failure when it returns. */
async function redirectOf(p: Promise<unknown>): Promise<{ status: number; location: string }> {
	try {
		await p;
	} catch (e) {
		return e as { status: number; location: string };
	}
	throw new Error('Expected a redirect');
}

describe('starting, editing and deleting a plan', () => {
	let other: string;
	let otherChecking: string;
	let otherSavings: string;
	let gym: string;
	beforeAll(async () => {
		const db = getDb();
		other = await makeUser(
			db,
			createAuth(db, { withSvelteKitCookies: false }),
			createInvite(db, userId).code
		);
		otherSavings = createAccount(db, other, { name: 'Rainy day', type: 'savings' });
		otherChecking = createAccount(db, other, { name: 'Everyday', type: 'checking' });
		// Weekly from Mon Dec 3 2029; today is pinned to Sat Dec 1 2029.
		upsertPaySchedule(db, other, {
			frequency: 'weekly',
			amountMinor: 100000,
			anchorDate: '2029-12-03',
			depositAccountId: otherChecking
		});
		gym = createBill(db, other, {
			name: 'Gym',
			amountMinor: 10000,
			frequency: 'monthly',
			dayOfMonth: 5,
			startDate: '2029-12-05',
			accountId: otherChecking
		});
	});
	const as = (name: keyof typeof paycheckActions, fields: Record<string, string | string[]>) => {
		const body = new FormData();
		for (const [k, v] of Object.entries(fields)) {
			for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
		}
		return paycheckActions[name]({
			locals: { user: { id: other } },
			request: new Request('http://test/', { method: 'POST', body })
		} as unknown as RequestEvent);
	};
	const plans = () => listPaychecks(getDb(), other, { limit: 100 });

	it('startPlan saves the draft with its bills, in the account the server picks', async () => {
		expect(plans()).toEqual([]);
		const r = await redirectOf(
			as('startPlan', {
				date: '2029-12-03',
				nextDate: '2029-12-10',
				amount: '1000',
				bills: [`${gym}|2029-12-05`],
				// Never trusted: the account and category are chosen on the server.
				accountId: otherSavings,
				incomeCategoryId: 'nope'
			})
		);
		// The new plan is two days away, so it leads home.
		expect(r).toMatchObject({ status: 303, location: '/' });
		const [made] = plans();
		const p = getPaycheck(getDb(), other, made.id)!;
		expect(p).toMatchObject({
			date: '2029-12-03',
			nextDate: '2029-12-10',
			amountMinor: 100000,
			accountId: otherChecking
		});
		expect(p.incomeCategoryName).toBe('Paycheck');
		expect(p.lines.map((l) => [l.kind, l.label, l.dueDate, l.amountMinor])).toEqual([
			['bill', 'Gym', '2029-12-05', 10000]
		]);

		// A second tap (or a stale page) opens that plan instead of creating another; the gym it
		// lists is already planned, which is not an error.
		expect(
			await redirectOf(
				as('startPlan', {
					date: '2029-12-03',
					nextDate: '2029-12-10',
					amount: '1000',
					bills: [`${gym}|2029-12-05`]
				})
			)
		).toMatchObject({ status: 303, location: '/' });
		expect(plans()).toHaveLength(1);
	});

	it('startPlan sends a plan that does not lead home to its own page', async () => {
		const r = await redirectOf(
			as('startPlan', {
				date: '2030-03-04',
				nextDate: '2030-03-11',
				amount: '1000',
				// Taken already by the Dec 3 plan: skipped rather than refusing the whole plan.
				bills: [`${gym}|2029-12-05`, `${gym}|2030-03-05`]
			})
		);
		const made = plans().find((p) => p.date === '2030-03-04')!;
		expect(r).toMatchObject({ status: 303, location: `/paychecks/${made.id}` });
		expect(getPaycheck(getDb(), other, made.id)!.lines.map((l) => l.dueDate)).toEqual([
			'2030-03-05'
		]);
	});

	it('startPlan refuses a bad amount and needs an account that is not a debt', async () => {
		expect(
			await as('startPlan', { date: '2030-04-01', nextDate: '2030-04-08', amount: '' })
		).toMatchObject({ status: 400, data: { error: 'Enter the pay amount' } });
		const db = getDb();
		const lonely = await makeUser(
			db,
			createAuth(db, { withSvelteKitCookies: false }),
			createInvite(db, userId).code
		);
		createAccount(db, lonely, { name: 'Visa', type: 'credit' });
		const body = new FormData();
		for (const [k, v] of Object.entries({ date: '2030-01-03', amount: '10' })) body.append(k, v);
		expect(
			await paycheckActions.startPlan({
				locals: { user: { id: lonely } },
				request: new Request('http://test/', { method: 'POST', body })
			} as unknown as RequestEvent)
		).toMatchObject({ status: 400, data: { error: 'Add an account first' } });
		expect(listPaychecks(db, lonely)).toEqual([]);
	});

	it('picks the deposit account, else checking, else any account that is not a debt (A11)', () => {
		const db = getDb();
		expect(defaultDepositAccountId(db, other)).toBe(otherChecking);
		setAccountArchived(db, other, otherChecking, true);
		const second = createAccount(db, other, { name: 'Second checking', type: 'checking' });
		expect(defaultDepositAccountId(db, other)).toBe(second);
		setAccountArchived(db, other, second, true);
		createAccount(db, other, { name: 'Amex', type: 'credit' });
		expect(defaultDepositAccountId(db, other)).toBe(otherSavings);
		setAccountArchived(db, other, second, false);
		setAccountArchived(db, other, otherChecking, false);
	});

	it('updatePaycheck saves only what was posted and says which bills moved', async () => {
		const plan = plans().find((p) => p.date === '2029-12-03')!.id;
		expect(await as('updatePaycheck', { paycheckId: plan, amount: '950' })).toEqual({
			saved: true,
			moved: { removed: [], added: [] }
		});
		expect(getPaycheck(getDb(), other, plan)).toMatchObject({
			amountMinor: 95000,
			nextDate: '2029-12-10',
			note: null
		});
		// The next payday moves before the gym's day: it leaves the plan.
		expect(
			await as('updatePaycheck', {
				paycheckId: plan,
				date: '2029-12-03',
				nextDate: '2029-12-05',
				note: 'short week'
			})
		).toEqual({
			saved: true,
			moved: { removed: [{ label: 'Gym', dueDate: '2029-12-05' }], added: [] },
			// New dates say where the plan now shows; it still leads home.
			href: '/'
		});
		expect(getPaycheck(getDb(), other, plan)).toMatchObject({
			amountMinor: 95000,
			note: 'short week'
		});
		expect(await as('updatePaycheck', { paycheckId: plan, nextDate: '2029-12-10' })).toMatchObject({
			moved: { added: [{ label: 'Gym', dueDate: '2029-12-05' }] }
		});
		expect(
			await as('updatePaycheck', { paycheckId: plan, date: '2029-12-03', nextDate: '' })
		).toMatchObject({ status: 400, data: { error: 'Pick your next payday' } });
		// Another user's plan is not found.
		expect(await post('updatePaycheck', { paycheckId: plan, amount: '1' })).toMatchObject({
			status: 400,
			data: { error: 'Paycheck not found' }
		});
	});

	it('locks the amount and payday once the paycheck is received (A3)', async () => {
		const db = getDb();
		const plan = plans().find((p) => p.date === '2029-12-03')!.id;
		await as('confirmIncome', { paycheckId: plan });
		const refused = { status: 400, data: { error: expect.stringContaining('Paycheck received') } };
		expect(await as('updatePaycheck', { paycheckId: plan, amount: '1000' })).toMatchObject(refused);
		expect(
			await as('updatePaycheck', { paycheckId: plan, date: '2029-12-04', nextDate: '2029-12-10' })
		).toMatchObject(refused);
		expect(getAccountWithBalance(db, other, otherChecking)!.balanceMinor).toBe(95000);
		// Unchanged values and the note or next payday still save.
		expect(
			await as('updatePaycheck', {
				paycheckId: plan,
				amount: '950.00',
				date: '2029-12-03',
				nextDate: '2029-12-10',
				note: 'got it'
			})
		).toMatchObject({ saved: true });
		expect(getPaycheck(db, other, plan)!.note).toBe('got it');
	});

	it('never rewrites a linked bank deposit on a note or next-payday save', async () => {
		const db = getDb();
		const plan = createPaycheck(db, other, {
			date: '2030-05-06',
			nextDate: '2030-05-13',
			amountMinor: 100000,
			accountId: otherChecking
		});
		// The bank's deposit landed two days after payday, under the employer's name.
		const deposit = createTransaction(db, other, {
			source: 'simplefin',
			accountId: otherChecking,
			date: '2030-05-08',
			amountMinor: 100000,
			payeeName: 'ACME PAYROLL'
		});
		expect(await as('linkIncome', { paycheckId: plan, txnId: deposit })).toEqual({ linked: true });
		const before = getTransaction(db, other, deposit)!;

		// What the "Edit dates or note" form posts: the unchanged payday comes along.
		expect(
			await as('updatePaycheck', {
				paycheckId: plan,
				date: '2030-05-06',
				nextDate: '2030-05-13',
				note: 'hello'
			})
		).toMatchObject({ saved: true });
		expect(
			await as('updatePaycheck', { paycheckId: plan, date: '2030-05-06', nextDate: '2030-05-20' })
		).toMatchObject({ saved: true });
		expect(getPaycheck(db, other, plan)).toMatchObject({ note: 'hello', nextDate: '2030-05-20' });
		const after = getTransaction(db, other, deposit)!;
		expect(after).toMatchObject({
			date: '2030-05-08',
			amountMinor: 100000,
			payeeId: before.payeeId,
			categoryId: before.categoryId,
			accountId: otherChecking
		});
		await as('unconfirmIncome', { paycheckId: plan });
		expect(getTransaction(db, other, deposit)).toMatchObject({ date: '2030-05-08' });
		await redirectOf(as('deletePaycheck', { paycheckId: plan }));
	});

	it('deletePaycheck goes home, and is refused while anything is checked off', async () => {
		const plan = plans().find((p) => p.date === '2029-12-03')!.id;
		expect(await as('deletePaycheck', { paycheckId: plan })).toMatchObject({
			status: 400,
			data: { error: expect.stringContaining('everything') }
		});
		await as('unconfirmIncome', { paycheckId: plan });
		expect(await redirectOf(as('deletePaycheck', { paycheckId: plan }))).toMatchObject({
			status: 303,
			location: '/'
		});
		expect(getPaycheck(getDb(), other, plan)).toBeUndefined();
		// Another user's plan is not found, and nothing is deleted.
		expect(await post('deletePaycheck', { paycheckId: plans()[0].id })).toMatchObject({
			status: 400,
			data: { error: 'Paycheck not found' }
		});
		expect(plans()).toHaveLength(1);
	});
});

describe('adding a bill from the sheet', () => {
	it('addBill puts it in the open plan that covers it and says so; a refusal is marked', async () => {
		const db = getDb();
		const me = await makeUser(
			db,
			createAuth(db, { withSvelteKitCookies: false }),
			createInvite(db, userId).code
		);
		const mine = createAccount(db, me, { name: 'Everyday', type: 'checking' });
		const plan = createPaycheck(db, me, {
			date: '2029-12-07',
			nextDate: '2029-12-14',
			amountMinor: 5000,
			accountId: mine
		});
		const as = (fields: Record<string, string>) => {
			const body = new FormData();
			for (const [k, v] of Object.entries(fields)) body.append(k, v);
			return paycheckActions.addBill({
				locals: { user: { id: me } },
				request: new Request('http://test/', { method: 'POST', body })
			} as unknown as RequestEvent);
		};

		// Today is pinned to Sat Dec 1 2029; no account is posted, so it is paid from Everyday.
		expect(
			await as({ name: 'Gym', amount: '100', startDate: '2029-12-10', repeat: 'monthly' })
		).toEqual({
			billAdded: {
				id: expect.any(String),
				name: 'Gym',
				nextDue: '2029-12-10',
				plans: [{ paycheckId: plan, date: '2029-12-07', leftMinor: -5000, dueDate: '2029-12-10' }],
				checkedOff: null,
				beforePayday: null,
				schedule: {
					frequency: 'monthly',
					startDate: '2029-12-10',
					dayOfMonth: 10,
					monthOfYear: null,
					intervalWeeks: null,
					endedAt: null
				}
			}
		});
		expect(
			getPaycheck(db, me, plan)!.lines.map((l) => [l.label, l.dueDate, l.amountMinor])
		).toEqual([['Gym', '2029-12-10', 10000]]);
		expect(
			await as({ name: 'Phone', amount: '', startDate: '2029-12-10', repeat: 'monthly' })
		).toMatchObject({ status: 400, data: { error: 'Enter an amount', bill: true } });
		// Another user's account is refused.
		expect(
			await as({
				name: 'Phone',
				amount: '40',
				startDate: '2029-12-10',
				repeat: 'monthly',
				accountId: checking
			})
		).toMatchObject({ status: 400, data: { error: 'Unknown account', bill: true } });
		expect(getPaycheck(db, me, plan)!.lines).toHaveLength(1);
	});
});
