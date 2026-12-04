import { describe, expect, it } from 'vitest';
import {
	parseBillForm,
	parseLineForm,
	parseLinePatch,
	parseOnboardingForm,
	parsePaycheckForm,
	parsePaycheckPatch,
	parsePayScheduleForm,
	parseQuickBillForm
} from './forms';
import { ValidationError } from './repo/transactions';

const form = (fields: Record<string, string | string[]>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(fields)) {
		for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
	}
	return f;
};

describe('planner forms', () => {
	it('parses a bill', () => {
		expect(
			parseBillForm(
				form({
					name: ' Netflix ',
					amount: '15.49',
					frequency: 'monthly',
					dayOfMonth: '9',
					monthOfYear: '',
					startDate: '2030-01-09',
					endedAt: '',
					accountId: 'a1',
					categoryId: 'c1',
					payToAccountId: ''
				})
			)
		).toEqual({
			name: 'Netflix',
			amountMinor: 1549,
			frequency: 'monthly',
			dayOfMonth: 9,
			monthOfYear: null,
			intervalWeeks: null,
			startDate: '2030-01-09',
			endedAt: null,
			accountId: 'a1',
			categoryId: 'c1',
			payToAccountId: null
		});
		expect(() => parseBillForm(form({ amount: 'lots' }))).toThrow(ValidationError);
		expect(() => parseBillForm(form({ amount: '1', dayOfMonth: '1.5' }))).toThrow('whole number');
	});

	it('parses the quick bill form: the schedule follows from the next charge', () => {
		const quick = (repeat: string, extra: Record<string, string> = {}) =>
			parseQuickBillForm(
				form({
					name: ' Gym membership ',
					amount: '100',
					startDate: '2030-01-31',
					repeat,
					accountId: '',
					...extra
				})
			);
		const base = {
			name: 'Gym membership',
			amountMinor: 10000,
			startDate: '2030-01-31',
			endedAt: null,
			accountId: '',
			categoryId: null,
			payToAccountId: null
		};
		expect(quick('monthly')).toEqual({
			...base,
			frequency: 'monthly',
			dayOfMonth: 31,
			monthOfYear: null,
			intervalWeeks: null
		});
		expect(quick('weekly')).toEqual({
			...base,
			frequency: 'every_n_weeks',
			dayOfMonth: null,
			monthOfYear: null,
			intervalWeeks: 1
		});
		expect(quick('biweekly')).toEqual({
			...base,
			frequency: 'every_n_weeks',
			dayOfMonth: null,
			monthOfYear: null,
			intervalWeeks: 2
		});
		expect(quick('yearly')).toEqual({
			...base,
			frequency: 'yearly',
			dayOfMonth: 31,
			monthOfYear: 1,
			intervalWeeks: null
		});
		expect(quick('once', { endedAt: '2030-06-01' })).toEqual({
			...base,
			frequency: 'once',
			dayOfMonth: null,
			monthOfYear: null,
			intervalWeeks: null
		});
		// "More options".
		expect(
			quick('monthly', {
				accountId: 'a1',
				categoryId: 'c1',
				payToAccountId: 'visa',
				endedAt: '2030-12-31'
			})
		).toMatchObject({
			accountId: 'a1',
			categoryId: 'c1',
			payToAccountId: 'visa',
			endedAt: '2030-12-31'
		});
		expect(() => quick('monthly', { startDate: '' })).toThrow('Pick the next charge date');
		expect(() => quick('daily')).toThrow('Choose how often');
		expect(() => quick('monthly', { amount: 'lots' })).toThrow('Enter an amount');
	});

	it("refuses a quick bill that stops before its next charge, in the form's own words", () => {
		const quick = (endedAt: string, repeat = 'monthly') =>
			parseQuickBillForm(
				form({ name: 'Gym', amount: '100', startDate: '2030-01-31', repeat, endedAt })
			);
		expect(() => quick('2030-01-30')).toThrow("Stops after can't be before the next charge");
		expect(() => quick('2030-01-30', 'weekly')).toThrow(
			"Stops after can't be before the next charge"
		);
		// Its last charge can be the next one; "Just once" has no "Stops after".
		expect(quick('2030-01-31')).toMatchObject({ endedAt: '2030-01-31' });
		expect(quick('2030-01-30', 'once')).toMatchObject({ endedAt: null });
	});

	it('parses a paycheck with its bill checkboxes', () => {
		const { input, billOccurrences } = parsePaycheckForm(
			form({
				date: '2030-01-03',
				amount: '$2,000.00',
				accountId: 'a1',
				nextDate: '',
				note: '',
				bills: ['b1|2030-01-09', 'b2|2030-01-12', 'junk']
			})
		);
		expect(input).toEqual({
			date: '2030-01-03',
			amountMinor: 200000,
			accountId: 'a1',
			incomeCategoryId: null,
			nextDate: undefined,
			note: null
		});
		expect(billOccurrences).toEqual([
			{ billId: 'b1', dueDate: '2030-01-09' },
			{ billId: 'b2', dueDate: '2030-01-12' }
		]);
		expect(() => parsePaycheckForm(form({ amount: '' }))).toThrow('pay amount');
	});

	it('parses an edit to a plan: only the fields present', () => {
		expect(parsePaycheckPatch(form({}))).toEqual({});
		expect(parsePaycheckPatch(form({ amount: '950', paycheckId: 'p1' }))).toEqual({
			amountMinor: 95000
		});
		expect(
			parsePaycheckPatch(
				form({ date: ' 2030-01-03 ', nextDate: '2030-01-17', note: '', accountId: 'a2' })
			)
		).toEqual({ date: '2030-01-03', nextDate: '2030-01-17', note: null });
		expect(parsePaycheckPatch(form({ note: ' bonus ' }))).toEqual({ note: 'bonus' });
		expect(() => parsePaycheckPatch(form({ amount: 'lots' }))).toThrow('Enter the pay amount');
		// A cleared next payday is refused, not stored as "none" (amendment A7).
		expect(() => parsePaycheckPatch(form({ date: '2030-01-03', nextDate: ' ' }))).toThrow(
			'Pick your next payday'
		);
	});

	it('parses lines and line edits', () => {
		expect(parseLineForm(form({ kind: 'savings', amount: '100', toAccountId: 's1' }))).toEqual({
			kind: 'savings',
			amountMinor: 10000,
			label: null,
			fromAccountId: null,
			toAccountId: 's1',
			categoryId: null,
			billId: null,
			dueDate: null
		});
		// A bill line without an amount takes the bill's.
		expect(
			parseLineForm(form({ kind: 'bill', billId: 'b1', dueDate: '2030-01-09' })).amountMinor
		).toBeUndefined();
		expect(() => parseLineForm(form({ kind: 'spending' }))).toThrow('Enter an amount');
		// A minus sign is refused, not dropped (it used to save "-5" as $5.00).
		expect(() => parseLineForm(form({ kind: 'spending', label: 'x', amount: '-5' }))).toThrow(
			'Enter an amount'
		);
		expect(() => parseLinePatch(form({ amount: '-5' }))).toThrow('Enter an amount');
		expect(parseLinePatch(form({ amount: '0' }))).toEqual({ amountMinor: 0 });
		expect(parseLinePatch(form({ amount: '12.5' }))).toEqual({ amountMinor: 1250 });
		expect(parseLinePatch(form({ label: 'Food', categoryId: '' }))).toEqual({
			label: 'Food',
			categoryId: null
		});
		expect(parseLinePatch(form({ amount: '100', dueDate: '2030-01-07' }))).toEqual({
			amountMinor: 10000,
			dueDate: '2030-01-07'
		});
		expect(parseLinePatch(form({ dueDate: '' }))).toEqual({ dueDate: null });
		expect(
			parseLineForm(form({ kind: 'spending', label: 'Gift', amount: '100', dueDate: '2030-01-07' }))
				.dueDate
		).toBe('2030-01-07');
	});

	it('parses the pay schedule', () => {
		expect(
			parsePayScheduleForm(
				form({
					frequency: 'semimonthly',
					amount: '1500',
					anchorDate: '2030-01-15',
					semiDay1: '15',
					semiDay2: '30',
					depositAccountId: 'a1'
				})
			)
		).toEqual({
			frequency: 'semimonthly',
			amountMinor: 150000,
			anchorDate: '2030-01-15',
			semiDay1: 15,
			semiDay2: 30,
			depositAccountId: 'a1',
			incomeCategoryId: null
		});
	});

	it('parses onboarding with JSON rows', () => {
		const input = parseOnboardingForm(
			form({
				checkingName: 'Main checking',
				checkingBalance: '1,000',
				savings: JSON.stringify([
					{ name: 'Emergency', balance: '250' },
					{ name: '', balance: '5' }
				]),
				debts: JSON.stringify([
					{ name: 'Visa', type: 'credit', owed: '300' },
					{ name: 'Car', type: 'loan', owed: '-50' }
				]),
				bills: JSON.stringify([
					{ name: ' Gym membership ', amount: '100', nextDate: '2030-01-07' },
					{ name: '  ', amount: '', nextDate: '' },
					{ name: 'Phone', amount: '$40.50', nextDate: '' }
				]),
				frequency: 'biweekly',
				amount: '2000',
				anchorDate: '2030-01-03'
			})
		);
		expect(input).toEqual({
			checking: { name: 'Main checking', balanceMinor: 100000 },
			savings: [{ name: 'Emergency', balanceMinor: 25000 }],
			debts: [
				{ name: 'Visa', type: 'credit', owedMinor: 30000 },
				{ name: 'Car', type: 'loan', owedMinor: 5000 }
			],
			pay: {
				frequency: 'biweekly',
				amountMinor: 200000,
				anchorDate: '2030-01-03',
				semiDay1: null,
				semiDay2: null
			},
			// The empty row is skipped; a missing date is left for completeOnboarding to refuse.
			bills: [
				{ name: 'Gym membership', amountMinor: 10000, nextDate: '2030-01-07' },
				{ name: 'Phone', amountMinor: 4050, nextDate: '' }
			]
		});
		const minimal = parseOnboardingForm(
			form({ frequency: 'weekly', amount: '1', anchorDate: 'x' })
		);
		expect(minimal.checking).toEqual({ name: 'Checking', balanceMinor: 0 });
		expect(minimal.savings).toEqual([]);
		expect(minimal.bills).toEqual([]);
		for (const amount of ['', 'abc']) {
			expect(() =>
				parseOnboardingForm(
					form({
						frequency: 'weekly',
						amount: '1',
						anchorDate: '2030-01-03',
						bills: JSON.stringify([{ name: 'Gym', amount, nextDate: '2030-01-07' }])
					})
				)
			).toThrow('Enter an amount for Gym');
		}
		// A row with an amount or a date but no name (spaces only) is refused, not dropped.
		for (const row of [
			{ name: '   ', amount: '40', nextDate: '' },
			{ name: '', amount: '', nextDate: '2030-01-09' }
		]) {
			expect(() =>
				parseOnboardingForm(
					form({
						frequency: 'weekly',
						amount: '1',
						anchorDate: '2030-01-03',
						bills: JSON.stringify([row])
					})
				)
			).toThrow('Give the bill a name');
		}
		expect(() =>
			parseOnboardingForm(form({ savings: '{nope', amount: '1', frequency: 'weekly' }))
		).toThrow('Invalid form data');
		// A row that is not an object is refused as bad form data, not left to crash on `r.name`.
		for (const k of ['bills', 'savings', 'debts']) {
			for (const rows of ['[null]', '[1]', '["Gym"]', '[[]]']) {
				expect(() =>
					parseOnboardingForm(form({ [k]: rows, amount: '1', frequency: 'weekly' }))
				).toThrow('Invalid form data');
			}
		}
		expect(() =>
			parseOnboardingForm(form({ checkingBalance: 'abc', amount: '1', frequency: 'weekly' }))
		).toThrow('valid balance');
	});
});
