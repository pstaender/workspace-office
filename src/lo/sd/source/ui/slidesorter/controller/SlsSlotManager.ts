// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/slidesorter/controller/SlsSlotManager.cxx partial
// SlotManager::ChangeSlideExclusionState (Slide > Hide Slide / Show Slide) on the selected
// slides, with the document's snapshot undo in place of ChangeSlideExclusionStateUndoAction.
import { PageKind } from '../../../../inc/pres.ts';
import type { SdDrawDocument } from '../../../core/drawdoc.ts';
import { SdResId } from '../../app/sdmod.ts';
import { STR_UNDO_HIDE_SLIDE, STR_UNDO_SHOW_SLIDE } from '../../../../inc/strings.ts';

export function ChangeSlideExclusionState(pDocument: SdDrawDocument, bExcludeSlide: boolean): void {
  pDocument.BegUndo(SdResId(bExcludeSlide ? STR_UNDO_HIDE_SLIDE : STR_UNDO_SHOW_SLIDE));
  const nCount = pDocument.GetSdPageCount(PageKind.Standard);
  for (let i = 0; i < nCount; i++) {
    const pPage = pDocument.GetSdPage(i, PageKind.Standard)!;
    if (pPage.IsSelected()) pPage.SetExcluded(bExcludeSlide);
  }
  pDocument.SetChanged();
  pDocument.EndUndo();
}
