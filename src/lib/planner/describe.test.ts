import { describe, expect, it } from 'vitest';
import { addDays } from '$lib/month';
import {
	billAddedLink,
	dateLabel,
	dayChoices,
	dayLabel,
	dayLabelFor,
	describeBill,
	describeBillAdded,
	describeBillSaved,
	describeConfirm,
	describeSaved,
	ordinal,
	paydayHeadline,
	planHeadline,
	type BillAddedText,
	type ConfirmResult
} from './describe';

describe('ordinal', () => {
	it.each([
		[1, '1st'],
		[2, '2nd'],
		[3, '3rd'],
		[4, '4th'],
		[11, '11th'],
		[12, '12th'],
		[13, '13th'],
		[21, '21st'],
		[22, '22nd'],
		[23, '23rd'],
		[30, '30th'],
		[31, '31st']
	])('%i → %s', (n, s) => expect(ordinal(n)).toBe(s));
});

describe('date labels', () => {
	it('formats without time-zone drift', () => {
		expect(dayLabel('2030-01-03')).toBe('Thu, Jan 3');
		expect(dayLabel('2025-01-03')).toBe('Fri, Jan 3');
		expect(dateLabel('2030-05-05')).toBe('May 5, 2030');
	});
});

describe('describeBill', () => {
	it.each([
		[{ frequency: 'monthly', startDate: '2026-01-01', dayOfMonth: 16 }, 'Monthly on the 16th'],
		[{ frequency: 'monthly', startDate: '2026-01-01', dayOfMonth: 1 }, 'Monthly on the 1st'],
		[{ frequency: 'monthly', startDate: '2026-01-09' }, 'Monthly on the 9th'],
		[
			{ frequency: 'every_n_weeks', startDate: '2025-01-03', intervalWeeks: 2 },
			'Every 2 weeks from Fri, Jan 3'
		],
		[
			{ frequency: 'every_n_weeks', startDate: '2025-01-03', intervalWeeks: 1 },
			'Every week from Fri, Jan 3'
		],
		[
			{ frequency: 'yearly', startDate: '2026-01-01', monthOfYear: 4, dayOfMonth: 15 },
			'Yearly on Apr 15'
		],
		[{ frequency: 'yearly', startDate: '2028-02-29' }, 'Yearly on Feb 29'],
		[{ frequency: 'once', startDate: '2030-05-05' }, 'Once on May 5, 2030']
	] as const)('%o → %s', (bill, text) => expect(describeBill(bill)).toBe(text));
});

describe('dayLabelFor', () => {
	it.each([
		['2026-12-04', '2026-12-03', 'Fri, Dec 4'],
		['2026-01-01', '2026-12-31', 'Thu, Jan 1'],
		['2027-01-01', '2026-12-31', 'Fri, Jan 1, 2027'],
		['2025-12-31', '2026-01-01', 'Wed, Dec 31, 2025'],
		['2030-01-03', '2026-12-03', 'Thu, Jan 3, 2030']
	])('%s seen on %s → %s', (date, today, text) => expect(dayLabelFor(date, today)).toBe(text));
});

describe('paydayHeadline', () => {
	it.each([
		['2026-12-04', 'Payday today'],
		['2026-12-05', 'Payday tomorrow'],
		['2026-12-06', 'Payday in 2 days'],
		['2026-12-07', 'Payday in 3 days'],
		['2026-12-10', 'Payday in 6 days'],
		['2026-12-11', 'Next payday'],
		['2027-01-15', 'Next payday'],
		['2026-12-02', 'You were paid Wed, Dec 2'],
		['2025-12-26', 'You were paid Fri, Dec 26, 2025']
	])('payday %s seen on Fri Dec 4 → %s', (date, text) =>
		expect(paydayHeadline('2026-12-04', date)).toBe(text)
	);

	it('says there is no pay schedule on the draft dated today (A10)', () => {
		expect(paydayHeadline('2026-12-04', '2026-12-04', { hasSchedule: false })).toBe(
			'No pay schedule yet'
		);
	});
});

