// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/xetable.cxx reduced
// @upstream sc/source/filter/excel/xltools.cxx partial
// XclExpCellTable: a worksheet part. sheetFormatPr (the most used row height and flags as the
// default row, XclExpRowBuffer::Finalize, and the most used column width, XclExpDefcolwidth), cols (XclExpColinfo: widths in digits of the default font as
// XclExpColinfo::SaveXml computes them, hidden, the column's default XF), sheetData (XclExpRow
// (GetOrCreateRow: a row for every row of the used area and 1000 more, then one where the height,
// visibility or outline changes; equal empty rows repeated, rows equal to the default left out)
// with number, string, rich string and formula cells, cached formula results as
// XclXmlUtils::GetFormulaTypeAndValue gives them, array formulas, Multiple Operations as data tables
// (XclExpTableop, which upstream only writes to XLS), blank cells with formats),
// mergeCells, conditionalFormatting (XclExpCondFormatBuffer), dataValidations (XclExpDval), hyperlinks and the notes' legacyDrawing, and the outline levels of columns and rows
// (XclExpOutlineBuffer). Reduced: there
// are no row default formats (every formatted cell gets its own c element); shared formulas are
// written as single formulas; cells hidden by a filter and the dimension's used area as upstream
// computes it are simplified; a cached result in a cell with the BOOLEAN format is written as a
// boolean also when the formula was not calculated (its format type is not known then).
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { EditTextObject } from '../../../../editeng/source/editeng/editobj.ts';
import { ScFormulaCell, ScMatrixMode } from '../../core/data/formulacell.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { SC_OL_MAXDEPTH, type ScOutlineArray } from '../../core/data/olinetab.ts';
import type { ScPatternAttr } from '../../../inc/patattr.ts';
import { CRFlags } from '../../../inc/global.ts';
import { ScAddress, ScRange } from '../../../inc/address.ts';
import { SvNumFormatType } from '../../../../svl/source/numbers/zformat.ts';
import { FormatOoxAddress } from '../oox/addressconverter.ts';
import { SaveCondFormatsXml, SaveHyperlinksXml, XclExpDval, XclExpSst, type XclExpHyperlink } from './xecontent.ts';
import type { XclExpNote } from './xeescher.ts';
import { GetMultipleOpRefs, type XclMultipleOpRefs } from './xlformula.ts';
import { ToARGB, type XclExpXFBuffer } from './xestyle.ts';

const ToPsz = (b: boolean) => (b ? 'true' : 'false');
const convertTwipToMm100 = (n: number) => Math.round((n * 127) / 72);

// Multiple operations ========================================================

/** XclExpTableop: a block of MULTIPLE.OPERATIONS formulas Excel can show as one data table. Upstream
    writes it as the TABLEOP record of XLS files; SaveXml writes the f element of XLSX files. */
class XclExpTableop {
  private maXclRange: ScRange;
  private mnLastAppXclCol: number; /// Column index of last appended cell.
  private maColInp: ScAddress; /// Column input cell (the only one with one variable).
  private maRowInp: ScAddress; /// Row input cell.
  private mnScMode: 0 | 1 | 2; /// Type of the multiple operation (Calc constant).
  private mbValid = false; /// true = Contains valid references.

  constructor(rScPos: ScAddress, rRefs: XclMultipleOpRefs, nScMode: 0 | 1 | 2) {
    this.maXclRange = new ScRange(rScPos.Col(), rScPos.Row(), rScPos.Tab(), rScPos.Col(), rScPos.Row(), rScPos.Tab());
    this.mnLastAppXclCol = rScPos.Col();
    this.maColInp = rRefs.maColFirstScPos;
    this.maRowInp = rRefs.maRowFirstScPos;
    this.mnScMode = nScMode;
  }

