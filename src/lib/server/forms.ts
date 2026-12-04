import { parseItemAmount, parseMoney } from '$lib/money';
import { dateParts, isDate } from '$lib/month';
import type { BillFrequency, LineKind, PayFrequency } from './db/schema';
import type { OnboardingInput } from './onboarding';
import type { BillInput } from './repo/bills';
import type { PayScheduleInput } from './repo/pay-schedule';
import type { BillPick, LineInput, LinePatch, PaycheckInput } from './repo/paychecks';
import { ValidationError, type TxnInput } from './repo/transactions';

const str = (f: FormData, k: string) => {
	const v = f.get(k);
	return typeof v === 'string' ? v.trim() : '';
};

/**
 * Parse the transaction form (see TransactionForm.svelte). Amounts are entered as positive numbers
 * with a separate direction ('out' | 'in'); split amounts follow the parent's direction.
 * The category select also carries transfers as `transfer:<accountId>`.
 */
export function parseTxnForm(f: FormData): TxnInput {
	const sign = str(f, 'direction') === 'in' ? 1 : -1;
	const amount = parseMoney(str(f, 'amount'));
	if (amount === null) throw new ValidationError('Enter an amount');
	const target = str(f, 'category');
	const input: TxnInput = {
		accountId: str(f, 'accountId'),
		date: str(f, 'date'),
		amountMinor: sign * Math.abs(amount),
		payeeName: str(f, 'payee') || null,
		memo: str(f, 'memo') || null,
		cleared: f.get('cleared') === 'on'
	};

	if (target.startsWith('transfer:')) {
		input.transferAccountId = target.slice('transfer:'.length);
		input.categoryId = str(f, 'transferCategory') || null;
	} else if (target === 'split') {
		let raw: { amount: string; categoryId: string; memo?: string }[];
		try {
			raw = JSON.parse(str(f, 'splits') || '[]');
		} catch {
			throw new ValidationError('Invalid split data');
		}
		input.splits = raw.map((s) => {
			const a = parseMoney(s.amount);
			if (a === null) throw new ValidationError('Enter an amount for every split');
			return { amountMinor: sign * a, categoryId: s.categoryId || null, memo: s.memo || null };
		});
	} else {
		input.categoryId = target || null;
	}
	return input;
}

/** An optional whole number field; empty gives null. */
const int = (f: FormData, k: string, label: string) => {
	const s = str(f, k);
	if (!s) return null;
	const n = Number(s);
	if (!Number.isInteger(n)) throw new ValidationError(`${label} must be a whole number`);
	return n;
};

/** A required amount, entered positive (a stray minus sign is ignored). */
const amount = (raw: string, message = 'Enter an amount') => {
	const a = parseMoney(raw);
	if (a === null) throw new ValidationError(message);
	return Math.abs(a);
};

/** An amount for a plan item: zero or more, and a minus sign is refused rather than dropped. */
const itemAmount = (raw: string) => {
	const a = parseItemAmount(raw);
	if (a === null) throw new ValidationError('Enter an amount');
	return a;
};

/** Parse the bill form (see BillForm.svelte). */
export function parseBillForm(f: FormData): BillInput {
	return {
		name: str(f, 'name'),
		amountMinor: amount(str(f, 'amount')),
		frequency: str(f, 'frequency') as BillFrequency,
		dayOfMonth: int(f, 'dayOfMonth', 'Day of month'),
		monthOfYear: int(f, 'monthOfYear', 'Month'),
		intervalWeeks: int(f, 'intervalWeeks', 'Weeks'),
		startDate: str(f, 'startDate'),
		endedAt: str(f, 'endedAt') || null,
		accountId: str(f, 'accountId'),
		categoryId: str(f, 'categoryId') || null,
		payToAccountId: str(f, 'payToAccountId') || null
	};
}

/** The "Repeats" choices of the quick bill form (spec 4.5). */
export const QUICK_REPEATS = ['monthly', 'weekly', 'biweekly', 'yearly', 'once'] as const;
export type QuickRepeat = (typeof QUICK_REPEATS)[number];

