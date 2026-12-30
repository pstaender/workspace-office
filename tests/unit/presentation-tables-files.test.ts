// Tables and groups on slides in files: ODP and PPTX round trips, and upstream's documents.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportShape, type ShapeImportContext } from '../../src/lo/oox/source/drawingml/shape.ts';
import { childElements, parseXml, type XmlElement } from '../../src/lo/xmloff/source/core/xmlparse.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { SdrTableObj } from '../../src/lo/svx/source/table/svdotable.ts';
import { SdrObjGroup } from '../../src/lo/svx/source/svdraw/svdogrp.ts';
import { SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';

const D = 'upstream/core/sd/qa/unit/data/';
const text = (s: string) => new OutlinerParaObject(s.split('\n').map((aText) => ({ aText, nDepth: -1 })), OutlinerMode.TextObject);
const cell = (t: SdrTableObj, x: number, y: number) => t.getTable().getCell(x, y)!;
const slide = (sh: DrawDocShell, n = 0) => sh.GetDoc().GetSdPage(n, PageKind.Standard)!;
const table = (sh: DrawDocShell, n = 0): SdrTableObj => [...slide(sh, n)].find((o): o is SdrTableObj => o instanceof SdrTableObj)!;
const map = (t: SdrTableObj) => t.getTable().getRows().map((r) => r.maCells.map((c) => (c.isMerged() ? '.' : `${c.getColumnSpan() * c.getRowSpan() > 1 ? `${c.getColumnSpan()}x${c.getRowSpan()} ` : ''}${c.GetOutlinerParaObject()?.GetText() || '-'}`)).join('|'));
const rect = (o: SdrObject) => { const r = o.GetSnapRect(); return [r.Left(), r.Top(), r.Right(), r.Bottom()]; };
const sizes = (t: SdrTableObj) => [t.getTable().getColumns().map((_c, i) => t.getTableLayouter().getColumnWidth(i)), t.getTable().getRows().map((_c, i) => t.getTableLayouter().getRowHeight(i))];

/** A slide with a table and a group in a group. */
export function sample(): DrawDocShell {
  const sh = new DrawDocShell(), doc = sh.GetDoc(), page = slide(sh);
  page.SetAutoLayout(AutoLayout.AUTOLAYOUT_NONE, true);
  const t = new SdrTableObj(doc, new Rectangle(2000, 3000, 13999, 6999), 3, 3);
  t.setTableStyle(doc.GetTableDesignFamily().getByName('blue-dark'));
  t.setTableStyleSettings({ ...t.getTableStyleSettings(), mbUseFirstColumn: true });
  page.InsertObject(t);
  t.DragEdge(false, 1, 1000);
  t.SetName('Figures');
  cell(t, 0, 0).SetOutlinerParaObject(text('Heading'));
  t.getTable().merge(0, 0, 2, 1);
  t.getTable().merge(2, 1, 1, 2);
  const b = { nWidth: 100, aColor: '#ff0000', eStyle: 'dashed' as const };
  cell(t, 1, 1).SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'bold text', nDepth: -1, maCharAttribs: [{ nStart: 0, nEnd: 4, aItems: { EE_CHAR_WEIGHT: true } }] }], OutlinerMode.TextObject));
  cell(t, 1, 1).SetCellItems({ XATTR_FILLCOLOR: '#ffff00', SDRATTR_TABLE_BORDER: { pLeft: b, pRight: null, pTop: b, pBottom: b }, SDRATTR_TEXT_VERTADJUST: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER, SDRATTR_TEXT_LEFTDIST: 500, EE_PARA_JUST: SvxAdjust.Center, EE_CHAR_FONTHEIGHT: 494 });
  cell(t, 0, 2).SetCellItems({ XATTR_FILLCOLOR: null, SDRATTR_TABLE_TEXT_ROTATION: 90 });
  const shape = (l: number, tp: number, sType: string) => { const o = new SdrObject(SdrObjKind.CustomShape, new Rectangle(l, tp, l + 1999, tp + 999)); o.mpShape = { m_sType: sType, m_aFill: '#00ff00', m_aLine: null }; o.SetMergedItemSet({ SDRATTR_TEXT_VERTADJUST: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER }); return o; };
  const inner = new SdrObjGroup([shape(2000, 9000, 'ellipse'), shape(5000, 9000, 'rectangle')]);
  const labelled = shape(2000, 11000, 'rectangle');
  labelled.SetOutlinerParaObject(text('In a group'));
  const outer = new SdrObjGroup([inner, labelled]);
  outer.SetName('Outer');
  page.InsertObject(outer);
  return sh;
}

