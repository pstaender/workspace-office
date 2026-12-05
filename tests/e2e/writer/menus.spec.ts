import { expect, test, type Page } from '@playwright/test';

/** A menu entry with a submenu, by its label (its accessible name holds the submenu's too). */
const sub = (page: Page, name: string) => page.locator('.menu-item.has-sub:visible').filter({ has: page.locator(':scope > .menu-label', { hasText: new RegExp(`^${name}$`) }) }).first();
/** The rectangle of the submenu an entry opens, and the window's size. */
const fits = (page: Page, name: string) => sub(page, name).evaluate((li) => {
  const r = li.querySelector(':scope > .menu-popup')!.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: innerHeight, width: innerWidth };
});

test.describe('in a low window', () => {
  test.use({ viewport: { width: 1100, height: 520 } });
  test('the ribbon menu\'s submenus stay in the window, scrolling when taller than it', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem('writer:ui-mode', 'ribbon'));
    await page.goto('./');
    await expect(page.locator('#splash')).toBeHidden();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    for (const name of ['Tools', 'Format', 'Insert', 'Help']) {
      await sub(page, name).hover();
      const r = await fits(page, name);
      expect(r.top, name).toBeGreaterThanOrEqual(0);
      expect(r.bottom, name).toBeLessThanOrEqual(r.height);
      expect(r.right, name).toBeLessThanOrEqual(r.width);
      expect(r.left, name).toBeGreaterThanOrEqual(0);
    }
    expect(errors).toEqual([]);
  });

  test('the classic menus\' submenus stay in the window', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('writer:ui-mode', 'classic'));
    await page.goto('./');
    await expect(page.locator('#splash')).toBeHidden();
    await page.getByRole('menuitem', { name: 'Format', exact: true }).click();
    for (const name of ['Text', 'Spacing', 'Align Text', 'Lists']) {
      const item = sub(page, name);
      if (!(await item.count())) continue;
      await item.hover();
      const r = await fits(page, name);
      expect(r.bottom, name).toBeLessThanOrEqual(r.height);
      expect(r.top, name).toBeGreaterThanOrEqual(0);
    }
  });
});

test.describe('in a window lower than a submenu', () => {
  test.use({ viewport: { width: 1100, height: 320 } });
  test('the submenu fills the window\'s height and scrolls', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('writer:ui-mode', 'ribbon'));
    await page.goto('./');
    await expect(page.locator('#splash')).toBeHidden();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await sub(page, 'Tools').hover();
    const r = await fits(page, 'Tools');
    expect(r.top).toBeGreaterThanOrEqual(0);
    expect(r.bottom).toBeLessThanOrEqual(r.height);
    const popup = sub(page, 'Tools').locator(':scope > .menu-popup');
    expect(await popup.evaluate((u) => u.scrollHeight > u.clientHeight)).toBe(true);
    // The last entry is reached by scrolling, with the submenu staying open.
    const last = popup.locator(':scope > .menu-item').last();
    await last.scrollIntoViewIfNeeded();
    await last.hover();
    await expect(last).toBeVisible();
    await page.screenshot({ path: '/private/tmp/claude-501/s/770533247777/scratchpad/menu-scroll.png' });
  });
});
