// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/core/tool/chartpos.cxx partial
// ScChartPositioner::CheckColRowHeaders: whether the first row and the first column of a chart's
// range are headers, which they are when none of their cells holds a value that is not a date
// (lcl_hasValueDataButNoDates). Ported for one range only (the gluing of several ranges,
// GlueState, and the position map are not).
import type { ScRange, SCCOL, SCROW, SCTAB } from '../../../inc/address.ts';
import { GetType, SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import type { ScDocument } from '../data/document.ts';

function lcl_hasValueDataButNoDates(rDocument: ScDocument, nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean {
  let bReturn = false;
  if (rDocument.HasValueData(nCol, nRow, nTab)) {
    //treat dates like text #i25706#
    const nNumberFormat = rDocument.GetNumberFormat(nCol, nRow, nTab);
    const nType = GetType(nNumberFormat, rDocument.GetAttr(nCol, nRow, nTab, 'ATTR_LANGUAGE_FORMAT') || 'en-US');
    const bIsDate = nType === SvNumFormatType.DATE || nType === SvNumFormatType.DATETIME;
    bReturn = !bIsDate;
  }
  return bReturn;
}

export class ScChartPositioner {
  private readonly rDocument: ScDocument;
  private readonly aRange: ScRange;
  private bColHeaders = false;
  private bRowHeaders = false;

  constructor(rDoc: ScDocument, rRange: ScRange) {
    this.rDocument = rDoc;
    this.aRange = rRange;
    this.CheckColRowHeaders();
  }

  HasColHeaders(): boolean { return this.bColHeaders; }
  HasRowHeaders(): boolean { return this.bRowHeaders; }

  private CheckColRowHeaders(): void {
    let bColStrings = true;
    let bRowStrings = true;
    const nCol1 = this.aRange.aStart.Col(), nRow1 = this.aRange.aStart.Row(), nTab1 = this.aRange.aStart.Tab();
    const nCol2 = this.aRange.aEnd.Col(), nRow2 = this.aRange.aEnd.Row();
    if (nCol1 > nCol2 || nRow1 > nRow2) bColStrings = bRowStrings = false;
    else {
      for (let iCol = nCol1; iCol <= nCol2 && bColStrings; iCol++) {
        if (lcl_hasValueDataButNoDates(this.rDocument, iCol, nRow1, nTab1)) bColStrings = false;
      }
      for (let iRow = nRow1; iRow <= nRow2 && bRowStrings; iRow++) {
        if (lcl_hasValueDataButNoDates(this.rDocument, nCol1, iRow, nTab1)) bRowStrings = false;
      }
    }
    this.bColHeaders = bColStrings;
    this.bRowHeaders = bRowStrings;
  }
}
