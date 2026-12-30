// Calc's drawing layer (sc/source/core/data/drwlayer.cxx) and its ODF filter
// (XMLTableShapeImportHelper.cxx, ScXMLExport::WriteShapes): cases from sc/qa/unit/anchor.cxx
// (test3AnchorTypes, testTdf121963 …), anchors following inserted and deleted rows with undo,
// and round trips of images and shapes through ODS and FODS.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { DelCellCmd, InsCellCmd } from '../../src/lo/sc/inc/global.ts';
import { ScMarkData } from '../../src/lo/sc/inc/markdata.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { ScAnchorType, ScDrawLayer, SC_LAYER_BACK } from '../../src/lo/sc/source/core/data/drwlayer.ts';
import { ExportFODS, ExportODS, ImportFODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { newDoc } from './calchelper.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';

const DATA = new URL('../../upstream/core/sc/qa/unit/data/', import.meta.url);
const load = async (name: string) => ImportODS(new Uint8Array(readFileSync(new URL(name, DATA))));

/** A document with an image anchored to B3 (resizing with its cells) and a rectangle anchored to the page on the back layer. */
function sample(): ScDocShell {
  const doc = newDoc(1);
  doc.RenameTab(0, 'Sheet1');
  const sh = new ScDocShell(doc);
  const pLayer = doc.InitDrawLayer();
  const aB3 = doc.GetMMRect(1, 2, 1, 2, 0);
  const pImg = new SdrObject(SdrObjKind.Graphic, new Rectangle(aB3.Left() + 100, aB3.Top() + 50, aB3.Left() + 100 + 2539, aB3.Top() + 50 + 1269));
  pImg.mpGraphic = { maData: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), maMimeType: 'image/png' };
  pImg.SetName('Image 1');
  pImg.SetDescription('A red square');
  ScDrawLayer.SetCellAnchoredFromPosition(pImg, doc, 0, true);
  const pRect = new SdrObject(SdrObjKind.CustomShape, new Rectangle(5000, 6000, 8999, 7999));
  pRect.mpShape = { m_sType: 'rectangle', m_aFill: '#00ff00', m_aLine: { color: '#ff0000', width: 30 }, m_bFlipH: true };
  pRect.maText = 'Hello\nWorld';
  pRect.SetLayer(SC_LAYER_BACK);
  pLayer.GetPage(0)!.InsertObject(pImg);
  pLayer.GetPage(0)!.InsertObject(pRect);
  return sh;
}

