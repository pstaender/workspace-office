// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/xml/xmldpimp.cxx partial
// @upstream sc/source/filter/xml/xmlfilti.cxx partial
// @upstream sc/source/filter/xml/pivotsource.cxx reduced
// @upstream sc/source/filter/xml/XMLConverter.cxx partial
// Pivot tables in ODF (table:data-pilot-tables): their output range, field buttons, options,
// grand totals, fields with levels, subtotals, members, display, sort and layout information and
// field references, and the source cell range (or range name) with its filter
// (ScXMLDataPilotTableContext and its child contexts, ScXMLDPFilterContext, ScXMLDPConditionContext).
// The sources are set after all tables are read (sc::PivotTableSources::process). Left out:
// database and service sources and field groups (table:data-pilot-groups), reported as lost.
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { ScAddress, type ScRange } from '../../../inc/address.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { ScQueryConnect, ScQueryOp } from '../../../inc/global.ts';
import { QueryType, ScQueryEntry } from '../../../inc/queryentry.ts';
import { ScQueryParam } from '../../../inc/queryparam.ts';
import { ScMF } from '../../../inc/scitems.ts';
import { SearchType } from '../../../../unotools/source/i18n/textsearch.ts';
import {
  DataPilotFieldLayoutMode, DataPilotFieldOrientation, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType, DataPilotFieldShowItemsMode,
  DataPilotFieldSortMode, type DataPilotFieldAutoShowInfo, type DataPilotFieldLayoutInfo, type DataPilotFieldReference, type DataPilotFieldSortInfo,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScDPObject } from '../../core/data/dpobject.ts';
import { FieldType, ScDPOutputGeometry } from '../../core/data/dpoutputgeometry.ts';
import { ScDPSaveData, ScDPSaveDimension, ScDPSaveMember } from '../../core/data/dpsave.ts';
import { ScSheetSourceDesc } from '../../core/data/dpshttab.ts';
import { ScRangeStringConverter } from '../../core/tool/rangeutl.ts';
import { ConnStack } from './xmldrani.ts';

/** ScXMLConverter::GetFunctionFromString2 */
export function GetFunctionFromString2(sFunction: string): ScGeneralFunction {
  switch (sFunction) {
    case 'sum': return ScGeneralFunction.SUM;
    case 'auto': return ScGeneralFunction.AUTO;
    case 'count': return ScGeneralFunction.COUNT;
    case 'countnums': return ScGeneralFunction.COUNTNUMS;
    case 'product': return ScGeneralFunction.PRODUCT;
    case 'average': return ScGeneralFunction.AVERAGE;
    case 'median': return ScGeneralFunction.MEDIAN;
    case 'max': return ScGeneralFunction.MAX;
    case 'min': return ScGeneralFunction.MIN;
    case 'stdev': return ScGeneralFunction.STDEV;
    case 'stdevp': return ScGeneralFunction.STDEVP;
    case 'var': return ScGeneralFunction.VAR;
    case 'varp': return ScGeneralFunction.VARP;
    default: return ScGeneralFunction.NONE;
  }
}

/** ScXMLConverter::GetOrientationFromString */
export function GetOrientationFromString(rString: string): DataPilotFieldOrientation {
  switch (rString) {
    case 'column': return DataPilotFieldOrientation.COLUMN;
    case 'row': return DataPilotFieldOrientation.ROW;
    case 'page': return DataPilotFieldOrientation.PAGE;
    case 'data': return DataPilotFieldOrientation.DATA;
    default: return DataPilotFieldOrientation.HIDDEN;
  }
}

