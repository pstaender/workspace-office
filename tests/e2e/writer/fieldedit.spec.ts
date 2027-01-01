import { expect, test, type Page } from '@playwright/test';

// Edit > Fields (also by double-click) and Tools > Sort on paragraphs.
const run = (page: Page, cmd: string) => page.evaluate((x) => (globalThis as unknown as { __dispatch: (s: string) => boolean }).__dispatch(x), cmd);
const sh = <T,>(page: Page, f: string) => page.evaluate(`(() => { const sh = globalThis.__writer.sh; return (${f}); })()`) as Promise<T>;
const ok = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();

test('fields are edited in their dialog, one after another; paragraphs are sorted', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  await page.keyboard.type('Pages: ');
  await run(page, '.uno:InsertPageNumberField');
  await page.keyboard.type(' and ');
  await run(page, '.uno:InsertPageNumberField');
  expect(await run(page, '.uno:FieldDialog')).toBe(false); // behind the field
  const fields = `[...sh.m_pCursor.GetPoint().GetNode().m_aHints].filter((h) => h.aAttrs.RES_TXTATR_FIELD).sort((a, b) => a.nStart - b.nStart).map((h) => h.aAttrs.RES_TXTATR_FIELD.numType ?? null)`;
  await sh(page, `(sh.SelectRange(sh.m_pCursor.GetPoint().GetNode(), 7, 8), 0)`);
  await run(page, '.uno:FieldDialog');
  const dlg = page.getByRole('dialog', { name: 'Edit Fields' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await dlg.getByLabel('Format').selectOption({ label: 'I, II, III, ...' });
  await dlg.getByRole('button', { name: 'Next' }).click();
  await expect(dlg.getByRole('button', { name: 'Next' })).toBeDisabled();
  await dlg.getByLabel('Format').selectOption({ label: 'A, B, C, ...' });
  await ok(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const nums = await sh<(number | null)[]>(page, fields);
  expect(nums).toHaveLength(2);
  expect(nums.every((n) => n !== null) && nums[0] !== nums[1]).toBe(true);

  await expect(page.getByTestId('document-input')).toBeFocused();
  await sh(page, `(sh.EndDoc(), 0)`);
  for (const s of ['pear;2', 'fig;10', 'apple;1']) { await page.keyboard.press('Enter'); await page.keyboard.type(s); }
  await sh(page, `(() => { const nodes = sh.m_pDoc.GetNodes(), e = sh.m_pCursor.GetPoint().GetNode(); const s = nodes.GoPrevious(nodes.GoPrevious(e.GetIndex()).GetIndex()); sh.m_pCursor.GetMark().Assign(s, 0); return 0; })()`);
  await run(page, '.uno:SortDialog');
  await page.getByRole('dialog').getByLabel('Character').first().check();
  await page.getByRole('dialog').locator('[name=col1]').fill('2');
  await page.getByRole('dialog').locator('[name=type1]').selectOption('num');
  await ok(page);
  expect(await sh<string>(page, `sh.GetSelText()`)).toBe('apple;1\npear;2\nfig;10');
  expect(errors).toEqual([]);
});

test('a double-click on a field opens it', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  await page.keyboard.type('Today is ');
  await run(page, '.uno:InsertDateField');
  await page.keyboard.type(' again');
  const point = async (pos: number) => {
    const r = await sh<{ x: number; y: number }>(page, `(() => { const n = sh.m_pCursor.GetPoint().GetNode(); const a = sh.m_pRoot.GetCharRect(n, ${pos}), b = sh.m_pRoot.GetCharRect(n, ${pos + 1}); return { x: (a.Left() + b.Left()) / 2, y: a.Top() + a.Height() / 2 }; })()`);
    const zoom = await page.evaluate(() => (globalThis as unknown as { __writer: { zoom: number } }).__writer.zoom);
    const o = await page.locator('.editwin-scroller').evaluate((el) => { const b = (el.firstElementChild as HTMLElement).getBoundingClientRect(); return { x: b.left, y: b.top }; });
    return [o.x + (r.x * zoom) / 15, o.y + (r.y * zoom) / 15] as const;
  };
  await page.mouse.dblclick(...await point(9));
  const dlg = page.getByRole('dialog', { name: 'Edit Fields' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel('Select')).toHaveValue('1');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // the word behind it is selected, as ever
  await page.mouse.dblclick(...await point(13));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await sh<string>(page, 'sh.GetSelText()')).toContain('again');
});
