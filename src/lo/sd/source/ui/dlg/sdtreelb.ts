// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/dlg/sdtreelb.cxx reduced
// @upstream sd/source/ui/inc/sdtreelb.hxx reduced
//
// The Navigator's tree of pages and objects (SdPageObjsTLV): filling it (Fill, AddShapeList) and
// the objects' names in it (GetObjectName). Left out: the tree view itself (src/shell/ui/
// Navigator.tsx), selecting several entries, dragging entries (the order of objects, objects of
// other documents), renaming in place, custom slide shows (PageBelongsToCurrentShow), the
// navigation order of objects, which pages do not have here.
import { SdResId } from '../app/sdmod.ts';
import * as S from '../../../inc/strings.ts';
import type { PageKind } from '../../../inc/pres.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import { SdrObjKind, type SdrObject, type SdrObjList } from '../../../../svx/source/svdraw/svdobj.ts';
import { TakeObjNameSingul } from '../../../../svx/source/svdraw/svdedtv.ts';

/** An entry of an object, with its objects if it is a group. */
export interface SdObjectEntry { aName: string; pObj: SdrObject; /** Its place in its list (GetOrdNum). */ nOrdNum: number; aChildren: SdObjectEntry[] }
/** An entry of a page; bExcluded: hidden in the slide show. */
export interface SdPageEntry { aName: string; nPage: number; bExcluded: boolean; aChildren: SdObjectEntry[] }

/** SdrTextObj::TakeObjNameSingul, in the user interface's language, with the start of the text. */
function TakeTextObjNameSingul(pObj: SdrObject): string {
  const meTextKind = pObj.GetObjIdentifier();
  let aStr = SdResId(meTextKind === SdrObjKind.OutlineText ? S.STR_ObjNameSingulOUTLINETEXT : meTextKind === SdrObjKind.TitleText ? S.STR_ObjNameSingulTITLETEXT : S.STR_ObjNameSingulTEXT);
  const pOutlinerParaObject = pObj.GetOutlinerParaObject();
  if (pOutlinerParaObject && meTextKind !== SdrObjKind.OutlineText) {
    let aStr2 = (pOutlinerParaObject.GetParagraph(0)?.aText ?? '').replace(/^ +/, '');
    if (aStr2) {
      if (aStr2.length > 10) aStr2 = `${aStr2.slice(0, 8)}...`;
      // space between ResStr and content text
      aStr += ` '${aStr2}'`;
    }
  }
  return aStr;
}

const TEXT_KINDS: readonly SdrObjKind[] = [SdrObjKind.Text, SdrObjKind.TitleText, SdrObjKind.OutlineText];

/** The name an entry shows; empty for an object without one, unless all shapes are shown. */
export function GetObjectName(pObject: SdrObject, nOrdNum: number, bShowAllShapes: boolean): string {
  let aRet = pObject.GetName();
  if (!aRet && pObject.GetObjIdentifier() === SdrObjKind.OLE2) aRet = pObject.maPersistName ?? '';
  if (bShowAllShapes && !aRet) {
    let sObjName: string;
    if (pObject.GetObjIdentifier() === SdrObjKind.CustomShape && pObject.mpShape) {
      // taken from SdrObjCustomShape::GetCustomShapeName
      sObjName = `${SdResId(S.STR_NAVIGATOR_CUSTOMSHAPE)}: ${pObject.mpShape.m_sType}`;
    } else if (TEXT_KINDS.includes(pObject.GetObjIdentifier()) && !pObject.mpGraphic && !pObject.mpChart && !pObject.mpShape) sObjName = TakeTextObjNameSingul(pObject);
    else sObjName = SdResId(TakeObjNameSingul(pObject));
    aRet = `${SdResId(S.STR_NAVIGATOR_SHAPE_BASE_NAME).replace('%1', String(nOrdNum + 1))} (${sObjName})`;
  }
  return aRet;
}

function AddShapeList(rList: SdrObjList, bShowAllShapes: boolean, bOrderFrontToBack: boolean): SdObjectEntry[] {
  const aEntries: SdObjectEntry[] = [];
  let nOrdNum = -1;
  for (const pObj of rList) {
    ++nOrdNum;
    // Get the shape name.
    const aName = GetObjectName(pObj, nOrdNum, bShowAllShapes);
    if (!aName) continue;
    const pSubList = pObj.GetSubList();
    aEntries.push({ aName, pObj, nOrdNum, aChildren: pSubList ? AddShapeList(pSubList, bShowAllShapes, bOrderFrontToBack) : [] });
  }
  return bOrderFrontToBack ? aEntries.reverse() : aEntries;
}

/** Fill: the pages of a kind (the slides, or their notes pages) including objects. */
export function Fill(pDoc: SdDrawDocument, ePageKind: PageKind, bShowAllShapes: boolean, bOrderFrontToBack: boolean): SdPageEntry[] {
  return Array.from({ length: pDoc.GetSdPageCount(ePageKind) }, (_, nPage) => {
    const pPage = pDoc.GetSdPage(nPage, ePageKind)!;
    return { aName: pPage.GetName(), nPage, bExcluded: pPage.IsExcluded(), aChildren: AddShapeList(pPage, bShowAllShapes, bOrderFrontToBack) };
  });
}
