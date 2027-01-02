import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function fresh(page: Page, mode: 'classic' | 'ribbon' = 'classic') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((mode) => localStorage.setItem('calc:ui-mode', mode), mode);
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await model(page, '(() => { for (let r = 0; r < 120; r++) for (let k = 0; k < 3; k++) d.SetValue(k, r, 0, r + 1); c.sh.SetDocumentModified(); c.sh.PostPaintGridAll(); })()');
  await page.getByTestId('cell-input').focus();
  return errors;
}
/** Where a position on the page (twips) is on the screen. */
const at = async (page: Page, x: number, y: number) => {
  const b = (await page.getByTestId('preview-scroller').boundingBox())!;
  const p = await model<{ x: number; y: number }>(page, `(() => { const p = c.previewShell.GetPreview(), o = p.GetOffset(), z = p.GetZoom() / 1500; return { x: (${x} - o.X) * z, y: (${y} - o.Y) * z }; })()`);
  return { x: b.x + p.x, y: b.y + p.y };
};

test('File > Print Preview shows the pages and closes again', async ({ page }) => {
  const errors = await fresh(page);
  await page.getByTestId('name-box').fill('B100');
  await page.keyboard.press('Enter');
  const scroll = await model<number>(page, 'v.GetPosY(1)');
  expect(scroll).toBeGreaterThan(0);
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Print Preview/ }).click();
  const pos = page.getByTestId('preview-page');
  await expect(page.getByTestId('print-preview')).toBeFocused();
  await expect(pos).toHaveText('Page 1 / 3');
  await expect(page.getByTestId('grid-canvas')).toHaveCount(0);
  const bar = page.getByRole('toolbar', { name: 'Print Preview' });
  await expect(bar.getByRole('button', { name: 'Previous Page' })).toBeDisabled();
  await bar.getByRole('button', { name: 'Next Page' }).click();
  await expect(pos).toHaveText('Page 2 / 3');
  // the keys: the page fits, so they go through the pages
  await page.keyboard.press('PageDown');
  await expect(pos).toHaveText('Page 3 / 3');
  await expect(bar.getByRole('button', { name: 'Last Page' })).toBeDisabled();
  await page.keyboard.press('Home');
  await expect(pos).toHaveText('Page 1 / 3');
  await page.getByTestId('preview-scroller').hover();
  await page.mouse.wheel(0, 100);
  await expect(pos).toHaveText('Page 2 / 3');
  // zoomed in, the page scrolls
  const zoom = () => model<number>(page, 'c.previewShell.GetPreview().GetZoom()');
  const z = await zoom();
  await page.keyboard.press('+');
  expect(await zoom()).toBeGreaterThan(z);
  await page.getByTestId('zoom-slider').fill('200');
  await page.getByTestId('preview-scroller').hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => model<number>(page, 'c.previewShell.GetPreview().GetOffset().Y')).toBeCloseTo(2250, -1);
  await expect(pos).toHaveText('Page 2 / 3');
  // the sheet's commands are off
  expect(await run(page, '.uno:Bold')).toBe(false);
  expect(await run(page, '.uno:Undo')).toBe(false);
  // its context menu
  await page.getByTestId('preview-scroller').click({ button: 'right', position: { x: 300, y: 300 } });
  await expect(page.locator('.context-menu').getByRole('menuitem')).toHaveText([/Previous Page/, /Next Page/, /Page/, /Close Preview/]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.context-menu')).toHaveCount(0);
  // Escape closes the preview; the sheet is where it was
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.getByTestId('name-box')).toHaveValue('B100');
  expect(await model<number>(page, 'v.GetPosY(1)')).toBe(scroll);
  await expect.poll(() => page.getByTestId('grid-scroller').evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  expect(await model(page, 'd.GetValue(1, 99, 0)')).toBe(7);
  // the shortcut toggles it
  await page.keyboard.press(`${mod}+Shift+o`);
  await expect(pos).toHaveText(/Page 1/);
  await page.keyboard.press(`${mod}+Shift+o`);
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the margins and column widths are dragged in the preview, and scaled', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:PrintPreview');
  const bar = page.getByRole('toolbar', { name: 'Print Preview' });
  await bar.getByRole('button', { name: 'Margins' }).click();
  await expect(bar.getByRole('button', { name: 'Margins' })).toHaveAttribute('aria-pressed', 'true');
  const drag = async (x0: number, y0: number, x1: number, y1: number) => {
    const a = await at(page, x0, y0), b = await at(page, x1, y1);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
  };
  const style = (k: string) => model<Record<string, number>>(page, `d.GetStyleSheetPool().GetStyles('Page').find((s) => s.GetName() === d.GetPageStyle(0)).GetItem('${k}')`);
  await drag(1134, 8000, 2500, 8000);
  expect(Math.abs((await style('ATTR_LRSPACE')).nLeft! - 2500)).toBeLessThan(30);
  const w = await model<number>(page, 'd.GetColWidth(0, 0)');
  const nLeft = (await style('ATTR_LRSPACE')).nLeft!;
  await drag(nLeft + w, 8000, nLeft + w + 900, 8000);
  expect(Math.abs((await model<number>(page, 'd.GetColWidth(0, 0)')) - w - 900)).toBeLessThan(40);
  // the scaling factor: half the size needs fewer pages
  await page.getByTestId('scaling-factor').fill('50');
  await page.getByTestId('scaling-factor').blur();
  await expect(page.getByTestId('preview-page')).toHaveText('Page 1 / 2');
  // the Page Style dialog changes the preview
  await bar.getByRole('button', { name: /^Format Page/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('print-preview')).toBeFocused();
  await bar.getByRole('button', { name: 'Close Preview' }).click();
  // and the changes are undone in the sheet
  for (let i = 0; i < 3; i++) await run(page, '.uno:Undo');
  expect((await style('ATTR_LRSPACE')).nLeft).toBe(1134);
  expect(await model<number>(page, 'd.GetColWidth(0, 0)')).toBe(w);
  expect(errors).toEqual([]);
});

test('the ribbon has a Print tab in the preview, and full screen hides the bars', async ({ page }) => {
  const errors = await fresh(page, 'ribbon');
  await run(page, '.uno:PrintPreview');
  const tab = page.getByRole('tab', { name: 'Print', exact: true });
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  // the cells' controls of the other tabs are off
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await expect(page.locator('.ribbon-inert .cell-style-box, .ribbon-inert select, .ribbon-inert input').first()).toBeAttached();
  await tab.click();
  await page.locator('.ribbon').getByRole('button', { name: 'Last Page' }).click();
  await expect(page.getByTestId('preview-page')).toHaveText('Page 3 / 3');
  await run(page, '.uno:FullScreen');
  await expect(page.locator('.ribbon')).toHaveCount(0);
  await expect(page.getByTestId('print-preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ribbon')).toBeVisible();
  await expect(page.getByTestId('print-preview')).toBeVisible();
  await page.locator('.ribbon').getByRole('button', { name: 'Close Preview' }).click();
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(tab).toHaveCount(0);
  await expect(page.locator('[role="tab"][aria-selected="true"].ribbon-tab')).toHaveCount(1);
  expect(errors).toEqual([]);
});
