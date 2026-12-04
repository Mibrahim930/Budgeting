import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../db/client';
import { makeUser, pinToday, setupTest } from '../testing/setup';
import { createAccount } from './accounts';
import { createBill, listBills } from './bills';
import { homeSheet, type HomeSheet } from './home';
import { upsertPaySchedule } from './pay-schedule';
import { confirmIncome, createPaycheck, plansOffSchedule, updatePaycheck } from './paychecks';

pinToday();

let db: Db;
let owner: string;
let checking: string;

beforeEach(async () => {
	const t = setupTest();
	db = t.db;
	owner = await makeUser(db, t.auth);
	checking = createAccount(db, owner, { name: 'Checking', type: 'checking' });
	// The owner's gym: $100 on the 7th of every month.
	createBill(db, owner, {
		name: 'Gym membership',
		amountMinor: 10000,
		frequency: 'monthly',
		dayOfMonth: 7,
		startDate: '2026-12-07',
		accountId: checking
	});
});

/** Paid $1,000 every Friday from Fri Dec 4 2026. */
const weekly = () =>
	upsertPaySchedule(db, owner, {
		frequency: 'weekly',
		amountMinor: 100000,
		anchorDate: '2026-12-04',
		depositAccountId: checking
	});

const plan = (date: string, nextDate: string, withGym = false) => {
	const gym = listBills(db, owner)[0].id;
	return createPaycheck(
		db,
		owner,
		{ date, nextDate, amountMinor: 100000, accountId: checking },
		{ billOccurrences: withGym ? [{ billId: gym, dueDate: '2026-12-07' }] : [] }
	);
};

const sheet = (now: string, ask: { plan?: string; next?: string } = {}): HomeSheet => {
	const s = homeSheet(db, owner, now, ask);
	if ('redirect' in s) throw new Error(`redirected to ${s.redirect}`);
	return s;
};

