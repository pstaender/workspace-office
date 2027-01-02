// Cell styles: creating, editing, renaming and deleting them with undo (ScTabViewShell::ExecStyle,
// ScUndoModifyStyle), New Style from Selection and Update Selected Style.
import { describe, expect, test } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ScRangeList } from '../../src/lo/sc/inc/rangelst.ts';
import { ScTableProtection } from '../../src/lo/sc/inc/tabprotection.ts';
import { ScCondDateFormatEntry, ScCondFormatEntry, ScConditionMode, ScConditionalFormat } from '../../src/lo/sc/source/core/data/conditio.ts';
import { ScDocFunc } from '../../src/lo/sc/source/ui/docshell/docfunc.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { ExecuteStyleDelete, ExecuteStyleEdit, ExecuteStyleNewByExample, ExecuteStyleUpdateByExample, ExecutePageStyleApply, ExecutePageStyleDelete, ExecutePageStyleEdit, IsStyleProtected } from '../../src/lo/sc/source/ui/view/tabvwsha.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { putAll } from './calchelper.ts';

function shell() {
  const sh = new ScDocShell();
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  const doc = sh.GetDocument();
  const pool = doc.GetStyleSheetPool();
  return { sh, v, doc, pool, undo: () => sh.GetUndoManager().Undo(), redo: () => sh.GetUndoManager().Redo() };
}
const range = (c1: number, r1: number, c2: number, r2: number) => new ScRange(c1, r1, 0, c2, r2, 0);

describe('editing cell styles', () => {
  test('a new style inherits, is applied, and its cells follow it when it is edited', () => {
    const { sh, v, doc, pool, undo, redo } = shell();
    const p = ExecuteStyleEdit(sh, null, 'Mine', 'Good', { ATTR_FONT_WEIGHT: true })!;
    expect([p.GetParent(), p.IsUserDefined(), p.GetItem('ATTR_BACKGROUND')]).toEqual(['Good', true, '#ccffcc']);
    v.MarkRange(range(0, 0, 0, 2));
    v.SetStyleSheetToMarked('Mine');
    ExecuteStyleEdit(sh, p, 'Mine', 'Good', { ATTR_BACKGROUND: '#123456' });
    expect(doc.GetPattern(0, 1, 0).GetItem('ATTR_BACKGROUND')).toBe('#123456');
    expect(doc.GetPattern(0, 1, 0).GetItem('ATTR_FONT_WEIGHT')).toBe(false);
    undo();
    expect(doc.GetPattern(0, 1, 0).GetItem('ATTR_BACKGROUND')).toBe('#ccffcc');
    undo(); undo();
    expect(pool.Find('Mine')).toBeNull();
    redo(); redo(); redo();
    expect([doc.GetPattern(0, 1, 0).GetStyleName(), doc.GetPattern(0, 1, 0).GetItem('ATTR_BACKGROUND')]).toEqual(['Mine', '#123456']);
  });

  test('refuses an empty name and that of another style, in any case', () => {
    const { sh, pool } = shell();
    expect(ExecuteStyleEdit(sh, null, 'good', 'Default', {})).toBeNull();
    expect(ExecuteStyleEdit(sh, null, '', 'Default', {})).toBeNull();
    const p = ExecuteStyleEdit(sh, null, 'mine', 'Default', {})!;
    expect(ExecuteStyleEdit(sh, p, 'Mine', 'Default', {})).toBe(p); // its own, in another case
    expect(pool.Find('Mine')).toBe(p);
  });

  test('a new name reaches the styles based on it and the conditional formats', () => {
    const { sh, doc, pool, undo } = shell();
    const p = ExecuteStyleEdit(sh, null, 'Base', 'Default', { ATTR_BACKGROUND: '#ff0000' })!;
    ExecuteStyleEdit(sh, null, 'Child', 'Base', {});
    const f = new ScConditionalFormat(0, doc);
    f.AddEntry(new ScCondFormatEntry(ScConditionMode.Equal, '1', '', doc, new ScAddress(0, 0, 0), 'Base'));
    const d = new ScCondDateFormatEntry(doc);
    d.SetStyleName('Base');
    f.AddEntry(d);
    new ScDocFunc(sh).ReplaceConditionalFormat(0, f, 0, new ScRangeList(range(0, 0, 0, 0)));
    const names = () => { const g = [...doc.GetCondFormList(0)!][0]!; return [(g.GetEntry(0) as ScCondFormatEntry).GetStyle(), (g.GetEntry(1) as ScCondDateFormatEntry).GetStyleName(), pool.Find('Child')!.GetParent()]; };
    ExecuteStyleEdit(sh, p, 'Root', 'Default', p.GetItemSet());
    expect(names()).toEqual(['Root', 'Root', 'Root']);
    expect(pool.Find('Child')!.GetItem('ATTR_BACKGROUND')).toBe('#ff0000');
    undo();
    expect(names()).toEqual(['Base', 'Base', 'Base']);
  });

  test('a larger font makes the rows of the style and of those based on it higher', () => {
    const { sh, v, doc, pool, undo } = shell();
    putAll(doc, { A1: 'x', A3: 'y', A5: 'z' });
    ExecuteStyleEdit(sh, null, 'Base', 'Default', {});
    ExecuteStyleEdit(sh, null, 'Child', 'Base', {});
    v.MarkRange(range(0, 0, 0, 0)); v.SetStyleSheetToMarked('Base');
    v.MarkRange(range(0, 2, 0, 2)); v.SetStyleSheetToMarked('Child');
    sh.AdjustRowHeight(0, 4, 0);
    const h = () => [0, 2, 4].map((r) => doc.GetRowHeight(r, 0));
    const [n] = h();
    ExecuteStyleEdit(sh, pool.Find('Base'), 'Base', 'Default', { ATTR_FONT_HEIGHT: 600 });
    expect(h()[0]).toBeGreaterThan(n! * 2);
    expect(h()[1]).toBe(h()[0]);
    expect(h()[2]).toBe(n);
    undo();
    expect(h()).toEqual([n, n, n]);
  });

  test('the Default style can be edited quickly, without a parent', () => {
    const { sh, doc, pool } = shell();
    putAll(doc, { B2: 'x' });
    const t = performance.now();
    ExecuteStyleEdit(sh, pool.GetStandardStyle(), 'Default', '', { ATTR_FONT_HEIGHT: 400 });
    expect(performance.now() - t).toBeLessThan(1000);
    expect(pool.GetStandardStyle().GetParent()).toBe('');
    expect(doc.GetPattern(700, 90000, 0).GetItem('ATTR_FONT_HEIGHT')).toBe(400);
  });
});

