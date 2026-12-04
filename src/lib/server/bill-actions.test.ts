import { beforeEach, describe, expect, it } from 'vitest';
import { addBillFromForm, defaultBillAccountId, stopBill } from './bill-actions';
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
			id: expect.any(String),
			name: 'Netflix',
			nextDue: '2026-12-08',
			plans: [{ paycheckId: plan, date: '2026-12-04', leftMinor: -1500, dueDate: '2026-12-08' }],
			checkedOff: null,
			beforePayday: null,
			schedule: {
				frequency: 'monthly',
				startDate: '2026-12-08',
				dayOfMonth: 8,
				monthOfYear: null,
				intervalWeeks: null,
				endedAt: null
			}
		});
		expect(getBill(db, owner, r.id)).toMatchObject({ name: 'Netflix' });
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
			{ paycheckId: a, date: '2026-12-04', leftMinor: 98000, dueDate: '2026-12-05' },
			{ paycheckId: b, date: '2026-12-11', leftMinor: 98000, dueDate: '2026-12-12' }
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
		expect(r).toMatchObject({
			name: 'Car insurance',
			nextDue: '2026-12-15',
			plans: [],
			checkedOff: null,
			beforePayday: null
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
		expect(r).toMatchObject({
			name: 'Gym',
			nextDue: '2026-12-07',
			plans: [],
			checkedOff: { paycheckId: plan, date: '2026-12-04' },
			beforePayday: null
		});
		expect(getPaycheck(db, owner, plan)!.lines).toEqual([]);
	});

	it('names the checked-off plan even when a later plan took another due date', () => {
		const done = createPaycheck(db, owner, {
			date: '2026-12-04',
			nextDate: '2026-12-11',
			amountMinor: 100000,
			accountId: checking
		});
		confirmIncome(db, owner, done);
		const open = createPaycheck(db, owner, {
			date: '2026-12-11',
			nextDate: '2026-12-18',
			amountMinor: 100000,
			accountId: checking
		});
		const r = addBillFromForm(db, owner, quick('Lunch club', '20', '2026-12-07', 'weekly'), TODAY);
		expect(r).toMatchObject({
			nextDue: '2026-12-07',
			plans: [{ paycheckId: open, date: '2026-12-11', leftMinor: 98000, dueDate: '2026-12-14' }],
			checkedOff: { paycheckId: done, date: '2026-12-04' },
			beforePayday: null
		});
	});

	it('names the payday a charge comes before when no plan will ever hold it', () => {
		upsertPaySchedule(db, owner, {
			frequency: 'weekly',
			amountMinor: 100000,
			anchorDate: '2026-12-04',
			depositAccountId: checking
		});
		// Due today, the day before the payday the app offers (the "Next charge" default).
		const spotify = addBillFromForm(db, owner, quick('Spotify', '12', TODAY), TODAY);
		expect(spotify).toMatchObject({ nextDue: TODAY, plans: [], beforePayday: '2026-12-04' });
		// Due on that payday: its plan will hold it.
		const gym = addBillFromForm(db, owner, quick('Gym', '100', '2026-12-04'), TODAY);
		expect(gym).toMatchObject({ nextDue: '2026-12-04', plans: [], beforePayday: null });

		// With the Dec 4 plan saved, the app offers Dec 11, but a charge today still comes before Dec 4.
		createPaycheck(db, owner, {
			date: '2026-12-04',
			nextDate: '2026-12-11',
			amountMinor: 100000,
			accountId: checking
		});
		const phone = addBillFromForm(db, owner, quick('Phone', '40', TODAY, 'once'), TODAY);
		expect(phone).toMatchObject({ nextDue: TODAY, plans: [], beforePayday: '2026-12-04' });
	});

	it('reports the schedule of a bill whose first charge passed, for a late paycheck on screen', () => {
		upsertPaySchedule(db, owner, {
			frequency: 'weekly',
			amountMinor: 100000,
			anchorDate: '2026-12-04',
			depositAccountId: checking
		});
		createPaycheck(db, owner, {
			date: '2026-12-04',
			nextDate: '2026-12-11',
			amountMinor: 100000,
			accountId: checking
		});
		// Sun Dec 13: home shows the late Dec 11 draft; Dec 12 is in no plan and already past.
		const r = addBillFromForm(db, owner, quick('Water', '30', '2026-12-12'), '2026-12-13');
		expect(r).toMatchObject({
			nextDue: '2027-01-12',
			plans: [],
			checkedOff: null,
			beforePayday: null,
			schedule: { frequency: 'monthly', startDate: '2026-12-12', dayOfMonth: 12 }
		});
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

describe('stopBill', () => {
	it('refuses a bill whose first due date is ahead in plain words, and stops one that has come', () => {
		const gym = addBillFromForm(db, owner, quick('Gym membership', '100', '2026-12-07'), TODAY).id;
		expect(() => stopBill(db, owner, gym, TODAY)).toThrow(
			"Gym membership's first due date is still ahead, so there is nothing to stop yet. Delete it instead."
		);
		expect(getBill(db, owner, gym)!.endedAt).toBeNull();

		const spotify = addBillFromForm(db, owner, quick('Spotify', '12', TODAY), TODAY).id;
		stopBill(db, owner, spotify, TODAY);
		expect(getBill(db, owner, spotify)!.endedAt).toBe(TODAY);
		// Once its first charge has come, the stop goes through.
		stopBill(db, owner, gym, '2026-12-07');
		expect(getBill(db, owner, gym)!.endedAt).toBe('2026-12-07');
		// Only the person's own bills.
		expect(() => stopBill(db, friend, spotify, TODAY)).toThrow('Bill not found');
	});
});
