import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../db/client';
import { paycheck, paycheckLine, txn } from '../db/schema';
import { completeOnboarding } from '../onboarding';
import { makeUser, pinToday, setupTest } from '../testing/setup';
import { createAccount, getAccountWithBalance, listAccounts, reconcileAccount } from './accounts';
import { billsDueBetween, createBill, getBill, listBills } from './bills';
import { listCategories } from './categories';
import { createInvite } from './invites';
import { upsertPaySchedule } from './pay-schedule';
import { syncBillIntoPlans } from './bill-sync';
import {
	addLine,
	allocateLeftover,
	billsDueBeforePayday,
	confirmIncome,
	confirmLine,
	createPaycheck,
	deletePaycheck,
	draftPaycheck,
	getLine,
	getPaycheck,
	homeTarget,
	linkIncome,
	listPaychecks,
	pickCurrentPlan,
	pickHomeView,
	PLAN_LEAD_DAYS,
	planWindows,
	removeLine,
	suggestNextPaycheck,
	unconfirmIncome,
	unconfirmLine,
	updateLine,
	updatePaycheck
} from './paychecks';
import {
	createTransaction,
	deleteTransaction,
	getTransaction,
	listTransactions,
	ValidationError
} from './transactions';

pinToday();

let db: Db;
let alice: string;
let bob: string;
let checking: string;
let emergency: string;
let visa: string;
let cat: (name: string) => string;
let acct: (name: string) => string;

/** §2.3: onboarding, then Rent and Netflix bills. */
beforeEach(async () => {
	const t = setupTest();
	db = t.db;
	alice = await makeUser(db, t.auth);
	bob = await makeUser(db, t.auth, createInvite(db, alice).code);
	({ checkingId: checking } = completeOnboarding(
		db,
		alice,
		{
			checking: { name: 'Main checking', balanceMinor: 100000 },
			savings: [{ name: 'Emergency', balanceMinor: 25000 }],
			debts: [{ name: 'Visa', type: 'credit', owedMinor: 30000 }],
			pay: { frequency: 'biweekly', amountMinor: 200000, anchorDate: '2030-01-03' }
		},
		'2029-12-01'
	));
	const accounts = listAccounts(db, alice);
	acct = (name) => accounts.find((a) => a.name === name)!.id;
	emergency = acct('Emergency');
	visa = acct('Visa');
	const cats = listCategories(db, alice);
	cat = (name) => cats.find((c) => c.name === name)!.id;
	createBill(db, alice, {
		name: 'Rent',
		amountMinor: 120000,
		frequency: 'monthly',
		dayOfMonth: 1,
		startDate: '2030-01-01',
		accountId: checking,
		categoryId: cat('Rent / Mortgage')
	});
	createBill(db, alice, {
		name: 'Netflix',
		amountMinor: 1549,
		frequency: 'monthly',
		dayOfMonth: 9,
		startDate: '2029-12-09',
		accountId: checking,
		categoryId: cat('Subscriptions')
	});
});

const balance = (id: string) => getAccountWithBalance(db, alice, id)!.balanceMinor;
const projected = (pid: string) =>
	Object.fromEntries(getPaycheck(db, alice, pid)!.projected.map((r) => [r.name, r.after]));

/** The owner's gym: $100 on the 7th of every month from Dec 2026. */
const gymBill = (accountId: string) => ({
	name: 'Gym membership',
	amountMinor: 10000,
	frequency: 'monthly' as const,
	dayOfMonth: 7,
	startDate: '2026-12-07',
	accountId
});

/** Create the §2.3 paycheck with the bills the window offers, as the "new paycheck" page does. */
function newExamplePaycheck() {
	const s = suggestNextPaycheck(db, alice, '2029-12-21');
	expect(s).toMatchObject({ date: '2030-01-03', nextDate: '2030-01-17', amountMinor: 200000 });
	const offered = billsDueBetween(db, alice, s.date, s.nextDate);
	expect(offered.map((o) => [o.name, o.dueDate])).toEqual([['Netflix', '2030-01-09']]);
	return createPaycheck(
		db,
		alice,
		{ date: s.date, amountMinor: s.amountMinor!, accountId: s.accountId! },
		{ billOccurrences: offered.map((o) => ({ billId: o.billId, dueDate: o.dueDate })) }
	);
}

/** Add the §2.3 savings, debt and leftover lines (to a new example paycheck by default). */
function planExample(p = newExamplePaycheck()) {
	const savings = addLine(db, alice, p, {
		kind: 'savings',
		amountMinor: 10000,
		toAccountId: emergency
	});
	const debt = addLine(db, alice, p, { kind: 'debt', amountMinor: 15000, toAccountId: visa });
	const spending = allocateLeftover(db, alice, p);
	const netflix = getPaycheck(db, alice, p)!.lines.find((l) => l.kind === 'bill')!.id;
	return { p, savings, debt, spending, netflix };
}

describe('§2.3 worked example', () => {
	it('plans, projects, confirms and unticks with the exact numbers', () => {
		const p = newExamplePaycheck();
		let d = getPaycheck(db, alice, p)!;
		expect(d).toMatchObject({ nextDate: '2030-01-17', accountName: 'Main checking' });
		expect(d.incomeCategoryName).toBe('Paycheck');
		expect(d.lines).toHaveLength(1);
		expect(d.lines[0]).toMatchObject({
			kind: 'bill',
			label: 'Netflix',
			amountMinor: 1549,
			dueDate: '2030-01-09',
			categoryName: 'Subscriptions',
			fromAccountName: 'Main checking'
		});
		expect(d.totals.left).toBe(198451);
		expect(d.billsDue).toHaveLength(1);
		expect(d.billsDue[0].plannedLineId).toBe(d.lines[0].id);

		const savings = addLine(db, alice, p, {
			kind: 'savings',
			amountMinor: 10000,
			toAccountId: emergency
		});
		expect(getPaycheck(db, alice, p)!.totals.left).toBe(188451);
		const debt = addLine(db, alice, p, { kind: 'debt', amountMinor: 15000, toAccountId: visa });
		expect(getPaycheck(db, alice, p)!.totals.left).toBe(173451);
		const spending = allocateLeftover(db, alice, p);
		d = getPaycheck(db, alice, p)!;
		expect(d.totals.left).toBe(0);
		expect(d.lines.find((l) => l.id === spending)).toMatchObject({
			kind: 'spending',
			label: 'Spending money',
			amountMinor: 173451,
			spentMinor: null
		});
		expect(d.lines.find((l) => l.id === savings)?.label).toBe('Emergency');
		expect(d.lines.find((l) => l.id === debt)?.toAccountName).toBe('Visa');
		expect(d.spendingMoneyMinor).toBe(173451);
		expect(() => allocateLeftover(db, alice, p)).toThrow('Nothing left');

		// Projected after plan; deposit account first, then touched accounts.
		expect(d.projected.map((r) => [r.name, r.before, r.after])).toEqual([
			['Main checking', 100000, 273451],
			['Emergency', 25000, 35000],
			['Visa', -30000, -15000]
		]);
		expect(d.status).toBe('planned');
		expect(listPaychecks(db, alice)[0].status).toBe('planned');

		confirmIncome(db, alice, p);
		expect(balance(checking)).toBe(300000);
		expect(getPaycheck(db, alice, p)!.status).toBe('partial');
		expect(listPaychecks(db, alice)[0].status).toBe('partial');
		// Projection doesn't move once income is real.
		expect(projected(p)['Main checking']).toBe(273451);

		const netflix = d.lines.find((l) => l.kind === 'bill')!.id;
		for (const id of [netflix, savings, debt]) confirmLine(db, alice, id, '2030-01-04');
		expect(balance(checking)).toBe(273451);
		expect(balance(emergency)).toBe(35000);
		expect(balance(visa)).toBe(-15000);
		expect(projected(p)).toMatchObject({
			'Main checking': 273451,
			Emergency: 35000,
			Visa: -15000
		});

		const nf = listTransactions(db, alice, { search: 'netflix' });
		expect(nf).toHaveLength(1);
		expect(nf[0]).toMatchObject({
			amountMinor: -1549,
			date: '2030-01-09',
			categoryName: 'Subscriptions',
			accountId: checking
		});
		const savingsTxn = getTransaction(db, alice, getLine(db, alice, savings)!.txnId!)!;
		expect(savingsTxn).toMatchObject({
			date: '2030-01-04',
			memo: 'Emergency',
			amountMinor: -10000
		});
		expect(listTransactions(db, alice, { accountId: emergency })[0].transferAccountId).toBe(
			checking
		);

		// The earmarked spending line creates no transaction and doesn't move checking.
		const before = listTransactions(db, alice).length;
		confirmLine(db, alice, spending, '2030-01-04');
		expect(listTransactions(db, alice)).toHaveLength(before);
		expect(getLine(db, alice, spending)).toMatchObject({ status: 'done', txnId: null });
		expect(balance(checking)).toBe(273451);
		expect(getPaycheck(db, alice, p)!.status).toBe('confirmed');
		expect(listPaychecks(db, alice)[0]).toMatchObject({
			status: 'confirmed',
			lineCount: 4,
			doneCount: 4,
			leftMinor: 0
		});

		// Untick savings: Emergency back to $250, both legs gone, status partly confirmed.
		unconfirmLine(db, alice, savings);
		expect(balance(emergency)).toBe(25000);
		expect(balance(checking)).toBe(283451);
		expect(getTransaction(db, alice, savingsTxn.id)).toBeUndefined();
		expect(listTransactions(db, alice, { accountId: emergency })).toHaveLength(1);
		expect(getLine(db, alice, savings)).toMatchObject({
			status: 'planned',
			txnId: null,
			txnOrigin: null,
			doneAt: null
		});
		expect(getPaycheck(db, alice, p)!.status).toBe('partial');
		expect(projected(p)).toMatchObject({ 'Main checking': 273451, Emergency: 35000 });

		// Untick income: checking loses the $2,000 again.
		unconfirmIncome(db, alice, p);
		expect(balance(checking)).toBe(83451);
		expect(getPaycheck(db, alice, p)!.incomeTxnId).toBeNull();
	});

	it('records income as a Paycheck transaction on the paycheck date, once', () => {
		const p = newExamplePaycheck();
		confirmIncome(db, alice, p);
		confirmIncome(db, alice, p);
		const rows = listTransactions(db, alice, { search: 'paycheck' });
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			payeeName: 'Paycheck',
			date: '2030-01-03',
			amountMinor: 200000,
			categoryName: 'Paycheck',
			accountId: checking
		});
	});
});

