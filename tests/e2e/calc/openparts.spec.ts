import { expect, test, type Page } from '@playwright/test';

// Data > More Filters > Advanced Filter, and Insert > Special Character while editing a cell.
const run = (page: Page, cmd: string) => page.evaluate((x) => (globalThis as unknown as { __dispatch: (s: string) => void }).__dispatch(x), cmd);

test('the Advanced Filter and Special Character dialogs open and close without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  for (const s of ['Name', 'a', 'b', 'a']) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
  await page.keyboard.press('ArrowUp');
  await run(page, '.uno:DataFilterSpecialFilter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await run(page, '.uno:InsertSymbol');
  await expect(page.getByRole('dialog').locator('.charmap button').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});
