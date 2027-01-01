// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/output.hxx reduced
// @upstream sc/source/ui/view/output.cxx reduced
// @upstream sc/source/ui/view/output2.cxx reduced
// ScOutputData: paints a block of cells that ScDocument::FillInfo described (ScTableInfo) on an
// output device: the document background, cell backgrounds, grid lines, cell borders, the cell
// texts with their alignment, clipping and overflow into empty neighbours (GetOutputArea), number
// formats' colours and "###" for numbers that do not fit, wrapped and multi-line text, merged
// cells and the clip marks. The device is a CanvasRenderingContext2D-shaped context in pixels
// (ScRenderContext), so that the same painter serves the screen, and SVG and PDF pages.
// Text is measured in twips (the font sized numerically in twips) and scaled by nPPTX/nPPTY when
// painted, so that a cell's layout does not change with zoom (upstream's reference device).
// Reduced: no edit engine: DrawEdit lays out multi-line and wrapped text itself, line by line,
// with an edit cell's character attribute runs and URL fields as portions (font, size, weight,
// posture, colour, under- and overline, strikeout, escapement), without hyphenation or asian vertical text;
// rotated, vertical and stacked text is laid out the same way and drawn turned (DrawRotated,
// DrawEditBottomTop, DrawEditTopBottom, DrawEditStacked), the slanted borders and backgrounds of cells
// with rotated text are not (they stay upright); DrawFrame
// draws each cell's own border lines (no svx::frame::Array, so line joins and the priority of
// adjacent borders are simplified, diagonal lines are drawn plainly); conditional formatting,
// data bars, icon sets, sparklines, shadows, change tracking marks, the page break
// lines of the normal view (the page break mode's gray cells outside the print ranges are kept),
// the syntax highlighting mode and tagged PDF are left out. Conditional formats'
// colour scales, data bars and icon sets are painted per cell (drawCells, without joining equal
// neighbours); a data bar's gradient is drawn as strips of colour, and the icons are the
// caller's images (mpIconSetBitmap, for the document's IconSetBitmapMap). The spell check marks
// (the edit engine's wavy lines under misspelled words) are drawn under the words the
// SpellCheckContext reports, in both text paths.
import { ScAddress, type SCCOL, type SCROW, type SCSIZE, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_EDIT, CELLTYPE_FORMULA, CELLTYPE_STRING, CELLTYPE_VALUE, ScRefCellValue } from '../../../inc/cellvalue.ts';
import { ScClipMark, type RowInfo, type ScDataBarInfo, type ScIconSetInfo, type ScTableInfo } from '../../../inc/fillinfo.ts';
import { ScIconSetFormat } from '../../core/data/colorscale.ts';
import { HasAttrFlags, ScBreakType } from '../../../inc/global.ts';
import { ScRotateDir, SvxCellOrientation, type ScPatternAttr } from '../../../inc/patattr.ts';
import { ScMF, type SvxBorderLine, type SvxCellHorJustify, type SvxCellVerJustify, type SvxMarginItem } from '../../../inc/scitems.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { ScCellFormat } from '../../core/tool/cellform.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { GetType, SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import type { FontDesc, TextMeasurer } from '../../../../vcl/source/outdev/text.ts';
import { cssFont } from '../../../../vcl/source/outdev/text.ts';
import { IsDark } from '../../../../tools/source/generic/color.ts';
import type { ScPageBreakData } from '../docshell/pagedata.ts';
import type { SpellCheckContext } from './spellcheckcontext.ts';
import type { EditCharAttrib, EditCharAttribs } from '../../../../editeng/source/editeng/editobj.ts';

/** The drawing calls ScOutputData makes: a CanvasRenderingContext2D's (SVGContext and PDFWriterImpl emulate them). */
export interface ScRenderContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  fill(): void;
  stroke(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(angle: number): void;
  setLineDash(segments: number[]): void;
}

export const ScOutputType = { OUTTYPE_WINDOW: 0, OUTTYPE_PRINTER: 1 } as const;
export type ScOutputType = (typeof ScOutputType)[keyof typeof ScOutputType];

/** The colours of the page breaks in the normal view (svtools::CALCPAGEBREAKMANUAL and CALCPAGEBREAKAUTOMATIC). */
const CALCPAGEBREAKMANUAL = '#2300dc', CALCPAGEBREAKAUTOMATIC = '#666666';
/** gridmerg.cxx: their dashes. */
const PAGEBREAK_LINE_DISTANCE_PIXEL = 5, PAGEBREAK_LINE_DASH_LEN_PIXEL = 5;

/** The background of the cells outside the print ranges in the page break mode (svtools::CALCPROTECTEDBACKGROUND). */
const PROTECTED_BACKGROUND = '#c0c0c0';

/** SC_CLIPMARK_SIZE: the clip mark triangle's size in twips. */
const SC_CLIPMARK_SIZE = 64;
/** How often text is reduced further, by 10 %, when it still does not fit after scaling. */
const SC_SHRINKAGAIN_MAX = 7;
/** DRAWTEXT_MAX: the longest text drawn of a cell. */
const DRAWTEXT_MAX = 32767;

/** The area a cell's text is aligned in and clipped to (GetOutputArea's result). */
export interface OutputAreaParam {
  maAlignRect: Rect;
  maClipRect: Rect;
  mnColWidth: number;
  mnLeftClipLength: number;
  mnRightClipLength: number;
  mbLeftClip: boolean;
  mbRightClip: boolean;
}

/** tools::Rectangle with inclusive right and bottom. */
const lcl_rgb = (c: string): [number, number, number] => {
  const n = parseInt(c.replace('#', '').slice(0, 6), 16) || 0;
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
};

/** A data bar in the cell's rectangle: its length from the zero position, with a gradient to white
    (Gradient LINEAR from the colour to COL_TRANSPARENT, drawn as strips) or plain, and the axis. */
function drawDataBars(rRenderContext: ScRenderContext, pOldDataBarInfo: ScDataBarInfo, rRect: Rect, nOneX: number, nOneY: number): void {
  let nPosZero = 0;
  const aPaintRect = rRect.clone();
  aPaintRect.SetTop(aPaintRect.Top() + 2 * nOneY);
  aPaintRect.SetBottom(aPaintRect.Bottom() - 2 * nOneY);
  aPaintRect.AdjustLeft(2 * nOneX);
  aPaintRect.AdjustRight(-(2 * nOneX));
  if (pOldDataBarInfo.mnZero) {
    // need to calculate null point in cell
    const nLength = aPaintRect.Right() - aPaintRect.Left();
    nPosZero = Math.trunc(aPaintRect.Left() + (nLength * pOldDataBarInfo.mnZero) / 100.0);
  } else {
    nPosZero = aPaintRect.Left();
  }

  if (pOldDataBarInfo.mnLength < 0) {
    aPaintRect.SetRight(nPosZero);
    const nLength = nPosZero - aPaintRect.Left();
    aPaintRect.SetLeft(nPosZero + Math.trunc((nLength * pOldDataBarInfo.mnLength) / 100.0));
  } else if (pOldDataBarInfo.mnLength > 0) {
    aPaintRect.SetLeft(nPosZero);
    const nLength = aPaintRect.Right() - nPosZero;
    aPaintRect.SetRight(nPosZero + Math.trunc((nLength * pOldDataBarInfo.mnLength) / 100.0));
  } else return;

  const nW = aPaintRect.Right() - aPaintRect.Left();
  const nH = aPaintRect.Bottom() - aPaintRect.Top();
  if (nW <= 0 || nH <= 0) return;
  if (pOldDataBarInfo.mbGradient) {
    // from the colour at the zero position to white at the bar's end
    const c = lcl_rgb(pOldDataBarInfo.maColor);
    const nSteps = Math.max(1, Math.min(64, Math.ceil(nW / nOneX)));
    for (let i = 0; i < nSteps; i++) {
      const f = i / nSteps;
      const mix = c.map((v) => Math.round(v + (255 - v) * f));
      rRenderContext.fillStyle = `rgb(${mix[0]},${mix[1]},${mix[2]})`;
      const a = (nW * i) / nSteps, b = (nW * (i + 1)) / nSteps;
      // a strip overlaps the next by half a pixel, so that no gap shows between them
      if (pOldDataBarInfo.mnLength < 0) rRenderContext.fillRect(aPaintRect.Right() - b, aPaintRect.Top(), b - a + nOneX / 2, nH);
      else rRenderContext.fillRect(aPaintRect.Left() + a, aPaintRect.Top(), b - a + nOneX / 2, nH);
    }
  } else {
    rRenderContext.fillStyle = pOldDataBarInfo.maColor;
    rRenderContext.fillRect(aPaintRect.Left(), aPaintRect.Top(), nW, nH);
  }

  //draw axis
  if (!(pOldDataBarInfo.mnZero && pOldDataBarInfo.mnZero !== 100)) return;

  rRenderContext.save();
  rRenderContext.strokeStyle = pOldDataBarInfo.maAxisColor;
  rRenderContext.lineWidth = nOneX;
  rRenderContext.setLineDash([3 * nOneY, 3 * nOneY]);
  rRenderContext.beginPath();
  rRenderContext.moveTo(nPosZero + nOneX / 2, rRect.Top());
  rRenderContext.lineTo(nPosZero + nOneX / 2, rRect.Bottom());
  rRenderContext.stroke();
  rRenderContext.restore();
}

/** An icon set's icon at the cell's bottom left, as high as the cell's font (10 pt without one). */
function drawIconSets(rRenderContext: ScRenderContext, pOldIconSetInfo: ScIconSetInfo, rRect: Rect, nOneX: number, nOneY: number, nPPTY: number,
  fnBitmap: ((sName: string) => CanvasImageSource | null) | null): void {
  const eType = pOldIconSetInfo.eIconSetType;
  const nIndex = pOldIconSetInfo.nIconIndex;
  const rIcon = fnBitmap?.(ScIconSetFormat.getIconName(eType, nIndex)) ?? null;
  if (!rIcon) return;

  let aHeight = 200 * nPPTY; // 10 pt

  if (pOldIconSetInfo.mnHeight) aHeight = pOldIconSetInfo.mnHeight * nPPTY;

  // the icons are square
  const aWidth = aHeight;

  rRenderContext.save();
  rRenderContext.beginPath();
  rRenderContext.rect(rRect.Left(), rRect.Top(), rRect.GetWidth(), rRect.GetHeight());
  rRenderContext.clip();
  (rRenderContext as unknown as CanvasRenderingContext2D).drawImage(rIcon, rRect.Left() + 2 * nOneX, rRect.Bottom() - 2 * nOneY - aHeight, aWidth, aHeight);
  rRenderContext.restore();
}

export class Rect {
  nLeft: number;
  nTop: number;
  nRight: number;
  nBottom: number;
  constructor(nLeft = 0, nTop = 0, nRight = 0, nBottom = 0) {
    this.nLeft = nLeft; this.nTop = nTop; this.nRight = nRight; this.nBottom = nBottom;
  }
  Left(): number { return this.nLeft; }
  Top(): number { return this.nTop; }
  Right(): number { return this.nRight; }
  Bottom(): number { return this.nBottom; }
  SetLeft(n: number): void { this.nLeft = n; }
  SetRight(n: number): void { this.nRight = n; }
  SetTop(n: number): void { this.nTop = n; }
  SetBottom(n: number): void { this.nBottom = n; }
  AdjustLeft(n: number): void { this.nLeft += n; }
  AdjustRight(n: number): void { this.nRight += n; }
  GetWidth(): number { return this.nRight - this.nLeft + 1; }
  GetHeight(): number { return this.nBottom - this.nTop + 1; }
  clone(): Rect { return new Rect(this.nLeft, this.nTop, this.nRight, this.nBottom); }
  Normalize(): void {
    if (this.nLeft > this.nRight) [this.nLeft, this.nRight] = [this.nRight, this.nLeft];
    if (this.nTop > this.nBottom) [this.nTop, this.nBottom] = [this.nBottom, this.nTop];
  }
}

/** The text of a cell with its font and alignment (ScDrawStringsVars, reduced). */
class ScDrawStringsVars {
  private readonly pOutput: ScOutputData;
  pPattern: ScPatternAttr | null = null;
  aFont: FontDesc = { family: 'Liberation Sans', size: 200, bold: false, italic: false };
  /** The colour of the number format's section ([RED]). */
  aFormatColor: string | null = null;
  eAttrHorJust: SvxCellHorJustify = 'Standard';
  eAttrVerJust: SvxCellVerJustify = 'Bottom';
  pMargin: SvxMarginItem = { left: 20, top: 20, right: 20, bottom: 20 };
  nIndent = 0;
  bLineBreak = false;
  bRepeat = false;
  bShrink = false;
  aString = '';
  /** The text width in pixels, and its height (ascent + descent). */
  aTextSize = { Width: 0, Height: 0 };
  nAscentPixel = 0;
  nValueFormat = 'General';
  private maLastCell: ScRefCellValue | null = null;

  constructor(pData: ScOutputData) { this.pOutput = pData; }

  GetHorJust(): SvxCellHorJustify { return this.eAttrHorJust; }
  GetVerJust(): SvxCellVerJustify { return this.eAttrVerJust; }
  GetLineBreak(): boolean { return this.bLineBreak; }
  IsRepeat(): boolean { return this.bRepeat; }
  IsShrink(): boolean { return this.bShrink; }
  GetString(): string { return this.aString; }
  GetTextSize(): { Width: number; Height: number } { return this.aTextSize; }
  GetMargin(): SvxMarginItem { return this.pMargin; }
  GetResultValueFormat(): string { return this.nValueFormat; }
  /** The left margin and indent in twips (GetLeftTotal). */
  GetLeftTotal(): number { return this.pMargin.left + this.nIndent; }
  GetRightTotal(): number { return this.pMargin.right + this.nIndent; }

  SetPattern(pNew: ScPatternAttr): void {
    this.pPattern = pNew;
    // font
    this.aFont = { family: pNew.GetItem('ATTR_FONT'), size: pNew.GetItem('ATTR_FONT_HEIGHT'), bold: pNew.GetItem('ATTR_FONT_WEIGHT'), italic: pNew.GetItem('ATTR_FONT_POSTURE') };

    //  alignment
    this.eAttrHorJust = pNew.GetItem('ATTR_HOR_JUSTIFY');
    this.eAttrVerJust = pNew.GetItem('ATTR_VER_JUSTIFY');
    if (this.eAttrVerJust === 'Standard') this.eAttrVerJust = 'Bottom';

    //  line break
    this.bLineBreak = pNew.GetItem('ATTR_LINEBREAK');

    //  handle "repeat" alignment
    this.bRepeat = this.eAttrHorJust === 'Repeat';
    // #i31843# "repeat" with "line breaks" is treated as default alignment
    if (this.bRepeat && this.bLineBreak) this.eAttrHorJust = 'Standard';

    this.bShrink = pNew.GetItem('ATTR_SHRINKTOFIT');

    //  margins
    this.pMargin = pNew.GetItem('ATTR_MARGIN');
    this.nIndent = this.eAttrHorJust === 'Left' || this.eAttrHorJust === 'Right' ? pNew.GetItem('ATTR_INDENT') : 0;

    this.nValueFormat = pNew.GetNumberFormat();
    this.maLastCell = null;
  }

  GetLastCell(): ScRefCellValue | null { return this.maLastCell; }

  SetText(rCell: ScRefCellValue): boolean {
    if (!rCell.isEmpty()) {
      if (rCell !== this.maLastCell) {
        this.maLastCell = rCell; // store cell
        const r = ScCellFormat.GetString(rCell, this.nValueFormat, 'en-US', this.pOutput.mbShowNullValues, this.pOutput.mbShowFormulas);
        this.aString = r.aString;
        if (this.aString.length > DRAWTEXT_MAX) this.aString = this.aString.slice(0, DRAWTEXT_MAX);
        this.aFormatColor = r.pColor;
        this.TextChanged();
      }
      // otherwise keep string/size
    } else {
      this.aString = '';
      this.maLastCell = null;
      this.aTextSize = { Width: 0, Height: 0 };
    }
    return false;
  }

  SetHashText(): void { this.SetAutoText('###'); }

  SetAutoText(rAutoText: string): void {
    this.aString = rAutoText;
    this.TextChanged();
    this.maLastCell = null; // the same cell again must not keep this text
  }

  /** The repeat alignment: the text repeated to fill the column. */
  RepeatToFill(nColWidth: number): void {
    if (!this.bRepeat || !this.aString) return;
    const nCharWidth = this.GetFmtTextWidth(this.aString);
    if (nCharWidth < 1 || nCharWidth > nColWidth) return;
    const nCount = Math.floor(nColWidth / nCharWidth);
    if (nCount > 1) this.SetAutoText(this.aString.repeat(nCount));
  }

  /**
   * #i113045#: a number in the General format reduced to the digits that fit the width, or "###"
   * when it does not fit at all (true).
   */
  SetTextToWidthOrHash(rCell: ScRefCellValue, nWidth: number): boolean {
    const eType = rCell.getType();
    if (eType !== CELLTYPE_VALUE && eType !== CELLTYPE_FORMULA) return false; // must be a value or formula cell.

    if (eType === CELLTYPE_FORMULA) {
      const pFCell = rCell.getFormula()!;
      if (pFCell.GetErrCode() !== FormulaError.NONE || this.pOutput.mbShowFormulas) {
        this.SetHashText(); // If the error string doesn't fit, always use "###". Also for "display formulas" (#i116691#)
        return true;
      }
      // If it's formula, the result must be a value.
      if (!pFCell.IsValue()) return false;
    }

    const nFormat = this.GetResultValueFormat();
    if (!/^\s*General\s*$/i.test(nFormat)) {
      // Not 'General' number format.  Set hash text and bail out.
      this.SetHashText();
      return true;
    }

    const fVal = rCell.getValue();

    const nMaxDigit = this.GetFmtTextWidth('0');
    if (!nMaxDigit) return false;

    let nNumDigits = Math.trunc(nWidth / nMaxDigit);
    this.aString = lcl_GetOutputString(fVal, nNumDigits);
    let nSignCount = 0, nDecimalCount = 0, nExpCount = 0;
    for (const c of this.aString) {
      if (c === '-') ++nSignCount;
      else if (c === '.') ++nDecimalCount;
      else if (c === 'E') ++nExpCount;
    }

    // #i112250# A small value might be formatted as "0" when only counting the digits,
    // but fit into the column when considering the smaller width of the decimal separator.
    if (this.aString === '0' && fVal !== 0.0) nDecimalCount = 1;

    if (nDecimalCount) nWidth += (nMaxDigit - this.GetFmtTextWidth('.')) * nDecimalCount;
    if (nSignCount) nWidth += (nMaxDigit - this.GetFmtTextWidth('-')) * nSignCount;
    if (nExpCount) nWidth += (nMaxDigit - this.GetFmtTextWidth('E')) * nExpCount;

    if (nDecimalCount || nSignCount || nExpCount) {
      // Re-calculate.
      nNumDigits = Math.trunc(nWidth / nMaxDigit);
      this.aString = lcl_GetOutputString(fVal, nNumDigits);
    }

    const nActualTextWidth = this.GetFmtTextWidth(this.aString);
    if (nActualTextWidth > nWidth) {
      // Even after the decimal adjustment the text doesn't fit.  Give up.
      this.SetHashText();
      return true;
    }

    this.TextChanged();
    this.maLastCell = null; // #i113022# equal cell and format in another column may give different string
    return false;
  }

  /** The font at a percentage of the cell's font height; the text stays, its size is updated. */
  SetShrinkScale(nScale: number): void {
    const nNewHeight = Math.trunc((this.pPattern!.GetItem('ATTR_FONT_HEIGHT') * nScale) / 100);
    if (nNewHeight > 0) this.aFont = { ...this.aFont, size: nNewHeight };
    this.SetAutoText(this.aString); // same text again, to get text size
  }

  /** A text's width in pixels at the cell's font. */
  GetFmtTextWidth(rString: string): number {
    return this.pOutput.mpMeasurer.GetTextWidth(this.aFont, rString) * this.pOutput.mnPPTX;
  }

  TextChanged(): void {
    const m = this.pOutput.mpMeasurer.GetFontMetric(this.aFont);
    this.aTextSize = { Width: Math.ceil(this.GetFmtTextWidth(this.aString)), Height: Math.ceil((m.ascent + m.descent) * this.pOutput.mnPPTY) };
    this.nAscentPixel = m.ascent * this.pOutput.mnPPTY;
  }

  /** Whether the text needs the edit engine (DrawEdit): it has line breaks. */
  HasEditCharacters(): boolean { return /[\n\r]/.test(this.aString); }
}

/** SvNumberformat::GetOutputString(fNumber, nCharCount): a General number in at most nCharCount characters. */
function lcl_GetOutputString(fNumber: number, nCharCount: number): string {
  const EXP_LOWER_BOUND = 1.0e-4;
  const scientific = () => {
    // 1.000E+015 (one digit and the decimal point, and the two chars + nExpDigit for the exponential part, totalling 6 or 7).
    let fExp = Math.log10(Math.abs(fNumber));
    if (fExp < 0.0) fExp = 1.0 - fExp;
    const nCharFormat = 6 + (fExp >= 100.0 ? 1 : 0);
    let nPrec = nCharCount > nCharFormat ? nCharCount - nCharFormat : 0;
    if (nPrec && fNumber < 0) --nPrec; // Make room for the negative sign.
    nPrec = Math.min(nPrec, 14); // limit to 14 decimals.
    return fNumber.toExponential(nPrec).replace(/\.?0+e/, 'e').replace('e', 'E').replace(/E([+-])(\d)$/, 'E$10$2');
  };
  let fTestNum = fNumber;
  const bSign = fTestNum < 0;
  if (bSign) fTestNum = -fTestNum;
  if (fTestNum < EXP_LOWER_BOUND && fTestNum !== 0) return scientific();

  const fExp = fTestNum ? Math.log10(fTestNum) : 0;
  // Values < 1.0 always have one digit before the decimal point.
  const nDigitPre = fExp >= 0.0 ? Math.ceil(fExp) || 1 : 1;

  if (nDigitPre > 15) return scientific();

  let nPrec = nCharCount >= nDigitPre ? nCharCount - nDigitPre : 0;
  if (nPrec && bSign) --nPrec; // Subtract the negative sign.
  if (nPrec) --nPrec; // Subtract the decimal point.
  let s = fNumber.toFixed(Math.min(nPrec, 15));
  if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  if (s.length > nCharCount) return scientific();
  return s;
}

/** The colour of a border line style for the canvas dash pattern. */
function lcl_Dash(style: SvxBorderLine['style'], w: number): number[] {
  switch (style) {
    case 'dotted': return [w, w];
    case 'dashed': case 'fine-dashed': return [3 * w, 2 * w];
    case 'dash-dot': return [3 * w, w, w, w];
    case 'dash-dot-dot': return [3 * w, w, w, w, w, w];
    default: return [];
  }
}

export class ScOutputData {
  readonly mpDev: ScRenderContext;
  readonly meType: ScOutputType;
  readonly mpRowInfo: RowInfo[];
  readonly mnArrCount: SCSIZE;
  readonly mpDoc: ScDocument;
  readonly mnTab: SCTAB;
  /** Start of the block in pixels */
  readonly mnScrX: number;
  readonly mnScrY: number;
  /** Size of the block in pixels */
  mnScrW = 0;
  mnScrH = 0;
  readonly mnX1: SCCOL;
  readonly mnY1: SCROW;
  readonly mnX2: SCCOL;
  readonly mnY2: SCROW;
  /** the visible part (without the columns and rows FillInfo was asked for before mnX1) */
  readonly mnVisX1: SCCOL;
  readonly mnVisY1: SCROW;
  readonly mnVisX2: SCCOL;
  readonly mnVisY2: SCROW;
  readonly mnPPTX: number;
  readonly mnPPTY: number;
  readonly mpMeasurer: TextMeasurer;

  maGridColor = '#e0e0e0';
  /** The size of a device pixel in output units (pDev->PixelToLogic(Size(1,1))): grid lines are this wide. */
  mnOneX = 1;
  mnOneY = 1;
  /** The document's background (svtools DOCCOLOR). */
  maDocColor = '#ffffff';
  /** The image of an icon set's icon by its name (ScIconSetFormat::getBitmap), null while it loads. */
  mpIconSetBitmap: ((sName: string) => CanvasImageSource | null) | null = null;
  /** The view's zoom (maZoomX), for the size of the note marks. */
  maZoomX = 1;
  /** The comment indicator's colour (svtools::CALCCOMMENTS) and the grid colour around it (svtools::CALCGRID). */
  maCommentColor = '#bf819e';
  maCommentLineColor = '#cccccc';
  mbShowNullValues = true;
  mbShowFormulas = false;
  mbSyntaxMode = false;
  private mxValueColor: string | null = null;
  private mxTextColor: string | null = null;
  private mxFormulaColor: string | null = null;
  mbMarkClipped = false;
  mbAnyClipped = false;
  mbTabProtected: boolean;
  mbLayoutRTL: boolean;
  mbEditMode = false;
  /** The page break mode: the cells outside the print ranges are gray. */
  mbPagebreakMode = false;
  mnEditCol: SCCOL = 0;
  mnEditRow: SCROW = 0;

  constructor(
    pNewDev: ScRenderContext, eNewType: ScOutputType, rNewInfo: ScTableInfo, pNewDoc: ScDocument, nNewTab: SCTAB,
    nNewScrX: number, nNewScrY: number, nNewX1: SCCOL, nNewY1: SCROW, nNewX2: SCCOL, nNewY2: SCROW,
    nPixelPerTwipsX: number, nPixelPerTwipsY: number, pMeasurer: TextMeasurer,
  ) {
    this.mpDev = pNewDev;
    this.meType = eNewType;
    this.mpRowInfo = rNewInfo.mpRowInfo;
    this.mnArrCount = rNewInfo.mnArrCount;
    this.mpDoc = pNewDoc;
    this.mnTab = nNewTab;
    this.mnScrX = nNewScrX;
    this.mnScrY = nNewScrY;
    this.mnX1 = nNewX1;
    this.mnY1 = nNewY1;
    this.mnX2 = nNewX2;
    this.mnY2 = nNewY2;
    this.mnVisX1 = nNewX1;
    this.mnVisY1 = nNewY1;
    this.mnVisX2 = nNewX2;
    this.mnVisY2 = nNewY2;
    this.mnPPTX = nPixelPerTwipsX;
    this.mnPPTY = nPixelPerTwipsY;
    this.mpMeasurer = pMeasurer;
    this.mbTabProtected = pNewDoc.IsTabProtected(nNewTab);
    this.mbLayoutRTL = pNewDoc.IsLayoutRTL(nNewTab);

    // always needed, so call at the end of the constructor
    this.SetCellRotations();
  }

  /** The block's size from the row heights and column widths (upstream computes it in the constructor). */
  private SetCellRotations(): void {
    this.mnScrW = 0;
    for (let nX = this.mnVisX1; nX <= this.mnVisX2; nX++) this.mnScrW += this.mpRowInfo[0]!.basicCellInfo(nX).nWidth;
    this.mnScrH = 0;
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) this.mnScrH += this.mpRowInfo[nArrY]!.nHeight;
  }

  SetGridColor(rColor: string): void { this.maGridColor = rColor; }

  /** SetPagebreakMode: marks the cells of the print ranges (bPrinted); the others are drawn gray. */
  SetPagebreakMode(pPageData: ScPageBreakData | null): void {
    this.mbPagebreakMode = true;
    if (!pPageData) return; // not yet initialized -> everything "not printed"

    // mark printed range
    // (everything in FillInfo is already initialized to sal_False)

    const nRangeCount = pPageData.GetCount();
    for (let nPos = 0; nPos < nRangeCount; nPos++) {
      const aRange = pPageData.GetData(nPos).GetPrintRange();

      const nStartX = Math.max(aRange.aStart.Col(), this.mnX1);
      const nEndX = Math.min(aRange.aEnd.Col(), this.mnX2);
      const nStartY = Math.max(aRange.aStart.Row(), this.mnY1);
      const nEndY = Math.min(aRange.aEnd.Row(), this.mnY2);

      for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
        const pThisRowInfo = this.mpRowInfo[nArrY]!;
        if (pThisRowInfo.bChanged && pThisRowInfo.nRowNo >= nStartY && pThisRowInfo.nRowNo <= nEndY) {
          for (let nX = nStartX; nX <= nEndX; nX++) pThisRowInfo.cellInfo(nX).bPrinted = true;
        }
      }
    }
  }
  SetMarkClipped(bSet: boolean): void { this.mbMarkClipped = bSet; }
  SetShowNullValues(bSet: boolean): void { this.mbShowNullValues = bSet; }
  SetShowFormulas(bSet: boolean): void { this.mbShowFormulas = bSet; }
  /** View > Value Highlighting; the colours are the default ones of svtools' ColorConfig
      (CALCVALUE, CALCTEXT, CALCFORMULA; the second set for a dark document background). */
  /** The misspelled words of the cells, for automatic spell checking (null: none shown). */
  mpSpellCheckCxt: SpellCheckContext | null = null;
  /** Where the URL fields were painted (for the grid window's clicks), when collected. */
  mpShownLinks: ScShownLink[] | null = null;
  SetShownLinks(p: ScShownLink[] | null): void { this.mpShownLinks = p; }
  SetSpellCheckContext(pCxt: SpellCheckContext | null): void { this.mpSpellCheckCxt = pCxt; }

  /**
   * The wavy lines under a line's misspelled words (the edit engine's DrawWavyLine in
   * COL_LIGHTRED): `nOffset` is the line's start in its paragraph, the ranges are the paragraph's.
   */
  private PaintMisspellings(nCellX: SCCOL, nCellY: SCROW, nPara: number, nLineStart: number, nLineEnd: number, aRanges: readonly { mnStart: number; mnEnd: number }[], aFont: FontDesc, fnX: (nParaPos: number) => number, nBaseY: number): void {
    const ctx = this.mpDev;
    const m = this.mpMeasurer.GetFontMetric(aFont);
    // the wave just below the baseline, within the descent (a cell's row is barely higher than its text)
    const nAmp = Math.max(2, Math.round(this.mnPPTY * 30)); // the wave's height: 1.5 points, two pixels at least
    const nY = Math.round(nBaseY) + Math.max(1, Math.min(Math.round(m.descent * this.mnPPTY) - nAmp, 2));
    ctx.save();
    ctx.strokeStyle = '#ff0000';
    ctx.lineWidth = 1;
    for (const r of aRanges) {
      const nStart = Math.max(nLineStart, r.mnStart), nEnd = Math.min(nLineEnd, r.mnEnd);
      if (nEnd <= nStart) continue;
      const x1 = fnX(nStart), x2 = fnX(nEnd);
      // where the word is, for the spelling popup's hit test
      this.mpSpellCheckCxt?.addShownWord({ nCol: nCellX, nRow: nCellY, nPara, nStart: r.mnStart, nEnd: r.mnEnd, nLeft: x1, nRight: x2, nTop: nBaseY - m.ascent * this.mnPPTY, nBottom: nY + nAmp });
      ctx.beginPath();
      ctx.moveTo(x1, nY);
      for (let x = x1, i = 0; x < x2; i++) {
        x = Math.min(x2, x + nAmp);
        ctx.lineTo(x, nY + (i % 2 === 0 ? nAmp : 0));
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** The misspelled words of a paragraph of a cell (empty when spell checking is off). */
  private MisspellRangesOf(nCellX: SCCOL, nCellY: SCROW, nPara: number): readonly { mnStart: number; mnEnd: number }[] {
    if (!this.mpSpellCheckCxt || this.meType !== ScOutputType.OUTTYPE_WINDOW) return [];
    const pRanges = this.mpSpellCheckCxt.getMisspellRanges(nCellX, nCellY).mpRanges;
    return pRanges?.find((r) => r.mnParagraph === nPara)?.maRanges ?? [];
  }

  SetSyntaxMode(bNewMode: boolean): void {
    this.mbSyntaxMode = bNewMode;
    if (bNewMode && !this.mxValueColor) {
      const bDark = IsDark(this.maDocColor);
      this.mxValueColor = bDark ? '#729fcf' : '#0000ff';
      this.mxTextColor = bDark ? '#eeeeee' : '#000000';
      this.mxFormulaColor = bDark ? '#77bc65' : '#008000';
    }
  }
  /** The colour of a cell's text in syntax mode (SetSyntaxColor and SetEditSyntaxColor), or null
      for an empty cell. */
  SetSyntaxColor(rCell: ScRefCellValue): string | null {
    switch (rCell.getType()) {
      case CELLTYPE_VALUE: return this.mxValueColor;
      case CELLTYPE_STRING: case CELLTYPE_EDIT: return this.mxTextColor;
      case CELLTYPE_FORMULA: return this.mxFormulaColor;
      default: return null;
    }
  }
  SetEditCell(nCol: SCCOL, nRow: SCROW): void {
    this.mnEditCol = nCol;
    this.mnEditRow = nRow;
    this.mbEditMode = true;
  }

  /** The width of a column in output units, from the row info or the document. */
  private ColWidth(nCol: SCCOL): number {
    if (this.mpRowInfo[0]!.hasBasicCellInfo(nCol) && nCol <= this.mnX2) return this.mpRowInfo[0]!.basicCellInfo(nCol).nWidth;
    return Math.trunc(this.mpDoc.GetColWidth(nCol, this.mnTab) * this.mnPPTX);
  }

  // --- output.cxx ---------------------------------------------------------------------------

  /** The grid lines (bGrid), and the page breaks as dashed lines in their colours (bPage). */
  DrawGrid(bGrid: boolean, bPage: boolean): void {
    const ctx = this.mpDev;
    const nOneX = this.mnOneX, nOneY = this.mnOneY;
    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;
    const nSignedOneX = nOneX * nLayoutSign;
    let nBreak: ScBreakType = ScBreakType.NONE;
    let nBreakOld: ScBreakType = ScBreakType.NONE;

    let bDashed = false;

    if (this.mbPagebreakMode) bPage = false; // no "normal" breaks over the whole width/height

    const aPageColor = this.meType === ScOutputType.OUTTYPE_WINDOW ? CALCPAGEBREAKAUTOMATIC : this.maGridColor;
    const aManualColor = this.meType === ScOutputType.OUTTYPE_WINDOW ? CALCPAGEBREAKMANUAL : this.maGridColor;

    ctx.fillStyle = this.maGridColor;
    // ScGridMerger::AddVerLine and AddHorLine
    const nDash = PAGEBREAK_LINE_DASH_LEN_PIXEL, nDashStep = nDash + PAGEBREAK_LINE_DISTANCE_PIXEL;
    const AddVerLine = (nX: number, nY1: number, nY2: number) => {
      const nEnd = nY2 + nOneY;
      if (!bDashed) ctx.fillRect(nX, nY1, nOneX, nEnd - nY1);
      else for (let y = nY1; y < nEnd; y += nDashStep) ctx.fillRect(nX, y, nOneX, Math.min(nDash, nEnd - y));
    };
    const AddHorLine = (nX1: number, nX2: number, nY: number) => {
      const nStart = Math.min(nX1, nX2), nEnd = Math.max(nX1, nX2) + nOneX;
      if (!bDashed) ctx.fillRect(nStart, nY, nEnd - nStart, nOneY);
      else for (let x = nStart; x < nEnd; x += nDashStep) ctx.fillRect(x, nY, Math.min(nDash, nEnd - x), nOneY);
    };
    /** The line's colour and style when the kind of break changed. */
    const SetBreak = () => {
      if (nBreak === nBreakOld) return;
      if (nBreak) {
        ctx.fillStyle = nBreak & ScBreakType.Manual ? aManualColor : aPageColor;
        bDashed = true;
      } else {
        ctx.fillStyle = this.maGridColor;
        bDashed = false;
      }
      nBreakOld = nBreak;
    };

    // vertical lines

    let nPosX = this.mnScrX;
    if (this.mbLayoutRTL) nPosX += this.mnScrW - nOneX;

    for (let nX = this.mnX1; nX <= this.mnX2; nX++) {
      const nWidth = this.mpRowInfo[0]!.basicCellInfo(nX).nWidth;
      if (nWidth) {
        nPosX += nWidth * nLayoutSign;

        if (bPage) {
          // Search also in hidden part for page breaks
          nBreak = ScBreakType.NONE;
          for (let nCol = nX + 1; nCol <= this.mpDoc.MaxCol(); ++nCol) {
            nBreak = this.mpDoc.HasColBreak(nCol, this.mnTab);
            if (nBreak !== ScBreakType.NONE || !this.mpDoc.ColHidden(nCol, this.mnTab)) break;
          }
          SetBreak();
        }

        const bDraw = bGrid || nBreakOld !== ScBreakType.NONE; // simple grid only if set that way
        if (!bDraw) continue;

        const nWidthXplus1 = this.mpRowInfo[0]!.basicCellInfo(nX + 1).nWidth;
        let bSingle = false; //! get into Fillinfo !!!!!
        if (nX < this.mpDoc.MaxCol()) {
          bSingle = nWidthXplus1 === 0;
          for (let nArrY = 1; nArrY + 1 < this.mnArrCount && !bSingle; nArrY++) {
            if (this.mpRowInfo[nArrY]!.cellInfo(nX + 1).bHOverlapped) bSingle = true;
            if (this.mpRowInfo[nArrY]!.cellInfo(nX).bHideGrid) bSingle = true;
          }
        }

        if (nX < this.mpDoc.MaxCol() && bSingle) {
          let nVisX = nX + 1;
          while (nVisX < this.mpDoc.MaxCol() && !this.mpDoc.GetColWidth(nVisX, this.mnTab)) ++nVisX;

          let nPosY = this.mnScrY;
          for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
            const pThisRowInfo = this.mpRowInfo[nArrY]!;
            const nNextY = nPosY + pThisRowInfo.nHeight;

            let bHOver = pThisRowInfo.cellInfo(nX).bHideGrid;
            if (!bHOver) {
              if (nWidthXplus1) bHOver = pThisRowInfo.cellInfo(nX + 1).bHOverlapped;
              else {
                if (nVisX <= this.mnX2) bHOver = pThisRowInfo.cellInfo(nVisX).bHOverlapped;
                else bHOver = (this.mpDoc.GetPattern(nVisX, pThisRowInfo.nRowNo, this.mnTab).GetItem('ATTR_MERGE_FLAG') & ScMF.Hor) !== 0;
                if (bHOver) bHOver = (this.mpDoc.GetPattern(nX + 1, pThisRowInfo.nRowNo, this.mnTab).GetItem('ATTR_MERGE_FLAG') & ScMF.Hor) !== 0;
              }
            }

            if (pThisRowInfo.bChanged && !bHOver) AddVerLine(nPosX - nSignedOneX, nPosY, nNextY - nOneY);
            nPosY = nNextY;
          }
        } else AddVerLine(nPosX - nSignedOneX, this.mnScrY, this.mnScrY + this.mnScrH - nOneY);
      }
    }

    // horizontal lines

    // below the last break no row needs to be looked at, which matters for large hidden segments
    let nLastRowBreak = -1;
    if (bPage) for (const nRow of this.mpDoc.GetAllRowBreaks(this.mnTab, true, true)) nLastRowBreak = Math.max(nLastRowBreak, nRow);

    let nPosY = this.mnScrY;
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
      const nArrYplus1 = nArrY + 1;
      const nY = this.mpRowInfo[nArrY]!.nRowNo;
      const nYplus1 = nY + 1;
      nPosY += this.mpRowInfo[nArrY]!.nHeight;

      if (this.mpRowInfo[nArrY]!.bChanged) {
        if (bPage) {
          nBreak = ScBreakType.NONE;
          for (let i = nYplus1; i <= nLastRowBreak; ++i) {
            nBreak = this.mpDoc.HasRowBreak(i, this.mnTab);
            if (nBreak !== ScBreakType.NONE || !this.mpDoc.RowHidden(i, this.mnTab)) break;
          }
          SetBreak();
        }

        const bDraw = bGrid || nBreakOld !== ScBreakType.NONE; // simple grid only if set so
        if (!bDraw) continue;

        const bNextYisNextRow = this.mpRowInfo[nArrYplus1]!.nRowNo === nYplus1;
        let bSingle = !bNextYisNextRow; // Hidden
        for (let i = this.mnX1; i <= this.mnX2 && !bSingle; i++) {
          if (this.mpRowInfo[nArrYplus1]!.cellInfo(i).bVOverlapped) bSingle = true;
        }

        if (bSingle && nY < this.mpDoc.MaxRow()) {
          const nVisY = this.mpRowInfo[nArrYplus1]!.nRowNo;

          let nPosX2 = this.mnScrX;
          if (this.mbLayoutRTL) nPosX2 += this.mnScrW - nOneX;

          for (let i = this.mnX1; i <= this.mnX2; i++) {
            const nNextX = nPosX2 + this.mpRowInfo[0]!.basicCellInfo(i).nWidth * nLayoutSign;
            if (nNextX !== nPosX2) {
              // visible
              let bVOver: boolean;
              if (bNextYisNextRow) bVOver = this.mpRowInfo[nArrYplus1]!.cellInfo(i).bVOverlapped;
              else {
                bVOver = (this.mpDoc.GetPattern(i, nYplus1, this.mnTab).GetItem('ATTR_MERGE_FLAG') & ScMF.Ver) !== 0
                  && (this.mpDoc.GetPattern(i, nVisY, this.mnTab).GetItem('ATTR_MERGE_FLAG') & ScMF.Ver) !== 0;
              }

              if (!bVOver) AddHorLine(nPosX2, nNextX - nSignedOneX, nPosY - nOneY);
            }
            nPosX2 = nNextX;
          }
        } else AddHorLine(this.mnScrX, this.mnScrX + this.mnScrW - nOneX, nPosY - nOneY);
      }
    }
  }

  /** The document's background colour over the whole block. */
  DrawDocumentBackground(): void {
    const ctx = this.mpDev;
    ctx.fillStyle = this.maDocColor;
    ctx.fillRect(this.mnScrX, this.mnScrY, this.mnScrW, this.mnScrH);
  }

  DrawBackground(): void {
    const ctx = this.mpDev;
    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;

    let nPosY = this.mnScrY;

    // iterate through the rows to show
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
      const pThisRowInfo = this.mpRowInfo[nArrY]!;
      const nRowHeight = pThisRowInfo.nHeight;

      if (pThisRowInfo.bChanged && (!pThisRowInfo.bEmptyBack || this.mbPagebreakMode)) {
        let nPosX = this.mnScrX;
        if (this.mbLayoutRTL) nPosX += this.mnScrW - 1;

        let nMergedCols = 1;
        let nOldMerged = 0;
        for (let nX = this.mnX1; nX + nMergedCols <= this.mnX2 + 1; nX += nOldMerged) {
          const pInfo = pThisRowInfo.cellInfo(nX - 1 + nMergedCols);

          nOldMerged = nMergedCols;

          let nNewPosX = nPosX;
          // extend for all merged cells
          nMergedCols = 1;
          if (pInfo.bMerged && pInfo.pPatternAttr) {
            const pMerge = pInfo.getPatternAttr()!.GetItem('ATTR_MERGE');
            nMergedCols = Math.max(1, pMerge.nColMerge);
          }

          for (let nMerged = 0; nMerged < nMergedCols; ++nMerged) {
            const nCol = nX + nOldMerged + nMerged;
            if (nCol > this.mnX2 + 2) break;
            nNewPosX += this.mpRowInfo[0]!.basicCellInfo(nCol - 1).nWidth * nLayoutSign;
          }

          if (nNewPosX === nPosX) continue; // Zero width, no need to draw.

          let pBackground = pInfo.maBackground;
          if (this.mbPagebreakMode && !pInfo.bPrinted) pBackground = PROTECTED_BACKGROUND;
          // a colour scale's colour comes before the background (drawCells)
          const pColor = pInfo.mxColorScale;
          // The rectangle covers the grid lines around the cell (one pixel above and left).
          const x1 = Math.min(nPosX, nNewPosX) - 1, x2 = Math.max(nPosX, nNewPosX) - 1;
          if (pColor ?? pBackground) {
            ctx.fillStyle = (pColor ?? pBackground)!;
            ctx.fillRect(x1, nPosY - 1, x2 - x1 + 1, nRowHeight + 1);
          }
          const aRect = new Rect(x1, nPosY - 1, x2, nPosY + nRowHeight - 1);
          if (pInfo.pDataBar) drawDataBars(ctx, pInfo.pDataBar, aRect, this.mnOneX, this.mnOneY);
          if (pInfo.pIconSet) drawIconSets(ctx, pInfo.pIconSet, aRect, this.mnOneX, this.mnOneY, this.mnPPTY, this.mpIconSetBitmap);

          nPosX = nNewPosX;
        }
      }
      nPosY += nRowHeight;
    }
  }

  /**
   * The cell borders: each cell's lines along its edges, centred on the grid line, at least a pixel
   * wide; double lines as two lines (reduced from svx::frame::Array's merged borders).
   */
  DrawFrame(): void {
    const ctx = this.mpDev;
    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;
    const toPx = (w: number) => Math.max(1, Math.round(w * this.mnPPTX));
    const line = (l: SvxBorderLine, x1: number, y1: number, x2: number, y2: number, bHor: boolean) => {
      const w = toPx(l.width);
      ctx.fillStyle = l.color || '#000000';
      ctx.strokeStyle = l.color || '#000000';
      const dash = lcl_Dash(l.style, w);
      if (l.style === 'double' || l.style === 'double-thin' || l.style === 'thin-thick' || l.style === 'thick-thin') {
        const o = Math.max(1, Math.round(w / 2));
        if (bHor) { ctx.fillRect(x1, y1 - o, x2 - x1 + 1, 1); ctx.fillRect(x1, y1 + o, x2 - x1 + 1, 1); }
        else { ctx.fillRect(x1 - o, y1, 1, y2 - y1 + 1); ctx.fillRect(x1 + o, y1, 1, y2 - y1 + 1); }
        return;
      }
      const off = Math.floor((w - 1) / 2);
      if (!dash.length) {
        if (bHor) ctx.fillRect(x1 - off, y1 - off, x2 - x1 + 1 + 2 * off, w);
        else ctx.fillRect(x1 - off, y1 - off, w, y2 - y1 + 1 + 2 * off);
        return;
      }
      ctx.save();
      ctx.lineWidth = w;
      ctx.setLineDash(dash);
      ctx.beginPath();
      if (bHor) { ctx.moveTo(x1, y1 + w / 2 - off); ctx.lineTo(x2 + 1, y1 + w / 2 - off); }
      else { ctx.moveTo(x1 + w / 2 - off, y1); ctx.lineTo(x1 + w / 2 - off, y2 + 1); }
      ctx.stroke();
      ctx.restore();
    };
    const diag = (l: SvxBorderLine, x1: number, y1: number, x2: number, y2: number) => {
      ctx.save();
      ctx.strokeStyle = l.color || '#000000';
      ctx.lineWidth = toPx(l.width);
      ctx.setLineDash(lcl_Dash(l.style, toPx(l.width)));
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.restore();
    };

    let nPosY = this.mnScrY;
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
      const pThisRowInfo = this.mpRowInfo[nArrY]!;
      let nPosX = this.mnScrX;
      if (this.mbLayoutRTL) nPosX += this.mnScrW - 1;
      for (let nX = this.mnX1; nX <= this.mnX2; nX++) {
        const nWidth = this.mpRowInfo[0]!.basicCellInfo(nX).nWidth;
        const pInfo = pThisRowInfo.cellInfo(nX);
        if (nWidth && !pInfo.bHOverlapped && !pInfo.bVOverlapped) {
          let nW = nWidth, nH = pThisRowInfo.nHeight;
          if (pInfo.bMerged && pInfo.pPatternAttr) {
            // a merged cell's borders go around the merged area
            const pMerge = pInfo.pPatternAttr.GetItem('ATTR_MERGE');
            for (let i = 1; i < pMerge.nColMerge; i++) nW += this.ColWidth(nX + i);
            for (let i = 1; i < pMerge.nRowMerge; i++) nH += Math.trunc(this.mpDoc.GetRowHeight(pThisRowInfo.nRowNo + i, this.mnTab) * this.mnPPTY);
          }
          const xL = this.mbLayoutRTL ? nPosX - nW : nPosX - 1, xR = this.mbLayoutRTL ? nPosX - 1 : nPosX + nW - 1;
          const yT = nPosY - 1, yB = nPosY + nH - 1;
          const box = pInfo.pLinesAttr;
          if (box) {
            if (box.top) line(box.top, xL, yT, xR, yT, true);
            if (box.bottom) line(box.bottom, xL, yB, xR, yB, true);
            if (box.left) line(box.left, xL, yT, xL, yB, false);
            if (box.right) line(box.right, xR, yT, xR, yB, false);
          }
          if (pInfo.mpTLBRLine) diag(pInfo.mpTLBRLine, xL, yT, xR, yB);
          if (pInfo.mpBLTRLine) diag(pInfo.mpBLTRLine, xL, yB, xR, yT);
        }
        nPosX += nWidth * nLayoutSign;
      }
      nPosY += pThisRowInfo.nHeight;
    }
  }

  //TODO: moggi Need to check if this can't be written simpler
  DrawNoteMarks(): void {
    const ctx = this.mpDev;
    let nInitPosX = this.mnScrX;
    if (this.mbLayoutRTL) nInitPosX += this.mnScrW - 1; // always in pixels
    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;

    let nPosY = this.mnScrY - 1;
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
      const pThisRowInfo = this.mpRowInfo[nArrY]!;
      if (pThisRowInfo.bChanged) {
        let nPosX = nInitPosX;
        for (let nX = this.mnX1; nX <= this.mnX2; nX++) {
          const pInfo = pThisRowInfo.cellInfo(nX);
          let bIsMerged = false;

          if (nX === this.mnX1 && pInfo.bHOverlapped && !pInfo.bVOverlapped) {
            // find start of merged cell (upstream's ExtendOverlapped, whose result is not used)
            bIsMerged = true;
          }

          if (!this.mpDoc.ColHidden(nX, this.mnTab) && this.mpDoc.GetNote(nX, this.mpRowInfo[nArrY]!.nRowNo, this.mnTab)
            && (bIsMerged || (!pInfo.bHOverlapped && !pInfo.bVOverlapped))) {
            ctx.strokeStyle = this.maCommentLineColor;
            ctx.fillStyle = this.maCommentColor;

            let nMarkX = nPosX + (this.mpRowInfo[0]!.basicCellInfo(nX).nWidth - 1) * nLayoutSign;
            if (bIsMerged || pInfo.bMerged) {
              //  if merged, add widths of all cells
              let nNextX = nX + 1;
              while (nNextX <= this.mnX2 + 1 && pThisRowInfo.cellInfo(nNextX).bHOverlapped) {
                nMarkX += this.mpRowInfo[0]!.basicCellInfo(nNextX).nWidth * nLayoutSign;
                ++nNextX;
              }
            }
            // DPI/ZOOM 100/100 => 6, 100/50 => 4.5, 100/150 => 7.5
            // DPI/ZOOM 150/100 => 7.5, 150/50 => 6, 150/150 => 9
            // (Office.Calc/Content/Display/NoteIndicator is 0: the size is calculated dynamically)
            const fSize = this.maZoomX * 3 + 3;
            const nSize = Math.trunc(fSize);
            const aPoints = [
              { X: this.mbLayoutRTL ? nMarkX + nSize : nMarkX - nSize, Y: nPosY },
              { X: nMarkX, Y: nPosY },
              { X: nMarkX, Y: nPosY + nSize },
            ];

            if (this.mbLayoutRTL ? (nMarkX >= 0) : (nMarkX < this.mnScrX + this.mnScrW)) {
              ctx.beginPath();
              ctx.moveTo(aPoints[0]!.X + 0.5, aPoints[0]!.Y + 0.5);
              ctx.lineTo(aPoints[1]!.X + 0.5, aPoints[1]!.Y + 0.5);
              ctx.lineTo(aPoints[2]!.X + 0.5, aPoints[2]!.Y + 0.5);
              ctx.closePath();
              ctx.fill();
              ctx.lineWidth = 1;
              ctx.stroke();
            }
          }

          nPosX += this.mpRowInfo[0]!.basicCellInfo(nX).nWidth * nLayoutSign;
        }
      }
      nPosY += pThisRowInfo.nHeight;
    }
  }

  DrawClipMarks(): void {
    if (!this.mbAnyClipped) return;
    const ctx = this.mpDev;
    // svtools::CALCTEXTOVERFLOW
    ctx.fillStyle = '#ff0000';
    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;
    let nPosY = this.mnScrY;
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
      const pThisRowInfo = this.mpRowInfo[nArrY]!;
      let nPosX = this.mnScrX;
      if (this.mbLayoutRTL) nPosX += this.mnScrW - 1;
      for (let nX = this.mnX1; nX <= this.mnX2; nX++) {
        const pInfo = pThisRowInfo.cellInfo(nX);
        const nOutWidth = this.mpRowInfo[0]!.basicCellInfo(nX).nWidth;
        if (pInfo.nClipMark !== ScClipMark.NONE && nOutWidth) {
          const nStartPosX = this.mbLayoutRTL ? nPosX - nOutWidth + 1 : nPosX;
          const nOutHeight = pThisRowInfo.nHeight;
          const nMarkPixel = Math.trunc(SC_CLIPMARK_SIZE * this.mnPPTX);
          const nMiddle = nPosY + nOutHeight / 2;
          const nH = Math.min(nMarkPixel, nOutHeight / 2 - 1);
          if (pInfo.nClipMark & (this.mbLayoutRTL ? ScClipMark.Left : ScClipMark.Right)) {
            const x = nStartPosX + nOutWidth - 2;
            ctx.beginPath(); ctx.moveTo(x, nMiddle); ctx.lineTo(x - nH, nMiddle - nH); ctx.lineTo(x - nH, nMiddle + nH); ctx.closePath(); ctx.fill();
          }
          if (pInfo.nClipMark & (this.mbLayoutRTL ? ScClipMark.Right : ScClipMark.Left)) {
            const x = nStartPosX + 1;
            ctx.beginPath(); ctx.moveTo(x, nMiddle); ctx.lineTo(x + nH, nMiddle - nH); ctx.lineTo(x + nH, nMiddle + nH); ctx.closePath(); ctx.fill();
          }
        }
        nPosX += nOutWidth * nLayoutSign;
      }
      nPosY += pThisRowInfo.nHeight;
    }
  }

  // --- output2.cxx --------------------------------------------------------------------------

  GetMergeOrigin(nX: SCCOL, nY: SCROW, nArrY: SCSIZE, bVisRowChanged: boolean): { bDoMerge: boolean; rOverX: SCCOL; rOverY: SCROW } {
    let bDoMerge = false;
    const bIsLeft = nX === this.mnVisX1;
    const bIsTop = nY === this.mnVisY1 || bVisRowChanged;

    let bHOver: boolean;
    let bVOver: boolean;
    let bHidden: boolean;

    if (!this.mpDoc.ColHidden(nX, this.mnTab) && nX >= this.mnX1 && nX <= this.mnX2 && !this.mpDoc.RowHidden(nY, this.mnTab) && nY >= this.mnY1 && nY <= this.mnY2) {
      const pInfo = this.mpRowInfo[nArrY]!.cellInfo(nX);
      bHOver = pInfo.bHOverlapped;
      bVOver = pInfo.bVOverlapped;
    } else {
      const nOverlap2 = this.mpDoc.GetPattern(nX, nY, this.mnTab).GetItem('ATTR_MERGE_FLAG');
      bHOver = (nOverlap2 & ScMF.Hor) !== 0;
      bVOver = (nOverlap2 & ScMF.Ver) !== 0;
    }

    if (bHOver && bVOver) bDoMerge = bIsLeft && bIsTop;
    else if (bHOver) bDoMerge = bIsLeft;
    else if (bVOver) bDoMerge = bIsTop;

    let rOverX = nX;
    let rOverY = nY;

    while (bHOver) {
      // nY constant
      --rOverX;
      bHidden = this.mpDoc.ColHidden(rOverX, this.mnTab);
      if (!bDoMerge && !bHidden) return { bDoMerge: false, rOverX, rOverY };

      if (rOverX >= this.mnX1 && !bHidden) {
        bHOver = this.mpRowInfo[nArrY]!.cellInfo(rOverX).bHOverlapped;
        bVOver = this.mpRowInfo[nArrY]!.cellInfo(rOverX).bVOverlapped;
      } else {
        const nOverlap = this.mpDoc.GetPattern(rOverX, rOverY, this.mnTab).GetItem('ATTR_MERGE_FLAG');
        bHOver = (nOverlap & ScMF.Hor) !== 0;
        bVOver = (nOverlap & ScMF.Ver) !== 0;
      }
    }

    while (bVOver) {
      --rOverY;
      bHidden = this.mpDoc.RowHidden(rOverY, this.mnTab);
      if (!bDoMerge && !bHidden) return { bDoMerge: false, rOverX, rOverY };

      if (nArrY > 0) --nArrY; // local copy !

      if (rOverX >= this.mnX1 && rOverY >= this.mnY1 && !this.mpDoc.ColHidden(rOverX, this.mnTab) && !this.mpDoc.RowHidden(rOverY, this.mnTab) && this.mpRowInfo[nArrY]!.nRowNo === rOverY) {
        bVOver = this.mpRowInfo[nArrY]!.cellInfo(rOverX).bVOverlapped;
      } else {
        const nOverlap = this.mpDoc.GetPattern(rOverX, rOverY, this.mnTab).GetItem('ATTR_MERGE_FLAG');
        bVOver = (nOverlap & ScMF.Ver) !== 0;
      }
    }

    return { bDoMerge: true, rOverX, rOverY };
  }

  IsEmptyCellText(pThisRowInfo: RowInfo | null, nX: SCCOL, nY: SCROW): boolean {
    // pThisRowInfo may be NULL

    let bEmpty: boolean;
    if (pThisRowInfo && nX <= this.mnX2 && pThisRowInfo.hasBasicCellInfo(nX)) bEmpty = pThisRowInfo.basicCellInfo(nX).bEmptyCellText;
    else bEmpty = this.mpDoc.GetRefCellValue(new ScAddress(nX, nY, this.mnTab)).isEmpty();

    if (!bEmpty && (nX < this.mnX1 || nX > this.mnX2 || !pThisRowInfo)) {
      //  for the range mnX1..mnX2 in RowInfo, cell protection attribute is already evaluated
      //  into bEmptyCellText in ScDocument::FillInfo / lcl_HidePrint (printfun)

      if (this.mbTabProtected) {
        const pAttr = this.mpDoc.GetPattern(nX, nY, this.mnTab).GetItem('ATTR_PROTECTION');
        if (pAttr.bHideCell) bEmpty = true;
        else if (this.mbShowFormulas && pAttr.bHideFormula) {
          if (this.mpDoc.GetCellType(nX, nY, this.mnTab) === CELLTYPE_FORMULA) bEmpty = true;
        }
      }
    }
    return bEmpty;
  }

  GetVisibleCell(nCol: SCCOL, nRow: SCROW, nTabP: SCTAB): ScRefCellValue {
    const rCell = new ScRefCellValue(this.mpDoc.FetchTable(nTabP)?.GetCellData(nCol, nRow));
    if (!rCell.isEmpty() && this.IsEmptyCellText(null, nCol, nRow)) return new ScRefCellValue();
    return rCell;
  }

  IsAvailable(nX: SCCOL, nY: SCROW): boolean {
    //  apply the same logic here as in DrawStrings/DrawEdit:
    //  Stop at non-empty or merged or overlapped cell,
    //  where a note is empty as well as a cell that's hidden by protection settings

    const aCell = new ScRefCellValue(this.mpDoc.FetchTable(this.mnTab)?.GetCellData(nX, nY));
    if (!aCell.isEmpty() && !this.IsEmptyCellText(null, nX, nY)) return false;

    const pPattern = this.mpDoc.GetPattern(nX, nY, this.mnTab);
    return !(pPattern.IsMerged() || pPattern.IsOverlapped());
  }

  /**
   * nX, nArrY: loop variables from DrawStrings / DrawEdit; nPosX, nPosY: corresponding positions
   * for nX, nArrY; nCellX, nCellY: position of the cell that contains the text; nNeeded: Text
   * width, including margin; rPattern: cell format at nCellX, nCellY; nHorJustify: horizontal
   * alignment (visual) to determine which cells to use for long strings; bCellIsValue: if set,
   * don't extend into empty cells; bBreak: if set, don't extend, and don't set clip marks (but
   * rLeftClip/rRightClip is set); bOverwrite: if set, also extend into non-empty cells.
   */
  GetOutputArea(nX: SCCOL, nArrY: SCSIZE, nPosX: number, nPosY: number, nCellX: SCCOL, nCellY: SCROW, nNeeded: number, rPattern: ScPatternAttr,
    nHorJustify: SvxCellHorJustify, bCellIsValue: boolean, bBreak: boolean, bOverwrite: boolean): OutputAreaParam {
    //  rThisRowInfo may be for a different row than nCellY, is still used for clip marks
    const rThisRowInfo = this.mpRowInfo[nArrY]!;

    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;

    let nCellPosX = nPosX; // find nCellX position, starting at nX/nPosX
    let nCompCol = nX;
    while (nCellX > nCompCol) {
      nCellPosX += this.ColWidth(nCompCol) * nLayoutSign;
      ++nCompCol;
    }
    while (nCellX < nCompCol) {
      --nCompCol;
      nCellPosX -= this.ColWidth(nCompCol) * nLayoutSign;
    }

    let nCellPosY = nPosY; // find nCellY position, starting at nArrY/nPosY
    let nCompArr = nArrY;
    let nCompRow = this.mpRowInfo[nCompArr]!.nRowNo;
    while (nCellY > nCompRow) {
      if (nCompArr + 1 < this.mnArrCount) {
        nCellPosY += this.mpRowInfo[nCompArr]!.nHeight;
        ++nCompArr;
        nCompRow = this.mpRowInfo[nCompArr]!.nRowNo;
      } else {
        const nDocHeight = this.mpDoc.GetRowHeight(nCompRow, this.mnTab);
        if (nDocHeight) nCellPosY += Math.trunc(nDocHeight * this.mnPPTY);
        ++nCompRow;
      }
    }
    nCellPosY -= this.GetScaledRowHeight(nCellY, nCompRow - 1);

    const pMerge = rPattern.GetItem('ATTR_MERGE');
    const bMerged = pMerge.nColMerge > 1 || pMerge.nRowMerge > 1;
    const nMergeCols = pMerge.nColMerge || 1;
    const nMergeRows = pMerge.nRowMerge || 1;

    let nMergeSizeX = 0;
    for (let i = 0; i < nMergeCols; i++) nMergeSizeX += this.ColWidth(nCellX + i);
    let nMergeSizeY = 0;
    let nDirect = 0;
    if (rThisRowInfo.nRowNo === nCellY) {
      // take first row's height from row info
      nMergeSizeY += rThisRowInfo.nHeight;
      nDirect = 1; // skip in loop
    }
    // following rows always from document
    nMergeSizeY += this.GetScaledRowHeight(nCellY + nDirect, nCellY + nMergeRows - 1);

    --nMergeSizeX; // leave out the grid horizontally, also for alignment (align between grid lines)

    const rParam: OutputAreaParam = {
      maAlignRect: new Rect(), maClipRect: new Rect(), mnColWidth: nMergeSizeX, // store the actual column width.
      mnLeftClipLength: 0, mnRightClipLength: 0, mbLeftClip: false, mbRightClip: false,
    };

    // construct the rectangles using logical left/right values (justify is called at the end)

    // rAlignRect is the single cell or merged area, used for alignment.

    rParam.maAlignRect.SetLeft(nCellPosX);
    rParam.maAlignRect.SetRight(nCellPosX + (nMergeSizeX - 1) * nLayoutSign);
    rParam.maAlignRect.SetTop(nCellPosY);
    rParam.maAlignRect.SetBottom(nCellPosY + nMergeSizeY - 1);

    //  rClipRect is all cells that are used for output.
    //  For merged cells this is the same as rAlignRect, otherwise neighboring cells can also be used.

    rParam.maClipRect = rParam.maAlignRect.clone();
    if (nNeeded > nMergeSizeX) {
      const eHorJust = nHorJustify;

      const nMissing = nNeeded - nMergeSizeX;
      let nLeftMissing = 0;
      let nRightMissing = 0;
      switch (eHorJust) {
        case 'Left': nRightMissing = nMissing; break;
        case 'Right': nLeftMissing = nMissing; break;
        case 'Center':
          nLeftMissing = Math.trunc(nMissing / 2);
          nRightMissing = nMissing - nLeftMissing;
          break;
        default: break;
      }

      // nLeftMissing, nRightMissing are logical, eHorJust values are visual
      if (this.mbLayoutRTL) [nLeftMissing, nRightMissing] = [nRightMissing, nLeftMissing];

      let nRightX = nCellX;
      let nLeftX = nCellX;
      if (!bMerged && !bCellIsValue && !bBreak) {
        //  look for empty cells into which the text can be extended

        while (nRightMissing > 0 && nRightX < this.mpDoc.MaxCol() && (bOverwrite || this.IsAvailable(nRightX + 1, nCellY))) {
          ++nRightX;
          const nAdd = Math.trunc(this.mpDoc.GetColWidth(nRightX, this.mnTab) * this.mnPPTX);
          nRightMissing -= nAdd;
          rParam.maClipRect.AdjustRight(nAdd * nLayoutSign);

          if (rThisRowInfo.nRowNo === nCellY && nRightX >= this.mnX1 && nRightX <= this.mnX2) rThisRowInfo.cellInfo(nRightX - 1).bHideGrid = true;
        }

        while (nLeftMissing > 0 && nLeftX > 0 && (bOverwrite || this.IsAvailable(nLeftX - 1, nCellY))) {
          if (rThisRowInfo.nRowNo === nCellY && nLeftX >= this.mnX1 && nLeftX <= this.mnX2) rThisRowInfo.cellInfo(nLeftX - 1).bHideGrid = true;

          --nLeftX;
          const nAdd = Math.trunc(this.mpDoc.GetColWidth(nLeftX, this.mnTab) * this.mnPPTX);
          nLeftMissing -= nAdd;
          rParam.maClipRect.AdjustLeft(-(nAdd * nLayoutSign));
        }
      }

      //  Set flag and reserve space for clipping mark triangle,
      //  even if rThisRowInfo isn't for nCellY (merged cells).
      if (nRightMissing > 0 && this.mbMarkClipped && nRightX >= this.mnX1 && nRightX <= this.mnX2 && !bBreak && !bCellIsValue) {
        rThisRowInfo.cellInfo(nRightX).nClipMark |= ScClipMark.Right;
        this.mbAnyClipped = true;
        const nMarkPixel = Math.trunc(SC_CLIPMARK_SIZE * this.mnPPTX);
        rParam.maClipRect.AdjustRight(-(nMarkPixel * nLayoutSign));
      }
      if (nLeftMissing > 0 && this.mbMarkClipped && nLeftX >= this.mnX1 && nLeftX <= this.mnX2 && !bBreak && !bCellIsValue) {
        rThisRowInfo.cellInfo(nLeftX).nClipMark |= ScClipMark.Left;
        this.mbAnyClipped = true;
        const nMarkPixel = Math.trunc(SC_CLIPMARK_SIZE * this.mnPPTX);
        rParam.maClipRect.AdjustLeft(nMarkPixel * nLayoutSign);
      }

      rParam.mbLeftClip = nLeftMissing > 0;
      rParam.mbRightClip = nRightMissing > 0;
      rParam.mnLeftClipLength = nLeftMissing;
      rParam.mnRightClipLength = nRightMissing;
    } else {
      rParam.mbLeftClip = rParam.mbRightClip = false;
    }

    //  justify both rectangles for alignment calculation, use with DrawText etc.

    rParam.maAlignRect.Normalize();
    rParam.maClipRect.Normalize();
    return rParam;
  }

  /** ScDocument::GetScaledRowHeight: the pixel height of rows nStartRow..nEndRow. */
  private GetScaledRowHeight(nStartRow: SCROW, nEndRow: SCROW): number {
    let n = 0;
    for (let nRow = nStartRow; nRow <= nEndRow;) {
      const r = this.mpDoc.GetRowHeightRun(nRow, this.mnTab);
      const nLast = Math.min(r.nEndRow, nEndRow);
      if (r.nHeight) n += Math.trunc(r.nHeight * this.mnPPTY) * (nLast - nRow + 1);
      nRow = nLast + 1;
    }
    return n;
  }

  /** Get left, right or centered alignment from RTL context (getAlignmentFromContext). */
  private static getAlignmentFromContext(eInHorJust: SvxCellHorJustify, bCellIsValue: boolean, rText: string, rPattern: ScPatternAttr, bLayoutRTL: boolean, bNumberFormatIsText: boolean): SvxCellHorJustify {
    const beginsWithRTLCharacter = (s: string) => /^[֐-ࣿיִ-﷿ﹰ-ﻼ]/.test(s);
    let eHorJustContext = eInHorJust;
    let bUseWritingDirection = false;
    if (eInHorJust === 'Standard') {
      // fdo#32530: Default alignment depends on value vs
      // string, and the direction of the 1st letter.
      if (beginsWithRTLCharacter(rText)) {
        if (bCellIsValue) eHorJustContext = bNumberFormatIsText ? 'Right' : 'Left';
        else eHorJustContext = 'Right';
      } else if (bCellIsValue) eHorJustContext = bNumberFormatIsText ? 'Left' : 'Right';
      else bUseWritingDirection = true;
    }

    if (bUseWritingDirection || eInHorJust === 'Block' || eInHorJust === 'Repeat') {
      const nDirection = rPattern.GetItem('ATTR_WRITINGDIR');
      if (nDirection === 'Horizontal_LR_TB') eHorJustContext = 'Left';
      else if (nDirection === 'Environment') {
        // fdo#73588: The content of the cell must also begin with a RTL character to be right
        // aligned; otherwise, it should be left aligned.
        eHorJustContext = bLayoutRTL && beginsWithRTLCharacter(rText) ? 'Right' : 'Left';
      } else eHorJustContext = 'Right';
    }
    return eHorJustContext;
  }

  /** The cells whose text needs the edit engine, collected by DrawStrings for DrawEdit. */
  /** Rotated text among the visible cells (mrTabInfo.maArray.HasCellRotation). */
  private mbAnyRotated = false;
  private maEditCells: { nX: SCCOL; nArrY: SCSIZE; nPosX: number; nPosY: number; nCellX: SCCOL; nCellY: SCROW }[] = [];

  /** DrawStrings (LayoutStrings): the one-line texts of the block; the others are left for DrawEdit. */
  DrawStrings(): void {
    const aVars = new ScDrawStringsVars(this);

    const nInitPosX = this.mnScrX + (this.mbLayoutRTL ? this.mnScrW - 1 : 0);
    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;

    let nLastContentCol = this.mpDoc.MaxCol();
    if (this.mnX2 < this.mpDoc.MaxCol()) nLastContentCol = this.mpDoc.GetCellArea(this.mnTab).nEndCol;

    let nLoopStartX = this.mnX1;
    if (this.mnX1 > 0) --nLoopStartX; // start before mnX1 for rest of long text to the left

    let pOldPattern: ScPatternAttr | null = null;
    this.maEditCells = [];
    this.mbAnyRotated = false;

    let nPosY = this.mnScrY;
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
      const pThisRowInfo = this.mpRowInfo[nArrY]!;
      const nY = pThisRowInfo.nRowNo;
      if (pThisRowInfo.bChanged) {
        let nPosX = nInitPosX;
        if (nLoopStartX < this.mnX1) nPosX -= this.mpRowInfo[0]!.basicCellInfo(nLoopStartX).nWidth * nLayoutSign;
        let oFirstNonEmptyCellX: SCCOL | undefined;
        let oLastEmptyCellX: SCCOL | undefined;
        for (let nX = nLoopStartX; nX <= this.mnX2; nX++) {
          // LayoutStringsImpl
          const pInfo = pThisRowInfo.cellInfo(nX);
          let bEmpty = nX < this.mnX1 || pThisRowInfo.basicCellInfo(nX).bEmptyCellText;
          let nCellX = nX; // position where the cell really starts
          let nCellY = nY;
          let bDoCell = false;
          let bUseEditEngine = false;
          let bMergeEmpty = false;

          //  Part of a merged cell?

          const bOverlapped = pInfo.bHOverlapped || pInfo.bVOverlapped;
          if (bOverlapped) {
            bEmpty = true;

            const bVisChanged = !this.mpRowInfo[nArrY - 1]!.bChanged;
            const r = this.GetMergeOrigin(nX, nY, nArrY, bVisChanged);
            if (r.bDoMerge) {
              nCellX = r.rOverX;
              nCellY = r.rOverY;
              bDoCell = true;
            } else bMergeEmpty = true;
          }

          //  Is there a long text further to the left, that overlaps this region?

          if (bEmpty && !bMergeEmpty && nX < this.mnX1 && !bOverlapped) {
            if (oFirstNonEmptyCellX === undefined) {
              let nTempX = this.mnX1;
              while (nTempX > 0 && this.IsEmptyCellText(pThisRowInfo, nTempX, nY)) --nTempX;
              oFirstNonEmptyCellX = nTempX;
            }

            if (oFirstNonEmptyCellX < this.mnX1 && !this.IsEmptyCellText(pThisRowInfo, oFirstNonEmptyCellX, nY) &&
                !this.mpDoc.HasAttrib(oFirstNonEmptyCellX, nY, this.mnTab, this.mnX1, nY, this.mnTab, HasAttrFlags.Merged | HasAttrFlags.Overlapped)) {
              nCellX = oFirstNonEmptyCellX;
              bDoCell = true;
            }
          }

          //  Is there a long text further to the right, that overlaps this region?

          if (bEmpty && !bMergeEmpty && nX === this.mnX2 && !bOverlapped) {
            if (oLastEmptyCellX === undefined) {
              //  don't have to look further than nLastContentCol
              let nTempX = nX;
              while (nTempX < nLastContentCol && this.IsEmptyCellText(pThisRowInfo, nTempX, nY)) ++nTempX;
              oLastEmptyCellX = nTempX;
            }

            if (oLastEmptyCellX > nX && !this.IsEmptyCellText(pThisRowInfo, oLastEmptyCellX, nY) &&
                !this.mpDoc.HasAttrib(oLastEmptyCellX, nY, this.mnTab, nX, nY, this.mnTab, HasAttrFlags.Merged | HasAttrFlags.Overlapped)) {
              nCellX = oLastEmptyCellX;
              bDoCell = true;
            }
          }

          //  normal visible cell

          if (!bEmpty) bDoCell = true;

          //  don't output the cell that's being edited

          if (bDoCell && this.mbEditMode && nCellX === this.mnEditCol && nCellY === this.mnEditRow) bDoCell = false;

          // skip text in cell if data bar/icon set is set and only value selected
          if (bDoCell) {
            if (pInfo.pDataBar && !pInfo.pDataBar.mbShowValue) bDoCell = false;
            if (pInfo.pIconSet && !pInfo.pIconSet.mbShowValue) bDoCell = false;
          }

          //  output the cell text

          let aCell = new ScRefCellValue();
          if (bDoCell) {
            if (nCellY === nY && nCellX === nX && nCellX >= this.mnX1 && nCellX <= this.mnX2) aCell = pThisRowInfo.cellInfo(nCellX).maCell;
            else aCell = this.GetVisibleCell(nCellX, nCellY, this.mnTab); // get from document
            if (aCell.isEmpty()) bDoCell = false;
            else if (aCell.getType() === CELLTYPE_EDIT) bUseEditEngine = true;
          }

          let pPattern: ScPatternAttr | null = null;
          if (bDoCell && !bUseEditEngine) {
            if (nCellY === nY && nCellX >= this.mnX1 && nCellX <= this.mnX2) pPattern = pThisRowInfo.cellInfo(nCellX).getPatternAttr();
            if (!pPattern) pPattern = this.mpDoc.GetPattern(nCellX, nCellY, this.mnTab); // get from document

            if (aCell.hasNumeric() && pPattern.GetItem('ATTR_LINEBREAK')) {
              // Disable line break when the cell content is numeric.
              pPattern = pPattern.PutItems({ ATTR_LINEBREAK: false });
            }

            if (pPattern !== pOldPattern) {
              aVars.SetPattern(pPattern);
              pOldPattern = pPattern;
            }

            //  use edit engine for rotated text
            if (pPattern.GetItem('ATTR_ROTATE_VALUE') !== 0 || pPattern.GetItem('ATTR_STACKED')) bUseEditEngine = true;
          }
          // rotated text is drawn in DrawRotated
          if (bDoCell && bUseEditEngine && lcl_IsRotated(pPattern ?? this.mpDoc.GetPattern(nCellX, nCellY, this.mnTab))) {
            this.mbAnyRotated = true;
            bDoCell = bUseEditEngine = false;
          }
          if (bDoCell && !bUseEditEngine) {
            aVars.SetText(aCell);
            bUseEditEngine = aVars.HasEditCharacters();
          }
          let nTotalMargin = 0;
          let eOutHorJust: SvxCellHorJustify = 'Standard';
          let aAreaParam: OutputAreaParam | null = null;
          let bCellIsValue = false;
          if (bDoCell && !bUseEditEngine) {
            const eCellType = aCell.getType();
            bCellIsValue = eCellType === CELLTYPE_VALUE;
            if (eCellType === CELLTYPE_FORMULA) {
              const pFCell = aCell.getFormula()!;
              bCellIsValue = pFCell.IsRunning() || pFCell.IsValue();
            }

            const bNumberFormatIsText = GetType(aVars.GetResultValueFormat(), 'en-US') === SvNumFormatType.TEXT;
            eOutHorJust = ScOutputData.getAlignmentFromContext(aVars.GetHorJust(), bCellIsValue, aVars.GetString(), pPattern!, this.mbLayoutRTL, bNumberFormatIsText);

            let bBreak = aVars.GetLineBreak() || aVars.GetHorJust() === 'Block';
            // #i111387# #o11817313# tdf#121040 disable automatic line breaks for all number formats
            // Must be synchronized with ScColumn::GetNeededSize()
            if (bBreak && bCellIsValue && GetType(aVars.GetResultValueFormat(), 'en-US') === SvNumFormatType.NUMBER) bBreak = false;

            const bRepeat = aVars.IsRepeat() && !bBreak;
            const bShrink = aVars.IsShrink() && !bBreak && !bRepeat;

            nTotalMargin = Math.trunc(aVars.GetLeftTotal() * this.mnPPTX) + Math.trunc(aVars.GetMargin().right * this.mnPPTX);

            const nNeededWidth = aVars.GetTextSize().Width + nTotalMargin;

            // GetOutputArea gives justified rectangles
            aAreaParam = this.GetOutputArea(nX, nArrY, nPosX, nPosY, nCellX, nCellY, nNeededWidth, pPattern!, eOutHorJust, bCellIsValue || bRepeat || bShrink, bBreak, false);

            aVars.RepeatToFill(aAreaParam.mnColWidth - nTotalMargin);
            if (bShrink && (aAreaParam.mbLeftClip || aAreaParam.mbRightClip)) { // horizontal
              const nAvailable = aAreaParam.maAlignRect.GetWidth() - nTotalMargin;
              const nScaleSize = aVars.GetTextSize().Width; // without margin

              if (nAvailable > 0 && nScaleSize > 0) { // 0 if the text is empty (formulas, number formats)
                let nScale = Math.trunc((nAvailable * 100) / nScaleSize);

                aVars.SetShrinkScale(nScale);
                let nNewSize = aVars.GetTextSize().Width;

                let nShrinkAgain = 0;
                while (nNewSize > nAvailable && nShrinkAgain < SC_SHRINKAGAIN_MAX) {
                  // If the text is still too large, reduce the scale again by 10%, until it fits,
                  // at most 7 times (it's less than 50% of the calculated scale then).

                  nScale = Math.trunc((nScale * 9) / 10);
                  aVars.SetShrinkScale(nScale);
                  nNewSize = aVars.GetTextSize().Width;
                  ++nShrinkAgain;
                }
                // If even at half the size the font still isn't rendered smaller,
                // fall back to normal clipping (showing ### for numbers).
                if (nNewSize <= nAvailable) {
                  // Reset relevant parameters.
                  aAreaParam.mbLeftClip = aAreaParam.mbRightClip = false;
                  aAreaParam.mnLeftClipLength = aAreaParam.mnRightClipLength = 0;
                }

                pOldPattern = null;
              }
            }

            //  use edit engine if automatic line breaks are needed
            if (bBreak) bUseEditEngine = aAreaParam.mbLeftClip || aAreaParam.mbRightClip;
          }
          if (bUseEditEngine) {
            //  mark the cell to be drawn in DrawEdit
            this.maEditCells.push({ nX, nArrY, nPosX, nPosY, nCellX, nCellY });
            bDoCell = false; // don't draw here
          }
          if (bDoCell && aAreaParam) {
            if (bCellIsValue && (aAreaParam.mbLeftClip || aAreaParam.mbRightClip)) {
              let bHasHashText = false;
              if (this.mbShowFormulas) {
                aVars.SetHashText();
                bHasHashText = true;
              } else bHasHashText = aVars.SetTextToWidthOrHash(aCell, aAreaParam.mnColWidth - nTotalMargin); // Adjust the decimals to fit the available column width.

              if (bHasHashText) {
                const nMarkPixel = SC_CLIPMARK_SIZE * this.mnPPTX;

                if (eOutHorJust === 'Left') {
                  if (nCellY === nY && nCellX >= this.mnX1 && nCellX <= this.mnX2) this.mpRowInfo[nArrY]!.cellInfo(nCellX).nClipMark |= ScClipMark.Right;
                  this.mbAnyClipped = true;
                  aAreaParam.maClipRect.AdjustRight(-(nMarkPixel * nLayoutSign));
                } else if (eOutHorJust === 'Right') {
                  if (nCellY === nY && nCellX >= this.mnX1 && nCellX <= this.mnX2) this.mpRowInfo[nArrY]!.cellInfo(nCellX).nClipMark |= ScClipMark.Left;
                  this.mbAnyClipped = true;
                  aAreaParam.maClipRect.AdjustLeft(nMarkPixel * nLayoutSign);
                } else {
                  if (nCellY === nY && nCellX >= this.mnX1 && nCellX <= this.mnX2) {
                    this.mpRowInfo[nArrY]!.cellInfo(nCellX).nClipMark |= ScClipMark.Right;
                    this.mpRowInfo[nArrY]!.cellInfo(nCellX).nClipMark |= ScClipMark.Left;
                  }
                  this.mbAnyClipped = true;
                  aAreaParam.maClipRect.AdjustRight(-(nMarkPixel * nLayoutSign));
                  aAreaParam.maClipRect.AdjustLeft(nMarkPixel * nLayoutSign);
                }
              }

              const nNeededWidth = aVars.GetTextSize().Width + Math.trunc(aVars.GetLeftTotal() * this.mnPPTX) + Math.trunc(aVars.GetMargin().right * this.mnPPTX);
              if (nNeededWidth <= aAreaParam.maClipRect.GetWidth()) {
                // Cell value is no longer clipped.  Reset relevant parameters.
                aAreaParam.mbLeftClip = aAreaParam.mbRightClip = false;
                aAreaParam.mnLeftClipLength = aAreaParam.mnRightClipLength = 0;
              }
            }

            this.DrawText(aVars, aAreaParam, eOutHorJust, pPattern!, nCellY, nCellX, aCell.getType() === CELLTYPE_STRING || aCell.getType() === CELLTYPE_EDIT ? nCellX : -1);
          }
          nPosX += this.mpRowInfo[0]!.basicCellInfo(nX).nWidth * nLayoutSign;
        }
      }
      nPosY += this.mpRowInfo[nArrY]!.nHeight;
    }
  }

  /** The text colour: the format's, the font's, else automatic (white on a dark background). */
  private TextColor(aVars: ScDrawStringsVars, pPattern: ScPatternAttr): string {
    // syntax mode
    const pCell = aVars.GetLastCell();
    if (this.mbSyntaxMode && pCell) {
      const aColor = this.SetSyntaxColor(pCell);
      if (aColor) return aColor;
    }
    if (aVars.aFormatColor) return aVars.aFormatColor;
    return pPattern.fillColor(this.maDocColor);
  }

  /** The part of the inner loop of LayoutStrings that positions, clips and draws the text. */
  private DrawText(aVars: ScDrawStringsVars, aAreaParam: OutputAreaParam, eOutHorJust: SvxCellHorJustify, pPattern: ScPatternAttr, nCellY: SCROW, nLinkCol: SCCOL, nTextCellX: SCCOL = -1): void {
    let nJustPosX = aAreaParam.maAlignRect.Left(); // "justified" - effect of alignment will be added
    let nJustPosY = aAreaParam.maAlignRect.Top();
    const nAvailWidth = aAreaParam.maAlignRect.GetWidth();
    const nOutHeight = aAreaParam.maAlignRect.GetHeight();

    const bOutside = aAreaParam.maClipRect.Right() < this.mnScrX || aAreaParam.maClipRect.Left() >= this.mnScrX + this.mnScrW;
    let bVClip = false;
    const bHClip = aAreaParam.mbLeftClip || aAreaParam.mbRightClip;

    // check horizontal space

    if (bOutside) return;
    switch (eOutHorJust) {
      case 'Left':
        nJustPosX += Math.trunc(aVars.GetLeftTotal() * this.mnPPTX);
        break;
      case 'Right':
        nJustPosX += nAvailWidth - aVars.GetTextSize().Width - Math.trunc(aVars.GetRightTotal() * this.mnPPTX);
        break;
      case 'Center':
        nJustPosX += Math.trunc((nAvailWidth - aVars.GetTextSize().Width + Math.trunc(aVars.GetLeftTotal() * this.mnPPTX) - Math.trunc(aVars.GetMargin().right * this.mnPPTX)) / 2);
        break;
      default: break;
    }

    let nTestClipHeight = aVars.GetTextSize().Height;
    switch (aVars.GetVerJust()) {
      case 'Top':
      case 'Block': {
        const nTop = Math.trunc(aVars.GetMargin().top * this.mnPPTY);
        nJustPosY += nTop;
        nTestClipHeight += nTop;
        break;
      }
      case 'Bottom': {
        const nBot = Math.trunc(aVars.GetMargin().bottom * this.mnPPTY);
        nJustPosY += nOutHeight - aVars.GetTextSize().Height - nBot;
        nTestClipHeight += nBot;
        break;
      }
      case 'Center': {
        const nTop = Math.trunc(aVars.GetMargin().top * this.mnPPTY);
        const nBot = Math.trunc(aVars.GetMargin().bottom * this.mnPPTY);
        nJustPosY += Math.trunc((nOutHeight + nTop - aVars.GetTextSize().Height - nBot) / 2);
        nTestClipHeight += Math.abs(nTop - nBot);
        break;
      }
      default: break;
    }

    if (nTestClipHeight > nOutHeight) {
      // no vertical clipping when printing cells with optimal height
      if (this.meType !== ScOutputType.OUTTYPE_PRINTER || this.mpDoc.IsManualRowHeight(nCellY, this.mnTab)) bVClip = true;
    }

    const ctx = this.mpDev;
    ctx.save();
    if (bHClip || bVClip) {
      // only clip the affected dimension so that not all right-aligned
      // columns are cut off when performing a non-proportional resize
      const r = aAreaParam.maClipRect.clone();
      if (!bHClip) { r.SetLeft(this.mnScrX); r.SetRight(this.mnScrX + this.mnScrW); }
      if (!bVClip) { r.SetTop(this.mnScrY); r.SetBottom(this.mnScrY + this.mnScrH); }
      ctx.beginPath();
      ctx.rect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
      ctx.clip();
    }

    // Standard orientation: the baseline
    nJustPosY += aVars.nAscentPixel;
    this.PaintText(aVars.GetString(), aVars.aFont, this.TextColor(aVars, pPattern), PatternDeco(pPattern), nJustPosX, nJustPosY, aVars.GetTextSize().Width);
    // a HYPERLINK cell: its text is the link (ScGridWindow::GetEditUrl)
    const pFCell = aVars.GetLastCell()?.getType() === CELLTYPE_FORMULA ? aVars.GetLastCell()!.getFormula() : null;
    if (pFCell?.IsHyperLinkCell() && this.mpShownLinks) {
      const r = aAreaParam.maClipRect;
      const nLeft = Math.max(nJustPosX, r.Left()), nRight = Math.min(nJustPosX + aVars.GetTextSize().Width, r.Right() + 1);
      const nTop = Math.max(nJustPosY - aVars.nAscentPixel, r.Top()), nBottom = Math.min(nJustPosY - aVars.nAscentPixel + aVars.GetTextSize().Height, r.Bottom() + 1);
      if (nRight > nLeft && nBottom > nTop) this.mpShownLinks.push({ nCol: nLinkCol, nRow: nCellY, aURL: pFCell.GetURLResult(), nLeft, nRight, nTop, nBottom });
    }
    // a text cell's misspelled words (its text, not a "###" or number)
    if (nTextCellX >= 0) {
      const aRanges = this.MisspellRangesOf(nTextCellX, nCellY, 0);
      const rStr = aVars.GetString();
      if (aRanges.length) this.PaintMisspellings(nTextCellX, nCellY, 0, 0, rStr.length, aRanges, aVars.aFont, (n) => nJustPosX + this.mpMeasurer.GetTextWidth(aVars.aFont, rStr.slice(0, n)) * this.mnPPTX, nJustPosY);
    }
    ctx.restore();
  }

  /** Draws a line of text at a baseline position in pixels, with underline, overline and strikeout. */
  private PaintText(rText: string, aFont: FontDesc, rColor: string, aDeco: TextDeco, nX: number, nBaseY: number, nWidthPx: number): void {
    const ctx = this.mpDev;
    ctx.save();
    ctx.fillStyle = rColor;
    ctx.translate(nX, nBaseY);
    ctx.scale(this.mnPPTX, this.mnPPTY);
    ctx.font = cssFont(aFont);
    ctx.fillText(rText, 0, 0);
    ctx.restore();
    const { eUnder, eOver, bStrike } = aDeco;
    if (eUnder !== 'none' || eOver !== 'none' || bStrike) {
      const m = this.mpMeasurer.GetFontMetric(aFont);
      const nLine = Math.max(1, Math.round(aFont.size * this.mnPPTY / 14));
      ctx.fillStyle = rColor;
      const deco = (y: number, style: string) => {
        ctx.fillRect(nX, Math.round(y), nWidthPx, nLine);
        if (style === 'double') ctx.fillRect(nX, Math.round(y) + 2 * nLine, nWidthPx, nLine);
      };
      if (eUnder !== 'none') deco(nBaseY + Math.max(1, m.descent * this.mnPPTY / 3), eUnder);
      if (eOver !== 'none') deco(nBaseY - m.ascent * this.mnPPTY, eOver);
      if (bStrike) deco(nBaseY - m.ascent * this.mnPPTY * 0.32, 'single');
    }
  }

  /**
   * DrawEdit: the cells DrawStrings left for the edit engine (line breaks in the text, wrapped
   * text that does not fit, edit text): each paragraph broken into lines at the cell's width
   * when wrapping, the lines aligned in the cell and clipped to it.
   */
  DrawEdit(): void {
    const aVars = new ScDrawStringsVars(this);
    for (const { nX, nArrY, nPosX, nPosY, nCellX, nCellY } of this.maEditCells) {
      const pInfo = nCellY === this.mpRowInfo[nArrY]!.nRowNo && nCellX >= this.mnX1 && nCellX <= this.mnX2 ? this.mpRowInfo[nArrY]!.cellInfo(nCellX) : null;
      const aCell = pInfo ? pInfo.maCell : this.GetVisibleCell(nCellX, nCellY, this.mnTab);
      if (aCell.isEmpty()) continue;
      // with the conditional format's style, which the cell info's pattern has
      let pPattern = pInfo?.getPatternAttr() ?? this.mpDoc.GetPattern(nCellX, nCellY, this.mnTab);
      if (aCell.hasNumeric() && pPattern.GetItem('ATTR_LINEBREAK')) pPattern = pPattern.PutItems({ ATTR_LINEBREAK: false });
      aVars.SetPattern(pPattern);
      const aString = aCell.getType() === CELLTYPE_EDIT || aCell.getType() === CELLTYPE_STRING ? aCell.getString() : (aVars.SetText(aCell), aVars.GetString());
      const bBreak = aVars.GetLineBreak() || aVars.GetHorJust() === 'Block';
      let bCellIsValue = aCell.getType() === CELLTYPE_VALUE;
      if (aCell.getType() === CELLTYPE_FORMULA) bCellIsValue = aCell.getFormula()!.IsValue();
      const eOutHorJust = ScOutputData.getAlignmentFromContext(aVars.GetHorJust(), bCellIsValue, aString, pPattern, this.mbLayoutRTL, false);

      // the paragraphs' portions: an edit cell's character attribute runs and fields over the cell's
      // font (the edit engine's TextPortions), one portion for other cells
      const pEdit = aCell.getType() === CELLTYPE_EDIT ? aCell.getEditText() : null;
      const aParas = aString.split(/\r\n|\r|\n/);
      const color = (() => { aVars.SetText(aCell); return this.TextColor(aVars, pPattern); })();
      const aBase: EditPortion = { nStart: 0, nEnd: 0, aFont: aVars.aFont, rColor: color, aDeco: PatternDeco(pPattern), nRise: 0 };
      const sLinkColor = IsDark(this.maDocColor) ? '#1D99F3' : '#000080';
      let aPortions = aParas.map((p, nPara) => EditPortions(p, pEdit?.GetParagraph(nPara)?.maCharAttribs ?? [], aBase, sLinkColor));

      // ignore orientation/rotation if "repeat" is active
      const eOrient = aVars.GetHorJust() === 'Repeat' ? SvxCellOrientation.Standard : pPattern.GetCellOrientation();
      if (eOrient !== SvxCellOrientation.Standard) {
        const rParam: DrawEditParam = { aVars, pPattern, eOrient, aText: { aParas, aPortions }, eHorJustContext: eOutHorJust, bBreak, bCellIsValue, nX, nArrY, nPosX, nPosY, nCellX, nCellY };
        if (eOrient === SvxCellOrientation.Stacked) this.DrawEditStacked(rParam);
        else this.DrawEditVertical(rParam);
        continue;
      }
      const fnWidth = (nPara: number, nStart: number, nEnd: number): number => {
        let w = 0;
        for (const pt of aPortions[nPara]!) {
          const a = Math.max(nStart, pt.nStart), b = Math.min(nEnd, pt.nEnd);
          if (b > a) w += this.mpMeasurer.GetTextWidth(pt.aFont, aParas[nPara]!.slice(a, b));
        }
        return w;
      };

      // The width of the longest line without wrapping decides the overflow into neighbours.
      const nLeft = Math.trunc(aVars.GetLeftTotal() * this.mnPPTX), nRight = Math.trunc(aVars.GetMargin().right * this.mnPPTX);
      let nNeeded = 0;
      if (!bBreak) aParas.forEach((p, nPara) => { nNeeded = Math.max(nNeeded, Math.ceil(fnWidth(nPara, 0, p.length) * this.mnPPTX)); });
      const bShrink = !bBreak && aVars.GetHorJust() !== 'Repeat' && aVars.IsShrink();
      const aArea = this.GetOutputArea(nX, nArrY, nPosX, nPosY, nCellX, nCellY, nNeeded + nLeft + nRight, pPattern, eOutHorJust, bCellIsValue || bShrink, bBreak, false);
      if (bShrink && (aArea.mbLeftClip || aArea.mbRightClip)) aPortions = this.ShrinkText({ aParas, aPortions }, aArea.maAlignRect.GetWidth() - nLeft - nRight, (a) => a.nWidth * this.mnPPTX).aPortions;

      // the lines (in twips widths): their paragraph and range in it, and their height
      const nAvailTwips = Math.max(1, (aArea.maAlignRect.GetWidth() - nLeft - nRight) / this.mnPPTX);
      const aLines: { nPara: number; nStart: number; nEnd: number; nAscent: number; nDescent: number }[] = [];
      aParas.forEach((p, nPara) => {
        const aRanges = bBreak ? BreakLineRanges(p, nAvailTwips, (a, b) => fnWidth(nPara, a, b)) : [{ nStart: 0, nEnd: p.length }];
        for (const r of aRanges) {
          let nAscent = 0, nDescent = 0;
          for (const pt of aPortions[nPara]!) {
            // the portions on the line (an empty line has the font of the portion it is in)
            if (pt.nEnd < r.nStart || pt.nStart > r.nEnd || (pt.nEnd === r.nStart && r.nEnd > r.nStart) || (pt.nStart === r.nEnd && r.nEnd > r.nStart)) continue;
            const m = this.mpMeasurer.GetFontMetric(pt.aFont);
            nAscent = Math.max(nAscent, m.ascent + Math.max(0, pt.nRise));
            nDescent = Math.max(nDescent, m.descent + Math.max(0, -pt.nRise));
          }
          if (!nAscent && !nDescent) { const m = this.mpMeasurer.GetFontMetric(aVars.aFont); nAscent = m.ascent; nDescent = m.descent; }
          aLines.push({ nPara, ...r, nAscent, nDescent });
        }
      });
      const bTextCell = aCell.getType() === CELLTYPE_EDIT || aCell.getType() === CELLTYPE_STRING;
      const nTextH = aLines.reduce((h, l) => h + (l.nAscent + l.nDescent) * this.mnPPTY, 0);
      const rAlign = aArea.maAlignRect;
      let nY = rAlign.Top();
      switch (aVars.GetVerJust()) {
        case 'Top': case 'Block': nY += aVars.GetMargin().top * this.mnPPTY; break;
        case 'Center': nY += (rAlign.GetHeight() - nTextH + (aVars.GetMargin().top - aVars.GetMargin().bottom) * this.mnPPTY) / 2; break;
        default: nY += rAlign.GetHeight() - nTextH - aVars.GetMargin().bottom * this.mnPPTY; break;
      }

      const ctx = this.mpDev;
      ctx.save();
      const r = aArea.maClipRect;
      ctx.beginPath();
      ctx.rect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
      ctx.clip();
      for (const l of aLines) {
        const rPara = aParas[l.nPara]!;
        const w = fnWidth(l.nPara, l.nStart, l.nEnd) * this.mnPPTX;
        let x = rAlign.Left() + nLeft;
        if (eOutHorJust === 'Right') x = rAlign.Right() + 1 - nRight - w;
        else if (eOutHorJust === 'Center') x = rAlign.Left() + (rAlign.GetWidth() - w + nLeft - nRight) / 2;
        const nBaseY = nY + l.nAscent * this.mnPPTY;
        let xp = x;
        for (const pt of aPortions[l.nPara]!) {
          const a = Math.max(l.nStart, pt.nStart), b = Math.min(l.nEnd, pt.nEnd);
          if (b <= a) continue;
          const t = rPara.slice(a, b);
          const pw = this.mpMeasurer.GetTextWidth(pt.aFont, t) * this.mnPPTX;
          this.PaintText(t, pt.aFont, pt.rColor, pt.aDeco, xp, nBaseY - pt.nRise * this.mnPPTY, pw);
          if (pt.aURL !== undefined && this.mpShownLinks) {
            // the visible part of the link
            const nLeft = Math.max(xp, r.Left()), nRight = Math.min(xp + pw, r.Right() + 1);
            const nTop = Math.max(nY, r.Top()), nBottom = Math.min(nY + (l.nAscent + l.nDescent) * this.mnPPTY, r.Bottom() + 1);
            if (nRight > nLeft && nBottom > nTop) this.mpShownLinks.push({ nCol: nCellX, nRow: nCellY, aURL: pt.aURL, nLeft, nRight, nTop, nBottom });
          }
          xp += pw;
        }
        if (bTextCell) {
          const aRanges = this.MisspellRangesOf(nCellX, nCellY, l.nPara);
          if (aRanges.length) this.PaintMisspellings(nCellX, nCellY, l.nPara, l.nStart, l.nEnd, aRanges, aVars.aFont, (n) => x + fnWidth(l.nPara, l.nStart, n) * this.mnPPTX, nBaseY);
        }
        nY += (l.nAscent + l.nDescent) * this.mnPPTY;
      }
      ctx.restore();
    }

    if (this.mbAnyRotated || this.HasRotatedBeside()) this.DrawRotated();
  }

  /** The lines of a text on a paper of a width (null: unlimited), one character per line when stacked; all in twips. */
  private LayoutText({ aParas, aPortions }: EditText, nPaper: number | null, bStacked = false): EditLayout {
    const fnWidth = (nPara: number, nStart: number, nEnd: number): number => aPortions[nPara]!.reduce((w, pt) => {
      const a = Math.max(nStart, pt.nStart), b = Math.min(nEnd, pt.nEnd);
      return b > a ? w + this.mpMeasurer.GetTextWidth(pt.aFont, aParas[nPara]!.slice(a, b)) : w;
    }, 0);
    const aLines: EditLine[] = [];
    aParas.forEach((p, nPara) => {
      let aRanges = [{ nStart: 0, nEnd: p.length }];
      if (bStacked && p) {
        aRanges = [];
        for (const c of p) { const nStart = aRanges.at(-1)?.nEnd ?? 0; aRanges.push({ nStart, nEnd: nStart + c.length }); }
      } else if (nPaper !== null) aRanges = BreakLineRanges(p, Math.max(1, nPaper), (a, b) => fnWidth(nPara, a, b));
      for (const r of aRanges) {
        let nAscent = 0, nDescent = 0;
        for (const pt of aPortions[nPara]!) {
          if (Math.min(r.nEnd, pt.nEnd) <= Math.max(r.nStart, pt.nStart) && r.nEnd > r.nStart) continue;
          const m = this.mpMeasurer.GetFontMetric(pt.aFont);
          nAscent = Math.max(nAscent, m.ascent + Math.max(0, pt.nRise));
          nDescent = Math.max(nDescent, m.descent + Math.max(0, -pt.nRise));
        }
        aLines.push({ nPara, ...r, nAscent, nDescent, nWidth: fnWidth(nPara, r.nStart, r.nEnd) });
      }
    });
    return { aLines, nWidth: Math.max(0, ...aLines.map((l) => l.nWidth)), nHeight: aLines.reduce((h, l) => h + l.nAscent + l.nDescent, 0) };
  }

  /**
   * ShrinkEditEngine: the text with its fonts scaled (lcl_ScaleFonts) so that its size in pixels
   * (fnSize of its layout) fits nAvailable, reduced by another 10 % at most seven times.
   */
  private ShrinkText(rText: EditText, nAvailable: number, fnSize: (a: EditLayout) => number, bStacked = false): EditText {
    const nScaleSize = fnSize(this.LayoutText(rText, null, bStacked));
    if (nScaleSize <= nAvailable || nAvailable <= 0) return rText;
    const scale = (t: EditText, nPercent: number): EditText => ({
      aParas: t.aParas,
      aPortions: t.aPortions.map((ps) => ps.map((p) => ({ ...p, aFont: { ...p.aFont, size: Math.max(1, Math.trunc((p.aFont.size * nPercent) / 100)) }, nRise: Math.trunc((p.nRise * nPercent) / 100) }))),
    });
    let aText = scale(rText, Math.trunc((nAvailable * 100) / nScaleSize));
    for (let nShrinkAgain = 0; nShrinkAgain < SC_SHRINKAGAIN_MAX && fnSize(this.LayoutText(aText, null, bStacked)) > nAvailable; ++nShrinkAgain) aText = scale(aText, 90); // reduce by 10%
    return aText;
  }

  /**
   * EditEngine::DrawText_ToPosition: the lines from (nX, nY), in pixels, on a paper of nPaper
   * twips, adjusted left (0), centred (0.5) or right (1), the whole turned about that position by
   * nOrientation degrees counterclockwise.
   */
  private DrawTextToPosition(rText: EditText, aLayout: EditLayout, nX: number, nY: number, nPaper: number, fAdjust: number, nOrientation = 0): void {
    const ctx = this.mpDev;
    ctx.save();
    ctx.translate(nX, nY);
    if (nOrientation) ctx.rotate((-nOrientation * Math.PI) / 180);
    let y = 0;
    for (const l of aLayout.aLines) {
      let x = (nPaper - l.nWidth) * fAdjust * this.mnPPTX;
      const nBaseY = y + l.nAscent * this.mnPPTY;
      for (const pt of rText.aPortions[l.nPara]!) {
        const a = Math.max(l.nStart, pt.nStart), b = Math.min(l.nEnd, pt.nEnd);
        if (b <= a) continue;
        const t = rText.aParas[l.nPara]!.slice(a, b);
        const w = this.mpMeasurer.GetTextWidth(pt.aFont, t) * this.mnPPTX;
        this.PaintText(t, pt.aFont, pt.rColor, pt.aDeco, x, nBaseY - pt.nRise * this.mnPPTY, w);
        x += w;
      }
      y += (l.nAscent + l.nDescent) * this.mnPPTY;
    }
    ctx.restore();
  }

  /** DrawEditParam::calcMargins: the cell's margins in pixels, the indent on the side the text is aligned to. */
  private calcMargins(aVars: ScDrawStringsVars): { nTopM: number; nLeftM: number; nBottomM: number; nRightM: number } {
    const m = aVars.GetMargin();
    const bRight = aVars.GetHorJust() === 'Right';
    return {
      nTopM: Math.trunc(m.top * this.mnPPTY),
      nLeftM: Math.trunc((m.left + (bRight ? 0 : aVars.nIndent)) * this.mnPPTX),
      nBottomM: Math.trunc(m.bottom * this.mnPPTY),
      nRightM: Math.trunc((m.right + (bRight ? aVars.nIndent : 0)) * this.mnPPTX),
    };
  }

  private ClipTo(r: Rect): void {
    this.mpDev.beginPath();
    this.mpDev.rect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
    this.mpDev.clip();
  }

  /** DrawEditBottomTop and DrawEditTopBottom: text turned by 90 degrees, upwards or downwards. */
  private DrawEditVertical(rParam: DrawEditParam): void {
    const { aVars, pPattern, eHorJustContext: eOutHorJust, bBreak, bCellIsValue, nX, nArrY, nPosX, nPosY, nCellX, nCellY } = rParam;
    let { aText } = rParam;
    const bBottomTop = rParam.eOrient === SvxCellOrientation.BottomUp;
    const bShrink = !bBreak && aVars.IsShrink();
    const { nTopM, nLeftM, nBottomM, nRightM } = this.calcMargins(aVars);
    const area = (nNeeded: number, bValue: boolean, bBrk: boolean) => this.GetOutputArea(nX, nArrY, nPosX, nPosY, nCellX, nCellY, nNeeded, pPattern, eOutHorJust, bValue, bBrk, false);

    //  Initial page size - large for normal text, cell size for automatic line breaks
    let aAreaParam = area(0, bCellIsValue, true);
    const nOutHeight = aAreaParam.maAlignRect.GetHeight() - nTopM - nBottomM;
    const nPaper = bBreak ? nOutHeight / this.mnPPTY : null;
    let aLayout = this.LayoutText(aText, nPaper);
    if (!bBreak) {
      //  Get final output area using the calculated width (the text's height, as it is turned)
      aAreaParam = area(aLayout.nHeight * this.mnPPTX + nLeftM + nRightM, bCellIsValue || bShrink, false);
      // Allowing to extend into the margin, to avoid scaling at optimal height.
      if (bShrink && aLayout.nWidth * this.mnPPTY > aAreaParam.maAlignRect.GetHeight()) {
        aText = this.ShrinkText(aText, nOutHeight, (a) => a.nWidth * this.mnPPTY);
        aLayout = this.LayoutText(aText, null);
        aAreaParam.mbLeftClip = aAreaParam.mbRightClip = aLayout.nHeight * this.mnPPTX + nLeftM + nRightM > aAreaParam.maAlignRect.GetWidth();
      }
      if (bCellIsValue && (aAreaParam.mbLeftClip || aAreaParam.mbRightClip)) {
        aText = lcl_HashText(aText);
        aLayout = this.LayoutText(aText, null);
      }
    }
    const nEngineWidth = aLayout.nHeight * this.mnPPTX;

    let nStartX = aAreaParam.maAlignRect.Left() + nLeftM;
    const nOutWidth = aAreaParam.maAlignRect.GetWidth() - 1 - nLeftM - nRightM;
    if (eOutHorJust === 'Right') nStartX += nOutWidth - nEngineWidth;
    else if (eOutHorJust === 'Center') nStartX += (nOutWidth - nEngineWidth) / 2;
    if (aAreaParam.maClipRect.Right() < this.mnScrX || aAreaParam.maClipRect.Left() >= this.mnScrX + this.mnScrW) return;

    // the adjustment along the text: from the bottom upwards, or from the top downwards
    const eVerJust = aVars.GetVerJust();
    const fFromTop = eVerJust === 'Top' || eVerJust === 'Block' ? 0 : eVerJust === 'Center' ? 0.5 : 1;
    const nTop = aAreaParam.maAlignRect.Top() + nTopM;
    const nLength = nPaper ?? aLayout.nWidth;
    // with breaks the lines are adjusted on the paper, else the text in the cell
    const nY = nTop + (nOutHeight - nLength * this.mnPPTY) * fFromTop;

    this.mpDev.save();
    this.ClipTo(aAreaParam.maClipRect);
    // Note that the "paper" is rotated 90 degrees to the left (right), so paper's width is in vertical direction.
    if (bBottomTop) this.DrawTextToPosition(aText, aLayout, nStartX, nY + nLength * this.mnPPTY, nLength, 1 - fFromTop, 90);
    else this.DrawTextToPosition(aText, aLayout, nStartX + nEngineWidth, nY, nLength, fFromTop, 270);
    this.mpDev.restore();
  }

  /** DrawEditStacked: one character per line, centred. */
  private DrawEditStacked(rParam: DrawEditParam): void {
    const { aVars, pPattern, eHorJustContext: eOutHorJust, bBreak, bCellIsValue, nX, nArrY, nPosX, nPosY, nCellX, nCellY } = rParam;
    let { aText } = rParam;
    const { nTopM, nLeftM, nBottomM, nRightM } = this.calcMargins(aVars);
    //  call GetOutputArea with nNeeded=0, to get only the cell width
    const aAreaParam = this.GetOutputArea(nX, nArrY, nPosX, nPosY, nCellX, nCellY, 0, pPattern, eOutHorJust, bCellIsValue, true, false);
    const nOutWidth = aAreaParam.maAlignRect.GetWidth() - 1 - nLeftM - nRightM;
    const nOutHeight = aAreaParam.maAlignRect.GetHeight() - nTopM - nBottomM;
    if (!bBreak && aVars.IsShrink()) aText = this.ShrinkText(aText, nOutWidth, (a) => a.nWidth * this.mnPPTX * 1.1, true);
    const aLayout = this.LayoutText(aText, null, true);
    const nPaper = aLayout.nWidth * 1.1;
    const nEngineWidth = nPaper * this.mnPPTX, nEngineHeight = aLayout.nHeight * this.mnPPTY;

    let nStartX = aAreaParam.maAlignRect.Left() + nLeftM;
    if (!bBreak && eOutHorJust === 'Right') nStartX += nOutWidth - nEngineWidth;
    else if (!bBreak && eOutHorJust === 'Center') nStartX += (nOutWidth - nEngineWidth) / 2;
    if (aAreaParam.maClipRect.Right() < this.mnScrX || aAreaParam.maClipRect.Left() >= this.mnScrX + this.mnScrW) return;
    let nStartY = aAreaParam.maAlignRect.Top() + nTopM;
    if (aVars.GetVerJust() === 'Bottom') nStartY += nOutHeight - nEngineHeight;
    else if (aVars.GetVerJust() === 'Center') nStartY += (nOutHeight - nEngineHeight) / 2;

    this.mpDev.save();
    this.ClipTo(aAreaParam.maClipRect);
    this.DrawTextToPosition(aText, aLayout, nStartX, nStartY, nPaper, 0.5);
    this.mpDev.restore();
  }

  /** How many columns beside the visible ones may hold rotated text that reaches into them. */
  private static readonly ROTATED_BESIDE = 20;
  private HasRotatedBeside(): boolean {
    const nRow1 = this.mpRowInfo[1]?.nRowNo, nRow2 = this.mpRowInfo[Math.max(1, this.mnArrCount - 2)]?.nRowNo;
    if (nRow1 === undefined || nRow2 === undefined || nRow2 < nRow1) return false;
    const has = (nCol1: SCCOL, nCol2: SCCOL) => nCol1 <= nCol2 && this.mpDoc.HasAttrib(nCol1, nRow1, this.mnTab, nCol2, nRow2, this.mnTab, HasAttrFlags.Rotate);
    return has(Math.max(0, this.mnX1 - ScOutputData.ROTATED_BESIDE), this.mnX1 - 1) || has(this.mnX2 + 1, Math.min(this.mpDoc.MaxCol(), this.mnX2 + ScOutputData.ROTATED_BESIDE));
  }

  /**
   * DrawRotated: text at any other angle, also of cells beside the visible ones. It is only clipped
   * at the page border, and with the reference edge at the cell's bottom, centre or top its lines
   * follow the slant (SvxRotateMode).
   */
  private DrawRotated(): void {
    const aVars = new ScDrawStringsVars(this);
    const nLayoutSign = this.mbLayoutRTL ? -1 : 1;
    const nInitPosX = this.mnScrX + (this.mbLayoutRTL ? this.mnScrW - 1 : 0);
    const nX1 = Math.max(0, this.mnX1 - ScOutputData.ROTATED_BESIDE), nX2 = Math.min(this.mpDoc.MaxCol(), this.mnX2 + ScOutputData.ROTATED_BESIDE);
    let nFirstPosX = nInitPosX;
    for (let nX = this.mnX1 - 1; nX >= nX1; nX--) nFirstPosX -= this.ColWidth(nX) * nLayoutSign;

    let nRowPosY = this.mnScrY;
    for (let nArrY = 1; nArrY + 1 < this.mnArrCount; nArrY++) {
      const pThisRowInfo = this.mpRowInfo[nArrY]!;
      const nY = pThisRowInfo.nRowNo;
      if (pThisRowInfo.bChanged && this.mpDoc.HasAttrib(nX1, nY, this.mnTab, nX2, nY, this.mnTab, HasAttrFlags.Rotate)) {
        let nPosX = nFirstPosX;
        for (let nX = nX1; nX <= nX2; nX++) {
          const bVisible = nX >= this.mnX1 && nX <= this.mnX2;
          const pPattern = (bVisible ? pThisRowInfo.cellInfo(nX).getPatternAttr() : null) ?? this.mpDoc.GetPattern(nX, nY, this.mnTab);
          const nCellWidth = this.ColWidth(nX);
          if (nCellWidth > 0 && lcl_IsRotated(pPattern) && !pPattern.IsOverlapped() && !(this.mbEditMode && nX === this.mnEditCol && nY === this.mnEditRow)) {
            const aCell = bVisible ? pThisRowInfo.cellInfo(nX).maCell : this.GetVisibleCell(nX, nY, this.mnTab);
            if (!aCell.isEmpty() && !this.IsEmptyCellText(pThisRowInfo, nX, nY)) this.DrawRotatedCell(aVars, aCell, pPattern, nX, nY, nArrY, nPosX, nRowPosY, nCellWidth, pThisRowInfo.nHeight);
          }
          nPosX += nCellWidth * nLayoutSign;
        }
      }
      nRowPosY += pThisRowInfo.nHeight;
    }
  }

  private DrawRotatedCell(aVars: ScDrawStringsVars, aCell: ScRefCellValue, pPattern: ScPatternAttr, nX: SCCOL, nY: SCROW, nArrY: SCSIZE, nCellStartX: number, nPosY: number, nCellWidth: number, nCellHeight: number): void {
    aVars.SetPattern(pPattern);
    aVars.SetText(aCell);
    const pEdit = aCell.getType() === CELLTYPE_EDIT ? aCell.getEditText() : null;
    const aParas = (pEdit || aCell.getType() === CELLTYPE_STRING ? aCell.getString() : aVars.GetString()).split(/\r\n|\r|\n/);
    const aBase: EditPortion = { nStart: 0, nEnd: 0, aFont: aVars.aFont, rColor: this.TextColor(aVars, pPattern), aDeco: PatternDeco(pPattern), nRise: 0 };
    let aText: EditText = { aParas, aPortions: aParas.map((p, i) => EditPortions(p, pEdit?.GetParagraph(i)?.maCharAttribs ?? [], aBase, IsDark(this.maDocColor) ? '#1D99F3' : '#000080')) };

    const eHorJust = aVars.GetHorJust(), eVerJust = aVars.GetVerJust();
    const bBreak = eHorJust === 'Block' || aVars.GetLineBreak();
    const bShrink = !bBreak && aVars.IsShrink();
    let nOutWidth = nCellWidth - 1;
    let nOutHeight = nCellHeight;
    if (pPattern.IsMerged()) {
      const pMerge = pPattern.GetItem('ATTR_MERGE');
      for (let i = 1; i < pMerge.nColMerge; i++) nOutWidth += this.ColWidth(nX + i);
      for (let i = 1; i < pMerge.nRowMerge; i++) nOutHeight += Math.trunc(this.mpDoc.GetRowHeight(nY + i, this.mnTab) * this.mnPPTY);
    }
    const nTotalHeight = nOutHeight; // without subtracting the margin
    const { nTopM, nLeftM, nBottomM, nRightM } = this.calcMargins(aVars);
    const nStartX = nCellStartX + nLeftM, nStartY = nPosY + nTopM;
    nOutWidth -= nLeftM + nRightM;
    nOutHeight -= nTopM + nBottomM;

    // bring nAttrRotate to the range [0..36000[
    let nAttrRotate = ((pPattern.GetItem('ATTR_ROTATE_VALUE') % 36000) + 36000) % 36000;
    let bStandard = pPattern.GetItem('ATTR_ROTATE_MODE') === 'STANDARD';
    const eRotMode = pPattern.GetItem('ATTR_ROTATE_MODE');
    // tdf#143377 To use the same limits to avoid too big Skew with TextOrientation in Calc, use 1/2 degree here, too.
    const nMinRad = 50;
    // check for to be avoided extreme values and correct; no overflow then
    if (nAttrRotate < nMinRad) { nAttrRotate = nMinRad; bStandard = true; }
    else if (nAttrRotate > 36000 - nMinRad) { nAttrRotate = 36000 - nMinRad; bStandard = true; }
    else if (nAttrRotate > 18000 - nMinRad && nAttrRotate < 18000 + nMinRad) { nAttrRotate = nAttrRotate > 18000 ? 18000 + nMinRad : 18000 - nMinRad; bStandard = true; }
    if (this.mbLayoutRTL) nAttrRotate = 36000 - nAttrRotate; // keep in range [0..36000[
    const nRealOrient = (nAttrRotate * Math.PI) / 18000;
    const nCos = Math.cos(nRealOrient), nSin = Math.sin(nRealOrient);
    const nAbsCos = Math.abs(nCos), nAbsSin = Math.abs(nSin);

    let nPaper: number | null = bBreak ? nOutHeight / nAbsSin : null; // in pixels
    let aLayout = this.LayoutText(aText, nPaper === null ? null : nPaper / this.mnPPTX);
    // adjust width of papersize for height of text
    for (let nSteps = 5; nPaper !== null && nSteps > 0;) {
      let nEffHeight = nOutHeight - aLayout.nHeight * this.mnPPTY * nAbsCos + 2;
      let nNewWidth = nEffHeight / nAbsSin + 2;
      if (nNewWidth >= nPaper) break;
      if (nNewWidth < 4) {
        // can't fit -> fall back to using half height
        nEffHeight = nOutHeight / 2;
        nNewWidth = nEffHeight / nAbsSin + 2;
        nSteps = 0;
      } else --nSteps;
      // set paper width and get new text height
      nPaper = nNewWidth;
      aLayout = this.LayoutText(aText, nPaper / this.mnPPTX);
    }

    // when rotated, adjust size
    const width = (a: EditLayout) => (bStandard ? a.nWidth * this.mnPPTX * nAbsCos + a.nHeight * this.mnPPTY * nAbsSin : (a.nHeight * this.mnPPTY) / nAbsSin);
    const height = (a: EditLayout) => a.nHeight * this.mnPPTY * nAbsCos + a.nWidth * this.mnPPTX * nAbsSin;

    let bNegative = false;
    let nGridWidth = width(aLayout);
    if (!bStandard) {
      nGridWidth = nOutWidth + Math.abs((nOutHeight * nCos) / nSin);
      bNegative = pPattern.GetRotateDir() === ScRotateDir.Left;
      if (this.mbLayoutRTL) bNegative = !bNegative;
    }
    // use GetOutputArea to hide the grid (clip region is done manually below)
    if (nX >= this.mnX1 && nX <= this.mnX2) this.GetOutputArea(nX, nArrY, nCellStartX, nPosY, nX, nY, nGridWidth, pPattern, bStandard ? eHorJust : bNegative ? 'Right' : 'Left', false, false, true);

    if (bShrink) {
      // always do height; do width only if rotating within the cell (standard mode)
      if (height(aLayout) > nTotalHeight) aText = this.ShrinkText(aText, nOutHeight, height);
      if (bStandard) aText = this.ShrinkText(aText, nOutWidth, width);
      aLayout = this.LayoutText(aText, null);
    }
    const nEngineWidth = width(aLayout), nEngineHeight = height(aLayout);
    const nRealWidth = aLayout.nWidth * this.mnPPTX, nRealHeight = aLayout.nHeight * this.mnPPTY;

    let nLogicX = nStartX, nLogicY = nStartY;
    if (!bBreak) {
      // rotated text is centered by default
      if (eHorJust === 'Right') nLogicX += nOutWidth - nEngineWidth;
      else if (eHorJust === 'Center' || eHorJust === 'Standard') nLogicX += (nOutWidth - nEngineWidth) / 2;
    }
    if (this.mbLayoutRTL) nLogicX -= nCellWidth;
    if (eVerJust === 'Bottom') nLogicY += nOutHeight - nEngineHeight;
    else if (eVerJust === 'Center') nLogicY += (nOutHeight - nEngineHeight) / 2;

    let nAddX = 0.0, nAddY = 0.0;
    if (nCos > 0.0 && !bStandard) nAddX += nRealHeight * nCos * (nCos / nAbsSin);
    if (nCos < 0.0 && bStandard) nAddX -= nRealWidth * nCos;
    if (nSin < 0.0) nAddX -= nRealHeight * nSin;
    if (nSin > 0.0) nAddY += nRealWidth * nSin;
    if (nCos < 0.0) nAddY -= nRealHeight * nCos;

    if (!bStandard) {
      const nSkew = (nTotalHeight * nCos) / nAbsSin;
      if (eRotMode === 'CENTER') nAddX -= nSkew * 0.5;
      if ((eRotMode === 'TOP' && nSin > 0.0) || (eRotMode === 'BOTTOM' && nSin < 0.0)) nAddX -= nSkew;

      let nUp = 0;
      if (eVerJust === 'Center') nUp = (nOutHeight - nEngineHeight) / 2;
      else if (eVerJust === 'Top') {
        if (nSin > 0.0) nUp = nOutHeight - nEngineHeight;
      } else if (nSin < 0.0) nUp = nOutHeight - nEngineHeight; // BOTTOM / STANDARD
      if (nUp) nAddX += (nUp * nCos) / nAbsSin;
    }

    this.mpDev.save();
    // only clip rotated output text at the page border
    this.ClipTo(new Rect(this.mnScrX, this.mnScrY, this.mnScrX + this.mnScrW - 1, this.mnScrY + this.mnScrH - 1));
    this.DrawTextToPosition(aText, aLayout, nLogicX + nAddX, nLogicY + nAddY, aLayout.nWidth, 0, nAttrRotate / 100);
    this.mpDev.restore();
  }
}

