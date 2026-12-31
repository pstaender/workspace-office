// SPDX-License-Identifier: MPL-2.0
// @upstream sw/source/core/text/frmpaint.cxx partial
// @upstream sw/source/core/text/txtfrm.cxx partial
// Line numbers: SwTextFrame::RecalcAllLines (here one pass over the pages' body frames instead of
// invalidation) and SwExtraPainter with PaintExtraData's part for them. The change bars are
// paint.ts's; a number is not clipped to the paint rectangle. Lines in text frames are counted
// for each paragraph of a frame on their own chain, as upstream's; text in tables, headers,
// footers and footnotes has no numbers (their pool styles are not counted).
import { cssFont } from '../../../../vcl/source/outdev/text.ts';
import { makeNumberingString, type NumberingType } from '../../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { LineNumberPosition, type SwLineNumberInfo } from '../../../inc/lineinfo.ts';
import type { SwPageFrame, SwTextFrame } from '../layout/pagechg.ts';
import type { SwLineLayout } from './itrform2.ts';

/** What a page needs to paint its line numbers: the settings, and each frame's lines before it (GetAllLines - GetThisLines). */
export interface SwPageLineNumbers { rLineInf: SwLineNumberInfo; aBefore: Map<SwTextFrame, number>; aFont: { family: string; size: number } }

const counts = (rLineInf: SwLineNumberInfo, line: SwLineLayout): boolean => rLineInf.m_bCountBlankLines || line.nLen > 0;

/** SwTextFrame::RecalcAllLines for every page. */
export function RecalcAllLines(pages: SwPageFrame[], rLineInf: SwLineNumberInfo, aFont: { family: string; size: number }): void {
  if (!rLineInf.m_bPaintLineNumbers) { for (const p of pages) delete p.pLineNumbers; return; }
  let nAllLines = 0;
  for (const page of pages) {
    if (rLineInf.m_bRestartEachPage) nAllLines = 0;
    const aBefore = new Map<SwTextFrame, number>();
    const count = (frames: SwTextFrame[], n: number): number => {
      for (const f of frames) {
        const rLineNum = f.node.GetAttr('RES_LINENUMBER');
        if (f.pCell || !rLineNum.bCount) continue;
        if (f.bMaster && rLineNum.nStart) n = rLineNum.nStart - 1;
        aBefore.set(f, n);
        for (const line of f.lines) if (counts(rLineInf, line)) n++;
      }
      return n;
    };
    nAllLines = count(page.frames.filter((f) => !f.pArea), nAllLines);
    if (rLineInf.m_bCountInFlys) for (const fly of page.flys) if (!fly.aVert) count(fly.frames, 0);
    page.pLineNumbers = { rLineInf, aBefore, aFont };
  }
}

/** SwTextFrame::PaintExtraData: the numbers and separators beside a frame's lines. */
export function PaintExtraData(ctx: CanvasRenderingContext2D, page: SwPageFrame, frame: SwTextFrame, sColor: string): void {
  const p = page.pLineNumbers, nBefore = p?.aBefore.get(frame);
  if (!p || nBefore === undefined) return;
  const { rLineInf, aFont } = p;
  const nDivider = rLineInf.m_aDivider ? rLineInf.m_nDividerCountBy : 0;
  let ePos = rLineInf.m_ePos;
  if (ePos !== LineNumberPosition.LINENUMBER_POS_LEFT && ePos !== LineNumberPosition.LINENUMBER_POS_RIGHT) {
    if (page.nIndex % 2 === 0) // FindPageFrame()->OnRightPage(): the first page is a right one
      ePos = ePos === LineNumberPosition.LINENUMBER_POS_INSIDE ? LineNumberPosition.LINENUMBER_POS_LEFT : LineNumberPosition.LINENUMBER_POS_RIGHT;
    else
      ePos = ePos === LineNumberPosition.LINENUMBER_POS_OUTSIDE ? LineNumberPosition.LINENUMBER_POS_LEFT : LineNumberPosition.LINENUMBER_POS_RIGHT;
  }
  const bGoLeft = ePos === LineNumberPosition.LINENUMBER_POS_LEFT;
  const nX = bGoLeft ? frame.nLeft - rLineInf.m_nPosFromLeft : frame.nLeft + frame.nWidth + rLineInf.m_nPosFromLeft;
  let nLineNr = 1 + nBefore;
  let nY = frame.nTop;
  for (const line of frame.lines) {
    if (counts(rLineInf, line)) {
      const bHasNumber = rLineInf.m_nCountBy > 0 && nLineNr % rLineInf.m_nCountBy === 0;
      // Line number is stronger than the divider
      const s = bHasNumber ? makeNumberingString(rLineInf.m_aType as NumberingType, nLineNr) : nDivider && nLineNr % nDivider === 0 ? rLineInf.m_aDivider : '';
      if (s) {
        let size = aFont.size;
        if (size > line.nRealHeight) size = line.nRealHeight >= 20 ? Math.trunc((line.nRealHeight * 17) / 20) : line.nRealHeight;
        ctx.font = cssFont({ family: aFont.family, size, bold: false, italic: false });
        ctx.letterSpacing = '0px';
        ctx.wordSpacing = '0px';
        ctx.fillStyle = sColor;
        ctx.fillText(s, bGoLeft ? nX - ctx.measureText(s).width : nX, nY + (line.nRealHeight - line.nHeight) + line.nAscent);
      }
      nLineNr++;
    }
    nY += line.nRealHeight;
  }
}
