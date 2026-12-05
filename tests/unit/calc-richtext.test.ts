// Rich text in cells: the edit cell's text portions as the grid paints them (EditPortions, the
// line breaking by ranges), the runs kept while the plain text editor changes the text, the
// formatting of a selection, and ScViewFunc::EnterData with an EditTextObject (edit cell with
// undo, or a plain string when nothing needs the object).
import { describe, expect, it } from 'vitest';
import { ScAddress } from '../../src/lo/sc/inc/address.ts';
import { CELLTYPE_EDIT, CELLTYPE_STRING } from '../../src/lo/sc/inc/cellvalue.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { EditTextObject } from '../../src/lo/editeng/source/editeng/editobj.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { BreakLineRanges, EditPortions, type EditPortion } from '../../src/lo/sc/source/ui/view/output.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { ApplyRunAttribs, AttribsAt, EditTextOf, RemapRuns, RunsOf } from '../../src/calc/richtext.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';

const base: EditPortion = { nStart: 0, nEnd: 0, aFont: { family: 'Liberation Sans', size: 200, bold: false, italic: false }, rColor: '#000000', aDeco: { eUnder: 'none', eOver: 'none', bStrike: false }, nRise: 0 };

describe('EditPortions', () => {
  it('splits a paragraph at the runs, later runs winning', () => {
    const p = EditPortions('one two three', [
      { nStart: 4, nEnd: 13, aAttribs: { ATTR_FONT_WEIGHT: true } },
      { nStart: 8, nEnd: 13, aAttribs: { ATTR_FONT_COLOR: '#ff0000', ATTR_FONT_HEIGHT: 280 } },
    ], base, '#000080');
    expect(p.map((x) => [x.nStart, x.nEnd, x.aFont.bold, x.aFont.size, x.rColor])).toEqual([
      [0, 4, false, 200, '#000000'], [4, 8, true, 200, '#000000'], [8, 13, true, 280, '#ff0000'],
    ]);
  });

  it('shows a URL field in the link colour, underlined, and superscript smaller and raised', () => {
    const [, link, sup] = EditPortions('see here2', [
      { nStart: 4, nEnd: 8, aAttribs: { URL: 'https://example.org' } },
      { nStart: 8, nEnd: 9, aAttribs: { ESCAPEMENT: 33 } },
    ], base, '#000080');
    expect([link!.rColor, link!.aDeco.eUnder, link!.aURL]).toEqual(['#000080', 'single', 'https://example.org']);
    expect([sup!.aFont.size, sup!.nRise]).toEqual([116, 66]);
  });

  it('keeps one portion for an empty paragraph', () => {
    expect(EditPortions('', [], base, '#000080').length).toBe(1);
  });
});

describe('BreakLineRanges', () => {
  it('breaks at spaces, else within a word, leaving the trailing spaces out', () => {
    const w = (a: number, b: number) => (b - a) * 10;
    expect(BreakLineRanges('aaa bbb ccc', 75, w)).toEqual([{ nStart: 0, nEnd: 7 }, { nStart: 8, nEnd: 11 }]);
    expect(BreakLineRanges('abcdefghij', 40, w)).toEqual([{ nStart: 0, nEnd: 4 }, { nStart: 4, nEnd: 8 }, { nStart: 8, nEnd: 10 }]);
    expect(BreakLineRanges('', 40, w)).toEqual([{ nStart: 0, nEnd: 0 }]);
  });
});

