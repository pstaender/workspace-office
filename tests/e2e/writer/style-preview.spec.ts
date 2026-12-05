import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__writer; const sh = c.sh; return (${f}); })()`) as Promise<T>;

test('the Styles menu previews the paragraph style under the pointer on the selected text', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('writer:ui-mode') === null) localStorage.setItem('writer:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('document-input').focus();
  await page.keyboard.type('A title');
  await page.keyboard.press('Shift+Home');
  const before = await model<string>(page, 'sh.GetCurTextFormatColl()');
  const edits = await model<number>(page, 'c.editCount');

  await page.getByRole('menubar').getByRole('menuitem', { name: 'Styles', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Heading 1', exact: true }).hover();
  await expect.poll(() => model<string>(page, 'sh.GetCurTextFormatColl()')).toBe('Heading 1');
  expect(await model<number>(page, 'c.editCount')).toBe(edits);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect.poll(() => model<string>(page, 'sh.GetCurTextFormatColl()')).toBe(before);

  await page.getByRole('menubar').getByRole('menuitem', { name: 'Styles', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Heading 2', exact: true }).click();
  await expect.poll(() => model<string>(page, 'sh.GetCurTextFormatColl()')).toBe('Heading 2');
  expect(errors).toEqual([]);
});
