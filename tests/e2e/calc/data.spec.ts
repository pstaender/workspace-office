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

/** Types rows from A1: cells separated by Tab, rows ended with Enter. */
async function typeRows(page: Page, rows: string[][]) {
  for (const r of rows) {
    for (let i = 0; i < r.length; i++) { await page.keyboard.type(r[i]!); await page.keyboard.press(i < r.length - 1 ? 'Tab' : 'Enter'); }
  }
}

/** Clicks the AutoFilter button of a header cell (at the right of the cell's bottom edge). */
async function clickButton(page: Page, nCol: number) {
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  const [x, y] = await model<[number, number]>(page, `[v.GetScrPos(${nCol + 1}, 1, v.GetActivePart(), true).X, v.GetScrPos(${nCol + 1}, 1, v.GetActivePart(), true).Y]`);
  await page.mouse.click(box.x + x - 6, box.y + y - 5);
}

test('AutoFilter: the buttons, the popup filters and sorts, the status bar counts, undo', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['Fruit', 'Count'], ['apple', '3'], ['pear', '5'], ['apple', '1'], ['plum', '7']]);
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:DataFilterAutoFilter');
  expect(await model<boolean>(page, 'd.HasAutoFilter(0, 0, 0)')).toBe(true);

  await clickButton(page, 0);
  const popup = page.getByTestId('autofilter-popup');
  await expect(popup).toBeVisible();
  await popup.getByRole('checkbox', { name: 'pear' }).uncheck();
  await popup.getByRole('checkbox', { name: 'plum' }).uncheck();
  await popup.getByTestId('af-ok').click();
  await expect(popup).toBeHidden();
  expect(await model<boolean[]>(page, '[1,2,3,4].map((r) => d.RowHidden(r, 0))')).toEqual([false, true, false, true]);
  await expect(page.getByTestId('filter-status')).toHaveText('2 of 4 records found');

  // the search field narrows the list
  await clickButton(page, 1);
  await expect(popup).toBeVisible();
  await expect(popup.getByRole('checkbox', { name: '5' })).toBeVisible();
  await popup.getByRole('searchbox').fill('3');
  await expect(popup.getByRole('checkbox', { name: '1' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();

  // undo shows the rows again
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  expect(await model<boolean[]>(page, '[1,2,3,4].map((r) => d.RowHidden(r, 0))')).toEqual([false, false, false, false]);

  // sorting from the popup (Alt+Down on the header cell opens it)
  await page.getByTestId('name-box').fill('B1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Alt+ArrowDown');
  await popup.getByTestId('af-sort-desc').click();
  expect(await model<string[]>(page, '[1,2,3,4].map((r) => d.GetString(1, r, 0))')).toEqual(['7', '5', '3', '1']);
  expect(errors).toEqual([]);
});

test('AutoFilter: by colour, sorted by colour, and dates by year and month', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['Item', 'Date'], ['a', '2026-01-05'], ['b', '2026-01-20'], ['c', '2026-03-01'], ['d', '2025-12-24']]);
  await page.evaluate(`(() => { const d = globalThis.__calc.sh.GetDocument();
    for (const [r, f] of [[2, { ATTR_BACKGROUND: '#ffdf20' }], [3, { ATTR_BACKGROUND: '#123456', ATTR_FONT_COLOR: '#ff0000' }]]) d.SetPatternAreaTab(0, r, 0, r, 0, d.GetPattern(0, r, 0).PutItems(f));
  })()`);
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:DataFilterAutoFilter');
  const hidden = () => model<boolean[]>(page, '[1,2,3,4].map((r) => d.RowHidden(r, 0))');
  const popup = page.getByTestId('autofilter-popup');

  await clickButton(page, 0);
  await popup.getByTestId('af-sub-filter').hover();
  await expect(popup.getByTestId('af-filter-cell-ffdf20')).toHaveText('Yellow');
  await expect(popup.getByTestId('af-filter-cell-123456')).toHaveText('#123456');
  await expect(popup.getByTestId('af-filter-cell-auto')).toHaveText('No Fill');
  await page.screenshot({ path: 'test-results/calc-filter-color.png' });
  await popup.getByTestId('af-filter-cell-ffdf20').click();
  await expect(popup).toBeHidden();
  expect(await hidden()).toEqual([true, false, true, true]);

  // the standard filter shows the colour, and keeps it
  await clickButton(page, 0);
  await popup.getByTestId('af-sub-condition').hover();
  await popup.getByTestId('af-standard').click();
  await expect(page.getByTestId('filter-op0')).toHaveValue('background');
  await expect(page.getByTestId('filter-value0')).toHaveValue('#ffdf20');
  await page.getByTestId('filter-op0').selectOption('text');
  await page.getByTestId('filter-value0').selectOption('#ff0000');
  await page.screenshot({ path: 'test-results/calc-filter-color-dialog.png' });
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  expect(await hidden()).toEqual([true, true, false, true]);

  await clickButton(page, 0);
  await popup.getByTestId('af-clear').click();
  await clickButton(page, 0);
  await popup.getByTestId('af-sub-sort').hover();
  await popup.getByTestId('af-sort-text-ff0000').click();
  expect(await model<string[]>(page, '[1,2,3,4].map((r) => d.GetString(0, r, 0))')).toEqual(['c', 'a', 'b', 'd']);

  // the dates: closed years, months, days
  await clickButton(page, 1);
  await expect(popup.getByRole('checkbox', { name: 'January' })).toBeHidden();
  await popup.getByRole('button', { name: '2026' }).click();
  await popup.getByRole('button', { name: 'January' }).click();
  await popup.getByRole('checkbox', { name: '05' }).uncheck();
  expect(await popup.getByRole('checkbox', { name: '2026' }).evaluate((e: HTMLInputElement) => e.indeterminate)).toBe(true);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: 'test-results/calc-filter-dates.png' });
  await popup.getByRole('checkbox', { name: '2025' }).uncheck();
  await popup.getByTestId('af-ok').click();
  expect(await hidden()).toEqual([false, true, false, true]); // c and b
  expect(errors).toEqual([]);
});