/** Whether a cell's text is turned by an angle other than 90 and 270 degrees (ScDrawStringsVars::IsRotated). */
function lcl_IsRotated(p: ScPatternAttr): boolean {
  return p.GetRotateVal() !== 0;
}

/** SetEngineTextAndGetWidth with "###": the text of a number that does not fit. */
function lcl_HashText(rText: EditText): EditText {
  return { aParas: ['###'], aPortions: [[{ ...rText.aPortions[0]![0]!, nStart: 0, nEnd: 3 }]] };
}

/** The text of the edit engine: its paragraphs and their portions. */
interface EditText { aParas: string[]; aPortions: EditPortion[][] }
/** A line of it, its size in twips. */
interface EditLine { nPara: number; nStart: number; nEnd: number; nAscent: number; nDescent: number; nWidth: number }
interface EditLayout { aLines: EditLine[]; nWidth: number; nHeight: number }
/** ScOutputData::DrawEditParam, for the turned and stacked text. */
interface DrawEditParam {
  aVars: ScDrawStringsVars; pPattern: ScPatternAttr; eOrient: SvxCellOrientation; aText: EditText;
  eHorJustContext: SvxCellHorJustify; bBreak: boolean; bCellIsValue: boolean;
  nX: SCCOL; nArrY: SCSIZE; nPosX: number; nPosY: number; nCellX: SCCOL; nCellY: SCROW;
}