function checkSample(back: DrawDocShell, tol = 3): void {
  const a = table(sample()), t = table(back);
  expect(map(t)).toEqual(['2x1 Heading|.|-', '-|bold text|1x2 -', '-|-|.']);
  rect(t).forEach((v, i) => expect(Math.abs(v - rect(a)[i]!)).toBeLessThanOrEqual(tol));
  sizes(t).flat().forEach((v, i) => expect(Math.abs(v - sizes(a).flat()[i]!)).toBeLessThanOrEqual(tol));
  expect(t.GetName()).toBe('Figures');
  const c = cell(t, 1, 1).GetItemSet();
  expect(c.XATTR_FILLCOLOR).toBe('#ffff00');
  expect(c.SDRATTR_TABLE_BORDER!.pLeft).toMatchObject({ aColor: '#ff0000', eStyle: 'dashed' });
  expect(Math.abs(c.SDRATTR_TABLE_BORDER!.pLeft!.nWidth - 100)).toBeLessThanOrEqual(1);
  expect(c.SDRATTR_TABLE_BORDER!.pRight).toBeNull();
  expect(c.SDRATTR_TEXT_VERTADJUST).toBe(SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER);
  expect(c.SDRATTR_TEXT_LEFTDIST).toBe(500);
  expect(cell(t, 1, 1).GetOutlinerParaObject()!.GetParagraph(0)!.maCharAttribs![0]).toMatchObject({ nStart: 0, nEnd: 4, aItems: { EE_CHAR_WEIGHT: true } });
  expect(cell(t, 0, 2).GetItemSet()).toMatchObject({ XATTR_FILLCOLOR: null, SDRATTR_TABLE_TEXT_ROTATION: 90 });
  expect(cell(t, 0, 0).GetItemSet().XATTR_FILLCOLOR).toBe('#5983b0');
  const g = [...slide(back)].find((o): o is SdrObjGroup => o instanceof SdrObjGroup)!;
  expect(g.GetName()).toBe('Outer');
  expect(rect(g)).toEqual([2000, 9000, 6999, 11999]);
  const [inner, labelled] = [...g.GetSubList()];
  expect([...(inner as SdrObjGroup).GetSubList()].map((o) => [/ellipse/.test(o.mpShape!.m_sType), ...rect(o)])).toEqual([[true, 2000, 9000, 3999, 9999], [false, 5000, 9000, 6999, 9999]]);
  expect(labelled!.GetOutlinerParaObject()!.GetText()).toBe('In a group');
}

