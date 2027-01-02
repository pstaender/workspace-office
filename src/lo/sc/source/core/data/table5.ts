// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/core/data/table5.cxx partial
// The colours of a cell as the AutoFilter, sorting by colour and the query see them
// (GetCellBackgroundColor, GetCellTextColor): with the conditional formats' cell styles and colour
// scales, and the colour a number format gives. Colours are '#rrggbb' in lower case; COL_AUTO (no
// fill, the automatic text colour) is ''. All conditional formats of a cell are asked for a
// colour scale, in the order they are painted; upstream asks the first one only.
import type { ScAddress } from '../../../inc/address.ts';
import { ScCellFormat } from '../tool/cellform.ts';
import { ScColorScaleFormat } from './colorscale.ts';
import { ScTable } from './table.ts';

declare module './table.ts' {
  interface ScTable {
    GetCellBackgroundColor(aPos: ScAddress): string;
    GetCellTextColor(aPos: ScAddress): string;
  }
}

const color = (c: string | null | undefined): string => (c ?? '').toLowerCase();

ScTable.prototype.GetCellBackgroundColor = function (this: ScTable, aPos: ScAddress): string {
  const rDoc = this.GetDoc();
  const nCol = aPos.Col(), nRow = aPos.Row(), nTab = aPos.Tab();
  // Check background color from cond. formatting
  const pPattern = rDoc.GetPattern(nCol, nRow, nTab);
  const rCondFormats = pPattern.GetItem('ATTR_CONDITIONAL');
  if (rCondFormats.length) {
    // Color scale needs a different handling
    const pList = rDoc.GetCondFormList(nTab);
    for (const nKey of rCondFormats) {
      const pCondFormat = pList?.GetFormat(nKey);
      for (let i = 0; pCondFormat && i < pCondFormat.size(); i++) {
        const aEntry = pCondFormat.GetEntry(i);
        const oColor = aEntry instanceof ScColorScaleFormat ? aEntry.GetColor(aPos) : null;
        if (oColor) return color(oColor);
      }
    }
    const pCondSet = rDoc.GetCondStyleItems(rDoc.GetCondResult(nCol, nRow, nTab));
    if (pCondSet.ATTR_BACKGROUND !== undefined) return color(pCondSet.ATTR_BACKGROUND);
  }
  return color(pPattern.GetItem('ATTR_BACKGROUND'));
};

ScTable.prototype.GetCellTextColor = function (this: ScTable, aPos: ScAddress): string {
  const rDoc = this.GetDoc();
  const nCol = aPos.Col(), nRow = aPos.Row(), nTab = aPos.Tab();
  // Check text & background color from cond. formatting
  const pPattern = rDoc.GetPattern(nCol, nRow, nTab);
  if (pPattern.GetItem('ATTR_CONDITIONAL').length) {
    const pCondSet = rDoc.GetCondStyleItems(rDoc.GetCondResult(nCol, nRow, nTab));
    return color(pCondSet.ATTR_FONT_COLOR !== undefined ? pCondSet.ATTR_FONT_COLOR : pPattern.GetItem('ATTR_FONT_COLOR'));
  }

  const nFormat = pPattern.GetNumberFormat();
  if (nFormat.includes('[')) { // (only a format with a colour section gives one)
    const { pColor } = ScCellFormat.GetString(rDoc.GetRefCellValue(aPos), nFormat);
    if (pColor) return color(pColor);
  }

  return color(pPattern.GetItem('ATTR_FONT_COLOR'));
};
