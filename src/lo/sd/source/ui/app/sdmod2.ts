// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/app/sdmod2.cxx partial
// SdModule::CalcFieldValueHdl as a function: what a text field shows on a page. The page is the
// one visualized (a slide while its master page's objects are painted behind it), which upstream
// finds through the outliner's object (GetCurrentPage); a master page (or none) is the master
// view, where the fields show their placeholders. The author, file name and language are the
// document's maFieldInfo. Left out: URL, measure and custom property fields, the printed handout's
// page numbers and SdModule's options.
import {
  SvxDateField_GetFormatted, SvxDateTimeField_GetFormatted, SvxExtTimeField_GetFormatted, ToFieldTime, type SvxFieldData,
} from '../../../../editeng/source/items/flditem.ts';
import * as S from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from './sdmod.ts';

export function CalcFieldValue(pDoc: SdDrawDocument, pField: SvxFieldData, pPage: SdPage | null, aNow: Date = new Date()): string {
  const bMasterView = !pPage || pPage.IsMasterPage();
  const eLang = pDoc.maFieldInfo.eLanguage;
  let aRepresentation = ' ';
  switch (pField.eKind) {
    case 'date': return SvxDateField_GetFormatted(pField.nFixDate ?? ToFieldTime(aNow), pField.eFormat, eLang);
    case 'time': return SvxExtTimeField_GetFormatted(pField.nFixTime ?? ToFieldTime(aNow), pField.eFormat, eLang);
    case 'file': return (pField.aFix ?? pDoc.maFieldInfo.aFileName) || ' ';
    case 'author': return (pField.aFix ?? pDoc.maFieldInfo.aAuthor) || ' ';
    case 'page':
      aRepresentation = bMasterView ? SdResId(S.STR_FIELD_PLACEHOLDER_NUMBER) : String(Math.trunc((pPage.GetPageNum() - 1) / 2) + 1);
      break;
    case 'pagetitle':
      aRepresentation = bMasterView ? SdResId(S.STR_FIELD_PLACEHOLDER_SLIDENAME) : pPage.GetName();
      break;
    case 'pages':
      // tdf#68320 - include hidden pages in slide count field
      aRepresentation = bMasterView ? SdResId(S.STR_FIELD_PLACEHOLDER_COUNT) : String(pDoc.GetSdPageCount(pPage.GetPageKind()));
      break;
    default:
      if (bMasterView) {
        if (pField.eKind === 'header') aRepresentation = SdResId(S.STR_FIELD_PLACEHOLDER_HEADER);
        else if (pField.eKind === 'footer') aRepresentation = SdResId(S.STR_FIELD_PLACEHOLDER_FOOTER);
        else aRepresentation = SdResId(S.STR_FIELD_PLACEHOLDER_DATETIME);
      } else {
        const rSettings = pPage.getHeaderFooterSettings();
        if (pField.eKind === 'header') aRepresentation = rSettings.maHeaderText;
        else if (pField.eKind === 'footer') aRepresentation = rSettings.maFooterText;
        else if (rSettings.mbDateTimeIsFixed) aRepresentation = rSettings.maDateTimeText;
        else aRepresentation = SvxDateTimeField_GetFormatted(ToFieldTime(aNow), rSettings.meDateFormat, rSettings.meTimeFormat, eLang);
      }
      if (!aRepresentation) aRepresentation = ' ';
  }
  return aRepresentation;
}