test('Standard Filter: a condition with an operator and a value', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['Name', 'Value'], ['a', '10'], ['b', '20'], ['c', '30']]);
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:DataFilterStandardFilter');
  const dialog = page.getByRole('dialog', { name: 'Standard Filter' });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('filter-field0').selectOption({ label: 'Value' });
  await dialog.getByTestId('filter-op0').selectOption({ label: '>=' });
  await dialog.getByTestId('filter-value0').fill('20');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await model<boolean[]>(page, '[1,2,3].map((r) => d.RowHidden(r, 0))')).toEqual([true, false, false]);
  await run(page, '.uno:DataFilterRemoveFilter');
  expect(await model<boolean[]>(page, '[1,2,3].map((r) => d.RowHidden(r, 0))')).toEqual([false, false, false]);
  expect(errors).toEqual([]);
});

test('Validity: the dialog, an invalid entry is refused, the list and the input help', async ({ page }) => {
  const errors = await fresh(page);
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:Validation');
  const dialog = page.getByRole('dialog', { name: 'Validity' });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('valid-allow').selectOption({ label: 'Whole Numbers' });
  await dialog.getByTestId('valid-op').selectOption({ label: 'valid range' });
  await dialog.getByTestId('valid-min').fill('1');
  await dialog.getByTestId('valid-max').fill('10');
  await dialog.getByRole('tab', { name: 'Input Help' }).click();
  await dialog.locator('input[name="inputtitle"]').fill('Count');
  await dialog.locator('textarea[name="inputmsg"]').fill('1 to 10');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('validity-help')).toContainText('1 to 10');
  // an invalid value: the Stop alert, the input is dropped
  await page.getByTestId('cell-input').focus();
  await page.keyboard.type('42');
  await page.keyboard.press('Enter');
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  await page.getByRole('button', { name: 'OK' }).click();
  expect(await model<string>(page, 'd.GetString(0, 0, 0)')).toBe('');
  await page.getByTestId('cell-input').focus();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  expect(await model<string>(page, 'd.GetString(0, 0, 0)')).toBe('7');

  // a list: Alt+Down opens it, Enter takes the entry
  await page.getByTestId('name-box').fill('B1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:Validation');
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('valid-allow').selectOption({ label: 'List' });
  await dialog.getByTestId('valid-entries').fill('red\ngreen\nblue');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press('Alt+ArrowDown');
  const list = page.getByTestId('validity-list');
  await expect(list).toBeVisible();
  await list.getByRole('option', { name: 'green' }).click();
  expect(await model<string>(page, 'd.GetString(1, 0, 0)')).toBe('green');
  expect(errors).toEqual([]);
});

test('Subtotals: a sum per group from the dialog', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['Fruit', 'Count'], ['pear', '5'], ['apple', '3'], ['pear', '2']]);
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:DataSubTotals');
  const dialog = page.getByRole('dialog', { name: 'Subtotals' });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('sub-group0').selectOption({ label: 'Fruit' });
  await dialog.getByRole('checkbox', { name: 'Count' }).first().check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await model<string[]>(page, '[0,1,2,3,4,5,6].map((r) => d.GetString(0, r, 0))')).toEqual(['Fruit', 'apple', 'apple Sum', 'pear', 'pear', 'pear Sum', 'Grand Sum']);
  expect(await model<string>(page, 'd.GetString(1, 6, 0)')).toBe('10');
  expect(errors).toEqual([]);
});

test('Conditional formatting: a condition from the dialog styles the cells; the manager removes it', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['5'], ['20'], ['30']]);
  await page.getByTestId('name-box').fill('A1:A3');
  await page.keyboard.press('Enter');
  await run(page, '.uno:ConditionalFormatConditionMenu');
  const dialog = page.getByRole('dialog', { name: 'Conditional Formatting' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Condition', { exact: true }).selectOption({ label: 'greater than' });
  await dialog.getByLabel('Value', { exact: true }).fill('10');
  await dialog.getByLabel('Apply Style').selectOption('Bad');
  await expect(dialog.getByLabel('Cell range')).toHaveValue('A1:A3');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await model<string[]>(page, '[0,1,2].map((r) => d.GetCondResult(0, r, 0))')).toEqual(['', 'Bad', 'Bad']);

  await run(page, '.uno:ConditionalFormatManagerDialog');
  const manager = page.getByRole('dialog', { name: 'Manage Conditional Formatting' });
  await expect(manager.getByRole('cell', { name: 'A1:A3' })).toBeVisible();
  await manager.getByRole('button', { name: 'Remove' }).click();
  await manager.getByRole('button', { name: 'Close' }).click();
  expect(await model<string[]>(page, '[0,1,2].map((r) => d.GetCondResult(0, r, 0))')).toEqual(['', '', '']);
  await run(page, '.uno:Undo');
  expect(await model<string>(page, 'd.GetCondResult(0, 1, 0)')).toBe('Bad');
  expect(errors).toEqual([]);
});
