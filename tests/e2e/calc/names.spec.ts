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

async function typeRows(page: Page, rows: string[][]) {
  for (const r of rows) {
    for (let i = 0; i < r.length; i++) { await page.keyboard.type(r[i]!); await page.keyboard.press(i < r.length - 1 ? 'Tab' : 'Enter'); }
  }
}

test('Define, Manage, Insert and Create names', async ({ page }) => {
  const errors = await fresh(page);
  await typeRows(page, [['Jan', 'Feb'], ['1', '2'], ['3', '4']]);

  // Define: the selection is the range
  await select(page, 'A2:A3');
  await run(page, '.uno:AddName');
  const def = page.getByRole('dialog', { name: 'Define Name' });
  await expect(def).toBeVisible();
  await expect(def.getByTestId('name-expr')).toHaveValue('$Sheet1.$A$2:$A$3');
  await def.getByTestId('name-name').fill('B5');
  await expect(def.getByRole('button', { name: 'Add' })).toBeDisabled();
  await def.getByTestId('name-name').fill('first');
  await def.getByRole('button', { name: 'Add' }).click();
  await expect(def).toBeHidden();

  await select(page, 'D1');
  await page.keyboard.type('=SUM(first)');
  await page.keyboard.press('Enter');
  expect(await model<string>(page, 'd.GetString(3, 0, 0)')).toBe('4');

  // Manage: rename; the formula follows; undo
  await run(page, '.uno:DefineName');
  const mng = page.getByRole('dialog', { name: 'Manage Names' });
  await expect(mng).toBeVisible();
  await expect(mng.getByRole('row', { name: /first/ })).toBeVisible();
  await mng.getByTestId('name-name').fill('jan_values');
  await mng.getByRole('button', { name: 'OK' }).click();
  await expect(mng).toBeHidden();
  expect(await model<string>(page, 'd.GetFormula(3, 0, 0)')).toBe('=SUM(jan_values)');
  await run(page, '.uno:Undo');
  expect(await model<string>(page, 'd.GetFormula(3, 0, 0)')).toBe('=SUM(first)');

  // Create from the top row
  await select(page, 'A1:B3');
  await run(page, '.uno:CreateNames');
  const cr = page.getByRole('dialog', { name: 'Create Names' });
  await expect(cr.getByRole('checkbox', { name: 'Top row' })).toBeChecked();
  await cr.getByRole('button', { name: 'OK' }).click();
  await expect(cr).toBeHidden();
  expect(await model<string>(page, 'd.GetRangeName().findByUpperName("FEB").GetSymbol()')).toBe('$Sheet1.$B$2:$B$3');

  // Insert: a name into the formula being typed
  await select(page, 'E1');
  await page.keyboard.type('=SUM(');
  await run(page, '.uno:InsertName');
  const ins = page.getByRole('dialog', { name: 'Paste Names' });
  await ins.getByRole('row', { name: /Feb/ }).click();
  await ins.getByRole('button', { name: 'Paste', exact: true }).click();
  await expect(ins).toBeHidden();
  await expect(page.getByTestId('cell-input')).toBeFocused();
  await page.keyboard.type(')');
  await page.keyboard.press('Enter');
  expect(await model<string>(page, 'd.GetFormula(4, 0, 0)')).toBe('=SUM(Feb )');
  expect(await model<string>(page, 'd.GetString(4, 0, 0)')).toBe('6');

  // Paste All lists the names
  await select(page, 'G1');
  await run(page, '.uno:SheetInsertName');
  await ins.getByRole('button', { name: 'Paste All' }).click();
  expect(await model<string[]>(page, '[0,1,2].map((r) => d.GetString(6, r, 0))')).toEqual(['Feb', 'first', 'Jan']);
  expect(errors).toEqual([]);
});
