// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/sdview.cxx reduced
// sd::View::SdrEndTextEdit and RestoreDefaultText, reduced to their effect on the model when text
// editing of a presentation object ends: the edited text is set (SdrObjEditView puts the
// outliner's text into the object, recorded as one undo action "Edit text of ..."), an empty
// presentation object gets its prompt back, and an object that got text is no longer an empty
// presentation object. The outliner, the master view filter and the event multiplexer are left
// out; the web shell edits the text and passes it in, and with it what adjusts the object to its
// new text (SdrTextObj::AdjustTextFrameWidthAndHeight, which needs the text's layout).
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { SdrObjKind } from '../../../../svx/source/svdraw/svdobj.ts';
import type { OutlinerParaObject } from '../../../../editeng/source/outliner/outlobj.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';
import * as S from '../../../inc/strings.ts';

/** SdrObject::TakeObjNameSingul for the text objects. */
function TakeObjNameSingul(pObj: SdrObject): string {
  switch (pObj.GetObjIdentifier()) {
    case SdrObjKind.TitleText: return SdResId(S.STR_ObjNameSingulTITLETEXT);
    case SdrObjKind.OutlineText: return SdResId(S.STR_ObjNameSingulOUTLINETEXT);
    case SdrObjKind.CustomShape: return 'Shape';
    default: return SdResId(S.STR_ObjNameSingulTEXT);
  }
}

/**
 * Ends the text edit of pObj on pPage with the text pText; returns whether the model changed.
 * An unchanged text changes nothing.
 */
export function SdrEndTextEdit(pDoc: SdDrawDocument, pPage: SdPage, pObj: SdrObject, pText: OutlinerParaObject, fnAdjust?: (pObj: SdrObject) => void): boolean {
  const pOld = pObj.GetOutlinerParaObject();
  const bEmptyText = pText.IsEmpty();
  // An empty presentation object whose prompt was not replaced stays as it is.
  if (pObj.IsEmptyPresObj() && (bEmptyText || (pOld && pOld.equals(pText)))) return false;
  if (!pObj.IsEmptyPresObj() && pOld && pOld.equals(pText)) return false;
  // an object (a table's cell) that had no text and got none
  if (!pObj.IsEmptyPresObj() && !pOld && bEmptyText) return false;

  pDoc.BegUndo(SdResId(S.STR_UndoObjSetText).replace('%1', TakeObjNameSingul(pObj)));
  pObj.SetOutlinerParaObject(pText);
  fnAdjust?.(pObj);
  // RestoreDefaultText
  const bDefaultTextRestored = bEmptyText && pPage.RestoreDefaultText(pObj);
  if (bDefaultTextRestored) {
    if (!pObj.IsEmptyPresObj()) pObj.SetEmptyPresObj(true);
  } else if (pObj.IsEmptyPresObj() && pObj.HasText()) {
    if (!pPage.IsMasterPage()) pObj.SetEmptyPresObj(false);
  }
  pDoc.SetChanged();
  pDoc.EndUndo();
  return true;
}
