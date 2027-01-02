// The state of the Pivot Table Layout dialog (sc/source/ui/dbgui/PivotLayoutDialog.cxx and its
// lists, PivotLayoutTreeList*.cxx): the available fields and the fields of the four areas, the
// options, source and destination, and what OK makes of them (ApplySaveData, ApplyLabelData,
// GetDestination). Kept apart from the React dialog (ui/PivotDialogs.tsx) so it can be tested in
// Node. The lists hold ScItemValue-like items as upstream's tree views do.
import { ScAddress, ScRange, ScRefFlags } from '@lo/sc/inc/address.ts';
import { PIVOT_DATA_FIELD, ScPivotField, ScPivotFuncData, ScPivotParam, type ScDPLabelData, type ScPivotFieldVector } from '@lo/sc/inc/pivot.ts';
import { PivotFunc } from '@lo/sc/source/core/data/dpglobal.ts';
import { ScDPObject } from '@lo/sc/source/core/data/dpobject.ts';
import { ScDPSaveData } from '@lo/sc/source/core/data/dpsave.ts';
import { ScDPUtil } from '@lo/sc/source/core/data/dputil.ts';
import type { ScDocument } from '@lo/sc/source/core/data/document.ts';
import { DataPilotFieldOrientation, DataPilotFieldShowItemsMode, DataPilotFieldSortMode, type DataPilotFieldReference } from '@lo/offapi/com/sun/star/sheet/datapilot.ts';

/** ScItemValue: a field in one of the lists. */
export interface PivotItem {
  maName: string;
  maFunctionData: ScPivotFuncData;
  /** the item of the available fields this one was made from (mpOriginalItemValue) */
  mpOriginalItemValue: PivotItem | null;
}

export type PivotListType = 'label' | 'page' | 'column' | 'row' | 'data';

const newItem = (maName: string, nCol: number, nFuncMask: number): PivotItem => {
  const it: PivotItem = { maName, maFunctionData: new ScPivotFuncData(nCol, nFuncMask), mpOriginalItemValue: null };
  it.mpOriginalItemValue = it;
  return it;
};

/** ScItemValue(const ScItemValue*): a copy that keeps the original. */
const copyItem = (p: PivotItem): PivotItem => {
  const f = new ScPivotFuncData(p.maFunctionData.mnCol, p.maFunctionData.mnFuncMask);
  f.mnOriginalDim = p.maFunctionData.mnOriginalDim;
  f.mnDupCount = p.maFunctionData.mnDupCount;
  f.maFieldRef = { ...p.maFunctionData.maFieldRef };
  return { maName: p.maName, maFunctionData: f, mpOriginalItemValue: p };
};

/** The function names of the data field list (lclGetFunctionMaskName: STR_FUN_TEXT_*). */
export const FUNCTION_MASK_NAMES: Record<number, string> = {
  [PivotFunc.Sum]: 'Sum', [PivotFunc.Count]: 'Count', [PivotFunc.Average]: 'Average', [PivotFunc.Median]: 'Median', [PivotFunc.Max]: 'Max',
  [PivotFunc.Min]: 'Min', [PivotFunc.Product]: 'Product', [PivotFunc.CountNum]: 'Count', [PivotFunc.StdDev]: 'StDev', [PivotFunc.StdDevP]: 'StDev',
  [PivotFunc.StdVar]: 'Var', [PivotFunc.StdVarP]: 'Var',
};

/** lclCreateDataItemName: "Sum - Score", "Sum - Score 1" for a duplicate. fnName translates. */
export function lclCreateDataItemName(nFunctionMask: number, rName: string, nDuplicationCount: number, fnName: (s: string) => string = (s) => s): string {
  let aBuffer = fnName(FUNCTION_MASK_NAMES[nFunctionMask] ?? '') + ' - ' + rName;
  if (nDuplicationCount > 0) aBuffer += ' ' + String(nDuplicationCount);
  return aBuffer;
}

/** ScAreaNameIterator without the database ranges: the global names that are references, by name. */
export function namedRanges(rDoc: ScDocument): { name: string; range: ScRange }[] {
  const out: { name: string; range: ScRange }[] = [];
  const pNames = rDoc.GetRangeName();
  if (pNames) for (const r of pNames) { const aRange = r.IsReference(); if (aRange) out.push({ name: r.GetName(), range: aRange }); }
  return out.sort((a, b) => (a.name.toUpperCase() < b.name.toUpperCase() ? -1 : a.name.toUpperCase() > b.name.toUpperCase() ? 1 : 0));
}

