import { expect, test, type Page } from '@playwright/test';

const formula = (page: Page, col: number, row: number) => page.evaluate(([c, r]) => (globalThis as unknown as { __calc: { sh: { GetDocument(): { GetFormula(c: number, r: number, t: number): string } } } }).__calc.sh.GetDocument().GetFormula(c, r, 0), [col, row]);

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

test('typing a formula suggests functions with their syntax, in the cell and in the formula bar', async ({ page }) => {
  const errors = await fresh(page);
  const list = page.getByRole('listbox', { name: 'Functions' });

  // In the cell: the functions starting with what was typed, the selected one described.
  await page.keyboard.type('=SU');
  await expect(list).toBeVisible();
  await expect(list.getByRole('option', { name: 'SUM', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('option', { selected: true })).toHaveText('SUM');
  await expect(page.locator('.func-desc')).toContainText('SUM(');
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  // Inside the parentheses: the arguments, the current one marked, with its description.
  await page.keyboard.type('1;');
  const tip = page.getByRole('tooltip');
  await expect(tip.locator('strong')).toHaveText(/Number\s?2/);
  await page.keyboard.type('2)');
  await page.keyboard.press('Enter');
  await expect.poll(() => formula(page, 0, 0)).toBe('=SUM(1,2)');

  // In the formula bar.
  await page.getByTestId('input-line').click();
  await page.keyboard.type('=AVERA');
  await expect(list).toBeVisible();
  await expect(list.getByRole('option', { selected: true })).toHaveText('AVERAGE');
  await page.keyboard.press('Tab');
  await expect(list).toBeHidden();
  await expect(page.getByTestId('input-line')).toHaveValue('=AVERAGE(');
  await expect(page.getByRole('tooltip').locator('strong')).toHaveText(/Number\s?1/);
  await page.keyboard.type('4;6)');
  await page.keyboard.press('Enter');
  await expect.poll(() => formula(page, 0, 1)).toBe('=AVERAGE(4,6)');

  // Escape closes the list and keeps the text.
  await page.keyboard.type('=MA');
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(page.getByTestId('input-line')).toHaveValue('=MA');
  expect(errors).toEqual([]);
});
