// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/table/XMLTableImport.cxx reduced
// @upstream xmloff/source/draw/ximpshap.cxx partial
// The import of a drawing table (SdXMLTableShapeContext with XMLTableImportContext, the row and
// cell contexts): table:table in a draw:frame read into an SdrTableObj, its columns and rows with
// their automatic styles, its cells with theirs, the merged cells (merged when the table is read),
// the table design it names and the styles it uses of it; and the table designs of the document's
// styles (XMLTableTemplateContext, XMLTableImport::finishStyles) with their cell styles.
// Reduced: Writer's cell styles are left out; a gradient, hatch or bitmap fill of a cell is
// reported and shown in the fill's colour (without one: not filled).
import { child, childElements, type XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100 } from '../core/xmluconv.ts';
import { ImportBorder } from '../style/bordrhdl.ts';
import type { Rectangle } from '../../../tools/source/generic/gen.ts';
import type { OutlinerParaObject } from '../../../editeng/source/outliner/outlobj.ts';
import { SdrTextVertAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import { SdrTableObj, type SdrTableHost } from '../../../svx/source/table/svdotable.ts';
import { CellStyleSheet, EMPTY_BOX, TABLE_STYLE_ELEMENTS, TableDesignStyle, type CellItems, type SvxBorderLine, type SvxBoxLines, type TableDesignFamily, type TableStyleElementName } from '../../../svx/source/table/tabledesign.ts';

/** What reading tables needs from the import. */
export interface XMLTableImportCxt {
  /** A style's element by family (table-column, table-row, table-cell) and name. */
  style: (sFamily: string, sName: string | undefined) => XmlElement | undefined;
  /** The character and paragraph items of a style (its style:text-properties and style:paragraph-properties). */
  textItems: (pStyle: XmlElement) => CellItems;
  /** The text of a cell, null for none. */
  text: (pCell: XmlElement) => OutlinerParaObject | null;
  designs: TableDesignFamily;
  lost: Set<string>;
}

const attr = (e: XmlElement | undefined, n: string): string | undefined => e?.attrs.get(n);

/** One line of fo:border: undefined without a value, null for none. */
function BorderLine(v: string | undefined): SvxBorderLine | null | undefined {
  const b = ImportBorder(v);
  if (!b) return b;
  // the width in 1/100 mm (not through twips, which would change a hairline's)
  const sWidth = v!.split(/\s+/).find((s) => /^[\d.]+(cm|mm|in|inch|pt|pc|px)$/.test(s));
  const eStyle = b.style === 'fine-dashed' ? 'dashed' : b.style === 'double-thin' || b.style === 'thin-thick' || b.style === 'thick-thin' ? 'double' : b.style ?? 'solid';
  return { nWidth: Math.max(1, convertMeasureToMm100(sWidth) ?? Math.round((b.width * 127) / 72)), aColor: b.color, eStyle };
}

/**
 * XMLCellImportPropertyMapper with the cell's properties (getCellPropertiesMap): fill, borders,
 * padding, vertical alignment and rotation, which LibreOffice writes into graphic properties
 * (loext:graphic-properties) and paragraph properties, and other programs into table cell properties.
 */
export function ImportCellItems(rCxt: Pick<XMLTableImportCxt, 'textItems' | 'lost'>, pStyle: XmlElement): CellItems {
  const aProps = childElements(pStyle).filter((e) => /:(table-cell|graphic|paragraph)-properties$/.test(e.name));
  const prop = (sKey: string): string | undefined => { for (const e of aProps) { const v = attr(e, sKey); if (v !== undefined) return v; } return undefined; };
  const r: CellItems = { ...rCxt.textItems(pStyle) };
  // the fill
  const sBack = prop('fo:background-color'), sFill = prop('draw:fill'), sColor = prop('draw:fill-color');
  if (sBack) r.XATTR_FILLCOLOR = sBack === 'transparent' ? null : sBack.toLowerCase();
  if (sFill === 'none') r.XATTR_FILLCOLOR = null;
  else if (sColor) r.XATTR_FILLCOLOR = sColor.toLowerCase();
  else if (sFill && sFill !== 'solid' && !sBack) r.XATTR_FILLCOLOR = null;
  if (sFill && sFill !== 'none' && sFill !== 'solid') rCxt.lost.add('Gradient, hatch and bitmap fills (shown in the fill colour)');
  const sOpacity = prop('draw:opacity');
  if (sOpacity && Number.isFinite(parseFloat(sOpacity))) r.XATTR_FILLTRANSPARENCE = Math.round(100 - parseFloat(sOpacity));
  // the borders
  const aAll = BorderLine(prop('fo:border'));
  const [pLeft, pRight, pTop, pBottom] = ['left', 'right', 'top', 'bottom'].map((s) => BorderLine(prop(`fo:border-${s}`)));
  if ([aAll, pLeft, pRight, pTop, pBottom].some((b) => b !== undefined)) {
    const side = (b: SvxBorderLine | null | undefined): SvxBorderLine | null => (b !== undefined ? b : aAll) ?? null;
    r.SDRATTR_TABLE_BORDER = { ...EMPTY_BOX, pLeft: side(pLeft), pRight: side(pRight), pTop: side(pTop), pBottom: side(pBottom) } satisfies SvxBoxLines;
  }
  // the distances of the text
  const nAll = convertMeasureToMm100(prop('fo:padding'));
  const dist = (s: string): number | undefined => convertMeasureToMm100(prop(`fo:padding-${s}`)) ?? nAll;
  const nL = dist('left'), nR = dist('right'), nT = dist('top'), nB = dist('bottom');
  if (nL !== undefined) r.SDRATTR_TEXT_LEFTDIST = nL;
  if (nR !== undefined) r.SDRATTR_TEXT_RIGHTDIST = nR;
  if (nT !== undefined) r.SDRATTR_TEXT_UPPERDIST = nT;
  if (nB !== undefined) r.SDRATTR_TEXT_LOWERDIST = nB;
  const sVert = prop('draw:textarea-vertical-align') ?? prop('style:vertical-align');
  if (sVert === 'top' || sVert === 'middle' || sVert === 'bottom') {
    r.SDRATTR_TEXT_VERTADJUST = sVert === 'top' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP : sVert === 'middle' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER : SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM;
  }
  // SvxTextRotateItem, or a vertical writing mode turning the text
  const sRotate = prop('style:rotation-angle'), sMode = prop('loext:writing-mode') ?? prop('style:writing-mode');
  const nRotate = sRotate !== undefined ? ((Math.round(parseFloat(sRotate)) % 360) + 360) % 360 : sMode === 'bt-lr' ? 90 : sMode === 'tb-rl' || sMode === 'tb-rl90' || sMode === 'tb-lr' ? 270 : undefined;
  if (nRotate === 0 || nRotate === 90 || nRotate === 270) r.SDRATTR_TABLE_TEXT_ROTATION = nRotate;
  return r;
}

/** XMLTableImport::finishStyles: the table designs of office:styles, with the cell styles they are made of. */
export function ImportTableTemplates(rCxt: XMLTableImportCxt, pStyles: XmlElement | undefined): void {
  const aSheets = new Map<string, CellStyleSheet>();
  const sheet = (sName: string | undefined, nDepth = 0): CellStyleSheet | null => {
    const e = rCxt.style('table-cell', sName);
    if (!e || nDepth > 20) return null;
    let p = aSheets.get(sName!);
    if (!p) {
      p = new CellStyleSheet(attr(e, 'style:display-name') ?? sName!, sheet(attr(e, 'style:parent-style-name'), nDepth + 1), ImportCellItems(rCxt, e));
      aSheets.set(sName!, p);
      rCxt.designs.insertCellStyle(p);
    }
    return p;
  };
  for (const t of pStyles ? childElements(pStyles) : []) {
    if (t.name !== 'table:table-template') continue;
    const sTemplate = attr(t, 'table:name') ?? attr(t, 'text:style-name');
    if (!sTemplate) continue;
    const aCellStyles: Partial<Record<TableStyleElementName, CellStyleSheet>> = {};
    for (const n of TABLE_STYLE_ELEMENTS) {
      const e = child(t, `table:${n}`);
      const p = sheet(attr(e, 'table:style-name') ?? attr(e, 'text:style-name'));
      if (p) aCellStyles[n] = p;
    }
    rCxt.designs.insertByName(new TableDesignStyle(sTemplate, aCellStyles));
  }
}

/** The styles of the design a table uses (aXMLTableShapeAttributes). */
export const TABLE_SHAPE_ATTRIBUTES = [
  ['table:use-first-row-styles', 'mbUseFirstRow'], ['table:use-last-row-styles', 'mbUseLastRow'], ['table:use-first-column-styles', 'mbUseFirstColumn'],
  ['table:use-last-column-styles', 'mbUseLastColumn'], ['table:use-banding-rows-styles', 'mbUseRowBanding'], ['table:use-banding-columns-styles', 'mbUseColumnBanding'],
] as const;

/** SdXMLTableShapeContext and XMLTableImportContext: the table of a frame at a rectangle, null for one without cells. */
export function ImportTable(rCxt: XMLTableImportCxt, pHost: SdrTableHost | null, pFrame: XmlElement, pTable: XmlElement, aRect: Rectangle): SdrTableObj | null {
  // the columns and rows, also those in table:table-columns, table:table-header-rows …
  const aColumns: { sStyle?: string; sCellStyle?: string }[] = [];
  const aRows: XmlElement[] = [];
  const walk = (e: XmlElement): void => {
    for (const c of childElements(e)) {
      if (c.name === 'table:table-column') {
        const n = Math.min(1024, Math.max(1, Number(attr(c, 'table:number-columns-repeated')) || 1));
        for (let i = 0; i < n; i++) aColumns.push({ sStyle: attr(c, 'table:style-name'), sCellStyle: attr(c, 'table:default-cell-style-name') });
      } else if (c.name === 'table:table-row') aRows.push(c);
      else if (/^table:table-(header-)?(columns|rows)$|^table:table-(column|row)-group$/.test(c.name)) walk(c);
    }
  };
  walk(pTable);
  const aCells = aRows.map((r) => childElements(r).filter((c) => c.name === 'table:table-cell' || c.name === 'table:covered-table-cell').flatMap((c) => Array<XmlElement>(Math.min(1024, Math.max(1, Number(attr(c, 'table:number-columns-repeated')) || 1))).fill(c)));
  const nCols = Math.max(aColumns.length, ...aCells.map((r) => r.length));
  if (!aRows.length || nCols < 1) return null;
  const pObj = new SdrTableObj(pHost, aRect, nCols, aRows.length);
  pObj.SetRectangle(aRect);
  // the design, named on the frame or on the table
  const a = (k: string): string | undefined => attr(pTable, k) ?? attr(pFrame, k);
  const sTemplate = a('table:template-name');
  pObj.setTableStyle(sTemplate ? rCxt.designs.getByName(sTemplate) : null);
  const aSettings = { ...pObj.getTableStyleSettings() };
  for (const [sXml, k] of TABLE_SHAPE_ATTRIBUTES) aSettings[k] = a(sXml) === 'true';
  pObj.setTableStyleSettings(aSettings);
  const xModel = pObj.getTable();
  aColumns.forEach((c, n) => {
    const p = child(rCxt.style('table-column', c.sStyle), 'style:table-column-properties');
    const nWidth = convertMeasureToMm100(attr(p, 'style:column-width'));
    if (nWidth) xModel.getColumn(n).setWidth(nWidth);
    if (attr(p, 'style:use-optimal-column-width') === 'true') xModel.getColumn(n).setOptimalWidth(true);
  });
  aRows.forEach((r, nRow) => {
    const p = child(rCxt.style('table-row', attr(r, 'table:style-name')), 'style:table-row-properties');
    const nHeight = convertMeasureToMm100(attr(p, 'style:row-height') ?? attr(p, 'style:min-row-height'));
    if (nHeight) xModel.getRow(nRow).setHeight(nHeight);
    if (attr(p, 'style:use-optimal-row-height') === 'true') xModel.getRow(nRow).setOptimalHeight(true);
  });
  const aItems = new Map<XmlElement, CellItems>();
  const aMerges: [number, number, number, number][] = [];
  aRows.forEach((r, nRow) => {
    const sRowStyle = attr(r, 'table:default-cell-style-name');
    aCells[nRow]!.forEach((c, nCol) => {
      const pCell = xModel.getCell(nCol, nRow)!;
      // if there is no style name at the cell, try default style name from row, then from the column
      const sStyle = attr(c, 'table:style-name') ?? sRowStyle ?? aColumns[nCol]?.sCellStyle;
      const pStyle = rCxt.style('table-cell', sStyle);
      if (pStyle) {
        // (a named cell style is given by the design; without a design its items are the cell's own)
        const pSheet = rCxt.designs.getCellStyle(attr(pStyle, 'style:display-name') ?? sStyle!);
        if (!pSheet || !pObj.getTableStyle()) {
          let p = aItems.get(pStyle);
          if (!p) { p = pSheet ? pSheet.GetItemSet() : ImportCellItems(rCxt, pStyle); aItems.set(pStyle, p); }
          if (Object.keys(p).length) pCell.SetCellItems(p);
        }
      }
      const pText = rCxt.text(c);
      if (pText) pCell.SetOutlinerParaObject(pText);
      const nColSpan = Number(attr(c, 'table:number-columns-spanned')) || 1, nRowSpan = Number(attr(c, 'table:number-rows-spanned')) || 1;
      if (nColSpan > 1 || nRowSpan > 1) aMerges.push([nCol, nRow, Math.min(nColSpan, nCols - nCol), Math.min(nRowSpan, aRows.length - nRow)]);
    });
  });
  for (const [nCol, nRow, nColSpan, nRowSpan] of aMerges) if (!xModel.getCell(nCol, nRow)!.isMerged()) xModel.merge(nCol, nRow, nColSpan, nRowSpan);
  return pObj;
}