  /** Returns true, if the cell range has been extended to the passed position. */
  TryExtend(rScPos: ScAddress, rRefs: XclMultipleOpRefs): boolean {
    let bOk = this.IsAppendable(rScPos.Col(), rScPos.Row());
    if (bOk) {
      const nFirstScCol = this.maXclRange.aStart.Col(), nFirstScRow = this.maXclRange.aStart.Row();

      bOk = (this.mnScMode === 2) === rRefs.mbDblRefMode
        && rScPos.Tab() === rRefs.maFmlaScPos.Tab()
        && this.maColInp.equals(rRefs.maColFirstScPos)
        && rScPos.Tab() === rRefs.maColRelScPos.Tab();

      if (bOk) switch (this.mnScMode) {
        case 0:
          bOk = rScPos.Col() === rRefs.maFmlaScPos.Col()
            && nFirstScRow === rRefs.maFmlaScPos.Row() + 1
            && nFirstScCol === rRefs.maColRelScPos.Col() + 1
            && rScPos.Row() === rRefs.maColRelScPos.Row();
          break;
        case 1:
          bOk = nFirstScCol === rRefs.maFmlaScPos.Col() + 1
            && rScPos.Row() === rRefs.maFmlaScPos.Row()
            && rScPos.Col() === rRefs.maColRelScPos.Col()
            && nFirstScRow === rRefs.maColRelScPos.Row() + 1;
          break;
        case 2:
          bOk = nFirstScCol === rRefs.maFmlaScPos.Col() + 1
            && nFirstScRow === rRefs.maFmlaScPos.Row() + 1
            && nFirstScCol === rRefs.maColRelScPos.Col() + 1
            && rScPos.Row() === rRefs.maColRelScPos.Row()
            && this.maRowInp.equals(rRefs.maRowFirstScPos)
            && rScPos.Col() === rRefs.maRowRelScPos.Col()
            && nFirstScRow === rRefs.maRowRelScPos.Row() + 1
            && rScPos.Tab() === rRefs.maRowRelScPos.Tab();
          break;
      }

      if (bOk) {
        // extend the cell range
        const { aEnd } = this.maXclRange;
        aEnd.Set(Math.max(aEnd.Col(), rScPos.Col()), Math.max(aEnd.Row(), rScPos.Row()), aEnd.Tab());
        this.mnLastAppXclCol = rScPos.Col();
      }
    }
    return bOk;
  }

  /** Finalizes the record. Tests on valid cell range and reference addresses. */
  Finalize(): void {
    const { aStart, aEnd } = this.maXclRange;
    // is the range complete? (last appended cell is in last column)
    this.mbValid = aEnd.Col() === this.mnLastAppXclCol;
    // if last row is incomplete, try to shorten the used range
    if (!this.mbValid && aStart.Row() < aEnd.Row()) {
      aEnd.Set(aEnd.Col(), aEnd.Row() - 1, aEnd.Tab());
      this.mbValid = true;
    }

    // check if referred cells are outside of own range
    if (!this.mbValid) return;

    // (the values left of and above the results belong to the table)
    const outside = (rInp: ScAddress, nLeft: number, nTop: number) => rInp.Col() + nLeft < aStart.Col() || rInp.Col() > aEnd.Col()
      || rInp.Row() + nTop < aStart.Row() || rInp.Row() > aEnd.Row();
    switch (this.mnScMode) {
      case 0: this.mbValid = outside(this.maColInp, 1, 0); break;
      case 1: this.mbValid = outside(this.maColInp, 0, 1); break;
      case 2: this.mbValid = outside(this.maColInp, 1, 1) && outside(this.maRowInp, 1, 1); break;
    }
  }

  /** Whether a cell is written as part of the data table; the cells of a row cut off by Finalize keep
      their formulas. */
  Contains(rScPos: ScAddress): boolean { return this.mbValid && this.maXclRange.Contains(rScPos); }

  /** The f element, which only the first cell has (WriteBody's fields as attributes). */
  SaveXml(rScPos: ScAddress): string {
    const { aStart, aEnd } = this.maXclRange;
    if (!aStart.equals(rScPos)) return '';
    const ref = (r: ScAddress) => FormatOoxAddress(r.Col(), r.Row());
    const sRange = `<f t="dataTable" ref="${ref(aStart)}:${ref(aEnd)}"`;
    // with two variables r1 is the row input cell and r2 the column input cell
    if (this.mnScMode === 2) return `${sRange} dt2D="1" dtr="1" r1="${ref(this.maRowInp)}" r2="${ref(this.maColInp)}"/>`;
    return `${sRange} dt2D="0" dtr="${this.mnScMode}" r1="${ref(this.maColInp)}"/>`;
  }

  /** Returns true, if the passed cell position can be appended to this record. */
  private IsAppendable(nXclCol: number, nXclRow: number): boolean {
    const { aStart, aEnd } = this.maXclRange;
    return (nXclCol === this.mnLastAppXclCol + 1 && nXclRow === aStart.Row())
      || (nXclCol === this.mnLastAppXclCol + 1 && nXclCol <= aEnd.Col() && nXclRow === aEnd.Row())
      || (this.mnLastAppXclCol === aEnd.Col() && nXclCol === aStart.Col() && nXclRow === aEnd.Row() + 1);
  }
}

class XclExpTableopBuffer {
  private maTableopList: XclExpTableop[] = [];

  /** Takes the formula cells of a sheet row by row, each row from left to right. */
  CreateOrExtendTableop(rDoc: ScDocument, rCell: ScFormulaCell, rScPos: ScAddress): void {
    // try to extract cell references of a multiple operations formula
    const aRefs = rCell.GetMatrixFlag() === ScMatrixMode.NONE ? GetMultipleOpRefs(rDoc, rCell.GetCode(), rScPos) : null;
    if (!aRefs) return;
    // try to find an existing TABLEOP record for this cell position
    // no record found, or found record not extensible
    if (!this.maTableopList.some((p) => p.TryExtend(rScPos, aRefs))) this.TryCreate(rScPos, aRefs);
  }

