// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/drtxtob1.cxx partial
// TextObjectBar::Execute's paragraph slots that change a paragraph's own values: Increase and
// Decrease Indent (SID_INC_INDENT, SID_DEC_INDENT) and Paragraph Spacing (SID_PARASPACE_INCREASE,
// SID_PARASPACE_DECREASE). The other slots set an attribute, which the application does itself.
import { CleanParagraph, type EditParaItems, type OutlinerParagraph } from '../../../../editeng/source/outliner/outlobj.ts';

/** Default indent used e.g. in SID_DEC_INDENT, SID_INC_INDENT and SID_HANGING_INDENT */
const nIndentDefaultDist = 1000;

/** SID_INC_INDENT, SID_DEC_INDENT: rItems are the paragraph's attributes over its style's. */
export function SetIndent(p: OutlinerParagraph, rItems: EditParaItems, bInc: boolean): OutlinerParagraph {
  // SvxLRSpaceItem's left is the text's left with a negative first line offset taken off
  let nLeft = (rItems.EE_PARA_LRSPACE_LEFT ?? 0) + Math.min(0, rItems.EE_PARA_LRSPACE_FIRST ?? 0);
  if (bInc) nLeft += nIndentDefaultDist;
  else {
    nLeft -= nIndentDefaultDist;
    nLeft = Math.max(nLeft, 0);
  }
  return CleanParagraph({ ...p, maParaAttribs: { ...p.maParaAttribs, EE_PARA_LRSPACE_LEFT: nLeft - Math.min(0, rItems.EE_PARA_LRSPACE_FIRST ?? 0) } });
}

/** SID_PARASPACE_INCREASE, SID_PARASPACE_DECREASE */
export function SetParaSpace(p: OutlinerParagraph, rItems: EditParaItems, bInc: boolean): OutlinerParagraph {
  const change = (n: number | undefined): number => Math.max((n ?? 0) + (bInc ? 100 : -100), 0);
  return CleanParagraph({ ...p, maParaAttribs: { ...p.maParaAttribs, EE_PARA_ULSPACE_UPPER: change(rItems.EE_PARA_ULSPACE_UPPER), EE_PARA_ULSPACE_LOWER: change(rItems.EE_PARA_ULSPACE_LOWER) } });
}
