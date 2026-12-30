// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/export/shapes.cxx partial
// ShapeExport::WriteTableShape, WriteTable, WriteTableCellProperties, WriteTableCellBorders and
// WriteBorderLine: a table object as a graphic frame with its a:tbl. As upstream, the design's
// effect is written as the cells' own formatting, without a table style. Differences: a column's
// width and a row's height are those of the layout (upstream those set, which a row growing with
// its text exceeds), and a cell merged below a wider one repeats that one's gridSpan (and beside a
// taller one its rowSpan), as PowerPoint writes them. Left out: the shape's effects.
import { SdrTextVertAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import type { SvxBorderLine } from '../../../svx/source/table/tabledesign.ts';
import type { Cell } from '../../../svx/source/table/cell.ts';
import type { SdrTableObj } from '../../../svx/source/table/svdotable.ts';
import { WriteNonVisualDrawingProperties } from './shapes.ts';

const convertHmmToEmu = (n: number): number => Math.round(n * 360);
const WriteSolidFill = (c: string, nAlpha = 100000): string => `<a:solidFill><a:srgbClr val="${c.replace('#', '').toUpperCase()}"${nAlpha < 100000 ? `><a:alpha val="${nAlpha}"/></a:srgbClr>` : '/>'}</a:solidFill>`;

/** WriteBorderLine */
function WriteBorderLine(sElement: string, rBorderLine: SvxBorderLine | null | undefined): string {
  // While importing the table cell border line width, it converts EMU->Hmm then divided result by 2.
  // To get original value of LineWidth need to multiple by 2.
  const nBorderWidth = rBorderLine ? convertHmmToEmu(rBorderLine.nWidth * 2) : 0;
  if (!rBorderLine || nBorderWidth <= 0) return `<a:${sElement}><a:noFill/></a:${sElement}>`;
  const sBorderStyle = { solid: 'solid', dotted: 'dot', dashed: 'dash', 'dash-dot': 'dashDot', 'dash-dot-dot': 'sysDashDotDot' }[rBorderLine.eStyle as string] ?? 'solid';
  return `<a:${sElement} w="${nBorderWidth}">${WriteSolidFill(rBorderLine.aColor)}<a:prstDash val="${sBorderStyle}"/></a:${sElement}>`;
}

/** WriteTableCellProperties */
function WriteTableCellProperties(pCell: Cell): string {
  const r = pCell.GetItemSet();
  const sAnchor = r.SDRATTR_TEXT_VERTADJUST === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? 'ctr' : r.SDRATTR_TEXT_VERTADJUST === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? 'b' : 't';
  const sVert = r.SDRATTR_TABLE_TEXT_ROTATION === 270 ? ' vert="vert"' : r.SDRATTR_TABLE_TEXT_ROTATION === 90 ? ' vert="vert270"' : '';
  const b = r.SDRATTR_TABLE_BORDER;
  return `<a:tcPr anchor="${sAnchor}"${sVert} marL="${convertHmmToEmu(pCell.GetTextLeftDistance())}" marR="${convertHmmToEmu(pCell.GetTextRightDistance())}" marT="${convertHmmToEmu(pCell.GetTextUpperDistance())}" marB="${convertHmmToEmu(pCell.GetTextLowerDistance())}">`
    + WriteBorderLine('lnL', b?.pLeft) + WriteBorderLine('lnR', b?.pRight) + WriteBorderLine('lnT', b?.pTop) + WriteBorderLine('lnB', b?.pBottom)
    + (r.XATTR_FILLCOLOR ? WriteSolidFill(r.XATTR_FILLCOLOR, Math.round((100 - (r.XATTR_FILLTRANSPARENCE ?? 0)) * 1000)) : '<a:noFill/>')
    + '</a:tcPr>';
}

/** WriteTable: the a:tbl; rText gives a cell's paragraphs (a:p). */
function WriteTable(pObj: SdrTableObj, rText: (pCell: Cell) => string): string {
  const xTable = pObj.getTable(), rLayouter = pObj.getTableLayouter();
  const nRowCount = xTable.getRowCount(), nColumnCount = xTable.getColumnCount();
  let s = '<a:tbl><a:tblPr/><a:tblGrid>';
  for (let x = 0; x < nColumnCount; x++) s += `<a:gridCol w="${convertHmmToEmu(rLayouter.getColumnWidth(x))}"/>`;
  s += '</a:tblGrid>';
  // map for holding the merged cells with their parent's place and spans
  const mergedCellMap = new Map<number, { nColumn: number; nRow: number; nColSpan: number; nRowSpan: number }>();
  for (let nRow = 0; nRow < nRowCount; nRow++) {
    s += `<a:tr h="${convertHmmToEmu(rLayouter.getRowHeight(nRow))}">`;
    for (let nColumn = 0; nColumn < nColumnCount; nColumn++) {
      const xCell = xTable.getCell(nColumn, nRow)!;
      const nColSpan = xCell.getColumnSpan(), nRowSpan = xCell.getRowSpan();
      let sAttrs = '';
      if (!xCell.isMerged()) {
        if (nColSpan > 1) sAttrs += ` gridSpan="${nColSpan}"`;
        if (nRowSpan > 1) sAttrs += ` rowSpan="${nRowSpan}"`;
        if (sAttrs) for (let y = nRow; y < nRow + nRowSpan; y++) for (let x = nColumn; x < nColumn + nColSpan; x++) mergedCellMap.set(y * nColumnCount + x, { nColumn, nRow, nColSpan, nRowSpan });
      } else {
        // it a merged cell to some parent cell; find the parent cell for the current cell at hand
        const it = mergedCellMap.get(nRow * nColumnCount + nColumn);
        if (it && nColumn === it.nColumn) sAttrs = `${it.nColSpan > 1 ? ` gridSpan="${it.nColSpan}"` : ''} vMerge="1"`;
        else if (it && nRow === it.nRow) sAttrs = `${it.nRowSpan > 1 ? ` rowSpan="${it.nRowSpan}"` : ''} hMerge="1"`;
        else if (it) sAttrs = ' hMerge="1" vMerge="1"';
      }
      s += `<a:tc${sAttrs}><a:txBody><a:bodyPr/><a:lstStyle/>${rText(xCell)}</a:txBody>${WriteTableCellProperties(xCell)}</a:tc>`;
    }
    s += '</a:tr>';
  }
  return `${s}</a:tbl>`;
}

/** ShapeExport::WriteTableShape; nvPr is what the application's non-visual properties hold (p:ph). */
export function WriteTableShape(ns: string, pObj: SdrTableObj, nId: number, nIndex: number, rText: (pCell: Cell) => string, nvPr = ''): string {
  // (the layout first: it gives the cells their design's items)
  const r = pObj.GetSnapRect();
  return `<${ns}:graphicFrame><${ns}:nvGraphicFramePr>${WriteNonVisualDrawingProperties(ns, pObj, nId, `Table ${nIndex}`)}<${ns}:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></${ns}:cNvGraphicFramePr>`
    + `${ns === 'p' ? `<p:nvPr>${nvPr}</p:nvPr>` : ''}</${ns}:nvGraphicFramePr>`
    + `<${ns}:xfrm><a:off x="${convertHmmToEmu(r.Left())}" y="${convertHmmToEmu(r.Top())}"/><a:ext cx="${convertHmmToEmu(r.GetWidth())}" cy="${convertHmmToEmu(r.GetHeight())}"/></${ns}:xfrm>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">${WriteTable(pObj, rText)}</a:graphicData></a:graphic></${ns}:graphicFrame>`;
}
