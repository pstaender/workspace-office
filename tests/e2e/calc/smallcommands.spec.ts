import { expect, test, type Page } from '@playwright/test';

/** Reads the model through the page's `__calc`. */
const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__calc; const d = c.sh.GetDocument(); const v = c.view.GetViewData(); return (${f}); })()`) as Promise<T>;
const run = (page: Page, cmd: string) => page.evaluate((cmd) => (globalThis as unknown as { __dispatch: (c: string) => boolean }).__dispatch(cmd), cmd);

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

async function select(page: Page, ref: string) {
  await page.getByTestId('name-box').fill(ref);
  await page.keyboard.press('Enter');
}

async function type(page: Page, ref: string, text: string) {
  await select(page, ref);
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

test('Goal Seek inserts the result after asking', async ({ page }) => {
  const errors = await fresh(page);
  await type(page, 'A1', '1');
  await type(page, 'B1', '=A1*2+3');
  await select(page, 'B1');
  await run(page, '.uno:GoalSeekDialog');
  const dlg = page.getByRole('dialog', { name: 'Goal Seek' });
  await expect(dlg.getByTestId('goalseek-formula')).toHaveValue('$B$1');
  await dlg.getByTestId('goalseek-target').fill('13');
  await dlg.getByTestId('goalseek-variable').fill('A1');
  await dlg.getByRole('button', { name: 'OK' }).click();
  const q = page.getByRole('dialog', { name: 'Goal Seek' });
  await expect(q).toContainText('Goal Seek succeeded. Result: 5');
  await q.getByRole('button', { name: 'Yes' }).click();
  await expect(q).toBeHidden();
  expect(await model<number[]>(page, '[d.GetValue(0, 0, 0), d.GetValue(1, 0, 0)]')).toEqual([5, 13]);
  expect(errors).toEqual([]);
});

test('Formula to Value, Select Visible Rows and Value Highlighting', async ({ page }) => {
  const errors = await fresh(page);
  await type(page, 'A1', '2');
  await type(page, 'A2', '=A1*3');
  await select(page, 'A1:A2');
  expect(await run(page, '.uno:ConvertFormulaToValue')).toBe(true);
  expect(await model<string>(page, 'd.GetFormula(0, 1, 0)')).toBe('');
  expect(await model<number>(page, 'd.GetValue(0, 1, 0)')).toBe(6);
  // no formula left: disabled
  expect(await run(page, '.uno:ConvertFormulaToValue')).toBe(false);
  await run(page, '.uno:Undo');
  expect(await model<string>(page, 'd.GetFormula(0, 1, 0)')).toBe('=A1*3');

  await select(page, 'A2');
  await run(page, '.uno:HideRow');
  await select(page, 'A1:A3');
  await run(page, '.uno:SelectVisibleRows');
  expect(await model<boolean[]>(page, '[0, 1, 2].map((r) => v.GetMarkData().IsCellMarked(0, r))')).toEqual([true, false, true]);

  // values are painted blue, formulas green
  await type(page, 'C1', '=A1');
  await select(page, 'D10');
  const pixels = () => page.getByTestId('grid-canvas').evaluate((cv: HTMLCanvasElement) => {
    const a = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
    let blue = 0, green = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i]! < 60 && a[i + 1]! < 60 && a[i + 2]! > 180) blue++;
      if (a[i]! < 60 && a[i + 1]! > 100 && a[i + 2]! < 60) green++;
    }
    return { blue, green };
  });
  expect(await pixels()).toEqual({ blue: 0, green: 0 });
  expect(await model<boolean>(page, 'c.viewOptions.GetOption(2)')).toBe(false);
  await run(page, '.uno:ViewValueHighlighting');
  expect(await model<boolean>(page, 'c.viewOptions.GetOption(2)')).toBe(true);
  await expect.poll(async () => { const p = await pixels(); return p.blue > 0 && p.green > 0; }).toBe(true);
  await run(page, '.uno:ViewValueHighlighting');
  expect(errors).toEqual([]);
});
