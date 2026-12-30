// SPDX-License-Identifier: MPL-2.0
// @upstream include/svx/svdogrp.hxx reduced
// @upstream svx/source/svdraw/svdogrp.cxx reduced
// SdrObjGroup: an object made of the objects of its list, its rectangle their union. Moving and
// resizing it moves and resizes them; rotating, slanting and mirroring it (NbcRotate …) are in
// svdtrans.ts. Left out: the reference point, glue points, the diagram helper (SmartArt) and the
// group's own rotation and slant (upstream its first object's); an object is resized by scaling its snap
// rectangle around the reference point (NbcResize), as the marked objects are.
import { Point, Rectangle } from '../../../tools/source/generic/gen.ts';
import { SdrObjKind, SdrObjList, SdrObject, type SdrLayerID } from './svdobj.ts';

/** The union of the objects' snap rectangles (SdrObjList::GetAllObjSnapRect), null without objects. */
export function GetAllObjSnapRect(rList: Iterable<SdrObject>): Rectangle | null {
  let r: Rectangle | null = null;
  for (const o of rList) {
    const s = o.GetSnapRect();
    r = r ? new Rectangle(Math.min(r.Left(), s.Left()), Math.min(r.Top(), s.Top()), Math.max(r.Right(), s.Right()), Math.max(r.Bottom(), s.Bottom())) : s;
  }
  return r;
}

/** ResizeRect (svdtrans.cxx): a rectangle scaled around a point. */
export function ResizeRect(rRect: Rectangle, rRef: Point, xFact: number, yFact: number): Rectangle {
  const x = (n: number): number => Math.round(rRef.X() + (n - rRef.X()) * xFact), y = (n: number): number => Math.round(rRef.Y() + (n - rRef.Y()) * yFact);
  return new Rectangle(x(rRect.Left()), y(rRect.Top()), x(rRect.Right()), y(rRect.Bottom()));
}

export class SdrObjGroup extends SdrObject {
  private readonly maSubList = new SdrObjList();

  constructor(rObjects: Iterable<SdrObject> = []) {
    super(SdrObjKind.Group, new Rectangle(0, 0, 0, 0));
    for (const o of rObjects) this.maSubList.InsertObject(o);
  }

  override GetSubList(): SdrObjList { return this.maSubList; }

  override GetLayer(): SdrLayerID {
    let nLay = super.GetLayer();
    let b1st = true;
    for (const pObject of this.maSubList) {
      const nLay1 = pObject.GetLayer();
      if (b1st) { nLay = nLay1; b1st = false; } else if (nLay1 !== nLay) return 0;
    }
    return nLay;
  }
  override SetLayer(nLayer: SdrLayerID): void {
    super.SetLayer(nLayer);
    for (const pObj of this.maSubList) pObj.SetLayer(nLayer);
  }

  override GetSnapRect(): Rectangle { return GetAllObjSnapRect(this.maSubList) ?? super.GetLogicRect(); }
  override GetLogicRect(): Rectangle { return this.GetSnapRect(); }

  /** NbcSetSnapRect */
  override SetSnapRect(rRect: Rectangle): void {
    const aOld = this.GetSnapRect();
    let nMulX = rRect.Right() - rRect.Left();
    let nDivX = aOld.Right() - aOld.Left();
    let nMulY = rRect.Bottom() - rRect.Top();
    let nDivY = aOld.Bottom() - aOld.Top();
    if (nDivX === 0) { nMulX = 1; nDivX = 1; }
    if (nDivY === 0) { nMulY = 1; nDivY = 1; }
    if (nMulX !== nDivX || nMulY !== nDivY) this.NbcResize(aOld.TopLeft(), nMulX / nDivX, nMulY / nDivY);
    if (rRect.Left() !== aOld.Left() || rRect.Top() !== aOld.Top()) this.NbcMove(rRect.Left() - aOld.Left(), rRect.Top() - aOld.Top());
  }
  override SetLogicRect(rRect: Rectangle): void { this.SetSnapRect(rRect); }

  override NbcMove(nDx: number, nDy: number): void {
    if (this.maSubList.GetObjCount()) for (const pObj of this.maSubList) pObj.NbcMove(nDx, nDy);
    else super.NbcMove(nDx, nDy);
  }

  /** NbcResize: every object scaled around rRef. */
  NbcResize(rRef: Point, xFact: number, yFact: number): void {
    if (!this.maSubList.GetObjCount()) { super.SetLogicRect(ResizeRect(super.GetLogicRect(), rRef, xFact, yFact)); return; }
    for (const pObj of this.maSubList) {
      if (pObj instanceof SdrObjGroup) pObj.NbcResize(rRef, xFact, yFact);
      else pObj.SetSnapRect(ResizeRect(pObj.GetSnapRect(), rRef, xFact, yFact));
    }
  }

  /** SdrTextObj's share is the objects': a group has no text of its own. */
  override HasText(): boolean { return false; }

  override CloneSdrObject(): SdrObject {
    const p = new SdrObjGroup([...this.maSubList].map((o) => o.CloneSdrObject()));
    this.CopyMembersTo(p);
    return p;
  }
}

/** SdrObjListIter with SdrIterMode::DeepNoGroups: the objects, those of groups instead of the groups. */
export function* IterNoGroups(rList: Iterable<SdrObject>): Generator<SdrObject> {
  for (const o of rList) {
    const pSub = o.GetSubList();
    if (pSub) yield* IterNoGroups(pSub);
    else yield o;
  }
}
