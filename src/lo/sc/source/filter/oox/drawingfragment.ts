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
// cells), with their name, description and hidden state, read by oox's shape contexts
// (oox/source/drawingml/shape.ts). Reduced: what those leave out, other graphic frames (OLE
// objects, SmartArt, the chart types of Excel 2016) and the 90 degree rotation correction of the
// anchor are left out and reported.
import { childElements, parseXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { ImportChartSpace } from '../../../../oox/source/drawingml/chart/chartspaceconverter.ts';
import type { ChartModel } from '../../../../chart2/source/model/main/ChartModel.ts';
import { ScRange } from '../../../inc/address.ts';
import { ScChart2DataSequence } from '../../ui/unoobj/chart2uno.ts';
import type { ThemeColors } from '../../../../oox/source/drawingml/color.ts';
import { findDeep, ImportShape as ImportDrawingMLShape } from '../../../../oox/source/drawingml/shape.ts';
import { Rectangle } from '../../../../tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '../../../../svx/source/svdraw/svdobj.ts';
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

/** The shape contexts (oox's ImportShape), with ChartGraphicDataContext for a chart's graphic frame. */
function ImportShape(rCxt: DrawingContext, el: XmlElement, aRect: Rectangle): SdrObject | null {
  return ImportDrawingMLShape({
    ...rCxt,
    graphicFrame: (e, aFrameRect) => {
      const gd = findDeep(e, 'graphicData');
      // ChartGraphicDataContext: the chart part of c:chart's r:id
      const pChart = /chart$/.test(gd?.attrs.get('uri') ?? '') ? ImportChartPart(rCxt, kid(gd, 'chart')?.attrs.get('r:id')) : null;
      if (!pChart) return null;
      const pObj = new SdrObject(SdrObjKind.OLE2, aFrameRect);
      pObj.mpChart = pChart;
      pObj.maPersistName = rCxt.doc.InitDrawLayer().GetNewPersistName();
      return pObj;
    },
  }, el, aRect);
}