describe('describeConfirm', () => {
	const base: ConfirmResult = {
		type: 'none',
		amountMinor: 50000,
		label: 'Savings',
		fromAccountName: 'Checking',
		toAccountName: 'Savings',
		date: '2026-12-03'
	};
	it.each<[Partial<ConfirmResult>, string]>([
		[{ type: 'transfer' }, 'Moved $500.00 from Checking to Savings.'],
		[
			{
				type: 'expense',
				label: 'Gym membership',
				amountMinor: 10000,
				toAccountName: null,
				date: '2026-12-07'
			},
			'Recorded Gym membership, $100.00, from Checking, dated Mon, Dec 7.'
		],
		[
			{
				type: 'income',
				amountMinor: 100000,
				fromAccountName: null,
				toAccountName: 'Checking',
				date: '2026-12-04'
			},
			'Added $1,000.00 to Checking, dated Fri, Dec 4.'
		],
		[
			{ type: 'income', amountMinor: 200000, toAccountName: 'Main checking', date: '2030-01-03' },
			'Added $2,000.00 to Main checking, dated Thu, Jan 3, 2030.'
		],
		[{ type: 'none' }, 'Marked done.']
	])('%o → %s', (patch, text) =>
		expect(describeConfirm({ ...base, ...patch }, '2026-12-03')).toBe(text)
	);
});

describe('planHeadline', () => {
	it.each([
		['2026-12-03', '2026-12-04', 'Payday tomorrow'],
		['2026-12-01', '2026-12-04', 'Payday in 3 days'],
		['2026-11-20', '2026-12-04', 'Next payday'],
		['2026-12-04', '2026-12-04', 'Payday today'],
		['2026-12-05', '2026-12-04', 'Paid Fri, Dec 4 · next payday Fri, Dec 11'],
		['2026-12-30', '2026-12-25', 'Paid Fri, Dec 25 · next payday Fri, Jan 1, 2027']
	])('on %s for %s: %s', (today, date, text) => {
		expect(planHeadline(today, date, addDays(date, 7))).toBe(text);
	});
});

describe('describeSaved', () => {
	it('says what moved after the dates change', () => {
		const none = { removed: [], added: [] };
		expect(describeSaved(none, '2026-12-04')).toBe('Saved.');
		expect(
			describeSaved(
				{
					removed: [{ label: 'Gym membership', dueDate: '2026-12-07' }],
					added: [{ label: 'Netflix', dueDate: '2026-12-03' }]
				},
				'2026-12-02'
			)
		).toBe(
			'Saved. Gym membership is now after your next payday and left this plan. Netflix is now before your next payday and joined this plan.'
		);
		// Payday moved later than a bill: it is now before this payday. A weekly bill reads once.
		expect(
			describeSaved(
				{
					removed: [
						{ label: 'Phone', dueDate: '2026-12-03' },
						{ label: 'Lunch club', dueDate: '2026-12-12' },
						{ label: 'Lunch club', dueDate: '2026-12-19' }
					],
					added: []
				},
				'2026-12-04'
			)
		).toBe(
			'Saved. Phone is now before this payday and left this plan. Lunch club is now after your next payday and left this plan.'
		);
	});
});

describe('dayChoices', () => {
	it("gives a weekly paycheck one chip per day (the owner's Dec 4 paycheck)", () => {
		const c = dayChoices('2026-12-04', '2026-12-11');
		expect(c.days.map((d) => d.label)).toEqual([
			'Fri 4',
			'Sat 5',
			'Sun 6',
			'Mon 7',
			'Tue 8',
			'Wed 9',
			'Thu 10'
		]);
		expect(c.days[3].date).toBe('2026-12-07');
		expect(c.later).toBeNull();
	});

	it('caps an every-2-weeks paycheck at seven chips, then "Later…" for the rest (A9)', () => {
		const c = dayChoices('2030-01-03', '2030-01-17');
		expect(c.days.map((d) => d.label)).toEqual([
			'Thu 3',
			'Fri 4',
			'Sat 5',
			'Sun 6',
			'Mon 7',
			'Tue 8',
			'Wed 9'
		]);
		expect(c.later).toEqual({ min: '2030-01-10', max: '2030-01-16' });
	});

	it('crosses a month and handles a short window', () => {
		const c = dayChoices('2026-12-30', '2027-01-02');
		expect(c.days).toEqual([
			{ date: '2026-12-30', label: 'Wed 30' },
			{ date: '2026-12-31', label: 'Thu 31' },
			{ date: '2027-01-01', label: 'Fri 1' }
		]);
		expect(c.later).toBeNull();
		expect(dayChoices('2026-12-04', '2026-12-04')).toEqual({ days: [], later: null });
	});

	it('offers "Later…" only when a day is left after the chips', () => {
		expect(dayChoices('2026-12-04', '2026-12-12').later).toEqual({
			min: '2026-12-11',
			max: '2026-12-11'
		});
	});
});