describe('runs while editing', () => {
  const bold = { ATTR_FONT_WEIGHT: true };
  it('flattens an edit text and builds it again', () => {
    const obj = new EditTextObject([{ aText: 'ab', maCharAttribs: [{ nStart: 1, nEnd: 2, aAttribs: bold }] }, { aText: 'cd', maCharAttribs: [{ nStart: 0, nEnd: 1, aAttribs: bold }] }]);
    const runs = RunsOf(obj);
    expect(runs.map((r) => [r.nStart, r.nEnd])).toEqual([[1, 2], [3, 4]]);
    expect(EditTextOf('ab\ncd', runs).equals(obj)).toBe(true);
  });

  it('moves runs after a change, extends them when typing at their end (not a link)', () => {
    const runs = [{ nStart: 4, nEnd: 7, aAttribs: bold }];
    // typed before the run, at its end, inside it, deleted over its start
    expect(RemapRuns(runs, 'one two six', 'one! two six')).toEqual([{ nStart: 5, nEnd: 8, aAttribs: bold }]);
    expect(RemapRuns(runs, 'one two six', 'one twos six')).toEqual([{ nStart: 4, nEnd: 8, aAttribs: bold }]);
    expect(RemapRuns(runs, 'one two six', 'one tXwo six')).toEqual([{ nStart: 4, nEnd: 8, aAttribs: bold }]);
    expect(RemapRuns(runs, 'one two six', 'oo six')).toEqual([{ nStart: 1, nEnd: 2, aAttribs: bold }]);
    expect(RemapRuns([{ nStart: 4, nEnd: 7, aAttribs: { URL: 'x' } }], 'one two six', 'one twos six')).toEqual([{ nStart: 4, nEnd: 7, aAttribs: { URL: 'x' } }]);
    // the run's text replaced: the new text keeps the format
    expect(RemapRuns(runs, 'one two six', 'one three six')).toEqual([{ nStart: 4, nEnd: 9, aAttribs: bold }]);
  });

  it('sets attributes on a range, splitting the runs over it', () => {
    const runs = ApplyRunAttribs([{ nStart: 0, nEnd: 10, aAttribs: { ATTR_FONT_WEIGHT: true, ATTR_FONT_COLOR: '#ff0000' } }], 3, 5, { ATTR_FONT_WEIGHT: false });
    expect(runs).toEqual([
      { nStart: 0, nEnd: 3, aAttribs: { ATTR_FONT_WEIGHT: true, ATTR_FONT_COLOR: '#ff0000' } },
      { nStart: 3, nEnd: 5, aAttribs: { ATTR_FONT_COLOR: '#ff0000' } },
      { nStart: 3, nEnd: 5, aAttribs: { ATTR_FONT_WEIGHT: false } },
      { nStart: 5, nEnd: 10, aAttribs: { ATTR_FONT_WEIGHT: true, ATTR_FONT_COLOR: '#ff0000' } },
    ]);
    expect(AttribsAt(runs, 3)).toEqual({ ATTR_FONT_COLOR: '#ff0000', ATTR_FONT_WEIGHT: false });
  });
});

describe('ScViewFunc::EnterData with an edit text', () => {
  it('sets an edit cell with undo, or the string when nothing needs the object', async () => {
    const sh = new ScDocShell();
    const doc = sh.GetDocument();
    const v = new ScTabViewShell(sh, () => new ScInputOptions());
    const aPos = new ScAddress(0, 0, 0);
    v.EnterData(0, 0, 0, 'plain');
    v.EnterData(0, 0, 0, EditTextOf('one link', [{ nStart: 4, nEnd: 8, aAttribs: { URL: 'https://example.org' } }]), true);
    expect(doc.GetCellType(aPos)).toBe(CELLTYPE_EDIT);
    expect(RunsOf(doc.GetEditText(aPos)!)).toEqual([{ nStart: 4, nEnd: 8, aAttribs: { URL: 'https://example.org' } }]);
    sh.GetUndoManager().Undo();
    expect([doc.GetCellType(aPos), doc.GetString(aPos)]).toEqual([CELLTYPE_STRING, 'plain']);
    sh.GetUndoManager().Redo();
    expect(doc.GetCellType(aPos)).toBe(CELLTYPE_EDIT);
    // without attributes: a plain string
    v.EnterData(0, 1, 0, EditTextOf('nothing', []), true);
    expect(doc.GetCellType(new ScAddress(0, 1, 0))).toBe(CELLTYPE_STRING);
    // the runs and the link survive ODS
    const r = await ImportODS(await ExportODS(sh, [], false));
    expect(RunsOf(r.doc.GetDocument().GetEditText(aPos)!)).toEqual([{ nStart: 4, nEnd: 8, aAttribs: { URL: 'https://example.org' } }]);
  });
});
