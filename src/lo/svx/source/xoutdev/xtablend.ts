// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/xoutdev/xtablend.cxx partial
// @upstream svx/source/svdraw/constructhelper.cxx partial
// XLineEndList::Create: the line ends every document starts with (Arrow, Square, Circle), and
// ConstructHelper::SetLineEnds: the line ends the line tools with arrows give a new line.
import { createPolygonFromEllipse, type B2DPolygon } from '../customshapes/EnhancedCustomShape2d.ts';
import type { SdrLineEnd } from '../../../sw/inc/frmfmt.ts';

/** RID_SVXSTR_ARROW, RID_SVXSTR_SQUARE, RID_SVXSTR_CIRCLE: the names (as ODF keeps them). */
export const RID_SVXSTR_ARROW = 'Arrow', RID_SVXSTR_SQUARE = 'Square', RID_SVXSTR_CIRCLE = 'Circle';

/** LINE_END_WIDTH_DEFAULT (xlnedwit.hxx), in the model's unit: Writer's drawing model is in twips. */
export const LINE_END_WIDTH_DEFAULT = 200;

const poly = (pts: [number, number][]): B2DPolygon => ({ pts: pts.map(([x, y]) => ({ x, y })), closed: true });

/** XLineEndList::Create */
export function XLineEndList_Create(): Map<string, B2DPolygon[]> {
  const aList = new Map<string, B2DPolygon[]>();
  aList.set(RID_SVXSTR_ARROW, [poly([[10, 0], [0, 30], [20, 30]])]);
  aList.set(RID_SVXSTR_SQUARE, [poly([[0, 0], [10, 0], [10, 10], [0, 10]])]);
  aList.set(RID_SVXSTR_CIRCLE, [createPolygonFromEllipse(0, 0, 100, 100)]);
  return aList;
}

const aStandard = XLineEndList_Create();

/** A line end of the standard list by name, drawn nWidth wide. */
export function GetLineEnd(sName: string, nWidth = LINE_END_WIDTH_DEFAULT): SdrLineEnd | undefined {
  const aPolyPolygon = aStandard.get(sName);
  return aPolyPolygon ? { sName, aPolyPolygon, nWidth } : undefined;
}

/** The SID_LINE_* slots of the line tools (SID_DRAW_LINE has no line ends). */
export const LineSlot = {
  SID_LINE_ARROW_START: 'LineArrowStart', SID_LINE_ARROW_END: 'LineArrowEnd', SID_LINE_ARROWS: 'LineArrows',
  SID_LINE_ARROW_CIRCLE: 'LineArrowCircle', SID_LINE_CIRCLE_ARROW: 'LineCircleArrow',
  SID_LINE_ARROW_SQUARE: 'LineArrowSquare', SID_LINE_SQUARE_ARROW: 'LineSquareArrow',
} as const;
export type LineSlot = (typeof LineSlot)[keyof typeof LineSlot];

/** ConstructHelper::SetLineEnds: the start and end of a line made with a slot. */
export function SetLineEnds(nSlotId: LineSlot, nWidth = LINE_END_WIDTH_DEFAULT): { m_aLineStart?: SdrLineEnd; m_aLineEnd?: SdrLineEnd } {
  const aArrow = GetLineEnd(RID_SVXSTR_ARROW, nWidth)!, aCircle = GetLineEnd(RID_SVXSTR_CIRCLE, nWidth)!, aSquare = GetLineEnd(RID_SVXSTR_SQUARE, nWidth)!;
  const rAttr: { m_aLineStart?: SdrLineEnd; m_aLineEnd?: SdrLineEnd } = {};
  switch (nSlotId) {
    case LineSlot.SID_LINE_ARROWS:
      rAttr.m_aLineStart = aArrow;
      rAttr.m_aLineEnd = aArrow;
      break;
    case LineSlot.SID_LINE_ARROW_START:
    case LineSlot.SID_LINE_ARROW_CIRCLE:
    case LineSlot.SID_LINE_ARROW_SQUARE:
      rAttr.m_aLineStart = aArrow;
      break;
    case LineSlot.SID_LINE_ARROW_END:
    case LineSlot.SID_LINE_CIRCLE_ARROW:
    case LineSlot.SID_LINE_SQUARE_ARROW:
      rAttr.m_aLineEnd = aArrow;
      break;
  }
  // and again, for the still missing ends
  switch (nSlotId) {
    case LineSlot.SID_LINE_ARROW_CIRCLE: rAttr.m_aLineEnd = aCircle; break;
    case LineSlot.SID_LINE_CIRCLE_ARROW: rAttr.m_aLineStart = aCircle; break;
    case LineSlot.SID_LINE_ARROW_SQUARE: rAttr.m_aLineEnd = aSquare; break;
    case LineSlot.SID_LINE_SQUARE_ARROW: rAttr.m_aLineStart = aSquare; break;
  }
  return rAttr;
}
