// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/table/tablefunction.cxx partial
// @upstream sd/source/ui/view/sdview5.cxx partial
// InsertTableImpl: a new table of nColumns by nRows cells in the default table style, in the place
// of an empty placeholder, else in the middle of the visible part of the slide; and
// View::GetEmptyPresentationObject, which finds the placeholder a new object replaces. Left out:
// the Table Design slot and the table bar's slots, which the application calls on the table controller.
import { Rectangle } from '../../../../tools/source/generic/gen.ts';
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import type { SdrEditView } from '../../../../svx/source/svdraw/svdedtv.ts';
import { SdrTableObj } from '../../../../svx/source/table/svdotable.ts';
import { PresObjKind } from '../../../inc/pres.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';

/** returns true if the PresObjKind can be of multiple types */
function implIsMultiPresObj(eKind: PresObjKind): boolean {
  switch (eKind) {
    case PresObjKind.Outline: case PresObjKind.Graphic: case PresObjKind.Object: case PresObjKind.Chart: case PresObjKind.Table: case PresObjKind.OrgChart: case PresObjKind.Media: return true;
    default: return false;
  }
}

/** returns the selected object if it is an empty presentation object, or an empty one of the kind, or of multiple kinds */
export function GetEmptyPresentationObject(pPage: SdPage, pSelected: SdrObject | null, eKind: PresObjKind): SdrObject | null {
  if (pPage.IsMasterPage()) return null;
  if (pSelected?.IsEmptyPresObj() && implIsMultiPresObj(pPage.GetPresObjKind(pSelected))) return pSelected;
  // try to find empty pres obj of same type
  let nIndex = 1;
  let pEmptyObj: SdrObject | null;
  do pEmptyObj = pPage.GetPresObj(eKind, nIndex++); while (pEmptyObj && !pEmptyObj.IsEmptyPresObj());
  // last try to find empty pres obj of multiple type
  return pEmptyObj ?? pPage.GetPresentationShapeList().find((p) => p.IsEmptyPresObj() && implIsMultiPresObj(pPage.GetPresObjKind(p))) ?? null;
}

/** An object in the place of a placeholder, as the presentation object of a kind, or inserted in front. */
export function InsertOrReplace(pView: SdrEditView, pPage: SdPage, pPickObj: SdrObject | null, pObj: SdrObject, eKind: PresObjKind, rComment: string): void {
  if (!pPickObj) { pView.InsertObjectAtView(pObj, rComment); return; }
  const bPresObj = pPage.IsPresObj(pPickObj), pUserCall = pPickObj.GetUserCall();
  pView.ReplaceObjectAtView(pPickObj, pObj, rComment, () => {
    if (!bPresObj) return;
    pObj.SetUserCall(pUserCall);
    pPage.InsertPresObj(pObj, eKind);
  });
}

/** aWinRect: the visible part of the slide (1/100 mm). */
export function InsertTableImpl(pDoc: SdDrawDocument, pView: SdrEditView, pPage: SdPage, aWinRect: Rectangle, nColumns: number, nRows: number, rComment: string, sTableStyle = 'default'): SdrTableObj {
  let aRect: Rectangle;
  const pPickObj = GetEmptyPresentationObject(pPage, pView.GetMarkedObj(), PresObjKind.Table);
  if (pPickObj) {
    const r = pPickObj.GetLogicRect();
    aRect = new Rectangle(r.Left(), r.Top(), r.Right(), r.Top() + 199);
  } else {
    // make sure that the default size of the table fits on the paper and is inside the viewing area.
    // if zoomed in close, don't make the table bigger than the viewing window.
    const nMaxWidth = Math.min(pPage.GetWidth(), aWinRect.GetWidth()), nMaxHeight = Math.min(pPage.GetHeight(), aWinRect.GetHeight());
    const nWidth = Math.min(14100, nMaxWidth);
    // adjust height based on # of rows.
    const nHeight = nRows > 0 ? Math.min(200 * nRows, nMaxHeight) : 200;
    const c = aWinRect.Center();
    const x = Math.round(c.X() - nWidth / 2), y = Math.round(c.Y() - nHeight / 2);
    aRect = new Rectangle(x, y, x + nWidth - 1, y + nHeight - 1);
  }
  const pObj = new SdrTableObj(pDoc, aRect, nColumns, nRows);
  // apply_table_style
  pObj.setTableStyle(pDoc.GetTableDesignFamily().getByName(sTableStyle) ?? pDoc.GetTableDesignFamily().getByName('default'));
  InsertOrReplace(pView, pPage, pPickObj, pObj, PresObjKind.Table, rComment);
  return pObj;
}
