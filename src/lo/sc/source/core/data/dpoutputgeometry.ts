// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpoutputgeometry.hxx faithful
// @upstream sc/source/core/data/dpoutputgeometry.cxx faithful
// Where the field buttons of a pivot table are, computed from its output range and field counts
// alone (used on import, before the table has a source).
import { ScAddress, type ScRange, type SCROW } from '../../../inc/address.ts';

export const FieldType = { Column: 0, Row: 1, Page: 2, Data: 3, None: 4 } as const;
export type FieldType = (typeof FieldType)[keyof typeof FieldType];

export class ScDPOutputGeometry {
  private readonly maOutRange: ScRange;
  private mnRowFields = 0; /// number of row fields
  private mnColumnFields = 0;
  private mnPageFields = 0;
  private mnDataFields = 0;
  private meDataLayoutType: FieldType = FieldType.None;
  private readonly mbShowFilter: boolean;
  private mbHeaderLayout = false;
  private mbCompactMode = false; // MSO only setting

  constructor(rOutRange: ScRange, bShowFilter: boolean) {
    this.maOutRange = rOutRange;
    this.mbShowFilter = bShowFilter;
  }

  /** @param nCount number of row fields. */
  setRowFieldCount(nCount: number): void { this.mnRowFields = nCount; }
  setColumnFieldCount(nCount: number): void { this.mnColumnFields = nCount; }
  setPageFieldCount(nCount: number): void { this.mnPageFields = nCount; }
  setDataFieldCount(nCount: number): void { this.mnDataFields = nCount; }
  setDataLayoutType(eType: FieldType): void { this.meDataLayoutType = eType; }
  setHeaderLayout(bHeaderLayout: boolean): void { this.mbHeaderLayout = bHeaderLayout; }
  setCompactMode(bCompactMode: boolean): void { this.mbCompactMode = bCompactMode; }

  getColumnFieldPositions(): ScAddress[] {
    const { rColumnFields: nColumnFields, rRowFields: nRowFields } = this.adjustFieldsForDataLayout();

    const aAddrs: ScAddress[] = [];
    if (!nColumnFields) return aAddrs;

    let nCurRow = this.maOutRange.aStart.Row();

    if (this.mnPageFields) {
      const nRowStart = this.maOutRange.aStart.Row() + Number(this.mbShowFilter);
      const nRowEnd = nRowStart + (this.mnPageFields - 1);
      nCurRow = nRowEnd + 2;
    } else if (this.mbShowFilter) nCurRow += 2;

    const nRow = nCurRow;
    const nTab = this.maOutRange.aStart.Tab();
    let nColStart = this.maOutRange.aStart.Col() + nRowFields;
    if (this.mbCompactMode) nColStart = this.maOutRange.aStart.Col() + 1; // We have only one row in compact mode
    const nColEnd = nColStart + (nColumnFields - 1);

    for (let nCol = nColStart; nCol <= nColEnd; ++nCol) aAddrs.push(new ScAddress(nCol, nRow, nTab));
    return aAddrs;
  }

  getRowFieldPositions(): ScAddress[] {
    const { rRowFields: nRowFields } = this.adjustFieldsForDataLayout();

    const aAddrs: ScAddress[] = [];
    if (!nRowFields) return aAddrs;

    const nRow = this.getRowFieldHeaderRow();
    const nTab = this.maOutRange.aStart.Tab();
    const nColStart = this.maOutRange.aStart.Col();
    let nColEnd = nColStart + (nRowFields - 1);

    if (this.mbCompactMode) nColEnd = nColStart; // We have only one row in compact mode

    for (let nCol = nColStart; nCol <= nColEnd; ++nCol) aAddrs.push(new ScAddress(nCol, nRow, nTab));
    return aAddrs;
  }

  getPageFieldPositions(): ScAddress[] {
    const aAddrs: ScAddress[] = [];
    if (!this.mnPageFields) return aAddrs;

    const nTab = this.maOutRange.aStart.Tab();
    const nCol = this.maOutRange.aStart.Col();

    const nRowStart = this.maOutRange.aStart.Row() + Number(this.mbShowFilter);
    const nRowEnd = nRowStart + (this.mnPageFields - 1);

    for (let nRow = nRowStart; nRow <= nRowEnd; ++nRow) aAddrs.push(new ScAddress(nCol, nRow, nTab));
    return aAddrs;
  }

  getRowFieldHeaderRow(): SCROW {
    let nCurRow = this.maOutRange.aStart.Row();
    const { rColumnFields: nColumnFields, rRowFields: nRowFields } = this.adjustFieldsForDataLayout();

    if (this.mnPageFields) {
      const nRowStart = this.maOutRange.aStart.Row() + Number(this.mbShowFilter);
      const nRowEnd = nRowStart + (this.mnPageFields - 1);
      nCurRow = nRowEnd + 2;
    } else if (this.mbShowFilter) nCurRow += 2;

    if (nColumnFields) nCurRow += nColumnFields;
    else if (nRowFields && this.mbHeaderLayout) ++nCurRow;

    return nCurRow;
  }

  private adjustFieldsForDataLayout(): { rColumnFields: number; rRowFields: number } {
    let rRowFields = this.mnRowFields;
    let rColumnFields = this.mnColumnFields;

    if (this.mnDataFields >= 2) return { rColumnFields, rRowFields };

    // Data layout field can be either row or column field, never page field.
    switch (this.meDataLayoutType) {
      case FieldType.Column:
        if (rColumnFields > 0) rColumnFields -= 1;
        break;
      case FieldType.Row:
        if (rRowFields > 0) rRowFields -= 1;
        break;
      default:
    }
    return { rColumnFields, rRowFields };
  }

  getFieldButtonType(rPos: ScAddress): [FieldType, number] {
    let nCurRow = this.maOutRange.aStart.Row();
    const { rColumnFields: nColumnFields, rRowFields: nRowFields } = this.adjustFieldsForDataLayout();

    if (this.mnPageFields) {
      const nCol = this.maOutRange.aStart.Col();
      const nRowStart = this.maOutRange.aStart.Row() + Number(this.mbShowFilter);
      const nRowEnd = nRowStart + (this.mnPageFields - 1);
      if (rPos.Col() === nCol && nRowStart <= rPos.Row() && rPos.Row() <= nRowEnd) {
        const nPos = rPos.Row() - nRowStart;
        return [FieldType.Page, nPos];
      }

      nCurRow = nRowEnd + 2;
    } else if (this.mbShowFilter) nCurRow += 2;

    if (nColumnFields) {
      const nRow = nCurRow;
      const nColStart = this.maOutRange.aStart.Col() + nRowFields;
      const nColEnd = nColStart + (nColumnFields - 1);
      if (rPos.Row() === nRow && nColStart <= rPos.Col() && rPos.Col() <= nColEnd) {
        const nPos = rPos.Col() - nColStart;
        return [FieldType.Column, nPos];
      }

      nCurRow += nColumnFields;
    } else if (this.mbHeaderLayout) ++nCurRow;

    if (nRowFields) {
      const nColStart = this.maOutRange.aStart.Col();
      const nColEnd = nColStart + (nRowFields - 1);
      if (rPos.Row() === nCurRow && nColStart <= rPos.Col() && rPos.Col() <= nColEnd) {
        const nPos = rPos.Col() - nColStart;
        return [FieldType.Row, nPos];
      }
    }

    return [FieldType.None, 0];
  }
}
