// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/table/tableproperties.cxx reduced
// @upstream oox/source/drawingml/table/tablecontext.cxx reduced
// @upstream oox/source/drawingml/table/tablerowcontext.cxx reduced
// @upstream oox/source/drawingml/table/tablestylelistfragmenthandler.cxx reduced
// TableProperties::pushToPropSet: a DrawingML table (a:tbl) made into a table object: its columns
// (a:tblGrid) and rows with their sizes, the cells with the items of the table's style (its own
// a:tableStyle, the one of its id in tableStyles.xml, or a predefined one) and their own, their
// text, and the merged cells. As upstream, the style's effect is the cells' own formatting. The last
// column and row are those a merged cell reaches; the cells are merged after they are filled.
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { Rectangle, Size } from '../../../../tools/source/generic/gen.ts';
import type { OutlinerParaObject } from '../../../../editeng/source/outliner/outlobj.ts';
import { SdrTableObj, type SdrTableHost } from '../../../../svx/source/table/svdotable.ts';
import type { CellItems } from '../../../../svx/source/table/tabledesign.ts';
import { CreateTableStyle } from './predefined-table-styles.ts';
import { pushToXCell, readTableFlags, type TableStyleContext } from './tablecell.ts';

const ln = (e: XmlElement): string => e.name.replace(/^.*:/, '');
const kids = (e: XmlElement | undefined, name: string): XmlElement[] => (e ? childElements(e).filter((c) => ln(c) === name) : []);
const kid = (e: XmlElement | undefined, name: string): XmlElement | undefined => kids(e, name)[0];
const int = (e: XmlElement, k: string): number => { const n = parseInt(e.attrs.get(k) ?? '0', 10); return Number.isFinite(n) ? n : 0; };
const bool = (e: XmlElement, k: string): boolean => e.attrs.get(k) === '1' || e.attrs.get(k) === 'true';

/** What reading tables needs from the import. */
export interface TableImportContext extends TableStyleContext {
  /** tableStyles.xml's root (a:tblStyleLst). */
  tableStyles: XmlElement | undefined;
  /** The text of a cell (null for none) and the items its paragraphs' level gives it, over those of the table's style. */
  text: (txBody: XmlElement | undefined, rStyle: Readonly<CellItems>) => { pText: OutlinerParaObject | null; aItems: CellItems };
}

/** TableProperties::getUsedTableStyle: the a:tblStyle of a table, null for none. */
function getUsedTableStyle(rCxt: TableImportContext, tblPr: XmlElement | undefined): XmlElement | null {
  const own = kid(tblPr, 'tableStyle');
  if (own) return own;
  const sId = kid(tblPr, 'tableStyleId')?.children.filter((c) => typeof c === 'string').join('').trim();
  if (!sId) return null;
  // if the pptx just has table style id, but no table style content, we will create the table style ourselves
  return kids(rCxt.tableStyles, 'tblStyle').find((s) => s.attrs.get('styleId')?.toUpperCase() === sId.toUpperCase()) ?? CreateTableStyle(sId);
}

/** TableContext and TableProperties::pushToPropSet: a graphic frame's a:tbl at a rectangle; null for a table without cells. */
export function ImportTable(rCxt: TableImportContext, pHost: SdrTableHost | null, tbl: XmlElement, aFrame: Rectangle): SdrTableObj | null {
  const aGrid = kids(kid(tbl, 'tblGrid'), 'gridCol').map((c) => int(c, 'w'));
  const aRows = kids(tbl, 'tr');
  const aCells = aRows.map((r) => kids(r, 'tc'));
  const nCols = Math.max(aGrid.length, ...aCells.map((r) => r.length));
  if (!aRows.length || nCols < 1) return null;
  // tdf#90403 PowerPoint ignores a:ext cx and cy values of p:xfrm, and uses real table width and height
  const nWidth = aGrid.reduce((n, w) => n + Math.max(0, w), 0), nHeight = aRows.reduce((n, r) => n + Math.max(0, int(r, 'h')), 0);
  const aRect = Rectangle.FromPointSize(aFrame.TopLeft(), new Size(nWidth ? Math.round(nWidth / 360) : aFrame.GetWidth(), nHeight ? Math.round(nHeight / 360) : aFrame.GetHeight()));
  const pObj = new SdrTableObj(pHost, aRect, nCols, aRows.length);
  pObj.SetRectangle(aRect);
  const xModel = pObj.getTable();
  aGrid.forEach((w, n) => { if (w > 0) xModel.getColumn(n).setWidth(Math.trunc(w / 360)); });
  aRows.forEach((r, n) => { const h = int(r, 'h'); if (h > 0) xModel.getRow(n).setHeight(Math.trunc(h / 360)); });
  const tblPr = kid(tbl, 'tblPr');
  const rFlags = readTableFlags(tblPr, rCxt.theme), rStyle = getUsedTableStyle(rCxt, tblPr);
  const aMerges: [number, number, number, number][] = [];
  aRows.forEach((_r, nRow) => aCells[nRow]!.forEach((tc, nColumn) => {
    if (bool(tc, 'hMerge') || bool(tc, 'vMerge')) return;
    const nColSpan = Math.max(1, Math.min(int(tc, 'gridSpan') || 1, nCols - nColumn)), nRowSpan = Math.max(1, Math.min(int(tc, 'rowSpan') || 1, aRows.length - nRow));
    if (nColSpan > 1 || nRowSpan > 1) aMerges.push([nColumn, nRow, nColSpan, nRowSpan]);
    const { aItems, aTextStyle } = pushToXCell(rCxt, tc, rStyle, rFlags, { nColumn, nLastCol: nColumn + nColSpan - 1, nMaxColumn: nCols - 1, nRow, nLastRow: nRow + nRowSpan - 1, nMaxRow: aRows.length - 1 });
    const t = rCxt.text(kid(tc, 'txBody'), aTextStyle);
    const pCell = xModel.getCell(nColumn, nRow)!;
    pCell.SetCellItems({ ...aItems, ...t.aItems });
    if (t.pText) pCell.SetOutlinerParaObject(t.pText);
  }));
  for (const [nCol, nRow, nColSpan, nRowSpan] of aMerges) if (!xModel.getCell(nCol, nRow)!.isMerged()) xModel.merge(nCol, nRow, nColSpan, nRowSpan);
  return pObj;
}
