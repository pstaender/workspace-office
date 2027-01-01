import { expect, test } from '@playwright/test';
import upstream from '../../../upstream.json' with { type: 'json' };

test('the Start Center lists the apps and opens Writer', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Workspace Office' })).toBeVisible();
  await expect(page.getByText(`based on LibreOffice v${upstream.version}`, { exact: true })).toBeVisible();
  // the apps' names alone, without descriptions
  await expect(page.getByRole('listitem')).toHaveText(['Writer Document', 'Calc Spreadsheet', 'Presentation']);
  await page.getByRole('link', { name: /Writer Document/ }).click();
  await expect(page).toHaveURL(/\/writer\/$/);
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the Start Center opens Calc', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.getByRole('link', { name: /Calc Spreadsheet/ }).click();
  await expect(page).toHaveURL(/\/calc\/$/);
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  expect(errors).toEqual([]);
});
