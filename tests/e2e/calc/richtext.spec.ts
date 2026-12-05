import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__calc` (the cells are painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
/** The character attribute runs of a cell's first paragraph (null: not an edit cell). */
const runs = (page: Page, col: number, row: number) => model<{ nStart: number; nEnd: number; aAttribs: Record<string, unknown> }[] | null>(page, `(() => { const e = d.GetEditText({ Col: () => ${col}, Row: () => ${row}, Tab: () => 0 }); return e ? e.GetParagraph(0).maCharAttribs : null; })()`);
const cell = (page: Page, col: number, row: number) => model<string>(page, `d.GetString(${col}, ${row}, 0)`);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}

/** A point in a cell, in page coordinates (dx from its left edge). */
async function cellPoint(page: Page, nCol: number, nRow: number, dx: number): Promise<[number, number]> {
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  const [x, y, h] = await model<[number, number, number]>(page, `(() => { const p = v.GetScrPos(${nCol}, ${nRow}, v.GetActivePart(), true); const s = v.GetMergeSizePixel(${nCol}, ${nRow}); return [p.X, p.Y, s.rSizeYPix]; })()`);
  return [box.x + x + dx, box.y + y + h / 2];
}

test('part of a cell\'s text is formatted while editing, and the format survives editing', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('hello world');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('F2');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press(`${mod}+b`);
  // the toolbar shows the selection's state
  expect(await model<boolean>(page, 'c.editAttribs().ATTR_FONT_WEIGHT')).toBe(true);
  await page.keyboard.press('Enter');
  expect(await runs(page, 0, 0)).toEqual([{ nStart: 6, nEnd: 11, aAttribs: { ATTR_FONT_WEIGHT: true } }]);
  // the cell itself is not bold
  expect(await model<boolean>(page, 'd.GetPattern(0, 0, 0).GetItem("ATTR_FONT_WEIGHT")')).toBe(false);
  // editing the text keeps the bold word
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('F2');
  await page.keyboard.press('Home');
  await page.keyboard.type('oh ');
  await page.keyboard.press('Enter');
  expect(await cell(page, 0, 0)).toBe('oh hello world');
  expect(await runs(page, 0, 0)).toEqual([{ nStart: 9, nEnd: 14, aAttribs: { ATTR_FONT_WEIGHT: true } }]);
  // undo goes back to the earlier formatted text
  await page.keyboard.press(`${mod}+z`);
  expect(await cell(page, 0, 0)).toBe('hello world');
  await page.locator('.calc-grid').screenshot({ path: 'test-results/calc-richtext.png' });
  expect(errors).toEqual([]);
});

test('Insert > Hyperlink puts a link into the cell, which opens with Ctrl+click', async ({ page }) => {
  const errors = await fresh(page);
  await page.evaluate(() => { (globalThis as unknown as { opened: string[] }).opened = []; window.open = ((u: string) => { (globalThis as unknown as { opened: string[] }).opened.push(u); return null; }) as typeof window.open; });
  await run(page, '.uno:HyperlinkDialog');
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('URL').fill('example.org');
  await dlg.getByLabel('Text').fill('Example');
  await dlg.getByRole('button', { name: 'OK' }).click();
  expect(await cell(page, 0, 0)).toBe('Example');
  expect(await runs(page, 0, 0)).toEqual([{ nStart: 0, nEnd: 7, aAttribs: { URL: 'https://example.org' } }]);
  // a plain click selects the cell; Ctrl+click opens the link
  await page.keyboard.press('ArrowDown');
  const [x, y] = await cellPoint(page, 0, 0, 10);
  await page.mouse.click(x, y);
  expect(await model<number>(page, 'v.GetCurY()')).toBe(0);
  expect(await page.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual([]);
  await page.keyboard.down(mod);
  await page.mouse.click(x, y);
  await page.keyboard.up(mod);
  expect(await page.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual(['https://example.org']);
  // Remove Hyperlink keeps the text
  await run(page, '.uno:RemoveHyperlink');
  expect(await cell(page, 0, 0)).toBe('Example');
  expect(await runs(page, 0, 0)).toBeNull();
  expect(errors).toEqual([]);
});

test('a link into the document goes to its cell', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:HyperlinkDialog');
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('URL').fill('#C5');
  await dlg.getByLabel('Text').fill('to C5');
  await dlg.getByRole('button', { name: 'OK' }).click();
  await run(page, '.uno:OpenHyperlinkOnCursor');
  expect(await model<[number, number]>(page, '[v.GetCurX(), v.GetCurY()]')).toEqual([2, 4]);
  expect(errors).toEqual([]);
});
