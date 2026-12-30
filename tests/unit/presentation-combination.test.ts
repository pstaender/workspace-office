// Tables, groups and charts together with the drawing objects' attributes, the text features and
// master slides: in ODP and PPTX files, and the edits of groups.
import { describe, expect, it } from 'vitest';
import { Point, Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportShape, type ShapeImportContext } from '../../src/lo/oox/source/drawingml/shape.ts';
import { childElements, parseXml, type XmlElement } from '../../src/lo/xmloff/source/core/xmlparse.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { PageKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { CH_FEATURE } from '../../src/lo/editeng/source/items/flditem.ts';
import { SdStyleSheetPool } from '../../src/lo/sd/source/core/stlpool.ts';
import { CreateDocumentIterator, SearchOnce } from '../../src/lo/sd/source/ui/view/Outliner.ts';
import { CreateSlideTransferable, PasteTransferable } from '../../src/lo/sd/source/ui/slidesorter/controller/SlsClipboard.ts';
import { GetNumberingToggleRule } from '../../src/lo/sd/source/ui/func/fuolbull.ts';
import { SdrTableObj } from '../../src/lo/svx/source/table/svdotable.ts';
import { SdrObjGroup } from '../../src/lo/svx/source/svdraw/svdogrp.ts';
import { SdrEditView } from '../../src/lo/svx/source/svdraw/svdedtv.ts';
import { AlignMarkedObjects, DistributeMarkedObjects } from '../../src/lo/svx/source/svdraw/svdedtv2.ts';
import { IsRotateAllowed, IsShearAllowed, RotateMarkedObj, ShearMarkedObj } from '../../src/lo/svx/source/svdraw/svddrgmt.ts';
import { SdrObject, SdrObjKind, SvxAdjust } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { DEFAULT_SHADOW } from '../../src/shell/shapedialogs.ts';
import { insertDefaultChart } from '../../src/lo/chart2/source/model/main/ChartModel_Persistence.ts';

const slide = (sh: DrawDocShell, n = 0) => sh.GetDoc().GetSdPage(n, PageKind.Standard)!;
const master = (sh: DrawDocShell) => sh.GetDoc().GetMasterSdPage(0, PageKind.Standard)!;
const shape = (l: number, t: number, w = 2000, h = 1000, sType = 'rectangle') => { const o = new SdrObject(SdrObjKind.CustomShape, new Rectangle(l, t, l + w - 1, t + h - 1)); o.mpShape = { m_sType: sType, m_aFill: '#00ff00', m_aLine: null }; return o; };
const opo = (...l: OutlinerParagraph[]) => new OutlinerParaObject(l, OutlinerMode.TextObject);
const rect = (o: SdrObject) => { const r = o.GetSnapRect(); return [r.Left(), r.Top(), r.Right(), r.Bottom()]; };
const blank = () => { const sh = new DrawDocShell(); slide(sh).SetAutoLayout(AutoLayout.AUTOLAYOUT_NONE, true); return sh; };
const chart = (l: number, t: number) => { const o = new SdrObject(SdrObjKind.OLE2, new Rectangle(l, t, l + 7999, t + 5999)); o.mpChart = insertDefaultChart({ sRow: 'Row', sColumn: 'Column' }); return o; };
const FORMATS = [['ODP', async (sh: DrawDocShell) => ImportODP(await ExportODP(sh))], ['PPTX', async (sh: DrawDocShell) => ImportPPTX(await ExportPPTX(sh))]] as const;

