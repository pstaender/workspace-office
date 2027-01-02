import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const v = c.view.GetViewData(); const d = c.sh.GetDocument(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((c) => { (globalThis as unknown as { __dispatch(c: string): void }).__dispatch(c); }, cmd);

/** A sheet with values in A1:C120, in the page break view. */
async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', 'classic'); });
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  await page.evaluate('(() => { const d = globalThis.__calc.sh.GetDocument(); for (let c = 0; c < 3; c++) for (let r = 0; r < 120; r++) d.SetValue(c, r, 0, r + 1); })()');
  await run(page, '.uno:PagebreakMode');
  await page.getByTestId('cell-input').focus();
  return errors;
}
/** The point at a cell's top left corner in the window. */
async function at(page: Page, col: number, row: number, dx = 0, dy = 0) {
  const b = (await page.getByTestId('grid-scroller').boundingBox())!;
  const p = await model<{ X: number; Y: number }>(page, `v.GetScrPos(${col}, ${row}, v.GetActivePart(), true)`);
  return { x: b.x + p.X + dx, y: b.y + p.Y + dy };
}
async function drag(page: Page, a: { x: number; y: number }, b: { x: number; y: number }, drop = true) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  if (drop) await page.mouse.up();
}
const breaks = (page: Page) => model<number[]>(page, 'd.GetRowManualBreaks(0)');
const cursor = (page: Page) => page.getByTestId('grid-scroller').evaluate((e) => getComputedStyle(e).cursor);
const range = (page: Page) => model<string | null>(page, "d.GetPrintRangeCount(0) ? d.GetPrintRange(0, 0).Format(d, 0x8000) : null");

test('the edges of the print range are dragged in the page break view', async ({ page }) => {
  const errors = await open(page);
  const edge = await at(page, 3, 5, -2, 8);
  await page.mouse.move(edge.x, edge.y);
  await expect.poll(() => cursor(page)).toBe('ew-resize');
  // Escape cancels the drag
  await drag(page, edge, await at(page, 2, 5, 0, 8), false);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await range(page)).toBeNull();
  await drag(page, edge, await at(page, 2, 5, 0, 8));
  expect(await range(page)).toBe('A1:B120');
  await run(page, '.uno:Undo');
  expect(await range(page)).toBeNull();
  // the cells in between are selected as before
  const cell = await at(page, 1, 5, 30, 10);
  await page.mouse.click(cell.x, cell.y);
  await expect(page.getByTestId('name-box')).toHaveValue('B6');
  expect(errors).toEqual([]);
});

test('a page break is dragged, scrolling at the edge; a larger page is scaled down', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('name-box').fill('A10');
  await page.keyboard.press('Enter');
  await run(page, '.uno:InsertRowBreak');
  expect(await breaks(page)).toEqual([9]);
  const from = await at(page, 1, 9, 20);
  await page.mouse.move(from.x, from.y);
  await expect.poll(() => cursor(page)).toBe('ns-resize');
  await drag(page, from, await at(page, 1, 5, 20));
  expect(await breaks(page)).toEqual([5]);

  // held below the sheet it scrolls on
  const b = (await page.getByTestId('grid-canvas').boundingBox())!;
  await drag(page, await at(page, 1, 5, 20), { x: from.x, y: b.y + b.height + 5 }, false);
  await expect.poll(() => model<number>(page, 'v.GetPosY(1)')).toBeGreaterThan(50);
  // back over the sheet the scrolling stops, before the next position is taken
  await page.mouse.move(from.x, b.y + b.height / 2);
  const to = await at(page, 1, 70, 20);
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  expect(await breaks(page)).toEqual([70]);
  const scale = "d.GetStyleSheetPool().Find(d.GetPageStyle(0), 'Page').GetItem('ATTR_PAGE_SCALE')";
  expect(await model<number>(page, scale)).toBeLessThan(100);
  expect(await model<number>(page, 'c.view.GetPageBreakData().GetData(0).GetPageEndY()[0]')).toBe(69);

  // the page break view's context menu has Reset Scale
  const cell = await at(page, 1, 75, 30, 10);
  await page.mouse.click(cell.x, cell.y, { button: 'right' });
  await page.getByText('Reset Scale', { exact: true }).click();
  expect(await model<number>(page, scale)).toBe(100);
  await run(page, '.uno:Undo');
  await run(page, '.uno:Undo');
  expect(await breaks(page)).toEqual([5]);
  expect(await model<number>(page, scale)).toBe(100);
  expect(errors).toEqual([]);
});
