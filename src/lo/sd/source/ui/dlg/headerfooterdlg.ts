// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/dlg/headerfooterdlg.cxx reduced
// Insert > Header and Footer's effect on the document (HeaderFooterDialog::apply and change for
// the Slides page), its date and time formats and what the dialog starts with. The dialog itself
// is the web shell's. Left out: the Notes and Handouts page and the date's language
// (GetOrSetDateTimeLanguage; the document's fields have one language, SdDrawDocument.maFieldInfo).
import { SvxDateFormat, SvxTimeFormat } from '../../../../editeng/source/items/flditem.ts';
import { PageKind } from '../../../inc/pres.ts';
import { STR_HEADER_AND_FOOTER } from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { HeaderFooterSettings, SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';

/** nDateTimeFormats */
export const nDateTimeFormats: readonly { meDateFormat: SvxDateFormat; meTimeFormat: SvxTimeFormat }[] = [
  { meDateFormat: SvxDateFormat.A, meTimeFormat: SvxTimeFormat.AppDefault },
  { meDateFormat: SvxDateFormat.B, meTimeFormat: SvxTimeFormat.AppDefault },
  { meDateFormat: SvxDateFormat.C, meTimeFormat: SvxTimeFormat.AppDefault },
  { meDateFormat: SvxDateFormat.D, meTimeFormat: SvxTimeFormat.AppDefault },
  { meDateFormat: SvxDateFormat.E, meTimeFormat: SvxTimeFormat.AppDefault },
  { meDateFormat: SvxDateFormat.F, meTimeFormat: SvxTimeFormat.AppDefault },
  { meDateFormat: SvxDateFormat.A, meTimeFormat: SvxTimeFormat.HH24_MM },
  { meDateFormat: SvxDateFormat.A, meTimeFormat: SvxTimeFormat.HH12_MM },
  { meDateFormat: SvxDateFormat.AppDefault, meTimeFormat: SvxTimeFormat.HH24_MM },
  { meDateFormat: SvxDateFormat.AppDefault, meTimeFormat: SvxTimeFormat.HH24_MM_SS },
  { meDateFormat: SvxDateFormat.AppDefault, meTimeFormat: SvxTimeFormat.HH12_MM },
  { meDateFormat: SvxDateFormat.AppDefault, meTimeFormat: SvxTimeFormat.HH12_MM_SS },
];

/** "Do not show on the first slide" as the dialog starts: the first slide shows none of them. */
export function IsNotOnTitle(rDoc: SdDrawDocument): boolean {
  const rTitleSettings = rDoc.GetSdPage(0, PageKind.Standard)!.getHeaderFooterSettings();
  return !rTitleSettings.mbFooterVisible && !rTitleSettings.mbSlideNumberVisible && !rTitleSettings.mbDateTimeVisible;
}

/** HeaderFooterDialog::apply on the Slides page: to all slides (pCurrentPage null) or the current one. */
export function ApplyHeaderFooter(rDoc: SdDrawDocument, pCurrentPage: SdPage | null, aNewSettings: HeaderFooterSettings, bNewNotOnTitle: boolean): void {
  rDoc.BegUndo(SdResId(STR_HEADER_AND_FOOTER));
  // apply to all slides
  if (!pCurrentPage) {
    const nPageCount = rDoc.GetSdPageCount(PageKind.Standard);
    for (let nPage = 0; nPage < nPageCount; nPage++) rDoc.GetSdPage(nPage, PageKind.Standard)!.setHeaderFooterSettings(aNewSettings);
  } else {
    // apply only to the current slide
    pCurrentPage.setHeaderFooterSettings(aNewSettings);
  }
  // if we don't want to have header&footer on the first slide
  if (bNewNotOnTitle) {
    // just hide them, plain simple UI feature
    const pFirst = rDoc.GetSdPage(0, PageKind.Standard)!;
    pFirst.setHeaderFooterSettings({ ...pFirst.getHeaderFooterSettings(), mbFooterVisible: false, mbSlideNumberVisible: false, mbDateTimeVisible: false });
  }
  rDoc.EndUndo();
}
