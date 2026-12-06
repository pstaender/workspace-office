// SPDX-License-Identifier: MPL-2.0
// @upstream include/xmloff/autolayout.hxx faithful

export const AutoLayout = {
  AUTOLAYOUT_START: 0,
  /** Title Slide */
  AUTOLAYOUT_TITLE: 0,
  /** Title, Content */
  AUTOLAYOUT_TITLE_CONTENT: 1,
  AUTOLAYOUT_CHART: 2,
  /** Title and 2 Content */
  AUTOLAYOUT_TITLE_2CONTENT: 3,
  AUTOLAYOUT_TEXTCHART: 4,
  AUTOLAYOUT_ORG: 5,
  AUTOLAYOUT_TEXTCLIP: 6,
  AUTOLAYOUT_CHARTTEXT: 7,
  AUTOLAYOUT_TAB: 8,
  AUTOLAYOUT_CLIPTEXT: 9,
  AUTOLAYOUT_TEXTOBJ: 10,
  AUTOLAYOUT_OBJ: 11,
  /** Title, Content and 2 Content */
  AUTOLAYOUT_TITLE_CONTENT_2CONTENT: 12,
  AUTOLAYOUT_OBJTEXT: 13,
  /** Title, Content over Content */
  AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT: 14,
  /** Title, 2 Content and Content */
  AUTOLAYOUT_TITLE_2CONTENT_CONTENT: 15,
  /** Title, 2 Content over Content */
  AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT: 16,
  AUTOLAYOUT_TEXTOVEROBJ: 17,
  /** Title, 4 Content */
  AUTOLAYOUT_TITLE_4CONTENT: 18,
  /** Title Only */
  AUTOLAYOUT_TITLE_ONLY: 19,
  /** Blank Slide */
  AUTOLAYOUT_NONE: 20,
  AUTOLAYOUT_NOTES: 21,
  AUTOLAYOUT_HANDOUT1: 22,
  AUTOLAYOUT_HANDOUT2: 23,
  AUTOLAYOUT_HANDOUT3: 24,
  AUTOLAYOUT_HANDOUT4: 25,
  AUTOLAYOUT_HANDOUT6: 26,
  /** Vertical Title, Vertical Content over Vertical Content */
  AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT: 27,
  /** Vertical Title, Vertical Content over Vertical Content */
  AUTOLAYOUT_VTITLE_VCONTENT: 28,
  /** Title, Vertical Content */
  AUTOLAYOUT_TITLE_VCONTENT: 29,
  /** Title, 2 Vertical Content */
  AUTOLAYOUT_TITLE_2VTEXT: 30,
  AUTOLAYOUT_HANDOUT9: 31,
  /** Centered Text */
  AUTOLAYOUT_ONLY_TEXT: 32,
  AUTOLAYOUT_4CLIPART: 33,
  /** Title, 6 Content */
  AUTOLAYOUT_TITLE_6CONTENT: 34,
  AUTOLAYOUT_END: 35,
} as const;
export type AutoLayout = (typeof AutoLayout)[keyof typeof AutoLayout];
