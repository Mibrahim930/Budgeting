import { describe, expect, it } from 'vitest';
import { activeHref } from './nav';

const phone = [
	'/',
	'/bills',
	'/calendar',
	'/paychecks',
	'/accounts',
	'/settings/pay',
	'/settings',
	'/admin/invites',
	'/transactions',
	'/import',
	'/rules',
	'/reports',
	'/categories'
].map((href) => ({ href }));
const desktop = [
	'/',
	'/bills',
	'/calendar',
	'/accounts',
	'/settings',
	'/admin/invites',
	'/transactions',
	'/import',
	'/rules',
	'/reports',
	'/categories'
].map((href) => ({ href }));

describe('activeHref', () => {
	it.each([
		['/', '/', '/'],
		['/paychecks/abc', '/', '/'],
		['/paychecks', '/paychecks', '/'],
		['/bills', '/bills', '/bills'],
		['/bills/abc', '/bills', '/bills'],
		['/calendar', '/calendar', '/calendar'],
		['/accounts/abc', '/accounts', '/accounts'],
		['/settings', '/settings', '/settings'],
		['/settings/pay', '/settings/pay', '/settings'],
		['/settings/bank', '/settings', '/settings'],
		['/settings/bank/abc', '/settings', '/settings'],
		['/admin/invites', '/admin/invites', '/admin/invites'],
		['/reports', '/reports', '/reports'],
		['/categories', '/categories', '/categories'],
		['/welcome', null, null]
	])('%s lights %s on a phone and %s on a desktop', (path, onPhone, onDesktop) => {
		expect(activeHref(phone, path)).toBe(onPhone);
		expect(activeHref(desktop, path)).toBe(onDesktop);
	});

	it('does not treat a shared prefix as a parent page', () => {
		expect(activeHref([{ href: '/rules' }, { href: '/' }], '/rulesets')).toBeNull();
	});
});
