// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/textcharacterproperties.cxx reduced
// @upstream oox/source/drawingml/textcharacterpropertiescontext.cxx reduced
// @upstream oox/source/drawingml/hyperlinkcontext.cxx partial
// A run's character properties (a:rPr, a:defRPr) read from their parsed element as the edit
// engine's items (TextCharacterProperties::pushToPropMap), and the URL of a run's a:hlinkClick
// (HyperLinkContext). Reduced to what the items keep: the Latin typeface, size, weight, posture,
// lines, spacing, escapement, case, colour, highlighting and contour; the East Asian and complex
// script fonts, the language, the lines' own colours, gradient fills and effects are left out.
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { localName, type Relation } from '../core/relations.ts';
import type { EditCharItems, EditLineStyle } from '../../../editeng/source/editeng/ContentNode.ts';
import { DFLT_ESC_PROP } from '../../../editeng/source/items/svxfont.ts';
import { STR_PAGE } from '../../../sd/inc/strings.ts';
import { GetColor, type ThemeColors } from './color.ts';

const kid = (e: XmlElement | undefined, name: string): XmlElement | undefined => (e ? childElements(e).find((c) => localName(c) === name) : undefined);
/** GetTextSize, GetTextSpacingPoint: 1/100 pt in 1/100 mm. */
const toHmm = (n: number): number => Math.round((n * 2540) / 7200);

/** GetFontUnderline, as far as the edit engine's line styles go. */
function GetFontUnderline(s: string): EditLineStyle {
  if (s === 'none') return false;
  if (s === 'dbl' || s === 'wavyDbl') return 'double';
  if (/^dotted/.test(s)) return 'dotted';
  if (/^(dash|dotDash|dotDotDash)/.test(s)) return 'dash';
  if (/^wavy/.test(s)) return 'wave';
  if (s === 'heavy') return 'bold';
  return true;
}

/** TextCharacterPropertiesContext with TextCharacterProperties::pushToPropMap: the properties that are given. */
export function ReadTextCharacterProperties(r: XmlElement | undefined, theme: ThemeColors, fnTypeface: (s: string | undefined) => string | undefined): EditCharItems {
  const out: EditCharItems = {};
  if (!r) return out;
  const attr = (n: string) => r.attrs.get(n);
  const on = (n: string) => attr(n) === '1' || attr(n) === 'true';
  const num = (n: string) => { const v = attr(n); const f = v === undefined ? NaN : v.endsWith('%') ? parseFloat(v) * 1000 : Number(v); return Number.isFinite(f) ? f : undefined; };
  const sz = num('sz');
  if (sz !== undefined) out.EE_CHAR_FONTHEIGHT = toHmm(sz);
  const spc = num('spc');
  if (spc !== undefined) out.EE_CHAR_KERNING = toHmm(spc);
  if (attr('u') !== undefined) out.EE_CHAR_UNDERLINE = GetFontUnderline(attr('u')!);
  if (attr('strike') !== undefined) out.EE_CHAR_STRIKEOUT = attr('strike') !== 'noStrike';
  if (attr('b') !== undefined) out.EE_CHAR_WEIGHT = on('b');
  if (attr('i') !== undefined) out.EE_CHAR_ITALIC = on('i');
  switch (attr('cap')) {
    case 'all': out.EE_CHAR_CASEMAP = 'uppercase'; break;
    case 'small': out.EE_CHAR_CASEMAP = 'smallcaps'; break;
    case 'none': out.EE_CHAR_CASEMAP = 'none'; break;
  }
  // the escapement in percent, its text in the default proportion
  const baseline = num('baseline');
  if (baseline !== undefined) {
    out.EE_CHAR_ESCAPEMENT = Math.round(baseline / 1000);
    out.EE_CHAR_ESCAPEMENT_PROP = baseline ? DFLT_ESC_PROP : 100;
  }
  const font = fnTypeface(kid(r, 'latin')?.attrs.get('typeface'));
  if (font) out.EE_CHAR_FONTINFO = font;
  const color = GetColor(kid(r, 'solidFill'), theme)?.toLowerCase();
  if (color) out.EE_CHAR_COLOR = color;
  const highlight = GetColor(kid(r, 'highlight'), theme)?.toLowerCase();
  if (highlight) out.EE_CHAR_BKGCOLOR = highlight;
  // tdf#127696 If the text color is white (and text outline color is not white), the text is contoured in the outline's colour
  const line = GetColor(kid(kid(r, 'ln'), 'solidFill'), theme)?.toLowerCase();
  if (line && line !== '#ffffff' && color === '#ffffff') {
    out.EE_CHAR_OUTLINE = true;
    out.EE_CHAR_COLOR = line;
  }
  return out;
}

/**
 * HyperLinkContext: the URL of an a:hlinkClick, '' for none. fnSlide gives the number of a slide's
 * part (from 1, 0 for none), where upstream takes the number in the part's name.
 */
export function ReadHyperlink(e: XmlElement | undefined, rRels: Map<string, Relation>, fnSlide: (sPart: string) => number): string {
  if (!e) return '';
  const rel = rRels.get(e.attrs.get('r:id') ?? '');
  let sURL = rel ? (rel.external ? rel.target : `#${rel.target}`) : '';
  const aAction = e.attrs.get('action') ?? '';
  const m = /^ppaction:\/\/([^?]*)(?:\?(.*))?$/i.exec(aAction);
  if (m?.[1] === 'hlinkshowjump') {
    const jump = /^jump=(.*)$/.exec(m[2] ?? '');
    if (jump) sURL = `#action?jump=${jump[1]}`;
  } else if (m?.[1] === 'hlinksldjump' && rel) {
    const nPageNumber = fnSlide(rel.target);
    if (nPageNumber) sURL = `#${STR_PAGE} ${nPageNumber}`;
  }
  return sURL;
}

/** Whether a link keeps its text's colour (the hlinkClr extension) instead of the theme's hyperlink colour. */
export const KeepsTextColor = (e: XmlElement | undefined): boolean =>
  !!kid(e, 'extLst') && childElements(kid(e, 'extLst')!).some((x) => childElements(x).some((c) => localName(c) === 'hlinkClr' && c.attrs.get('val') === 'tx'));
