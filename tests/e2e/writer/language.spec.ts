import { expect, test, type Page } from '@playwright/test';

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('writer:ui-mode') === null) localStorage.setItem('writer:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}

test('Tools > Options > Languages sets the user interface language, after a restart', async ({ page }) => {
  const errors = await fresh(page);
  await expect(page.getByRole('menuitem', { name: 'File', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Tools', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Options/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Options' });
  await dialog.getByRole('tab', { name: 'Languages' }).click();
  const select = dialog.getByLabel('User interface');
  await expect(select).toHaveValue('auto');
  await expect(select.locator('option').first()).toHaveText('Default - English (United States)');
  await select.selectOption('fr');
  await dialog.getByRole('button', { name: 'OK' }).click();
  // svtools' RestartDialog: Restart Later keeps the language until the next start.
  const query = page.getByRole('dialog', { name: /^Restart / });
  await expect(query).toContainText('UI language');
  await query.getByRole('button', { name: 'Restart Now' }).click();
  await expect(page.getByRole('menuitem', { name: 'Fichier', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  // LibreOffice's labels, and the web version's own texts (fr.ts).
  await page.getByRole('menuitem', { name: 'Fichier', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /^Télécharger sous/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: 'Outils', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Options/ }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByRole('tab', { name: 'Langues' }).click();
  await expect(options.getByLabel('Interface utilisateur')).toHaveValue('fr');
  // Back to the browser's language.
  await options.getByLabel('Interface utilisateur').selectOption('auto');
  await options.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('dialog', { name: /^Redémarrer / }).getByRole('button', { name: 'Redémarrer ultérieurement' }).click();
  expect(await page.evaluate(() => localStorage.getItem('officetab:ui-language'))).toBe('auto');
  expect(errors).toEqual([]);
});

test.describe('in a German browser', () => {
  test.use({ locale: 'de-DE' });
  test('the menus, the ribbon and the dialogs are German', async ({ page }) => {
    const errors = await fresh(page);
    await expect(page.getByRole('menuitem', { name: 'Datei', exact: true })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Extras', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Optionen/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Optionen' });
    await dialog.getByRole('tab', { name: 'Sprachen' }).click();
    await expect(dialog.getByLabel('Benutzeroberfläche').locator('option').first()).toHaveText('Standard - Deutsch');
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    // The ribbon's tabs (notebookbar.ui's labels).
    await page.evaluate(() => localStorage.setItem('writer:ui-mode', 'ribbon'));
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Start', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Einfügen', exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
