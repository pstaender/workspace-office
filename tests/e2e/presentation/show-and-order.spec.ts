import { expect, test, type Page } from '@playwright/test';

// Arrange > In Front of Object and Reverse, Slide Show > Rehearse Timings, Slide > Insert Slide from File.
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__presentation; return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);
async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('presentation:ui-mode', 'classic'));
  await page.goto('./');
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return errors;
}
const at = async (page: Page, x: number, y: number) => {
  await page.waitForTimeout(80);
  const b = (await page.getByTestId('slide-canvas').boundingBox())!, s = b.width / (await model<number>(page, 'c.slide().GetWidth()'));
  return [b.x + x * s, b.y + y * s] as const;
};

test('an object goes in front of the one clicked', async ({ page }) => {
  const errors = await fresh(page);
  for (const [x, cmd] of [[1000, '.uno:Rect'], [9000, '.uno:Ellipse']] as const) {
    await run(page, cmd);
    const a = await at(page, x, 11000), b = await at(page, x + 5000, 14000);
    await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b); await page.mouse.up();
  }
  const order = () => model<number[]>(page, '[...c.slide()].map((o) => o.GetLogicRect().Left()).slice(-2).map((n) => Math.round(n / 1000))');
  expect(await order()).toEqual([1, 9]);
  await page.mouse.click(...(await at(page, 3500, 12500)));
  await run(page, '.uno:BeforeObject');
  await page.mouse.move(...(await at(page, 11500, 12500)));
  await expect(page.getByTestId('order-ref')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-order.png` });
  await page.mouse.click(...(await at(page, 11500, 12500)));
  await expect(page.getByTestId('order-ref')).toBeHidden();
  expect(await order()).toEqual([9, 1]);
  // Escape leaves the mode
  await run(page, '.uno:BehindObject');
  await page.keyboard.press('Escape');
  expect(await model(page, 'c.displayOrder')).toBe(null);
  expect(errors).toEqual([]);
});

test('Rehearse Timings takes the time when the clock is clicked', async ({ page }) => {
  const errors = await fresh(page);
  await run(page, '.uno:InsertSlide');
  await run(page, '.uno:RehearseTimings');
  const clock = page.getByTestId('rehearse-clock');
  await expect(clock).toHaveText('00:00:01');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-rehearse.png` });
  await clock.click();
  expect(await model(page, '[c.showSlide(0).GetTime(), c.slideShow.nPage]')).toEqual([1, 1]);
  // going on without the clock leaves the slide as it is
  await expect(clock).toHaveText('00:00:00');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('show-canvas')).toHaveAttribute('data-end', 'true');
  await expect(clock).toBeHidden();
  await page.keyboard.press('Space');
  expect(await model(page, '[c.showSlide(0).GetPresChange() === c.showSlide(1).GetPresChange(), c.rehearsing, c.slideShow]')).toEqual([false, false, null]);
  expect(errors).toEqual([]);
});

test('Insert Slide from File inserts the chosen slides', async ({ page }) => {
  const errors = await fresh(page);
  await page.getByRole('menuitem', { name: 'Slide', exact: true }).click();
  await page.getByRole('menuitem', { name: /from File/ }).click();
  await page.getByTestId('insert-slides-file').setInputFiles('specs/presentation/powerpoint.pptx');
  const list = page.getByTestId('insert-slides-list');
  await expect(list.locator('option')).not.toHaveCount(0);
  const n = await list.locator('option').count();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-insert.png` });
  await page.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => model(page, 'c.slideCount()')).toBe(1 + n);
  expect(await model(page, 'c.curPage')).toBe(1);
  await run(page, '.uno:Undo');
  expect(await model(page, 'c.slideCount()')).toBe(1);
  expect(errors).toEqual([]);
});
