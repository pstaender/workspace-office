// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/xedbdata.cxx reduced
// The tables of an XLSX document: every named database range is written as a table part
// (XclExpTablesManager, XclExpTables::SaveTableXml), with its AutoFilter and column names.
// Reduced: OOXML only (the BIFF records are not written either upstream); the parts are returned
// as strings for xestream.ts to add to the package.
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDBData } from '../../core/tool/dbdata.ts';
import type { SCTAB } from '../../../inc/address.ts';
import { ScRefFlags } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { ExcAutoFilterRecs } from './excrecds.ts';
import type { XclExpXFBuffer } from './xestyle.ts';

const ToPsz10 = (b: boolean) => (b ? '1' : '0');

/** XclExpTables::Entry */
export interface XclExpTableEntry { mpData: ScDBData; mnTableId: number }

/** XclExpTablesManager: the tables of each sheet, numbered through the workbook. */
export class XclExpTablesManager {
  private readonly maTablesMap = new Map<SCTAB, XclExpTableEntry[]>();

  constructor(rDoc: ScDocument) {
    // Initialize
    const pDBColl = rDoc.GetDBCollection();
    const rDBs = pDBColl.getNamedDBs();
    if (rDBs.empty()) return;
    let nTableId = 0;
    for (const pDBData of rDBs) {
      pDBData.RefreshTableColumnNames(rDoc); // currently not in sync, so refresh
      const nTab = pDBData.GetArea().aStart.Tab();
      let it = this.maTablesMap.get(nTab);
      if (!it) { it = []; this.maTablesMap.set(nTab, it); }
      it.push({ mpData: pDBData, mnTableId: ++nTableId }); // AppendTable
    }
  }

  GetTablesBySheet(nTab: SCTAB): readonly XclExpTableEntry[] { return this.maTablesMap.get(nTab) ?? []; }
}

/** XclExpTables::SaveTableXml: the table part. */
export function SaveTableXml(rDoc: ScDocument, rEntry: XclExpTableEntry, rDxfs: XclExpXFBuffer): string {
  const rData = rEntry.mpData;
  const aRange = rData.GetArea();
  const hasTableTypeAttr = rData.GetTableType() !== '';
  const aRef = new ScRangeList();
  aRef.push_back(aRange);
  const aName = escapeXml(rData.GetName());
  let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${rEntry.mnTableId}" name="${aName}" displayName="${aName}"`
    + ` ref="${aRef.Format(rDoc, ScRefFlags.VALID, FormulaGrammar.CONV_XL_OOX)}"`
    + (hasTableTypeAttr ? ` tableType="${escapeXml(rData.GetTableType())}"` : '')
    + ` headerRowCount="${ToPsz10(rData.HasHeader())}" totalsRowCount="${ToPsz10(rData.HasTotals())}"`
    + ` totalsRowShown="${ToPsz10(rData.HasTotals())}">`; // we don't support that but if there are totals they are shown

  if (rData.HasAutoFilter()) {
    /* TODO: does this need to exclude totals row? */
    const aAutoFilter = new ExcAutoFilterRecs(rDoc, aRange.aStart.Tab(), rData);
    xml += aAutoFilter.SaveXml(rDoc, rDxfs);
  }

  const rColNames = rData.GetTableColumnNames();
  const rColAttributes = rData.GetTableColumnAttributes();
  const rTableColumnModel = rData.GetTableColumnModel();
  if (rColNames.length) {
    xml += `<tableColumns count="${aRange.aEnd.Col() - aRange.aStart.Col() + 1}">`;
    for (let i = 0, n = rColNames.length; i < n; ++i) {
      // OOXTODO: write <calculatedColumnFormula> and <totalsRowFormula> once we support them.
      let uniqueName: string | null = null;
      // uniqueName should only be used when this table's tableType is queryTable or xml.
      if (hasTableTypeAttr) {
        if (i < rTableColumnModel.length && rTableColumnModel[i]!.maUniqueName) uniqueName = rTableColumnModel[i]!.maUniqueName;
        else uniqueName = rColNames[i]!; // fallback to column name if no unique name.
      }
      const fn = i < rColAttributes.length ? rColAttributes[i]?.maTotalsFunction : null;
      xml += `<tableColumn id="${i + 1}"${uniqueName !== null ? ` uniqueName="${escapeXml(uniqueName)}"` : ''} name="${escapeXml(rColNames[i]!)}"${fn != null ? ` totalsRowFunction="${escapeXml(fn)}"` : ''}>`;
      const rXmlColRef = i < rTableColumnModel.length ? rTableColumnModel[i]!.mxXmlColumnPr : null;
      if (rXmlColRef) {
        // export <xmlColumnPr>
        xml += `<xmlColumnPr mapId="${rXmlColRef.mnMapId}" xpath="${escapeXml(rXmlColRef.msXpath)}" xmlDataType="${escapeXml(rXmlColRef.msXmlDataType)}" denormalized="${ToPsz10(rXmlColRef.mbDenormalized)}"/>`;
      }
      xml += '</tableColumn>';
    }
    xml += '</tableColumns>';
  }
  // OOXTODO: write <tableStyleInfo> once we have table styles.
  return xml + '</table>';
}