describe('the drawing layer in ODS', () => {
  it('test3AnchorTypes: the page, cell and cell resizing anchors of a LibreOffice document', async () => {
    const { doc: sh, lost } = await load('ods/3AnchorTypes.ods');
    expect(lost).toEqual([]);
    const pPage = sh.GetDocument().GetDrawLayer()!.GetPage(0)!;
    expect(pPage.GetObjCount()).toBe(3);
    expect(pPage.GetObj(0)!.GetObjIdentifier()).toBe(SdrObjKind.Graphic);
    expect(ScDrawLayer.GetAnchorType(pPage.GetObj(0)!)).toBe(ScAnchorType.SCA_PAGE);
    expect(ScDrawLayer.GetAnchorType(pPage.GetObj(1)!)).toBe(ScAnchorType.SCA_CELL_RESIZE);
    expect(ScDrawLayer.GetAnchorType(pPage.GetObj(2)!)).toBe(ScAnchorType.SCA_CELL);
    // the images' data come from the package's Pictures
    expect(pPage.GetObj(0)!.mpGraphic!.maMimeType).toBe('image/jpeg');
    expect(pPage.GetObj(0)!.mpGraphic!.maData.length).toBe(18715);
    // "Grafik 3" is in A11 (0 mm, 0.04 mm into the cell), its end in B12; "Grafik 5" in A3
    const pData = ScDrawLayer.GetObjData(pPage.GetObj(1)!)!;
    expect([pData.maStart.Col(), pData.maStart.Row(), pData.maEnd.Col(), pData.maEnd.Row()]).toEqual([0, 10, 1, 11]);
    expect(ScDrawLayer.GetObjData(pPage.GetObj(2)!)!.maStart.Row()).toBe(2);
    const aA11 = sh.GetDocument().GetMMRect(0, 10, 0, 10, 0);
    const r = pPage.GetObj(1)!.GetSnapRect();
    expect(r.Left()).toBe(aA11.Left());
    expect(r.Top()).toBe(aA11.Top() + 4);
  });

  it('testTdf121963, testTdf130556, testTdf134161: documents with form controls and groups load, reporting them', async () => {
    for (const name of ['ods/tdf121963.ods', 'ods/tdf130556.ods', 'ods/tdf134161.ods']) {
      const { doc: sh, lost } = await load(name);
      for (let nTab = 0; nTab < sh.GetDocument().GetTableCount(); nTab++) sh.GetDocument().SetDrawPageSize(nTab);
      if (name !== 'ods/tdf130556.ods') expect(lost).toContain('Form controls');
    }
  });

  it('writes and reads images and shapes with their anchors, layers and attributes (ODS)', async () => {
    const sh = sample();
    const { doc: sh2, lost } = await ImportODS(await ExportODS(sh));
    expect(lost).toEqual([]);
    const doc2 = sh2.GetDocument();
    const pPage = doc2.GetDrawLayer()!.GetPage(0)!;
    expect(pPage.GetObjCount()).toBe(2);
    const [pImg, pRect] = [pPage.GetObj(0)!, pPage.GetObj(1)!];
    expect(pImg.GetName()).toBe('Image 1');
    expect(pImg.GetDescription()).toBe('A red square');
    expect([...pImg.mpGraphic!.maData]).toEqual([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(ScDrawLayer.GetAnchorType(pImg)).toBe(ScAnchorType.SCA_CELL_RESIZE);
    const pData = ScDrawLayer.GetObjData(pImg)!;
    expect([pData.maStart.Col(), pData.maStart.Row()]).toEqual([1, 2]);
    expect(pData.maStartOffset.X()).toBe(100);
    expect(pData.maStartOffset.Y()).toBe(50);
    doc2.SetDrawPageSize(0);
    expect(pImg.GetSnapRect().equals(sh.GetDocument().GetDrawLayer()!.GetPage(0)!.GetObj(0)!.GetSnapRect())).toBe(true);
    expect(ScDrawLayer.GetAnchorType(pRect)).toBe(ScAnchorType.SCA_PAGE);
    expect(pRect.GetLayer()).toBe(SC_LAYER_BACK);
    expect(pRect.GetSnapRect().equals(new Rectangle(5000, 6000, 8999, 7999))).toBe(true);
    expect(pRect.mpShape).toMatchObject({ m_sType: 'rectangle', m_aFill: '#00ff00', m_aLine: { color: '#ff0000', width: 30 }, m_bFlipH: true });
    expect(pRect.maText).toBe('Hello\nWorld');
  });

  it('embeds the images in flat XML (FODS)', () => {
    const { doc: sh2, lost } = ImportFODS(ExportFODS(sample()));
    expect(lost).toEqual([]);
    const pPage = sh2.GetDocument().GetDrawLayer()!.GetPage(0)!;
    expect([...pPage.GetObj(0)!.mpGraphic!.maData]).toEqual([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(pPage.GetObj(1)!.mpShape!.m_sType).toBe('rectangle');
  });
});

describe('cell anchored objects follow their cells', () => {
  it('moves with inserted rows and back with undo; deleting its rows deletes it, undo restores it', () => {
    const sh = sample();
    const doc = sh.GetDocument();
    const pPage = doc.GetDrawLayer()!.GetPage(0)!;
    const top0 = pPage.GetObj(0)!.GetSnapRect().Top();
    const rFunc = sh.GetDocFunc();
    expect(rFunc.InsertCells(new ScRange(0, 0, 0, doc.MaxCol(), 1, 0), null, InsCellCmd.INS_INSROWS_BEFORE)).toBe(true);
    doc.SetDrawPageSize(0);
    const pData = ScDrawLayer.GetObjData(pPage.GetObj(0)!)!;
    expect(pData.maStart.Row()).toBe(4);
    expect(pPage.GetObj(0)!.GetSnapRect().Top()).toBe(top0 + doc.GetMMRect(0, 0, 0, 1, 0).GetHeight() - 1);
    // the page anchored rectangle stays
    expect(pPage.GetObj(1)!.GetSnapRect().Top()).toBe(6000);
    expect(sh.GetUndoManager().Undo()).toBe(true);
    doc.SetDrawPageSize(0);
    expect(ScDrawLayer.GetObjData(pPage.GetObj(0)!)!.maStart.Row()).toBe(2);
    expect(pPage.GetObj(0)!.GetSnapRect().Top()).toBe(top0);

    const aMark = new ScMarkData(doc.GetSheetLimits());
    aMark.SelectOneTable(0);
    // only an object inside the deleted cells is deleted (ScDrawLayer::DeleteObjectsInArea): not by row 3 alone
    expect(rFunc.DeleteCells(new ScRange(0, 2, 0, doc.MaxCol(), 2, 0), aMark, DelCellCmd.Rows, true)).toBe(true);
    expect(pPage.GetObjCount()).toBe(2);
    expect(sh.GetUndoManager().Undo()).toBe(true);
    doc.SetDrawPageSize(0);
    expect(rFunc.DeleteCells(new ScRange(0, 2, 0, doc.MaxCol(), 5, 0), aMark, DelCellCmd.Rows, true)).toBe(true);
    expect(doc.GetDrawLayer()!.GetPage(0)!.GetObjCount()).toBe(1);
    expect(sh.GetUndoManager().Undo()).toBe(true);
    expect(doc.GetDrawLayer()!.GetPage(0)!.GetObjCount()).toBe(2);
    expect(ScDrawLayer.GetObjData(doc.GetDrawLayer()!.GetPage(0)!.GetObj(0)!)!.maStart.equals(new ScAddress(1, 2, 0))).toBe(true);
  });
});

describe('the drawing layer in XLSX', () => {
  it('writes and reads images and shapes with their anchors', async () => {
    const { ExportXLSX, ImportXLSX } = await import('../../src/lo/sc/source/filter/oox/xlsx.ts');
    const sh = sample();
    const bytes = await ExportXLSX(sh);
    const { doc: sh2, lost } = await ImportXLSX(bytes);
    expect(lost).toEqual([]);
    const doc2 = sh2.GetDocument();
    const pPage = doc2.GetDrawLayer()!.GetPage(0)!;
    expect(pPage.GetObjCount()).toBe(2);
    const [pImg, pRect] = [pPage.GetObj(0)!, pPage.GetObj(1)!];
    expect(pImg.GetName()).toBe('Image 1');
    expect(pImg.GetDescription()).toBe('A red square');
    expect([...pImg.mpGraphic!.maData]).toEqual([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(ScDrawLayer.GetAnchorType(pImg)).toBe(ScAnchorType.SCA_CELL_RESIZE);
    expect(ScDrawLayer.GetObjData(pImg)!.maStart.equals(new ScAddress(1, 2, 0))).toBe(true);
    // positions within a few 1/100 mm (EMU and the cell offsets round)
    const r0 = sh.GetDocument().GetDrawLayer()!.GetPage(0)!.GetObj(0)!.GetSnapRect(), r1 = pImg.GetSnapRect();
    for (const [a, b] of [[r0.Left(), r1.Left()], [r0.Top(), r1.Top()], [r0.Right(), r1.Right()], [r0.Bottom(), r1.Bottom()]] as const) expect(Math.abs(a - b)).toBeLessThanOrEqual(2);
    expect(ScDrawLayer.GetAnchorType(pRect)).toBe(ScAnchorType.SCA_PAGE);
    expect(pRect.mpShape).toMatchObject({ m_aFill: '#00ff00', m_aLine: { color: '#ff0000', width: 30 }, m_bFlipH: true });
    expect(pRect.maText).toBe('Hello\nWorld');
  });
});

describe('the line, fill and shadow of a shape', () => {
  const attrs = {
    m_aFill: '#00ff00', m_nFillTransparence: 40, m_nLineTransparence: 20, m_aLine: { color: '#ff0000', width: 60 },
    m_aLineDash: { eDash: 'rectrelative' as const, nDots: 1, nDotLen: 400, nDashes: 1, nDashLen: 100, nDistance: 300 },
    m_aShadow: { aColor: '#808080', nXDist: 200, nYDist: 0, nTransparence: 50, nBlur: 0 },
  };
  const formats: [string, (sh: ScDocShell) => Promise<{ doc: ScDocShell; lost: string[] }>][] = [
    ['ODS', async (sh) => ImportODS(await ExportODS(sh))], ['FODS', async (sh) => ImportFODS(ExportFODS(sh))], ['XLSX', async (sh) => ImportXLSX(await ExportXLSX(sh))],
  ];
  it.each(formats)('are kept in %s files', async (_n, f) => {
    const sh = sample();
    const pRect = sh.GetDocument().GetDrawLayer()!.GetPage(0)!.GetObj(1)!;
    pRect.mpShape = { ...pRect.mpShape!, ...attrs };
    const { doc, lost } = await f(sh);
    expect(lost).toEqual([]);
    const s = doc.GetDocument().GetDrawLayer()!.GetPage(0)!.GetObj(1)!.mpShape!;
    expect(s).toMatchObject({ m_aFill: '#00ff00', m_nFillTransparence: 40, m_nLineTransparence: 20, m_aLineDash: attrs.m_aLineDash, m_aShadow: attrs.m_aShadow });
  });
});
