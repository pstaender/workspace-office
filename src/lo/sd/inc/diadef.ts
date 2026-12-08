// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/diadef.h faithful

/** PresChange: how the slide show goes on from a slide (by a click, or automatically after its time). */
export const PresChange = {
  Manual: 0,
  Auto: 1,
  SemiAuto: 2,
  LAST: 2,
} as const;
export type PresChange = (typeof PresChange)[keyof typeof PresChange];
