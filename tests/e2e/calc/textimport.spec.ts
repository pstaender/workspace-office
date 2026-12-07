import { expect, test, type Page } from '@playwright/test';

// The Text Import dialog (ScImportAsciiDlg): opening a text file, Data > Text to Columns and
// pasting text with more than one line.

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
const cell = (page: Page, nCol: number, nRow: number) => model<string>(page, `d.GetString(${nCol}, ${nRow}, 0)`);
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

async function goTo(page: Page, aRef: string) {
  await page.getByTestId('name-box').fill(aRef);
  await page.keyboard.press('Enter');
}

test('Data > Text to Columns splits a column with the chosen separators, as one undo step', async ({ page }) => {
  const errors = await fresh(page);
  for (const s of ['Tea,3,green', 'Cake,4,"with, comma"']) {
    await page.keyboard.type(s);
    await page.keyboard.press('Enter');
  }
  await goTo(page, 'A1:A2');
  await run(page, '.uno:TextToColumns');
  const dlg = page.getByTestId('text-import-dialog');
  await expect(dlg).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Text to Columns' })).toBeVisible();
  // the Import section is hidden for Text to Columns
  await expect(dlg.getByTestId('ti-charset')).toHaveCount(0);
  // the separator is detected: the preview has three columns
  await expect(dlg.getByTestId('ti-detect')).toBeChecked();
  await expect(dlg.getByLabel('Detected (,)')).toBeChecked();
  const grid = dlg.getByTestId('ti-grid');
  await expect(grid.locator('tbody tr').first().locator('td')).toHaveText(['Tea', '3', 'green']);
  await expect(grid.locator('tbody tr').nth(1).locator('td')).toHaveText(['Cake', '4', 'with, comma']);

  // Separated by: tab only (the default), then the comma
  await dlg.getByTestId('ti-separated').check();
  await expect(grid.locator('tbody tr').first().locator('td')).toHaveText(['Tea,3,green']);
  await dlg.getByTestId('ti-comma').check();
  await expect(grid.locator('tbody tr').first().locator('td')).toHaveText(['Tea', '3', 'green']);

  // the second column as text
  await expect(dlg.getByTestId('ti-columntype')).toBeDisabled();
  await dlg.getByTestId('ti-col-1').click();
  await dlg.getByTestId('ti-columntype').selectOption({ label: 'Text' });
  await expect(dlg.getByTestId('ti-col-1')).toHaveText('Text');
  await dlg.getByTestId('ti-ok').click();
  await expect(dlg).toBeHidden();

  expect([await cell(page, 0, 0), await cell(page, 1, 0), await cell(page, 2, 0), await cell(page, 2, 1)]).toEqual(['Tea', '3', 'green', 'with, comma']);
  expect(await model<boolean>(page, 'd.HasValueData(1, 0, 0)')).toBe(false);
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => cell(page, 0, 0)).toBe('Tea,3,green');
  expect(await cell(page, 1, 0)).toBe('');
  expect(errors).toEqual([]);
});

test('Text to Columns with fixed widths: the ruler inserts, moves and removes column breaks', async ({ page }) => {
  const errors = await fresh(page);
  for (const s of ['AB1234', 'CD5678']) {
    await page.keyboard.type(s);
    await page.keyboard.press('Enter');
  }
  await goTo(page, 'A1:A2');
  await run(page, '.uno:TextToColumns');
  const dlg = page.getByTestId('text-import-dialog');
  await dlg.getByTestId('ti-fixed').check();
  const ruler = dlg.locator('.calc-ti-ruler-scale');
  await expect(ruler).toBeVisible();
  const row = dlg.getByTestId('ti-grid').locator('tbody tr').first().locator('td');
  await expect(row).toHaveText(['AB1234']);
  // a click after the second character inserts a break there
  const box = (await ruler.boundingBox())!;
  const nChars = await model<number>(page, 'c.textImportQuery.dlg.mxTableBox.GetGrid().GetPosCount() + 1');
  const xOf = (nPos: number) => box.x + (box.width * nPos) / nChars;
  await page.mouse.click(xOf(2), box.y + box.height / 2);
  await expect(row).toHaveText(['AB', '1234']);
  await page.mouse.click(xOf(4), box.y + box.height / 2);
  await expect(row).toHaveText(['AB', '12', '34']);
  // dragging the second break moves it
  await page.mouse.move(xOf(4), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(xOf(5), box.y + box.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect(row).toHaveText(['AB', '123', '4']);
  // a click on a break removes it
  await page.mouse.click(xOf(5), box.y + box.height / 2);
  await expect(row).toHaveText(['AB', '1234']);
  await dlg.getByTestId('ti-ok').click();
  await expect(dlg).toBeHidden();
  expect([await cell(page, 0, 0), await cell(page, 1, 0), await cell(page, 0, 1), await cell(page, 1, 1)]).toEqual(['AB', '1234', 'CD', '5678']);
  expect(errors).toEqual([]);
});

test('opening a text file shows the Text Import dialog with the detected character set', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; });
  const errors = await fresh(page);
  // Windows-1252: "Größe;Preis"
  const aBytes = Buffer.concat([Buffer.from([0x47, 0x72, 0xF6, 0xDF, 0x65]), Buffer.from(';Preis\nTee;3,5\nKuchen;4\n')]);
  await page.keyboard.press(`${mod}+o`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Open file from this computer/ }).click();
  await (await chooser).setFiles({ name: 'preise.csv', mimeType: 'text/csv', buffer: aBytes });
  const dlg = page.getByTestId('text-import-dialog');
  await expect(dlg).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Text Import - [preise.csv]' })).toBeVisible();
  await expect(dlg.locator('.calc-ti-detected')).toHaveText('Western Europe (Windows-1252/WinLatin 1)');
  await expect(dlg.getByTestId('ti-detect')).toBeChecked();
  const grid = dlg.getByTestId('ti-grid');
  await expect(grid.locator('tbody tr').first().locator('td')).toHaveText(['Größe', 'Preis']);
  // from row 2: the header is left out
  await dlg.getByTestId('ti-fromrow').fill('2');
  await expect(grid.locator('tbody tr').first()).toHaveClass(/skipped/);
  // "Always show on import" stays on
  await expect(dlg.getByTestId('ti-alwaysshow')).toBeChecked();
  await dlg.getByTestId('ti-ok').click();
  await expect(dlg).toBeHidden();
  await expect.poll(() => cell(page, 0, 0)).toBe('Tee');
  expect(await cell(page, 1, 0)).toBe('3,5');
  expect(await cell(page, 0, 1)).toBe('Kuchen');
  expect(errors).toEqual([]);
});

test('Cancel in the Text Import dialog leaves the pasted text out', async ({ page }) => {
  const errors = await fresh(page);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'x;1\ny;2\n');
    document.querySelector('[data-testid="cell-input"]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  const dlg = page.getByTestId('text-import-dialog');
  await expect(dlg).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Text Import' })).toBeVisible();
  await expect(dlg.getByTestId('ti-skipempty')).toBeVisible();
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toBeHidden();
  expect(await cell(page, 0, 0)).toBe('');
  expect(errors).toEqual([]);
});
