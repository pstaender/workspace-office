import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** Reads the model through the page's `__presentation` (the slides are painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; return (${f}); })()`) as Promise<T>;
/** The texts of the current slide's objects (its presentation objects in order), paragraphs joined by |. */
const texts = (page: Page, n?: number) => model<string[]>(page, `[...c.slide(${n ?? 'c.curPage'})].map((o) => o.IsEmptyPresObj() ? '' : (o.GetOutlinerParaObject()?.GetParagraphs() ?? []).map((p) => '\\t'.repeat(Math.max(0, p.nDepth)) + p.aText).join('|'))`);
const count = (page: Page) => model<number>(page, 'c.slideCount()');
/** The text being edited: its paragraphs, the caret and the selection's other end ([paragraph, index]). */
const edited = (page: Page) => model<{ paras: string[]; caret: [number, number]; anchor: [number, number] }>(page,
  '(() => { const e = c.textEdit.edit; return { paras: e.paras.map((p) => p.aText), caret: [e.caret.nPara, e.caret.nIndex], anchor: [e.anchor.nPara, e.anchor.nIndex] }; })()');
/** Clicks a slide in the slide pane (painted on a canvas, its rows' places on the pane): the middle of its thumbnail. */
async function clickThumb(page: Page, n: number, options?: { button?: 'left' | 'right' }) {
  const y = await page.evaluate((n) => {
    const pane = document.querySelector<HTMLElement>('[data-testid=slide-pane]')!;
    const d = pane.dataset;
    const mid = Number(d.rowTop) + n * Number(d.rowStep) + Number(d.rowHeight) / 2;
    pane.scrollTop = Math.max(0, mid - pane.clientHeight / 2);
    return mid - pane.scrollTop;
  }, n);
  const box = (await page.getByTestId('slide-pane').boundingBox())!;
  await page.mouse.click(box.x + 110, box.y + y, options);
}
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
/** Runs a command as the menus do. */
const run = (page: Page, cmd: string, args?: Record<string, number>) => page.evaluate(([cmd, args]) => (globalThis as unknown as { __dispatch: (c: string, a?: Record<string, number>) => boolean }).__dispatch(cmd as string, args as Record<string, number> | undefined), [cmd, args] as const);

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('presentation:ui-mode') === null) localStorage.setItem('presentation:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}

/** Clicks into the object of the current slide at an index (its middle). */
async function clickObject(page: Page, i: number) {
  const r = await model<[number, number, number, number]>(page, `(() => { const r = [...c.slide()][${i}].GetLogicRect(); return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight()]; })()`);
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  const w = await model<number>(page, 'c.slide().GetWidth()');
  const s = box.width / w;
  await page.mouse.click(box.x + (r[0] + r[2] / 2) * s, box.y + (r[1] + r[3] / 2) * s);
}

test('a new presentation has a title slide whose placeholders are filled in place', async ({ page }) => {
  const errors = await fresh(page);
  await expect(page).toHaveTitle(/Presentation/);
  expect(await count(page)).toBe(1);
  await expect(page.getByTestId('slide-status')).toHaveText('Slide 1 of 1');
  expect(await texts(page)).toEqual(['', '']);

  await clickObject(page, 0);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.type('Quarterly review');
  await clickObject(page, 1);
  await page.keyboard.type('Second line');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('text-editor')).toBeHidden();
  expect(await texts(page)).toEqual(['Quarterly review', 'Second line']);

  // undo takes back the subtitle, then the title (each text edit is one action)
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+z`);
  expect(await texts(page)).toEqual(['Quarterly review', '']);
  await page.keyboard.press(`${mod}+y`);
  expect(await texts(page)).toEqual(['Quarterly review', 'Second line']);
  expect(errors).toEqual([]);
});

test('text is edited on the canvas: caret, selection, words, lines and the clipboard', async ({ page, context, browserName }) => {
  const errors = await fresh(page);
  await clickObject(page, 0);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  // the input stays empty: what is typed goes into the edit
  await page.keyboard.type('Hello world');
  await expect(page.getByTestId('text-editor')).toHaveValue('');
  expect(await edited(page)).toEqual({ paras: ['Hello world'], caret: [0, 11], anchor: [0, 11] });

  // a word back, a word selected with Shift, replaced by typing; Home and End
  await page.keyboard.press(process.platform === 'darwin' ? 'Alt+ArrowLeft' : 'Control+ArrowLeft');
  expect((await edited(page)).caret).toEqual([0, 6]);
  await page.keyboard.press('Shift+End');
  await page.keyboard.type('there');
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  await page.keyboard.type('J');
  expect((await edited(page)).paras).toEqual(['Jello there']);
  // the edit's own undo steps back through its changes
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect((await edited(page)).paras).toEqual(['Hello there']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('text-editor')).toBeHidden();
  expect(await texts(page)).toEqual(['Hello there', '']);

  // a click puts the caret where it is; a double click selects the word there
  const r = await model<[number, number, number, number]>(page, '(() => { const r = [...c.slide()][0].GetLogicRect(); return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight()]; })()');
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  const scale = box.width / await model<number>(page, 'c.slide().GetWidth()');
  const mid = { x: box.x + (r[0] + r[2] / 2) * scale, y: box.y + (r[1] + r[3] / 2) * scale };
  await page.mouse.click(mid.x, mid.y);
  const at = (await edited(page)).caret;
  expect(at[1]).toBeGreaterThan(0);
  expect(at[1]).toBeLessThan('Hello there'.length);
  await page.mouse.dblclick(mid.x + 30, mid.y);
  const sel = await edited(page);
  expect([sel.anchor[1], sel.caret[1]]).toEqual([6, 11]);

  // the clipboard: the selection copied, pasted as two paragraphs at the end
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press('End');
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'one\ntwo');
    document.querySelector('[data-testid=text-editor]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  expect((await edited(page)).paras).toEqual(['Hello thereone', 'two']);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('slides are inserted, outlined, moved, hidden, renamed and deleted', async ({ page }) => {
  const errors = await fresh(page);
  await page.getByTestId('slide-view').focus();
  // Slide > New Slide (Ctrl+M): after a title slide, Title, Content
  await page.keyboard.press(`${mod}+m`);
  expect(await count(page)).toBe(2);
  expect(await model<number>(page, 'c.curPage')).toBe(1);
  expect(await model<number>(page, 'c.slide().GetAutoLayout()')).toBe(1);

  await clickObject(page, 1);
  await page.keyboard.type('First point');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Detail');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('Second point');
  await page.keyboard.press('Escape');
  expect((await texts(page))[1]).toBe('First point|\tDetail|Second point');

  // Slide > Layout: Two Content keeps the text in the first box; the empty title and the second
  // box are new placeholders (SdPage::SetAutoLayout does not reuse empty ones)
  await run(page, '.uno:AssignLayout', { WhatLayout: 3 });
  expect(await model<number>(page, 'c.slide().GetAutoLayout()')).toBe(3);
  expect((await texts(page)).sort()).toEqual(['', '', 'First point|\tDetail|Second point']);
  expect(await model<number>(page, `[...c.slide()].find((o) => !o.IsEmptyPresObj()).GetLogicRect().Left()`)).toBe(1400);

  // Duplicate, move to the start, hide, rename
  await run(page, '.uno:DuplicateSlide');
  expect(await count(page)).toBe(3);
  await run(page, '.uno:MoveSlideFirst');
  expect(await model<number>(page, 'c.curPage')).toBe(0);
  expect(await model<number>(page, 'c.slide(1).GetAutoLayout()')).toBe(0);
  await run(page, '.uno:HideSlide');
  expect(await model<boolean>(page, 'c.slide(0).IsExcluded()')).toBe(true);

  await run(page, '.uno:RenameSlide');
  await page.getByTestId('rename-slide').fill('Summary');
  await page.keyboard.press('Enter');
  expect(await model<string>(page, 'c.slide(0).GetName()')).toBe('Summary');

  // the slide pane: a click shows a slide, Delete deletes the selected one
  await clickThumb(page, 2);
  expect(await model<number>(page, 'c.curPage')).toBe(2);
  await page.keyboard.press('Delete');
  expect(await count(page)).toBe(2);
  await page.keyboard.press(`${mod}+z`);
  expect(await count(page)).toBe(3);
  expect(errors).toEqual([]);
});

test('the slide show shows the slides that are not hidden, then ends', async ({ page }) => {
  const errors = await fresh(page);
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+m`);
  await page.keyboard.press(`${mod}+m`);
  await run(page, '.uno:HideSlide');
  await page.keyboard.press('F5');
  await expect(page.getByTestId('slide-show')).toBeVisible();
  expect(await model<number>(page, 'c.slideShow.nPage')).toBe(0);
  await page.keyboard.press('Space');
  expect(await model<number>(page, 'c.slideShow.nPage')).toBe(1);
  // the hidden third slide is skipped: the end screen follows
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('show-canvas')).toHaveAttribute('data-end', 'true');
  await expect(page.getByTestId('slide-show').getByRole('status')).toHaveText('Click to exit presentation...');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('slide-show')).toBeHidden();
  expect(await model<number>(page, 'c.curPage')).toBe(1);
  await expect(page.getByTestId('slide-view')).toBeFocused();

  // from the current slide, ended by Escape
  await page.keyboard.press('Shift+F5');
  await expect(page.getByTestId('slide-show')).toBeVisible();
  expect(await model<number>(page, 'c.slideShow.nPage')).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('slide-show')).toBeHidden();
  expect(errors).toEqual([]);
});

