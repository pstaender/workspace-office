// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/xml/XMLTableShapeImportHelper.cxx reduced
// @upstream sc/source/filter/xml/XMLTableShapesContext.cxx reduced
// @upstream sc/source/filter/xml/xmlexprt.cxx partial
// The drawing objects of a sheet in ODF: XMLTableShapeImportHelper::finishShape (the anchor of a
// shape in a cell, table:end-cell-address with table:end-x and table:end-y for "To cell (resize
// with cell)", table:table-background for the back layer, a shape in table:shapes anchored to the
// page) with the shape contexts it uses (xmloff's SdXMLGraphicObjectShapeContext for draw:frame
// with draw:image, SdXMLObjectShapeContext for draw:frame with a chart's draw:object, SdXMLCustomShapeContext, SdXMLRectShapeContext, SdXMLEllipseShapeContext,
// SdXMLLineShapeContext), and their export (ScXMLExport::WriteShapes, WriteTableShapes and
// ScXMLShapeExport::onExport). The position of a cell anchored shape is relative to its cell.
// Reduced: shapes are read with their geometry, fill colour, line colour and width, flips,
// rotation, text (as plain paragraphs), name, title and description, layer and protection;
// left out are groups, connectors, polygons and paths, OLE objects other than charts, form controls,
// line ends, gradients, hatches and bitmap fills, shadows, text formatting, the RTL sheet's
// mirroring and the legacy absolute positions of old files (before LibreOffice 4.2).
import { child, childElements, escapeXml, parseXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { ImportChart } from '../../../../xmloff/source/chart/SchXMLImport.ts';
import { ExportChartFlat } from '../../../../xmloff/source/chart/SchXMLExport.ts';
import type { ChartModel } from '../../../../chart2/source/model/main/ChartModel.ts';
import { ScChart2DataProvider } from '../../ui/unoobj/chart2uno.ts';
import { ExportEnhancedGeometry, ImportEnhancedGeometry } from '../../../../xmloff/source/draw/ximpcustomshape.ts';
import { GetCustomShapeContent } from '../../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { Point, Rectangle } from '../../../../tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '../../../../svx/source/svdraw/svdobj.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE, type SdrShape } from '../../../../sw/inc/frmfmt.ts';
import { ScAddress, type SCTAB } from '../../../inc/address.ts';
import { ScDrawObjData } from '../../../inc/userdat.ts';
import { ScRangeStringConverter } from '../../core/tool/rangeutl.ts';
import { ScDrawLayer, SC_LAYER_BACK, SC_LAYER_FRONT, convertMm100ToTwip, convertTwipToMm100 } from '../../core/data/drwlayer.ts';
import type { ScDocument } from '../../core/data/document.ts';

/** An ODF measure in 1/100 mm (SvXMLUnitConverter::convertMeasureToCore with MapUnit::Map100thMM). */
export function convertMeasureToMm100(s: string | undefined): number | undefined {
  const m = /^\s*(-?[\d.]+(?:e-?\d+)?)\s*(mm|cm|in|inch|pt|pc|px|twip)?\s*$/i.exec(s ?? '');
  if (!m) return undefined;
  const v = parseFloat(m[1]!);
  if (!Number.isFinite(v)) return undefined;
  const f: Record<string, number> = { mm: 100, cm: 1000, in: 2540, inch: 2540, pt: 2540 / 72, pc: 2540 / 6, px: 2540 / 96, twip: 2540 / 1440 };
  return Math.round(v * (f[(m[2] ?? 'cm').toLowerCase()] ?? 1000));
}
/** 1/100 mm as an ODF measure (in cm, as LibreOffice writes with a metric unit). */
export const convertMm100ToMeasure = (n: number): string => `${Math.round(n) / 1000}cm`;

/** What reading a sheet's shapes needs from the import. */
export interface ScXMLShapeImportContext {
  doc: ScDocument;
  /** A graphic style's property (style:graphic-properties), through its parents. */
  graphicProp: (sStyle: string | undefined, sKey: string) => string | undefined;
  /** The bytes of a package file (xlink:href) or null when the package does not have it. */
  picture: (sHref: string) => Uint8Array | null;
  /** Lost content, reported to the user. */
  lost: Set<string>;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp',
  tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp', avif: 'image/avif', wmf: 'image/x-wmf', emf: 'image/x-emf',
};
export const EXT_BY_MIME: Record<string, string> = Object.fromEntries(Object.entries(MIME_BY_EXT).filter(([k]) => k !== 'jpeg' && k !== 'tiff').map(([k, v]) => [v, k]));

/**
 * XMLTableShapeImportHelper: the shapes of a cell (aCell, anchored to it) or of table:shapes
 * (aCell null, anchored to the page), added to the sheet's page in their z-order.
 */
export function ImportTableShapes(rCxt: ScXMLShapeImportContext, aShapes: readonly XmlElement[], nTab: SCTAB, aCell: ScAddress | null, aOut: { obj: SdrObject; z: number }[]): void {
  const { doc } = rCxt;
  for (const el of aShapes) {
    if (!el.name.startsWith('draw:')) continue;
    const pObj = ImportShape(rCxt, el);
    if (!pObj) continue;
    // the position: relative to the cell for a cell anchored shape (bOnTable false)
    let aCellPos = new Point(0, 0);
    if (aCell) {
      const aCellRect = doc.GetMMRect(aCell.Col(), aCell.Row(), aCell.Col(), aCell.Row(), nTab, false);
      aCellPos = aCellRect.TopLeft();
    }
    const aSnap = pObj.GetSnapRect();
    pObj.NbcMove(aCellPos.X(), aCellPos.Y());
    // table:table-background (ScXMLShapeExport::onExport): the back layer
    pObj.SetLayer(el.attrs.get('table:table-background') === 'true' ? SC_LAYER_BACK : SC_LAYER_FRONT);
    if (aCell) {
      const aAnchor = new ScDrawObjData();
      aAnchor.maStart = new ScAddress(aCell.Col(), aCell.Row(), nTab);
      aAnchor.maStartOffset = new Point(aSnap.Left(), aSnap.Top());
      aAnchor.mbResizeWithCell = false;
      const sEnd = el.attrs.get('table:end-cell-address');
      if (sEnd) {
        const aEnd = ScRangeStringConverter.GetAddressFromString(sEnd, doc);
        if (aEnd) {
          aEnd.SetTab(nTab);
          aAnchor.maEnd = aEnd;
          // When the cell end address is set, we let the shape resize with the cell
          aAnchor.mbResizeWithCell = true;
        }
      }
      aAnchor.maEndOffset = new Point(convertMeasureToMm100(el.attrs.get('table:end-x')) ?? 0, convertMeasureToMm100(el.attrs.get('table:end-y')) ?? 0);
      ScDrawLayer.SetCellAnchored(pObj, aAnchor);
      const pData = ScDrawLayer.GetObjData(pObj)!;
      pData.setShapeRect((rPos) => ScDrawLayer.GetCellRect(doc, rPos, true), pObj.GetSnapRect());
    } else ScDrawLayer.SetPageAnchored(pObj);
    aOut.push({ obj: pObj, z: Number(el.attrs.get('draw:z-index') ?? aOut.length) });
  }
}

/** The shapes of a sheet read: they go onto its page in the order of their z-index. */
export function InsertTableShapes(doc: ScDocument, nTab: SCTAB, aShapes: { obj: SdrObject; z: number }[]): void {
  if (!aShapes.length) return;
  const pLayer = doc.InitDrawLayer();
  const pPage = pLayer.GetPage(nTab);
  if (!pPage) return;
  aShapes.sort((a, b) => a.z - b.z);
  for (const s of aShapes) pPage.InsertObject(s.obj);
}

/** The text of an element's paragraphs (text:p, text:h), one per line. */
const textOf = (e: XmlElement): string => e.children.map((c) => (typeof c === 'string' ? c : c.name === 'text:line-break' ? '\n' : c.name === 'text:tab' ? '\t' : c.name === 'text:s' ? ' '.repeat(Number(c.attrs.get('text:c') ?? 1)) : textOf(c))).join('');
const paragraphsText = (el: XmlElement): string => childElements(el).filter((p) => p.name === 'text:p' || p.name === 'text:h').map(textOf).join('\n');

/** SdXMLShapeContext::SetTransformation: draw:transform's rotation and position (rotated around the top left corner, then moved). */
function ApplyTransform(el: XmlElement, r: { x: number; y: number; w: number; h: number }): number {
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

/** The shape contexts of xmloff (SdXML…ShapeContext) for one drawing element, null for those not ported. */
function ImportShape(rCxt: ScXMLShapeImportContext, el: XmlElement): SdrObject | null {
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
        const pChart = ImportChartObject(rCxt, pObject);
        if (!pChart) { lost.add('Embedded objects'); return null; }
        ApplyTransform(el, r);
        pObj = new SdrObject(SdrObjKind.OLE2, new Rectangle(r.x, r.y, r.x + Math.max(1, r.w) - 1, r.y + Math.max(1, r.h) - 1));
        pObj.mpChart = pChart;
        pObj.maPersistName = pObject.attrs.get('xlink:href')?.replace(/^\.\//, '').replace(/\/$/, '') ?? '';
        break;
      }
      if (kids.some((k) => k.name === 'draw:object-ole')) { lost.add('Embedded objects'); return null; }
      if (kids.some((k) => k.name === 'draw:text-box')) { lost.add('Text boxes'); return null; }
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
      pObj = new SdrObject(SdrObjKind.Graphic, new Rectangle(r.x, r.y, r.x + Math.max(1, r.w) - 1, r.y + Math.max(1, r.h) - 1));
      pObj.mpGraphic = { maData: data, maMimeType: mime };
      break;
    }
    case 'draw:custom-shape': case 'draw:rect': case 'draw:ellipse': case 'draw:circle': case 'draw:line': {
      const shape: SdrShape = { m_sType: el.name === 'draw:ellipse' || el.name === 'draw:circle' ? 'ellipse' : el.name === 'draw:line' ? 'line' : 'rectangle', m_aFill: null, m_aLine: null };
      if (el.name === 'draw:line') {
        const [x1, y1, x2, y2] = ['svg:x1', 'svg:y1', 'svg:x2', 'svg:y2'].map((k) => convertMeasureToMm100(a(k)) ?? 0) as [number, number, number, number];
        flipH = x2 < x1; flipV = y2 < y1;
        r.x = Math.min(x1, x2); r.y = Math.min(y1, y2); r.w = Math.abs(x2 - x1) + 1; r.h = Math.abs(y2 - y1) + 1;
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
      const fill = shape.m_sType === 'ooxml-arc' ? 'none' : gp('draw:fill') ?? 'solid';
      if (shape.m_sType !== 'line' && fill !== 'none') {
        shape.m_aFill = gp('draw:fill-color') ?? COL_DEFAULT_SHAPE_FILLING;
        if (fill !== 'solid') lost.add('Gradient, hatch and bitmap fills (shown in the fill colour)');
      }
      if ((gp('draw:stroke') ?? 'solid') !== 'none') {
        const w = convertMeasureToMm100(gp('svg:stroke-width'));
        shape.m_aLine = { color: gp('svg:stroke-color') ?? COL_DEFAULT_SHAPE_STROKE, width: w ? convertMm100ToTwip(w) : 0 };
      }
      if (gp('draw:marker-start') || gp('draw:marker-end')) lost.add('Line ends');
      const opacity = gp('draw:opacity');
      if (opacity && parseFloat(opacity) < 100) shape.m_nFillTransparence = Math.round(100 - parseFloat(opacity));
      const va = gp('draw:textarea-vertical-align');
      if (va === 'top' || va === 'bottom') shape.m_eTextVertAdjust = va;
      const rot = ApplyTransform(el, r);
      if (rot) shape.m_nRotate = rot;
      if (flipH) shape.m_bFlipH = true;
      if (flipV) shape.m_bFlipV = true;
      pObj = new SdrObject(shape.m_sType === 'line' ? SdrObjKind.Line : SdrObjKind.CustomShape, new Rectangle(r.x, r.y, r.x + Math.max(1, r.w) - 1, r.y + Math.max(1, r.h) - 1));
      pObj.mpShape = shape;
      pObj.maText = paragraphsText(el);
      break;
    }
    case 'draw:control': lost.add('Form controls'); return null;
    case 'draw:g': lost.add('Grouped shapes'); return null;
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

/**
 * An embedded chart (draw:object): its package streams ("Object 1/content.xml" and styles.xml) or
 * the office:document inside it (flat XML), imported with the document's data provider; null
 * for an object that is not a chart.
 */
function ImportChartObject(rCxt: ScXMLShapeImportContext, pObject: XmlElement): ChartModel | null {
  let pDocument = child(pObject, 'office:document');
  let pStyles: XmlElement | undefined;
  if (!pDocument) {
    const sHref = pObject.attrs.get('xlink:href')?.replace(/^\.\//, '').replace(/\/$/, '');
    const read = (sName: string) => { const b = sHref ? rCxt.picture(`${sHref}/${sName}`) : null; try { return b ? parseXml(new TextDecoder().decode(b)) : undefined; } catch { return undefined; } };
    pDocument = child(read('content.xml'), 'office:document-content');
    pStyles = child(read('styles.xml'), 'office:document-styles');
  }
  if (!pDocument || !child(child(pDocument, 'office:body'), 'office:chart')) return null;
  const { pModel, aLost } = ImportChart(pDocument, pStyles, new ScChart2DataProvider(rCxt.doc));
  for (const s of aLost) rCxt.lost.add(s);
  return pModel;
}

function Base64ToBytes(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}
function BytesToBase64(d: Uint8Array): string {
  let s = '';
  for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---- export ----

/** What writing a sheet's shapes needs from the export. */
export interface ScXMLShapeExportContext {
  doc: ScDocument;
  /** The name of an automatic graphic style with these graphic properties. */
  graphicStyle: (sProps: string) => string;
  /** The package path a graphic is written to, or null to embed it (flat XML). */
  picture: (pObj: SdrObject) => string | null;
  /** The package directory a chart is written to ("Object 1"), or null to embed it (flat XML). */
  object: (pObj: SdrObject) => string | null;
}

/** A sheet's shapes as XML: those anchored to the page (table:shapes) and those of each cell ("col,row"). */
export interface ScXMLTableShapes { sTableShapes: string; aCellShapes: Map<string, string> }

/** ScXMLExport::WriteShapes and WriteTableShapes: the shapes of a sheet. */
export function ExportTableShapes(rCxt: ScXMLShapeExportContext, nTab: SCTAB): ScXMLTableShapes {
  const { doc } = rCxt;
  const out: ScXMLTableShapes = { sTableShapes: '', aCellShapes: new Map() };
  const pPage = doc.GetDrawLayer()?.GetPage(nTab);
  if (!pPage) return out;
  // The positions follow the cells (ScDrawLayer::RecalcPos) before they are written.
  doc.SetDrawPageSize(nTab);
  let nZ = 0;
  for (const pObj of pPage) {
    const pData = ScDrawLayer.GetObjData(pObj);
    const z = nZ++;
    if (pData && pData.maStart.IsValid()) {
      // ScXMLExport::WriteShapes: relative to the start cell's top left, as if no row or column were hidden
      const aCell = pData.maStart;
      const aFullStartCellRect = doc.GetMMRect(aCell.Col(), aCell.Row(), aCell.Col(), aCell.Row(), nTab, false);
      const aFullTopPoint = new Point(aFullStartCellRect.Left() + pData.maStartOffset.X(), aFullStartCellRect.Top() + pData.maStartOffset.Y());
      const aSnap = pObj.GetSnapRect();
      let w = aSnap.GetWidth(), h = aSnap.GetHeight();
      let sEnd = '';
      // tdf#154005: "To cell (resize with cell)" with a protected size is "To cell"
      if (pData.mbResizeWithCell && !pObj.IsResizeProtect()) {
        const aEnd = pData.maEnd.IsValid() ? pData.maEnd : aCell;
        const aFullEndCellRect = doc.GetMMRect(aEnd.Col(), aEnd.Row(), aEnd.Col(), aEnd.Row(), nTab, false);
        const aFullBottom = new Point(aFullEndCellRect.Left() + pData.maEndOffset.X(), aFullEndCellRect.Top() + pData.maEndOffset.Y());
        w = Math.max(1, aFullBottom.X() - aFullTopPoint.X() + 1);
        h = Math.max(1, aFullBottom.Y() - aFullTopPoint.Y() + 1);
        sEnd = ` table:end-cell-address="${escapeXml(ScRangeStringConverter.GetStringFromAddress(new ScAddress(aEnd.Col(), aEnd.Row(), nTab), doc))}" table:end-x="${convertMm100ToMeasure(pData.maEndOffset.X())}" table:end-y="${convertMm100ToMeasure(pData.maEndOffset.Y())}"`;
      }
      const sKey = `${aCell.Col()},${aCell.Row()}`;
      out.aCellShapes.set(sKey, (out.aCellShapes.get(sKey) ?? '') + ExportShape(rCxt, pObj, new Rectangle(pData.maStartOffset.X(), pData.maStartOffset.Y(), pData.maStartOffset.X() + w - 1, pData.maStartOffset.Y() + h - 1), z, sEnd));
    } else out.sTableShapes += ExportShape(rCxt, pObj, pObj.GetSnapRect(), z, '');
  }
  if (out.sTableShapes) out.sTableShapes = `<table:shapes>${out.sTableShapes}</table:shapes>`;
  return out;
}

/** XMLShapeExport::exportShape for one object, at a snap rectangle (relative to its reference point). */
function ExportShape(rCxt: ScXMLShapeExportContext, pObj: SdrObject, aSnap: Rectangle, nZ: number, sAnchor: string): string {
  const props: string[] = [];
  if (pObj.IsMoveProtect() || pObj.IsResizeProtect()) props.push(`style:protect="${[pObj.IsMoveProtect() ? 'position' : '', pObj.IsResizeProtect() ? 'size' : ''].filter(Boolean).join(' ')}"`);
  let sAttrs = `${sAnchor} draw:z-index="${nZ}"`;
  if (pObj.GetName()) sAttrs += ` draw:name="${escapeXml(pObj.GetName())}"`;
  // ScXMLShapeExport::onExport
  if (pObj.GetLayer() === SC_LAYER_BACK) sAttrs += ' table:table-background="true"';
  if (!pObj.IsVisible()) sAttrs += ' draw:display="none"';
  const titleDesc = (pObj.GetTitle() ? `<svg:title>${escapeXml(pObj.GetTitle())}</svg:title>` : '') + (pObj.GetDescription() ? `<svg:desc>${escapeXml(pObj.GetDescription())}</svg:desc>` : '');
  const text = pObj.maText ? pObj.maText.split('\n').map((l) => `<text:p>${escapeXml(l)}</text:p>`).join('') : '';
  const sFramePos = ` svg:x="${convertMm100ToMeasure(aSnap.Left())}" svg:y="${convertMm100ToMeasure(aSnap.Top())}" svg:width="${convertMm100ToMeasure(aSnap.GetWidth())}" svg:height="${convertMm100ToMeasure(aSnap.GetHeight())}"`;
  if (pObj.mpChart) {
    // XMLShapeExport::ImpExportOLE2Shape: the object with the ranges it shows (draw:notify-on-update-of-ranges)
    const style = rCxt.graphicStyle(props.join(' '));
    const pConv = new ScChart2DataProvider(rCxt.doc);
    const aRanges: string[] = [];
    for (const q of pObj.mpChart.GetDataSequences()) {
      const sRepr = q.getSourceRangeRepresentation();
      if (!sRepr) continue;
      const sXML = pConv.convertRangeToXML(sRepr);
      for (const r of sXML.split(' ')) if (r && !aRanges.includes(r)) aRanges.push(r);
    }
    const sNotify = aRanges.length ? ` draw:notify-on-update-of-ranges="${escapeXml(aRanges.join(' '))}"` : '';
    const href = rCxt.object(pObj);
    const sObject = href
      ? `<draw:object${sNotify} xlink:href="./${escapeXml(href)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>`
      : `<draw:object${sNotify}>${ExportChartFlat(pObj.mpChart, pConv)}</draw:object>`;
    return `<draw:frame draw:style-name="${style}"${sAttrs}${sFramePos}>${sObject}${titleDesc}</draw:frame>`;
  }
  const g = pObj.mpGraphic;
  if (g) {
    const style = rCxt.graphicStyle(props.join(' '));
    const href = rCxt.picture(pObj);
    const image = href
      ? `<draw:image xlink:href="${escapeXml(href)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="${g.maMimeType}"><text:p/></draw:image>`
      : `<draw:image draw:mime-type="${g.maMimeType}"><office:binary-data>${BytesToBase64(g.maData)}</office:binary-data><text:p/></draw:image>`;
    return `<draw:frame draw:style-name="${style}"${sAttrs}${sFramePos}>${image}${titleDesc}</draw:frame>`;
  }
  const sh = pObj.mpShape;
  if (!sh) return '';
  props.push(sh.m_aFill ? `draw:fill="solid" draw:fill-color="${sh.m_aFill}"` : 'draw:fill="none"');
  props.push(sh.m_aLine ? `draw:stroke="solid" svg:stroke-color="${sh.m_aLine.color}" svg:stroke-width="${convertMm100ToMeasure(convertTwipToMm100(sh.m_aLine.width))}"` : 'draw:stroke="none"');
  props.push(`draw:textarea-vertical-align="${sh.m_eTextVertAdjust === 'top' ? 'top' : sh.m_eTextVertAdjust === 'bottom' ? 'bottom' : 'middle'}"`);
  if (sh.m_nFillTransparence) props.push(`draw:opacity="${100 - sh.m_nFillTransparence}%"`);
  const style = rCxt.graphicStyle(props.join(' '));
  if (sh.m_sType === 'line' && !sh.m_nRotate) {
    // SdXMLLineShapeContext: from the first point to the second, the flips telling which diagonal
    const l = aSnap.Left(), t = aSnap.Top(), rr = aSnap.Left() + aSnap.GetWidth() - 1, b = aSnap.Top() + aSnap.GetHeight() - 1;
    const [x1, x2] = sh.m_bFlipH ? [rr, l] : [l, rr], [y1, y2] = sh.m_bFlipV ? [b, t] : [t, b];
    return `<draw:line draw:style-name="${style}"${sAttrs} svg:x1="${convertMm100ToMeasure(x1)}" svg:y1="${convertMm100ToMeasure(y1)}" svg:x2="${convertMm100ToMeasure(x2)}" svg:y2="${convertMm100ToMeasure(y2)}">${titleDesc}${text}</draw:line>`;
  }
  // the unrotated rectangle around the snap rectangle's centre
  const r = pObj.GetLogicRect();
  const w = r.GetWidth(), h = r.GetHeight();
  const cx = aSnap.Left() + aSnap.GetWidth() / 2, cy = aSnap.Top() + aSnap.GetHeight() / 2;
  let pos: string;
  if (sh.m_nRotate) {
    // ODF rotates around the top left corner, then moves it: the corner the rotation takes it to
    const a = (-sh.m_nRotate * Math.PI) / 180, b = -a;
    const tx = cx - (w / 2) * Math.cos(b) + (h / 2) * Math.sin(b), ty = cy - (w / 2) * Math.sin(b) - (h / 2) * Math.cos(b);
    pos = ` svg:width="${convertMm100ToMeasure(w)}" svg:height="${convertMm100ToMeasure(h)}" draw:transform="rotate (${Math.round(a * 1e6) / 1e6}) translate (${convertMm100ToMeasure(tx)} ${convertMm100ToMeasure(ty)})"`;
  } else pos = ` svg:x="${convertMm100ToMeasure(aSnap.Left())}" svg:y="${convertMm100ToMeasure(aSnap.Top())}" svg:width="${convertMm100ToMeasure(aSnap.GetWidth())}" svg:height="${convertMm100ToMeasure(aSnap.GetHeight())}"`;
  const type = sh.m_sType === 'line' ? 'ooxml-line' : sh.m_sType;
  const geom = sh.m_aGeometry ?? GetCustomShapeContent(type) ?? GetCustomShapeContent('rectangle')!;
  return `<draw:custom-shape draw:style-name="${style}"${sAttrs}${pos}>${titleDesc}${text}${ExportEnhancedGeometry(type, geom, sh.m_aAdjust, !!sh.m_bFlipH, !!sh.m_bFlipV, false)}</draw:custom-shape>`;
}
