import { expect, test, type Page } from '@playwright/test';

type Calc = { __calc: { sh: { GetDocument(): { GetFormula(c: number, r: number, t: number): string; GetValue(c: number, r: number, t: number): number } } } };
const formula = (page: Page, col: number, row: number) => page.evaluate(([c, r]) => (globalThis as unknown as Calc).__calc.sh.GetDocument().GetFormula(c, r, 0), [col, row]);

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

test('the Function Wizard builds a formula from a chosen function and its arguments', async ({ page }) => {
  const errors = await fresh(page);
  for (const v of ['1', '2', '3']) { await page.keyboard.type(v); await page.keyboard.press('Enter'); }

  // fx in the formula bar opens the wizard on the cursor's cell (A4).
  await page.getByTestId('function-wizard-button').click();
  const dlg = page.getByTestId('function-wizard');
  await expect(dlg).toBeVisible();
  await expect(page.getByTestId('fw-formula')).toHaveValue('=');

  // Search, select and describe a function, then Next adds it with its arguments.
  await page.getByTestId('fw-search').fill('SUM');
  await page.getByTestId('fw-functions').getByRole('treeitem', { name: 'SUM', exact: true }).click();
  await expect(page.getByTestId('fw-description')).toContainText('SUM(');
  await page.getByTestId('fw-next').click();
  await expect(page.getByTestId('fw-parameters')).toBeVisible();
  await expect(page.getByTestId('fw-formula')).toHaveValue('=SUM()');

  await page.getByTestId('fw-arg-0').fill('A1:A3');
  await page.getByTestId('fw-arg-1').fill('4');
  await expect(page.getByTestId('fw-formula')).toHaveValue('=SUM(A1:A3,4)');
  await expect(page.getByTestId('fw-function-result')).toHaveValue('10');
  await expect(page.getByTestId('fw-result')).toHaveValue('10');

  // The structure tab shows the tree.
  await page.getByRole('tab', { name: 'Structure' }).click();
  await expect(page.getByTestId('fw-structure')).toContainText('SUM = 10');

  await dlg.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(() => formula(page, 0, 3)).toBe('=SUM(A1:A3,4)');

  // Insert > Function on an existing formula opens it with its arguments; Cancel changes nothing.
  await page.getByTestId('function-wizard-button').click();
  await expect(page.getByTestId('fw-arg-0')).toHaveValue('A1:A3');
  await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(() => formula(page, 0, 3)).toBe('=SUM(A1:A3,4)');
  expect(errors).toEqual([]);
});
