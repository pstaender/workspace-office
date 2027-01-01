// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/svdraw/svdmrkv.cxx reduced
// @upstream svx/source/svdraw/svdedtv.cxx reduced
// @upstream svx/source/svdraw/svdedtv1.cxx reduced
// @upstream svx/source/svdraw/svdedtv2.cxx reduced
// @upstream svx/source/svdraw/svdhdl.cxx reduced
// @upstream svx/source/svdraw/svdpagv.cxx reduced
// SdrEditView with the share of SdrMarkView it needs, for an application whose model records undo
// between BegUndo and EndUndo (Impress's SdDrawDocument): the marked objects of the shown page
// (MarkObj, UnmarkAll, MarkAllObj, CheckMarked), the hit test (PickObj), the handles of the marked
// objects (SdrHdlList: the eight around their rectangle, or the two ends of a single line), and the
// edits of the marked objects, each one undo action: DeleteMarked, MoveMarkedObj, SetMarkedObjRect
// (ResizeMarkedObj), the order (PutMarkedToTop, MovMarkedToTop, MovMarkedToBtm, PutMarkedToBtm,
// PutMarkedInFrontOfObj, PutMarkedBehindObj, ReverseOrderOfMarked),
// the mirroring of shapes (MirrorMarkedObjHorizontal and Vertical) and attributes
// (SetAttrToMarked), inserting (InsertObjectAtView, ReplaceObjectAtView), and groups: GroupMarked,
// UnGroupMarked, and entering a group (SdrPageView's current group), whose objects are then the
// ones marked, picked and edited. Reduced: there are no page views, mark
// views per page, glue points, point editing, snapping or drag objects (the rotation, slant and
// the drag of a turned object's handles are in svddrgmt.ts, alignment in svdedtv2.ts);
// the hit test uses the objects' turned rectangles (a line its distance to the line).
import { Point, Rectangle } from '../../../tools/source/generic/gen.ts';
import { SdrObjKind, type SdrObjList, type SdrObject, type SdrPage } from './svdobj.ts';
import { SdrObjGroup } from './svdogrp.ts';
import { ImpMirror, IsRotatable, NbcMirror, TurnedCorners, UnturnPoint } from './svdtrans.ts';
import * as S from '../../../include/svx/strings.ts';

/** What the view needs from the model: undo brackets and change notification (SdrModel). */
export interface SdrEditModel {
  BegUndo(rComment?: string): void;
  EndUndo(): void;
  SetChanged(): void;
}

/** SdrHdlKind: the handles of the marked objects. */
export type SdrHdlKind = 'UpperLeft' | 'Upper' | 'UpperRight' | 'Left' | 'Right' | 'LowerLeft' | 'Lower' | 'LowerRight' | 'Poly0' | 'Poly1';
/** A handle at a point of the page. */
export interface SdrHdl { eKind: SdrHdlKind; aPos: Point }

/** SdrObject::TakeObjNameSingul */
export function TakeObjNameSingul(pObj: SdrObject): string {
  if (pObj.mpGraphic) return S.STR_ObjNameSingulGRAF;
  if (pObj.IsGroupObject()) return S.STR_ObjNameSingulGRUP;
  if (pObj.GetObjIdentifier() === SdrObjKind.Table) return S.STR_ObjNameSingulTable;
  if (pObj.mpChart) return S.STR_ObjNameSingulCHART;
  if (pObj.GetObjIdentifier() === SdrObjKind.Line) return S.STR_ObjNameSingulLINE;
  if (pObj.mpShape) return S.STR_ObjNameSingulCUSTOMSHAPE;
  return S.STR_ObjNameSingulTEXT;
}

/** A point's distance to a segment. */
function DistanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.X() - a.X(), dy = b.Y() - a.Y();
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.X() - a.X()) * dx + (p.Y() - a.Y()) * dy) / l2)) : 0;
  return Math.hypot(p.X() - (a.X() + t * dx), p.Y() - (a.Y() + t * dy));
}

/** The two ends of a line object, its flips telling which diagonal of its rectangle it is. */
export function LinePoints(pObj: SdrObject): [Point, Point] {
  const r = pObj.GetLogicRect(), s = pObj.mpShape;
  const [x1, x2] = s?.m_bFlipH ? [r.Right(), r.Left()] : [r.Left(), r.Right()];
  const [y1, y2] = s?.m_bFlipV ? [r.Bottom(), r.Top()] : [r.Top(), r.Bottom()];
  return [new Point(x1, y1), new Point(x2, y2)];
}

