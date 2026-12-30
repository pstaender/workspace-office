import { expect, test } from '@playwright/test';

test('the dot for unsaved changes is shown only without autosave', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  const c = (f: string) => page.evaluate(`(() => { const c = globalThis.__writer; return (${f}); })()`);
  const dot = page.locator('.doc-modified');
  await page.evaluate(() => (globalThis as unknown as { __dispatch(c: string): boolean }).__dispatch('.uno:InsertPagebreak'));
  await expect.poll(() => c('c.isModified()')).toBe(true);
  await expect(dot).toHaveCount(0);
  await expect(page).toHaveTitle(/^[^●]*$/);
  await c('c.setAutoSave(false)');
  await expect(dot).toBeVisible();
  await expect(page).toHaveTitle(/^● /);
  await c('c.setAutoSave(true)');
  await expect(dot).toHaveCount(0);
});
