import { expect, test, type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';

/** Reads the model through the page's `__calc`. */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); const dv = c.view.GetScDrawView(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}

/** A red PNG of w × h pixels. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w * 3 + 1) + 1 + x * 3] = 255;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** An object's snap rectangle in page coordinates. */
async function objBox(page: Page, i: number): Promise<{ x: number; y: number; w: number; h: number }> {
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  const r = await model<{ x: number; y: number; w: number; h: number }>(page, `dv.LogicRectToPixel(dv.GetPage().GetObj(${i}).GetSnapRect(), v.GetActivePart())`);
  return { x: box.x + r.x, y: box.y + r.y, w: r.w, h: r.h };
}

test('Images: insert at the cursor, move, resize keeping the ratio, anchor, undo, delete', async ({ page }) => {
  const errors = await fresh(page);
  await page.getByTestId('name-box').fill('B3');
  await page.keyboard.press('Enter');

  const chooser = page.waitForEvent('filechooser');
  await run(page, '.uno:InsertGraphic');
  await (await chooser).setFiles({ name: 'red.png', mimeType: 'image/png', buffer: png(96, 48) });
  await expect.poll(() => model<number>(page, 'd.GetDrawLayer()?.GetPage(0)?.GetObjCount() ?? 0')).toBe(1);
  // 96 × 48 pixels at 96 DPI: 1 inch × 0.5 inch, at B3's top left, anchored to B3, marked
  expect(await model<number[]>(page, '(() => { const r = dv.GetPage().GetObj(0).GetSnapRect(); return [r.GetWidth(), r.GetHeight()]; })()')).toEqual([2540, 1270]);
  expect(await model<string>(page, 'dv.GetPage().GetObj(0).GetName()')).toBe('Image 1');
  expect(await model<number[]>(page, '(() => { const a = dv.GetPage().GetObj(0).GetUserData(0).maStart; return [a.Col(), a.Row()]; })()')).toEqual([1, 2]);
  expect(await model<boolean>(page, 'dv.AreObjectsMarked()')).toBe(true);

  // a click into the cells unmarks it; a click on the image marks it again
  const b0 = await objBox(page, 0);
  await page.mouse.click(b0.x + b0.w + 200, b0.y + b0.h + 100);
  expect(await model<boolean>(page, 'dv.AreObjectsMarked()')).toBe(false);
  const b0b = await objBox(page, 0);
  await page.mouse.click(b0b.x + b0b.w / 2, b0b.y + b0b.h / 2);
  expect(await model<boolean>(page, 'dv.AreObjectsMarked()')).toBe(true);

  // dragging moves it, and its anchor follows (the object bar replacing the formatting bar may
  // have moved the grid: measure again)
  const left0 = await model<number>(page, 'dv.GetPage().GetObj(0).GetSnapRect().Left()');
  const b0c = await objBox(page, 0);
  await page.mouse.move(b0c.x + b0c.w / 2, b0c.y + b0c.h / 2);
  await page.mouse.down();
  await page.mouse.move(b0c.x + b0c.w / 2 + 50, b0c.y + b0c.h / 2 + 40, { steps: 5 });
  await page.mouse.up();
  const left1 = await model<number>(page, 'dv.GetPage().GetObj(0).GetSnapRect().Left()');
  expect(left1).toBeGreaterThan(left0 + 1000);
  expect(await model<number[]>(page, '(() => { const a = dv.GetPage().GetObj(0).GetUserData(0).maStart; return [a.Col(), a.Row()]; })()')).not.toEqual([1, 2]);

  // the lower right handle resizes it, keeping the ratio of the image
  const b1 = await objBox(page, 0);
  await page.mouse.move(b1.x + b1.w, b1.y + b1.h);
  await page.mouse.down();
  await page.mouse.move(b1.x + b1.w + 96, b1.y + b1.h + 10, { steps: 5 });
  await page.mouse.up();
  const [w2, h2] = await model<number[]>(page, '(() => { const r = dv.GetPage().GetObj(0).GetSnapRect(); return [r.GetWidth(), r.GetHeight()]; })()');
  expect(w2).toBeGreaterThan(3500);
  expect(Math.abs(w2! / h2! - 2)).toBeLessThan(0.05);

  // the anchor: to the page, and back to the cell
  await run(page, '.uno:SetAnchorToPage');
  expect(await model<boolean>(page, 'dv.GetPage().GetObj(0).GetUserData(0) === null')).toBe(true);
  await run(page, '.uno:SetAnchorToCell');
  expect(await model<boolean>(page, '!!dv.GetPage().GetObj(0).GetUserData(0)')).toBe(true);

  // inserting a row above moves a cell anchored image down
  await run(page, '.uno:SetAnchorToCell');
  const top0 = await model<number>(page, 'dv.GetPage().GetObj(0).GetSnapRect().Top()');
  await page.getByTestId('name-box').fill('A1');
  await page.keyboard.press('Enter');
  await run(page, '.uno:InsertRowsBefore');
  expect(await model<number>(page, 'dv.GetPage().GetObj(0).GetSnapRect().Top()')).toBeGreaterThan(top0 + 300);
  // undo of the inserted row moves it back
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(`${mod}+z`);
  expect(await model<number>(page, 'dv.GetPage().GetObj(0).GetSnapRect().Top()')).toBe(top0);

  // Delete removes the marked image; undo brings it back
  const b3 = await objBox(page, 0);
  await page.mouse.click(b3.x + b3.w / 2, b3.y + b3.h / 2);
  await page.keyboard.press('Delete');
  expect(await model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(0);
  await page.keyboard.press(`${mod}+z`);
  expect(await model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(1);
  expect(errors).toEqual([]);
});

test('Shapes: draw a rectangle with the mouse, arrange, flip, fill colour, layer', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:BasicShapes.rectangle');
  expect(await model<string | null>(page, 'c.drawShape')).toBe('rectangle');
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.move(box.x + 120, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 160, { steps: 5 });
  await page.mouse.up();
  expect(await model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(1);
  expect(await model<string | null>(page, 'c.drawShape')).toBeNull();
  expect(await model<string>(page, 'dv.GetPage().GetObj(0).mpShape.m_sType')).toBe('rectangle');
  expect(await model<boolean>(page, 'dv.AreObjectsMarked()')).toBe(true);
  // drawn shapes are anchored to the page
  expect(await model<number>(page, 'dv.GetAnchorType()')).toBe(2); // SCA_PAGE

  // the drawing object bar replaces the formatting bar
  await expect(page.getByRole('button', { name: 'Bring to Front' })).toBeVisible();

  // a second shape (an ellipse with a click), then the order
  await run(page, '.uno:BasicShapes.ellipse');
  await page.mouse.click(box.x + 400, box.y + 300);
  expect(await model<number>(page, 'dv.GetPage().GetObjCount()')).toBe(2);
  expect(await model<string>(page, 'dv.GetMarkedObj().mpShape.m_sType')).toBe('ellipse');
  await run(page, '.uno:SendToBack');
  expect(await model<string>(page, 'dv.GetPage().GetObj(0).mpShape.m_sType')).toBe('ellipse');
  await run(page, '.uno:FlipVertical');
  expect(await model<boolean>(page, '!!dv.GetMarkedObj().mpShape.m_bFlipV')).toBe(true);
  await page.evaluate(() => (globalThis as unknown as { __dispatch: (c: string, a: Record<string, number>) => boolean }).__dispatch('.uno:FillColor', { FillColor: 0x00ff00 }));
  expect(await model<string>(page, 'dv.GetMarkedObj().mpShape.m_aFill')).toBe('#00ff00');
  await run(page, '.uno:SetObjectToBackground');
  expect(await model<number>(page, 'dv.GetMarkedObj().GetLayer()')).toBe(1);

  // Escape unmarks; the context menu of a shape is the draw menu
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press('Escape');
  expect(await model<boolean>(page, 'dv.AreObjectsMarked()')).toBe(false);
  await page.mouse.click(box.x + 190, box.y + 120, { button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Flip' }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('Shapes: the Line and Area dialogs, the shadow, the name and the alternative text', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:BasicShapes.rectangle');
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.click(box.x + 200, box.y + 120);
  const ok = () => page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await run(page, '.uno:FormatArea');
  await page.getByTestId('fill-gradient').check();
  await page.getByRole('dialog').getByRole('tab', { name: 'Shadow' }).click();
  await page.getByTestId('shadow').check();
  await ok();
  expect(await model(page, '!!dv.GetMarkedObj().mpShape.m_aGradient && dv.GetMarkedObj().mpShape.m_aShadow.nXDist')).toBe(200);
  await run(page, '.uno:FormatLine');
  await page.getByTestId('line-style').selectOption('Dash');
  await page.getByTestId('line-width').fill('3');
  await ok();
  expect(await model(page, 'dv.GetMarkedObj().mpShape')).toMatchObject({ m_aLine: { width: 60 }, m_aLineDash: { sName: 'Dash' } });
  await run(page, '.uno:RenameObject');
  await page.getByTestId('object-name').fill('Box');
  await ok();
  await run(page, '.uno:ObjectTitleDescription');
  await page.getByTestId('object-description').fill('A box');
  await ok();
  expect(await model(page, '[dv.GetMarkedObj().GetName(), dv.GetMarkedObj().GetDescription()]')).toEqual(['Box', 'A box']);
  await run(page, '.uno:Undo');
  await run(page, '.uno:Undo');
  await run(page, '.uno:Undo');
  expect(await model(page, 'dv.GetPage().GetObj(0).mpShape.m_aLineDash')).toBeUndefined();
  expect(errors).toEqual([]);
});