const numbers = GetNumberingToggleRule(SdStyleSheetPool.GetStandardNumRule());
/** Paragraphs with the text features: a list, line spacing and indents, a link, highlighting and a field. */
const rich = (): OutlinerParagraph[] => [
  { aText: 'first', nDepth: 0, maParaAttribs: { EE_PARA_NUMBULLET: numbers } },
  { aText: 'second', nDepth: 0, maParaAttribs: { EE_PARA_NUMBULLET: numbers } },
  { aText: 'spaced', nDepth: -1, maParaAttribs: { EE_PARA_SBL: { rule: 'proportional', value: 150 }, EE_PARA_ULSPACE_UPPER: 300, EE_PARA_LRSPACE_LEFT: 500, EE_PARA_JUST: SvxAdjust.Right } },
  { aText: 'a link here', nDepth: -1, maCharAttribs: [{ nStart: 2, nEnd: 6, aItems: { EE_FEATURE_URLFIELD: 'https://example.org/' } }, { nStart: 7, nEnd: 11, aItems: { EE_CHAR_BKGCOLOR: '#ffff00', EE_CHAR_ESCAPEMENT: 33, EE_CHAR_ESCAPEMENT_PROP: 58 } }] },
  { aText: CH_FEATURE, nDepth: -1, maCharAttribs: [{ nStart: 0, nEnd: 1, aItems: { EE_FEATURE_FIELD: { eKind: 'page' } } }] },
];
function checkRich(o: SdrObject): void {
  const l = o.GetOutlinerParaObject()!.GetParagraphs();
  expect(l.map((p) => [p.aText, p.nDepth])).toEqual([['first', 0], ['second', 0], ['spaced', -1], ['a link here', -1], [CH_FEATURE, -1]]);
  expect(l[0]!.maParaAttribs!.EE_PARA_NUMBULLET![0]).toMatchObject({ nNumType: numbers[0]!.nNumType, sSuffix: numbers[0]!.sSuffix });
  expect(l[2]!.maParaAttribs).toMatchObject({ EE_PARA_SBL: { rule: 'proportional', value: 150 }, EE_PARA_LRSPACE_LEFT: 500, EE_PARA_JUST: SvxAdjust.Right });
  expect(Math.abs(l[2]!.maParaAttribs!.EE_PARA_ULSPACE_UPPER! - 300)).toBeLessThan(5);
  const link = l[3]!.maCharAttribs!.find((a) => a.aItems.EE_FEATURE_URLFIELD)!;
  expect([link.nStart, link.nEnd, link.aItems.EE_FEATURE_URLFIELD]).toEqual([2, 6, 'https://example.org/']);
  expect(l[3]!.maCharAttribs!.find((a) => a.nStart === 7)!.aItems).toMatchObject({ EE_CHAR_BKGCOLOR: '#ffff00', EE_CHAR_ESCAPEMENT: 33, EE_CHAR_ESCAPEMENT_PROP: 58 });
  expect(l[4]!.maCharAttribs![0]!.aItems.EE_FEATURE_FIELD).toMatchObject({ eKind: 'page' });
}

