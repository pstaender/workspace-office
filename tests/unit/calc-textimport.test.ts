// The Text Import dialog (ScImportAsciiDlg, scuiasciiopt.ts) with its preview (csvgrid.ts), Data >
// Text to Columns (cellsh2.ts) and the undoable import into a range (ScImportExport's StartPaste and
// EndPaste). The Text to Columns cases are upstream's UI tests (sc/qa/uitest/textToColumns), with
// the dialog's controls set as the tests click them.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScImportExport, SotClipboardFormatId } from '../../src/lo/sc/source/ui/docshell/impex.ts';
import { ScAsciiOptions, ScImportAsciiCall, SC_COL_SKIP, SC_COL_STANDARD, SC_COL_TEXT } from '../../src/lo/sc/source/ui/dbgui/asciiopt.ts';
import { CSV_TYPE_MULTI, KEY_MOD1, ScCsvSplits } from '../../src/lo/sc/source/ui/dbgui/csvgrid.ts';
import { isShowFilterOptionsDialog, RTL_TEXTENCODING_USER_DETECTED, ScImportAsciiDlg, SetCsvConfigStore, type ScCsvConfigStore } from '../../src/lo/sc/source/ui/dbgui/scuiasciiopt.ts';
import { DetectCharSet } from '../../src/lo/sfx2/source/doc/objstor.ts';
import { ExecuteTextToColumns, IsTextToColumnsEnabled } from '../../src/lo/sc/source/ui/view/cellsh2.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import type { CheckButton, RadioButton } from '../../src/lo/include/vcl/weld.ts';

const UIDATA = new URL('../../upstream/core/sc/qa/uitest/data/', import.meta.url);

/** A configuration in memory (Office.Calc/Dialogs/...). */
function memoryStore(): ScCsvConfigStore & { m: Map<string, Record<string, unknown>> } {
  const m = new Map<string, Record<string, unknown>>();
  return { m, load: (p) => m.get(p) ?? null, save: (p, v) => void m.set(p, { ...m.get(p), ...v }) };
}
beforeEach(() => SetCsvConfigStore(null));

/** A click on a radio button. */
function clickRadio(d: ScImportAsciiDlg, w: RadioButton): void {
  w.set_active(true);
  d.RbSepFixHdl(w);
}
/** A click on a separator check box. */
function clickSep(d: ScImportAsciiDlg, w: CheckButton): void {
  w.set_active(!w.get_active());
  d.SeparatorHdl(w);
}
/** Typing into the "Other" entry. */
function typeOther(d: ScImportAsciiDlg, s: string): void {
  d.mxEdOther.set_text(d.mxEdOther.get_text() + s);
  d.SeparatorHdl(d.mxEdOther);
}
/** The preview's cell texts of the visible lines. */
function preview(d: ScImportAsciiDlg, nLines = 3): string[][] {
  const g = d.mxTableBox.GetGrid();
  const r: string[][] = [];
  for (let nLine = 0; nLine < nLines; nLine++) {
    const row: string[] = [];
    for (let nCol = 0; nCol < g.GetColumnCount(); nCol++) row.push(g.GetCellText(nCol, nLine));
    r.push(row);
  }
  return r;
}

function view(sh: ScDocShell): ScTabViewShell {
  return new ScTabViewShell(sh, () => new ScInputOptions());
}
/** Data > Text to Columns on a range ('A1:A5') or the cursor's cell ('A1'), with the dialog set up as given. */
async function textToColumns(sh: ScDocShell, aRange: string, setup: (d: ScImportAsciiDlg) => void = () => {}): Promise<ScTabViewShell> {
  const v = view(sh);
  const rDoc = sh.GetDocument();
  const r = new ScRange();
  r.ParseAny(aRange, rDoc);
  if (r.aStart.equals(r.aEnd)) v.SetCursor(r.aStart.Col(), r.aStart.Row());
  else v.MarkRange(r);
  const bDone = await ExecuteTextToColumns(v.GetViewData(), async (d) => { setup(d); return true; });
  expect(bDone).toBe(true);
  return v;
}
const str = (sh: ScDocShell, nCol: number, nRow: number) => sh.GetDocument().GetString(nCol, nRow, 0);
const val = (sh: ScDocShell, nCol: number, nRow: number) => sh.GetDocument().GetValue(nCol, nRow, 0);
const put = (sh: ScDocShell, aCell: string, s: string) => {
  const a = new ScAddress();
  a.Parse(aCell, sh.GetDocument());
  sh.GetDocFunc().SetStringOrEditCell(a, s, false);
};
async function loadUi(name: string): Promise<ScDocShell> {
  const { doc } = await ImportODS(new Uint8Array(readFileSync(new URL(name, UIDATA))));
  return doc;
}

