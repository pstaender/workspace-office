// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/svdraw/svdedtv2.cxx partial
// SdrEditView::AlignMarkedObjects and DistributeMarkedObjects, as functions of the view.
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import type { SdrEditView } from './svdedtv.ts';
import type { SdrObject } from './svdobj.ts';
import * as S from '../../../include/svx/strings.ts';

export type SdrHorAlign = 'None' | 'Left' | 'Right' | 'Center';
export type SdrVertAlign = 'None' | 'Top' | 'Bottom' | 'Center';

/** SdrEditView::AlignMarkedObjects: to each other, a single object to the page (inside its borders); rPageArea is that area. */
export function AlignMarkedObjects(rView: SdrEditView, eHor: SdrHorAlign, eVert: SdrVertAlign, rPageArea: Rectangle): void {
  const l = rView.GetMarkedObjectList();
  if ((eHor === 'None' && eVert === 'None') || !l.length) return;
  const aStr = eVert === 'Top' ? S.STR_EditAlignVTop : eVert === 'Bottom' ? S.STR_EditAlignVBottom : eVert === 'Center' ? S.STR_EditAlignVCenter
    : eHor === 'Left' ? S.STR_EditAlignHLeft : eHor === 'Right' ? S.STR_EditAlignHRight : S.STR_EditAlignHCenter;
  const Union = (a: readonly SdrObject[]) => { const r = a.map((o) => o.GetSnapRect()); return new Rectangle(Math.min(...r.map((x) => x.Left())), Math.min(...r.map((x) => x.Top())), Math.max(...r.map((x) => x.Right())), Math.max(...r.map((x) => x.Bottom()))); };
  // objects that stay where they are say where the others go
  const aFixed = l.filter((o) => o.IsMoveProtect());
  const aBound = aFixed.length ? Union(aFixed) : l.length === 1 ? rPageArea : Union(l);
  const aCenter = aBound.Center();
  rView.SetAttrToMarked((pObj) => {
    if (pObj.IsMoveProtect()) return;
    let nXMov = 0, nYMov = 0;
    const aObjRect = pObj.GetSnapRect();
    switch (eVert) {
      case 'Top': nYMov = aBound.Top() - aObjRect.Top(); break;
      case 'Bottom': nYMov = aBound.Bottom() - aObjRect.Bottom(); break;
      case 'Center': nYMov = aCenter.Y() - aObjRect.Center().Y(); break;
    }
    switch (eHor) {
      case 'Left': nXMov = aBound.Left() - aObjRect.Left(); break;
      case 'Right': nXMov = aBound.Right() - aObjRect.Right(); break;
      case 'Center': nXMov = aCenter.X() - aObjRect.Center().X(); break;
    }
    if (nXMov !== 0 || nYMov !== 0) pObj.NbcMove(nXMov, nYMov);
  }, aStr);
}

/** SvxDistributeHorizontal and SvxDistributeVertical: the edges (or centres) or the gaps get equal distances. */
export type SvxDistribute = 'Left' | 'Center' | 'Distance' | 'Right' | 'Top' | 'VCenter' | 'VDistance' | 'Bottom';

/** SdrEditView::DistributeMarkedObjects: the outer objects stay, those between them move. */
export function DistributeMarkedObjects(rView: SdrEditView, e: SvxDistribute): void {
  const l = rView.GetMarkedObjectList();
  if (l.length <= 2) return;
  const bHor = e === 'Left' || e === 'Center' || e === 'Distance' || e === 'Right';
  // build sorted entry list
  const aEntryList = l.map((mpObj) => {
    const r = mpObj.GetSnapRect();
    const a = bHor ? r.Left() : r.Top(), b = bHor ? r.Right() : r.Bottom();
    const bDistance = e === 'Distance' || e === 'VDistance';
    return { mpObj, mnPos: e === 'Left' || e === 'Top' ? a : e === 'Right' || e === 'Bottom' ? b : Math.trunc((a + b) / 2), mnLength: bDistance ? b - a + 2 : 0, a, b };
  }).sort((x, y) => x.mnPos - y.mnPos);
  const n = aEntryList.length - 1;
  const aDelta = new Map<SdrObject, number>();
  if (e === 'Distance' || e === 'VDistance') {
    // calculate room in-between
    const nWidth = Math.max(...aEntryList.map((x) => x.b)) - Math.min(...aEntryList.map((x) => x.a)) + 2;
    const fStepWidth = (nWidth - aEntryList.reduce((s, x) => s + x.mnLength, 0)) / n;
    let fStepStart = aEntryList[0]!.mnPos + fStepWidth + Math.trunc((aEntryList[0]!.mnLength + aEntryList[1]!.mnLength) / 2);
    // move entries 1..n-1
    for (let i = 1; i < n; i++) {
      const rCurr = aEntryList[i]!, rNext = aEntryList[i + 1]!;
      aDelta.set(rCurr.mpObj, Math.trunc(fStepStart + 0.5) - rCurr.mnPos);
      fStepStart += fStepWidth + Math.trunc((rCurr.mnLength + rNext.mnLength) / 2);
    }
  } else {
    // calculate distances
    const fStepWidth = (aEntryList[n]!.mnPos - aEntryList[0]!.mnPos) / n;
    for (let i = 1; i < n; i++) aDelta.set(aEntryList[i]!.mpObj, Math.trunc(aEntryList[0]!.mnPos + fStepWidth * i + 0.5) - aEntryList[i]!.mnPos);
  }
  rView.SetAttrToMarked((o) => { const d = aDelta.get(o); if (d) o.NbcMove(bHor ? d : 0, bHor ? 0 : d); }, S.STR_DistributeMarkedObjects);
}
