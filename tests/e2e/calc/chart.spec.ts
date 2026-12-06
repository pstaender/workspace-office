import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__calc`. */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); const dv = c.view.GetScDrawView(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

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

async function type(page: Page, cell: string, rows: string[][]) {
  await page.getByTestId('name-box').fill(cell);
  await page.keyboard.press('Enter');
  for (const row of rows) {
    for (const v of row) { await page.keyboard.type(v); await page.keyboard.press('Tab'); }
    await page.keyboard.press('Enter');
  }
}

const chart = (page: Page, f: string) => model(page, `(() => { const o = dv.GetPage()?.GetObj(0); const m = o?.mpChart; const g = m?.mxDiagram; return (${f}); })()`);

test('Charts: insert from the data area, edit, cancel, undo', async ({ page }) => {
  const errors = await fresh(page);
  await type(page, 'A1', [['', 'North', 'South'], ['Q1', '10', '20'], ['Q2', '30', '15'], ['Q3', '25', '40']]);
  await page.getByTestId('name-box').fill('B2');
  await page.keyboard.press('Enter');

  // without a selection: the data area around the cursor, its headers detected, series in columns
  await run(page, '.uno:InsertObjectChart');
  await expect(page.getByTestId('chart-dialog')).toBeVisible();
  expect(await chart(page, 'o.IsChart()')).toBe(true);
  expect(await chart(page, 'o.GetName()')).toBe('Chart 1');
  expect(await chart(page, 'm.maArguments')).toEqual({ CellRangeRepresentation: '$Sheet1.$A$1:$C$4', DataRowSource: 'columns', FirstCellAsLabel: true, HasCategories: true });
  expect(await chart(page, 'g.maSeries.map((s) => s.GetLabel(0))')).toEqual(['North', 'South']);
  expect(await chart(page, 'g.maSeries.map((s) => s.GetValues())')).toEqual([[10, 30, 25], [20, 15, 40]]);
  expect(await chart(page, 'g.mxCategories.getTextualData()')).toEqual(['Q1', 'Q2', 'Q3']);

  // the list of chart types shows all of them
  const list = await page.getByTestId('chart-type').boundingBox();
  expect(list!.height).toBeGreaterThan(6 * 14);
  // the dialog moves by its title, to show the chart under it
  const dlg = page.getByRole('dialog');
  const before = (await dlg.boundingBox())!;
  const title = (await dlg.locator('> h2').boundingBox())!;
  await page.mouse.move(title.x + 20, title.y + title.height / 2);
  await page.mouse.down();
  await page.mouse.move(title.x + 20 - 150, title.y + title.height / 2 + 80, { steps: 4 });
  await page.mouse.up();
  const after = (await dlg.boundingBox())!;
  expect([Math.round(after.x - before.x), Math.round(after.y - before.y)]).toEqual([-150, 80]);

  // the dialog's changes are shown at once; Finish keeps them
  await page.getByTestId('chart-type').selectOption('bar');
  expect(await chart(page, 'g.mbSwapXAndY')).toBe(true);
  await page.getByRole('tab', { name: 'Chart Elements' }).click();
  await page.getByTestId('chart-title').fill('Sales');
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByTestId('chart-dialog')).toBeHidden();
  expect(await chart(page, 'm.mxTitle.maText')).toBe('Sales');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  expect(await model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(1);

  // the chart follows its cells (Escape ends the object selection first)
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press('Escape');
  expect(await model<boolean>(page, 'dv.AreObjectsMarked()')).toBe(false);
  await type(page, 'C3', [['99']]);
  expect(await chart(page, 'g.maSeries[1].GetValues()')).toEqual([20, 99, 40]);

  // editing (Enter on the marked chart) and cancelling restores it
  await chart(page, '(dv.UnmarkAll(), dv.MarkObj(o), 0)');
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('chart-dialog')).toBeVisible();
  await page.getByTestId('chart-type').selectOption('pie');
  expect(await chart(page, 'g.meChartType')).toBe('com.sun.star.chart2.PieChartType');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(await chart(page, 'g.mbSwapXAndY')).toBe(true);

  // a cancelled insertion leaves nothing behind
  await page.getByTestId('name-box').fill('E10');
  await page.keyboard.press('Enter');
  await run(page, '.uno:InsertObjectChart');
  await expect(page.getByTestId('chart-dialog')).toBeVisible();
  expect(await model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(2);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('chart-dialog')).toBeHidden();
  await expect.poll(() => model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(1);

  // undo the value, then the chart's insertion
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(0);
  expect(errors).toEqual([]);
});