/** lclGetRangeForNamedRange */
function lclGetRangeForNamedRange(aName: string, rDocument: ScDocument): ScRange | null {
  const pData = rDocument.GetRangeName()?.findByUpperName(aName.toUpperCase());
  return pData ? pData.IsReference() : null;
}

/** The controls of the Data Field Options dialog (ScDPSubtotalOptDlg). Data fields are given by
    their position in PushDataFieldNames. */
export interface FieldOptions {
  eSort: 'ascending' | 'descending' | 'manual';
  /** -1: by the field's own names */
  nSortBy: number;
  nLayoutMode: number;
  bEmptyLine: boolean;
  bRepeatItemLabels: boolean;
  bShow: boolean;
  nShow: number;
  nShowFrom: number;
  nShowUsing: number;
  aHidden: boolean[];
}

export type DataFieldName = ReturnType<PivotLayout['PushDataFieldNames']>[number];
const unoName = (r: DataFieldName) => ScDPUtil.createDuplicateDimensionName(r.maName, r.mnDupCount);

/** ScDPSubtotalOptDlg::Init */
export function InitFieldOptions(rLabelData: ScDPLabelData, rDataFields: DataFieldName[]): FieldOptions {
  const { maSortInfo: rSort, maLayoutInfo: rLayout, maShowInfo: rShow } = rLabelData;
  let nSortMode = rSort.Mode;
  let nSortBy = -1;
  if (nSortMode === DataPilotFieldSortMode.DATA) {
    nSortBy = rDataFields.findIndex((r) => unoName(r) === rSort.Field);
    if (nSortBy < 0) nSortMode = DataPilotFieldSortMode.MANUAL;
  }
  const bManual = nSortMode === DataPilotFieldSortMode.NONE || nSortMode === DataPilotFieldSortMode.MANUAL;
  return {
    eSort: bManual ? 'manual' : rSort.IsAscending ? 'ascending' : 'descending', nSortBy,
    nLayoutMode: rLayout.LayoutMode, bEmptyLine: rLayout.AddEmptyLines, bRepeatItemLabels: rLabelData.mbRepeatItemLabels,
    bShow: rShow.IsEnabled, nShow: rShow.ItemCount < 1 ? 10 /* SC_SHOW_DEFAULT */ : rShow.ItemCount, nShowFrom: rShow.ShowItemsMode,
    nShowUsing: Math.max(0, rDataFields.findIndex((r) => unoName(r) === rShow.DataField)),
    aHidden: rLabelData.maMembers.map((m) => !m.mbVisible),
  };
}

/** ScDPSubtotalOptDlg::FillLabelData (without the hierarchy: sheet data has one only) */
export function FillLabelData(rLabelData: ScDPLabelData, o: FieldOptions, rDataFields: DataFieldName[]): void {
  // *** SORTING ***
  if (o.eSort === 'manual') rLabelData.maSortInfo.Mode = DataPilotFieldSortMode.MANUAL;
  else rLabelData.maSortInfo.Mode = o.nSortBy < 0 ? DataPilotFieldSortMode.NAME : DataPilotFieldSortMode.DATA;
  const pSortField = rDataFields[o.nSortBy];
  if (pSortField) rLabelData.maSortInfo.Field = unoName(pSortField);
  if (o.eSort !== 'manual') rLabelData.maSortInfo.IsAscending = o.eSort === 'ascending';

  // *** LAYOUT MODE ***
  rLabelData.maLayoutInfo.LayoutMode = o.nLayoutMode;
  rLabelData.maLayoutInfo.AddEmptyLines = o.bEmptyLine;
  rLabelData.mbRepeatItemLabels = o.bRepeatItemLabels;

  // *** AUTO SHOW ***
  const pShowField = rDataFields[o.nShowUsing];
  if (pShowField) {
    rLabelData.maShowInfo.IsEnabled = o.bShow;
    rLabelData.maShowInfo.ShowItemsMode = o.nShowFrom === DataPilotFieldShowItemsMode.FROM_BOTTOM ? DataPilotFieldShowItemsMode.FROM_BOTTOM : DataPilotFieldShowItemsMode.FROM_TOP;
    rLabelData.maShowInfo.ItemCount = o.nShow;
    rLabelData.maShowInfo.DataField = unoName(pShowField);
  }

  // *** HIDDEN ITEMS ***
  rLabelData.maMembers.forEach((m, n) => { m.mbVisible = !o.aHidden[n]; });
}

