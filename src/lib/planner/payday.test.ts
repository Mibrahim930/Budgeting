import { describe, expect, it } from 'vitest';
import {
	nextPayday,
	paydayOnOrAfter,
	paydayOnOrBefore,
	paydaysBetween,
	paydayPlanned,
	paydayToPlan,
	type PaydayOffer,
	type PayScheduleInput,
	type PlanWindow
} from './payday';

const weekly: PayScheduleInput = { frequency: 'weekly', anchorDate: '2026-01-02' };
const biweekly: PayScheduleInput = { frequency: 'biweekly', anchorDate: '2026-01-02' };
const semi: PayScheduleInput = { frequency: 'semimonthly', anchorDate: '2026-01-01' };
const semi1530: PayScheduleInput = {
	frequency: 'semimonthly',
	anchorDate: '2026-01-15',
	semiDay1: 15,
	semiDay2: 30
};
const monthly31: PayScheduleInput = { frequency: 'monthly', anchorDate: '2026-01-31' };

describe('nextPayday', () => {
	it.each<[string, PayScheduleInput, string, string]>([
		['weekly, on a payday', weekly, '2026-01-02', '2026-01-09'],
		['weekly, mid-cycle', weekly, '2026-01-05', '2026-01-09'],
		['weekly, before the anchor', weekly, '2025-12-29', '2026-01-02'],
		['weekly, backwards a cycle', weekly, '2025-12-25', '2025-12-26'],
		[
			'biweekly, backwards from a future anchor',
			{ frequency: 'biweekly', anchorDate: '2026-01-16' },
			'2025-12-31',
			'2026-01-02'
		],
		['biweekly, mid-cycle', biweekly, '2026-01-15', '2026-01-16'],
		['biweekly, on a payday', biweekly, '2026-01-16', '2026-01-30'],
		[
			'biweekly, far-future anchor',
			{ frequency: 'biweekly', anchorDate: '2030-01-03' },
			'2026-01-01',
			'2026-01-08'
		],
		[
			'biweekly, far-past anchor',
			{ frequency: 'biweekly', anchorDate: '2020-01-03' },
			'2026-01-01',
			'2026-01-09'
		],
		['semimonthly 1/15, before the 15th', semi, '2026-01-01', '2026-01-15'],
		['semimonthly 1/15, on the 15th', semi, '2026-01-15', '2026-02-01'],
		['semimonthly 1/15, end of month', semi, '2026-01-31', '2026-02-01'],
		['semimonthly 1/15, year end', semi, '2026-12-20', '2027-01-01'],
		['semimonthly 15/30, February clamps', semi1530, '2026-02-15', '2026-02-28'],
		['semimonthly 15/30, after Feb 28', semi1530, '2026-02-28', '2026-03-15'],
		['semimonthly 15/30, on the 30th', semi1530, '2026-03-30', '2026-04-15'],
		['semimonthly 15/30, on the 31st', semi1530, '2026-03-31', '2026-04-15'],
		['monthly 31st into February', monthly31, '2026-01-31', '2026-02-28'],
		['monthly 31st after February', monthly31, '2026-02-28', '2026-03-31'],
		['monthly 31st into April', monthly31, '2026-03-31', '2026-04-30'],
		[
			'monthly 31st, anchor in the future',
			{ frequency: 'monthly', anchorDate: '2026-03-31' },
			'2026-02-01',
			'2026-02-28'
		],
		[
			'monthly 31st, backwards across a year',
			{ frequency: 'monthly', anchorDate: '2026-03-31' },
			'2025-12-31',
			'2026-01-31'
		],
		[
			'monthly mid-month',
			{ frequency: 'monthly', anchorDate: '2026-01-10' },
			'2026-01-10',
			'2026-02-10'
		]
	])('%s', (_, s, after, expected) => {
		expect(nextPayday(s, after)).toBe(expected);
	});
});

describe('paydayOnOrAfter', () => {
	it('returns the date itself when it is a payday', () => {
		expect(paydayOnOrAfter(biweekly, '2026-01-16')).toBe('2026-01-16');
		expect(paydayOnOrAfter(semi, '2026-02-01')).toBe('2026-02-01');
		expect(paydayOnOrAfter(monthly31, '2026-02-28')).toBe('2026-02-28');
	});
	it('otherwise returns the next payday', () => {
		expect(paydayOnOrAfter(biweekly, '2026-01-17')).toBe('2026-01-30');
		expect(paydayOnOrAfter(semi, '2026-02-02')).toBe('2026-02-15');
	});
});

