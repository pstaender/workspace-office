import { expect, test, type Page } from '@playwright/test';

/** The colours on a line across the grid: along the right edge (bottom to top) or the bottom edge. */
const edge = (page: Page, side: 'right' | 'bottom') => page.evaluate((side) => {
  const cv = document.querySelector<HTMLCanvasElement>('[data-testid="grid-canvas"]')!, dpr = window.devicePixelRatio || 1;
  const head = Math.round(60 * dpr), off = Math.round(30 * dpr);
  const d = side === 'right' ? cv.getContext('2d')!.getImageData(cv.width - off, head, 1, cv.height - head) : cv.getContext('2d')!.getImageData(Math.round(120 * dpr), cv.height - off, cv.width - Math.round(120 * dpr), 1);
  const s = new Set<string>();
  for (let i = 0; i < d.data.length; i += 4) s.add([...d.data.slice(i, i + 3)].join());
  return [...s];
}, side);

test('nothing of the cells stays beyond the last column and row', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('calc:ui-mode', 'classic'));
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  const box = (await page.getByTestId('grid-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const go = async (cell: string) => { await page.getByTestId('name-box').fill(cell); await page.getByTestId('name-box').press('Enter'); await page.waitForTimeout(150); };
  await go('XFD5');
  for (let i = 0; i < 6; i++) await page.mouse.wheel(3000, 0);
  await page.waitForTimeout(300);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-col.png` });
  expect(await edge(page, 'right')).toEqual(['223,223,222']);
  await go('A1048576');
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(300);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-row.png` });
  expect(await edge(page, 'bottom')).toEqual(['223,223,222']);
  // both, and a sheet from right to left
  await go('XFD1048576');
  for (let i = 0; i < 6; i++) await page.mouse.wheel(3000, 3000);
  await page.waitForTimeout(300);
  expect(await edge(page, 'bottom')).toEqual(['223,223,222']);
  expect(await edge(page, 'right')).toEqual(['223,223,222']);
  await page.evaluate(() => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch('.uno:SheetRightToLeft'));
  await page.waitForTimeout(300);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-rtl.png` });
  expect(await edge(page, 'bottom')).toEqual(['223,223,222']);
});
