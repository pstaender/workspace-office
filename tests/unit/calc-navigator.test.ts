// The Navigator of Calc: the content it lists (ScContentTree), going to an entry, and the controls
// above the tree (ScNavigatorDlg).
import { beforeEach, describe, expect, test } from 'vitest';
import { putAll } from './calchelper.ts';
import { ScAddress, ScRange } from '@lo/sc/inc/address.ts';
import { ScInputOptions } from '@lo/sc/inc/inputopt.ts';
import { ScRangeData } from '@lo/sc/source/core/tool/rangenam.ts';
import { ScDBData } from '@lo/sc/source/core/tool/dbdata.ts';
import { ScDocShell } from '@lo/sc/source/ui/docshell/docsh.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { GetContent, GotoContent, ScContentId } from '@lo/sc/source/ui/navipi/content.ts';
import { EndOfDataArea, ParseColumnInput, SetCurrentCell, StartOfDataArea } from '@lo/sc/source/ui/navipi/navipi.ts';
import { SdrObject, SdrObjKind } from '@lo/svx/source/svdraw/svdobj.ts';
import { SdrObjGroup } from '@lo/svx/source/svdraw/svdogrp.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';

let sh: ScDocShell, v: ScTabViewShell;
const names = (n: ScContentId) => GetContent(sh.GetDocument(), n).map((e) => e.aText);
const cursor = () => { const d = v.GetViewData(); return [d.GetCurX(), d.GetCurY(), d.GetTabNo()]; };
const entry = (n: ScContentId, aText: string) => GetContent(sh.GetDocument(), n).find((e) => e.aText === aText)!;

beforeEach(() => {
  sh = new ScDocShell();
  v = new ScTabViewShell(sh, () => new ScInputOptions());
  const doc = sh.GetDocument();
  while (doc.GetTableCount() < 3) doc.InsertTab(doc.GetTableCount(), `Sheet${doc.GetTableCount() + 1}`);
});

