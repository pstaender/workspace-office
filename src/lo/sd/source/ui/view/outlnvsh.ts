// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/outlnvsh.cxx partial
// OutlineViewShell::UpdateTitleObject and UpdateOutlineObject: the outline view's paragraphs put into
// the slide's title and outline (or subtitle) objects, which are made when there is a text and no
// object, and get their prompt again (or go, when they are not presentation objects) without one.
// The undo is the caller's (OutlineView's UpdateDocument).
import { EqualParagraph, OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../../../editeng/source/outliner/outlobj.ts';
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { PresObjKind } from '../../../inc/pres.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { CreateOutlineTextObject, CreateTitleTextObject, GetOutlineTextObject, GetTitleTextObject, TitleParagraph } from './outlview.ts';

const equal = (a: readonly OutlinerParagraph[], b: readonly OutlinerParagraph[]): boolean => a.length === b.length && a.every((p, i) => EqualParagraph(p, b[i]!));

/** No text any more: a presentation object gets its prompt, another object goes. */
function ClearObject(pPage: SdPage, pTO: SdrObject): void {
  if (pPage.IsPresObj(pTO)) {
    // if it is not already empty
    if (!pTO.IsEmptyPresObj()) {
      // make it empty
      pPage.RestoreDefaultText(pTO);
      pTO.SetEmptyPresObj(true);
    }
  } else {
    // outline object is not part of the layout, delete it
    pPage.RemoveObject(pPage.GetOrdNum(pTO));
  }
}

export function UpdateTitleObject(pPage: SdPage, pPara: OutlinerParagraph): void {
  let pTO = GetTitleTextObject(pPage);
  if (pPara.aText) {
    // create a title object if we don't have one but have text
    if (!pTO) pTO = CreateTitleTextObject(pPage);
    if (!pTO) return;
    // if we have a title object and a text, set the text
    const pOld = pTO.IsEmptyPresObj() ? null : pTO.GetOutlinerParaObject();
    if (pOld && EqualParagraph(TitleParagraph(pOld.GetParagraphs(), 0), pPara)) {
      // do nothing, same text already set
    } else {
      const { nPage: _nPage, ...p } = pPara;
      pTO.SetOutlinerParaObject(new OutlinerParaObject([{ ...p, nDepth: -1 }], OutlinerMode.TitleObject));
      pTO.SetEmptyPresObj(false);
    }
  } else if (pTO) {
    // no text but object available?
    ClearObject(pPage, pTO);
  }
}

export function UpdateOutlineObject(pPage: SdPage, aParas: readonly OutlinerParagraph[]): void {
  let eOutlinerMode: OutlinerMode = OutlinerMode.TitleObject;
  let pTO = pPage.GetPresObj(PresObjKind.Text);
  if (!pTO) {
    eOutlinerMode = OutlinerMode.OutlineObject;
    pTO = GetOutlineTextObject(pPage);
  }
  if (aParas.length) {
    // do we need an outline text object?
    if (!pTO) pTO = CreateOutlineTextObject(pPage);
    // page object, outline text in Outliner:
    // apply text
    if (pTO) {
      const pOld = pTO.IsEmptyPresObj() ? null : pTO.GetOutlinerParaObject();
      if (pOld && equal(eOutlinerMode === OutlinerMode.OutlineObject ? pOld.GetParagraphs() : pOld.GetParagraphs().map((p) => (p.nDepth > 0 ? { ...p, nDepth: 0 } : p)), aParas)) {
        // do nothing, same text already set
      } else {
        pTO.SetOutlinerParaObject(new OutlinerParaObject(aParas, eOutlinerMode));
        pTO.SetEmptyPresObj(false);
      }
    }
  } else if (pTO) {
    // page object but no outline text:
    // if the object is in the outline of the page -> default text
    // otherwise delete object
    ClearObject(pPage, pTO);
  }
}
