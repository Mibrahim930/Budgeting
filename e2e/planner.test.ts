import { expect, test, type Page } from '@playwright/test';
import { admin, loginAsAdmin } from './helpers';

test.describe.configure({ mode: 'serial' });

// Onboarded by onboarding.test.ts (Main checking $1,000, Emergency $250, Visa owes $300,
// paid every 2 weeks from 2030-01-03), which runs before this file.
const friend = { email: 'friend@example.test', password: 'friend-password-123' };

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Email').fill(friend.email);
	await page.getByLabel('Password').fill(friend.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page).toHaveURL(/\/$/);
}

const billRow = (page: Page, name: string) =>
	page.getByRole('list', { name: 'Active bills' }).getByRole('listitem').filter({ hasText: name });

// Part 1 (M4): bills
test('bills are added, listed with their next due date, and edited', async ({ page }) => {
	await signIn(page);
	await page.getByRole('link', { name: 'Bills', exact: true }).click();
	await expect(page).toHaveURL(/\/bills$/);
	await expect(page.getByRole('heading', { name: 'Bills' })).toBeVisible();
	await expect(page.getByText('suggested automatically')).toBeVisible();

	await page.getByRole('button', { name: 'Add bill' }).click();
	await page.getByLabel('Bill name').fill('Rent');
	await page.getByLabel('Amount').fill('1200');
	await page.getByLabel('How often').selectOption('monthly');
	await page.getByLabel('Day of month').fill('1');
	await page.getByLabel('Paid from').selectOption({ label: 'Main checking' });
	await page.getByRole('button', { name: 'Add bill' }).last().click();
	await expect(billRow(page, 'Rent')).toBeVisible();

	await page.getByRole('button', { name: 'Add bill' }).click();
	await page.getByLabel('Bill name').fill('Netflix');
	await page.getByLabel('Amount').fill('15.49');
	await page.getByLabel('How often').selectOption('monthly');
	await page.getByLabel('Day of month').fill('9');
	await page.getByLabel('Paid from').selectOption({ label: 'Main checking' });
	await page.getByLabel('Category').selectOption({ label: 'Subscriptions' });
	await expect(page.getByLabel('Pays off')).toHaveValue('');
	await page.getByRole('button', { name: 'Add bill' }).last().click();

	const rent = billRow(page, 'Rent');
	const netflix = billRow(page, 'Netflix');
	await expect(rent).toContainText('$1,200.00');
	await expect(rent).toContainText('Monthly on the 1st');
	await expect(rent).toContainText('Paid from Main checking');
	await expect(rent).toContainText(/Next due \w{3}, \w{3} 1\b/);
	await expect(netflix).toContainText('$15.49');
	await expect(netflix).toContainText('Monthly on the 9th');
	await expect(netflix).toContainText('Subscriptions');
	await expect(netflix).toContainText(/Next due \w{3}, \w{3} 9\b/);

	await netflix.getByRole('link').click();
	await expect(page).toHaveURL(/\/bills\/[^/]+$/);
	await expect(page.getByRole('heading', { name: 'Netflix' })).toBeVisible();
	await expect(page.getByLabel('Amount')).toHaveValue('15.49');
	await expect(page.getByLabel('Category').locator('option:checked')).toHaveText('Subscriptions');
	await page.getByLabel('Amount').fill('15.99');
	await page.getByRole('button', { name: 'Save bill' }).click();
	await expect(page.getByText('Bill saved')).toBeVisible();

	await page.getByRole('link', { name: '← Bills' }).click();
	await expect(page).toHaveURL(/\/bills$/);
	await expect(billRow(page, 'Netflix')).toContainText('$15.99');
	await expect(billRow(page, 'Rent')).toContainText('$1,200.00');

	// Cancelling a delete keeps the bill, from the list and from its page.
	page.on('dialog', (d) => d.dismiss());
	await page.getByRole('button', { name: 'Delete Netflix' }).click();
	await page.reload();
	await expect(billRow(page, 'Netflix')).toBeVisible();

	// Back to the §2.3 price, which part 2's dollar figures rely on.
	await billRow(page, 'Netflix').getByRole('link').click();
	await page.getByRole('button', { name: 'Delete bill' }).click();
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Netflix' })).toBeVisible();
	await page.getByLabel('Amount').fill('15.49');
	await page.getByRole('button', { name: 'Save bill' }).click();
	await expect(page.getByText('Bill saved')).toBeVisible();
	await page.getByRole('link', { name: '← Bills' }).click();
	await expect(billRow(page, 'Netflix')).toContainText('$15.49');
});