describe('what home shows', () => {
	it('a lead plan, with a row for the next payday not planned yet', () => {
		weekly();
		const dec4 = plan('2026-12-04', '2026-12-11', true);
		const s = sheet('2026-12-03');
		expect(s.lead).toMatchObject({ kind: 'plan', paycheck: { id: dec4 }, dueBeforePayday: [] });
		// Fri Dec 11 covers Dec 11 to Dec 17: no bill is due.
		expect(s.others).toEqual([
			{
				kind: 'draft',
				date: '2026-12-11',
				nextDate: '2026-12-18',
				late: false,
				amountMinor: 100000,
				billCount: 0,
				billTotalMinor: 0
			}
		]);
		expect(s).toMatchObject({ hasAnyBills: true, hasPlans: true });
	});

	it('a lead draft, with a row for the current plan and what is left of it', () => {
		weekly();
		const dec4 = plan('2026-12-04', '2026-12-11', true);
		const s = sheet('2026-12-09');
		expect(s.lead).toMatchObject({
			kind: 'draft',
			offered: true,
			draft: { date: '2026-12-11' },
			currentPlan: { id: dec4, date: '2026-12-04' }
		});
		expect(s.others).toEqual([
			{ kind: 'plan', id: dec4, date: '2026-12-04', leftMinor: 90000, dueBeforePayday: [] }
		]);
	});

	it('a plan row does not repeat a bill the lead already lists', () => {
		// No schedule: the Dec 10 plan leads by itself, listing the gym (Dec 7) as due before it.
		const dec10 = plan('2026-12-10', '2026-12-24');
		const own = sheet('2026-12-03');
		expect(own.lead).toMatchObject({
			kind: 'plan',
			dueBeforePayday: [{ name: 'Gym membership', dueDate: '2026-12-07' }]
		});
		// Asked for Sat Dec 5: its draft lists the gym, so the Dec 10 row doesn't again.
		const asked = sheet('2026-12-03', { plan: '2026-12-05' });
		expect(asked.lead).toMatchObject({ kind: 'draft', offered: false, currentPlan: null });
		expect(asked.lead.kind === 'draft' && asked.lead.draft.billsDue.map((b) => b.dueDate)).toEqual([
			'2026-12-07'
		]);
		expect(asked.others).toEqual([
			{ kind: 'plan', id: dec10, date: '2026-12-10', leftMinor: 100000, dueBeforePayday: [] }
		]);
	});

	it('counts a bill left between a shortened plan and the next payday, then lists it (A17)', () => {
		weekly();
		// The Dec 4 plan's next payday was moved to Wed Dec 9; the phone is due Thu Dec 10.
		createBill(db, owner, {
			name: 'Phone',
			amountMinor: 4000,
			frequency: 'once',
			startDate: '2026-12-10',
			accountId: checking
		});
		const dec4 = plan('2026-12-04', '2026-12-09', true);
		const s = sheet('2026-12-05');
		expect(s.lead).toMatchObject({ kind: 'plan', paycheck: { id: dec4 } });
		expect(s.lead.kind === 'plan' && s.lead.paycheck.billsDue.map((b) => b.name)).toEqual([
			'Gym membership'
		]);
		expect(s.others).toEqual([
			expect.objectContaining({
				kind: 'draft',
				date: '2026-12-11',
				billCount: 1,
				billTotalMinor: 4000
			})
		]);
		// Two days before Dec 11 its draft leads and lists the phone as due before it arrives.
		const later = sheet('2026-12-09');
		expect(later.lead).toMatchObject({ kind: 'draft', draft: { date: '2026-12-11' } });
		expect(
			later.lead.kind === 'draft' && later.lead.draft.dueBeforePayday.map((b) => b.name)
		).toEqual(['Phone']);
	});

	it("does not count on the next-payday row a bill inside another plan's window", () => {
		weekly();
		// Phone, due Mon Dec 14, was skipped in the Dec 11 plan: that plan warns about it itself.
		createBill(db, owner, {
			name: 'Phone',
			amountMinor: 4000,
			frequency: 'once',
			startDate: '2026-12-14',
			accountId: checking
		});
		const dec4 = plan('2026-12-04', '2026-12-11', true);
		const dec11 = plan('2026-12-11', '2026-12-18');
		const s = sheet('2026-12-05');
		expect(s.lead).toMatchObject({ kind: 'plan', paycheck: { id: dec4 } });
		expect(s.others).toEqual([
			expect.objectContaining({ kind: 'plan', id: dec11, dueBeforePayday: [] }),
			expect.objectContaining({
				kind: 'draft',
				date: '2026-12-18',
				billCount: 0,
				billTotalMinor: 0
			})
		]);
	});

	it("a ?plan= draft's next-payday row skips a bill inside a plan's window too", () => {
		weekly();
		createBill(db, owner, {
			name: 'Phone',
			amountMinor: 4000,
			frequency: 'once',
			startDate: '2026-12-14',
			accountId: checking
		});
		const dec11 = plan('2026-12-11', '2026-12-18');
		// Asked for Dec 4: the rows are the Dec 11 plan and the Dec 18 payday.
		const asked = sheet('2026-12-05', { plan: '2026-12-04' });
		expect(asked.lead).toMatchObject({ kind: 'draft', offered: false });
		expect(asked.others).toEqual([
			expect.objectContaining({ kind: 'plan', id: dec11 }),
			expect.objectContaining({ kind: 'draft', date: '2026-12-18', billCount: 0 })
		]);
	});

	it('a plan for pay that comes a day late stands for that payday', () => {
		weekly();
		createBill(db, owner, {
			name: 'Phone',
			amountMinor: 4000,
			frequency: 'once',
			startDate: '2026-12-11',
			accountId: checking
		});
		const dec4 = plan('2026-12-04', '2026-12-11', true);
		// The Dec 11 pay comes on Sat Dec 12, and was planned for that day.
		const dec12 = plan('2026-12-12', '2026-12-18');
		for (const now of ['2026-12-10', '2026-12-11']) {
			const s = sheet(now);
			expect(s.lead).toMatchObject({
				kind: 'plan',
				paycheck: { id: dec12 },
				dueBeforePayday: [{ name: 'Phone', dueDate: '2026-12-11' }]
			});
			// No draft for Fri Dec 11; the next payday offered is Dec 18.
			expect(s.others.map((o) => [o.kind, o.date])).toEqual([
				...(now === '2026-12-10' ? [['plan', '2026-12-04']] : []),
				['draft', '2026-12-18']
			]);
		}
		// Further out the Dec 4 plan leads; Phone is listed once, on the Dec 12 row.
		const s = sheet('2026-12-08');
		expect(s.lead).toMatchObject({ kind: 'plan', paycheck: { id: dec4 } });
		expect(s.others).toEqual([
			expect.objectContaining({
				kind: 'plan',
				id: dec12,
				dueBeforePayday: [expect.objectContaining({ name: 'Phone' })]
			}),
			expect.objectContaining({ kind: 'draft', date: '2026-12-18', billCount: 0 })
		]);
	});

	it('a schedule change that moves paydays offers to move the plans it left out of step', () => {
		// Set up as Saturday pay; the Dec 5 plan runs to Dec 12. Pay is really on Fridays.
		upsertPaySchedule(db, owner, {
			frequency: 'weekly',
			amountMinor: 100000,
			anchorDate: '2026-12-05',
			depositAccountId: checking
		});
		const dec5 = plan('2026-12-05', '2026-12-12', true);
		expect(plansOffSchedule(db, owner, '2026-12-03')).toEqual([]);
		weekly();
		// Still ahead: it moves to the nearer Friday.
		expect(plansOffSchedule(db, owner, '2026-12-03')).toEqual([
			{
				id: dec5,
				date: '2026-12-05',
				windowEnd: '2026-12-12',
				newDate: '2026-12-04',
				newNextDate: '2026-12-11'
			}
		]);
		// Received, it keeps its date; only its next payday follows the schedule.
		confirmIncome(db, owner, dec5);
		expect(plansOffSchedule(db, owner, '2026-12-03')).toEqual([
			expect.objectContaining({ newDate: '2026-12-05', newNextDate: '2026-12-11' })
		]);
		// Already current (Thu Dec 10): the old window hides the Dec 11 payday until it is moved.
		expect(sheet('2026-12-10').lead).toMatchObject({ kind: 'plan', paycheck: { id: dec5 } });
		const [move] = plansOffSchedule(db, owner, '2026-12-10');
		expect(move).toMatchObject({ newDate: '2026-12-05', newNextDate: '2026-12-11' });
		updatePaycheck(db, owner, dec5, { nextDate: move.newNextDate });
		expect(plansOffSchedule(db, owner, '2026-12-10')).toEqual([]);
		expect(sheet('2026-12-10').lead).toMatchObject({
			kind: 'draft',
			draft: { date: '2026-12-11' }
		});
	});

	it('leaves alone plans made with the schedule in place: late pay, or a next payday set by hand', async () => {
		// The database clock stamps the schedule's paydays and each plan; let it move on between them.
		const later = () => new Promise((r) => setTimeout(r, 5));
		weekly();
		await later();
		// The Dec 11 pay came a day late and was planned on Sat Dec 12; Dec 4's next payday was typed.
		const late = plan('2026-12-12', '2026-12-18');
		const short = plan('2026-12-04', '2026-12-10');
		expect(plansOffSchedule(db, owner, '2026-12-05')).toEqual([]);
		expect(plansOffSchedule(db, owner, '2026-12-10')).toEqual([]);
		// Saving the same paydays again (a new amount, another Friday typed) changes nothing.
		await later();
		upsertPaySchedule(db, owner, {
			frequency: 'weekly',
			amountMinor: 120000,
			anchorDate: '2026-12-11',
			depositAccountId: checking
		});
		expect(plansOffSchedule(db, owner, '2026-12-05')).toEqual([]);
		// Changing the paydays offers both.
		await later();
		upsertPaySchedule(db, owner, {
			frequency: 'biweekly',
			amountMinor: 120000,
			anchorDate: '2026-12-04',
			depositAccountId: checking
		});
		expect(plansOffSchedule(db, owner, '2026-12-05')).toEqual([
			{
				id: short,
				date: '2026-12-04',
				windowEnd: '2026-12-10',
				newDate: '2026-12-04',
				newNextDate: '2026-12-18'
			},
			{
				id: late,
				date: '2026-12-12',
				windowEnd: '2026-12-18',
				newDate: '2026-12-18',
				newNextDate: '2027-01-01'
			}
		]);
	});

	it('?plan= opens a plan dated that day, and marks a payday already past as not planned', () => {
		weekly();
		const dec4 = plan('2026-12-04', '2026-12-11', true);
		expect(homeSheet(db, owner, '2026-12-12', { plan: '2026-12-04' })).toEqual({
			redirect: `/paychecks/${dec4}`
		});
		// Sat Dec 12: home offers Fri Dec 11 (late). Asking for Dec 18 lists Dec 11 as a row.
		expect(sheet('2026-12-12').lead).toMatchObject({ kind: 'draft', draft: { late: true } });
		const s = sheet('2026-12-12', { plan: '2026-12-18', next: '2026-12-25' });
		expect(s.lead).toMatchObject({
			kind: 'draft',
			offered: false,
			draft: { date: '2026-12-18', nextDate: '2026-12-25' }
		});
		expect(s.others).toEqual([
			expect.objectContaining({ kind: 'draft', date: '2026-12-11', late: true })
		]);
		// A date that isn't one is ignored.
		expect(sheet('2026-12-12', { plan: 'soon' }).lead).toMatchObject({ offered: true });
	});
});
