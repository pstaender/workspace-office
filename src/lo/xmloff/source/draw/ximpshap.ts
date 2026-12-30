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
// (geometry, the line, fill and shadow of sdpropls.ts, flips, rotation and slant, a graphic's crop,
// the text as plain paragraphs); connectors and text formatting are left out and reported. Tables
// (SdXMLTableShapeContext, in XMLTableImport.ts) and groups (SdXMLGroupShapeContext, ximpgrp.cxx)
// are read for an application that has them.
import { child, childElements, type XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100, MIME_BY_EXT, Base64ToBytes } from '../core/xmluconv.ts';
import { ImportEnhancedGeometry } from './ximpcustomshape.ts';
import { GetCustomShapeContent } from '../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import { SdrObjGroup } from '../../../svx/source/svdraw/svdogrp.ts';
import { SdrObject, SdrObjKind } from '../../../svx/source/svdraw/svdobj.ts';
import type { SdrShape } from '../../../sw/inc/frmfmt.ts';
import { EnhancedCustomShapeSegmentCommand as C, type B2DPolygon, type CustomShapeGeometry, type EnhancedCustomShapeParameterPair } from '../../../svx/source/customshapes/EnhancedCustomShape2d.ts';
import { Decompose, Multiply, type HomMatrix } from '../../../svx/source/svdraw/svdtrans.ts';
import { ImportGraphicProperties } from './sdpropls.ts';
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
  /** Whether the application shows the rotation, crop, transparency and the line, fill and shadow of graphics and text frames; otherwise they are lost. */
  bObjectAttributes?: boolean;
  /** A named style of office:styles ("draw:gradient" …) by its draw:name. */
  named: (sElement: string, sName: string | undefined) => XmlElement | undefined;
  /** draw:frame with table:table: the table object, for an application that has tables; otherwise it is lost. */
  table?: (pTable: XmlElement, pFrame: XmlElement, aRect: Rectangle) => SdrObject | null;
  /** A shape of a group (draw:g), for an application that has groups; otherwise groups are lost. */
  groupChild?: (pChild: XmlElement) => SdrObject | null;
}

/** Rotation, line, fill and shadow of a text frame or graphic (a style without them has none). */
function SetFrameAttr(rCxt: XMLShapeImportContext, gp: (sKey: string) => string | undefined, pObj: SdrObject, tr: { nRotate: number; nShear: number }): void {
  if (tr.nRotate) pObj.SetRotateAngle(tr.nRotate);
  if (Math.abs(tr.nShear) >= 0.5) rCxt.lost.add('Slanted images and text boxes (shown straight)');
  const r = ImportGraphicProperties({ gp, named: rCxt.named, picture: rCxt.picture, lost: rCxt.lost }, 'none');
  if (r.m_aFill || r.m_aLine || r.m_aShadow) pObj.SetMergedItemSet({ XATTR_RECT: { m_sType: 'rectangle', ...r } });
}

/** The text of an element's paragraphs (text:p, text:h), one per line. */
export const textOf = (e: XmlElement): string => e.children.map((c) => (typeof c === 'string' ? c : c.name === 'text:line-break' ? '\n' : c.name === 'text:tab' ? '\t' : c.name === 'text:s' ? ' '.repeat(Number(c.attrs.get('text:c') ?? 1)) : textOf(c))).join('');
/** The paragraphs of a shape or text box: text:p and text:h, those of lists too. */
const paragraphs = (el: XmlElement): string[] => childElements(el).flatMap((p) => (p.name === 'text:p' || p.name === 'text:h' ? [textOf(p)] : p.name === 'text:list' || p.name === 'text:list-item' || p.name === 'text:list-header' ? paragraphs(p) : []));
const paragraphsText = (el: XmlElement): string => paragraphs(el).join('\n');

/**
 * SdXMLShapeContext::SetTransformation: draw:transform (SdXMLImExTransform2D), its functions applied
 * in their order after the size and position, as the unturned rectangle with rotation and slant in degrees.
 */
export function ApplyTransform(el: XmlElement, r: { x: number; y: number; w: number; h: number }): { nRotate: number; nShear: number; bMirrorY: boolean } {
  const tr = el.attrs.get('draw:transform');
  if (!tr) return { nRotate: 0, nShear: 0, bMirrorY: false };
  let m: HomMatrix = { a: Math.max(1, r.w), b: 0, c: 0, d: Math.max(1, r.h), e: r.x, f: r.y };
  for (const [, sName, sArgs] of tr.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const args = sArgs!.trim().split(/[\s,]+/), n = (i: number) => { const v = parseFloat(args[i] ?? ''); return Number.isFinite(v) ? v : 0; }, len = (i: number) => convertMeasureToMm100(args[i]) ?? 0;
    switch (sName) {
      case 'rotate': { const a = -n(0); m = Multiply(m, { a: Math.cos(a), b: Math.sin(a), c: -Math.sin(a), d: Math.cos(a), e: 0, f: 0 }); break; }
      case 'scale': m = Multiply(m, { a: n(0), b: 0, c: 0, d: args.length > 1 ? n(1) : n(0), e: 0, f: 0 }); break;
      case 'translate': m = Multiply(m, { a: 1, b: 0, c: 0, d: 1, e: len(0), f: len(1) }); break;
      case 'skewX': m = Multiply(m, { a: 1, b: 0, c: -Math.tan(n(0)), d: 1, e: 0, f: 0 }); break;
      case 'skewY': m = Multiply(m, { a: 1, b: -Math.tan(n(0)), c: 0, d: 1, e: 0, f: 0 }); break;
      case 'matrix': m = Multiply(m, { a: n(0), b: n(1), c: n(2), d: n(3), e: len(4), f: len(5) }); break;
    }
  }
  const g = Decompose(m);
  Object.assign(r, { x: g.aRect.Left(), y: g.aRect.Top(), w: r.w && g.aRect.GetWidth(), h: r.h && g.aRect.GetHeight() });
  return g;
}

