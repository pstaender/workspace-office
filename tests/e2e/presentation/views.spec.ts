import { expect, test, type Page } from '@playwright/test';

// View > Normal, Outline, Notes and Slide Sorter (their tabs above the edit view)

/** Reads the model through the page's `__presentation` (the views are painted on canvases). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
/** The slides' titles, then their outlines. */
const titles = (page: Page) => model<string[]>(page, "Array.from({ length: c.showSlideCount() }, (_, i) => { const o = [...c.showSlide(i)][0]; return o.IsEmptyPresObj() ? '' : o.GetOutlinerParaObject().GetParagraphs().map((p) => p.aText).join('|'); })");
const body = (page: Page, n: number) => model<string>(page, `(() => { const o = [...c.showSlide(${n})][1]; return !o || o.IsEmptyPresObj() ? '' : o.GetOutlinerParaObject().GetParagraphs().map((p) => '>'.repeat(Math.max(0, p.nDepth)) + p.aText).join('|'); })()`);
const selected = (page: Page) => model<number[]>(page, 'c.selectedSlides()');
const cur = (page: Page) => model<number>(page, 'c.curPage');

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
/** Slides with these titles, typed in the outline. */
async function typeSlides(page: Page, ...l: string[]) {
  await page.getByTestId('view-tab-outline').click();
  await expect(page.getByTestId('outline-editor')).toBeFocused();
  await page.keyboard.type(l.join('\n'));
  expect(await titles(page)).toEqual(l);
}
/** The middle of a slide in the slide sorter, on the screen (or fx, fy of its box from its top left). */
async function slidePos(page: Page, n: number, fx = 0.5, fy = 0.5) {
  const el = page.getByTestId('slide-sorter');
  const p = await el.evaluate((e, n) => { const d = (e as HTMLElement).dataset, k = Number(d.columns);
    return { x: Number(d.columnLeft) + (n % k) * Number(d.columnStep) - e.scrollLeft, y: Number(d.rowTop) + Math.floor(n / k) * Number(d.rowStep) - e.scrollTop, w: Number(d.columnWidth), h: Number(d.rowHeight) }; }, n);
  const box = (await el.boundingBox())!;
  return { x: box.x + p.x + p.w * fx, y: box.y + p.y + p.h * fy };
}
const clickSlide = async (page: Page, n: number, o?: { button?: 'right'; clickCount?: number }) => { const p = await slidePos(page, n); await page.mouse.click(p.x, p.y, o); };
const drag = async (page: Page, a: { x: number; y: number }, b: { x: number; y: number }) => {
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
};

test('the outline edits titles and outlines of all slides, with levels, moving and undo', async ({ page }) => {
  const errors = await fresh(page);
  await typeSlides(page, 'First', 'Second', 'Third');
  expect(await cur(page)).toBe(2);
  await expect(page.getByTestId('slide-status')).toHaveText('Slide 3 of 3');

  // text on the second slide: a new title is demoted with Tab
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  expect(await cur(page)).toBe(1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('point');
  expect(await titles(page)).toEqual(['First', 'Second', 'point', 'Third']);
  await page.keyboard.press('Tab');
  expect(await titles(page)).toEqual(['First', 'Second', 'Third']);
  expect(await body(page, 1)).toBe('point');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('deeper');
  expect(await body(page, 1)).toBe('point|>deeper');
  await page.getByTestId('outline-view').screenshot({ path: test.info().outputPath('outline.png') });

  // bold formatting goes into the slide
  await page.keyboard.press('Shift+Home');
  await run(page, '.uno:Bold');
  expect(await model(page, '[...c.showSlide(1)][1].GetOutlinerParaObject().GetParagraphs()[1].maCharAttribs[0].aItems.EE_CHAR_WEIGHT')).toBe(true);

  // undo is the document's: the formatting, the typing, the level
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await body(page, 1)).toBe('point|>');
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await body(page, 1)).toBe('point');
  await page.keyboard.press(`${mod}+y`);
  await page.keyboard.press(`${mod}+y`);
  await page.keyboard.press(`${mod}+y`);
  expect(await body(page, 1)).toBe('point|>deeper');

  // Move Up on a title moves its slide; the slide pane goes to a slide's title
  await page.getByTestId('slide-pane').evaluate((e) => { const d = (e as HTMLElement).dataset; e.setAttribute('data-y', String(Number(d.rowTop) + 2 * Number(d.rowStep) + Number(d.rowHeight) / 2)); });
  const box = (await page.getByTestId('slide-pane').boundingBox())!;
  await page.mouse.click(box.x + 110, box.y + Number(await page.getByTestId('slide-pane').getAttribute('data-y')));
  expect(await model(page, 'c.outline.edit.paras[c.outline.edit.caret.nPara].aText')).toBe('Third');
  const up = page.getByTestId('outline-toolbar').getByRole('button', { name: 'Move selected paragraphs up one paragraph' });
  for (let i = 0; i < 3; i++) await up.click();
  expect(await titles(page)).toEqual(['First', 'Third', 'Second']);
  expect(errors).toEqual([]);
});