// Part 2 (M5): paycheck plan

// The friend's 2030-01-03 paycheck. M6's isolation test checks the admin gets a 404 for it.
let paycheckId = '';

const left = (page: Page) => page.getByTestId('left-to-allocate');
const picker = (page: Page) => page.getByRole('region', { name: 'Add to plan' });
const projectedAfter = (page: Page, account: string) =>
	page
		.getByRole('row')
		.filter({ hasText: account })
		.getByTestId(/^projected-/);
/** "After this plan" starts closed; open it to read the Now / After table. */
const openProjection = (page: Page) =>
	page.locator('summary').filter({ hasText: 'After this plan' }).click();
/** Checking things off is its own mode, reached only by its switch (it starts on Plan). */
const checkOff = (page: Page) => page.getByRole('button', { name: /^Check off \d+\/\d+$/ }).click();
const accountRow = (page: Page, account: string) =>
	page.getByRole('listitem').filter({ hasText: account });

async function expectBalances(page: Page, balances: Record<string, string>) {
	await page.goto('/accounts');
	for (const [name, amount] of Object.entries(balances)) {
		await expect(accountRow(page, name)).toContainText(amount);
	}
}

test('a paycheck is planned, allocated and ticked off', async ({ page }) => {
	await signIn(page);

	// The old "New paycheck" link lands on the preview of that payday; nothing is saved yet.
	await page.goto('/paychecks/new?date=2030-01-03&next=2030-01-17');
	await expect(page).toHaveURL(/\/\?plan=2030-01-03&next=2030-01-17$/);
	await page.getByLabel('Paycheck amount').fill('2000');
	const due = page.getByRole('list', { name: 'Bills due' }).getByRole('listitem');
	await expect(due.filter({ hasText: 'Netflix' })).toContainText('$15.49');
	await expect(due.filter({ hasText: 'Rent' })).toHaveCount(0);
	await expect(left(page)).toHaveText('$1,984.51');
	await page.getByRole('button', { name: 'Plan this paycheck' }).click();

	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByTestId('plan')).not.toHaveAttribute('data-paycheck-id', '');
	paycheckId = (await page.getByTestId('plan').getAttribute('data-paycheck-id'))!;
	await expect(left(page)).toHaveText('$1,984.51');
	// In Plan mode a planned bill is a row of the bills card with its own amount field.
	await expect(due.filter({ hasText: 'Netflix' })).toContainText('Wed, Jan 9');
	await expect(page.getByLabel('Amount for Netflix')).toHaveValue('15.49');
	// Rent (Jan 1) is due before this paycheck arrives and in no plan: still listed once planned.
	await expect(page.getByTestId('due-before-payday')).toContainText('Rent');

	// "Edit dates or note": moving the payday earlier (the next payday before the saved payday) works
	// in one save and says which bills moved.
	const edit = page.getByRole('group').filter({ hasText: 'Edit dates or note' });
	const payday = page.getByRole('textbox', { name: 'Payday', exact: true });
	const nextPayday = page.getByRole('textbox', { name: 'Next payday', exact: true });
	const saved = edit.getByRole('status');
	await page.getByText('Edit dates or note').click();
	await payday.fill('2029-12-27');
	await nextPayday.fill('2030-01-03');
	await edit.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(saved).toContainText('Netflix is now after your next payday and left this plan.');
	await expect(saved).toContainText('Rent is now before your next payday and joined this plan.');
	await expect(left(page)).toHaveText('$800.00');
	// A second save keeps the section open and says what it did.
	await payday.fill('2030-01-03');
	await nextPayday.fill('2030-01-17');
	await edit.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(saved).toContainText('Rent is now before this payday and left this plan.');
	await expect(saved).toContainText('Netflix is now before your next payday and joined this plan.');
	await expect(edit).toHaveAttribute('open', '');
	await expect(left(page)).toHaveText('$1,984.51');

	// A refused save shows why next to Save, and the section stays open. (Some phone browsers don't
	// enforce a date field's min, so the server's check is what the person sees.)
	await edit
		.locator('form')
		.first()
		.evaluate((f: HTMLFormElement) => (f.noValidate = true));
	await payday.fill('2030-01-20');
	await edit.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(edit.getByRole('alert')).toHaveText('Next payday must be after this one');
	await expect(edit).toHaveAttribute('open', '');
	await expect(payday).toHaveValue('2030-01-20');

	// New dates that hand home to another payday follow the plan to its own page, with the message.
	await page.reload();
	await page.getByText('Edit dates or note').click();
	await payday.fill('2030-02-07');
	await nextPayday.fill('2030-02-21');
	await edit.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`/paychecks/${paycheckId}$`));
	// Netflix Jan 9 left, Netflix Feb 9 joined.
	await expect(saved).toContainText('Netflix is now before this payday and left this plan.');
	await expect(saved).toContainText('Netflix is now before your next payday and joined this plan.');
	await payday.fill('2030-01-03');
	await nextPayday.fill('2030-01-17');
	await edit.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(saved).toContainText('Netflix is now after your next payday and left this plan.');
	await expect(page).toHaveURL(new RegExp(`/paychecks/${paycheckId}$`));

	// Cancelling "Delete this plan?" keeps the plan and its items.
	await page.goto('/');
	await page.getByText('Edit dates or note').click();
	page.once('dialog', (d) => d.dismiss());
	await page.getByRole('button', { name: 'Delete this plan' }).click();
	await page.reload();
	await expect(page.getByTestId('plan')).toHaveAttribute('data-paycheck-id', paycheckId);
	await expect(page.getByLabel('Amount for Netflix')).toHaveValue('15.49');
	await expect(left(page)).toHaveText('$1,984.51');

	// A draft lists a bill already in another plan with a link to it.
	await page.goto('/?plan=2030-01-08&next=2030-01-22');
	await expect(due.filter({ hasText: 'Netflix' })).toContainText(
		'Wed, Jan 9, 2030 · In your Thu, Jan 3, 2030 plan'
	);
	await page.goto('/');

	// Savings: the account's chip, added at $90, then corrected to $100 in its row.
	await picker(page).getByRole('button', { name: 'Emergency', exact: true }).click();
	await picker(page).getByLabel('How much?').fill('90');
	await picker(page).getByRole('button', { name: 'Add', exact: true }).click();
	await expect(left(page)).toHaveText('$1,894.51');
	await expect(page.getByText('to Emergency')).toBeVisible();
	await page.getByLabel('Amount for Emergency').fill('100');
	await page.getByLabel('Amount for Emergency').press('Tab');
	await expect(left(page)).toHaveText('$1,884.51');

	await picker(page).getByRole('button', { name: 'Visa', exact: true }).click();
	await picker(page).getByLabel('How much?').fill('150');
	await picker(page).getByRole('button', { name: 'Add', exact: true }).click();
	await expect(left(page)).toHaveText('$1,734.51');
	await expect(page.getByText('Visa payment')).toBeVisible();

	// A one-off item with a day, then removed.
	await picker(page).getByLabel("What's it for?").fill('Gift');
	await picker(page).getByLabel('How much?').fill('50');
	await picker(page).getByRole('button', { name: 'Mon 7', exact: true }).click();
	await picker(page).getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Gift' })).toContainText(
		'by Mon, Jan 7'
	);
	await expect(left(page)).toHaveText('$1,684.51');
	await page.getByRole('button', { name: 'Remove Gift' }).click();
	await expect(left(page)).toHaveText('$1,734.51');

	// What is not planned is simply left to spend.
	await expect(page.getByText('Left to spend', { exact: true })).toBeVisible();
	await expect(left(page)).toHaveText('$1,734.51');

	await openProjection(page);
	await expect(projectedAfter(page, 'Emergency')).toHaveText('$350.00');
	await expect(projectedAfter(page, 'Visa')).toHaveText('-$150.00');
	await expect(projectedAfter(page, 'Main checking')).toHaveText('$2,734.51');

	// Ticking "Paycheck received" records the income.
	await checkOff(page);
	await page.getByRole('checkbox', { name: 'Paycheck received', exact: true }).check();
	await expect(
		page.getByRole('checkbox', { name: 'Paycheck received', exact: true })
	).toBeChecked();
	await page.getByText('Edit dates or note').click();
	await expect(page.getByRole('button', { name: 'Delete this plan' })).toBeDisabled();
	await expectBalances(page, { 'Main checking': '$3,000.00' });

	await page.goto(`/paychecks/${paycheckId}`);
	await checkOff(page);
	for (const name of ['Netflix', 'Emergency', 'Visa']) {
		const box = page.getByRole('checkbox', { name, exact: true });
		await box.check();
		await expect(box).toBeChecked();
		if (name === 'Emergency') {
			await expect(page.getByRole('status')).toContainText(
				'Moved $100.00 from Main checking to Emergency'
			);
		}
	}
	// Projections don't move once the money has really moved.
	await openProjection(page);
	await expect(projectedAfter(page, 'Main checking')).toHaveText('$2,734.51');
	await expectBalances(page, {
		'Main checking': '$2,734.51',
		Emergency: '$350.00',
		Visa: '-$150.00'
	});

	await page.goto('/transactions?q=netflix');
	const netflixRows = page.getByRole('listitem').filter({ hasText: 'Netflix' });
	await expect(netflixRows).toHaveCount(1);
	await expect(netflixRows).toContainText('Subscriptions');

	await page.goto(`/paychecks/${paycheckId}`);
	await checkOff(page);
	const savings = page.getByRole('checkbox', { name: 'Emergency', exact: true });
	await savings.uncheck();
	await expect(savings).not.toBeChecked();
	await expectBalances(page, { Emergency: '$250.00', 'Main checking': '$2,834.51' });

	await page.goto('/');
	const home = page.getByTestId('home');
	await expect(home.getByTestId('left-to-allocate')).toHaveText('$1,734.51');
	await expect(home.getByTestId('plan')).toHaveAttribute('data-paycheck-id', paycheckId);
	await page.goto('/paychecks');
	await expect(
		page.getByRole('list', { name: 'All paychecks' }).getByRole('listitem').first()
	).toContainText('In progress');
});