describe('ScCsvSplits', () => {
  it('keeps sorted unique positions', () => {
    const s = new ScCsvSplits();
    expect(s.Insert(5)).toBe(true);
    expect(s.Insert(1)).toBe(true);
    expect(s.Insert(5)).toBe(false);
    expect(s.Insert(-1)).toBe(false);
    expect(s.Insert(9)).toBe(true);
    expect([0, 1, 2].map((i) => s.at(i))).toEqual([1, 5, 9]);
    expect(s.UpperBound(6)).toBe(1);
    expect(s.UpperBound(5)).toBe(1);
    expect(s.UpperBound(0)).toBe(0xFFFFFFFF);
    expect(s.LowerBound(6)).toBe(2);
    s.RemoveRange(2, 9);
    expect(s.Count()).toBe(1);
    expect(s.Remove(1)).toBe(true);
    expect(s.Count()).toBe(0);
  });
});

describe('ScImportAsciiDlg', () => {
  it('detects the separators of pasted text and shows its preview', () => {
    const d = new ScImportAsciiDlg('', 'a;b;c\n1;2;3\n', ScImportAsciiCall.SC_PASTETEXT);
    expect(d.mxRbDetectSep.get_active()).toBe(true);
    expect(d.mxRbDetectSep.get_label()).toBe('Detected (;)');
    expect(d.mxCkbEvaluateFormulas.get_active()).toBe(true);
    expect(d.mxCkbSkipEmptyCells.get_visible()).toBe(true);
    expect(d.mxFrameImport.get_visible()).toBe(true);
    expect(preview(d, 2)).toEqual([['a', 'b', 'c'], ['1', '2', '3']]);
    expect(d.mxTableBox.GetGrid().GetLineCount()).toBe(2);
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    expect(o.GetFieldSeps()).toBe(';');
    expect(o.IsDetectSpecialNumber()).toBe(true);
  });

  it('switches to the chosen separators', () => {
    const d = new ScImportAsciiDlg('', 'a b,c\n', ScImportAsciiCall.SC_PASTETEXT);
    clickRadio(d, d.mxRbSeparated);
    // the clipboard's default separator (Calc.xcs): tab
    expect([d.mxCkbComma, d.mxCkbSemicolon, d.mxCkbTab, d.mxCkbSpace].map((w) => w.get_active())).toEqual([false, false, true, false]);
    expect(d.mxCkbSpace.get_sensitive()).toBe(true);
    expect(preview(d, 1)).toEqual([['a b,c']]);
    clickSep(d, d.mxCkbSpace);
    expect(preview(d, 1)).toEqual([['a', 'b,c']]);
    clickSep(d, d.mxCkbComma);
    expect(preview(d, 1)).toEqual([['a', 'b', 'c']]);
    // the detected mode disables the separator check boxes
    clickRadio(d, d.mxRbDetectSep);
    expect(d.mxCkbSpace.get_sensitive()).toBe(false);
    expect(d.mxCkbMergeDelimiters.get_sensitive()).toBe(true);
  });

  it('reads quoted fields with the string delimiter, and other delimiters', () => {
    const d = new ScImportAsciiDlg('', "'x,y',z\n", ScImportAsciiCall.SC_PASTETEXT);
    clickRadio(d, d.mxRbSeparated);
    clickSep(d, d.mxCkbComma);
    expect(preview(d, 1)).toEqual([["'x", "y'", 'z']]);
    d.mxCbTextSep.set_entry_text("'");
    d.SeparatorHdl(d.mxCbTextSep);
    expect(preview(d, 1)).toEqual([['x,y', 'z']]);
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    expect(o.GetTextSep()).toBe("'");
  });

  it('sets column types for the selected columns', () => {
    const d = new ScImportAsciiDlg('', 'a,b,c\n', ScImportAsciiCall.SC_PASTETEXT);
    const g = d.mxTableBox.GetGrid();
    expect(d.mxLbType.get_sensitive()).toBe(false);
    g.DoSelectAction(1, 0);
    expect(d.mxLbType.get_sensitive()).toBe(true);
    expect(d.mxLbType.get_active()).toBe(0);
    d.mxLbType.set_active(1); // Text
    d.LbColTypeHdl();
    expect(g.GetColumnTypeName(1)).toBe('Text');
    g.DoSelectAction(2, KEY_MOD1);
    expect(g.GetSelColumnType()).toBe(CSV_TYPE_MULTI);
    expect(d.mxLbType.get_active()).toBe(-1);
    d.mxLbType.set_active(6); // Hide
    d.LbColTypeHdl();
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    expect(o.GetColStart()).toEqual([2, 3]);
    expect(o.GetColFormat()).toEqual([SC_COL_SKIP, SC_COL_SKIP]);
    g.DoSelectAction(1, 0);
    d.mxLbType.set_active(1);
    d.LbColTypeHdl();
    d.GetOptions(o);
    expect(o.GetColFormat()).toEqual([SC_COL_TEXT, SC_COL_SKIP]);
  });

  it('keeps the column types when the text is split again', () => {
    const d = new ScImportAsciiDlg('', 'a,b c\n', ScImportAsciiCall.SC_PASTETEXT);
    clickRadio(d, d.mxRbSeparated);
    clickSep(d, d.mxCkbComma);
    const g = d.mxTableBox.GetGrid();
    g.DoSelectAction(0, 0);
    d.mxLbType.set_active(1);
    d.LbColTypeHdl();
    clickSep(d, d.mxCkbSpace);
    expect(g.GetColumnCount()).toBe(3);
    expect(g.GetColumnTypeName(0)).toBe('Text');
    expect(g.GetColumnTypeName(1)).toBe('Standard');
  });

  it('splits fixed width text at the ruler\'s splits', () => {
    const d = new ScImportAsciiDlg('', 'abc123xy\ndef456zz\n', ScImportAsciiCall.SC_PASTETEXT);
    clickRadio(d, d.mxRbFixed);
    const box = d.mxTableBox;
    const g = box.GetGrid();
    expect(box.IsFixedWidthMode()).toBe(true);
    expect(g.GetPosCount()).toBe(8);
    expect(preview(d, 2)).toEqual([['abc123xy'], ['def456zz']]);
    box.InsertSplit(3);
    box.InsertSplit(6);
    expect(preview(d, 2)).toEqual([['abc', '123', 'xy'], ['def', '456', 'zz']]);
    box.MoveSplit(6, 5);
    expect(preview(d, 1)).toEqual([['abc', '12', '3xy']]);
    box.ToggleSplit(3);
    expect(preview(d, 1)).toEqual([['abc12', '3xy']]);
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    expect(o.IsFixedLen()).toBe(true);
    expect(o.GetColStart()).toEqual([0, 5, 0x7FFFFFFF]);
    expect(o.GetColFormat()).toEqual([SC_COL_STANDARD, SC_COL_STANDARD, SC_COL_SKIP]);
    // back to separators and again to fixed width: the splits are kept
    clickRadio(d, d.mxRbSeparated);
    expect(box.IsFixedWidthMode()).toBe(false);
    clickRadio(d, d.mxRbFixed);
    expect(preview(d, 1)).toEqual([['abc12', '3xy']]);
  });

  it('marks the first imported line and scrolls through long text', () => {
    const aText = Array.from({ length: 100 }, (_, i) => `${i + 1},x`).join('\n');
    const d = new ScImportAsciiDlg('', aText, ScImportAsciiCall.SC_PASTETEXT);
    const box = d.mxTableBox;
    const g = box.GetGrid();
    box.SetVisLineCount(10);
    d.mxNfRow.set_value(3);
    d.FirstRowHdl();
    expect(g.GetFirstImportedLine()).toBe(2);
    // the line count grows while scrolling down, as the lines are read
    expect(g.GetLineCount()).toBe(32);
    while (g.GetFirstVisLine() < 50) box.SetLineOffset(g.GetFirstVisLine() + 9);
    box.SetLineOffset(50);
    expect(g.GetFirstVisLine()).toBe(50);
    expect(g.GetCellText(0, 50)).toBe('51');
    expect(g.GetLineCount()).toBeGreaterThanOrEqual(60);
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    expect(o.GetStartRow()).toBe(3);
  });

  it('reads a file in its detected character set, or in the chosen one', () => {
    // "Größe;Preis" in Windows-1252
    const aBytes = new Uint8Array([0x47, 0x72, 0xF6, 0xDF, 0x65, 0x3B, 0x50, 0x72, 0x65, 0x69, 0x73, 0x0A, 0x61, 0x3B, 0x31, 0x0A]);
    expect(DetectCharSet(aBytes).eCharSet).toBe(1);
    const d = new ScImportAsciiDlg('prices.csv', aBytes, ScImportAsciiCall.SC_IMPORTFILE);
    expect(d.maTitle).toBe('Text Import - [prices.csv]');
    expect(d.mxLbCharSet.get_active_id()).toBe(String(RTL_TEXTENCODING_USER_DETECTED));
    expect(d.mxFtDetectedCharSet.get_label()).toBe('Western Europe (Windows-1252/WinLatin 1)');
    expect(d.mxCkbAlwaysShowOnImport.get_visible()).toBe(true);
    expect(d.mxCkbSkipEmptyCells.get_visible()).toBe(false);
    expect(d.mxCkbEvaluateFormulas.get_active()).toBe(false);
    expect(preview(d, 1)).toEqual([['Größe', 'Preis']]);
    expect(d.GetText()).toBe('Größe;Preis\na;1\n');
    // UTF-8 makes the umlauts replacement characters
    d.mxLbCharSet.set_active_id('76');
    d.CharSetHdl();
    expect(preview(d, 1)[0]![0]).toContain('�');
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    expect(o.GetCharSet()).toBe('utf-8');
  });

  it('detects UTF-8, UTF-16 and their byte order marks', () => {
    const enc = new TextEncoder();
    expect(DetectCharSet(enc.encode('Grüße')).eCharSet).toBe(76);
    expect(DetectCharSet(new Uint8Array([0xEF, 0xBB, 0xBF, 0x61])).eCharSet).toBe(76);
    expect(DetectCharSet(new Uint8Array([0xFF, 0xFE, 0x61, 0x00]))).toEqual({ eCharSet: 0xFFFF, endian: 1 });
    expect(DetectCharSet(new Uint8Array([0xFE, 0xFF, 0x00, 0x61]))).toEqual({ eCharSet: 0xFFFF, endian: 0 });
    const d = new ScImportAsciiDlg('u.csv', new Uint8Array([0xFE, 0xFF, 0x00, 0x61, 0x00, 0x2C, 0x00, 0x62]), ScImportAsciiCall.SC_IMPORTFILE);
    expect(preview(d, 1)).toEqual([['a', 'b']]);
  });

  it('prefills tab separated files from their extension', () => {
    const d = new ScImportAsciiDlg('data.tsv', new TextEncoder().encode('a\tb,c\n'), ScImportAsciiCall.SC_IMPORTFILE);
    expect(d.mxCkbTab.get_active()).toBe(true);
    expect(d.mxCkbComma.get_active()).toBe(false);
  });

  it('keeps its options per call in the configuration', () => {
    const store = memoryStore();
    SetCsvConfigStore(store);
    expect(isShowFilterOptionsDialog()).toBe(true);
    const d = new ScImportAsciiDlg('f.csv', new TextEncoder().encode('a|b\n'), ScImportAsciiCall.SC_IMPORTFILE);
    clickRadio(d, d.mxRbSeparated);
    clickSep(d, d.mxCkbComma);
    clickSep(d, d.mxCkbOther);
    typeOther(d, '|');
    d.mxCkbAlwaysShowOnImport.set_active(false);
    d.mxNfRow.set_value(2);
    d.SaveParameters();
    expect(isShowFilterOptionsDialog()).toBe(false);
    expect(store.m.get('Office.Calc/Dialogs/CSVImport')).toMatchObject({ Separators: '\t;|', SeparatorType: 1, FromRow: 2 });
    const d2 = new ScImportAsciiDlg('g.csv', new TextEncoder().encode('x|y\n'), ScImportAsciiCall.SC_IMPORTFILE);
    expect(d2.mxRbSeparated.get_active()).toBe(true);
    expect(d2.mxEdOther.get_text()).toBe('|');
    expect(d2.mxNfRow.get_value()).toBe(2);
    expect(preview(d2, 1)).toEqual([['x', 'y']]);
    // the clipboard's options are kept apart
    const d3 = new ScImportAsciiDlg('', 'x|y\n', ScImportAsciiCall.SC_PASTETEXT);
    expect(d3.mxRbDetectSep.get_active()).toBe(true);
  });

  it('fixes the options Text to Columns does not use', () => {
    const d = new ScImportAsciiDlg('', 'a,b\n', ScImportAsciiCall.SC_TEXTTOCOLUMNS);
    expect(d.maTitle).toBe('Text to Columns');
    expect(d.mxFrameImport.get_visible()).toBe(false);
    expect(d.mxCkbQuotedAsText.get_sensitive()).toBe(false);
    expect(d.mxCkbDetectNumber.get_active()).toBe(true);
    expect(d.mxCkbDetectNumber.get_sensitive()).toBe(false);
    expect(d.mxCkbAlwaysShowOnImport.get_visible()).toBe(false);
  });
});