test('find and replace in the outline, and in the notes, whose matches open the Notes view', async ({ page }) => {
  const errors = await fresh(page);
  await typeSlides(page, 'apple', 'banana', 'cherry');
  await page.keyboard.press(`${mod}+f`);
  const find = page.locator('.findbar input').first();
  await find.fill('banana');
  await find.press('Enter');
  expect(await model(page, 'c.outline.edit.selectedText()')).toBe('banana');
  await page.keyboard.press('Escape');

  // the notes of the second slide
  await page.getByTestId('view-tab-notes').click();
  await expect(page.getByTestId('slide-view')).toBeVisible();
  expect(await cur(page)).toBe(1);
  expect(await model(page, 'c.slide().GetPageKind()')).toBe(1);
  const r = await model<[number, number, number]>(page, '(() => { const r = [...c.slide()][1].GetLogicRect(); return [r.Center().X(), r.Center().Y(), c.slide().GetWidth()]; })()');
  const cv = (await page.getByTestId('slide-canvas').boundingBox())!, s = cv.width / r[2];
  await page.mouse.click(cv.x + r[0] * s, cv.y + r[1] * s);
  await page.keyboard.type('Remember the durian');
  await page.keyboard.press('Escape');
  await page.getByTestId('slide-view').screenshot({ path: test.info().outputPath('notes.png') });
  expect(await model(page, '[...c.slide()][1].GetOutlinerParaObject().GetParagraphs()[0].aText')).toBe('Remember the durian');
  // a slide cannot be inserted from the notes page
  expect(await run(page, '.uno:InsertSlide')).toBe(false);

  // printed from here the notes pages, with their slides
  await page.evaluate(() => { window.print = () => {}; });
  await run(page, '.uno:Print');
  await expect(page.locator('.print-host .print-page')).toHaveCount(3);
  const printed = await page.locator('.print-host .print-page').nth(1).textContent();
  expect(printed).toContain('banana');
  expect(printed).toContain('durian');
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));

  await page.getByTestId('view-tab-normal').click();
  await run(page, '.uno:FirstSlide');
  await run(page, '.uno:SearchDialog');
  await find.fill('durian');
  await find.press('Enter');
  await expect(page.getByTestId('view-tab-notes')).toHaveAttribute('aria-selected', 'true');
  expect(await cur(page)).toBe(1);
  expect(await model(page, 'c.textEdit.edit.selectedText()')).toBe('durian');
  // a match on a slide goes back to Normal
  await find.fill('cherry');
  await find.press('Enter');
  await expect(page.getByTestId('view-tab-normal')).toHaveAttribute('aria-selected', 'true');
  expect(await model(page, 'c.textEdit.edit.selectedText()')).toBe('cherry');
  expect(errors).toEqual([]);
});

