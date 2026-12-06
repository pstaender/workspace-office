// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/xeescher.cxx partial
// @upstream sc/source/filter/xcl97/xcl97rec.cxx partial
// XclExpComments: the notes of a sheet as the comments part (authors sorted, as upstream) and the
// legacy VML drawing with one note shape per comment that Excel needs to show them (VmlCommentExporter
// in oox/source/export/vmlexport.cxx, reduced to the shape, its anchor and visibility), and the
// drawing part of the sheet's drawing objects (XclObjAny::SaveXml with WriteFromTo and GetEditAs,
// XclExpImgData for pictures, oox's ShapeExport reduced to preset or own geometry, solid fill,
// outline, flips, rotation and plain text) with charts (XclExpChartObj: a graphic frame of the
// chart part, written by oox's ChartExport). The note's date has no place in the format; OLE
// objects, controls, line ends and text formatting are not written.
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import type { ScPostIt } from '../../core/data/postit.ts';
import { FormatOoxAddress } from '../oox/addressconverter.ts';
import { WriteText } from './xecontent.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScAnchorType, ScDrawLayer } from '../../core/data/drwlayer.ts';
import { Rectangle } from '../../../../tools/source/generic/gen.ts';
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { GetCustomShapeContent, GetOOXMLPresetGeometry } from '../../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { WriteCustGeom } from '../../../../oox/source/drawingml/customshapegeometry.ts';
import type { ChartModel, XDataSequence } from '../../../../chart2/source/model/main/ChartModel.ts';
import { ScChart2DataSequence } from '../../ui/unoobj/chart2uno.ts';
import { ScColToAlpha } from '../../../inc/address.ts';
import { ShapePaths } from '../../../../svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';

export interface XclExpNote { nCol: number; nRow: number; pNote: ScPostIt }

/** The comments part. */
export function SaveCommentsXml(aNotes: XclExpNote[]): string {
  const aAuthors = [...new Set(aNotes.map((n) => n.pNote.GetAuthor()))].sort();
  let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors>';
  for (const a of aAuthors) s += `<author>${escapeXml(a)}</author>`;
  s += '</authors><commentList>';
  for (const n of aNotes) {
    s += `<comment ref="${FormatOoxAddress(n.nCol, n.nRow)}" authorId="${aAuthors.indexOf(n.pNote.GetAuthor())}"><text><r>${WriteText(n.pNote.GetText())}</r></text></comment>`;
  }
  return `${s}</commentList></comments>`;
}

/** The VML drawing of the notes (nShapeIdBase: the drawing's shape id block, 1024 per sheet). */
export function SaveCommentsVml(aNotes: XclExpNote[], nDrawing: number): string {
  let s = '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">'
    + `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${nDrawing}"/></o:shapelayout>`
    + '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>';
  aNotes.forEach((n, i) => {
    const vis = n.pNote.IsCaptionShown() ? 'visible' : 'hidden';
    s += `<v:shape id="_x0000_s${nDrawing * 1024 + i + 1}" type="#_x0000_t202" style="position:absolute;margin-left:59.25pt;margin-top:1.5pt;width:108pt;height:59.25pt;z-index:${i + 1};visibility:${vis}" fillcolor="#ffffe1" o:insetmode="auto">`
      + '<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>'
      + `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${n.nCol + 1}, 15, ${Math.max(0, n.nRow - 1)}, 2, ${n.nCol + 3}, 15, ${n.nRow + 3}, 16</x:Anchor><x:AutoFill>False</x:AutoFill>`
      + `<x:Row>${n.nRow}</x:Row><x:Column>${n.nCol}</x:Column>${n.pNote.IsCaptionShown() ? '<x:Visible/>' : ''}</x:ClientData></v:shape>`;
  });
  return `${s}</xml>`;
}

// ---- the drawing objects (XclExpObjectManager, XclObjAny::SaveXml, XclExpImgData) ----

