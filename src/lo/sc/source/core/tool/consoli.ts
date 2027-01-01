// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/consoli.hxx faithful
// @upstream sc/source/core/tool/consoli.cxx faithful
// ScConsData: Data > Consolidate's calculation: the cells of several areas brought together by
// their position or their labels, as results of a function or as references with a formula each.
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { ocAverage, ocBad, ocClose, ocCount, ocCount2, ocMax, ocMin, ocOpen, ocProduct, ocStDev, ocStDevP, ocStop, ocSum, ocVar, ocVarP } from '../../../../include/formula/opcode.ts';
import type { ScDocument } from '../data/document.ts';
import { ScFormulaCell } from '../data/formulacell.ts';
import { ScFunctionData } from './subtotal.ts';
import { ScTokenArray } from './token.ts';
import { ScAddress, ScRange, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { ScSubTotalFunc } from '../../../inc/global.ts';
import { ScComplexRefData, ScSingleRefData } from '../../../inc/refdata.ts';

const SC_CONS_NOTFOUND = -1;

const eOpCodeTable = [ //  order as for enum ScSubTotalFunc
  ocBad, //  none
  ocAverage, ocCount, ocCount2, ocMax, ocMin, ocProduct, ocStDev, ocStDevP, ocSum, ocVar, ocVarP,
];

interface ScReferenceEntry { nCol: SCCOL; nRow: SCROW; nTab: SCTAB }

const make = <T>(nCols: number, nRows: number, fn: () => T): T[][] => Array.from({ length: nCols }, () => Array.from({ length: nRows }, fn));

export class ScConsData {
  private eFunction: ScSubTotalFunc = ScSubTotalFunc.SUBTOTAL_FUNC_SUM;
  private bReference = false;
  private bColByName = false;
  private bRowByName = false;
  private nColCount = 0;
  private nRowCount = 0;
  private ppUsed: boolean[][] | null = null;
  private ppFunctionData: ScFunctionData[][] | null = null;
  private ppRefs: ScReferenceEntry[][][] | null = null;
  private maColHeaders: string[] = [];
  private maRowHeaders: string[] = [];
  private maTitles: string[] = [];
  private ppTitlePos: number[][] | null = null;
  private nDataCount = 0;
  private bCornerUsed = false;
  private aCornerText = ''; // only for bColByName && bRowByName

  DeleteData(): void {
    this.ppRefs = null;
    this.ppFunctionData = null;
    this.ppUsed = null;
    this.ppTitlePos = null;
    this.maColHeaders = [];
    this.maRowHeaders = [];
    this.maTitles = [];
    this.nDataCount = 0;

    if (this.bColByName) this.nColCount = 0; // otherwise maColHeaders is wrong
    if (this.bRowByName) this.nRowCount = 0;

    this.bCornerUsed = false;
    this.aCornerText = '';
  }

  InitData(): void {
    const { nColCount, nRowCount, nDataCount } = this;
    if (this.bReference && nColCount && !this.ppRefs) this.ppRefs = make<ScReferenceEntry[]>(nColCount, nRowCount, () => []);
    else if (nColCount && !this.ppFunctionData) this.ppFunctionData = make(nColCount, nRowCount, () => new ScFunctionData());

    if (nColCount && !this.ppUsed) this.ppUsed = make(nColCount, nRowCount, () => false);

    if (nRowCount && nDataCount && !this.ppTitlePos) this.ppTitlePos = make(nRowCount, nDataCount, () => 0);

    //  CornerText: single String
  }

  DoneFields(): void { this.InitData(); }

  SetSize(nCols: SCCOL, nRows: SCROW): void {
    this.DeleteData();
    this.nColCount = nCols;
    this.nRowCount = nRows;
  }

  GetSize(): { rCols: SCCOL; rRows: SCROW } { return { rCols: this.nColCount, rRows: this.nRowCount }; }

  SetFlags(eFunc: ScSubTotalFunc, bColName: boolean, bRowName: boolean, bRef: boolean): void {
    this.DeleteData();
    this.bReference = bRef;
    this.bColByName = bColName;
    if (bColName) this.nColCount = 0;
    this.bRowByName = bRowName;
    if (bRowName) this.nRowCount = 0;
    this.eFunction = eFunc;
  }

  AddFields(pSrcDoc: ScDocument, nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW): void {
    ++this.nDataCount;

    let nStartCol = nCol1;
    let nStartRow = nRow1;
    if (this.bColByName) ++nStartRow;
    if (this.bRowByName) ++nStartCol;

    if (this.bColByName) {
      for (let nCol = nStartCol; nCol <= nCol2; nCol++) {
        const aTitle = pSrcDoc.GetString(nCol, nRow1, nTab);
        if (aTitle && !this.maColHeaders.includes(aTitle)) { this.maColHeaders.push(aTitle); ++this.nColCount; }
      }
    }

    if (!this.bRowByName) return;

    for (let nRow = nStartRow; nRow <= nRow2; nRow++) {
      const aTitle = pSrcDoc.GetString(nCol1, nRow, nTab);
      if (aTitle && !this.maRowHeaders.includes(aTitle)) { this.maRowHeaders.push(aTitle); ++this.nRowCount; }
    }
  }

  AddName(rName: string): void {
    if (!this.bReference) return;

    this.maTitles.push(rName);
    const nTitleCount = this.maTitles.length;

    for (let nArrY = 0; nArrY < this.nRowCount; nArrY++) {
      //  set all data to same length

      const nMax = this.Needed(nArrY);

      for (let nArrX = 0; nArrX < this.nColCount; nArrX++) {
        this.ppUsed![nArrX]![nArrY] = true;
        const rList = this.ppRefs![nArrX]![nArrY]!;
        while (rList.length < nMax) rList.push({ nCol: SC_CONS_NOTFOUND, nRow: SC_CONS_NOTFOUND, nTab: SC_CONS_NOTFOUND });
      }

      //  store positions

      if (this.ppTitlePos) if (nTitleCount < this.nDataCount) this.ppTitlePos[nArrY]![nTitleCount] = nMax;
    }
  }

  AddData(pSrcDoc: ScDocument, nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW): void {
    if (nCol2 < nCol1) [nCol1, nCol2] = [nCol2, nCol1];
    if (nRow2 < nRow1) [nRow1, nRow2] = [nRow2, nRow1];
    if (nCol2 >= nCol1 + this.nColCount && !this.bColByName) nCol2 = nCol1 + this.nColCount - 1; // range too big
    if (nRow2 >= nRow1 + this.nRowCount && !this.bRowByName) nRow2 = nRow1 + this.nRowCount - 1; // range too big

    // left top corner

    if (this.bColByName && this.bRowByName) {
      const aThisCorner = pSrcDoc.GetString(nCol1, nRow1, nTab);
      if (this.bCornerUsed) {
        if (this.aCornerText !== aThisCorner) this.aCornerText = '';
      } else {
        this.aCornerText = aThisCorner;
        this.bCornerUsed = true;
      }
    }

    // search title

    let nStartCol = nCol1;
    let nStartRow = nRow1;
    if (this.bColByName) ++nStartRow;
    if (this.bRowByName) ++nStartCol;
    const pDestCols: SCCOL[] = [];
    const pDestRows: SCROW[] = [];
    if (this.bColByName) {
      for (let nCol = nStartCol; nCol <= nCol2; nCol++) {
        const aTitle = pSrcDoc.GetString(nCol, nRow1, nTab);
        pDestCols.push(aTitle ? this.maColHeaders.indexOf(aTitle) : SC_CONS_NOTFOUND);
      }
    }
    if (this.bRowByName) {
      for (let nRow = nStartRow; nRow <= nRow2; nRow++) {
        const aTitle = pSrcDoc.GetString(nCol1, nRow, nTab);
        pDestRows.push(aTitle ? this.maRowHeaders.indexOf(aTitle) : SC_CONS_NOTFOUND);
      }
    }
    nCol1 = nStartCol;
    nRow1 = nStartRow;

    // data

    const bAnyCell = this.eFunction === ScSubTotalFunc.SUBTOTAL_FUNC_CNT2;
    for (let nCol = nCol1; nCol <= nCol2; nCol++) {
      let nArrX = nCol - nCol1;
      if (this.bColByName) nArrX = pDestCols[nArrX]!;
      if (nArrX === SC_CONS_NOTFOUND) continue;
      for (let nRow = nRow1; nRow <= nRow2; nRow++) {
        let nArrY = nRow - nRow1;
        if (this.bRowByName) nArrY = pDestRows[nArrY]!;
        if (nArrY === SC_CONS_NOTFOUND || !(bAnyCell ? pSrcDoc.HasData(nCol, nRow, nTab) : pSrcDoc.HasValueData(nCol, nRow, nTab))) continue;
        if (this.bReference) {
          this.ppUsed![nArrX]![nArrY] = true;
          this.ppRefs![nArrX]![nArrY]!.push({ nCol, nRow, nTab });
        } else {
          const nVal = pSrcDoc.GetValue(nCol, nRow, nTab);
          if (!this.ppUsed![nArrX]![nArrY]) {
            this.ppUsed![nArrX]![nArrY] = true;
            this.ppFunctionData![nArrX]![nArrY] = new ScFunctionData(this.eFunction);
          }
          this.ppFunctionData![nArrX]![nArrY]!.update(nVal);
        }
      }
    }
  }

  private Needed(nArrY: number): number {
    let nNeeded = 0;
    for (let nArrX = 0; nArrX < this.nColCount; nArrX++) nNeeded = Math.max(nNeeded, this.ppRefs![nArrX]![nArrY]!.length);
    return nNeeded;
  }

  // check before, how many rows to insert (for Undo)

  GetInsertCount(): SCROW {
    let nInsert = 0;
    if (this.ppRefs && this.ppUsed) for (let nArrY = 0; nArrY < this.nRowCount; nArrY++) nInsert += this.Needed(nArrY);
    return nInsert;
  }

  // store completed data to document

  OutputToDocument(rDestDoc: ScDocument, nCol: SCCOL, nRow: SCROW, nTab: SCTAB): void {
    const eOpCode = eOpCodeTable[this.eFunction]!;
    const { nColCount, nRowCount, ppUsed, ppFunctionData, ppRefs } = this;

    // left top corner

    if (this.bColByName && this.bRowByName && this.aCornerText) rDestDoc.SetString(nCol, nRow, nTab, this.aCornerText);

    // title

    let nStartCol = nCol;
    let nStartRow = nRow;
    if (this.bColByName) ++nStartRow;
    if (this.bRowByName) ++nStartCol;

    if (this.bColByName) for (let i = 0; i < nColCount; i++) rDestDoc.SetString(nStartCol + i, nRow, nTab, this.maColHeaders[i]!);
    if (this.bRowByName) for (let j = 0; j < nRowCount; j++) rDestDoc.SetString(nCol, nStartRow + j, nTab, this.maRowHeaders[j]!);

    nCol = nStartCol;
    nRow = nStartRow;

    // data

    if (ppFunctionData && ppUsed) { // insert values directly
      for (let nArrX = 0; nArrX < nColCount; nArrX++) {
        for (let nArrY = 0; nArrY < nRowCount; nArrY++) {
          if (!ppUsed[nArrX]![nArrY]) continue;
          const rData = ppFunctionData[nArrX]![nArrY]!;
          const fVal = rData.getResult();
          if (rData.getError()) rDestDoc.SetError(nCol + nArrX, nRow + nArrY, nTab, FormulaError.NoValue);
          else rDestDoc.SetValue(nCol + nArrX, nRow + nArrY, nTab, fVal);
        }
      }
    }

    if (!(ppRefs && ppUsed)) return; // insert Reference

    const rLimits = rDestDoc.GetSheetLimits();
    for (let nArrY = 0; nArrY < nRowCount; nArrY++) {
      const nNeeded = this.Needed(nArrY);
      if (!nNeeded) continue;
      rDestDoc.InsertRow(0, nTab, rDestDoc.MaxCol(), nTab, nRow + nArrY, nNeeded);

      for (let nArrX = 0; nArrX < nColCount; nArrX++) {
        if (!ppUsed[nArrX]![nArrY]) continue;
        const rList = ppRefs[nArrX]![nArrY]!;
        if (!rList.length) continue;
        rList.forEach((aRef, nPos) => {
          if (aRef.nTab === SC_CONS_NOTFOUND) return;
          // insert reference (absolute, 3d)

          const aSRef = new ScSingleRefData(); // data for Reference formula cells
          aSRef.InitFlags(); // this reference is absolute at all times
          aSRef.SetFlag3D(true);
          aSRef.SetAddress(rLimits, new ScAddress(aRef.nCol, aRef.nRow, aRef.nTab), new ScAddress());

          const aRefArr = new ScTokenArray(rDestDoc);
          aRefArr.AddSingleReference(aSRef);
          aRefArr.AddOpCode(ocStop);
          const aDest = new ScAddress(nCol + nArrX, nRow + nArrY + nPos, nTab);
          rDestDoc.SetFormulaCell(aDest, new ScFormulaCell(rDestDoc, aDest, aRefArr));
        });

        // insert sum (relative, not 3d)

        const aDest = new ScAddress(nCol + nArrX, nRow + nArrY + nNeeded, nTab);
        const aCRef = new ScComplexRefData(); // data for Sum cells
        aCRef.InitFlags();
        for (const r of [aCRef.Ref1, aCRef.Ref2]) { r.SetColRel(true); r.SetRowRel(true); r.SetTabRel(true); }
        aCRef.SetRange(rLimits, new ScRange(nCol + nArrX, nRow + nArrY, nTab, nCol + nArrX, nRow + nArrY + nNeeded - 1, nTab), aDest);

        const aArr = new ScTokenArray(rDestDoc);
        aArr.AddOpCode(eOpCode); // selected function
        aArr.AddOpCode(ocOpen);
        aArr.AddDoubleReference(aCRef);
        aArr.AddOpCode(ocClose);
        aArr.AddOpCode(ocStop);
        rDestDoc.SetFormulaCell(aDest, new ScFormulaCell(rDestDoc, aDest, aArr));
      }

      // insert outline

      const rOutArr = rDestDoc.GetOutlineTable(nTab, true)!.GetRowArray();
      const nOutStart = nRow + nArrY;
      const nOutEnd = nRow + nArrY + nNeeded - 1;
      rOutArr.Insert(nOutStart, nOutEnd);
      for (let nOutRow = nOutStart; nOutRow <= nOutEnd; nOutRow++) rDestDoc.ShowRow(nOutRow, nTab, false);
      rDestDoc.SetDrawPageSize(nTab);
      rDestDoc.UpdateOutlineRow(nOutStart, nOutEnd, nTab, false);

      // sub title

      if (this.ppTitlePos && this.maTitles.length && this.maRowHeaders.length) {
        for (let nPos = 0; nPos < this.nDataCount; nPos++) {
          const nTPos = this.ppTitlePos[nArrY]![nPos]!;
          let bDo = true;
          if (nPos + 1 < this.nDataCount) if (this.ppTitlePos[nArrY]![nPos + 1] === nTPos) bDo = false; // empty
          if (bDo && nTPos < nNeeded) rDestDoc.SetString(nCol - 1, nRow + nArrY + nTPos, nTab, `${this.maRowHeaders[nArrY]} / ${this.maTitles[nPos]}`);
        }
      }

      nRow += nNeeded;
    }
  }
}