/** Breaks a paragraph into lines that fit a width (in the measurer's units): at spaces, else within words. */
export function BreakLines(rText: string, nWidth: number, fnWidth: (s: string) => number): string[] {
  return BreakLineRanges(rText, nWidth, (a, b) => fnWidth(rText.slice(a, b))).map((r) => rText.slice(r.nStart, r.nEnd));
}

/** BreakLines with the lines as ranges of the paragraph (trailing spaces left out), measured by range. */
export function BreakLineRanges(rText: string, nWidth: number, fnWidth: (nStart: number, nEnd: number) => number): { nStart: number; nEnd: number }[] {
  const out: { nStart: number; nEnd: number }[] = [];
  let nPos = 0;
  while (nPos < rText.length) {
    if (fnWidth(nPos, rText.length) <= nWidth) { out.push({ nStart: nPos, nEnd: rText.length }); break; }
    // the longest prefix that fits
    let lo = 1, hi = rText.length - nPos;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (fnWidth(nPos, nPos + mid) <= nWidth) lo = mid;
      else hi = mid - 1;
    }
    let cut = nPos + lo;
    const sp = rText.lastIndexOf(' ', cut);
    if (sp > nPos) cut = sp + 1;
    let nEnd = cut;
    while (nEnd > nPos && rText[nEnd - 1] === ' ') nEnd--;
    out.push({ nStart: nPos, nEnd });
    nPos = cut;
  }
  if (!out.length) out.push({ nStart: 0, nEnd: 0 });
  return out;
}

