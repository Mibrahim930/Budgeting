import { eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import { createAuth } from '$lib/server/auth';
import { getDb } from '$lib/server/db/client';
import { paySchedule } from '$lib/server/db/schema';
import { createAccount } from '$lib/server/repo/accounts';
import { createBill } from '$lib/server/repo/bills';
import { homeSheet } from '$lib/server/repo/home';
import { upsertPaySchedule } from '$lib/server/repo/pay-schedule';
import { createPaycheck, getPaycheck } from '$lib/server/repo/paychecks';
import { makeUser, pinToday } from '$lib/server/testing/setup';
import { actions, load } from './+page.server';
import type { RequestEvent } from './$types';

// Thu Dec 3 2026: the person set up Saturday paydays by mistake and planned Sat Dec 5.
pinToday('2026-12-03');

let userId: string;
let checking: string;

beforeAll(async () => {
	process.env.DATABASE_PATH = ':memory:';
	process.env.BETTER_AUTH_SECRET ??= 'test-secret-test-secret-test-secret-123';
	const db = getDb();
	userId = await makeUser(db, createAuth(db, { withSvelteKitCookies: false }));
	checking = createAccount(db, userId, { name: 'Checking', type: 'checking' });
});

function event(fields: Record<string, string>): RequestEvent {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.append(k, v);
	return {
		locals: { user: { id: userId } },
		request: new Request('http://test/settings/pay', { method: 'POST', body })
	} as unknown as RequestEvent;
}

const loaded = () =>
	load({ locals: { user: { id: userId } } } as unknown as Parameters<typeof load>[0]) as {
		moves: { id: string; date: string; windowEnd: string; newDate: string; newNextDate: string }[];
		anchorDate: string;
	};

it('offers to move a plan a schedule change left out of step, and moves it', async () => {
	const db = getDb();
	upsertPaySchedule(db, userId, {
		frequency: 'weekly',
		amountMinor: 100000,
		anchorDate: '2026-12-05',
		depositAccountId: checking
	});
	const gym = createBill(db, userId, {
		name: 'Gym',
		amountMinor: 10000,
		frequency: 'monthly',
		dayOfMonth: 7,
		startDate: '2026-12-07',
		accountId: checking
	});
	const plan = createPaycheck(
		db,
		userId,
		{ date: '2026-12-05', nextDate: '2026-12-12', amountMinor: 100000, accountId: checking },
		{ billOccurrences: [{ billId: gym, dueDate: '2026-12-07' }] }
	);
	expect(loaded().moves).toEqual([]);

	// Paid on Fridays after all.
	expect(
		await actions.save(
			event({ frequency: 'weekly', amount: '1000', anchorDate: '2026-12-04', depositAccountId: '' })
		)
	).toEqual({ saved: true });
	const [move] = loaded().moves;
	expect(move).toEqual({
		id: plan,
		date: '2026-12-05',
		windowEnd: '2026-12-12',
		newDate: '2026-12-04',
		newNextDate: '2026-12-11'
	});

	expect(
		await actions.movePlan(
			event({ paycheckId: plan, date: move.newDate, nextDate: move.newNextDate })
		)
	).toEqual({ planMoved: { date: '2026-12-04', nextDate: '2026-12-11' } });
	expect(getPaycheck(db, userId, plan)).toMatchObject({
		date: '2026-12-04',
		windowEnd: '2026-12-11',
		lines: [expect.objectContaining({ label: 'Gym', dueDate: '2026-12-07' })]
	});
	expect(loaded().moves).toEqual([]);
	// Home leads with the moved plan, and the Dec 11 payday is offered next.
	const home = homeSheet(db, userId, '2026-12-03');
	expect(home).toMatchObject({
		lead: { kind: 'plan', paycheck: { id: plan } },
		others: [expect.objectContaining({ kind: 'draft', date: '2026-12-11' })]
	});
});

it('starts a twice-a-month date that is not one of the two days on the next payday', async () => {
	const db = getDb();
	// Saved before the date had to be one of the two days.
	db.update(paySchedule)
		.set({ frequency: 'semimonthly', semiDay1: 1, semiDay2: 15, anchorDate: '2026-11-20' })
		.where(eq(paySchedule.userId, userId))
		.run();
	const { anchorDate } = loaded();
	expect(anchorDate).toBe('2026-12-15');
	// Only the take-home pay changed: the form saves.
	const form = { frequency: 'semimonthly', anchorDate, semiDay1: '1', semiDay2: '15' };
	expect(await actions.save(event({ ...form, amount: '1100', depositAccountId: '' }))).toEqual({
		saved: true
	});
	// A date the person types still has to be one of the two days; a saved one that is stays.
	expect(
		await actions.save(
			event({ ...form, anchorDate: '2026-12-20', amount: '1100', depositAccountId: '' })
		)
	).toMatchObject({ status: 400, data: { error: expect.stringContaining('must be 20') } });
	expect(loaded().anchorDate).toBe('2026-12-15');
});
