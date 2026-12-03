import { beforeEach, describe, expect, it } from 'vitest';
import { addBillFromForm, defaultBillAccountId } from './bill-actions';
import type { Db } from './db/client';
import { createAccount, setAccountArchived } from './repo/accounts';
import { billsDueBetween, getBill, listBills } from './repo/bills';
import { createInvite } from './repo/invites';
import { upsertPaySchedule } from './repo/pay-schedule';
import { addLine, confirmIncome, createPaycheck, getPaycheck } from './repo/paychecks';
import { makeUser, pinToday, setupTest } from './testing/setup';

// Thursday Dec 3: the owner's example (paid Fri Dec 4, weekly).
const TODAY = '2026-12-03';
pinToday(TODAY);

let db: Db;
let owner: string;
let friend: string;
let checking: string;

const form = (fields: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(fields)) f.append(k, v);
	return f;
};
/** The quick form as the sheet posts it: no account picked. */
const quick = (name: string, amount: string, startDate: string, repeat = 'monthly') =>
	form({ name, amount, startDate, repeat });

beforeEach(async () => {
	const t = setupTest();
	db = t.db;
	owner = await makeUser(db, t.auth);
	friend = await makeUser(db, t.auth, createInvite(db, owner).code);
	checking = createAccount(db, owner, { name: 'Checking', type: 'checking' });
});

describe('defaultBillAccountId', () => {
	it('picks the deposit account, else the first checking, else any account that is not a debt', () => {
		createAccount(db, owner, { name: 'Visa', type: 'credit' });
		const savings = createAccount(db, owner, { name: 'Savings', type: 'savings' });
		const joint = createAccount(db, owner, { name: 'Joint', type: 'checking' });
		upsertPaySchedule(db, owner, {
			frequency: 'weekly',
			amountMinor: 100000,
			anchorDate: '2026-12-04',
			depositAccountId: joint
		});
		expect(defaultBillAccountId(db, owner)).toBe(joint);
		setAccountArchived(db, owner, joint, true);
		expect(defaultBillAccountId(db, owner)).toBe(checking);
		setAccountArchived(db, owner, checking, true);
		expect(defaultBillAccountId(db, owner)).toBe(savings);
		setAccountArchived(db, owner, savings, true);
		expect(() => defaultBillAccountId(db, owner)).toThrow('Add an account first');
	});

	it('is used when no account is posted, and only for the person adding the bill', () => {
		const theirs = createAccount(db, friend, { name: 'Their checking', type: 'checking' });
		addBillFromForm(db, owner, quick('Gym', '100', '2026-12-07'), TODAY);
		const [gym] = listBills(db, owner, { asOf: TODAY });
		expect(gym).toMatchObject({ name: 'Gym', accountId: checking, accountName: 'Checking' });
		// Another user's account is refused, and nothing is created.
		expect(() =>
			addBillFromForm(
				db,
				owner,
				form({
					name: 'Phone',
					amount: '40',
					startDate: '2026-12-10',
					repeat: 'monthly',
					accountId: theirs
				}),
				TODAY
			)
		).toThrow('Unknown account');
		expect(listBills(db, owner, { asOf: TODAY }).map((b) => b.name)).toEqual(['Gym']);
		expect(listBills(db, friend, { asOf: TODAY })).toEqual([]);
	});
});

