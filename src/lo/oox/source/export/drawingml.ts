// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/export/drawingml.cxx partial
// DrawingML's text export, as far as the presentation export needs it: WriteText (the a:bodyPr
// with its insets, anchor and autofit, the list styles of a master's placeholders, the
// paragraphs), WriteParagraph, WriteParagraphProperties, WriteParagraphNumbering (character
// bullets: buSzPct, buFont, buChar; SubstituteBullet through bestFitOpenSymbolToMSFont),
// WriteRun and WriteRunProperties (size, weight, posture, underline, colour, Latin typeface),
// GetAlignment and WriteShapeTransformation. The UNO property sets of upstream are plain
// records here (DrawingMLParagraph, DrawingMLRunProps), filled by the caller from the model.
// Not ported: line spacing, tab stops, graphic bullets and automatic numbering, the run's
// language, kerning, escapement, highlighting, hyperlinks and fields, bidi text, columns, text
// rotation and vertical writing, the font scale of autofit (left to the reading application).
// Unlike upstream, a list style's level without a paragraph margin writes its numbering's indent
// (marL and indent), so that a master's list styles keep the outline's indents.
import { SvxDateFormat, SvxTimeFormat, type SvxFieldData } from '../../../editeng/source/items/flditem.ts';
import { escapeXml } from '../../../xmloff/source/core/xmlparse.ts';
import { encodeXString } from '../helper/attributelist.ts';
import { StarSymbolToMSMultiFont_ConvertChar } from '../../../unotools/source/misc/fontcvt.ts';
import { SdrTextVertAdjust, SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import type { Rectangle } from '../../../tools/source/generic/gen.ts';

/** oox::drawingml::convertHmmToEmu */
export const convertHmmToEmu = (nValue: number): number => Math.round(nValue * 360);
/** oox::drawingml::toTextSpacingPoint: 1/100 mm in 1/100 pt. */
export const toTextSpacingPoint = (nValue: number): number => Math.round((nValue * 72 * 100) / 2540);

/** SdrTextObj's default text distances in 1/100 mm (mconstDefaultLeftRightInset and mconstDefaultTopBottomInset are 254 and 127). */
export const TEXT_LEFTRIGHT_DIST: number = 250, TEXT_UPPERLOWER_DIST: number = 125;
const mconstDefaultLeftRightInset: number = 254, mconstDefaultTopBottomInset: number = 127;

/** A level's numbering rule (NumberingRules' entry): a character bullet; null is NUMBER_NONE. */
export interface DrawingMLNumbering {
  /** BulletChar, in BulletFont (OpenSymbol when not given). */
  cBulletChar: string;
  sBulletFont?: string;
  /** BulletRelSize in percent. */
  nBulletRelSize: number;
  /** LeftMargin and FirstLineOffset in 1/100 mm. */
  nLeftMargin: number;
  nFirstLineOffset: number;
}

/** A paragraph's properties (its XPropertySet as WriteParagraphProperties reads it). */
export interface DrawingMLParagraph {
  /** The text; a paragraph without runs writes only its end paragraph run properties. */
  aText: string;
  /** NumberingLevel: -1 is no outline level. */
  nLevel: number;
  /** NumberingIsNumber: whether the paragraph shows its bullet. */
  bNumberingIsNumber: boolean;
  /** The numbering rule of the paragraph's level. */
  aNumbering: DrawingMLNumbering | null;
  eAdjust: SvxAdjust;
  /** ParaLeftMargin, ParaFirstLineIndent, ParaTopMargin, ParaBottomMargin in 1/100 mm. */
  nParaLeftMargin: number;
  nParaFirstLineIndent: number;
  nParaTopMargin: number;
  nParaBottomMargin: number;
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
  bUnderline?: boolean;
  /** CharStrikeout: STRIKEOUT_SINGLE */
  bStrikeout?: boolean;
  /** CharColor as "#rrggbb"; null is COL_AUTO. */
  sColor?: string | null;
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

/**
 * DrawingML::WriteRunProperties for nElement (rPr, defRPr or endParaRPr). The size is the
 * height in points to a tenth (the model keeps 1/100 mm, upstream points as float).
 */
export function WriteRunProperties(r: DrawingMLRunProps, nElement: 'rPr' | 'defRPr' | 'endParaRPr'): string {
  const nSize = r.nHeight !== undefined ? Math.round((r.nHeight * 72) / 254) * 10 : 1800;
  const sAttrs = attrs({ sz: nSize, b: r.bBold ? '1' : '0', i: r.bItalic ? '1' : undefined, u: r.bUnderline ? 'sng' : 'none', strike: r.bStrikeout ? 'sngStrike' : 'noStrike' });
  return `<a:${nElement}${sAttrs}>${WriteSolidFill(r.sColor)}${r.sFontName ? `<a:latin typeface="${escapeXml(r.sFontName)}"/>` : ''}</a:${nElement}>`;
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

/** DrawingML::WriteParagraphNumbering: a character bullet's size, font and character. */
export function WriteParagraphNumbering(aNumbering: DrawingMLNumbering | null, nLevel: number): string {
  if (nLevel < 0 || !aNumbering) return '';
  let s = '';
  const nBulletRelSize = aNumbering.nBulletRelSize;
  if (nBulletRelSize && nBulletRelSize !== 100) s += `<a:buSzPct val="${Math.min(400000, Math.max(25000, 1000 * nBulletRelSize))}"/>`;
  // SVX_NUM_CHAR_SPECIAL
  const b = SubstituteBullet(aNumbering.cBulletChar || '•', aNumbering.sBulletFont ?? 'OpenSymbol');
  s += `<a:buFont${attrs({ typeface: b.sFont, charset: b.bSymbol ? '2' : undefined })}/>`;
  s += `<a:buChar char="${escapeXml(b.cBullet)}"/>`;
  return s;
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
  const nParaFirstLineIndent = p.nParaFirstLineIndent;
  const nParaTopMargin = p.nParaTopMargin;
  const nParaBottomMargin = p.nParaBottomMargin;
  let nLeftMargin = nLevel >= 0 && p.aNumbering ? p.aNumbering.nLeftMargin : 0;
  const nLineIndentation = nLevel >= 0 && p.aNumbering ? p.aNumbering.nFirstLineOffset : 0;

  if (bWriteNumbering && !bForceZeroIndent) {
    if (!(nLevel !== -1 || nAlignment !== SvxAdjust.Left)) return '';
  }

  // ST_TextIndentLevelType
  const nOutLevel = Math.min(nLevel, 8);
  // ST_TextMargin: The margin value can't be greater than 51206400 Emu, which is 142240 MM100 ([ISO/IEC 29500-1] 20.1.10.72)
  const nMaxMarginVal = 142240;
  if (nParaLeftMargin > nMaxMarginVal) nParaLeftMargin = 0;
  if (nLeftMargin > nMaxMarginVal) nLeftMargin = 0;

  const bIsListStyle = /^lvl[1-9]pPr$/.test(nElement);
  let s: string;
  if (nParaLeftMargin || bIsListStyle) { // For Paragraph or List-Style elements
    // a list style's level without a paragraph margin of its own takes its numbering's indent
    // (upstream writes none there: the paragraphs carry it, which the presentation import does not read)
    const bNumberingIndent = bIsListStyle && !nParaLeftMargin && !bForceZeroIndent && bWriteNumbering;
    const nMarL = bNumberingIndent ? nLeftMargin : nParaLeftMargin;
    const nIndent = bNumberingIndent ? nLineIndentation : nParaFirstLineIndent;
    s = `<a:${nElement}${attrs({
      marL: nMarL > 0 ? convertHmmToEmu(nMarL) : undefined,
      lvl: nOutLevel > 0 ? nOutLevel : undefined,
      indent: bForceZeroIndent || nIndent !== 0 ? (bForceZeroIndent && nIndent === 0 ? 0 : convertHmmToEmu(nIndent)) : undefined,
      algn: GetAlignment(nAlignment, bPlaceholder),
    })}>`;
  } else {
    s = `<a:${nElement}${attrs({
      marL: nLeftMargin > 0 ? convertHmmToEmu(nLeftMargin) : undefined,
      lvl: nOutLevel > 0 ? nOutLevel : undefined,
      indent: bForceZeroIndent || nLineIndentation !== 0 ? (!bForceZeroIndent ? convertHmmToEmu(nLineIndentation) : 0) : undefined,
      algn: GetAlignment(nAlignment, bPlaceholder),
    })}>`;
  }

  if (nParaTopMargin !== 0) s += `<a:spcBef><a:spcPts val="${toTextSpacingPoint(nParaTopMargin)}"/></a:spcBef>`;
  if (nParaBottomMargin !== 0) s += `<a:spcAft><a:spcPts val="${toTextSpacingPoint(nParaBottomMargin)}"/></a:spcAft>`;

  if (!bWriteNumbering) s += '<a:buNone/>';
  else s += WriteParagraphNumbering(p.aNumbering, nLevel);

  // do not end element for lstStyles since, defRPr should be stacked inside it
  if (!bIsListStyle) s += `</a:${nElement}>`;
  return s;
}

/** DrawingML::WriteRun: a text run (a line break inside the text is an a:br), or a field. */
export function WriteRun(sText: string, r: DrawingMLRunProps, aField?: DrawingMLParagraph['aField']): string {
  if (aField) return `<a:fld id="${escapeXml(aField.sId)}" type="${escapeXml(aField.sType)}">${WriteRunProperties(r, 'rPr')}<a:t>${escapeXml(encodeXString(sText))}</a:t></a:fld>`;
  return sText.split('\n').map((t) => `<a:r>${WriteRunProperties(r, 'rPr')}<a:t>${escapeXml(encodeXString(t))}</a:t></a:r>`).join(`<a:br>${WriteRunProperties(r, 'rPr')}</a:br>`);
}

/** DrawingML::WriteParagraph: properties, a run for each of its text portions, the end paragraph run properties. */
export function WriteParagraph(p: DrawingMLParagraph, bPlaceholder: boolean): string {
  const runs = !p.aText ? '' : p.aPortions && !p.aField ? p.aPortions.map((r) => WriteRun(r.sText, r.aRun, r.aField)).join('') : WriteRun(p.aText, p.aRun, p.aField);
  return `<a:p>${WriteParagraphProperties(p, 'pPr', bPlaceholder)}${runs}${WriteRunProperties(p.aRun, 'endParaRPr')}</a:p>`;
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
 * DrawingML::WriteText for a presentation (DOCUMENT_PPTX): the body properties (the default
 * insets of a text object, the anchor, normAutofit for AUTOFIT, else spAutoFit or noAutofit),
 * the list style (bWritePropertiesAsLstStyles) and the paragraphs, in a nXmlNamespace:txBody.
 */
export function WriteText(b: DrawingMLTextBody, aParagraphs: readonly DrawingMLParagraph[], nXmlNamespace: string, aLstStyle: readonly DrawingMLParagraph[] = [], bPlaceholder = true): string {
  const nLeft = TEXT_LEFTRIGHT_DIST, nRight = TEXT_LEFTRIGHT_DIST, nTop = TEXT_UPPERLOWER_DIST, nBottom = TEXT_UPPERLOWER_DIST;
  const bodyPr = `<a:bodyPr${attrs({
    lIns: b.bRequireInset || nLeft !== mconstDefaultLeftRightInset ? convertHmmToEmu(nLeft) : undefined,
    tIns: b.bRequireInset || nTop !== mconstDefaultTopBottomInset ? convertHmmToEmu(nTop) : undefined,
    rIns: b.bRequireInset || nRight !== mconstDefaultLeftRightInset ? convertHmmToEmu(nRight) : undefined,
    bIns: b.bRequireInset || nBottom !== mconstDefaultTopBottomInset ? convertHmmToEmu(nBottom) : undefined,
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