export class SdrEditView {
  protected readonly mrModel: SdrEditModel;
  private readonly mfnPage: () => SdrPage | null;
  private maMarkList: SdrObject[] = [];

  constructor(rModel: SdrEditModel, fnPage: () => SdrPage | null) {
    this.mrModel = rModel;
    this.mfnPage = fnPage;
  }

  /** The shown page (SdrPageView's page). */
  GetPage(): SdrPage | null { return this.mfnPage(); }

  // --- the current group (SdrPageView's EnterGroup, LeaveOneGroup) ---

  /** The entered groups, each by its place in the list around it (undo replaces the objects). */
  private maGroupPath: number[] = [];
  /** The entered groups, the innermost last. */
  GetGroups(): SdrObject[] {
    const out: SdrObject[] = [];
    let pList: SdrObjList | null = this.GetPage();
    for (const n of this.maGroupPath) {
      const p: SdrObject | null = pList?.GetObj(n) ?? null;
      pList = p?.GetSubList() ?? null;
      if (!p || !pList) { this.maGroupPath = this.maGroupPath.slice(0, out.length); break; }
      out.push(p);
    }
    return out;
  }
  GetCurrentGroup(): SdrObject | null { return this.GetGroups().at(-1) ?? null; }
  /** The list whose objects are edited: the entered group's, else the page. */
  GetObjList(): SdrObjList | null { return this.GetCurrentGroup()?.GetSubList() ?? this.GetPage(); }
  IsGroupEntered(): boolean { return !!this.GetCurrentGroup(); }
  /** EnterMarkedGroup: the marked group is entered, its frontmost object marked. */
  EnterMarkedGroup(): boolean {
    const pObj = this.GetMarkedObj(), pList = pObj?.GetSubList();
    if (!pObj || !pList) return false;
    const pFrom = this.GetObjList()!;
    this.maGroupPath = [...this.maGroupPath, pFrom.GetOrdNum(pObj)];
    this.maMarkList = [];
    const pFirst = pList.GetObj(pList.GetObjCount() - 1);
    if (pFirst) this.MarkObj(pFirst);
    return true;
  }
  /** LeaveOneGroup: the group left is marked. */
  LeaveOneGroup(): void {
    const pGroup = this.GetCurrentGroup();
    if (!pGroup) return;
    this.maGroupPath = this.maGroupPath.slice(0, -1);
    this.MarkObj(pGroup);
  }
  LeaveAllGroup(): void { this.maGroupPath = []; }

  IsGroupPossible(): boolean { return this.maMarkList.length >= 2; }
  IsUnGroupPossible(): boolean { return this.maMarkList.some((o) => o.IsGroupObject()); }

  /** GroupMarked: the marked objects as a group, at the place of the frontmost of them. */
  GroupMarked(): void {
    const pCurrentLst = this.GetObjList();
    if (!pCurrentLst || !this.maMarkList.length) return;
    this.SortMarkedObjects();
    this.mrModel.BegUndo(this.ImpGetDescriptionString(S.STR_EditGroup));
    const aObjs = [...this.maMarkList];
    let nInsPos = pCurrentLst.GetOrdNum(aObjs.at(-1)!) + 1;
    for (const o of [...aObjs].reverse()) { pCurrentLst.RemoveObject(pCurrentLst.GetOrdNum(o)); nInsPos--; }
    const pGrp = new SdrObjGroup(aObjs);
    pCurrentLst.InsertObject(pGrp, nInsPos);
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
    this.MarkObj(pGrp);
  }

  /** UnGroupMarked: the objects of the marked groups in their groups' places, marked. */
  UnGroupMarked(): void {
    const pLst = this.GetObjList();
    const aGroups = this.maMarkList.filter((o) => o.IsGroupObject());
    if (!pLst || !aGroups.length) return;
    this.mrModel.BegUndo(this.ImpGetDescriptionString(S.STR_EditUngroup));
    const aNewMark: SdrObject[] = this.maMarkList.filter((o) => !o.IsGroupObject());
    for (const pGrp of [...aGroups].reverse()) {
      const nObj = pLst.GetOrdNum(pGrp);
      pLst.RemoveObject(nObj);
      const aSub = [...pGrp.GetSubList()!];
      pGrp.GetSubList()!.ClearSdrObjList();
      aSub.forEach((o, i) => pLst.InsertObject(o, nObj + i));
      aNewMark.push(...aSub);
    }
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
    this.maMarkList = aNewMark;
    this.SortMarkedObjects();
  }

