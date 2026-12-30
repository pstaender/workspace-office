// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/textparagraphproperties.cxx reduced
// @upstream oox/source/drawingml/textparagraphpropertiescontext.cxx reduced
// @upstream oox/source/drawingml/textspacingcontext.cxx partial
// @upstream oox/source/drawingml/texttabstoplistcontext.cxx partial
// @upstream oox/inc/drawingml/textspacing.hxx partial
// A paragraph's (a:pPr) or a list style level's (a:lvlNpPr) properties read from their parsed
// element: alignment, margins, spacing, tab stops, default tab size and the bullet or number
// (BulletList with its setType table), and their combination (apply). pushToPropSet is split:
// ToParaItems gives the edit engine's paragraph items, ToNumberFormat the level's number format.
// Reduced: graphic bullets are only recognised (the caller reports them), a bullet size in points
// is taken relative to the text's (upstream gives the bullet's font that height), and hyphenation,
// hanging punctuation and the writing direction are left out. Numberings upstream knows no type
// for (Hindi, the double byte Arabic and Japanese ones) become plain Arabic numbers instead of none.
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { localName } from '../core/relations.ts';
import { RecodeBullet } from '../../../unotools/source/misc/fontcvt.ts';
import { NumberingType } from '../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import type { EditParaItems } from '../../../editeng/source/outliner/outlobj.ts';
import type { SvxNumberFormat } from '../../../editeng/source/items/numitem.ts';
import type { SvxLineSpacing, SvxTabAdjust, SvxTabStop } from '../../../editeng/source/items/paraitem.ts';
import { GetColor, type ThemeColors } from './color.ts';

/** GetCoordinate: EMU in 1/100 mm. */
const GetCoordinate = (n: number): number => Math.round(n / 360);
/** GetTextSpacingPoint: 1/100 pt in 1/100 mm. */
const GetTextSpacingPoint = (n: number): number => Math.round((n * 2540) / 7200);