describe.each(FORMATS)('in %s files', (_sFormat, roundTrip) => {
  it('the text features of table cells and of shapes in groups', async () => {
    const sh = blank(), page = slide(sh);
    const t = new SdrTableObj(sh.GetDoc(), new Rectangle(2000, 1000, 13999, 6999), 2, 1);
    t.getTable().getCell(0, 0)!.SetOutlinerParaObject(opo(...rich()));
    // a cell's own paragraph and character items, without text of its own formatting
    t.getTable().getCell(1, 0)!.SetOutlinerParaObject(opo({ aText: 'cell', nDepth: -1 }));
    t.getTable().getCell(1, 0)!.SetCellItems({ EE_PARA_ULSPACE_LOWER: 200, EE_CHAR_BKGCOLOR: '#00ffff', EE_CHAR_UNDERLINE: 'dotted' });
    page.InsertObject(t);
    const a = shape(2000, 9000, 6000, 5000);
    a.SetOutlinerParaObject(opo(...rich()));
    page.InsertObject(new SdrObjGroup([a, shape(9000, 9000)]));
    const { doc, lost } = await roundTrip(sh);
    expect(lost).toEqual([]);
    const [t2, g2] = [...slide(doc)] as [SdrTableObj, SdrObjGroup];
    checkRich(t2.getTable().getCell(0, 0)!);
    checkRich([...g2.GetSubList()][0]!);
    const c = t2.getTable().getCell(1, 0)!, p = c.GetOutlinerParaObject()!.GetParagraphs()[0]!;
    const items = { ...c.GetItemSet(), ...p.maParaAttribs, ...p.maCharAttribs?.[0]?.aItems };
    expect(items).toMatchObject({ EE_CHAR_BKGCOLOR: '#00ffff', EE_CHAR_UNDERLINE: 'dotted' });
    expect(Math.abs(items.EE_PARA_ULSPACE_LOWER! - 200)).toBeLessThan(5);
  });

  it('the fills, dashes, shadows and rotation of shapes in groups', async () => {
    const sh = blank();
    const a = shape(2000, 9000), b = shape(6000, 9000, 3000, 1000);
    a.mpShape = { ...a.mpShape!, m_aGradient: { eStyle: 'linear', nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0, aColorStops: [{ fStopOffset: 0, aStopColor: '#ff0000' }, { fStopOffset: 1, aStopColor: '#0000ff' }] }, m_aFill: '#ff0000', m_nRotate: 30 };
    b.mpShape = { ...b.mpShape!, m_aLine: { color: '#112233', width: 60 }, m_nFillTransparence: 40, m_aShadow: DEFAULT_SHADOW };
    const g = new SdrObjGroup([a, b]), before = rect(g);
    slide(sh).InsertObject(g);
    const { doc } = await roundTrip(sh);
    const [a2, b2] = [...([...slide(doc)][0] as SdrObjGroup).GetSubList()] as [SdrObject, SdrObject];
    expect(a2.GetRotateAngle()).toBeCloseTo(30, 1);
    expect(a2.mpShape!.m_aGradient!.aColorStops.map((s) => s.aStopColor.toLowerCase())).toEqual(['#ff0000', '#0000ff']);
    expect(b2.mpShape).toMatchObject({ m_nFillTransparence: 40, m_aLine: { color: '#112233' } });
    expect(b2.mpShape!.m_aShadow).toBeDefined();
    rect([...slide(doc)][0]!).forEach((v, i) => expect(Math.abs(v - before[i]!)).toBeLessThanOrEqual(3));
  });

  it('a table, a group and a chart on a notes page', async () => {
    const sh = blank(), n = sh.GetDoc().GetSdPage(0, PageKind.Notes)!;
    const t = new SdrTableObj(sh.GetDoc(), new Rectangle(1000, 1000, 6999, 2999), 2, 1);
    t.getTable().getCell(0, 0)!.SetOutlinerParaObject(opo({ aText: 'On the notes', nDepth: -1 }));
    for (const o of [t, new SdrObjGroup([shape(1000, 4000), shape(4000, 4000)]), chart(1000, 6000), shape(12000, 1000)]) n.InsertObject(o);
    const { doc, lost } = await roundTrip(sh);
    expect(lost).toEqual([]);
    const p = doc.GetDoc().GetSdPage(0, PageKind.Notes)!, l = [...p].filter((o) => !p.IsPresObj(o));
    expect(l.map((o) => (o instanceof SdrTableObj ? o.getTable().getCell(0, 0)!.GetOutlinerParaObject()!.GetText() : o.IsGroupObject() ? 'group' : o.mpChart ? 'chart' : 'shape'))).toEqual(['On the notes', 'group', 'chart', 'shape']);
  });

  it('a table, a group and a chart on a slide master', async () => {
    const sh = blank(), m = master(sh);
    const t = new SdrTableObj(sh.GetDoc(), new Rectangle(1000, 1000, 6999, 2999), 2, 1);
    t.setTableStyle(sh.GetDoc().GetTableDesignFamily().getByName('default'));
    t.getTable().getCell(0, 0)!.SetOutlinerParaObject(opo({ aText: 'On the master', nDepth: -1 }));
    for (const o of [t, new SdrObjGroup([shape(1000, 4000), shape(4000, 4000)]), chart(10000, 1000)]) m.InsertObject(o);
    const { doc, lost } = await roundTrip(sh);
    expect(lost).toEqual([]);
    const l = [...master(doc)];
    const t2 = l.find((o): o is SdrTableObj => o instanceof SdrTableObj)!;
    expect(t2.getTable().getCell(0, 0)!.GetOutlinerParaObject()!.GetText()).toBe('On the master');
    expect(l.some((o) => o.GetSubList()?.GetObjCount() === 2)).toBe(true);
    expect(l.filter((o) => o.mpChart)).toHaveLength(1);
    expect(slide(doc).GetVisibleMasterObjects().filter((o) => o.mpChart || o.IsGroupObject() || o instanceof SdrTableObj)).toHaveLength(3);
    expect([...slide(doc)]).toHaveLength(0);
  });
});