  /** ReplaceObjectAtView: an object in another's place, marked. */
  ReplaceObjectAtView(pOldObj: SdrObject, pNewObj: SdrObject, rComment: string, fnReplaced?: () => void): void {
    const pLst = this.GetPage();
    const n = pLst?.GetOrdNum(pOldObj) ?? -1;
    if (!pLst || n < 0) return;
    this.LeaveAllGroup();
    this.mrModel.BegUndo(rComment);
    pLst.RemoveObject(n);
    pLst.InsertObject(pNewObj, n);
    fnReplaced?.();
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
    this.MarkObj(pNewObj);
  }

  // --- marking (SdrMarkView) ---

  GetMarkedObjectList(): readonly SdrObject[] { return this.maMarkList; }
  AreObjectsMarked(): boolean { return this.maMarkList.length > 0; }
  /** The single marked object. */
  GetMarkedObj(): SdrObject | null { return this.maMarkList.length === 1 ? this.maMarkList[0]! : null; }
  /** Marks an object (bAdd keeps the others), or unmarks it. */
  MarkObj(pObj: SdrObject, bUnmark = false, bAdd = false): void {
    if (bUnmark) { this.maMarkList = this.maMarkList.filter((o) => o !== pObj); return; }
    if (!bAdd) this.maMarkList = [];
    if (!this.maMarkList.includes(pObj)) this.maMarkList.push(pObj);
    this.SortMarkedObjects();
  }
  UnmarkAll(): void { this.maMarkList = []; }
  IsObjMarked(pObj: SdrObject): boolean { return this.maMarkList.includes(pObj); }
  /** Marks every object of the page that can be marked. */
  MarkAllObj(fnMarkable: (pObj: SdrObject) => boolean = () => true): void { this.maMarkList = [...(this.GetObjList() ?? [])].filter((o) => o.IsVisible() && fnMarkable(o)); }
  /** Marks the objects inside a rectangle (MarkObj with a rectangle: those whose snap rectangle it contains). */
  MarkObjInRect(rRect: Rectangle, bAdd: boolean, fnMarkable: (pObj: SdrObject) => boolean = () => true): void {
    if (!bAdd) this.maMarkList = [];
    for (const o of this.GetObjList() ?? []) {
      const r = o.GetSnapRect();
      if (o.IsVisible() && fnMarkable(o) && r.Left() >= rRect.Left() && r.Top() >= rRect.Top() && r.Right() <= rRect.Right() && r.Bottom() <= rRect.Bottom() && !this.maMarkList.includes(o)) this.maMarkList.push(o);
    }
    this.SortMarkedObjects();
  }
  /** Drops the marks of objects no longer on the page (after undo or a page switch). */
  CheckMarked(): void {
    const pPage = this.GetObjList();
    this.maMarkList = pPage ? this.maMarkList.filter((o) => pPage.GetOrdNum(o) >= 0) : [];
  }
  /** The mark list in the objects' order (SdrMarkList::ForceSort). */
  private SortMarkedObjects(): void {
    const pPage = this.GetObjList();
    if (pPage) this.maMarkList.sort((a, b) => pPage.GetOrdNum(a) - pPage.GetOrdNum(b));
  }
  /** The union of the marked objects' snap rectangles. */
  GetMarkedObjRect(): Rectangle | null {
    let r: Rectangle | null = null;
    for (const o of this.maMarkList) {
      const s = o.GetSnapRect();
      r = r ? new Rectangle(Math.min(r.Left(), s.Left()), Math.min(r.Top(), s.Top()), Math.max(r.Right(), s.Right()), Math.max(r.Bottom(), s.Bottom())) : s;
    }
    return r;
  }
  /** The description of the marked objects for undo comments (ImpGetDescriptionString). */
  protected ImpGetDescriptionString(rStr: string): string {
    const l = this.maMarkList;
    const sName = l.length === 1 ? TakeObjNameSingul(l[0]!) : l.length && l.every((o) => o.mpGraphic) ? S.STR_ObjNamePluralGRAF : l.length && l.every((o) => o.mpShape) ? S.STR_ObjNamePluralCUSTOMSHAPE : S.STR_ObjNamePlural;
    return rStr.replace('%1', sName);
  }

