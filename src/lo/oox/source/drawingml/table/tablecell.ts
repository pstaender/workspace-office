// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/table/tablecell.cxx reduced
// @upstream oox/source/drawingml/table/tablecellcontext.cxx reduced
// @upstream oox/source/drawingml/table/tablepartstylecontext.cxx reduced
// @upstream oox/source/drawingml/table/tablestylecellstylecontext.cxx reduced
// @upstream oox/source/drawingml/table/tablestyletextstylecontext.cxx reduced
// TableCell::pushToXCell: the items of a cell from the parts of its table's style (the whole table,
// the first and last row and column, the bands, the corners) and its own properties (a:tcPr):
// fill, borders, margins, anchor, text direction, and the colour, weight, posture and font the
// style gives its text. The style's a:tblStyle element is read as it is applied. Reduced: a
// gradient is its best solid colour, a pattern or picture fill is left out (both reported), as are
// diagonal borders, cell effects and the vertical directions other than vert, vert270 and eaVert.
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { GetColor, type ThemeColors } from '../color.ts';
import { SdrTextVertAdjust } from '../../../../svx/source/svdraw/svdobj.ts';
import type { CellItems, SvxBorderLine, SvxBorderLineStyle } from '../../../../svx/source/table/tabledesign.ts';

const ln = (e: XmlElement): string => e.name.replace(/^.*:/, '');
const kid = (e: XmlElement | undefined, name: string): XmlElement | undefined => (e ? childElements(e).find((c) => ln(c) === name) : undefined);
const num = (e: XmlElement | undefined, k: string): number | undefined => { const v = e?.attrs.get(k); const n = Number(v); return v === undefined || !Number.isFinite(n) ? undefined : n; };
const bool = (e: XmlElement | undefined, k: string): boolean => e?.attrs.get(k) === '1' || e?.attrs.get(k) === 'true';

/** What applying a table style needs from the import. */
export interface TableStyleContext {
  theme: ThemeColors;
  /** The theme's line styles (a:lnStyleLst's a:ln) and fill styles (a:fillStyleLst's), for the style matrix references. */
  lineStyles: readonly XmlElement[];
  fillStyles: readonly XmlElement[];
  /** A typeface, a theme font (+mn-lt, +mj-lt, 'minor' and 'major' of a font reference) resolved. */
  typeface: (s: string | undefined) => string | undefined;
  lost: Set<string>;
}

/** FillProperties, as far as kept: its type and best solid colour with its transparency (percent). */
interface Fill { type?: string; color?: string; transparence?: number }
/** LineProperties, as far as kept. */
interface Line { width?: number; type?: string; color?: string; dash?: string }
type Side = 'left' | 'right' | 'top' | 'bottom' | 'insideH' | 'insideV';

const alphaOf = (e: XmlElement | undefined): number => {
  const c = e && childElements(e).find((k) => ln(k).endsWith('Clr'));
  const a = num(kid(c, 'alpha'), 'val');
  return a === undefined ? 0 : Math.round(100 - a / 1000);
};
const assignUsed = <T extends object>(a: T, b: T): void => { for (const [k, v] of Object.entries(b)) if (v !== undefined) (a as Record<string, unknown>)[k] = v; };

/** FillPropertiesContext and getBestSolidColor: the fill among an element's children. */
function readFill(e: XmlElement | undefined, theme: ThemeColors, lost: Set<string>): Fill {
  const f = e && childElements(e).find((k) => /^(no|solid|grad|patt|blip|grp)Fill$/.test(ln(k)));
  if (!f) return {};
  const type = ln(f);
  let c: XmlElement | undefined = f;
  if (type === 'gradFill') {
    // the first stop, or the second of more than two
    const gs = childElements(kid(f, 'gsLst') ?? f).filter((k) => ln(k) === 'gs');
    c = gs[gs.length > 2 ? 1 : 0];
  } else if (type === 'pattFill') c = kid(f, 'bgClr');
  if (type === 'gradFill' || type === 'pattFill' || type === 'blipFill') lost.add('Gradient, pattern and picture fills (shown in the fill colour)');
  const color = type === 'noFill' ? null : GetColor(c, theme);
  return { type, ...(color ? { color: color.toLowerCase(), transparence: alphaOf(c) } : {}) };
}
/** LinePropertiesContext: an a:ln (or a:lnL …). */
function readLine(e: XmlElement, theme: ThemeColors, lost: Set<string>): Line {
  const f = readFill(e, theme, lost);
  const dash = kid(e, 'prstDash')?.attrs.get('val') ?? (kid(e, 'custDash') ? 'dash' : undefined);
  return { ...(num(e, 'w') !== undefined ? { width: num(e, 'w')! } : {}), ...(f.type ? { type: f.type } : {}), ...(f.color ? { color: f.color } : {}), ...(dash ? { dash } : {}) };
}