/**
 * Parse the quick bill form (QuickBillForm.svelte): a name, an amount, the next charge and how it
 * repeats; the schedule follows from the next charge (monthly on its day, weekly or every 2 weeks
 * from it, yearly on its month and day, or once on it). `accountId` may be '' (the caller fills in
 * the default account).
 */
export function parseQuickBillForm(f: FormData): BillInput {
	const startDate = str(f, 'startDate');
	if (!isDate(startDate)) throw new ValidationError('Pick the next charge date');
	const repeat = (str(f, 'repeat') || 'monthly') as QuickRepeat;
	if (!QUICK_REPEATS.includes(repeat)) throw new ValidationError('Choose how often');
	const { m, d } = dateParts(startDate);
	const schedule: Pick<BillInput, 'frequency' | 'dayOfMonth' | 'monthOfYear' | 'intervalWeeks'> =
		repeat === 'monthly'
			? { frequency: 'monthly', dayOfMonth: d }
			: repeat === 'weekly' || repeat === 'biweekly'
				? { frequency: 'every_n_weeks', intervalWeeks: repeat === 'weekly' ? 1 : 2 }
				: repeat === 'yearly'
					? { frequency: 'yearly', monthOfYear: m, dayOfMonth: d }
					: { frequency: 'once' };
	const endedAt = repeat === 'once' ? null : str(f, 'endedAt') || null;
	// Said in the quick form's own words ("Next charge", "Stops after"); billValues checks the rest.
	if (endedAt && isDate(endedAt) && endedAt < startDate) {
		throw new ValidationError("Stops after can't be before the next charge");
	}
	return {
		name: str(f, 'name'),
		amountMinor: amount(str(f, 'amount')),
		dayOfMonth: null,
		monthOfYear: null,
		intervalWeeks: null,
		...schedule,
		startDate,
		endedAt,
		accountId: str(f, 'accountId'),
		categoryId: str(f, 'categoryId') || null,
		payToAccountId: str(f, 'payToAccountId') || null
	};
}

/**
 * Parse the new/edit paycheck form. An empty next payday leaves it to the default (or unchanged).
 * Bills to include arrive as checkbox values `billId|dueDate` named `bills`.
 */
export function parsePaycheckForm(f: FormData): {
	input: PaycheckInput;
	billOccurrences: BillPick[];
} {
	const billOccurrences = f
		.getAll('bills')
		.filter((v): v is string => typeof v === 'string' && v.includes('|'))
		.map((v) => {
			const [billId, dueDate] = v.split('|');
			return { billId, dueDate };
		});
	return {
		input: {
			date: str(f, 'date'),
			amountMinor: amount(str(f, 'amount'), 'Enter the pay amount'),
			accountId: str(f, 'accountId'),
			incomeCategoryId: str(f, 'incomeCategoryId') || null,
			nextDate: str(f, 'nextDate') || undefined,
			note: str(f, 'note') || null
		},
		billOccurrences
	};
}

/**
 * Parse an edit to a saved plan (the pinned amount, or "Edit dates or note"): only the fields
 * present among `date`, `amount`, `nextDate` and `note` change. A next payday that is present but
 * empty is refused rather than stored as "none" (which would silently widen the plan to 14 days).
 */
export function parsePaycheckPatch(f: FormData): Partial<PaycheckInput> {
	const patch: Partial<PaycheckInput> = {};
	if (f.has('date')) patch.date = str(f, 'date');
	if (f.has('amount')) patch.amountMinor = amount(str(f, 'amount'), 'Enter the pay amount');
	if (f.has('nextDate')) {
		patch.nextDate = str(f, 'nextDate');
		if (!patch.nextDate) throw new ValidationError('Pick your next payday');
	}
	if (f.has('note')) patch.note = str(f, 'note') || null;
	return patch;
}

/** Parse the "Add to plan" form. Bill lines may leave the amount empty to use the bill's. */
export function parseLineForm(f: FormData): LineInput {
	const kind = str(f, 'kind') as LineKind;
	const raw = str(f, 'amount');
	return {
		kind,
		amountMinor: kind === 'bill' && !raw ? undefined : itemAmount(raw),
		label: str(f, 'label') || null,
		fromAccountId: str(f, 'fromAccountId') || null,
		toAccountId: str(f, 'toAccountId') || null,
		categoryId: str(f, 'categoryId') || null,
		billId: str(f, 'billId') || null,
		dueDate: str(f, 'dueDate') || null
	};
}

