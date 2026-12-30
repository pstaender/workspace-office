import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__presentation` (the slides are painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; const o = [...c.slide()].find((x) => x.mpChart); const m = o?.mpChart; const g = m?.mxDiagram; return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string, args?: Record<string, number>) => page.evaluate(([cmd, args]) => (globalThis as unknown as { __dispatch: (c: string, a?: Record<string, number>) => boolean }).__dispatch(cmd as string, args as Record<string, number> | undefined), [cmd, args] as const);
const values = (page: Page) => model<string[]>(page, "g.maSeries.map((s) => `${s.GetLabel(0)}: ${s.GetValues().join(' ')}`)");

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (localStorage.getItem('presentation:ui-mode') === null) localStorage.setItem('presentation:ui-mode', 'classic'); });
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}
/** The number of pixels of a colour (r,g,b) on a canvas. */
const pixels = (page: Page, sCanvas: string, rgb: number[]) => page.evaluate(([s, rgb]) => {
  const c = document.querySelector(s as string) as HTMLCanvasElement, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if ((rgb as number[]).every((v, k) => Math.abs(d[i + k]! - v) < 6)) n++;
  return n;
}, [sCanvas, rgb] as const);
const SERIES1 = [0x00, 0x45, 0x86];

test('Insert > Chart: its data table, type and title; undo, cancel, editing by a double click', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await run(page, '.uno:InsertObjectChart');
  await expect(page.getByTestId('chart-dialog')).toBeVisible();
  expect(await values(page)).toEqual(['Column 1: 9.1 2.4 3.1 4.3', 'Column 2: 3.2 8.8 1.5 9.02', 'Column 3: 4.54 9.65 3.7 6.2']);
  expect(await pixels(page, '[data-testid="slide-canvas"]', SERIES1)).toBeGreaterThan(100);

  await page.getByRole('tab', { name: 'Data Table' }).click();
  await page.getByTestId('chart-cell-1-label').fill('North');
  await page.getByTestId('chart-cell-1-0').fill('7.5');
  await page.getByTestId('chart-cell-0-0').fill('Spring');
  await page.getByTestId('chart-cell-3-1').click();
  await page.getByTestId('chart-data-deleteSeries').click();
  await page.getByTestId('chart-data-deleteRow').click();
  expect(await values(page)).toEqual(['North: 7.5 3.1 4.3', 'Column 2: 3.2 1.5 9.02']);
  await page.getByTestId('chart-cell-2-2').click();
  await page.getByTestId('chart-data-insertRow').click();
  await page.getByTestId('chart-cell-0-3').fill('Winter');
  await page.getByTestId('chart-cell-1-3').fill('1');
  await page.getByTestId('chart-cell-2-3').fill('2.');
  expect(await values(page)).toEqual(['North: 7.5 3.1 4.3 1', 'Column 2: 3.2 1.5 9.02 2']);
  expect(await model(page, 'g.mxCategories.getTextualData()')).toEqual(['Spring', 'Row 3', 'Row 4', 'Winter']);

  await page.getByRole('tab', { name: 'Chart Elements' }).click();
  await page.getByTestId('chart-title').fill('Sales');
  await page.getByRole('tab', { name: 'Chart Type' }).click();
  await page.getByTestId('chart-type').selectOption('bar');
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await model(page, '[m.mxTitle.maText, g.mbSwapXAndY, m.maPageFill]')).toEqual(['Sales', true, null]);

  // one undo step inserts it
  await run(page, '.uno:Undo');
  expect(await model(page, 'c.slide().GetObjCount()')).toBe(0);
  await run(page, '.uno:Redo');
  expect(await model(page, 'c.slide().GetObjCount()')).toBe(1);

  // a double click edits it; Escape leaves it as it was
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('chart-dialog')).toBeVisible();
  await page.getByTestId('chart-type').selectOption('pie');
  expect(await model(page, 'g.meChartType')).toContain('Pie');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => model(page, '[g.meChartType, g.mbSwapXAndY]')).toEqual(['com.sun.star.chart2.ColumnChartType', true]);

  // Enter edits the marked chart, too
  await page.keyboard.press('Enter');
  await page.getByTestId('chart-type').selectOption('pie');
  await page.getByRole('button', { name: 'Finish' }).click();
  expect(await model(page, 'g.meChartType')).toContain('Pie');
  await run(page, '.uno:Undo');
  expect(await model(page, 'g.meChartType')).toContain('Column');

  // cancelling a new chart removes it
  await run(page, '.uno:InsertObjectChart');
  expect(await model(page, 'c.slide().GetObjCount()')).toBe(2);
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(await model(page, 'c.slide().GetObjCount()')).toBe(1);
  expect(errors).toEqual([]);
});

test('a chart placeholder takes the chart; it shows in the slide pane, the slide show', async ({ page }) => {
  const errors = await fresh(page);
  // a slide with an empty chart placeholder alone
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await page.evaluate(() => {
    const c = (globalThis as unknown as { __presentation: any }).__presentation;
    const p = c.slide();
    p.CreatePresObj(6, false, p.GetLayoutRect());
    c.notify();
  });
  const kind = await model<number>(page, 'c.slide().GetPresObjKind(c.slide().GetObj(0))');
  expect(kind).toBe(6);
  const at = await model<number[]>(page, '(() => { const r = c.slide().GetObj(0).GetLogicRect(); return [r.Center().X() / c.slide().GetWidth(), r.Center().Y() / c.slide().GetHeight()]; })()');
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  await page.mouse.dblclick(box.x + at[0]! * box.width, box.y + at[1]! * box.height);
  await expect(page.getByTestId('chart-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Finish' }).click();
  expect(await model(page, '[c.slide().GetObjCount(), c.slide().GetPresObjKind(o), o.IsEmptyPresObj()]')).toEqual([1, 6, false]);
  await expect.poll(() => pixels(page, '.slide-pane canvas', SERIES1)).toBeGreaterThan(5);
  await run(page, '.uno:Presentation');
  await expect.poll(() => pixels(page, '[data-testid="slide-show"] canvas', SERIES1)).toBeGreaterThan(1000);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
