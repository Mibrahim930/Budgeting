import { getDb } from '$lib/server/db/client';
import { requireUserId } from '$lib/server/page-helpers';
import { listPaychecks } from '$lib/server/repo/paychecks';
import type { PageServerLoad } from './$types';

/** Every plan, newest first. */
const ALL_PLANS = 100_000;

export const load: PageServerLoad = ({ locals }) => {
	const userId = requireUserId(locals);
	return { paychecks: listPaychecks(getDb(), userId, { limit: ALL_PLANS }) };
};
