// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpoutput.hxx partial
// @upstream sc/source/core/data/dpoutput.cxx partial
// @upstream sc/inc/pivot/DPOutLevelData.hxx faithful
// The output of a pivot table into the sheet: the page fields, the column and row headers, the
// data results, the pivot table cell styles, the frames and the button flags, and the lookups of a
// cell's position in the table (position data, the filters of a result cell, header dimensions and
// drag targets). Left out: the pivot table formats (sc::FormatOutput, PivotTableFormatOutput).
// Number formats are format codes ('General' instead of index 0).
import { ScAddress, ScRange, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { ScMF, SvxBoxInfoItemValidFlags, type ScItemSet, type SvxBorderLine, type SvxBoxInfoItem, type SvxBoxItem } from '../../../inc/scitems.ts';
import { SfxStyleFamily } from '../../../inc/stlsheet.ts';
import { ScSetStringParam, TextFormatPolicy } from '../../../inc/stringutil.ts';
import {
  DataPilotFieldLayoutMode, DataPilotFieldOrientation, DataPilotOutputRangeType, DataPilotTablePositionType, MemberResultFlags, DataResultFlags,
  SC_UNO_DP_COLGRAND, SC_UNO_DP_DATADESC, SC_UNO_DP_DATAFIELDCOUNT, SC_UNO_DP_FUNCTION2, SC_UNO_DP_HAS_HIDDEN_MEMBER, SC_UNO_DP_ISDATALAYOUT,
  SC_UNO_DP_ISVISIBLE, SC_UNO_DP_LAYOUT, SC_UNO_DP_LAYOUTNAME, SC_UNO_DP_NUMBERFO, SC_UNO_DP_ORIENTATION, SC_UNO_DP_POSITION, SC_UNO_DP_ROWGRAND,
  SC_UNO_DP_USEDHIERARCHY, type DataPilotFieldFilter, type DataPilotFieldLayoutInfo, type DataPilotTableHeaderData,
  type DataPilotTablePositionData, type DataPilotTableResultData, type DataResult, type MemberResult,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { ScDocument } from './document.ts';
import {
  SCSTR_ALL, SCSTR_MULTIPLE, STR_CELL_FILTER, STR_EMPTYDATA, STR_FUN_TEXT_AVG, STR_FUN_TEXT_COUNT, STR_FUN_TEXT_MAX, STR_FUN_TEXT_MEDIAN,
  STR_FUN_TEXT_MIN, STR_FUN_TEXT_PRODUCT, STR_FUN_TEXT_STDDEV, STR_FUN_TEXT_SUM, STR_FUN_TEXT_VAR, STR_PIVOT_COL_LABELS, STR_PIVOT_ROW_LABELS,
  STR_PIVOT_STYLENAME_CATEGORY, STR_PIVOT_STYLENAME_FIELDNAME, STR_PIVOT_STYLENAME_INNER, STR_PIVOT_STYLENAME_RESULT, STR_PIVOT_STYLENAME_TITLE,
  STR_PIVOT_STYLENAME_TOP,
} from './dpstrings.ts';
import type { ScDPDimension, ScDPLevel, ScDPSource } from './dptabsrc.ts';
import { ScDPUtil } from './dputil.ts';

//  Frame lines (twips)
const SC_DP_FRAME_INNER_BOLD = 20;
const SC_DP_FRAME_OUTER_BOLD = 40;

const SC_DP_FRAME_COLOR = '#000000'; //( 0x20, 0x40, 0x68 )

/** The level data of a column, row or page field in the output. */
export class ScDPOutLevelData {
  mnDim: number;
  mnHier: number;
  mnLevel: number;
  mnDimPos: number;
  mnSrcNumFmt: string; /// Prevailing number format used in the source data.
  maResult: MemberResult[];
  maName: string; /// Name is the internal field name.
  maCaption: string; /// Caption is the name visible in the output table.
  mbHasHiddenMember: boolean;
  mbDataLayout: boolean;
  mbPageDim: boolean;

  constructor(nDim: number, nHier: number, nLevel: number, nDimPos: number, nSrcNumFmt: string, aResult: MemberResult[], aName: string, aCaption: string,
    bHasHiddenMember: boolean, bDataLayout: boolean, bPageDim: boolean) {
    this.mnDim = nDim;
    this.mnHier = nHier;
    this.mnLevel = nLevel;
    this.mnDimPos = nDimPos;
    this.mnSrcNumFmt = nSrcNumFmt;
    this.maResult = aResult;
    this.maName = aName;
    this.maCaption = aCaption;
    this.mbHasHiddenMember = bHasHiddenMember;
    this.mbDataLayout = bDataLayout;
    this.mbPageDim = bPageDim;
  }
}

function ScDPOutLevelDataComparator(rA: ScDPOutLevelData, rB: ScDPOutLevelData): number {
  const less = (a: ScDPOutLevelData, b: ScDPOutLevelData): boolean =>
    a.mnDimPos < b.mnDimPos || (a.mnDimPos === b.mnDimPos && a.mnHier < b.mnHier) || (a.mnDimPos === b.mnDimPos && a.mnHier === b.mnHier && a.mnLevel < b.mnLevel);
  return less(rA, rB) ? -1 : less(rB, rA) ? 1 : 0;
}

const line = (nWidth: number): SvxBorderLine => ({ color: SC_DP_FRAME_COLOR, width: nWidth, style: 'solid' });

class ScDPOutputImpl {
  private readonly mpDoc: ScDocument;
  private readonly mnTab: SCTAB;
  private readonly mbNeedLineCols: boolean[];
  private readonly mnCols: SCCOL[] = [];

  private readonly mbNeedLineRows: boolean[];
  private readonly mnRows: SCROW[] = [];

  private readonly mnTabStartCol: SCCOL;
  private readonly mnTabStartRow: SCROW;

  private readonly mnDataStartCol: SCCOL;
  private readonly mnDataStartRow: SCROW;
  private readonly mnTabEndCol: SCCOL;
  private readonly mnTabEndRow: SCROW;

  constructor(pDoc: ScDocument, nTab: SCTAB, nTabStartCol: SCCOL, nTabStartRow: SCROW, nDataStartCol: SCCOL, nDataStartRow: SCROW, nTabEndCol: SCCOL, nTabEndRow: SCROW) {
    this.mpDoc = pDoc;
    this.mnTab = nTab;
    this.mnTabStartCol = nTabStartCol;
    this.mnTabStartRow = nTabStartRow;
    this.mnDataStartCol = nDataStartCol;
    this.mnDataStartRow = nDataStartRow;
    this.mnTabEndCol = nTabEndCol;
    this.mnTabEndRow = nTabEndRow;
    this.mbNeedLineCols = new Array<boolean>(Math.max(0, nTabEndCol - nDataStartCol + 1)).fill(false);
    this.mbNeedLineRows = new Array<boolean>(Math.max(0, nTabEndRow - nDataStartRow + 1)).fill(false);
  }

  AddRow(nRow: SCROW): boolean {
    if (!this.mbNeedLineRows[nRow - this.mnDataStartRow]) {
      this.mbNeedLineRows[nRow - this.mnDataStartRow] = true;
      this.mnRows.push(nRow);
      return true;
    } else return false;
  }

  AddCol(nCol: SCCOL): boolean {
    if (!this.mbNeedLineCols[nCol - this.mnDataStartCol]) {
      this.mbNeedLineCols[nCol - this.mnDataStartCol] = true;
      this.mnCols.push(nCol);
      return true;
    } else return false;
  }

  OutputDataArea(): void {
    this.AddRow(this.mnDataStartRow);
    this.AddCol(this.mnDataStartCol);

    this.mnCols.push(this.mnTabEndCol + 1); //set last row bottom
    this.mnRows.push(this.mnTabEndRow + 1); //set last col bottom

    const bAllRows = this.mnTabEndRow - this.mnDataStartRow + 2 === this.mnRows.length;

    this.mnCols.sort((a, b) => a - b);
    this.mnRows.sort((a, b) => a - b);

    for (let nCol = 0; nCol < this.mnCols.length - 1; nCol++) {
      if (!bAllRows) {
        if (nCol < this.mnCols.length - 2) {
          for (let i = nCol % 2; i < this.mnRows.length - 2; i += 2) this.OutputBlockFrame(this.mnCols[nCol]!, this.mnRows[i]!, this.mnCols[nCol + 1]! - 1, this.mnRows[i + 1]! - 1);
          if (this.mnRows.length >= 2) this.OutputBlockFrame(this.mnCols[nCol]!, this.mnRows[this.mnRows.length - 2]!, this.mnCols[nCol + 1]! - 1, this.mnRows[this.mnRows.length - 1]! - 1);
        } else {
          for (let i = 0; i < this.mnRows.length - 1; i++) this.OutputBlockFrame(this.mnCols[nCol]!, this.mnRows[i]!, this.mnCols[nCol + 1]! - 1, this.mnRows[i + 1]! - 1);
        }
      } else this.OutputBlockFrame(this.mnCols[nCol]!, this.mnRows[0]!, this.mnCols[nCol + 1]! - 1, this.mnRows[this.mnRows.length - 1]! - 1, bAllRows);
    }
    //out put rows area outer framer
    if (this.mnTabStartCol !== this.mnDataStartCol) {
      if (this.mnTabStartRow !== this.mnDataStartRow) this.OutputBlockFrame(this.mnTabStartCol, this.mnTabStartRow, this.mnDataStartCol - 1, this.mnDataStartRow - 1);
      this.OutputBlockFrame(this.mnTabStartCol, this.mnDataStartRow, this.mnDataStartCol - 1, this.mnTabEndRow);
    }
    //out put cols area outer framer
    this.OutputBlockFrame(this.mnDataStartCol, this.mnTabStartRow, this.mnTabEndCol, this.mnDataStartRow - 1);
  }

  OutputBlockFrame(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, bHori = false): void {
    const aLine = line(SC_DP_FRAME_INNER_BOLD);
    const aOutLine = line(SC_DP_FRAME_OUTER_BOLD);

    const aBox: SvxBoxItem = {
      left: nStartCol === this.mnTabStartCol ? aOutLine : aLine,
      top: nStartRow === this.mnTabStartRow ? aOutLine : aLine,
      right: nEndCol === this.mnTabEndCol ? aOutLine : aLine, //bottom row
      bottom: nEndRow === this.mnTabEndRow ? aOutLine : aLine, //bottom
    };

    const aBoxInfo: SvxBoxInfoItem = { hori: null, vert: null, nValidFlags: SvxBoxInfoItemValidFlags.ALL & ~SvxBoxInfoItemValidFlags.VERT };
    if (bHori) aBoxInfo.hori = aLine;
    else aBoxInfo.nValidFlags &= ~SvxBoxInfoItemValidFlags.HORI;

    aBoxInfo.nValidFlags &= ~SvxBoxInfoItemValidFlags.DISTANCE;

    this.mpDoc.ApplyFrameAreaTab(new ScRange(nStartCol, nStartRow, this.mnTab, nEndCol, nEndRow, this.mnTab), aBox, aBoxInfo);
  }
}

function lcl_SetStyleById(pDoc: ScDocument, nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, pStrId: string): void {
  if (nCol1 > nCol2 || nRow1 > nRow2) return; // SetStyleById: invalid range

  const aStyleName = pStrId;
  const pStlPool = pDoc.GetStyleSheetPool();
  let pStyle = pStlPool.Find(aStyleName, SfxStyleFamily.Para);
  if (!pStyle) {
    //  create new style (was in ScPivot::SetStyle)

    const rSet: ScItemSet = {};
    if (pStrId === STR_PIVOT_STYLENAME_RESULT || pStrId === STR_PIVOT_STYLENAME_TITLE) rSet.ATTR_FONT_WEIGHT = true; // WEIGHT_BOLD (western, CJK, CTL)
    if (pStrId === STR_PIVOT_STYLENAME_CATEGORY || pStrId === STR_PIVOT_STYLENAME_TITLE) rSet.ATTR_HOR_JUSTIFY = 'Left';
    pStyle = pStlPool.Make(aStyleName, SfxStyleFamily.Para, rSet); // parent: STR_STYLENAME_STANDARD
  }

  pDoc.ApplyStyleAreaTab(nCol1, nRow1, nCol2, nRow2, nTab, pStyle);
}

function lcl_SetFrame(pDoc: ScDocument, nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, nWidth: number): void {
  const aLine: SvxBorderLine = { color: '#000000', width: nWidth, style: 'solid' };
  const aBox: SvxBoxItem = { left: aLine, top: aLine, right: aLine, bottom: aLine };
  const aBoxInfo: SvxBoxInfoItem = { hori: null, vert: null, nValidFlags: SvxBoxInfoItemValidFlags.ALL & ~(SvxBoxInfoItemValidFlags.HORI | SvxBoxInfoItemValidFlags.VERT | SvxBoxInfoItemValidFlags.DISTANCE) };

  pDoc.ApplyFrameAreaTab(new ScRange(nCol1, nRow1, nTab, nCol2, nRow2, nTab), aBox, aBoxInfo);
}

function lcl_FillNumberFormats(xLevRes: ScDPLevel, xDims: ScDPDimension[]): { rFormats: string[]; rCount: number } | null {
  const aResult = xLevRes.getResults();
  const nSize = aResult.length;
  if (!nSize) return null;

  //  get names/formats for all data dimensions
  //TODO: merge this with the loop to collect ScDPOutLevelData?

  const aDataNames: string[] = [];
  const aDataFormats: string[] = [];
  const nDimCount = xDims.length;
  let nDim = 0;
  for (; nDim < nDimCount; nDim++) {
    const xDim = xDims[nDim]!;
    const eDimOrient = (xDim.getPropertyValue(SC_UNO_DP_ORIENTATION) as number | undefined) ?? DataPilotFieldOrientation.HIDDEN;
    if (eDimOrient === DataPilotFieldOrientation.DATA) {
      aDataNames.push(xDim.getName());
      const nFormat = xDim.getPropertyValue(SC_UNO_DP_NUMBERFO) as string; // SC_UNONAME_NUMFMT
      aDataFormats.push(nFormat);
    }
  }

  if (!aDataFormats.length) return null;

  let aName = '';
  const pNumFmt: string[] = new Array<string>(nSize);
  if (aDataFormats.length === 1) {
    //  only one data dimension -> use its numberformat everywhere
    const nFormat = aDataFormats[0]!;
    for (let nPos = 0; nPos < nSize; nPos++) pNumFmt[nPos] = nFormat;
  } else {
    for (let nPos = 0; nPos < nSize; nPos++) {
      //  if CONTINUE bit is set, keep previous name
      //TODO: keep number format instead!
      if (!(aResult[nPos]!.Flags & MemberResultFlags.CONTINUE)) aName = aResult[nPos]!.Name;

      let nFormat = 'General';
      for (let i = 0; i < aDataFormats.length; i++) {
        if (aName === aDataNames[i]) { //TODO: search more efficiently?
          nFormat = aDataFormats[i]!;
          break;
        }
      }
      pNumFmt[nPos] = nFormat;
    }
  }

  return { rFormats: pNumFmt, rCount: nSize };
}

function lcl_GetFirstNumberFormat(xDims: ScDPDimension[]): string {
  for (const xDimProp of xDims) {
    const eDimOrient = (xDimProp.getPropertyValue(SC_UNO_DP_ORIENTATION) as number | undefined) ?? DataPilotFieldOrientation.HIDDEN;
    if (eDimOrient === DataPilotFieldOrientation.DATA) {
      return xDimProp.getPropertyValue(SC_UNO_DP_NUMBERFO) as string; // use format from first found data dimension
    }
  }

  return 'General'; // none found
}

function lcl_MemberEmpty(rSeq: MemberResult[]): boolean {
  //  used to skip levels that have no members

  return !rSeq.some((rMem) => rMem.Flags & MemberResultFlags.HASMEMBER);
}

/** Get visible page dimension members as results, except that, if all members are visible, then
    this function returns empty result. */
function getVisiblePageMembersAsResults(xLevel: ScDPLevel | null): MemberResult[] {
  if (!xLevel) return [];

  const xNA = xLevel.getMembers();
  if (!xNA) return [];

  const aRes: MemberResult[] = [];
  const aNames = xNA.getElementNames();
  for (const rName of aNames) {
    const xMemPS = xNA.getByName(rName);
    if (!xMemPS) continue;

    let aCaption = (xMemPS.getPropertyValue(SC_UNO_DP_LAYOUTNAME) as string | undefined) ?? '';
    if (!aCaption) aCaption = rName;

    const bVisible = xMemPS.getPropertyValue(SC_UNO_DP_ISVISIBLE) === true;

    if (bVisible) {
      /* TODO: any numeric value to obtain? */
      aRes.push({ Name: rName, Caption: aCaption, Flags: 0, Value: NaN });
    }
  }

  if (aNames.length === aRes.length)
    // All members are visible.  Return empty result.
    return [];

  return aRes;
}

const longProp = (x: { getPropertyValue(n: string): unknown }, n: string): number => (x.getPropertyValue(n) as number | undefined) ?? 0;
const boolProp = (x: { getPropertyValue(n: string): unknown }, n: string): boolean => x.getPropertyValue(n) === true;

export class ScDPOutput {
  private readonly mpDocument: ScDocument;
  private readonly mxSource: ScDPSource;
  private maStartPos: ScAddress;
  private readonly mpColFields: ScDPOutLevelData[] = [];
  private readonly mpRowFields: ScDPOutLevelData[] = [];
  private readonly mpPageFields: ScDPOutLevelData[] = [];
  private maData: DataResult[][] = [];
  private maDataDescription = '';

  // Number format related parameters
  private mpColNumberFormat: string[] | null = null;
  private mpRowNumberFormat: string[] | null = null;
  private readonly maRowCompactFlags: boolean[] = [];
  private mnColFormatCount = 0;
  private mnRowFormatCount = 0;
  private mnSingleNumberFormat = 'General';
  private mnRowDims = 0; // Including empty ones.

  // Output geometry related parameters
  private mnColCount = 0;
  private mnRowCount = 0;
  private mnHeaderSize = 0;
  private mnTabStartCol: SCCOL = 0;
  private mnTabStartRow: SCROW = 0;
  private mnMemberStartCol: SCCOL = 0;
  private mnMemberStartRow: SCROW = 0;
  private mnDataStartCol: SCCOL = 0;
  private mnDataStartRow: SCROW = 0;
  private mnTabEndCol: SCCOL = 0;
  private mnTabEndRow: SCROW = 0;
  private readonly mbDoFilter: boolean;
  private mbResultsError = false;
  private mbSizesValid = false;
  private mbSizeOverflow = false;
  private mbHeaderLayout = false; // true : grid, false : standard
  private mbHasCompactRowField = false; // true: at least one of the row fields has compact layout.
  private readonly mbExpandCollapse: boolean; // true: show expand/collapse buttons
  private readonly mbHideHeader: boolean;

  constructor(pDocument: ScDocument, xSource: ScDPSource, rPosition: ScAddress, bFilter: boolean, bExpandCollapse: boolean, bHideHeader: boolean) {
    this.mpDocument = pDocument;
    this.mxSource = xSource;
    this.maStartPos = rPosition.clone();
    this.mbDoFilter = bFilter;
    this.mbExpandCollapse = bExpandCollapse;
    this.mbHideHeader = bHideHeader;

    const xResult = this.mxSource;
    if (this.mxSource && xResult) {
      const xDimsObj = this.mxSource.getDimensions();
      const xDims: ScDPDimension[] = [];
      for (let i = 0; i < xDimsObj.getCount(); i++) xDims.push(xDimsObj.getByIndex(i)!);
      const nDimCount = xDims.length;
      for (let nDim = 0; nDim < nDimCount; nDim++) {
        const xDim = xDims[nDim]!;
        const xDimProp = xDim;
        const xDimSupp = xDim;
        const eDimOrient = (xDimProp.getPropertyValue(SC_UNO_DP_ORIENTATION) as number | undefined) ?? DataPilotFieldOrientation.HIDDEN;
        const nDimPos = longProp(xDimProp, SC_UNO_DP_POSITION);
        const bIsDataLayout = boolProp(xDimProp, SC_UNO_DP_ISDATALAYOUT);
        const bHasHiddenMember = boolProp(xDimProp, SC_UNO_DP_HAS_HIDDEN_MEMBER);
        const nNumFmt = (xDimProp.getPropertyValue(SC_UNO_DP_NUMBERFO) as string | undefined) ?? 'General';

        if (eDimOrient !== DataPilotFieldOrientation.HIDDEN) {
          const xHiers = xDimSupp.getHierarchies();
          let nHierarchy = longProp(xDimProp, SC_UNO_DP_USEDHIERARCHY);
          if (nHierarchy >= xHiers.getElementNames().length) nHierarchy = 0;
          const xHierSupp = xHiers.getByIndex(nHierarchy);
          if (xHierSupp) {
            const xLevels = xHierSupp.getLevels();
            const nLevCount = xLevels.getCount();
            for (let nLev = 0; nLev < nLevCount; nLev++) {
              const xLevel = xLevels.getByIndex(nLev);
              const xLevNam = xLevel;
              const xLevRes = xLevel;
              if (xLevNam && xLevRes) {
                const aName = xLevNam.getName();
                const xPropSet = xLevel;
                // Caption equals the field name by default.
                // #i108948# use ScUnoHelpFunctions::GetStringProperty, because
                // LayoutName is new and may not be present in external implementation
                const aCaption = (xPropSet.getPropertyValue(SC_UNO_DP_LAYOUTNAME) as string | undefined) ?? aName;

                switch (eDimOrient) {
                  case DataPilotFieldOrientation.COLUMN: {
                    const aResult = xLevRes.getResults();
                    if (!lcl_MemberEmpty(aResult)) {
                      this.mpColFields.push(new ScDPOutLevelData(nDim, nHierarchy, nLev, nDimPos, nNumFmt, aResult, aName, aCaption, bHasHiddenMember, bIsDataLayout, false));
                    }
                    break;
                  }
                  case DataPilotFieldOrientation.ROW: {
                    const aResult = xLevRes.getResults();
                    ++this.mnRowDims;
                    // We want only to remove the DATA column if it is empty
                    // and not any other empty columns (to still show the
                    // header columns)
                    const bSkip = lcl_MemberEmpty(aResult) && bIsDataLayout;
                    if (!bSkip) {
                      let bFieldCompact = false;
                      const aLayoutInfo = xPropSet.getPropertyValue(SC_UNO_DP_LAYOUT) as DataPilotFieldLayoutInfo | undefined;
                      if (aLayoutInfo) bFieldCompact = aLayoutInfo.LayoutMode === DataPilotFieldLayoutMode.COMPACT_LAYOUT;
                      this.mpRowFields.push(new ScDPOutLevelData(nDim, nHierarchy, nLev, nDimPos, nNumFmt, aResult, aName, aCaption, bHasHiddenMember, bIsDataLayout, false));
                      this.maRowCompactFlags.push(bFieldCompact);
                      this.mbHasCompactRowField ||= bFieldCompact;
                    }
                    break;
                  }
                  case DataPilotFieldOrientation.PAGE: {
                    const aResult = getVisiblePageMembersAsResults(xLevel);
                    // no check on results for page fields
                    this.mpPageFields.push(new ScDPOutLevelData(nDim, nHierarchy, nLev, nDimPos, nNumFmt, aResult, aName, aCaption, bHasHiddenMember, false, true));
                    break;
                  }
                  default:
                    // added to avoid warnings
                    break;
                }

                // get number formats from data dimensions
                if (bIsDataLayout) {
                  if (eDimOrient === DataPilotFieldOrientation.COLUMN && !this.mpColNumberFormat) {
                    const r = lcl_FillNumberFormats(xLevRes, xDims);
                    if (r) { this.mpColNumberFormat = r.rFormats; this.mnColFormatCount = r.rCount; }
                  } else if (eDimOrient === DataPilotFieldOrientation.ROW && !this.mpRowNumberFormat) {
                    const r = lcl_FillNumberFormats(xLevRes, xDims);
                    if (r) { this.mpRowNumberFormat = r.rFormats; this.mnRowFormatCount = r.rCount; }
                  }
                }
              }
            }
          }
        } else if (bIsDataLayout) {
          // data layout dimension is hidden (allowed if there is only one data dimension)
          // -> use the number format from the first data dimension for all results

          this.mnSingleNumberFormat = lcl_GetFirstNumberFormat(xDims);
        }
      }
      this.mpColFields.sort(ScDPOutLevelDataComparator);
      this.mpRowFields.sort(ScDPOutLevelDataComparator);
      this.mpPageFields.sort(ScDPOutLevelDataComparator);

      //  get data results:

      try {
        this.maData = xResult.getResults();
      } catch {
        this.mbResultsError = true;
      }
    }

    // get "DataDescription" property (may be missing in external sources)

    const xSrcProp = this.mxSource;
    if (!xSrcProp) return;

    try {
      const aAny = xSrcProp.getPropertyValue(SC_UNO_DP_DATADESC);
      this.maDataDescription = typeof aAny === 'string' ? aAny : '';
    } catch {
      // ignore
    }
  }

  SetPosition(rPosition: ScAddress): void {
    this.maStartPos = rPosition.clone();
    this.mbSizesValid = this.mbSizeOverflow = false;
  }

  private DataCell(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rData: DataResult): void {
    const nFlags = rData.Flags;
    if (nFlags & DataResultFlags.ERROR) {
      this.mpDocument.SetError(nCol, nRow, nTab, FormulaError.NoValue);
    } else if (nFlags & DataResultFlags.HASDATA) {
      this.mpDocument.SetValue(nCol, nRow, nTab, rData.Value);

      //  use number formats from source

      let nFormat = 'General';
      let bApplyFormat = false;

      if (this.mpColNumberFormat) {
        if (nCol >= this.mnDataStartCol) {
          const nIndex = nCol - this.mnDataStartCol;
          if (nIndex < this.mnColFormatCount) {
            nFormat = this.mpColNumberFormat[nIndex]!;
            bApplyFormat = true;
          }
        }
      } else if (this.mpRowNumberFormat) {
        if (nRow >= this.mnDataStartRow) {
          const nIndex = nRow - this.mnDataStartRow;
          if (nIndex < this.mnRowFormatCount) {
            nFormat = this.mpRowNumberFormat[nIndex]!;
            bApplyFormat = true;
          }
        }
      } else if (this.mnSingleNumberFormat !== 'General') {
        nFormat = this.mnSingleNumberFormat; // single format is used everywhere
        bApplyFormat = true;
      }

      if (bApplyFormat) this.mpDocument.ApplyAttr(nCol, nRow, nTab, { ATTR_VALUE_FORMAT: nFormat });
    }
    //  SubTotal formatting is controlled by headers
  }

  private HeaderCell(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rData: MemberResult, bColHeader: boolean, nLevel: number): void {
    const nFlags = rData.Flags;

    if (nFlags & MemberResultFlags.HASMEMBER) {
      const bNumeric = (nFlags & MemberResultFlags.NUMERIC) !== 0;
      if (bNumeric && Number.isFinite(rData.Value)) {
        this.mpDocument.SetValue(nCol, nRow, nTab, rData.Value);
      } else {
        const aParam = new ScSetStringParam();
        if (bNumeric) aParam.setNumericInput();
        else aParam.setTextInput();

        this.mpDocument.SetString(nCol, nRow, nTab, rData.Caption, aParam);
      }
    }

    if (!(nFlags & MemberResultFlags.SUBTOTAL)) return;

    const outputimp = new ScDPOutputImpl(this.mpDocument, nTab, this.mnTabStartCol, this.mnTabStartRow, this.mnDataStartCol, this.mnDataStartRow, this.mnTabEndCol, this.mnTabEndRow);
    //TODO: limit frames to horizontal or vertical?
    if (bColHeader) {
      outputimp.OutputBlockFrame(nCol, this.mnMemberStartRow + nLevel, nCol, this.mnDataStartRow - 1);

      lcl_SetStyleById(this.mpDocument, nTab, nCol, this.mnMemberStartRow + nLevel, nCol, this.mnDataStartRow - 1, STR_PIVOT_STYLENAME_TITLE);
      lcl_SetStyleById(this.mpDocument, nTab, nCol, this.mnDataStartRow, nCol, this.mnTabEndRow, STR_PIVOT_STYLENAME_RESULT);
    } else {
      outputimp.OutputBlockFrame(this.mnMemberStartCol + nLevel, nRow, this.mnDataStartCol - 1, nRow);
      lcl_SetStyleById(this.mpDocument, nTab, this.mnMemberStartCol + nLevel, nRow, this.mnDataStartCol - 1, nRow, STR_PIVOT_STYLENAME_TITLE);
      lcl_SetStyleById(this.mpDocument, nTab, this.mnDataStartCol, nRow, this.mnTabEndCol, nRow, STR_PIVOT_STYLENAME_RESULT);
    }
  }

  private MultiFieldCell(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, bRowField: boolean): void {
    this.mpDocument.SetString(nCol, nRow, nTab, bRowField ? STR_PIVOT_ROW_LABELS : STR_PIVOT_COL_LABELS);

    let nMergeFlag = ScMF.Button;
    for (const rData of this.mpRowFields) {
      if (rData.mbHasHiddenMember) {
        nMergeFlag |= ScMF.HiddenMember;
        break;
      }
    }

    nMergeFlag |= ScMF.ButtonPopup2;
    this.mpDocument.ApplyFlagsTab(nCol, nRow, nCol, nRow, nTab, nMergeFlag);
    lcl_SetStyleById(this.mpDocument, nTab, nCol, nRow, nCol, nRow, STR_PIVOT_STYLENAME_FIELDNAME);
  }

  private FieldCell(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rData: ScDPOutLevelData, bInTable: boolean): void {
    // Avoid unwanted automatic format detection.
    const aParam = new ScSetStringParam();
    aParam.mbDetectNumberFormat = false;
    aParam.meSetTextNumFormat = TextFormatPolicy.Always;
    aParam.mbHandleApostrophe = false;
    this.mpDocument.SetString(nCol, nRow, nTab, rData.maCaption, aParam);

    if (bInTable) lcl_SetFrame(this.mpDocument, nTab, nCol, nRow, nCol, nRow, 20);

    // For field button drawing
    let nMergeFlag = ScMF.NONE;
    if (rData.mbHasHiddenMember) nMergeFlag |= ScMF.HiddenMember;

    if (rData.mbPageDim) {
      nMergeFlag |= ScMF.ButtonPopup;
      this.mpDocument.ApplyFlagsTab(nCol, nRow, nCol, nRow, nTab, ScMF.Button);
      this.mpDocument.ApplyFlagsTab(nCol + 1, nRow, nCol + 1, nRow, nTab, nMergeFlag);
    } else {
      nMergeFlag |= ScMF.Button;
      if (!rData.mbDataLayout) nMergeFlag |= ScMF.ButtonPopup;
      this.mpDocument.ApplyFlagsTab(nCol, nRow, nCol, nRow, nTab, nMergeFlag);
    }

    lcl_SetStyleById(this.mpDocument, nTab, nCol, nRow, nCol, nRow, STR_PIVOT_STYLENAME_FIELDNAME);
  }

  private GetColumnsForRowFields(): SCCOL {
    if (!this.mbHasCompactRowField) return this.mpRowFields.length;

    let nNum = 0;
    for (const bCompact of this.maRowCompactFlags) if (!bCompact) ++nNum;

    if (this.maRowCompactFlags[this.maRowCompactFlags.length - 1]) ++nNum;

    return nNum;
  }

  private CalcSizes(): void {
    if (this.mbSizesValid) return;

    //  get column size of data from first row
    //TODO: allow different sizes (and clear following areas) ???

    this.mnRowCount = this.maData.length;
    this.mnColCount = this.mnRowCount ? this.maData[0]!.length : 0;

    this.mnHeaderSize = 1;
    if (this.mbHideHeader) this.mnHeaderSize = 0;
    else if (this.GetHeaderLayout() && !this.mpColFields.length)
      // Insert an extra header row only when there is no column field.
      this.mnHeaderSize = 2;

    //  calculate output positions and sizes

    let nPageSize = 0; // use page fields!
    if (this.mbDoFilter || this.mpPageFields.length) {
      nPageSize += this.mpPageFields.length + 1; // plus one empty row
      if (this.mbDoFilter) ++nPageSize; //  filter button above the page fields
    }

    if (this.maStartPos.Col() + this.mpRowFields.length + this.mnColCount - 1 > this.mpDocument.MaxCol() ||
        this.maStartPos.Row() + nPageSize + this.mnHeaderSize + this.mpColFields.length + this.mnRowCount > this.mpDocument.MaxRow()) {
      this.mbSizeOverflow = true;
    }

    this.mnTabStartCol = this.maStartPos.Col();
    this.mnTabStartRow = this.maStartPos.Row() + nPageSize; // below page fields
    this.mnMemberStartCol = this.mnTabStartCol;
    this.mnMemberStartRow = this.mnTabStartRow + this.mnHeaderSize;
    this.mnDataStartCol = this.mnMemberStartCol + this.GetColumnsForRowFields();
    this.mnDataStartRow = this.mnMemberStartRow + this.mpColFields.length;
    if (this.mnColCount > 0) this.mnTabEndCol = this.mnDataStartCol + this.mnColCount - 1;
    else this.mnTabEndCol = this.mnDataStartCol; // single column will remain empty
    // if page fields are involved, include the page selection cells
    if (this.mpPageFields.length && this.mnTabEndCol < this.mnTabStartCol + 1) this.mnTabEndCol = this.mnTabStartCol + 1;
    if (this.mnRowCount > 0) this.mnTabEndRow = this.mnDataStartRow + this.mnRowCount - 1;
    else this.mnTabEndRow = this.mnDataStartRow; // single row will remain empty
    this.mbSizesValid = true;
  }

  /** Query which sub-area of the table the cell is in. See css.sheet.DataPilotTablePositionType for
      the interpretation of the return value. */
  GetPositionType(rPos: ScAddress): number {
    const nCol = rPos.Col();
    const nRow = rPos.Row();
    const nTab = rPos.Tab();

    if (nTab !== this.maStartPos.Tab()) return DataPilotTablePositionType.NOT_IN_TABLE;

    this.CalcSizes();

    // Make sure the cursor is within the table.
    if (nCol < this.mnTabStartCol || nRow < this.mnTabStartRow || nCol > this.mnTabEndCol || nRow > this.mnTabEndRow) return DataPilotTablePositionType.NOT_IN_TABLE;

    // test for result data area.
    if (nCol >= this.mnDataStartCol && nCol <= this.mnTabEndCol && nRow >= this.mnDataStartRow && nRow <= this.mnTabEndRow) return DataPilotTablePositionType.RESULT;

    const bInColHeader = nRow >= this.mnTabStartRow && nRow < this.mnDataStartRow;
    const bInRowHeader = nCol >= this.mnTabStartCol && nCol < this.mnDataStartCol;

    if (bInColHeader && bInRowHeader)
      // probably in that ugly little box at the upper-left corner of the table.
      return DataPilotTablePositionType.OTHER;

    if (bInColHeader) {
      if (nRow === this.mnTabStartRow)
        // first row in the column header area is always used for column
        // field buttons.
        return DataPilotTablePositionType.OTHER;

      return DataPilotTablePositionType.COLUMN_HEADER;
    }

    if (bInRowHeader) return DataPilotTablePositionType.ROW_HEADER;

    return DataPilotTablePositionType.OTHER;
  }

  private outputPageFields(nTab: SCTAB): void {
    for (let nField = 0; nField < this.mpPageFields.length; ++nField) {
      const nHeaderCol = this.maStartPos.Col();
      const nHeaderRow = this.maStartPos.Row() + nField + (this.mbDoFilter ? 1 : 0);
      // draw without frame for consistency with filter button:
      this.FieldCell(nHeaderCol, nHeaderRow, nTab, this.mpPageFields[nField]!, false);
      const nFieldCol = nHeaderCol + 1;

      let aPageValue = SCSTR_ALL;
      const rRes = this.mpPageFields[nField]!.maResult;
      const n = rRes.length;
      if (n === 1) {
        if (!rRes[0]!.Caption) aPageValue = STR_EMPTYDATA;
        else aPageValue = rRes[0]!.Caption;
      } else if (n > 1) {
        aPageValue = SCSTR_MULTIPLE;
      }

      const aParam = new ScSetStringParam();
      aParam.setTextInput();
      this.mpDocument.SetString(nFieldCol, nHeaderRow, nTab, aPageValue, aParam);

      lcl_SetFrame(this.mpDocument, nTab, nFieldCol, nHeaderRow, nFieldCol, nHeaderRow, 20);
    }
  }

  private outputColumnHeaders(nTab: SCTAB, rOutputImpl: ScDPOutputImpl): void {
    const nNumColFields = this.mpColFields.length;

    for (let nField = 0; nField < nNumColFields; nField++) {
      const nHeaderCol = this.mnDataStartCol + nField; //TODO: check for overflow

      if (this.mnMemberStartRow > this.mnTabStartRow) {
        if (!this.mbHasCompactRowField || nNumColFields === 1) this.FieldCell(nHeaderCol, this.mnTabStartRow, nTab, this.mpColFields[nField]!, true);
        else if (!nField) this.MultiFieldCell(nHeaderCol, this.mnTabStartRow, nTab, false /* bRowField */);
      }

      const nRowPos = this.mnMemberStartRow + nField; //TODO: check for overflow
      const rMemberSequence = this.mpColFields[nField]!.maResult;
      const pMemberArray = rMemberSequence;
      const nThisColCount = rMemberSequence.length;
      for (let nColumn = 0; nColumn < nThisColCount; nColumn++) {
        const rMember = rMemberSequence[nColumn]!;
        const nColPos = this.mnDataStartCol + nColumn; //TODO: check for overflow
        this.HeaderCell(nColPos, nRowPos, nTab, rMember, true, nField);
        if ((rMember.Flags & MemberResultFlags.HASMEMBER) && !(rMember.Flags & MemberResultFlags.SUBTOTAL)) {
          let nEnd = nColumn;
          while (nEnd + 1 < nThisColCount && (pMemberArray[nEnd + 1]!.Flags & MemberResultFlags.CONTINUE)) ++nEnd;
          const nEndColPos = this.mnDataStartCol + nEnd; //TODO: check for overflow
          if (nField + 1 < this.mpColFields.length) {
            if (nField + 2 === this.mpColFields.length) {
              rOutputImpl.AddCol(nColPos);
              if (nColPos + 1 === nEndColPos) rOutputImpl.OutputBlockFrame(nColPos, nRowPos, nEndColPos, nRowPos + 1, true);
            } else rOutputImpl.OutputBlockFrame(nColPos, nRowPos, nEndColPos, nRowPos);

            lcl_SetStyleById(this.mpDocument, nTab, nColPos, nRowPos, nEndColPos, this.mnDataStartRow - 1, STR_PIVOT_STYLENAME_CATEGORY);
          } else {
            lcl_SetStyleById(this.mpDocument, nTab, nColPos, nRowPos, nColPos, this.mnDataStartRow - 1, STR_PIVOT_STYLENAME_CATEGORY);
          }
        } else if (rMember.Flags & MemberResultFlags.SUBTOTAL) {
          rOutputImpl.AddCol(nColPos);
        }

        // Apply the same number format as in data source.
        this.mpDocument.ApplyAttr(nColPos, nRowPos, nTab, { ATTR_VALUE_FORMAT: this.mpColFields[nField]!.mnSrcNumFmt });
      }
      if (nField === 0 && this.mpColFields.length === 1 && this.mnMemberStartRow > this.mnTabStartRow)
        rOutputImpl.OutputBlockFrame(this.mnDataStartCol, this.mnTabStartRow, this.mnTabEndCol, nRowPos - 1);
    }
  }

  private outputRowHeader(nTab: SCTAB, rOutputImpl: ScDPOutputImpl): void {
    const vbSetBorder = new Array<boolean>(Math.max(0, this.mnTabEndRow - this.mnDataStartRow + 1)).fill(false);
    let nFieldColOffset = 0;
    let nFieldIndentLevel = 0; // To calculate indent level for fields packed in a column.
    const nNumRowFields = this.mpRowFields.length;
    for (let nField = 0; nField < nNumRowFields; nField++) {
      const bCompactField = this.maRowCompactFlags[nField]!;
      const nHdrCol = this.mnTabStartCol + nField; //TODO: check for overflow
      const nHdrRow = this.mnDataStartRow - 1;
      if (!this.mbHasCompactRowField || nNumRowFields === 1) this.FieldCell(nHdrCol, nHdrRow, nTab, this.mpRowFields[nField]!, true);
      else if (!nField) this.MultiFieldCell(nHdrCol, nHdrRow, nTab, true /* bRowField */);

      const nColPos = this.mnMemberStartCol + nFieldColOffset; //TODO: check for overflow
      const rMemberSequence = this.mpRowFields[nField]!.maResult;
      const pMemberArray = rMemberSequence;
      const nThisRowCount = rMemberSequence.length;
      for (let nRow = 0; nRow < nThisRowCount; nRow++) {
        const rMember = rMemberSequence[nRow]!;
        const rData = rMember;
        const bHasMember = (rData.Flags & MemberResultFlags.HASMEMBER) !== 0;
        const bSubtotal = (rData.Flags & MemberResultFlags.SUBTOTAL) !== 0;
        const nRowPos = this.mnDataStartRow + nRow; //TODO: check for overflow
        this.HeaderCell(nColPos, nRowPos, nTab, rData, false, nFieldColOffset);
        if (bHasMember && !bSubtotal) {
          if (nField + 1 < this.mpRowFields.length) {
            let nEnd = nRow;
            while (nEnd + 1 < nThisRowCount && (pMemberArray[nEnd + 1]!.Flags & MemberResultFlags.CONTINUE)) ++nEnd;
            const nEndRowPos = this.mnDataStartRow + nEnd; //TODO: check for overflow
            rOutputImpl.AddRow(nRowPos);
            if (!vbSetBorder[nRow]) {
              rOutputImpl.OutputBlockFrame(nColPos, nRowPos, this.mnTabEndCol, nEndRowPos);
              vbSetBorder[nRow] = true;
            }
            rOutputImpl.OutputBlockFrame(nColPos, nRowPos, nColPos, nEndRowPos);

            if (nField === this.mpRowFields.length - 2) rOutputImpl.OutputBlockFrame(nColPos + 1, nRowPos, nColPos + 1, nEndRowPos);

            lcl_SetStyleById(this.mpDocument, nTab, nColPos, nRowPos, this.mnDataStartCol - 1, nEndRowPos, STR_PIVOT_STYLENAME_CATEGORY);
          } else {
            lcl_SetStyleById(this.mpDocument, nTab, nColPos, nRowPos, this.mnDataStartCol - 1, nRowPos, STR_PIVOT_STYLENAME_CATEGORY);
          }

          // Set flags for collapse/expand buttons and indent field header text
          {
            const bLast = this.mnRowDims === nField + 1;
            const nMinIndentLevel = this.mbExpandCollapse ? 1 : 0;
            const nIndent = 13 * (bLast ? nFieldIndentLevel : nMinIndentLevel + nFieldIndentLevel) * 15; // px -> twip
            const bHasContinue = !bLast && nRow + 1 < nThisRowCount && (pMemberArray[nRow + 1]!.Flags & MemberResultFlags.CONTINUE) !== 0;
            if (nIndent) this.mpDocument.ApplyAttr(nColPos, nRowPos, nTab, { ATTR_INDENT: nIndent });
            if (this.mbExpandCollapse && !bLast) {
              this.mpDocument.ApplyFlagsTab(nColPos, nRowPos, nColPos, nRowPos, nTab, bHasContinue ? ScMF.DpCollapse : ScMF.DpExpand);
            }
          }
        } else if (bSubtotal) {
          rOutputImpl.AddRow(nRowPos);
        }

        // Apply the same number format as in data source.
        this.mpDocument.ApplyAttr(nColPos, nRowPos, nTab, { ATTR_VALUE_FORMAT: this.mpRowFields[nField]!.mnSrcNumFmt });
      }

      if (!bCompactField) {
        // Next field should be placed in next column only if current field has a non-compact layout.
        ++nFieldColOffset;
        nFieldIndentLevel = 0; // Reset indent level.
      } else {
        ++nFieldIndentLevel;
      }
    }
  }

  private outputDataResults(nTab: SCTAB): void {
    for (let nRow = 0; nRow < this.mnRowCount; nRow++) {
      const nRowPos = this.mnDataStartRow + nRow; //TODO: check for overflow
      const pColAry = this.maData[nRow]!;
      const nThisColCount = pColAry.length;
      for (let nCol = 0; nCol < nThisColCount; nCol++) {
        const nColPos = this.mnDataStartCol + nCol; //TODO: check for overflow
        this.DataCell(nColPos, nRowPos, nTab, pColAry[nCol]!);
      }
    }
  }

  Output(): void { //! Refresh?
    const nTab = this.maStartPos.Tab();

    //  calculate output positions and sizes
    this.CalcSizes();

    if (this.mbSizeOverflow || this.mbResultsError) // does output area exceed sheet limits?
      return; // nothing

    const bColumnFieldIsDataOnly = this.mnColCount === 1 && this.mnRowCount > 0 && !this.mpColFields.length;

    //  clear whole (new) output area
    // when modifying table, clear old area !
    //TODO: include InsertDeleteFlags::OBJECTS ???
    this.mpDocument.DeleteAreaTab(this.maStartPos.Col(), this.maStartPos.Row(), this.mnTabEndCol, this.mnTabEndRow, nTab, 0xffff /* InsertDeleteFlags::ALL */);

    if (this.mbDoFilter) lcl_DoFilterButton(this.mpDocument, this.maStartPos.Col(), this.maStartPos.Row(), nTab);

    this.outputPageFields(nTab);

    //  data description
    //  (may get overwritten by first row field)

    if (!this.maDataDescription) {
      //TODO: use default string ("result") ?
    }
    this.mpDocument.SetString(this.mnTabStartCol, this.mnTabStartRow, nTab, this.maDataDescription);

    //  set STR_PIVOT_STYLENAME_INNER for whole data area (subtotals are overwritten)

    if (this.mnDataStartRow > this.mnTabStartRow) lcl_SetStyleById(this.mpDocument, nTab, this.mnTabStartCol, this.mnTabStartRow, this.mnTabEndCol, this.mnDataStartRow - 1, STR_PIVOT_STYLENAME_TOP);
    lcl_SetStyleById(this.mpDocument, nTab, this.mnDataStartCol, this.mnDataStartRow, this.mnTabEndCol, this.mnTabEndRow, STR_PIVOT_STYLENAME_INNER);

    const aOutputImpl = new ScDPOutputImpl(this.mpDocument, nTab, this.mnTabStartCol, this.mnTabStartRow, this.mnDataStartCol, this.mnDataStartRow, this.mnTabEndCol, this.mnTabEndRow);

    this.outputColumnHeaders(nTab, aOutputImpl);

    this.outputRowHeader(nTab, aOutputImpl);

    if (bColumnFieldIsDataOnly) {
      // the table contains exactly one data field and no column fields.
      // Display data description at top right corner.
      const aParam = new ScSetStringParam();
      aParam.setTextInput();
      const nCol = this.mnDataStartCol;
      const nRow = this.mnDataStartRow - 1;
      this.mpDocument.SetString(nCol, nRow, nTab, this.maDataDescription, aParam);
    }

    this.outputDataResults(nTab);

    aOutputImpl.OutputDataArea();
  }

  GetOutputRange(nRegionType: number = DataPilotOutputRangeType.WHOLE): ScRange {
    this.CalcSizes();

    const nTab = this.maStartPos.Tab();

    switch (nRegionType) {
      case DataPilotOutputRangeType.RESULT:
        return new ScRange(this.mnDataStartCol, this.mnDataStartRow, nTab, this.mnTabEndCol, this.mnTabEndRow, nTab);
      case DataPilotOutputRangeType.TABLE:
        return new ScRange(this.maStartPos.Col(), this.mnTabStartRow, nTab, this.mnTabEndCol, this.mnTabEndRow, nTab);
      default:
        break;
    }
    return new ScRange(this.maStartPos.Col(), this.maStartPos.Row(), nTab, this.mnTabEndCol, this.mnTabEndRow, nTab);
  }

  HasError(): boolean { // range overflow or exception from source
    this.CalcSizes();

    return this.mbSizeOverflow || this.mbResultsError;
  }

  GetHeaderRows(): number { return this.mpPageFields.length + (this.mbDoFilter ? 1 : 0); }

  GetMemberResultNames(rNames: Set<string>, nDimension: number): void {
    //  Return the list of all member names in a dimension's MemberResults.
    //  Only the dimension has to be compared because this is only used with table data,
    //  where each dimension occurs only once.

    const lFindDimension = (rField: ScDPOutLevelData): boolean => rField.mnDim === nDimension;

    // look in column fields
    const colit = this.mpColFields.find(lFindDimension);
    if (colit) {
      // collect the member names
      insertNames(rNames, colit.maResult);
      return;
    }

    // look in row fields
    const rowit = this.mpRowFields.find(lFindDimension);
    if (rowit) {
      // collect the member names
      insertNames(rNames, rowit.maResult);
    }
  }

  SetHeaderLayout(bUseGrid: boolean): void {
    this.mbHeaderLayout = bUseGrid;
    this.mbSizesValid = false;
  }

  GetHeaderLayout(): boolean { return this.mbHeaderLayout; }

  private GetRowFieldRange(nCol: SCCOL): { nRowFieldStart: number; nRowFieldEnd: number } {
    if (!this.mbHasCompactRowField) return { nRowFieldStart: nCol, nRowFieldEnd: nCol + 1 };

    if (nCol >= this.maRowCompactFlags.length) return { nRowFieldStart: 0, nRowFieldEnd: 0 };

    let nRowFieldStart = -1;
    let nRowFieldEnd = -1;

    let nCurCol = 0;
    let nField = 0;

    for (const bCompact of this.maRowCompactFlags) {
      if (nCurCol === nCol && nRowFieldStart === -1) nRowFieldStart = nField;

      if (!bCompact) ++nCurCol;

      ++nField;

      if (nCurCol === nCol + 1 && nRowFieldStart !== -1 && nRowFieldEnd === -1) {
        nRowFieldEnd = nField;
        break;
      }
    }

    if (nRowFieldStart !== -1 && nRowFieldEnd === -1 && nCurCol === nCol) nRowFieldEnd = this.maRowCompactFlags.length;

    if (nRowFieldStart === -1 || nRowFieldEnd === -1) {
      nRowFieldStart = nRowFieldEnd = 0;
    }
    return { nRowFieldStart, nRowFieldEnd };
  }

  private GetRowFieldCompact(nColQuery: SCCOL, nRowQuery: SCROW): number {
    if (!this.mbHasCompactRowField) return nColQuery - this.mnTabStartCol;

    const nCol = nColQuery - this.mnTabStartCol;
    const { nRowFieldStart: nStartField, nRowFieldEnd: nEndField } = this.GetRowFieldRange(nCol);

    for (let nField = nEndField - 1; nField >= nStartField; --nField) {
      const rSequence = this.mpRowFields[nField]!.maResult;
      const nThisRowCount = rSequence.length;
      const nRow = nRowQuery - this.mnDataStartRow;
      if (nRow >= 0 && nRow < nThisRowCount) {
        const rData = rSequence[nRow]!;
        if ((rData.Flags & MemberResultFlags.HASMEMBER) && !(rData.Flags & MemberResultFlags.SUBTOTAL)) return nField;
      }
    }

    return -1;
  }

  GetPositionData(rPos: ScAddress, rPosData: DataPilotTablePositionData): void {
    const nCol = rPos.Col();
    const nRow = rPos.Row();
    const nTab = rPos.Tab();
    if (nTab !== this.maStartPos.Tab()) return; // wrong sheet

    //  calculate output positions and sizes
    this.CalcSizes();

    rPosData.PositionType = this.GetPositionType(rPos);
    switch (rPosData.PositionType) {
      case DataPilotTablePositionType.RESULT: {
        const aFilters: DataPilotFieldFilter[] = [];
        this.GetDataResultPositionData(aFilters, rPos);

        const aResData: DataPilotTableResultData = { FieldFilters: aFilters, DataFieldIndex: 0, Result: { Flags: 0, Value: 0 } };
        const xPropSet = this.mxSource;
        if (xPropSet) {
          const nDataFieldCount = longProp(xPropSet, SC_UNO_DP_DATAFIELDCOUNT);
          if (nDataFieldCount > 0) aResData.DataFieldIndex = (nRow - this.mnDataStartRow) % nDataFieldCount;
        }

        // Copy appropriate DataResult object from the cached sheet::DataResult table.
        if (this.maData.length > nRow - this.mnDataStartRow && this.maData[nRow - this.mnDataStartRow]!.length > nCol - this.mnDataStartCol)
          aResData.Result = this.maData[nRow - this.mnDataStartRow]![nCol - this.mnDataStartCol]!;

        rPosData.PositionData = aResData;
        return;
      }
      case DataPilotTablePositionType.COLUMN_HEADER: {
        const nField = nRow - this.mnTabStartRow - 1; // 1st line is used for the buttons
        if (nField < 0) break;

        if (this.mpColFields.length < nField + 1) break;
        const rSequence = this.mpColFields[nField]!.maResult;
        if (!rSequence.length) break;
        const pArray = rSequence;

        let nItem = nCol - this.mnDataStartCol;
        //  get origin of "continue" fields
        while (nItem > 0 && (pArray[nItem]!.Flags & MemberResultFlags.CONTINUE)) --nItem;

        if (nItem < 0) break;

        const aHeaderData: DataPilotTableHeaderData = {
          MemberName: pArray[nItem]!.Name,
          Flags: pArray[nItem]!.Flags,
          Dimension: this.mpColFields[nField]!.mnDim,
          Hierarchy: this.mpColFields[nField]!.mnHier,
          Level: this.mpColFields[nField]!.mnLevel,
        };

        rPosData.PositionData = aHeaderData;
        return;
      }
      case DataPilotTablePositionType.ROW_HEADER: {
        const nField = this.GetRowFieldCompact(nCol, nRow);
        if (nField < 0) break;

        if (this.mpRowFields.length < nField + 1) break;
        const rSequence = this.mpRowFields[nField]!.maResult;
        if (!rSequence.length) break;
        const pArray = rSequence;

        let nItem = nRow - this.mnDataStartRow;
        //  get origin of "continue" fields
        while (nItem > 0 && (pArray[nItem]!.Flags & MemberResultFlags.CONTINUE)) --nItem;

        if (nItem < 0) break;

        const aHeaderData: DataPilotTableHeaderData = {
          MemberName: pArray[nItem]!.Name,
          Flags: pArray[nItem]!.Flags,
          Dimension: this.mpRowFields[nField]!.mnDim,
          Hierarchy: this.mpRowFields[nField]!.mnHier,
          Level: this.mpRowFields[nField]!.mnLevel,
        };

        rPosData.PositionData = aHeaderData;
        return;
      }
    }
  }

  /** Get filtering criteria based on the position of the cell within data field region. */
  GetDataResultPositionData(rFilters: DataPilotFieldFilter[], rPos: ScAddress): boolean {
    // Check to make sure there is at least one data field.
    const xPropSet = this.mxSource;
    if (!xPropSet) return false;

    const nDataFieldCount = longProp(xPropSet, SC_UNO_DP_DATAFIELDCOUNT);
    if (nDataFieldCount === 0)
      // No data field is present in this datapilot table.
      return false;

    // #i111421# use lcl_GetTableVars for correct size of totals and data layout position
    const { rGrandTotalCols: nGrandTotalCols, rGrandTotalRows: nGrandTotalRows, rDataLayoutIndex: nDataLayoutIndex } = lcl_GetTableVars(this.mxSource);

    const nCol = rPos.Col();
    const nRow = rPos.Row();
    const nTab = rPos.Tab();
    if (nTab !== this.maStartPos.Tab()) return false; // wrong sheet

    this.CalcSizes();

    // test for data area.
    if (nCol < this.mnDataStartCol || nCol > this.mnTabEndCol || nRow < this.mnDataStartRow || nRow > this.mnTabEndRow) {
      // Cell is outside the data field area.
      return false;
    }

    const bFilterByCol = nCol <= this.mnTabEndCol - nGrandTotalCols;
    const bFilterByRow = nRow <= this.mnTabEndRow - nGrandTotalRows;

    // column fields
    for (let nColField = 0; nColField < this.mpColFields.length && bFilterByCol; ++nColField) {
      if (this.mpColFields[nColField]!.mnDim === nDataLayoutIndex)
        // There is no sense including the data layout field for filtering.
        continue;

      const filter: DataPilotFieldFilter = { FieldName: this.mpColFields[nColField]!.maName, MatchValueName: '', MatchValue: '' };

      const pArray = this.mpColFields[nColField]!.maResult;

      let nItem = nCol - this.mnDataStartCol;
      // get origin of "continue" fields
      while (nItem > 0 && (pArray[nItem]!.Flags & MemberResultFlags.CONTINUE)) --nItem;

      filter.MatchValueName = pArray[nItem]!.Name;
      rFilters.push(filter);
    }

    // row fields
    for (let nRowField = 0; nRowField < this.mpRowFields.length && bFilterByRow; ++nRowField) {
      if (this.mpRowFields[nRowField]!.mnDim === nDataLayoutIndex)
        // There is no sense including the data layout field for filtering.
        continue;

      const filter: DataPilotFieldFilter = { FieldName: this.mpRowFields[nRowField]!.maName, MatchValueName: '', MatchValue: '' };

      const pArray = this.mpRowFields[nRowField]!.maResult;

      let nItem = nRow - this.mnDataStartRow;
      // get origin of "continue" fields
      while (nItem > 0 && (pArray[nItem]!.Flags & MemberResultFlags.CONTINUE)) --nItem;

      filter.MatchValueName = pArray[nItem]!.Name;
      rFilters.push(filter);
    }

    return true;
  }

  static GetDataDimensionNames(xDim: ScDPDimension | null): { rSourceName: string; rGivenName: string } {
    let rSourceName = '';
    let rGivenName = '';
    if (!xDim) return { rSourceName, rGivenName };

    // Asterisks are added in ScDPSaveData::WriteToSource to create unique names.
    //TODO: preserve original name there?
    rSourceName = ScDPUtil.getSourceDimensionName(xDim.getName());

    // Generate "given name" the same way as in dptabres.
    //TODO: Should use a stored name when available

    const eFunc = (xDim.getPropertyValue(SC_UNO_DP_FUNCTION2) as number | undefined) ?? ScGeneralFunction.NONE;
    rGivenName = lcl_GetDataFieldName(rSourceName, eFunc);
    return { rSourceName, rGivenName };
  }

  IsFilterButton(rPos: ScAddress): boolean {
    const nCol = rPos.Col();
    const nRow = rPos.Row();
    const nTab = rPos.Tab();
    if (nTab !== this.maStartPos.Tab() || !this.mbDoFilter) return false; // wrong sheet or no button at all

    //  filter button is at top left
    return nCol === this.maStartPos.Col() && nRow === this.maStartPos.Row();
  }

  /** Returns the dimension index of the field button at a position, and its orientation, or -1. */
  GetHeaderDim(rPos: ScAddress): { nDim: number; rOrient: DataPilotFieldOrientation } {
    const nCol = rPos.Col();
    const nRow = rPos.Row();
    const nTab = rPos.Tab();
    if (nTab !== this.maStartPos.Tab()) return { nDim: -1, rOrient: DataPilotFieldOrientation.HIDDEN }; // wrong sheet

    //  calculate output positions and sizes

    this.CalcSizes();

    //  test for column header

    if (nRow === this.mnTabStartRow && nCol >= this.mnDataStartCol && nCol < this.mnDataStartCol + this.mpColFields.length) {
      const nField = nCol - this.mnDataStartCol;
      return { nDim: this.mpColFields[nField]!.mnDim, rOrient: DataPilotFieldOrientation.COLUMN };
    }

    //  test for row header

    if (nRow + 1 === this.mnDataStartRow && nCol >= this.mnTabStartCol && nCol < this.mnTabStartCol + this.mpRowFields.length) {
      const nField = nCol - this.mnTabStartCol;
      return { nDim: this.mpRowFields[nField]!.mnDim, rOrient: DataPilotFieldOrientation.ROW };
    }

    //  test for page field

    const nPageStartRow = this.maStartPos.Row() + (this.mbDoFilter ? 1 : 0);
    if (nCol === this.maStartPos.Col() && nRow >= nPageStartRow && nRow < nPageStartRow + this.mpPageFields.length) {
      const nField = nRow - nPageStartRow;
      return { nDim: this.mpPageFields[nField]!.mnDim, rOrient: DataPilotFieldOrientation.PAGE };
    }

    //TODO: single data field (?)

    return { nDim: -1, rOrient: DataPilotFieldOrientation.HIDDEN }; // invalid
  }

  /** Where a field dragged to rPos would be inserted: the target rectangle (in cells: left, top,
      right, bottom), the orientation and the position within it; null if not in the table. */
  GetHeaderDrag(rPos: ScAddress, bMouseLeft: boolean, bMouseTop: boolean, nDragDim: number):
    { rPosRect: { Left: number; Top: number; Right: number; Bottom: number }; rOrient: DataPilotFieldOrientation; rDimPos: number } | null {
    //  Rectangle instead of ScRange for rPosRect to allow for negative values

    const nCol = rPos.Col();
    const nRow = rPos.Row();
    const nTab = rPos.Tab();
    if (nTab !== this.maStartPos.Tab()) return null; // wrong sheet

    //  calculate output positions and sizes

    this.CalcSizes();

    //  test for column header

    if (nCol >= this.mnDataStartCol && nCol <= this.mnTabEndCol && nRow + 1 >= this.mnMemberStartRow && nRow < this.mnMemberStartRow + this.mpColFields.length) {
      let nField = nRow - this.mnMemberStartRow;
      if (nField < 0) {
        nField = 0;
        bMouseTop = true;
      }
      //TODO: find start of dimension

      const rPosRect = { Left: this.mnDataStartCol, Top: this.mnMemberStartRow + nField, Right: this.mnTabEndCol, Bottom: this.mnMemberStartRow + nField - 1 };

      let bFound = false; // is this within the same orientation?
      let bBeforeDrag = false;
      let bAfterDrag = false;
      for (let nPos = 0; nPos < this.mpColFields.length && !bFound; nPos++) {
        if (this.mpColFields[nPos]!.mnDim === nDragDim) {
          bFound = true;
          if (nField < nPos) bBeforeDrag = true;
          else if (nField > nPos) bAfterDrag = true;
        }
      }

      if (bFound) {
        if (!bBeforeDrag) {
          rPosRect.Bottom += 1;
          if (bAfterDrag) rPosRect.Top += 1;
        }
      } else {
        if (!bMouseTop) {
          rPosRect.Top += 1;
          rPosRect.Bottom += 1;
          ++nField;
        }
      }

      return { rPosRect, rOrient: DataPilotFieldOrientation.COLUMN, rDimPos: nField }; //!...
    }

    //  test for row header

    //  special case if no row fields
    const bSpecial = nRow + 1 >= this.mnDataStartRow && nRow <= this.mnTabEndRow && !this.mpRowFields.length && nCol === this.mnTabStartCol && bMouseLeft;

    if (bSpecial || (nRow + 1 >= this.mnDataStartRow && nRow <= this.mnTabEndRow && nCol + 1 >= this.mnTabStartCol && nCol < this.mnTabStartCol + this.mpRowFields.length)) {
      let nField = nCol - this.mnTabStartCol;
      //TODO: find start of dimension

      const rPosRect = { Left: this.mnTabStartCol + nField, Top: this.mnDataStartRow - 1, Right: this.mnTabStartCol + nField - 1, Bottom: this.mnTabEndRow };

      let bFound = false; // is this within the same orientation?
      let bBeforeDrag = false;
      let bAfterDrag = false;
      for (let nPos = 0; nPos < this.mpRowFields.length && !bFound; nPos++) {
        if (this.mpRowFields[nPos]!.mnDim === nDragDim) {
          bFound = true;
          if (nField < nPos) bBeforeDrag = true;
          else if (nField > nPos) bAfterDrag = true;
        }
      }

      if (bFound) {
        if (!bBeforeDrag) {
          rPosRect.Right += 1;
          if (bAfterDrag) rPosRect.Left += 1;
        }
      } else {
        if (!bMouseLeft) {
          rPosRect.Left += 1;
          rPosRect.Right += 1;
          ++nField;
        }
      }

      return { rPosRect, rOrient: DataPilotFieldOrientation.ROW, rDimPos: nField }; //!...
    }

    //  test for page fields

    const nPageStartRow = this.maStartPos.Row() + (this.mbDoFilter ? 1 : 0);
    if (nCol >= this.maStartPos.Col() && nCol <= this.mnTabEndCol && nRow + 1 >= nPageStartRow && nRow < nPageStartRow + this.mpPageFields.length) {
      let nField = nRow - nPageStartRow;
      if (nField < 0) {
        nField = 0;
        bMouseTop = true;
      }
      //TODO: find start of dimension

      const rPosRect = { Left: this.maStartPos.Col(), Top: nPageStartRow + nField, Right: this.mnTabEndCol, Bottom: nPageStartRow + nField - 1 };

      let bFound = false; // is this within the same orientation?
      let bBeforeDrag = false;
      let bAfterDrag = false;
      for (let nPos = 0; nPos < this.mpPageFields.length && !bFound; nPos++) {
        if (this.mpPageFields[nPos]!.mnDim === nDragDim) {
          bFound = true;
          if (nField < nPos) bBeforeDrag = true;
          else if (nField > nPos) bAfterDrag = true;
        }
      }

      if (bFound) {
        if (!bBeforeDrag) {
          rPosRect.Bottom += 1;
          if (bAfterDrag) rPosRect.Top += 1;
        }
      } else {
        if (!bMouseTop) {
          rPosRect.Top += 1;
          rPosRect.Bottom += 1;
          ++nField;
        }
      }

      return { rPosRect, rOrient: DataPilotFieldOrientation.PAGE, rDimPos: nField }; //!...
    }

    return null;
  }
}

function lcl_DoFilterButton(pDoc: ScDocument, nCol: SCCOL, nRow: SCROW, nTab: SCTAB): void {
  pDoc.SetString(nCol, nRow, nTab, STR_CELL_FILTER);
  pDoc.ApplyFlagsTab(nCol, nRow, nCol, nRow, nTab, ScMF.Button);
}

function insertNames(rNames: Set<string>, rMemberResults: MemberResult[]): void {
  for (const rMemberResult of rMemberResults) {
    if (rMemberResult.Flags & MemberResultFlags.HASMEMBER) rNames.add(rMemberResult.Name);
  }
}

function lcl_GetTableVars(xSource: ScDPSource | null): { rGrandTotalCols: number; rGrandTotalRows: number; rDataLayoutIndex: number; rDataNames: string[]; rGivenNames: string[]; rDataOrient: DataPilotFieldOrientation } {
  const r = { rGrandTotalCols: 0, rGrandTotalRows: 0, rDataLayoutIndex: -1 /* invalid */, rDataNames: [] as string[], rGivenNames: [] as string[], rDataOrient: DataPilotFieldOrientation.HIDDEN as DataPilotFieldOrientation };
  if (!xSource) return r;

  const xSrcProp = xSource;
  const bColGrand = boolProp(xSrcProp, SC_UNO_DP_COLGRAND);
  if (bColGrand) r.rGrandTotalCols = 1; // default if data layout not in columns

  const bRowGrand = boolProp(xSrcProp, SC_UNO_DP_ROWGRAND);
  if (bRowGrand) r.rGrandTotalRows = 1; // default if data layout not in rows

  // find index and orientation of "data" dimension and count data dimensions

  let nDataCount = 0;
  const xDims = xSource.getDimensions();
  const nDimCount = xDims.getCount();
  for (let nDim = 0; nDim < nDimCount; nDim++) {
    const xDim = xDims.getByIndex(nDim)!;
    const xDimProp = xDim;
    const eDimOrient = (xDimProp.getPropertyValue(SC_UNO_DP_ORIENTATION) as number | undefined) ?? DataPilotFieldOrientation.HIDDEN;
    if (boolProp(xDimProp, SC_UNO_DP_ISDATALAYOUT)) {
      r.rDataLayoutIndex = nDim;
      r.rDataOrient = eDimOrient as DataPilotFieldOrientation;
    }
    if (eDimOrient === DataPilotFieldOrientation.DATA) {
      let { rSourceName: aSourceName, rGivenName: aGivenName } = ScDPOutput.GetDataDimensionNames(xDim);
      const aValue = xDimProp.getPropertyValue(SC_UNO_DP_LAYOUTNAME);
      if (typeof aValue === 'string' && aValue) aGivenName = aValue;
      r.rDataNames.push(aSourceName);
      r.rGivenNames.push(aGivenName);

      ++nDataCount;
    }
  }

  if (r.rDataOrient === DataPilotFieldOrientation.COLUMN && bColGrand) r.rGrandTotalCols = nDataCount;
  else if (r.rDataOrient === DataPilotFieldOrientation.ROW && bRowGrand) r.rGrandTotalRows = nDataCount;
  return r;
}

function lcl_GetDataFieldName(rSourceName: string, eFunc: number): string {
  let pStrId: string | null = null;
  switch (eFunc) {
    case ScGeneralFunction.SUM: pStrId = STR_FUN_TEXT_SUM; break;
    case ScGeneralFunction.COUNT:
    case ScGeneralFunction.COUNTNUMS: pStrId = STR_FUN_TEXT_COUNT; break;
    case ScGeneralFunction.AVERAGE: pStrId = STR_FUN_TEXT_AVG; break;
    case ScGeneralFunction.MEDIAN: pStrId = STR_FUN_TEXT_MEDIAN; break;
    case ScGeneralFunction.MAX: pStrId = STR_FUN_TEXT_MAX; break;
    case ScGeneralFunction.MIN: pStrId = STR_FUN_TEXT_MIN; break;
    case ScGeneralFunction.PRODUCT: pStrId = STR_FUN_TEXT_PRODUCT; break;
    case ScGeneralFunction.STDEV:
    case ScGeneralFunction.STDEVP: pStrId = STR_FUN_TEXT_STDDEV; break;
    case ScGeneralFunction.VAR:
    case ScGeneralFunction.VARP: pStrId = STR_FUN_TEXT_VAR; break;
    case ScGeneralFunction.NONE:
    case ScGeneralFunction.AUTO: break;
  }
  if (!pStrId) return '';

  return pStrId + ' - ' + rSourceName;
}
