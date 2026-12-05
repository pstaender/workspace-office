import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__calc` (the cells are painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
const cell = (page: Page, col: number, row: number, tab = 0) => model<string>(page, `d.GetString(${col}, ${row}, ${tab})`);
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The dictionary download is served locally: a tiny Hunspell dictionary.
  await page.route('**/cdn.jsdelivr.net/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('.aff')) return route.fulfill({ body: 'SET UTF-8\nTRY esianrtolcdugmphbyfvkwzESIANRTOLCDUGMPHBYFVKWZ\n' });
    if (url.endsWith('.dic')) return route.fulfill({ body: '4\nhello\nworld\ngreen\ntree\n' });
    return route.abort();
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}

test('automatic spell checking marks misspelled words and the popup corrects them', async ({ page }) => {
  const errors = await fresh(page);
  // a new document's text is in the browser's language
  expect(await model<string>(page, 'c.defaultLanguage()')).toBe('en-US');
  await page.keyboard.type('hello wrold');
  await page.keyboard.press('Enter');
  // on by default, as in LibreOffice
  expect(await model<boolean>(page, 'c.onlineSpell')).toBe(true);
  // a dictionary not yet in the browser is downloaded when spell checking is switched on
  await run(page, '.uno:SpellOnline');
  await run(page, '.uno:SpellOnline');
  await expect.poll(() => model<number>(page, 'c.spellCheckContext().maShownWords.length'), { timeout: 15000 }).toBe(1);
  await page.keyboard.press('ArrowDown');
  await page.locator('.calc-grid').screenshot({ path: 'test-results/calc-spelling.png' });
  const w = await model<{ nLeft: number; nRight: number; nTop: number; nBottom: number }>(page, 'c.spellCheckContext().maShownWords[0]');
  const box = await page.locator('.calc-grid').boundingBox();
  await page.mouse.click(box!.x + (w.nLeft + w.nRight) / 2, box!.y + (w.nTop + w.nBottom) / 2, { button: 'right' });
  await page.getByRole('menuitem', { name: 'world' }).click();
  expect(await cell(page, 0, 0)).toBe('hello world');
  await expect.poll(() => model<number>(page, 'c.spellCheckContext().maShownWords.length')).toBe(0);
  // switched off: nothing is marked
  await run(page, '.uno:SpellOnline');
  expect(await model<unknown>(page, 'c.spellCheckContext()')).toBeNull();
  expect(errors).toEqual([]);
});

test('Tools > Spelling goes through the sheet\'s words', async ({ page }) => {
  const errors = await fresh(page);
  for (const s of ['grene tree', '42', 'hello wrold']) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
  await run(page, '.uno:SpellDialog');
  const dlg = page.getByRole('dialog');
  await expect(dlg.locator('.word')).toHaveText('grene', { timeout: 15000 });
  await dlg.getByRole('button', { name: 'Correct' }).click();
  await expect(dlg.locator('.word')).toHaveText('wrold');
  await dlg.getByRole('button', { name: 'Ignore Once' }).click();
  await expect(dlg).toContainText('The spellcheck of this sheet has been completed.');
  await dlg.getByRole('button', { name: 'Close' }).click();
  expect(await cell(page, 0, 0)).toBe('green tree');
  expect(await cell(page, 0, 2)).toBe('hello wrold');
  expect(errors).toEqual([]);
});
