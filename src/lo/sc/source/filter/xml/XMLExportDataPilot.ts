// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/xml/XMLExportDataPilot.cxx partial
// @upstream sc/source/filter/xml/XMLConverter.cxx partial
// Writes the pivot tables of the document as table:data-pilot-tables (ScXMLExportDataPilot),
// always as ODF 1.2 extended (display names, repeat item labels, compact layout). Left out:
// database and service sources and field groups, which are not ported.
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { ScAddress, ScRange } from '../../../inc/address.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { ScQueryConnect, ScQueryOp } from '../../../inc/global.ts';
import { QueryType, type ScQueryEntry } from '../../../inc/queryentry.ts';
import type { ScQueryParam } from '../../../inc/queryparam.ts';
import { ScMF } from '../../../inc/scitems.ts';
import { SearchType } from '../../../../unotools/source/i18n/textsearch.ts';
import {
  DataPilotFieldLayoutMode, DataPilotFieldOrientation, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType, DataPilotFieldShowItemsMode, DataPilotFieldSortMode,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDPSaveData, ScDPSaveDimension } from '../../core/data/dpsave.ts';
import { ScDPUtil } from '../../core/data/dputil.ts';
import { ScRangeStringConverter } from '../../core/tool/rangeutl.ts';

const SCTAB_MAX = 0x7fff;

/** A tiny element writer standing in for SvXMLExport's AddAttribute and SvXMLElementExport. */
class Writer {
  out = '';
  private attrs = '';
  AddAttribute(name: string, value: string): void { this.attrs += ` ${name}="${escapeXml(value)}"`; }
  StartElement(name: string): void { this.out += `<${name}${this.attrs}>`; this.attrs = ''; }
  EndElement(name: string): void { this.out += `</${name}>`; }
  Element(name: string, body?: () => void): void {
    if (!body) { this.out += `<${name}${this.attrs}/>`; this.attrs = ''; return; }
    this.StartElement(name);
    body();
    this.EndElement(name);
  }
}

/** ScXMLConverter::GetStringFromFunction */
export function GetStringFromFunction(eFunction: ScGeneralFunction): string {
  switch (eFunction) {
    case ScGeneralFunction.AUTO: return 'auto';
    case ScGeneralFunction.AVERAGE: return 'average';
    case ScGeneralFunction.MEDIAN: return 'median';
    case ScGeneralFunction.COUNT: return 'count';
    case ScGeneralFunction.COUNTNUMS: return 'countnums';
    case ScGeneralFunction.MAX: return 'max';
    case ScGeneralFunction.MIN: return 'min';
    case ScGeneralFunction.NONE: return 'none';
    case ScGeneralFunction.PRODUCT: return 'product';
    case ScGeneralFunction.STDEV: return 'stdev';
    case ScGeneralFunction.STDEVP: return 'stdevp';
    case ScGeneralFunction.SUM: return 'sum';
    case ScGeneralFunction.VAR: return 'var';
    case ScGeneralFunction.VARP: return 'varp';
    default: return '';
  }
}

/** ScXMLConverter::GetStringFromOrientation */
export function GetStringFromOrientation(eOrientation: DataPilotFieldOrientation): string {
  switch (eOrientation) {
    case DataPilotFieldOrientation.HIDDEN: return 'hidden';
    case DataPilotFieldOrientation.COLUMN: return 'column';
    case DataPilotFieldOrientation.ROW: return 'row';
    case DataPilotFieldOrientation.PAGE: return 'page';
    case DataPilotFieldOrientation.DATA: return 'data';
    default: return '';
  }
}

