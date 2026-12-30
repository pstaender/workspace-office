import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__presentation` (the slides are painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; return (${f}); })()`) as Promise<T>;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const run = (page: Page, cmd: string, args?: Record<string, number>) => page.evaluate(([cmd, args]) => (globalThis as unknown as { __dispatch: (c: string, a?: Record<string, number>) => boolean }).__dispatch(cmd as string, args as Record<string, number> | undefined), [cmd, args] as const);
/** The cells of the slide's table: their texts, merged ones as '.'. */
const TABLE = '[...c.slide()].find((o) => o.getTable)';
const cells = (page: Page) => model<string[]>(page, `${TABLE}.getTable().getRows().map((r) => r.maCells.map((x) => x.isMerged() ? '.' : (x.GetOutlinerParaObject()?.GetText() || '-') + (x.getColumnSpan() * x.getRowSpan() > 1 ? '*' : '')).join(' '))`);

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (localStorage.getItem('presentation:ui-mode') === null) localStorage.setItem('presentation:ui-mode', 'classic'); });
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}
/** A point of the slide (1/100 mm) on the page. */
async function at(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  const s = box.width / (await model<number>(page, 'c.slide().GetWidth()'));
  return [box.x + x * s, box.y + y * s];
}
async function cellAt(page: Page, col: number, row: number): Promise<[number, number]> {
  const [x, y] = await model<[number, number]>(page, `(() => { const p = ${TABLE}.getTable().getCell(${col}, ${row}).GetLogicRect().Center(); return [p.X(), p.Y()]; })()`);
  return at(page, x, y);
}
/** Insert > Table through its dialog, on a slide without placeholders. */
async function insertTable(page: Page, cols: number, rows: number) {
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await run(page, '.uno:InsertTable');
  await page.getByTestId('table-columns').fill(String(cols));
  await page.getByTestId('table-rows').fill(String(rows));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('a table is inserted by its dialog and filled in place with Tab', async ({ page }) => {
  const errors = await fresh(page);
  await insertTable(page, 3, 2);
  expect(await cells(page)).toEqual(['- - -', '- - -']);
  await expect(page.getByTestId('table-bar')).toBeVisible();
  await page.mouse.click(...await cellAt(page, 0, 0));
  await expect(page.getByTestId('text-editor')).toBeFocused();
  for (const s of ['One', 'Two', 'Three', 'Four', 'Five', 'Six']) { await page.keyboard.type(s); await page.keyboard.press('Tab'); }
  // Tab in the last cell added a row
  expect(await cells(page)).toEqual(['One Two Three', 'Four Five Six', '- - -']);
  await page.keyboard.press('Shift+Tab');
  expect(await model(page, 'c.textEdit.aCell')).toEqual({ mnCol: 2, mnRow: 1 });
  // an arrow at the text's end goes on to the next cell
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowRight');
  expect(await model(page, 'c.textEdit.aCell')).toEqual({ mnCol: 0, mnRow: 2 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('text-editor')).toHaveCount(0);
  expect(await model(page, `c.view.GetMarkedObj() === ${TABLE}`)).toBe(true);
  expect(errors).toEqual([]);
});

test('a row grows with the text being typed', async ({ page }) => {
  await fresh(page);
  await insertTable(page, 2, 2);
  const h = () => model<number>(page, `${TABLE}.getTableLayouter().getRowHeight(0)`);
  const h0 = await h();
  await page.mouse.click(...await cellAt(page, 0, 0));
  await page.keyboard.type('a');
  await page.keyboard.press('Enter');
  await page.keyboard.type('b');
  expect(await h()).toBeGreaterThan(h0 * 1.5);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press('Escape');
  expect(await h()).toBe(h0);
});

test('dragging selects cells, which are merged, split and deleted from the menu and the bar', async ({ page }) => {
  const errors = await fresh(page);
  await insertTable(page, 3, 3);
  await page.mouse.move(...await cellAt(page, 0, 0));
  await page.mouse.down();
  await page.mouse.move(...await cellAt(page, 1, 1), { steps: 5 });
  await page.mouse.up();
  expect(await model(page, 'c.tables.controller.getSelectedCells()')).toEqual({ rFirst: { mnCol: 0, mnRow: 0 }, rLast: { mnCol: 1, mnRow: 1 } });
  await page.mouse.click(...await cellAt(page, 1, 1), { button: 'right' });
  await page.getByRole('menuitem', { name: 'Merge Cells' }).click();
  expect(await cells(page)).toEqual(['-* . -', '. . -', '- - -']);
  await page.keyboard.press(`${mod}+z`);
  expect(await cells(page)).toEqual(['- - -', '- - -', '- - -']);
  await page.keyboard.press(`${mod}+Shift+z`);
  expect(await cells(page)).toEqual(['-* . -', '. . -', '- - -']);
  await page.mouse.click(...await cellAt(page, 2, 2));
  await page.getByTestId('table-bar').getByRole('button', { name: /Delete Row/ }).click();
  expect(await cells(page)).toEqual(['-* . -', '. . -']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  expect(await model(page, `!!${TABLE}`)).toBe(false);
  expect(errors).toEqual([]);
});

test('dragging an inner edge changes the columns, its formats come from the dialogs', async ({ page }) => {
  await fresh(page);
  await insertTable(page, 2, 2);
  const widths = () => model<number[]>(page, `[0, 1].map((n) => ${TABLE}.getTableLayouter().getColumnWidth(n))`);
  const [a, b] = await widths() as [number, number];
  const [x, y] = await model<[number, number]>(page, `(() => { const r = ${TABLE}.getTable().getCell(0, 0).GetLogicRect(); return [r.Right(), r.Center().Y()]; })()`);
  await page.mouse.move(...await at(page, x, y));
  await page.mouse.down();
  await page.mouse.move(...await at(page, x + 1500, y), { steps: 4 });
  await page.mouse.up();
  const [a2, b2] = await widths() as [number, number];
  expect(Math.abs(a2 - a - 1500)).toBeLessThan(80);
  expect(a2 + b2).toBe(a + b);
  // Table Design
  await run(page, '.uno:TableDesign');
  await page.getByTestId('table-style').selectOption('blue-dark');
  await page.getByRole('button', { name: 'OK' }).click();
  expect(await model(page, `${TABLE}.getTable().getCell(0, 0).GetItemSet().XATTR_FILLCOLOR`)).toBe('#5983b0');
  // Table Properties of the whole table
  await run(page, '.uno:TableDialog');
  await page.getByTestId('table-borders').selectOption('outer');
  await page.getByTestId('table-line-width').fill('2');
  await page.getByTestId('table-fill').selectOption('color');
  await page.getByTestId('table-fill-color').fill('#ffeeaa');
  await page.getByRole('button', { name: 'OK' }).click();
  expect(await model(page, `[${TABLE}.getTable().getCell(0, 0).GetItemSet().XATTR_FILLCOLOR, ${TABLE}.getTableLayouter().getBorderLine(1, 0, false), ${TABLE}.getTableLayouter().getBorderLine(0, 0, false).nWidth]`)).toEqual(['#ffeeaa', null, 71]);
  // the bold button formats the selected cells
  await page.mouse.click(...await cellAt(page, 0, 0));
  await page.keyboard.type('Head');
  await page.keyboard.press('Escape');
  await run(page, '.uno:Bold');
  expect(await model(page, `${TABLE}.getTable().getCell(0, 0).GetItemSet().EE_CHAR_WEIGHT`)).toBe(true);
});

test('objects are grouped, moved, entered, edited and ungrouped', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  for (const [x, y] of [[4000, 4000], [10000, 6000]] as const) {
    await run(page, '.uno:Rect');
    await page.mouse.move(...await at(page, x, y));
    await page.mouse.down();
    await page.mouse.move(...await at(page, x + 3000, y + 2000), { steps: 3 });
    await page.mouse.up();
  }
  await run(page, '.uno:SelectAll');
  await run(page, '.uno:FormatGroup');
  expect(await model(page, '[c.slide().GetObjCount(), c.view.GetMarkedObj().GetSubList().GetObjCount()]')).toEqual([1, 2]);
  const left = () => model<number>(page, '[...c.slide()][0].GetSnapRect().Left()');
  const l0 = await left();
  await page.keyboard.press('ArrowRight');
  expect(await left()).toBe(l0 + 100);
  // a double click enters the group and marks the object there; its text is edited inside
  await page.mouse.dblclick(...await at(page, 5500, 5000));
  expect(await model(page, 'c.view.IsGroupEntered()')).toBe(true);
  await page.keyboard.type('Inside');
  await page.keyboard.press('Escape');
  expect(await model(page, '[...[...c.slide()][0].GetSubList()].map((o) => o.GetOutlinerParaObject()?.GetText() ?? "")')).toEqual(['Inside', '']);
  await run(page, '.uno:LeaveGroup');
  expect(await model(page, 'c.view.GetMarkedObj().IsGroupObject()')).toBe(true);
  await run(page, '.uno:FormatUngroup');
  expect(await model(page, '[c.slide().GetObjCount(), c.view.GetMarkedObjectList().length]')).toEqual([2, 2]);
  await page.keyboard.press(`${mod}+z`);
  expect(await model(page, 'c.slide().GetObjCount()')).toBe(1);
  expect(errors).toEqual([]);
});
