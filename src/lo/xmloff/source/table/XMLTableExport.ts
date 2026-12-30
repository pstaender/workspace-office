// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/table/XMLTableExport.cxx reduced
// The export of a drawing table: the table:table element of an SdrTableObj with the automatic
// styles of its columns, rows and cells (exportTable, ExportTableColumns, ExportCell; a row names
// the style most of its cells have), and the table designs in use with their cell styles
// (exportTableStyles, exportTableTemplates). Reduced: drawing tables only, not Writer's.
import { escapeXml } from '../core/xmlparse.ts';
import { convertMm100ToMeasure, encodeStyleName } from '../core/xmluconv.ts';
import { SdrTextVertAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import type { OutlinerParaObject } from '../../../editeng/source/outliner/outlobj.ts';
import type { SdrTableObj } from '../../../svx/source/table/svdotable.ts';
import { TABLE_STYLE_ELEMENTS, type CellItems, type CellStyleSheet, type SvxBorderLine, type TableDesignStyle } from '../../../svx/source/table/tabledesign.ts';
import { TABLE_SHAPE_ATTRIBUTES } from './XMLTableImport.ts';

/** What writing tables needs from the export. */
export interface XMLTableExportCxt {
  /** The automatic style of a family (table-column, table-row, table-cell) with these property elements. */
  style: (sFamily: 'table-column' | 'table-row' | 'table-cell', sElements: string) => string;
  /** The attributes of style:paragraph-properties (and its style:tab-stops) and of style:text-properties of a cell's items. */
  textItems: (rItems: Readonly<CellItems>) => { sPara: string; sTabStops?: string; sText: string };
  /** The paragraphs of a cell. */
  text: (pText: OutlinerParaObject) => string;
}

const border = (b: SvxBorderLine | null): string => (b ? `${Number(((b.nWidth * 72) / 2540).toFixed(2))}pt ${b.eStyle} ${b.aColor}` : 'none');

/** The property elements of a cell's items, as LibreOffice writes them; '' for none. */
export function ExportCellItems(rCxt: Pick<XMLTableExportCxt, 'textItems'>, r: Readonly<CellItems>): string {
  const g: string[] = [];
  if (r.XATTR_FILLCOLOR === null) g.push('draw:fill="none"');
  else if (r.XATTR_FILLCOLOR) g.push(`draw:fill="solid" draw:fill-color="${r.XATTR_FILLCOLOR}"`);
  if (r.XATTR_FILLTRANSPARENCE !== undefined) g.push(`draw:opacity="${100 - r.XATTR_FILLTRANSPARENCE}%"`);
  if (r.SDRATTR_TEXT_VERTADJUST !== undefined) g.push(`draw:textarea-vertical-align="${r.SDRATTR_TEXT_VERTADJUST === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? 'middle' : r.SDRATTR_TEXT_VERTADJUST === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? 'bottom' : 'top'}"`);
  for (const [k, s] of [['SDRATTR_TEXT_UPPERDIST', 'top'], ['SDRATTR_TEXT_LOWERDIST', 'bottom'], ['SDRATTR_TEXT_LEFTDIST', 'left'], ['SDRATTR_TEXT_RIGHTDIST', 'right']] as const) {
    if (r[k] !== undefined) g.push(`fo:padding-${s}="${convertMm100ToMeasure(r[k])}"`);
  }
  if (r.SDRATTR_TABLE_TEXT_ROTATION !== undefined) g.push(`style:rotation-angle="${r.SDRATTR_TABLE_TEXT_ROTATION}"`);
  const { sPara, sTabStops, sText } = rCxt.textItems(r);
  const p: string[] = sPara ? [sPara] : [];
  const b = r.SDRATTR_TABLE_BORDER;
  if (b) {
    const [l, rr, t, bb] = [b.pLeft, b.pRight, b.pTop, b.pBottom].map(border);
    p.push(l === rr && l === t && l === bb ? `fo:border="${l}"` : `fo:border-left="${l}" fo:border-right="${rr}" fo:border-top="${t}" fo:border-bottom="${bb}"`);
  }
  return (g.length ? `<loext:graphic-properties ${g.join(' ')}/>` : '') + (p.length || sTabStops ? `<style:paragraph-properties ${p.join(' ')}${sTabStops ? `>${sTabStops}</style:paragraph-properties>` : '/>'}` : '') + (sText ? `<style:text-properties ${sText}/>` : '');
}

/** XMLTableExport::exportTable: the table:table element. */
export function ExportTable(rCxt: XMLTableExportCxt, pObj: SdrTableObj): string {
  const xTable = pObj.getTable(), rLayouter = pObj.getTableLayouter();
  const pDesign = pObj.getTableStyle();
  let sAttrs = '';
  if (pDesign) {
    sAttrs += ` table:template-name="${escapeXml(pDesign.getName())}"`;
    for (const [sXml, k] of TABLE_SHAPE_ATTRIBUTES) if (pObj.getTableStyleSettings()[k]) sAttrs += ` ${sXml}="true"`;
  }
  const aColumns = xTable.getColumns().map((_c, n) => `<table:table-column table:style-name="${rCxt.style('table-column', `<style:table-column-properties style:column-width="${convertMm100ToMeasure(rLayouter.getColumnWidth(n))}" style:use-optimal-column-width="false"/>`)}"/>`);
  const aRows = xTable.getRows().map((r, n) => {
    const sRow = rCxt.style('table-row', `<style:table-row-properties style:row-height="${convertMm100ToMeasure(rLayouter.getRowHeight(n))}"/>`);
    // a style for every cell; the row names the one most of them have (StringStatisticHelper)
    const aStyles = r.maCells.map((c) => { const x = ExportCellItems(rCxt, c.GetObjectItemSet()); return x ? rCxt.style('table-cell', x) : ''; });
    const aCount = new Map<string, number>();
    for (const s of aStyles) aCount.set(s, (aCount.get(s) ?? 0) + 1);
    const [sMode, nMode] = [...aCount].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0] as [string, number]);
    // (a cell without a style of its own would take the row's: then no default)
    const sDefault = nMode > 1 && !aStyles.includes('') ? sMode : '';
    const sCells = r.maCells.map((c, i) => {
      const sName = c.isMerged() ? 'table:covered-table-cell' : 'table:table-cell';
      const s = (aStyles[i] && aStyles[i] !== sDefault ? ` table:style-name="${aStyles[i]}"` : '')
        + (c.getColumnSpan() > 1 ? ` table:number-columns-spanned="${c.getColumnSpan()}"` : '') + (c.getRowSpan() > 1 ? ` table:number-rows-spanned="${c.getRowSpan()}"` : '');
      const sText = c.hasText() ? rCxt.text(c.GetOutlinerParaObject()!) : '';
      return sText ? `<${sName}${s}>${sText}</${sName}>` : `<${sName}${s}/>`;
    }).join('');
    return `<table:table-row table:style-name="${sRow}"${sDefault ? ` table:default-cell-style-name="${sDefault}"` : ''}>${sCells}</table:table-row>`;
  });
  return `<table:table${sAttrs}>${aColumns.join('')}${aRows.join('')}</table:table>`;
}

