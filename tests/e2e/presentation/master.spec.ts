import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const d = c.doc; return (${f}); })()`) as Promise<T>;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const run = (page: Page, cmd: string, args?: Record<string, number>) => page.evaluate(([cmd, args]) => (globalThis as unknown as { __dispatch: (c: string, a?: Record<string, number>) => boolean }).__dispatch(cmd as string, args as Record<string, number> | undefined), [cmd, args] as const);
async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (localStorage.getItem('presentation:ui-mode') === null) localStorage.setItem('presentation:ui-mode', 'classic'); });
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}
/** A point of the current page (1/100 mm) in the window. */
async function at(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  const s = box.width / (await model<number>(page, 'c.slide().GetWidth()'));
  return [box.x + x * s, box.y + y * s];
}
/** The colour painted at a point of the slide. */
async function colorAt(page: Page, x: number, y: number): Promise<number[]> {
  const w = await model<number>(page, 'c.slide().GetWidth()');
  return page.evaluate(([x, y, w]) => {
    const cv = document.querySelector<HTMLCanvasElement>('[data-testid=slide-canvas]')!;
    const s = cv.width / w!;
    return [...cv.getContext('2d')!.getImageData(Math.round(x! * s), Math.round(y! * s), 1, 1).data].slice(0, 3);
  }, [x, y, w]);
}
/** Whether anything but white is painted in a part of the slide. */
async function inkIn(page: Page, x: number, y: number, w: number, h: number): Promise<boolean> {
  const pw = await model<number>(page, 'c.slide().GetWidth()');
  return page.evaluate(([x, y, w, h, pw]) => {
    const cv = document.querySelector<HTMLCanvasElement>('[data-testid=slide-canvas]')!;
    const s = cv.width / pw!;
    const d = cv.getContext('2d')!.getImageData(Math.round(x! * s), Math.round(y! * s), Math.round(w! * s), Math.round(h! * s)).data;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 128) return true;
    return false;
  }, [x, y, w, h, pw]);
}

test('the master view: a shape on the master shows on the slides, and formatting its title changes them', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:InsertSlide');
  await run(page, '.uno:SlideMasterPage');
  await expect(page.getByTestId('slide-status')).toHaveText('Master Slide: Default');
  await expect(page.getByTestId('master-view-bar')).toBeVisible();
  expect(await model(page, 'c.slideCount()')).toBe(1);

  // a rectangle drawn with the drawing tool
  await run(page, '.uno:BasicShapes.rectangle');
  const [x0, y0] = await at(page, 200, 200), [x1, y1] = await at(page, 2200, 1200);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 4 });
  await page.mouse.up();
  expect(await model(page, 'c.view.GetMarkedObjectList().length')).toBe(1);

  // the title's prompt cannot be changed, but its formatting goes into the style
  await page.keyboard.press('Escape');
  const r = await model<number[]>(page, '(() => { const r = [...c.slide()][0].GetLogicRect(); return [r.Left() + r.GetWidth() / 2, r.Top() + r.GetHeight() / 2]; })()');
  await page.mouse.click(...(await at(page, r[0]!, r[1]!)));
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.type('x');
  await page.keyboard.press('Backspace');
  await page.keyboard.press(`${mod}+b`);
  expect(await model(page, "d.GetStyleSheetPool().Find('Default~LT~Titel', 8).GetItemSet().EE_CHAR_WEIGHT")).toBe(true);
  expect(await model(page, "[...c.slide()][0].GetOutlinerParaObject().GetText()")).toBe('Click to edit the title text format');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Close Master View' }).click();
  await expect(page.getByTestId('slide-status')).toHaveText('Slide 2 of 2');
  expect(await colorAt(page, 1200, 700)).toEqual([0x72, 0x9f, 0xcf]);
  // Slide > Master Objects off, and undone
  await run(page, '.uno:DisplayMasterObjects');
  expect(await colorAt(page, 1200, 700)).toEqual([255, 255, 255]);
  await run(page, '.uno:Undo');
  expect(await colorAt(page, 1200, 700)).toEqual([0x72, 0x9f, 0xcf]);
  expect(errors).toEqual([]);
});

test('new, renamed, assigned and deleted masters', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:InsertSlide');
  await run(page, '.uno:SlideMasterPage');
  await page.getByRole('button', { name: 'New Master' }).click();
  await expect(page.getByTestId('slide-status')).toHaveText('Master Slide: Default 1');
  await run(page, '.uno:RenameMasterPage');
  await page.getByTestId('rename-master').fill('Default');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('rename-master')).toBeVisible();
  await page.getByTestId('rename-master').fill('Corporate');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('slide-status')).toHaveText('Master Slide: Corporate');
  await run(page, '.uno:CloseMasterView');

  await run(page, '.uno:PresentationLayout');
  await page.getByTestId('master-list').getByText('Corporate').click();
  await page.keyboard.press('Enter');
  expect(await model(page, '[0, 1].map((i) => c.slide(i).TRG_GetMasterPage().GetName())')).toEqual(['Default', 'Corporate']);
  // both masters are used now
  await run(page, '.uno:SlideMasterPage');
  await expect(page.getByTestId('slide-status')).toHaveText('Master Slide: Corporate');
  await expect(page.getByRole('button', { name: 'Delete Master' })).toBeDisabled();
  await run(page, '.uno:Undo');
  expect(await model(page, 'c.showSlide(1).TRG_GetMasterPage().GetName()')).toBe('Default');
  await page.getByRole('button', { name: 'Delete Master' }).click();
  expect(await model(page, 'c.slideCount()')).toBe(1);
  await run(page, '.uno:MasterLayouts');
  await page.getByTestId('master-bFooter').uncheck();
  await page.keyboard.press('Enter');
  expect(await model(page, '[...c.slide()].length')).toBe(4);
  expect(errors).toEqual([]);
});

test('Insert > Header and Footer: footer and slide number on the slides, not on the first', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:InsertSlide');
  await run(page, '.uno:HeaderAndFooter');
  await page.getByTestId('hf-footer-text').fill('Confidential');
  await page.getByTestId('hf-number').check();
  await page.getByTestId('hf-date-variable').check();
  await page.getByTestId('hf-date-format').selectOption({ index: 3 });
  await page.getByTestId('hf-not-on-first').check();
  await page.getByTestId('hf-apply-all').click();
  await expect(page.getByTestId('header-footer')).toBeHidden();
  expect(await inkIn(page, 1400, 14300, 26000, 1000)).toBe(true);
  await run(page, '.uno:FirstSlide');
  expect(await inkIn(page, 1400, 14300, 26000, 1000)).toBe(false);
  await run(page, '.uno:Undo');
  expect(await model(page, 'c.showSlide(1).getHeaderFooterSettings().maFooterText')).toBe('');
  expect(errors).toEqual([]);
});

test('masters, their objects and the footers are kept in a saved presentation', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:InsertSlide');
  await run(page, '.uno:SlideMasterPage');
  await run(page, '.uno:InsertMasterPage');
  await run(page, '.uno:CloseMasterView');
  await run(page, '.uno:PresentationLayout');
  await page.getByTestId('master-list').getByText('Default 1').click();
  await page.keyboard.press('Enter');
  await run(page, '.uno:HeaderAndFooter');
  await page.getByTestId('hf-footer-text').fill('Kept');
  await page.getByTestId('hf-apply').click();
  for (const ext of ['odp', 'pptx'] as const) {
    const [download] = await Promise.all([page.waitForEvent('download'), model(page, `c.download('m', '${ext}')`)]);
    const buffer = readFileSync(await download.path());
    await page.evaluate(async ([b64, ext]) => {
      const bytes = Uint8Array.from(atob(b64!), (x) => x.charCodeAt(0));
      await (globalThis as unknown as { __presentation: { openFile: (f: File) => Promise<unknown> } }).__presentation.openFile(new File([bytes], `m.${ext}`));
    }, [buffer.toString('base64'), ext]);
    expect(await model(page, 'c.showSlideCount()')).toBe(2);
    expect(await model(page, 'c.showSlide(1).TRG_GetMasterPage() !== c.showSlide(0).TRG_GetMasterPage()')).toBe(true);
    expect(await model(page, 'c.showSlide(1).getHeaderFooterSettings().maFooterText')).toBe('Kept');
  }
  expect(errors).toEqual([]);
});
