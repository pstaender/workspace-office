import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const v = c.view.GetViewData(); const d = c.sh.GetDocument(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((c) => { (globalThis as unknown as { __dispatch(c: string): void }).__dispatch(c); }, cmd);
/** The first column and row of the left, right, top and bottom panes. */
const pos = (page: Page) => model<number[]>(page, '[v.GetPosX(0), v.GetPosX(1), v.GetPosY(0), v.GetPosY(1)]');
const cursor = (page: Page) => page.getByTestId('name-box').inputValue();

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', 'classic'); });
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}
async function goTo(page: Page, ref: string) {
  await page.getByTestId('name-box').fill(ref);
  await page.keyboard.press('Enter');
}
const center = async (page: Page, id: string) => { const b = (await page.getByTestId(id).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

test('Split Window divides the sheet at the cursor in four panes that scroll by themselves', async ({ page }) => {
  const errors = await fresh(page);
  await goTo(page, 'C6');
  await run(page, '.uno:SplitWindow');
  await expect(page.locator('.calc-scroller')).toHaveCount(4);
  expect(await pos(page)).toEqual([0, 2, 0, 5]);

  // the wheel over the top left pane (0) moves the top panes, and the left ones
  const tl = (await page.getByTestId('grid-scroller-0').boundingBox())!;
  await page.mouse.move(tl.x + 30, tl.y + 30);
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await pos(page))[2]).toBeGreaterThan(5);
  expect((await pos(page))[3]).toBe(5);
  await page.mouse.wheel(300, 0);
  await expect.poll(async () => (await pos(page))[0]).toBeGreaterThan(1);
  expect((await pos(page))[1]).toBe(2);

  // a click goes to the cell shown in that pane, which becomes the active one
  const [left, , top] = await pos(page);
  await page.mouse.click(tl.x + 5, tl.y + 5);
  expect(await cursor(page)).toBe(`${String.fromCharCode(65 + left!)}${top! + 1}`);
  expect(await model<number>(page, 'v.GetActivePart()')).toBe(0);
  // typing edits it there
  await page.keyboard.type('x');
  const ed = (await page.getByTestId('cell-input').boundingBox())!;
  expect(Math.abs(ed.x - tl.x)).toBeLessThan(3);
  await page.keyboard.press('Escape');

  // once more removes the split
  await run(page, '.uno:SplitWindow');
  await expect(page.locator('.calc-scroller')).toHaveCount(1);
  expect(await model(page, '[v.GetHSplitMode(), v.GetVSplitMode(), v.GetActivePart()]')).toEqual([0, 0, 2]);
  expect(errors).toEqual([]);
});

