// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/lineproperties.cxx partial
// @upstream oox/source/export/drawingml.cxx partial
// @upstream filter/source/msfilter/escherex.cxx partial
// lclPushMarkerProperties: a:headEnd (the line start) and a:tailEnd (the line end) become line ends
// named "msArrow…End <size>" with their polygon; DrawingML::WriteLineArrow with
// EscherPropertyContainer::GetLineArrow writes a line end back as its type and size. Units are
// converted from and to twips here (upstream works in 1/100 mm).
import type { XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import type { B2DPolygon } from '../../../svx/source/customshapes/EnhancedCustomShape2d.ts';
import type { SdrLineEnd } from '../../../sw/inc/frmfmt.ts';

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
