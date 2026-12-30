import { expect, test } from '@playwright/test';

test('the context menu shows the icons of its commands', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  await page.keyboard.type('Some text');
  await page.keyboard.press('ContextMenu');
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('.menu-item').filter({ hasText: /^Paste/ }).first().locator(':scope > .menu-icon img')).toBeVisible();
  await page.screenshot({ path: 'test-results/context-menu-writer.png' });
});