  /**
   * PickObj: the topmost object at a point (1/100 mm); nTol the hit tolerance (the handles' size in
   * the model), which a line is hit within. fnPickable filters the objects (sd's layers).
   */
  PickObj(rPnt: Point, nTol: number, fnPickable: (pObj: SdrObject) => boolean = () => true): SdrObject | null {
    const objs = [...(this.GetObjList() ?? [])];
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i]!;
      if (!o.IsVisible() || !fnPickable(o)) continue;
      if (o.GetObjIdentifier() === SdrObjKind.Line && !o.mpShape?.m_nRotate) {
        const [a, b] = LinePoints(o);
        if (DistanceToSegment(rPnt, a, b) <= nTol) return o;
        continue;
      }
      const bTurned = !!(o.GetRotateAngle() || o.GetShearAngle());
      const r = bTurned ? o.GetLogicRect() : o.GetSnapRect(), p = bTurned ? UnturnPoint(rPnt, o) : rPnt;
      if (p.X() >= r.Left() - nTol && p.X() <= r.Right() + nTol && p.Y() >= r.Top() - nTol && p.Y() <= r.Bottom() + nTol) return o;
    }
    return null;
  }

  /** SdrMarkView::AdjustMarkHdl: the handles of the marked objects (a single line has its two ends). */
  GetHdlList(): SdrHdl[] {
    const pObj = this.GetMarkedObj();
    if (pObj && pObj.GetObjIdentifier() === SdrObjKind.Line && !pObj.mpShape?.m_nRotate) {
      const [a, b] = LinePoints(pObj);
      return [{ eKind: 'Poly0', aPos: a }, { eKind: 'Poly1', aPos: b }];
    }
    if (pObj && (pObj.GetRotateAngle() || pObj.GetShearAngle())) {
      // SdrTextObj::AddToHdlList: a turned object's own corners and the middles between them
      const [ul, ur, ll, lr] = TurnedCorners(pObj.GetLogicRect(), pObj.GetShearAngle(), pObj.GetRotateAngle());
      const mid = (a: Point, b: Point) => new Point(Math.round((a.X() + b.X()) / 2), Math.round((a.Y() + b.Y()) / 2));
      return [
        { eKind: 'UpperLeft', aPos: ul }, { eKind: 'Upper', aPos: mid(ul, ur) }, { eKind: 'UpperRight', aPos: ur },
        { eKind: 'Left', aPos: mid(ul, ll) }, { eKind: 'Right', aPos: mid(ur, lr) },
        { eKind: 'LowerLeft', aPos: ll }, { eKind: 'Lower', aPos: mid(ll, lr) }, { eKind: 'LowerRight', aPos: lr },
      ];
    }
    const r = this.GetMarkedObjRect();
    if (!r) return [];
    const cx = Math.round((r.Left() + r.Right()) / 2), cy = Math.round((r.Top() + r.Bottom()) / 2);
    const h = (eKind: SdrHdlKind, x: number, y: number): SdrHdl => ({ eKind, aPos: new Point(x, y) });
    return [
      h('UpperLeft', r.Left(), r.Top()), h('Upper', cx, r.Top()), h('UpperRight', r.Right(), r.Top()),
      h('Left', r.Left(), cy), h('Right', r.Right(), cy),
      h('LowerLeft', r.Left(), r.Bottom()), h('Lower', cx, r.Bottom()), h('LowerRight', r.Right(), r.Bottom()),
    ];
  }
  /** The handle at a point (within nTol), the last one first. */
  PickHandle(rPnt: Point, nTol: number): SdrHdl | null {
    const l = this.GetHdlList();
    for (let i = l.length - 1; i >= 0; i--) {
      const h = l[i]!;
      if (Math.abs(rPnt.X() - h.aPos.X()) <= nTol && Math.abs(rPnt.Y() - h.aPos.Y()) <= nTol) return h;
    }
    return null;
  }

  /** Whether the marked objects may move or be resized (their protection). */
  IsMoveAllowed(): boolean { return this.maMarkList.length > 0 && this.maMarkList.every((o) => !o.IsMoveProtect()); }
  IsResizeAllowed(): boolean { return this.maMarkList.length > 0 && this.maMarkList.every((o) => !o.IsMoveProtect() && !o.IsResizeProtect()); }

  // --- edits (SdrEditView) ---

  /** InsertObjectAtView: the object onto the page (in front), marked alone. */
  InsertObjectAtView(pObj: SdrObject, rComment = S.STR_ExchangePaste): void {
    const pPage = this.GetObjList();
    if (!pPage) return;
    this.mrModel.BegUndo(rComment);
    pPage.InsertObject(pObj);
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
    this.MarkObj(pObj);
  }

  /** DeleteMarked: the marked objects removed from the page. */
  DeleteMarked(): void {
    const pPage = this.GetObjList();
    if (!pPage || !this.maMarkList.length) return;
    this.mrModel.BegUndo(this.ImpGetDescriptionString(S.STR_EditDelete));
    for (const o of [...this.maMarkList].reverse()) {
      const n = pPage.GetOrdNum(o);
      if (n >= 0) pPage.RemoveObject(n);
    }
    this.maMarkList = [];
    // a group left without objects goes too
    for (let pGrp = this.GetCurrentGroup(); pGrp && !pGrp.GetSubList()!.GetObjCount(); pGrp = this.GetCurrentGroup()) {
      this.maGroupPath = this.maGroupPath.slice(0, -1);
      const pLst = this.GetObjList()!;
      pLst.RemoveObject(pLst.GetOrdNum(pGrp));
    }
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }

  /** MoveMarkedObj: the marked objects moved by a distance (1/100 mm). */
  MoveMarkedObj(nDx: number, nDy: number): void {
    if (!this.maMarkList.length || (!nDx && !nDy)) return;
    this.mrModel.BegUndo(this.ImpGetDescriptionString(S.STR_EditMove));
    for (const o of this.maMarkList) o.NbcMove(nDx, nDy);
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }

  /** SetMarkedObjRect: the marked objects put into a rectangle, each keeping its place in their union. */
  SetMarkedObjRect(rRect: Rectangle): void {
    const aR0 = this.GetMarkedObjRect();
    if (!aR0 || !this.maMarkList.length) return;
    const x0 = aR0.Left(), y0 = aR0.Top(), w0 = aR0.Right() - x0, h0 = aR0.Bottom() - y0;
    const x1 = rRect.Left(), y1 = rRect.Top(), w1 = rRect.Right() - x1, h1 = rRect.Bottom() - y1;
    this.mrModel.BegUndo(this.ImpGetDescriptionString(S.STR_EditResize));
    for (const pO of this.maMarkList) {
      let aR1 = pO.GetSnapRect();
      if (aR1.equals(aR0)) aR1 = rRect.clone();
      else {
        // transform aR1 to aR0 after rRect
        let l = aR1.Left() - x0, r = aR1.Right() - x0, t = aR1.Top() - y0, b = aR1.Bottom() - y0;
        if (w0 !== 0) { l = Math.trunc((l * w1) / w0); r = Math.trunc((r * w1) / w0); } else { l = 0; r = w1; }
        if (h0 !== 0) { t = Math.trunc((t * h1) / h0); b = Math.trunc((b * h1) / h0); } else { t = 0; b = h1; }
        aR1 = new Rectangle(l + x1, t + y1, r + x1, b + y1);
      }
      pO.SetSnapRect(aR1);
    }
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }

  /** A line's end moved (a polygon point's handle dragged): the line from the other end to it. */
  SetMarkedLinePoint(nIndex: 0 | 1, rPnt: Point): void {
    const pObj = this.GetMarkedObj();
    if (!pObj || pObj.GetObjIdentifier() !== SdrObjKind.Line || !pObj.mpShape) return;
    const [a, b] = LinePoints(pObj);
    const [p, q] = nIndex === 0 ? [rPnt, b] : [a, rPnt];
    this.mrModel.BegUndo(this.ImpGetDescriptionString(S.STR_EditResize));
    pObj.SetLogicRect(Rectangle.Normalize(p, q));
    pObj.mpShape = { ...pObj.mpShape, m_bFlipH: q.X() < p.X(), m_bFlipV: q.Y() < p.Y() };
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }

  /** MirrorMarkedObjHorizontal and Vertical: the marked shapes flipped (around their own centres), a group with its objects. */
  MirrorMarkedObj(bHorizontal: boolean): void {
    if (!this.IsMirrorAllowed()) return;
    this.mrModel.BegUndo(this.ImpGetDescriptionString(bHorizontal ? S.STR_EditMirrorHori : S.STR_EditMirrorVert));
    const aAll = this.GetMarkedObjRect()!;
    for (const o of this.maMarkList) {
      // several objects are mirrored around the centre of their union
      if (this.maMarkList.length > 1 || o.GetSubList()) NbcMirror(o, aAll, bHorizontal);
      else ImpMirror(o, bHorizontal);
    }
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }
  IsMirrorAllowed(): boolean { return this.maMarkList.length > 0 && this.maMarkList.every((o) => (o.GetSubList() ? IsRotatable(o) : !!o.mpShape)); }

  /** SetAttrToMarked: a change of the marked objects (fnChange replaces what it changes), one undo action. */
  SetAttrToMarked(fnChange: (pObj: SdrObject) => void, rStr = S.STR_EditSetAttributes): void {
    if (!this.maMarkList.length) return;
    this.mrModel.BegUndo(this.ImpGetDescriptionString(rStr));
    for (const o of this.maMarkList) fnChange(o);
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }

  // --- the order (svdedtv2.cxx) ---

  /** The marked objects' places in the order. */
  private MarkedOrdNums(): number[] {
    const pPage = this.GetObjList();
    return pPage ? this.maMarkList.map((o) => pPage.GetOrdNum(o)).filter((n) => n >= 0).sort((a, b) => a - b) : [];
  }
  /** Whether a marked object can go further to the front, or back. */
  IsToTopPossible(): boolean {
    const n = this.MarkedOrdNums(), nCount = this.GetObjList()?.GetObjCount() ?? 0;
    return n.some((k, i) => k !== nCount - n.length + i);
  }
  IsToBtmPossible(): boolean { return this.MarkedOrdNums().some((k, i) => k !== i); }

  /** PutMarkedToTop: the marked objects to the front, keeping their order. */
  PutMarkedToTop(): void { this.Reorder(S.STR_EditPutToTop, (rest, marked) => [...rest, ...marked]); }
  /** PutMarkedToBtm: to the back. */
  PutMarkedToBtm(): void { this.Reorder(S.STR_EditPutToBtm, (rest, marked) => [...marked, ...rest]); }
  /** MovMarkedToTop: each marked object one step forward (past the next unmarked object). */
  MovMarkedToTop(): void {
    this.Reorder(S.STR_EditMovToTop, (_rest, _marked, all) => {
      const a = [...all];
      for (let i = a.length - 2; i >= 0; i--) if (this.IsObjMarked(a[i]!) && !this.IsObjMarked(a[i + 1]!)) [a[i], a[i + 1]] = [a[i + 1]!, a[i]!];
      return a;
    });
  }
  /** MovMarkedToBtm: each marked object one step back. */
  MovMarkedToBtm(): void {
    this.Reorder(S.STR_EditMovToBtm, (_rest, _marked, all) => {
      const a = [...all];
      for (let i = 1; i < a.length; i++) if (this.IsObjMarked(a[i]!) && !this.IsObjMarked(a[i - 1]!)) [a[i], a[i - 1]] = [a[i - 1]!, a[i]!];
      return a;
    });
  }
  /** PutMarkedInFrontOfObj: the marked objects (but pRefObj) directly in front of an object. */
  PutMarkedInFrontOfObj(pRefObj: SdrObject): void { this.PutMarkedNextTo(S.STR_EditPutToTop, pRefObj, 1); }
  /** PutMarkedBehindObj: directly behind it. */
  PutMarkedBehindObj(pRefObj: SdrObject): void { this.PutMarkedNextTo(S.STR_EditPutToBtm, pRefObj, 0); }
  private PutMarkedNextTo(rStr: string, pRefObj: SdrObject, nAfter: 0 | 1): void {
    this.Reorder(rStr, (_rest, marked, all) => {
      if (!all.includes(pRefObj)) return all; // in another list, so don't change
      const aMoved = marked.filter((o) => o !== pRefObj);
      const a = all.filter((o) => !aMoved.includes(o));
      a.splice(a.indexOf(pRefObj) + nAfter, 0, ...aMoved);
      return a;
    });
  }
  /** ReverseOrderOfMarked: the marked objects change places with each other, the last with the first. */
  ReverseOrderOfMarked(): void {
    this.Reorder(S.STR_EditRevOrder, (_rest, marked, all) => { const a = [...marked]; return all.map((o) => (this.IsObjMarked(o) ? a.pop()! : o)); });
  }
  IsReverseOrderPossible(): boolean { return this.maMarkList.length >= 2; }
  private Reorder(rStr: string, f: (rest: SdrObject[], marked: SdrObject[], all: SdrObject[]) => SdrObject[]): void {
    const pPage = this.GetObjList();
    if (!pPage || !this.maMarkList.length) return;
    const all = [...pPage];
    const aNew = f(all.filter((o) => !this.IsObjMarked(o)), all.filter((o) => this.IsObjMarked(o)), all);
    if (aNew.every((o, i) => o === all[i])) return;
    this.mrModel.BegUndo(this.ImpGetDescriptionString(rStr));
    pPage.SetObjects(aNew);
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }
}