/** A line's decorations: underline, overline (their styles) and strikeout. */
export interface TextDeco { eUnder: string; eOver: string; bStrike: boolean }

/** The decorations of a cell's font. */
export function PatternDeco(pPattern: ScPatternAttr): TextDeco {
  return { eUnder: pPattern.GetItem('ATTR_FONT_UNDERLINE'), eOver: pPattern.GetItem('ATTR_FONT_OVERLINE'), bStrike: pPattern.GetItem('ATTR_FONT_CROSSEDOUT') };
}

/** A text portion of an edit cell's paragraph: its range, font, colour, decorations and rise (escapement, in twips). */
export interface EditPortion { nStart: number; nEnd: number; aFont: FontDesc; rColor: string; aDeco: TextDeco; nRise: number; aURL?: string }

/** A painted hyperlink (a URL field's portion), in the device's pixels: for clicking it. */
export interface ScShownLink { nCol: SCCOL; nRow: SCROW; aURL: string; nLeft: number; nRight: number; nTop: number; nBottom: number }

/** DFLT_ESC_PROP: the size of superscript and subscript text, in percent. */
const DFLT_ESC_PROP = 58;

/**
 * The portions of a paragraph (ImpEditEngine's CreateTextPortions, reduced): the character
 * attribute runs over the cell's font, later runs winning; a URL field in the link colour and
 * underlined (ScEditUtil::GetCellFieldValue).
 */