describe('deleting cell styles', () => {
  test('its cells get Default, its children its parent; undo gives all back', () => {
    const { sh, v, doc, pool, undo, redo } = shell();
    const p = ExecuteStyleEdit(sh, null, 'Base', 'Good', { ATTR_FONT_COLOR: '#0000ff' })!;
    ExecuteStyleEdit(sh, null, 'Child', 'Base', {});
    v.MarkRange(range(1, 1, 2, 3)); v.SetStyleSheetToMarked('Base');
    v.MarkRange(range(1, 2, 1, 2)); v.ApplyAttributes({ ATTR_FONT_WEIGHT: true });
    expect(ExecuteStyleDelete(sh, p)).toBe(true);
    const at = (r: number) => [doc.GetPattern(1, r, 0).GetStyleName(), doc.GetPattern(1, r, 0).GetItem('ATTR_FONT_WEIGHT'), doc.GetPattern(1, r, 0).GetItem('ATTR_FONT_COLOR')];
    expect([at(1), at(2)]).toEqual([['Default', false, null], ['Default', true, null]]);
    expect([pool.Find('Base'), pool.Find('Child')!.GetParent()]).toEqual([null, 'Good']);
    undo();
    expect([at(1), at(2)]).toEqual([['Base', false, '#0000ff'], ['Base', true, '#0000ff']]);
    expect(pool.Find('Child')!.GetParent()).toBe('Base');
    // the cells follow the restored style
    ExecuteStyleEdit(sh, pool.Find('Base'), 'Base', 'Good', { ATTR_FONT_COLOR: '#00ff00' });
    expect(at(2)).toEqual(['Base', true, '#00ff00']);
    undo(); redo(); undo(); redo();
    undo(); undo(); undo();
  });

  test('a style made again under a deleted one\'s name is the one its cells show', () => {
    const { sh, v, doc, pool } = shell();
    ExecuteStyleEdit(sh, null, 'A', 'Default', { ATTR_BACKGROUND: '#ff0000' });
    v.MarkRange(range(0, 0, 0, 0)); v.SetStyleSheetToMarked('A');
    ExecuteStyleDelete(sh, pool.Find('A')!);
    ExecuteStyleEdit(sh, null, 'A', 'Default', { ATTR_BACKGROUND: '#00ff00' });
    v.SetStyleSheetToMarked('A');
    expect(doc.GetPattern(0, 0, 0).GetItem('ATTR_BACKGROUND')).toBe('#00ff00');
  });

  test('the styles of a new document stay', () => {
    const { sh, pool } = shell();
    expect(ExecuteStyleDelete(sh, pool.Find('Good')!)).toBe(false);
    expect(pool.Find('Good')).not.toBeNull();
  });
});