describe('editing groups', () => {
  const setup = (...objs: SdrObject[]) => {
    const sh = blank(), doc = sh.GetDoc(), page = () => slide(sh);
    for (const o of objs) page().InsertObject(o);
    const v = new SdrEditView(doc, page);
    const mark = (...l: number[]) => { v.UnmarkAll(); for (const n of l) v.MarkObj(page().GetObj(n)!, false, true); };
    return { sh, doc, page, v, mark };
  };

  it('turns a group about a point, and back with undo', () => {
    const { sh, page, v, mark } = setup(new SdrObjGroup([shape(1000, 1000), shape(5000, 1000, 1000, 1000, 'ellipse')]));
    mark(0);
    expect([IsRotateAllowed(v), IsShearAllowed(v)]).toEqual([true, true]);
    const c = v.GetMarkedObjRect()!.Center();
    RotateMarkedObj(v, c, 90);
    const [a, b] = [...page().GetObj(0)!.GetSubList()!];
    expect([a!.GetRotateAngle(), b!.GetRotateAngle()]).toEqual([90, 90]);
    // what was on the left is on top
    expect(a!.GetSnapRect().Bottom()).toBeLessThan(b!.GetSnapRect().Top());
    const r = page().GetObj(0)!.GetSnapRect().Center();
    expect(Math.abs(r.X() - c.X()) + Math.abs(r.Y() - c.Y())).toBeLessThanOrEqual(4);
    sh.GetUndoManager().Undo();
    expect(rect(page().GetObj(0)!)).toEqual([1000, 1000, 5999, 1999]);
  });

  it('slants a group like its shapes', () => {
    const { page, v, mark } = setup(new SdrObjGroup([shape(1000, 1000), shape(5000, 1000)]));
    mark(0);
    ShearMarkedObj(v, v.GetMarkedObjRect()!.Center(), 20, false);
    expect([...page().GetObj(0)!.GetSubList()!].map((o) => Math.round(o.GetShearAngle()))).toEqual([20, 20]);
  });

  it('mirrors a group, and does not turn one with a table or a chart', () => {
    const t = new SdrTableObj(null, new Rectangle(1000, 5000, 4000, 6000), 1, 1);
    const { page, v, mark } = setup(new SdrObjGroup([shape(1000, 1000), shape(5000, 1000, 1000, 1000)]), new SdrObjGroup([t, shape(6000, 5000)]), chart(10000, 1000));
    mark(0);
    expect(v.IsMirrorAllowed()).toBe(true);
    v.MirrorMarkedObj(true);
    const l = [...page().GetObj(0)!.GetSubList()!];
    expect(l.map((o) => [...rect(o).filter((_n, i) => i % 2 === 0), !!o.mpShape!.m_bFlipH])).toEqual([[4000, 5999, true], [1000, 1999, true]]);
    for (const n of [1, 2]) { mark(n); expect([IsRotateAllowed(v), v.IsMirrorAllowed()]).toEqual([false, false]); }
  });

  it('aligns and distributes groups, tables and charts', () => {
    const t = new SdrTableObj(null, new Rectangle(9000, 5000, 11999, 6999), 1, 1);
    const { page, v, mark } = setup(new SdrObjGroup([shape(1000, 1000), shape(4000, 1500)]), t, chart(20000, 9000));
    const h = t.GetSnapRect().GetHeight();
    mark(0, 1, 2);
    AlignMarkedObjects(v, 'None', 'Top', new Rectangle(0, 0, 28000, 21000));
    expect([0, 1, 2].map((n) => rect(page().GetObj(n)!)[1])).toEqual([1000, 1000, 1000]);
    expect(page().GetObj(1)!.GetSnapRect().GetHeight()).toBe(h);
    expect([...page().GetObj(0)!.GetSubList()!].map((o) => rect(o)[1])).toEqual([1000, 1500]);
    mark(0, 1, 2);
    DistributeMarkedObjects(v, 'Left');
    expect([0, 1, 2].map((n) => rect(page().GetObj(n)!)[0])).toEqual([1000, 10500, 20000]);
  });
});

it('a shape is written with a fixed height and wrapping text, or LibreOffice shrinks it to its text', async () => {
  const sh = blank(), a = shape(1000, 1000);
  a.SetOutlinerParaObject(opo({ aText: 'x', nDepth: -1 }));
  slide(sh).InsertObject(a);
  const sXml = new TextDecoder().decode((await readZip(await ExportODP(sh))).get('content.xml'));
  expect(sXml).toMatch(/<style:graphic-properties [^>]*fo:wrap-option="wrap"[^>]*draw:auto-grow-height="false"/);
});