export type SourceMode = 'selection' | 'named';
export type DestinationMode = 'newsheet' | 'selection' | 'named';

export class PivotLayout {
  readonly mrDocument: ScDocument;
  maPivotTableObject: ScDPObject;
  readonly mbNewPivotTable: boolean;
  maPivotParameters = new ScPivotParam();

  /** the available fields by dimension (ScPivotLayoutTreeListLabel's maItemValues) */
  private maItemValues: PivotItem[] = [];
  private maDataItem = 0;
  readonly lists: Record<PivotListType, PivotItem[]> = { label: [], page: [], column: [], row: [], data: [] };

  bIgnoreEmptyRows = false;
  bIdentifyCategories = false;
  bTotalColumns = true;
  bTotalRows = true;
  bAddFilter = false;
  bDrillToDetail = false;
  bExpandCollapse = false;

  sourceMode: SourceMode = 'selection';
  sourceEnabled = true;
  sourceText = '';
  sourceName = '';
  destMode: DestinationMode = 'newsheet';
  destText = '';
  destName = '';
  readonly maNamedRanges: { name: string; range: ScRange }[];

  constructor(rDocument: ScDocument, pPivotTableObject: ScDPObject, bNewPivotTable: boolean) {
    this.mrDocument = rDocument;
    this.maPivotTableObject = new ScDPObject(pPivotTableObject);
    this.mbNewPivotTable = bNewPivotTable;
    this.maNamedRanges = namedRanges(rDocument);

    // Initialize Data
    this.maPivotTableObject.FillOldParam(this.maPivotParameters);
    this.maPivotTableObject.FillLabelData(this.maPivotParameters);
    this.FillValuesToListBoxes();

    // Initialize Options
    const pSaveData = this.maPivotTableObject.GetSaveData();
    if (pSaveData === null) {
      this.bAddFilter = false;
      this.bDrillToDetail = false;
      this.bExpandCollapse = false;
    } else {
      this.bAddFilter = pSaveData.GetFilterButton();
      this.bDrillToDetail = pSaveData.GetDrillDown();
      this.bExpandCollapse = pSaveData.GetExpandCollapse();
    }

    this.bIgnoreEmptyRows = this.maPivotParameters.bIgnoreEmptyRows;
    this.bIdentifyCategories = this.maPivotParameters.bDetectCategories;
    this.bTotalColumns = this.maPivotParameters.bMakeTotalCol;
    this.bTotalRows = this.maPivotParameters.bMakeTotalRow;

    this.SetupSource();
    this.SetupDestination();
  }

  private SetupSource(): void {
    const pSheetSourceDesc = this.maPivotTableObject.GetSheetDesc();
    if (!pSheetSourceDesc) { this.sourceEnabled = false; return; }
    const aSourceRange = pSheetSourceDesc.GetSourceRange();
    if (!aSourceRange.IsValid()) { this.sourceEnabled = false; return; }
    this.sourceText = aSourceRange.Format(this.mrDocument, ScRefFlags.RANGE_ABS_3D);

    // Setup Named Ranges
    const pNamed = this.maNamedRanges.find((n) => n.range.equals(aSourceRange));
    if (pNamed) {
      this.sourceName = pNamed.name;
      this.sourceMode = 'named';
    } else {
      // If entries - select first entry
      this.sourceName = this.maNamedRanges[0]?.name ?? '';
      this.sourceMode = 'selection';
    }
  }

  private SetupDestination(): void {
    // If entries - select first entry, otherwise disable the radio button.
    this.destName = this.maNamedRanges[0]?.name ?? '';

    if (this.mbNewPivotTable) {
      this.destMode = 'newsheet';
    } else {
      const aAddress = new ScAddress(this.maPivotParameters.nCol, this.maPivotParameters.nRow, this.maPivotParameters.nTab);
      this.destText = aAddress.Format(ScRefFlags.ADDR_ABS_3D, this.mrDocument);
      this.destMode = 'selection';
    }
  }

