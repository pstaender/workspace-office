import { expect, test } from '@playwright/test';

test('Calc shows the user interface language set for the suite', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('calc:ui-mode', 'classic');
    localStorage.setItem('officetab:ui-language', 'es');
  });
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Archivo', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Hoja', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