describe('paychecks', () => {
	it('defaults the next payday from the schedule, or +14 days without one', () => {
		const p = createPaycheck(db, alice, {
			date: '2030-01-10',
			amountMinor: 1,
			accountId: checking
		});
		expect(getPaycheck(db, alice, p)!.nextDate).toBe('2030-01-17');
		const bobChecking = createAccount(db, bob, { name: 'Checking', type: 'checking' });
		const q = createPaycheck(db, bob, {
			date: '2030-01-10',
			amountMinor: 1,
			accountId: bobChecking
		});
		expect(getPaycheck(db, bob, q)).toMatchObject({
			nextDate: '2030-01-24',
			windowEnd: '2030-01-24'
		});
	});

	it('validates paychecks', () => {
		const base = { date: '2030-01-03', amountMinor: 1000, accountId: checking };
		const cases: [object, string][] = [
			[{ date: '2030-1-3' }, 'YYYY-MM-DD'],
			[{ amountMinor: 0 }, 'more than zero'],
			[{ accountId: 'nope' }, 'Unknown account'],
			[{ incomeCategoryId: 'nope' }, 'Unknown category'],
			[{ nextDate: '2030-01-03' }, 'after this one'],
			[{ nextDate: '2031-01-05' }, 'within a year'],
			[{ nextDate: 'later' }, 'YYYY-MM-DD']
		];
		for (const [patch, message] of cases) {
			expect(() => createPaycheck(db, alice, { ...base, ...patch })).toThrow(message);
		}
		expect(listPaychecks(db, alice)).toHaveLength(0);
	});

	it('allows two paychecks on one date but a bill occurrence in only one plan', () => {
		const a = newExamplePaycheck();
		const b = createPaycheck(db, alice, {
			date: '2030-01-03',
			amountMinor: 5000,
			accountId: checking
		});
		const netflix = listBills(db, alice).find((x) => x.name === 'Netflix')!.id;
		expect(() =>
			addLine(db, alice, b, { kind: 'bill', billId: netflix, dueDate: '2030-01-09' })
		).toThrow('already in a plan');
		expect(() =>
			addLine(db, alice, b, { kind: 'bill', billId: netflix, dueDate: '2030-01-10' })
		).toThrow('isn’t due');
		expect(
			listPaychecks(db, alice)
				.map((s) => s.id)
				.sort()
		).toEqual([a, b].sort());
	});

	it('suggests the next payday without a plan', () => {
		newExamplePaycheck();
		expect(suggestNextPaycheck(db, alice, '2029-12-21')).toMatchObject({
			date: '2030-01-17',
			nextDate: '2030-01-31',
			accountId: checking,
			incomeCategoryId: cat('Paycheck')
		});
		expect(suggestNextPaycheck(db, alice, '2030-01-03').date).toBe('2030-01-17');
		expect(suggestNextPaycheck(db, bob, '2030-01-05')).toMatchObject({
			date: '2030-01-05',
			nextDate: '2030-01-19',
			late: false,
			alternative: null,
			amountMinor: null,
			accountId: null
		});
	});

	it('never suggests a payday before the schedule’s anchor', () => {
		// The anchor is 2030-01-03; paydays two weeks apart also fall on 2029-12-20 and earlier.
		for (const day of ['2026-12-03', '2029-12-20', '2029-12-21', '2030-01-02']) {
			expect(suggestNextPaycheck(db, alice, day)).toMatchObject({
				date: '2030-01-03',
				nextDate: '2030-01-17',
				late: false,
				alternative: null
			});
		}
	});

	it('suggests a payday that has just passed, late, with the next one as the alternative', () => {
		const bobChecking = createAccount(db, bob, { name: 'Checking', type: 'checking' });
		upsertPaySchedule(db, bob, {
			frequency: 'weekly',
			amountMinor: 100000,
			anchorDate: '2026-11-04',
			depositAccountId: bobChecking
		});
		createBill(db, bob, gymBill(bobChecking));
		// Payday Wed Dec 2 with no plan, opened Thu Dec 3.
		expect(suggestNextPaycheck(db, bob, '2026-12-03')).toMatchObject({
			date: '2026-12-02',
			nextDate: '2026-12-09',
			late: true,
			alternative: { date: '2026-12-09', nextDate: '2026-12-16' },
			accountId: bobChecking
		});
		expect(draftPaycheck(db, bob, '2026-12-03').billsDue.map((b) => [b.name, b.dueDate])).toEqual([
			['Gym membership', '2026-12-07']
		]);
		// Nearer the next payday, that one is offered and the late one is the alternative.
		expect(suggestNextPaycheck(db, bob, '2026-12-07')).toMatchObject({
			date: '2026-12-09',
			late: false,
			alternative: { date: '2026-12-02', nextDate: '2026-12-09' }
		});
		// Once Dec 2 is planned it is neither offered nor the alternative.
		createPaycheck(db, bob, { date: '2026-12-02', amountMinor: 100000, accountId: bobChecking });
		expect(suggestNextPaycheck(db, bob, '2026-12-03')).toMatchObject({
			date: '2026-12-09',
			late: false,
			alternative: null
		});
	});

	it('updatePaycheck keeps the income transaction in sync', () => {
		const p = newExamplePaycheck();
		updatePaycheck(db, alice, p, { amountMinor: 210000 });
		expect(getPaycheck(db, alice, p)!.totals.left).toBe(208451);

		confirmIncome(db, alice, p);
		updatePaycheck(db, alice, p, { amountMinor: 205050, date: '2030-01-02', note: ' bonus ' });
		const d = getPaycheck(db, alice, p)!;
		expect(d).toMatchObject({ amountMinor: 205050, date: '2030-01-02', note: 'bonus' });
		expect(getTransaction(db, alice, d.incomeTxnId!)).toMatchObject({
			amountMinor: 205050,
			date: '2030-01-02',
			categoryId: cat('Paycheck')
		});
		expect(balance(checking)).toBe(100000 + 205050);

		const other = createAccount(db, alice, { name: 'Second checking', type: 'checking' });
		updatePaycheck(db, alice, p, { accountId: other });
		expect(balance(checking)).toBe(100000);
		expect(balance(other)).toBe(205050);
		expect(() => updatePaycheck(db, alice, p, { nextDate: '2030-01-01' })).toThrow('after');
		// A year typo in the next payday is refused, not filled with years of bills.
		expect(() => updatePaycheck(db, alice, p, { nextDate: '2062-01-16' })).toThrow(
			'Pick a next payday within a year of this payday'
		);
	});

	it('carries only what the edit changes to a linked bank deposit', () => {
		const p = newExamplePaycheck();
		const deposit = createTransaction(db, alice, {
			source: 'simplefin',
			accountId: checking,
			date: '2030-01-05',
			amountMinor: 200000,
			payeeName: 'ACME PAYROLL'
		});
		linkIncome(db, alice, p, deposit);
		const before = getTransaction(db, alice, deposit)!;
		updatePaycheck(db, alice, p, { date: '2030-01-03', nextDate: '2030-01-24', note: 'x' });
		expect(getTransaction(db, alice, deposit)).toMatchObject({
			date: '2030-01-05',
			payeeId: before.payeeId,
			categoryId: before.categoryId
		});
		// A new amount reaches it (the action refuses that from Plan mode; the repo keeps them in
		// step), but its own date and payee stay.
		updatePaycheck(db, alice, p, { amountMinor: 210000 });
		expect(getTransaction(db, alice, deposit)).toMatchObject({
			date: '2030-01-05',
			amountMinor: 210000,
			payeeId: before.payeeId
		});
	});

	it('lists only the plans asked for', () => {
		const p = newExamplePaycheck();
		const q = createPaycheck(db, alice, {
			date: '2030-01-17',
			amountMinor: 1000,
			accountId: checking
		});
		expect(listPaychecks(db, alice).map((s) => s.id)).toEqual([q, p]);
		expect(listPaychecks(db, alice, { ids: [p] }).map((s) => [s.id, s.leftMinor])).toEqual([
			[p, 200000 - 1549]
		]);
		expect(listPaychecks(db, alice, { ids: [] })).toEqual([]);
		expect(listPaychecks(db, bob, { ids: [p, q] })).toEqual([]);
	});

	it('refuses to change reconciled income', () => {
		const p = newExamplePaycheck();
		confirmIncome(db, alice, p);
		db.update(txn).set({ cleared: true }).run();
		reconcileAccount(db, alice, checking, 300000, { date: '2030-01-05' });
		expect(() => updatePaycheck(db, alice, p, { amountMinor: 1 })).toThrow('reconciled');
		updatePaycheck(db, alice, p, { note: 'fine' });
		expect(() => unconfirmIncome(db, alice, p)).toThrow('reconciled');
		expect(balance(checking)).toBe(300000);
	});

	it('refuses to delete a paycheck while anything is ticked', () => {
		const { p, savings } = planExample();
		confirmLine(db, alice, savings, '2030-01-03');
		expect(() => deletePaycheck(db, alice, p)).toThrow('Uncheck everything');
		unconfirmLine(db, alice, savings);
		confirmIncome(db, alice, p);
		expect(() => deletePaycheck(db, alice, p)).toThrow('Uncheck everything');
		unconfirmIncome(db, alice, p);
		deletePaycheck(db, alice, p);
		expect(getPaycheck(db, alice, p)).toBeUndefined();
		expect(db.select().from(paycheckLine).all()).toHaveLength(0);
		// The bill occurrence is free again.
		expect(billsDueBetween(db, alice, '2030-01-03', '2030-01-17')[0].plannedLineId).toBeNull();
	});

	it('reports which bills moved when the plan’s dates change', () => {
		const p = newExamplePaycheck();
		expect(updatePaycheck(db, alice, p, { note: 'hi', amountMinor: 210000 })).toEqual({
			removed: [],
			added: []
		});
		const bills = () =>
			getPaycheck(db, alice, p)!
				.lines.filter((l) => l.kind === 'bill')
				.map((l) => [l.label, l.dueDate, l.status]);

		// Next payday moves to Jan 9: Netflix (due Jan 9) belongs to the next paycheck now.
		expect(updatePaycheck(db, alice, p, { nextDate: '2030-01-09' })).toEqual({
			removed: [{ label: 'Netflix', dueDate: '2030-01-09' }],
			added: []
		});
		expect(bills()).toEqual([]);

		// Out to Feb 3: Netflix comes back and Rent (Feb 1) joins.
		expect(updatePaycheck(db, alice, p, { nextDate: '2030-02-03' })).toEqual({
			removed: [],
			added: [
				{ label: 'Netflix', dueDate: '2030-01-09' },
				{ label: 'Rent', dueDate: '2030-02-01' }
			]
		});
		expect(bills()).toEqual([
			['Netflix', '2030-01-09', 'planned'],
			['Rent', '2030-02-01', 'planned']
		]);

		// A checked-off bill is never moved; a planned one outside the new window is.
		const rent = getPaycheck(db, alice, p)!.lines.find((l) => l.label === 'Rent')!.id;
		confirmLine(db, alice, rent, '2030-02-01');
		expect(updatePaycheck(db, alice, p, { date: '2030-01-10', nextDate: '2030-01-24' })).toEqual({
			removed: [{ label: 'Netflix', dueDate: '2030-01-09' }],
			added: []
		});
		expect(bills()).toEqual([['Rent', '2030-02-01', 'done']]);

		// A bill already in another plan stays there.
		const q = createPaycheck(
			db,
			alice,
			{ date: '2030-02-07', amountMinor: 1000, accountId: checking, nextDate: '2030-02-21' },
			{
				billOccurrences: [
					{
						billId: listBills(db, alice).find((b) => b.name === 'Netflix')!.id,
						dueDate: '2030-02-09'
					}
				]
			}
		);
		expect(updatePaycheck(db, alice, p, { nextDate: '2030-02-14' }).added).toEqual([]);
		expect(getPaycheck(db, alice, q)!.lines.map((l) => l.dueDate)).toEqual(['2030-02-09']);
	});

	it('pulls in a bill at the front when the payday moves earlier', () => {
		const p = newExamplePaycheck();
		// Paid Tue Dec 31 instead of Fri Jan 3: Rent (Jan 1) is now due inside this plan.
		expect(updatePaycheck(db, alice, p, { date: '2029-12-31', nextDate: '2030-01-17' })).toEqual({
			removed: [],
			added: [{ label: 'Rent', dueDate: '2030-01-01' }]
		});
		expect(
			getPaycheck(db, alice, p)!
				.lines.filter((l) => l.kind === 'bill')
				.map((l) => [l.label, l.dueDate])
		).toEqual([
			['Netflix', '2030-01-09'],
			['Rent', '2030-01-01']
		]);
	});

	it('never leaves a plan without a next payday when the field is cleared (A7)', () => {
		const p = newExamplePaycheck();
		// Biweekly from Jan 3: clearing it recomputes Jan 17, so nothing moves.
		expect(updatePaycheck(db, alice, p, { nextDate: '' })).toEqual({ removed: [], added: [] });
		expect(getPaycheck(db, alice, p)).toMatchObject({
			nextDate: '2030-01-17',
			windowEnd: '2030-01-17'
		});
		// With a new date in the same edit, the next payday follows the schedule from it.
		updatePaycheck(db, alice, p, { date: '2030-01-17', nextDate: null });
		expect(getPaycheck(db, alice, p)!.nextDate).toBe('2030-01-31');
		// Without a schedule: date + 14 days.
		const bobChecking = createAccount(db, bob, { name: 'Checking', type: 'checking' });
		const q = createPaycheck(db, bob, {
			date: '2030-01-03',
			amountMinor: 1000,
			accountId: bobChecking,
			nextDate: '2030-01-10'
		});
		updatePaycheck(db, bob, q, { nextDate: '' });
		expect(getPaycheck(db, bob, q)!.nextDate).toBe('2030-01-17');
		// An edit that leaves the next payday out keeps it.
		updatePaycheck(db, bob, q, { note: 'x' });
		expect(getPaycheck(db, bob, q)!.nextDate).toBe('2030-01-17');
	});
});