describe('pasting text with the Text Import dialog', () => {
  it('imports at the cursor, as one undo step', () => {
    const sh = new ScDocShell();
    put(sh, 'B2', 'old');
    put(sh, 'C3', 'keep');
    const aText = 'x;1\ny;;z\n';
    const nUndo = sh.GetUndoManager().GetUndoActionCount();
    const d = new ScImportAsciiDlg('', aText, ScImportAsciiCall.SC_PASTETEXT);
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    const pObj = new ScImportExport(sh.GetDocument(), new ScAddress(1, 1, 0), sh);
    pObj.SetOverwriting(true);
    pObj.SetExtOptions(o);
    expect(pObj.ImportString(aText, SotClipboardFormatId.STRING)).toBe(true);
    expect(pObj.GetRange()).toEqual(new ScRange(1, 1, 0, 3, 2, 0));
    expect([str(sh, 1, 1), val(sh, 2, 1), str(sh, 1, 2), str(sh, 2, 2), str(sh, 3, 2)]).toEqual(['x', 1, 'y', 'keep', 'z']);
    const um = sh.GetUndoManager();
    expect(um.GetUndoActionCount()).toBe(nUndo + 1);
    um.Undo();
    expect([str(sh, 1, 1), str(sh, 2, 1), str(sh, 2, 2), str(sh, 3, 2)]).toEqual(['old', '', 'keep', '']);
    um.Redo();
    expect([str(sh, 1, 1), str(sh, 3, 2)]).toEqual(['x', 'z']);
  });

  it('empties the cells of empty fields without "Skip empty cells"', () => {
    const sh = new ScDocShell();
    put(sh, 'B1', 'old');
    const d = new ScImportAsciiDlg('', 'a,,c\nd,e,f\n', ScImportAsciiCall.SC_PASTETEXT);
    d.mxCkbSkipEmptyCells.set_active(false);
    const o = new ScAsciiOptions();
    d.GetOptions(o);
    const pObj = new ScImportExport(sh.GetDocument(), new ScAddress(0, 0, 0), sh);
    pObj.SetOverwriting(true);
    pObj.SetExtOptions(o);
    pObj.ImportString('a,,c\nd,e,f\n', SotClipboardFormatId.STRING);
    expect(str(sh, 1, 0)).toBe('');
  });
});

