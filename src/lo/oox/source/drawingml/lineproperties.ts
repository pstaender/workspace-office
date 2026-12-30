// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/lineproperties.cxx partial
// @upstream oox/source/export/drawingml.cxx partial
// @upstream filter/source/msfilter/escherex.cxx partial
// lclPushMarkerProperties: a:headEnd (the line start) and a:tailEnd (the line end) become line ends
// named "msArrow…End <size>" with their polygon; DrawingML::WriteLineArrow with
// EscherPropertyContainer::GetLineArrow writes a line end back as its type and size; ImportLineStyle
// and WriteOutline read and write the dashes, caps and joints. Units are
// converted from and to twips here (upstream works in 1/100 mm).
import type { XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import type { B2DPolygon } from '../../../svx/source/customshapes/EnhancedCustomShape2d.ts';
import type { SdrLineEnd, SdrShape } from '../../../sw/inc/frmfmt.ts';
import type { LineCap, LineJoint, XDash } from '../../../svx/source/xoutdev/xattr.ts';
import { WriteColor } from './fillproperties.ts';

const OOX_ARROWSIZE_SMALL = 0, OOX_ARROWSIZE_MEDIUM = 1, OOX_ARROWSIZE_LARGE = 2;
const HMM_TO_TWIPS = 1440 / 2540;

/** lclGetArrowSize */
function lclGetArrowSize(nToken: string | undefined): number {
  switch (nToken) {
    case 'sm': return OOX_ARROWSIZE_SMALL;
    case 'med': return OOX_ARROWSIZE_MEDIUM;
    case 'lg': return OOX_ARROWSIZE_LARGE;
  }
  return OOX_ARROWSIZE_MEDIUM;
}

/** lclPushMarkerProperties: the line end of a:headEnd or a:tailEnd, for a line nLineWidth twips wide. */
export function lclPushMarkerProperties(el: XmlElement | undefined, nLineWidthTwips: number): SdrLineEnd | undefined {
  if (!el) return undefined;
  const nLineWidth = Math.round(nLineWidthTwips / HMM_TO_TWIPS);
  let aBuffer = '';
  let bMarkerCenter = false;
  const nArrowType = el.attrs.get('type') ?? 'none';
  switch (nArrowType) {
    case 'triangle': aBuffer = 'msArrowEnd'; break;
    case 'arrow': aBuffer = 'msArrowOpenEnd'; break;
    case 'stealth': aBuffer = 'msArrowStealthEnd'; break;
    case 'diamond': aBuffer = 'msArrowDiamondEnd'; bMarkerCenter = true; break;
    case 'oval': aBuffer = 'msArrowOvalEnd'; bMarkerCenter = true; break;
  }
  if (!aBuffer) return undefined;
  const bIsArrow = nArrowType === 'arrow';
  const nLength = lclGetArrowSize(el.attrs.get('len'));
  const nWidth = lclGetArrowSize(el.attrs.get('w'));
  const nNameIndex = nWidth * 3 + nLength + 1;
  aBuffer += ` ${nNameIndex}`;
  // Arrow marker form depends also on line width
  if (bIsArrow) aBuffer += ` ${nLineWidth}`;
  const size = (n: number) => (n === OOX_ARROWSIZE_SMALL ? (bIsArrow ? 2.5 : 2.0) : n === OOX_ARROWSIZE_LARGE ? (bIsArrow ? 5.5 : 5.0) : bIsArrow ? 3.5 : 3.0);
  const fArrowLength = size(nLength), fArrowWidth = size(nWidth);
  // set arrow width relative to line width
  const nBaseLineWidth = Math.max(nLineWidth, 70);
  const nMarkerWidth = Math.trunc(fArrowWidth * nBaseLineWidth);
  // pass X and Y as percentage to OOX_ARROW_POINT
  const P = (x: number, y: number): [number, number] => [Math.trunc(fArrowWidth * x), Math.trunc(fArrowLength * y)];
  // tdf#100491 Arrow line marker, unlike other markers, depends on line width.
  const fArrowLineHalfWidth = Math.max((100.0 * 0.5 * nLineWidth) / nMarkerWidth, 1);
  let aPoints: [number, number][] = [];
  switch (nArrowType) {
    case 'triangle': aPoints = [P(50, 0), P(100, 100), P(0, 100), P(50, 0)]; break;
    case 'arrow':
      aPoints = [P(50, 0), P(100, 100 - fArrowLineHalfWidth * 1.5), P(100 - fArrowLineHalfWidth * 1.5, 100), P(50.0 + fArrowLineHalfWidth, 5.5 * fArrowLineHalfWidth),
        P(50.0 + fArrowLineHalfWidth, 100), P(50.0 - fArrowLineHalfWidth, 100), P(50.0 - fArrowLineHalfWidth, 5.5 * fArrowLineHalfWidth), P(fArrowLineHalfWidth * 1.5, 100),
        P(0, 100 - fArrowLineHalfWidth * 1.5), P(50, 0)];
      break;
    case 'stealth': aPoints = [P(50, 0), P(100, 100), P(50, 60), P(0, 100), P(50, 0)]; break;
    case 'diamond': aPoints = [P(50, 0), P(100, 50), P(50, 100), P(0, 50), P(50, 0)]; break;
    case 'oval': aPoints = [P(50, 0), P(75, 7), P(93, 25), P(100, 50), P(93, 75), P(75, 93), P(50, 100), P(25, 93), P(7, 75), P(0, 50), P(7, 25), P(25, 7), P(50, 0)]; break;
  }
  const poly: B2DPolygon = { closed: true, pts: aPoints.map(([x, y]) => ({ x, y })) };
  return { sName: aBuffer, aPolyPolygon: [poly], nWidth: Math.round(nMarkerWidth * HMM_TO_TWIPS), ...(bMarkerCenter ? { bCenter: true } : {}) };
}

/** EscherPropertyContainer::GetLineArrow: the type and the size (length, width: 0 to 2) of a line end. */
function GetLineArrow(m: SdrLineEnd): { eLineEnd: string; nArrowLength: number; nArrowWidth: number } {
  let eLineEnd = 'triangle', nArrowLength = 1, nArrowWidth = 1;
  let sName = m.sName;
  // remove extra space separated number
  const nPos = sName.lastIndexOf(' ');
  if (nPos > -1 && sName.lastIndexOf(' ', nPos - 1) > -1) sName = sName.slice(0, nPos);
  const API: Record<string, string> = {
    'Arrow concave': 'stealth', 'Square 45': 'diamond', 'Small Arrow': 'triangle', 'Dimension Lines': 'oval', 'Double Arrow': 'triangle',
    'Rounded short Arrow': 'triangle', 'Symmetric Arrow': 'triangle', 'Line Arrow': 'arrow', 'Rounded large Arrow': 'triangle',
    Circle: 'oval', Square: 'diamond', Arrow: 'triangle',
  };
  if (API[sName]) {
    eLineEnd = API[sName]!;
    if (sName === 'Dimension Lines') { nArrowLength = 0; nArrowWidth = 2; }
  } else {
    const [aArrowName, aArrowSize] = sName.split(' ');
    const MS: Record<string, string> = { msArrowEnd: 'triangle', msArrowOpenEnd: 'arrow', msArrowStealthEnd: 'stealth', msArrowDiamondEnd: 'diamond', msArrowOvalEnd: 'oval' };
    if (aArrowName && MS[aArrowName]) {
      eLineEnd = MS[aArrowName]!;
      // now we have the arrow, and try to determine the arrow size;
      if (aArrowSize) {
        const nArrowSize = parseInt(aArrowSize, 10) || 0;
        nArrowWidth = Math.trunc((nArrowSize - 1) / 3);
        nArrowLength = nArrowSize - nArrowWidth * 3 - 1;
      }
    }
  }
  return { eLineEnd, nArrowLength, nArrowWidth };
}

/** DrawingML::WriteLineArrow: a:headEnd for the line start, a:tailEnd for its end. */
export function WriteLineArrow(m: SdrLineEnd | undefined, bLineStart: boolean): string {
  if (!m) return '';
  const { eLineEnd, nArrowLength, nArrowWidth } = GetLineArrow(m);
  const len = nArrowLength === 0 ? 'sm' : nArrowLength === 2 ? 'lg' : 'med';
  const width = nArrowWidth === 0 ? 'sm' : nArrowWidth === 2 ? 'lg' : 'med';
  return `<a:${bLineStart ? 'headEnd' : 'tailEnd'} type="${eLineEnd}" w="${width}" len="${len}"/>`;
}

const PRST_DASH: Record<string, [number, number, number]> = {
  // the first dash's length, the number of short dashes after it, the gap (in line widths)
  dot: [1, 0, 3], dash: [4, 0, 3], dashDot: [4, 1, 3], lgDash: [8, 0, 3], lgDashDot: [8, 1, 3], lgDashDotDot: [8, 2, 3],
  sysDot: [1, 0, 1], sysDash: [3, 0, 1], sysDashDot: [3, 1, 1], sysDashDotDot: [3, 2, 1],
};

/** lclRecoverStandardDashStyles: the dash of the drawing layer's standard palette an exported a:custDash was; nLineWidth in 1/100 mm. */
function lclRecoverStandardDashStyles(d: XDash, nLineWidth: number): void {
  const { nDots, nDashes, nDotLen, nDashLen, nDistance } = d;
  // Use same ersatz for hairline as in export.
  const fWidthHelp = nLineWidth === 0 ? 26.95 / 100 : nLineWidth / 100;
  const is = (n: number, f: number) => Math.abs(n * fWidthHelp - f) < fWidthHelp;
  const set = (r: Partial<XDash>) => Object.assign(d, r, { eDash: d.eDash === 'roundrelative' ? 'round' : 'rect' });
  if (nDots === 3 && nDotLen === 197 && nDashes === 3 && nDashLen === 100 && nDistance === 100) d.nDashLen = 0; // "3 Dashes 3 Dots (var)"
  else if (nDots === 1 && nDotLen === 100 && nDashes === 0 && nDistance === 50) d.nDotLen = 0; // "Ultrafine Dotted (var)"
  else if (nDots === 2 && nDashes === 0 && nDotLen === nDistance && is(nDistance, 51)) set({ nDots: 1, nDotLen: 51, nDashes: 1, nDashLen: 51, nDistance: 51 }); // "Ultrafine Dashed"
  else if (nDots === 2 && nDashes === 3 && is(nDotLen, 51) && is(nDashLen, 254) && is(nDistance, 127)) set({ nDotLen: 51, nDashLen: 254, nDistance: 127 }); // "Ultrafine 2 Dots 3 Dashes"
  else if (nDots === 1 && nDotLen === 100 && nDashes === 0 && is(nDistance, 457)) set({ nDotLen: 0, nDistance: 457 }); // "Fine Dotted"
  else if (nDots === 1 && nDashes === 10 && nDashLen === 100 && is(nDistance, 152)) set({ nDotLen: 2007, nDashLen: 0, nDistance: 152 }); // "Line with Fine Dots"
  else if (nDots === 2 && nDotLen === 100 && nDashes === 1 && nDashLen === nDistance && is(nDistance, 203)) set({ nDotLen: 0, nDashLen: 203, nDistance: 203 }); // "2 Dots 1 Dash"
}

/** LineProperties::pushToPropMap for a:ln's a:prstDash or a:custDash, cap and joint; the width in twips. */
export function ImportLineStyle(ln: XmlElement, nLineWidthTwips: number): { m_aLineDash?: XDash; m_eLineCap?: LineCap; m_eLineJoint?: LineJoint } {
  const kid = (n: string) => ln.children.find((c): c is XmlElement => typeof c !== 'string' && c.name === `a:${n}`);
  const sCap = ln.attrs.get('cap');
  const eLineCap: LineCap = sCap === 'rnd' ? 'round' : sCap === 'sq' ? 'square' : 'butt';
  const r: ReturnType<typeof ImportLineStyle> = eLineCap !== 'butt' ? { m_eLineCap: eLineCap } : {};
  if (kid('round')) r.m_eLineJoint = 'round'; else if (kid('bevel')) r.m_eLineJoint = 'bevel'; else if (kid('miter')) r.m_eLineJoint = 'miter';
  const aDash: XDash = { eDash: eLineCap === 'round' ? 'roundrelative' : 'rectrelative', nDots: 0, nDotLen: 0, nDashes: 0, nDashLen: 0, nDistance: 0 };
  const cust = kid('custDash')?.children.filter((c): c is XmlElement => typeof c !== 'string' && c.name === 'a:ds') ?? [];
  const prst = PRST_DASH[kid('prstDash')?.attrs.get('val') ?? ''];
  if (cust.length) {
    // lclConvertCustomDash: the first dash's length is the dots', the others are dashes
    const n = (e: XmlElement, k: string) => { const s = e.attrs.get(k) ?? ''; const v = parseFloat(s); return Number.isFinite(v) ? (s.endsWith('%') ? v : v / 1000) : 0; };
    const nDotLen = Math.round(n(cust[0]!, 'd'));
    let nDashLen = 0;
    for (const e of cust) {
      const d = Math.round(n(e, 'd'));
      if (d === nDotLen) aDash.nDots++; else { aDash.nDashes++; nDashLen += d; }
    }
    aDash.nDotLen = nDotLen;
    aDash.nDashLen = aDash.nDashes ? Math.round(nDashLen / aDash.nDashes) : 0;
    aDash.nDistance = Math.round(cust.reduce((s, e) => s + n(e, 'sp'), 0) / cust.length);
  } else if (prst) Object.assign(aDash, { nDots: 1, nDotLen: prst[0] * 100, nDashes: prst[1], nDashLen: prst[1] ? 100 : 0, nDistance: prst[2] * 100 });
  else return r;
  // In MS Office for preset dash style line caps round and square are included in dash length.
  // In ODF line caps are always added to dash length. Tweak the length accordingly.
  if (cust.length) lclRecoverStandardDashStyles(aDash, Math.round(nLineWidthTwips / HMM_TO_TWIPS));
  if (eLineCap === 'round' || (eLineCap === 'square' && !cust.length)) {
    const bDot = aDash.nDotLen >= 100, bDash = aDash.nDashLen >= 100;
    if (bDot || bDash) aDash.nDistance += 99;
    if (bDot) aDash.nDotLen -= 99;
    if (bDash) aDash.nDashLen -= 99;
  }
  r.m_aLineDash = aDash;
  return r;
}

/** DrawingML::WriteOutline's a:prstDash or a:custDash. */
function WriteDash(d: XDash, nLineWidth: number, eCap: LineCap | undefined): string {
  const bIsRelative = d.eDash === 'rectrelative' || d.eDash === 'roundrelative';
  if (bIsRelative && d.nDots === 1) {
    // The length were tweaked on import in case of prstDash. Revert it here.
    let { nDotLen, nDashLen, nDistance } = d;
    if (eCap && eCap !== 'butt' && nDistance >= 99) { nDistance -= 99; nDotLen += 99; if (nDashLen > 0) nDashLen += 99; }
    if (nDotLen === 0) nDotLen = 100;
    if (nDashLen === 0 && d.nDashes > 0) nDashLen = 100;
    const s = Object.entries(PRST_DASH).find(([, [a, b, c]]) => nDotLen === a * 100 && d.nDashes === b && nDashLen === (b ? 100 : 0) && nDistance === c * 100)?.[0];
    if (s) return `<a:prstDash val="${s}"/>`;
  }
  const fLineWidth = nLineWidth > 0 ? nLineWidth : 26.95;
  const rel = (n: number) => (bIsRelative ? n : (n * 100) / fLineWidth);
  // LO uses line width, in case Distance is zero. So set 100% explicitly.
  let fSp = d.nDistance <= 0 ? 100 : rel(d.nDistance);
  // In case of custDash, round caps are included in dash length in MS Office.
  const bTweak = eCap === 'round' && fSp > 99;
  if (bTweak) fSp -= 99;
  const len = (n: number) => (n === 0 ? 100 : rel(n)) + (bTweak ? 99 : 0);
  const ds = (n: number) => `<a:ds d="${Math.round(len(n) * 1000)}" sp="${Math.round(fSp * 1000)}"/>`;
  return `<a:custDash>${ds(d.nDotLen).repeat(d.nDots)}${ds(d.nDashLen).repeat(d.nDashes)}</a:custDash>`;
}

/** DrawingML::WriteOutline: a:ln with its colour, dash, joint and arrows. */
export function WriteOutline(sh: Pick<SdrShape, 'm_aLine' | 'm_aLineDash' | 'm_nLineTransparence' | 'm_eLineJoint' | 'm_eLineCap' | 'm_aLineStart' | 'm_aLineEnd'>): string {
  if (!sh.m_aLine) return '<a:ln><a:noFill/></a:ln>';
  const eCap = sh.m_eLineCap === 'round' || (!sh.m_eLineCap && sh.m_aLineDash?.eDash.startsWith('round')) ? 'round' : sh.m_eLineCap;
  return `<a:ln${eCap === 'round' ? ' cap="rnd"' : eCap === 'square' ? ' cap="sq"' : ''} w="${Math.round(sh.m_aLine.width * 635)}"><a:solidFill>${WriteColor(sh.m_aLine.color, sh.m_nLineTransparence)}</a:solidFill>`
    + (sh.m_aLineDash ? WriteDash(sh.m_aLineDash, Math.round(sh.m_aLine.width / HMM_TO_TWIPS), eCap) : '')
    + (!sh.m_eLineJoint ? '' : sh.m_eLineJoint === 'round' ? '<a:round/>' : sh.m_eLineJoint === 'miter' ? '<a:miter/>' : '<a:bevel/>')
    + `${WriteLineArrow(sh.m_aLineStart, true)}${WriteLineArrow(sh.m_aLineEnd, false)}</a:ln>`;
}