describe('which paycheck home shows', () => {
	// Spec 5.3 on the owner's weekly Fridays in December 2026. Windows are [date, windowEnd).
	const plan = (id: string, date: string, windowEnd: string) => ({ id, date, windowEnd });
	const nov27 = plan('nov27', '2026-11-27', '2026-12-04');
	const dec4 = plan('dec4', '2026-12-04', '2026-12-11');
	const draft = (date: string, nextDate: string, late = false) => ({ date, nextDate, late });
	const asDraft = (date: string, nextDate: string, late = false) => ({
		kind: 'draft' as const,
		...draft(date, nextDate, late)
	});
	const asPlan = (p: { id: string; date: string }) => ({
		kind: 'plan' as const,
		id: p.id,
		date: p.date
	});

	it('leads with the next payday once it is close, else the current plan', () => {
		expect(PLAN_LEAD_DAYS).toBe(2);
		// Thu Dec 3, nothing planned: the Dec 4 draft.
		expect(pickHomeView([], draft('2026-12-04', '2026-12-11'), '2026-12-03')).toEqual({
			lead: asDraft('2026-12-04', '2026-12-11'),
			others: []
		});
		// Thu Dec 3 with Dec 4 planned: that plan, and a row for Dec 11.
		expect(pickHomeView([dec4], draft('2026-12-11', '2026-12-18'), '2026-12-03')).toEqual({
			lead: asPlan(dec4),
			others: [asDraft('2026-12-11', '2026-12-18')]
		});
		// Mon Dec 7 and Tue Dec 8: still the Dec 4 plan.
		for (const day of ['2026-12-07', '2026-12-08']) {
			expect(pickHomeView([dec4], draft('2026-12-11', '2026-12-18'), day).lead).toEqual(
				asPlan(dec4)
			);
		}
		// Wed Dec 9: the Dec 11 draft, with a row for the Dec 4 plan.
		expect(pickHomeView([dec4], draft('2026-12-11', '2026-12-18'), '2026-12-09')).toEqual({
			lead: asDraft('2026-12-11', '2026-12-18'),
			others: [asPlan(dec4)]
		});
	});

	it('is not stuck on an old plan, and check marks never matter', () => {
		// An old unticked Nov 27 plan and a Dec 4 plan on Thu Dec 3: the Dec 4 plan.
		expect(pickHomeView([dec4, nov27], draft('2026-12-11', '2026-12-18'), '2026-12-03')).toEqual({
			lead: asPlan(dec4),
			others: [asPlan(nov27), asDraft('2026-12-11', '2026-12-18')]
		});
		// Only the Nov 27 plan (ticked or not) on Thu Dec 3: the Dec 4 draft, a row for Nov 27.
		expect(pickHomeView([nov27], draft('2026-12-04', '2026-12-11'), '2026-12-03')).toEqual({
			lead: asDraft('2026-12-04', '2026-12-11'),
			others: [asPlan(nov27)]
		});
	});

	it('leads with whichever of the ahead plan and the draft comes first', () => {
		// Wed Dec 9 with a plan made early for Dec 18 but none for Dec 11: the Dec 11 draft leads.
		const dec18 = plan('dec18', '2026-12-18', '2026-12-25');
		expect(pickHomeView([dec18], draft('2026-12-11', '2026-12-18'), '2026-12-09')).toEqual({
			lead: asDraft('2026-12-11', '2026-12-18'),
			others: [asPlan(dec18)]
		});
	});

	it('leads with a late draft, never with an ended plan', () => {
		// Sat Dec 12: the Dec 4 plan's window ended; the late Dec 11 draft leads.
		expect(pickHomeView([dec4], draft('2026-12-11', '2026-12-18', true), '2026-12-12')).toEqual({
			lead: asDraft('2026-12-11', '2026-12-18', true),
			others: []
		});
		// A late draft leads even over a plan whose window still holds today.
		const long = plan('long', '2026-12-01', '2026-12-31');
		expect(
			pickHomeView([long], draft('2026-11-30', '2026-12-07', true), '2026-12-03').lead
		).toEqual(asDraft('2026-11-30', '2026-12-07', true));
		// A far-off draft with only an ended plan: the draft still leads.
		expect(pickHomeView([nov27], draft('2026-12-18', '2026-12-25'), '2026-12-10').lead).toEqual(
			asDraft('2026-12-18', '2026-12-25')
		);
		expect(pickHomeView([nov27], null, '2026-12-10')).toEqual({ lead: null, others: [] });
	});

	it('without a pay schedule, a current or upcoming plan replaces today’s draft (A10)', () => {
		const today = draft('2026-12-03', '2026-12-17');
		const ahead = plan('ahead', '2026-12-20', '2027-01-03');
		expect(homeTarget(today, false, [ahead], '2026-12-03')).toBeNull();
		expect(homeTarget(today, false, [dec4], '2026-12-05')).toBeNull();
		expect(homeTarget(today, false, [nov27], '2026-12-05')).toBe(today);
		expect(homeTarget(today, true, [ahead], '2026-12-03')).toBe(today);
		expect(pickHomeView([ahead], null, '2026-12-03')).toEqual({ lead: asPlan(ahead), others: [] });
	});

	it('picks the current plan for reports', () => {
		expect(pickCurrentPlan([], '2026-12-03')).toBeNull();
		const dec11 = plan('dec11', '2026-12-11', '2026-12-18');
		expect(pickCurrentPlan([dec11, dec4, nov27], '2026-12-05')).toBe(dec4);
		expect(pickCurrentPlan([dec11, nov27], '2026-12-05')).toBe(dec11);
		expect(pickCurrentPlan([dec4, nov27], '2026-12-20')).toBe(dec4);
	});

	it('reads every plan’s window', () => {
		const p = newExamplePaycheck();
		const q = createPaycheck(db, alice, {
			date: '2030-01-17',
			amountMinor: 1,
			accountId: checking
		});
		db.update(paycheck).set({ nextDate: null }).where(eq(paycheck.id, q)).run();
		expect(planWindows(db, alice).sort((a, b) => a.date.localeCompare(b.date))).toEqual([
			{ id: p, date: '2030-01-03', windowEnd: '2030-01-17' },
			{ id: q, date: '2030-01-17', windowEnd: '2030-01-31' }
		]);
		expect(planWindows(db, bob)).toEqual([]);
	});
});

