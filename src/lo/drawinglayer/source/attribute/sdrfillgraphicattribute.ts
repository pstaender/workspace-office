// SPDX-License-Identifier: MPL-2.0
// @upstream drawinglayer/source/attribute/sdrfillgraphicattribute.cxx partial
// @upstream drawinglayer/source/texture/texture.cxx partial
// SdrFillGraphicAttribute::createFillGraphicAttribute and GeoTexSvxTiled: where a fill bitmap's
// tiles (or the one image) lie over an object's area.
import type { XFillBitmap } from '../../../svx/source/xoutdev/xattr.ts';
import { DetectGraphic } from '../../../vcl/source/filter/GraphicFormatDetector.ts';
import type { SdrGraphic } from '../../../svx/source/svdraw/svdobj.ts';

const aSizes = new WeakMap<SdrGraphic, { width: number; height: number } | null>();
/** GraphicObject::GetPrefSize in 1/100 mm (96 pixels an inch without a resolution); null for a format without a readable size. */
export function GraphicLogicSize(g: SdrGraphic): { width: number; height: number } | null {
  let s = aSizes.get(g);
  if (s === undefined) {
    let m = null;
    try { m = DetectGraphic(g.maData); } catch { /* unreadable data has no size */ }
    s = m && m.mnPixWidth && m.mnPixHeight ? { width: (m.mnPixWidth * 2540) / m.mnDpiX, height: (m.mnPixHeight * 2540) / m.mnDpiY } : null;
    aSizes.set(g, s);
  }
  return s;
}

/** A tile: x, y, width and height. */
export type Tile = [number, number, number, number];

/**
 * The tiles of a fill bitmap over the area (0, 0, fRangeWidth, fRangeHeight), 1/100 mm;
 * aLogicSize is the graphic's own size.
 */
export function createFillGraphicTiles(r: XFillBitmap, fRangeWidth: number, fRangeHeight: number, aLogicSize: { width: number; height: number } | null): Tile[] {
  // stretched: the whole range
  if (r.eMode === 'stretch' || fRangeWidth <= 0 || fRangeHeight <= 0) return [[0, 0, fRangeWidth, fRangeHeight]];
  const bTiling = r.eMode === 'tile';
  const fSize = (n: number, fRange: number, fLogic: number | undefined) => (n < 0 ? fRange * n * -0.01 : n || fLogic || fRange);
  const w = fSize(r.nSizeX ?? 0, fRangeWidth, aLogicSize?.width), h = fSize(r.nSizeY ?? 0, fRangeHeight, aLogicSize?.height);
  const ePos = r.ePos ?? 'MM';
  let x = ePos[0] === 'L' ? 0 : ePos[0] === 'M' ? (fRangeWidth - w) * 0.5 : fRangeWidth - w;
  let y = ePos[1] === 'T' ? 0 : ePos[1] === 'M' ? (fRangeHeight - h) * 0.5 : fRangeHeight - h;
  if (!bTiling) return [[x, y, w, h]];
  // offset positions are only meaningful when tiled
  x += (w * (r.nPosOffsetX ?? 0)) / 100;
  y += (h * (r.nPosOffsetY ?? 0)) / 100;
  // GeoTexSvxTiled::iterateTiles, every other row or column moved by the tile offset
  const fOffsetX = Math.min(1, Math.max(0, (r.nTileOffsetX ?? 0) / 100)), fOffsetY = Math.min(1, Math.max(0, (r.nTileOffsetY ?? 0) / 100));
  const aTiles: Tile[] = [];
  const nStartX = -Math.ceil(x / w), nStartY = -Math.ceil(y / h);
  // as many tiles as could ever be told apart
  const nMax = 20000;
  if (!fOffsetY) {
    for (let j = nStartY; y + j * h < fRangeHeight; j++) {
      const dx = j % 2 ? fOffsetX * w : 0;
      for (let i = nStartX - (dx ? 1 : 0); x + i * w + dx < fRangeWidth; i++) if (aTiles.push([x + i * w + dx, y + j * h, w, h]) > nMax) return aTiles;
    }
  } else {
    for (let i = nStartX; x + i * w < fRangeWidth; i++) {
      const dy = i % 2 ? fOffsetY * h : 0;
      for (let j = nStartY - (dy ? 1 : 0); y + j * h + dy < fRangeHeight; j++) if (aTiles.push([x + i * w, y + j * h + dy, w, h]) > nMax) return aTiles;
    }
  }
  return aTiles;
}