function getDPOperatorXML(aFilterOperator: number, eSearchType: number): string {
  switch (aFilterOperator) {
    case ScQueryOp.SC_EQUAL: return eSearchType === SearchType.Regexp ? 'match' : '=';
    case ScQueryOp.SC_NOT_EQUAL: return eSearchType === SearchType.Regexp ? '!match' : '!=';
    case ScQueryOp.SC_BOTPERC: return 'bottom percent';
    case ScQueryOp.SC_BOTVAL: return 'bottom values';
    case ScQueryOp.SC_GREATER: return '>';
    case ScQueryOp.SC_GREATER_EQUAL: return '>=';
    case ScQueryOp.SC_LESS: return '<';
    case ScQueryOp.SC_LESS_EQUAL: return '<=';
    case ScQueryOp.SC_TOPPERC: return 'top percent';
    case ScQueryOp.SC_TOPVAL: return 'top values';
    default: return '='; // This FilterOperator is not supported.
  }
}

class ScXMLExportDataPilot {
  private readonly rExport: Writer;
  constructor(rExport: Writer) { this.rExport = rExport; }

  WriteDPCondition(aQueryEntry: ScQueryEntry, bIsCaseSensitive: boolean, eSearchType: number): void {
    const rExport = this.rExport;
    rExport.AddAttribute('table:field-number', String(aQueryEntry.nField));
    if (bIsCaseSensitive) rExport.AddAttribute('table:case-sensitive', 'true');
    const rItem = aQueryEntry.GetQueryItems()[0]!;
    const aQueryStr = rItem.maString;
    if (rItem.meType === QueryType.ByString) {
      rExport.AddAttribute('table:value', aQueryStr);
    } else {
      rExport.AddAttribute('table:data-type', 'number');
      rExport.AddAttribute('table:value', aQueryStr);
    }

    if (aQueryEntry.IsQueryByEmpty()) rExport.AddAttribute('table:operator', 'empty');
    else if (aQueryEntry.IsQueryByNonEmpty()) rExport.AddAttribute('table:operator', '!empty');
    else rExport.AddAttribute('table:operator', getDPOperatorXML(aQueryEntry.eOp, eSearchType));

    rExport.Element('table:filter-condition');
  }