describe('the draft for a paycheck not planned yet', () => {
	let bobChecking: string;
	beforeEach(() => {
		bobChecking = createAccount(db, bob, { name: 'Checking', type: 'checking' });
	});
	const setUpOwner = () => {
		upsertPaySchedule(db, bob, {
			frequency: 'weekly',
			amountMinor: 100000,
			anchorDate: '2026-12-04',
			depositAccountId: bobChecking
		});
		createBill(db, bob, gymBill(bobChecking));
		createBill(db, bob, {
			name: 'Phone',
			amountMinor: 4000,
			frequency: 'monthly',
			dayOfMonth: 3,
			startDate: '2026-12-03',
			accountId: bobChecking
		});
	};

	it('shows the owner’s example without writing anything', () => {
		setUpOwner();
		const d = draftPaycheck(db, bob, '2026-12-03');
		expect(d).toMatchObject({
			date: '2026-12-04',
			nextDate: '2026-12-11',
			late: false,
			alternative: null,
			amountMinor: 100000,
			accountId: bobChecking,
			accountName: 'Checking',
			hasAnyBills: true
		});
		expect(d.billsDue.map((b) => [b.name, b.dueDate, b.amountMinor])).toEqual([
			['Gym membership', '2026-12-07', 10000]
		]);
		// The gap: due today, before this paycheck arrives, and in no plan.
		expect(d.dueBeforePayday.map((b) => [b.name, b.dueDate])).toEqual([['Phone', '2026-12-03']]);
		expect(listPaychecks(db, bob)).toEqual([]);
	});

	it('takes the dates asked for, with no gap', () => {
		setUpOwner();
		expect(draftPaycheck(db, bob, '2026-12-03', { date: '2026-12-11' })).toMatchObject({
			date: '2026-12-11',
			nextDate: '2026-12-18',
			late: false,
			alternative: null,
			dueBeforePayday: []
		});
		const wide = draftPaycheck(db, bob, '2026-12-03', {
			date: '2026-12-04',
			nextDate: '2027-01-04'
		});
		expect(wide.nextDate).toBe('2027-01-04');
		expect(wide.billsDue.map((b) => b.dueDate)).toEqual(['2026-12-07', '2027-01-03']);
		// A next payday that isn't later is ignored; a past date asked for reads late.
		expect(
			draftPaycheck(db, bob, '2026-12-03', { date: '2026-11-27', nextDate: '2026-11-20' })
		).toMatchObject({ nextDate: '2026-12-04', late: true });
		// Nor is one more than a year out (a typo, or a link with a far date).
		expect(
			draftPaycheck(db, bob, '2026-12-03', { date: '2026-12-04', nextDate: '9999-12-31' })
		).toMatchObject({ nextDate: '2026-12-11' });
		// On payday there is no gap.
		expect(draftPaycheck(db, bob, '2026-12-04').dueBeforePayday).toEqual([]);
	});

	it('marks bills already in another plan', () => {
		setUpOwner();
		const gymId = listBills(db, bob).find((b) => b.name === 'Gym membership')!.id;
		const other = createPaycheck(
			db,
			bob,
			{ date: '2026-12-01', amountMinor: 1000, accountId: bobChecking, nextDate: '2026-12-08' },
			{ billOccurrences: [{ billId: gymId, dueDate: '2026-12-07' }] }
		);
		const d = draftPaycheck(db, bob, '2026-12-03', { date: '2026-12-04' });
		expect(d.billsDue[0]).toMatchObject({
			name: 'Gym membership',
			plannedPaycheckId: other,
			plannedPaycheckDate: '2026-12-01',
			plannedAmountMinor: 10000
		});
	});

	it('without a schedule is dated today for 14 days, with no gap', () => {
		expect(draftPaycheck(db, bob, '2026-12-03')).toMatchObject({
			date: '2026-12-03',
			nextDate: '2026-12-17',
			late: false,
			alternative: null,
			amountMinor: null,
			accountName: 'Checking',
			billsDue: [],
			dueBeforePayday: [],
			hasAnyBills: false
		});
	});

	it('keeps listing bills due before payday after the plan is made (A2)', () => {
		setUpOwner();
		const d = draftPaycheck(db, bob, '2026-12-03');
		const plan = createPaycheck(
			db,
			bob,
			{ date: d.date, amountMinor: 100000, accountId: bobChecking, nextDate: d.nextDate },
			{ billOccurrences: d.billsDue.map((b) => ({ billId: b.billId, dueDate: b.dueDate })) }
		);
		expect(
			billsDueBeforePayday(db, bob, '2026-12-03', '2026-12-04').map((b) => [b.name, b.dueDate])
		).toEqual([['Phone', '2026-12-03']]);
		// Counted only from the payday before: for Fri Dec 11, Phone (Dec 3, in no plan) is before
		// Dec 4, and the gym (Dec 7) is in a plan.
		expect(billsDueBetween(db, bob, '2026-11-01', '2026-12-11').map((b) => b.name)).toEqual([
			'Phone',
			'Gym membership'
		]);
		expect(billsDueBeforePayday(db, bob, '2026-11-01', '2026-12-11')).toEqual([]);
		expect(billsDueBeforePayday(db, bob, '2026-12-04', '2026-12-04')).toEqual([]);
		// Once it is in a plan it is no longer a gap.
		const phone = listBills(db, bob).find((b) => b.name === 'Phone')!.id;
		addLine(db, bob, plan, { kind: 'bill', billId: phone, dueDate: '2026-12-03' });
		expect(billsDueBeforePayday(db, bob, '2026-12-03', '2026-12-04')).toEqual([]);
	});

	it('bounds the gap of a plan still ahead so it never repeats an earlier draft (A13)', () => {
		setUpOwner();
		const names = (xs: { name: string; dueDate: string }[]) => xs.map((b) => [b.name, b.dueDate]);
		// Planned early: Fri Dec 11 has a plan, Fri Dec 4 does not. The Dec 4 draft (offered, leading
		// home) lists the gym (Dec 7) and the phone (Dec 3, its gap); the Dec 11 plan repeats neither.
		const dec11 = createPaycheck(db, bob, {
			date: '2026-12-11',
			amountMinor: 100000,
			accountId: bobChecking,
			nextDate: '2026-12-18'
		});
		expect(draftPaycheck(db, bob, '2026-12-03').date).toBe('2026-12-04');
		expect(billsDueBeforePayday(db, bob, '2026-12-03', '2026-12-11')).toEqual([]);
		// The same when the earlier unplanned payday is today.
		expect(billsDueBeforePayday(db, bob, '2026-12-04', '2026-12-11')).toEqual([]);

		// Once Dec 4 is planned (without the gym), the Dec 11 plan's gap starts at that payday: the
		// gym is due in no plan before Dec 11; the phone (Dec 3) is before Dec 4 and not counted.
		createPaycheck(db, bob, {
			date: '2026-12-04',
			amountMinor: 100000,
			accountId: bobChecking,
			nextDate: '2026-12-11'
		});
		expect(names(billsDueBeforePayday(db, bob, '2026-12-03', '2026-12-11'))).toEqual([
			['Gym membership', '2026-12-07']
		]);
		// From today when today is later than that payday.
		expect(names(billsDueBeforePayday(db, bob, '2026-12-08', '2026-12-11'))).toEqual([]);
		expect(getPaycheck(db, bob, dec11)!.lines).toEqual([]);
	});

	it('without a schedule, a plan ahead lists at most 14 days of bills before its payday', () => {
		createBill(db, bob, gymBill(bobChecking));
		// Six weeks ahead: the gym is due Dec 7 and Jan 7 before Fri Jan 15, but only the 14 days
		// before payday count (Jan 1 to Jan 14).
		expect(
			billsDueBeforePayday(db, bob, '2026-12-03', '2027-01-15').map((b) => [b.name, b.dueDate])
		).toEqual([['Gym membership', '2027-01-07']]);
		expect(billsDueBeforePayday(db, bob, '2026-12-03', '2027-01-06')).toEqual([]);
		// Closer than 14 days: from today.
		expect(billsDueBeforePayday(db, bob, '2026-12-03', '2026-12-10').map((b) => b.dueDate)).toEqual(
			['2026-12-07']
		);
	});

	it('ignores a “previous payday” before the schedule’s anchor (A13)', () => {
		// Every 2 weeks from Fri Dec 18: Dec 4 would be a payday by the cadence, but the person said
		// their next payday is Dec 18, so everything from today counts.
		upsertPaySchedule(db, bob, {
			frequency: 'biweekly',
			amountMinor: 100000,
			anchorDate: '2026-12-18',
			depositAccountId: bobChecking
		});
		createBill(db, bob, gymBill(bobChecking));
		const d = draftPaycheck(db, bob, '2026-12-03');
		expect(d.date).toBe('2026-12-18');
		expect(d.dueBeforePayday.map((b) => [b.name, b.dueDate])).toEqual([
			['Gym membership', '2026-12-07']
		]);
	});

	it('looks back at most 14 days even when the first payday is years ahead (A17)', () => {
		// Next payday typed as Mon Dec 3 2029, a gym due on the 25th: three years of gym bills come
		// before that payday, but only the 14 days before it count (Nov 19 to Dec 2, 2029).
		upsertPaySchedule(db, bob, {
			frequency: 'biweekly',
			amountMinor: 100000,
			anchorDate: '2029-12-03',
			depositAccountId: bobChecking
		});
		createBill(db, bob, { ...gymBill(bobChecking), dayOfMonth: 25, startDate: '2026-12-25' });
		const d = draftPaycheck(db, bob, '2026-12-03');
		expect(d.date).toBe('2029-12-03');
		expect(d.dueBeforePayday.map((b) => [b.name, b.dueDate])).toEqual([
			['Gym membership', '2029-11-25']
		]);
	});

	it('looks back at most 14 days before a monthly payday (A17)', () => {
		// Paid on the 25th: the payday before Dec 25 is Nov 25, but only Dec 11 to Dec 24 count.
		upsertPaySchedule(db, bob, {
			frequency: 'monthly',
			amountMinor: 100000,
			anchorDate: '2026-11-25',
			depositAccountId: bobChecking
		});
		createBill(db, bob, { ...gymBill(bobChecking), dayOfMonth: 20, startDate: '2026-12-20' });
		createBill(db, bob, {
			...gymBill(bobChecking),
			name: 'Phone',
			dayOfMonth: 5,
			startDate: '2026-12-05'
		});
		// Planned without either bill, so both are in no plan.
		createPaycheck(db, bob, {
			date: '2026-11-25',
			amountMinor: 100000,
			accountId: bobChecking,
			nextDate: '2026-12-25'
		});
		expect(
			billsDueBeforePayday(db, bob, '2026-11-26', '2026-12-25').map((b) => [b.name, b.dueDate])
		).toEqual([['Gym membership', '2026-12-20']]);
	});
});

