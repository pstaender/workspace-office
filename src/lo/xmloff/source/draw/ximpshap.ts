// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/ximpshap.cxx reduced
// SdXMLPolygonShapeContext and SdXMLPathShapeContext: draw:polygon, draw:polyline and draw:path,
// with their points in the coordinates of svg:viewBox. Writer keeps a drawing shape's outline as
// custom shape geometry, so the polygon becomes the segments of an enhanced path; a polyline or a
// path with an open sub-polygon is not filled (PolyLineShape, OpenBezierShape).
// The shape contexts of the drawing layer (ImportShape, shared by Calc's sheets and Impress's
// slides): SdXMLGraphicObjectShapeContext (draw:frame with draw:image), SdXMLTextFrameShapeContext
// (draw:frame with draw:text-box, for an application that has text frames),
// SdXMLCustomShapeContext, SdXMLRectShapeContext, SdXMLEllipseShapeContext, SdXMLLineShapeContext
// and the polygon and path contexts, with SdXMLShapeContext's transformation, name, title,
// description, protection and visibility. Reduced: the shape is read into the port's SdrObject
// (geometry, fill colour, line colour and width, flips, rotation, the text as plain paragraphs);
// connectors, line ends, gradients, hatches and bitmap fills, shadows and text formatting
// are left out and reported. Tables (SdXMLTableShapeContext, in XMLTableImport.ts) and groups
// (SdXMLGroupShapeContext, ximpgrp.cxx) are read for an application that has them.
import { child, childElements, type XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100, MIME_BY_EXT, Base64ToBytes } from '../core/xmluconv.ts';
import { ImportEnhancedGeometry } from './ximpcustomshape.ts';
import { GetCustomShapeContent } from '../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import { SdrObjGroup } from '../../../svx/source/svdraw/svdogrp.ts';
import { SdrObject, SdrObjKind } from '../../../svx/source/svdraw/svdobj.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE, type SdrShape } from '../../../sw/inc/frmfmt.ts';
import { EnhancedCustomShapeSegmentCommand as C, type B2DPolygon, type CustomShapeGeometry, type EnhancedCustomShapeParameterPair } from '../../../svx/source/customshapes/EnhancedCustomShape2d.ts';
import { importFromSvgD, importFromSvgPoints } from '../../../basegfx/source/polygon/b2dsvgpolypolygon.ts';