test('splits are dragged from the boxes, moved, dragged away, and kept on reload', async ({ page }) => {
  const errors = await fresh(page);
  const grid = (await page.getByTestId('grid-canvas').boundingBox())!;
  const drag = async (id: string, x: number, y: number) => {
    const p = await center(page, id);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move((p.x + x) / 2, (p.y + y) / 2);
    await page.mouse.move(x, y);
    await page.mouse.up();
  };
  await drag('split-h', grid.x + 400, grid.y + 100);
  await expect(page.locator('.calc-scroller')).toHaveCount(2);
  let b = (await page.getByTestId('split-h').boundingBox())!;
  expect(Math.round(b.x - grid.x)).toBe(400);
  await drag('split-v', grid.x + 100, grid.y + 200);
  await expect(page.locator('.calc-scroller')).toHaveCount(4);
  await drag('split-h', grid.x + 300, grid.y + 300);
  b = (await page.getByTestId('split-h').boundingBox())!;
  expect(Math.round(b.x - grid.x)).toBe(300);

  // a selection dragged over the bar goes on in its own pane
  const main = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.move(main.x + 100, main.y + 50);
  await page.mouse.down();
  await page.mouse.move(main.x + 60, main.y + 60);
  const [, right] = await pos(page);
  await page.mouse.move(main.x - 60, main.y + 60);
  await expect.poll(async () => (await pos(page))[1]).toBeLessThan(right!);
  await page.mouse.up();

  await page.keyboard.type('kept');
  await page.keyboard.press('Enter');
  const before = await pos(page);
  const split = () => model<number[]>(page, '[v.GetHSplitMode(), v.GetVSplitMode(), v.GetHSplitPos(), v.GetVSplitPos()]');
  const splitBefore = await split();
  await page.waitForTimeout(1500); // the autosave
  await page.reload();
  await expect(page.locator('#splash')).toBeHidden();
  await expect.poll(() => model<string>(page, 'd.GetString(v.GetCurX(), v.GetCurY() - 1, 0)')).toBe('kept');
  expect(await split()).toEqual(splitBefore);
  expect(await pos(page)).toEqual(before);

  await drag('split-v', grid.x + 100, grid.y + 2);
  await expect(page.locator('.calc-scroller')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('a file keeps its split, and Freeze Rows and Columns freezes it', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const errors = await fresh(page);
  await page.keyboard.type('a');
  await page.keyboard.press('Enter');
  for (const format of ['ods', 'xlsx']) {
    if (await model<number>(page, 'v.GetHSplitMode()') === 0) { await goTo(page, 'C6'); await run(page, '.uno:SplitWindow'); }
    const state = '[v.GetHSplitMode(), v.GetVSplitMode(), v.GetHSplitPos(), v.GetVSplitPos(), v.GetActivePart(), v.GetPosX(0), v.GetPosX(1), v.GetPosY(0), v.GetPosY(1)]';
    const before = await model<number[]>(page, state);
    expect(before.slice(0, 2)).toEqual([1, 1]);
    const download = page.waitForEvent('download');
    await page.evaluate((f) => (globalThis as unknown as { __calc: { download(n: string, f: string): Promise<void> } }).__calc.download('split', f), format);
    const buffer = await (await import('node:fs/promises')).readFile(await (await download).path());
    await run(page, '.uno:SplitWindow');
    expect(await model<number>(page, 'v.GetHSplitMode()')).toBe(0);
    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+o`);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /Open file from this computer/ }).click();
    await (await chooser).setFiles({ name: `split.${format}`, mimeType: 'application/octet-stream', buffer });
    await expect.poll(() => model<number[]>(page, state), format).toEqual(before);
  }
  await run(page, '.uno:FreezePanes');
  expect(await model(page, '[v.GetHSplitMode(), v.GetFixPosX(), v.GetFixPosY()]')).toEqual([2, 2, 5]);
  await expect(page.locator('.calc-scroller')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('frozen cells take clicks, and the wheel over them scrolls the rest', async ({ page }) => {
  const errors = await fresh(page);
  await goTo(page, 'C6');
  await run(page, '.uno:FreezePanes');
  const main = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.click(main.x - 5, main.y - 5);
  expect(await cursor(page)).toBe('B5');
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => (await pos(page))[3]).toBeGreaterThan(8);
  expect((await pos(page))[2]).toBe(0);
  expect(errors).toEqual([]);
});

test('on a right-to-left sheet the first columns\' pane is on the right', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:SheetRightToLeft');
  await goTo(page, 'C1');
  await run(page, '.uno:SplitWindow');
  await expect(page.locator('.calc-scroller')).toHaveCount(2);
  const left = (await page.getByTestId('grid-scroller-2').boundingBox())!, main = (await page.getByTestId('grid-scroller').boundingBox())!;
  expect(left.x).toBeGreaterThan(main.x + main.width);
  await page.mouse.click(left.x + left.width - 25, left.y + 5);
  expect(await cursor(page)).toBe('A1');
  await page.mouse.click(main.x + main.width - 5, main.y + 5);
  expect(await cursor(page)).toBe('C1');
  expect(errors).toEqual([]);
});