describe('lines', () => {
	let p: string;
	let cash: string;
	let loan: string;
	beforeEach(() => {
		p = newExamplePaycheck();
		cash = createAccount(db, alice, { name: 'Wallet', type: 'cash' });
		loan = createAccount(db, alice, { name: 'Car loan', type: 'loan' });
	});

	it('enforces the per-kind rules', () => {
		const cases: [Parameters<typeof addLine>[3], string][] = [
			[{ kind: 'savings', amountMinor: 100 }, 'save into'],
			[{ kind: 'savings', amountMinor: 100, toAccountId: visa }, 'payment for cards and loans'],
			[{ kind: 'savings', amountMinor: 100, toAccountId: checking }, 'different account'],
			[{ kind: 'debt', amountMinor: 100 }, 'card or loan'],
			[{ kind: 'debt', amountMinor: 100, toAccountId: emergency }, 'card or loan'],
			[{ kind: 'spending', amountMinor: 100 }, 'Give this item a name'],
			[{ kind: 'spending', amountMinor: 100, label: 'x', toAccountId: emergency }, 'cash'],
			[{ kind: 'spending', amountMinor: -1, label: 'x' }, 'zero or more'],
			[{ kind: 'spending', amountMinor: 1.5, label: 'x' }, 'zero or more'],
			[{ kind: 'spending', label: 'x' }, 'zero or more'],
			[{ kind: 'spending', amountMinor: 1, label: 'x', categoryId: 'nope' }, 'Unknown category'],
			[{ kind: 'savings', amountMinor: 1, toAccountId: 'nope' }, 'Unknown account'],
			[
				{ kind: 'savings', amountMinor: 1, toAccountId: emergency, fromAccountId: emergency },
				'different'
			],
			[{ kind: 'bill', amountMinor: 1 }, 'Choose a bill'],
			[{ kind: 'bill', billId: 'nope', dueDate: '2030-01-09' }, 'Unknown bill'],
			[{ kind: 'nope' as 'savings', amountMinor: 1, label: 'x' }, 'Unknown kind']
		];
		for (const [input, message] of cases) {
			expect(() => addLine(db, alice, p, input), message).toThrow(message);
		}
		expect(() =>
			addLine(db, alice, 'nope', { kind: 'spending', amountMinor: 1, label: 'x' })
		).toThrow('Paycheck not found');
	});

	it('labels, sorts and snapshots lines', () => {
		const groceries = addLine(db, alice, p, {
			kind: 'spending',
			amountMinor: 30000,
			categoryId: cat('Groceries')
		});
		const loanPay = addLine(db, alice, p, { kind: 'debt', amountMinor: 0, toAccountId: loan });
		const lines = getPaycheck(db, alice, p)!.lines;
		expect(lines.map((l) => [l.label, l.sort])).toEqual([
			['Netflix', 0],
			['Groceries', 1],
			['Car loan', 2]
		]);
		expect(getLine(db, alice, groceries)?.categoryId).toBe(cat('Groceries'));
		// $0 lines tick without a transaction.
		confirmLine(db, alice, loanPay, '2030-01-04');
		expect(getLine(db, alice, loanPay)).toMatchObject({ status: 'done', txnId: null });

		// Rent (Feb 1) can be added with an edited amount; the bill keeps its own.
		const rentId = listBills(db, alice).find((b) => b.name === 'Rent')!.id;
		const rentLine = addLine(db, alice, p, {
			kind: 'bill',
			billId: rentId,
			dueDate: '2030-02-01',
			amountMinor: 60000
		});
		expect(getLine(db, alice, rentLine)).toMatchObject({
			label: 'Rent',
			amountMinor: 60000,
			fromAccountId: checking,
			categoryId: cat('Rent / Mortgage')
		});
		expect(getBill(db, alice, rentId)?.amountMinor).toBe(120000);
	});

	it('edits and removes planned lines only', () => {
		const { savings, netflix } = planExample(p);
		updateLine(db, alice, savings, { amountMinor: 12000, label: 'Rainy day' });
		expect(getLine(db, alice, savings)).toMatchObject({ amountMinor: 12000, label: 'Rainy day' });
		expect(() => updateLine(db, alice, savings, { toAccountId: visa })).toThrow(
			'payment for cards and loans'
		);
		updateLine(db, alice, netflix, { amountMinor: 1699 });
		expect(getLine(db, alice, netflix)).toMatchObject({ amountMinor: 1699, label: 'Netflix' });
		expect(() => updateLine(db, alice, netflix, { label: ' ' })).toThrow('name');

		confirmLine(db, alice, savings, '2030-01-03');
		expect(() => updateLine(db, alice, savings, { amountMinor: 1 })).toThrow(
			'Uncheck this item before editing'
		);
		expect(() => removeLine(db, alice, savings)).toThrow('Uncheck this item before removing');
		unconfirmLine(db, alice, savings);
		removeLine(db, alice, savings);
		expect(getLine(db, alice, savings)).toBeUndefined();
		expect(() => removeLine(db, alice, savings)).toThrow('Item not found');
	});

	it('pays a bill from the credit card: the card moves, checking does not', () => {
		const bill = createBill(db, alice, {
			name: 'Gym',
			amountMinor: 10000,
			frequency: 'monthly',
			dayOfMonth: 4,
			startDate: '2030-01-01',
			accountId: visa,
			categoryId: cat('Personal care')
		});
		// The open plan covers Jan 4, so creating the bill put it in the plan.
		const line = getPaycheck(db, alice, p)!.lines.find((l) => l.billId === bill)!.id;
		expect(getLine(db, alice, line)).toMatchObject({ dueDate: '2030-01-04', status: 'planned' });
		expect(projected(p)).toMatchObject({ Visa: -40000, 'Main checking': 298451 });
		confirmLine(db, alice, line, '2030-01-10');
		expect(balance(visa)).toBe(-40000);
		expect(balance(checking)).toBe(100000);
		expect(getTransaction(db, alice, getLine(db, alice, line)!.txnId!)).toMatchObject({
			accountId: visa,
			date: '2030-01-04',
			amountMinor: -10000,
			categoryId: cat('Personal care')
		});
	});

	it('a bill with a pay-to account is a transfer on its due date', () => {
		const bill = createBill(db, alice, {
			name: 'Visa minimum',
			amountMinor: 3500,
			frequency: 'monthly',
			dayOfMonth: 12,
			startDate: '2030-01-01',
			accountId: checking,
			payToAccountId: visa
		});
		// The open plan covers Jan 12, so creating the bill put it in the plan.
		const line = getPaycheck(db, alice, p)!.lines.find((l) => l.billId === bill)!.id;
		expect(getLine(db, alice, line)).toMatchObject({
			dueDate: '2030-01-12',
			toAccountId: visa,
			status: 'planned'
		});
		confirmLine(db, alice, line, '2030-01-03');
		expect(balance(visa)).toBe(-26500);
		expect(balance(checking)).toBe(96500);
		const t = getTransaction(db, alice, getLine(db, alice, line)!.txnId!)!;
		expect(t).toMatchObject({ date: '2030-01-12', categoryId: null });
		expect(t.transferId).toBeTruthy();
		unconfirmLine(db, alice, line);
		expect(balance(visa)).toBe(-30000);
		expect(balance(checking)).toBe(100000);
	});

	it('debt into an off-budget loan keeps the category on the checking leg', () => {
		const line = addLine(db, alice, p, {
			kind: 'debt',
			amountMinor: 20000,
			toAccountId: loan,
			categoryId: cat('Transportation')
		});
		confirmLine(db, alice, line, '2030-01-05');
		const t = getTransaction(db, alice, getLine(db, alice, line)!.txnId!)!;
		expect(t).toMatchObject({ accountId: checking, categoryId: cat('Transportation') });
		expect(balance(loan)).toBe(20000);
	});

	it('withdraws spending money to cash and tracks category spending', () => {
		const wallet = addLine(db, alice, p, {
			kind: 'spending',
			amountMinor: 5000,
			label: 'Pocket money',
			toAccountId: cash
		});
		expect(projected(p)).toMatchObject({ Wallet: 5000 });
		confirmLine(db, alice, wallet, '2030-01-03');
		expect(balance(cash)).toBe(5000);

		const groceries = addLine(db, alice, p, {
			kind: 'spending',
			amountMinor: 30000,
			categoryId: cat('Groceries')
		});
		const spend = (date: string, amountMinor: number) =>
			createTransaction(db, alice, {
				accountId: checking,
				date,
				amountMinor,
				categoryId: cat('Groceries')
			});
		spend('2030-01-02', -1000); // before the window
		spend('2030-01-03', -4220);
		spend('2030-01-16', -4200);
		spend('2030-01-10', 500); // a refund isn't spending
		spend('2030-01-17', -9999); // next paycheck's window
		const line = getPaycheck(db, alice, p)!.lines.find((l) => l.id === groceries)!;
		expect(line.spentMinor).toBe(8420);
		expect(getPaycheck(db, alice, p)!.spendingMoneyMinor).toBe(30000);
	});

	it('refuses to untick a reconciled transaction; a deleted one just resets', () => {
		const { savings, debt } = planExample(p);
		confirmLine(db, alice, savings, '2030-01-03');
		confirmLine(db, alice, debt, '2030-01-03');
		// Reconcile only the savings side of the transfer.
		db.update(txn).set({ cleared: true }).where(eq(txn.accountId, emergency)).run();
		reconcileAccount(db, alice, emergency, 35000, { date: '2030-01-05' });
		expect(() => unconfirmLine(db, alice, savings)).toThrow(
			'That transaction is reconciled, so it can’t be unchecked'
		);
		expect(balance(emergency)).toBe(35000);
		expect(getLine(db, alice, savings)?.status).toBe('done');

		deleteTransaction(db, alice, getLine(db, alice, debt)!.txnId!);
		expect(getLine(db, alice, debt)).toMatchObject({ status: 'done', txnId: null });
		unconfirmLine(db, alice, debt);
		expect(getLine(db, alice, debt)?.status).toBe('planned');
		expect(balance(visa)).toBe(-30000);
	});

	it('unlinks a linked transaction without deleting it', () => {
		const { netflix } = planExample(p);
		const synced = createTransaction(db, alice, {
			accountId: checking,
			date: '2030-01-09',
			amountMinor: -1549,
			payeeName: 'NETFLIX.COM',
			source: 'simplefin'
		});
		db.update(paycheckLine)
			.set({ status: 'done', txnId: synced, txnOrigin: 'linked', doneAt: new Date() })
			.where(eq(paycheckLine.id, netflix))
			.run();
		unconfirmLine(db, alice, netflix);
		expect(getTransaction(db, alice, synced)).toBeDefined();
		expect(getLine(db, alice, netflix)).toMatchObject({ status: 'planned', txnId: null });
	});

	it('confirming twice is a no-op', () => {
		const { savings } = planExample(p);
		confirmLine(db, alice, savings, '2030-01-03');
		confirmLine(db, alice, savings, '2030-01-03');
		expect(balance(emergency)).toBe(35000);
		expect(() => confirmLine(db, alice, savings, 'today')).not.toThrow();
		unconfirmLine(db, alice, savings);
		expect(() => confirmLine(db, alice, savings, 'today')).toThrow('YYYY-MM-DD');
	});
});

