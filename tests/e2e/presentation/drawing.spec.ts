import { expect, test, type Page } from '@playwright/test';

// Drawing objects: turning and slanting with the mouse, their dialogs, cropping, aligning.

/** Reads the model through the page's `__presentation` (the slide is painted on a canvas). */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; const m = c.view.GetMarkedObjectList(); const o = m[0]; return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
type Pt = readonly [number, number];

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (localStorage.getItem('presentation:ui-mode') === null) localStorage.setItem('presentation:ui-mode', 'classic'); });
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}
/** Points of the slide (1/100 mm) on the screen (after the toolbars settled), dragging, and a pixel of the slide. */
async function slide(page: Page) {
  const at = async (x: number, y: number): Promise<Pt> => {
    // the toolbars change with what is marked or edited, and the slide moves with them
    await page.waitForTimeout(60);
    const box = (await page.getByTestId('slide-canvas').boundingBox())!, s = box.width / (await model<number>(page, 'c.slide().GetWidth()'));
    return [box.x + x * s, box.y + y * s];
  };
  const drag = async (a: Pt, b: Pt, key?: string) => {
    const p = await at(...a), q = await at(...b);
    await page.mouse.move(...p);
    await page.mouse.down();
    if (key) await page.keyboard.down(key);
    await page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    await page.mouse.move(...q);
    await page.mouse.up();
    if (key) await page.keyboard.up(key);
  };
  const click = async (x: number, y: number) => page.mouse.click(...(await at(x, y)));
  const pixel = (x: number, y: number) => page.evaluate(([x, y]) => {
    const cv = document.querySelector<HTMLCanvasElement>('[data-testid="slide-canvas"]')!, w = (globalThis as unknown as { __presentation: { slide(): { GetWidth(): number } } }).__presentation.slide().GetWidth();
    return [...cv.getContext('2d')!.getImageData(Math.round((x! * cv.width) / w), Math.round((y! * cv.width) / w), 1, 1).data].slice(0, 3);
  }, [x, y]);
  /** Draws a shape from one corner to the other; it is marked then. */
  const draw = async (cmd: string, a: Pt, b: Pt) => { await run(page, cmd); await drag(a, b); };
  return { at, drag, click, pixel, draw };
}
const ok = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
const field = (page: Page, id: string) => page.getByTestId(id);
const rect = (page: Page) => model<number[]>(page, '(() => { const r = o.GetLogicRect(); return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight()]; })()');
const angle = (page: Page) => model<number>(page, 'o.GetRotateAngle()');

test('a second click turns objects: the corners about the pivot, the sides slant, and turned objects are resized and edited', async ({ page }) => {
  const errors = await fresh(page);
  const s = await slide(page);
  const slideTop = async () => (await page.getByTestId('slide-canvas').boundingBox())!.y;
  const y0 = await slideTop();
  await s.draw('.uno:Rect', [8000, 8000], [14000, 11000]);
  const r0 = await rect(page);
  // the bar's controls for marked objects do not move the slide under the mouse
  expect(await slideTop()).toBe(y0);
  expect(await model(page, 'c.handleMode()')).toBeNull();

  // a click on the marked shape shows the rotation handles, another one the size handles
  await s.click(11000, 9500);
  expect(await model(page, 'c.handleMode()')).toBe('rotate');
  await page.waitForTimeout(550);
  await s.click(11000, 9500);
  expect(await model(page, 'c.handleMode()')).toBeNull();
  await page.waitForTimeout(550);
  await s.click(11000, 9500);

  // a corner turns it about its centre, with Shift in steps of 15 degrees
  await s.drag([14000, 11000], [11000, 13000], 'Shift');
  const a = await angle(page);
  expect(a).toBeGreaterThan(0);
  expect(a % 15).toBe(0);
  expect((await rect(page)).slice(2)).toEqual(r0.slice(2));
  await page.screenshot({ path: test.info().outputPath('turned.png') });
  await run(page, '.uno:Undo');
  expect(await model(page, '[...c.slide()].at(-1).GetRotateAngle()')).toBe(0);

  // about a pivot dragged to its corner
  await s.click(11000, 9500);
  if ((await model(page, 'c.handleMode()')) !== 'rotate') await run(page, '.uno:ToggleObjectRotateMode');
  await s.drag([11000, 9500], [8000, 8000]);
  expect(await model<number[]>(page, '[c.pivot.X(), c.pivot.Y()].map((n) => Math.round(n / 200))')).toEqual([40, 40]);
  await s.drag([14000, 8000], [8000, 14000], 'Shift');
  expect(await angle(page)).toBe(90);
  // its upper left corner stayed, it now goes down and left from there
  const t = await model<number[]>(page, '(() => { const r = o.GetSnapRect(); return [r.Right(), r.Top()]; })()');
  expect(Math.abs(t[0]! - 8000)).toBeLessThan(200);
  expect(Math.abs(t[1]! - 8000)).toBeLessThan(200);

  // Escape leaves the mode; the turned shape is resized along its own axes: its right side is now below
  await page.keyboard.press('Escape');
  expect(await model(page, 'c.handleMode()')).toBeNull();
  await s.drag([6500, 14000], [6500, 15000]);
  const r1 = await rect(page);
  expect(Math.abs(r1[2]! - 7000)).toBeLessThan(150);
  expect(Math.abs(r1[3]! - r0[3]!)).toBeLessThan(5);
  const top = await model<number>(page, 'o.GetSnapRect().Top()');
  expect(Math.abs(top - 8000)).toBeLessThan(200);

  // hit where it is shown, not where it was
  await s.click(2000, 13500);
  expect(await model<number>(page, 'm.length')).toBe(0);
  await s.click(6500, 14500);
  expect(await model<number>(page, 'm.length')).toBe(1);

  // a double click edits its text, shown upright
  await page.waitForTimeout(550);
  await page.mouse.dblclick(...(await s.at(6500, 12000)));
  await page.keyboard.type('Turned');
  await page.keyboard.press('Escape');
  expect(await model<string>(page, 'o.GetOutlinerParaObject().GetParagraphs()[0].aText')).toBe('Turned');
  expect(await angle(page)).toBe(90);

  // a side handle slants an unturned shape
  await s.draw('.uno:Rect', [16000, 9000], [22000, 12000]);
  await run(page, '.uno:ToggleObjectRotateMode');
  await s.drag([19000, 9000], [20500, 9000]);
  expect(Math.round(await model<number>(page, 'o.GetShearAngle()'))).toBe(27);
  expect(errors).toEqual([]);
});

