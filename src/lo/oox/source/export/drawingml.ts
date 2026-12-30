// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/export/drawingml.cxx partial
// DrawingML's text export, as far as the presentation export needs it: WriteText (the a:bodyPr
// with its insets, anchor and autofit, the list styles of a master's placeholders, the
// paragraphs), WriteParagraph, WriteParagraphProperties (alignment, margins, line spacing, tab
// stops), WriteLinespacing, WriteParagraphTabStops, WriteParagraphNumbering (character bullets and
// automatic numbers: buClr, buSzPct, buFont, buChar, buAutoNum through GetAutoNumType;
// SubstituteBullet through bestFitOpenSymbolToMSFont), WriteRun and WriteRunProperties (size,
// weight, posture, lines, kerning, escapement, case, contour, colour, highlighting, Latin
// typeface, the hyperlink of a URL field), GetAlignment and WriteShapeTransformation. The UNO
// property sets of upstream are plain records here (DrawingMLParagraph, DrawingMLRunProps),
// filled by the caller from the model.
// Not ported: graphic bullets, the run's language, bidi text, columns, text rotation and vertical
// writing, the font scale of autofit (left to the reading application). As upstream, a shadow is
// not written: a:rPr's effects are not read back either.
// Unlike upstream, a paragraph's right margin is written, its margin and its numbering's are added
// up (as the edit engine does) and leading becomes the percentage it amounts to.
// Unlike upstream, a list style's level without a paragraph margin writes its numbering's indent
// (marL and indent), so that a master's list styles keep the outline's indents.
import { SvxDateFormat, SvxTimeFormat, type SvxFieldData } from '../../../editeng/source/items/flditem.ts';
import { escapeXml } from '../../../xmloff/source/core/xmlparse.ts';
import { encodeXString } from '../helper/attributelist.ts';
import { StarSymbolToMSMultiFont_ConvertChar } from '../../../unotools/source/misc/fontcvt.ts';
import { SdrTextVertAdjust, SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import type { EditLineStyle } from '../../../editeng/source/editeng/ContentNode.ts';
import { DFLT_ESC_PROP, GetNonAutoEscapement, type SvxCaseMap } from '../../../editeng/source/items/svxfont.ts';
import { GetNumberingType, type SvxNumberFormat } from '../../../editeng/source/items/numitem.ts';
import type { SvxLineSpacing, SvxTabStop } from '../../../editeng/source/items/paraitem.ts';
import { NumberingType } from '../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import type { Rectangle } from '../../../tools/source/generic/gen.ts';

/** oox::drawingml::convertHmmToEmu */
export const convertHmmToEmu = (nValue: number): number => Math.round(nValue * 360);
/** oox::drawingml::toTextSpacingPoint: 1/100 mm in 1/100 pt. */
export const toTextSpacingPoint = (nValue: number): number => Math.round((nValue * 72 * 100) / 2540);

/** DrawingML's insets where a body gives none, 1/100 mm. */
const mconstDefaultLeftRightInset: number = 254, mconstDefaultTopBottomInset: number = 127;

/** A paragraph's properties (its XPropertySet as WriteParagraphProperties reads it). */
export interface DrawingMLParagraph {
  /** The text; a paragraph without runs writes only its end paragraph run properties. */
  aText: string;
  /** NumberingLevel: -1 is no outline level. */
  nLevel: number;
  /** NumberingIsNumber: whether the paragraph shows its bullet. */
  bNumberingIsNumber: boolean;
  /** The numbering rule of the paragraph's level. */
  aNumbering: SvxNumberFormat | null;
  eAdjust: SvxAdjust;
  /** ParaLeftMargin, ParaFirstLineIndent, ParaTopMargin, ParaBottomMargin in 1/100 mm. */
  nParaLeftMargin: number;
  nParaFirstLineIndent: number;
  nParaTopMargin: number;
  nParaBottomMargin: number;
  /** ParaRightMargin */
  nParaRightMargin?: number;
  /** ParaLineSpacing; absent is 100 percent. */
  aLineSpacing?: SvxLineSpacing;
  /** ParaTabStops, and ParaTabStopDefaultDistance where it is not DrawingML's. */
  aTabStops?: readonly SvxTabStop[];
  nParaDefaultTabSize?: number;
  /** The paragraph sets its left margin or its alignment itself: a zero margin and a left alignment are written. */
  bOwnMargin?: boolean;
  bOwnAdjust?: boolean;
  /** The paragraph's character properties. */
  aRun: DrawingMLRunProps;
  /** The paragraph's text portions with their own character properties (the whole text in aRun's where absent). */
  aPortions?: { sText: string; aRun: DrawingMLRunProps; aField?: { sType: string; sId: string } }[];
  /** A text field the paragraph's text is (GetFieldValue): its type and id (a:fld). */
  aField?: { sType: string; sId: string };
}

/** A run's character properties. */
export interface DrawingMLRunProps {
  /** CharFontName */
  sFontName?: string;
  /** CharHeight in 1/100 mm */
  nHeight?: number;
  bBold?: boolean;
  bItalic?: boolean;
  /** CharUnderline */
  eUnderline?: EditLineStyle;
  /** CharStrikeout: STRIKEOUT_SINGLE */
  bStrikeout?: boolean;
  /** CharColor as "#rrggbb"; null is COL_AUTO. */
  sColor?: string | null;
  /** CharBackColor as "#rrggbb"; null is transparent. */
  sHighlight?: string | null;
  /** CharKerning in 1/100 mm */
  nCharKerning?: number;
  /** CharEscapement and CharEscapementHeight in percent */
  nCharEscapement?: number;
  nCharEscapementHeight?: number;
  /** CharCaseMap */
  eCaseMap?: SvxCaseMap;
  /** CharContoured */
  bContoured?: boolean;
  /** The hyperlink of a URL field: the attributes of its a:hlinkClick (r:id, action). */
  aHlinkClick?: { sRelId: string; sAction?: string };
}

/** A text body's properties (WriteText's view of the shape). */
export interface DrawingMLTextBody {
  eVertAdjust: SdrTextVertAdjust;
  /** TextFitToSize AUTOFIT: the text shrinks into the shape. */
  bAutoFit: boolean;
  /** TextAutoGrowHeight */
  bAutoGrowHeight: boolean;
  /** IsPresentationObject: the insets are written even when they are the defaults (tdf#151134). */
  bRequireInset: boolean;
  /** TextLeftDistance and so on, 1/100 mm. */
  aInsets: TextInsets;
}
/** The insets of a text body: left, top, right, bottom (1/100 mm). */
export type TextInsets = readonly [number, number, number, number];

/** The inset attributes of a:bodyPr (DrawingML::WriteBodyProps): those that are not the defaults, or all with bRequireInset. */
export function BodyPrInsets([nLeft, nTop, nRight, nBottom]: TextInsets, bRequireInset = false): string {
  return attrs({
    lIns: bRequireInset || nLeft !== mconstDefaultLeftRightInset ? convertHmmToEmu(nLeft) : undefined,
    tIns: bRequireInset || nTop !== mconstDefaultTopBottomInset ? convertHmmToEmu(nTop) : undefined,
    rIns: bRequireInset || nRight !== mconstDefaultLeftRightInset ? convertHmmToEmu(nRight) : undefined,
    bIns: bRequireInset || nBottom !== mconstDefaultTopBottomInset ? convertHmmToEmu(nBottom) : undefined,
  });
}

/** DrawingML::GetAlignment */
export function GetAlignment(nAlignment: SvxAdjust, bPlaceHolder: boolean): string | null {
  switch (nAlignment) {
    case SvxAdjust.Center: return 'ctr';
    case SvxAdjust.Right: return 'r';
    case SvxAdjust.Block: return 'just';
    case SvxAdjust.Left:
      if (bPlaceHolder) return 'l'; // in case of PPTX placeholder objects, "l" is necessary for MSO
      return null;
    default: return null;
  }
}

/** Attributes, the undefined and null ones left out. */
function attrs(a: Record<string, string | number | null | undefined | false>): string {
  let s = '';
  for (const [k, v] of Object.entries(a)) if (v !== undefined && v !== null && v !== false) s += ` ${k}="${escapeXml(String(v))}"`;
  return s;
}

/** The colour of a run: COL_AUTO is black (on a light background, mbIsBackgroundDark false). */
const WriteSolidFill = (sColor: string | null | undefined): string =>
  `<a:solidFill><a:srgbClr val="${(sColor ?? '#000000').replace(/^#/, '').toUpperCase()}"/></a:solidFill>`;

const UNDERLINE: Record<string, string> = { true: 'sng', false: 'none', double: 'dbl', dotted: 'dotted', dash: 'dash', wave: 'wavy', bold: 'heavy' };
const onOff = (b: boolean | undefined): string | undefined => (b === undefined ? undefined : b ? '1' : '0');

/**
 * DrawingML::WriteRunProperties for nElement (rPr, defRPr or endParaRPr). The size is the
 * height in points to a tenth (the model keeps 1/100 mm, upstream points as float). With bOwnOnly
 * only the properties given are written: a run of a shape, whose style's are the reader's defaults.
 */
export function WriteRunProperties(r: DrawingMLRunProps, nElement: 'rPr' | 'defRPr' | 'endParaRPr', bOwnOnly = false): string {
  let nSize: number | undefined = r.nHeight !== undefined ? Math.round((r.nHeight * 72) / 254) * 10 : bOwnOnly ? undefined : 1800;
  const nCharEscapementHeight = r.nCharEscapementHeight ?? 100;
  // Convert auto super/subscript to the offsets of the font's height
  const nCharEscapement = r.nCharEscapement ? GetNonAutoEscapement(r.nCharEscapement, nCharEscapementHeight) : 0;
  if (nCharEscapement && nCharEscapementHeight && nSize !== undefined) nSize = Math.round((nSize * nCharEscapementHeight) / 100 / DFLT_ESC_PROP * 100);
  const nKerning = r.nCharKerning ? toTextSpacingPoint(r.nCharKerning) : 0;
  const sAttrs = attrs({
    lang: bOwnOnly ? 'en-US' : undefined,
    sz: nSize,
    // For Condensed character spacing spc value is negative.
    spc: nKerning || undefined,
    b: bOwnOnly ? onOff(r.bBold) : r.bBold ? '1' : '0',
    i: bOwnOnly ? onOff(r.bItalic) : r.bItalic ? '1' : undefined,
    u: bOwnOnly && r.eUnderline === undefined ? undefined : UNDERLINE[String(r.eUnderline ?? false)],
    strike: bOwnOnly && r.bStrikeout === undefined ? undefined : r.bStrikeout ? 'sngStrike' : 'noStrike',
    baseline: nCharEscapement ? nCharEscapement * 1000 : r.nCharEscapement === 0 ? 0 : undefined,
    cap: r.eCaseMap === 'uppercase' ? 'all' : r.eCaseMap === 'smallcaps' ? 'small' : r.eCaseMap === 'none' ? 'none' : undefined,
    dirty: bOwnOnly ? '0' : undefined,
  });
  let s = '';
  if (r.bContoured) {
    // tdf#127696 If the CharContoured is true then the text color is white and the outline color is the CharColor
    s += `<a:ln>${WriteSolidFill(r.sColor)}</a:ln>${WriteSolidFill('#ffffff')}`;
  } else if (!bOwnOnly || r.sColor) s += WriteSolidFill(r.sColor);
  // tdf#128096, exporting XML_highlight to docx already works fine, so make sure this code is only run when exporting to pptx
  if (r.sHighlight) s += `<a:highlight><a:srgbClr val="${r.sHighlight.replace(/^#/, '').toUpperCase()}"/></a:highlight>`;
  if (r.sFontName) s += `<a:latin typeface="${escapeXml(r.sFontName)}"/>`;
  if (r.aHlinkClick) s += `<a:hlinkClick${attrs({ 'r:id': r.aHlinkClick.sRelId, action: r.aHlinkClick.sAction })}/>`;
  return s ? `<a:${nElement}${sAttrs}>${s}</a:${nElement}>` : `<a:${nElement}${sAttrs}/>`;
}

/**
 * DrawingML::SubstituteBullet with msfilter::util::bestFitOpenSymbolToMSFont: an OpenSymbol
 * bullet as a Microsoft symbol font's character, else the Unicode character in the text's font.
 */
export function SubstituteBullet(cBulletId: string, sFontName: string): { cBullet: string; sFont: string; bSymbol: boolean } {
  if (sFontName && !/^(OpenSymbol|StarSymbol)$/i.test(sFontName)) return { cBullet: cBulletId, sFont: sFontName, bSymbol: false };
  const r = StarSymbolToMSMultiFont_ConvertChar(cBulletId);
  if (r) return { cBullet: String.fromCharCode(r.cIndex | 0xf000), sFont: r.sFont, bSymbol: true };
  const c = cBulletId.codePointAt(0) ?? 0x2022;
  // Ok we can't fit into a known windows unicode font, but we are not in the private area, so
  // we are a standardized symbol, so turn off the symbol bit and let words own font substitution kick in
  if (c < 0xe000 || c > 0xf8ff) return { cBullet: cBulletId, sFont: 'Arial', bSymbol: false };
  // Well we don't have an available substitution, and we're in our private area, so give up and show a standard bullet symbol
  return { cBullet: 'l', sFont: 'Wingdings', bSymbol: true };
}

/** GetAutoNumType: ST_TextAutonumberScheme of a number, '' for none that DrawingML has. */
export function GetAutoNumType(nNumberingType: NumberingType, bSDot: boolean, bPBehind: boolean, bPBoth: boolean): string {
  let sPrefixSuffix = '';
  if (bPBoth) sPrefixSuffix = 'ParenBoth';
  else if (bPBehind) sPrefixSuffix = 'ParenR';
  else if (bSDot) sPrefixSuffix = 'Period';

  switch (nNumberingType) {
    case NumberingType.CHARS_UPPER_LETTER_N:
    case NumberingType.CHARS_UPPER_LETTER: return `alphaUc${sPrefixSuffix || 'Period'}`;
    case NumberingType.CHARS_LOWER_LETTER_N:
    case NumberingType.CHARS_LOWER_LETTER: return `alphaLc${sPrefixSuffix || 'Period'}`;
    case NumberingType.ROMAN_UPPER: return `romanUc${sPrefixSuffix || 'Period'}`;
    case NumberingType.ROMAN_LOWER: return `romanLc${sPrefixSuffix || 'Period'}`;
    case NumberingType.ARABIC: return `arabic${sPrefixSuffix || 'Plain'}`;
    // upstream has no scheme for these, though its import reads them
    case NumberingType.CIRCLE_NUMBER: return 'circleNumDbPlain';
    case NumberingType.NUMBER_UPPER_ZH: return bSDot ? 'ea1ChsPeriod' : 'ea1ChsPlain';
    case NumberingType.NUMBER_UPPER_ZH_TW: return bSDot ? 'ea1ChtPeriod' : 'ea1ChtPlain';
    case NumberingType.CHARS_THAI: return `thaiAlpha${sPrefixSuffix || 'Period'}`;
    case NumberingType.CHARS_HEBREW: return 'hebrew2Minus';
    default: return '';
  }
}

/**
 * DrawingML::WriteParagraphNumbering: a bullet's or number's colour, size, font and character or
 * type. A numbering DrawingML has no type for is written as arabic numbers.
 */
export function WriteParagraphNumbering(aNumbering: SvxNumberFormat | null, nLevel: number): string {
  if (nLevel < 0 || !aNumbering) return '';
  const nNumberingType = GetNumberingType(aNumbering);
  if (nNumberingType === NumberingType.NUMBER_NONE) return '';
  let s = '';
  if (aNumbering.nBulletColor) s += `<a:buClr><a:srgbClr val="${aNumbering.nBulletColor.replace(/^#/, '').toUpperCase()}"/></a:buClr>`;
  const nBulletRelSize = aNumbering.nBulletRelSize;
  if (nBulletRelSize && nBulletRelSize !== 100) s += `<a:buSzPct val="${Math.min(400000, Math.max(25000, 1000 * nBulletRelSize))}"/>`;
  if (nNumberingType === NumberingType.CHAR_SPECIAL || nNumberingType === NumberingType.BITMAP) {
    const b = SubstituteBullet(aNumbering.cBullet || '•', aNumbering.sBulletFont ?? 'OpenSymbol');
    s += `<a:buFont${attrs({ typeface: b.sFont, charset: b.bSymbol ? '2' : undefined })}/>`;
    s += `<a:buChar char="${escapeXml(b.cBullet)}"/>`;
    return s;
  }
  if (aNumbering.sBulletFont) s += `<a:buFont typeface="${escapeXml(aNumbering.sBulletFont)}"/>`;
  const sPrefix = aNumbering.sPrefix ?? '', sSuffix = aNumbering.sSuffix ?? '';
  const bPBehind = sSuffix.startsWith(')');
  const flags = [sSuffix.startsWith('.'), bPBehind, bPBehind && sPrefix.startsWith('(')] as const;
  const nStartWith = aNumbering.nStart ?? 1;
  s += `<a:buAutoNum${attrs({ type: GetAutoNumType(nNumberingType, ...flags) || GetAutoNumType(NumberingType.ARABIC, ...flags), startAt: nStartWith > 1 ? nStartWith : undefined })}/>`;
  return s;
}

/** DrawingML::WriteLinespacing; fFirstCharHeight is the first character's in 1/100 mm. */
export function WriteLinespacing(rSpacing: SvxLineSpacing, fFirstCharHeight: number): string {
  if (rSpacing.rule === 'proportional') return `<a:spcPct val="${Math.round(rSpacing.value * 1000)}"/>`;
  // a line's height is about 1.17 of its font's
  if (rSpacing.rule === 'leading') return `<a:spcPct val="${Math.round(100 + (rSpacing.value * 100) / (fFirstCharHeight * 1.17)) * 1000}"/>`;
  // 100% proportional line spacing = single line spacing
  if (rSpacing.rule === 'min' && fFirstCharHeight > rSpacing.value) return '<a:spcPct val="100000"/>';
  return `<a:spcPts val="${toTextSpacingPoint(rSpacing.value)}"/>`;
}

/** DrawingML::WriteParagraphTabStops */
export function WriteParagraphTabStops(aTabStops: readonly SvxTabStop[] | undefined): string {
  if (!aTabStops?.length) return '';
  const MAX_TAB_STOPS = 32;
  return `<a:tabLst>${aTabStops.slice(0, MAX_TAB_STOPS).map((t) => `<a:tab pos="${convertHmmToEmu(t.nTabPos)}" algn="${t.eAdjustment === 'decimal' ? 'dec' : t.eAdjustment === 'right' ? 'r' : t.eAdjustment === 'center' ? 'ctr' : 'l'}"/>`).join('')}</a:tabLst>`;
}

/**
 * DrawingML::WriteParagraphProperties: a paragraph's (nElement pPr) or a list style level's
 * (lvl1pPr …) properties; a level is left open for its defRPr. Returns '' when a paragraph has
 * nothing to write.
 */
export function WriteParagraphProperties(p: DrawingMLParagraph, nElement: string, bPlaceholder: boolean): string {
  const nLevel = p.nLevel;
  let bWriteNumbering = true;
  let bForceZeroIndent = false;
  if (bPlaceholder) {
    const bNumberingOnThisLevel = nLevel > -1 && !!p.aNumbering;
    const bIsNumberingVisible = p.bNumberingIsNumber;
    const bIsLineEmpty = !p.aText.length;
    bWriteNumbering = !bIsLineEmpty && bIsNumberingVisible && nLevel !== -1;
    bForceZeroIndent = !bIsNumberingVisible || bIsLineEmpty || !bNumberingOnThisLevel;
  }

  const nAlignment = p.eAdjust;
  let nParaLeftMargin = p.nParaLeftMargin;
  const nParaRightMargin = p.nParaRightMargin ?? 0;
  const nParaFirstLineIndent = p.nParaFirstLineIndent;
  const nParaTopMargin = p.nParaTopMargin;
  const nParaBottomMargin = p.nParaBottomMargin;
  let nLeftMargin = nLevel >= 0 && p.aNumbering ? p.aNumbering.nAbsLSpace : 0;
  const nLineIndentation = nLevel >= 0 && p.aNumbering ? p.aNumbering.nFirstLineOffset : 0;

  const bHasLinespacing = !!p.aLineSpacing;
  if (bWriteNumbering && !bForceZeroIndent) {
    if (!(nLevel !== -1 || nAlignment !== SvxAdjust.Left || p.bOwnAdjust || bHasLinespacing || nParaLeftMargin || p.bOwnMargin || nParaRightMargin
      || nParaFirstLineIndent || nParaTopMargin || nParaBottomMargin || p.aTabStops?.length || p.nParaDefaultTabSize)) return '';
  }

  // ST_TextIndentLevelType
  const nOutLevel = Math.min(nLevel, 8);
  // ST_TextMargin: The margin value can't be greater than 51206400 Emu, which is 142240 MM100 ([ISO/IEC 29500-1] 20.1.10.72)
  const nMaxMarginVal = 142240;
  if (nParaLeftMargin > nMaxMarginVal) nParaLeftMargin = 0;
  if (nLeftMargin > nMaxMarginVal) nLeftMargin = 0;

  const bIsListStyle = /^lvl[1-9]pPr$/.test(nElement);
  // a list style's level without a paragraph margin of its own takes its numbering's indent
  // (upstream writes none there: the paragraphs carry it, which the presentation import does not read)
  const nMarL = nParaLeftMargin + (bIsListStyle && (bForceZeroIndent || !bWriteNumbering) ? 0 : nLeftMargin);
  const nIndent = nParaFirstLineIndent + (bForceZeroIndent || !bWriteNumbering ? 0 : nLineIndentation);
  let s = `<a:${nElement}${attrs({
    marL: nMarL > 0 || p.bOwnMargin ? convertHmmToEmu(Math.max(0, nMarL)) : undefined,
    marR: nParaRightMargin > 0 ? convertHmmToEmu(nParaRightMargin) : undefined,
    lvl: nOutLevel > 0 ? nOutLevel : undefined,
    indent: bForceZeroIndent || nIndent !== 0 || p.bOwnMargin ? convertHmmToEmu(nIndent) : undefined,
    algn: GetAlignment(nAlignment, bPlaceholder || !!p.bOwnAdjust),
    defTabSz: p.nParaDefaultTabSize ? convertHmmToEmu(p.nParaDefaultTabSize) : undefined,
  })}>`;

  if (bHasLinespacing) s += `<a:lnSpc>${WriteLinespacing(p.aLineSpacing!, (p.aPortions?.[0]?.aRun ?? p.aRun).nHeight ?? 635)}</a:lnSpc>`;
  if (nParaTopMargin !== 0) s += `<a:spcBef><a:spcPts val="${toTextSpacingPoint(nParaTopMargin)}"/></a:spcBef>`;
  if (nParaBottomMargin !== 0) s += `<a:spcAft><a:spcPts val="${toTextSpacingPoint(nParaBottomMargin)}"/></a:spcAft>`;

  if (!bWriteNumbering) s += '<a:buNone/>';
  else s += WriteParagraphNumbering(p.aNumbering, nLevel);

  s += WriteParagraphTabStops(p.aTabStops);

  // do not end element for lstStyles since, defRPr should be stacked inside it
  if (!bIsListStyle) s += `</a:${nElement}>`;
  return s;
}

/** DrawingML::WriteRun: a text run (a line break inside the text is an a:br), or a field. */
export function WriteRun(sText: string, r: DrawingMLRunProps, aField?: DrawingMLParagraph['aField'], bOwnOnly = false): string {
  if (aField) return `<a:fld id="${escapeXml(aField.sId)}" type="${escapeXml(aField.sType)}">${WriteRunProperties(r, 'rPr')}<a:t>${escapeXml(encodeXString(sText))}</a:t></a:fld>`;
  const rPr = WriteRunProperties(r, 'rPr', bOwnOnly);
  return sText.split('\v').map((t) => (t || !sText ? `<a:r>${rPr}<a:t>${escapeXml(encodeXString(t))}</a:t></a:r>` : '')).join(`<a:br>${rPr}</a:br>`);
}

/** DrawingML::WriteParagraph: properties, a run for each of its text portions, the end paragraph run properties. */
export function WriteParagraph(p: DrawingMLParagraph, bPlaceholder: boolean, bOwnOnly = false): string {
  const runs = !p.aText ? '' : p.aPortions && !p.aField ? p.aPortions.map((r) => WriteRun(r.sText, r.aRun, r.aField, bOwnOnly)).join('') : WriteRun(p.aText, p.aRun, p.aField, bOwnOnly);
  return `<a:p>${WriteParagraphProperties(p, 'pPr', bPlaceholder)}${runs}${bOwnOnly && p.aText ? '' : WriteRunProperties(p.aRun, 'endParaRPr', bOwnOnly)}</a:p>`;
}

/** DrawingML::WriteLstStyles: the levels of a list style, each with its default run properties. */
export function WriteLstStyles(aLevels: readonly DrawingMLParagraph[]): string {
  if (!aLevels.length) return '';
  return `<a:lstStyle>${aLevels.map((p, i) => `${WriteParagraphProperties(p, `lvl${i + 1}pPr`, true)}${WriteRunProperties(p.aRun, 'defRPr')}</a:lvl${i + 1}pPr>`).join('')}</a:lstStyle>`;
}

const ANCHOR: Record<SdrTextVertAdjust, string> = {
  [SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP]: 't', [SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER]: 'ctr',
  [SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM]: 'b', [SdrTextVertAdjust.SDRTEXTVERTADJUST_BLOCK]: 't',
};

/**
 * DrawingML::WriteText for a presentation (DOCUMENT_PPTX): the body properties (the
 * insets, the anchor, normAutofit for AUTOFIT, else spAutoFit or noAutofit),
 * the list style (bWritePropertiesAsLstStyles) and the paragraphs, in a nXmlNamespace:txBody.
 */
export function WriteText(b: DrawingMLTextBody, aParagraphs: readonly DrawingMLParagraph[], nXmlNamespace: string, aLstStyle: readonly DrawingMLParagraph[] = [], bPlaceholder = true): string {
  const bodyPr = `<a:bodyPr${BodyPrInsets(b.aInsets, b.bRequireInset)}${attrs({
    anchor: ANCHOR[b.eVertAdjust] ?? 't',
  })}>${b.bAutoFit ? '<a:normAutofit/>' : b.bAutoGrowHeight ? '<a:spAutoFit/>' : '<a:noAutofit/>'}</a:bodyPr>`;
  const paras = aParagraphs.length ? aParagraphs : [];
  return `<${nXmlNamespace}:txBody>${bodyPr}${WriteLstStyles(aLstStyle)}${paras.map((p) => WriteParagraph(p, bPlaceholder)).join('')}</${nXmlNamespace}:txBody>`;
}

/** DrawingML::WriteShapeTransformation: the a:xfrm of an unrotated, unflipped shape. */
export function WriteShapeTransformation(rRect: Rectangle): string {
  return `<a:xfrm><a:off x="${convertHmmToEmu(rRect.Left())}" y="${convertHmmToEmu(rRect.Top())}"/><a:ext cx="${convertHmmToEmu(rRect.GetWidth())}" cy="${convertHmmToEmu(rRect.GetHeight())}"/></a:xfrm>`;
}

/** DrawingML::WritePresetShape for a shape without adjustments. */
export const WritePresetShape = (sShape: string): string => `<a:prstGeom prst="${sShape}"><a:avLst/></a:prstGeom>`;

/** DrawingML::GetDatetimeTypeFromDateTime: the field type of a date and time format. */
export function GetDatetimeTypeFromDateTime(eDate: SvxDateFormat, eTime: SvxTimeFormat): string {
  let aDateField = '';
  switch (eDate) {
    case SvxDateFormat.StdSmall:
    case SvxDateFormat.A: aDateField = 'datetime'; break;
    case SvxDateFormat.B: aDateField = 'datetime1'; break; // 13/02/1996
    case SvxDateFormat.C: aDateField = 'datetime5'; break;
    case SvxDateFormat.D: aDateField = 'datetime3'; break; // 13 February 1996
    case SvxDateFormat.StdBig:
    case SvxDateFormat.E:
    case SvxDateFormat.F: aDateField = 'datetime2'; break;
  }
  let aTimeField = '';
  switch (eTime) {
    case SvxTimeFormat.Standard:
    case SvxTimeFormat.HH24_MM_SS:
    case SvxTimeFormat.HH24_MM_SS_00: aTimeField = 'datetime11'; break; // 13:49:38
    case SvxTimeFormat.HH24_MM: aTimeField = 'datetime10'; break; // 13:49
    case SvxTimeFormat.HH12_MM: aTimeField = 'datetime12'; break; // 01:49 PM
    case SvxTimeFormat.HH12_MM_SS:
    case SvxTimeFormat.HH12_MM_SS_00: aTimeField = 'datetime13'; break; // 01:49:38 PM
  }
  if (!aDateField || !aTimeField) return aDateField || aTimeField;
  // only datetime formats that have Date and HH:MM:SS, or Date and HH:MM
  return aTimeField === 'datetime11' || aTimeField === 'datetime13' ? 'datetime9' : 'datetime8';
}

/** DrawingML::GetFieldValue: the type a field is written with; '' for one that is written as its text. */
export function GetFieldValue(pField: SvxFieldData): string {
  switch (pField.eKind) {
    case 'page': return 'slidenum';
    case 'pages': return 'slidecount';
    case 'pagetitle': return 'slidename';
    case 'date': return pField.nFixDate === undefined ? GetDatetimeTypeFromDateTime(pField.eFormat, SvxTimeFormat.AppDefault) : '';
    case 'time': return pField.nFixTime === undefined ? GetDatetimeTypeFromDateTime(SvxDateFormat.AppDefault, pField.eFormat) : '';
    case 'file': return pField.aFix === undefined ? 'file' : '';
    case 'author': return pField.aFix === undefined ? 'author' : '';
    default: return '';
  }
}
