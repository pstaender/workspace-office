import { expect, test, type Page } from '@playwright/test';

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('calc:ui-mode', 'classic'));
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}
async function type(page: Page, cells: string[]) {
  for (const s of cells) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
}
async function dataMenu(page: Page, name: RegExp) {
  await page.getByRole('menuitem', { name: 'Data', exact: true }).click();
  await page.getByRole('menuitem', { name }).click();
}
/** The cell's content, through the formula bar. */
async function cell(page: Page, address: string, content: string) {
  const box = page.getByTestId('name-box');
  await box.fill(address);
  await box.press('Enter');
  await expect(page.getByTestId('input-line')).toHaveText(content);
}

test('Data > Consolidate adds two ranges', async ({ page }) => {
  const errors = await open(page);
  await type(page, ['1', '2', '10', '20']);
  await dataMenu(page, /^Consolidate/);
  await page.getByTestId('cons-area').fill('A1:A2');
  await page.getByTestId('cons-add').click();
  await page.getByTestId('cons-area').fill('A3:A4');
  await page.getByTestId('cons-add').click();
  await expect(page.getByTestId('cons-areas').locator('option')).toHaveCount(2);
  await page.getByTestId('cons-dest').fill('C1');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-cons.png` });
  await page.getByRole('button', { name: 'OK' }).click();
  await cell(page, 'C1', '11');
  await cell(page, 'C2', '22');
  expect(errors).toEqual([]);
});

test('Data > Handle Duplicate Records removes repeated rows', async ({ page }) => {
  const errors = await open(page);
  await type(page, ['7', '8', '7', '9']);
  await page.keyboard.press('ArrowUp');
  await dataMenu(page, /^Duplicates/);
  await expect(page.getByTestId('dup-list').locator('label')).toHaveCount(1);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-dup.png` });
  await page.getByRole('button', { name: 'OK' }).click();
  await cell(page, 'A3', '9');
  await cell(page, 'A4', '');
  expect(errors).toEqual([]);
});

test('Advanced Filter copies its result to a single cell', async ({ page }) => {
  const errors = await open(page);
  await type(page, ['n', '1', '2', '3']);
  const box = page.getByTestId('name-box');
  await box.fill('C1');
  await box.press('Enter');
  await page.getByTestId('cell-input').focus();
  await type(page, ['n', '>1']);
  await box.fill('A1');
  await box.press('Enter');
  await page.evaluate(() => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch('.uno:DataFilterSpecialFilter'));
  await page.getByTestId('filter-area').fill('C1:C2');
  await page.getByRole('checkbox', { name: 'Copy results to' }).check();
  await page.locator('input[name=dest]').fill('E1');
  await page.getByRole('button', { name: 'OK' }).click();
  await cell(page, 'E2', '2');
  await cell(page, 'E3', '3');
  expect(errors).toEqual([]);
});

test('Data > Multiple Operations calculates a formula for several values', async ({ page }) => {
  const errors = await open(page);
  await type(page, ['2', '=A1*10', '3', '4', '5']);
  const box = page.getByTestId('name-box');
  await box.fill('A3:B5');
  await box.press('Enter');
  await dataMenu(page, /^Multiple Operations/);
  await page.getByTestId('tabop-formulas').fill('A2');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('Neither row or column specified.')).toBeVisible();
  await page.getByTestId('tabop-col').fill('A1');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tabop.png` });
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByTestId('tabop-col')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tabop2.png` });
  await cell(page, 'B5', '=MULTIPLE.OPERATIONS(A$2,$A$1,$A5)');
  await page.keyboard.press('ControlOrMeta+z');
  await cell(page, 'B5', '');
  expect(errors).toEqual([]);
});