describe('addBillFromForm', () => {
	it('says which plan it joined and what that plan has left, even when it is now over', () => {
		const plan = createPaycheck(db, owner, {
			date: '2026-12-04',
			nextDate: '2026-12-11',
			amountMinor: 100000,
			accountId: checking
		});
		// Everything planned: $0 left.
		addLine(db, owner, plan, { kind: 'spending', label: 'Rent', amountMinor: 100000 });

		const r = addBillFromForm(db, owner, quick('Netflix', '15', '2026-12-08'), TODAY);
		expect(r).toEqual({
			name: 'Netflix',
			nextDue: '2026-12-08',
			plans: [{ paycheckId: plan, date: '2026-12-04', leftMinor: -1500 }],
			checkedOff: null
		});
		expect(
			getPaycheck(db, owner, plan)!.lines.map((l) => [l.kind, l.label, l.dueDate, l.amountMinor])
		).toEqual([
			['spending', 'Rent', null, 100000],
			['bill', 'Netflix', '2026-12-08', 1500]
		]);
	});

	it('lists each plan once, earliest first, when its due dates land in several', () => {
		const a = createPaycheck(db, owner, {
			date: '2026-12-04',
			nextDate: '2026-12-11',
			amountMinor: 100000,
			accountId: checking
		});
		const b = createPaycheck(db, owner, {
			date: '2026-12-11',
			nextDate: '2026-12-18',
			amountMinor: 100000,
			accountId: checking
		});
		const r = addBillFromForm(db, owner, quick('Lunch club', '20', '2026-12-05', 'weekly'), TODAY);
		expect(r.nextDue).toBe('2026-12-05');
		expect(r.plans).toEqual([
			{ paycheckId: a, date: '2026-12-04', leftMinor: 98000 },
			{ paycheckId: b, date: '2026-12-11', leftMinor: 98000 }
		]);
	});

	it('changes no plan for a bill due after the next payday', () => {
		const plan = createPaycheck(db, owner, {
			date: '2026-12-04',
			nextDate: '2026-12-11',
			amountMinor: 100000,
			accountId: checking
		});
		const r = addBillFromForm(db, owner, quick('Car insurance', '80', '2026-12-15'), TODAY);
		expect(r).toEqual({
			name: 'Car insurance',
			nextDue: '2026-12-15',
			plans: [],
			checkedOff: null
		});
		expect(getPaycheck(db, owner, plan)!.lines).toEqual([]);
	});

	it('names a plan that is already checked off instead of changing it (A12)', () => {
		const plan = createPaycheck(db, owner, {
			date: '2026-12-04',
			nextDate: '2026-12-11',
			amountMinor: 100000,
			accountId: checking
		});
		confirmIncome(db, owner, plan);
		const r = addBillFromForm(db, owner, quick('Gym', '100', '2026-12-07'), TODAY);
		expect(r).toEqual({
			name: 'Gym',
			nextDue: '2026-12-07',
			plans: [],
			checkedOff: { paycheckId: plan, date: '2026-12-04' }
		});
		expect(getPaycheck(db, owner, plan)!.lines).toEqual([]);
	});

	it('gives each repeat choice the right schedule', () => {
		const due = (name: string, from: string, to: string) => {
			const bill = listBills(db, owner, { includeEnded: true, asOf: TODAY }).find(
				(b) => b.name === name
			)!;
			return billsDueBetween(db, owner, from, to)
				.filter((o) => o.billId === bill.id)
				.map((o) => o.dueDate);
		};
		// Monthly from Jan 31: the end of every month.
		addBillFromForm(db, owner, quick('Rent', '1200', '2027-01-31'), TODAY);
		expect(due('Rent', '2027-01-01', '2027-04-01')).toEqual([
			'2027-01-31',
			'2027-02-28',
			'2027-03-31'
		]);
		addBillFromForm(db, owner, quick('Cleaner', '60', '2027-01-08', 'biweekly'), TODAY);
		expect(due('Cleaner', '2027-01-01', '2027-02-10')).toEqual([
			'2027-01-08',
			'2027-01-22',
			'2027-02-05'
		]);
		addBillFromForm(db, owner, quick('Box', '10', '2027-01-08', 'weekly'), TODAY);
		expect(due('Box', '2027-01-01', '2027-01-23')).toEqual([
			'2027-01-08',
			'2027-01-15',
			'2027-01-22'
		]);
		addBillFromForm(db, owner, quick('Domain', '12', '2027-03-14', 'yearly'), TODAY);
		expect(due('Domain', '2027-01-01', '2029-01-01')).toEqual(['2027-03-14', '2028-03-14']);
		const r = addBillFromForm(db, owner, quick('Concert', '75', '2027-02-02', 'once'), TODAY);
		expect(r.nextDue).toBe('2027-02-02');
		expect(due('Concert', '2027-01-01', '2028-01-01')).toEqual(['2027-02-02']);
		expect(
			getBill(
				db,
				owner,
				listBills(db, owner, { asOf: TODAY }).find((b) => b.name === 'Concert')!.id
			)
		).toMatchObject({ frequency: 'once', endedAt: null });
	});

	it('still takes the full bill form', () => {
		const r = addBillFromForm(
			db,
			owner,
			form({
				name: 'Water',
				amount: '30',
				frequency: 'monthly',
				dayOfMonth: '20',
				startDate: '2026-12-20',
				accountId: checking
			}),
			TODAY
		);
		expect(r).toMatchObject({ name: 'Water', nextDue: '2026-12-20', plans: [] });
	});
});