/** XMLTableExport::exportTableStyles: the designs in use and the cell styles they are made of. */
export function ExportTableStyles(rCxt: Pick<XMLTableExportCxt, 'textItems'>, aDesigns: Iterable<TableDesignStyle>): string {
  const aStyles = new Map<string, string>(), aTemplates: string[] = [];
  const add = (p: CellStyleSheet): string => {
    const sName = encodeStyleName(p.GetName());
    if (!aStyles.has(sName)) {
      const sParent = p.mpParent ? add(p.mpParent) : '';
      aStyles.set(sName, `<style:style style:name="${escapeXml(sName)}"${sName === p.GetName() ? '' : ` style:display-name="${escapeXml(p.GetName())}"`} style:family="table-cell"${sParent ? ` style:parent-style-name="${escapeXml(sParent)}"` : ''}>${ExportCellItems(rCxt, p.GetOwnItems())}</style:style>`);
    }
    return sName;
  };
  for (const pDesign of aDesigns) {
    const sName = escapeXml(pDesign.getName());
    // tdf#106780 text:style-name is what LibreOffice before 5.3 reads
    aTemplates.push(`<table:table-template text:style-name="${sName}" table:name="${sName}">${TABLE_STYLE_ELEMENTS.map((n) => { const p = pDesign.getByName(n); return p ? `<table:${n} table:style-name="${escapeXml(add(p))}"/>` : ''; }).join('')}</table:table-template>`);
  }
  return [...aStyles.values()].join('') + aTemplates.join('');
}