  WriteDPFilter(rDoc: ScDocument, aQueryParam: ScQueryParam): void {
    const rExport = this.rExport;
    let nQueryEntryCount = aQueryParam.GetEntryCount();
    if (nQueryEntryCount <= 0) return;

    let bAnd = false;
    let bOr = false;
    let bHasEntries = true;
    let nEntries = 0;

    for (let j = 0; j < nQueryEntryCount && bHasEntries; ++j) {
      const aEntry = aQueryParam.GetEntry(j);
      if (aEntry.bDoQuery) {
        if (nEntries > 0) {
          if (aEntry.eConnect === ScQueryConnect.SC_AND) bAnd = true;
          else bOr = true;
        }
        ++nEntries;
      } else bHasEntries = false;
    }
    nQueryEntryCount = nEntries;
    if (!nQueryEntryCount) return;

    if (!(aQueryParam.nCol1 === aQueryParam.nCol2 && aQueryParam.nRow1 === aQueryParam.nRow2 && aQueryParam.nCol1 === aQueryParam.nRow1 && aQueryParam.nCol1 === 0 && aQueryParam.nTab === SCTAB_MAX)) {
      const aConditionRange = new ScRange(aQueryParam.nCol1, aQueryParam.nRow1, aQueryParam.nTab, aQueryParam.nCol2, aQueryParam.nRow2, aQueryParam.nTab);
      if (aConditionRange.aStart.Tab() >= 0 && aConditionRange.aStart.Tab() < rDoc.GetTableCount()) {
        const sConditionRange = ScRangeStringConverter.GetStringFromRange(aConditionRange, rDoc);
        if (sConditionRange) rExport.AddAttribute('table:condition-source-range-address', sConditionRange);
      }
    }
    if (!aQueryParam.bDuplicate) rExport.AddAttribute('table:display-duplicates', 'false');
    rExport.Element('table:filter', () => {
      const cond = (e: ScQueryEntry): void => this.WriteDPCondition(e, aQueryParam.bCaseSens, aQueryParam.eSearchType);
      if (nQueryEntryCount === 1) {
        cond(aQueryParam.GetEntry(0));
      } else if (bOr && !bAnd) {
        rExport.Element('table:filter-or', () => { for (let j = 0; j < nQueryEntryCount; ++j) cond(aQueryParam.GetEntry(j)); });
      } else if (bAnd && !bOr) {
        rExport.Element('table:filter-and', () => { for (let j = 0; j < nQueryEntryCount; ++j) cond(aQueryParam.GetEntry(j)); });
      } else {
        rExport.Element('table:filter-or', () => {
          let aPrevFilterField = aQueryParam.GetEntry(0);
          let aConnection = aQueryParam.GetEntry(1).eConnect;
          let bOpenAndElement: boolean;
          const aName = 'table:filter-and';
          if (aConnection === ScQueryConnect.SC_AND) {
            rExport.StartElement(aName);
            bOpenAndElement = true;
          } else bOpenAndElement = false;
          for (let j = 1; j < nQueryEntryCount; ++j) {
            if (aConnection !== aQueryParam.GetEntry(j).eConnect) {
              aConnection = aQueryParam.GetEntry(j).eConnect;
              if (aQueryParam.GetEntry(j).eConnect === ScQueryConnect.SC_AND) {
                rExport.StartElement(aName);
                bOpenAndElement = true;
                cond(aPrevFilterField);
                aPrevFilterField = aQueryParam.GetEntry(j);
                if (j === nQueryEntryCount - 1) {
                  cond(aPrevFilterField);
                  rExport.EndElement(aName);
                  bOpenAndElement = false;
                }
              } else {
                cond(aPrevFilterField);
                aPrevFilterField = aQueryParam.GetEntry(j);
                if (bOpenAndElement) {
                  rExport.EndElement(aName);
                  bOpenAndElement = false;
                }
                if (j === nQueryEntryCount - 1) cond(aPrevFilterField);
              }
            } else {
              cond(aPrevFilterField);
              aPrevFilterField = aQueryParam.GetEntry(j);
              if (j === nQueryEntryCount - 1) cond(aPrevFilterField);
            }
          }
          if (bOpenAndElement) rExport.EndElement(aName);
        });
      }
    });
  }

  WriteFieldReference(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    const pRef = pDim.GetReferenceValue();
    if (!pRef) return;
    let sValueStr = '';
    switch (pRef.ReferenceType) {
      case DataPilotFieldReferenceType.NONE: sValueStr = 'none'; break;
      case DataPilotFieldReferenceType.ITEM_DIFFERENCE: sValueStr = 'member-difference'; break;
      case DataPilotFieldReferenceType.ITEM_PERCENTAGE: sValueStr = 'member-percentage'; break;
      case DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE: sValueStr = 'member-percentage-difference'; break;
      case DataPilotFieldReferenceType.RUNNING_TOTAL: sValueStr = 'running-total'; break;
      case DataPilotFieldReferenceType.ROW_PERCENTAGE: sValueStr = 'row-percentage'; break;
      case DataPilotFieldReferenceType.COLUMN_PERCENTAGE: sValueStr = 'column-percentage'; break;
      case DataPilotFieldReferenceType.TOTAL_PERCENTAGE: sValueStr = 'total-percentage'; break;
      case DataPilotFieldReferenceType.INDEX: sValueStr = 'index'; break;
    }
    if (sValueStr) rExport.AddAttribute('table:type', sValueStr);

    if (pRef.ReferenceField) rExport.AddAttribute('table:field-name', pRef.ReferenceField);

    if (pRef.ReferenceItemType === DataPilotFieldReferenceItemType.NAMED) {
      rExport.AddAttribute('table:member-type', 'named');
      rExport.AddAttribute('table:member-name', pRef.ReferenceItemName);
    } else {
      sValueStr = '';
      switch (pRef.ReferenceItemType) {
        case DataPilotFieldReferenceItemType.PREVIOUS: sValueStr = 'previous'; break;
        case DataPilotFieldReferenceItemType.NEXT: sValueStr = 'next'; break;
      }
      if (sValueStr) rExport.AddAttribute('table:member-type', sValueStr);
    }
    rExport.Element('table:data-pilot-field-reference');
  }

