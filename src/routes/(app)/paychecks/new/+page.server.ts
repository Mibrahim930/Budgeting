import { isDate, today } from '$lib/month';
import { getDb } from '$lib/server/db/client';
import { requireUserId } from '$lib/server/page-helpers';
import { suggestNextPaycheck } from '$lib/server/repo/paychecks';
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/**
 * The old "New paycheck" form is gone: a paycheck is planned from its preview on home. Old links
 * (`?date=`, `?next=` or `?nextDate=`) land on that preview.
 */
export const load: PageServerLoad = ({ locals, url }) => {
	const userId = requireUserId(locals);
	const q = (k: string) => url.searchParams.get(k)?.trim() || '';
	const date = isDate(q('date')) ? q('date') : suggestNextPaycheck(getDb(), userId, today()).date;
	const next = [q('next'), q('nextDate')].find((d) => isDate(d));
	const params = new URLSearchParams({ plan: date, ...(next ? { next } : {}) });
	redirect(303, `/?${params}`);
};