  private FillValuesToListBoxes(): void {
    // FillLabelFields
    this.lists.label = [];
    this.maItemValues = [];
    for (const pLabelData of this.maPivotParameters.maLabelArray) {
      const pValue = newItem(pLabelData.maName, pLabelData.mnCol, pLabelData.mnFuncMask);
      this.maItemValues.push(pValue);
      if (pLabelData.mbDataLayout) this.maDataItem = this.maItemValues.length - 1;
      if (pLabelData.mnOriginalDim < 0 && !pLabelData.mbDataLayout) this.lists.label.push(pValue);
    }
    // FillDataField
    this.lists.data = [];
    for (const rField of this.maPivotParameters.maDataFields) {
      if (rField.nCol === PIVOT_DATA_FIELD) continue;
      const nColumn = rField.mnOriginalDim >= 0 ? rField.mnOriginalDim : rField.nCol;
      const pOriginalItemValue = this.GetItem(nColumn);
      const pItemValue = newItem(pOriginalItemValue.maName, nColumn, rField.nFuncMask);
      pItemValue.mpOriginalItemValue = pOriginalItemValue;
      pItemValue.maFunctionData.mnOriginalDim = rField.mnOriginalDim;
      pItemValue.maFunctionData.maFieldRef = { ...rField.maFieldRef };
      this.AdjustDuplicateCount(pItemValue);
      this.lists.data.push(pItemValue);
    }
    // FillFields
    const fill = (rFieldVector: ScPivotFieldVector): PivotItem[] => rFieldVector.map((rField) => newItem(this.GetItem(rField.nCol).maName, rField.nCol, rField.nFuncMask));
    this.lists.column = fill(this.maPivotParameters.maColFields);
    this.lists.row = fill(this.maPivotParameters.maRowFields);
    this.lists.page = fill(this.maPivotParameters.maPageFields);
  }

  IsDataElement(nColumn: number): boolean {
    return nColumn === PIVOT_DATA_FIELD || nColumn === this.maDataItem;
  }

  GetItem(nColumn: number): PivotItem {
    if (nColumn === PIVOT_DATA_FIELD) return this.maItemValues[this.maDataItem]!;
    return this.maItemValues[nColumn]!;
  }

  GetLabelData(nColumn: number): ScDPLabelData {
    return this.maPivotParameters.maLabelArray[nColumn]!;
  }

  /** The text of an entry: the field name, "Sum - Field" in the data list. */
  entryText(eList: PivotListType, p: PivotItem, fnName?: (s: string) => string): string {
    if (eList !== 'data') return p.maName;
    return lclCreateDataItemName(p.maFunctionData.mnFuncMask, p.maName, p.maFunctionData.mnDupCount, fnName);
  }

  /** Drops the entry nSource of eSource into eTarget at nTarget (-1: at the end):
      InsertEntryForSourceTarget of the target list. */
  InsertEntryForSourceTarget(eSource: PivotListType, nSource: number, eTarget: PivotListType, nTarget = -1): void {
    const rSource = this.lists[eSource];
    const pItemValue = rSource[nSource];
    if (!pItemValue) return;
    const rTarget = this.lists[eTarget];
    const at = (n: number) => (n < 0 || n > rTarget.length ? rTarget.length : n);

    switch (eTarget) {
      case 'label':
        // ScPivotLayoutTreeListLabel: dropping on the available fields removes the entry
        if (eSource === 'label') return;
        rSource.splice(nSource, 1);
        return;
      case 'data': {
        if (this.IsDataElement(pItemValue.maFunctionData.mnCol)) return;
        if (eSource === 'data') {
          rSource.splice(nSource, 1);
          rTarget.splice(at(nTarget > nSource ? nTarget - 1 : nTarget), 0, pItemValue);
        } else this.InsertDataEntryForItem(pItemValue.mpOriginalItemValue!, nTarget);
        return;
      }
      default: {
        const pOriginalItemValue = pItemValue.mpOriginalItemValue!;
        // Don't allow to add "Data" element to page fields
        if (eTarget === 'page' && this.IsDataElement(pItemValue.maFunctionData.mnCol)) return;
        // a move within the list keeps its position right
        let nPos = nTarget;
        if (eSource === eTarget && nTarget > nSource) nPos--;
        this.ItemInserted(pOriginalItemValue, eTarget);
        const pListItemValue = copyItem(pOriginalItemValue);
        if (eSource === eTarget) pListItemValue.maFunctionData.mnFuncMask = pItemValue.maFunctionData.mnFuncMask;
        rTarget.splice(nPos < 0 || nPos > rTarget.length ? rTarget.length : nPos, 0, pListItemValue);
      }
    }
  }

