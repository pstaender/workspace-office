// SPDX-License-Identifier: MPL-2.0
// @upstream editeng/source/editeng/editview.cxx partial
// @upstream svtools/source/control/ctrltool.cxx partial
// EditView::ChangeFontSize: a font height one standard size larger or smaller (FontList's
// aStdSizeAry), or a tenth more or less beyond them. The height is the edit engine's 1/100 mm; the
// CJK and CTL heights are not kept apart.

/** FontList::aStdSizeAry: the standard font sizes, in tenths of a point. */
export const aStdSizeAry: readonly number[] = [60, 70, 80, 90, 100, 105, 110, 120, 130, 140, 150, 160, 180, 200, 210, 220, 240, 260, 280, 320, 360, 400, 420, 440, 480, 540, 600, 660, 720, 800, 880, 960];

/** EditView::ChangeFontSize for one height (1/100 mm): the new height, or null where it would leave 0.2 to 999.9 points. */
export function ChangeFontSize(bGrow: boolean, nFontHeight: number): number | null {
  // OutputDevice::LogicToLogic from 1/100 mm to tenths of a point
  let nHeight = Math.round((nFontHeight * 720) / 2540);
  let i = 0;
  if (bGrow) {
    while (i < aStdSizeAry.length) {
      if (aStdSizeAry[i]! > nHeight) {
        nHeight = aStdSizeAry[i]!;
        break;
      }
      i++;
    }
    if (i === aStdSizeAry.length) {
      nHeight += Math.trunc((nHeight + 5) / 10);
      if (nHeight > 9999) nHeight = 9999;
    }
  } else {
    let bFound = false;
    if (aStdSizeAry[i]! < nHeight) {
      i++;
      while (i < aStdSizeAry.length) {
        if (aStdSizeAry[i]! >= nHeight) {
          nHeight = aStdSizeAry[i - 1]!;
          bFound = true;
          break;
        }
        i++;
      }
    }
    if (!bFound) {
      nHeight -= Math.trunc((nHeight + 5) / 10);
      if (nHeight < 2) nHeight = 2;
    }
  }
  if (nHeight >= 2 && nHeight <= 9999) return Math.round((nHeight * 2540) / 720);
  return null;
}