/** SdXMLImExViewBox: "x y w h". */
function viewBox(el: XmlElement, polys: B2DPolygon[]): [number, number, number, number] {
  const v = (el.attrs.get('svg:viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (v.length === 4 && v.every(Number.isFinite) && v[2]! > 0 && v[3]! > 0) return v as [number, number, number, number];
  // Without a view box the points' own range.
  const pts = polys.flatMap((p) => p.pts);
  const minX = Math.min(...pts.map((p) => p.x)), minY = Math.min(...pts.map((p) => p.y));
  return [minX, minY, Math.max(1, Math.max(...pts.map((p) => p.x)) - minX), Math.max(1, Math.max(...pts.map((p) => p.y)) - minY)];
}

/** The polygons as an enhanced path: moveto, runs of lineto and curveto, close. */
export function PolygonsToGeometry(polys: B2DPolygon[], aViewBox: [number, number, number, number], bFill: boolean): CustomShapeGeometry {
  const coords: EnhancedCustomShapeParameterPair[] = [];
  const segments: [number, number][] = [];
  const add = (cmd: number) => {
    const l = segments[segments.length - 1];
    if (l && l[0] === cmd) l[1]++;
    else segments.push([cmd, 1]);
  };
  for (const p of polys) {
    if (!p.pts.length) continue;
    segments.push([C.MOVETO, 1]);
    coords.push([p.pts[0]!.x, p.pts[0]!.y]);
    const edges = p.pts.length - 1 + (p.closed ? 1 : 0);
    for (let k = 0; k < edges; k++) {
      const a = p.pts[k]!, b = p.pts[(k + 1) % p.pts.length]!;
      if (a.next || b.prev) {
        add(C.CURVETO);
        coords.push(a.next ?? [a.x, a.y], b.prev ?? [b.x, b.y], [b.x, b.y]);
      } else if (!(p.closed && k === edges - 1)) {
        // the straight closing edge is the close itself
        add(C.LINETO);
        coords.push([b.x, b.y]);
      }
    }
    if (p.closed) segments.push([C.CLOSESUBPATH, 0]);
  }
  if (!bFill) segments.push([C.NOFILL, 0]);
  segments.push([C.ENDSUBPATH, 0]);
  return { viewBox: aViewBox, coords, segments };
}

/** The outline of a draw:polygon, draw:polyline or draw:path, or null when it has no points. */
export function ImportPolyShape(el: XmlElement): CustomShapeGeometry | null {
  let polys: B2DPolygon[];
  try {
    if (el.name === 'draw:path') polys = importFromSvgD(el.attrs.get('svg:d') ?? '');
    else {
      const p = importFromSvgPoints(el.attrs.get('draw:points') ?? '');
      p.closed = el.name === 'draw:polygon';
      polys = [p];
    }
  } catch {
    return null;
  }
  polys = polys.filter((p) => p.pts.length > 1);
  if (!polys.length) return null;
  // aPolyPolygon.isClosed(): only a closed outline is filled.
  const bFill = polys.every((p) => p.closed);
  return PolygonsToGeometry(polys, viewBox(el, polys), bFill);
}

/** What reading a shape needs from the import. */
export interface XMLShapeImportContext {
  /** A graphic style's property (style:graphic-properties), through its parents. */
  graphicProp: (sStyle: string | undefined, sKey: string) => string | undefined;
  /** The bytes of a package file (xlink:href) or null when the package does not have it. */
  picture: (sHref: string) => Uint8Array | null;
  /** Lost content, reported to the user. */
  lost: Set<string>;
  /** draw:frame with draw:object: the object made of it, or null when it is not supported. */
  object?: (pObject: XmlElement, aRect: Rectangle) => SdrObject | null;
  /** Whether draw:frame with draw:text-box is read as a text frame (SdrObjKind.Text); otherwise it is lost. */
  bTextFrames?: boolean;
  /** draw:frame with table:table: the table object, for an application that has tables; otherwise it is lost. */
  table?: (pTable: XmlElement, pFrame: XmlElement, aRect: Rectangle) => SdrObject | null;
  /** A shape of a group (draw:g), for an application that has groups; otherwise groups are lost. */
  groupChild?: (pChild: XmlElement) => SdrObject | null;
}

/** The text of an element's paragraphs (text:p, text:h), one per line. */
export const textOf = (e: XmlElement): string => e.children.map((c) => (typeof c === 'string' ? c : c.name === 'text:line-break' ? '\n' : c.name === 'text:tab' ? '\t' : c.name === 'text:s' ? ' '.repeat(Number(c.attrs.get('text:c') ?? 1)) : textOf(c))).join('');
/** The paragraphs of a shape or text box: text:p and text:h, those of lists too. */
const paragraphs = (el: XmlElement): string[] => childElements(el).flatMap((p) => (p.name === 'text:p' || p.name === 'text:h' ? [textOf(p)] : p.name === 'text:list' || p.name === 'text:list-item' || p.name === 'text:list-header' ? paragraphs(p) : []));
const paragraphsText = (el: XmlElement): string => paragraphs(el).join('\n');

/** SdXMLShapeContext::SetTransformation: draw:transform's rotation and position (rotated around the top left corner, then moved); the rotation in degrees. */
export function ApplyTransform(el: XmlElement, r: { x: number; y: number; w: number; h: number }): number {
  const tr = el.attrs.get('draw:transform');
  if (!tr) return 0;
  const rot = /rotate\s*\(\s*([-\d.e]+)\s*\)/.exec(tr), mv = /translate\s*\(\s*([^\s,)]+)[\s,]+([^\s,)]+)\s*\)/.exec(tr);
  const a = rot ? -parseFloat(rot[1]!) : 0;
  if (mv) {
    const tx = convertMeasureToMm100(mv[1]) ?? 0, ty = convertMeasureToMm100(mv[2]) ?? 0;
    // the centre, where the rotation takes it: the unrotated rectangle is around it
    const cx = tx + (r.w / 2) * Math.cos(a) - (r.h / 2) * Math.sin(a), cy = ty + (r.w / 2) * Math.sin(a) + (r.h / 2) * Math.cos(a);
    r.x = Math.round(cx - r.w / 2);
    r.y = Math.round(cy - r.h / 2);
  }
  return (a * 180) / Math.PI;
}

