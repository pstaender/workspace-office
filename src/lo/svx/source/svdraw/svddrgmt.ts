// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/svdraw/svddrgmt.cxx reduced
// @upstream svx/source/svdraw/svdotxdr.cxx reduced
// Dragging handles: SdrDragRotate (the marked objects turned about the pivot, in steps of 15 degrees
// when constrained), SdrDragShear (slanted from the side handles) and SdrTextObj::ImpDragCalcRect
// with applySpecialDrag (a turned object resized along its own axes, the opposite handle staying).
// The drag's state is the application's; these say what it makes of the objects and do it as one
// undo action. Reduced: no slanting with a resize (IsOrtho off), and no turned copies.
import { Point, Rectangle } from '../../../tools/source/generic/gen.ts';
import type { SdrEditView, SdrHdlKind } from './svdedtv.ts';
import type { SdrObject } from './svdobj.ts';
import { NbcRotate, NbcShear, TurnPoint } from './svdtrans.ts';
import * as S from '../../../include/svx/strings.ts';

const SNAP_ANGLE = 15;
const Degrees = (p: Point, rRef: Point): number => (Math.atan2(p.Y() - rRef.Y(), p.X() - rRef.X()) * 180) / Math.PI;

/** SdrDragRotate::MoveSdrDrag: the clockwise angle from the drag's start to a point, -180 to 180. */
export function DragRotateAngle(rRef: Point, rStart: Point, rNow: Point, bSnap: boolean): number {
  let n = Degrees(rNow, rRef) - Degrees(rStart, rRef);
  if (bSnap) n = Math.round(n / SNAP_ANGLE) * SNAP_ANGLE;
  return ((((n + 180) % 360) + 360) % 360) - 180;
}

/** SdrDragShear::MoveSdrDrag for a side handle: the slant about the opposite one, at most 89 degrees. */
export function DragShearAngle(eKind: SdrHdlKind, rRef: Point, rStart: Point, rNow: Point, bSnap: boolean): number {
  const bVertical = eKind === 'Left' || eKind === 'Right';
  // the row (or column) of the handle moves along itself
  const n = bVertical ? (rNow.Y() - rStart.Y()) / (rStart.X() - rRef.X() || 1) : (rNow.X() - rStart.X()) / (rStart.Y() - rRef.Y() || 1);
  let a = (-Math.atan(n) * 180) / Math.PI;
  if (bSnap) a = Math.round(a / SNAP_ANGLE) * SNAP_ANGLE;
  return Math.max(-89, Math.min(89, a));
}

/** SdrEditView::RotateMarkedObj */
export function RotateMarkedObj(rView: SdrEditView, rRef: Point, nAngle: number): void {
  if (nAngle) rView.SetAttrToMarked((o) => NbcRotate(o, rRef, nAngle), S.STR_EditRotate);
}

/** SdrEditView::ShearMarkedObj */
export function ShearMarkedObj(rView: SdrEditView, rRef: Point, nAngle: number, bVShear: boolean): void {
  if (nAngle) rView.SetAttrToMarked((o) => NbcShear(o, rRef, nAngle, bVShear), S.STR_EditShear);
}

/** Whether the marked objects may be turned (their position is not protected), or slanted (all are shapes). */
export const IsRotateAllowed = (rView: SdrEditView): boolean => rView.AreObjectsMarked() && rView.GetMarkedObjectList().every((o) => !o.IsMoveProtect() && canRotate(o));
export const IsShearAllowed = (rView: SdrEditView): boolean => IsRotateAllowed(rView) && rView.GetMarkedObjectList().every((o) => !!o.mpShape && !o.IsResizeProtect());
/** SdrObjTransformInfoRec::bRotateFreeAllowed: shapes, texts and graphics turn. */
const canRotate = (o: SdrObject): boolean => !!o.mpShape || !!o.mpGraphic || o.IsTextObj();

/**
 * SdrTextObj::applySpecialDrag: the unturned rectangle a turned object gets when a handle's
 * rectangle of its unturned coordinates becomes aNew: what is not dragged stays where it is shown.
 */
export function TurnedDragRect(pObj: SdrObject, aNew: Rectangle): Rectangle {
  const aOld = pObj.GetLogicRect(), o = aOld.Center(), c = aNew.Center();
  // the new centre, turned about the old one, is the centre the new rectangle turns about
  const q = TurnPoint(c, o, pObj.GetShearAngle(), pObj.GetRotateAngle());
  const nDx = q.X() - c.X(), nDy = q.Y() - c.Y();
  return new Rectangle(aNew.Left() + nDx, aNew.Top() + nDy, aNew.Right() + nDx, aNew.Bottom() + nDy);
}

/** The marked turned object's rectangle set (NbcSetLogicRect), one undo action. */
export function SetMarkedLogicRect(rView: SdrEditView, rRect: Rectangle): void { rView.SetAttrToMarked((o) => o.SetLogicRect(rRect), S.STR_EditResize); }