  Finalize(): void { for (const p of this.maTableopList) p.Finalize(); }

  Find(rScPos: ScAddress): XclExpTableop | undefined { return this.maTableopList.find((p) => p.Contains(rScPos)); }

  private TryCreate(rScPos: ScAddress, rRefs: XclMultipleOpRefs): void {
    const { maFmlaScPos: aFmla, maColRelScPos: aColRel, maRowRelScPos: aRowRel } = rRefs;
    const nCol = rScPos.Col(), nRow = rScPos.Row(), nTab = rScPos.Tab();
    if (nTab !== aFmla.Tab() || nTab !== rRefs.maColFirstScPos.Tab() || nTab !== aColRel.Tab()) return;
    let nScMode: 0 | 1 | 2;
    if (rRefs.mbDblRefMode) {
      nScMode = 2;
      if (nCol !== aFmla.Col() + 1 || nRow !== aFmla.Row() + 1
        || nCol !== aColRel.Col() + 1 || nRow !== aColRel.Row()
        || nTab !== rRefs.maRowFirstScPos.Tab()
        || nCol !== aRowRel.Col() || nRow !== aRowRel.Row() + 1 || nTab !== aRowRel.Tab()) return;
    } else if (nCol === aFmla.Col() && nRow === aFmla.Row() + 1 && nCol === aColRel.Col() + 1 && nRow === aColRel.Row()) nScMode = 0;
    else if (nCol === aFmla.Col() + 1 && nRow === aFmla.Row() && nCol === aColRel.Col() && nRow === aColRel.Row() + 1) nScMode = 1;
    else return;
    this.maTableopList.push(new XclExpTableop(rScPos, rRefs, nScMode));
  }
}

/** XclTools::GetXclColumnWidth: 1/256 of the character width. */

/** XclExpOutlineBuffer: the Excel outline level and the collapsed flag of each column or row, in
    order (UpdateColRow is called for consecutive positions). */
class XclExpOutlineBuffer {
  private mpScOLArray: ScOutlineArray | null = null;
  private maLevelInfos: { mnScEndPos: number; mbHidden: boolean }[] = Array.from({ length: SC_OL_MAXDEPTH }, () => ({ mnScEndPos: 0, mbHidden: false }));
  private mnCurrLevel = 0;
  private mbCurrCollapse = false;

  constructor(rDoc: ScDocument, nTab: number, bRows: boolean) {
    const pOutlineTable = rDoc.GetOutlineTable(nTab);
    if (pOutlineTable) this.mpScOLArray = bRows ? pOutlineTable.GetRowArray() : pOutlineTable.GetColArray();

    if (this.mpScOLArray)
      for (let nLevel = 0; nLevel < SC_OL_MAXDEPTH; ++nLevel) {
        const pEntry = this.mpScOLArray.GetEntryByPos(nLevel, 0);
        if (pEntry) this.maLevelInfos[nLevel]!.mnScEndPos = pEntry.GetEnd();
      }
  }

  /** The last position whose level or flag can differ from 0 (the end of the groups + 1), -1 without groups. */
  GetLastPos(): number {
    if (!this.mpScOLArray || !this.mpScOLArray.GetDepth()) return -1;
    return this.mpScOLArray.GetRange().rEnd + 1;
  }

  /** The highest level (GetHighestOutlineLevel). */
  GetHighestLevel(): number { return this.mpScOLArray ? Math.min(this.mpScOLArray.GetDepth(), 7) : 0; }

  UpdateColRow(nScPos: number): void {
    if (!this.mpScOLArray) return;

    // find open level index for passed position
    let nNewOpenScLevel = 0; // new open level (0-based Calc index)
    let nNewLevel = 0; // new open level (1-based Excel index)

    const r = this.mpScOLArray.FindTouchedLevel(nScPos, nScPos);
    if (r.bFound) {
      nNewOpenScLevel = r.rFindLevel;
      nNewLevel = nNewOpenScLevel + 1;
    }
    // else nNewLevel keeps 0 to show that there are no groups

    this.mbCurrCollapse = false;
    if (nNewLevel >= this.mnCurrLevel) {
      // new level(s) opened, or no level closed - update all level infos
      for (let nScLevel = 0; nScLevel <= nNewOpenScLevel; ++nScLevel) {
        /*  In each level: check if a new group is started (there may be
            neighbored groups without gap - therefore check ALL levels). */
        if (this.maLevelInfos[nScLevel]!.mnScEndPos < nScPos) {
          const pEntry = this.mpScOLArray.GetEntryByPos(nScLevel, nScPos);
          if (pEntry) {
            this.maLevelInfos[nScLevel]!.mnScEndPos = pEntry.GetEnd();
            this.maLevelInfos[nScLevel]!.mbHidden = pEntry.IsHidden();
          }
        }
      }
    } else {
      // level(s) closed - check if any of the closed levels are collapsed
      // Calc uses 0-based level indexes
      const nOldOpenScLevel = this.mnCurrLevel - 1;
      for (let nScLevel = nNewOpenScLevel + 1; !this.mbCurrCollapse && nScLevel <= nOldOpenScLevel; ++nScLevel) this.mbCurrCollapse = this.maLevelInfos[nScLevel]!.mbHidden;
    }

    // cache new opened level
    this.mnCurrLevel = nNewLevel;
  }