describe('dated items', () => {
	let p: string;
	beforeEach(() => {
		p = newExamplePaycheck();
	});

	it('stores an optional day on non-bill items and keeps it through edits (A8)', () => {
		const gift = addLine(db, alice, p, {
			kind: 'spending',
			amountMinor: 10000,
			label: 'Mom’s birthday gift',
			dueDate: '2030-01-07'
		});
		expect(getLine(db, alice, gift)).toMatchObject({ dueDate: '2030-01-07', categoryId: null });
		updateLine(db, alice, gift, { amountMinor: 12000 });
		expect(getLine(db, alice, gift)).toMatchObject({ amountMinor: 12000, dueDate: '2030-01-07' });
		updateLine(db, alice, gift, { dueDate: '2030-01-08' });
		expect(getLine(db, alice, gift)?.dueDate).toBe('2030-01-08');
		updateLine(db, alice, gift, { dueDate: '' });
		expect(getLine(db, alice, gift)?.dueDate).toBeNull();
		expect(() => updateLine(db, alice, gift, { dueDate: 'soon' })).toThrow('Pick a valid day');
		expect(() =>
			addLine(db, alice, p, { kind: 'spending', amountMinor: 1, label: 'x', dueDate: '2030-1-7' })
		).toThrow('Pick a valid day');

		const savings = addLine(db, alice, p, {
			kind: 'savings',
			amountMinor: 100,
			toAccountId: emergency,
			dueDate: '2030-01-10'
		});
		expect(getLine(db, alice, savings)?.dueDate).toBe('2030-01-10');
		expect(
			getLine(db, alice, addLine(db, alice, p, { kind: 'debt', amountMinor: 1, toAccountId: visa }))
				?.dueDate
		).toBeNull();
	});

	it('a new day must fall within the paycheck; a saved one outside it is kept', () => {
		// The plan covers Jan 3 to Jan 16.
		const add = (dueDate: string) =>
			addLine(db, alice, p, { kind: 'spending', amountMinor: 100, label: 'x', dueDate });
		expect(() => add('2030-01-02')).toThrow('Pick a day between this payday and the next');
		expect(() => add('2030-01-17')).toThrow('Pick a day between this payday and the next');
		expect(getLine(db, alice, add('2030-01-03'))?.dueDate).toBe('2030-01-03');
		const gift = add('2030-01-16');
		// The plan's next payday moves earlier: the gift keeps its day through other edits.
		updatePaycheck(db, alice, p, { nextDate: '2030-01-10' });
		updateLine(db, alice, gift, { amountMinor: 200, dueDate: '2030-01-16' });
		expect(getLine(db, alice, gift)).toMatchObject({ amountMinor: 200, dueDate: '2030-01-16' });
		expect(() => updateLine(db, alice, gift, { dueDate: '2030-01-15' })).toThrow(
			'Pick a day between this payday and the next'
		);
		updateLine(db, alice, gift, { dueDate: '2030-01-09' });
		expect(getLine(db, alice, gift)?.dueDate).toBe('2030-01-09');
	});

	it('a bill item’s due date stays the bill’s', () => {
		const netflix = getPaycheck(db, alice, p)!.lines.find((l) => l.kind === 'bill')!.id;
		updateLine(db, alice, netflix, { amountMinor: 1600, dueDate: '2030-01-12' });
		expect(getLine(db, alice, netflix)).toMatchObject({ amountMinor: 1600, dueDate: '2030-01-09' });
	});

	it('a dated item changes nothing about bills', () => {
		const before = billsDueBetween(db, alice, '2030-01-01', '2030-03-01');
		addLine(db, alice, p, {
			kind: 'spending',
			amountMinor: 500,
			label: 'Popcorn',
			dueDate: '2030-01-09'
		});
		addLine(db, alice, p, {
			kind: 'spending',
			amountMinor: 500,
			label: 'Far off',
			dueDate: '2030-01-07'
		});
		expect(billsDueBetween(db, alice, '2030-01-01', '2030-03-01')).toEqual(before);
		const netflix = listBills(db, alice).find((b) => b.name === 'Netflix')!.id;
		expect(syncBillIntoPlans(db, alice, netflix)).toEqual({ added: [], touched: [] });
	});
});