test('the Area dialog: gradient, hatch, pattern, shadow and transparency, one undo step each', async ({ page }) => {
  const errors = await fresh(page);
  const s = await slide(page);
  await s.draw('.uno:Rect', [8000, 8000], [14000, 12000]);
  const shape = <T,>(k: string) => model<T>(page, `o.mpShape.${k}`);

  await run(page, '.uno:FormatArea');
  const d = page.getByRole('dialog', { name: 'Area' });
  await field(page, 'fill-gradient').check();
  await field(page, 'gradient-preset').selectOption('Midnight');
  await field(page, 'gradient-to').fill('#ff0000');
  await d.screenshot({ path: test.info().outputPath('area.png') });
  await ok(page);
  expect(await shape<string>('m_aGradient.eStyle')).toBe('linear');
  expect(await shape<string>('m_aGradient.aColorStops.at(-1).aStopColor')).toBe('#ff0000');
  const [top, bottom] = [await s.pixel(11000, 8300), await s.pixel(11000, 11700)];
  expect(Math.abs(top[0]! - bottom[0]!)).toBeGreaterThan(150);
  await run(page, '.uno:Undo');
  await s.click(11000, 10000);
  expect(await shape('m_aGradient')).toBeUndefined();

  await run(page, '.uno:FormatArea');
  await field(page, 'fill-hatch').check();
  await field(page, 'hatch-type').selectOption('double');
  await field(page, 'hatch-background').check();
  await field(page, 'hatch-background-color').fill('#00ff00');
  await d.getByRole('tab', { name: 'Shadow' }).click();
  await field(page, 'shadow').check();
  await field(page, 'shadow-distance').fill('0.5');
  await field(page, 'shadow-side').selectOption('RB');
  await field(page, 'shadow-color').fill('#0000ff');
  await d.getByRole('tab', { name: 'Transparency' }).click();
  await field(page, 'transparency-linear').check();
  await field(page, 'transparency-value').fill('40');
  await ok(page);
  expect(await shape('m_aHatch.eStyle')).toBe('double');
  expect(await shape('m_aShadow')).toMatchObject({ aColor: '#0000ff', nXDist: 500, nYDist: 500 });
  expect(await shape('m_nFillTransparence')).toBe(40);
  // the shadow shows below the shape
  const px = await s.pixel(11000, 12300);
  expect(px[2]! - px[0]!).toBeGreaterThan(60);

  await run(page, '.uno:FormatArea');
  await field(page, 'fill-pattern').check();
  await field(page, 'pattern-0').click();
  await d.getByRole('tab', { name: 'Transparency' }).click();
  await field(page, 'transparency-none').check();
  await page.screenshot({ path: test.info().outputPath('pattern.png') });
  await ok(page);
  expect(await shape('m_aFillBitmap.aPattern.aPixels[0]')).toBe(1);
  expect(await shape('m_aHatch')).toBeUndefined();
  expect(await shape('m_nFillTransparence')).toBeUndefined();
  // the toolbar's shadow button
  expect(await model(page, '!!o.mpShape.m_aShadow')).toBe(true);
  await run(page, '.uno:FillShadow');
  expect(await shape('m_aShadow')).toBeUndefined();
  expect(errors).toEqual([]);
});

