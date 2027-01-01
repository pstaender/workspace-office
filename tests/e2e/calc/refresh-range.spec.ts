// Data > Refresh Range, and the page breaks in the normal view.
import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); return (${f}); })()`) as Promise<T>;

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem('calc:ui-mode', 'classic'));
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
}
const menu = async (page: Page, name: string, item: string) => {
  await page.getByRole('menuitem', { name, exact: true }).click();
  return page.getByRole('menuitem', { name: item });
};

test('Data > Refresh Range sorts again', async ({ page }) => {
  await open(page);
  await expect(await menu(page, 'Data', 'Refresh Range')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('cell-input').focus();
  for (const s of ['3', '1', '2']) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
  await page.keyboard.press('ArrowUp');
  await (await menu(page, 'Data', 'Sort Ascending')).click();
  const col = () => model<string>(page, '[0, 1, 2].map((r) => d.GetString(0, r, 0)).join()');
  await expect.poll(col).toBe('1,2,3');
  await page.getByTestId('name-box').fill('A1');
  await page.getByTestId('name-box').press('Enter');
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await (await menu(page, 'Data', 'Refresh Range')).click();
  await expect.poll(col).toBe('2,3,9');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(col).toBe('9,2,3');
});

test('page breaks show in the normal view, unless switched off', async ({ page }) => {
  await open(page);
  const canvas = page.getByTestId('grid-canvas');
  const run = (cmd: string) => page.evaluate((c) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(c), cmd);
  await page.getByTestId('name-box').fill('C6');
  await page.getByTestId('name-box').press('Enter');
  const before = await canvas.screenshot();
  await run('.uno:InsertRowBreak');
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  await run('.uno:InsertColumnBreak');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.evaluate(`(() => { const c = globalThis.__calc; c.viewOptions.SetOption(15, false); c.saveOptions(); })()`);
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(true);
});