/** What the parts of the style give a cell. */
interface CellState { fill: Fill; borders: Record<Side, Line>; text: CellItems }

/** applyTableStylePart */
function applyTableStylePart(rCxt: TableStyleContext, s: CellState, rPart: XmlElement | undefined, aOuter: readonly Side[] = ['left', 'right', 'top', 'bottom']): void {
  if (!rPart) return;
  const { theme, lost } = rCxt;
  const tcStyle = kid(rPart, 'tcStyle'), tcTxStyle = kid(rPart, 'tcTxStyle');
  /** A style matrix reference's element of a list, with the theme colours its placeholder colour is. */
  const themed = (rRef: XmlElement | undefined, aList: readonly XmlElement[]): [XmlElement, ThemeColors] | null => {
    const e = aList[(num(rRef, 'idx') ?? 0) - 1];
    if (!e) return null;
    const phClr = GetColor(rRef, theme);
    return [e, phClr ? { ...theme, phClr } : theme];
  };
  const fill = kid(tcStyle, 'fill');
  if (fill) assignUsed(s.fill, readFill(fill, theme, lost));
  else {
    const t = themed(kid(tcStyle, 'fillRef'), rCxt.fillStyles);
    if (t) assignUsed(s.fill, readFill({ name: 'a:fill', attrs: new Map(), children: [t[0]] }, t[1], lost));
  }
  const tcBdr = kid(tcStyle, 'tcBdr');
  for (const k of [...aOuter, 'insideH', 'insideV'] as Side[]) {
    const b = kid(tcBdr, k);
    const e = kid(b, 'ln');
    if (e) assignUsed(s.borders[k], readLine(e, theme, lost));
    else {
      const t = themed(kid(b, 'lnRef'), rCxt.lineStyles);
      if (t) assignUsed(s.borders[k], readLine(t[0], t[1], lost));
    }
  }
  if (tcTxStyle) {
    const color = GetColor(tcTxStyle, theme) ?? GetColor(kid(tcTxStyle, 'fontRef'), theme);
    if (color) s.text.EE_CHAR_COLOR = color.toLowerCase();
    const on = (k: string): boolean | undefined => { const v = tcTxStyle.attrs.get(k); return v === 'on' ? true : v === 'off' ? false : undefined; };
    if (on('b') !== undefined) s.text.EE_CHAR_WEIGHT = on('b')!;
    if (on('i') !== undefined) s.text.EE_CHAR_ITALIC = on('i')!;
    const font = rCxt.typeface(kid(kid(tcTxStyle, 'font'), 'latin')?.attrs.get('typeface') ?? kid(tcTxStyle, 'fontRef')?.attrs.get('idx'));
    if (font) s.text.EE_CHAR_FONTINFO = font;
  }
}

const DASH: Record<string, SvxBorderLineStyle> = { solid: 'solid', dot: 'dotted', sysDot: 'dotted', dashDot: 'dash-dot', lgDashDot: 'dash-dot', sysDashDot: 'dash-dot', lgDashDotDot: 'dash-dot-dot', sysDashDotDot: 'dash-dot-dot' };
/**
 * applyLineAttributes: a border line (its width is half of the file's, as upstream has it). A line
 * without a dash is solid (upstream BorderLineStyle::NONE, which SvxBoxItem::LineToSvxLine takes for
 * SOLID); without a table style a line is black and one point wide by default.
 */
function borderLine(l: Line, bStyled: boolean): SvxBorderLine | null {
  if (l.type === 'noFill') return null;
  const aColor = l.color ?? (bStyled ? undefined : '#000000');
  const nWidth = Math.trunc(Math.round((l.width ?? (bStyled ? 0 : 12700)) / 360) / 2);
  if (!aColor || nWidth <= 0) return null;
  return { nWidth, aColor, eStyle: l.dash ? DASH[l.dash] ?? 'dashed' : 'solid' };
}