describe('describeBillAdded', () => {
	const today = '2026-12-03';
	const monthly = (startDate: string) => ({
		frequency: 'monthly' as const,
		startDate,
		dayOfMonth: Number(startDate.slice(8)),
		monthOfYear: null,
		intervalWeeks: null,
		endedAt: null
	});
	const weekly = (startDate: string) => ({
		...monthly(startDate),
		frequency: 'every_n_weeks' as const,
		dayOfMonth: null,
		intervalWeeks: 1
	});
	const gym: BillAddedText = {
		id: 'b1',
		name: 'Gym membership',
		nextDue: '2026-12-07',
		plans: [],
		checkedOff: null,
		beforePayday: null,
		schedule: monthly('2026-12-07')
	};
	const plan = (date: string, leftMinor: number, dueDate = '2026-12-07') => ({
		paycheckId: `p-${date}`,
		date,
		leftMinor,
		dueDate
	});
	const draft = { date: '2026-12-04', nextDate: '2026-12-11' };

	it('says which plan it joined, and when that plan is now over (spec 4.5)', () => {
		expect(describeBillAdded({ ...gym, plans: [plan('2026-12-04', 30000)] }, today)).toBe(
			"Gym membership added. Due Mon, Dec 7, so it's in your Fri, Dec 4 plan."
		);
		expect(
			describeBillAdded(
				{
					...gym,
					name: 'Netflix',
					nextDue: '2026-12-08',
					plans: [plan('2026-12-04', -1500, '2026-12-08')],
					schedule: monthly('2026-12-08')
				},
				today
			)
		).toBe(
			"Netflix added. Due Tue, Dec 8, so it's in your Fri, Dec 4 plan. That plan is now $15.00 over."
		);
		expect(
			describeBillAdded(
				{
					...gym,
					schedule: weekly('2026-12-07'),
					plans: [plan('2026-12-04', 100), plan('2026-12-11', -500, '2026-12-14')]
				},
				today
			)
		).toBe(
			"Gym membership added. Due Mon, Dec 7, so it's in your Fri, Dec 4 plan. It's also in your Fri, Dec 11 plan, which is now $5.00 over."
		);
	});

	it('says it is due before the next payday on a draft that covers it', () => {
		expect(describeBillAdded(gym, today, draft)).toBe(
			'Gym membership added. Due Mon, Dec 7, before your next payday.'
		);
		// Due on the next payday: that belongs to the next paycheck.
		expect(
			describeBillAdded(
				{ ...gym, nextDue: '2026-12-11', schedule: monthly('2026-12-11') },
				today,
				draft
			)
		).toBe(
			"Gym membership added. Next due Fri, Dec 11. You'll see it when you plan that paycheck."
		);
	});

	it('otherwise says when it is next due, with the year when it is not this year', () => {
		expect(
			describeBillAdded(
				{ ...gym, name: 'Car insurance', nextDue: '2026-12-15', schedule: monthly('2026-12-15') },
				today
			)
		).toBe("Car insurance added. Next due Tue, Dec 15. You'll see it when you plan that paycheck.");
		expect(
			describeBillAdded(
				{ ...gym, name: 'Rent', nextDue: '2030-01-01', schedule: monthly('2030-01-01') },
				today
			)
		).toBe("Rent added. Next due Tue, Jan 1, 2030. You'll see it when you plan that paycheck.");
		expect(describeBillAdded({ ...gym, nextDue: null }, today)).toBe('Gym membership added.');
	});

	it('points to a plan that is already checked off (A12)', () => {
		expect(
			describeBillAdded({ ...gym, checkedOff: { paycheckId: 'p1', date: '2026-12-04' } }, today, {
				date: '2026-12-11',
				nextDate: '2026-12-18'
			})
		).toBe(
			'Gym membership added. Due Mon, Dec 7, inside your Fri, Dec 4 plan, which is already checked off. Add it there if you still need to pay it.'
		);
		// On that plan's own page, its "Add it" is right there (A19).
		const done = { ...gym, checkedOff: { paycheckId: 'p1', date: '2026-12-04' } };
		expect(describeBillAdded(done, today, null, 'p1')).toBe(
			"Gym membership added. Due Mon, Dec 7, inside your Fri, Dec 4 plan, which is already checked off. Tap 'Add it' above if you still need to pay it."
		);
		// Another plan on screen: still "Add it there".
		expect(describeBillAdded(done, today, null, 'p2')).toContain('Add it there');
	});

	// The three cases the first wording got wrong, and a checked-off plan hidden behind another plan.
	it.each([
		{
			case: 'due before the payday on screen arrives (the "Next charge" default, today)',
			r: {
				...gym,
				name: 'Spotify',
				nextDue: today,
				beforePayday: '2026-12-04',
				schedule: monthly(today)
			},
			draft,
			text: "Spotify added. Due today, before your Fri, Dec 4 paycheck arrives, so it isn't in any plan."
		},
		{
			case: 'the same on the bills page, with no paycheck on screen',
			r: {
				...gym,
				name: 'Phone',
				nextDue: '2026-12-03',
				beforePayday: '2026-12-11',
				schedule: monthly('2026-12-03')
			},
			draft: null,
			text: "Phone added. Due today, before your Fri, Dec 11 paycheck arrives, so it isn't in any plan."
		},
		{
			case: 'a late draft (Sun Dec 13, paid Fri Dec 11) holding a due date already past',
			today: '2026-12-13',
			r: { ...gym, nextDue: '2027-01-12', schedule: monthly('2026-12-12') },
			draft: { date: '2026-12-11', nextDate: '2026-12-18' },
			text: 'Gym membership added. Due Sat, Dec 12, before your next payday.'
		},
		{
			case: 'the draft on screen comes first, a plan ahead of it took a later date',
			r: {
				...gym,
				schedule: weekly('2026-12-07'),
				plans: [plan('2026-12-11', 50000, '2026-12-14')]
			},
			draft,
			text: "Gym membership added. Due Mon, Dec 7, before your next payday. It's also in your Fri, Dec 11 plan."
		},
		{
			case: 'a checked-off plan holds the next charge and another plan took a later one',
			r: {
				...gym,
				schedule: weekly('2026-12-07'),
				plans: [plan('2026-12-11', 50000, '2026-12-14')],
				checkedOff: { paycheckId: 'p-done', date: '2026-12-04' }
			},
			draft: null,
			text: "Gym membership added. Due Mon, Dec 7, inside your Fri, Dec 4 plan, which is already checked off. Add it there if you still need to pay it. It's also in your Fri, Dec 11 plan."
		},
		{
			case: 'due today before the payday, and again inside the draft',
			r: {
				...gym,
				name: 'Lunch club',
				nextDue: today,
				beforePayday: '2026-12-04',
				schedule: weekly(today)
			},
			draft,
			text: "Lunch club added. Due today, before your Fri, Dec 4 paycheck arrives, so it isn't in any plan. It's also due Thu, Dec 10, before your next payday."
		},
		{
			case: 'due inside a late draft on screen, then again before the next paycheck arrives',
			r: {
				...gym,
				name: 'Lunch club',
				nextDue: '2026-12-08',
				beforePayday: '2026-12-11',
				schedule: weekly('2026-12-01')
			},
			draft: { date: '2026-11-27', nextDate: '2026-12-04' },
			text: "Lunch club added. Due Tue, Dec 1, before your next payday. It's also due Tue, Dec 8, before your Fri, Dec 11 paycheck arrives, so that one isn't in any plan."
		}
	])('$case', ({ r, draft: shown, text, today: t }) => {
		expect(describeBillAdded(r, t ?? today, shown)).toBe(text);
	});
});