describe('the content', () => {
  test('sheets, and range names of the document and of a sheet, sorted; formulas are left out', () => {
    const doc = sh.GetDocument();
    expect(names(ScContentId.TABLE)).toEqual(['Sheet1', 'Sheet2', 'Sheet3']);
    doc.GetRangeName()!.insert(new ScRangeData(doc, 'total', '$Sheet2.$B$2:$C$4'));
    doc.GetRangeName()!.insert(new ScRangeData(doc, 'rate', '1+2'));
    doc.GetRangeName(1)!.insert(new ScRangeData(doc, 'local', '$Sheet2.$D$5', new ScAddress(0, 0, 1)));
    expect(names(ScContentId.RANGENAME)).toEqual(['local (Sheet2)', 'total']);

    expect(GotoContent(v, entry(ScContentId.RANGENAME, 'total'))).toBe(true);
    expect(cursor()).toEqual([1, 1, 1]);
    expect(v.GetViewData().GetMarkData().GetMarkArea().equals(new ScRange(1, 1, 1, 2, 3, 1))).toBe(true);
    // the sheet's own name, from another sheet
    GotoContent(v, entry(ScContentId.TABLE, 'Sheet1'));
    expect(cursor()[2]).toBe(0);
    GotoContent(v, entry(ScContentId.RANGENAME, 'local (Sheet2)'));
    expect(cursor()).toEqual([3, 4, 1]);
  });

  test('database ranges and comments; an entry of a hidden sheet is not gone to', () => {
    const doc = sh.GetDocument();
    doc.GetDBCollection().getNamedDBs().insert(new ScDBData('people', 1, 0, 0, 2, 5));
    expect(names(ScContentId.DBAREA)).toEqual(['people']);
    GotoContent(v, entry(ScContentId.DBAREA, 'people'));
    expect(cursor()).toEqual([0, 0, 1]);

    v.ReplaceNote(new ScAddress(4, 7, 2), 'check\nthis', null, null);
    expect(names(ScContentId.NOTE)).toEqual(['check this']);
    GotoContent(v, entry(ScContentId.NOTE, 'check this'));
    expect(cursor()).toEqual([4, 7, 2]);

    GotoContent(v, entry(ScContentId.TABLE, 'Sheet1'));
    doc.SetVisible(2, false);
    expect(entry(ScContentId.NOTE, 'check this').bHidden).toBe(true);
    expect(GotoContent(v, entry(ScContentId.NOTE, 'check this'))).toBe(false);
    expect(cursor()[2]).toBe(0);
  });

  test('images (also in groups), objects by their persist name, and drawing objects with a name', () => {
    const pLayer = sh.GetDocument().InitDrawLayer();
    const make = (k: SdrObjKind, name: string, y = 0) => { const o = new SdrObject(k, new Rectangle(1000, y, 3000, y + 1000)); o.SetName(name); return o; };
    const pChart = make(SdrObjKind.OLE2, '');
    pChart.maPersistName = 'Object 1';
    const pGroup = new SdrObjGroup([make(SdrObjKind.Graphic, 'Inner'), make(SdrObjKind.CustomShape, 'Part')]);
    pGroup.SetName('Group');
    pLayer.GetPage(0)!.InsertObject(pChart);
    pLayer.GetPage(1)!.InsertObject(pGroup);
    pLayer.GetPage(1)!.InsertObject(make(SdrObjKind.CustomShape, ''));
    pLayer.GetPage(1)!.InsertObject(make(SdrObjKind.Graphic, 'Inner'));
    expect(names(ScContentId.OLEOBJECT)).toEqual(['Object 1']);
    expect(names(ScContentId.GRAPHIC)).toEqual(['Inner', 'Inner']);
    expect(names(ScContentId.DRAWING)).toEqual(['Group']);

    // the second of two images of the same name; the one in the group marks the group
    const [a, b] = GetContent(sh.GetDocument(), ScContentId.GRAPHIC);
    expect(GotoContent(v, b!)).toBe(true);
    expect(cursor()[2]).toBe(1);
    expect(v.GetScDrawView().GetMarkedObj()).toBe(b!.pObject);
    GotoContent(v, a!);
    expect(v.GetScDrawView().GetMarkedObj()).toBe(pGroup);
    // again: it stays marked; a cell entry unmarks it
    GotoContent(v, a!);
    expect(v.GetScDrawView().GetMarkedObj()).toBe(pGroup);
    GotoContent(v, entry(ScContentId.TABLE, 'Sheet2'));
    expect(v.GetScDrawView().AreObjectsMarked()).toBe(false);
  });

  test('an object far down is scrolled to', () => {
    const doc = sh.GetDocument();
    const aCell = doc.GetMMRect(2, 400, 2, 403, 0);
    const o = new SdrObject(SdrObjKind.CustomShape, aCell);
    o.SetName('Far');
    doc.InitDrawLayer().GetPage(0)!.InsertObject(o);
    const d = v.GetViewData();
    const pos = () => d.GetPosY((d.GetActivePart() >> 1) as 0 | 1);
    const before = pos();
    GotoContent(v, entry(ScContentId.DRAWING, 'Far'));
    expect(pos()).toBeGreaterThan(before);
    expect(pos()).toBeLessThanOrEqual(400);
  });
});

describe('the controls above the tree', () => {
  test('a column by its letters or its number', () => {
    const doc = sh.GetDocument();
    expect(['a', 'AB', '28', '0', '99999999', 'zzzzz', 'A1', ''].map((s) => ParseColumnInput(doc, s)))
      .toEqual([1, 28, 28, 1, doc.MaxCol() + 1, doc.MaxCol() + 1, 0, 0]);
  });

  test('Start and End go to the corners of the data, keeping a selection', () => {
    putAll(sh.GetDocument(), { B2: 1, C2: 2, D2: 3, B3: 4, C3: 5, D3: 6, B4: 7, C4: 8, D4: 9 });
    SetCurrentCell(v, 2, 2);
    EndOfDataArea(v);
    expect(cursor()).toEqual([3, 3, 0]);
    StartOfDataArea(v);
    expect(cursor()).toEqual([1, 1, 0]);

    v.MarkDataArea();
    const area = new ScRange(1, 1, 0, 3, 3, 0);
    EndOfDataArea(v);
    expect(cursor()).toEqual([3, 3, 0]);
    expect(v.GetViewData().GetMarkData().GetMarkArea().equals(area)).toBe(true);
    // a cell outside of the selection ends it
    SetCurrentCell(v, 7, 7);
    expect(v.GetViewData().GetMarkData().IsMarked()).toBe(false);
  });
});