describe('styles by example', () => {
  test('New Style from Selection takes the cell\'s attributes and is applied, as one undo step', () => {
    const { sh, v, doc, pool, undo } = shell();
    v.MarkRange(range(0, 0, 1, 0));
    v.SetStyleSheetToMarked('Accent');
    v.ApplyAttributes({ ATTR_BACKGROUND: '#abcdef' });
    const n = sh.GetUndoManager().GetUndoActionCount();
    ExecuteStyleNewByExample(sh, v, 'Example');
    expect(sh.GetUndoManager().GetUndoActionCount()).toBe(n + 1);
    const p = pool.Find('Example')!;
    expect([p.GetParent(), p.GetItemSet()]).toEqual(['Accent', { ATTR_BACKGROUND: '#abcdef' }]);
    expect([doc.GetPattern(1, 0, 0).GetStyleName(), doc.GetPattern(1, 0, 0).GetItemSet()]).toEqual(['Example', {}]);
    undo();
    expect(pool.Find('Example')).toBeNull();
    expect([doc.GetPattern(1, 0, 0).GetStyleName(), doc.GetPattern(1, 0, 0).GetItem('ATTR_BACKGROUND')]).toEqual(['Accent', '#abcdef']);
  });

  test('Update Selected Style gives the style the cell\'s attributes', () => {
    const { sh, v, doc, pool, undo } = shell();
    v.MarkRange(range(0, 0, 0, 1));
    v.SetStyleSheetToMarked('Good');
    v.MarkRange(range(0, 0, 0, 0));
    v.ApplyAttributes({ ATTR_FONT_WEIGHT: true });
    ExecuteStyleUpdateByExample(sh, v);
    expect(pool.Find('Good')!.GetItemSet()).toMatchObject({ ATTR_BACKGROUND: '#ccffcc', ATTR_FONT_WEIGHT: true });
    expect(doc.GetPattern(0, 1, 0).GetItem('ATTR_FONT_WEIGHT')).toBe(true);
    expect(doc.GetPattern(0, 0, 0).GetItemSet()).toEqual({});
    undo();
    expect(doc.GetPattern(0, 1, 0).GetItem('ATTR_FONT_WEIGHT')).toBe(false);
  });

  test('a selection of several styles has none; a protected sheet locks the styles', () => {
    const { sh, v, doc } = shell();
    v.MarkRange(range(0, 0, 0, 0)); v.SetStyleSheetToMarked('Good');
    v.MarkRange(range(0, 0, 0, 1));
    expect(v.GetStyleSheetFromMarked()).toBeNull();
    v.MarkRange(range(3, 0, 900, 4));
    expect(v.GetStyleSheetFromMarked()!.GetName()).toBe('Default');
    expect(IsStyleProtected(sh)).toBe(false);
    const prot = new ScTableProtection(); prot.setProtected(true);
    doc.SetTabProtection(0, prot);
    expect(IsStyleProtected(sh)).toBe(true);
  });
});

describe('files', () => {
  test('ODS and XLSX keep own styles and edited default ones', async () => {
    const { sh, v, pool } = shell();
    ExecuteStyleEdit(sh, null, 'My Style', 'Good', { ATTR_FONT_WEIGHT: true });
    ExecuteStyleEdit(sh, pool.Find('Good'), 'Good', 'Status', { ATTR_BACKGROUND: '#00ffff' });
    v.MarkRange(range(0, 0, 0, 0)); v.SetStyleSheetToMarked('My Style');
    const ods = (await ImportODS(await ExportODS(sh))).doc.GetDocument();
    const p = ods.GetPattern(0, 0, 0);
    expect([p.GetStyleName(), p.GetStyleSheet()!.GetParent(), p.GetStyleSheet()!.IsUserDefined(), p.GetItem('ATTR_BACKGROUND'), p.GetItem('ATTR_FONT_WEIGHT')]).toEqual(['My Style', 'Good', true, '#00ffff', true]);
    const xlsx = (await ImportXLSX(await ExportXLSX(sh))).doc.GetDocument();
    const x = xlsx.GetPattern(0, 0, 0);
    expect([x.GetStyleName(), x.GetItem('ATTR_BACKGROUND'), x.GetItem('ATTR_FONT_WEIGHT')]).toEqual(['My Style', '#00ffff', true]);
  });
});

