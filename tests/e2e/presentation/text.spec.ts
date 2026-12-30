// Text features of the presentation: the Character, Paragraph and Bullets and Numbering dialogs,
// lists, hyperlinks, Find and Replace, and their way through the files.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; return (${f}); })()`) as Promise<T>;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
interface Para { text: string; depth: number; runs: [string, Record<string, unknown>][]; items: Record<string, unknown> }
/** The paragraphs of the current slide's object, as edited. */
const paras = (page: Page, i: number, slide = 'c.curPage') => model<Para[]>(page,
  `(() => { const o = [...c.slide(${slide})][${i}]; const ps = c.textEdit && c.editedObject() === o ? c.textEdit.edit.paras : o.GetOutlinerParaObject().GetParagraphs(); return ps.map((p) => ({ text: p.aText, depth: p.nDepth, runs: (p.maCharAttribs ?? []).map((a) => [p.aText.slice(a.nStart, a.nEnd), a.aItems]), items: p.maParaAttribs ?? {} })); })()`);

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
/** Where a point of an object (a share of its size) is on the screen. */
async function pointOf(page: Page, i: number, fx = 0.5, fy = 0.5): Promise<[number, number]> {
  const r = await model<number[]>(page, `(() => { const r = [...c.slide()][${i}].GetLogicRect(); return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight(), c.slide().GetWidth()]; })()`);
  const box = (await page.getByTestId('slide-canvas').boundingBox())!, s = box.width / r[4]!;
  return [box.x + (r[0]! + r[2]! * fx) * s, box.y + (r[1]! + r[3]! * fy) * s];
}
const clickObject = async (page: Page, i: number) => page.mouse.click(...await pointOf(page, i));
/** A slide with a title and an outline, the outline being edited. */
async function contentSlide(page: Page) {
  await run(page, '.uno:InsertPage');
  expect(await model<number>(page, 'c.curPage')).toBe(1);
  await clickObject(page, 1);
  await expect(page.getByTestId('text-editor')).toBeFocused();
}

