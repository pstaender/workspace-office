// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/dlg/masterlayoutdlg.cxx reduced
// MasterLayoutDialog::applyChanges (Slide > Master Elements): the header, footer, date and slide
// number placeholders added to or removed from a master page. The dialog is the web shell's.
import { PageKind, PresObjKind } from '../../../inc/pres.ts';
import { STR_MASTER_ELEMENTS } from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';

export interface MasterElements { bHeader?: boolean; bFooter: boolean; bDate: boolean; bPageNumber: boolean }

export function GetMasterElements(pCurrentPage: SdPage): Required<MasterElements> {
  return {
    bHeader: pCurrentPage.GetPresObj(PresObjKind.Header) !== null,
    bDate: pCurrentPage.GetPresObj(PresObjKind.DateTime) !== null,
    bFooter: pCurrentPage.GetPresObj(PresObjKind.Footer) !== null,
    bPageNumber: pCurrentPage.GetPresObj(PresObjKind.SlideNumber) !== null,
  };
}

export function ApplyMasterElements(rDoc: SdDrawDocument, pCurrentPage: SdPage, r: MasterElements): void {
  const old = GetMasterElements(pCurrentPage);
  const change = (bOld: boolean, bNew: boolean, eKind: PresObjKind): void => {
    if (bOld === bNew) return;
    if (bOld) pCurrentPage.DestroyDefaultPresObj(eKind);
    else pCurrentPage.CreateDefaultPresObj(eKind);
  };
  rDoc.BegUndo(SdResId(STR_MASTER_ELEMENTS));
  if (pCurrentPage.GetPageKind() !== PageKind.Standard) change(old.bHeader, r.bHeader ?? old.bHeader, PresObjKind.Header);
  change(old.bFooter, r.bFooter, PresObjKind.Footer);
  change(old.bDate, r.bDate, PresObjKind.DateTime);
  change(old.bPageNumber, r.bPageNumber, PresObjKind.SlideNumber);
  rDoc.EndUndo();
}
