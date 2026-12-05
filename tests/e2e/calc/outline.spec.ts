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

async function typeColumn(page: Page, values: string[]) {
  for (const s of values) { await page.keyboard.type(s); await page.keyboard.press('Enter'); }
}

async function select(page: Page, ref: string) {
  await page.getByTestId('name-box').fill(ref);
  await page.keyboard.press('Enter');
}

const hiddenRows = (page: Page) => model<boolean[]>(page, '[0,1,2,3,4,5].map((r) => d.RowHidden(r, 0))');

/** Clicks in the row outline bar: level 0 is the first column of buttons; at a row's top, or in the header area. */
async function clickRowOutline(page: Page, nLevel: number, nRow: number | 'header') {
  const canvas = (await page.getByTestId('grid-canvas').boundingBox())!;
  const scroller = (await page.getByTestId('grid-scroller').boundingBox())!;
  const x = canvas.x + 2 + nLevel * 12 + 6;
  let y: number;
  if (nRow === 'header') y = scroller.y - 10;
  // an expanded group's button starts below the row's top edge, a collapsed one's is centred on it
  else y = scroller.y + await model<number>(page, `v.GetScrPos(0, ${nRow}, v.GetActivePart(), true).Y + (d.RowHidden(${nRow}, 0) ? 0 : 7)`);
  await page.mouse.click(x, y);
}

test('Group and Outline: the dialog, the outline bar collapses and expands, levels, undo, ungroup', async ({ page }) => {
  const errors = await fresh(page);
  await typeColumn(page, ['a', 'b', 'c', 'd', 'e', 'f']);
  const before = (await page.getByTestId('grid-scroller').boundingBox())!;

  // not whole rows or columns: the dialog asks
  await select(page, 'A2:A4');
  await run(page, '.uno:Group');
  const dialog = page.getByRole('dialog', { name: 'Group' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Rows' })).toBeChecked();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  expect(await model<number>(page, 'd.GetOutlineTable(0).GetRowArray().GetDepth()')).toBe(1);

  // the outline bar appears beside the row headers: the cells move right
  await expect.poll(async () => (await page.getByTestId('grid-scroller').boundingBox())!.x).toBeGreaterThan(before.x);

  // the minus button at the group's start hides its rows
  await clickRowOutline(page, 0, 1);
  await expect.poll(() => hiddenRows(page)).toEqual([false, true, true, true, false, false]);
  // the plus button shows them again
  await clickRowOutline(page, 0, 1);
  await expect.poll(() => hiddenRows(page)).toEqual([false, false, false, false, false, false]);

  // level 1 in the header area collapses everything, level 2 shows all
  await clickRowOutline(page, 0, 'header');
  await expect.poll(() => hiddenRows(page)).toEqual([false, true, true, true, false, false]);
  await clickRowOutline(page, 1, 'header');
  await expect.poll(() => hiddenRows(page)).toEqual([false, false, false, false, false, false]);

  // Hide Details and Show Details work on the selection
  await select(page, 'A3');
  await run(page, '.uno:HideDetail');
  expect(await hiddenRows(page)).toEqual([false, true, true, true, false, false]);
  await run(page, '.uno:Undo');
  expect(await hiddenRows(page)).toEqual([false, false, false, false, false, false]);

  // Ungroup: only rows can be ungrouped, so no dialog
  await select(page, 'A2:A4');
  await run(page, '.uno:Ungroup');
  expect(await model<boolean>(page, '!d.GetOutlineTable(0) || d.GetOutlineTable(0).GetRowArray().GetDepth() === 0')).toBe(true);
  await run(page, '.uno:Undo');
  expect(await model<number>(page, 'd.GetOutlineTable(0).GetRowArray().GetDepth()')).toBe(1);

  // Remove Outline clears everything; the cells move back
  await run(page, '.uno:ClearOutline');
  expect(await model<boolean>(page, '!d.GetOutlineTable(0) || d.GetOutlineTable(0).GetRowArray().GetDepth() === 0')).toBe(true);
  await expect.poll(async () => (await page.getByTestId('grid-scroller').boundingBox())!.x).toBe(before.x);
  expect(errors).toEqual([]);
});

test('AutoOutline groups the cells a formula sums up', async ({ page }) => {
  const errors = await fresh(page);
  await typeColumn(page, ['1', '2', '3', '=SUM(A1:A3)']);
  await select(page, 'A1:A4');
  await run(page, '.uno:AutoOutline');
  expect(await model<[number, number][]>(page, '[...Array(d.GetOutlineTable(0).GetRowArray().GetCount(0)).keys()].map((i) => { const e = d.GetOutlineTable(0).GetRowArray().GetEntry(0, i); return [e.GetStart(), e.GetEnd()]; })')).toEqual([[0, 2]]);
  // whole columns: Group makes a column group without asking
  await select(page, 'B:C');
  await run(page, '.uno:Group');
  await expect(page.getByRole('dialog', { name: 'Group' })).toBeHidden();
  expect(await model<number>(page, 'd.GetOutlineTable(0).GetColArray().GetDepth()')).toBe(1);
  expect(errors).toEqual([]);
});
