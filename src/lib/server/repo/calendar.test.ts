import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../db/client';
import { completeOnboarding } from '../onboarding';
import { makeUser, pinToday, setupTest } from '../testing/setup';
import { createBill } from './bills';
import { calendarMonth } from './calendar';
import { createInvite } from './invites';
import { addLine, confirmLine, createPaycheck, getPaycheck } from './paychecks';
import { deleteBill } from './bills';
import { ValidationError } from './transactions';

pinToday();

let db: Db;
let alice: string;
let bob: string;
let checking: string;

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
			savings: [],
			debts: [],
			pay: { frequency: 'biweekly', amountMinor: 200000, anchorDate: '2030-01-03' }
		},
		'2029-12-01'
	));
});

const monthly = (name: string, amountMinor: number, day: number) =>
	createBill(db, alice, {
		name,
		amountMinor,
		frequency: 'monthly',
		dayOfMonth: day,
		startDate: `2029-12-${String(day).padStart(2, '0')}`,
		accountId: checking
	});

describe('calendarMonth', () => {
	it('lists charges with their plan status, paydays and paychecks', () => {
		const rent = monthly('Rent', 120000, 1);
		const netflix = monthly('Netflix', 1549, 9);
		const p = createPaycheck(
			db,
			alice,
			{ date: '2030-01-03', amountMinor: 200000, accountId: checking, nextDate: '2030-01-17' },
			{ billOccurrences: [{ billId: netflix, dueDate: '2030-01-09' }] }
		);
		const gym = monthly('Gym', 10000, 16); // auto-added to the open plan
		confirmLine(
			db,
			alice,
			getPaycheck(db, alice, p)!.lines.find((l) => l.billId === netflix)!.id,
			'2030-01-09'
		);

		const cal = calendarMonth(db, alice, '2030-01');
		expect(cal).toMatchObject({ month: '2030-01', from: '2030-01-01', to: '2030-02-01' });
		expect(cal.charges).toEqual([
			{
				billId: rent,
				name: 'Rent',
				amountMinor: 120000,
				dueDate: '2030-01-01',
				accountName: 'Main checking',
				status: 'unplanned',
				paycheckId: null
			},
			expect.objectContaining({
				billId: netflix,
				dueDate: '2030-01-09',
				status: 'paid',
				paycheckId: p
			}),
			expect.objectContaining({
				billId: gym,
				dueDate: '2030-01-16',
				status: 'planned',
				paycheckId: p
			})
		]);
		expect(cal.paydays).toEqual(['2030-01-03', '2030-01-17', '2030-01-31']);
		expect(cal.paychecks).toEqual([
			{ id: p, date: '2030-01-03', amountMinor: 200000, status: 'partial' }
		]);
		expect(cal.totals).toEqual({ dueMinor: 131549, paidMinor: 1549, count: 3, paidCount: 1 });

		// February: nothing planned yet; paydays continue the cycle.
		const feb = calendarMonth(db, alice, '2030-02');
		expect(feb.charges.map((c) => [c.name, c.dueDate, c.status])).toEqual([
			['Rent', '2030-02-01', 'unplanned'],
			['Netflix', '2030-02-09', 'unplanned'],
			['Gym', '2030-02-16', 'unplanned']
		]);
		expect(feb.paydays).toEqual(['2030-02-14', '2030-02-28']);
		expect(feb.paychecks).toEqual([]);
	});

	it("lists dated plan items that are not bills, not bill items or other people's items", () => {
		const p = createPaycheck(db, alice, {
			date: '2030-01-03',
			amountMinor: 200000,
			accountId: checking,
			nextDate: '2030-01-17'
		});
		const gift = addLine(db, alice, p, {
			kind: 'spending',
			label: "Mom's birthday gift",
			amountMinor: 10000,
			dueDate: '2030-01-07'
		});
		addLine(db, alice, p, { kind: 'spending', label: 'Groceries', amountMinor: 20000 });
		// A bill item, and one whose bill was then deleted (bill_id null): still bills, not listed.
		monthly('Gym', 10000, 16);
		const rent = monthly('Rent', 120000, 10);
		deleteBill(db, alice, rent, { today: '2029-12-01' });
		expect(getPaycheck(db, alice, p)!.lines.filter((l) => l.kind === 'bill')).toHaveLength(1);
		const gone = monthly('Phone', 4000, 12);
		deleteBill(db, alice, gone, { today: '2030-02-01' });
		expect(
			getPaycheck(db, alice, p)!.lines.filter((l) => l.kind === 'bill' && !l.billId)
		).toHaveLength(1);
		confirmLine(db, alice, gift, '2030-01-07');
		// Bob's dated item in his own plan.
		const bobChecking = completeOnboarding(
			db,
			bob,
			{
				checking: { name: 'Bob checking', balanceMinor: 0 },
				savings: [],
				debts: [],
				pay: { frequency: 'biweekly', amountMinor: 100000, anchorDate: '2030-01-03' }
			},
			'2029-12-01'
		).checkingId;
		const bobPlan = createPaycheck(db, bob, {
			date: '2030-01-03',
			amountMinor: 100000,
			accountId: bobChecking
		});
		addLine(db, bob, bobPlan, {
			kind: 'spending',
			label: 'Bob gift',
			amountMinor: 500,
			dueDate: '2030-01-08'
		});

		expect(calendarMonth(db, alice, '2030-01').items).toEqual([
			{
				lineId: gift,
				label: "Mom's birthday gift",
				amountMinor: 10000,
				dueDate: '2030-01-07',
				paycheckId: p,
				done: true
			}
		]);
		expect(calendarMonth(db, alice, '2030-02').items).toEqual([]);
		expect(calendarMonth(db, bob, '2030-01').items.map((i) => i.label)).toEqual(['Bob gift']);
	});

	it('rejects a bad month', () => {
		expect(() => calendarMonth(db, alice, '2030-13')).toThrow(ValidationError);
	});

	it("shows nothing of another user's data", () => {
		monthly('Rent', 120000, 1);
		createPaycheck(db, alice, { date: '2030-01-03', amountMinor: 200000, accountId: checking });
		expect(calendarMonth(db, bob, '2030-01')).toMatchObject({
			charges: [],
			paydays: [],
			paychecks: [],
			items: [],
			totals: { dueMinor: 0, paidMinor: 0, count: 0, paidCount: 0 }
		});
	});
});
