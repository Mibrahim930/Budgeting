import { afterAll, beforeAll, vi } from 'vitest';
import { createAuth } from '../auth';
import { openDb, type Db } from '../db/client';
import { registerUser } from '../signup';

/** Fresh in-memory database + auth instance for a test. */
export function setupTest() {
	process.env.BETTER_AUTH_SECRET ??= 'test-secret-test-secret-test-secret-123';
	process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
	const db = openDb(':memory:');
	const auth = createAuth(db, { withSvelteKitCookies: false });
	return { db, auth };
}

let n = 0;

/** Register a user (the first becomes admin; later ones get an auto-created invite). */
export async function makeUser(db: Db, auth: ReturnType<typeof createAuth>, inviteCode?: string) {
	n += 1;
	return registerUser(
		db,
		auth,
		{
			name: `User ${n}`,
			email: `user${n}@example.test`,
			password: 'correct-horse-battery',
			inviteCode
		},
		new Headers()
	);
}

/**
 * Freeze the clock for every test in the calling file, so code that defaults to `today()` (bill
 * sync's ended-plan rule, confirm dates, "this year" in sentences) sees the same day whatever the
 * real date is. Noon UTC keeps `today()` on `date` in any time zone within 11 hours of UTC. Call it
 * at the top level of a test file, before its own hooks.
 */
export function pinToday(date = '2029-12-01') {
	beforeAll(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(`${date}T12:00:00Z`));
	});
	afterAll(() => {
		vi.useRealTimers();
	});
}
