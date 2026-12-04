import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

// Created (but not yet onboarded) by auth.test.ts, which runs first.
const friend = { email: 'friend@example.test', password: 'friend-password-123' };

test('a new user is onboarded and lands on the home page', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Email').fill(friend.email);
	await page.getByLabel('Password').fill(friend.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page).toHaveURL(/\/welcome$/);

	// 1. Your pay.
	await page.getByLabel('When is your next payday?').fill('2030-01-03');
	await page.getByLabel('How much do you get paid?').fill('2000');
	// Twice a month: the two days start from the payday typed, so it is one of them.
	await page.getByRole('radio', { name: 'Twice a month' }).check();
	await expect(page.getByLabel('First payday of the month')).toHaveValue('3');
	await expect(page.getByLabel('Second payday of the month')).toHaveValue('15');
	await page.getByRole('radio', { name: 'Every 2 weeks' }).check();

	// 2. What comes out regularly? A suggestion adds a row with its name. The Phone bill is due
	// after every window later specs use.
	await page.getByRole('button', { name: 'Phone', exact: true }).click();
	await expect(page.getByLabel('Bill name')).toHaveValue('Phone');
	await page.getByLabel('Bill amount').fill('40');
	await page.getByLabel('Next charge date').fill('2031-06-15');
	// On a 320px phone the date gets a line of its own, so the whole date shows.
	const wide = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 568 });
	expect((await page.getByLabel('Next charge date').boundingBox())!.width).toBeGreaterThan(200);
	await page.setViewportSize(wide);

	// A row with an amount but no name is not skipped in silence: the browser asks for the name.
	await page.getByRole('button', { name: '+ Add another' }).click();
	const nameless = page.getByLabel('Bill name').nth(1);
	await expect(nameless).toBeFocused();
	await page.getByLabel('Bill amount').nth(1).fill('15.49');
	await page.getByRole('button', { name: 'Finish setup' }).click();
	await expect(nameless).toBeFocused();
	expect(await nameless.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
	await expect(page).toHaveURL(/\/welcome$/);
	await page.getByRole('button', { name: 'Remove bill' }).click();
	await expect(page.getByLabel('Bill name')).toHaveCount(1);

	// Balances are optional, in a closed section.
	await page.getByText("Add what's in your accounts (optional)").click();
	await page.getByLabel('Checking account name').fill('Main checking');
	await page.getByLabel('Checking balance').fill('1000');

	await page.getByRole('button', { name: '+ Add savings account' }).click();
	await page.getByLabel('Savings account name').fill('Emergency');
	await page.getByLabel('Savings balance').fill('250');

	await page.getByRole('button', { name: '+ Add debt' }).click();
	await page.getByLabel('Debt name').fill('Visa');
	await page.getByLabel('Debt type').selectOption('credit');
	await page.getByLabel('Amount owed').fill('300');

	// A dropped connection keeps everything typed and says so next to the button.
	const finish = (url: URL) => url.pathname === '/welcome';
	await page.route(finish, (route) =>
		route.request().method() === 'POST' ? route.abort() : route.continue()
	);
	await page.getByRole('button', { name: 'Finish setup' }).click();
	await expect(page.getByRole('alert')).toHaveText(
		'Could not finish setup. Check your connection and try again.'
	);
	await expect(page.getByLabel('Bill name')).toHaveValue('Phone');
	await expect(page.getByLabel('Amount owed')).toHaveValue('300');
	await page.unroute(finish);

	await page.getByRole('button', { name: 'Finish setup' }).click();

	// Home is the draft for the payday just entered.
	await expect(page).toHaveURL(/\/$/);
	const home = page.getByTestId('home');
	await expect(home).toBeVisible();
	await expect(home.getByRole('button', { name: 'Plan this paycheck' })).toBeVisible();
	await expect(home.getByRole('heading', { name: 'Thu, Jan 3, 2030 paycheck' })).toBeVisible();
	await expect(home.getByText('Nothing is due before Thu, Jan 17, 2030.')).toBeVisible();
	// The pay schedule exists, so no set-up card.
	await expect(home.getByText('Set up your pay schedule')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Plan', exact: true })).toHaveAttribute(
		'aria-current',
		'page'
	);

	// Balances are no longer on home; they are on the accounts page.
	await page.goto('/accounts');
	const account = (name: string) => page.getByRole('listitem').filter({ hasText: name });
	await expect(account('Main checking')).toContainText('$1,000.00');
	await expect(account('Emergency')).toContainText('$250.00');
	await expect(account('Visa')).toContainText('-$300.00');

	await page.goto('/bills');
	await expect(
		page
			.getByRole('list', { name: 'Active bills' })
			.getByRole('listitem')
			.filter({ hasText: 'Phone' })
	).toContainText('$40.00');
});

test('the wizard is shown only once', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Email').fill(friend.email);
	await page.getByLabel('Password').fill(friend.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/welcome');
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/settings/pay');
	await expect(page.getByLabel('Pay frequency')).toHaveValue('biweekly');
	await expect(page.getByLabel('Take-home pay')).toHaveValue('2000.00');
	await expect(page.getByLabel('Next payday')).toHaveValue('2030-01-03');
	await expect(page.getByLabel('Paid into')).toHaveValue(/.+/);
});
