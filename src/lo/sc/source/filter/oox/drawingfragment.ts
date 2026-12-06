// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/drawingfragment.cxx reduced
// @upstream sc/source/filter/oox/drawingbase.cxx reduced
// DrawingFragment: a worksheet's drawing part (xdr:wsDr). Each anchor (ShapeAnchor: absoluteAnchor,
// oneCellAnchor, twoCellAnchor with its editAs) gives the shape's rectangle on the sheet
// (calcAnchorRectEmu); a twoCell anchor makes it anchored to its cell and resizing with it, a
// oneCell anchor anchored to its cell, an absolute one anchored to the page
// (DrawingFragment::onEndElement). Read are pictures (xdr:pic with their a:blip, its rotation and
// flips) and shapes (xdr:sp with a preset or custom geometry, solid fill, outline, flips,
// rotation and text as plain paragraphs, xdr:cxnSp as a line) and charts (xdr:graphicFrame with
// c:chart: the chart part, ChartGraphicDataContext, its references resolved to the document's
// cells), with their name, description and hidden state. Reduced: no oox::drawingml shape model
// (the shape attributes are read directly into the port's SdrShape); groups, other graphic
// frames (OLE objects, SmartArt, the chart types of Excel 2016), linked
// pictures, cropping, picture effects, gradient and pattern fills, line ends, text formatting and
// the 90 degree rotation correction of the anchor are left out and reported.
import { childElements, parseXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { ImportChartSpace } from '../../../../oox/source/drawingml/chart/chartspaceconverter.ts';
import type { ChartModel } from '../../../../chart2/source/model/main/ChartModel.ts';
import { ScRange } from '../../../inc/address.ts';
import { ScChart2DataSequence } from '../../ui/unoobj/chart2uno.ts';
import { GetColor, type ThemeColors } from '../../../../oox/source/drawingml/color.ts';
import { ImportCustGeom } from '../../../../oox/source/drawingml/customshapegeometry.ts';
import { GetCustomShapeContent } from '../../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { Rectangle } from '../../../../tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '../../../../svx/source/svdraw/svdobj.ts';
import type { SdrShape } from '../../../../sw/inc/frmfmt.ts';
import { ScDrawLayer } from '../../core/data/drwlayer.ts';
import type { ScDocument } from '../../core/data/document.ts';

/** EMU (English Metric Units, 360 per 1/100 mm). */
export const lclEmuToHmm = (n: number): number => Math.round(n / 360);
export const lclHmmToEmu = (n: number): number => Math.round(n * 360);

/** What a drawing part needs from the workbook import. */
export interface DrawingContext {
  doc: ScDocument;
  nTab: number;
  theme: ThemeColors;
  /** The bytes of a package part. */
  bytes(path: string): Uint8Array | undefined;
  /** The relations of the drawing part. */
  rels: Map<string, { type: string; target: string; external: boolean }>;
  lost: Set<string>;
}

const ln = (e: XmlElement) => e.name.replace(/^.*:/, '');
const kid = (e: XmlElement | undefined, name: string) => (e ? childElements(e).find((c) => ln(c) === name) : undefined);
const num = (s: string | undefined) => { const n = Number(s); return Number.isFinite(n) ? n : 0; };
const textOf = (e: XmlElement | undefined): string => (e ? e.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('') : '');

type AnchorType = 'absolute' | 'oneCell' | 'twoCell';
interface CellAnchorModel { mnCol: number; mnRow: number; mnColOffset: number; mnRowOffset: number }

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp',
  tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp', wmf: 'image/x-wmf', emf: 'image/x-emf',
};

