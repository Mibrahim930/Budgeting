import { expect, test } from '@playwright/test';
import { loginAsAdmin } from './helpers';

// Runs as the admin after backup.test.ts; the category it adds is hidden again at the end.
test('categories open from the More menu, and cancelling a hide keeps the category', async ({
	page
}) => {
	await loginAsAdmin(page);

	// The ledger pages sit under "More" in the desktop header.
	await page.locator('header summary', { hasText: 'More' }).click();
	await page.getByRole('link', { name: 'Categories', exact: true }).click();
	await expect(page).toHaveURL(/\/categories$/);
	await expect(page.getByRole('heading', { name: 'Categories' })).toBeVisible();
	await expect(page.getByRole('link', { name: '← Settings' })).toHaveAttribute('href', '/settings');

	const group = page.getByRole('textbox', { name: 'Group name' }).first();
	const groupName = await group.inputValue();
	await page.getByRole('textbox', { name: `New category in ${groupName}` }).fill('Temp category');
	await page.getByRole('textbox', { name: `New category in ${groupName}` }).press('Enter');
	const temp = page.getByRole('button', { name: 'Hide Temp category' });
	await expect(temp).toHaveCount(1);

	// Cancel asks nothing of the server: the category stays, also after a reload.
	const hides: string[] = [];
	page.on('request', (r) => {
		if (r.method() === 'POST' && /\?\/archive/.test(r.url())) hides.push(r.url());
	});
	page.once('dialog', (d) => d.dismiss());
	await temp.click();
	await page.reload();
	await expect(temp).toHaveCount(1);
	// The same for a group.
	const groups = await page.getByRole('textbox', { name: 'Group name' }).count();
	page.once('dialog', (d) => d.dismiss());
	await page.getByRole('button', { name: 'Hide group' }).first().click();
	await page.reload();
	await expect(page.getByRole('textbox', { name: 'Group name' })).toHaveCount(groups);
	expect(hides).toEqual([]);

	// OK hides it.
	page.once('dialog', (d) => d.accept());
	await temp.click();
	await expect(temp).toHaveCount(0);
	await page.reload();
	await expect(temp).toHaveCount(0);
});
