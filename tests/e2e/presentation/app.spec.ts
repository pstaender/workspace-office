import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** Reads the model through the page's `__presentation` (the slides are painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; return (${f}); })()`) as Promise<T>;
/** The texts of the current slide's objects (its presentation objects in order), paragraphs joined by |. */
const texts = (page: Page, n?: number) => model<string[]>(page, `[...c.slide(${n ?? 'c.curPage'})].map((o) => o.IsEmptyPresObj() ? '' : (o.GetOutlinerParaObject()?.GetParagraphs() ?? []).map((p) => '\\t'.repeat(Math.max(0, p.nDepth)) + p.aText).join('|'))`);
const count = (page: Page) => model<number>(page, 'c.slideCount()');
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

test('text typed outside the paragraph blocks stays on one line, and a click puts the caret where it is', async ({ page }) => {
  const errors = await fresh(page);
  await clickObject(page, 0);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  // Firefox types after the editor's blocks when the caret is there: that text continues the
  // last paragraph, with the caret in it, so what follows does not become a paragraph of its own
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid=text-editor]')!;
    const n = el.appendChild(document.createTextNode('Hello'));
    const r = document.createRange();
    r.setStart(n, 5);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await page.keyboard.type(' world');
  await page.keyboard.press('Escape');
  expect(await texts(page)).toEqual(['Hello world', '']);

  // a click into the text puts the caret there (at the start of the title's first word)
  const r = await model<[number, number, number, number]>(page, '(() => { const r = [...c.slide()][0].GetLogicRect(); return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight()]; })()');
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  const scale = box.width / await model<number>(page, 'c.slide().GetWidth()');
  await page.mouse.click(box.x + (r[0] + r[2] / 2) * scale, box.y + (r[1] + r[3] / 2) * scale);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  // the caret is inside the text, not at its end
  const offset = await page.evaluate(() => { const s = getSelection()!; return s.anchorNode?.nodeType === Node.TEXT_NODE ? s.anchorOffset : -1; });
  expect(offset).toBeGreaterThan(0);
  expect(offset).toBeLessThan('Hello world'.length);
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
  await expect(page.getByTestId('slide-thumb').first()).toHaveClass(/hidden/);

  await run(page, '.uno:RenameSlide');
  await page.getByTestId('rename-slide').fill('Summary');
  await page.keyboard.press('Enter');
  expect(await model<string>(page, 'c.slide(0).GetName()')).toBe('Summary');

  // the slide pane: a click shows a slide, Delete deletes the selected one
  await page.getByTestId('slide-thumb').nth(2).click();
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
  await expect(page.getByTestId('show-end')).toHaveText('Click to exit presentation...');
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
  expect(await texts(page, 0)).toEqual(['Quarterly Review', 'Workspace Office|December 2026']);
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
  expect(await texts(page, 0)).toEqual(['Quarterly Review', 'Workspace Office|December 2026']);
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
  await page.getByTestId('slide-thumb').first().click({ button: 'right' });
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
