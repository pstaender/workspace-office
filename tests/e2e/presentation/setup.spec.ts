// Slide Properties' Slide tab, Summary and Expand Slide, Slide Show Settings and custom slide shows.
import { expect, test, type Page } from '@playwright/test';

const run = (page: Page, cmd: string) => page.evaluate((x) => (globalThis as unknown as { __dispatch: (s: string) => void }).__dispatch(x), cmd);
const model = <T>(page: Page, expr: string) => page.evaluate((x) => new Function('c', `return ${x}`)((globalThis as unknown as { __presentation: unknown }).__presentation) as T, expr);
/** Slides with these titles, the first one current. */
async function deck(page: Page, titles: string[]) {
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  for (let i = 1; i < titles.length; i++) await run(page, '.uno:InsertPage');
  await model(page, `c.sh && ${JSON.stringify(titles)}.forEach((s, i) => c.renameSlide && (c.setCurrentSlide(i), c.renameSlide(s)))`);
  await model(page, 'c.setCurrentSlide(0)');
}

test('the size and orientation of the slides', async ({ page }) => {
  await deck(page, ['A', 'B']);
  await run(page, '.uno:SlideSetup');
  const dlg = page.getByRole('dialog', { name: 'Slide Properties' });
  await expect(dlg.getByTestId('slide-landscape')).toBeChecked();
  await dlg.getByTestId('slide-format').selectOption({ label: 'Screen 4:3' });
  await dlg.getByTestId('slide-portrait').check();
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect(await model(page, '[0, 1].map((i) => [c.showSlide(i).GetWidth(), c.showSlide(i).GetHeight()])')).toEqual([[21000, 28000], [21000, 28000]]);
  expect(await model(page, 'c.showSlide(1).GetBackgroundFill()?.XATTR_FILLSTYLE ?? null')).toBeNull();
  const box = (await page.getByTestId('slide-canvas').boundingBox())!;
  expect(box.height).toBeGreaterThan(box.width);
});

test('a custom slide show, its settings and an endless show', async ({ page }) => {
  await deck(page, ['A', 'B', 'C']);
  await run(page, '.uno:CustomShowDialog');
  await page.getByTestId('custom-show-new').click();
  await page.getByTestId('custom-show-name').fill('Short');
  await page.getByTestId('custom-show-existing').selectOption(['1', '2']);
  await page.getByTestId('custom-show-add').click();
  await page.getByTestId('custom-show-existing').selectOption(['0']);
  await page.getByTestId('custom-show-add').click();
  await page.getByTestId('custom-show-selected').selectOption('2');
  await page.getByTestId('custom-show-up').click();
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('custom-show-copy').click();
  await expect(page.getByTestId('custom-shows').locator('option')).toHaveText(['Short', 'Short (Copy 1)']);
  await page.getByTestId('custom-show-start').click();
  const nPage = () => model<number | null>(page, 'c.slideShow && c.slideShow.nPage');
  await expect(page.getByTestId('slide-show')).toBeFocused();
  const seen = [await nPage()];
  for (let i = 0; i < 2; i++) { await page.keyboard.press('ArrowRight'); seen.push(await nPage()); }
  expect(seen).toEqual([1, 0, 2]);
  await page.keyboard.press('ArrowLeft');
  expect(await nPage()).toBe(0);
  await model(page, 'c.endShow()');
  await expect(page.getByTestId('slide-show')).toBeHidden();

  // from slide B on, endless with a pause, not changed by a click
  await run(page, '.uno:PresentationDialog');
  await page.getByTestId('show-from').check();
  await page.getByTestId('show-from-slide').selectOption({ label: 'B' });
  await page.getByTestId('show-auto').check();
  await page.getByTestId('show-pause').fill('1');
  await page.getByTestId('show-click').uncheck();
  await page.getByRole('button', { name: 'OK' }).click();
  await run(page, '.uno:Presentation');
  await expect(page.getByTestId('slide-show')).toBeFocused();
  expect(await nPage()).toBe(1);
  await page.getByTestId('slide-show').click({ position: { x: 5, y: 5 } });
  expect(await nPage()).toBe(1);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('show-canvas')).toHaveAttribute('data-pause', 'true');
  await expect.poll(nPage, { timeout: 5000 }).toBe(1);
  await expect(page.getByTestId('show-canvas')).not.toHaveAttribute('data-pause', 'true');
});

test('Expand Slide and Summary Slide', async ({ page }) => {
  await deck(page, ['A']);
  await model(page, 'c.assignLayout(1)');
  // the outline typed in the outline view: Tab makes a paragraph a level deeper
  await run(page, '.uno:OutlineMode');
  await page.keyboard.type('Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Two');
  await run(page, '.uno:NormalMultiPaneGUI');
  const titles = () => model<string[]>(page, 'Array.from({ length: c.showSlideCount() }, (_, i) => c.showSlide(i).GetPresObj(1).GetOutlinerParaObject()?.GetText())');
  await run(page, '.uno:ExpandPage');
  expect(await titles()).toEqual(['Plan', 'One', 'Two']);
  await run(page, '.uno:SummaryPage');
  expect(await model(page, 'c.curPage')).toBe(3);
  expect(await model(page, 'c.showSlide(3).GetPresObj(2).GetOutlinerParaObject().GetText()')).toBe('Plan\nOne\nTwo');
});
