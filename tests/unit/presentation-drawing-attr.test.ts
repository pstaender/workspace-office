import { describe, expect, test } from 'vitest';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { readZip, writeZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { SdrObject, SdrObjKind, type SdrGraphic } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Point, Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import type { SdrShape } from '../../src/lo/sw/inc/frmfmt.ts';
import { STANDARD_DASHES, STANDARD_GRADIENTS, STANDARD_HATCHES } from '../../src/lo/svx/source/xoutdev/xtabpalettes.ts';
import { createHistorical8x8FromArray } from '../../src/lo/vcl/source/bitmap/BitmapTools.ts';
import { DetectGraphic } from '../../src/lo/vcl/source/filter/GraphicFormatDetector.ts';
import { NbcRotate, NbcShear } from '../../src/lo/svx/source/svdraw/svdtrans.ts';
import { TurnedDragRect } from '../../src/lo/svx/source/svdraw/svddrgmt.ts';
import { rectAttr } from '../../src/presentation/render.ts';
import { ImportLineStyle, WriteOutline } from '../../src/lo/oox/source/drawingml/lineproperties.ts';
import { SfxStyleFamily } from '../../src/lo/sd/source/core/stlpool.ts';
import { ImportShapeProperties } from '../../src/lo/oox/source/drawingml/shapepropertiescontext.ts';
import type { BGradient } from '../../src/lo/basegfx/source/tools/gradienttools.ts';
import { PaintShape } from '../../src/lo/svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';
import { parseXml, type XmlElement } from '../../src/lo/xmloff/source/core/xmlparse.ts';

const slide = (sh: DrawDocShell, n = 0) => sh.GetDoc().GetSdPage(n, PageKind.Standard)!;
const png = (): SdrGraphic => ({ maData: createHistorical8x8FromArray(Array.from({ length: 64 }, (_, i) => i % 2), '#ff0000', '#ffffff'), maMimeType: 'image/png' });

function withObjects(...aShapes: SdrObject[]): DrawDocShell {
  const sh = new DrawDocShell();
  slide(sh).SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE_CONTENT, true);
  for (const o of aShapes) slide(sh).InsertObject(o);
  return sh;
}
function shape(attrs: Partial<SdrShape>): SdrObject {
  const o = new SdrObject(attrs.m_sType === 'line' ? SdrObjKind.Line : SdrObjKind.CustomShape, new Rectangle(1000, 1000, 5999, 2999));
  o.mpShape = { m_sType: 'rectangle', m_aFill: '#112233', m_aLine: { color: '#445566', width: 57 }, ...attrs };
  return o;
}
type Filter = [string, (sh: DrawDocShell) => Promise<{ doc: DrawDocShell; lost: string[] }>];
const FILTERS: Filter[] = [
  ['ODP', async (sh: DrawDocShell) => ImportODP(await ExportODP(sh))],
  ['PPTX', async (sh: DrawDocShell) => ImportPPTX(await ExportPPTX(sh))],
];
const drawn = (sh: DrawDocShell) => [...slide(sh)].filter((o) => slide(sh).GetPresObjKind(o) === PresObjKind.NONE);
async function shapeOf(sh: DrawDocShell, f: Filter): Promise<SdrShape> {
  const { doc, lost } = await f[1](sh);
  expect(lost).toEqual([]);
  return drawn(doc)[0]!.mpShape!;
}

