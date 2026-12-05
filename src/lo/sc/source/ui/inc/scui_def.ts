// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/scui_def.hxx partial
// The flags of the Create Names dialog (CreateNameFlags) and the answers of the Insert Names
// dialog (BTN_PASTE_*).

export const CreateNameFlags = {
  NONE: 0,
  Top: 1, //from namecrea.hxx
  Left: 2, //from namecrea.hxx
  Bottom: 4, //from namecrea.hxx
  Right: 8, //from namecrea.hxx
} as const;
export type CreateNameFlags = number;

export const BTN_PASTE_NAME = 100; // from namepast.hxx
export const BTN_PASTE_LIST = 101; // from namepast.hxx
export const BTN_PASTE_CLOSE = 102; // from namepast.hxx
