// Styles > Manage Styles, Edit Style and New Style from Selection, and the conditional formatting
// dialog's style preview and its New Style and Edit Style.
import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); return (${f}); })()`) as Promise<T>;
const item = (page: Page, style: string, which: string) => model(page, `d.GetStyleSheetPool().Find('${style}')?.GetItem('${which}')`);

async function fresh(page: Page, mode = 'classic') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript((m) => { if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', m); }, mode);
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}
const menu = async (page: Page, name: string) => {
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Styles', exact: true }).click();
  // (the name of an entry with a shortcut ends with it)
  await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click();
};
const undo = (page: Page) => page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');

test('Manage Styles makes, applies, edits and deletes a cell style', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('Total');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await menu(page, 'Manage Styles');
  const dlg = page.getByRole('dialog', { name: 'Manage Styles' });
  const list = dlg.getByRole('listbox', { name: 'Cell styles' });
  await expect(list.getByRole('option', { name: 'Default', exact: true })).toHaveAttribute('aria-selected', 'true');
  // a default style can be edited, not deleted
  await list.getByRole('option', { name: 'Good', exact: true }).click();
  await expect(dlg.getByTestId('style-preview').locator('span')).toHaveCSS('background-color', 'rgb(204, 255, 204)');
  await expect(dlg.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();

  // a new one, based on the chosen style; a used name is refused
  await dlg.getByRole('button', { name: 'New Style...' }).click();
  const edit = page.getByRole('dialog', { name: 'New Cell Style' });
  await expect(edit.getByLabel('Inherit from:')).toHaveValue('Good');
  await edit.getByLabel('Name:').fill('bad');
  await edit.getByRole('button', { name: 'OK' }).click();
  await expect(edit.getByRole('alert')).toHaveText('This name is already in use.');
  await edit.getByLabel('Name:').fill('Sums');
  await edit.getByRole('tab', { name: 'Font', exact: true }).click();
  await edit.locator('select[name=style]').selectOption('bold');
  await edit.getByRole('tab', { name: 'Organizer' }).click();
  await edit.getByLabel('Inherit from:').selectOption('Neutral');
  await expect(edit.getByLabel('Name:')).toHaveValue('Sums');
  await edit.getByRole('button', { name: 'OK' }).click();
  await expect(edit).toBeHidden();
  const sums = list.getByRole('option', { name: 'Sums' });
  await expect(sums).toHaveAttribute('aria-selected', 'true');
  expect(await model(page, `d.GetStyleSheetPool().Find('Sums').GetItemSet()`)).toEqual({ ATTR_FONT_WEIGHT: true });
  expect(await item(page, 'Sums', 'ATTR_BACKGROUND')).toBe('#ffffcc');

  await dlg.getByRole('button', { name: 'Apply Style' }).click();
  expect(await model(page, 'd.GetPattern(0, 0, 0).GetStyleName()')).toBe('Sums');

  // edited: renamed, with a border and a background
  await dlg.getByRole('button', { name: 'Edit Style...' }).click();
  const own = page.getByRole('dialog', { name: 'Cell Style: Sums' });
  await own.getByLabel('Name:').fill('Totals');
  await own.getByRole('tab', { name: 'Background' }).click();
  await own.locator('input[name=bg]').fill('#112233');
  await own.getByRole('tab', { name: 'Borders' }).click();
  await expect(own.getByRole('button', { name: 'All Borders' })).toHaveCount(0);
  await own.locator('input[name=b_bottom]').check();
  await own.getByRole('button', { name: 'OK' }).click();
  await expect(own).toBeHidden();
  expect(await model(page, 'd.GetPattern(0, 0, 0).GetStyleName()')).toBe('Totals');
  expect(await model(page, `d.GetPattern(0, 0, 0).GetItem('ATTR_BORDER').bottom !== null && d.GetPattern(0, 0, 0).GetItem('ATTR_BORDER').top === null`)).toBe(true);
  await expect(dlg.getByTestId('style-preview').locator('span')).toHaveCSS('background-color', 'rgb(17, 34, 51)');

  // deleting a used style asks; undo brings it back to its cell
  await dlg.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dlg.getByRole('alert')).toContainText('in use');
  expect(await model(page, `!!d.GetStyleSheetPool().Find('Totals')`)).toBe(true);
  await dlg.getByRole('button', { name: 'Delete anyway' }).click();
  await expect(list.getByRole('option', { name: 'Totals' })).toHaveCount(0);
  expect(await model(page, 'd.GetPattern(0, 0, 0).GetStyleName()')).toBe('Default');
  await dlg.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('cell-input')).toBeFocused();
  await undo(page);
  expect(await model(page, 'd.GetPattern(0, 0, 0).GetStyleName()')).toBe('Totals');
  expect(errors).toEqual([]);
});

test('the keyboard goes through Manage Styles; Escape closes only the style dialog', async ({ page }) => {
  const errors = await fresh(page, 'ribbon');
  // the ribbon leads there, too
  await page.locator('.ribbon').getByRole('button', { name: 'Manage Styles' }).click();
  const dlg = page.getByRole('dialog', { name: 'Manage Styles' });
  await dlg.getByRole('listbox').focus();
  await page.keyboard.press('ArrowDown');
  await expect(dlg.getByRole('option', { name: 'Accent', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  const edit = page.getByRole('dialog', { name: 'Cell Style: Accent' });
  await expect(edit.getByLabel('Name:')).toHaveAttribute('readonly', '');
  await page.keyboard.press('Escape');
  await expect(edit).toBeHidden();
  await expect(dlg).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  expect(errors).toEqual([]);
});

test('New Style from Selection, Update Selected Style', async ({ page }) => {
  const errors = await fresh(page);
  await model(page, `c.view.ApplyAttributes({ ATTR_BACKGROUND: '#abcdef' })`);
  await menu(page, 'New Style from Selection');
  const dlg = page.getByRole('dialog', { name: 'New Style from Selection' });
  await dlg.getByLabel('Name:').fill('Good');
  await page.keyboard.press('Enter');
  await expect(dlg.getByRole('alert')).toContainText('default Style');
  await dlg.getByLabel('Name:').fill('Sky');
  await page.keyboard.press('Enter');
  await expect(dlg).toBeHidden();
  expect(await item(page, 'Sky', 'ATTR_BACKGROUND')).toBe('#abcdef');
  expect(await model(page, 'd.GetPattern(0, 0, 0).GetStyleName()')).toBe('Sky');
  await model(page, 'c.view.ApplyAttributes({ ATTR_FONT_WEIGHT: true })');
  await menu(page, 'Update Selected Style');
  expect(await item(page, 'Sky', 'ATTR_FONT_WEIGHT')).toBe(true);
  expect(errors).toEqual([]);
});

test('conditional formatting previews the style, and makes and edits one in place', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await model(page, `(c.condFormatKey = 0, c.condFormatType = 'condition', c.setDialog('condformat'))`);
  const dlg = page.getByRole('dialog', { name: 'Conditional Formatting' });
  const preview = dlg.getByTestId('cond-preview-0').locator('span');
  await dlg.getByLabel('Apply Style').selectOption('Bad');
  await expect(preview).toHaveCSS('background-color', 'rgb(255, 204, 204)');
  await expect(preview).toHaveCSS('color', 'rgb(204, 0, 0)');
  await dlg.getByLabel('Value', { exact: true }).fill('5');

  await dlg.getByRole('button', { name: 'New Style...' }).click();
  const made = page.getByRole('dialog', { name: 'New Cell Style' });
  await made.getByLabel('Name:').fill('Hit');
  await made.getByRole('tab', { name: 'Background' }).click();
  await made.getByRole('checkbox', { name: 'None' }).uncheck();
  await made.locator('input[name=bg]').fill('#00ff00');
  await made.getByRole('button', { name: 'OK' }).click();
  await expect(made).toBeHidden();
  // the entry has it, and keeps what was entered
  await expect(dlg.getByLabel('Apply Style')).toHaveValue('Hit');
  await expect(dlg.getByLabel('Value', { exact: true })).toHaveValue('5');
  await expect(preview).toHaveCSS('background-color', 'rgb(0, 255, 0)');

  // a second condition with the same style follows its new name
  await dlg.getByRole('button', { name: 'Add' }).click();
  await dlg.getByTestId('cond-0').getByRole('button', { name: 'Edit Style...' }).click();
  const edit = page.getByRole('dialog', { name: 'Cell Style: Hit' });
  await edit.getByLabel('Name:').fill('Match');
  await edit.getByRole('tab', { name: 'Background' }).click();
  await edit.locator('input[name=bg]').fill('#0000ff');
  await edit.getByRole('button', { name: 'OK' }).click();
  await expect(dlg.getByLabel('Apply Style').nth(1)).toHaveValue('Match');
  await expect(preview).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  await dlg.getByTestId('cond-1').getByRole('button', { name: 'Remove' }).click();
  await dlg.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dlg).toBeHidden();
  expect(await model(page, `[...d.GetCondFormList(0)][0].GetEntry(0).GetStyle()`)).toBe('Match');
  expect(errors).toEqual([]);
});

test('the style dialog previews every change before OK', async ({ page }) => {
  const errors = await fresh(page);
  await menu(page, 'Manage Styles');
  const dlg = page.getByRole('dialog', { name: 'Manage Styles' });
  await dlg.getByRole('option', { name: 'Good', exact: true }).click();
  await dlg.getByRole('button', { name: 'New Style...' }).click();
  const edit = page.getByRole('dialog', { name: 'New Cell Style' });
  const preview = edit.getByTestId('sample-preview');
  /** The colour inside the first sample cell, near its top left corner. */
  const color = () => preview.evaluate((el: HTMLCanvasElement) => {
    const k = el.width / el.clientWidth;
    return [...el.getContext('2d')!.getImageData(Math.round(20 * k), Math.round(16 * k), 1, 1).data.slice(0, 3)].join();
  });
  const image = () => preview.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  // what it inherits is shown from the start, and follows another parent
  await expect.poll(color).toBe('204,255,204');
  await edit.getByLabel('Inherit from:').selectOption('Neutral');
  await expect.poll(color).toBe('255,255,204');
  let last = await image();
  const changed = async () => { await expect.poll(async () => (await image()) !== last).toBe(true); last = await image(); };
  await edit.getByRole('tab', { name: 'Numbers' }).click();
  await edit.getByLabel('Category').selectOption('percent');
  await changed();
  await edit.getByRole('tab', { name: 'Font', exact: true }).click();
  await edit.locator('select[name=style]').selectOption('bold');
  await changed();
  await edit.locator('input[name=size]').fill('18');
  await changed();
  await edit.locator('input[name=size]').press('ArrowDown');
  await changed();
  await edit.getByRole('tab', { name: 'Alignment' }).click();
  await edit.locator('input[name=wrap]').check();
  await changed();
  await edit.getByRole('tab', { name: 'Borders' }).click();
  await edit.getByRole('button', { name: 'Box', exact: true }).click();
  await changed();
  await edit.getByRole('tab', { name: 'Background' }).click();
  await edit.getByRole('checkbox', { name: 'None' }).check();
  await expect.poll(color).toBe('255,255,255');
  // Cancel changes nothing
  await edit.getByRole('button', { name: 'Cancel' }).click();
  await expect(edit).toBeHidden();
  expect(await model(page, `!!d.GetStyleSheetPool().Find('Untitled1')`)).toBe(false);
  // Format Cells has none
  await dlg.getByRole('button', { name: 'Close' }).click();
  await page.evaluate("globalThis.__calc.setDialog('formatcells')");
  await expect(page.getByRole('dialog', { name: 'Format Cells' })).toBeVisible();
  await expect(page.getByTestId('sample-preview')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Manage Styles makes, applies, renames and deletes a page style', async ({ page }) => {
  const errors = await fresh(page);
  await menu(page, 'Manage Styles');
  const dlg = page.getByRole('dialog', { name: 'Manage Styles' });
  await dlg.getByRole('tab', { name: 'Page Styles' }).click();
  const list = dlg.getByRole('listbox', { name: 'Page Styles' });
  await expect(list.getByRole('option', { name: 'Default', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(dlg.getByText('Used by: Sheet1')).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();

  await dlg.getByRole('button', { name: 'New Style...' }).click();
  const edit = page.getByRole('dialog', { name: 'New Page Style' });
  await edit.getByLabel('Name:').fill('report');
  await edit.getByRole('button', { name: 'OK' }).click();
  await expect(edit.getByRole('alert')).toHaveText('This name is already in use.');
  await edit.getByLabel('Name:').fill('Poster');
  await edit.getByRole('tab', { name: 'Page', exact: true }).click();
  await edit.locator('select[name=paper]').selectOption('A3');
  await edit.locator('input[name=orient][value=landscape]').check();
  await edit.getByRole('button', { name: 'OK' }).click();
  await expect(edit).toBeHidden();
  await expect(list.getByRole('option', { name: 'Poster' })).toHaveAttribute('aria-selected', 'true');
  await expect(dlg.getByTestId('page-style-preview')).toContainText('A3, Landscape');
  await expect(dlg.getByText('Not used by any sheet')).toBeVisible();
  await dlg.getByRole('button', { name: 'Apply Style' }).click();
  await expect(dlg.getByText('Used by: Sheet1')).toBeVisible();

  // Escape in the style's dialog closes only that
  await list.getByRole('option', { name: 'Poster' }).dblclick();
  const own = page.getByRole('dialog', { name: 'Page Style: Poster' });
  await own.getByLabel('Name:').press('Escape');
  await expect(page.locator('dialog[aria-label="Page Style: Poster"]')).toHaveCount(0); // hidden at once, gone with its close event
  await list.focus();
  await page.keyboard.press('Enter');
  await own.getByLabel('Name:').fill('Wall');
  await own.getByRole('button', { name: 'OK' }).click();
  expect(await model(page, 'd.GetPageStyle(0)')).toBe('Wall');

  await dlg.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dlg.getByRole('alert')).toContainText('in use');
  await dlg.getByRole('button', { name: 'Delete anyway' }).click();
  await expect(list.getByRole('option', { name: 'Wall' })).toHaveCount(0);
  expect(await model(page, 'd.GetPageStyle(0)')).toBe('Default');
  await dlg.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('cell-input')).toBeFocused();
  await undo(page);
  expect(await model(page, 'd.GetPageStyle(0)')).toBe('Wall');
  expect(errors).toEqual([]);
});