describe.each(FILTERS)('drawing attributes in %s files', (...f) => {
  test('dash, cap, joint and transparence of a line', async () => {
    const s = await shapeOf(withObjects(shape({ m_aLineDash: STANDARD_DASHES.find((d) => d.sName === 'Dash')!, m_nLineTransparence: 30, m_eLineJoint: 'miter', m_eLineCap: 'square' })), f);
    expect(s).toMatchObject({ m_nLineTransparence: 30, m_eLineJoint: 'miter', m_eLineCap: 'square' });
    const { sName: _n, ...d } = STANDARD_DASHES.find((q) => q.sName === 'Dash')!;
    expect(s.m_aLineDash!.nDots + s.m_aLineDash!.nDashes).toBe(d.nDots + d.nDashes);
    expect(s.m_aLine!.width).toBeGreaterThan(55);
  });
  test('fill transparence, a gradient with a transparence gradient', async () => {
    expect(await shapeOf(withObjects(shape({ m_nFillTransparence: 40 })), f)).toMatchObject({ m_aFill: '#112233', m_nFillTransparence: 40 });
    const g = { ...STANDARD_GRADIENTS[0]!.aGradient, eStyle: 'linear' as const, aColorStops: [{ fStopOffset: 0, aStopColor: '#ff0000' }, { fStopOffset: 1, aStopColor: '#0000ff' }], nAngle: 900, nBorder: 0, nIntensStart: 100, nIntensEnd: 100 };
    const t = { ...g, aColorStops: [{ fStopOffset: 0, aStopColor: '#000000' }, { fStopOffset: 1, aStopColor: '#ffffff' }] };
    const s = await shapeOf(withObjects(shape({ m_aFill: '#ff0000', m_aGradient: g, m_aFillTransparenceGradient: t })), f);
    expect(s.m_aGradient!.aColorStops).toEqual(g.aColorStops);
    expect(s.m_aGradient!.nAngle).toBe(900);
    expect(s.m_aFillTransparenceGradient!.aColorStops).toEqual(t.aColorStops);
  });
  test('a hatch over a colour, a bitmap fill, tiled and placed', async () => {
    const h = { ...STANDARD_HATCHES[0]!, eStyle: 'single' as const, nAngle: 450, nDistance: 100 };
    const s = await shapeOf(withObjects(shape({ m_aHatch: h, m_bFillBackground: true })), f);
    expect(s.m_aHatch).toMatchObject({ eStyle: 'single', aColor: h.aColor, nDistance: 100, nAngle: 450 });
    expect(s).toMatchObject({ m_aFill: '#112233', m_bFillBackground: true });
    const g = png();
    const t = await shapeOf(withObjects(shape({ m_aFillBitmap: { aGraphic: g, eMode: 'tile', nSizeX: 500, nSizeY: 400, ePos: 'LT', nPosOffsetX: 25 } })), f);
    expect(t.m_aFillBitmap).toMatchObject({ eMode: 'tile', nSizeX: 500, nSizeY: 400, ePos: 'LT', nPosOffsetX: 25 });
    expect([...t.m_aFillBitmap!.aGraphic.maData]).toEqual([...g.maData]);
    const n = await shapeOf(withObjects(shape({ m_aFillBitmap: { aGraphic: g, eMode: 'none', nSizeX: -50, nSizeY: -50, ePos: 'RB' } })), f);
    expect(n.m_aFillBitmap).toMatchObject({ eMode: 'none', nSizeX: -50, nSizeY: -50, ePos: 'RB' });
  });
  test('a shadow with blur', async () => {
    const s = await shapeOf(withObjects(shape({ m_aShadow: { aColor: '#808080', nXDist: 200, nYDist: 200, nTransparence: 25, nBlur: 150 } })), f);
    expect(s.m_aShadow).toMatchObject({ aColor: '#808080', nTransparence: 25, nBlur: 150 });
    expect(Math.abs(s.m_aShadow!.nXDist - 200)).toBeLessThanOrEqual(1);
  });
  test('rotated text boxes and pictures with frame, crop, transparence and mirroring', async () => {
    const t = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 1000, 5999, 2999));
    t.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'Box', nDepth: -1 }], OutlinerMode.TextObject));
    t.SetMergedItemSet({ SDRATTR_ROTATEANGLE: 30, SDRATTR_TEXT_AUTOGROWHEIGHT: false, XATTR_RECT: { m_sType: 'rectangle', m_aFill: '#ffcc00', m_aLine: null } });
    const p = new SdrObject(SdrObjKind.Graphic, new Rectangle(7000, 1000, 9999, 3999));
    p.mpGraphic = png();
    p.SetMergedItemSet({ SDRATTR_ROTATEANGLE: 315, SDRATTR_GRAFCROP: { nLeft: 53, nTop: 0, nRight: 26, nBottom: 0 }, SDRATTR_GRAFTRANSPARENCE: 20, SDRATTR_GRAFMIRROR: { bHori: true, bVert: false }, XATTR_RECT: { m_sType: 'rectangle', m_aFill: null, m_aLine: { color: '#00ff00', width: 57 } } });
    const { doc, lost } = await f[1](withObjects(t, p));
    expect(lost).toEqual([]);
    const [a, b] = drawn(doc) as [SdrObject, SdrObject];
    expect(a.GetRotateAngle()).toBeCloseTo(30, 1);
    expect(Math.abs(a.GetLogicRect().Left() - 1000)).toBeLessThanOrEqual(2);
    expect(a.GetMergedItemSet().XATTR_RECT).toMatchObject({ m_aFill: '#ffcc00', m_aLine: null });
    expect(b.GetRotateAngle()).toBeCloseTo(315, 1);
    const it = b.GetMergedItemSet();
    expect(it).toMatchObject({ SDRATTR_GRAFTRANSPARENCE: 20, SDRATTR_GRAFMIRROR: { bHori: true } });
    expect(Math.abs(it.SDRATTR_GRAFCROP!.nLeft - 53)).toBeLessThanOrEqual(1);
    expect(it.XATTR_RECT!.m_aLine!.color).toBe('#00ff00');
  });
  test('fills and lines of placeholders and of their style', async () => {
    const sh = withObjects(), p = slide(sh), aTitle = p.GetPresObj(PresObjKind.Title)!;
    const aStyle: SdrShape = { m_sType: 'rectangle', m_aFill: '#003366', m_aLine: null };
    sh.GetDoc().GetStyleSheetPool().Find(p.GetPresObj(PresObjKind.Outline)!.GetStyleSheetName()!, SfxStyleFamily.Page)!.PutItems({ XATTR_RECT: aStyle });
    aTitle.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'White', nDepth: -1 }], OutlinerMode.TitleObject));
    aTitle.SetEmptyPresObj(false);
    aTitle.SetMergedItemSet({ XATTR_RECT: { m_sType: 'rectangle', m_aFill: '#990000', m_aLine: { color: '#000000', width: 57 } }, SDRATTR_ROTATEANGLE: 10 });
    const { doc, lost } = await f[1](sh);
    expect(lost).toEqual([]);
    const o = slide(doc).GetPresObj(PresObjKind.Title)!;
    expect(rectAttr(doc.GetDoc(), slide(doc), o)).toMatchObject({ m_aFill: '#990000', m_aLine: { color: '#000000' } });
    expect(o.GetRotateAngle()).toBeCloseTo(10, 1);
    expect(rectAttr(doc.GetDoc(), slide(doc), slide(doc).GetPresObj(PresObjKind.Outline)!)).toMatchObject({ m_aFill: '#003366' });
    expect(slide(doc).GetPresObj(PresObjKind.Outline)!.GetMergedItemSet().XATTR_RECT).toBeUndefined();
  });
});

