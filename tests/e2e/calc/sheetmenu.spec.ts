import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__calc`. */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}

async function select(page: Page, ref: string) {
  await page.getByTestId('name-box').fill(ref);
  await page.keyboard.press('Enter');
}

test('Insert Sheet at End and Go to Sheet', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:Add');
  const add = page.getByRole('dialog', { name: 'Append Sheet' });
  await add.getByTestId('append-sheet').fill('Totals');
  await add.getByRole('button', { name: 'OK' }).click();
  await expect(add).toBeHidden();
  expect(await model<string[]>(page, 'd.GetAllTableNames()')).toEqual(['Sheet1', 'Totals']);
  expect(await model<number>(page, 'v.GetTabNo()')).toBe(1);

  await run(page, '.uno:JumpToTable');
  const go = page.getByRole('dialog', { name: 'Go to Sheet' });
  await go.getByTestId('goto-sheet-mask').fill('Sheet');
  await expect(go.getByTestId('goto-sheet-list').locator('option')).toHaveText(['Sheet1']);
  await go.getByRole('button', { name: 'OK' }).click();
  await expect(go).toBeHidden();
  expect(await model<number>(page, 'v.GetTabNo()')).toBe(0);
  expect(errors).toEqual([]);
});

test('Fill Series and Fill Random Numbers', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('10');
  await page.keyboard.press('Enter');
  await select(page, 'A1:A5');
  await run(page, '.uno:FillSeries');
  const fill = page.getByRole('dialog', { name: 'Fill Series' });
  await expect(fill.getByTestId('fill-start')).toHaveValue('10');
  await fill.getByTestId('fill-increment').fill('5');
  await fill.getByRole('button', { name: 'OK' }).click();
  await expect(fill).toBeHidden();
  expect(await model<string[]>(page, '[0,1,2,3,4].map((r) => d.GetString(0, r, 0))')).toEqual(['10', '15', '20', '25', '30']);

  await select(page, 'C1:D4');
  await run(page, '.uno:RandomNumberGeneratorDialog');
  const rng = page.getByRole('dialog', { name: 'Random Number Generator' });
  await expect(rng.getByTestId('rng-range')).toHaveValue('$Sheet1.$C$1:$D$4');
  await rng.getByTestId('rng-distribution').selectOption({ label: 'Uniform Integer' });
  await rng.getByTestId('rng-p1').fill('1');
  await rng.getByTestId('rng-p2').fill('3');
  await rng.getByRole('button', { name: 'OK' }).click();
  await expect(rng).toBeHidden();
  const vals = await model<number[]>(page, '[2,3].flatMap((c) => [0,1,2,3].map((r) => d.GetValue(c, r, 0)))');
  expect(vals.every((x) => [1, 2, 3].includes(x))).toBe(true);
  await run(page, '.uno:Undo');
  expect(await model<string>(page, 'd.GetString(2, 0, 0)')).toBe('');
  expect(errors).toEqual([]);
});

test('Fill Sheets and Right-To-Left', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('shared');
  await page.keyboard.press('Enter');
  await run(page, '.uno:Add');
  await page.getByRole('dialog', { name: 'Append Sheet' }).getByRole('button', { name: 'OK' }).click();
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await page.getByRole('tab', { name: 'Sheet2' }).click({ modifiers: ['Shift'] });
  await select(page, 'A1');
  await run(page, '.uno:FillTable');
  const fs = page.getByRole('dialog', { name: 'Fill Sheets' });
  await fs.getByRole('button', { name: 'OK' }).click();
  await expect(fs).toBeHidden();
  expect(await model<string>(page, 'd.GetString(0, 0, 1)')).toBe('shared');

  // Right-To-Left: the grid is mirrored, a click on the right edge is column A
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await run(page, '.uno:SheetRightToLeft');
  expect(await model<boolean>(page, 'd.IsLayoutRTL(0)')).toBe(true);
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.click(box.x + box.width - 40, box.y + 30);
  expect(await model<number[]>(page, '[v.GetCurX(), v.GetCurY()]')).toEqual([0, 1]);
  await run(page, '.uno:Undo');
  expect(await model<boolean>(page, 'd.IsLayoutRTL(0)')).toBe(false);
  expect(errors).toEqual([]);
});

test('Insert Sheet from File', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:InsertSheetFromFile');
  const dlg = page.getByRole('dialog', { name: 'Insert Sheet' });
  await expect(dlg.getByTestId('insert-from-file')).toBeChecked();
  await dlg.getByTestId('insert-file-input').setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from('Item,Price\nTea,3\nCake,4\n') });
  await expect(dlg.getByTestId('insert-file-sheets').locator('option')).toHaveCount(1);
  await dlg.getByRole('radio', { name: 'After current sheet' }).check();
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect(await model<number>(page, 'd.GetTableCount()')).toBe(2);
  expect(await model<string[]>(page, '[d.GetString(0, 1, 1), d.GetString(1, 2, 1)]')).toEqual(['Tea', '4']);
  await run(page, '.uno:Undo');
  expect(await model<number>(page, 'd.GetTableCount()')).toBe(1);
  expect(errors).toEqual([]);
});
