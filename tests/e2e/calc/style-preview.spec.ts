import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); return (${f}); })()`) as Promise<T>;
const styleOf = (page: Page, col: number, row: number) => model<string>(page, `d.GetPattern(${col}, ${row}, 0).GetStyleName()`);

test('the Styles menu previews the cell style under the pointer in the selected cells', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('calc:ui-mode') === null) localStorage.setItem('calc:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  await page.keyboard.type('Total');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowDown');
  const edits = await model<number>(page, 'c.editCount');

  await page.getByRole('menubar').getByRole('menuitem', { name: 'Styles', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Good', exact: true }).hover();
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Good');
  expect(await styleOf(page, 0, 1)).toBe('Good');
  // A preview is no edit: nothing to undo, nothing stored.
  expect(await model<number>(page, 'c.editCount')).toBe(edits);
  expect(await model<boolean>(page, 'c.sh.GetUndoManager().GetUndoActionCount() > 1')).toBe(false);
  await page.getByRole('menuitem', { name: 'Bad', exact: true }).hover();
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Bad');
  // Closing the menu takes the preview back.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Default');
  expect(await styleOf(page, 0, 1)).toBe('Default');

  // A click applies the style, as one undo step.
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Styles', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Neutral', exact: true }).click();
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Neutral');
  expect(await model<number>(page, 'c.editCount')).toBeGreaterThan(edits);
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Default');
  expect(errors).toEqual([]);
});

test('the ribbon\'s cell style box previews the style under the pointer or the keys in the selected cells', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // On the ribbon's Home tab (formatobjectbar has the box hidden, as upstream).
  await page.addInitScript(() => localStorage.setItem('calc:ui-mode', 'ribbon'));
  await page.goto('./');
  await expect(page.getByTestId('grid-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('cell-input').focus();
  await page.keyboard.type('Total');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowDown');
  const edits = await model<number>(page, 'c.editCount');

  const box = page.getByTestId('cell-style-select');
  await box.click();
  const list = page.getByRole('listbox', { name: 'Cell styles' });
  await list.getByRole('option', { name: 'Good', exact: true }).hover();
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Good');
  expect(await styleOf(page, 0, 1)).toBe('Good');
  expect(await model<number>(page, 'c.editCount')).toBe(edits);
  // The keys move the preview too; Escape takes it back.
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => styleOf(page, 0, 0)).not.toBe('Good');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Default');

  // A click applies the style, as one undo step.
  await box.click();
  await list.getByRole('option', { name: 'Bad', exact: true }).click();
  await expect(list).toBeHidden();
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Bad');
  expect(await styleOf(page, 0, 1)).toBe('Bad');
  await expect(box).toHaveValue('Bad');
  expect(await model<number>(page, 'c.editCount')).toBeGreaterThan(edits);
  await page.getByTestId('cell-input').focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect.poll(() => styleOf(page, 0, 0)).toBe('Default');
  expect(errors).toEqual([]);
});