/** DrawingFragment: the shapes of a drawing part, put onto the sheet's page in their order. */
export function ImportDrawingFragment(rCxt: DrawingContext, rRoot: XmlElement): void {
  const { doc, nTab } = rCxt;
  for (const a of childElements(rRoot)) {
    const sAnchor = ln(a);
    if (sAnchor !== 'absoluteAnchor' && sAnchor !== 'oneCellAnchor' && sAnchor !== 'twoCellAnchor') continue;
    // ShapeAnchor: the anchor type, and editAs of a twoCell anchor
    const eAnchorType: AnchorType = sAnchor === 'absoluteAnchor' ? 'absolute' : sAnchor === 'oneCellAnchor' ? 'oneCell' : 'twoCell';
    let eEditAs: AnchorType = eAnchorType;
    if (eAnchorType === 'twoCell') {
      const s = a.attrs.get('editAs');
      eEditAs = s === 'absolute' ? 'absolute' : s === 'oneCell' ? 'oneCell' : 'twoCell';
    }
    const cell = (e: XmlElement | undefined): CellAnchorModel | null => (e ? {
      mnCol: num(textOf(kid(e, 'col'))), mnRow: num(textOf(kid(e, 'row'))), mnColOffset: num(textOf(kid(e, 'colOff'))), mnRowOffset: num(textOf(kid(e, 'rowOff'))),
    } : null);
    const aFrom = cell(kid(a, 'from')), aTo = cell(kid(a, 'to'));
    const pos = kid(a, 'pos'), ext = kid(a, 'ext');
    // the shape element
    const sh = childElements(a).find((c) => ['sp', 'pic', 'cxnSp', 'grpSp', 'graphicFrame', 'AlternateContent'].includes(ln(c)));
    if (!sh) continue;
    // calcAnchorRectEmu
    let x = -1, y = -1, w = -1, h = -1;
    if (eAnchorType === 'absolute') { if (pos) { x = num(pos.attrs.get('x')); y = num(pos.attrs.get('y')); } }
    else if (aFrom) ({ x, y } = calcCellAnchorEmu(doc, nTab, aFrom));
    if (x >= 0 && y >= 0) {
      if (eAnchorType !== 'twoCell') { if (ext) { w = num(ext.attrs.get('cx')); h = num(ext.attrs.get('cy')); } }
      else if (aTo) {
        const aPoint = calcCellAnchorEmu(doc, nTab, { ...aTo, mnCol: Math.min(aTo.mnCol, doc.MaxCol()), mnRow: Math.min(aTo.mnRow, doc.MaxRow()) });
        w = aPoint.x - x + 1;
        h = aPoint.y - y + 1;
      }
    }
    // a twoCell anchor edited as oneCell or absolute has the shape's own size
    const xfrmExt = findDeep(sh, 'xfrm');
    const cx = num(kid(xfrmExt, 'ext')?.attrs.get('cx')), cy = num(kid(xfrmExt, 'ext')?.attrs.get('cy'));
    if (eAnchorType === 'twoCell' && eEditAs !== 'twoCell' && cx > 0 && cy > 0) { w = cx; h = cy; }
    if (x < 0 || y < 0 || w < 0 || h < 0) continue;
    const aRect = new Rectangle(lclEmuToHmm(x), lclEmuToHmm(y), lclEmuToHmm(x) + Math.max(1, lclEmuToHmm(w)) - 1, lclEmuToHmm(y) + Math.max(1, lclEmuToHmm(h)) - 1);
    const pObj = ImportShape(rCxt, sh, aRect);
    if (!pObj) continue;
    doc.InitDrawLayer().GetPage(nTab)!.InsertObject(pObj);
    // DrawingFragment::onEndElement: the anchor
    if (eEditAs !== 'absolute') ScDrawLayer.SetCellAnchoredFromPosition(pObj, doc, nTab, eEditAs === 'twoCell');
    else ScDrawLayer.SetPageAnchored(pObj);
  }
}

/** ShapeAnchor::calcCellAnchorEmu: a cell's top left with the offset in it (at most the cell's size). */
function calcCellAnchorEmu(doc: ScDocument, nTab: number, rModel: CellAnchorModel): { x: number; y: number } {
  const nCol = Math.min(rModel.mnCol, doc.MaxCol()), nRow = Math.min(rModel.mnRow, doc.MaxRow());
  const aCell = doc.GetMMRect(nCol, nRow, nCol, nRow, nTab);
  // Excel seems to limit the offsets to the bottom/left edge of the cell (less 2 twips)
  const n2TwipInEmu = Math.ceil((2 * 914400) / 1440);
  const x = Math.min(lclHmmToEmu(aCell.Left()) + rModel.mnColOffset, lclHmmToEmu(aCell.Right() + 1) - n2TwipInEmu);
  const y = Math.min(lclHmmToEmu(aCell.Top()) + rModel.mnRowOffset, lclHmmToEmu(aCell.Bottom() + 1) - n2TwipInEmu);
  return { x, y };
}

