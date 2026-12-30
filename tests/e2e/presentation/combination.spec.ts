import { expect, test, type Page } from '@playwright/test';

// Tables, groups and charts together with the text features, the drawing dialogs, the views,
// master slides, the slide show and printing.
/** Reads the model through the page's `__presentation` (the slides are painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; return (${f}); })()`) as Promise<T>;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const run = (page: Page, cmd: string, args?: Record<string, number>) => page.evaluate(([cmd, args]) => (globalThis as unknown as { __dispatch: (c: string, a?: Record<string, number>) => boolean }).__dispatch(cmd as string, args as Record<string, number> | undefined), [cmd, args] as const);
const TABLE = '[...c.slide()].find((o) => o.getTable)';
const cell = (x: number, y: number) => `${TABLE}.getTable().getCell(${x}, ${y})`;
const paras = (page: Page, o: string) => model<{ aText: string; nDepth: number; maParaAttribs?: Record<string, unknown>; maCharAttribs?: { nStart: number; nEnd: number; aItems: Record<string, unknown> }[] }[]>(page, `(() => { const o = ${o}; return c.textEdit && c.editedObject() === o ? c.textEdit.edit.paras : o.GetOutlinerParaObject().GetParagraphs(); })()`);
const ok = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();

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
  const [x, y] = await model<[number, number]>(page, `(() => { const p = ${cell(col, row)}.GetLogicRect().Center(); return [p.X(), p.Y()]; })()`);
  return at(page, x, y);
}
async function insertTable(page: Page, cols: number, rows: number) {
  await run(page, '.uno:InsertTable');
  await page.getByTestId('table-columns').fill(String(cols));
  await page.getByTestId('table-rows').fill(String(rows));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
async function rectangle(page: Page, x: number, y: number, text = '') {
  await run(page, '.uno:Rect');
  await page.mouse.move(...await at(page, x, y));
  await page.mouse.down();
  await page.mouse.move(...await at(page, x + 3000, y + 2000), { steps: 3 });
  await page.mouse.up();
  if (text) { await page.keyboard.type(text); await page.keyboard.press('Escape'); }
}
/** Two rectangles as a group, which is marked. */
async function insertGroup(page: Page, x: number, y: number, ...texts: string[]) {
  await rectangle(page, x, y, texts[0]);
  await rectangle(page, x + 5000, y, texts[1]);
  await model(page, '(() => { const n = c.slide().GetObjCount(); c.view.UnmarkAll(); c.view.MarkObj(c.slide().GetObj(n - 2), false, true); c.view.MarkObj(c.slide().GetObj(n - 1), false, true); c.changed?.(); })()');
  await run(page, '.uno:FormatGroup');
  expect(await model(page, 'c.view.GetMarkedObj().IsGroupObject()')).toBe(true);
}
/** How many pixels of a canvas are of a colour, within a rectangle of its size (fractions). */
const pixels = (page: Page, sCanvas: string, rgb: number[], n = 0) => page.evaluate(([s, rgb, n]) => {
  const c = document.querySelectorAll(s as string)[n as number] as HTMLCanvasElement, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let r = 0;
  for (let i = 0; i < d.length; i += 4) if ((rgb as number[]).every((v, k) => Math.abs(d[i + k]! - v) < 8)) r++;
  return r;
}, [sCanvas, rgb, n] as const);
const SERIES1 = [0x00, 0x45, 0x86];