  WriteSortInfo(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    const pSortInfo = pDim.GetSortInfo();
    if (!pSortInfo) return;

    rExport.AddAttribute('table:order', pSortInfo.IsAscending ? 'ascending' : 'descending');

    let sValueStr = '';
    switch (pSortInfo.Mode) {
      case DataPilotFieldSortMode.NONE: sValueStr = 'none'; break;
      case DataPilotFieldSortMode.MANUAL: sValueStr = 'manual'; break;
      case DataPilotFieldSortMode.NAME: sValueStr = 'name'; break;
      case DataPilotFieldSortMode.DATA:
        sValueStr = 'data';
        if (pSortInfo.Field) rExport.AddAttribute('table:data-field', pSortInfo.Field);
        break;
    }
    if (sValueStr) rExport.AddAttribute('table:sort-mode', sValueStr);
    rExport.Element('table:data-pilot-sort-info');
  }

  WriteAutoShowInfo(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    const pAutoInfo = pDim.GetAutoShowInfo();
    if (!pAutoInfo) return;

    rExport.AddAttribute('table:enabled', pAutoInfo.IsEnabled ? 'true' : 'false');

    let sValueStr = '';
    switch (pAutoInfo.ShowItemsMode) {
      case DataPilotFieldShowItemsMode.FROM_TOP: sValueStr = 'from-top'; break;
      case DataPilotFieldShowItemsMode.FROM_BOTTOM: sValueStr = 'from-bottom'; break;
    }
    if (sValueStr) rExport.AddAttribute('table:display-member-mode', sValueStr);

    rExport.AddAttribute('table:member-count', String(pAutoInfo.ItemCount));

    rExport.AddAttribute('table:data-field', pAutoInfo.DataField);

    rExport.Element('table:data-pilot-display-info');
  }

  WriteLayoutInfo(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    const pLayoutInfo = pDim.GetLayoutInfo();
    if (!pLayoutInfo) return;

    rExport.AddAttribute('table:add-empty-lines', pLayoutInfo.AddEmptyLines ? 'true' : 'false');

    let sValueStr = '';
    switch (pLayoutInfo.LayoutMode) {
      case DataPilotFieldLayoutMode.TABULAR_LAYOUT: sValueStr = 'tabular-layout'; break;
      case DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_TOP: sValueStr = 'outline-subtotals-top'; break;
      case DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_BOTTOM: sValueStr = 'outline-subtotals-bottom'; break;
      case DataPilotFieldLayoutMode.COMPACT_LAYOUT: sValueStr = 'tabular-layout'; break;
    }
    if (sValueStr) rExport.AddAttribute('table:layout-mode', sValueStr);

    if (pLayoutInfo.LayoutMode === DataPilotFieldLayoutMode.COMPACT_LAYOUT) rExport.AddAttribute('loext:layout-mode', 'compact-layout');

    rExport.Element('table:data-pilot-layout-info');
  }

  WriteSubTotals(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    const nSubTotalCount = pDim.GetSubTotalsCount();
    // Export display names only for 1.2 extended or later.
    const pLayoutName = pDim.GetSubtotalName();

    if (nSubTotalCount <= 0) return;

    rExport.Element('table:data-pilot-subtotals', () => {
      for (let nSubTotal = 0; nSubTotal < nSubTotalCount; nSubTotal++) {
        const nFunc = pDim.GetSubTotalFunc(nSubTotal);
        rExport.AddAttribute('table:function', GetStringFromFunction(nFunc));
        if (pLayoutName && nFunc === ScGeneralFunction.AUTO) rExport.AddAttribute('tableooo:display-name', pLayoutName);
        rExport.Element('table:data-pilot-subtotal');
      }
    });
  }