const kid = (e: XmlElement | undefined, name: string): XmlElement | undefined => (e ? childElements(e).find((c) => localName(c) === name) : undefined);
const num = (e: XmlElement | undefined, name: string): number | undefined => {
  const v = e?.attrs.get(name);
  const n = v === undefined ? NaN : v.endsWith('%') ? parseFloat(v) * 1000 : Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** TextSpacing: percent or an exact height in 1/100 mm. */
export interface TextSpacing { nUnit: 'Percent' | 'Points'; nValue: number }

/** BulletList */
export interface BulletList {
  /** absent: not given; NUMBER_NONE: no bullet (setNone) */
  mnNumberingType?: NumberingType;
  msBulletChar?: string;
  msNumberingPrefix?: string;
  msNumberingSuffix?: string;
  mnStartAt?: number;
  /** percent */
  mnSize?: number;
  /** 1/100 mm */
  mnFontSize?: number;
  maBulletFont?: { sTypeface: string; bSymbol: boolean };
  maBulletColor?: string;
  mbBulletColorFollowText?: boolean;
  mbBulletFontFollowText?: boolean;
  mbBulletSizeFollowText?: boolean;
}

export interface TextParagraphProperties {
  maBulletList: BulletList;
  maParaTopMargin?: TextSpacing;
  maParaBottomMargin?: TextSpacing;
  maLineSpacing?: TextSpacing;
  moParaLeftMargin?: number;
  moParaRightMargin?: number;
  moFirstLineIndentation?: number;
  moDefaultTabSize?: number;
  maTabList?: readonly SvxTabStop[];
}

function readSpacing(e: XmlElement | undefined): TextSpacing | undefined {
  const pct = num(kid(e, 'spcPct'), 'val');
  if (pct !== undefined) return { nUnit: 'Percent', nValue: pct / 1000 };
  const pts = num(kid(e, 'spcPts'), 'val');
  return pts !== undefined ? { nUnit: 'Points', nValue: GetTextSpacingPoint(pts) } : undefined;
}

/** BulletList::setType: a number's type and what is around it, by ST_TextAutonumberScheme. */
export function setType(sType: string): Pick<BulletList, 'mnNumberingType' | 'msNumberingPrefix' | 'msNumberingSuffix'> {
  const m = /^(.*?)(ParenBoth|ParenR|Period|Plain|Minus)$/.exec(sType);
  const sKind = m?.[1] ?? '', sSuffix = m?.[2] ?? '';
  const suffix = {
    msNumberingPrefix: sSuffix === 'ParenBoth' ? '(' : '',
    msNumberingSuffix: sSuffix === 'ParenBoth' || sSuffix === 'ParenR' ? ')' : sSuffix === 'Period' ? '.' : sSuffix === 'Minus' && sKind === 'hebrew2' ? '-' : '',
  };
  switch (sKind) {
    case 'alphaLc': return { mnNumberingType: NumberingType.CHARS_LOWER_LETTER, ...suffix };
    case 'alphaUc': return { mnNumberingType: NumberingType.CHARS_UPPER_LETTER, ...suffix };
    case 'romanLc': return { mnNumberingType: NumberingType.ROMAN_LOWER, ...suffix };
    case 'romanUc': return { mnNumberingType: NumberingType.ROMAN_UPPER, ...suffix };
    case 'circleNumDb':
    case 'circleNumWdBlack':
    case 'circleNumWdWhite': return { mnNumberingType: NumberingType.CIRCLE_NUMBER, ...suffix };
    case 'ea1Chs': return { mnNumberingType: NumberingType.NUMBER_UPPER_ZH, ...suffix };
    case 'ea1Cht': return { mnNumberingType: NumberingType.NUMBER_UPPER_ZH_TW, ...suffix };
    case 'hebrew2': return { mnNumberingType: NumberingType.CHARS_HEBREW, ...suffix };
    case 'thaiAlpha':
    case 'thaiNum': return { mnNumberingType: NumberingType.CHARS_THAI, ...suffix };
    default: return { mnNumberingType: NumberingType.ARABIC, ...suffix };
  }
}

const SYMBOL_FONTS = /^(Wingdings( [23])?|Monotype Sorts( 2)?|Webdings|StarBats|StarMath|ZapfDingbats|Symbol)$/i;

/** TextParagraphPropertiesContext: a level's or a paragraph's properties. */
export function ReadTextParagraphProperties(p: XmlElement | undefined, theme: ThemeColors, fnTypeface: (s: string | undefined) => string | undefined): TextParagraphProperties {
  const mrBulletList: BulletList = {};
  const out: TextParagraphProperties = { maBulletList: mrBulletList };
  if (!p) return out;
  const coord = (n: string) => { const v = num(p, n); return v === undefined ? undefined : GetCoordinate(v); };
  out.moDefaultTabSize = coord('defTabSz');
  out.moFirstLineIndentation = coord('indent');
  out.moParaLeftMargin = coord('marL');
  out.moParaRightMargin = coord('marR');

  for (const e of childElements(p)) {
    switch (localName(e)) {
      case 'lnSpc': out.maLineSpacing = readSpacing(e); break;
      case 'spcBef': out.maParaTopMargin = readSpacing(e); break;
      case 'spcAft': out.maParaBottomMargin = readSpacing(e); break;
      // EG_TextBulletColor
      case 'buClrTx': mrBulletList.mbBulletColorFollowText = true; break;
      case 'buClr': {
        const c = GetColor(e, theme);
        if (c) { mrBulletList.maBulletColor = c.toLowerCase(); mrBulletList.mbBulletColorFollowText = false; }
        break;
      }
      // EG_TextBulletSize
      case 'buSzTx': mrBulletList.mbBulletSizeFollowText = true; break;
      case 'buSzPct': {
        const v = num(e, 'val');
        if (v !== undefined) { mrBulletList.mnSize = Math.round(v / 1000); mrBulletList.mbBulletSizeFollowText = false; mrBulletList.mnFontSize = 0; }
        break;
      }
      case 'buSzPts': {
        const v = num(e, 'val');
        if (v !== undefined) { mrBulletList.mnFontSize = GetTextSpacingPoint(v); mrBulletList.mbBulletSizeFollowText = false; }
        break;
      }
      // EG_TextBulletTypeface
      case 'buFontTx': mrBulletList.mbBulletFontFollowText = true; break;
      case 'buFont': {
        const sTypeface = fnTypeface(e.attrs.get('typeface'));
        if (sTypeface) { mrBulletList.maBulletFont = { sTypeface, bSymbol: e.attrs.get('charset') === '2' || SYMBOL_FONTS.test(sTypeface) }; mrBulletList.mbBulletFontFollowText = false; }
        break;
      }
      // EG_TextBullet
      case 'buNone': mrBulletList.mnNumberingType = NumberingType.NUMBER_NONE; break;
      case 'buAutoNum': {
        Object.assign(mrBulletList, setType(e.attrs.get('type') ?? ''));
        mrBulletList.mnStartAt = Math.min(32767, Math.max(1, num(e, 'startAt') ?? 1));
        break;
      }
      case 'buChar':
        mrBulletList.mnNumberingType = NumberingType.CHAR_SPECIAL;
        mrBulletList.msBulletChar = e.attrs.get('char') ?? '';
        mrBulletList.msNumberingPrefix = mrBulletList.msNumberingSuffix = '';
        break;
      case 'buBlip': mrBulletList.mnNumberingType = NumberingType.BITMAP; break;
      case 'tabLst':
        out.maTabList = childElements(e).filter((t) => localName(t) === 'tab').map((t): SvxTabStop => {
          const algn = ({ ctr: 'center', r: 'right', dec: 'decimal' } as Record<string, SvxTabAdjust>)[t.attrs.get('algn') ?? ''];
          return { nTabPos: GetCoordinate(num(t, 'pos') ?? 0), ...(algn ? { eAdjustment: algn } : {}) };
        }).sort((a, b) => a.nTabPos - b.nTabPos);
        break;
    }
  }
  return out;
}

const assignUsed = <T extends object>(a: T, b: T): T => {
  const out = { ...a } as Record<string, unknown>;
  for (const [k, v] of Object.entries(b)) if (v !== undefined) out[k] = v;
  return out as T;
};

/** TextParagraphProperties::apply: rSourceProps over the properties it is applied to. */
export function ApplyTextParagraphProperties(rProps: TextParagraphProperties | undefined, rSourceProps: TextParagraphProperties | undefined): TextParagraphProperties {
  const a = rProps ?? { maBulletList: {} }, b = rSourceProps ?? { maBulletList: {} };
  return { ...assignUsed(a, b), maBulletList: assignUsed(a.maBulletList, b.maBulletList) };
}

/** Whether a paragraph's numbering shows something: null where no numbering type is given at all. */
export function HasBullet(rProps: TextParagraphProperties): boolean | null {
  const n = rProps.maBulletList.mnNumberingType;
  return n === undefined ? null : n !== NumberingType.NUMBER_NONE;
}

/** TextSpacing::toMargin, for a font height in 1/100 mm. */
const toMargin = (r: TextSpacing, nFontSize: number): number => (r.nUnit === 'Percent' ? Math.round((nFontSize * r.nValue) / 100) : r.nValue);
/** TextSpacing::toLineSpacing */
const toLineSpacing = (r: TextSpacing): SvxLineSpacing => (r.nUnit === 'Percent' ? { rule: 'proportional', value: Math.round(r.nValue) } : { rule: 'fix', value: r.nValue });

/**
 * TextParagraphProperties::pushToPropSet's paragraph properties that are given: with a bullet or
 * number the margin and the first line's indent are its number format's.
 */
export function ToParaItems(r: TextParagraphProperties, nFontSize: number, eAdjust?: SvxAdjust): EditParaItems {
  const bNumber = HasBullet(r) === true;
  const out: { -readonly [K in keyof EditParaItems]: EditParaItems[K] } = {};
  if (eAdjust !== undefined) out.EE_PARA_JUST = eAdjust;
  if (r.maParaTopMargin) out.EE_PARA_ULSPACE_UPPER = toMargin(r.maParaTopMargin, nFontSize);
  if (r.maParaBottomMargin) out.EE_PARA_ULSPACE_LOWER = toMargin(r.maParaBottomMargin, nFontSize);
  if (r.maLineSpacing) out.EE_PARA_SBL = toLineSpacing(r.maLineSpacing);
  if (r.moParaRightMargin !== undefined) out.EE_PARA_LRSPACE_RIGHT = r.moParaRightMargin;
  if (!bNumber) {
    if (r.moParaLeftMargin !== undefined) out.EE_PARA_LRSPACE_LEFT = r.moParaLeftMargin;
    if (r.moFirstLineIndentation !== undefined) out.EE_PARA_LRSPACE_FIRST = r.moFirstLineIndentation;
  }
  if (r.maTabList?.length) out.EE_PARA_TABS = r.maTabList;
  return out;
}

/**
 * BulletList::pushToPropMap: the number format of a level; rDefault gives the indent and the
 * bullet where nothing else does.
 */
export function ToNumberFormat(r: TextParagraphProperties, nFontSize: number, rDefault?: SvxNumberFormat): SvxNumberFormat {
  const l = r.maBulletList;
  const nType = l.mnNumberingType;
  const bBullet = nType === undefined || nType === NumberingType.CHAR_SPECIAL || nType === NumberingType.BITMAP || nType === NumberingType.NUMBER_NONE;
  // fix default bullet size to be 100%
  let nBulletRelSize = 100;
  if (!l.mbBulletSizeFollowText) {
    if (l.mnFontSize && nFontSize) nBulletRelSize = Math.round((l.mnFontSize * 100) / nFontSize);
    else if (l.mnSize) nBulletRelSize = l.mnSize;
  }
  const out: SvxNumberFormat = {
    cBullet: '', nBulletRelSize, nAbsLSpace: r.moParaLeftMargin ?? rDefault?.nAbsLSpace ?? 0, nFirstLineOffset: r.moFirstLineIndentation ?? rDefault?.nFirstLineOffset ?? 0,
  };
  if (l.maBulletColor && !l.mbBulletColorFollowText) out.nBulletColor = l.maBulletColor;
  const font = l.mbBulletFontFollowText ? undefined : l.maBulletFont;
  if (!bBullet) {
    out.nNumType = nType;
    if (l.msNumberingPrefix) out.sPrefix = l.msNumberingPrefix;
    if (l.msNumberingSuffix) out.sSuffix = l.msNumberingSuffix;
    if (l.mnStartAt !== undefined && l.mnStartAt !== 1) out.nStart = l.mnStartAt;
    // the outliner draws a number in its text's font
    return out;
  }
  // without a bullet the margins are the paragraph's
  if (nType === NumberingType.NUMBER_NONE) return { ...out, nAbsLSpace: 0, nFirstLineOffset: 0 };
  if (nType === NumberingType.BITMAP) { out.cBullet = '•'; return out; }
  let c = l.msBulletChar ?? rDefault?.cBullet ?? '•';
  if (font?.bSymbol && c.length === 1) {
    // a character of a symbol font, shown by OpenSymbol where it is known
    const cSymbol = String.fromCharCode((c.charCodeAt(0) & 0x00ff) | 0xf000);
    const cKnown = RecodeBullet(cSymbol);
    if (cKnown === cSymbol) out.sBulletFont = font.sTypeface;
    c = cKnown;
  } else {
    const cKnown = RecodeBullet(c);
    if (cKnown === c && font && c !== '•') out.sBulletFont = font.sTypeface;
    c = cKnown;
  }
  out.cBullet = c;
  return out;
}
