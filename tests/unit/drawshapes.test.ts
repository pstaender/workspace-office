// Drawing shapes: lines with line ends, polygons, curves, freehand lines and arcs.
import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { ExportDOCX } from '../../src/lo/sw/source/filter/ww8/docxexport.ts';
import { ImportDOCX } from '../../src/lo/sw/source/writerfilter/dmapper/DomainMapper.ts';
import { readZip, writeZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { SwRect } from '../../src/lo/sw/inc/swrect.ts';
import { Point } from '../../src/lo/tools/source/generic/gen.ts';
import { LineSlot, SetLineEnds } from '../../src/lo/svx/source/xoutdev/xtablend.ts';
import { createAreaGeometryForLineStartEnd } from '../../src/lo/basegfx/source/polygon/b2dlinegeometry.ts';
import { ShapePaths } from '../../src/lo/sw/source/core/view/paint.ts';
import type { SdrShape } from '../../src/lo/sw/inc/frmfmt.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
const shapes = (doc: SwDoc): SdrShape[] => doc.GetFlyFormats().map((f) => f.fmt!.m_pShape!).filter(Boolean);
const text = async (bytes: Uint8Array, part: string) => new TextDecoder().decode((await readZip(bytes)).get(part));

describe('line ends', () => {
  it('the line tools give their ends (ConstructHelper::SetLineEnds)', () => {
    expect(SetLineEnds(LineSlot.SID_LINE_ARROW_END)).toMatchObject({ m_aLineEnd: { sName: 'Arrow', nWidth: 200 } });
    expect(SetLineEnds(LineSlot.SID_LINE_ARROW_END).m_aLineStart).toBeUndefined();
    const ac = SetLineEnds(LineSlot.SID_LINE_ARROW_CIRCLE);
    expect([ac.m_aLineStart?.sName, ac.m_aLineEnd?.sName]).toEqual(['Arrow', 'Circle']);
    const sa = SetLineEnds(LineSlot.SID_LINE_SQUARE_ARROW);
    expect([sa.m_aLineStart?.sName, sa.m_aLineEnd?.sName]).toEqual(['Square', 'Arrow']);
  });

  it('an arrow has its tip on the end and covers 1.5 times its width of the line', () => {
    const arrow = SetLineEnds(LineSlot.SID_LINE_ARROW_END).m_aLineEnd!;
    const r = createAreaGeometryForLineStartEnd([[0, 0], [1000, 0]], arrow.aPolyPolygon, false, arrow.nWidth, 1000, 0);
    expect(r.fConsumedLength).toBeCloseTo(300);
    const [tip, b1, b2] = r.aRetval[0]!;
    expect(tip![0]).toBeCloseTo(1000); expect(tip![1]).toBeCloseTo(0);
    expect(b1![0]).toBeCloseTo(700); expect(Math.abs(b1![1])).toBeCloseTo(100);
    expect(b2![0]).toBeCloseTo(700); expect(b1![1] + b2![1]).toBeCloseTo(0);
  });

  it('a line keeps the direction it was drawn in and its ends through ODT and DOCX', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Lines');
    // Drawn from the bottom right to the top left.
    sh.InsertLine(new Point(4000, 3000), new Point(2000, 2000), SetLineEnds(LineSlot.SID_LINE_ARROW_CIRCLE));
    const s = shapes(sh.m_pDoc)[0]!;
    expect(s).toMatchObject({ m_sType: 'line', m_bFlipH: true, m_bFlipV: true, m_aFill: null, m_aLineStart: { sName: 'Arrow' }, m_aLineEnd: { sName: 'Circle' } });
    expect(sh.GetFlyFrameFormat()).toMatchObject({ m_nWidth: 2000, m_nHeight: 1000 });

    const odt = await ExportODT(sh.m_pDoc);
    const styles = await text(odt, 'styles.xml');
    expect(styles).toMatch(/<draw:marker draw:name="Arrow" svg:viewBox="0 0 20 30" svg:d="M10 0L0 30L20 30Z"\/>/);
    expect(styles).toContain('<draw:marker draw:name="Circle"');
    expect(await text(odt, 'content.xml')).toContain('draw:marker-start="Arrow" draw:marker-start-width="0.3528cm" draw:marker-end="Circle"');
    const o = shapes((await ImportODT(odt)).doc)[0]!;
    expect(o).toMatchObject({ m_bFlipH: true, m_bFlipV: true, m_aLineStart: { sName: 'Arrow', nWidth: 200 }, m_aLineEnd: { sName: 'Circle' } });
    expect(o.m_aLineStart!.aPolyPolygon[0]!.pts.map((p) => [p.x, p.y])).toEqual([[10, 0], [0, 30], [20, 30]]);

    const docx = await ExportDOCX(sh.m_pDoc);
    expect(await text(docx, 'word/document.xml')).toContain('<a:headEnd type="triangle" w="med" len="med"/><a:tailEnd type="oval" w="med" len="med"/>');
    const d = shapes((await ImportDOCX(docx)).doc)[0]!;
    expect(d).toMatchObject({ m_aLineStart: { sName: 'msArrowEnd 5' }, m_aLineEnd: { sName: 'msArrowOvalEnd 5', bCenter: true } });
    // And back again: the msArrow names keep their type.
    expect(await text(await ExportDOCX((await ImportDOCX(docx)).doc), 'word/document.xml')).toContain('<a:headEnd type="triangle" w="med" len="med"/><a:tailEnd type="oval" w="med" len="med"/>');
  });
});