describe('ODF only', () => {
  test('a slanted and rotated shape keeps both; PPTX keeps its outline', async () => {
    const sh = withObjects(shape({ m_nShear: 20, m_nRotate: 30 }));
    const o = drawn((await ImportODP(await ExportODP(sh))).doc)[0]!;
    expect(o.GetShearAngle()).toBeCloseTo(20, 1);
    expect(o.GetRotateAngle()).toBeCloseTo(30, 1);
    expect(Math.abs(o.GetLogicRect().Left() - 1000)).toBeLessThanOrEqual(2);
    const x = new TextDecoder().decode((await readZip(await ExportPPTX(sh))).get('ppt/slides/slide1.xml')!);
    expect(x).toContain('<a:custGeom>');
  });
});

describe('DrawingML', () => {
  test('preset dashes and round caps come back as they were', () => {
    for (const s of ['dot', 'dash', 'dashDot', 'lgDash', 'lgDashDot', 'lgDashDotDot', 'sysDot', 'sysDash', 'sysDashDot', 'sysDashDotDot']) for (const cap of ['', ' cap="rnd"', ' cap="sq"']) {
      const el = parseXml(`<a:ln xmlns:a="x"${cap}><a:prstDash val="${s}"/></a:ln>`).children[0]! as never;
      const root = ((el as { name: string }).name === 'a:ln' ? el : parseXml(`<a:ln xmlns:a="x"${cap}><a:prstDash val="${s}"/></a:ln>`)) as Parameters<typeof ImportLineStyle>[0];
      const xml = WriteOutline({ m_aLine: { color: '#000000', width: 20 }, ...ImportLineStyle(root, 20) });
      expect(xml).toContain(`<a:prstDash val="${s}"/>`);
      if (cap) expect(xml).toContain(cap);
    }
  });
  test('the theme\'s fills and lines of a shape\'s style, a picture cut to a shape', async () => {
    const sh = withObjects(shape({}));
    const files = await readZip(await ExportPPTX(sh));
    const name = 'ppt/slides/slide1.xml';
    const x = new TextDecoder().decode(files.get(name)!).replace(/<a:solidFill><a:srgbClr val="112233"\/><\/a:solidFill><a:ln .*?<\/a:ln><\/p:spPr>/, '</p:spPr><p:style><a:lnRef idx="1"><a:srgbClr val="00FF00"/></a:lnRef><a:fillRef idx="1"><a:srgbClr val="ABCDEF"/></a:fillRef><a:effectRef idx="0"><a:srgbClr val="000000"/></a:effectRef><a:fontRef idx="minor"/></p:style>');
    const { doc } = await ImportPPTX(await writeZip([...files].map(([n, d]) => ({ name: n, data: n === name ? new TextEncoder().encode(x) : d }))));
    const s = drawn(doc)[0]!.mpShape!;
    expect(s.m_aFill).toBe('#abcdef');
    expect(s.m_aLine!.color).toBe('#00ff00');
  });
});

