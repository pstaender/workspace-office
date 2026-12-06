// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/pres.hxx faithful

export const PresObjKind = {
  NONE: 0,
  Title: 1,
  Outline: 2,
  Text: 3,
  Graphic: 4,
  Object: 5,
  Chart: 6,
  OrgChart: 7,
  Table: 8,
  Page: 9,
  Handout: 10,
  Notes: 11,
  Header: 12,
  Footer: 13,
  DateTime: 14,
  SlideNumber: 15,
  Calc: 16,
  Media: 17,
  LAST: 17,
} as const;
export type PresObjKind = (typeof PresObjKind)[keyof typeof PresObjKind];

export const PageKind = {
  Standard: 0,
  Notes: 1,
  Handout: 2,
  LAST: 2,
} as const;
export type PageKind = (typeof PageKind)[keyof typeof PageKind];

export const EditMode = {
  Page: 0,
  MasterPage: 1,
} as const;
export type EditMode = (typeof EditMode)[keyof typeof EditMode];

export const DocumentType = {
  Impress: 0,
  Draw: 1,
} as const;
export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];

export const NavigatorDragType = {
  NAVIGATOR_DRAGTYPE_NONE: 0,
  NAVIGATOR_DRAGTYPE_URL: 1,
  NAVIGATOR_DRAGTYPE_LINK: 2,
  NAVIGATOR_DRAGTYPE_EMBEDDED: 3,
} as const;
export type NavigatorDragType = (typeof NavigatorDragType)[keyof typeof NavigatorDragType];
export const NAVIGATOR_DRAGTYPE_COUNT = 4;
