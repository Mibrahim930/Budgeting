import { dateParts, dayDiff, isDate, makeDate } from '$lib/month';
import { ordinal } from '$lib/planner/describe';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { PAY_FREQUENCIES, paySchedule, type PayFrequency } from '../db/schema';
import { newId } from '../id';
import { getAccount } from './accounts';
import { listCategories } from './categories';
import { assertCategory, ValidationError } from './transactions';

export type PayScheduleRow = typeof paySchedule.$inferSelect;

export interface PayScheduleInput {
	frequency: PayFrequency;
	/** Typical net pay, positive cents. */
	amountMinor: number;
	/** A known payday. */
	anchorDate: string;
	semiDay1?: number | null;
	semiDay2?: number | null;
	depositAccountId?: string | null;
	incomeCategoryId?: string | null;
}

export function getPaySchedule(db: Db, userId: string): PayScheduleRow | undefined {
	return db.select().from(paySchedule).where(eq(paySchedule.userId, userId)).get();
}

const isDay = (n: number | null | undefined): n is number =>
	Number.isInteger(n) && n! >= 1 && n! <= 31;

/** Checks the schedule fields that don't need the database (shared with onboarding). */
export function validatePayRhythm(input: PayScheduleInput) {
	if (!PAY_FREQUENCIES.includes(input.frequency)) {
		throw new ValidationError('Choose a pay frequency');
	}
	if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
		throw new ValidationError('Take-home pay must be more than zero');
	}
	if (!isDate(input.anchorDate)) throw new ValidationError('Payday must be YYYY-MM-DD');
	if (input.frequency === 'semimonthly') {
		if (!isDay(input.semiDay1) || !isDay(input.semiDay2)) {
			throw new ValidationError('Paydays must be days 1 to 31');
		}
		if (input.semiDay1 === input.semiDay2) {
			throw new ValidationError('The two paydays must be different days');
		}
		// The payday typed must be one of the two, or the schedule would start on another day.
		const { y, m, d } = dateParts(input.anchorDate);
		if (
			![input.semiDay1, input.semiDay2].some((day) => makeDate(y, m, day!) === input.anchorDate)
		) {
			throw new ValidationError(
				`Your payday is on the ${ordinal(d)}, so one of the two days must be ${d}.`
			);
		}
	}
}

type Rhythm = Pick<PayScheduleRow, 'frequency' | 'anchorDate' | 'semiDay1' | 'semiDay2'>;

/** Whether two schedules give the same paydays (the date typed may be a different one of them). */
function samePaydays(a: Rhythm, b: Rhythm): boolean {
	if (a.frequency !== b.frequency) return false;
	switch (a.frequency) {
		case 'weekly':
		case 'biweekly':
			return dayDiff(a.anchorDate, b.anchorDate) % (a.frequency === 'weekly' ? 7 : 14) === 0;
		case 'monthly':
			return dateParts(a.anchorDate).d === dateParts(b.anchorDate).d;
		case 'semimonthly':
			return (
				Math.min(a.semiDay1, a.semiDay2) === Math.min(b.semiDay1, b.semiDay2) &&
				Math.max(a.semiDay1, a.semiDay2) === Math.max(b.semiDay1, b.semiDay2)
			);
	}
}

/** Create or replace the user's pay schedule. Returns its id. */
export function upsertPaySchedule(db: Db, userId: string, input: PayScheduleInput): string {
	validatePayRhythm(input);
	if (input.depositAccountId && !getAccount(db, userId, input.depositAccountId)) {
		throw new ValidationError('Unknown account');
	}
	assertCategory(db, userId, input.incomeCategoryId);
	const semi = input.frequency === 'semimonthly';
	const values = {
		frequency: input.frequency,
		amountMinor: input.amountMinor,
		anchorDate: input.anchorDate,
		semiDay1: semi ? input.semiDay1! : 1,
		semiDay2: semi ? input.semiDay2! : 15,
		depositAccountId: input.depositAccountId ?? null,
		incomeCategoryId: input.incomeCategoryId ?? null
	};
	const existing = getPaySchedule(db, userId);
	if (existing) {
		// `updatedAt` is when the paydays last changed (plansOffSchedule reads it), on the database's
		// clock like each plan's `createdAt`; a save that keeps the same paydays leaves it alone.
		const updatedAt = samePaydays(existing, values)
			? existing.updatedAt
			: sql`(unixepoch('subsec') * 1000)`;
		db.update(paySchedule)
			.set({ ...values, updatedAt })
			.where(eq(paySchedule.id, existing.id))
			.run();
		return existing.id;
	}
	const id = newId();
	db.insert(paySchedule)
		.values({ id, userId, ...values })
		.run();
	return id;
}

/** The seeded "Paycheck" income category, else any income category. */
export function defaultIncomeCategoryId(db: Db, userId: string): string | null {
	const income = listCategories(db, userId).filter((c) => c.isIncome);
	return (income.find((c) => c.name === 'Paycheck') ?? income[0])?.id ?? null;
}