describe('PPTX with tables and groups', () => {
  it('are written and read again', async () => {
    const { doc, lost } = await ImportPPTX(await ExportPPTX(sample()));
    expect(lost).toEqual([]);
    checkSample(doc);
    const t = table(doc);
    // the design is the cells' own formatting then
    expect(cell(t, 0, 0).GetItemSet()).toMatchObject({ EE_CHAR_WEIGHT: false });
    expect(cell(t, 0, 0).GetOutlinerParaObject()!.GetParagraph(0)!.maCharAttribs![0]!.aItems).toMatchObject({ EE_CHAR_COLOR: '#ffffff' });
    expect(cell(t, 1, 1).GetItemSet().EE_PARA_JUST ?? cell(t, 1, 1).GetOutlinerParaObject()!.GetParagraph(0)!.maParaAttribs?.EE_PARA_JUST).toBeDefined();
  });
  it('empty placeholders stay placeholders', async () => {
    const sh = new DrawDocShell(), page = slide(sh);
    page.SetAutoLayout(AutoLayout.AUTOLAYOUT_NONE, true);
    for (const e of [PresObjKind.Table, PresObjKind.Graphic, PresObjKind.Chart]) page.CreatePresObj(e, false, new Rectangle(2000, 3000, 13999, 6999));
    const { doc, lost } = await ImportPPTX(await ExportPPTX(sh));
    expect(lost).toEqual([]);
    for (const e of [PresObjKind.Table, PresObjKind.Graphic, PresObjKind.Chart]) expect(slide(doc).GetPresObj(e)?.IsEmptyPresObj()).toBe(true);
  });
  it('a group\'s coordinates, flip and rotation are its objects\'', () => {
    const x = (s: string) => parseXml(`<p:x xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${s}</p:x>`).children[0] as XmlElement;
    const sp = (rot = 0) => `<p:sp><p:spPr><a:xfrm rot="${rot}"><a:off x="360000" y="0"/><a:ext cx="360000" cy="180000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:sp>`;
    const group = (sAttrs: string, sChild = sp()) => {
      const e = childElements(x(`<p:grpSp><p:grpSpPr><a:xfrm${sAttrs}><a:off x="3600000" y="3600000"/><a:ext cx="1440000" cy="720000"/><a:chOff x="0" y="0"/><a:chExt cx="720000" cy="360000"/></a:xfrm></p:grpSpPr>${sChild}</p:grpSp>`))[0]!;
      const cx: ShapeImportContext = { theme: {}, bytes: () => undefined, rels: new Map(), lost: new Set(), groupChild: (c) => ImportShape(cx, c) };
      const o = [...ImportShape(cx, ln(e) === 'grpSp' ? e : x(''))!.GetSubList()!][0]!;
      const r = o.GetLogicRect();
      return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight(), o.mpShape!.m_nRotate ?? 0, !!o.mpShape!.m_bFlipH];
    };
    const ln = (e: XmlElement) => e.name.replace(/^.*:/, '');
    expect(group('')).toEqual([12000, 10000, 2000, 1000, 0, false]);
    expect(group(' flipH="1"')).toEqual([10000, 10000, 2000, 1000, 0, true]);
    expect(group(' flipH="1"', sp(1800000))).toEqual([10000, 10000, 2000, 1000, 330, true]);
    // turned by 90 degrees around the group's centre (12000, 11000)
    expect(group(' rot="5400000"')).toEqual([11500, 11500, 2000, 1000, 90, false]);
    // without a group hook the group is lost
    const lost = new Set<string>();
    expect(ImportShape({ theme: {}, bytes: () => undefined, rels: new Map(), lost }, x('<p:y/>').name ? { name: 'p:grpSp', attrs: new Map(), children: [] } : x(''))).toBeNull();
    expect([...lost]).toEqual(['Grouped shapes']);
  });
  it('PowerPoint\'s predefined table styles', async () => {
    const { doc, lost } = await ImportPPTX(new Uint8Array(readFileSync(`${D}pptx/predefined-table-style.pptx`)));
    expect(lost).toEqual([]);
    const fill = (d: DrawDocShell, x: number, y: number) => { const t = table(d); t.GetSnapRect(); return cell(t, x, y).GetItemSet().XATTR_FILLCOLOR; };
    // the values of upstream's testPredefinedTableStyle, testBnc887225 and testTdf62255
    expect([fill(doc, 0, 0), fill(doc, 0, 1), fill(doc, 0, 2)]).toEqual(['#000000', '#cccccc', '#e7e7e7']);
    const last = (await ImportPPTX(new Uint8Array(readFileSync(`${D}pptx/bnc887225.pptx`)))).doc;
    expect([[0, 0], [0, 1], [1, 1], [1, 2], [1, 4], [3, 2], [3, 4]].map(([x, y]) => fill(last, x!, y!))).toEqual(['#5b9bd5', '#5b9bd5', '#d1deef', '#e9eff7', '#5b9bd5', '#5b9bd5', '#5b9bd5']);
    expect(fill((await ImportPPTX(new Uint8Array(readFileSync(`${D}pptx/tdf62255.pptx`)))).doc, 0, 0)).toBeNull();
    // testTableBorderLineStyle
    const lines = (await ImportPPTX(new Uint8Array(readFileSync(`${D}pptx/tableBorderLineStyle.pptx`)))).doc;
    expect([...slide(lines)].map((o) => cell(o as SdrTableObj, 0, 0).GetItemSet().SDRATTR_TABLE_BORDER!.pTop?.eStyle)).toEqual(['dashed', 'dash-dot-dot', 'dash-dot', 'dotted', 'dashed', 'dotted', 'dashed', 'dash-dot', 'dash-dot', 'solid', undefined]);
    // testTableMergedCellsBorderLineStyle
    expect(cell(table((await ImportPPTX(new Uint8Array(readFileSync(`${D}pptx/tdf149865.pptx`)))).doc), 4, 1).GetItemSet().SDRATTR_TABLE_BORDER!.pRight).toEqual({ nWidth: 17, aColor: '#30ba78', eStyle: 'solid' });
  });
});

