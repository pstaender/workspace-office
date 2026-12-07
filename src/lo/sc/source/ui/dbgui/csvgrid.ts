// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/csvsplits.hxx faithful
// @upstream sc/source/ui/dbgui/csvsplits.cxx faithful
// @upstream sc/source/ui/inc/csvgrid.hxx reduced
// @upstream sc/source/ui/dbgui/csvgrid.cxx reduced
// @upstream sc/source/ui/inc/csvtablebox.hxx reduced
// @upstream sc/source/ui/dbgui/csvtablebox.cxx reduced
// The data of the Text Import dialog's preview: the column splits (ScCsvSplits), the grid's
// columns with their types and selection, and the cell texts of the visible lines (ScCsvGrid),
// in separators or fixed width mode (ScCsvTableBox). From csvcontrol.hxx the constants and the
// layout data that the data depends on (the position count, the line offset and count).
//
// Reduced: the painting, fonts, colours, mouse and keyboard handling, the ruler control, the
// popup menu and accessibility are the web shell's, which shows these data. The CSVCMD_*
// commands that ScCsvControl::Execute sends to ScCsvTableBox::CsvCmdHdl are direct calls (the
// command names stay in the comments); the ruler's splits are the grid's (upstream keeps a copy
// in ScCsvRuler, which ScCsvTableBox keeps equal), and the fixed width mode's splits are saved
// when switching to separators mode as the ruler keeps them. The visible line count is set by
// the shell from its window height (ScCsvControl::GetVisLineCount); the horizontal scroll
// offset is the shell's.
import { MAXCOLCOUNT } from '../../../inc/address.ts';
import { ScImportExport } from '../docshell/impex.ts';
import { ScAsciiOptions, ScCsvExpData, type ScCsvExpDataVec, SC_COL_DMY, SC_COL_ENGLISH, SC_COL_MDY, SC_COL_SKIP, SC_COL_STANDARD, SC_COL_TEXT, SC_COL_YMD } from './asciiopt.ts';

// --- csvsplits.hxx ---------------------------------------------------------------------------------

/** Constant for an invalid vector index. */
export const CSV_VEC_NOTFOUND = 0xFFFFFFFF;
/** Constant for an invalid ruler position. */
export const CSV_POS_INVALID = -1;

/** A vector of column splits that supports inserting, removing and moving splits. */
export class ScCsvSplits {
  private maVec: number[] = []; /// The split containter.

  /** Inserts a new split at position nPos into the vector.
      @return  true = split inserted (nPos was valid and empty). */
  Insert(nPos: number): boolean {
    if (nPos < 0) return false;

    const nIx = lowerBound(this.maVec, nPos);

    if (nIx < this.maVec.length && this.maVec[nIx] === nPos) return false;

    this.maVec.splice(nIx, 0, nPos);
    return true;
  }

  /** Removes a split by position.
      @return  true = split found and removed. */
  Remove(nPos: number): boolean {
    const nIndex = this.GetIndex(nPos);
    if (nIndex === CSV_VEC_NOTFOUND) return false;

    this.maVec.splice(nIndex, 1);
    return true;
  }

  /** Removes a range of splits in the given position range. */
  RemoveRange(nPosStart: number, nPosEnd: number): void {
    const nStartIx = this.LowerBound(nPosStart);
    const nEndIx = this.UpperBound(nPosEnd);
    if (nStartIx !== CSV_VEC_NOTFOUND && nEndIx !== CSV_VEC_NOTFOUND && nStartIx <= nEndIx) this.maVec.splice(nStartIx, nEndIx + 1 - nStartIx);
  }

  /** Removes all elements from the vector. */
  Clear(): void {
    this.maVec.length = 0;
  }

  /** Returns true if at position nPos is a split. */
  HasSplit(nPos: number): boolean {
    return this.GetIndex(nPos) !== CSV_VEC_NOTFOUND;
  }

  /** Returns the index of the split at position nPos or CSV_VEC_NOTFOUND. */
  GetIndex(nPos: number): number {
    const nIx = lowerBound(this.maVec, nPos);
    return nIx < this.maVec.length && this.maVec[nIx] === nPos ? nIx : CSV_VEC_NOTFOUND;
  }

  /** Returns index of the first split greater than or equal to nPos. */
  LowerBound(nPos: number): number {
    const nIx = lowerBound(this.maVec, nPos);
    return nIx === this.maVec.length ? CSV_VEC_NOTFOUND : nIx;
  }