/** A picture of the drawing part: its bytes and the media part's extension. */
export interface XclExpMedia { aData: Uint8Array; aExt: string; aMime: string }

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
  'image/tiff': 'tiff', 'image/webp': 'webp', 'image/x-wmf': 'wmf', 'image/x-emf': 'emf',
};
const emu = (nHmm: number) => Math.round(nHmm * 360);
const color = (c: string) => c.replace(/^#/, '').toUpperCase();

/**
 * XclObjAny::WriteFromTo: the cell and offset (EMU) of a rectangle's corner, from the cell it is in
 * (ScDocument::GetRange) to the one of its bottom right corner.
 */
function WriteFromTo(rDoc: ScDocument, nTab: number, aLocation: Rectangle): string {
  const aRange = rDoc.GetRange(nTab, aLocation);
  const aStart = rDoc.GetMMRect(aRange.aStart.Col(), aRange.aStart.Row(), aRange.aStart.Col(), aRange.aStart.Row(), nTab);
  const aEnd = rDoc.GetMMRect(aRange.aEnd.Col(), aRange.aEnd.Row(), aRange.aEnd.Col(), aRange.aEnd.Row(), nTab);
  const vertex = (tag: string, nCol: number, nColOff: number, nRow: number, nRowOff: number) =>
    `<xdr:${tag}><xdr:col>${nCol}</xdr:col><xdr:colOff>${Math.max(0, emu(nColOff))}</xdr:colOff><xdr:row>${nRow}</xdr:row><xdr:rowOff>${Math.max(0, emu(nRowOff))}</xdr:rowOff></xdr:${tag}>`;
  return vertex('from', aRange.aStart.Col(), aLocation.Left() - aStart.Left(), aRange.aStart.Row(), aLocation.Top() - aStart.Top())
    + vertex('to', aRange.aEnd.Col(), aLocation.Right() + 1 - aEnd.Left(), aRange.aEnd.Row(), aLocation.Bottom() + 1 - aEnd.Top());
}

/** GetEditAs: the anchor's editAs for the object's anchor type. */
function GetEditAs(pObj: SdrObject): string {
  switch (ScDrawLayer.GetAnchorType(pObj)) {
    case ScAnchorType.SCA_CELL: return 'oneCell';
    case ScAnchorType.SCA_CELL_RESIZE: return 'twoCell';
    default: return 'absolute';
  }
}

/**
 * The drawing part of a sheet (xdr:wsDr) with a twoCellAnchor per object: pictures as xdr:pic
 * (their media through fnMedia, which gives the relation id), shapes as xdr:sp with their preset
 * or own geometry (ShapeExport::WriteCustomShape), fill, outline, flips, rotation and text.
 * Null when the sheet has no objects.
 */
/**
 * A chart's data sequence as an Excel reference ("Sheet1!$B$2:$B$5", quoted sheet names, a list
 * of ranges in parentheses); null for data that is not the document's (XclExpChSourceLink).
 */
export function XclChartReference(rDoc: ScDocument, q: XDataSequence): string | null {
  if (!(q instanceof ScChart2DataSequence) || !q.m_aRanges.length) return null;
  const aRefs = q.m_aRanges.map((r) => {
    const sTab = rDoc.GetName(r.aStart.Tab()) ?? '';
    const sQuoted = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(sTab) && !/^[A-Za-z]{1,3}\d+$/.test(sTab) ? sTab : `'${sTab.replace(/'/g, "''")}'`;
    const a = (c: number, row: number) => `$${ScColToAlpha(c)}$${row + 1}`;
    const s1 = a(r.aStart.Col(), r.aStart.Row()), s2 = a(r.aEnd.Col(), r.aEnd.Row());
    return `${sQuoted}!${s1 === s2 ? s1 : `${s1}:${s2}`}`;
  });
  return aRefs.length === 1 ? aRefs[0]! : `(${aRefs.join(',')})`;
}

export function SaveDrawingXml(rDoc: ScDocument, nTab: number, fnMedia: (m: XclExpMedia) => string, fnChart: (m: ChartModel) => string = () => ''): string | null {
  const pPage = rDoc.GetDrawLayer()?.GetPage(nTab);
  if (!pPage || !pPage.GetObjCount()) return null;
  rDoc.SetDrawPageSize(nTab);
  let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">';
  let nId = 0;
  for (const pObj of pPage) {
    const id = ++nId + 1;
    const aSnap = pObj.GetSnapRect();
    const cNvPr = `<xdr:cNvPr id="${id}" name="${escapeXml(pObj.GetName() || (pObj.mpGraphic ? `Image ${nId}` : pObj.mpChart ? `Chart ${nId}` : `Shape ${nId}`))}"${pObj.GetDescription() ? ` descr="${escapeXml(pObj.GetDescription())}"` : ''}${pObj.GetTitle() ? ` title="${escapeXml(pObj.GetTitle())}"` : ''}${pObj.IsVisible() ? '' : ' hidden="1"'}/>`;
    let shapeXml: string;
    const g = pObj.mpGraphic;
    if (pObj.mpChart) {
      // XclExpChartObj::SaveXml: the graphic frame of the chart part
      const rid = fnChart(pObj.mpChart);
      if (!rid) continue;
      shapeXml = `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>${cNvPr}<xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>`
        + `<xdr:xfrm><a:off x="${emu(aSnap.Left())}" y="${emu(aSnap.Top())}"/><a:ext cx="${emu(aSnap.GetWidth())}" cy="${emu(aSnap.GetHeight())}"/></xdr:xfrm>`
        + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
    } else if (g) {
      const aExt = EXT_BY_MIME[g.maMimeType] ?? 'png';
      const rid = fnMedia({ aData: g.maData, aExt, aMime: g.maMimeType });
      shapeXml = `<xdr:pic><xdr:nvPicPr>${cNvPr}<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
        + `<xdr:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
        + `<xdr:spPr><a:xfrm><a:off x="${emu(aSnap.Left())}" y="${emu(aSnap.Top())}"/><a:ext cx="${emu(aSnap.GetWidth())}" cy="${emu(aSnap.GetHeight())}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
    } else if (pObj.mpShape) {
      const sh = pObj.mpShape;
      const r = pObj.GetLogicRect();
      const w = r.GetWidth(), h = r.GetHeight();
      const bLine = sh.m_sType === 'line';
      const prst = bLine ? 'line' : GetOOXMLPresetGeometry(sh.m_sType);
      const names = GetCustomShapeContent(sh.m_sType)?.adjustNames ?? [];
      const av = sh.m_sType.startsWith('ooxml-') && sh.m_aAdjust ? sh.m_aAdjust.map((v, k) => (v === undefined || !names[k] ? '' : `<a:gd name="${names[k]}" fmla="val ${Math.round(v)}"/>`)).join('') : '';
      const xf = `${sh.m_nRotate ? ` rot="${Math.round(sh.m_nRotate * 60000)}"` : ''}${sh.m_bFlipH ? ' flipH="1"' : ''}${sh.m_bFlipV ? ' flipV="1"' : ''}`;
      const fill = !bLine && sh.m_aFill ? `<a:solidFill><a:srgbClr val="${color(sh.m_aFill)}"/></a:solidFill>` : '<a:noFill/>';
      const ln = sh.m_aLine ? `<a:ln w="${Math.round(sh.m_aLine.width * 635)}"><a:solidFill><a:srgbClr val="${color(sh.m_aLine.color)}"/></a:solidFill></a:ln>` : '<a:ln><a:noFill/></a:ln>';
      // a shape without an OOXML preset is written as its outline (ShapeExport::WriteCustomPolygon)
      const own = !bLine && (!!sh.m_aGeometry || (prst === 'rect' && !['rectangle', 'ooxml-rect', 'rect'].includes(sh.m_sType)));
      const geomXml = own ? WriteCustGeom(ShapePaths(sh, emu(w), emu(h)), emu(w), emu(h)) : `<a:prstGeom prst="${prst}"><a:avLst>${av}</a:avLst></a:prstGeom>`;
      const anchor = sh.m_eTextVertAdjust === 'top' ? 't' : sh.m_eTextVertAdjust === 'bottom' ? 'b' : 'ctr';
      const text = pObj.maText ? `<xdr:txBody><a:bodyPr vertOverflow="clip" wrap="square" anchor="${anchor}"/><a:lstStyle/>${pObj.maText.split('\n').map((l) => `<a:p><a:pPr algn="ctr"/>${l ? `<a:r><a:t>${escapeXml(l)}</a:t></a:r>` : ''}</a:p>`).join('')}</xdr:txBody>` : '';
      const cx = aSnap.Left() + aSnap.GetWidth() / 2, cy = aSnap.Top() + aSnap.GetHeight() / 2;
      shapeXml = bLine
        ? `<xdr:cxnSp macro=""><xdr:nvCxnSpPr>${cNvPr}<xdr:cNvCxnSpPr/></xdr:nvCxnSpPr><xdr:spPr><a:xfrm${xf}><a:off x="${emu(cx - w / 2)}" y="${emu(cy - h / 2)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>${geomXml}${ln}</xdr:spPr></xdr:cxnSp>`
        : `<xdr:sp macro="" textlink=""><xdr:nvSpPr>${cNvPr}<xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm${xf}><a:off x="${emu(cx - w / 2)}" y="${emu(cy - h / 2)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>${geomXml}${fill}${ln}</xdr:spPr>${text}</xdr:sp>`;
    } else continue;
    // the anchor is the unrotated rectangle's (XclObjAny::WriteFromTo for rotated shapes)
    const r = pObj.mpShape?.m_nRotate ? (() => {
      const lr = pObj.GetLogicRect(), c = aSnap.Center();
      return new Rectangle(c.X() - Math.trunc(lr.GetWidth() / 2), c.Y() - Math.trunc(lr.GetHeight() / 2), c.X() - Math.trunc(lr.GetWidth() / 2) + lr.GetWidth() - 1, c.Y() - Math.trunc(lr.GetHeight() / 2) + lr.GetHeight() - 1);
    })() : aSnap;
    s += `<xdr:twoCellAnchor editAs="${GetEditAs(pObj)}">${WriteFromTo(rDoc, nTab, r)}${shapeXml}<xdr:clientData/></xdr:twoCellAnchor>`;
  }
  return `${s}</xdr:wsDr>`;
}