it('searches the cells of tables and the shapes of groups', () => {
  const sh = blank(), page = slide(sh);
  const t = new SdrTableObj(sh.GetDoc(), new Rectangle(1000, 1000, 6999, 2999), 2, 2);
  t.getTable().getCell(1, 1)!.SetOutlinerParaObject(opo({ aText: 'an apple', nDepth: -1 }));
  page.InsertObject(t);
  const a = shape(1000, 5000);
  a.SetOutlinerParaObject(opo({ aText: 'apple pie', nDepth: -1 }));
  page.InsertObject(new SdrObjGroup([shape(5000, 5000), new SdrObjGroup([a, shape(1000, 7000)])]));
  expect(CreateDocumentIterator(sh.GetDoc()).filter((p) => p.ePageKind === PageKind.Standard).map((p) => [p.nObj, p.aPath, p.aCell])).toEqual([[0, undefined, { mnCol: 1, mnRow: 1 }], [1, [1, 0], undefined]]);
  const text = (p: { pObj: SdrObject }) => p.pObj.GetOutlinerParaObject()?.GetParagraphs().map((x) => x.aText) ?? [];
  const first = SearchOnce(sh.GetDoc(), { aSearchString: 'apple' }, { ePageKind: PageKind.Standard, nPageIndex: 0 }, text)!;
  expect(first.aPosition.aCell).toEqual({ mnCol: 1, mnRow: 1 });
  const second = SearchOnce(sh.GetDoc(), { aSearchString: 'apple' }, { ...first.aPosition, aSelection: first.aSelection }, text)!;
  expect([second.aPosition.aPath, second.bWrapped]).toEqual([[1, 0], false]);
  const third = SearchOnce(sh.GetDoc(), { aSearchString: 'apple' }, { ...second.aPosition, aSelection: second.aSelection }, text)!;
  expect([third.aPosition.aCell, third.bWrapped]).toEqual([{ mnCol: 1, mnRow: 1 }, true]);
});

it('a table on a slide pasted into another presentation belongs to it', () => {
  const sh = blank(), other = blank();
  slide(sh).InsertObject(new SdrObjGroup([new SdrTableObj(sh.GetDoc(), new Rectangle(1000, 1000, 6999, 2999), 1, 1)]));
  const o = { nVersion: 0, GetTextHeight: () => 4000, GetTextWidth: () => 100 };
  other.GetDoc().SetCellOutliner(o);
  PasteTransferable(other.GetDoc(), CreateSlideTransferable(sh.GetDoc(), [0])!, 1);
  const t = [...[...slide(other, 1)][0]!.GetSubList()!][0] as SdrTableObj;
  expect(t.getOutliner()).toBe(o);
  expect(t.GetSnapRect().GetHeight()).toBeGreaterThan(4000);
});

describe('PowerPoint groups', () => {
  const read = (sGroup: string, sChild: string) => {
    const e = childElements(parseXml(`<p:x xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:grpSp><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="720000" cy="360000"/><a:chOff x="0" y="0"/><a:chExt cx="720000" cy="360000"/></a:xfrm>${sGroup}</p:grpSpPr><p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="360000" cy="360000"/></a:xfrm><a:prstGeom prst="rect"/>${sChild}</p:spPr></p:sp></p:grpSp></p:x>`).children[0] as XmlElement)[0]!;
    const cx: ShapeImportContext = { theme: {}, bytes: () => undefined, rels: new Map(), lost: new Set(), bObjectAttributes: true, groupChild: (c) => ImportShape(cx, c) };
    return { o: [...ImportShape(cx, e)!.GetSubList()!][0]!, lost: [...cx.lost] };
  };
  it('give their fill to the shapes that ask for it, and report what is left out', () => {
    const solid = '<a:solidFill><a:srgbClr val="123456"/></a:solidFill>';
    expect(read(solid, '<a:grpFill/>').o.mpShape!.m_aFill!.toLowerCase()).toBe('#123456');
    expect(read('', '<a:grpFill/>').o.mpShape!.m_aFill).toBeNull();
    expect(read(solid, '<a:solidFill><a:srgbClr val="ff0000"/></a:solidFill>')).toMatchObject({ o: { mpShape: { m_aFill: '#ff0000' } }, lost: [] });
    const g = read('<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="ff0000"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000ff"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill><a:effectLst><a:glow rad="1"/></a:effectLst>', '<a:grpFill/>');
    expect(g.o.mpShape!.m_aGradient).toBeDefined();
    expect(g.lost).toEqual(['Effects of groups', 'Fills of whole groups (shown in each shape)']);
  });
});