  /** ScPivotLayoutTreeListData::InsertEntryForItem */
  private InsertDataEntryForItem(pItemValue: PivotItem, nPosition: number): void {
    const pDataItemValue = copyItem(pItemValue);
    const rFunctionData = pDataItemValue.maFunctionData;
    if (rFunctionData.mnFuncMask === PivotFunc.NONE || rFunctionData.mnFuncMask === PivotFunc.Auto) rFunctionData.mnFuncMask = PivotFunc.Sum;
    this.AdjustDuplicateCount(pDataItemValue);
    const rTarget = this.lists.data;
    rTarget.splice(nPosition < 0 || nPosition > rTarget.length ? rTarget.length : nPosition, 0, pDataItemValue);
  }

  /** ItemInserted: a field is in one of the row, column and filter lists only. */
  private ItemInserted(pItemValue: PivotItem, eType: PivotListType): void {
    const removeEntryForItem = (rList: PivotItem[]) => {
      for (let i = rList.length - 1; i >= 0; i--) if (rList[i]!.mpOriginalItemValue === pItemValue) rList.splice(i, 1);
    };
    for (const e of ['row', 'column', 'page'] as const) removeEntryForItem(this.lists[e]);
    if (eType === 'label') removeEntryForItem(this.lists.data);
  }

  /** The Delete key on an entry. */
  remove(eList: PivotListType, nEntry: number): void {
    if (eList === 'label') return;
    this.lists[eList].splice(nEntry, 1);
  }

  /** AdjustDuplicateCount: the same field with the same function again gets the next number. */
  private AdjustDuplicateCount(pInputItemValue: PivotItem): void {
    const rInputFunctionData = pInputItemValue.maFunctionData;
    let bFoundDuplicate = false;
    rInputFunctionData.mnDupCount = 0;
    let nMaxDuplicateCount = 0;
    for (const pItemValue of this.lists.data) {
      if (pItemValue === pInputItemValue) continue;
      const rFunctionData = pItemValue.maFunctionData;
      if (rFunctionData.mnCol === rInputFunctionData.mnCol && rFunctionData.mnFuncMask === rInputFunctionData.mnFuncMask) {
        bFoundDuplicate = true;
        if (rFunctionData.mnDupCount > nMaxDuplicateCount) nMaxDuplicateCount = rFunctionData.mnDupCount;
      }
    }
    if (bFoundDuplicate) rInputFunctionData.mnDupCount = nMaxDuplicateCount + 1;
  }

  /** The Data Field dialog's OK (ScPivotLayoutTreeListData::DoubleClickHdl). */
  SetDataFunction(nEntry: number, nFuncMask: number, aFieldRef: DataPilotFieldReference): void {
    const pCurrentItemValue = this.lists.data[nEntry];
    if (!pCurrentItemValue) return;
    const rFunctionData = pCurrentItemValue.maFunctionData;
    rFunctionData.mnFuncMask = nFuncMask;
    this.GetLabelData(rFunctionData.mnCol).mnFuncMask = nFuncMask;
    rFunctionData.maFieldRef = { ...aFieldRef };
    this.AdjustDuplicateCount(pCurrentItemValue);
  }

  /** The Row/Column/Filter field dialog's OK (ScPivotLayoutTreeList::DoubleClickHdl): the
      subtotals of the entry, the label data changed by fnFill (ScDPSubtotalDlg::FillLabelData). */
  SetFieldSubtotals(eList: PivotListType, nEntry: number, nFuncMask: number, fnFill: (rLabelData: ScDPLabelData) => void): void {
    const pCurrentItemValue = this.lists[eList][nEntry];
    if (!pCurrentItemValue) return;
    fnFill(this.GetLabelData(pCurrentItemValue.maFunctionData.mnCol));
    pCurrentItemValue.maFunctionData.mnFuncMask = nFuncMask;
  }