export function EditPortions(rText: string, aRuns: readonly EditCharAttrib[], aBase: EditPortion, sLinkColor: string): EditPortion[] {
  const aCuts = new Set<number>([0, rText.length]);
  for (const r of aRuns) { aCuts.add(Math.max(0, Math.min(rText.length, r.nStart))); aCuts.add(Math.max(0, Math.min(rText.length, r.nEnd))); }
  const aPos = [...aCuts].sort((a, b) => a - b);
  const out: EditPortion[] = [];
  for (let i = 0; i + 1 < aPos.length || (i === 0 && aPos.length === 1); i++) {
    const nStart = aPos[i]!, nEnd = aPos[i + 1] ?? nStart;
    const a: EditCharAttribs = {};
    for (const r of aRuns) if (r.nStart <= nStart && r.nEnd >= nEnd && r.nEnd > r.nStart) Object.assign(a, r.aAttribs);
    const aFont: FontDesc = {
      family: a.ATTR_FONT ?? aBase.aFont.family,
      size: a.ATTR_FONT_HEIGHT ?? aBase.aFont.size,
      bold: a.ATTR_FONT_WEIGHT ?? aBase.aFont.bold,
      italic: a.ATTR_FONT_POSTURE ?? aBase.aFont.italic,
    };
    let nRise = 0;
    if (a.ESCAPEMENT) {
      nRise = Math.round(aFont.size * a.ESCAPEMENT / 100);
      aFont.size = Math.round(aFont.size * DFLT_ESC_PROP / 100);
    }
    const aDeco: TextDeco = {
      eUnder: a.URL !== undefined ? 'single' : a.ATTR_FONT_UNDERLINE ?? aBase.aDeco.eUnder,
      eOver: a.ATTR_FONT_OVERLINE ?? aBase.aDeco.eOver,
      bStrike: a.ATTR_FONT_CROSSEDOUT ?? aBase.aDeco.bStrike,
    };
    const rColor = a.URL !== undefined ? sLinkColor : a.ATTR_FONT_COLOR ?? aBase.rColor;
    out.push({ nStart, nEnd, aFont, rColor, aDeco, nRise, ...(a.URL !== undefined ? { aURL: a.URL } : {}) });
  }
  // empty portions are left out (an empty paragraph keeps its one)
  return out.filter((p, i) => i === 0 || p.nEnd > p.nStart || out.length === 1);
}
