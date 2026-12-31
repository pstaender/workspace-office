import { expect, test, type Page } from '@playwright/test';

// Tools > Heading Numbering, Line Numbering, and Footnotes and Endnotes.
const run = (page: Page, cmd: string) => page.evaluate((x) => (globalThis as unknown as { __dispatch: (s: string) => void }).__dispatch(x), cmd);

test('headings are numbered, footnotes take their settings, lines get numbers', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#splash')).toBeHidden();
  const sh = <T,>(f: string) => page.evaluate(`(() => { const sh = globalThis.__sh ?? globalThis.__writer.sh; return (${f}); })()`) as Promise<T>;
  await page.keyboard.type('Chapter');
  await sh(`(sh.SetTextFormatColl('Heading 1'), 0)`);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Text');
  await run(page, '.uno:InsertFootnote');

  await run(page, '.uno:ChapterNumberingDialog');
  await page.getByTestId('heading-number').selectOption({ label: 'I, II, III, ...' });
  await page.getByTestId('heading-after').fill('.');
  await expect(page.getByTestId('heading-preview')).toContainText('I. Heading 1');
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await sh<string[]>(`[...sh.m_pRoot.m_aNums.values()].filter((n) => !n.footnote).map((n) => n.label)`)).toEqual(['I.']);

  await run(page, '.uno:FootnoteDialog');
  await page.getByTestId('footnote-start').fill('7');
  await page.getByTestId('footnote-after').fill(')');
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  expect(await sh<string[]>(`[...sh.m_pRoot.m_aNums.values()].filter((n) => n.footnote).map((n) => n.label)`)).toEqual(['7)']);

  await run(page, '.uno:LineNumberingDialog');
  await page.getByTestId('line-show').check();
  await page.getByTestId('line-interval').fill('1');
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  expect(await sh<number>(`sh.m_pRoot.pages[0].pLineNumbers.aBefore.size`)).toBe(2);
  expect(errors).toEqual([]);
});