/** The chart part of a relation (xl/charts/chartN.xml) as a chart model, null when it cannot be read. */
function ImportChartPart(rCxt: DrawingContext, sId: string | undefined): ChartModel | null {
  const rel = sId ? rCxt.rels.get(sId) : undefined;
  const data = rel && !rel.external ? rCxt.bytes(rel.target) : undefined;
  if (!data) return null;
  let root: XmlElement;
  try { root = parseXml(new TextDecoder().decode(data)); } catch { return null; }
  const { doc } = rCxt;
  return ImportChartSpace({ theme: rCxt.theme, createDataSequence: (s, bHidden) => lclCreateDataSequence(doc, s, bHidden) }, root, rCxt.lost);
}

/**
 * A chart's reference (c:f: "Sheet1!$B$2:$B$5", "'My sheet'!$A$1" or a list in parentheses) as
 * the document's data sequence (ScChart2DataProvider with the Excel A1 grammar); null for
 * references the document cannot resolve (other workbooks, names).
 */
export function lclCreateDataSequence(doc: ScDocument, sFormula: string, bIncludeHiddenCells: boolean): ScChart2DataSequence | null {
  let s = sFormula.trim();
  if (s.startsWith('(') && s.endsWith(')')) s = s.slice(1, -1);
  const aRanges: ScRange[] = [];
  const re = /\s*(?:'((?:[^']|'')+)'|([^'!,()[\]]+))!\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?\s*(,|$)/y;
  const col = (c: string) => [...c.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  while (re.lastIndex < s.length) {
    const m = re.exec(s);
    if (!m) return null;
    const nTab = doc.GetTable(m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]!.trim());
    if (nTab < 0) return null;
    const c1 = col(m[3]!), r1 = Number(m[4]) - 1, c2 = m[5] ? col(m[5]) : c1, r2 = m[6] ? Number(m[6]) - 1 : r1;
    if (c1 > doc.MaxCol() || r1 > doc.MaxRow()) return null;
    aRanges.push(new ScRange(Math.min(c1, c2), Math.min(r1, r2), nTab, Math.min(Math.max(c1, c2), doc.MaxCol()), Math.min(Math.max(r1, r2), doc.MaxRow()), nTab));
    if (!m[7]) break;
  }
  return aRanges.length ? new ScChart2DataSequence(doc, aRanges, bIncludeHiddenCells) : null;
}

function findDeep(e: XmlElement | undefined, name: string): XmlElement | undefined {
  if (!e) return undefined;
  for (const c of childElements(e)) {
    if (ln(c) === name) return c;
    const f = findDeep(c, name);
    if (f) return f;
  }
  return undefined;
}