describe('billAddedLink', () => {
	const checkedOff = { paycheckId: 'p1', date: '2026-12-04' };
	it('links a checked-off plan, unless it is the plan on screen', () => {
		expect(billAddedLink({ checkedOff })).toEqual({
			href: '/paychecks/p1',
			label: 'Open that plan'
		});
		expect(billAddedLink({ checkedOff }, 'p2')).toEqual({
			href: '/paychecks/p1',
			label: 'Open that plan'
		});
		expect(billAddedLink({ checkedOff }, 'p1')).toBeNull();
		expect(billAddedLink({ checkedOff: null })).toBeNull();
	});
});

describe('describeBillSaved', () => {
	it('names the one plan that changed, counts several, or says nothing more (A14)', () => {
		const today = '2026-12-03';
		expect(describeBillSaved([], today)).toBe('Bill saved.');
		expect(describeBillSaved([{ date: '2026-12-04' }], today)).toBe(
			'Bill saved. Your Fri, Dec 4 plan was updated too.'
		);
		expect(describeBillSaved([{ date: '2030-01-03' }], today)).toBe(
			'Bill saved. Your Thu, Jan 3, 2030 plan was updated too.'
		);
		expect(describeBillSaved([{ date: '2026-12-04' }, { date: '2026-12-11' }], today)).toBe(
			'Bill saved. 2 plans were updated too.'
		);
	});
});