  /** Returns index of the last split less than or equal to nPos. */
  UpperBound(nPos: number): number {
    const nIndex = this.LowerBound(nPos);
    if (nIndex === CSV_VEC_NOTFOUND) return this.Count() ? this.Count() - 1 : CSV_VEC_NOTFOUND;
    if (this.GetPos(nIndex) === nPos) return nIndex;
    return nIndex ? nIndex - 1 : CSV_VEC_NOTFOUND;
  }

  /** Returns the number of splits. */
  Count(): number { return this.maVec.length; }

  /** Returns the position of the specified split. */
  GetPos(nIndex: number): number {
    return nIndex < this.Count() ? this.maVec[nIndex]! : CSV_POS_INVALID;
  }

  /** operator[]: the position of the specified split. */
  at(nIndex: number): number { return this.GetPos(nIndex); }

  /** A copy (the C++ copy constructor). */
  clone(): ScCsvSplits {
    const r = new ScCsvSplits();
    r.maVec = [...this.maVec];
    return r;
  }
}

/** std::lower_bound on a sorted vector. */
function lowerBound(rVec: readonly number[], nPos: number): number {
  let lo = 0, hi = rVec.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rVec[mid]! < nPos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// --- csvcontrol.hxx --------------------------------------------------------------------------------

/** Minimum character count for a column in separators mode. */
export const CSV_MINCOLWIDTH = 8;
/** Maximum length of a cell string. */
export const CSV_MAXSTRLEN = 0x7FFF;
/** Minimum distance to border for auto scroll. */
export const CSV_SCROLL_DIST = 3;
//! TODO make string array dynamic
export const CSV_PREVIEW_LINES = 32; // maximum count of preview lines
/** Maximum count of columns. */
export const CSV_MAXCOLCOUNT = MAXCOLCOUNT;

/** Default column data type. */
export const CSV_TYPE_DEFAULT = 0;
/** Multi selection with different types. */
export const CSV_TYPE_MULTI = -1;
/** No column selected. */
export const CSV_TYPE_NOSELECTION = -2;

// --- csvgrid.hxx -----------------------------------------------------------------------------------

export const CSV_COLUMN_INVALID = CSV_VEC_NOTFOUND;

/** This struct contains the state of one table column. */
export class ScCsvColState {
  mnType: number; /// Data type.
  mbColumnSelected = false;

  constructor(nType: number = CSV_TYPE_DEFAULT) {
    this.mnType = nType;
  }

  IsSelected(): boolean { return this.mbColumnSelected; }
  Select(bSel: boolean): void { this.mbColumnSelected = bSel; }
  clone(): ScCsvColState {
    const r = new ScCsvColState(this.mnType);
    r.mbColumnSelected = this.mbColumnSelected;
    return r;
  }
}

export type ScCsvColStateVec = ScCsvColState[];

/** The modifier keys of a selection (KEY_SHIFT, KEY_MOD1). */
export const KEY_SHIFT = 0x1000;
export const KEY_MOD1 = 0x2000;

/** A data grid control for the CSV import dialog: the columns, their types and selection, and
    the cell texts of the visible lines. */
export class ScCsvGrid {
  private readonly mpTableBox: ScCsvTableBox; /// Grid Parent

  private maSplits = new ScCsvSplits(); /// Vector with split positions.
  private maColStates: ScCsvColStateVec = [new ScCsvColState()]; /// State of each column.
  private maTypeNames: string[] = ['']; /// UI names of data types.
  private maTexts: string[][] = []; /// 2D-vector for cell texts.

  private mnFirstImpLine = 0; /// First imported line (0-based).
  private mnRecentSelCol = CSV_COLUMN_INVALID; /// Index of most recently selected column.
  private mnGridCursor = CSV_POS_INVALID; /// ScCsvLayoutData::mnColCursor: position of the grid cursor.

  constructor(pTableBox: ScCsvTableBox) {
    this.mpTableBox = pTableBox;
    this.ImplClearSplits();
  }

  // ScCsvControl's layout data accessors
  GetPosCount(): number { return this.mpTableBox.maData.mnPosCount; }
  GetFirstVisLine(): number { return this.mpTableBox.maData.mnLineFirst; }
  GetLineCount(): number { return this.mpTableBox.maData.mnLineCount; }
  GetVisLineCount(): number { return this.mpTableBox.maData.mnVisLines; }
  GetLastVisLine(): number { return Math.min(this.GetFirstVisLine() + this.GetVisLineCount(), this.GetLineCount()) - 1; }
  GetMaxLineOffset(): number { return Math.max(this.GetLineCount() - this.GetVisLineCount() + 1, 0); }
  IsValidSplitPos(nPos: number): boolean { return 0 < nPos && nPos < this.GetPosCount(); }
  GetGridCursorPos(): number { return this.mnGridCursor; }
  GetFirstImportedLine(): number { return this.mnFirstImpLine; }

  /** ApplyLayout for a changed position count: the last split follows the position count. */
  ApplyPosCount(nOldPosCount: number): void {
    if (this.GetPosCount() === nOldPosCount) return;
    if (this.GetPosCount() < nOldPosCount) {
      this.SelectAll(false);
      this.maSplits.RemoveRange(this.GetPosCount(), nOldPosCount);
    } else this.maSplits.Remove(nOldPosCount);
    this.maSplits.Insert(this.GetPosCount());
    this.resizeColStates(this.maSplits.Count() - 1);
  }

  SetFirstImportedLine(nLine: number): void {
    this.mnFirstImpLine = nLine;
  }

  // split handling -------------------------------------------------------------

  /** Inserts a split. */
  InsertSplit(nPos: number): void {
    if (this.ImplInsertSplit(nPos)) {
      this.mpTableBox.ColTypeHdl(); // CSVCMD_EXPORTCOLUMNTYPE
      this.mpTableBox.UpdateCellTexts(); // CSVCMD_UPDATECELLTEXTS
    }
  }

  /** Removes a split. */
  RemoveSplit(nPos: number): void {
    if (this.ImplRemoveSplit(nPos)) {
      this.mpTableBox.ColTypeHdl();
      this.mpTableBox.UpdateCellTexts();
    }
  }

  /** Inserts a new or removes an existing split. */
  MoveSplit(nPos: number, nNewPos: number): void {
    const nColIx = this.GetColumnFromPos(nPos);
    if (nColIx === CSV_COLUMN_INVALID) return;

    if (this.GetColumnPos(nColIx - 1) < nNewPos && nNewPos < this.GetColumnPos(nColIx + 1)) {
      // move a split in the range between 2 others -> keep selection state of both columns
      this.maSplits.Remove(nPos);
      this.maSplits.Insert(nNewPos);
      this.mpTableBox.UpdateCellTexts();
    } else {
      this.ImplRemoveSplit(nPos);
      this.ImplInsertSplit(nNewPos);
      this.mpTableBox.ColTypeHdl();
      this.mpTableBox.UpdateCellTexts();
    }
  }

  /** Removes all splits. */
  RemoveAllSplits(): void {
    this.ImplClearSplits();
    this.mpTableBox.ColTypeHdl();
    this.mpTableBox.UpdateCellTexts();
  }

  /** Sets new splits. */
  SetSplits(rSplits: ScCsvSplits): void {
    this.ImplClearSplits();
    const nCount = rSplits.Count();
    for (let nIx = 0; nIx < nCount; ++nIx) this.maSplits.Insert(rSplits.at(nIx));
    this.maColStates = [];
    this.resizeColStates(this.maSplits.Count() - 1);
    this.mpTableBox.ColTypeHdl();
    this.mpTableBox.UpdateCellTexts();
  }

  /** The splits (ScCsvRuler::GetSplits: the ruler's are the grid's here). */
  GetSplits(): ScCsvSplits { return this.maSplits; }
  HasSplit(nPos: number): boolean { return this.maSplits.HasSplit(nPos); }
  GetSplitCount(): number { return this.maSplits.Count(); }

  /** Inserts a split and adjusts column data. */
  private ImplInsertSplit(nPos: number): boolean {
    const nColIx = this.GetColumnFromPos(nPos);
    const bRet = nColIx < this.GetColumnCount() && this.maSplits.Insert(nPos);
    if (bRet) {
      const aState = new ScCsvColState(this.GetColumnType(nColIx));
      aState.Select(this.IsSelected(nColIx) && this.IsSelected(nColIx + 1));
      this.maColStates.splice(nColIx + 1, 0, aState);
    }
    return bRet;
  }

  /** Removes a split and adjusts column data. */
  private ImplRemoveSplit(nPos: number): boolean {
    const bRet = this.maSplits.Remove(nPos);
    if (bRet) {
      const nColIx = this.GetColumnFromPos(nPos);
      const bSel = this.IsSelected(nColIx) || this.IsSelected(nColIx + 1);
      this.maColStates.splice(nColIx + 1, 1);
      this.maColStates[nColIx]!.Select(bSel);
    }
    return bRet;
  }

  /** Clears the split array and re-inserts boundary splits. */
  private ImplClearSplits(): void {
    this.maSplits.Clear();
    this.maSplits.Insert(0);
    this.maSplits.Insert(this.GetPosCount());
    this.resizeColStates(1);
  }

  /** std::vector::resize of the column states. */
  private resizeColStates(n: number): void {
    if (this.maColStates.length > n) this.maColStates.length = n;
    while (this.maColStates.length < n) this.maColStates.push(new ScCsvColState());
  }

  // columns/column types -------------------------------------------------------

  /** Returns the number of columns. */
  GetColumnCount(): number { return this.maColStates.length; }
  /** Returns true, if nColIndex points to an existing column. */
  IsValidColumn(nColIndex: number): boolean {
    return nColIndex >= 0 && nColIndex < this.GetColumnCount();
  }
  /** Returns start position of the column with the specified index. */
  GetColumnPos(nColIndex: number): number { return this.maSplits.at(nColIndex); }
  /** Returns column index from position. A split counts to its following column. */
  GetColumnFromPos(nPos: number): number {
    return this.maSplits.UpperBound(nPos);
  }
  /** Returns the character width of the column with the specified index. */
  GetColumnWidth(nColIndex: number): number {
    return this.IsValidColumn(nColIndex) ? this.GetColumnPos(nColIndex + 1) - this.GetColumnPos(nColIndex) : 0;
  }

  /** Returns the vector with the states of all columns. */
  GetColumnStates(): ScCsvColStateVec { return this.maColStates.map((s) => s.clone()); }
  /** Sets all column states. */
  SetColumnStates(rStates: ScCsvColStateVec): void {
    this.maColStates = rStates;
    this.resizeColStates(this.maSplits.Count() - 1);
    this.mpTableBox.ColTypeHdl();
  }
  /** Returns the data type of the selected columns. */
  GetSelColumnType(): number {
    let nColIx = this.GetFirstSelected();
    if (nColIx === CSV_COLUMN_INVALID) return CSV_TYPE_NOSELECTION;

    let nType = this.GetColumnType(nColIx);
    while (nColIx !== CSV_COLUMN_INVALID && nType !== CSV_TYPE_MULTI) {
      if (nType !== this.GetColumnType(nColIx)) nType = CSV_TYPE_MULTI;
      nColIx = this.GetNextSelected(nColIx);
    }
    return nType;
  }
  /** Changes the data type of all selected columns. */
  SetSelColumnType(nType: number): void {
    if (nType !== CSV_TYPE_MULTI && nType !== CSV_TYPE_NOSELECTION) {
      for (let nColIx = this.GetFirstSelected(); nColIx !== CSV_COLUMN_INVALID; nColIx = this.GetNextSelected(nColIx)) this.SetColumnType(nColIx, nType);
      this.mpTableBox.ColTypeHdl();
    }
  }
  /** Sets new UI data type names. */
  SetTypeNames(rTypeNames: string[]): void {
    this.maTypeNames = rTypeNames;
    for (const rState of this.maColStates) rState.mnType = CSV_TYPE_DEFAULT;
  }
  /** Returns all UI data type names (the popup menu's entries). */
  GetTypeNames(): readonly string[] { return this.maTypeNames; }

  /** Returns the data type of the specified column. */
  GetColumnType(nColIndex: number): number {
    return this.IsValidColumn(nColIndex) ? this.maColStates[nColIndex]!.mnType : CSV_TYPE_NOSELECTION;
  }
  /** Returns the data type of the specified column. */
  private SetColumnType(nColIndex: number, nColType: number): void {
    if (this.IsValidColumn(nColIndex)) this.maColStates[nColIndex]!.mnType = nColType;
  }
  /** Returns the UI type name of the specified column. */
  GetColumnTypeName(nColIndex: number): string {
    const nTypeIx = this.GetColumnType(nColIndex);
    return nTypeIx >= 0 && nTypeIx < this.maTypeNames.length ? this.maTypeNames[nTypeIx]! : '';
  }

  /** Fills the options object with column data for separators mode. */
  FillColumnDataSep(rOptions: ScAsciiOptions): void {
    const nCount = this.GetColumnCount();
    const aDataVec: ScCsvExpDataVec = [];

    for (let nColIx = 0; nColIx < nCount; ++nColIx) {
      if (this.GetColumnType(nColIx) !== CSV_TYPE_DEFAULT)
        // 1-based column index
        aDataVec.push(new ScCsvExpData(nColIx + 1, lcl_GetExtColumnType(this.GetColumnType(nColIx))));
    }
    rOptions.SetColumnInfo(aDataVec);
  }
  /** Fills the options object with column data for fixed width mode. */
  FillColumnDataFix(rOptions: ScAsciiOptions): void {
    const nCount = Math.min(this.GetColumnCount(), MAXCOLCOUNT);
    const aDataVec: ScCsvExpDataVec = Array.from({ length: nCount + 1 }, () => new ScCsvExpData());

    for (let nColIx = 0; nColIx < nCount; ++nColIx) {
      const rData = aDataVec[nColIx]!;
      rData.mnIndex = this.GetColumnPos(nColIx);
      rData.mnType = lcl_GetExtColumnType(this.GetColumnType(nColIx));
    }
    aDataVec[nCount]!.mnIndex = 0x7FFFFFFF;
    aDataVec[nCount]!.mnType = SC_COL_SKIP;
    rOptions.SetColumnInfo(aDataVec);
  }

  // selection handling ---------------------------------------------------------

  /** Returns true, if the specified column is selected. */
  IsSelected(nColIndex: number): boolean {
    return this.IsValidColumn(nColIndex) && this.maColStates[nColIndex]!.IsSelected();
  }
  /** Returns index of the first selected column. */
  GetFirstSelected(): number {
    return this.IsSelected(0) ? 0 : this.GetNextSelected(0);
  }
  /** Returns index of the first selected column really after nFromIndex. */
  GetNextSelected(nFromIndex: number): number {
    const nColCount = this.GetColumnCount();
    for (let nColIx = nFromIndex + 1; nColIx < nColCount; ++nColIx) if (this.IsSelected(nColIx)) return nColIx;
    return CSV_COLUMN_INVALID;
  }
  /** Selects or deselects the specified column. */
  Select(nColIndex: number, bSelect = true): void {
    if (this.IsValidColumn(nColIndex)) {
      this.maColStates[nColIndex]!.Select(bSelect);
      this.mpTableBox.ColTypeHdl();
      if (bSelect) this.mnRecentSelCol = nColIndex;
    }
  }
  /** Toggles selection of the specified column. */
  ToggleSelect(nColIndex: number): void {
    this.Select(nColIndex, !this.IsSelected(nColIndex));
  }
  /** Selects or deselects the specified column range. */
  SelectRange(nColIndex1: number, nColIndex2: number, bSelect = true): void {
    if (nColIndex1 === CSV_COLUMN_INVALID) this.Select(nColIndex2);
    else if (nColIndex2 === CSV_COLUMN_INVALID) this.Select(nColIndex1);
    else if (nColIndex1 > nColIndex2) {
      this.SelectRange(nColIndex2, nColIndex1, bSelect);
      if (bSelect) this.mnRecentSelCol = nColIndex1;
    } else if (this.IsValidColumn(nColIndex1) && this.IsValidColumn(nColIndex2)) {
      for (let nColIx = nColIndex1; nColIx <= nColIndex2; ++nColIx) this.maColStates[nColIx]!.Select(bSelect);
      this.mpTableBox.ColTypeHdl();
      if (bSelect) this.mnRecentSelCol = nColIndex1;
    }
  }
  /** Selects or deselects all columns. */
  SelectAll(bSelect = true): void {
    this.SelectRange(0, this.GetColumnCount() - 1, bSelect);
  }

  /** Clears the entire selection without notify. */
  private ImplClearSelection(): void {
    for (const rState of this.maColStates) rState.Select(false);
  }

  /** Executes selection action for a specific column. */
  DoSelectAction(nColIndex: number, nModifier: number): void {
    if (!(nModifier & KEY_MOD1)) this.ImplClearSelection();
    if (nModifier & KEY_SHIFT) // SHIFT always expands
      this.SelectRange(this.mnRecentSelCol, nColIndex);
    else if (!(nModifier & KEY_MOD1)) // no SHIFT/CTRL always selects 1 column
      this.Select(nColIndex);
    else // CTRL only toggles
      this.ToggleSelect(nColIndex);
    this.mnGridCursor = this.GetColumnPos(nColIndex); // CSVCMD_MOVEGRIDCURSOR
  }

  // cell contents --------------------------------------------------------------

  /** Fills all cells of a line with the passed text (separators mode). */
  ImplSetTextLineSep(nLine: number, rTextLine: string, rSepChars: string, cTextSep: string, bMergeSep: boolean, bRemoveSpace: boolean): void {
    if (nLine < this.GetFirstVisLine()) return;

    const nLineIx = nLine - this.GetFirstVisLine();
    while (this.maTexts.length <= nLineIx) this.maTexts.push([]);
    const rStrVec: string[] = [];
    this.maTexts[nLineIx] = rStrVec;

    // scan for separators
    const aCellText = { v: '' };
    let pChar = 0;
    let nColIx = 0;

    while (pChar < rTextLine.length && rTextLine[pChar] !== '\0' && nColIx < CSV_MAXCOLCOUNT) {
      // scan for next cell text
      const bIsQuoted = { v: false };
      const bOverflowCell = { v: false };
      pChar = ScImportExport.ScanNextFieldFromString(rTextLine, pChar, aCellText, cTextSep, rSepChars, bMergeSep, bIsQuoted, bOverflowCell, bRemoveSpace);
      /* TODO: signal overflow somewhere in UI */

      // update column width
      const nWidth = Math.max(CSV_MINCOLWIDTH, ScImportExport.CountVisualWidth(aCellText.v) + 1);
      if (this.IsValidColumn(nColIx)) {
        // expand existing column
        const nDiff = nWidth - this.GetColumnWidth(nColIx);
        if (nDiff > 0) {
          this.mpTableBox.SetPosCount(this.GetPosCount() + nDiff); // CSVCMD_SETPOSCOUNT
          for (let nSplitIx = this.GetColumnCount() - 1; nSplitIx > nColIx; --nSplitIx) {
            const nPos = this.maSplits.at(nSplitIx);
            this.maSplits.Remove(nPos);
            this.maSplits.Insert(nPos + nDiff);
          }
        }
      } else {
        // append new column
        const nLastPos = this.GetPosCount();
        this.mpTableBox.SetPosCount(nLastPos + nWidth);
        this.ImplInsertSplit(nLastPos);
      }

      if (aCellText.v.length <= CSV_MAXSTRLEN) rStrVec.push(aCellText.v);
      else rStrVec.push(aCellText.v.slice(0, CSV_MAXSTRLEN));
      ++nColIx;
    }
  }

  /** Fills all cells of a line with the passed text (fixed width mode). */
  ImplSetTextLineFix(nLine: number, rTextLine: string): void {
    if (nLine < this.GetFirstVisLine()) return;

    const nWidth = ScImportExport.CountVisualWidth(rTextLine);
    if (nWidth > this.GetPosCount()) this.mpTableBox.SetPosCount(nWidth);

    const nLineIx = nLine - this.GetFirstVisLine();
    while (this.maTexts.length <= nLineIx) this.maTexts.push([]);

    const rStrVec: string[] = [];
    this.maTexts[nLineIx] = rStrVec;
    const nColCount = this.GetColumnCount();
    const nStrLen = rTextLine.length;
    let nStrIx = 0;
    for (let nColIx = 0; nColIx < nColCount && nStrIx < nStrLen; ++nColIx) {
      const nColWidth = this.GetColumnWidth(nColIx);
      const nLastIx = { v: nStrIx };
      ScImportExport.CountVisualWidth(rTextLine, nLastIx, nColWidth);
      const nLen = Math.min(CSV_MAXSTRLEN, nLastIx.v - nStrIx);
      rStrVec.push(rTextLine.slice(nStrIx, nStrIx + nLen));
      nStrIx = nStrIx + nLen;
    }
  }

  /** Returns the text of the specified cell. */
  GetCellText(nColIndex: number, nLine: number): string {
    if (nLine < this.GetFirstVisLine()) return '';

    const nLineIx = nLine - this.GetFirstVisLine();
    if (nLineIx >= this.maTexts.length) return '';

    const rStrVec = this.maTexts[nLineIx]!;
    if (nColIndex >= rStrVec.length) return '';

    return rStrVec[nColIndex]!;
  }
}

function lcl_GetExtColumnType(nIntType: number): number {
  const pExtTypes = [SC_COL_STANDARD, SC_COL_TEXT, SC_COL_DMY, SC_COL_MDY, SC_COL_YMD, SC_COL_ENGLISH, SC_COL_SKIP];
  const nExtTypeCount = pExtTypes.length;
  return pExtTypes[0 <= nIntType && nIntType < nExtTypeCount ? nIntType : 0]!;
}

// --- csvtablebox.cxx -------------------------------------------------------------------------------

/** The part of ScCsvLayoutData the data depends on. */
export interface ScCsvLayoutData {
  mnPosCount: number; /// Number of positions.
  mnLineCount: number; /// Number of data lines.
  mnLineFirst: number; /// Index of first visible line (0-based).
  /** Not in ScCsvLayoutData: the visible line count, which upstream computes from the window height. */
  mnVisLines: number;
}

/** The control in the CSV import dialog that contains the data grid (and the ruler). */
export class ScCsvTableBox {
  readonly maData: ScCsvLayoutData = { mnPosCount: 1, mnLineCount: 1, mnLineFirst: 0, mnVisLines: CSV_PREVIEW_LINES };
  private readonly mxGrid: ScCsvGrid;
  private maUpdateTextHdl: () => void = () => {};
  private maColTypeHdl: () => void = () => {};

  private mbFixedMode = false; /// false = Separators, true = Fixed width.
  private mnFixedWidth = 1; /// Cached total width for fixed width mode.
  private maFixSplits = new ScCsvSplits(); /// Not upstream: the ruler's splits, kept for fixed width mode.
  private maSepColStates: ScCsvColStateVec = []; /// Column states in separators mode.
  private maFixColStates: ScCsvColStateVec = []; /// Column states in fixed width mode.

  constructor() {
    this.mxGrid = new ScCsvGrid(this);
    this.maFixSplits.Insert(0);
    this.maFixSplits.Insert(1);
  }

  // common table box handling --------------------------------------------------

  /** Finishes initialization. Must be called after constructing a new object. */
  Init(): void {}

  /** Sets the control to separators mode. */
  SetSeparatorsMode(): void {
    if (!this.mbFixedMode) return;

    // rescue data for fixed width mode
    this.mnFixedWidth = this.mxGrid.GetPosCount();
    this.maFixSplits = this.mxGrid.GetSplits().clone();
    this.maFixColStates = this.mxGrid.GetColumnStates();
    // switch to separators mode
    this.mbFixedMode = false;
    // reset and reinitialize controls
    this.Refresh();
  }
  /** Sets the control to fixed width mode. */
  SetFixedWidthMode(): void {
    if (this.mbFixedMode) return;

    // rescue data for separators mode
    this.maSepColStates = this.mxGrid.GetColumnStates();
    // switch to fixed width mode
    this.mbFixedMode = true;
    // reset and reinitialize controls
    this.Refresh();
  }
  /** Returns true if fixed width mode is active. */
  IsFixedWidthMode(): boolean { return this.mbFixedMode; }

  /** Recalculates the controls and invalidates them. */
  Refresh(): void {
    this.SetLineOffset(0); // CSVCMD_SETLINEOFFSET
    if (this.mbFixedMode) {
      this.SetPosCount(this.mnFixedWidth);
      this.mxGrid.SetSplits(this.maFixSplits);
      this.mxGrid.SetColumnStates(this.maFixColStates.map((s) => s.clone()));
    } else {
      this.SetPosCount(1);
      this.NewCellTexts();
      this.mxGrid.SetColumnStates(this.maSepColStates.map((s) => s.clone()));
    }
  }

  /** Returns the data grid control. */
  GetGrid(): ScCsvGrid { return this.mxGrid; }

  // cell contents --------------------------------------------------------------

  /** Fills all cells of all lines with the passed texts (Unicode strings). */
  SetUniStrings(pTextLines: readonly string[], rSepChars: string, cTextSep: string, bMergeSep: boolean, bRemoveSpace: boolean): void {
    // assuming that pTextLines is a string array with size CSV_PREVIEW_LINES
    // -> will be dynamic sometime
    const nEndLine = this.mxGrid.GetFirstVisLine() + CSV_PREVIEW_LINES;
    let pString = 0;
    for (let nLine = this.mxGrid.GetFirstVisLine(); nLine < nEndLine; ++nLine, ++pString) {
      if (this.mbFixedMode) this.mxGrid.ImplSetTextLineFix(nLine, pTextLines[pString] ?? '');
      else this.mxGrid.ImplSetTextLineSep(nLine, pTextLines[pString] ?? '', rSepChars, cTextSep, bMergeSep, bRemoveSpace);
    }
  }

  // column settings ------------------------------------------------------------

  /** Reads UI strings for data types from the list box. */
  InitTypes(rTypeNames: readonly string[]): void {
    this.mxGrid.SetTypeNames([...rTypeNames]);
  }
  /** Returns the data type of the selected columns. */
  GetSelColumnType(): number { return this.mxGrid.GetSelColumnType(); }

  /** Fills the options object with current column data. */
  FillColumnData(rOptions: ScAsciiOptions): void {
    if (this.mbFixedMode) this.mxGrid.FillColumnDataFix(rOptions);
    else this.mxGrid.FillColumnDataSep(rOptions);
  }

  // event handling -------------------------------------------------------------

  /** Sets a new handler for "update cell texts" requests. */
  SetUpdateTextHdl(rHdl: () => void): void { this.maUpdateTextHdl = rHdl; }
  /** Sets a new handler for "column selection changed" events. */
  SetColTypeHdl(rHdl: () => void): void { this.maColTypeHdl = rHdl; }

  // the commands of CsvCmdHdl

  /** CSVCMD_NEWCELLTEXTS: recalculate the cell texts (and in separators mode the columns). */
  NewCellTexts(): void {
    if (this.mbFixedMode) this.UpdateCellTexts();
    else {
      const aStates = this.mxGrid.GetColumnStates();
      this.SetPosCount(1);
      this.UpdateCellTexts();
      this.mxGrid.SetColumnStates(aStates);
    }
  }
  /** CSVCMD_UPDATECELLTEXTS */
  UpdateCellTexts(): void { this.maUpdateTextHdl(); }
  /** CSVCMD_EXPORTCOLUMNTYPE */
  ColTypeHdl(): void { this.maColTypeHdl(); }
  /** CSVCMD_SETCOLUMNTYPE */
  SetColumnType(nType: number): void { this.mxGrid.SetSelColumnType(nType); }
  /** CSVCMD_SETFIRSTIMPORTLINE */
  SetFirstImportedLine(nLine: number): void { this.mxGrid.SetFirstImportedLine(nLine); }

  /** CSVCMD_INSERTSPLIT */
  InsertSplit(nPos: number): void {
    if (this.mxGrid.GetSplitCount() + 1 < CSV_MAXCOLCOUNT) this.mxGrid.InsertSplit(nPos);
  }
  /** CSVCMD_REMOVESPLIT */
  RemoveSplit(nPos: number): void { this.mxGrid.RemoveSplit(nPos); }
  /** CSVCMD_TOGGLESPLIT */
  ToggleSplit(nPos: number): void {
    if (this.mxGrid.HasSplit(nPos)) this.RemoveSplit(nPos);
    else this.InsertSplit(nPos);
  }
  /** CSVCMD_MOVESPLIT */
  MoveSplit(nPos: number, nNewPos: number): void { this.mxGrid.MoveSplit(nPos, nNewPos); }
  /** CSVCMD_REMOVEALLSPLITS */
  RemoveAllSplits(): void { this.mxGrid.RemoveAllSplits(); }

  /** CSVCMD_SETPOSCOUNT */
  SetPosCount(nCount: number): void {
    const nOld = this.maData.mnPosCount;
    this.maData.mnPosCount = Math.max(nCount, 1);
    this.mxGrid.ApplyPosCount(nOld);
  }
  /** CSVCMD_SETLINECOUNT */
  SetLineCount(nCount: number): void {
    this.maData.mnLineCount = Math.max(nCount, 1);
    this.ImplSetLineOffset(this.mxGrid.GetFirstVisLine());
  }
  /** CSVCMD_SETLINEOFFSET */
  SetLineOffset(nLine: number): void { this.ImplSetLineOffset(nLine); }
  /** Not upstream: the visible line count from the shell's window height. */
  SetVisLineCount(nCount: number): void {
    this.maData.mnVisLines = Math.max(1, Math.min(nCount, CSV_PREVIEW_LINES));
  }

  /** Sets new vertical scroll offset; a changed offset updates the cell texts (ApplyLayout). */
  private ImplSetLineOffset(nLine: number): void {
    const nOld = this.maData.mnLineFirst;
    this.maData.mnLineFirst = Math.max(Math.min(nLine, this.mxGrid.GetMaxLineOffset()), 0);
    if (this.maData.mnLineFirst !== nOld) this.UpdateCellTexts();
  }
}
