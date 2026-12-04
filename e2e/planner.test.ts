import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { addDays } from '../src/lib/month';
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

/** Answer the next confirm dialog; resolves with the question it asked. */
const answerDialog = (page: Page, accept: boolean) =>
	new Promise<string>((resolve) =>
		page.once('dialog', async (d) => {
			resolve(d.message());
			await (accept ? d.accept() : d.dismiss());
		})
	);

const billRow = (page: Page, name: string) =>
	page.getByRole('list', { name: 'Active bills' }).getByRole('listitem').filter({ hasText: name });

// Part 1 (M4): bills
test('bills are added, listed with their next due date, and edited', async ({ page }) => {
	await signIn(page);
	await page.getByRole('link', { name: 'Bills', exact: true }).click();
	await expect(page).toHaveURL(/\/bills$/);
	await expect(page.getByRole('heading', { name: 'Bills & subscriptions' })).toBeVisible();
	await expect(page.getByText('What charges you regularly, and when.')).toBeVisible();
	// The Phone bill from setup is already listed.
	await expect(billRow(page, 'Phone')).toContainText('$40.00');

	// Three fields and a repeat (monthly by default); the account is the one the pay goes into.
	await page.getByRole('button', { name: 'Add a bill or subscription' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Rent');
	await page.getByLabel('Amount', { exact: true }).fill('1200');
	await page.getByLabel('Next charge').fill('2030-01-01');
	await page.getByRole('button', { name: 'Add bill' }).click();
	await expect(page.getByRole('status')).toContainText('Rent added');
	await expect(billRow(page, 'Rent')).toBeVisible();

	// The form stays open for the next one.
	await page.getByLabel('Name', { exact: true }).fill('Netflix');
	await page.getByLabel('Amount', { exact: true }).fill('15.49');
	await page.getByLabel('Next charge').fill('2030-01-09');
	await page.getByText('More options').click();
	await page.getByLabel('Category').selectOption({ label: 'Subscriptions' });
	await expect(page.getByLabel('Pays off')).toHaveValue('');
	await page.getByRole('button', { name: 'Add bill' }).click();
	await expect(page.getByRole('status')).toContainText('Netflix added');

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

	// Bill rows no longer carry End or Delete; stopping and deleting live on the bill's page.
	await expect(page.getByRole('list', { name: 'Active bills' }).getByRole('button')).toHaveCount(0);

	// Netflix's first charge is still ahead: there is nothing to stop yet, so only Delete is offered.
	await billRow(page, 'Netflix').getByRole('link').click();
	await expect(
		page.getByText(
			"Netflix's first due date here is Wed, Jan 9, 2030, so there is nothing to stop yet. Delete it if you don't need it."
		)
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Stop this bill' })).toHaveCount(0);
	// Cancelling a delete keeps the bill.
	let asked = answerDialog(page, false);
	await page.getByRole('button', { name: 'Delete bill' }).click();
	expect(await asked).toBe(
		"Delete Netflix? Its items will be removed from plans you haven't checked off yet. Past paychecks and items you already checked off keep it."
	);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Netflix' })).toBeVisible();
	await expect(page.getByText('This bill has ended')).toHaveCount(0);
	// Back to the §2.3 price, which part 2's dollar figures rely on. On a phone, Save is at the
	// bottom of a long page; what it did is brought into view.
	const desktop = page.viewportSize()!;
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByLabel('Amount').fill('15.49');
	await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
	await page.getByRole('button', { name: 'Save bill' }).click();
	await expect(page.getByText('Bill saved')).toBeInViewport();
	await page.setViewportSize(desktop);
	await page.getByRole('link', { name: '← Bills' }).click();
	await expect(billRow(page, 'Netflix')).toContainText('$15.49');

	// A bill that has already charged can be stopped, after a confirm saying past paychecks keep it.
	await page.getByRole('button', { name: 'Add a bill or subscription' }).click();
	const nextCharge = page.getByLabel('Next charge');
	// "Next charge" starts on the server's today.
	const yesterday = addDays(await nextCharge.inputValue(), -1);
	await page.getByLabel('Name', { exact: true }).fill('Lunch club');
	await page.getByLabel('Amount', { exact: true }).fill('20');
	await nextCharge.fill(yesterday);
	await page.getByRole('radio', { name: 'Every week' }).check();
	await page.getByRole('button', { name: 'Add bill' }).click();
	await expect(page.getByRole('status')).toContainText('Lunch club added');
	await billRow(page, 'Lunch club').getByRole('link').click();
	const stopAsks =
		"Stop Lunch club after today? It will be removed from plans you haven't checked off yet. Past paychecks keep it.";
	asked = answerDialog(page, false);
	await page.getByRole('button', { name: 'Stop this bill' }).click();
	expect(await asked).toBe(stopAsks);
	await page.reload();
	await expect(page.getByText('This bill has ended')).toHaveCount(0);
	asked = answerDialog(page, true);
	await page.getByRole('button', { name: 'Stop this bill' }).click();
	expect(await asked).toBe(stopAsks);
	await expect(page.getByText('Bill stopped. Nothing is due after today.')).toBeVisible();
	// One notice, not two: the "has ended" line waits until the page is opened again.
	await expect(page.getByText('This bill has ended')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Stop this bill' })).toHaveCount(0);
	await page.reload();
	await expect(page.getByText('This bill has ended')).toBeVisible();
	await expect(page.getByText('Bill stopped. Nothing is due after today.')).toHaveCount(0);
	// Deleted again, so nothing later sees it.
	asked = answerDialog(page, true);
	await page.getByRole('button', { name: 'Delete bill' }).click();
	await asked;
	await expect(page).toHaveURL(/\/bills$/);
	await expect(page.locator('main')).not.toContainText('Lunch club');

	// A bill due today, stopped today: it is still due today, so there is nothing left to stop.
	await page.getByRole('button', { name: 'Add a bill or subscription' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Tea club');
	await page.getByLabel('Amount', { exact: true }).fill('5');
	await nextCharge.fill(addDays(yesterday, 1));
	await page.getByRole('radio', { name: 'Every week' }).check();
	await page.getByRole('button', { name: 'Add bill' }).click();
	await expect(page.getByRole('status')).toContainText('Tea club added');
	await billRow(page, 'Tea club').getByRole('link').click();
	asked = answerDialog(page, true);
	await page.getByRole('button', { name: 'Stop this bill' }).click();
	await asked;
	await expect(page.getByText('Bill stopped. Nothing is due after today.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Stop this bill' })).toHaveCount(0);
	await page.reload();
	await expect(page.getByText('Stops after today.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Stop this bill' })).toHaveCount(0);
	asked = answerDialog(page, true);
	await page.getByRole('button', { name: 'Delete bill' }).click();
	await asked;
	await expect(page).toHaveURL(/\/bills$/);
	await expect(page.locator('main')).not.toContainText('Tea club');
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

/**
 * On a phone, `target` sits between the pinned summary bar and the tab bar as the page is now,
 * measured without scrolling to it (a person taps what they see; Playwright would scroll first).
 */
async function clearOfTabBar(page: Page, target: Locator) {
	await expect(async () => {
		const box = await target.boundingBox();
		const tabBar = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
		const pinned = await page.getByTestId('summary-bar').boundingBox();
		expect(box && tabBar && pinned).toBeTruthy();
		expect(box!.y).toBeGreaterThanOrEqual(pinned!.y + pinned!.height);
		expect(box!.y + box!.height).toBeLessThanOrEqual(tabBar!.y);
	}).toPass({ timeout: 5000 });
}

async function expectBalances(page: Page, balances: Record<string, string>) {
	await page.goto('/accounts');
	for (const [name, amount] of Object.entries(balances)) {
		await expect(accountRow(page, name)).toContainText(amount);
	}
}

test('a paycheck is planned, allocated and ticked off', async ({ page, browser, baseURL }) => {
	await signIn(page);

	// The old "New paycheck" link lands on the preview of that payday; nothing is saved yet.
	await page.goto('/paychecks/new?date=2030-01-03&next=2030-01-17');
	await expect(page).toHaveURL(/\/\?plan=2030-01-03&next=2030-01-17$/);
	await page.getByLabel('Paycheck amount').fill('2000');
	const due = page.getByRole('list', { name: 'Bills due' }).getByRole('listitem');
	await expect(due.filter({ hasText: 'Netflix' })).toContainText('$15.49');
	await expect(due.filter({ hasText: 'Rent' })).toHaveCount(0);
	await expect(left(page)).toHaveText('$1,984.51');
	// On a phone, the add row is in view right after "Plan this paycheck" (one bill due).
	const desktop = page.viewportSize()!;
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole('button', { name: 'Plan this paycheck' }).click();

	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByTestId('plan')).not.toHaveAttribute('data-paycheck-id', '');
	paycheckId = (await page.getByTestId('plan').getAttribute('data-paycheck-id'))!;
	await clearOfTabBar(page, picker(page).getByLabel("What's it for?"));
	await clearOfTabBar(page, picker(page).getByLabel('How much?'));
	await page.setViewportSize(desktop);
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
	// A save that never reaches the server says so in the same place, and the sheet stays.
	const droppedEdit = (url: URL) => url.search === '?/updatePaycheck';
	await page.route(droppedEdit, (route) => route.abort());
	await payday.fill('2030-01-03');
	await edit.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(edit.getByRole('alert')).toHaveText(
		'Could not save. Check your connection and try again.'
	);
	await expect(page.getByTestId('plan')).toHaveAttribute('data-paycheck-id', paycheckId);
	await page.unroute(droppedEdit);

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

	// Cancelling "Delete this plan?" keeps the plan and its items; so does a delete that fails.
	await page.goto('/');
	await page.getByText('Edit dates or note').click();
	const droppedDelete = (url: URL) => url.search === '?/deletePaycheck';
	await page.route(droppedDelete, (route) => route.abort());
	page.once('dialog', (d) => d.accept());
	await page.getByRole('button', { name: 'Delete this plan' }).click();
	await expect(edit.getByRole('alert')).toHaveText(
		'Could not delete. Check your connection and try again.'
	);
	await page.unroute(droppedDelete);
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

	// "Skip this time" takes the bill out of this plan; the warning with "Add it" is what remains.
	await page.getByRole('button', { name: 'Netflix', exact: true }).click();
	await page.getByRole('button', { name: 'Skip this time' }).click();
	await expect(due.filter({ hasText: 'Netflix' })).toContainText(
		"Netflix, $15.49, is due Wed, Jan 9, 2030 and isn't in this plan."
	);
	await expect(left(page)).toHaveText('$2,000.00');
	// A double tap on "Add it" adds it once and reports nothing wrong.
	await page.getByRole('button', { name: 'Add Netflix to plan' }).dblclick();
	await expect(page.getByLabel('Amount for Netflix')).toHaveValue('15.49');
	await expect(left(page)).toHaveText('$1,984.51');
	await expect(page.getByRole('alert')).toHaveCount(0);

	// Savings: the account's chip, added at $90, then corrected to $100 in its row. The pinned
	// figure and the hint count the amount while it is typed, before "Add".
	await picker(page).getByRole('button', { name: 'Emergency', exact: true }).click();
	await picker(page).getByLabel('How much?').fill('90');
	await expect(left(page)).toHaveText('$1,894.51');
	await expect(picker(page).getByText('$1,894.51 left after this')).toBeVisible();
	await picker(page).getByRole('button', { name: 'Add', exact: true }).click();
	await expect(left(page)).toHaveText('$1,894.51');
	await expect(page.getByText('to Emergency')).toBeVisible();
	const emergency = page.getByLabel('Amount for Emergency');
	await emergency.fill('100');
	await expect(left(page)).toHaveText('$1,884.51');
	await emergency.press('Tab');
	await expect(left(page)).toHaveText('$1,884.51');

	await picker(page).getByRole('button', { name: 'Visa', exact: true }).click();
	await picker(page).getByLabel('How much?').fill('150');
	await picker(page).getByRole('button', { name: 'Add', exact: true }).click();
	await expect(left(page)).toHaveText('$1,734.51');
	await expect(page.getByText('Visa payment')).toBeVisible();

	// Moving on from an amount saves it, and what is typed next is kept where it is typed.
	const visa = page.getByLabel('Amount for Visa');
	const what = picker(page).getByLabel("What's it for?");
	await visa.fill('160');
	await what.click();
	await what.pressSequentially('Shoes', { delay: 100 });
	await expect(left(page)).toHaveText('$1,724.51');
	await expect(what).toHaveValue('Shoes');
	await expect(what).toBeFocused();
	await what.fill('');
	// The same going straight from one row's amount to another's: both are saved.
	await emergency.fill('110');
	await visa.click();
	await visa.selectText();
	await visa.pressSequentially('150', { delay: 100 });
	await visa.press('Tab');
	await expect(left(page)).toHaveText('$1,724.51');
	await expect(emergency).toHaveValue('110.00');
	await expect(visa).toHaveValue('150.00');
	await page.reload();
	await expect(emergency).toHaveValue('110.00');
	await expect(visa).toHaveValue('150.00');
	// Enter saves a row once.
	const lineSaves: string[] = [];
	const countSave = (r: Request) => {
		if (r.method() === 'POST' && r.url().includes('?/updateLine')) lineSaves.push(r.url());
	};
	page.on('request', countSave);
	await emergency.fill('100');
	const saved1 = page.waitForResponse((r) => r.url().includes('?/updateLine'));
	await emergency.press('Enter');
	await saved1;
	await expect(emergency).toHaveValue('100.00');
	await expect(left(page)).toHaveText('$1,734.51');
	page.off('request', countSave);
	expect(lineSaves).toHaveLength(1);

	// An amount that can't be read is refused under its row and the old value comes back.
	const emergencyRow = page.getByRole('listitem').filter({ has: emergency });
	await emergency.fill('abc');
	await expect(left(page)).toHaveText('$1,734.51');
	await emergency.press('Tab');
	await expect(emergencyRow.getByRole('alert')).toHaveText('Enter an amount');
	await expect(emergency).toHaveValue('100.00');
	// So is a negative amount: the minus sign is not dropped to save $5.00.
	await emergency.fill('-5');
	await expect(left(page)).toHaveText('$1,734.51');
	await emergency.press('Tab');
	await expect(emergencyRow.getByRole('alert')).toHaveText('Enter an amount');
	await expect(emergency).toHaveValue('100.00');

	// Planning more than the paycheck: the figure turns to "over", and nothing asks to allocate.
	await picker(page).getByLabel('How much?').fill('2000');
	await expect(left(page)).toHaveText('-$265.49');
	await expect(page.getByTestId('summary-bar')).toContainText('over');
	await expect(page.getByTestId('leftover')).toContainText('Over by $265.49');
	await expect(page.getByTestId('leftover')).toContainText(
		"You've planned $265.49 more than this paycheck. Lower an amount above."
	);
	await expect(picker(page).getByText('$265.49 over after this')).toBeVisible();
	await picker(page).getByLabel('How much?').fill('');
	await expect(left(page)).toHaveText('$1,734.51');

	// A one-off item with a day, then given no date, then removed.
	await picker(page).getByLabel("What's it for?").fill('Gift');
	// "Add" waits for an amount above zero; a negative one is not counted.
	const addButton = picker(page).getByRole('button', { name: 'Add', exact: true });
	await picker(page).getByLabel('How much?').fill('0');
	await expect(addButton).toBeDisabled();
	await picker(page).getByLabel('How much?').fill('-5');
	await expect(addButton).toBeDisabled();
	await expect(left(page)).toHaveText('$1,734.51');
	await picker(page).getByLabel('How much?').fill('50');
	await expect(addButton).toBeEnabled();
	// "Later…" offers the rest of the paycheck, and its limits hold whatever is typed there.
	await picker(page).getByRole('button', { name: 'Later…' }).click();
	const laterDay = picker(page).getByLabel('Day', { exact: true });
	await laterDay.fill('2030-02-20');
	await expect(laterDay).toHaveAttribute('min', '2030-01-03');
	await expect(laterDay).toHaveAttribute('max', '2030-01-16');
	await picker(page).getByRole('button', { name: 'Mon 7', exact: true }).click();
	await expect(laterDay).toHaveCount(0);
	await picker(page).getByRole('button', { name: 'Add', exact: true }).click();
	const gift = page.getByRole('listitem').filter({ hasText: 'Gift' });
	await expect(gift).toContainText('by Mon, Jan 7');
	await expect(left(page)).toHaveText('$1,684.51');
	// The refused amount's message went with the next save.
	await expect(emergencyRow.getByRole('alert')).toHaveCount(0);
	await gift.getByRole('button', { name: 'Gift', exact: true }).click();
	await gift.getByRole('button', { name: 'No date', exact: true }).click();
	await gift.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(gift).not.toContainText('by Mon');
	await expect(gift.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
	await page.getByRole('button', { name: 'Remove Gift' }).click();
	await expect(left(page)).toHaveText('$1,734.51');
	// A removal says what went and can be undone.
	const removedNote = page.getByRole('status').filter({ hasText: 'Removed Gift, $50.00.' });
	await expect(removedNote).toBeVisible();
	await removedNote.getByRole('button', { name: 'Undo' }).click();
	await expect(page.getByLabel('Amount for Gift')).toHaveValue('50.00');
	await expect(left(page)).toHaveText('$1,684.51');
	await expect(removedNote).toHaveCount(0);
	await page.getByRole('button', { name: 'Remove Gift' }).click();
	await expect(left(page)).toHaveText('$1,734.51');
	await expect(removedNote).toBeVisible();
	// A double tap on Undo over a slow connection puts the item back once.
	const slowAdd = (url: URL) => url.search === '?/addLine';
	await page.route(slowAdd, async (route) => {
		await new Promise((r) => setTimeout(r, 1200));
		await route.continue();
	});
	const undoPosts: string[] = [];
	const countUndo = (r: Request) => {
		if (r.method() === 'POST' && r.url().includes('?/addLine')) undoPosts.push(r.url());
	};
	page.on('request', countUndo);
	await removedNote.getByRole('button', { name: 'Undo' }).dblclick();
	await expect(removedNote).toHaveCount(0);
	await expect(page.getByLabel('Amount for Gift')).toHaveCount(1);
	await expect(left(page)).toHaveText('$1,684.51');
	page.off('request', countUndo);
	await page.unroute(slowAdd);
	expect(undoPosts).toHaveLength(1);
	await page.reload();
	await expect(page.getByLabel('Amount for Gift')).toHaveCount(1);
	await page.getByRole('button', { name: 'Remove Gift' }).click();
	await expect(left(page)).toHaveText('$1,734.51');

	// A save that never reaches the server says so under the row and keeps the sheet.
	const dropped = (url: URL) => url.search === '?/updateLine';
	await page.route(dropped, (route) => route.abort());
	await emergency.fill('120');
	await emergency.press('Tab');
	await expect(emergencyRow.getByRole('alert')).toContainText('Could not save');
	await expect(emergency).toHaveValue('100.00');
	await expect(left(page)).toHaveText('$1,734.51');
	await page.unroute(dropped);

	// What is not planned is simply left to spend.
	await expect(page.getByText('Left to spend', { exact: true })).toBeVisible();
	await expect(left(page)).toHaveText('$1,734.51');

	// A paycheck amount typed before the page is ready, and moved on from, is saved once it is.
	const slow = await browser.newContext({ baseURL, serviceWorkers: 'block' });
	const early = await slow.newPage();
	await signIn(early);
	const anyScript = '**/*.js';
	await early.route(anyScript, async (route) => {
		await new Promise((r) => setTimeout(r, 3000));
		await route.continue().catch(() => {});
	});
	const earlySave = early.waitForResponse((r) => r.url().includes('?/updatePaycheck'));
	await early.goto(`/paychecks/${paycheckId}`, { waitUntil: 'domcontentloaded' });
	await early.getByLabel('Paycheck amount').fill('2100');
	await early.getByLabel('Paycheck amount').press('Tab');
	await earlySave;
	await expect(left(early)).toHaveText('$1,834.51');
	await early.unroute(anyScript);
	await early.reload();
	await expect(early.getByLabel('Paycheck amount')).toHaveValue('2100.00');
	await expect(left(early)).toHaveText('$1,834.51');
	await slow.close();
	await page.reload();
	await expect(page.getByLabel('Paycheck amount')).toHaveValue('2100.00');
	const restored = page.waitForResponse((r) => r.url().includes('?/updatePaycheck'));
	await page.getByLabel('Paycheck amount').fill('2000');
	await page.getByLabel('Paycheck amount').press('Tab');
	await restored;
	await expect(left(page)).toHaveText('$1,734.51');

	await openProjection(page);
	await expect(projectedAfter(page, 'Emergency')).toHaveText('$350.00');
	await expect(projectedAfter(page, 'Visa')).toHaveText('-$150.00');
	await expect(projectedAfter(page, 'Main checking')).toHaveText('$2,734.51');

	// An amount typed in "How much?" but not added stops counting in Check off mode.
	await picker(page).getByLabel('How much?').fill('500');
	await expect(left(page)).toHaveText('$1,234.51');
	// Ticking "Paycheck received" records the income.
	await checkOff(page);
	await expect(left(page)).toHaveText('$1,734.51');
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
			// The box keeps focus once its tick is saved, and gets it back after Undo.
			await expect(box).toBeFocused();
			// Undo takes the tick and the transfer back; ticked again for what follows.
			await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
			await expect(box).not.toBeChecked();
			await expect(box).toBeFocused();
			await expect(page.getByRole('status')).toHaveCount(0);
			await expectBalances(page, { Emergency: '$250.00' });
			await page.goto(`/paychecks/${paycheckId}`);
			await checkOff(page);
			await box.check();
			await expect(box).toBeChecked();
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
	await expect(page.getByRole('heading', { name: 'Bills & subscriptions' })).toBeVisible();
	await expect(page.getByText('Before each payday')).toBeVisible();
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
	await page.getByRole('button', { name: 'Add a bill or subscription' }).click();
	for (const [i, name] of ['Water', 'Power', 'Phone', 'Internet', 'Gym'].entries()) {
		await page.getByLabel('Name', { exact: true }).fill(name);
		await page.getByLabel('Amount', { exact: true }).fill(`${10 + i}`);
		await page.getByLabel('Next charge').fill(day(i + 1));
		await page.getByRole('radio', { name: 'Just once' }).check();
		await page.getByRole('button', { name: 'Add bill' }).click();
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
	// The phone "More" menu closes when the person taps anywhere else.
	const tabs = page.getByRole('navigation', { name: 'Main' });
	await tabs.locator('summary').click();
	await expect(tabs.getByRole('link', { name: 'All paychecks' })).toBeVisible();
	await page.getByRole('heading', { level: 1 }).click();
	await expect(tabs.getByRole('link', { name: 'All paychecks' })).toBeHidden();

	// Hidden rows that are already in another plan add nothing, and say so instead of "$0.00".
	await page.goto(`/?plan=${day(4)}&next=${day(10)}`);
	await page.getByRole('button', { name: 'Plan this paycheck' }).click();
	await expect(page).toHaveURL(/\/paychecks\/[^/]+$/);
	// Two bills are due in it (Internet, Gym): the add row is still in view, and with the "Savings"
	// chip chosen and an amount typed, so is "Add".
	await expect(page.getByRole('textbox', { name: /^Amount for / })).toHaveCount(2);
	const picker = page.getByRole('region', { name: 'Add to plan' });
	await clearOfTabBar(page, picker.getByLabel("What's it for?"));
	await clearOfTabBar(page, picker.getByLabel('How much?'));
	// The admin has no savings account: the chip makes one, named Savings, without leaving.
	await picker.getByRole('button', { name: 'Savings', exact: true }).click();
	await expect(picker.getByLabel('How much?')).toBeFocused();
	await picker.getByLabel('How much?').pressSequentially('500');
	await clearOfTabBar(page, picker.getByRole('button', { name: 'Add', exact: true }));
	await picker.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText('to Savings')).toBeVisible();
	await expect(picker.getByLabel("What's it for?")).toBeFocused();
	await page.goto('/');
	await expect(due).toHaveCount(3);
	await expect(page.getByRole('button', { name: 'and 2 more in another plan' })).toBeVisible();

	// With five rows in the bills card (three in this plan, two in the other), the same holds.
	await page.getByRole('button', { name: 'Plan this paycheck' }).click();
	await expect(page.getByRole('textbox', { name: /^Amount for / })).toHaveCount(3);
	await clearOfTabBar(page, picker.getByLabel("What's it for?"));
	await clearOfTabBar(page, picker.getByLabel('How much?'));
	await picker.getByRole('button', { name: 'Savings', exact: true }).click();
	await picker.getByLabel('How much?').pressSequentially('25');
	await clearOfTabBar(page, picker.getByRole('button', { name: 'Add', exact: true }));
	await page.goto('/accounts');
	await expect(accountRow(page, 'Savings')).toHaveCount(1);
});

// "Add a bill or subscription" opens the bill form inside the bills card, on a draft and on a plan.
test('a bill is added from the sheet without leaving it, on a draft and on a plan', async ({
	page
}) => {
	await loginAsAdmin(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/?plan=2031-03-03&next=2031-03-17');
	const sheet = page.getByTestId('plan');
	await expect(sheet).toHaveAttribute('data-paycheck-id', '');
	await page.getByLabel('Paycheck amount').fill('100');

	// On a phone the open form is brought clear of the tab bar, down to "Add bill".
	const addBill = page.getByRole('button', { name: 'Add bill', exact: true });
	await page.getByRole('button', { name: 'Add a bill or subscription' }).click();
	await clearOfTabBar(page, addBill);
	await page.getByLabel('Name', { exact: true }).fill('Rent');
	await page.getByLabel('Amount', { exact: true }).fill('40');
	await page.getByLabel('Next charge').fill('2031-03-05');
	// A refusal is said at the top of the form; with "More options" open that is scrolled up under
	// the pinned bar by the time "Add bill" is reached, so it is brought back into view.
	await page.getByText('More options').click();
	await page.getByLabel('Stops after').fill('2031-03-01');
	await addBill.click();
	const refused = page
		.getByRole('alert')
		.filter({ hasText: "Stops after can't be before the next charge" });
	await expect(refused).toBeVisible();
	await clearOfTabBar(page, refused);
	await page.getByLabel('Stops after').fill('');
	await page.getByRole('radio', { name: 'Just once' }).check();
	await addBill.click();

	// The form closes, the bill is listed and counted, the typed amount stays, nothing is saved.
	await expect(addBill).toHaveCount(0);
	const due = page.getByRole('list', { name: 'Bills due' }).getByRole('listitem');
	await expect(due.filter({ hasText: 'Rent' })).toContainText('Wed, Mar 5, 2031');
	await expect(
		page.getByText('Rent added. Due Wed, Mar 5, 2031, before your next payday.')
	).toBeVisible();
	await expect(page.getByLabel('Paycheck amount')).toHaveValue('100');
	await expect(left(page)).toHaveText('$60.00');
	await expect(sheet).toHaveAttribute('data-paycheck-id', '');
	await expect(page).toHaveURL(/\/\?plan=2031-03-03&next=2031-03-17$/);

	// The same on the saved plan; the sentence says when the plan is now over.
	await page.getByRole('button', { name: 'Plan this paycheck' }).click();
	await expect(page).toHaveURL(/\/paychecks\/[^/]+$/);
	await expect(page.getByLabel('Amount for Rent')).toHaveValue('40.00');
	await page.getByRole('button', { name: 'Add a bill or subscription' }).click();
	await clearOfTabBar(page, addBill);
	await page.getByLabel('Name', { exact: true }).fill('Gym');
	await page.getByLabel('Amount', { exact: true }).fill('100');
	await page.getByLabel('Next charge').fill('2031-03-06');
	await page.getByRole('radio', { name: 'Just once' }).check();
	await addBill.click();
	const sentence = page.getByText(
		"Gym added. Due Thu, Mar 6, 2031, so it's in your Mon, Mar 3, 2031 plan. That plan is now $40.00 over."
	);
	await expect(sentence).toBeVisible();
	await expect(page.getByLabel('Amount for Gym')).toHaveValue('100.00');
	await expect(left(page)).toHaveText('-$40.00');
	// Once something else is saved on the sheet, the sentence no longer holds and goes.
	await page.getByLabel('Amount for Gym').fill('50');
	await page.getByLabel('Amount for Gym').press('Tab');
	await expect(left(page)).toHaveText('$10.00');
	await expect(sentence).toHaveCount(0);
	await page.reload();
	await expect(page.getByLabel('Amount for Gym')).toHaveValue('50.00');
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