  GetLevel(): number { return Math.min(this.mnCurrLevel, 7); }
  IsCollapsed(): boolean { return this.mbCurrCollapse; }

  /** The levels and collapsed flags of positions 0..GetLastPos(). */
  Collect(): { aLevel: number[]; aCollapsed: boolean[] } {
    const aLevel: number[] = [], aCollapsed: boolean[] = [];
    const nLast = this.GetLastPos();
    for (let n = 0; n <= nLast; n++) {
      this.UpdateColRow(n);
      aLevel.push(this.GetLevel());
      aCollapsed.push(this.IsCollapsed());
    }
    return { aLevel, aCollapsed };
  }
}

const EXC_DEFROW_DEFAULTHEIGHT = 255;

/** XclExpDefaultRowData: the default row height and flags. */
interface XclExpDefaultRowData { mnHeight: number; mbHidden: boolean; mbUnsynced: boolean }

/** XclExpRow: the settings of one row (or of mnXclRowRpt equal empty rows) and its cells' columns. */
class XclExpRow {
  maCols: number[] = [];
  mnXclRowRpt = 1;
  mbEnabled = true;
  readonly mnXclRow: number;
  readonly mbHidden: boolean;
  readonly mnHeight: number;
  readonly mbUnsynced: boolean;
  readonly mnOutlineLevel: number;
  readonly mbCollapsed: boolean;
  constructor(nXclRow: number, bHidden: boolean, nHeight: number, bUserHeight: boolean, nLevel: number, bCollapsed: boolean) {
    this.mnXclRow = nXclRow;
    this.mbHidden = bHidden;
    this.mnHeight = nHeight;
    this.mbUnsynced = bUserHeight;
    this.mnOutlineLevel = nLevel;
    this.mbCollapsed = bCollapsed;
  }
  IsEmpty(): boolean { return this.maCols.length === 0; }
  /** Only the flags hidden and unsynced may differ from the default (no outline level, collapsed or row format). */
  IsDefaultable(): boolean { return this.mnOutlineLevel === 0 && !this.mbCollapsed && this.IsEmpty(); }
  DefaultData(): XclExpDefaultRowData { return { mnHeight: this.mnHeight, mbHidden: this.mbHidden, mbUnsynced: this.mbUnsynced }; }
  DisableIfDefault(rDefRowData: XclExpDefaultRowData): void {
    this.mbEnabled = !this.IsDefaultable()
      || this.mnHeight !== rDefRowData.mnHeight
      || this.mbHidden !== rDefRowData.mbHidden
      || this.mbUnsynced !== rDefRowData.mbUnsynced;
  }
}

export const GetXclColumnWidth = (nScWidth: number, nScCharWidth: number) => Math.max(0, Math.min(0xffff, Math.trunc(((nScWidth + 0.5) * 256.0) / nScCharWidth)));

/** lcl_GetErrorString (xestream.cxx) with XclTools::GetXclErrorCode */
export function lcl_GetErrorString(nScErrCode: FormulaError): string {
  switch (nScErrCode) {
    case FormulaError.IllegalArgument: case FormulaError.IllegalParameter: case FormulaError.PairExpected: case FormulaError.OperatorExpected:
    case FormulaError.VariableExpected: case FormulaError.ParameterExpected: case FormulaError.NoValue: case FormulaError.CircularReference: return '#VALUE!';
    case FormulaError.IllegalFPOperation: return '#NUM!';
    case FormulaError.DivisionByZero: return '#DIV/0!';
    case FormulaError.NoCode: return '#NULL!';
    case FormulaError.NoRef: return '#REF!';
    case FormulaError.NoName: case FormulaError.NoAddin: case FormulaError.NoMacro: return '#NAME?';
    case FormulaError.NotAvailable:
    default: return '#N/A';
  }
}

/** XclXmlUtils::GetFormulaTypeAndValue */
function GetFormulaTypeAndValue(rCell: ScFormulaCell, bBooleanFormat: boolean): { sType: string | null; sValue: string } {
  const aResValue = rCell.GetResult();
  switch (aResValue.meType) {
    case 'Error': return { sType: 'e', sValue: lcl_GetErrorString(aResValue.mnError) };
    case 'Value': {
      const b = (rCell.GetFormatType() === SvNumFormatType.LOGICAL || bBooleanFormat) && (aResValue.mfValue === 0.0 || aResValue.mfValue === 1.0);
      return { sType: b ? 'b' : null, sValue: Number.isFinite(aResValue.mfValue) ? String(aResValue.mfValue) : '0' };
    }
    case 'String': return { sType: 'str', sValue: rCell.GetString() };
    default: return { sType: 'str', sValue: rCell.GetString() };
  }
}

