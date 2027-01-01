// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/editdataarray.hxx faithful
// @upstream sc/source/core/tool/editdataarray.cxx faithful
// ScEditDataArray: the edit texts a change of attributes replaced, for its undo.
import type { EditTextObject } from '../../editeng/source/editeng/editobj.ts';
import type { SCCOL, SCROW, SCTAB } from './address.ts';

export class ScEditDataArrayItem {
  private mpOldData: EditTextObject | null;
  private mpNewData: EditTextObject | null;
  private mnTab: SCTAB;
  private mnCol: SCCOL;
  private mnRow: SCROW;

  constructor(nTab: SCTAB, nCol: SCCOL, nRow: SCROW, pOldData: EditTextObject | null, pNewData: EditTextObject | null) {
    this.mpOldData = pOldData;
    this.mpNewData = pNewData;
    this.mnTab = nTab;
    this.mnCol = nCol;
    this.mnRow = nRow;
  }

  GetOldData(): EditTextObject | null { return this.mpOldData; }
  GetNewData(): EditTextObject | null { return this.mpNewData; }
  GetTab(): SCTAB { return this.mnTab; }
  GetCol(): SCCOL { return this.mnCol; }
  GetRow(): SCROW { return this.mnRow; }
}

export class ScEditDataArray {
  private maIter = 0;
  private maArray: ScEditDataArrayItem[] = [];

  AddItem(nTab: SCTAB, nCol: SCCOL, nRow: SCROW, pOldData: EditTextObject | null, pNewData: EditTextObject | null): void {
    this.maArray.push(new ScEditDataArrayItem(nTab, nCol, nRow, pOldData, pNewData));
  }

  First(): ScEditDataArrayItem | null {
    this.maIter = 0;
    return this.Next();
  }

  Next(): ScEditDataArrayItem | null {
    if (this.maIter === this.maArray.length) return null;
    return this.maArray[this.maIter++]!;
  }
}