  /** The names of the data fields for the field options (PushDataFieldNames). A field used twice
      counts here, where upstream gives every use the name of the first. */
  PushDataFieldNames(fnName?: (s: string) => string): { maName: string; maLayoutName: string; mnDupCount: number }[] {
    const rDataFieldNames: { maName: string; maLayoutName: string; mnDupCount: number }[] = [];
    for (const pEachItemValue of this.lists.data) {
      const nColumn = pEachItemValue.maFunctionData.mnCol;
      const rLabelData = this.GetLabelData(nColumn);
      if (!rLabelData.maName) continue;
      let sLayoutName = rLabelData.maLayoutName;
      if (!sLayoutName) sLayoutName = lclCreateDataItemName(pEachItemValue.maFunctionData.mnFuncMask, pEachItemValue.maName, pEachItemValue.maFunctionData.mnDupCount, fnName);
      rDataFieldNames.push({ maName: rLabelData.maName, maLayoutName: sLayoutName, mnDupCount: rLabelData.mnDupCount + rDataFieldNames.filter((r) => r.maName === rLabelData.maName).length });
    }
    return rDataFieldNames;
  }

  /** UpdateSourceRange: a new source range (selection mode, from sourceText) or named range
      (named mode, from sourceName) refills the lists. Returns false for an invalid reference. */
  UpdateSourceRange(): boolean {
    const pDesc = this.maPivotTableObject.GetSheetDesc();
    if (!pDesc) return true;

    const aSourceSheet = pDesc.clone();

    if (this.sourceMode === 'named') {
      const aSourceRange = lclGetRangeForNamedRange(this.sourceName, this.mrDocument);
      if (!aSourceRange || !aSourceRange.IsValid() || aSourceSheet.GetSourceRange().equals(aSourceRange)) return true;
      aSourceSheet.SetRangeName(this.sourceName);
    } else {
      let aSourceRange: ScRange | null = new ScRange();
      const nResult = aSourceRange.Parse(this.sourceText, this.mrDocument);
      if (!(nResult & ScRefFlags.VALID)) aSourceRange = lclGetRangeForNamedRange(this.sourceText, this.mrDocument);
      else if (!(nResult & ScRefFlags.TAB_3D)) {
        // a range without a sheet is on the sheet of the old source
        aSourceRange.aStart.SetTab(pDesc.GetSourceRange().aStart.Tab());
        aSourceRange.aEnd.SetTab(pDesc.GetSourceRange().aStart.Tab());
      }
      if (!aSourceRange || !aSourceRange.IsValid()) return false;

      if (aSourceSheet.GetSourceRange().equals(aSourceRange)) return true;

      aSourceSheet.SetSourceRange(aSourceRange);
      if (aSourceSheet.CheckSourceRange()) return false;
    }

    this.maPivotTableObject.SetSheetDesc(aSourceSheet);
    this.maPivotTableObject.FillOldParam(this.maPivotParameters);
    this.maPivotTableObject.FillLabelData(this.maPivotParameters);
    this.FillValuesToListBoxes();
    return true;
  }

  /** PushEntriesToPivotFieldVector: the data layout field goes last. */
  private PushEntriesToPivotFieldVector(eList: PivotListType): ScPivotFieldVector {
    const rVector: ScPivotFieldVector = [];
    let oDataField: ScPivotField | null = null;
    for (const pItemValue of this.lists[eList]) {
      const rFunctionData = pItemValue.maFunctionData;

      const aField = new ScPivotField();
      aField.nCol = rFunctionData.mnCol;
      aField.mnOriginalDim = rFunctionData.mnOriginalDim;
      aField.nFuncMask = rFunctionData.mnFuncMask;
      aField.mnDupCount = rFunctionData.mnDupCount;
      aField.maFieldRef = { ...rFunctionData.maFieldRef };

      if (aField.nCol === PIVOT_DATA_FIELD) oDataField = aField;
      else rVector.push(aField);
    }
    if (oDataField) rVector.push(oDataField);
    return rVector;
  }