/** Parse an edit to a planned line: only the fields present in the form change. */
export function parseLinePatch(f: FormData): LinePatch {
	const patch: LinePatch = {};
	if (f.has('amount')) patch.amountMinor = itemAmount(str(f, 'amount'));
	if (f.has('label')) patch.label = str(f, 'label') || null;
	for (const k of ['fromAccountId', 'toAccountId', 'categoryId', 'dueDate'] as const) {
		if (f.has(k)) patch[k] = str(f, k) || null;
	}
	return patch;
}

/** Parse the pay schedule form (settings and onboarding share the field names). */
export function parsePayScheduleForm(f: FormData): PayScheduleInput {
	return {
		frequency: str(f, 'frequency') as PayFrequency,
		amountMinor: amount(str(f, 'amount'), 'Enter your take-home pay'),
		anchorDate: str(f, 'anchorDate'),
		semiDay1: int(f, 'semiDay1', 'Payday'),
		semiDay2: int(f, 'semiDay2', 'Payday'),
		depositAccountId: str(f, 'depositAccountId') || null,
		incomeCategoryId: str(f, 'incomeCategoryId') || null
	};
}

function jsonRows(f: FormData, k: string): Record<string, string>[] {
	try {
		const rows = JSON.parse(str(f, k) || '[]');
		// Each row must be a plain object; `[null]` or `[1]` would otherwise fail on `r.name`.
		const isRow = (r: unknown) => !!r && typeof r === 'object' && !Array.isArray(r);
		if (!Array.isArray(rows) || !rows.every(isRow)) throw new Error();
		return rows;
	} catch {
		throw new ValidationError('Invalid form data');
	}
}

/** A starting balance; empty means zero. */
const balance = (raw: string | undefined) => {
	if (!raw?.trim()) return 0;
	const a = parseMoney(raw);
	if (a === null) throw new ValidationError('Enter a valid balance');
	return a;
};

/**
 * Parse the onboarding wizard. Savings, debts and bills arrive as hidden JSON rows
 * (`[{ name, balance }]`, `[{ name, type, owed }]` and `[{ name, amount, nextDate }]`); rows
 * without a name are skipped. The accounts section may be left closed: the checking account is
 * then "Checking" at $0.
 */
export function parseOnboardingForm(f: FormData): OnboardingInput {
	const pay = parsePayScheduleForm(f);
	return {
		checking: {
			name: str(f, 'checkingName') || 'Checking',
			balanceMinor: balance(str(f, 'checkingBalance'))
		},
		savings: jsonRows(f, 'savings')
			.filter((r) => String(r.name ?? '').trim())
			.map((r) => ({ name: String(r.name), balanceMinor: balance(String(r.balance ?? '')) })),
		debts: jsonRows(f, 'debts')
			.filter((r) => String(r.name ?? '').trim())
			.map((r) => ({
				name: String(r.name),
				type: (r.type === 'loan' ? 'loan' : 'credit') as 'credit' | 'loan',
				owedMinor: Math.abs(balance(String(r.owed ?? '')))
			})),
		pay: {
			frequency: pay.frequency,
			amountMinor: pay.amountMinor,
			anchorDate: pay.anchorDate,
			semiDay1: pay.semiDay1,
			semiDay2: pay.semiDay2
		},
		bills: jsonRows(f, 'bills')
			.filter((r) => {
				if (String(r.name ?? '').trim()) return true;
				// A row with nothing in it is skipped; one with an amount or a date needs its name.
				if (String(r.amount ?? '').trim() || String(r.nextDate ?? '').trim()) {
					throw new ValidationError('Give the bill a name');
				}
				return false;
			})
			.map((r) => {
				const name = String(r.name).trim();
				const amountMinor = parseMoney(String(r.amount ?? ''));
				if (amountMinor === null) throw new ValidationError(`Enter an amount for ${name}`);
				return { name, amountMinor, nextDate: String(r.nextDate ?? '').trim() };
			})
	};
}
