// SPDX-License-Identifier: MPL-2.0
// @upstream drawinglayer/source/texture/texture.cxx partial
// @upstream drawinglayer/source/primitive2d/fillhatchprimitive2d.cxx partial
// GeoTexSvxHatch with FillHatchPrimitive2D::create2DDecomposition: the lines of a hatch over an area
// (single, double: another turned by 90 degrees, triple: a third by 45). The gradients' textures are in
// basegfx/source/tools/gradienttools.ts.
import type { XHatch } from '../../../svx/source/xoutdev/xattr.ts';

type Line = [number, number, number, number];

/** GeoTexSvxHatch::appendTransformations for the area (0, 0, w, h): each line's two ends. */
function GeoTexSvxHatch(w: number, h: number, fDistance: number, fAngle: number, rLines: Line[]): void {
  let fTargetSizeX = w, fTargetSizeY = h, fTargetOffsetX = 0, fTargetOffsetY = 0;
  fAngle = -fAngle;
  // add object expansion
  if (fAngle !== 0) {
    const fAbsCos = Math.abs(Math.cos(fAngle)), fAbsSin = Math.abs(Math.sin(fAngle));
    const fNewX = fTargetSizeX * fAbsCos + fTargetSizeY * fAbsSin, fNewY = fTargetSizeY * fAbsCos + fTargetSizeX * fAbsSin;
    fTargetOffsetX -= (fNewX - fTargetSizeX) / 2;
    fTargetOffsetY -= (fNewY - fTargetSizeY) / 2;
    fTargetSizeX = fNewX;
    fTargetSizeY = fNewY;
  }
  // rotate around the centre after the scale, then the object's translation
  const cos = Math.cos(fAngle), sin = Math.sin(fAngle), cx = fTargetSizeX / 2, cy = fTargetSizeY / 2;
  const tf = (x: number, y: number): [number, number] => {
    const dx = x - cx, dy = y - cy;
    return [cx + dx * cos - dy * sin + fTargetOffsetX, cy + dx * sin + dy * cos + fTargetOffsetY];
  };
  const fSteps = fDistance !== 0 ? fTargetSizeY / fDistance : 10;
  const nSteps = Math.min(10000, Math.round(fSteps + 0.5));
  for (let a = 1; a < nSteps; a++) {
    const y = (a / fSteps) * fTargetSizeY;
    rLines.push([...tf(0, y), ...tf(fTargetSizeX, y)]);
  }
}

/** The lines of a hatch over an area w × h, fDistance apart (in the area's unit). */
export function createHatchLines(rHatch: XHatch, w: number, h: number, fDistance: number): Line[] {
  const aLines: Line[] = [];
  const fAngle = (rHatch.nAngle * Math.PI) / 1800;
  // rotated 45 degrees
  if (rHatch.eStyle === 'triple') GeoTexSvxHatch(w, h, fDistance, fAngle - Math.PI / 4, aLines);
  // rotated 90 degrees
  if (rHatch.eStyle !== 'single') GeoTexSvxHatch(w, h, fDistance, fAngle - Math.PI / 2, aLines);
  // angle as given
  GeoTexSvxHatch(w, h, fDistance, fAngle, aLines);
  return aLines;
}