const IsTurned = (tr: { nRotate: number; nShear: number }): boolean => !!tr.nRotate || Math.abs(tr.nShear) >= 0.5;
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
        const tr = ApplyTransform(el, r);
        const p = rCxt.object?.(pObject, rectOf(r)) ?? null;
        if (!p) { lost.add('Embedded objects'); return null; }
        if (IsTurned(tr)) lost.add('Rotated charts (shown unrotated)');
        pObj = p;
        break;
      }
      if (kids.some((k) => k.name === 'draw:object-ole')) { lost.add('Embedded objects'); return null; }
      if (kids.some((k) => k.name === 'draw:plugin')) { lost.add('Media'); return null; }
      const pTable = kids.find((k) => k.name === 'table:table');
      if (pTable) {
        if (!rCxt.table) { lost.add('Tables'); return null; }
        if (IsTurned(ApplyTransform(el, r))) lost.add('Rotated tables (shown unrotated)');
        const p = rCxt.table(pTable, el, rectOf(r));
        if (!p) return null;
        pObj = p;
        break;
      }
      const box = kids.find((k) => k.name === 'draw:text-box');
      if (box && !kids.some((k) => k.name === 'draw:image')) {
        if (!rCxt.bTextFrames) { lost.add('Text boxes'); return null; }
        // SdXMLTextFrameShapeContext: a text frame, its height growing with its text (fo:min-height)
        const nMinH = convertMeasureToMm100(a('fo:min-height') ?? box.attrs.get('fo:min-height'));
        if (!r.h && nMinH) r.h = nMinH;
        const tr = ApplyTransform(el, r);
        pObj = new SdrObject(SdrObjKind.Text, rectOf(r));
        SetFrameAttr(rCxt, gp, pObj, tr);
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
      const tr = ApplyTransform(el, r);
      pObj = new SdrObject(SdrObjKind.Graphic, rectOf(r));
      pObj.mpGraphic = { maData: data, maMimeType: mime };
      const aClip = /^rect\(([^)]*)\)$/.exec(gp('fo:clip')?.trim() ?? '')?.[1]?.trim().split(/[\s,]+/).map((v) => convertMeasureToMm100(v) ?? 0);
      const bCrop = aClip?.length === 4 && aClip.some((n) => n);
      if (!rCxt.bObjectAttributes) {
        if (tr.nRotate) lost.add('Rotated images (shown unrotated)');
        if (bCrop) lost.add('Image cropping');
        break;
      }
      SetFrameAttr(rCxt, gp, pObj, tr);
      // XMLClipPropertyHandler: top, right, bottom, left
      if (bCrop) pObj.SetMergedItemSet({ SDRATTR_GRAFCROP: { nTop: aClip[0]!, nRight: aClip[1]!, nBottom: aClip[2]!, nLeft: aClip[3]! } });
      const nOpacity = parseFloat(gp('draw:image-opacity') ?? '100');
      if (nOpacity < 100) pObj.SetMergedItemSet({ SDRATTR_GRAFTRANSPARENCE: Math.round(100 - nOpacity) });
      const sMirror = gp('style:mirror') ?? '', bHori = /horizontal/.test(sMirror), bVert = /vertical/.test(sMirror);
      if (bHori || bVert) pObj.SetMergedItemSet({ SDRATTR_GRAFMIRROR: { bHori, bVert } });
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
      const bNoFill = shape.m_sType === 'ooxml-arc' || bOpen || shape.m_sType === 'line';
      Object.assign(shape, ImportGraphicProperties({ gp, named: rCxt.named, picture: rCxt.picture, lost }, 'solid', bNoFill));
      const va = gp('draw:textarea-vertical-align');
      if (va === 'top' || va === 'bottom') shape.m_eTextVertAdjust = va;
      const tr = ApplyTransform(el, r);
      if (tr.nRotate) shape.m_nRotate = tr.nRotate;
      if (tr.nShear) shape.m_nShear = tr.nShear;
      if (tr.bMirrorY) flipV = !flipV;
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