const isUrl = (p: EditTextObject) => p.GetParagraphs().some((para) => para.maCharAttribs.some((r) => r.aAttribs.URL !== undefined));
const urlOf = (p: EditTextObject) => { for (const para of p.GetParagraphs()) for (const r of para.maCharAttribs) if (r.aAttribs.URL) return r.aAttribs.URL; return ''; };

export interface XclExpSheetResult { xml: string; hyperlinkRels: string[]; notes: XclExpNote[] }

/** The worksheet part (without the closing legacyDrawing, which the caller inserts). */
export function SaveCellTableXml(rDoc: ScDocument, nTab: number, rXF: XclExpXFBuffer, rSst: XclExpSst,
  aHeadXml: { sheetPr: string; sheetViews: string; afterData: string; page: string; drawingRel?: string; tableParts?: string }, nNotesRel: string | null): XclExpSheetResult {
  const pTab = rDoc.FetchTable(nTab)!;
  const nMaxCol = rDoc.MaxCol(), nMaxRow = rDoc.MaxRow();
  const pDefPattern = rDoc.GetDefPattern();
  const nCharWidth = rXF.mnCharWidth;

  // *** columns *** (XclExpColinfoBuffer)
  const aCols = pTab.GetColumns();
  interface ColInfo { nWidth: number; nScWidth: number; bHidden: boolean; nXF: number; pDefault: ScPatternAttr }
  const colInfo = (nCol: number): ColInfo => {
    const pCol = aCols[nCol];
    const pDefault = pCol ? pCol.GetPattern(nMaxRow) : pDefPattern;
    // column width. If column is hidden then we should return real value (not zero)
    const nScWidth = rDoc.GetColWidth(nCol, nTab, false);
    return { nWidth: GetXclColumnWidth(nScWidth, nCharWidth), nScWidth: convertTwipToMm100(nScWidth), bHidden: rDoc.ColHidden(nCol, nTab), nXF: pCol ? rXF.Insert(pDefault) : 0, pDefault };
  };
  const aColInfos: ColInfo[] = [];
  // collect use count of column width
  const aWidthMap = new Map<number, number>();
  let nMaxColCount = 0, nMaxUsedWidth = 0;
  for (let nCol = 0; nCol <= nMaxCol; nCol++) {
    const c = colInfo(nCol);
    aColInfos.push(c);
    const n = (aWidthMap.get(c.nWidth) ?? 0) + 1;
    aWidthMap.set(c.nWidth, n);
    if (n > nMaxColCount) { nMaxColCount = n; nMaxUsedWidth = c.nWidth; }
  }
  // XclExpDefcolwidth::SetDefWidth / IsDefWidth
  const fDefColWidth = nMaxUsedWidth / 256.0;
  const IsDefWidth = (nXclColWidth: number) => Math.abs(256.0 * fDefColWidth - nXclColWidth) < 256.0 / 16.0;
  let colsXml = '';
  const aColOutline = new XclExpOutlineBuffer(rDoc, nTab, false);
  const { aLevel: aColLevel, aCollapsed: aColCollapsed } = aColOutline.Collect();
  const colLevel = (n: number) => aColLevel[n] ?? 0, colCollapsed = (n: number) => aColCollapsed[n] ?? false;
  for (let nCol = 0; nCol <= nMaxCol;) {
    const c = aColInfos[nCol]!;
    let nLast = nCol;
    while (nLast + 1 <= nMaxCol && aColInfos[nLast + 1]!.nScWidth === c.nScWidth && aColInfos[nLast + 1]!.bHidden === c.bHidden && aColInfos[nLast + 1]!.nXF === c.nXF && colLevel(nLast + 1) === colLevel(nCol) && colCollapsed(nLast + 1) === colCollapsed(nCol)) nLast++;
    const bCustomWidth = !IsDefWidth(c.nWidth);
    if (c.nXF !== 0 || c.bHidden || bCustomWidth || colLevel(nCol) > 0 || colCollapsed(nCol)) {
      // tdf#101363 In MS specification the output value is set with double precision after delimiter
      const nExcelColumnWidth = c.nScWidth / ((nCharWidth * 127) / 72);
      const nTruncatedExcelColumnWidth = Math.trunc(nExcelColumnWidth * 100.0 + 0.5) / 100.0;
      colsXml += `<col collapsed="${ToPsz(colCollapsed(nCol))}" customWidth="${ToPsz(bCustomWidth)}" hidden="${ToPsz(c.bHidden)}" outlineLevel="${colLevel(nCol)}" max="${nLast + 1}" min="${nCol + 1}" style="${c.nXF}" width="${nTruncatedExcelColumnWidth}"/>`;
    }
    nCol = nLast + 1;
  }

  // *** rows and cells ***
  const aRows = new Map<number, Set<number>>();
  const addCell = (nRow: number, nCol: number) => { let s = aRows.get(nRow); if (!s) aRows.set(nRow, s = new Set()); s.add(nCol); };
  aCols.forEach((pCol, nCol) => {
    pCol.ForEachCell(0, nMaxRow, (nRow) => addCell(nRow, nCol));
    const pColDefault = aColInfos[nCol]!.pDefault;
    let nStart = 0;
    for (const e of pCol.pAttrArray.GetEntries()) {
      if (e.pPattern !== pColDefault && !e.pPattern.equals(pColDefault)) for (let r = nStart; r <= e.nEndRow; r++) addCell(r, nCol);
      nStart = e.nEndRow + 1;
    }
  });
  // *** rows *** (XclExpRowBuffer)
  const rState = pTab.GetRowHeightsState();
  const { aLevel: aRowLevel, aCollapsed: aRowCollapsed } = new XclExpOutlineBuffer(rDoc, nTab, true).Collect();
  const nRowLevels = new XclExpOutlineBuffer(rDoc, nTab, true).GetHighestLevel();
  const aRowMap: XclExpRow[] = [];
  // XclExpRowBuffer::GetOrCreateRow (the rows are requested in ascending order)
  const GetOrCreateRow = (nXclRow: number, bRowAlwaysEmpty: boolean): XclExpRow => {
    const pLast = aRowMap.at(-1);
    if (pLast && pLast.mnXclRow === nXclRow) return pLast;
    let nFrom = pLast ? pLast.mnXclRow + 1 : 0;
    let pPrevEntry = pLast ?? null;
    // create the missing rows first
    while (nFrom <= nXclRow) {
      // only create RowMap entries if it is first row in spreadsheet,
      // if it is the desired row, or for rows that differ from previous.
      const aHidden = rState.hidden.getRangeData(nFrom);
      // Always get the actual row height even if the manual size flag is
      // not set, to correctly export the heights of rows with wrapped
      // texts.
      const aHeight = rState.heights.getRangeData(nFrom);
      const bHidden = aHidden.mnValue, nHeight = aHeight.mnValue;
      if (!pPrevEntry || nFrom === nXclRow
        || pPrevEntry.mbCollapsed
        || pPrevEntry.mnOutlineLevel !== 0
        || (bRowAlwaysEmpty && !pPrevEntry.IsEmpty())
        || bHidden !== pPrevEntry.mbHidden
        || nHeight !== pPrevEntry.mnHeight) {
        const p = new XclExpRow(nFrom, bHidden, nHeight, (rState.flags.getValue(nFrom) & CRFlags.ManualSize) !== 0, aRowLevel[nFrom] ?? 0, aRowCollapsed[nFrom] ?? false);
        aRowMap.push(p);
        pPrevEntry = p;
        ++nFrom;
      } else {
        // nothing the conditions test changes before the end of these runs
        nFrom = Math.min(aHidden.mnPos2, aHeight.mnPos2, nXclRow - 1) + 1;
      }
    }
    return aRowMap.at(-1)!;
  };
  // find used area (non-empty cells)
  const aTableArea = rDoc.GetPrintArea(nTab, true);
  // check extra blank rows to avoid of losing their not default settings (workaround for tdf#41425)
  const nLastIterScRow = Math.min((aTableArea.bFound ? aTableArea.nEndRow : 0) + 1000, nMaxRow);
  // ScUsedAreaIterator gives every row of the used area (the cells with the default format too,
  // which XclExpRow::Finalize removes again), so each of them gets its row
  const aCellRows = [...aRows.keys()].sort((a, b) => a - b);
  for (let nRow = 0, i = 0; nRow <= nLastIterScRow || i < aCellRows.length;) {
    if (i < aCellRows.length && aCellRows[i]! <= nRow) {
      const n = aCellRows[i++]!;
      GetOrCreateRow(n, false).maCols = [...aRows.get(n)!].sort((a, b) => a - b);
      nRow = Math.max(nRow, n + 1);
    } else if (nRow <= nLastIterScRow) GetOrCreateRow(nRow++, false);
    else nRow = aCellRows[i]!;
  }
  // create missing row settings for rows anyhow flagged or with outlines (CreateRows: up to the last row)
  GetOrCreateRow(nMaxRow, true);

  // *** Default row format *** (XclExpRowBuffer::Finalize)
  const aDefRowMap = new Map<string, number>();
  let aMaxDefData: XclExpDefaultRowData = { mnHeight: EXC_DEFROW_DEFAULTHEIGHT, mbHidden: false, mbUnsynced: false };
  let nMaxDefCount = 0;
  const count = (aDefData: XclExpDefaultRowData, n: number) => {
    const sKey = `${aDefData.mnHeight}|${aDefData.mbHidden}|${aDefData.mbUnsynced}`;
    const rnDefCount = (aDefRowMap.get(sKey) ?? 0) + n;
    aDefRowMap.set(sKey, rnDefCount);
    if (rnDefCount > nMaxDefCount) { nMaxDefCount = rnDefCount; aMaxDefData = aDefData; }
  };
  // only look for default format in existing rows, if there are more than unused
  // if the row is hidden, then row xml must be created even if it not contain cells
  let pPrev: XclExpRow | null = null;
  const aRepeated: XclExpRow[] = [];
  for (const rRow of aRowMap) {
    if (rRow.IsDefaultable()) count(rRow.DefaultData(), 1);
    if (pPrev) {
      if (pPrev.IsDefaultable()) {
        // if the previous row we processed is not
        // defaultable then afaict the rows in between are
        // not used ( and not repeatable )
        const nRpt = rRow.mnXclRow - pPrev.mnXclRow;
        if (nRpt > 1) aRepeated.push(pPrev);
        pPrev.mnXclRowRpt = nRpt;
        count(pPrev.DefaultData(), pPrev.mnXclRowRpt - 1);
      }
    }
    pPrev = rRow;
  }
  const rDefRowData = aMaxDefData;
  // now disable repeating extra (empty) rows that are equal to the default row
  for (const rpRow of aRepeated) {
    if (rpRow.mnXclRowRpt > 1 && rpRow.mnHeight === rDefRowData.mnHeight && rpRow.mbHidden === rDefRowData.mbHidden) rpRow.mnXclRowRpt = 1;
  }
  // disable unused rows
  for (const rRow of aRowMap) rRow.DisableIfDefault(rDefRowData);

  // the data tables, before their first cells are written
  const aTableopBfr = new XclExpTableopBuffer();
  for (const rRow of aRowMap) for (const nCol of rRow.maCols) {
    const p = aCols[nCol]!.GetCellData(rRow.mnXclRow);
    if (p instanceof ScFormulaCell) aTableopBfr.CreateOrExtendTableop(rDoc, p, new ScAddress(nCol, rRow.mnXclRow, nTab));
  }
  aTableopBfr.Finalize();

  const aMerged: string[] = [];
  const aLinks: XclExpHyperlink[] = [];
  let nMinRow = -1, nMaxUsedRow = -1, nMinCol = nMaxCol + 1, nMaxUsedCol = -1;
  let dataXml = '';
  for (const rRow of aRowMap) {
    if (!rRow.mbEnabled) continue;
    const nRow = rRow.mnXclRow;
    let rowXml = '';
    for (const nCol of rRow.maCols) {
      const pCol = aCols[nCol]!;
      const pPattern = pCol.GetPattern(nRow);
      const nXF = rXF.Insert(pPattern);
      const aRef = FormatOoxAddress(nCol, nRow);
      const s = ` s="${nXF}"`;
      if (pPattern.IsMerged()) {
        const m = pPattern.GetItem('ATTR_MERGE');
        aMerged.push(`${aRef}:${FormatOoxAddress(nCol + Math.max(1, m.nColMerge) - 1, nRow + Math.max(1, m.nRowMerge) - 1)}`);
      }
      const aHyper = pPattern.GetItem('ATTR_HYPERLINK');
      if (aHyper) aLinks.push({ ref: aRef, url: aHyper });
      const p = pCol.GetCellData(nRow);
      if (p === undefined) rowXml += `<c r="${aRef}"${s}/>`;
      else if (typeof p === 'number') rowXml += `<c r="${aRef}"${s} t="n"><v>${Number.isFinite(p) ? p : 0}</v></c>`;
      else if (typeof p === 'string') rowXml += `<c r="${aRef}"${s} t="s"><v>${rSst.Insert(p)}</v></c>`;
      else if (p instanceof EditTextObject) {
        if (isUrl(p)) aLinks.push({ ref: aRef, url: urlOf(p) });
        rowXml += `<c r="${aRef}"${s} t="s"><v>${rSst.InsertRich(p, pPattern)}</v></c>`;
      } else if (p instanceof ScFormulaCell) {
        // XclExpFormulaCell::SaveXml
        const { sType, sValue } = GetFormulaTypeAndValue(p, pPattern.GetNumberFormat().toUpperCase() === 'BOOLEAN');
        let f = '';
        const aScPos = new ScAddress(nCol, nRow, nTab), pTableop = aTableopBfr.Find(aScPos);
        if (pTableop) f = pTableop.SaveXml(aScPos);
        else if (p.GetMatrixFlag() === ScMatrixMode.Formula) {
          const { nCols, nRows } = p.GetMatColsRows();
          const aEnd = FormatOoxAddress(Math.min(nMaxCol, nCol + Math.max(1, nCols) - 1), Math.min(nMaxRow, nRow + Math.max(1, nRows) - 1));
          f = `<f t="array" ref="${aRef}:${aEnd}" aca="false">${escapeXml(p.GetFormula(FormulaGrammar.GRAM_OOXML).replace(/^\{=|\}$/g, ''))}</f>`;
        } else if (p.GetMatrixFlag() === ScMatrixMode.NONE) {
          f = `<f aca="false">${escapeXml(p.GetFormula(FormulaGrammar.GRAM_OOXML).replace(/^=/, ''))}</f>`;
        }
        rowXml += `<c r="${aRef}"${s}${sType ? ` t="${sType}"` : ''}>${f}<v>${escapeXml(sValue)}</v></c>`;
      }
      nMinCol = Math.min(nMinCol, nCol); nMaxUsedCol = Math.max(nMaxUsedCol, nCol);
    }
    if (rowXml) { if (nMinRow < 0) nMinRow = nRow; nMaxUsedRow = nRow; }
    // XclExpRow::SaveXml
    for (let i = 0; i < rRow.mnXclRowRpt; ++i) {
      dataXml += `<row r="${nRow + 1 + i}" customFormat="false" ht="${rRow.mnHeight / 20}" hidden="${ToPsz(rRow.mbHidden)}" customHeight="${ToPsz(rRow.mbUnsynced)}" outlineLevel="${rRow.mnOutlineLevel}" collapsed="${ToPsz(rRow.mbCollapsed)}">${i === 0 ? rowXml : ''}</row>`;
    }
  }

  // data validation: the cells of the used area with a validation (ATTR_VALIDDATA)
  const mxDval = new XclExpDval();
  aCols.forEach((pCol, nCol) => {
    let nStart = 0;
    for (const e of pCol.pAttrArray.GetEntries()) {
      const nScHandle = e.pPattern.GetItem('ATTR_VALIDDATA');
      const nEnd = Math.min(e.nEndRow, nLastIterScRow);
      if (nScHandle && nStart <= nEnd) mxDval.InsertCellRange(new ScRange(nCol, nStart, nTab, nCol, nEnd, nTab), nScHandle);
      nStart = e.nEndRow + 1;
      if (nStart > nLastIterScRow) break;
    }
  });

  // notes
  const aNotes: XclExpNote[] = [];
  aCols.forEach((pCol, nCol) => { for (const nRow of pCol.GetNoteRows()) aNotes.push({ nCol, nRow, pNote: pCol.GetCellNote(nRow)! }); });
  aNotes.sort((a, b) => a.nRow - b.nRow || a.nCol - b.nCol);

  const aDim = nMinRow < 0 ? 'A1' : `${FormatOoxAddress(nMinCol, nMinRow)}:${FormatOoxAddress(nMaxUsedCol, nMaxUsedRow)}`;
  const hyperlinkRels: string[] = [];
  const hyperlinks = SaveHyperlinksXml(aLinks, (t) => { hyperlinkRels.push(t); return `rIdLink${hyperlinkRels.length}`; });
  const aCondFormats = SaveCondFormatsXml(rDoc, nTab, (n) => rXF.GetDxfId(n));
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + aHeadXml.sheetPr
    + `<dimension ref="${aDim}"/>`
    + aHeadXml.sheetViews
    + `<sheetFormatPr defaultColWidth="${fDefColWidth}" defaultRowHeight="${rDefRowData.mnHeight / 20}" customHeight="${ToPsz(rDefRowData.mbUnsynced)}" zeroHeight="${ToPsz(rDefRowData.mbHidden)}" outlineLevelRow="${nRowLevels}" outlineLevelCol="${aColOutline.GetHighestLevel()}"/>`
    + (colsXml ? `<cols>${colsXml}</cols>` : '')
    + `<sheetData>${dataXml}</sheetData>`
    + aHeadXml.afterData
    + (aMerged.length ? `<mergeCells count="${aMerged.length}">${aMerged.map((r) => `<mergeCell ref="${r}"/>`).join('')}</mergeCells>` : '')
    + aCondFormats.xml
    + mxDval.SaveXml(rDoc)
    + hyperlinks
    + aHeadXml.page
    + (aHeadXml.drawingRel ? `<drawing r:id="${aHeadXml.drawingRel}"/>` : '')
    + (nNotesRel && aNotes.length ? `<legacyDrawing r:id="${nNotesRel}"/>` : '')
    + (aHeadXml.tableParts ?? '')
    // XclExtLst
    + (aCondFormats.ext ? `<extLst>${aCondFormats.ext}</extLst>` : '')
    + '</worksheet>';
  return { xml, hyperlinkRels, notes: aNotes };
}

/** The sheetPr element: the filter mode (XclExpTabFilter::HasFilterMode), the tab colour and fitToPage. */
export function SaveSheetPrXml(rTabColor: string | null, bFitToPages: boolean, bFilterMode = false): string {
  return `<sheetPr filterMode="${ToPsz(bFilterMode)}">${rTabColor ? `<tabColor rgb="${ToARGB(rTabColor)}"/>` : ''}<pageSetUpPr fitToPage="${ToPsz(bFitToPages)}"/></sheetPr>`;
}
