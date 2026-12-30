// SPDX-License-Identifier: MPL-2.0
// @upstream oox/inc/drawingml/hatchmap.hxx faithful
// @upstream oox/source/drawingml/drawingmltypes.cxx partial
// createHatch, the hatch for a preset pattern of a:pattFill, and GetHatchPattern for the way back.
import type { HatchStyle, XHatch } from '../../../svx/source/xoutdev/xattr.ts';

/** The preset patterns: the hatch's style, distance and angle ("best-effort mapping"). */
const HATCHES: Record<string, [HatchStyle, number, number]> = {
  pct5: ['single', 250, 450], pct10: ['single', 200, 450], pct20: ['single', 150, 450], dashUpDiag: ['single', 150, 450], pct25: ['double', 200, 450],
  pct30: ['double', 175, 450], pct40: ['double', 150, 450], weave: ['double', 150, 450], pct50: ['double', 125, 450], pct60: ['triple', 150, 450],
  pct70: ['triple', 125, 450], pct75: ['triple', 100, 450], pct80: ['triple', 75, 450], pct90: ['triple', 50, 450], horz: ['single', 100, 0],
  wave: ['single', 100, 0], vert: ['single', 100, 900], ltHorz: ['single', 50, 0], narHorz: ['single', 50, 0], ltVert: ['single', 50, 900],
  narVert: ['single', 50, 900], dkHorz: ['single', 25, 0], dkVert: ['single', 25, 900], dashHorz: ['single', 150, 0], dashVert: ['single', 150, 900],
  cross: ['double', 100, 0], lgGrid: ['double', 100, 0], dnDiag: ['single', 100, 1350], wdDnDiag: ['single', 100, 1350], upDiag: ['single', 100, 450],
  wdUpDiag: ['single', 100, 450], ltDnDiag: ['single', 50, 1350], dkDnDiag: ['single', 50, 1350], ltUpDiag: ['single', 50, 450], dkUpDiag: ['single', 50, 450],
  dashDnDiag: ['single', 150, 1350], diagCross: ['double', 100, 450], smCheck: ['double', 50, 450], lgCheck: ['double', 100, 450], smGrid: ['double', 50, 0],
  dotGrid: ['double', 400, 0], smConfetti: ['single', 200, 600], lgConfetti: ['single', 100, 600], horzBrick: ['double', 300, 0], diagBrick: ['double', 300, 450],
  dotDmnd: ['double', 300, 450], solidDmnd: ['double', 100, 450], openDmnd: ['double', 100, 450], plaid: ['triple', 200, 900], sphere: ['triple', 100, 0],
  divot: ['triple', 400, 450], shingle: ['single', 200, 1350], trellis: ['double', 75, 450], zigZag: ['single', 75, 0],
};

export function createHatch(nHatchToken: string, nColor: string): XHatch {
  const [eStyle, nDistance, nAngle] = HATCHES[nHatchToken] ?? ['single', 0, 0];
  return { eStyle, aColor: nColor, nDistance, nAngle };
}

export function GetHatchPattern(rHatch: XHatch): string {
  const nAngle = rHatch.nAngle > 1800 ? rHatch.nAngle - 1800 : rHatch.nAngle, d = rHatch.nDistance, bSingle = rHatch.eStyle === 'single';
  // Angle ~ 0° (horizontal)
  if ((nAngle >= 0 && nAngle < 225) || nAngle >= 1575) return bSingle ? (d < 75 ? 'ltHorz' : 'horz') : d < 75 ? 'smGrid' : 'lgGrid';
  // Angle ~ 45° (upward diagonal)
  if (nAngle < 675) return bSingle ? (d < 75 ? 'ltUpDiag' : 'wdUpDiag') : d < 75 ? 'smCheck' : 'openDmnd';
  // Angle ~ 90° (vertical); dkVert is imported as Distance = 25, ltVert as Distance = 50, export them accordingly.
  if (nAngle < 1125) return bSingle ? (d < 50 ? 'dkVert' : d < 75 ? 'ltVert' : 'vert') : d < 75 ? 'smGrid' : 'lgGrid';
  // Angle ~ 135° (downward diagonal)
  return bSingle ? (d < 75 ? 'ltDnDiag' : 'wdDnDiag') : d < 75 ? 'smCheck' : 'openDmnd';
}