describe('paydaysBetween', () => {
	it.each<[string, PayScheduleInput, string, string, string[]]>([
		['biweekly, half-open', biweekly, '2026-01-02', '2026-01-30', ['2026-01-02', '2026-01-16']],
		[
			'weekly',
			weekly,
			'2026-01-01',
			'2026-01-24',
			['2026-01-02', '2026-01-09', '2026-01-16', '2026-01-23']
		],
		[
			'semimonthly 15/30 through February',
			semi1530,
			'2026-02-01',
			'2026-03-31',
			['2026-02-15', '2026-02-28', '2026-03-15', '2026-03-30']
		],
		[
			'monthly 31st',
			monthly31,
			'2026-01-01',
			'2026-05-01',
			['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']
		],
		['empty window', biweekly, '2026-01-03', '2026-01-16', []],
		['from > to', biweekly, '2026-02-01', '2026-01-01', []]
	])('%s', (_, s, from, to, expected) => {
		expect(paydaysBetween(s, from, to)).toEqual(expected);
	});
});

describe('paydayOnOrBefore', () => {
	it.each<[string, PayScheduleInput, string, string]>([
		['weekly, on a payday', weekly, '2026-01-09', '2026-01-09'],
		['weekly, mid-cycle', weekly, '2026-01-12', '2026-01-09'],
		['weekly, before the anchor', weekly, '2025-12-29', '2025-12-26'],
		['biweekly, the day before a payday', biweekly, '2026-01-15', '2026-01-02'],
		['biweekly, on a payday', biweekly, '2026-01-16', '2026-01-16'],
		[
			'biweekly, backwards from a far-future anchor',
			{ frequency: 'biweekly', anchorDate: '2030-01-03' },
			'2026-12-03',
			'2026-11-26'
		],
		['semimonthly 1/15, on the 1st', semi, '2026-02-01', '2026-02-01'],
		['semimonthly 1/15, mid-month', semi, '2026-02-10', '2026-02-01'],
		['semimonthly 1/15, end of month', semi, '2026-01-31', '2026-01-15'],
		['semimonthly 15/30, early March', semi1530, '2026-03-05', '2026-02-28'],
		['semimonthly 15/30, across the year', semi1530, '2026-01-10', '2025-12-30'],
		['monthly 31st, early March', monthly31, '2026-03-05', '2026-02-28'],
		['monthly 31st, on the 31st', monthly31, '2026-03-31', '2026-03-31'],
		[
			'monthly 25th, before this month’s',
			{ frequency: 'monthly', anchorDate: '2026-10-25' },
			'2026-12-03',
			'2026-11-25'
		],
		[
			'monthly 10th, January wraps to December',
			{ frequency: 'monthly', anchorDate: '2026-01-10' },
			'2026-01-05',
			'2025-12-10'
		]
	])('%s', (_, s, date, expected) => {
		expect(paydayOnOrBefore(s, date)).toBe(expected);
	});

	it('is never after the date and is a payday', () => {
		for (const s of [weekly, biweekly, semi, semi1530, monthly31]) {
			for (let i = 0; i < 70; i++) {
				const date = `2026-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, '0')}`;
				const d = paydayOnOrBefore(s, date);
				expect(d <= date).toBe(true);
				expect(paydayOnOrAfter(s, d)).toBe(d);
				expect(nextPayday(s, d) > date).toBe(true);
			}
		}
	});
});

