// SPDX-License-Identifier: MPL-2.0
// @upstream basegfx/source/tools/zoomtools.cxx faithful

/** 2^(1/6) as the default step. This ensures (unless the rounding is used) that 6 steps double the zoom level. */
const ZOOM_FACTOR = 1.12246205;

/** Round a value against a specified multiple. Values below half of the multiple are rounded down and all others are rounded up. */
function roundMultiple(nCurrent: number, nMultiple: number): number {
  const nHalf = Math.trunc(nMultiple / 2);
  // round zoom to a multiple of nMultiple
  return nCurrent + nHalf - ((nCurrent + nHalf) % nMultiple);
}

/**
 * Convert geometric progression results into more common values by rounding them against certain
 * multiples depending on the size. Beginning with 50 the multiple is 5, with 100, 10, and so on.
 */
function roundZoom(nCurrent: number): number {
  // convert nCurrent properly to int
  let nNew = Math.trunc(nCurrent + 0.5);

  // round to more common numbers above 50
  if (nNew > 1000) nNew = roundMultiple(nNew, 100);
  else if (nNew > 500) nNew = roundMultiple(nNew, 50);
  else if (nNew > 100) nNew = roundMultiple(nNew, 10);
  else if (nNew > 50) nNew = roundMultiple(nNew, 5);

  return nNew;
}

/** Make sure that a certain step isn't skipped during the zooming progress. */
function enforceStep(nCurrent: number, nPrevious: number, nStep: number): number {
  if ((nCurrent > nStep && nPrevious < nStep) || (nCurrent < nStep && nPrevious > nStep)) return nStep;
  else return nCurrent;
}

/** Increasing the zoom level. */
export function zoomIn(nCurrent: number): number {
  let nNew = roundZoom(nCurrent * ZOOM_FACTOR);
  // make sure some values are not skipped
  nNew = enforceStep(nNew, nCurrent, 200);
  nNew = enforceStep(nNew, nCurrent, 100);
  nNew = enforceStep(nNew, nCurrent, 75);
  nNew = enforceStep(nNew, nCurrent, 50);
  nNew = enforceStep(nNew, nCurrent, 25);
  return nNew;
}

/** Decreasing the zoom level. */
export function zoomOut(nCurrent: number): number {
  let nNew = roundZoom(nCurrent / ZOOM_FACTOR);
  // make sure some values are not skipped
  nNew = enforceStep(nNew, nCurrent, 200);
  nNew = enforceStep(nNew, nCurrent, 100);
  nNew = enforceStep(nNew, nCurrent, 75);
  nNew = enforceStep(nNew, nCurrent, 50);
  nNew = enforceStep(nNew, nCurrent, 25);
  return nNew;
}