  /** ApplySaveData and ApplyLabelData: the save data OK makes. */
  SaveData(): ScDPSaveData {
    const rSaveData = new ScDPSaveData();
    rSaveData.SetIgnoreEmptyRows(this.bIgnoreEmptyRows);
    rSaveData.SetRepeatIfEmpty(this.bIdentifyCategories);
    rSaveData.SetColumnGrand(this.bTotalColumns);
    rSaveData.SetRowGrand(this.bTotalRows);
    rSaveData.SetFilterButton(this.bAddFilter);
    rSaveData.SetDrillDown(this.bDrillToDetail);
    rSaveData.SetExpandCollapse(this.bExpandCollapse);

    const xSource = this.maPivotTableObject.GetSource();
    const rLabels = this.maPivotParameters.maLabelArray;

    const aPageFieldVector = this.PushEntriesToPivotFieldVector('page');
    ScDPObject.ConvertOrientation(rSaveData, aPageFieldVector, DataPilotFieldOrientation.PAGE, xSource, rLabels);

    const aColFieldVector = this.PushEntriesToPivotFieldVector('column');
    ScDPObject.ConvertOrientation(rSaveData, aColFieldVector, DataPilotFieldOrientation.COLUMN, xSource, rLabels);

    const aRowFieldVector = this.PushEntriesToPivotFieldVector('row');
    ScDPObject.ConvertOrientation(rSaveData, aRowFieldVector, DataPilotFieldOrientation.ROW, xSource, rLabels);

    const aDataFieldVector = this.PushEntriesToPivotFieldVector('data');
    ScDPObject.ConvertOrientation(rSaveData, aDataFieldVector, DataPilotFieldOrientation.DATA, xSource, rLabels, aColFieldVector, aRowFieldVector, aPageFieldVector);

    // ApplyLabelData
    for (const pLabelData of rLabels) {
      const aUnoName = ScDPUtil.createDuplicateDimensionName(pLabelData.maName, pLabelData.mnDupCount);
      const pSaveDimensions = rSaveData.GetExistingDimensionByName(aUnoName);

      if (pSaveDimensions === null) continue;

      pSaveDimensions.SetUsedHierarchy(pLabelData.mnUsedHier);
      pSaveDimensions.SetShowEmpty(pLabelData.mbShowAll);
      pSaveDimensions.SetRepeatItemLabels(pLabelData.mbRepeatItemLabels);
      pSaveDimensions.SetSortInfo(pLabelData.maSortInfo);
      pSaveDimensions.SetLayoutInfo(pLabelData.maLayoutInfo);
      pSaveDimensions.SetAutoShowInfo(pLabelData.maShowInfo);

      const bManualSort = pLabelData.maSortInfo.Mode === DataPilotFieldSortMode.MANUAL;

      for (const rLabelMember of pLabelData.maMembers) {
        const pMember = pSaveDimensions.GetMemberByName(rLabelMember.maName);

        if (bManualSort || !rLabelMember.mbVisible || !rLabelMember.mbShowDetails) {
          pMember.SetIsVisible(rLabelMember.mbVisible);
          pMember.SetShowDetails(rLabelMember.mbShowDetails);
        }
      }
    }
    return rSaveData;
  }

  /** GetDestination: the output position, or null for an invalid one. */
  GetDestination(): { aDestinationRange: ScRange; bToNewSheet: boolean } | null {
    if (this.destMode === 'named') {
      const aDestinationRange = lclGetRangeForNamedRange(this.destName, this.mrDocument);
      if (!aDestinationRange || !aDestinationRange.IsValid()) return null;
      return { aDestinationRange, bToNewSheet: false };
    } else if (this.destMode === 'selection') {
      const aAddress = new ScAddress();
      const nRes = aAddress.Parse(this.destText, this.mrDocument);
      if (!(nRes & ScRefFlags.VALID)) return null;
      if (!(nRes & ScRefFlags.TAB_3D)) aAddress.SetTab(this.maPivotParameters.nTab);
      return { aDestinationRange: new ScRange(aAddress), bToNewSheet: false };
    }
    return { aDestinationRange: new ScRange(this.maPivotParameters.nCol, this.maPivotParameters.nRow, this.maPivotParameters.nTab), bToNewSheet: true };
  }
}
