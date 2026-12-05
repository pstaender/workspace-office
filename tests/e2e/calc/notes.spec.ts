import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__calc`. */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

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

/** The centre of a cell in page coordinates. */
async function cellCenter(page: Page, nCol: number, nRow: number): Promise<[number, number]> {
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  const [x, y, w, h] = await model<[number, number, number, number]>(page, `(() => { const p = v.GetScrPos(${nCol}, ${nRow}, v.GetActivePart(), true); const s = v.GetMergeSizePixel(${nCol}, ${nRow}); return [p.X, p.Y, s.rSizeXPix, s.rSizeYPix]; })()`);
  return [box.x + x + w / 2, box.y + y + h / 2];
}

test('Comments: insert, edit in the caption, hover, show and hide, delete, undo', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('Value');
  await page.keyboard.press('Enter');
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');

  // the cell's context menu offers Insert Comment
  const [x, y] = await cellCenter(page, 0, 0);
  await page.mouse.click(x, y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert Comment' }).click();
  const editor = page.getByTestId('note-editor');
  await expect(editor).toBeVisible();
  await expect(editor).toBeFocused();
  await page.keyboard.type('Check this value');
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  expect(await model<string>(page, 'd.GetNote(0, 0, 0).GetText()')).toBe('Check this value');
  expect(await model<string>(page, 'd.GetNote(0, 0, 0).GetAuthor()')).toBe('Unknown Author');
  expect(await model<boolean>(page, 'd.GetNote(0, 0, 0).IsCaptionShown()')).toBe(false);

  // the mouse over the cell shows the caption for a while
  await page.mouse.move(x, y);
  await expect.poll(() => model<string | null>(page, 'c.noteOverlay ? c.noteOverlay.aPos.Format(1) : null')).not.toBeNull();
  const [x2, y2] = await cellCenter(page, 3, 6);
  await page.mouse.move(x2, y2);
  await expect.poll(() => model<unknown>(page, 'c.noteOverlay')).toBeNull();

  // Sheet > Cell Comment > Edit Comment changes the text
  await page.getByTestId('cell-input').focus();
  await run(page, '.uno:EditAnnotation');
  await expect(editor).toHaveValue('Check this value');
  await editor.press(`${mod}+a`);
  await page.keyboard.type('Changed');
  await page.getByTestId('cell-input').focus();
  await expect(editor).toBeHidden();
  expect(await model<string>(page, 'd.GetNote(0, 0, 0).GetText()')).toBe('Changed');

  // Show Comment keeps the caption shown; undo hides it again
  await run(page, '.uno:ShowNote');
  expect(await model<boolean>(page, 'd.GetNote(0, 0, 0).IsCaptionShown()')).toBe(true);
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(`${mod}+z`);
  expect(await model<boolean>(page, 'd.GetNote(0, 0, 0).IsCaptionShown()')).toBe(false);
  await page.keyboard.press(`${mod}+z`);
  expect(await model<string>(page, 'd.GetNote(0, 0, 0).GetText()')).toBe('Check this value');

  // View > Comments shows all of them
  await run(page, '.uno:ShowAnnotations');
  expect(await model<boolean>(page, 'd.GetNote(0, 0, 0).IsCaptionShown()')).toBe(true);
  // a double-click on the shown caption edits it
  const cap = await model<[number, number]>(page, `(() => { const p = v.GetScrPos(1, 0, v.GetActivePart(), true); return [p.X, p.Y]; })()`);
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.dblclick(box.x + cap[0] + 30, box.y + cap[1] + 12);
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');

  // Delete Comment
  await run(page, '.uno:DeleteNote');
  expect(await model<unknown>(page, 'd.GetNote(0, 0, 0)')).toBeNull();
  expect(await model<string>(page, 'd.GetString(0, 0, 0)')).toBe('Value');
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(`${mod}+z`);
  expect(await model<string>(page, 'd.GetNote(0, 0, 0).GetText()')).toBe('Check this value');
  expect(errors).toEqual([]);
});
