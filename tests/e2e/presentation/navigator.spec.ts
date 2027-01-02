// View > Navigator in Presentation: slides and their objects, also in groups.
import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as any).__dispatch(cmd), cmd);

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}
/** Draws two rectangles on the current slide, named, and groups them. */
async function group(page: Page) {
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  for (const [i, name] of ['Left', 'Right'].entries()) {
    await run(page, '.uno:Rect');
    const x = box.x + box.width * (0.2 + 0.35 * i), y = box.y + box.height * 0.6;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + 40, { steps: 3 });
    await page.mouse.up();
    await page.evaluate((n) => { (globalThis as any).__presentation.view.GetMarkedObj().SetName(n); }, name);
  }
  await page.evaluate(() => {
    const c = (globalThis as any).__presentation;
    c.view.UnmarkAll();
    for (const o of c.slide()) if (['Left', 'Right'].includes(o.GetName())) c.view.MarkObj(o, false, true);
    c.view.GroupMarked();
    c.view.GetMarkedObj().SetName('Pair');
    c.notify();
  });
}
const marked = (page: Page) => model<string[]>(page, 'c.view.GetMarkedObjectList().map((o) => o.GetName())');

test('the Navigator goes to slides and objects, renames and deletes, and stays open', async ({ page }) => {
  const errors = await fresh(page);
  await group(page);
  await run(page, '.uno:InsertPage');
  await run(page, '.uno:Navigator');
  const nav = page.getByRole('complementary', { name: 'Navigator' });
  const tree = nav.getByRole('tree');
  const row = (name: string | RegExp) => tree.getByRole('treeitem', { name, exact: true });
  await expect(row('Slide 2')).toHaveAttribute('aria-selected', 'true');
  await expect(row(/^Shape 1 \(Title text/).first()).toBeVisible();

  // an object in a group on another slide: its slide is shown, the group entered
  await row('Right').click();
  expect(await model(page, 'c.curPage')).toBe(0);
  expect(await marked(page)).toEqual(['Right']);
  expect(await model(page, 'c.view.IsGroupEntered()')).toBe(true);
  await expect(tree).toBeFocused();
  await page.keyboard.press('ArrowUp');
  expect(await marked(page)).toEqual(['Left']);
  await page.screenshot({ path: 'test-results/presentation-navigator.png' });
  await row('Pair').click();
  expect(await marked(page)).toEqual(['Pair']);
  expect(await model(page, 'c.view.IsGroupEntered()')).toBe(false);

  // the slide buttons; the current slide is selected in the tree
  await nav.getByRole('button', { name: 'Next Slide' }).click();
  expect(await model(page, 'c.curPage')).toBe(1);
  await expect(row('Slide 2')).toHaveAttribute('aria-selected', 'true');
  await expect(nav.getByRole('button', { name: 'Last Slide' })).toBeDisabled();
  await nav.getByRole('button', { name: 'First Slide' }).click();

  // only the named shapes, front to back
  await nav.getByRole('combobox', { name: 'Show Shapes' }).selectOption('named');
  await expect(tree.getByRole('treeitem')).toHaveText([/Slide 1/, /Pair/, /Left/, /Right/, /Slide 2/]);
  await nav.getByRole('combobox', { name: 'Order of the Shapes' }).selectOption('front');
  await expect(tree.getByRole('treeitem')).toHaveText([/Slide 1/, /Pair/, /Right/, /Left/, /Slide 2/]);

  // a right-click renames
  await row('Pair').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Name/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('textbox').fill('Both');
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(row('Both')).toBeVisible();

  // a double-click focuses the slide; in the tree, Delete deletes an object but no slide
  await row('Both').dblclick();
  await expect(tree).not.toBeFocused();
  await row('Both').click();
  await page.keyboard.press('Delete');
  await expect(row('Both')).toHaveCount(0);
  await row('Slide 2').click();
  await page.keyboard.press('Delete');
  expect(await model(page, 'c.slideCount()')).toBe(2);
  await run(page, '.uno:Undo');
  await expect(row('Both')).toBeVisible();

  // from the Slide Sorter an object opens its slide; a hidden slide is grey, but gone to
  await run(page, '.uno:DiaMode');
  await row('Left').click();
  expect(await model(page, 'c.mainView')).toBe('normal');
  expect(await marked(page)).toEqual(['Left']);
  await row('Slide 2').click();
  await run(page, '.uno:HideSlide');
  await expect(row('Slide 2')).toHaveClass(/invisible/);
  await row('Slide 1').click();
  await row('Slide 2').click();
  expect(await model(page, 'c.curPage')).toBe(1);

  // the master view has no use for it
  await run(page, '.uno:SlideMasterPage');
  await expect(tree.getByRole('treeitem')).toHaveCount(0);
  await run(page, '.uno:CloseMasterView');
  await expect(row('Slide 1')).toBeVisible();

  await page.reload();
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('combobox', { name: 'Show Shapes' })).toHaveValue('named');
  await nav.getByRole('button', { name: 'Close' }).click();
  await expect(nav).toBeHidden();
  expect(errors).toEqual([]);
});
