import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); return (${f}); })()`) as Promise<T>;
const cell = (page: Page, col: number, row: number) => model<string>(page, `d.GetString(${col}, ${row}, 0)`);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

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
async function typeDown(page: Page, entries: string[]) {
  for (const s of entries) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
}
/** Opens the context menu on A1 and an entry of one of its submenus. */
async function choose(page: Page, sub: string, entry: string) {
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + 8, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  const parent = menu.locator(':scope > .has-sub').filter({ has: page.locator(':scope > .menu-label', { hasText: new RegExp(`^${sub}$`) }) });
  await parent.hover();
  await parent.getByRole('menuitem', { name: entry, exact: true }).click();
}

test('the context menu inserts and deletes cells, rows and columns from submenus with icons', async ({ page }) => {
  const errors = await fresh(page);
  await typeDown(page, ['a', 'b']);
  await choose(page, 'Insert', 'Shift cells down');
  expect([await cell(page, 0, 0), await cell(page, 0, 1), await cell(page, 0, 2)]).toEqual(['', 'a', 'b']);
  await choose(page, 'Delete', 'Shift cells up');
  expect(await cell(page, 0, 0)).toBe('a');
  await choose(page, 'Insert', 'Shift cells right');
  expect([await cell(page, 1, 0), await cell(page, 0, 1)]).toEqual(['a', 'b']);
  await choose(page, 'Delete', 'Shift cells left');
  expect(await cell(page, 0, 0)).toBe('a');
  await choose(page, 'Insert', 'Entire row above');
  expect(await cell(page, 0, 1)).toBe('a');
  await choose(page, 'Delete', 'Entire row');
  await choose(page, 'Insert', 'Entire row below');
  expect([await cell(page, 0, 0), await cell(page, 0, 2)]).toEqual(['a', 'b']);
  await choose(page, 'Insert', 'Entire column to the right');
  expect(await cell(page, 0, 0)).toBe('a');
  await choose(page, 'Insert', 'Entire column to the left');
  expect(await cell(page, 1, 0)).toBe('a');
  await choose(page, 'Delete', 'Entire column');
  expect(await cell(page, 0, 0)).toBe('a');

  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + 8, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  for (const name of [/^Cut/, /^Paste Special/, /^Insert/, /^Clear Contents/]) {
    await expect(menu.locator(':scope > .menu-item').filter({ hasText: name }).first().locator(':scope > .menu-icon img')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('Ctrl+Alt with minus and plus open Delete Cells and Insert Cells', async ({ page }) => {
  await fresh(page);
  await page.keyboard.press(`${mod}+Alt+Minus`);
  await expect(page.getByRole('dialog', { name: 'Delete Cells' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(`${mod}+Alt+Equal`);
  await expect(page.getByRole('dialog', { name: 'Insert Cells' })).toBeVisible();
});

test("the input line shows and edits the text's formatting", async ({ page }) => {
  const errors = await fresh(page);
  const line = page.getByTestId('input-line');
  await typeDown(page, ['one two']);
  await goTo(page, 'A1');
  await model(page, "c.view.ApplyAttributes({ ATTR_FONT_POSTURE: true, ATTR_FONT_COLOR: '#c00000', ATTR_FONT_HEIGHT: 800 })");
  await expect(line.locator('span')).toHaveCSS('font-style', 'italic');
  await expect(line.locator('span')).toHaveCSS('color', 'rgb(192, 0, 0)');
  await expect(line.locator('span')).toHaveCSS('font-size', '13px');

  // Bold on a selection, by the keyboard, and typing after it extends it
  await line.click();
  await page.keyboard.press('End');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press(`${mod}+b`);
  await expect(line.locator('span')).toHaveText(['one ', 'two']);
  await expect(line.locator('span').nth(1)).toHaveCSS('font-weight', '700');
  await page.keyboard.press('End');
  await page.keyboard.type('s!');
  await expect(line.locator('span')).toHaveText(['one ', 'twos!']);
  // undo and redo of the input
  await page.keyboard.press(`${mod}+z`);
  await expect(line).toHaveText('one two');
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(line).toHaveText('one twos!');
  // a click places the caret
  const b = (await line.boundingBox())!;
  await page.mouse.click(b.x + 7, b.y + 13);
  await page.keyboard.type('X');
  await expect(line).toHaveText('Xone twos!');
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.type('Y');
  await page.keyboard.press('Enter');
  expect(await model<string>(page, 'c.inputLineText(0, 0, 0)')).toBe('X\nYone twos!');
  await goTo(page, 'A1');
  await expect(line.locator('span').last()).toHaveCSS('font-weight', '700');
  // Escape drops an input
  await line.click();
  await page.keyboard.type('zzz');
  await page.keyboard.press('Escape');
  expect(await model<string>(page, 'c.inputLineText(0, 0, 0)')).toBe('X\nYone twos!');
  expect(errors).toEqual([]);
});

test('the Aa button switches to plain text and is remembered', async ({ page }) => {
  await fresh(page);
  const line = page.getByTestId('input-line');
  await typeDown(page, ['text']);
  await goTo(page, 'A1');
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.type('1');
  // the input goes on in the other editor
  await page.getByTestId('rich-input-line').click();
  await expect(line).toHaveValue('text1');
  await expect(line).toHaveCSS('font-family', /monospace/);
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  expect(await cell(page, 0, 0)).toBe('text12');
  await page.reload();
  await expect(page.locator('#splash')).toBeHidden();
  await expect(page.getByTestId('rich-input-line')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('rich-input-line').click();
  await expect(line).not.toHaveJSProperty('tagName', 'TEXTAREA');
});

test('a cell edited in the input line shows what is typed at once', async ({ page }) => {
  const errors = await fresh(page);
  const line = page.getByTestId('input-line'), view = page.getByTestId('cell-edit-view');
  await typeDown(page, ['one two']);
  await goTo(page, 'A1');
  await expect(view).toBeHidden();
  await line.click();
  await expect(view).toBeVisible();
  await expect(view).toHaveText('one two');
  await page.keyboard.press('End');
  await page.keyboard.type('3');
  await expect(view).toHaveText('one two3');
  // over the cell, and its formatting as it changes
  const g = (await page.getByTestId('grid-scroller').boundingBox())!, b = (await view.boundingBox())!;
  expect(Math.abs(b.x - g.x)).toBeLessThan(3);
  expect(Math.abs(b.y - g.y)).toBeLessThan(3);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press(`${mod}+b`);
  await expect(view.locator('span').last()).toHaveText('3');
  await expect(view.locator('span').last()).toHaveCSS('font-weight', '700');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.keyboard.press('Escape');
  await expect(view).toBeHidden();
  expect(await cell(page, 0, 0)).toBe('one two');
  // also with plain text in the line
  await page.getByTestId('rich-input-line').click();
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.type('4');
  await expect(view).toHaveText('one two4');
  await page.keyboard.press('Enter');
  await expect(view).toBeHidden();
  expect(await cell(page, 0, 0)).toBe('one two4');
  // in the cell itself, its own editor shows the text
  await goTo(page, 'A1');
  await page.keyboard.press('F2');
  await page.keyboard.type('5');
  await expect(page.getByTestId('cell-input')).toHaveValue('one two45');
  await expect(view).toBeHidden();
  expect(errors).toEqual([]);
});

test('a rendering keeps the caret just moved, in the cell and in the plain input line', async ({ page }) => {
  const errors = await fresh(page);
  await typeDown(page, ['abc']);
  // the caret moves and the page renders before the browser reports the move
  const moveAndRender = (id: string) => page.evaluate(async (id) => {
    const el = document.querySelector<HTMLTextAreaElement>(`[data-testid="${id}"]`)!;
    el.setSelectionRange(0, 0);
    (globalThis as unknown as { __calc: { notify(): void } }).__calc.notify();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return el.selectionStart;
  }, id);
  await goTo(page, 'A1');
  await page.keyboard.press('F2');
  await expect(page.getByTestId('cell-input')).toHaveValue('abc');
  expect(await moveAndRender('cell-input')).toBe(0);
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  expect(await cell(page, 0, 0)).toBe('1abc');

  await page.getByTestId('rich-input-line').click();
  await goTo(page, 'A1');
  await page.getByTestId('input-line').click();
  await page.keyboard.press('End');
  expect(await moveAndRender('input-line')).toBe(0);
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  expect(await cell(page, 0, 0)).toBe('21abc');
  expect(errors).toEqual([]);
});

test('a closed dialog gives the focus to the sheet, but not when the user is in another field', async ({ page }) => {
  const errors = await fresh(page);
  const close = (then: string) => page.evaluate(async (then) => {
    (globalThis as unknown as { __calc: { setDialog(d: null): void } }).__calc.setDialog(null);
    for (let i = 0; i < 20 && document.querySelector('dialog'); i++) await Promise.resolve(); // rendered, before the timers
    if (document.querySelector('dialog')) return 'dialog still open';
    if (then) document.querySelector<HTMLElement>(`[data-testid="${then}"]`)!.focus();
    await new Promise((r) => setTimeout(r, 100));
    return (document.activeElement as HTMLElement).dataset.testid;
  }, then);
  const open = async () => {
    await page.evaluate(() => (globalThis as unknown as { __dispatch(c: string): boolean }).__dispatch('.uno:DefineName'));
    await expect(page.getByRole('dialog')).toBeVisible();
  };
  await open();
  expect(await close('')).toBe('cell-input');
  await open();
  expect(await close('name-box')).toBe('name-box');
  expect(errors).toEqual([]);
});

test('Shift+Enter inserts a line break while editing, in the cell and in the formula bar', async ({ page }) => {
  const errors = await fresh(page);
  const text = (row: number) => model<string>(page, `c.inputLineText(0, ${row}, 0)`);
  await page.keyboard.type('onetwo');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft'); // replaced: the selected text
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('three');
  expect(await model<boolean>(page, '!!c.edit')).toBe(true);
  await page.keyboard.press('Enter');
  expect(await text(0)).toBe('one\nthree');
  await expect(page.getByTestId('name-box')).toHaveValue('A2');

  // in the formula bar, also with Cmd or Ctrl
  await page.getByTestId('input-line').click();
  await page.keyboard.type('a');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('b');
  await page.keyboard.press(`${mod}+Enter`);
  await page.keyboard.type('c');
  await page.keyboard.press('Enter');
  expect(await text(1)).toBe('a\nb\nc');

  // in a formula, with the list of functions open
  await page.keyboard.type('=1+SU');
  await page.keyboard.press('Shift+Enter');
  expect(await model<string>(page, 'c.edit.text')).toBe('=1+SU\n');
  await page.keyboard.press('Escape');

  // not editing, it moves the cursor up
  await expect(page.getByTestId('name-box')).toHaveValue('A3');
  await page.keyboard.press('Shift+Enter');
  await expect(page.getByTestId('name-box')).toHaveValue('A2');
  expect(errors).toEqual([]);
});

test('Cmd or Ctrl+Shift+Enter edits the cell in the formula bar, without Shift in the cell', async ({ page }) => {
  const errors = await fresh(page);
  const line = page.getByTestId('input-line');
  const where = () => model<string | undefined>(page, 'c.edit?.where');
  await typeDown(page, ['text', 'two']);
  await goTo(page, 'A1');
  await page.keyboard.press(`${mod}+Shift+Enter`);
  expect(await where()).toBe('bar');
  await expect(line).toBeFocused();
  await page.keyboard.type('ed'); // the caret is at the end
  await page.keyboard.press('Enter');
  expect(await cell(page, 0, 0)).toBe('texted');
  await expect(page.getByTestId('name-box')).toHaveValue('A2');

  await page.keyboard.press(`${mod}+Enter`);
  expect(await where()).toBe('cell');
  await expect(page.getByTestId('cell-input')).toBeFocused();
  await page.keyboard.press('Escape');

  // the plain text input line too
  await page.evaluate('globalThis.__calc.toggleRichInputLine()');
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(`${mod}+Shift+Enter`);
  expect(await where()).toBe('bar');
  await page.keyboard.type('!');
  // while editing it enters an array formula, here just the text
  await page.keyboard.press(`${mod}+Shift+Enter`);
  expect(await where()).toBeUndefined();
  expect(await cell(page, 0, 1)).toBe('two!');
  expect(errors).toEqual([]);
});
