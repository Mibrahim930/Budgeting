import { describe, expect, it } from 'vitest';
import {
	dateLabel,
	dayLabel,
	dayLabelFor,
	describeBill,
	describeConfirm,
	ordinal,
	paydayHeadline,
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
