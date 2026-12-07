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
import { ImportShape as ImportXMLShape, type XMLShapeImportContext } from '../../../../xmloff/source/draw/ximpshap.ts';
import { ExportShape as ExportXMLShape, type XMLShapeExportContext } from '../../../../xmloff/source/draw/shapeexport.ts';
import { convertMeasureToMm100, convertMm100ToMeasure } from '../../../../xmloff/source/core/xmluconv.ts';
import { Point, Rectangle } from '../../../../tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '../../../../svx/source/svdraw/svdobj.ts';
import { ScAddress, type SCTAB } from '../../../inc/address.ts';
import { ScDrawObjData } from '../../../inc/userdat.ts';
import { ScRangeStringConverter } from '../../core/tool/rangeutl.ts';
import { ScDrawLayer, SC_LAYER_BACK, SC_LAYER_FRONT, convertMm100ToTwip, convertTwipToMm100 } from '../../core/data/drwlayer.ts';
import type { ScDocument } from '../../core/data/document.ts';

export { convertMeasureToMm100, convertMm100ToMeasure, EXT_BY_MIME } from '../../../../xmloff/source/core/xmluconv.ts';

/** What reading a sheet's shapes needs from the import. */
export interface ScXMLShapeImportContext extends XMLShapeImportContext {
  doc: ScDocument;
}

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

/** xmloff's shape contexts, with SdXMLObjectShapeContext for a chart's draw:object. */
function ImportShape(rCxt: ScXMLShapeImportContext, el: XmlElement): SdrObject | null {
  return ImportXMLShape({
    ...rCxt,
    object: (pObject, aRect) => {
      const pChart = ImportChartObject(rCxt, pObject);
      if (!pChart) return null;
      const pObj = new SdrObject(SdrObjKind.OLE2, aRect);
      pObj.mpChart = pChart;
      pObj.maPersistName = pObject.attrs.get('xlink:href')?.replace(/^\.\//, '').replace(/\/$/, '') ?? '';
      return pObj;
    },
  }, el);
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

// ---- export ----

/** What writing a sheet's shapes needs from the export. */
export interface ScXMLShapeExportContext extends Omit<XMLShapeExportContext, 'object'> {
  doc: ScDocument;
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
  let sAttrs = `${sAnchor} draw:z-index="${nZ}"`;
  // ScXMLShapeExport::onExport
  if (pObj.GetLayer() === SC_LAYER_BACK) sAttrs += ' table:table-background="true"';
  return ExportXMLShape({ ...rCxt, object: (p) => (p.mpChart ? ExportChartObject(rCxt, p) : '') }, pObj, aSnap, sAttrs);
}

/** XMLShapeExport::ImpExportOLE2Shape: the chart's object with the ranges it shows (draw:notify-on-update-of-ranges). */
function ExportChartObject(rCxt: ScXMLShapeExportContext, pObj: SdrObject): string {
  const pConv = new ScChart2DataProvider(rCxt.doc);
  const aRanges: string[] = [];
  for (const q of pObj.mpChart!.GetDataSequences()) {
    const sRepr = q.getSourceRangeRepresentation();
    if (!sRepr) continue;
    const sXML = pConv.convertRangeToXML(sRepr);
    for (const r of sXML.split(' ')) if (r && !aRanges.includes(r)) aRanges.push(r);
  }
  const sNotify = aRanges.length ? ` draw:notify-on-update-of-ranges="${escapeXml(aRanges.join(' '))}"` : '';
  const href = rCxt.object(pObj);
  return href
    ? `<draw:object${sNotify} xlink:href="./${escapeXml(href)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>`
    : `<draw:object${sNotify}>${ExportChartFlat(pObj.mpChart!, pConv)}</draw:object>`;
}
