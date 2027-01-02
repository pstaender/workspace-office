// View > Navigator (F5) in Calc: going to sheets, names and objects, editing and deleting a comment
// from the tree, and the column and row fields.
import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
const cursor = (page: Page) => model<string>(page, `[v.GetTabNo(), v.GetCurX(), v.GetCurY()].join()`);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  return errors;
}

test('the Navigator goes to sheets, names, cells and comments, and stays open', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('1');
  await page.keyboard.press('Tab');
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Add Sheet' }).click();
  const gridWidth = async () => (await page.getByTestId('grid-canvas').boundingBox())!.width;
  const wide = await gridWidth();

  await page.keyboard.press('F5');
  const nav = page.getByRole('complementary', { name: 'Navigator' });
  const tree = nav.getByRole('tree');
  const row = (name: string) => tree.getByRole('treeitem', { name, exact: true });
  await expect(row('Sheets')).toHaveAttribute('aria-expanded', 'true');
  await expect(row('Comments')).toHaveAttribute('aria-disabled', 'true');
  // the grid makes room for it
  await expect.poll(gridWidth).toBeLessThan(wide - 200);

  // a click goes to a sheet, the focus staying in the tree; so do the arrow keys
  await row('Sheet1').click();
  expect(await cursor(page)).toMatch(/^0,/);
  await expect(tree).toBeFocused();
  await page.keyboard.press('ArrowDown');
  expect(await cursor(page)).toMatch(/^1,/);

  // the column and row fields, and the data around the cursor
  await row('Sheet1').dblclick();
  await expect(page.getByTestId('cell-input')).toBeFocused();
  await nav.getByRole('textbox', { name: 'Column' }).fill('c');
  await nav.getByRole('spinbutton', { name: 'Row' }).fill('12');
  await nav.getByRole('spinbutton', { name: 'Row' }).press('Enter');
  expect(await cursor(page)).toBe('0,2,11');
  await expect(nav.getByRole('textbox', { name: 'Column' })).toHaveValue('C');
  await expect(page.getByTestId('cell-input')).toBeFocused();
  await nav.getByRole('textbox', { name: 'Column' }).fill('A');
  await nav.getByRole('spinbutton', { name: 'Row' }).fill('1');
  await nav.getByRole('spinbutton', { name: 'Row' }).press('Enter');
  await nav.getByRole('button', { name: 'Data Range' }).click();
  expect(await model(page, `v.GetMarkData().GetMarkArea().aEnd.Col()`)).toBe(1);
  await nav.getByRole('button', { name: 'End', exact: true }).click();
  expect(await cursor(page)).toBe('0,1,0');

  // a comment appears in the tree; a double-click edits it, the context menu deletes it
  await page.evaluate(() => { const c = (globalThis as any).__calc; c.view.MoveCursorAbs(3, 4, 0, false, false); c.EditNote(); });
  await page.getByTestId('note-editor').fill('look here');
  await page.keyboard.press('Escape');
  await expect(row('Comments')).toHaveAttribute('aria-expanded', 'false');
  await row('Comments').locator('.nav-twisty').click();
  await row('Sheet2').click();
  await row('look here').dblclick();
  expect(await cursor(page)).toBe('0,3,4');
  await expect(page.getByTestId('note-editor')).toBeFocused();
  await expect(page.getByTestId('note-editor')).toHaveValue('look here');
  await page.screenshot({ path: 'test-results/calc-navigator.png' });
  await page.keyboard.press('Escape');
  await row('Sheet2').click();
  await row('look here').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Comment' }).click();
  await expect(row('Comments')).toHaveAttribute('aria-disabled', 'true');

  // Content Navigation View lists one type
  await row('Sheet1').click();
  await nav.getByRole('button', { name: 'Content Navigation View' }).click();
  await expect(row('Comments')).toHaveCount(0);
  await tree.press(`${mod}+Enter`);
  await expect(row('Comments')).toBeVisible();

  // the print preview has the window to itself
  await page.evaluate(() => (globalThis as any).__dispatch('.uno:PrintPreview'));
  await expect(nav).toBeHidden();
  await page.evaluate(() => (globalThis as any).__dispatch('.uno:ClosePreview'));
  await expect(nav).toBeVisible();

  // it stays open in the next session; the close button hides it
  await page.reload();
  await expect(nav).toBeVisible();
  await nav.getByRole('button', { name: 'Close' }).click();
  await expect(nav).toBeHidden();
  await expect.poll(gridWidth).toBe(wide);
  expect(errors).toEqual([]);
});

test('an object chosen in the Navigator is selected, and one selected in the sheet is in the tree', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const errors = await fresh(page);
  await page.evaluate(() => {
    const c = (globalThis as any).__calc;
    c.toggleNavigator(true);
  });
  // two named shapes
  await page.evaluate(() => (globalThis as any).__dispatch('.uno:BasicShapes.rectangle'));
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  await page.mouse.move(box.x + 200, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 320, box.y + 180, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => {
    const c = (globalThis as any).__calc;
    const o = c.view.GetScDrawView().GetMarkedObj();
    o.SetName('Box');
    c.view.GetScDrawView().UnmarkAll();
    c.sh.SetDrawModified();
    c.notify();
  });
  const tree = page.getByRole('complementary', { name: 'Navigator' }).getByRole('tree');
  const type = tree.getByRole('treeitem', { name: 'Drawing objects' });
  await expect(type).toHaveAttribute('aria-expanded', 'false');
  await type.locator('.nav-twisty').click();
  const entry = tree.getByRole('treeitem', { name: 'Box' });
  await entry.click();
  expect(await model(page, `c.view.GetScDrawView().GetMarkedObj()?.GetName()`)).toBe('Box');
  await tree.getByRole('treeitem', { name: 'Sheet1' }).click();
  expect(await model(page, `c.view.GetScDrawView().AreObjectsMarked()`)).toBe(false);
  await page.mouse.click(box.x + 260, box.y + 140);
  await expect(entry).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: 'test-results/calc-navigator-dark.png' });
  expect(errors).toEqual([]);
});