// Part 3 (M6): another user sees none of this
test("the admin cannot see the friend's bills or plans, and sets up a pay schedule", async ({
	page
}) => {
	expect(paycheckId).not.toBe('');
	await signIn(page);
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Sign out' }).click();
	await expect(page).toHaveURL(/\/login/);

	await page.getByLabel('Email').fill(admin.email);
	await page.getByLabel('Password').fill(admin.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	// The admin has accounts (from the import test) but no pay schedule, so no wizard.
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/bills');
	await expect(page.getByRole('heading', { name: 'Bills' })).toBeVisible();
	await expect(page.getByText('suggested automatically')).toBeVisible();
	// Case-sensitive: the page's own help text mentions "rent".
	await expect(page.locator('main')).not.toContainText(/\bRent\b|Netflix/);
	await expect(page.getByRole('list', { name: 'Active bills' }).getByRole('listitem')).toHaveCount(
		0
	);

	const response = await page.goto(`/paychecks/${paycheckId}`);
	expect(response?.status()).toBe(404);
	await expect(page.getByText('Main checking')).toHaveCount(0);

	await page.goto('/');
	const home = page.getByTestId('home');
	await expect(home.getByText('Set up your pay schedule')).toBeVisible();
	await home.getByRole('link', { name: 'Set up pay schedule' }).click();
	await expect(page).toHaveURL(/\/settings\/pay$/);
	await page.getByLabel('Pay frequency').selectOption('biweekly');
	await page.getByLabel('Take-home pay').fill('1500');
	const now = new Date();
	const todayDate = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
		.map((n) => String(n).padStart(2, '0'))
		.join('-');
	await page.getByLabel('Next payday').fill(todayDate);
	await page.getByRole('button', { name: 'Save pay schedule' }).click();
	await expect(page.getByText('Pay schedule saved.')).toBeVisible();

	await page.goto('/');
	await expect(page.getByTestId('home')).toBeVisible();
	await expect(page.getByText('Set up your pay schedule')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Plan this paycheck' })).toBeVisible();
});

// A paycheck with five bills due still fits a phone screen down to "Plan this paycheck".
test('with five bills due, the draft collapses them and keeps its button above the tab bar', async ({
	page
}) => {
	await loginAsAdmin(page);
	// Part 3 gave the admin a pay schedule with payday today, covering the next 14 days.
	const day = (offset: number) => {
		const d = new Date();
		d.setDate(d.getDate() + offset);
		return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
			.map((n) => String(n).padStart(2, '0'))
			.join('-');
	};
	await page.goto('/bills');
	for (const [i, name] of ['Water', 'Power', 'Phone', 'Internet', 'Gym'].entries()) {
		await page.getByRole('button', { name: 'Add bill' }).click();
		await page.getByLabel('Bill name').fill(name);
		await page.getByLabel('Amount').fill(`${10 + i}`);
		await page.getByLabel('How often').selectOption('once');
		await page.getByLabel('Due date').fill(day(i + 1));
		await page.getByRole('button', { name: 'Add bill' }).last().click();
		await expect(billRow(page, name)).toBeVisible();
	}

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/');
	const due = page.getByRole('list', { name: 'Bills due' }).getByRole('listitem');
	await expect(due).toHaveCount(3);
	// The last two (Internet $13, Gym $14) are behind "and 2 more".
	await expect(page.getByRole('button', { name: 'and 2 more, $27.00' })).toBeVisible();
	const button = await page.getByRole('button', { name: 'Plan this paycheck' }).boundingBox();
	const tabBar = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
	expect(button && tabBar).toBeTruthy();
	expect(button!.y + button!.height).toBeLessThanOrEqual(tabBar!.y);
	await page.getByRole('button', { name: 'and 2 more, $27.00' }).click();
	await expect(due).toHaveCount(5);

	// Hidden rows that are already in another plan add nothing, and say so instead of "$0.00".
	await page.goto(`/?plan=${day(4)}&next=${day(10)}`);
	await page.getByRole('button', { name: 'Plan this paycheck' }).click();
	await expect(page).toHaveURL(/\/paychecks\/[^/]+$/);
	await page.goto('/');
	await expect(due).toHaveCount(3);
	await expect(page.getByRole('button', { name: 'and 2 more in another plan' })).toBeVisible();
});

// Part 4 (M7): a bank-imported payment is linked to the plan instead of entered twice
test('an imported payment is suggested for its bill and linked without a duplicate', async ({
	page
}) => {
	expect(paycheckId).not.toBe('');
	// Part 3 ended signed in as the admin; this one is the friend's.
	await signIn(page);
	await page.goto(`/paychecks/${paycheckId}`);
	await checkOff(page);
	const netflix = page.getByRole('checkbox', { name: 'Netflix', exact: true });
	await netflix.uncheck();
	await expect(netflix).not.toBeChecked();
	await page.goto('/transactions?q=netflix');
	await expect(page.getByRole('listitem').filter({ hasText: /netflix/i })).toHaveCount(0);

	await page.goto('/import');
	await page.getByLabel('Into account').selectOption({ label: 'Main checking' });
	await page.getByLabel('File').setInputFiles({
		name: 'bank.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from('Posting Date,Description,Amount\n01/10/2030,NETFLIX.COM,-15.49\n')
	});
	await expect(page.getByText(/^\s*1 transactions? found/)).toBeVisible();
	await page.getByRole('button', { name: /^Import 1 transactions?$/ }).click();
	await expect(page.getByRole('status')).toContainText('Imported 1 new');

	await page.goto(`/paychecks/${paycheckId}`);
	await checkOff(page);
	const row = page
		.getByRole('list', { name: 'Plan checklist' })
		.getByRole('listitem')
		.filter({ has: page.getByRole('checkbox', { name: 'Netflix', exact: true }) });
	await expect(row).toContainText('Looks paid on Jan 10 · $15.49');
	await row.getByRole('button', { name: 'Link', exact: true }).click();
	await expect(netflix).toBeChecked();
	await expect(row).toContainText('linked');
	await expect(row).not.toContainText('Looks paid');

	await page.goto('/transactions?q=netflix');
	const rows = page.getByRole('listitem').filter({ hasText: /netflix/i });
	await expect(rows).toHaveCount(1);
	await expect(rows).toContainText('Subscriptions');
	await expectBalances(page, { 'Main checking': '$2,834.51' });
});
