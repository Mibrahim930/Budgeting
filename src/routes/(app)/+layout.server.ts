import { getDb } from '$lib/server/db/client';
import { needsOnboarding } from '$lib/server/onboarding';
import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';

/**
 * The main tabs wait for setup: they need a pay schedule to say anything. Every other page stays
 * open on purpose (settings with sign-out, accounts, invites), so an admin can invite people and
 * add accounts before setting up their own pay.
 */
const waitsForSetup = (path: string) =>
	path === '/' || path === '/bills' || path === '/calendar' || path.startsWith('/paychecks');

export const load: LayoutServerLoad = ({ locals, url }) => {
	if (!locals.user) redirect(303, '/login');
	const { id, name, email, role } = locals.user;
	if (waitsForSetup(url.pathname) && needsOnboarding(getDb(), id)) redirect(303, '/welcome');
	return { user: { id, name, email, role } };
};