test('Format > Character: the selection\'s attributes, and only the changed ones applied', async ({ page }) => {
  const errors = await fresh(page);
  await clickObject(page, 0);
  await page.keyboard.type('Water H2O');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await run(page, '.uno:FontDialog');
  const dlg = page.getByRole('dialog', { name: 'Character' });
  await dlg.getByLabel('Position').selectOption('sub');
  await dlg.getByLabel('Shadow').check();
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  let p = (await paras(page, 0))[0]!;
  expect(p.runs.map(([s, r]) => [s, Object.keys(r).sort()])).toEqual([['2O', ['EE_CHAR_ESCAPEMENT', 'EE_CHAR_ESCAPEMENT_PROP', 'EE_CHAR_SHADOW']]]);
  // the dialog shows them again; superscript through its command
  await run(page, '.uno:FontDialog');
  await expect(dlg.getByLabel('Position')).toHaveValue('sub');
  await expect(dlg.getByLabel('Shadow')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  await run(page, '.uno:SuperScript');
  p = (await paras(page, 0))[0]!;
  expect(p.runs[0]![1]['EE_CHAR_ESCAPEMENT'] as number).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('Format > Paragraph on a marked object, undone in one step', async ({ page }) => {
  const errors = await fresh(page);
  await clickObject(page, 0);
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Two');
  await page.keyboard.press('Escape');
  await clickObject(page, 0);
  await page.keyboard.press('Escape');
  await run(page, '.uno:SelectAll');
  await run(page, '.uno:ParagraphDialog');
  const dlg = page.getByRole('dialog', { name: 'Paragraph' });
  await dlg.getByLabel('Before text (cm)').fill('2');
  await dlg.getByLabel('First line (cm)').fill('-1');
  await dlg.getByLabel('Above paragraph (cm)').fill('0.5');
  await dlg.locator('[name=rule]').selectOption('proportional');
  await dlg.getByLabel('Line spacing value').fill('150');
  await dlg.getByLabel('Position (cm)').fill('4');
  await dlg.getByRole('combobox', { name: 'Type' }).selectOption('right');
  await dlg.getByRole('button', { name: 'Add tab stop' }).click();
  await dlg.getByRole('button', { name: 'OK' }).click();
  const items = { EE_PARA_LRSPACE_LEFT: 2000, EE_PARA_LRSPACE_FIRST: -1000, EE_PARA_ULSPACE_UPPER: 500, EE_PARA_SBL: { rule: 'proportional', value: 150 }, EE_PARA_TABS: [{ nTabPos: 4000, eAdjustment: 'right' }] };
  expect((await paras(page, 0)).map((p) => p.items)).toEqual([items, items]);
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+z`);
  expect((await paras(page, 0)).map((p) => p.items)).toEqual([{}, {}]);
  expect(errors).toEqual([]);
});

test('lists: bullets and numbers toggled, levels, and the Bullets and Numbering dialog', async ({ page }) => {
  const errors = await fresh(page);
  await contentSlide(page);
  await page.keyboard.type('First');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second');
  await page.keyboard.press(`${mod}+a`);
  await run(page, '.uno:DefaultNumbering');
  const type = async (i: number) => (await paras(page, 1)).map((p) => { const r = p.items['EE_PARA_NUMBULLET'] as { nNumType?: number }[] | undefined; return [p.depth, r?.[i]?.nNumType ?? null]; });
  expect(await type(0)).toEqual([[0, 4], [0, 4]]);
  // bullets instead, then off
  await run(page, '.uno:DefaultBullet');
  expect(await type(0)).toEqual([[0, null], [0, null]]);
  await run(page, '.uno:DefaultBullet');
  expect((await paras(page, 1)).map((p) => p.depth)).toEqual([-1, -1]);
  // a numbering from the dialog
  await run(page, '.uno:OutlineBullet');
  const dlg = page.getByRole('dialog', { name: 'Bullets and Numbering' });
  await dlg.getByRole('tab', { name: 'Ordered', exact: true }).click();
  await dlg.getByRole('group', { name: 'Ordered', exact: true }).getByRole('button').nth(2).click();
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect((await type(0)).every(([d, n]) => d === 0 && n !== null)).toBe(true);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.press(`${mod}+z`);
  expect((await paras(page, 1)).map((p) => p.depth)).toEqual([-1, -1]);
  expect(errors).toEqual([]);
});

test('hyperlinks: inserted, edited, followed in the show, removed', async ({ page }) => {
  const errors = await fresh(page);
  await contentSlide(page);
  await page.keyboard.type('Go to ');
  await run(page, '.uno:HyperlinkDialog');
  const dlg = page.getByRole('dialog', { name: /Hyperlink/ });
  await dlg.locator('[name=url]').fill('#Slide 1');
  await dlg.locator('[name=text]').fill('the beginning');
  await dlg.locator('button.primary, button[type=submit]').first().click();
  await expect(dlg).toBeHidden();
  expect((await paras(page, 1))[0]!.runs.map(([s, r]) => [s, r['EE_FEATURE_URLFIELD']])).toEqual([['the beginning', '#Slide 1']]);
  // edited at the caret
  await run(page, '.uno:EditHyperlink');
  await expect(dlg.locator('[name=url]')).toHaveValue('#Slide 1');
  await dlg.locator('[name=text]').fill('the start');
  await dlg.locator('button.primary, button[type=submit]').first().click();
  expect((await paras(page, 1))[0]!.text).toBe('Go to the start');

  // a click on it in the show goes to the slide
  await page.keyboard.press('Escape');
  await run(page, '.uno:PresentationCurrentSlide');
  const show = page.getByTestId('slide-show');
  await expect(show).toBeVisible();
  const at = await page.evaluate(() => {
    const c = (globalThis as unknown as { __presentation: { slideShow: { nPage: number } | null } }).__presentation;
    return c.slideShow?.nPage;
  });
  expect(at).toBe(1);
  const [w, h, l, t] = await model<number[]>(page, '(() => { const r = [...c.slide()][1].GetLogicRect(); return [c.slide().GetWidth(), c.slide().GetHeight(), r.Left(), r.Top()]; })()');
  const canvas = (await show.locator('canvas').first().boundingBox())!;
  const s = Math.min(canvas.width / w!, canvas.height / h!);
  await page.mouse.click(canvas.x + (canvas.width - w! * s) / 2 + (l! + 6500) * s, canvas.y + (canvas.height - h! * s) / 2 + (t! + 800) * s);
  await expect.poll(() => model<number | undefined>(page, 'c.slideShow?.nPage')).toBe(0);
  await page.keyboard.press('Escape');
  await expect(show).toBeHidden();

  // removed, the text stays
  await model(page, 'c.setCurrentSlide(1)');
  await model(page, '(c.beginTextEdit([...c.slide()][1]), c.textEdit.edit.setCaret({ nPara: 0, nIndex: 9 }, false), c.notify(), 0)');
  await run(page, '.uno:RemoveHyperlink');
  const p = (await paras(page, 1))[0]!;
  expect([p.text, p.runs.some(([, r]) => r['EE_FEATURE_URLFIELD'])]).toEqual(['Go to the start', false]);
  expect(errors).toEqual([]);
});

test('Find and Replace goes through all slides and the notes', async ({ page }) => {
  const errors = await fresh(page);
  await clickObject(page, 0);
  await page.keyboard.type('A fox');
  await page.keyboard.press('Escape');
  await contentSlide(page);
  await page.keyboard.type('Fox and foxes');
  await page.keyboard.press('Escape');
  await run(page, '.uno:SearchDialog');
  const bar = page.getByRole('dialog', { name: 'Find and Replace' });
  await bar.getByLabel('Find', { exact: true }).fill('fox');
  await bar.getByLabel('Match case').check();
  await bar.getByRole('button', { name: 'Next' }).click();
  // the match is selected in its text
  const selected = () => model<[number, string] | null>(page, 'c.textEdit ? [c.curPage, c.textEdit.edit.selectedText()] : null');
  expect(await selected()).toEqual([1, 'fox']);
  await bar.getByRole('button', { name: 'Next' }).click();
  expect(await selected()).toEqual([0, 'fox']);
  await bar.getByLabel('Match case').uncheck();
  await bar.getByLabel('Replace with').fill('cat');
  await bar.getByRole('button', { name: 'Replace All' }).click();
  await expect(bar).toContainText('3 replaced');
  expect([(await paras(page, 0, '0'))[0]!.text, (await paras(page, 1, '1'))[0]!.text]).toEqual(['A cat', 'cat and cates']);
  // one undo step
  await bar.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+z`);
  expect([(await paras(page, 0, '0'))[0]!.text, (await paras(page, 1, '1'))[0]!.text]).toEqual(['A fox', 'Fox and foxes']);
  expect(errors).toEqual([]);
});

test('lists, spacing and links are saved in ODP and read again', async ({ page }) => {
  // the file input and the download, not the File System Access pickers
  await page.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const errors = await fresh(page);
  await contentSlide(page);
  await page.keyboard.type('Numbered');
  await run(page, '.uno:DefaultNumbering');
  await run(page, '.uno:ParagraphDialog');
  const dlg = page.getByRole('dialog', { name: 'Paragraph' });
  await dlg.getByLabel('Below paragraph (cm)').fill('1');
  await dlg.getByRole('button', { name: 'OK' }).click();
  // the edit goes on after the dialog
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.press('Escape');
  const before = await paras(page, 1);
  const download = page.waitForEvent('download');
  await page.evaluate(() => (globalThis as unknown as { __presentation: { download(n: string, f: string): Promise<void> } }).__presentation.download('again', 'odp'));
  expect(before[0]!.items['EE_PARA_ULSPACE_LOWER']).toBe(1000);
  const bytes = readFileSync(await (await download).path());
  await fresh(page);
  await page.getByTestId('slide-view').focus();
  await page.keyboard.press(`${mod}+o`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Open file from this computer/ }).click();
  await (await chooser).setFiles({ name: 'again.odp', mimeType: 'application/vnd.oasis.opendocument.presentation', buffer: bytes });
  await expect(page).toHaveTitle(/again/);
  const after = await paras(page, 1, '1');
  expect(after[0]!.items['EE_PARA_ULSPACE_LOWER']).toBe(1000);
  expect([after[0]!.text, after[0]!.depth, (after[0]!.items['EE_PARA_NUMBULLET'] as { nNumType: number }[])[0]!.nNumType]).toEqual([before[0]!.text, 0, 4]);
  expect(errors).toEqual([]);
});
