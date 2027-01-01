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

test('Ctrl+[ and Ctrl+] select precedents and dependents, and a double-click follows an arrow', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('calc:ui-mode', 'classic'));
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  const input = page.getByTestId('cell-input');
  await input.focus();
  for (const s of ['2', '3', '=SUM(A1:A2)']) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
  await page.keyboard.press('ArrowUp');
  const name = page.getByTestId('name-box');
  await expect(name).toHaveValue('A3');
  await page.keyboard.press('ControlOrMeta+BracketLeft');
  await expect(name).toHaveValue('A1:A2');
  await page.keyboard.press('ControlOrMeta+BracketRight');
  await expect(name).toHaveValue('A3');

  // an arrow from A1 to D9
  const go = async (s: string) => { await name.fill(s); await name.press('Enter'); };
  await go('D9');
  await page.keyboard.type('=A1');
  await page.keyboard.press('Enter');
  await go('D9');
  const run = (cmd: string) => page.evaluate((c) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(c), cmd);
  await run('.uno:ShowPrecedents');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // on the arrow, nearer to its start: a quarter into the columns, half down the rows
  const pos = await page.evaluate(`(() => {
    const v = globalThis.__calc.view.GetViewData();
    const at = (c, r) => { const a = v.GetScrPos(c, r, 2, true), b = v.GetScrPos(c + 1, r + 1, 2, true); return [a.X + (b.X - a.X) / 4, (a.Y + b.Y) / 2]; };
    const s = at(0, 0), e = at(3, 8);
    return [s[0] + (e[0] - s[0]) * 0.3, s[1] + (e[1] - s[1]) * 0.3];
  })()`) as [number, number];
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.dblclick(box.x + pos[0], box.y + pos[1]);
  await expect(name).toHaveValue('D9');
  expect(await page.evaluate('!!globalThis.__calc.edit')).toBe(false);
  await page.mouse.dblclick(box.x + pos[0], box.y + pos[1]);
  await expect(name).toHaveValue('D9');
});