describe('ODP with tables and groups', () => {
  it('are written and read again', async () => {
    const { doc, lost } = await ImportODP(await ExportODP(sample()));
    expect(lost).toEqual([]);
    checkSample(doc);
    const t = table(doc);
    expect(t.getTableStyle()!.getName()).toBe('blue-dark');
    expect(t.getTableStyleSettings()).toEqual(table(sample()).getTableStyleSettings());
    // the design's items stay the design's
    expect(cell(t, 0, 0).GetObjectItemSet()).toEqual({});
    expect(cell(t, 1, 1).GetItemSet()).toMatchObject({ EE_PARA_JUST: SvxAdjust.Center, EE_CHAR_FONTHEIGHT: 494 });
  });
  it('a table in the place of a placeholder stays its presentation object', async () => {
    const sh = new DrawDocShell(), page = slide(sh);
    page.SetAutoLayout(AutoLayout.AUTOLAYOUT_NONE, true);
    page.CreatePresObj(PresObjKind.Table, false, new Rectangle(2000, 3000, 13999, 6999));
    expect(page.GetPresObj(PresObjKind.Table)!.IsEmptyPresObj()).toBe(true);
    const empty = await ImportODP(await ExportODP(sh));
    expect(slide(empty.doc).GetPresObj(PresObjKind.Table)!.IsEmptyPresObj()).toBe(true);
    page.RemoveObject(page.GetOrdNum(page.GetPresObj(PresObjKind.Table)!));
    const t = new SdrTableObj(sh.GetDoc(), new Rectangle(2000, 3000, 13999, 6999), 2, 2);
    page.InsertObject(t);
    page.InsertPresObj(t, PresObjKind.Table);
    const { doc } = await ImportODP(await ExportODP(sh));
    expect([...slide(doc)].length).toBe([...page].length);
    expect(slide(doc).GetPresObj(PresObjKind.Table)).toBeInstanceOf(SdrTableObj);
  });
  it('LibreOffice\'s documents', async () => {
    const span = await ImportODP(new Uint8Array(readFileSync(`${D}odp/cellspan.odp`)));
    expect(span.lost).toEqual([]);
    const t = table(span.doc);
    t.GetSnapRect();
    expect(map(t)).toMatchInlineSnapshot(`
      [
        "0,0|2x1 0,1
      0,2|.|0,3",
        "1x2 1,0
      2,0|1,1|1,2|1,3",
        ".|2,1|2,2|2,3",
      ]
    `);
    expect(t.getTableStyle()!.getName()).toBe('default');
    expect(cell(t, 0, 0).GetItemSet().XATTR_FILLCOLOR).toMatchInlineSnapshot(`"#b3b3b3"`);
    const fill = await ImportODP(new Uint8Array(readFileSync(`${D}odp/Table_with_Cell_Fill.odp`)));
    expect(table(fill.doc).getTable().getRows().flatMap((r) => r.maCells.map((c) => c.GetItemSet().XATTR_FILLCOLOR))).toMatchInlineSnapshot(`
      [
        "#66ffff",
        null,
        null,
        null,
      ]
    `);
    expect(fill.lost).toMatchInlineSnapshot(`
      [
        "Gradient, hatch and bitmap fills (shown in the fill colour)",
      ]
    `);
    const group = await ImportODP(new Uint8Array(readFileSync(`${D}odp/group_rotation.odp`)));
    expect(group.lost).not.toContain('Grouped shapes');
  });
});