test('the text features work on the cells of a table', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await insertTable(page, 2, 2);
  await page.mouse.click(...await cellAt(page, 0, 0));
  await page.keyboard.type('Some words');
  await page.keyboard.press(`${mod}+a`);
  await run(page, '.uno:FontDialog');
  await page.getByRole('dialog').getByLabel('Position').selectOption('sub');
  await ok(page);
  expect((await paras(page, cell(0, 0)))[0]!.maCharAttribs![0]!.aItems).toMatchObject({ EE_CHAR_ESCAPEMENT_PROP: 58 });
  // a list and its level while the cell is edited
  await run(page, '.uno:DefaultNumbering');
  expect((await paras(page, cell(0, 0)))[0]).toMatchObject({ nDepth: 0, maParaAttribs: { EE_PARA_NUMBULLET: expect.anything() } });
  // a link
  await page.keyboard.press('End');
  await run(page, '.uno:HyperlinkDialog');
  const dlg = page.getByRole('dialog', { name: /Hyperlink/ });
  await dlg.locator('[name=url]').fill('#Slide 1');
  await dlg.locator('[name=text]').fill('start');
  await dlg.locator('button.primary, button[type=submit]').first().click();
  expect((await paras(page, cell(0, 0)))[0]!.maCharAttribs!.some((a) => a.aItems.EE_FEATURE_URLFIELD === '#Slide 1')).toBe(true);
  // (the closed dialog gives the focus back)
  await expect(dlg).toBeHidden();
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('text-editor')).toHaveCount(0);

  // the Paragraph dialog on the whole table: its cells', the empty ones too
  await run(page, '.uno:ParagraphDialog');
  await page.getByRole('dialog', { name: 'Paragraph' }).getByLabel('Above paragraph (cm)').fill('0.5');
  await ok(page);
  expect(await model(page, `${TABLE}.getTable().getRows().flatMap((r) => r.maCells.map((x) => x.GetItemSet().EE_PARA_ULSPACE_UPPER))`)).toEqual([500, 500, 500, 500]);
  // the size grows for empty cells as well, and what is typed there has it
  const size = () => model<number>(page, `${cell(1, 1)}.GetItemSet().EE_CHAR_FONTHEIGHT`);
  const n = await size();
  await run(page, '.uno:Grow');
  expect(await size()).toBeGreaterThan(n);
  // Clear Direct Formatting leaves the cells' background
  await model(page, `void ${cell(1, 1)}.SetCellItems({ XATTR_FILLCOLOR: '#ffeeaa' })`);
  await run(page, '.uno:SetDefault');
  expect(await model(page, `[${cell(1, 1)}.GetItemSet().XATTR_FILLCOLOR, ${cell(1, 1)}.GetItemSet().EE_CHAR_FONTHEIGHT, ${cell(1, 1)}.GetItemSet().EE_PARA_ULSPACE_UPPER ?? 0]`)).toEqual(['#ffeeaa', n, 0]);
  expect(errors).toEqual([]);
});

test('a link in a cell and one in a turned group are followed in the show', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:InsertPage');
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await insertTable(page, 1, 1);
  await insertGroup(page, 2000, 11000, 'x', 'y');
  // the whole texts are links; the second shape is turned upright
  await model(page, `(() => {
    const P = c.slide(), g = [...[...P].at(-1).GetSubList()];
    const link = (o) => { const p = { aText: 'MMMMMMMM', nDepth: -1, maCharAttribs: [{ nStart: 0, nEnd: 8, aItems: { EE_FEATURE_URLFIELD: '#Slide 1' } }] }; const q = g[0].GetOutlinerParaObject(); o.SetOutlinerParaObject(new q.constructor([p], q.GetOutlinerMode())); };
    link(${cell(0, 0)}); link(g[1]); g[1].SetRotateAngle(90); c.notify();
  })()`);
  const points = await model<[number, number][]>(page, `(() => {
    const r = ${cell(0, 0)}.GetLogicRect(), g = [...[...c.slide()].at(-1).GetSubList()][1].GetLogicRect().Center(), W = c.slide().GetWidth(), H = c.slide().GetHeight();
    return [[(r.Left() + 1000) / W, (r.Top() + 500) / H], [g.X() / W, (g.Y() + 700) / H]];
  })()`);
  for (const [x, y] of points) {
    await run(page, '.uno:PresentationCurrentSlide');
    const show = page.getByTestId('slide-show');
    await expect(show).toBeVisible();
    expect(await model(page, 'c.slideShow.nPage')).toBe(1);
    // the slide in the middle of the window, as large as fits
    const b = (await show.boundingBox())!, [w, h] = await model<[number, number]>(page, '[c.slide().GetWidth(), c.slide().GetHeight()]'), s = Math.min(b.width / w, b.height / h);
    await page.mouse.click(b.x + (b.width - w * s) / 2 + x * w * s, b.y + (b.height - h * s) / 2 + y * h * s);
    await expect.poll(() => model(page, 'c.slideShow && c.slideShow.nPage')).toBe(0);
    await page.keyboard.press('Escape');
    await expect(show).toHaveCount(0);
    // (leaving the full screen of this show would end the next)
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
    await model(page, 'c.setCurrentSlide(1)');
  }
  expect(errors).toEqual([]);
});

