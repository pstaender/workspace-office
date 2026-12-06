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

async function typeRows(page: Page, rows: string[][]) {
  for (const r of rows) {
    for (let i = 0; i < r.length; i++) { await page.keyboard.type(r[i]!); await page.keyboard.press(i < r.length - 1 ? 'Tab' : 'Enter'); }
  }
}

const cells = (page: Page, nTab: number, rows: number, cols: number) =>
  model<string[][]>(page, `Array.from({ length: ${rows} }, (_, r) => Array.from({ length: ${cols} }, (_, c) => d.GetString(c, r, ${nTab})))`);

test('pivot table: insert on a new sheet through the layout dialog, edit, refresh and delete', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['Name', 'Group', 'Score'], ['Andy', 'A', '30'], ['Bruce', 'A', '20'], ['Charlie', 'B', '45']]);
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');

  await run(page, '.uno:DataDataPilotRun');
  const source = page.getByRole('dialog', { name: 'Select Source' });
  await expect(source).toBeVisible();
  await source.getByRole('button', { name: 'OK' }).click();

  const dlg = page.getByRole('dialog', { name: 'Pivot Table Layout' });
  await expect(dlg).toBeVisible();
  const avail = dlg.getByTestId('pivot-label');
  await expect(avail.getByRole('option')).toHaveText(['Name', 'Group', 'Score']);
  // drag Group to the rows; Score to the data with the buttons
  await avail.getByRole('option', { name: 'Group' }).dragTo(dlg.getByTestId('pivot-row'));
  await expect(dlg.getByTestId('pivot-row').getByRole('option')).toHaveText(['Group']);
  await avail.getByRole('option', { name: 'Score' }).click();
  await dlg.getByRole('button', { name: 'Data Fields', exact: true }).click();
  await expect(dlg.getByTestId('pivot-data').getByRole('option')).toHaveText(['Sum - Score']);
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();

  // a new sheet after the data, with the table at A1
  expect(await model<string[]>(page, 'd.GetAllTableNames()')).toEqual(['Sheet1', 'Pivot Table_Sheet1_1']);
  expect(await model<number>(page, 'v.GetTabNo()')).toBe(1);
  expect(await cells(page, 1, 4, 2)).toEqual([['Group', 'Sum - Score'], ['A', '50'], ['B', '45'], ['Total Result', '95']]);

  // editing: the data function becomes Count through the Data Field dialog
  await run(page, '.uno:DataDataPilotRun');
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId('pivot-row').getByRole('option')).toHaveText(['Group']);
  await dlg.getByTestId('pivot-data').getByRole('option', { name: 'Sum - Score' }).dblclick();
  const field = page.getByRole('dialog', { name: 'Data Field' });
  await field.getByTestId('pivot-function').selectOption({ label: 'Count' });
  await field.getByRole('button', { name: 'OK' }).click();
  await expect(dlg.getByTestId('pivot-data').getByRole('option')).toHaveText(['Count - Score']);
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect(await cells(page, 1, 4, 2)).toEqual([['Group', 'Count - Score'], ['A', '2'], ['B', '1'], ['Total Result', '3']]);

  // refresh after a change of the source data
  await page.getByTestId('name-box').fill('$Sheet1.B4');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A');
  await page.keyboard.press('Enter');
  await page.getByTestId('name-box').fill("$'Pivot Table_Sheet1_1'.A2");
  await page.keyboard.press('Enter');
  await run(page, '.uno:RecalcPivotTable');
  expect(await cells(page, 1, 4, 2)).toEqual([['Group', 'Count - Score'], ['A', '3'], ['Total Result', '3'], ['', '']]);

  // delete the table, and undo that
  await run(page, '.uno:DeletePivotTable');
  expect(await model<number>(page, 'd.GetDPCollection().GetCount()')).toBe(0);
  expect(await model<string>(page, 'd.GetString(0, 0, 1)')).toBe('');
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  expect(await model<number>(page, 'd.GetDPCollection().GetCount()')).toBe(1);
  expect(errors).toEqual([]);
});

/** Clicks the popup arrow at the bottom right of a cell. */
async function clickButton(page: Page, nCol: number, nRow: number) {
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  const [x, y] = await model<[number, number]>(page, `[v.GetScrPos(${nCol + 1}, ${nRow + 1}, v.GetActivePart(), true).X, v.GetScrPos(${nCol + 1}, ${nRow + 1}, v.GetActivePart(), true).Y]`);
  await page.mouse.click(box.x + x - 6, box.y + y - 5);
}

test('pivot table: the field popup filters and sorts the members', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['Name', 'Group', 'Score'], ['Andy', 'A', '30'], ['Bruce', 'B', '20'], ['Charlie', 'C', '45']]);
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:DataDataPilotRun');
  await page.getByRole('dialog', { name: 'Select Source' }).getByRole('button', { name: 'OK' }).click();
  const dlg = page.getByRole('dialog', { name: 'Pivot Table Layout' });
  await dlg.getByTestId('pivot-label').getByRole('option', { name: 'Group' }).dragTo(dlg.getByTestId('pivot-row'));
  await dlg.getByTestId('pivot-label').getByRole('option', { name: 'Score' }).dragTo(dlg.getByTestId('pivot-data'));
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect(await cells(page, 1, 5, 2)).toEqual([['Group', 'Sum - Score'], ['A', '30'], ['B', '20'], ['C', '45'], ['Total Result', '95']]);

  // the field button's popup: the members to show
  await clickButton(page, 0, 0);
  const popup = page.getByTestId('pivot-field-popup');
  await expect(popup).toBeVisible();
  await popup.getByRole('checkbox', { name: 'B' }).uncheck();
  await popup.getByTestId('dp-ok').click();
  await expect(popup).toBeHidden();
  expect(await cells(page, 1, 4, 2)).toEqual([['Group', 'Sum - Score'], ['A', '30'], ['C', '45'], ['Total Result', '75']]);

  await clickButton(page, 0, 0);
  await expect(popup.getByRole('checkbox', { name: 'B' })).not.toBeChecked();
  await popup.getByTestId('dp-sort-desc').click();
  expect(await cells(page, 1, 4, 2)).toEqual([['Group', 'Sum - Score'], ['C', '45'], ['A', '30'], ['Total Result', '75']]);
  expect(errors).toEqual([]);
});
