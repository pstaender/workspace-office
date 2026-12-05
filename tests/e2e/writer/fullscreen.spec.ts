import { expect, test, type Page } from '@playwright/test';

const inFullScreen = (page: Page) => page.evaluate(() => !!document.fullscreenElement);

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('writer:ui-mode') === null) localStorage.setItem('writer:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('document-input').focus();
  return errors;
}

test('View > Full Screen hides the bars until the Full Screen toolbar or the browser ends it', async ({ page }) => {
  const errors = await fresh(page);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Full Screen/ }).click();
  const bar = page.getByRole('toolbar', { name: 'Full Screen' });
  await expect(bar).toBeVisible();
  await expect(page.getByRole('menubar')).toHaveCount(0);
  await expect(page.locator('.statusbar')).toHaveCount(0);
  await expect(page.locator('.formula-bar')).toHaveCount(0);
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  await expect.poll(() => inFullScreen(page)).toBe(true);

  // Escape is the document's: it does not end full screen.
  await page.keyboard.press('Escape');
  await expect(bar).toBeVisible();
  expect(await inFullScreen(page)).toBe(true);

  // The toolbar's button ends it.
  await bar.getByRole('button').click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('.statusbar')).toBeVisible();
  await expect.poll(() => inFullScreen(page)).toBe(false);

  // Leaving the browser's full screen (its own control) brings the bars back too.
  expect(await page.evaluate(() => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch('.uno:FullScreen'))).toBe(true);
  await expect(bar).toBeVisible();
  await expect.poll(() => inFullScreen(page)).toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole('menubar')).toBeVisible();
  expect(errors).toEqual([]);
});
