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

async function type(page: Page, ref: string, text: string) {
  await select(page, ref);
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

test('Protect Sheet: protected cells refuse input, unprotected ones take it, the password unprotects', async ({ page }) => {
  const errors = await fresh(page);
  await type(page, 'A1', '1');
  // B1 unprotected through the Cell Protection toggle
  await select(page, 'B1');
  expect(await model<boolean>(page, 'c.view.GetSelectionPattern().GetItem("ATTR_PROTECTION").bProtection')).toBe(true);
  await run(page, '.uno:CellProtection');
  expect(await model<boolean>(page, 'c.view.GetSelectionPattern().GetItem("ATTR_PROTECTION").bProtection')).toBe(false);

  await run(page, '.uno:Protect');
  const dlg = page.getByRole('dialog', { name: 'Protect Sheet' });
  await dlg.getByTestId('protect-password1').fill('pw');
  // OK waits for the confirmation
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled();
  await dlg.getByTestId('protect-password2').fill('pw');
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect(await model<boolean>(page, 'd.IsTabProtected(0)')).toBe(true);
  await expect(page.getByTestId('sheet-lock')).toBeVisible();
  // closing the dialog gives the focus back to the grid
  await expect(page.getByTestId('cell-input')).toBeFocused();

  // A1 is protected
  await select(page, 'A1');
  await page.keyboard.type('5');
  await expect(page.getByRole('alert')).toContainText('Protected cells can not be modified.');
  expect(await model<number>(page, 'd.GetValue(0, 0, 0)')).toBe(1);
  // B1 is not
  await type(page, 'B1', '7');
  expect(await model<number>(page, 'd.GetValue(1, 0, 0)')).toBe(7);
  // and sheets cannot be deleted
  expect(await run(page, '.uno:Remove')).toBe(false);

  // Select Unprotected Cells
  await run(page, '.uno:SelectUnprotectedCells');
  expect(await model<boolean[]>(page, '[v.GetMarkData().IsCellMarked(1, 0), v.GetMarkData().IsCellMarked(0, 0)]')).toEqual([true, false]);

  // a wrong password keeps the protection
  await run(page, '.uno:Protect');
  const pw = page.getByRole('dialog', { name: 'Unprotect Sheet' });
  await pw.getByTestId('protect-password').fill('wrong');
  await pw.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('alert')).toContainText('Incorrect Password');
  expect(await model<boolean>(page, 'd.IsTabProtected(0)')).toBe(true);
  await run(page, '.uno:Protect');
  await pw.getByTestId('protect-password').fill('pw');
  await pw.getByRole('button', { name: 'OK' }).click();
  expect(await model<boolean>(page, 'd.IsTabProtected(0)')).toBe(false);
  await expect(page.getByTestId('sheet-lock')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Protect Spreadsheet Structure disables the sheet commands', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:ToolProtectionDocument');
  const dlg = page.getByRole('dialog', { name: 'Protect Spreadsheet Structure' });
  await dlg.getByTestId('protect-password').fill('');
  await dlg.getByRole('button', { name: 'OK' }).click();
  expect(await model<boolean>(page, 'd.IsDocProtected()')).toBe(true);
  expect(await run(page, '.uno:Insert')).toBe(false);
  expect(await run(page, '.uno:RenameTable')).toBe(false);
  await expect(page.locator('.sheet-add')).toBeDisabled();
  // without a password, the command unprotects at once
  await run(page, '.uno:ToolProtectionDocument');
  expect(await model<boolean>(page, 'd.IsDocProtected()')).toBe(false);
  expect(errors).toEqual([]);
});

test('Format Cells > Cell Protection hides formulas on a protected sheet', async ({ page }) => {
  const errors = await fresh(page);
  await type(page, 'A1', '=1+2');
  await select(page, 'A1');
  await run(page, '.uno:FormatCellDialog');
  const dlg = page.getByRole('dialog', { name: 'Format Cells' });
  await dlg.getByRole('tab', { name: 'Cell Protection' }).click();
  await dlg.getByLabel('Hide formula').check();
  await dlg.getByRole('button', { name: 'OK' }).click();
  await run(page, '.uno:Protect');
  await page.getByRole('dialog', { name: 'Protect Sheet' }).getByRole('button', { name: 'OK' }).click();
  await select(page, 'B1');
  await select(page, 'A1');
  expect(await model<string>(page, 'c.inputLineText()')).toBe('');
  expect(errors).toEqual([]);
});
