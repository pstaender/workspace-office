import { expect, test, type Page } from '@playwright/test';

// Format > Conditional > Color Scale, Data Bar, Icon Set and Date (ScCondFormatDlg with
// ScColorScale3FrmtEntry, ScDataBarFrmtEntry, ScIconSetFrmtEntry and ScDateFrmtEntry).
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

async function select(page: Page, sRange: string) {
  await page.getByTestId('name-box').fill(sRange);
  await page.keyboard.press('Enter');
}

/** Types a column of values from A1. */
async function typeColumn(page: Page, values: string[]) {
  for (const s of values) {
    await page.keyboard.type(s);
    await page.keyboard.press('Enter');
  }
}

/** The type and the entry of the first format of a cell. */
const entry = (page: Page, nCol: number, nRow: number, f: string) => model(page, `(() => { const e = d.GetCondFormat(${nCol}, ${nRow}, 0).GetEntry(0); return ${f}; })()`);

test('Data Bar, Color Scale, Icon Set and Date from the Format > Conditional menu', async ({ page }) => {
  const errors = await fresh(page);
  await typeColumn(page, ['1', '2', '3', '4', '5', '6']);
  const dialog = page.getByRole('dialog', { name: 'Conditional Formatting' });

  // Data Bar: automatic limits, the options
  await select(page, 'A1:A6');
  await run(page, '.uno:DataBarFormatDialog');
  await expect(dialog.getByLabel('Color format')).toHaveValue('databar');
  await expect(dialog.getByLabel('Minimum Type')).toHaveValue('0');
  await dialog.getByText('More Options').click();
  await dialog.getByLabel('Display bar only').check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await entry(page, 0, 0, '[e.GetType(), e.GetDataBarData().mbOnlyBar, e.GetDataBarData().maPositiveColor]')).toEqual([3, true, '#2a6099']);
  await page.screenshot({ path: 'test-results/condformat-databar.png' });

  // the manager describes it; Edit opens it as a data bar again
  await run(page, '.uno:ConditionalFormatManagerDialog');
  const manager = page.getByRole('dialog', { name: 'Manage Conditional Formatting' });
  await expect(manager.getByRole('cell', { name: 'DataBar' })).toBeVisible();
  await manager.getByRole('button', { name: 'Edit' }).click();
  await expect(dialog.getByLabel('Color format')).toHaveValue('databar');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Color Scale: three entries at first; two with a colour of our own
  await select(page, 'B1:B3');
  await run(page, '.uno:ColorScaleFormatDialog');
  await expect(dialog.getByLabel('Color format')).toHaveValue('scale3');
  await expect(dialog.getByLabel('Middle Value')).toHaveValue('50');
  await dialog.getByLabel('Color format').selectOption({ label: 'Color Scale (2 Entries)' });
  await dialog.getByLabel('Maximum Color').fill('#0000ff');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await entry(page, 1, 0, '[e.GetType(), e.size(), e.GetEntry(0).GetColor(), e.GetEntry(1).GetColor()]')).toEqual([2, 2, '#ffff6d', '#0000ff']);

  // Icon Set: 3 Flags, the thresholds at 0, 33 and 67 percent
  await select(page, 'C1:C3');
  await run(page, '.uno:IconSetFormatDialog');
  await dialog.getByLabel('Icon Set').selectOption({ label: '3 Flags' });
  await expect(dialog.getByLabel('Value 3', { exact: true })).toHaveValue('67');
  await dialog.getByLabel('Value 2', { exact: true }).fill('40');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await entry(page, 2, 0, '[e.GetType(), e.GetIconSetData().eIconSetType, e.GetIconSetData().m_Entries.map((x) => [x.GetType(), x.GetValue(), x.GetMode()])]'))
    .toEqual([4, 2, [[5, 0, 4], [5, 40, 4], [5, 67, 4]]]);

  // Date is: yesterday, with a style
  await select(page, 'D1');
  await run(page, '.uno:CondDateFormatDialog');
  await dialog.getByLabel('Date is', { exact: true }).last().selectOption({ label: 'Yesterday' });
  await dialog.getByLabel('Apply Style').selectOption('Good');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await entry(page, 3, 0, '[e.GetType(), e.GetDateType(), e.GetStyleName()]')).toEqual([5, 1, 'Good']);

  await run(page, '.uno:Undo');
  expect(await model<boolean>(page, 'd.GetCondFormat(3, 0, 0) === null')).toBe(true);
  expect(errors).toEqual([]);
});