test('the Line, Position and Size, Text, Name and Alt Text dialogs', async ({ page }) => {
  const errors = await fresh(page);
  const s = await slide(page);
  await s.draw('.uno:Line', [3000, 9000], [9000, 9000]);
  await run(page, '.uno:FormatLine');
  await field(page, 'line-style').selectOption('Dash');
  await field(page, 'line-width').fill('4');
  await field(page, 'line-color').fill('#ff0000');
  await field(page, 'line-end').selectOption('Diamond');
  await field(page, 'line-end-width').fill('0.6');
  await field(page, 'line-cap').selectOption('round');
  await page.getByRole('dialog').screenshot({ path: test.info().outputPath('line.png') });
  await ok(page);
  expect(await model(page, 'o.mpShape')).toMatchObject({ m_aLine: { color: '#ff0000', width: 80 }, m_aLineDash: { sName: 'Dash' }, m_aLineEnd: { sName: 'Diamond', nWidth: 340 }, m_eLineCap: 'round' });

  await s.draw('.uno:BasicShapes.round-rectangle', [12000, 8000], [18000, 11000]);
  await run(page, '.uno:TransformDialog');
  const d = page.getByRole('dialog', { name: 'Position and Size' });
  await field(page, 'object-x').fill('5');
  await field(page, 'object-width').fill('8');
  await d.getByRole('tab', { name: 'Rotation' }).click();
  await field(page, 'object-angle').fill('30');
  await d.getByRole('tab', { name: 'Slant' }).click();
  await field(page, 'object-radius').fill('1');
  await ok(page);
  const r = await rect(page);
  expect([r[0], r[2]]).toEqual([5000, 8001]);
  // counterclockwise in the dialog
  expect(await angle(page)).toBe(330);
  expect(await model<number>(page, 'Math.round(o.mpShape.m_aAdjust[0] / 100)')).toBe(72);
  // one undo step for all of it
  await run(page, '.uno:Undo');
  expect(await model(page, '[...c.slide()].at(-1).GetRotateAngle()')).toBe(0);
  expect(await model<number>(page, 'Math.round([...c.slide()].at(-1).GetLogicRect().Left() / 100)')).toBe(120);

  await s.click(15000, 9500);
  await run(page, '.uno:TransformDialog');
  await field(page, 'protect-position').check();
  await ok(page);
  expect(await model(page, 'o.IsMoveProtect() && !c.view.IsMoveAllowed()')).toBe(true);

  await run(page, '.uno:TextAttributes');
  await field(page, 'text-wrap').uncheck();
  await field(page, 'text-left').fill('1');
  await field(page, 'text-vertical').selectOption({ label: 'Bottom' });
  await ok(page);
  expect(await model(page, 'o.GetMergedItemSet()')).toMatchObject({ SDRATTR_TEXT_WORDWRAP: false, SDRATTR_TEXT_LEFTDIST: 1000, SDRATTR_TEXT_VERTADJUST: 2 });

  await run(page, '.uno:NameGroup');
  await field(page, 'object-name').fill('Box');
  await ok(page);
  await run(page, '.uno:ObjectTitleDescription');
  await field(page, 'object-title').fill('A title');
  await field(page, 'object-description').fill('What it shows');
  await ok(page);
  expect(await model(page, '[o.GetName(), o.GetTitle(), o.GetDescription()]')).toEqual(['Box', 'A title', 'What it shows']);
  // a name another object has is refused
  await s.click(6000, 9000);
  await run(page, '.uno:NameGroup');
  await field(page, 'object-name').fill('Box');
  await expect(page.getByRole('alert')).toBeVisible();
  await ok(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('a placeholder gets a fill and a line, from the dialog and the toolbar', async ({ page }) => {
  const errors = await fresh(page);
  const s = await slide(page);
  await model(page, 'c.markObject([...c.slide()][0])');
  await run(page, '.uno:FormatArea');
  await field(page, 'fill-color').check();
  await field(page, 'fill-color-value').fill('#003366');
  await ok(page);
  const [x, y] = await rect(page);
  expect(await s.pixel(x! + 300, y! + 300)).toEqual([0, 0x33, 0x66]);
  await page.getByRole('combobox', { name: 'Line Style' }).last().selectOption({ label: 'Continuous' });
  expect(await model(page, '!!o.GetMergedItemSet().XATTR_RECT.m_aLine')).toBe(true);
  await run(page, '.uno:Undo');
  await run(page, '.uno:Undo');
  expect(await model(page, '[...c.slide()][0].GetMergedItemSet().XATTR_RECT')).toBeUndefined();
  expect(errors).toEqual([]);
});

test('images are cropped with the handles and in the dialog; objects are aligned and distributed', async ({ page }) => {
  const errors = await fresh(page);
  const s = await slide(page);
  // a 200 by 100 pixel image
  const data = await page.evaluate(() => { const cv = document.createElement('canvas'); cv.width = 200; cv.height = 100; const x = cv.getContext('2d')!; x.fillStyle = '#ff0000'; x.fillRect(0, 0, 100, 100); x.fillStyle = '#0000ff'; x.fillRect(100, 0, 100, 100); return cv.toDataURL('image/png').split(',')[1]!; });
  const chooser = page.waitForEvent('filechooser');
  await run(page, '.uno:InsertGraphic');
  await (await chooser).setFiles({ name: 'two.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await expect.poll(() => model<number>(page, 'm.length')).toBe(1);
  const [x, y, w, h] = (await rect(page)) as [number, number, number, number];
  await run(page, '.uno:Crop');
  expect(await model(page, 'c.handleMode()')).toBe('crop');
  await s.drag([x, y + h / 2], [x + w / 2, y + h / 2]);
  const crop = await model<{ nLeft: number }>(page, 'o.GetMergedItemSet().SDRATTR_GRAFCROP');
  expect(Math.abs(crop.nLeft - w / 2)).toBeLessThan(100);
  // the blue half stays where it was
  expect((await s.pixel(x + w * 0.75, y + h / 2))[2]).toBeGreaterThan(200);
  expect((await s.pixel(x + w * 0.25, y + h / 2))[2]).toBe((await s.pixel(x + w * 0.25, y + h / 2))[0]);
  await run(page, '.uno:Crop');
  await run(page, '.uno:GrafAttrCrop');
  await field(page, 'crop-reset').click();
  await ok(page);
  expect(await model(page, 'o.GetMergedItemSet().SDRATTR_GRAFCROP')).toBeUndefined();
  expect(Math.abs((await rect(page))[2]! - w)).toBeLessThan(5);
  await page.keyboard.press('Delete');

  // a single object to the slide
  await s.draw('.uno:Rect', [3000, 9000], [5000, 10000]);
  await run(page, '.uno:AlignCenter');
  const c = await model<number>(page, 'o.GetSnapRect().Center().X() - c.slide().GetWidth() / 2');
  expect(Math.abs(c)).toBeLessThan(3);
  await s.draw('.uno:Rect', [3000, 11000], [5000, 12000]);
  await s.draw('.uno:Rect', [6000, 13000], [8000, 14000]);
  await model(page, "[...c.slide()].slice(-3).forEach((x, i) => c.view.MarkObj(x, false, i > 0))");
  await page.evaluate(() => (globalThis as unknown as { __presentation: { notify(): void } }).__presentation.notify());
  await run(page, '.uno:DistributeHorzCenter');
  const xs = await model<number[]>(page, 'm.map((q) => q.GetSnapRect().Center().X()).sort((a, b) => a - b)');
  expect(Math.abs(xs[2]! - xs[1]! - (xs[1]! - xs[0]!))).toBeLessThan(4);
  await run(page, '.uno:AlignDown');
  expect(new Set(await model<number[]>(page, 'm.map((q) => q.GetSnapRect().Bottom())')).size).toBe(1);

  // the context menu has Align Objects as a submenu
  await page.mouse.click(...(await s.at(xs[1]!, 13500)), { button: 'right' });
  const item = page.getByRole('menuitem', { name: 'Align Objects' });
  await expect(item).toBeVisible();
  await item.hover();
  await page.getByRole('menuitem', { name: 'Left', exact: true }).click();
  expect(new Set(await model<number[]>(page, 'm.map((q) => q.GetSnapRect().Left())')).size).toBe(1);
  expect(errors).toEqual([]);
});