  WriteMembers(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    const rMembers = pDim.GetMembers();
    if (!rMembers.length) return;

    rExport.Element('table:data-pilot-members', () => {
      for (const rpMember of rMembers) {
        rExport.AddAttribute('table:name', rpMember.GetName());

        // Export display names only for ODF 1.2 extended or later.
        const pLayoutName = rpMember.GetLayoutName();
        if (pLayoutName) rExport.AddAttribute('tableooo:display-name', pLayoutName);

        rExport.AddAttribute('table:display', String(rpMember.GetIsVisible()));
        rExport.AddAttribute('table:show-details', String(rpMember.GetShowDetails()));
        rExport.Element('table:data-pilot-member');
      }
    });
  }

  WriteLevels(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    // #i114202# GetShowEmpty is only valid if HasShowEmpty is true.
    if (pDim.HasShowEmpty()) rExport.AddAttribute('table:show-empty', String(pDim.GetShowEmpty()));
    rExport.AddAttribute('calcext:repeat-item-labels', String(pDim.GetRepeatItemLabels()));
    rExport.Element('table:data-pilot-level', () => {
      this.WriteSubTotals(pDim);
      this.WriteMembers(pDim);
      this.WriteAutoShowInfo(pDim);
      this.WriteSortInfo(pDim);
      this.WriteLayoutInfo(pDim);
    });
  }

  WriteDimension(pDim: ScDPSaveDimension): void {
    const rExport = this.rExport;
    const aSrcDimName = ScDPUtil.getSourceDimensionName(pDim.GetName());
    rExport.AddAttribute('table:source-field-name', aSrcDimName);
    // Export display names only for ODF 1.2 extended or later.
    const pLayoutName = pDim.GetLayoutName();
    if (pLayoutName) rExport.AddAttribute('tableooo:display-name', pLayoutName);

    if (pDim.IsDataLayout()) rExport.AddAttribute('table:is-data-layout-field', 'true');
    const eOrientation = pDim.GetOrientation();
    const sValueStr = GetStringFromOrientation(eOrientation);
    if (sValueStr) rExport.AddAttribute('table:orientation', sValueStr);
    if (pDim.GetUsedHierarchy() !== 1) rExport.AddAttribute('table:used-hierarchy', String(pDim.GetUsedHierarchy()));
    rExport.AddAttribute('table:function', GetStringFromFunction(pDim.GetFunction()));

    if (eOrientation === DataPilotFieldOrientation.PAGE) {
      rExport.AddAttribute('loext:ignore-selected-page', 'true');
      rExport.AddAttribute('table:selected-page', pDim.GetCurrentPage());
    }

    rExport.Element('table:data-pilot-field', () => {
      this.WriteLevels(pDim);
      this.WriteFieldReference(pDim);
    });
  }

  WriteDimensions(pDPSave: ScDPSaveData): void {
    for (const iter of pDPSave.GetDimensions()) this.WriteDimension(iter);
  }

  WriteGrandTotal(eOrient: string, bVisible: boolean, pGrandTotal: string | null): void {
    const rExport = this.rExport;
    rExport.AddAttribute('table:display', bVisible ? 'true' : 'false');
    rExport.AddAttribute('table:orientation', eOrient);
    if (pGrandTotal) rExport.AddAttribute('tableooo:display-name', pGrandTotal);

    rExport.Element('tableooo:data-pilot-grand-total');
  }