test('the slide sorter selects, moves, copies and deletes slides', async ({ page, context }) => {
  const errors = await fresh(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await typeSlides(page, 'A', 'B', 'C', 'D', 'E', 'F');
  await page.getByTestId('view-tab-sorter').click();
  const sorter = page.getByTestId('slide-sorter');
  await expect(sorter).toBeFocused();
  await expect(page.getByTestId('slide-pane')).toHaveCount(0);
  expect(await cur(page)).toBe(5);
  expect(await sorter.getAttribute('data-columns')).toBe('4');

  // the mouse: a click, Shift, Ctrl
  await clickSlide(page, 0);
  await page.keyboard.down('Shift'); await clickSlide(page, 2); await page.keyboard.up('Shift');
  expect(await selected(page)).toEqual([0, 1, 2]);
  await page.keyboard.down(mod); await clickSlide(page, 1); await clickSlide(page, 4); await page.keyboard.up(mod);
  expect(await selected(page)).toEqual([0, 2, 4]);
  await sorter.screenshot({ path: test.info().outputPath('sorter.png') });

  // the keyboard: by a slide and a row, Shift extends, Ctrl moves the focus alone
  await clickSlide(page, 1);
  await page.keyboard.press('ArrowDown');
  expect(await cur(page)).toBe(5);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowRight');
  expect(await selected(page)).toEqual([1, 2]);
  await page.keyboard.press('Control+ArrowRight');
  expect(await selected(page)).toEqual([1, 2]);
  await page.keyboard.press('Control+Space');
  expect(await selected(page)).toEqual([1, 2, 3]);

  // a rubber band from the empty place after the last slide
  await drag(page, await slidePos(page, 6, 0.5, 0.5), await slidePos(page, 5, 0.5, 0.5));
  expect(await selected(page)).toEqual([5]);
  // a click there selects nothing: slides cannot be deleted
  await clickSlide(page, 6);
  expect(await selected(page)).toEqual([]);
  expect(await run(page, '.uno:DeleteSlide')).toBe(false);

  // dragging: B before E's place, as one undo action
  await drag(page, await slidePos(page, 1), await slidePos(page, 3, 0.95));
  expect(await titles(page)).toEqual(['A', 'C', 'D', 'B', 'E', 'F']);
  await page.keyboard.press(`${mod}+z`);
  expect(await titles(page)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);

  // copy and paste with the keys, cut from the menu, duplicate, delete
  await clickSlide(page, 0);
  await page.keyboard.press(`${mod}+c`);
  await clickSlide(page, 2);
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C', 'A', 'D', 'E', 'F']);
  expect(await selected(page)).toEqual([3]);
  await page.keyboard.press('Delete');
  await clickSlide(page, 1);
  await run(page, '.uno:Cut');
  await expect.poll(() => titles(page)).toEqual(['A', 'C', 'D', 'E', 'F']);
  await page.keyboard.press('End');
  await run(page, '.uno:Paste');
  await expect.poll(() => titles(page)).toEqual(['A', 'C', 'D', 'E', 'F', 'B']);
  await page.keyboard.press(`${mod}+a`);
  expect((await selected(page)).length).toBe(6);
  await run(page, '.uno:DuplicateSlide');
  expect((await titles(page)).join('')).toBe('ACDEFBACDEFB');
  await page.keyboard.press(`${mod}+z`);

  // the context menu is the slides', a right click selecting a slide not selected
  await clickSlide(page, 1);
  await clickSlide(page, 3, { button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Duplicate Slide' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await selected(page)).toEqual([3]);

  // zoom: fewer slides in a row; a double click edits the slide in Normal view
  await run(page, '.uno:ZoomPlus');
  expect(await sorter.getAttribute('data-columns')).toBe('3');
  const p = await slidePos(page, 2);
  await page.mouse.dblclick(p.x, p.y);
  await expect(page.getByTestId('slide-view')).toBeVisible();
  expect(await cur(page)).toBe(2);
  expect(errors).toEqual([]);
});

test('the views: tabs, menu, disabled commands, the master views, and the view kept on reloading', async ({ page }) => {
  const errors = await fresh(page);
  await typeSlides(page, 'A', 'B');
  // the outline has no drawing tools
  expect(await run(page, '.uno:Rect')).toBe(false);
  expect(await run(page, '.uno:ZoomPage')).toBe(false);
  await run(page, '.uno:DiaMode');
  expect(await run(page, '.uno:SearchDialog')).toBe(false);
  await run(page, '.uno:NotesMasterPage');
  await expect(page.getByTestId('view-tab-notes')).toHaveText('Master Notes');
  expect(await model(page, 'c.slide().IsMasterPage() && c.slide().GetPageKind()')).toBe(1);
  await page.getByTestId('slide-view').screenshot({ path: test.info().outputPath('notesmaster.png') });
  await run(page, '.uno:CloseMasterView');
  expect(await model(page, 'c.mainView')).toBe('notes');
  expect(await cur(page)).toBe(1);
  await run(page, '.uno:ToggleTabBarVisibility');
  await expect(page.getByTestId('view-tabs')).toHaveCount(0);
  await run(page, '.uno:ToggleTabBarVisibility');
  await page.getByTestId('view-tab-outline').click();
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByTestId('outline-view')).toBeVisible();
  expect(await titles(page)).toEqual(['A', 'B']);
  expect(await cur(page)).toBe(1);
  expect(errors).toEqual([]);
});