describe('polygons, curves and freehand lines', () => {
  it('a polygon is filled and closed, a polyline open and unfilled; both keep their points', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Polygons');
    sh.InsertPolyShape([[1000, 1000], [3000, 1000], [2000, 2500]], true, false);
    sh.InsertPolyShape([[1000, 4000], [2000, 5000], [3000, 4000], [4000, 5000]], false, false, SetLineEnds(LineSlot.SID_LINE_ARROW_END));
    const [tri, zig] = shapes(sh.m_pDoc);
    expect(tri).toMatchObject({ m_sType: 'non-primitive', m_aFill: '#729fcf' });
    expect(zig).toMatchObject({ m_aFill: null, m_aLineEnd: { sName: 'Arrow' } });
    const outline = (s: SdrShape, w: number, h: number) => ShapePaths(s, w, h).filter((o) => o.stroke).flatMap((o) => o.polys.map((p) => ({ closed: p.closed, pts: p.pts.map((q) => [Math.round(q.x), Math.round(q.y)]) })));
    expect(outline(tri!, 2000, 1500)).toEqual([{ closed: true, pts: [[0, 0], [2000, 0], [1000, 1500]] }]);
    expect(outline(zig!, 3000, 1000)).toEqual([{ closed: false, pts: [[0, 0], [1000, 1000], [2000, 0], [3000, 1000]] }]);
    for (const back of [(await ImportODT(await ExportODT(sh.m_pDoc))).doc, (await ImportDOCX(await ExportDOCX(sh.m_pDoc))).doc]) {
      const [t2, z2] = shapes(back);
      expect(outline(t2!, 2000, 1500)).toEqual(outline(tri!, 2000, 1500));
      expect(outline(z2!, 3000, 1000)).toEqual(outline(zig!, 3000, 1000));
      expect(z2!.m_aFill).toBeNull();
      expect(z2!.m_aLineEnd).toBeDefined();
    }
  });

  it('a curve passes smoothly through its points', () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Curve');
    sh.InsertPolyShape([[0, 1000], [1000, 0], [2000, 1000]], false, true);
    const s = shapes(sh.m_pDoc)[0]!;
    const pts = ShapePaths(s, 2000, 1000).find((o) => o.stroke)!.polys[0]!.pts;
    expect(pts.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual([[0, 1000], [1000, 0], [2000, 1000]]);
    // The middle point's tangent is horizontal.
    expect(pts[1]!.prev![1]).toBeCloseTo(0);
    expect(pts[1]!.next![1]).toBeCloseTo(0);
  });
});

describe('arcs, pies and circle segments', () => {
  it('ODF draw:ellipse kinds become the OOXML arc, pie and chord and are written back as custom shapes', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Arcs');
    // A quarter pie from 0° to 90° counter-clockwise: from 270° to 360° clockwise on the screen.
    sh.InsertShape('ooxml-pie', new SwRect(1000, 1000, 2000, 2000), { m_aAdjust: [270 * 60000, 0] });
    sh.InsertShape('ooxml-arc', new SwRect(1000, 4000, 2000, 2000), { m_aAdjust: [0, 180 * 60000], m_aFill: null, m_aLineEnd: SetLineEnds(LineSlot.SID_LINE_ARROW_END).m_aLineEnd });
    const back = shapes((await ImportODT(await ExportODT(sh.m_pDoc))).doc);
    expect(back.map((s) => [s.m_sType, s.m_aAdjust, s.m_aFill])).toEqual([['ooxml-pie', [270 * 60000, 0], '#729fcf'], ['ooxml-arc', [0, 180 * 60000], null]]);
    expect(back[1]!.m_aLineEnd?.sName).toBe('Arrow');
    const docx = await ExportDOCX(sh.m_pDoc);
    expect(await text(docx, 'word/document.xml')).toContain('<a:prstGeom prst="pie"><a:avLst><a:gd name="adj1" fmla="val 16200000"/><a:gd name="adj2" fmla="val 0"/>');
  });

  it("reads LibreOffice's own arcs (draw:ellipse with draw:kind)", async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Arcs');
    sh.InsertShape('ellipse', new SwRect(1000, 1000, 2000, 2000));
    const odt = await ExportODT(sh.m_pDoc);
    const files = await readZip(odt);
    const content = new TextDecoder().decode(files.get('content.xml'));
    // Replace the custom shape with LibreOffice's draw:ellipse of a section from 0° to 90°.
    const ellipse = content.replace(/<draw:custom-shape([^>]*)>[\s\S]*?<\/draw:custom-shape>/, '<draw:ellipse$1 draw:kind="section" draw:start-angle="0" draw:end-angle="90"/>');
    expect(ellipse).toContain('draw:kind="section"');
    const bytes = await writeZip([...files].map(([name, data]) => ({ name, data: name === 'content.xml' ? new TextEncoder().encode(ellipse) : data, store: name === 'mimetype' })));
    const s = shapes((await ImportODT(bytes)).doc)[0]!;
    expect([s.m_sType, s.m_aAdjust]).toEqual(['ooxml-pie', [270 * 60000, 0]]);
  });
});

describe('painting', () => {
  it('a line runs corner to corner, mirrored as drawn', () => {
    const s: SdrShape = { m_sType: 'line', m_aFill: null, m_aLine: { color: '#000000', width: 0 }, m_bFlipH: true };
    const pts = ShapePaths(s, 3000, 900).find((o) => o.stroke)!.polys[0]!.pts.map((p) => [Math.round(p.x), Math.round(p.y)]);
    expect(pts).toEqual([[0, 0], [3000, 900]]);
  });
});