test('an ODP presentation opens and saves', async ({ page }) => {
  // the file input and the download, not the File System Access pickers
  await page.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const errors = await fresh(page);
  const bytes = readFileSync(new URL('../../../specs/presentation/basic.odp', import.meta.url));
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+o`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Open file from this computer/ }).click();
  await (await chooser).setFiles({ name: 'basic.odp', mimeType: 'application/vnd.oasis.opendocument.presentation', buffer: bytes });
  await expect.poll(() => count(page)).toBe(3);
  expect(await texts(page, 0)).toEqual(['Workspace Office', 'A presentation|made in LibreOffice']);
  expect((await texts(page, 1))[1]).toBe('First point|\tDetail|Second point');
  expect(await model<boolean>(page, 'c.slide(2).IsExcluded()')).toBe(true);
  await expect(page.getByTestId('slide-status')).toHaveText('Slide 1 of 3');

  // downloaded as ODP
  const download = page.waitForEvent('download');
  await page.evaluate(() => (globalThis as unknown as { __presentation: { download(n: string, f: string): Promise<void> } }).__presentation.download('basic', 'odp'));
  const d = await download;
  expect(d.suggestedFilename()).toBe('basic.odp');
  const saved = readFileSync(await d.path());
  expect(saved.subarray(0, 2).toString()).toBe('PK');
  expect(errors).toEqual([]);
});

test('a PowerPoint presentation opens as a copy kept as ODP', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const errors = await fresh(page);
  const bytes = readFileSync(new URL('../../../specs/presentation/powerpoint.pptx', import.meta.url));
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+o`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Open file from this computer/ }).click();
  await (await chooser).setFiles({ name: 'powerpoint.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: bytes });
  await expect.poll(() => count(page)).toBe(3);
  expect(await texts(page, 0)).toEqual(['Quarterly Review', 'Workspace Office\vDecember 2026']);
  expect((await texts(page, 1))[1]).toBe('Where we are|\tSlides and layouts|\tText and outlines|What comes next|Questions');
  expect(await model<boolean>(page, 'c.slide(2).IsExcluded()')).toBe(true);
  // 16:9
  expect(await model<number>(page, 'c.slide(0).GetWidth()')).toBe(33867);
  // kept in the browser, never written back to the PowerPoint file: downloaded as ODP
  const download = page.waitForEvent('download');
  await page.evaluate(() => (globalThis as unknown as { __presentation: { download(n: string, f: string): Promise<void> } }).__presentation.download('powerpoint', 'odp'));
  expect((await download).suggestedFilename()).toBe('powerpoint.odp');

  // Download As writes PowerPoint again, which opens with the same slides
  const pptx = page.waitForEvent('download');
  await page.evaluate(() => (globalThis as unknown as { __presentation: { download(n: string, f: string): Promise<void> } }).__presentation.download('again', 'pptx'));
  const d = await pptx;
  expect(d.suggestedFilename()).toBe('again.pptx');
  const written = readFileSync(await d.path());
  expect(written.subarray(0, 2).toString()).toBe('PK');
  await page.keyboard.press(`${mod}+o`);
  const chooser2 = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Open file from this computer/ }).click();
  await (await chooser2).setFiles({ name: 'again.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: written });
  await expect.poll(() => model<string>(page, 'globalThis.__presentation.name')).toBe('again');
  expect(await count(page)).toBe(3);
  expect(await texts(page, 0)).toEqual(['Quarterly Review', 'Workspace Office\vDecember 2026']);
  expect((await texts(page, 1))[1]).toBe('Where we are|\tSlides and layouts|\tText and outlines|What comes next|Questions');
  expect(await model<boolean>(page, 'c.slide(2).IsExcluded()')).toBe(true);
  // nothing was lost on the way: no notice
  await expect(page.getByRole('alert')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the menus, context menus and the ribbon render without errors', async ({ page }) => {
  const errors = await fresh(page);
  for (const name of ['File', 'Edit', 'View', 'Insert', 'Format', 'Slide', 'Slide Show']) {
    await page.getByRole('menubar').getByRole('menuitem', { name, exact: true }).click();
    await expect(page.locator('.menu-popup').first()).toBeVisible();
    await page.keyboard.press('Escape');
  }
  // Slide > Layout lists Impress's layouts by name
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Slide', exact: true }).click();
  await page.getByRole('menuitem', { name: /Layout/ }).first().hover();
  await page.getByRole('menuitem', { name: /Title Only/ }).click();
  expect(await model<number>(page, 'c.slide().GetAutoLayout()')).toBe(19);
  // the slide's and the slide pane's context menus
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + box.height - 20, { button: 'right' });
  await expect(page.getByRole('menu', { name: 'Context menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await clickThumb(page, 0, { button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Rename Slide/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await run(page, 'app:MenuRibbon');
  await expect(page.getByRole('tablist', { name: 'Ribbon tabs' })).toBeVisible();
  for (const tab of ['Home', 'Insert', 'Layout', 'Slide Show', 'View']) {
    const t = page.getByRole('tab', { name: tab, exact: true });
    if (await t.count()) await t.click();
  }
  expect(errors).toEqual([]);
});

test('drawing objects: shapes, text boxes and images are drawn, moved, resized, arranged and deleted', async ({ page }) => {
  const errors = await fresh(page);
  const objs = () => model<{ kind: number; type?: string; text: string; r: [number, number, number, number]; graphic: boolean }[]>(page,
    '[...c.slide()].filter((o) => c.slide().GetPresObjKind(o) === 0).map((o) => { const r = o.GetSnapRect(); return { kind: o.GetObjIdentifier(), type: o.mpShape?.m_sType, text: (o.GetOutlinerParaObject()?.GetParagraphs() ?? []).map((p) => p.aText).join("|"), r: [r.Left(), r.Top(), r.GetWidth(), r.GetHeight()], graphic: !!o.mpGraphic }; })');
  const marked = () => model<number>(page, 'c.view.GetMarkedObjectList().length');
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  const w = await model<number>(page, 'c.slide().GetWidth()');
  const s = box.width / w;
  /** a point of the slide (1/100 mm) on the screen */
  const at = (x: number, y: number) => [box.x + x * s, box.y + y * s] as const;
  const drag = async (a: readonly [number, number], b: readonly [number, number]) => {
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    await page.mouse.move(...b);
    await page.mouse.up();
  };

  // an ellipse drawn with the mouse, marked
  await run(page, '.uno:Ellipse');
  await drag(at(2000, 12000), at(6000, 15000));
  let o = await objs();
  expect(o).toHaveLength(1);
  expect(o[0]!.type).toBe('ellipse');
  expect(Math.abs(o[0]!.r[2] - 4000)).toBeLessThan(100);
  expect(await marked()).toBe(1);

  // moved by dragging, and with the arrow keys
  await drag(at(4000, 13500), at(9000, 13500));
  o = await objs();
  expect(Math.abs(o[0]!.r[0] - 7000)).toBeLessThan(100);
  await page.keyboard.press('ArrowDown');
  expect((await objs())[0]!.r[1]).toBe(o[0]!.r[1] + 100);

  // resized at its bottom right handle
  const r = (await objs())[0]!.r;
  await drag(at(r[0] + r[2], r[1] + r[3]), at(r[0] + r[2] + 2000, r[1] + r[3] + 1000));
  expect(Math.abs((await objs())[0]!.r[2] - 6000)).toBeLessThan(100);

  // typing into the marked shape edits its text
  await page.keyboard.type('Inside');
  await page.keyboard.press('Escape');
  expect((await objs())[0]!.text).toBe('Inside');

  // a text box: a click with the text tool, its text typed at once
  await run(page, '.uno:Text');
  await page.mouse.click(...at(1000, 1000));
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.type('A note');
  await page.keyboard.press('Escape');
  o = await objs();
  expect(o.map((x) => x.text)).toEqual(['Inside', 'A note']);
  expect(o[1]!.kind).toBe(16);
  // an empty new text box is removed
  await page.keyboard.press('Escape');
  await run(page, '.uno:Text');
  await page.mouse.click(...at(15000, 15000));
  await page.keyboard.press('Escape');
  expect(await objs()).toHaveLength(2);

  // an image from a file, in the middle of the slide
  const chooser = page.waitForEvent('filechooser');
  await run(page, '.uno:InsertGraphic');
  await (await chooser).setFiles('public/calc/icon-192.png');
  await expect.poll(async () => (await objs()).length).toBe(3);
  expect((await objs())[2]!.graphic).toBe(true);

  // arranged: the image sent to the back
  await run(page, '.uno:SendToBack');
  expect((await objs()).map((x) => x.graphic)).toEqual([true, false, false]);

  // the line and fill of a shape
  await page.keyboard.press('Escape');
  await clickObject(page, await model<number>(page, '[...c.slide()].findIndex((o) => o.mpShape?.m_sType === "ellipse")'));
  await run(page, '.uno:FillColor', { FillColor: 0x00ff00 });
  expect(await model<string>(page, '[...c.slide()].find((o) => o.mpShape?.m_sType === "ellipse").mpShape.m_aFill')).toBe('#00ff00');

  // deleted, and back with undo
  await page.keyboard.press('Delete');
  expect(await objs()).toHaveLength(2);
  await page.keyboard.press(`${mod}+z`);
  expect(await objs()).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('animations: an effect added in the Animation pane plays in the slide show', async ({ page }) => {
  const errors = await fresh(page);
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  const w = await model<number>(page, 'c.slide().GetWidth()');
  const s = box.width / w;
  const at = (x: number, y: number) => [box.x + x * s, box.y + y * s] as const;
  const effects = () => model<{ id: string; sub: string; type: number; dur: number }[]>(page,
    'c.slide().getMainSequence().getSequence().map((e) => ({ id: e.getPresetId(), sub: e.getPresetSubType(), type: e.getNodeType(), dur: e.getDuration() }))');

  // an ellipse, marked
  await run(page, '.uno:Ellipse');
  await page.mouse.move(...at(3000, 11000));
  await page.mouse.down();
  await page.mouse.move(...at(5000, 13000));
  await page.mouse.move(...at(7000, 15000));
  await page.mouse.up();

  // View > Animation: the pane; Fly In from the left added to the ellipse
  await run(page, '.uno:CustomAnimation');
  const pane = page.getByTestId('animation-pane');
  await expect(pane).toBeVisible();
  await expect(pane.getByTestId('animation-list')).toContainText('Select an object');
  await pane.getByTestId('animation-effect').selectOption('ooo-entrance-fly-in');
  await pane.getByTestId('animation-direction').selectOption('from-left');
  await pane.getByTestId('animation-add').click();
  expect(await effects()).toEqual([{ id: 'ooo-entrance-fly-in', sub: 'from-left', type: 1, dur: 0.5 }]);
  await expect(pane.getByTestId('animation-list').getByRole('option')).toHaveCount(1);
  await expect(pane.getByTestId('animation-list').getByRole('option')).toContainText('Fly In');

  // the selected effect changed: another effect, its duration; each change is one undo step
  await pane.getByTestId('animation-effect').selectOption('ooo-entrance-appear');
  expect((await effects())[0]!.id).toBe('ooo-entrance-appear');
  await page.keyboard.press(`${mod}+z`);
  expect((await effects())[0]!.id).toBe('ooo-entrance-fly-in');
  await pane.getByTestId('animation-duration').fill('0.3');
  await pane.getByTestId('animation-duration').press('Enter');
  expect((await effects())[0]!.dur).toBeCloseTo(0.3);
  await pane.getByTestId('animation-preview').waitFor();

  // the show: the ellipse waits for the click, then flies in
  const h = await model<number>(page, 'c.slide().GetHeight()');
  const pixel = () => page.evaluate(([x, y, sw, sh]) => {
    const cv = document.querySelector('[data-testid=show-canvas]') as HTMLCanvasElement;
    const d = cv.getContext('2d')!.getImageData(Math.round((x / sw) * cv.width), Math.round((y / sh) * cv.height), 1, 1).data;
    return [d[0], d[1], d[2]];
  }, [5000, 13000, w, h] as const);
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press('F5');
  await expect(page.getByTestId('slide-show')).toBeVisible();
  expect(await pixel()).toEqual([255, 255, 255]);
  await page.keyboard.press('Space');
  expect(await model<number>(page, 'c.slideShow.nClicks')).toBe(1);
  await expect(page.getByTestId('show-canvas')).toHaveAttribute('data-effects-done', 'true');
  expect(await pixel()).not.toEqual([255, 255, 255]);
  // back: the effect undone; on: again, then the end
  await page.keyboard.press('ArrowLeft');
  expect(await model<number>(page, 'c.slideShow.nClicks')).toBe(0);
  expect(await pixel()).toEqual([255, 255, 255]);
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('show-canvas')).toHaveAttribute('data-end', 'true');
  await page.keyboard.press('Escape');

  // removed from the pane
  await pane.getByTestId('animation-list').getByRole('option').click();
  await pane.getByTestId('animation-remove').click();
  expect(await effects()).toEqual([]);
  expect(errors).toEqual([]);
});

test('slide transitions: the pane, undo and the show', async ({ page }) => {
  const errors = await fresh(page);
  const transition = (n: number) => model<[string, string, boolean, number, number, number]>(page,
    `(() => { const p = c.slide(${n}); return [p.getTransitionType(), p.getTransitionSubtype(), p.getTransitionDirection(), p.getTransitionDuration(), p.GetPresChange(), p.GetTime()]; })()`);
  await run(page, '.uno:InsertPage');
  expect(await count(page)).toBe(2);

  // Slide > Slide Transition: the pane, Push (its first variant) on the second slide
  await run(page, '.uno:SlideChangeWindow');
  const pane = page.getByTestId('transition-pane');
  await expect(pane).toBeVisible();
  await expect(pane.getByTestId('transition-none')).toHaveAttribute('aria-selected', 'true');
  await pane.getByTestId('transition-push').click();
  expect((await transition(1)).slice(0, 2)).toEqual(['pushWipe', 'fromTop']);
  await expect(pane.getByTestId('transition-preview')).toHaveAttribute('data-played', '1');
  await pane.getByTestId('transition-variant').selectOption('push-left');
  expect((await transition(1)).slice(0, 2)).toEqual(['pushWipe', 'fromRight']);
  await pane.getByTestId('transition-duration').fill('0.4');
  await pane.getByTestId('transition-duration').press('Enter');
  expect((await transition(1))[3]).toBeCloseTo(0.4);
  // each change is one undo step (a text field keeps its own undo: from the list)
  await pane.getByTestId('transition-list').focus();
  await page.keyboard.press(`${mod}+z`);
  expect((await transition(1))[3]).toBe(2);
  await page.keyboard.press(`${mod}+y`);
  expect((await transition(1))[3]).toBeCloseTo(0.4);
  // the first slide changes automatically after a second
  await clickThumb(page, 0);
  await expect(pane.getByTestId('transition-none')).toHaveAttribute('aria-selected', 'true');
  await pane.getByTestId('transition-auto').check();
  await pane.getByTestId('transition-time').fill('1');
  await pane.getByTestId('transition-time').press('Enter');
  expect((await transition(0)).slice(4)).toEqual([1, 1]);
  // the Animation pane takes the transition pane's place
  await run(page, '.uno:CustomAnimation');
  await expect(pane).toBeHidden();
  await run(page, '.uno:SlideChangeWindow');
  await expect(pane).toBeVisible();

  // the show: the first slide moves on by itself, the push plays, then the end
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press('F5');
  await expect(page.getByTestId('slide-show')).toBeVisible();
  await expect.poll(() => model<number>(page, 'c.slideShow.nPage'), { timeout: 5000 }).toBe(1);
  await expect(page.getByTestId('show-canvas')).toHaveAttribute('data-effects-done', 'true');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('show-canvas')).toHaveAttribute('data-end', 'true');
  await page.keyboard.press('Escape');

  // Apply Transition to All Slides
  await clickThumb(page, 1);
  await pane.getByTestId('transition-apply-all').click();
  expect((await transition(0)).slice(0, 4)).toEqual(['pushWipe', 'fromRight', true, 0.4]);
  expect(errors).toEqual([]);
});

test('text formatting: the selection, typing on, the bar and marked objects', async ({ page }) => {
  const errors = await fresh(page);
  /** The runs of a placeholder's paragraphs ([text, items]) and their paragraph attributes. */
  const runs = (i: number) => model<{ runs: [string, Record<string, unknown>][]; para?: Record<string, unknown> }[]>(page,
    `(() => { const o = [...c.slide()][${i}]; const ps = c.textEdit && c.editedObject() === o ? c.textEdit.edit.paras : o.GetOutlinerParaObject().GetParagraphs(); return ps.map((p) => ({ runs: (p.maCharAttribs ?? []).map((a) => [p.aText.slice(a.nStart, a.nEnd), a.aItems]), para: p.maParaAttribs })); })()`);

  await clickObject(page, 0);
  await page.keyboard.type('Plain bold');
  // the Text Formatting bar while editing
  const bar = page.getByTestId('text-formatting-bar');
  await expect(bar).toBeVisible();
  // the last word selected and bold (Ctrl+B); the bar shows it
  await page.keyboard.press(`${mod === 'Meta' ? 'Alt' : 'Control'}+Shift+ArrowLeft`);
  await page.keyboard.press(`${mod}+b`);
  expect((await runs(0))[0]!.runs).toEqual([['bold', { EE_CHAR_WEIGHT: true }]]);
  await expect(bar.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
  // typing on after it stays bold
  await page.keyboard.press('End');
  await page.keyboard.type('er');
  expect((await runs(0))[0]!.runs).toEqual([['bolder', { EE_CHAR_WEIGHT: true }]]);
  // the font size box sets the selection's size; Ctrl+E centres the paragraph
  await page.keyboard.press('Shift+Home');
  const size = bar.getByRole('combobox', { name: 'Font size', exact: true });
  await size.fill('40');
  await size.press('Enter');
  expect((await runs(0))[0]!.runs.map(([, r]) => r['EE_CHAR_FONTHEIGHT'])).toEqual([1411, 1411]);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.press(`${mod}+e`);
  expect((await runs(0))[0]!.para).toEqual({ EE_PARA_JUST: 3 });
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  expect((await runs(0))[0]!.runs.map(([t]) => t)).toEqual(['Plain ', 'bolder']);

  // the object marked: italic and a colour go to all its text, as one undo step each
  await clickObject(page, 0);
  await page.keyboard.press('Escape');
  await run(page, '.uno:SelectAll');
  await run(page, '.uno:Italic');
  await run(page, '.uno:Color', { Color: 0xff0000 });
  expect((await runs(0))[0]!.runs.every(([, r]) => r['EE_CHAR_ITALIC'] === true && r['EE_CHAR_COLOR'] === '#ff0000')).toBe(true);
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+z`);
  expect((await runs(0))[0]!.runs.every(([, r]) => r['EE_CHAR_COLOR'] === undefined)).toBe(true);
  // Clear Direct Formatting
  await run(page, '.uno:SetDefault');
  expect(await runs(0)).toEqual([{ runs: [] }]);
  expect(errors).toEqual([]);
});

test('slide backgrounds: Slide Properties, the master background, an image and undo', async ({ page }) => {
  const errors = await fresh(page);
  const fill = (n: number) => model<{ XATTR_FILLSTYLE?: string; XATTR_FILLCOLOR?: string; XATTR_FILLBMP_STRETCH?: boolean }>(page,
    `(() => { const f = c.slide(${n}).getSdrPageProperties().GetItemSet(); return { XATTR_FILLSTYLE: f.XATTR_FILLSTYLE, XATTR_FILLCOLOR: f.XATTR_FILLCOLOR, XATTR_FILLBMP_STRETCH: f.XATTR_FILLBMP_STRETCH }; })()`);
  // a pixel near the slide's bottom right corner, where no placeholder is
  const pixel = () => page.evaluate(() => {
    const cv = document.querySelector('[data-testid=slide-canvas]') as HTMLCanvasElement;
    const d = cv.getContext('2d')!.getImageData(Math.round(cv.width * 0.98), Math.round(cv.height * 0.97), 1, 1).data;
    return [d[0], d[1], d[2]];
  });
  await run(page, '.uno:InsertPage');
  expect(await pixel()).toEqual([255, 255, 255]);

  // Slide > Slide Properties: a colour on the second slide
  await run(page, '.uno:SlideSetup');
  const dlg = page.getByRole('dialog', { name: 'Slide Properties' });
  await dlg.getByRole('tab', { name: 'Background' }).click();
  await expect(dlg.getByTestId('background-none')).toBeChecked();
  await dlg.getByTestId('background-color').check();
  await dlg.getByTestId('background-color-value').fill('#ff0000');
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect(await fill(1)).toEqual({ XATTR_FILLSTYLE: 'SOLID', XATTR_FILLCOLOR: '#ff0000' });
  await expect.poll(pixel).toEqual([255, 0, 0]);
  // a gradient instead
  await run(page, '.uno:SlideSetup');
  await dlg.getByRole('tab', { name: 'Background' }).click();
  await expect(dlg.getByTestId('background-color')).toBeChecked();
  await dlg.getByTestId('background-gradient').check();
  await dlg.getByTestId('background-gradient-style').selectOption('radial');
  await dlg.getByRole('button', { name: 'OK' }).click();
  expect((await fill(1)).XATTR_FILLSTYLE).toBe('GRADIENT');
  expect(await model<string>(page, 'c.slide(1).getSdrPageProperties().GetItemSet().XATTR_FILLGRADIENT.eStyle')).toBe('radial');
  // undo: the colour again, then none
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+z`);
  expect(await fill(1)).toEqual({ XATTR_FILLSTYLE: 'SOLID', XATTR_FILLCOLOR: '#ff0000' });
  await page.keyboard.press(`${mod}+z`);
  expect(await fill(1)).toEqual({});
  await expect.poll(pixel).toEqual([255, 255, 255]);

  // Set Background Image: the image stretched over the slide; Save Background Image is enabled
  const chooser = page.waitForEvent('filechooser');
  await run(page, '.uno:SelectBackground');
  await (await chooser).setFiles({ name: 'icon.png', mimeType: 'image/png', buffer: readFileSync(new URL('../../../public/writer/icon-192.png', import.meta.url)) });
  await expect.poll(() => fill(1)).toEqual({ XATTR_FILLSTYLE: 'BITMAP', XATTR_FILLBMP_STRETCH: true });
  const download = page.waitForEvent('download');
  await run(page, '.uno:SaveBackground');
  expect((await download).suggestedFilename()).toBe('Background.png');

  // the master's background shows where a slide has none, unless Master Background is off
  await model(page, `(() => { d.BegUndo(); d.GetMasterSdPage(0, 0).getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: 'SOLID', XATTR_FILLCOLOR: '#00ff00' }); d.EndUndo(); c.notify(); })()`);
  await clickThumb(page, 0);
  await expect.poll(pixel).toEqual([0, 255, 0]);
  await run(page, '.uno:DisplayMasterBackground');
  expect(await model<boolean>(page, 'c.slide(0).IsMasterBackgroundVisible()')).toBe(false);
  await expect.poll(pixel).toEqual([255, 255, 255]);
  expect(errors).toEqual([]);
});

test('the colour window offers the design palette', async ({ page }) => {
  const errors = await fresh(page);
  await clickObject(page, 0);
  await page.keyboard.type('colour');
  await page.keyboard.press(`${mod}+a`);
  await page.locator('.color-control').first().click();
  await page.locator('.color-window').getByRole('combobox', { name: 'Palette' }).selectOption('design');
  const palette = page.locator('.color-window').getByRole('region', { name: 'Design Colors' });
  await expect(palette.getByRole('button')).toHaveCount(96);
  await palette.getByRole('button', { name: 'blue-500 (#2b7fff)' }).click();
  await page.locator('.color-control').first().click();
  await expect(page.locator('.color-window').getByRole('button', { name: 'blue-500 (#2b7fff)' })).toHaveClass(/ on/);
  const automatic = page.locator('.color-window').getByRole('button', { name: 'Automatic' });
  await expect(automatic).toHaveAttribute('aria-pressed', 'false');
  // Automatic is shown as chosen once it is the text's colour
  await automatic.click();
  await page.locator('.color-control').first().click();
  await expect(automatic).toHaveAttribute('aria-pressed', 'true');
  // Escape closes the window only: the text is still being edited
  await page.keyboard.press('Escape');
  await expect(page.locator('.color-window')).toHaveCount(0);
  expect(await model<boolean>(page, '!!c.textEdit')).toBe(true);
  // with several colours selected, nothing is
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.locator('.color-control').first().click();
  await palette.getByRole('button', { name: 'blue-500 (#2b7fff)' }).click();
  await page.keyboard.press(`${mod}+a`);
  await page.locator('.color-control').first().click();
  await expect(automatic).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.color-swatch.on')).toHaveCount(0);
  expect(errors).toEqual([]);
});
