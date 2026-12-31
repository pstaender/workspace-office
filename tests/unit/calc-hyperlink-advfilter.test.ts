// The HYPERLINK function (its text, its URL and the clickable area) and Advanced Filter
// (ScDocument::CreateQueryParam from a range of criteria, then ScDBDocFunc::Query).
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScTableInfo } from '../../src/lo/sc/inc/fillinfo.ts';
import { ScGetDBMode, ScGetDBSelection } from '../../src/lo/sc/inc/global.ts';
import { FillInfo } from '../../src/lo/sc/source/core/data/fillinfo.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScOutputData, ScOutputType, type ScRenderContext, type ScShownLink } from '../../src/lo/sc/source/ui/view/output.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';

describe('HYPERLINK', () => {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  const url = (nRow: number) => doc.GetFormulaCell(new ScAddress(0, nRow, 0))!.GetURLResult();

  it('gives the text or number, and keeps the URL', () => {
    doc.SetString(0, 0, 0, '=HYPERLINK("https://example.org/";"Example")');
    doc.SetString(0, 1, 0, '=HYPERLINK("https://example.org/a")');
    doc.SetString(0, 2, 0, '=HYPERLINK("#Sheet1.A1";12345)');
    doc.SetString(0, 3, 0, '=HYPERLINK("#A1";A3)+1');
    doc.SetString(0, 4, 0, '=HYPERLINK("u";1/0)');
    expect(doc.GetString(0, 0, 0)).toBe('Example');
    expect(url(0)).toBe('https://example.org/');
    expect(doc.GetString(0, 1, 0)).toBe('https://example.org/a');
    expect(url(1)).toBe('https://example.org/a');
    expect(doc.GetValue(0, 2, 0)).toBe(12345);
    expect(url(2)).toBe('#Sheet1.A1');
    expect(doc.GetValue(0, 3, 0)).toBe(12346);
    expect(doc.GetString(0, 4, 0)).toContain('#DIV/0!');
  });

  it('reports where the link is painted', () => {
    const nop = () => {};
    const ctx: ScRenderContext = { fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', save: nop, restore: nop, beginPath: nop, closePath: nop, rect: nop, clip: nop, fill: nop, stroke: nop, moveTo: nop, lineTo: nop, fillRect: nop, fillText: nop, translate: nop, scale: nop, rotate: nop, setLineDash: nop };
    const info = new ScTableInfo(0, 3, true);
    FillInfo(doc, info, 0, 0, 3, 3, 0, 1 / 15, 1 / 15, false, false, null);
    const out = new ScOutputData(ctx, ScOutputType.OUTTYPE_WINDOW, info, doc, 0, 0, 0, 0, 0, 3, 3, 1 / 15, 1 / 15, { GetTextWidth: (f, t) => t.length * f.size * 0.5, GetFontMetric: (f) => ({ ascent: f.size * 0.9, descent: f.size * 0.25 }) });
    const links: ScShownLink[] = [];
    out.SetShownLinks(links);
    out.DrawStrings();
    expect(links[0]).toMatchObject({ nCol: 0, nRow: 0, aURL: 'https://example.org/' });
    expect(links.find((l) => l.nRow === 2)?.aURL).toBe('#Sheet1.A1');
  });
});

describe('Advanced Filter', () => {
  it('filters by the criteria of a range: columns are joined by and, rows by or', () => {
    const sh = new ScDocShell(), doc = sh.GetDocument();
    const v = new ScTabViewShell(sh, () => new ScInputOptions());
    [['City', 'Size'], ['Bonn', '3'], ['Ulm', '1'], ['Kiel', '2'], ['Bonn', '9']].forEach((r, y) => r.forEach((s, x) => doc.SetString(x, y, 0, s)));
    [['City', 'Size'], ['Bonn', '>5'], ['Ulm', '']].forEach((r, y) => r.forEach((s, x) => s && doc.SetString(4 + x, y, 0, s)));
    v.MoveCursorAbs(0, 0, 0, false, false);
    const db = v.GetDBData(true, ScGetDBMode.SC_DB_MAKE, ScGetDBSelection.RowDown)!;
    const p = db.GetQueryParam();
    p.nTab = 0;
    p.bHasHeader = true;
    const area = new ScRange(4, 0, 0, 5, 2, 0);
    expect(doc.CreateQueryParam(area, p)).toBe(true);
    v.Query(p, area, true);
    expect([1, 2, 3, 4].map((r) => doc.RowHidden(r, 0))).toEqual([true, false, true, false]);
    expect(db.GetAdvancedQuerySource()!.equals(area)).toBe(true);
    // a heading the data lacks
    doc.SetString(4, 0, 0, 'Town');
    expect(doc.CreateQueryParam(area, db.GetQueryParam())).toBe(false);
    sh.GetUndoManager().Undo();
    sh.GetUndoManager().Undo();
    expect([1, 2, 3, 4].some((r) => doc.RowHidden(r, 0))).toBe(false);
  });
});