const rectOf = (r: { x: number; y: number; w: number; h: number }) => new Rectangle(r.x, r.y, r.x + Math.max(1, r.w) - 1, r.y + Math.max(1, r.h) - 1);

/** The shape contexts of xmloff (SdXML…ShapeContext) for one drawing element, null for those not ported. */
export function ImportShape(rCxt: XMLShapeImportContext, el: XmlElement): SdrObject | null {
  const { lost } = rCxt;
  const a = (k: string) => el.attrs.get(k);
  const st = a('draw:style-name');
  const gp = (k: string) => rCxt.graphicProp(st, k);
  const r = { x: convertMeasureToMm100(a('svg:x')) ?? 0, y: convertMeasureToMm100(a('svg:y')) ?? 0, w: convertMeasureToMm100(a('svg:width')) ?? 0, h: convertMeasureToMm100(a('svg:height')) ?? 0 };
  let pObj: SdrObject;
  let flipH = false, flipV = false;
  switch (el.name) {
    case 'draw:frame': {
      const kids = childElements(el);
      const pObject = kids.find((k) => k.name === 'draw:object');
      if (pObject) {
        ApplyTransform(el, r);
        const p = rCxt.object?.(pObject, rectOf(r)) ?? null;
        if (!p) { lost.add('Embedded objects'); return null; }
        pObj = p;
        break;
      }
      if (kids.some((k) => k.name === 'draw:object-ole')) { lost.add('Embedded objects'); return null; }
      if (kids.some((k) => k.name === 'draw:plugin')) { lost.add('Media'); return null; }
      const pTable = kids.find((k) => k.name === 'table:table');
      if (pTable) {
        if (!rCxt.table) { lost.add('Tables'); return null; }
        if (ApplyTransform(el, r)) lost.add('Rotated tables (shown unrotated)');
        const p = rCxt.table(pTable, el, rectOf(r));
        if (!p) return null;
        pObj = p;
        break;
      }
      const box = kids.find((k) => k.name === 'draw:text-box');
      if (box && !kids.some((k) => k.name === 'draw:image')) {
        if (!rCxt.bTextFrames) { lost.add('Text boxes'); return null; }
        const rot = ApplyTransform(el, r);
        if (rot) lost.add('Rotated text boxes (shown unrotated)');
        // SdXMLTextFrameShapeContext: a text frame, its height growing with its text (fo:min-height)
        const nMinH = convertMeasureToMm100(a('fo:min-height'));
        if (!r.h && nMinH) r.h = nMinH;
        pObj = new SdrObject(SdrObjKind.Text, rectOf(r));
        pObj.maText = paragraphsText(box);
        break;
      }
      // LibreOffice may write several draw:image elements: the first one a browser can show wins
      let data: Uint8Array | null = null, mime = '';
      for (const img of kids.filter((k) => k.name === 'draw:image')) {
        const href = img.attrs.get('xlink:href')?.replace(/^\.\//, '');
        const bin = child(img, 'office:binary-data');
        const d = href ? rCxt.picture(href) : bin ? Base64ToBytes(textOf(bin)) : null;
        if (!d) continue;
        const ext = /\.([a-z0-9]+)$/i.exec(href ?? '')?.[1]?.toLowerCase() ?? '';
        mime = img.attrs.get('draw:mime-type') ?? img.attrs.get('loext:mime-type') ?? MIME_BY_EXT[ext] ?? 'image/png';
        data = d;
        if (mime !== 'image/svg+xml' || kids.filter((k) => k.name === 'draw:image').length === 1) break;
      }
      if (!data) { lost.add(kids.some((k) => k.name === 'draw:image') ? 'Linked images' : 'Drawing objects'); return null; }
      const rot = ApplyTransform(el, r);
      if (rot) lost.add('Rotated images (shown unrotated)');
      if (gp('fo:clip') && !/^rect\(\s*0(cm|mm|in)?[\s,]+0(cm|mm|in)?[\s,]+0(cm|mm|in)?[\s,]+0(cm|mm|in)?\s*\)$/.test(gp('fo:clip')!)) lost.add('Image cropping');
      pObj = new SdrObject(SdrObjKind.Graphic, rectOf(r));
      pObj.mpGraphic = { maData: data, maMimeType: mime };
      break;
    }
    case 'draw:custom-shape': case 'draw:rect': case 'draw:ellipse': case 'draw:circle': case 'draw:line':
    case 'draw:polygon': case 'draw:polyline': case 'draw:path': {
      const shape: SdrShape = { m_sType: el.name === 'draw:ellipse' || el.name === 'draw:circle' ? 'ellipse' : el.name === 'draw:line' ? 'line' : 'rectangle', m_aFill: null, m_aLine: null };
      if (el.name === 'draw:line') {
        const [x1, y1, x2, y2] = ['svg:x1', 'svg:y1', 'svg:x2', 'svg:y2'].map((k) => convertMeasureToMm100(a(k)) ?? 0) as [number, number, number, number];
        flipH = x2 < x1; flipV = y2 < y1;
        r.x = Math.min(x1, x2); r.y = Math.min(y1, y2); r.w = Math.abs(x2 - x1) + 1; r.h = Math.abs(y2 - y1) + 1;
      }
      let bOpen = false;
      if (el.name === 'draw:polygon' || el.name === 'draw:polyline' || el.name === 'draw:path') {
        const g = ImportPolyShape(el);
        if (!g) return null;
        shape.m_sType = 'ooxml-non-primitive';
        shape.m_aGeometry = g;
        bOpen = !!g.segments?.some(([c]) => c === C.NOFILL);
      }
      // a rectangle's draw:corner-radius: a rounded rectangle
      const nRadius = el.name === 'draw:rect' ? convertMeasureToMm100(a('draw:corner-radius')) : undefined;
      if (nRadius) {
        shape.m_sType = 'round-rectangle';
        shape.m_aAdjust = [Math.round((nRadius * 21600) / Math.max(1, Math.min(r.w, r.h)))];
      }
      const kind = el.name === 'draw:ellipse' || el.name === 'draw:circle' ? a('draw:kind') : undefined;
      if (kind === 'arc' || kind === 'section' || kind === 'cut') {
        // SdrCircKind as the OOXML arc, pie and chord, whose angles run clockwise on the screen
        const deg = (k: string) => { const v = parseFloat(a(k) ?? ''); return Number.isFinite(v) ? v : k === 'draw:start-angle' ? 0 : 360; };
        const a60k = (d: number) => Math.round((((-d % 360) + 360) % 360) * 60000);
        shape.m_sType = kind === 'arc' ? 'ooxml-arc' : kind === 'section' ? 'ooxml-pie' : 'ooxml-chord';
        shape.m_aAdjust = [a60k(deg('draw:end-angle')), a60k(deg('draw:start-angle'))];
      }
      const geom = child(el, 'draw:enhanced-geometry');
      if (geom) {
        const g = ImportEnhancedGeometry(geom);
        shape.m_sType = g.sType;
        if (g.aGeometry) shape.m_aGeometry = g.aGeometry;
        else if (!GetCustomShapeContent(g.sType)) { lost.add(`Shapes of the type "${g.sType}" (shown as rectangles)`); shape.m_sType = 'rectangle'; }
        if (g.aAdjust) shape.m_aAdjust = g.aAdjust;
        if (g.bTextPath) lost.add('Fontwork');
        flipH ||= g.bFlipH; flipV ||= g.bFlipV;
      }
      // an "ooxml-line" custom shape is a line
      if (shape.m_sType === 'ooxml-line' && !shape.m_aGeometry) shape.m_sType = 'line';
      const fill = shape.m_sType === 'ooxml-arc' || bOpen ? 'none' : gp('draw:fill') ?? 'solid';
      if (shape.m_sType !== 'line' && fill !== 'none') {
        shape.m_aFill = gp('draw:fill-color') ?? COL_DEFAULT_SHAPE_FILLING;
        if (fill !== 'solid') lost.add('Gradient, hatch and bitmap fills (shown in the fill colour)');
      }
      if ((gp('draw:stroke') ?? 'solid') !== 'none') {
        const w = convertMeasureToMm100(gp('svg:stroke-width'));
        // XLineWidthItem in twips (the port's SdrShape)
        shape.m_aLine = { color: gp('svg:stroke-color') ?? COL_DEFAULT_SHAPE_STROKE, width: w ? Math.round((w * 72 * 20) / 2540) : 0 };
        if (gp('draw:stroke') === 'dash') lost.add('Dashed lines (shown continuous)');
      }
      if (gp('draw:marker-start') || gp('draw:marker-end')) lost.add('Line ends');
      if (gp('draw:shadow') === 'visible') lost.add('Shadows');
      const opacity = gp('draw:opacity');
      if (opacity && parseFloat(opacity) < 100) shape.m_nFillTransparence = Math.round(100 - parseFloat(opacity));
      const va = gp('draw:textarea-vertical-align');
      if (va === 'top' || va === 'bottom') shape.m_eTextVertAdjust = va;
      const rot = ApplyTransform(el, r);
      if (rot) shape.m_nRotate = rot;
      if (flipH) shape.m_bFlipH = true;
      if (flipV) shape.m_bFlipV = true;
      pObj = new SdrObject(shape.m_sType === 'line' ? SdrObjKind.Line : SdrObjKind.CustomShape, rectOf(r));
      pObj.mpShape = shape;
      pObj.maText = paragraphsText(el);
      break;
    }
    case 'draw:control': lost.add('Form controls'); return null;
    case 'draw:g': {
      // SdXMLGroupShapeContext: a group of the shapes in it
      if (!rCxt.groupChild) { lost.add('Grouped shapes'); return null; }
      const aChildren = childElements(el).filter((k) => !/^(svg:(title|desc)|office:event-listeners|draw:glue-point)$/.test(k.name)).map((k) => rCxt.groupChild!(k)).filter((o) => !!o);
      if (!aChildren.length) return null;
      pObj = new SdrObjGroup(aChildren);
      break;
    }
    case 'draw:connector': lost.add('Connectors'); return null;
    case 'draw:measure': lost.add('Dimension lines'); return null;
    default: lost.add('Drawing objects'); return null;
  }
  const sName = a('draw:name');
  if (sName) pObj.SetName(sName);
  const title = child(el, 'svg:title'), desc = child(el, 'svg:desc');
  if (title) pObj.SetTitle(textOf(title));
  if (desc) pObj.SetDescription(textOf(desc));
  // style:protect of the graphic style: "position", "size" (XMLMoveSizeProtectHdl)
  const protect = gp('style:protect') ?? '';
  if (/position/.test(protect)) pObj.SetMoveProtect(true);
  if (/size/.test(protect)) pObj.SetResizeProtect(true);
  if (a('draw:display') === 'none') pObj.SetVisible(false);
  return pObj;
}