describe('Data > Text to Columns (sc/qa/uitest/textToColumns)', () => {
  it('is enabled for one column with data', () => {
    const sh = new ScDocShell();
    const v = view(sh);
    expect(IsTextToColumnsEnabled(v.GetViewData())).toBe(false);
    put(sh, 'A1', 'a,b');
    expect(IsTextToColumnsEnabled(v.GetViewData())).toBe(true);
    v.MarkRange(new ScRange(0, 0, 0, 1, 0, 0));
    expect(IsTextToColumnsEnabled(v.GetViewData())).toBe(false);
  });

  for (const [name, setup] of [
    ['dot', (d: ScImportAsciiDlg) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbOther.get_active()) clickSep(d, d.mxCkbOther); typeOther(d, '.'); }],
    ['comma', (d: ScImportAsciiDlg) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbComma.get_active()) clickSep(d, d.mxCkbComma); }],
    ['semicolon', (d: ScImportAsciiDlg) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbSemicolon.get_active()) clickSep(d, d.mxCkbSemicolon); }],
    ['space', (d: ScImportAsciiDlg) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbSpace.get_active()) clickSep(d, d.mxCkbSpace); }],
    ['pipe', (d: ScImportAsciiDlg) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbOther.get_active()) clickSep(d, d.mxCkbOther); typeOther(d, '|'); }],
  ] as const) {
    it(`test_text_to_columns_${name}`, async () => {
      const sh = await loadUi(`text_to_columns_${name}.ods`);
      await textToColumns(sh, 'A1:A5', setup);
      for (let nRow = 0; nRow < 5; nRow++) {
        expect(val(sh, 0, nRow)).toBe(nRow + 1);
        for (let nCol = 1; nCol < 6; nCol++) expect(val(sh, nCol, nRow)).toBe(nCol + 1);
      }
      expect(str(sh, 6, 0)).toBe('random content');
      expect(str(sh, 6, 4)).toBe('random content');
      // one undo step brings the column back
      sh.GetUndoManager().Undo();
      expect(val(sh, 1, 0)).toBe(0);
      expect(str(sh, 0, 0)).toMatch(/^1\D2\D3/);
    });
  }

  it('test_text_to_columns_pipe_space', async () => {
    const sh = await loadUi('text_to_columns_pipe_space.ods');
    await textToColumns(sh, 'A1:A5', (d) => {
      clickRadio(d, d.mxRbSeparated);
      if (!d.mxCkbOther.get_active()) clickSep(d, d.mxCkbOther);
      typeOther(d, '|');
      if (!d.mxCkbSpace.get_active()) clickSep(d, d.mxCkbSpace);
      if (!d.mxCkbMergeDelimiters.get_active()) clickSep(d, d.mxCkbMergeDelimiters);
    });
    for (let nRow = 0; nRow < 5; nRow++) {
      expect(val(sh, 0, nRow)).toBe(nRow + 1);
      for (let nCol = 1; nCol < 6; nCol++) expect(val(sh, nCol, nRow)).toBe(nCol + 1);
    }
  });

  it('tdf51700: the whole column', async () => {
    const sh = new ScDocShell();
    put(sh, 'A2', '3242,43242,3242,2342');
    put(sh, 'A3', 'fdsfa,afsdfa,adfdas,fsad');
    put(sh, 'A4', '21312,1111,1111,111');
    await textToColumns(sh, 'A1:A1048576', (d) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbComma.get_active()) clickSep(d, d.mxCkbComma); });
    expect([val(sh, 0, 1), str(sh, 0, 2), val(sh, 0, 3)]).toEqual([3242, 'fdsfa', 21312]);
    expect([val(sh, 1, 1), str(sh, 1, 2), val(sh, 1, 3)]).toEqual([43242, 'afsdfa', 1111]);
    expect([val(sh, 3, 1), str(sh, 3, 2), val(sh, 3, 3)]).toEqual([2342, 'fsad', 111]);
  });

  it('tdf69981: empty fields and the cells to the right', async () => {
    const sh = await loadUi('tdf69981.ods');
    await textToColumns(sh, 'A2:A7', (d) => {
      clickRadio(d, d.mxRbSeparated);
      clickSep(d, d.mxCkbTab);
      if (!d.mxCkbComma.get_active()) clickSep(d, d.mxCkbComma);
      expect(d.mxCkbTab.get_active()).toBe(false);
      expect(d.mxCkbComma.get_active()).toBe(true);
    });
    expect([0, 1, 2, 3, 4, 5, 6].map((r) => str(sh, 0, r))).toEqual(['Original', 'a', '', '', 'a', 'a', 'a']);
    expect([0, 1, 2, 3, 4, 5, 6].map((r) => str(sh, 1, r))).toEqual(['Copy', 'b', 'b', '', '', 'b', '']);
    expect([0, 1, 2, 3, 4, 5, 6].map((r) => str(sh, 2, r))).toEqual(['', 'c', 'c', 'c', '', '', 'c']);
  });

  it('tdf73006: space', async () => {
    const sh = new ScDocShell();
    put(sh, 'A2', 'A B');
    await textToColumns(sh, 'A1:A1048576', (d) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbSpace.get_active()) clickSep(d, d.mxCkbSpace); });
    expect([str(sh, 0, 1), str(sh, 1, 1)]).toEqual(['A', 'B']);
  });

  it('tdf82398 and tdf89907: a dot as other separator', async () => {
    const sh = new ScDocShell();
    put(sh, 'A1', 'afasdfs.fdfasd.fsadf.fasd');
    put(sh, 'A2', '3242.43242.3242.2342');
    put(sh, 'A3', 'fdsfa.afsdfa.adfdas.fsad');
    put(sh, 'A4', '21312.1111.1111.111');
    await textToColumns(sh, 'A1:A4', (d) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbOther.get_active()) clickSep(d, d.mxCkbOther); typeOther(d, '.'); });
    expect([str(sh, 0, 0), val(sh, 0, 1), str(sh, 0, 2), val(sh, 0, 3)]).toEqual(['afasdfs', 3242, 'fdsfa', 21312]);
    expect([str(sh, 1, 0), val(sh, 1, 1), str(sh, 1, 2), val(sh, 1, 3)]).toEqual(['fdfasd', 43242, 'afsdfa', 1111]);
    expect([str(sh, 3, 0), val(sh, 3, 1), str(sh, 3, 2), val(sh, 3, 3)]).toEqual(['fasd', 2342, 'fsad', 111]);
  });

  it('tdf85403: formulas referring to the column are recalculated', async () => {
    const sh = await loadUi('tdf85403.ods');
    expect(val(sh, 1, 0)).toBe(0);
    await textToColumns(sh, 'A1');
    expect(val(sh, 1, 0)).toBe(123);
  });

  it('tdf85979: space separated numbers', async () => {
    const sh = await loadUi('tdf85979.ods');
    await textToColumns(sh, 'C1:C5', (d) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbSpace.get_active()) clickSep(d, d.mxCkbSpace); });
    expect([0, 1, 2, 3].map((r) => val(sh, 2, r))).toEqual([99, 4, 9, 9]);
    expect([0, 1, 2, 3].map((r) => val(sh, 3, r))).toEqual([260, 10, 23, 23]);
    expect([0, 1, 2, 3].map((r) => val(sh, 4, r))).toEqual([149, 6, 14, 14]);
    expect([0, 1, 2, 3].map((r) => val(sh, 5, r))).toEqual([0, 16, 35, 35]);
  });

  it('tdf92423: a pasted range stays selected', async () => {
    const sh = new ScDocShell();
    put(sh, 'A7', '1;2');
    put(sh, 'A8', '2;3');
    put(sh, 'A9', '3;4');
    await textToColumns(sh, 'A7:A9', (d) => { clickRadio(d, d.mxRbSeparated); if (!d.mxCkbSemicolon.get_active()) clickSep(d, d.mxCkbSemicolon); });
    expect([6, 7, 8].map((r) => val(sh, 0, r))).toEqual([1, 2, 3]);
    expect([6, 7, 8].map((r) => val(sh, 1, r))).toEqual([2, 3, 4]);
  });

  it('tdf143008: a date with time in DMY', async () => {
    const sh = new ScDocShell();
    put(sh, 'A1', '22/06/2021 10:02 PM');
    await textToColumns(sh, 'A1', (d) => {
      clickRadio(d, d.mxRbSeparated);
      d.mxTableBox.GetGrid().DoSelectAction(0, 0);
      expect(d.mxLbType.get_sensitive()).toBe(true);
      d.mxLbType.set_active(2); // Date (DMY)
      d.LbColTypeHdl();
    });
    // upstream: "06/22/21 10:02 PM"; the port's standard date and time format differs, so the value
    expect(val(sh, 0, 0)).toBeCloseTo(44369 + (22 * 60 + 2) / 1440, 9);
  });
});