/** The shape contexts (oox::drawingml::ShapeContext, GraphicShapeContext, ConnectorShapeContext) for one shape element. */
function ImportShape(rCxt: DrawingContext, el: XmlElement, aRect: Rectangle): SdrObject | null {
  const { lost, theme } = rCxt;
  let e = el;
  if (ln(e) === 'AlternateContent') {
    // mc:AlternateContent: the choice (shapes of newer versions), else the fallback
    const c = kid(e, 'Choice') ?? kid(e, 'Fallback');
    const inner = c && childElements(c)[0];
    if (!inner) return null;
    e = inner;
  }
  const kind = ln(e);
  if (kind === 'grpSp') { lost.add('Grouped shapes'); return null; }
  if (kind === 'graphicFrame') {
    const gd = findDeep(e, 'graphicData');
    const uri = gd?.attrs.get('uri') ?? '';
    // ChartGraphicDataContext: the chart part of c:chart's r:id
    const pChart = /chart$/.test(uri) ? ImportChartPart(rCxt, kid(gd, 'chart')?.attrs.get('r:id')) : null;
    if (!pChart) { lost.add(/chartex/.test(uri) ? 'Charts of the types new in Excel 2016 (box and whisker, funnel, treemap, waterfall …)' : /chart/.test(uri) ? 'Charts' : /diagram/.test(uri) ? 'SmartArt' : 'OLE objects'); return null; }
    const pObj = new SdrObject(SdrObjKind.OLE2, aRect);
    pObj.mpChart = pChart;
    pObj.maPersistName = rCxt.doc.InitDrawLayer().GetNewPersistName();
    const cNvPr = findDeep(kid(e, 'nvGraphicFramePr'), 'cNvPr');
    if (cNvPr?.attrs.get('name')) pObj.SetName(cNvPr.attrs.get('name')!);
    if (cNvPr?.attrs.get('descr')) pObj.SetDescription(cNvPr.attrs.get('descr')!);
    if (cNvPr?.attrs.get('title')) pObj.SetTitle(cNvPr.attrs.get('title')!);
    if (cNvPr?.attrs.get('hidden') === '1' || cNvPr?.attrs.get('hidden') === 'true') pObj.SetVisible(false);
    return pObj;
  }
  // xdr:nvSpPr / nvPicPr / nvCxnSpPr: the name, description and hidden state
  const cNvPr = findDeep(childElements(e).find((c) => /^nv/.test(ln(c))), 'cNvPr');
  const spPr = kid(e, 'spPr');
  const xfrm = kid(spPr, 'xfrm');
  const bFlipH = xfrm?.attrs.get('flipH') === '1' || xfrm?.attrs.get('flipH') === 'true';
  const bFlipV = xfrm?.attrs.get('flipV') === '1' || xfrm?.attrs.get('flipV') === 'true';
  const nRot = num(xfrm?.attrs.get('rot')) / 60000;
  let pObj: SdrObject;
  if (kind === 'pic') {
    const blip = findDeep(kid(e, 'blipFill'), 'blip');
    const rid = blip?.attrs.get('r:embed');
    const rel = rid ? rCxt.rels.get(rid) : undefined;
    const data = rel && !rel.external ? rCxt.bytes(rel.target) : undefined;
    if (!data) { lost.add(blip?.attrs.get('r:link') || rel?.external ? 'Linked images' : 'Images'); return null; }
    if (kid(kid(e, 'blipFill'), 'srcRect') && Object.values(Object.fromEntries(kid(kid(e, 'blipFill'), 'srcRect')!.attrs)).some((v) => v !== '0')) lost.add('Image cropping');
    if (nRot || bFlipH || bFlipV) lost.add('Rotated and flipped images (shown unrotated)');
    const ext = /\.([a-z0-9]+)$/i.exec(rel!.target)?.[1]?.toLowerCase() ?? '';
    pObj = new SdrObject(SdrObjKind.Graphic, aRect);
    pObj.mpGraphic = { maData: data, maMimeType: MIME_BY_EXT[ext] ?? 'image/png' };
  } else if (kind === 'sp' || kind === 'cxnSp') {
    const style = kid(e, 'style');
    const prst = kid(spPr, 'prstGeom')?.attrs.get('prst') ?? (kind === 'cxnSp' ? 'line' : 'rect');
    let type = `ooxml-${prst}`;
    const custGeom = kid(spPr, 'custGeom');
    const ext = kid(xfrm, 'ext');
    const aGeometry = custGeom ? ImportCustGeom(custGeom, num(ext?.attrs.get('cx')), num(ext?.attrs.get('cy'))) : null;
    if (custGeom) type = aGeometry ? 'ooxml-non-primitive' : 'ooxml-rect';
    else if (prst === 'line' || prst === 'straightConnector1') type = 'line';
    else if (!GetCustomShapeContent(type)) { lost.add(`Shapes of the type "${prst}" (shown as rectangles)`); type = 'ooxml-rect'; }
    const shape: SdrShape = { m_sType: type, m_aFill: null, m_aLine: null };
    if (aGeometry) shape.m_aGeometry = aGeometry;
    // a:avLst: each guide sets the adjustment value of its name
    const names = GetCustomShapeContent(type)?.adjustNames ?? [];
    for (const gd of childElements(kid(kid(spPr, 'prstGeom'), 'avLst') ?? { name: '', attrs: new Map(), children: [] })) {
      const k = names.indexOf(gd.attrs.get('name') ?? ''), v = /^val\s+(-?\d+)/.exec(gd.attrs.get('fmla') ?? '');
      if (k >= 0 && v) (shape.m_aAdjust ??= [])[k] = parseInt(v[1]!, 10);
    }
    // the fill: noFill, solidFill, else the style's fill reference
    const ref = (name: string) => { const r = kid(style, name); return r && r.attrs.get('idx') !== '0' ? GetColor(r, theme) : null; };
    if (type !== 'line') {
      if (kid(spPr, 'noFill')) shape.m_aFill = null;
      else if (kid(spPr, 'solidFill')) shape.m_aFill = GetColor(kid(spPr, 'solidFill'), theme);
      else if (kid(spPr, 'gradFill') || kid(spPr, 'pattFill') || kid(spPr, 'blipFill')) {
        lost.add('Gradient, pattern and picture fills (shown in the fill colour)');
        shape.m_aFill = GetColor(findDeep(kid(spPr, 'gradFill') ?? kid(spPr, 'pattFill'), 'srgbClr') ?? findDeep(kid(spPr, 'gradFill') ?? kid(spPr, 'pattFill'), 'schemeClr'), theme) ?? ref('fillRef');
      } else shape.m_aFill = ref('fillRef');
    }
    const lnEl = kid(spPr, 'ln');
    const lineColor = lnEl && kid(lnEl, 'noFill') ? null : GetColor(kid(lnEl, 'solidFill'), theme) ?? ref('lnRef');
    // EMU to twips: 635 EMU a twip
    if (lineColor) shape.m_aLine = { color: lineColor, width: Math.round(num(lnEl?.attrs.get('w') ?? '9525') / 635) };
    if (kid(lnEl, 'headEnd') && kid(lnEl, 'headEnd')!.attrs.get('type') !== 'none') lost.add('Line ends');
    if (kid(lnEl, 'tailEnd') && kid(lnEl, 'tailEnd')!.attrs.get('type') !== 'none') lost.add('Line ends');
    if (bFlipH) shape.m_bFlipH = true;
    if (bFlipV) shape.m_bFlipV = true;
    if (nRot) shape.m_nRotate = nRot;
    const bodyPr = findDeep(kid(e, 'txBody'), 'bodyPr');
    const anchor = bodyPr?.attrs.get('anchor');
    if (anchor === 't') shape.m_eTextVertAdjust = 'top';
    else if (anchor === 'b') shape.m_eTextVertAdjust = 'bottom';
    pObj = new SdrObject(type === 'line' ? SdrObjKind.Line : SdrObjKind.CustomShape, aRect);
    pObj.mpShape = shape;
    const txBody = kid(e, 'txBody');
    if (txBody) pObj.maText = childElements(txBody).filter((p) => ln(p) === 'p').map((p) => childElements(p).filter((r) => ln(r) === 'r' || ln(r) === 'br' || ln(r) === 'fld').map((r) => (ln(r) === 'br' ? '\n' : textOf(kid(r, 't')))).join('')).join('\n');
  } else return null;
  if (cNvPr) {
    const sName = cNvPr.attrs.get('name');
    if (sName) pObj.SetName(sName);
    const sDescr = cNvPr.attrs.get('descr');
    if (sDescr) pObj.SetDescription(sDescr);
    const sTitle = cNvPr.attrs.get('title');
    if (sTitle) pObj.SetTitle(sTitle);
    if (cNvPr.attrs.get('hidden') === '1' || cNvPr.attrs.get('hidden') === 'true') pObj.SetVisible(false);
  }
  return pObj;
}