describe('paydayToPlan', () => {
	// Spec 5.2's table: weekly pay from Fri Dec 4 2026 unless noted. A plan covers [date, windowEnd).
	const fridays: PayScheduleInput = { frequency: 'weekly', anchorDate: '2026-12-04' };
	const plan = (date: string, windowEnd: string): PlanWindow => ({ date, windowEnd });
	const dec4 = plan('2026-12-04', '2026-12-11');
	const offer = (
		date: string,
		nextDate: string,
		late = false,
		alternative: [string, string] | null = null
	): PaydayOffer => ({
		date,
		nextDate,
		late,
		alternative: alternative && { date: alternative[0], nextDate: alternative[1] }
	});

	it.each<[string, PayScheduleInput, PlanWindow[], string, PaydayOffer]>([
		['Thu Dec 3, nothing planned', fridays, [], '2026-12-03', offer('2026-12-04', '2026-12-11')],
		['Fri Dec 4, nothing planned', fridays, [], '2026-12-04', offer('2026-12-04', '2026-12-11')],
		['Thu Dec 3, Dec 4 planned', fridays, [dec4], '2026-12-03', offer('2026-12-11', '2026-12-18')],
		[
			'Sat Dec 12, Dec 4 planned',
			fridays,
			[dec4],
			'2026-12-12',
			offer('2026-12-11', '2026-12-18', true, ['2026-12-18', '2026-12-25'])
		],
		[
			'Mon Dec 14, Dec 4 planned',
			fridays,
			[dec4],
			'2026-12-14',
			offer('2026-12-11', '2026-12-18', true, ['2026-12-18', '2026-12-25'])
		],
		[
			'Tue Dec 15, Dec 4 planned',
			fridays,
			[dec4],
			'2026-12-15',
			offer('2026-12-18', '2026-12-25', false, ['2026-12-11', '2026-12-18'])
		],
		[
			'Thu Dec 3, weekly from Wed Nov 4',
			{ frequency: 'weekly', anchorDate: '2026-11-04' },
			[],
			'2026-12-03',
			offer('2026-12-02', '2026-12-09', true, ['2026-12-09', '2026-12-16'])
		],
		[
			'Thu Dec 3, every 2 weeks from Dec 18',
			{ frequency: 'biweekly', anchorDate: '2026-12-18' },
			[],
			'2026-12-03',
			offer('2026-12-18', '2027-01-01')
		],
		[
			'Thu Dec 3, monthly on the 25th from Oct 25',
			{ frequency: 'monthly', anchorDate: '2026-10-25' },
			[],
			'2026-12-03',
			offer('2026-11-25', '2026-12-25', true, ['2026-12-25', '2027-01-25'])
		],
		[
			'Sat Dec 5, a plan dated Dec 3 with next payday Dec 11',
			fridays,
			[plan('2026-12-03', '2026-12-11')],
			'2026-12-05',
			offer('2026-12-11', '2026-12-18')
		],
		[
			'2026-12-03, every 2 weeks from 2030-01-03',
			{ frequency: 'biweekly', anchorDate: '2030-01-03' },
			[],
			'2026-12-03',
			offer('2030-01-03', '2030-01-17')
		],
		// Amendment A10: the alternative is only offered when it is a real candidate.
		[
			'A10: a later plan rules out the late payday',
			fridays,
			[dec4, plan('2026-12-18', '2026-12-25')],
			'2026-12-12',
			offer('2026-12-25', '2027-01-01')
		],
		[
			'A10: the last payday before the anchor is never the alternative',
			{ frequency: 'weekly', anchorDate: '2026-12-11' },
			[],
			'2026-12-08',
			offer('2026-12-11', '2026-12-18')
		],
		[
			'A10: a planned last payday is not offered as the alternative',
			fridays,
			[dec4, plan('2026-12-11', '2026-12-18')],
			'2026-12-15',
			offer('2026-12-18', '2026-12-25')
		],
		// Paydays moved from Saturday to Friday: the Sat Dec 5 plan's window hides Fri Dec 11
		// until its next payday is moved to Dec 11 too.
		[
			'Thu Dec 10, a Sat Dec 5 plan running to Sat Dec 12',
			fridays,
			[plan('2026-12-05', '2026-12-12')],
			'2026-12-10',
			offer('2026-12-18', '2026-12-25')
		],
		[
			'Thu Dec 10, the Sat Dec 5 plan moved to end Fri Dec 11',
			fridays,
			[plan('2026-12-05', '2026-12-11')],
			'2026-12-10',
			offer('2026-12-11', '2026-12-18')
		],
		// Pay that comes a day late: a plan dated Sat Dec 12 is the Dec 11 paycheck.
		[
			'Thu Dec 10, Dec 11 pay planned for Dec 12',
			fridays,
			[dec4, plan('2026-12-12', '2026-12-18')],
			'2026-12-10',
			offer('2026-12-18', '2026-12-25')
		],
		[
			'Fri Dec 11, Dec 11 pay planned for Dec 12',
			fridays,
			[dec4, plan('2026-12-12', '2026-12-18')],
			'2026-12-11',
			offer('2026-12-18', '2026-12-25')
		]
	])('%s', (_, s, plans, today, expected) => {
		expect(paydayToPlan(s, plans, today)).toEqual(expected);
	});

	it('skips every payday a plan already covers', () => {
		const plans = [dec4, plan('2026-12-11', '2026-12-18'), plan('2026-12-18', '2026-12-25')];
		expect(paydayToPlan(fridays, plans, '2026-12-03').date).toBe('2026-12-25');
		// A long window covers the paydays inside it.
		expect(paydayToPlan(fridays, [plan('2026-12-04', '2026-12-25')], '2026-12-03').date).toBe(
			'2026-12-25'
		);
	});

	it('counts a plan dated up to 3 days after a payday as that payday', () => {
		expect(paydayPlanned(fridays, [plan('2026-12-14', '2026-12-18')], '2026-12-11')).toBe(true);
		// 4 days later is another paycheck, not the late one.
		expect(paydayPlanned(fridays, [plan('2026-12-15', '2026-12-18')], '2026-12-11')).toBe(false);
		expect(paydayToPlan(fridays, [dec4, plan('2026-12-15', '2026-12-18')], '2026-12-10').date).toBe(
			'2026-12-11'
		);
		// A plan on or after the following payday never covers the one before it.
		const tuesdays: PayScheduleInput = { frequency: 'weekly', anchorDate: '2026-12-01' };
		expect(paydayPlanned(fridays, [plan('2026-12-18', '2026-12-25')], '2026-12-11')).toBe(false);
		expect(paydayPlanned(tuesdays, [plan('2026-12-08', '2026-12-15')], '2026-12-01')).toBe(false);
	});

	it('never offers a payday before the anchor', () => {
		const future: PayScheduleInput = { frequency: 'biweekly', anchorDate: '2030-01-03' };
		for (const today of ['2026-12-03', '2029-12-21', '2030-01-02']) {
			expect(paydayToPlan(future, [], today).date >= future.anchorDate).toBe(true);
		}
	});
});
