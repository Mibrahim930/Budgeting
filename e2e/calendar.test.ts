import { expect, test } from '@playwright/test';

// Runs after planner.test.ts (see the `calendar` project in playwright.config.ts). The friend has
// the 2030-01-03 → 2030-01-17 plan with Netflix ticked (linked) and $1,734.51 left to spend.
const friend = { email: 'friend@example.test', password: 'friend-password-123' };

test('a charge added on the calendar lands in the open plan', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Email').fill(friend.email);
	await page.getByLabel('Password').fill(friend.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByTestId('plan')).not.toHaveAttribute('data-paycheck-id', '');
	const planHref = `/paychecks/${await page.getByTestId('plan').getAttribute('data-paycheck-id')}`;
	expect(planHref).toMatch(/^\/paychecks\/[^/]+$/);

	await page.getByRole('link', { name: 'Calendar', exact: true }).first().click();
	await expect(page).toHaveURL(/\/calendar$/);
	await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();

	await page.goto('/calendar?month=2030-01');
	await expect(page.getByRole('heading', { name: 'January 2030' })).toBeVisible();
	await page.getByTestId('day-2030-01-16').click();
	await expect(page).toHaveURL(/day=2030-01-16/);
	await expect(page.getByTestId('day-2030-01-16')).toHaveAttribute('aria-pressed', 'true');
	const agenda = page.getByRole('region', { name: 'Selected day' });
	await expect(agenda).toContainText('Wed, Jan 16');
	await expect(agenda).toContainText('Nothing due');

	await agenda.getByRole('button', { name: 'Add a bill on this day' }).click();
	await expect(agenda.getByRole('radio', { name: 'Every month' })).toBeChecked();
	await expect(agenda.getByLabel('Next charge')).toHaveValue('2030-01-16');
	await agenda.getByLabel('Name', { exact: true }).fill('Gym');
	await agenda.getByLabel('Amount', { exact: true }).fill('100');
	await agenda.getByRole('button', { name: 'Add bill' }).click();

	await expect(page).toHaveURL(/month=2030-01&day=2030-01-16&added=/);
	await expect(page.getByRole('status')).toContainText('Added to your Thu, Jan 3, 2030 plan');
	const jan16 = page.getByTestId('day-2030-01-16');
	await expect(jan16.locator('[data-status="planned"]')).toHaveCount(1);
	await expect(page.getByTestId('day-2030-01-09').locator('[data-status="paid"]')).toHaveCount(1);
	await expect(page.getByTestId('day-2030-01-01').locator('[data-status="unplanned"]')).toHaveCount(
		1
	);
	for (const day of ['2030-01-03', '2030-01-17']) {
		await expect(page.getByTestId(`day-${day}`).getByTitle('Payday')).toBeVisible();
	}
	await expect(page.getByTestId('day-2030-01-16').getByTitle('Payday')).toHaveCount(0);
	const gym = agenda.getByRole('listitem').filter({ hasText: 'Gym' });
	await expect(gym).toContainText('$100.00');
	await expect(gym).toContainText('Planned');

	await page.goto(planHref!);
	// Plan mode: the gym is a row of the bills card with its amount.
	await expect(page.getByLabel('Amount for Gym')).toHaveValue('100.00');
	await page.getByRole('button', { name: /^Check off \d+\/\d+$/ }).click();
	const line = page
		.getByRole('list', { name: 'Plan checklist' })
		.getByRole('listitem')
		.filter({ has: page.getByRole('checkbox', { name: 'Gym', exact: true }) });
	await expect(line).toBeVisible();
	await expect(page.getByTestId('left-to-allocate')).toHaveText('$1,634.51');

	// An item of the plan with a day shows on that day with "In your plan".
	await page.goto(planHref!);
	const picker = page.getByRole('region', { name: 'Add to plan' });
	await picker.getByLabel("What's it for?").fill('Flowers');
	await picker.getByLabel('How much?').fill('20');
	await picker.getByRole('button', { name: 'Fri 4', exact: true }).click();
	await picker.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Flowers' })).toContainText(
		'by Fri, Jan 4'
	);
	await page.goto('/calendar?month=2030-01&day=2030-01-04');
	const flowers = agenda.getByRole('listitem').filter({ hasText: 'Flowers' });
	await expect(flowers).toContainText('Flowers · $20.00');
	await expect(flowers.getByRole('link', { name: 'In your plan' })).toHaveAttribute(
		'href',
		planHref!
	);

	// A bill that joins no plan is still named in a line after the form.
	await page.getByTestId('day-2030-01-25').click();
	await expect(page).toHaveURL(/day=2030-01-25/);
	// On a phone the open form is brought clear of the tab bar, down to "Add bill" (measured without
	// scrolling to it, as a person sees it).
	const desktop = page.viewportSize()!;
	await page.setViewportSize({ width: 390, height: 844 });
	await agenda.getByRole('button', { name: 'Add a bill on this day' }).click();
	const addBill = agenda.getByRole('button', { name: 'Add bill', exact: true });
	await expect(async () => {
		const box = await addBill.boundingBox();
		const tabBar = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
		expect(box && tabBar).toBeTruthy();
		expect(box!.y).toBeGreaterThanOrEqual(0);
		expect(box!.y + box!.height).toBeLessThanOrEqual(tabBar!.y);
	}).toPass({ timeout: 5000 });
	await page.setViewportSize(desktop);
	await agenda.getByLabel('Name', { exact: true }).fill('Haircut');
	await agenda.getByLabel('Amount', { exact: true }).fill('30');
	await agenda.getByRole('radio', { name: 'Just once' }).check();
	await agenda.getByRole('button', { name: 'Add bill' }).click();
	await expect(page).toHaveURL(/day=2030-01-25&added=none&bill=/);
	await expect(page.getByRole('status')).toHaveText("Haircut added. It isn't in a plan yet.");
	await expect(agenda.getByRole('listitem').filter({ hasText: 'Haircut' })).toContainText(
		'Not in a plan'
	);
});