/** ScRangeStringConverter::GetTokenByOffset over a space-separated list (quotes protect spaces). */
function splitTokens(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  for (const c of s) {
    if (quote) { cur += c; if (c === quote) quote = ''; } else if (c === "'" || c === '"') { cur += c; quote = c; } else if (c === ' ') { if (cur) out.push(cur); cur = ''; } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

const toFieldType = (nOrient: DataPilotFieldOrientation): FieldType => {
  switch (nOrient) {
    case DataPilotFieldOrientation.COLUMN: return FieldType.Column;
    case DataPilotFieldOrientation.DATA: return FieldType.Data;
    case DataPilotFieldOrientation.PAGE: return FieldType.Page;
    case DataPilotFieldOrientation.ROW: return FieldType.Row;
    default: return FieldType.None;
  }
};

/** sc::PivotTableSources: what is set on the tables once all are read. */
export class PivotTableSources {
  private readonly maSheetSources: { mpDP: ScDPObject; maDesc: ScSheetSourceDesc }[] = [];
  private readonly maSelectedPagesList: { mpDP: ScDPObject; maSelectedPages: Map<string, string> }[] = [];

  appendSheetSource(pObj: ScDPObject, rDesc: ScSheetSourceDesc): void { this.maSheetSources.push({ mpDP: pObj, maDesc: rDesc }); }

  appendSelectedPages(pObj: ScDPObject, rSelected: Map<string, string>): void {
    if (!rSelected.size) return;
    this.maSelectedPagesList.push({ mpDP: pObj, maSelectedPages: rSelected });
  }

  process(): void {
    for (const rSource of this.maSheetSources) rSource.mpDP.SetSheetDesc(rSource.maDesc);

    for (const rItem of this.maSelectedPagesList) {
      // Set selected pages after building all dimension members.
      rItem.mpDP.BuildAllDimensionMembers();
      const pSaveData = rItem.mpDP.GetSaveData();
      if (!pSaveData) return;

      for (const [rDimName, rSelected] of rItem.maSelectedPages) {
        const pDim = pSaveData.GetExistingDimensionByName(rDimName);
        if (!pDim) continue;
        pDim.SetCurrentPage(rSelected);
      }
    }
  }
}

/** ScXMLDPFilterContext with ScXMLDPAndContext, ScXMLDPOrContext and ScXMLDPConditionContext. */
function ReadDPFilter(e: XmlElement): ScQueryParam {
  const aFilterFields = new ScQueryParam();
  aFilterFields.Resize(0);
  let nFilterFieldCount = 0;
  let eSearchType: SearchType = SearchType.Normal;
  let bIsCaseSensitive = false;
  const bSkipDuplicates = e.attrs.has('table:display-duplicates') ? e.attrs.get('table:display-duplicates') !== 'true' : false;
  const conn = new ConnStack();

  const condition = (c: XmlElement): void => {
    const a = c.attrs;
    const aFilterField = new ScQueryEntry();
    aFilterField.nField = Number(a.get('table:field-number') ?? 0);
    aFilterField.eConnect = conn.GetConnection() ? ScQueryConnect.SC_OR : ScQueryConnect.SC_AND;
    bIsCaseSensitive = a.get('table:case-sensitive') === 'true';
    const sOperator = a.get('table:operator') ?? '';
    const sConditionValue = a.get('table:value') ?? '';
    if (sOperator === 'empty') aFilterField.SetQueryByEmpty();
    else if (sOperator === '!empty') aFilterField.SetQueryByNonEmpty();
    else {
      // getOperatorXML
      eSearchType = SearchType.Normal;
      switch (sOperator) {
        case 'match': eSearchType = SearchType.Regexp; aFilterField.eOp = ScQueryOp.SC_EQUAL; break;
        case '!match': eSearchType = SearchType.Regexp; aFilterField.eOp = ScQueryOp.SC_NOT_EQUAL; break;
        case '=': aFilterField.eOp = ScQueryOp.SC_EQUAL; break;
        case '!=': aFilterField.eOp = ScQueryOp.SC_NOT_EQUAL; break;
        case 'bottom percent': aFilterField.eOp = ScQueryOp.SC_BOTPERC; break;
        case 'bottom values': aFilterField.eOp = ScQueryOp.SC_BOTVAL; break;
        case '>': aFilterField.eOp = ScQueryOp.SC_GREATER; break;
        case '>=': aFilterField.eOp = ScQueryOp.SC_GREATER_EQUAL; break;
        case '<': aFilterField.eOp = ScQueryOp.SC_LESS; break;
        case '<=': aFilterField.eOp = ScQueryOp.SC_LESS_EQUAL; break;
        case 'top percent': aFilterField.eOp = ScQueryOp.SC_TOPPERC; break;
        case 'top values': aFilterField.eOp = ScQueryOp.SC_TOPVAL; break;
      }
      const rItem = aFilterField.GetQueryItems()[0]!;
      if (a.get('table:data-type') === 'number') {
        rItem.mfVal = Number(sConditionValue) || 0;
        rItem.maString = sConditionValue;
        rItem.meType = QueryType.ByValue;
      } else {
        rItem.maString = sConditionValue;
        rItem.meType = QueryType.ByString;
        rItem.mfVal = 0.0;
      }
    }
    // AddFilterField
    aFilterFields.Resize(nFilterFieldCount + 1);
    const rEntry = aFilterFields.GetEntry(nFilterFieldCount);
    rEntry.assign(aFilterField);
    rEntry.bDoQuery = true;
    ++nFilterFieldCount;
  };
  const group = (g: XmlElement, bOr: boolean): void => {
    conn.OpenConnection(bOr);
    for (const k of childElements(g)) {
      if (k.name === 'table:filter-condition') condition(k);
      else if (k.name === 'table:filter-and' && bOr) group(k, false);
      // table:filter-or in table:filter-and: not supported in StarOffice
    }
    conn.CloseConnection();
  };
  for (const k of childElements(e)) {
    if (k.name === 'table:filter-and') group(k, false);
    else if (k.name === 'table:filter-or') group(k, true);
    else if (k.name === 'table:filter-condition') condition(k);
  }

  aFilterFields.eSearchType = eSearchType;
  aFilterFields.bCaseSens = bIsCaseSensitive;
  aFilterFields.bDuplicate = !bSkipDuplicates;
  return aFilterFields;
}

/** ScXMLDataPilotFieldContext: one table:data-pilot-field. */
function ReadField(e: XmlElement, cxt: { SetHasCompactField(): void }, lost: Set<string>): { xDim: ScDPSaveDimension; sSelectedPage: string | null } | null {
  const a = e.attrs;
  if (!a.has('table:source-field-name')) return null;
  const sName = a.get('table:source-field-name')!;
  const bDataLayout = a.get('table:is-data-layout-field') === 'true';
  const aDisplayName = a.get('table:display-name') ?? a.get('tableooo:display-name') ?? '';
  const nFunction = a.has('table:function') ? GetFunctionFromString2(a.get('table:function')!) : ScGeneralFunction.NONE;
  const nOrientation = GetOrientationFromString(a.get('table:orientation') ?? '');
  let bSelectedPage = a.has('table:selected-page');
  const sSelectedPage = a.get('table:selected-page') ?? '';
  // use the new extension elements
  if (a.has('loext:ignore-selected-page')) bSelectedPage = false;
  const nUsedHierarchy = Number(a.get('table:used-hierarchy') ?? 1);

  const xDim = new ScDPSaveDimension(sName, bDataLayout);
  if (aDisplayName) xDim.SetLayoutName(aDisplayName);

  for (const k of childElements(e)) {
    switch (k.name) {
      case 'table:data-pilot-level': {
        // ScXMLDataPilotLevelContext
        if (k.attrs.has('table:show-empty')) xDim.SetShowEmpty(k.attrs.get('table:show-empty') === 'true');
        if (k.attrs.has('calcext:repeat-item-labels')) xDim.SetRepeatItemLabels(k.attrs.get('calcext:repeat-item-labels') === 'true');
        for (const l of childElements(k)) {
          switch (l.name) {
            case 'table:data-pilot-subtotals': {
              const maFunctions: ScGeneralFunction[] = [];
              let maDisplayName = '';
              for (const s of childElements(l)) {
                if (s.name !== 'table:data-pilot-subtotal') continue;
                if (s.attrs.has('table:function')) maFunctions.push(GetFunctionFromString2(s.attrs.get('table:function')!));
                const n = s.attrs.get('table:display-name') ?? s.attrs.get('tableooo:display-name');
                if (n !== undefined) maDisplayName = n;
              }
              xDim.SetSubTotals(maFunctions);
              if (maDisplayName) xDim.SetSubtotalName(maDisplayName);
              break;
            }
            case 'table:data-pilot-members':
              for (const m of childElements(l)) {
                if (m.name !== 'table:data-pilot-member' || !m.attrs.has('table:name')) continue; // #i53407# empty name is allowed
                const pMember = new ScDPSaveMember(m.attrs.get('table:name')!);
                const sDisplay = m.attrs.get('table:display-name') ?? m.attrs.get('tableooo:display-name') ?? '';
                if (sDisplay) pMember.SetLayoutName(sDisplay);
                pMember.SetIsVisible(m.attrs.get('table:display') !== 'false');
                pMember.SetShowDetails(m.attrs.get('table:show-details') !== 'false');
                xDim.AddMember(pMember);
              }
              break;
            case 'table:data-pilot-display-info': {
              const aInfo: DataPilotFieldAutoShowInfo = { IsEnabled: l.attrs.get('table:enabled') === 'true', ShowItemsMode: DataPilotFieldShowItemsMode.FROM_TOP, ItemCount: Number(l.attrs.get('table:member-count') ?? 0), DataField: l.attrs.get('table:data-field') ?? '' };
              if (l.attrs.get('table:display-member-mode') === 'from-bottom') aInfo.ShowItemsMode = DataPilotFieldShowItemsMode.FROM_BOTTOM;
              xDim.SetAutoShowInfo(aInfo);
              break;
            }
            case 'table:data-pilot-sort-info': {
              const aInfo: DataPilotFieldSortInfo = { Field: l.attrs.get('table:data-field') ?? '', IsAscending: l.attrs.get('table:order') !== 'descending', Mode: DataPilotFieldSortMode.NONE };
              switch (l.attrs.get('table:sort-mode')) {
                case 'manual': aInfo.Mode = DataPilotFieldSortMode.MANUAL; break;
                case 'name': aInfo.Mode = DataPilotFieldSortMode.NAME; break;
                case 'data': aInfo.Mode = DataPilotFieldSortMode.DATA; break;
              }
              xDim.SetSortInfo(aInfo);
              break;
            }
            case 'table:data-pilot-layout-info': {
              const aInfo: DataPilotFieldLayoutInfo = { LayoutMode: DataPilotFieldLayoutMode.TABULAR_LAYOUT, AddEmptyLines: l.attrs.get('table:add-empty-lines') === 'true' };
              // Ensure that loext:layout-mode="compact" is not overwritten by any value of table:layout-mode.
              for (const sMode of [l.attrs.get('loext:layout-mode'), l.attrs.get('table:layout-mode')]) {
                if (aInfo.LayoutMode === DataPilotFieldLayoutMode.COMPACT_LAYOUT || !sMode) continue;
                if (sMode === 'tabular-layout') aInfo.LayoutMode = DataPilotFieldLayoutMode.TABULAR_LAYOUT;
                else if (sMode === 'outline-subtotals-top') aInfo.LayoutMode = DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_TOP;
                else if (sMode === 'outline-subtotals-bottom') aInfo.LayoutMode = DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_BOTTOM;
                else if (sMode === 'compact-layout') aInfo.LayoutMode = DataPilotFieldLayoutMode.COMPACT_LAYOUT;
              }
              xDim.SetLayoutInfo(aInfo);
              if (aInfo.LayoutMode === DataPilotFieldLayoutMode.COMPACT_LAYOUT) cxt.SetHasCompactField();
              break;
            }
          }
        }
        break;
      }
      case 'table:data-pilot-field-reference': {
        // ScXMLDataPilotFieldReferenceContext
        const aReference: DataPilotFieldReference = { ReferenceType: DataPilotFieldReferenceType.NONE, ReferenceField: k.attrs.get('table:field-name') ?? '', ReferenceItemType: DataPilotFieldReferenceItemType.NAMED, ReferenceItemName: k.attrs.get('table:member-name') ?? '' };
        const types: Record<string, number> = {
          none: DataPilotFieldReferenceType.NONE, 'member-difference': DataPilotFieldReferenceType.ITEM_DIFFERENCE, 'member-percentage': DataPilotFieldReferenceType.ITEM_PERCENTAGE,
          'member-percentage-difference': DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE, 'running-total': DataPilotFieldReferenceType.RUNNING_TOTAL,
          'row-percentage': DataPilotFieldReferenceType.ROW_PERCENTAGE, 'column-percentage': DataPilotFieldReferenceType.COLUMN_PERCENTAGE,
          'total-percentage': DataPilotFieldReferenceType.TOTAL_PERCENTAGE, index: DataPilotFieldReferenceType.INDEX,
        };
        const t = types[k.attrs.get('table:type') ?? ''];
        if (t !== undefined) aReference.ReferenceType = t as DataPilotFieldReference['ReferenceType'];
        switch (k.attrs.get('table:member-type')) {
          case 'named': aReference.ReferenceItemType = DataPilotFieldReferenceItemType.NAMED; break;
          case 'previous': aReference.ReferenceItemType = DataPilotFieldReferenceItemType.PREVIOUS; break;
          case 'next': aReference.ReferenceItemType = DataPilotFieldReferenceItemType.NEXT; break;
        }
        xDim.SetReferenceValue(aReference);
        break;
      }
      case 'table:data-pilot-groups': lost.add('Pivot table field groups'); break;
    }
  }

  // endFastElement
  xDim.SetUsedHierarchy(nUsedHierarchy);
  xDim.SetFunction(nFunction);
  xDim.SetOrientation(nOrientation);
  return { xDim, sSelectedPage: bSelectedPage ? sSelectedPage : null };
}

/** ScXMLDataPilotTableContext: one table:data-pilot-table. */
function ReadDataPilotTable(pDoc: ScDocument, e: XmlElement, rPivotSources: PivotTableSources, lost: Set<string>): void {
  const a = e.attrs;
  const pDPSave = new ScDPSaveData();
  let mnRowFieldCount = 0, mnColFieldCount = 0, mnPageFieldCount = 0, mnDataFieldCount = 0;
  let mnDataLayoutType: DataPilotFieldOrientation = DataPilotFieldOrientation.HIDDEN;
  const maRowGrandTotal = { mbVisible: true, maDisplayName: '' };
  const maColGrandTotal = { mbVisible: true, maDisplayName: '' };
  let bHasCompactField = false;
  const maSelectedPages = new Map<string, string>();

  const sDataPilotTableName = a.get('table:name') ?? '';
  const sApplicationData = a.get('table:application-data') ?? '';
  switch (a.get('table:grand-total')) {
    case undefined: case 'both': break;
    case 'row': maRowGrandTotal.mbVisible = true; maColGrandTotal.mbVisible = false; break;
    case 'column': maRowGrandTotal.mbVisible = false; maColGrandTotal.mbVisible = true; break;
    default: maRowGrandTotal.mbVisible = false; maColGrandTotal.mbVisible = false; break;
  }
  const bIgnoreEmptyRows = a.get('table:ignore-empty-rows') === 'true';
  const bIdentifyCategories = a.get('table:identify-categories') === 'true';
  const aTargetRangeAddress: ScRange | null = ScRangeStringConverter.GetRangeFromString(a.get('table:target-range-address') ?? '', pDoc);
  const sButtons = a.get('table:buttons') ?? '';
  const bShowFilter = a.has('table:show-filter-button') ? a.get('table:show-filter-button') === 'true' : true;
  const bDrillDown = a.has('table:drill-down-on-double-click') ? a.get('table:drill-down-on-double-click') === 'true' : true;
  const bShowExpandCollapse = a.get('loext:show-drill-down-buttons') === 'true';
  const bHeaderGridLayout = a.get('table:header-grid-layout') === 'true';

  let bSourceCellRange = false;
  let sSourceRangeName = '';
  let aSourceCellRangeAddress: ScRange | null = null;
  let aSourceQueryParam = new ScQueryParam();

  const AddDimension = (pDim: ScDPSaveDimension): void => {
    if (pDim.IsDataLayout()) mnDataLayoutType = pDim.GetOrientation();

    //  if a dimension with that name has already been inserted,
    //  mark the new one as duplicate
    if (!pDim.IsDataLayout() && pDPSave.GetExistingDimensionByName(pDim.GetName())) pDim.SetDupFlag(true);

    switch (pDim.GetOrientation()) {
      case DataPilotFieldOrientation.ROW: ++mnRowFieldCount; break;
      case DataPilotFieldOrientation.COLUMN: ++mnColFieldCount; break;
      case DataPilotFieldOrientation.PAGE: ++mnPageFieldCount; break;
      case DataPilotFieldOrientation.DATA: ++mnDataFieldCount; break;
      default: break;
    }

    pDPSave.AddDimension(pDim);
  };

  for (const k of childElements(e)) {
    switch (k.name) {
      case 'table:database-source-sql': case 'table:database-source-table': case 'table:database-source-query': case 'table:source-service':
        lost.add('Pivot tables with a database or external source');
        return;
      case 'table:data-pilot-grand-total': case 'tableooo:data-pilot-grand-total': {
        // ScXMLDataPilotGrandTotalContext, SetGrandTotal
        const bVisible = k.attrs.get('table:display') === 'true';
        const rDisplayName = k.attrs.get('table:display-name') ?? k.attrs.get('tableooo:display-name') ?? '';
        const eOrient = k.attrs.get('table:orientation');
        if (eOrient === 'both' || eOrient === 'row') { maRowGrandTotal.mbVisible = bVisible; maRowGrandTotal.maDisplayName = rDisplayName; }
        if (eOrient === 'both' || eOrient === 'column') { maColGrandTotal.mbVisible = bVisible; maColGrandTotal.maDisplayName = rDisplayName; }
        break;
      }
      case 'table:source-cell-range': {
        // ScXMLSourceCellRangeContext
        const sAddr = k.attrs.get('table:cell-range-address');
        if (sAddr !== undefined) {
          const r = ScRangeStringConverter.GetRangeFromString(sAddr, pDoc);
          if (r) { aSourceCellRangeAddress = r; bSourceCellRange = true; }
        }
        if (k.attrs.has('table:name')) { sSourceRangeName = k.attrs.get('table:name')!; bSourceCellRange = true; }
        for (const f of childElements(k)) if (f.name === 'table:filter') aSourceQueryParam = ReadDPFilter(f);
        break;
      }
      case 'table:data-pilot-field': {
        const r = ReadField(k, { SetHasCompactField: () => { bHasCompactField = true; } }, lost);
        if (!r) break;
        if (r.sSelectedPage !== null) maSelectedPages.set(r.xDim.GetName(), r.sSelectedPage);
        AddDimension(r.xDim);
        break;
      }
    }
  }

  // endFastElement
  if (!aTargetRangeAddress) return;

  const pDPObject = new ScDPObject(pDoc);
  pDPObject.SetName(sDataPilotTableName);
  pDPObject.SetTag(sApplicationData);
  pDPObject.SetOutRange(aTargetRangeAddress);
  pDPObject.SetHeaderLayout(bHeaderGridLayout);

  if (bSourceCellRange) {
    const aSheetDesc = new ScSheetSourceDesc(pDoc);
    if (sSourceRangeName)
      // Range name takes precedence.
      aSheetDesc.SetRangeName(sSourceRangeName);
    else if (aSourceCellRangeAddress) aSheetDesc.SetSourceRange(aSourceCellRangeAddress);
    aSheetDesc.SetQueryParam(aSourceQueryParam);
    rPivotSources.appendSheetSource(pDPObject, aSheetDesc);
  }

  rPivotSources.appendSelectedPages(pDPObject, maSelectedPages);

  pDPSave.SetRowGrand(maRowGrandTotal.mbVisible);
  pDPSave.SetColumnGrand(maColGrandTotal.mbVisible);
  if (maRowGrandTotal.maDisplayName)
    // TODO: Right now, we only support one grand total name for both
    // column and row totals.  Take the value from the row total for
    // now.
    pDPSave.SetGrandTotalName(maRowGrandTotal.maDisplayName);

  pDPSave.SetIgnoreEmptyRows(bIgnoreEmptyRows);
  pDPSave.SetRepeatIfEmpty(bIdentifyCategories);
  pDPSave.SetFilterButton(bShowFilter);
  pDPSave.SetDrillDown(bDrillDown);
  pDPSave.SetExpandCollapse(bShowExpandCollapse);
  pDPObject.SetSaveData(pDPSave);

  const pDPCollection = pDoc.GetDPCollection();

  // #i94570# Names have to be unique, or the tables can't be accessed by API.
  if (pDPCollection.GetByName(pDPObject.GetName())) pDPObject.SetName(''); // ignore the invalid name, create a new name in AfterXMLLoading

  // SetButtons
  const aGeometry = new ScDPOutputGeometry(aTargetRangeAddress, bShowFilter);
  aGeometry.setColumnFieldCount(mnColFieldCount);
  aGeometry.setRowFieldCount(mnRowFieldCount);
  aGeometry.setPageFieldCount(mnPageFieldCount);
  aGeometry.setDataFieldCount(mnDataFieldCount);
  aGeometry.setDataLayoutType(toFieldType(mnDataLayoutType));
  aGeometry.setHeaderLayout(bHeaderGridLayout);

  const aRowDims = pDPSave.GetAllDimensionsByOrientation(DataPilotFieldOrientation.ROW);
  const aColDims = pDPSave.GetAllDimensionsByOrientation(DataPilotFieldOrientation.COLUMN);
  const aPageDims = pDPSave.GetAllDimensionsByOrientation(DataPilotFieldOrientation.PAGE);
  const getDimension = (eType: FieldType, nPos: number): ScDPSaveDimension | null => {
    switch (eType) {
      case FieldType.Column: return aColDims[nPos] ?? null;
      case FieldType.Row: return aRowDims[nPos] ?? null;
      case FieldType.Page: return aPageDims[nPos] ?? null;
      default: return null;
    }
  };

  for (const sAddress of splitTokens(sButtons)) {
    const aScAddress: ScAddress | null = ScRangeStringConverter.GetAddressFromString(sAddress, pDoc);
    if (!aScAddress) continue;
    const [eType, nPos] = aGeometry.getFieldButtonType(aScAddress);
    const pDim = getDimension(eType, nPos);
    const bDimension = pDim !== null;
    const bDataLayout = !!pDim && pDim.IsDataLayout();
    const bHasHidden = !!pDim && pDim.HasInvisibleMember();
    const bPageDim = !!pDim && pDim.GetOrientation() === DataPilotFieldOrientation.PAGE;

    if (bPageDim) {
      // Page dimension needs 2 buttons.
      pDoc.ApplyFlagsTab(aScAddress.Col(), aScAddress.Row(), aScAddress.Col(), aScAddress.Row(), aScAddress.Tab(), ScMF.Button);

      let nMFlag: number = ScMF.ButtonPopup;
      if (bHasHidden) nMFlag |= ScMF.HiddenMember;
      pDoc.ApplyFlagsTab(aScAddress.Col() + 1, aScAddress.Row(), aScAddress.Col() + 1, aScAddress.Row(), aScAddress.Tab(), nMFlag);
    } else {
      let nMFlag: number = ScMF.Button;
      if (bDataLayout) {
        // Data layout dimension only has a plain button with no popup.
      } else if (bDimension) {
        // Normal dimension has a popup arrow button.
        if (bHasHidden) nMFlag |= ScMF.HiddenMember;
        nMFlag |= bHasCompactField ? ScMF.ButtonPopup2 : ScMF.ButtonPopup;
      }
      pDoc.ApplyFlagsTab(aScAddress.Col(), aScAddress.Row(), aScAddress.Col(), aScAddress.Row(), aScAddress.Tab(), nMFlag);
    }
  }

  pDPObject.RefreshAfterLoad();

  pDPCollection.InsertNewTable(pDPObject);
}

/** Read table:data-pilot-tables, after the cells (the buttons are cell attributes). */
export function ImportDataPilotTables(pDoc: ScDocument, e: XmlElement, lost: Set<string>): void {
  const rPivotSources = new PivotTableSources();
  for (const k of childElements(e)) if (k.name === 'table:data-pilot-table') ReadDataPilotTable(pDoc, k, rPivotSources, lost);
  rPivotSources.process();

  // ScDocShell's AfterXMLLoading: tables without a (valid) name get a new one (#i94570#).
  const pDPCollection = pDoc.GetDPCollection();
  for (let nDP = 0; nDP < pDPCollection.GetCount(); ++nDP) {
    const rDPObj = pDPCollection.at(nDP);
    if (!rDPObj.GetName()) rDPObj.SetName(pDPCollection.CreateNewName());
  }
}
