// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/viewshe2.cxx partial
// ViewShell::SetPageSizeAndBorder: the format of all pages of a kind, in one undo action. The
// view's origin, work area and scroll bars are the web shell's; the handout page has no objects here.
import type { Size } from '../../../../tools/source/generic/gen.ts';
import type { PageKind } from '../../../inc/pres.ts';
import { STR_UNDO_CHANGE_PAGEFORMAT } from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import { SdResId } from '../app/sdmod.ts';

export function SetPageSizeAndBorder(pDoc: SdDrawDocument, ePageKind: PageKind, rNewSize: Size, nLeft: number, nRight: number, nUpper: number, nLower: number, bScaleAll: boolean): void {
  const nMasterPageCnt = pDoc.GetMasterSdPageCount(ePageKind);
  const nPageCnt = pDoc.GetSdPageCount(ePageKind);

  if (nPageCnt === 0 && nMasterPageCnt === 0) return;

  pDoc.BegUndo(SdResId(STR_UNDO_CHANGE_PAGEFORMAT));

  // use Model-based method at SdDrawDocument
  pDoc.AdaptPageSizeForAllPages(rNewSize, ePageKind, nLeft, nRight, nUpper, nLower, bScaleAll);

  pDoc.EndUndo();
}
