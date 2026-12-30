// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/xoutdev/xattr.cxx partial
// @upstream include/svx/xdash.hxx partial
// @upstream include/svx/xhatch.hxx partial
// @upstream include/svx/sdshitm.hxx reduced
// The values of the line and fill items beyond the plain colour, as the port's drawing objects
// (SdrShape) keep them: a line's dashes (XDash with CreateDotDashArray), joint and caps, a hatch
// (XHatch), a fill bitmap with its position items (XFillBitmapItem, XFillBmpTileItem,
// XFillBmpStretchItem, XFillBmpSizeXItem …) and a shadow (the SDRATTR_SHADOW items as one record).
// Lengths are 1/100 mm. The items' presentation texts and the pool handling are not ported.
import type { SdrGraphic } from '../svdraw/svdobj.ts';

/** css::drawing::DashStyle: rectangular or round dashes, their lengths absolute or in percent of the line's width. */
export type DashStyle = 'rect' | 'round' | 'rectrelative' | 'roundrelative';

/** XDash: nDots of the length nDotLen, then nDashes of the length nDashLen, each followed by nDistance (0: the line's width). */
export interface XDash {
  /** The entry's name (XLineDashItem::GetName). */
  sName?: string;
  eDash: DashStyle;
  nDots: number;
  nDotLen: number;
  nDashes: number;
  nDashLen: number;
  nDistance: number;
}

/** css::drawing::LineJoint (none is painted as bevel). */
export type LineJoint = 'none' | 'bevel' | 'miter' | 'round';
/** css::drawing::LineCap */
export type LineCap = 'butt' | 'round' | 'square';

/** css::drawing::HatchStyle */
export type HatchStyle = 'single' | 'double' | 'triple';

/** XHatch: lines nDistance apart, turned by nAngle (1/10 degree, counterclockwise). */
export interface XHatch { sName?: string; eStyle: HatchStyle; aColor: string; nDistance: number; nAngle: number }

/** RectPoint: where the first tile (or the only image) sits in the object. */
export type RectPoint = 'LT' | 'MT' | 'RT' | 'LM' | 'MM' | 'RM' | 'LB' | 'MB' | 'RB';
export const RECT_POINTS: readonly RectPoint[] = ['LT', 'MT', 'RT', 'LM', 'MM', 'RM', 'LB', 'MB', 'RB'];

/** A pattern made of two colours (XOBitmap's 8 × 8 pixel array): 64 values, 1 for the pattern's colour. */
export interface XPattern { aPixels: readonly number[]; aColor: string; aBackColor: string }

/** XFillBitmapItem with the items that place it. */
export interface XFillBitmap {
  sName?: string;
  aGraphic: SdrGraphic;
  /** css::drawing::BitmapMode: XFillBmpTileItem and XFillBmpStretchItem. */
  eMode: 'tile' | 'stretch' | 'none';
  /** XFillBmpSizeXItem and -YItem: a size, a negative percentage of the object's, or 0 for the image's own. */
  nSizeX?: number;
  nSizeY?: number;
  /** XFillBmpPosItem; the centre by default. */
  ePos?: RectPoint;
  /** XFillBmpPosOffsetXItem and -YItem: the first tile's offset in percent of its size. */
  nPosOffsetX?: number;
  nPosOffsetY?: number;
  /** XFillBmpTileOffsetXItem and -YItem: the offset of every other row or column in percent of a tile. */
  nTileOffsetX?: number;
  nTileOffsetY?: number;
  /** For a bitmap made of a pattern: the pattern, to edit it. */
  aPattern?: XPattern;
}

/** SDRATTR_SHADOW… with SDRATTR_SHADOW set. */
export interface SdrShadow {
  aColor: string;
  nXDist: number;
  nYDist: number;
  /** SDRATTR_SHADOWTRANSPARENCE, percent. */
  nTransparence: number;
  nBlur: number;
  /** SDRATTR_SHADOWSIZEX and -Y: the shadow's size in percent (100 by default). */
  nSizeX?: number;
  nSizeY?: number;
}

const SMALLEST_DASH_WIDTH = 26.95;

/** XDash::CreateDotDashArray: the lengths of dashes and gaps for a line fLineWidth wide (1/100 mm). */
export function CreateDotDashArray(r: XDash, fLineWidth: number): number[] {
  const rDotDashArray: number[] = [];
  let fDashDotDistance = r.nDistance;
  let fSingleDashLen = r.nDashLen;
  let fSingleDotLen = r.nDotLen;

  if (fLineWidth === 0) fLineWidth = SMALLEST_DASH_WIDTH;

  if (r.eDash === 'rectrelative' || r.eDash === 'roundrelative') {
    const fFactor = fLineWidth / 100;
    // a length of 0 is a dot, as long as the line is wide
    fSingleDashLen = r.nDashLen ? fSingleDashLen * fFactor : fLineWidth;
    fSingleDotLen = r.nDotLen ? fSingleDotLen * fFactor : fLineWidth;
    // dash as distance, or dot as distance
    fDashDotDistance = r.nDistance ? fDashDotDistance * fFactor : fLineWidth;
  } else {
    // absolute values
    const fAbsolute = (nLen: number) => Math.max(nLen, nLen ? SMALLEST_DASH_WIDTH : fLineWidth);
    fSingleDashLen = fAbsolute(r.nDashLen);
    fSingleDotLen = fAbsolute(r.nDotLen);
    fDashDotDistance = fAbsolute(r.nDistance);
  }

  for (let a = 0; a < r.nDots; a++) rDotDashArray.push(fSingleDotLen, fDashDotDistance);
  for (let a = 0; a < r.nDashes; a++) rDotDashArray.push(fSingleDashLen, fDashDotDistance);
  return rDotDashArray;
}
