// The colour of the grid lines: the theme's, unless one is chosen in the options.
import { expect, test, type Page } from '@playwright/test';

/** The commonest colours of a strip across the grid lines of empty cells (F10 to H14). */
const colours = (page: Page) => page.evaluate(() => {
  const c = (globalThis as any).__calc, v = c.view.GetViewData();
  const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="grid-canvas"]')!;
  const scroller = document.querySelector('[data-testid="grid-scroller"]')!.getBoundingClientRect(), r = canvas.getBoundingClientRect();
  const f = canvas.width / r.width, a = v.GetScrPos(5, 9, v.GetActivePart(), true), b = v.GetScrPos(7, 13, v.GetActivePart(), true);
  const d = canvas.getContext('2d')!.getImageData(Math.round((scroller.x - r.x + a.X) * f), Math.round((scroller.y - r.y + a.Y) * f), Math.round((b.X - a.X) * f), Math.round((b.Y - a.Y) * f)).data;
  const n = new Map<string, number>();
  for (let i = 0; i < d.length; i += 4) { const k = [d[i], d[i + 1], d[i + 2]].join(); n.set(k, (n.get(k) ?? 0) + 1); }
  return [...n].sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k]) => k);
});

test('the grid lines are subtle in both themes, and a chosen colour is used in both', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  await expect.poll(() => colours(page)).toEqual(['255,255,255', '224,224,224']);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => colours(page)).toEqual(['30,31,34', '60,63,68']);
  await page.screenshot({ path: 'test-results/calc-dark-grid.png' });
  await page.evaluate(() => { const c = (globalThis as any).__calc; c.view.GetViewData().GetOptions().SetGridColor('#ff0000', ''); c.notify(); });
  await expect.poll(() => colours(page)).toEqual(['30,31,34', '255,0,0']);
});
