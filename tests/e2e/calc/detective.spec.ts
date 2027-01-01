import { expect, test } from '@playwright/test';

test('Tools > Detective draws arrows and removes them', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('calc:ui-mode', 'classic'));
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  for (const s of ['2', '3', '=SUM(A1:A2)', '=A3*2']) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
  await page.keyboard.press('ArrowUp');

  const canvas = page.getByTestId('grid-canvas');
  const before = await canvas.screenshot();
  await page.getByRole('menuitem', { name: 'Tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Detective' }).hover();
  await page.getByRole('menuitem', { name: 'Trace Precedents' }).click();
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  const one = await canvas.screenshot();
  const run = (cmd: string) => page.evaluate((c) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(c), cmd);
  // the next level: the range of the sum
  await run('.uno:ShowPrecedents');
  await expect.poll(async () => (await canvas.screenshot()).equals(one)).toBe(false);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await run('.uno:ClearArrows');
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(true);
  expect(errors).toEqual([]);
});