/** TableProperties' flags of a:tblPr, and its background colour. */
export interface TableFlags { firstRow: boolean; lastRow: boolean; firstCol: boolean; lastCol: boolean; bandRow: boolean; bandCol: boolean; bgColor: string | null }
export const readTableFlags = (tblPr: XmlElement | undefined, theme: ThemeColors): TableFlags => ({
  firstRow: bool(tblPr, 'firstRow'), lastRow: bool(tblPr, 'lastRow'), firstCol: bool(tblPr, 'firstCol'), lastCol: bool(tblPr, 'lastCol'),
  bandRow: bool(tblPr, 'bandRow'), bandCol: bool(tblPr, 'bandCol'), bgColor: GetColor(kid(tblPr, 'solidFill'), theme),
});

/** The cell's place: nLastCol and nLastRow are the last column and row it covers. */
export interface CellPlace { nColumn: number; nLastCol: number; nMaxColumn: number; nRow: number; nLastRow: number; nMaxRow: number }

/** TableCell::pushToXCell: a cell's items; the character items are what the style gives its text. */
export function pushToXCell(rCxt: TableStyleContext, tc: XmlElement, rStyle: XmlElement | null, rProperties: TableFlags, p: CellPlace): { aItems: CellItems; aTextStyle: CellItems } {
  const { theme, lost } = rCxt;
  const s: CellState = { fill: {}, borders: { left: {}, right: {}, top: {}, bottom: {}, insideH: {}, insideV: {} }, text: {} };
  const part = (sName: string): XmlElement | undefined => (rStyle ? kid(rStyle, sName) : undefined);
  const bFirstRow = p.nRow === 0, bLastRow = p.nLastRow === p.nMaxRow, bFirstCol = p.nColumn === 0, bLastCol = p.nLastCol === p.nMaxColumn;
  // Left, right, top and bottom side of the whole table should be mean outer frame of the whole table.
  applyTableStylePart(rCxt, s, part('wholeTbl'), [...(bFirstCol ? ['left'] : []), ...(bLastCol ? ['right'] : []), ...(bFirstRow ? ['top'] : []), ...(bLastRow ? ['bottom'] : [])] as Side[]);
  if (rProperties.firstRow && bFirstRow) applyTableStylePart(rCxt, s, part('firstRow'));
  if (rProperties.lastRow && bLastRow) applyTableStylePart(rCxt, s, part('lastRow'));
  if (rProperties.firstCol && bFirstCol) applyTableStylePart(rCxt, s, part('firstCol'));
  if (rProperties.lastCol && bLastCol) applyTableStylePart(rCxt, s, part('lastCol'));
  if (rProperties.bandRow) {
    const hasFill = (sName: string): boolean => !!readFill(kid(kid(part(sName), 'tcStyle'), 'fill'), theme, new Set()).color;
    if ((!rProperties.firstRow || !bFirstRow) && (!rProperties.lastRow || !bLastRow)
      && (!rProperties.firstCol || !bFirstCol || !hasFill('firstCol')) && (!rProperties.lastCol || !bLastCol || !hasFill('lastCol'))) {
      let nBand = p.nRow;
      if (rProperties.firstRow) nBand++;
      applyTableStylePart(rCxt, s, part(nBand & 1 ? 'band2H' : 'band1H'));
    }
  }
  if (bFirstRow && bFirstCol) applyTableStylePart(rCxt, s, part('nwCell'));
  if (bLastRow && bFirstCol) applyTableStylePart(rCxt, s, part('swCell'));
  if (bFirstRow && bLastCol) applyTableStylePart(rCxt, s, part('neCell'));
  if (bLastRow && bLastCol) applyTableStylePart(rCxt, s, part('seCell'));
  if (rProperties.bandCol) {
    if ((!rProperties.firstRow || !bFirstRow) && (!rProperties.lastRow || !bLastRow) && (!rProperties.firstCol || !bFirstCol) && (!rProperties.lastCol || !bLastCol)) {
      let nBand = p.nColumn;
      if (rProperties.firstCol) nBand++;
      applyTableStylePart(rCxt, s, part(nBand & 1 ? 'band2V' : 'band1V'));
    }
  }
  // the cell's own properties
  const tcPr = kid(tc, 'tcPr');
  for (const [k, sLn] of [['left', 'lnL'], ['right', 'lnR'], ['top', 'lnT'], ['bottom', 'lnB']] as const) {
    const e = kid(tcPr, sLn);
    if (e) assignUsed(s.borders[k], readLine(e, theme, lost));
  }
  for (const k of ['lnTlToBr', 'lnBlToTr']) { const e = kid(tcPr, k); if (e && readLine(e, theme, lost).color) lost.add('Diagonal borders of table cells'); }
  // Convert insideH to Top and Bottom, InsideV to Left and Right. Exclude the outer borders.
  const inner = (bInner: boolean, rInside: Line, rLine: Line): SvxBorderLine | null => {
    if (!bInner) return borderLine(rLine, !!rStyle);
    // (the inside line keeps what the first of the two sides gave it, as upstream)
    assignUsed(rInside, rLine);
    return borderLine(rInside, !!rStyle);
  };
  const pTop = inner(!bFirstRow, s.borders.insideH, s.borders.top), pBottom = inner(!bLastRow, s.borders.insideH, s.borders.bottom);
  const pLeft = inner(!bFirstCol, s.borders.insideV, s.borders.left), pRight = inner(!bLastCol, s.borders.insideV, s.borders.right);
  const r: CellItems = { SDRATTR_TABLE_BORDER: { pLeft, pRight, pTop, pBottom } };
  // the fill
  const aOwn = readFill(tcPr, theme, lost);
  if (rProperties.bgColor && !aOwn.color && aOwn.type === 'noFill') { aOwn.type = 'solidFill'; aOwn.color = rProperties.bgColor; }
  assignUsed(s.fill, aOwn);
  const tblBg = part('tblBg');
  let sBg = readFill(kid(tblBg, 'fill'), theme, lost).color;
  if (!sBg) {
    const ref = kid(tblBg, 'fillRef'), e = rCxt.fillStyles[(num(ref, 'idx') ?? 0) - 1], phClr = GetColor(ref, theme);
    if (e) sBg = readFill({ name: 'a:fill', attrs: new Map(), children: [e] }, phClr ? { ...theme, phClr } : theme, lost).color;
  }
  const sCell = s.fill.type === 'noFill' ? undefined : s.fill.color;
  if (sBg) {
    // the cell's colour over the table's background, by its transparency
    const f = sCell ? (s.fill.transparence ?? 0) / 100 : 1;
    const c = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const a = c(sBg), b = c(sCell ?? sBg);
    r.XATTR_FILLCOLOR = `#${a.map((n, i) => Math.round(n + (b[i]! - n) * (1 - f)).toString(16).padStart(2, '0')).join('')}`;
  } else {
    r.XATTR_FILLCOLOR = sCell ?? null;
    if (sCell && s.fill.transparence) r.XATTR_FILLTRANSPARENCE = s.fill.transparence;
  }
  // applyTableCellProperties
  r.SDRATTR_TEXT_LEFTDIST = Math.trunc((num(tcPr, 'marL') ?? 91440) / 360);
  r.SDRATTR_TEXT_RIGHTDIST = Math.trunc((num(tcPr, 'marR') ?? 91440) / 360);
  r.SDRATTR_TEXT_UPPERDIST = Math.trunc((num(tcPr, 'marT') ?? 45720) / 360);
  r.SDRATTR_TEXT_LOWERDIST = Math.trunc((num(tcPr, 'marB') ?? 45720) / 360);
  const sAnchor = tcPr?.attrs.get('anchor');
  r.SDRATTR_TEXT_VERTADJUST = sAnchor === 'ctr' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER : sAnchor === 'b' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM : SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  const sVert = tcPr?.attrs.get('vert') ?? 'horz';
  if (sVert === 'vert' || sVert === 'eaVert') r.SDRATTR_TABLE_TEXT_ROTATION = 270;
  else if (sVert === 'vert270') r.SDRATTR_TABLE_TEXT_ROTATION = 90;
  else if (sVert !== 'horz') lost.add('Stacked text of table cells (shown horizontally)');
  return { aItems: r, aTextStyle: s.text };
}
