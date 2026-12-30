// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/text/txtprmap.cxx reduced
// @upstream xmloff/source/style/escphdl.cxx partial
// @upstream xmloff/source/style/lspachdl.cxx partial
// @upstream xmloff/source/style/shdwdhdl.cxx partial
// @upstream xmloff/source/style/tabsthdl.cxx reduced
// The text and paragraph properties of ODF styles (style:text-properties and
// style:paragraph-properties) as the edit engine's items, read and written: the entries of
// XMLTextPropertySetMapper's maps with their property handlers that the edit engine's items keep.
// Reduced: only those entries; the Asian and complex script fonts, languages, the lines' own
// colours, relief, emphasis marks, borders, hyphenation and the writing direction are left out.
import { child, childElements, escapeXml, type XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100, convertMm100ToMeasure } from '../core/xmluconv.ts';
import type { EditCharItems, EditLineStyle } from '../../../editeng/source/editeng/ContentNode.ts';
import { DFLT_ESC_AUTO_SUB, DFLT_ESC_AUTO_SUPER, DFLT_ESC_PROP } from '../../../editeng/source/items/svxfont.ts';
import type { EditParaItems } from '../../../editeng/source/outliner/outlobj.ts';
import type { SvxLineSpacing, SvxTabAdjust, SvxTabStop } from '../../../editeng/source/items/paraitem.ts';
import { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';

const mm100ToPt = (n: number): string => `${Number((n * 72 / 2540).toFixed(1))}pt`;
const percent = (s: string | undefined): number | undefined => {
  const m = s ? /^\s*(-?[\d.]+)%\s*$/.exec(s) : null;
  return m ? Math.round(Number(m[1])) : undefined;
};

/** XML_TYPE_TEXT_UNDERLINE_STYLE, _TYPE and _WIDTH (and the overline's): undefined where not given. */
function ImportLine(t: XmlElement, sLine: 'underline' | 'overline'): EditLineStyle | undefined {
  const s = t.attrs.get(`style:text-${sLine}-style`);
  const sType = t.attrs.get(`style:text-${sLine}-type`), sWidth = t.attrs.get(`style:text-${sLine}-width`);
  if (s === undefined) return undefined;
  if (s === 'none' || sType === 'none') return false;
  if (sType === 'double') return 'double';
  if (s === 'dotted') return 'dotted';
  if (s === 'wave') return 'wave';
  if (s !== 'solid') return 'dash';
  return sWidth === 'bold' || sWidth === 'thick' ? 'bold' : true;
}
function ExportLine(e: EditLineStyle, sLine: 'underline' | 'overline'): string {
  const a = `style:text-${sLine}`;
  if (!e) return `${a}-style="none"`;
  const sStyle = e === true || e === 'double' || e === 'bold' ? 'solid' : e;
  return `${a}-style="${sStyle}"${e === 'double' ? ` ${a}-type="double"` : ''} ${a}-width="${e === 'bold' ? 'bold' : 'auto'}" ${a}-color="font-color"`;
}

/** The character items of a style:text-properties. */
export function ImportTextProperties(t: XmlElement | undefined): EditCharItems {
  if (!t) return {};
  const attr = (n: string) => t.attrs.get(n);
  const r: EditCharItems = {};
  const fam = attr('fo:font-family') ?? attr('style:font-name');
  if (fam) r.EE_CHAR_FONTINFO = fam.replace(/^'(.*)'$/, '$1');
  const h = convertMeasureToMm100(attr('fo:font-size'));
  if (h !== undefined) r.EE_CHAR_FONTHEIGHT = h;
  const w = attr('fo:font-weight');
  if (w) r.EE_CHAR_WEIGHT = w === 'bold' || Number(w) >= 600;
  const it = attr('fo:font-style');
  if (it) r.EE_CHAR_ITALIC = it === 'italic' || it === 'oblique';
  const u = ImportLine(t, 'underline');
  if (u !== undefined) r.EE_CHAR_UNDERLINE = u;
  const o = ImportLine(t, 'overline');
  if (o !== undefined) r.EE_CHAR_OVERLINE = o;
  const x = attr('style:text-line-through-style');
  if (x) r.EE_CHAR_STRIKEOUT = x !== 'none';
  const c = attr('fo:color');
  if (c && attr('style:use-window-font-color') !== 'true') r.EE_CHAR_COLOR = c.toLowerCase();
  else if (attr('style:use-window-font-color') === 'true') r.EE_CHAR_COLOR = null;
  const bg = attr('fo:background-color');
  if (bg) r.EE_CHAR_BKGCOLOR = bg === 'transparent' ? null : bg.toLowerCase();
  // XMLShadowedPropHdl
  const sh = attr('fo:text-shadow');
  if (sh) r.EE_CHAR_SHADOW = sh !== 'none';
  const ol = attr('style:text-outline');
  if (ol) r.EE_CHAR_OUTLINE = ol === 'true';
  // XMLCaseMapPropHdl, XMLCaseMapVariantHdl
  const tr = attr('fo:text-transform'), va = attr('fo:font-variant');
  if (va === 'small-caps') r.EE_CHAR_CASEMAP = 'smallcaps';
  else if (tr === 'uppercase' || tr === 'lowercase' || tr === 'capitalize') r.EE_CHAR_CASEMAP = tr;
  else if (tr === 'none' || va === 'normal') r.EE_CHAR_CASEMAP = 'none';
  // XMLEscapementPropHdl, XMLEscapementHeightPropHdl
  const pos = attr('style:text-position')?.trim().split(/\s+/);
  if (pos?.[0]) {
    const n = pos[0] === 'sub' ? DFLT_ESC_AUTO_SUB : pos[0] === 'super' ? DFLT_ESC_AUTO_SUPER : percent(pos[0]);
    if (n !== undefined) {
      r.EE_CHAR_ESCAPEMENT = n;
      // if escapement position is zero and no escapement height is given the default height should be 100percent and not something smaller (#i91800#)
      r.EE_CHAR_ESCAPEMENT_PROP = percent(pos[1]) ?? (n === 0 ? 100 : DFLT_ESC_PROP);
    }
  }
  const ls = attr('fo:letter-spacing');
  if (ls) { const n = ls === 'normal' ? 0 : convertMeasureToMm100(ls); if (n !== undefined) r.EE_CHAR_KERNING = n; }
  return r;
}

/** The attributes of a style:text-properties of character items. */
export function ExportTextProperties(r: Readonly<EditCharItems>): string {
  const t: string[] = [];
  if (r.EE_CHAR_CASEMAP !== undefined) {
    if (r.EE_CHAR_CASEMAP === 'smallcaps') t.push('fo:font-variant="small-caps"');
    else t.push(`fo:font-variant="normal" fo:text-transform="${r.EE_CHAR_CASEMAP}"`);
  }
  if (r.EE_CHAR_COLOR) t.push(`fo:color="${r.EE_CHAR_COLOR}"`);
  else if (r.EE_CHAR_COLOR === null) t.push('style:use-window-font-color="true"');
  if (r.EE_CHAR_OUTLINE !== undefined) t.push(`style:text-outline="${r.EE_CHAR_OUTLINE}"`);
  if (r.EE_CHAR_STRIKEOUT !== undefined) t.push(r.EE_CHAR_STRIKEOUT ? 'style:text-line-through-style="solid" style:text-line-through-type="single"' : 'style:text-line-through-style="none"');
  const nEsc = r.EE_CHAR_ESCAPEMENT;
  if (nEsc !== undefined) t.push(`style:text-position="${nEsc === DFLT_ESC_AUTO_SUPER ? 'super' : nEsc === DFLT_ESC_AUTO_SUB ? 'sub' : `${nEsc}%`} ${r.EE_CHAR_ESCAPEMENT_PROP ?? (nEsc ? DFLT_ESC_PROP : 100)}%"`);
  if (r.EE_CHAR_FONTINFO) t.push(`fo:font-family="${escapeXml(r.EE_CHAR_FONTINFO)}"`);
  if (r.EE_CHAR_FONTHEIGHT !== undefined) t.push(`fo:font-size="${mm100ToPt(r.EE_CHAR_FONTHEIGHT)}"`);
  if (r.EE_CHAR_KERNING !== undefined) t.push(`fo:letter-spacing="${r.EE_CHAR_KERNING ? convertMm100ToMeasure(r.EE_CHAR_KERNING) : 'normal'}"`);
  if (r.EE_CHAR_ITALIC !== undefined) t.push(`fo:font-style="${r.EE_CHAR_ITALIC ? 'italic' : 'normal'}"`);
  if (r.EE_CHAR_SHADOW !== undefined) t.push(`fo:text-shadow="${r.EE_CHAR_SHADOW ? '1pt 1pt' : 'none'}"`);
  if (r.EE_CHAR_UNDERLINE !== undefined) t.push(ExportLine(r.EE_CHAR_UNDERLINE, 'underline'));
  if (r.EE_CHAR_OVERLINE !== undefined) t.push(ExportLine(r.EE_CHAR_OVERLINE, 'overline'));
  if (r.EE_CHAR_WEIGHT !== undefined) t.push(`fo:font-weight="${r.EE_CHAR_WEIGHT ? 'bold' : 'normal'}"`);
  if (r.EE_CHAR_BKGCOLOR !== undefined) t.push(`fo:background-color="${r.EE_CHAR_BKGCOLOR ?? 'transparent'}"`);
  return t.join(' ');
}

const ADJUST_TO_XML: Record<number, string> = { [SvxAdjust.Left]: 'start', [SvxAdjust.Right]: 'end', [SvxAdjust.Center]: 'center', [SvxAdjust.Block]: 'justify' };
const XML_TO_ADJUST: Record<string, SvxAdjust> = { start: SvxAdjust.Left, left: SvxAdjust.Left, end: SvxAdjust.Right, right: SvxAdjust.Right, center: SvxAdjust.Center, justify: SvxAdjust.Block };

/** XMLLineHeightHdl, XMLLineHeightAtLeastHdl and XMLLineSpacingHdl */
function ImportLineSpacing(p: XmlElement): SvxLineSpacing | undefined {
  const sHeight = p.attrs.get('fo:line-height');
  if (sHeight === 'normal') return { rule: 'proportional', value: 100 };
  const nProp = percent(sHeight), nFix = convertMeasureToMm100(sHeight);
  if (nProp !== undefined) return { rule: 'proportional', value: nProp };
  if (nFix !== undefined) return { rule: 'fix', value: nFix };
  const nMin = convertMeasureToMm100(p.attrs.get('style:line-height-at-least'));
  if (nMin !== undefined) return { rule: 'min', value: nMin };
  const nLeading = convertMeasureToMm100(p.attrs.get('style:line-spacing'));
  return nLeading !== undefined ? { rule: 'leading', value: nLeading } : undefined;
}

/** SvxXMLTabStopImportContext: the tab stops of a style:tab-stops. */
function ImportTabStops(e: XmlElement): SvxTabStop[] {
  return childElements(e).filter((t) => t.name === 'style:tab-stop').map((t): SvxTabStop => {
    const sType = t.attrs.get('style:type');
    const eAdjustment = ({ right: 'right', center: 'center', char: 'decimal' } as Record<string, SvxTabAdjust>)[sType ?? ''];
    const cFill = t.attrs.get('style:leader-text') ?? (t.attrs.get('style:leader-style') && t.attrs.get('style:leader-style') !== 'none' ? '.' : undefined);
    return { nTabPos: convertMeasureToMm100(t.attrs.get('style:position')) ?? 0, ...(eAdjustment ? { eAdjustment } : {}),
      ...(eAdjustment === 'decimal' && t.attrs.get('style:char') ? { cDecimal: t.attrs.get('style:char')! } : {}), ...(cFill && cFill !== ' ' ? { cFill } : {}) };
  });
}

/** The paragraph items of a style:paragraph-properties. */
export function ImportParagraphProperties(p: XmlElement | undefined): EditParaItems {
  if (!p) return {};
  const r: { -readonly [K in keyof EditParaItems]: EditParaItems[K] } = {};
  const m = (n: string) => convertMeasureToMm100(p.attrs.get(n));
  const j = p.attrs.get('fo:text-align');
  if (j && XML_TO_ADJUST[j] !== undefined) r.EE_PARA_JUST = XML_TO_ADJUST[j];
  const nAll = m('fo:margin');
  const [l, ri, t, b, i] = [m('fo:margin-left') ?? nAll, m('fo:margin-right') ?? nAll, m('fo:margin-top') ?? nAll, m('fo:margin-bottom') ?? nAll, m('fo:text-indent')];
  if (l !== undefined) r.EE_PARA_LRSPACE_LEFT = l;
  if (ri !== undefined) r.EE_PARA_LRSPACE_RIGHT = ri;
  if (i !== undefined) r.EE_PARA_LRSPACE_FIRST = i;
  if (t !== undefined) r.EE_PARA_ULSPACE_UPPER = t;
  if (b !== undefined) r.EE_PARA_ULSPACE_LOWER = b;
  const ls = ImportLineSpacing(p);
  if (ls) r.EE_PARA_SBL = ls;
  const tabs = child(p, 'style:tab-stops');
  if (tabs) r.EE_PARA_TABS = ImportTabStops(tabs);
  return r;
}

/** The style:paragraph-properties of paragraph items, '' for none; bFixedCellHeight is their object's font-independent line spacing. */
export function ExportParagraphProperties(r: EditParaItems, bFixedCellHeight?: boolean): string {
  const p: string[] = [];
  const m = (n: string, v: number | undefined) => { if (v !== undefined) p.push(`${n}="${convertMm100ToMeasure(v)}"`); };
  m('fo:margin-left', r.EE_PARA_LRSPACE_LEFT);
  m('fo:margin-right', r.EE_PARA_LRSPACE_RIGHT);
  m('fo:margin-top', r.EE_PARA_ULSPACE_UPPER);
  m('fo:margin-bottom', r.EE_PARA_ULSPACE_LOWER);
  const ls = r.EE_PARA_SBL;
  if (ls?.rule === 'proportional') p.push(`fo:line-height="${ls.value}%"`);
  else if (ls) m(ls.rule === 'fix' ? 'fo:line-height' : ls.rule === 'min' ? 'style:line-height-at-least' : 'style:line-spacing', ls.value);
  if (r.EE_PARA_JUST !== undefined) p.push(`fo:text-align="${ADJUST_TO_XML[r.EE_PARA_JUST] ?? 'start'}"`);
  m('fo:text-indent', r.EE_PARA_LRSPACE_FIRST);
  if (bFixedCellHeight) p.push('style:font-independent-line-spacing="true"');
  // SvxXMLTabStopExport
  const tabs = r.EE_PARA_TABS && `<style:tab-stops>${r.EE_PARA_TABS.map((t) => `<style:tab-stop style:position="${convertMm100ToMeasure(t.nTabPos)}"${t.eAdjustment && t.eAdjustment !== 'left' ? ` style:type="${t.eAdjustment === 'decimal' ? 'char' : t.eAdjustment}"` : ''}${t.eAdjustment === 'decimal' ? ` style:char="${escapeXml(t.cDecimal ?? '.')}"` : ''}${t.cFill ? ` style:leader-style="${t.cFill === '.' ? 'dotted' : 'solid'}" style:leader-text="${escapeXml(t.cFill)}"` : ''}/>`).join('')}</style:tab-stops>`;
  if (!p.length && !tabs) return '';
  const a = p.length ? ` ${p.join(' ')}` : '';
  return tabs ? `<style:paragraph-properties${a}>${tabs}</style:paragraph-properties>` : `<style:paragraph-properties${a}/>`;
}