describe('what a tick recorded', () => {
	it('describes income, transfers, expenses and nothing', () => {
		const { p, savings, debt, spending, netflix } = planExample();
		expect(confirmIncome(db, alice, p)).toEqual({
			type: 'income',
			amountMinor: 200000,
			label: 'Paycheck received',
			fromAccountName: null,
			toAccountName: 'Main checking',
			date: '2030-01-03'
		});
		expect(confirmIncome(db, alice, p).type).toBe('none');
		expect(confirmLine(db, alice, savings, '2030-01-04')).toEqual({
			type: 'transfer',
			amountMinor: 10000,
			label: 'Emergency',
			fromAccountName: 'Main checking',
			toAccountName: 'Emergency',
			date: '2030-01-04'
		});
		expect(confirmLine(db, alice, debt, '2030-01-04')).toMatchObject({
			type: 'transfer',
			toAccountName: 'Visa'
		});
		expect(confirmLine(db, alice, netflix, '2030-01-04')).toEqual({
			type: 'expense',
			amountMinor: 1549,
			label: 'Netflix',
			fromAccountName: 'Main checking',
			toAccountName: null,
			date: '2030-01-09'
		});
		expect(confirmLine(db, alice, spending, '2030-01-04').type).toBe('none');
		// Already done: nothing recorded.
		expect(confirmLine(db, alice, savings, '2030-01-05').type).toBe('none');
		expect(balance(emergency)).toBe(35000);
	});
});