describe('page styles', () => {
  function sheets() {
    const s = shell();
    s.doc.MakeTable(1); s.doc.MakeTable(2);
    return { ...s, styles: () => [0, 1, 2].map((i) => s.doc.GetPageStyle(i)) };
  }
  const A5 = { ATTR_PAGE_SIZE: { nWidth: 8391, nHeight: 11906 } };

  test('a new one is applied to the selected sheets, with undo', () => {
    const { sh, pool, undo, redo, styles } = sheets();
    const p = ExecutePageStyleEdit(sh, null, 'Small', A5)!;
    expect([p.IsUserDefined(), p.GetItem('ATTR_PAGE_SIZE').nWidth]).toEqual([true, 8391]);
    ExecutePageStyleApply(sh, [0, 2], 'Small');
    expect(styles()).toEqual(['Small', 'Default', 'Small']);
    undo();
    expect(styles()).toEqual(['Default', 'Default', 'Default']);
    redo();
    expect(styles()).toEqual(['Small', 'Default', 'Small']);
    // nothing to change, nothing to undo
    const n = sh.GetUndoManager().GetUndoActionCount();
    ExecutePageStyleApply(sh, [0, 2], 'Small');
    expect(sh.GetUndoManager().GetUndoActionCount()).toBe(n);
    undo(); undo();
    expect(pool.Find('Small', 'Page')).toBeNull();
    redo(); redo();
    expect([styles()[0], pool.Find('Small', 'Page')!.GetItem('ATTR_PAGE_SIZE').nWidth]).toEqual(['Small', 8391]);
  });

  test('renaming it keeps it on its sheets; a used name is refused, that of a cell style is not', () => {
    const { sh, undo, redo, styles } = sheets();
    const p = ExecutePageStyleEdit(sh, null, 'Small', A5)!;
    ExecutePageStyleApply(sh, [1], 'Small');
    expect(ExecutePageStyleEdit(sh, p, 'report', A5)).toBeNull();
    expect(ExecutePageStyleEdit(sh, p, '', A5)).toBeNull();
    expect(ExecutePageStyleEdit(sh, p, 'Good', A5)).toBe(p);
    expect(styles()).toEqual(['Default', 'Good', 'Default']);
    undo();
    expect(styles()).toEqual(['Default', 'Small', 'Default']);
    redo();
    expect(styles()).toEqual(['Default', 'Good', 'Default']);
  });

  test('deleting it gives its sheets the Default style; undo gives it back', () => {
    const { sh, pool, undo, redo, styles } = sheets();
    const p = ExecutePageStyleEdit(sh, null, 'Small', A5)!;
    ExecutePageStyleApply(sh, [1, 2], 'Small');
    expect(ExecutePageStyleDelete(sh, pool.Find('Report', 'Page')!)).toBe(false);
    expect(ExecutePageStyleDelete(sh, p)).toBe(true);
    expect(styles()).toEqual(['Default', 'Default', 'Default']);
    undo();
    expect([styles(), pool.Find('Small', 'Page')!.GetItem('ATTR_PAGE_SIZE').nWidth]).toEqual([['Default', 'Small', 'Small'], 8391]);
    redo();
    expect([styles(), pool.Find('Small', 'Page')]).toEqual([['Default', 'Default', 'Default'], null]);
  });

  test('ODS keeps them', async () => {
    const { sh } = sheets();
    ExecutePageStyleEdit(sh, null, 'My Page', A5);
    ExecutePageStyleApply(sh, [1], 'My Page');
    const d = (await ImportODS(await ExportODS(sh))).doc.GetDocument(), p = d.GetStyleSheetPool().Find('My Page', 'Page')!;
    expect([d.GetPageStyle(1), p.IsUserDefined(), Math.abs(p.GetItem('ATTR_PAGE_SIZE').nWidth - 8391) < 3]).toEqual(['My Page', true, true]);
  });
});