  WriteDataPilots(rDoc: ScDocument): void {
    const rExport = this.rExport;
    const pDPs = rDoc.GetExistingDPCollection();
    if (!pDPs) return;

    const nDPCount = pDPs.GetCount();
    if (!nDPCount) return;

    rExport.Element('table:data-pilot-tables', () => {
      for (let i = 0; i < nDPCount; ++i) {
        const rDP = pDPs.at(i);
        const pDPSave = rDP.GetSaveData();
        if (!pDPSave) continue;

        const aOutRange = rDP.GetOutRange();
        const sTargetRangeAddress = ScRangeStringConverter.GetStringFromRange(aOutRange, rDoc);
        // ScDocAttrIterator: the cells with a pivot button, column by column
        const aButtons: string[] = [];
        for (let nCol = aOutRange.aStart.Col(); nCol <= aOutRange.aEnd.Col(); nCol++) {
          for (let nButtonRow = aOutRange.aStart.Row(); nButtonRow <= aOutRange.aEnd.Row(); nButtonRow++) {
            if (rDoc.GetAttr(nCol, nButtonRow, aOutRange.aStart.Tab(), 'ATTR_MERGE_FLAG') & ScMF.Button) // HasPivotButton
              aButtons.push(ScRangeStringConverter.GetStringFromAddress(new ScAddress(nCol, nButtonRow, aOutRange.aStart.Tab()), rDoc));
          }
        }
        const sName = rDP.GetName();
        const sApplicationData = rDP.GetTag();
        const bRowGrand = pDPSave.GetRowGrand();
        const bColumnGrand = pDPSave.GetColumnGrand();
        rExport.AddAttribute('table:name', sName);
        rExport.AddAttribute('table:application-data', sApplicationData);
        rExport.AddAttribute('table:target-range-address', sTargetRangeAddress);
        rExport.AddAttribute('table:buttons', aButtons.join(' '));
        if (!(bRowGrand && bColumnGrand)) {
          if (bRowGrand) rExport.AddAttribute('table:grand-total', 'row');
          else if (bColumnGrand) rExport.AddAttribute('table:grand-total', 'column');
          else rExport.AddAttribute('table:grand-total', 'none');
        }
        if (pDPSave.GetIgnoreEmptyRows()) rExport.AddAttribute('table:ignore-empty-rows', 'true');
        if (pDPSave.GetRepeatIfEmpty()) rExport.AddAttribute('table:identify-categories', 'true');
        if (!pDPSave.GetFilterButton()) rExport.AddAttribute('table:show-filter-button', 'false');
        if (!pDPSave.GetDrillDown()) rExport.AddAttribute('table:drill-down-on-double-click', 'false');
        if (pDPSave.GetExpandCollapse()) rExport.AddAttribute('loext:show-drill-down-buttons', 'true');
        if (rDP.GetHeaderLayout()) rExport.AddAttribute('table:header-grid-layout', 'true');

        rExport.Element('table:data-pilot-table', () => {
          // grand total elements.

          const pGrandTotalName = pDPSave.GetGrandTotalName();
          if (pGrandTotalName) {
            // Use the new data-pilot-grand-total element.
            if (bRowGrand && bColumnGrand) {
              this.WriteGrandTotal('both', true, pGrandTotalName);
            } else {
              this.WriteGrandTotal('row', bRowGrand, pGrandTotalName);
              this.WriteGrandTotal('column', bColumnGrand, pGrandTotalName);
            }
          }

          if (rDP.IsSheetData()) {
            const pSheetSource = rDP.GetSheetDesc()!;

            if (pSheetSource.HasRangeName()) {
              // ODF 1.3 OFFICE-3665
              // FIXME this was wrongly exported to TABLE namespace since 2011
              // so continue doing that in ODF 1.2 extended, for now
              rExport.AddAttribute('table:name', pSheetSource.GetRangeName());
            }
            const sCellRangeAddress = ScRangeStringConverter.GetStringFromRange(pSheetSource.GetSourceRange(), rDoc);
            rExport.AddAttribute('table:cell-range-address', sCellRangeAddress);
            rExport.Element('table:source-cell-range', () => this.WriteDPFilter(rDoc, pSheetSource.GetQueryParam()));
          }
          this.WriteDimensions(pDPSave);
        });
      }
    });
  }
}

/** The table:data-pilot-tables element of the document, '' without pivot tables. */
export function ExportDataPilotTables(rDoc: ScDocument): string {
  const w = new Writer();
  new ScXMLExportDataPilot(w).WriteDataPilots(rDoc);
  return w.out;
}