test('Find and Replace goes into cells and grouped shapes', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await insertTable(page, 2, 1);
  await page.mouse.click(...await cellAt(page, 1, 0));
  await page.keyboard.type('red apple');
  await page.keyboard.press('Escape');
  await insertGroup(page, 2000, 12000, 'plain', 'apple pie');
  await run(page, '.uno:SearchDialog');
  const bar = page.getByRole('dialog', { name: 'Find and Replace' });
  await bar.getByLabel('Find', { exact: true }).fill('apple');
  const found = () => model<unknown[]>(page, 'c.textEdit && [c.textEdit.aCell ?? null, c.textEdit.aPath ?? null, c.textEdit.edit.selectedText()]');
  const all = [];
  for (let i = 0; i < 2; i++) { await bar.getByRole('button', { name: 'Next' }).click(); all.push(JSON.stringify(await found())); }
  expect(all.sort()).toEqual(['[null,[1],"apple"]', '[{"mnCol":1,"mnRow":0},null,"apple"]']);
  await bar.getByLabel('Replace with').fill('pear');
  await bar.getByRole('button', { name: 'Replace All' }).click();
  await expect(bar).toContainText('2 replaced');
  const texts = () => model(page, `[${cell(1, 0)}.GetOutlinerParaObject().GetText(), [...[...c.slide()].at(-1).GetSubList()][1].GetOutlinerParaObject().GetText()]`);
  expect(await texts()).toEqual(['red pear', 'pear pie']);
  await bar.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+z`);
  expect(await texts()).toEqual(['red apple', 'apple pie']);
  expect(errors).toEqual([]);
});

test('a group is turned and filled as one; the Line and Area dialogs are off for tables and charts', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await insertGroup(page, 3000, 3000);
  const leaves = <T,>(f: string) => model<T[]>(page, `[...[...c.slide()][0].GetSubList()].map((o) => ${f})`);
  await run(page, '.uno:FormatArea');
  const d = page.getByRole('dialog', { name: 'Area' });
  await expect(d).toBeVisible();
  await d.locator('input[type=color]').first().fill('#ff8800');
  await ok(page);
  expect(await leaves('o.mpShape.m_aFill')).toEqual(['#ff8800', '#ff8800']);
  await run(page, '.uno:TransformDialog');
  const pos = page.getByRole('dialog', { name: 'Position and Size' });
  await pos.getByRole('tab', { name: 'Rotation' }).click();
  await pos.getByLabel(/Angle/).first().fill('90');
  await ok(page);
  expect(await leaves('Math.round(o.GetRotateAngle())')).toEqual([270, 270]);
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await leaves('Math.round(o.GetRotateAngle())')).toEqual([0, 0]);
  expect(await leaves('o.mpShape.m_aFill === "#ff8800"')).toEqual([false, false]);

  await insertTable(page, 2, 1);
  await page.keyboard.press('Escape');
  await run(page, '.uno:SelectAll');
  for (const o of ['getTable', 'mpChart']) {
    if (o === 'mpChart') { await run(page, '.uno:InsertObjectChart'); await page.getByRole('button', { name: 'Finish' }).click(); }
    await model(page, `(() => { c.tables.controller?.clearSelection?.(); c.view.UnmarkAll(); c.view.MarkObj([...c.slide()].find((x) => x.${o}), false, true); })()`);
    expect(await run(page, '.uno:FormatArea')).toBe(false);
    expect(await run(page, '.uno:FormatLine')).toBe(false);
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a table, a group and a chart show in the sorter, the notes page, the show and in print, also from the master', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:AssignLayout', { WhatLayout: 20 });
  await insertTable(page, 2, 1);
  await page.mouse.click(...await cellAt(page, 0, 0));
  await page.keyboard.type('Printed cell');
  await page.keyboard.press('Escape');
  await insertGroup(page, 2000, 12500, 'Printed group');
  await run(page, '.uno:FormatArea');
  await page.getByRole('dialog', { name: 'Area' }).locator('input[type=color]').first().fill('#ff00ff');
  await ok(page);
  await run(page, '.uno:InsertObjectChart');
  await page.getByRole('tab', { name: 'Chart Elements' }).click();
  await page.getByTestId('chart-title').fill('Printed chart');
  await page.getByRole('button', { name: 'Finish' }).click();
  const MAGENTA = [255, 0, 255];
  expect(await pixels(page, '[data-testid="slide-canvas"]', SERIES1)).toBeGreaterThan(100);
  expect(await pixels(page, '[data-testid="slide-canvas"]', MAGENTA)).toBeGreaterThan(100);

  // printed as vectors, with their texts
  const print = async () => {
    await page.evaluate(() => { window.print = () => {}; });
    await run(page, '.uno:Print');
    const sheet = page.locator('.print-host .print-page').first();
    await expect(sheet).toHaveCount(1);
    const r = await sheet.evaluate((e) => ({ text: (e.textContent ?? '').replace(/\s/g, ''), svg: e.innerHTML.toLowerCase() }));
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('.print-host .print-page')).toHaveCount(0);
    return r;
  };
  const p = await print();
  for (const s of ['Printedcell', 'Printedgroup', 'Printedchart', 'Column1']) expect(p.text).toContain(s);
  for (const s of ['#ff00ff', '#004586']) expect(p.svg).toContain(s);

  // on the notes page, in its picture of the slide; there is nothing to insert a table or chart into
  await page.getByTestId('view-tab-notes').click();
  await expect.poll(() => pixels(page, '[data-testid="slide-canvas"]', MAGENTA)).toBeGreaterThan(20);
  expect(await pixels(page, '[data-testid="slide-canvas"]', SERIES1)).toBeGreaterThan(20);
  expect((await print()).text).toContain('Printedcell');
  await page.getByTestId('view-tab-normal').click();

  // the slide sorter, in which the commands of tables, groups and charts are off
  await run(page, '.uno:DiaMode');
  const sorter = page.getByTestId('slide-sorter');
  await expect(sorter).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const r = document.querySelector('[data-testid="slide-sorter"]')!, l = r instanceof HTMLCanvasElement ? [r] : [...r.querySelectorAll('canvas')];
    return l.some((c) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i]! > 247 && d[i + 1]! < 8 && d[i + 2]! > 247) return true; return false; });
  })).toBe(true);
  for (const s of ['.uno:InsertTable', '.uno:InsertObjectChart', '.uno:FormatGroup', '.uno:FormatUngroup']) expect(await run(page, s)).toBe(false);
  await run(page, '.uno:NormalMultiPaneGUI');

  // moved to the master, they are on every slide, the show's too
  await model(page, `(() => { const m = d.GetMasterSdPage(0, 0), l = [...c.slide()]; d.BegUndo('x'); for (const o of l) m.InsertObject(o.CloneSdrObject()); for (let i = l.length; i--;) c.slide().RemoveObject(i); d.EndUndo(); c.view.UnmarkAll(); })()`);
  await run(page, '.uno:InsertPage');
  expect(await model(page, 'c.curPage')).toBe(1);
  await expect.poll(() => pixels(page, '[data-testid="slide-canvas"]', MAGENTA)).toBeGreaterThan(100);
  const m = await print();
  for (const s of ['Printedcell', 'Printedgroup', 'Printedchart']) expect(m.text).toContain(s);
  await run(page, '.uno:PresentationCurrentSlide');
  await expect(page.getByTestId('slide-show')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const r = document.querySelector('[data-testid="slide-show"]')!, l = r instanceof HTMLCanvasElement ? [r] : [...r.querySelectorAll('canvas')];
    return l.some((c) => { let n = 0, k = 0; const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) { if (d[i]! > 247 && d[i + 1]! < 8 && d[i + 2]! > 247) n++; if (d[i]! < 8 && Math.abs(d[i + 1]! - 0x45) < 8 && Math.abs(d[i + 2]! - 0x86) < 8) k++; } return n > 100 && k > 100; });
  })).toBe(true);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
