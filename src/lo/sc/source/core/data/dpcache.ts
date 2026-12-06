// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpcache.hxx partial
// @upstream sc/source/core/data/dpcache.cxx partial
// The pivot cache: the source range read once into fields, each with its sorted unique items and
// the item index of every row, plus the group fields added by grouping. Left out: database
// sources (DBConnector, InitFromDataBase), the debug dumps, threading. Strings need no pools;
// number formats are format codes; the empty rows are a flag per row instead of a segment tree.
import { approxEqual } from '../../../../sal/rtl/math.ts';
import { GetOutputString, GetType, SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import { ScAddress, ScRange, ScRefFlags, type SCCOL, type SCROW } from '../../../inc/address.ts';
import { ScQueryConnect, ScQueryOp, SearchType } from '../../../inc/global.ts';
import { QueryType } from '../../../inc/queryentry.ts';
import type { ScQueryParam } from '../../../inc/queryparam.ts';
import type { ScRefCellValue } from '../../../inc/cellvalue.ts';
import { GetCalcOutputString } from '../tool/cellform.ts';
import type { ScDocument } from './document.ts';
import { ScDPNumGroupInfo } from './dpglobal.ts';
import { ScDPItemData } from './dpitemdata.ts';
import { STR_COLUMN, STR_PIVOT_DATA } from './dpstrings.ts';
import { ScDPUtil, doubleToAutomatic } from './dputil.ts';
import { GetCollator } from './queryevaluator.ts';

const LANG = 'en-US';

export type ScDPItemDataVec = ScDPItemData[];
export type IndexArrayType = SCROW[];

/** The referencing object: whatever holds table data built on the cache (ScDPObject). */
export interface ScDPCacheRef { ClearTableData(): void }

export class GroupItems {
  maItems: ScDPItemDataVec = [];
  maInfo: ScDPNumGroupInfo;
  mnGroupType: number;
  constructor(rInfo?: ScDPNumGroupInfo, nGroupType = 0) {
    this.maInfo = rInfo ? rInfo.clone() : new ScDPNumGroupInfo();
    this.mnGroupType = nGroupType;
  }
}

export class Field {
  /** Optional items for grouped field. */
  mpGroup: GroupItems | null = null;
  /** Unique values in the field, stored in ascending order. */
  maItems: ScDPItemDataVec = [];
  /** Original source data represented as indices to the unique value list. The order of the
      data is as they appear in the original data source. */
  maData: IndexArrayType = [];
  mnNumFormat = 'General';
}

interface Bucket { maValue: ScDPItemData; mnOrderIndex: SCROW; mnDataIndex: SCROW }

function createLabelString(rDoc: ScDocument, nCol: SCCOL, rCell: ScRefCellValue): string {
  let aDocStr = getRawString(rCell);
  if (!aDocStr) {
    // Replace an empty label string with column name.
    const aColAddr = new ScAddress(nCol, 0, 0);
    aDocStr = STR_COLUMN + ' ' + aColAddr.Format(ScRefFlags.COL_VALID, rDoc);
  }
  return aDocStr;
}

/** ScRefCellValue::getRawString */
function getRawString(rCell: ScRefCellValue): string {
  if (rCell.isEmpty()) return '';
  if (rCell.getFormula()) return rCell.getFormula()!.GetRawString();
  if (rCell.getEditText() || rCell.getSharedString() !== null) return rCell.getString();
  return doubleToAutomatic(rCell.getDouble());
}

function initFromCell(rDoc: ScDocument, rPos: ScAddress, rCell: ScRefCellValue, rData: ScDPItemData): string {
  const aDocStr = getRawString(rCell);
  let rNumFormat = '';
  if (rCell.hasError()) {
    rData.SetErrorStringInterned(rDoc.GetString(rPos.Col(), rPos.Row(), rPos.Tab()));
  } else if (rCell.hasNumeric()) {
    const fVal = rCell.getRawValue();
    rNumFormat = rDoc.GetNumberFormat(rPos);
    rData.SetValue(fVal);
  } else if (!rCell.isEmpty()) {
    rData.SetStringInterned(aDocStr);
  } else rData.SetEmpty();
  return rNumFormat;
}

function processBuckets(aBuckets: Bucket[], rField: Field): void {
  if (!aBuckets.length) return;

  // Sort by the value.
  aBuckets.sort((l, r) => ScDPItemData.Compare(l.maValue, r.maValue));
  {
    // Set order index such that unique values have identical index value.
    let nCurIndex = 0;
    let aPrev = aBuckets[0]!.maValue;
    aBuckets[0]!.mnOrderIndex = nCurIndex;
    for (let i = 1; i < aBuckets.length; ++i) {
      const it = aBuckets[i]!;
      if (!aPrev.IsCaseInsEqual(it.maValue)) ++nCurIndex;
      it.mnOrderIndex = nCurIndex;
      aPrev = it.maValue;
    }
  }

  // Re-sort the bucket this time by the data index.
  aBuckets.sort((l, r) => l.mnDataIndex - r.mnDataIndex);

  // Copy the order index series into the field object.
  for (const v of aBuckets) rField.maData.push(v.mnOrderIndex);

  // Sort by the value again.
  aBuckets.sort((l, r) => l.mnOrderIndex - r.mnOrderIndex || l.mnDataIndex - r.mnDataIndex);

  // Unique by value, and copy the unique values into items.
  let nPrev = -1;
  for (const v of aBuckets) {
    if (v.mnOrderIndex === nPrev) continue;
    nPrev = v.mnOrderIndex;
    rField.maItems.push(v.maValue.clone());
  }
}

interface InitColumnData { maEmptyRows: Set<SCROW>; maLabel: string; mpField: Field; mnCol: SCCOL }

function normalizeAddLabel(rLabel: string, rLabels: string[], rExistingNames: Set<string>): void {
  const aLabelLower = rLabel.toLowerCase();
  let nSuffix = 1;
  let aNewLabel = rLabel;
  let aNewLabelLower = aLabelLower;
  for (;;) {
    if (!rExistingNames.has(aNewLabelLower)) {
      // this is a unique label.
      rLabels.push(aNewLabel);
      rExistingNames.add(aNewLabelLower);
      break;
    }
    // This name already exists.
    aNewLabel = rLabel + String(++nSuffix);
    aNewLabelLower = aLabelLower + String(nSuffix);
  }
}

function normalizeLabels(rColData: InitColumnData[]): string[] {
  const aLabels: string[] = [];
  const aExistingNames = new Set<string>();
  normalizeAddLabel(STR_PIVOT_DATA, aLabels, aExistingNames);
  for (const rCol of rColData) normalizeAddLabel(rCol.maLabel, aLabels, aExistingNames);
  return aLabels;
}

function initColumnFromDoc(rDoc: ScDocument, nDocTab: number, nStartRow: SCROW, nEndRow: SCROW, bTailEmptyRows: boolean, rColData: InitColumnData): void {
  const rField = rColData.mpField;
  const nCol = rColData.mnCol;

  rColData.maLabel = createLabelString(rDoc, nCol, rDoc.GetRefCellValue(new ScAddress(nCol, nStartRow, nDocTab)));

  const aBuckets: Bucket[] = [];
  // Push back all original values.
  for (let i = 0, n = nEndRow - nStartRow; i < n; ++i) {
    const aData = new ScDPItemData();
    const aPos = new ScAddress(nCol, nStartRow + 1 + i, nDocTab);
    const nNumFormat = initFromCell(rDoc, aPos, rDoc.GetRefCellValue(aPos), aData);
    aBuckets.push({ maValue: aData, mnOrderIndex: 0, mnDataIndex: i });
    if (!aData.IsEmpty()) {
      rColData.maEmptyRows.add(i);
      if (nNumFormat && nNumFormat !== 'General')
        // Only take non-default number format.
        rField.mnNumFormat = nNumFormat;
    }
  }

  processBuckets(aBuckets, rField);

  if (bTailEmptyRows) {
    // If the last item is not empty, append one. Note that the items
    // are sorted, and empty item should come last when sorted.
    if (!rField.maItems.length || !rField.maItems[rField.maItems.length - 1]!.IsEmpty()) rField.maItems.push(new ScDPItemData());
  }
}

export class ScDPCache {
  private readonly mrDoc: ScDocument;
  private mnColumnCount: SCCOL = 0;
  /** All pivot table objects that references this cache. */
  private readonly maRefObjects = new Set<ScDPCacheRef>();
  private maFields: Field[] = [];
  private maGroupFields: GroupItems[] = [];
  /** Stores dimension names and the data layout dimension name at position 0. */
  private maLabelNames: string[] = [];
  /** The rows (relative to the first data row) that are not empty. */
  private maNonEmptyRows = new Set<SCROW>();
  private mnDataSize: SCROW = -1;
  private mnRowCount: SCROW = 0;
  private mbDisposing = false;

  constructor(rDoc: ScDocument) { this.mrDoc = rDoc; }

  dispose(): void {
    // Make sure no live ScDPObject instances hold reference to this cache any more.
    this.mbDisposing = true;
    for (const p of this.maRefObjects) p.ClearTableData();
  }

  /** Strings need no interning here. */
  InternString(_nDim: number, rStr: string): string { return rStr; }

  AddReference(pObj: ScDPCacheRef): void { this.maRefObjects.add(pObj); }

  RemoveReference(pObj: ScDPCacheRef, fnRemoveCache?: (p: ScDPCache) => void): void {
    if (this.mbDisposing)
      // Object being deleted.
      return;
    this.maRefObjects.delete(pObj);
    if (!this.maRefObjects.size) fnRemoveCache?.(this);
  }

  GetAllReferences(): ReadonlySet<ScDPCacheRef> { return this.maRefObjects; }

  GetIdByItemData(nDim: number, rItem: ScDPItemData): SCROW {
    if (nDim < 0) return -1;
    if (nDim < this.mnColumnCount) {
      // source field.
      const rItems = this.maFields[nDim]!.maItems;
      for (let i = 0, n = rItems.length; i < n; ++i) if (rItems[i]!.equals(rItem)) return i;
      if (!this.maFields[nDim]!.mpGroup) return -1;
      // grouped source field.
      const rGI = this.maFields[nDim]!.mpGroup!.maItems;
      for (let i = 0, n = rGI.length; i < n; ++i) if (rGI[i]!.equals(rItem)) return rItems.length + i;
      return -1;
    }
    // group field.
    nDim -= this.mnColumnCount;
    if (nDim < this.maGroupFields.length) {
      const rGI = this.maGroupFields[nDim]!.maItems;
      for (let i = 0, n = rGI.length; i < n; ++i) if (rGI[i]!.equals(rItem)) return i;
    }
    return -1;
  }

  /** For a date or date+time format use ISO format so it works across locales and can be
      matched against string based item queries. For time use 24h format. All others use
      General format, no currency, percent, ... */
  static GetLocaleIndependentFormat(nNumFormat: string): string {
    switch (GetType(nNumFormat, LANG)) {
      case SvNumFormatType.DATE: return 'YYYY-MM-DD';
      case SvNumFormatType.TIME: return 'HH:MM:SS';
      case SvNumFormatType.DATETIME: return 'YYYY-MM-DD HH:MM:SS';
      default: return 'General';
    }
  }

  static GetLocaleIndependentFormattedNumberString(fValue: number): string { return doubleToAutomatic(fValue, '.'); }

  static GetLocaleIndependentFormattedString(fValue: number, nNumFormat: string): string {
    nNumFormat = ScDPCache.GetLocaleIndependentFormat(nNumFormat);
    if (nNumFormat === 'General') return ScDPCache.GetLocaleIndependentFormattedNumberString(fValue);
    return GetOutputString(fValue, nNumFormat, LANG).text;
  }

  GetFormattedString(nDim: number, rItem: ScDPItemData, bLocaleIndependent: boolean): string {
    if (nDim < 0) return rItem.GetString();

    const eType = rItem.GetType();
    if (eType === ScDPItemData.Value) {
      // Format value using the stored number format.
      const nNumFormat = this.GetNumberFormat(nDim);
      if (bLocaleIndependent) return ScDPCache.GetLocaleIndependentFormattedString(rItem.GetValue(), nNumFormat);
      return GetCalcOutputString(rItem.GetValue(), nNumFormat, LANG).text;
    }

    if (eType === ScDPItemData.GroupValue) {
      const aAttr = rItem.GetGroupValue();
      let fStart = 0.0, fEnd = 0.0;
      const p = this.GetGroupItems(nDim);
      if (p) {
        fStart = p.maInfo.mfStart;
        fEnd = p.maInfo.mfEnd;
      }
      return ScDPUtil.getDateGroupName(aAttr.mnGroupType, aAttr.mnValue, fStart, fEnd);
    }

    if (eType === ScDPItemData.RangeStart) {
      const fVal = rItem.GetValue();
      const p = this.GetGroupItems(nDim);
      if (!p) return rItem.GetString();
      return ScDPUtil.getNumGroupName(fVal, p.maInfo, '.');
    }

    return rItem.GetString();
  }

  AppendGroupField(): number {
    this.maGroupFields.push(new GroupItems());
    return this.maFields.length + this.maGroupFields.length - 1;
  }

  ResetGroupItems(nDim: number, rNumInfo: ScDPNumGroupInfo, nGroupType: number): void {
    if (nDim < 0) return;
    const nSourceCount = this.maFields.length;
    if (nDim < nSourceCount) {
      this.maFields[nDim]!.mpGroup = new GroupItems(rNumInfo, nGroupType);
      return;
    }
    nDim -= nSourceCount;
    if (nDim < this.maGroupFields.length) {
      const rGI = this.maGroupFields[nDim]!;
      rGI.maItems = [];
      rGI.maInfo = rNumInfo.clone();
      rGI.mnGroupType = nGroupType;
    }
  }

  SetGroupItem(nDim: number, rData: ScDPItemData): SCROW {
    if (nDim < 0) return -1;
    const nSourceCount = this.maFields.length;
    if (nDim < nSourceCount) {
      const rGI = this.maFields[nDim]!.mpGroup!;
      rGI.maItems.push(rData.clone());
      return this.maFields[nDim]!.maItems.length + rGI.maItems.length - 1;
    }
    nDim -= nSourceCount;
    if (nDim < this.maGroupFields.length) {
      const rItems = this.maGroupFields[nDim]!.maItems;
      rItems.push(rData.clone());
      return rItems.length - 1;
    }
    return -1;
  }

  GetGroupDimMemberIds(nDim: number, rIds: SCROW[]): void {
    if (nDim < 0) return;
    const nSourceCount = this.maFields.length;
    if (nDim < nSourceCount) {
      if (!this.maFields[nDim]!.mpGroup) return;
      const nOffset = this.maFields[nDim]!.maItems.length;
      const rGI = this.maFields[nDim]!.mpGroup!.maItems;
      for (let i = 0, n = rGI.length; i < n; ++i) rIds.push(i + nOffset);
      return;
    }
    nDim -= nSourceCount;
    if (nDim < this.maGroupFields.length) {
      const rGI = this.maGroupFields[nDim]!.maItems;
      for (let i = 0, n = rGI.length; i < n; ++i) rIds.push(i);
    }
  }

  ClearGroupFields(): void { this.maGroupFields = []; }

  ClearAllFields(): void {
    this.ClearGroupFields();
    for (const r of this.maFields) r.mpGroup = null;
  }

  GetNumGroupInfo(nDim: number): ScDPNumGroupInfo | null {
    if (nDim < 0) return null;
    const nSourceCount = this.maFields.length;
    if (nDim < nSourceCount) {
      if (!this.maFields[nDim]!.mpGroup) return null;
      return this.maFields[nDim]!.mpGroup!.maInfo;
    }
    nDim -= nSourceCount;
    if (nDim < this.maGroupFields.length) return this.maGroupFields[nDim]!.maInfo;
    return null;
  }

  /** Get the group type of the dimension. 0 if not a group dimension. */
  GetGroupType(nDim: number): number {
    if (nDim < 0) return 0;
    const nSourceCount = this.maFields.length;
    if (nDim < nSourceCount) {
      if (!this.maFields[nDim]!.mpGroup) return 0;
      return this.maFields[nDim]!.mpGroup!.mnGroupType;
    }
    nDim -= nSourceCount;
    if (nDim < this.maGroupFields.length) return this.maGroupFields[nDim]!.mnGroupType;
    return 0;
  }

  IsValidDimensionIndex(nDimensionIndex: number): boolean { return nDimensionIndex >= 0 && nDimensionIndex < this.mnColumnCount; }

  GetDimensionIndex(sName: string): SCCOL {
    for (let i = 1; i < this.maLabelNames.length; ++i) if (this.maLabelNames[i] === sName) return i - 1;
    return -1;
  }

  GetNumberFormat(nDim: number): string {
    if (!this.IsValidDimensionIndex(nDim)) return 'General';
    // TODO: Find a way to determine the dominant number format in presence of
    // multiple number formats in the same field.
    return this.maFields[nDim]!.mnNumFormat;
  }

  IsDateDimension(nDim: number): boolean {
    if (!this.IsValidDimensionIndex(nDim)) return false;
    const eType = GetType(this.maFields[nDim]!.mnNumFormat, LANG);
    return eType === SvNumFormatType.DATE || eType === SvNumFormatType.DATETIME || eType === SvNumFormatType.TIME;
  }

  GetDimMemberCount(nDim: number): number {
    if (!this.IsValidDimensionIndex(nDim)) return 0;
    return this.maFields[nDim]!.maItems.length;
  }

  GetFieldIndexArray(nDim: number): IndexArrayType | null {
    if (nDim >= this.maFields.length) return null;
    return this.maFields[nDim]!.maData;
  }

  GetDimMemberValues(nDim: SCCOL): ScDPItemDataVec { return this.maFields[nDim]!.maItems; }

  InitFromDoc(rDoc: ScDocument, rRange: ScRange): void {
    this.Clear();

    let nStartRow = rRange.aStart.Row(); // start of data
    let nEndRow = rRange.aEnd.Row();

    // Sanity check
    if (!this.GetDoc().ValidRow(nStartRow) || !this.GetDoc().ValidRow(nEndRow) || nEndRow <= nStartRow) return;

    const nStartCol = rRange.aStart.Col();
    const nEndCol = rRange.aEnd.Col();
    const nDocTab = rRange.aStart.Tab();

    this.mnColumnCount = nEndCol - nStartCol + 1;

    // this row count must include the trailing empty rows.
    this.mnRowCount = nEndRow - nStartRow; // skip the topmost label row.

    // Skip trailing empty rows if exists.
    const r = { rStartCol: nStartCol, rStartRow: nStartRow, rEndCol: nEndCol, rEndRow: nEndRow };
    rDoc.ShrinkToDataArea(nDocTab, r);
    const bTailEmptyRows = nEndRow > r.rEndRow; // Trailing empty rows exist.
    nEndRow = r.rEndRow;

    if (nEndRow <= nStartRow) {
      // Check this again since the end row position has changed. It's
      // possible that the new end row becomes lower than the start row
      // after the shrinkage.
      this.Clear();
      return;
    }

    const aColData: InitColumnData[] = [];
    for (let i = 0; i < this.mnColumnCount; ++i) this.maFields.push(new Field());

    // Ensure that none of the formula cells in the data range are dirty (EnsureFormulaCellResults).
    for (let nCol = nStartCol; nCol <= nEndCol; ++nCol)
      for (let nRow = nStartRow; nRow <= nEndRow; ++nRow) rDoc.GetRefCellValue(new ScAddress(nCol, nRow, nDocTab)).getFormula()?.MaybeInterpret();

    for (let nCol = nStartCol; nCol <= nEndCol; ++nCol) {
      const nDim = nCol - nStartCol;
      const rColData: InitColumnData = { maEmptyRows: new Set(), maLabel: '', mpField: this.maFields[nDim]!, mnCol: nCol };
      aColData.push(rColData);
      initColumnFromDoc(rDoc, nDocTab, nStartRow, nEndRow, bTailEmptyRows, rColData);
    }

    this.maLabelNames = normalizeLabels(aColData);

    // Merge all non-empty rows data.
    for (const rCol of aColData) for (const n of rCol.maEmptyRows) this.maNonEmptyRows.add(n);

    this.PostInit();
  }

  /** Whether the row (relative to the first data row) is in the query's result. */
  ValidQuery(nRow: SCROW, rParam: ScQueryParam): boolean {
    if (!rParam.GetEntryCount()) return true;
    if (!rParam.GetEntry(0).bDoQuery) return true;

    const bMatchWholeCell = this.mrDoc.GetDocOptions().IsMatchWholeCell();

    const nEntryCount = rParam.GetEntryCount();
    const aPassed: boolean[] = new Array(nEntryCount).fill(false);

    let nPos = -1;
    const rCollator = GetCollator(rParam.bCaseSens);
    const isEqual = (a: string, b: string) => rParam.bCaseSens ? a === b : a.toUpperCase() === b.toUpperCase();

    for (let i = 0; i < nEntryCount && rParam.GetEntry(i).bDoQuery; ++i) {
      const rEntry = rParam.GetEntry(i);
      const rItem = rEntry.GetQueryItem();
      // we can only handle one single direct query
      // #i115431# nField in QueryParam is the sheet column, not the field within the source range
      let nQueryCol = rEntry.nField;
      if (nQueryCol < rParam.nCol1) nQueryCol = rParam.nCol1;
      if (nQueryCol > rParam.nCol2) nQueryCol = rParam.nCol2;
      const nSourceField = nQueryCol - rParam.nCol1;
      const nId = this.GetItemDataId(nSourceField, nRow, false);
      const pCellData = this.GetItemDataById(nSourceField, nId)!;

      let bOk = false;

      if (rEntry.GetQueryItem().meType === QueryType.ByEmpty) {
        if (rEntry.IsQueryByEmpty()) bOk = pCellData.IsEmpty();
        else bOk = !pCellData.IsEmpty();
      } else if (rEntry.GetQueryItem().meType !== QueryType.ByString && pCellData.IsValue()) { // by Value
        const nCellVal = pCellData.GetValue();
        switch (rEntry.eOp) {
          case ScQueryOp.SC_EQUAL: bOk = approxEqual(nCellVal, rItem.mfVal); break;
          case ScQueryOp.SC_LESS: bOk = (nCellVal < rItem.mfVal) && !approxEqual(nCellVal, rItem.mfVal); break;
          case ScQueryOp.SC_GREATER: bOk = (nCellVal > rItem.mfVal) && !approxEqual(nCellVal, rItem.mfVal); break;
          case ScQueryOp.SC_LESS_EQUAL: bOk = (nCellVal < rItem.mfVal) || approxEqual(nCellVal, rItem.mfVal); break;
          case ScQueryOp.SC_GREATER_EQUAL: bOk = (nCellVal > rItem.mfVal) || approxEqual(nCellVal, rItem.mfVal); break;
          case ScQueryOp.SC_NOT_EQUAL: bOk = !approxEqual(nCellVal, rItem.mfVal); break;
          default: bOk = false; break;
        }
      } else if ((rEntry.eOp === ScQueryOp.SC_EQUAL || rEntry.eOp === ScQueryOp.SC_NOT_EQUAL)
        || (rEntry.GetQueryItem().meType === QueryType.ByString && pCellData.HasStringData())) { // by String
        const aCellStr = pCellData.GetString();

        const bRealWildOrRegExp = rParam.eSearchType !== SearchType.Normal && (rEntry.eOp === ScQueryOp.SC_EQUAL || rEntry.eOp === ScQueryOp.SC_NOT_EQUAL);
        if (bRealWildOrRegExp) {
          const r = rEntry.GetSearchTextPtr(rParam.eSearchType, rParam.bCaseSens, bMatchWholeCell).SearchForward(aCellStr, 0, aCellStr.length);
          let bMatch = r.bFound;
          // from 614 on, nEnd is behind the found text
          if (bMatch && bMatchWholeCell && (r.nStart !== 0 || r.nEnd !== aCellStr.length)) bMatch = false; // RegExp must match entire cell string
          bOk = rEntry.eOp === ScQueryOp.SC_NOT_EQUAL ? !bMatch : bMatch;
        } else {
          if (rEntry.eOp === ScQueryOp.SC_EQUAL || rEntry.eOp === ScQueryOp.SC_NOT_EQUAL) {
            if (bMatchWholeCell) {
              // TODO: Use shared string for fast equality check.
              const aStr = rEntry.GetQueryItem().maString;
              bOk = isEqual(aCellStr, aStr);
              const nIndex = aStr.indexOf('*');
              const bHasStar = nIndex !== -1;
              if (bHasStar && nIndex > 0) {
                for (let j = 0; j < nIndex && j < aCellStr.length; j++) {
                  if (aCellStr[j] === aStr[j]) bOk = true;
                  else { bOk = false; break; }
                }
              }
            } else {
              const aQueryStr = rEntry.GetQueryItem().maString;
              const aCell = rParam.bCaseSens ? aCellStr : aCellStr.toUpperCase();
              const aQuer = rParam.bCaseSens ? aQueryStr : aQueryStr.toUpperCase();
              bOk = aCell.indexOf(aQuer) !== -1;
            }
            if (rEntry.eOp === ScQueryOp.SC_NOT_EQUAL) bOk = !bOk;
          } else { // use collator here because data was probably sorted
            const nCompare = rCollator.compareString(aCellStr, rEntry.GetQueryItem().maString);
            switch (rEntry.eOp) {
              case ScQueryOp.SC_LESS: bOk = nCompare < 0; break;
              case ScQueryOp.SC_GREATER: bOk = nCompare > 0; break;
              case ScQueryOp.SC_LESS_EQUAL: bOk = nCompare <= 0; break;
              case ScQueryOp.SC_GREATER_EQUAL: bOk = nCompare >= 0; break;
              default: break;
            }
          }
        }
      }

      if (nPos === -1) {
        nPos++;
        aPassed[nPos] = bOk;
      } else if (rEntry.eConnect === ScQueryConnect.SC_AND) {
        aPassed[nPos] = aPassed[nPos]! && bOk;
      } else {
        nPos++;
        aPassed[nPos] = bOk;
      }
    }
    for (let j = 1; j <= nPos; j++) aPassed[0] = aPassed[0]! || aPassed[j]!;
    return aPassed[0]!;
  }

  GetDoc(): ScDocument { return this.mrDoc; }
  GetColumnCount(): number { return this.mnColumnCount; }

  IsRowEmpty(nRow: SCROW): boolean { return !this.maNonEmptyRows.has(nRow); }

  GetGroupItems(nDim: number): GroupItems | null {
    if (nDim < 0) return null;
    const nSourceCount = this.maFields.length;
    if (nDim < nSourceCount) return this.maFields[nDim]!.mpGroup;
    nDim -= nSourceCount;
    if (nDim < this.maGroupFields.length) return this.maGroupFields[nDim]!;
    return null;
  }

  GetDimensionName(nDim: number): string {
    if (nDim + 1 < this.maLabelNames.length) return this.maLabelNames[nDim + 1]!;
    return '';
  }

  private PostInit(): void {
    this.mnDataSize = this.maFields[0]!.maData.length;
    let nLastNonEmpty = -1;
    for (const n of this.maNonEmptyRows) if (n > nLastNonEmpty) nLastNonEmpty = n;
    if (nLastNonEmpty + 1 < this.mnDataSize) this.mnDataSize = nLastNonEmpty + 1;
  }

  private Clear(): void {
    this.mnColumnCount = 0;
    this.mnRowCount = 0;
    this.maFields = [];
    this.maLabelNames = [];
    this.maGroupFields = [];
    this.maNonEmptyRows = new Set();
  }

  GetItemDataId(nDim: number, nRow: SCROW, bRepeatIfEmpty: boolean): SCROW {
    const rField = this.maFields[nDim]!;
    if (nRow >= rField.maData.length) {
      // nRow is in the trailing empty rows area.
      if (bRepeatIfEmpty) nRow = rField.maData.length - 1; // Move to the last non-empty row.
      else
        // Return the last item, which should always be empty if the
        // initialization has skipped trailing empty rows.
        return rField.maItems.length - 1;
    } else if (bRepeatIfEmpty) {
      while (nRow > 0 && rField.maItems[rField.maData[nRow]!]!.IsEmpty()) --nRow;
    }
    return rField.maData[nRow]!;
  }

  GetItemDataById(nDim: number, nId: SCROW): ScDPItemData | null {
    if (nDim < 0 || nId < 0) return null;

    const nSourceCount = this.maFields.length;
    let nDimPos = nDim;
    let nItemId = nId;
    if (nDimPos < nSourceCount) {
      // source field.
      const rField = this.maFields[nDimPos]!;
      if (nItemId < rField.maItems.length) return rField.maItems[nItemId]!;
      if (!rField.mpGroup) return null;
      nItemId -= rField.maItems.length;
      const rGI = rField.mpGroup.maItems;
      if (nItemId >= rGI.length) return null;
      return rGI[nItemId]!;
    }

    // Try group fields.
    nDimPos -= nSourceCount;
    if (nDimPos >= this.maGroupFields.length) return null;
    const rGI = this.maGroupFields[nDimPos]!.maItems;
    if (nItemId >= rGI.length) return null;
    return rGI[nItemId]!;
  }

  GetFieldCount(): number { return this.maFields.length; }
  GetGroupFieldCount(): number { return this.maGroupFields.length; }
  GetRowCount(): SCROW { return this.mnRowCount; }
  GetDataSize(): SCROW { return this.mnDataSize >= 0 ? this.mnDataSize : 0; }
}