describe('isolation', () => {
	it('a second user cannot read, change, confirm or target the first user’s data', () => {
		const { p, savings, netflix } = planExample();
		const bobChecking = createAccount(db, bob, { name: 'Bob checking', type: 'checking' });
		const bobPay = createPaycheck(db, bob, {
			date: '2030-01-03',
			amountMinor: 1000,
			accountId: bobChecking
		});
		const netflixBill = listBills(db, alice).find((b) => b.name === 'Netflix')!.id;

		// Reading.
		expect(getPaycheck(db, bob, p)).toBeUndefined();
		expect(getLine(db, bob, savings)).toBeUndefined();
		expect(getBill(db, bob, netflixBill)).toBeUndefined();
		expect(listPaychecks(db, bob).map((s) => s.id)).toEqual([bobPay]);
		expect(listBills(db, bob, { includeEnded: true })).toEqual([]);
		expect(billsDueBetween(db, bob, '2030-01-01', '2031-01-01')).toEqual([]);
		expect(getPaycheck(db, bob, bobPay)!.projected.map((r) => r.name)).toEqual(['Bob checking']);
		expect(getPaycheck(db, bob, bobPay)!.billsDue).toEqual([]);

		// Changing and confirming.
		const refuse = (fn: () => unknown) => expect(fn).toThrow(ValidationError);
		refuse(() => updatePaycheck(db, bob, p, { amountMinor: 1 }));
		refuse(() => deletePaycheck(db, bob, p));
		refuse(() => confirmIncome(db, bob, p));
		refuse(() => unconfirmIncome(db, bob, p));
		refuse(() => addLine(db, bob, p, { kind: 'spending', amountMinor: 1, label: 'x' }));
		refuse(() => allocateLeftover(db, bob, p));
		refuse(() => updateLine(db, bob, savings, { amountMinor: 1 }));
		refuse(() => removeLine(db, bob, savings));
		refuse(() => confirmLine(db, bob, savings, '2030-01-03'));
		refuse(() => unconfirmLine(db, bob, savings));
		expect(getPaycheck(db, alice, p)!.lines).toHaveLength(4);
		expect(getPaycheck(db, alice, p)!.incomeTxnId).toBeNull();
		expect(balance(emergency)).toBe(25000);

		// Pointing Bob's data at Alice's accounts, categories and bills.
		refuse(() =>
			createPaycheck(db, bob, { date: '2030-01-03', amountMinor: 1, accountId: checking })
		);
		refuse(() =>
			createPaycheck(db, bob, {
				date: '2030-01-03',
				amountMinor: 1,
				accountId: bobChecking,
				incomeCategoryId: cat('Paycheck')
			})
		);
		refuse(() => updatePaycheck(db, bob, bobPay, { accountId: checking }));
		refuse(() =>
			addLine(db, bob, bobPay, { kind: 'savings', amountMinor: 1, toAccountId: emergency })
		);
		refuse(() => addLine(db, bob, bobPay, { kind: 'debt', amountMinor: 1, toAccountId: visa }));
		refuse(() =>
			addLine(db, bob, bobPay, {
				kind: 'spending',
				amountMinor: 1,
				label: 'x',
				fromAccountId: checking
			})
		);
		refuse(() =>
			addLine(db, bob, bobPay, {
				kind: 'spending',
				amountMinor: 1,
				categoryId: cat('Groceries')
			})
		);
		refuse(() =>
			addLine(db, bob, bobPay, { kind: 'bill', billId: netflixBill, dueDate: '2030-02-09' })
		);
		refuse(() =>
			createPaycheck(
				db,
				bob,
				{ date: '2030-01-03', amountMinor: 1, accountId: bobChecking },
				{ billOccurrences: [{ billId: netflixBill, dueDate: '2030-02-09' }] }
			)
		);
		refuse(() =>
			createBill(db, bob, {
				name: 'Sneaky',
				amountMinor: 1,
				frequency: 'once',
				startDate: '2030-01-01',
				accountId: checking
			})
		);
		refuse(() =>
			createBill(db, bob, {
				name: 'Sneaky',
				amountMinor: 1,
				frequency: 'once',
				startDate: '2030-01-01',
				accountId: bobChecking,
				payToAccountId: visa
			})
		);
		refuse(() =>
			upsertPaySchedule(db, bob, {
				frequency: 'weekly',
				amountMinor: 1,
				anchorDate: '2030-01-03',
				depositAccountId: checking
			})
		);
		expect(listPaychecks(db, bob)).toHaveLength(1);
		expect(getPaycheck(db, bob, bobPay)!.lines).toHaveLength(0);

		// Alice's plan still works and Bob's suggestions ignore her paychecks and schedule.
		confirmLine(db, alice, netflix, '2030-01-09');
		expect(balance(checking)).toBe(98451);
		expect(suggestNextPaycheck(db, bob, '2030-01-03').amountMinor).toBeNull();
	});
});