describe('geometry', () => {
  test('pattern bitmaps are PNG files of 8 by 8 pixels', () => {
    expect(DetectGraphic(png().maData)).toMatchObject({ mnPixWidth: 8, mnPixHeight: 8 });
  });
  test('rotating about a point, there and back; slanting', () => {
    const o = shape({});
    NbcRotate(o, new Point(0, 0), 90);
    expect(o.GetRotateAngle()).toBe(90);
    expect(o.GetSnapRect().Left()).toBeCloseTo(-3000, -1);
    NbcRotate(o, new Point(0, 0), -90);
    expect(o.GetRotateAngle()).toBe(0);
    expect(Math.abs(o.GetLogicRect().Left() - 1000)).toBeLessThanOrEqual(2);
    NbcShear(o, new Point(0, 3000), 20, false);
    expect(o.GetShearAngle()).toBeCloseTo(20, 1);
    // the bottom stays, the top moves to the right
    expect(o.GetLogicRect().Center().X()).toBeCloseTo(3500 + Math.tan(Math.PI / 9) * 1000, -1);
  });
  test('a line turns by its points', () => {
    const o = shape({ m_sType: 'line' });
    NbcRotate(o, o.GetLogicRect().Center(), 180);
    expect(o.mpShape).toMatchObject({ m_bFlipH: true, m_bFlipV: true });
    expect(o.GetRotateAngle()).toBe(0);
  });
  test('resizing a turned object keeps the opposite corner', () => {
    const o = shape({ m_nRotate: 90 }), before = o.GetSnapRect();
    // unturned, the right side goes 1000 further: shown, the bottom does
    o.SetLogicRect(TurnedDragRect(o, new Rectangle(1000, 1000, 6999, 2999)));
    const after = o.GetSnapRect();
    expect(Math.abs(after.Top() - before.Top())).toBeLessThanOrEqual(1);
    expect(Math.abs(after.Bottom() - before.Bottom() - 1000)).toBeLessThanOrEqual(2);
    expect(Math.abs(after.Left() - before.Left())).toBeLessThanOrEqual(1);
  });
});

describe('fills of turned shapes', () => {
  const g: BGradient = { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#ff0000' }, { fStopOffset: 1, aStopColor: '#0000ff' }], nAngle: 300, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 };

  test('do not turn: PPTX files say so, and a gradient turning with its shape gets the turned angle', async () => {
    for (const flips of [{}, { m_bFlipH: true }, { m_bFlipV: true }, { m_bFlipH: true, m_bFlipV: true }]) {
      const sh = withObjects(shape({ m_aFill: '#ff0000', m_aGradient: g, m_nRotate: 40, ...flips }));
      expect((await shapeOf(sh, FILTERS[1]!)).m_aGradient!.nAngle).toBe(300);
      expect((await shapeOf(sh, FILTERS[0]!)).m_aGradient!.nAngle).toBe(300);
    }
    // FillProperties::pushToPropMap: the angle with the shape's rotation, unless rotWithShape is 0
    const fill = (at: string) => parseXml(`<p:spPr><a:xfrm rot="2400000"/><a:gradFill${at}><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill></p:spPr>`).children[0] as XmlElement;
    const read = (at: string, bUprightFill?: boolean) => ImportShapeProperties({ theme: {}, bytes: () => undefined, rels: new Map(), lost: new Set(), bUprightFill }, [fill(at)], undefined).m_aGradient!.nAngle;
    expect(read('', true)).toBe(3200);
    expect(read(' rotWithShape="0"', true)).toBe(0);
    // (Calc's turn with the shape)
    expect(read('')).toBe(0);
  });

  test('cover the bounds of the turned outline', () => {
    const pts: [number, number][] = [];
    let clipped = false;
    const ctx = new Proxy({}, { get: (_, k) => (k === 'clip' ? () => { clipped = true; } : k === 'moveTo' || k === 'lineTo' ? (x: number, y: number) => { if (clipped) pts.push([x, y]); } : k === 'globalAlpha' ? 1 : k === 'getTransform' ? undefined : () => undefined), set: () => true }) as unknown as CanvasRenderingContext2D;
    PaintShape(ctx, { m_sType: 'rectangle', m_aFill: '#ff0000', m_aLine: null, m_aGradient: { ...g, nAngle: 0 }, m_nRotate: 90 }, 0, 0, 1000, 400, { bUprightFill: true });
    // the first step is the whole area: 400 wide and 1000 high about the same centre
    const area = pts.slice(0, 4).map((p) => p.map(Math.round));
    expect(area).toEqual([[300, -300], [700, -300], [700, 700], [300, 700]]);
  });
});
