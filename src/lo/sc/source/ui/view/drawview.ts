// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/drawview.hxx reduced
// @upstream sc/source/ui/view/drawview.cxx reduced
// @upstream sc/source/ui/view/drawvie3.cxx partial
// @upstream svx/source/svdraw/svdedtv.cxx partial
// @upstream svx/source/svdraw/svdedtv2.cxx partial
// ScDrawView: the drawing objects a view shows and edits: the marked objects of the shown sheet
// (SdrMarkView's mark list), inserting (InsertObjectSafe), deleting (DeleteMarked), moving and
// resizing them (SdrEditView's MoveMarkedObj and the drag's SetMarkedObjRect), their order
// (PutMarkedToTop, MovMarkedToTop, …), layer (SetMarkedToLayer) and anchor (SetPageAnchored,
// SetCellAnchored, GetAnchorType, the anchor's update when a cell anchored object moved:
// adjustAnchoredPosition in ScDrawView::Notify), each change one undo action (ScUndoDraw).
// Added: the mapping between the sheet's 1/100 mm and a pane's pixels through the cell the point
// is in (upstream maps with the window's MapMode; here cell boundaries are rounded to pixels per
// cell, so objects stay on the cells they are anchored to), and the hit tests the grid window's
// mouse handling needs (PickObj, the handles of SdrHdlList). Left out: text editing, groups,
// connectors, the grid and snapping, controls and form layers, OLE objects and note captions.
import { Point, Rectangle } from '../../../../tools/source/generic/gen.ts';
import { SdrObjKind, type SdrObject, type SdrPage } from '../../../../svx/source/svdraw/svdobj.ts';
import { ScDrawLayer, ScAnchorType, SC_LAYER_BACK, SC_LAYER_FRONT, SC_LAYER_HIDDEN, SC_LAYER_INTERN, convertMm100ToTwip, convertTwipToMm100 } from '../../core/data/drwlayer.ts';
import { ScUndoDraw } from '../undo/undodraw.ts';
import type { SCTAB } from '../../../inc/address.ts';
import type { ScTabView } from './tabview.ts';
import type { ScSplitPos, ScViewData } from './viewdata.ts';

/** SCSTR_UNDO_PAGE_ANCHOR, SCSTR_UNDO_CELL_ANCHOR, STR_UNDO_SELATTR, and svx's undo comments. */
const SCSTR_UNDO_PAGE_ANCHOR = 'Page Anchor';
const SCSTR_UNDO_CELL_ANCHOR = 'Cell Anchor';
const STR_UNDO_SELATTR = 'Attributes';
const STR_EditDelete = 'Delete';
const STR_EditMove = 'Move';
const STR_EditResize = 'Resize';
const STR_EditPutToTop = 'Bring to Front';
const STR_EditPutToBtm = 'Send to Back';
const STR_EditMovToTop = 'Bring Forward';
const STR_EditMovToBtm = 'Send Backward';
const STR_ExchangePaste = 'Insert object(s)';

/** SdrHdlKind: the handles of a marked object (the eight around it). */
export type SdrHdlKind = 'UpperLeft' | 'Upper' | 'UpperRight' | 'Left' | 'Right' | 'LowerLeft' | 'Lower' | 'LowerRight';
/** A handle in a pane's pixels. */
export interface SdrHdl { eKind: SdrHdlKind; nX: number; nY: number }

/** The handles' half size in pixels. */
export const SDR_HDL_SIZE = 4;

export class ScDrawView {
  private readonly rViewData: ScViewData;
  private maMarkList: SdrObject[] = [];

  constructor(rData: ScViewData) {
    this.rViewData = rData;
  }

  GetDoc() { return this.rViewData.GetDocument(); }
  private GetTab(): SCTAB { return this.rViewData.CurrentTabForData(); }
  GetPage(): SdrPage | null { return this.GetDoc().GetDrawLayer()?.GetPage(this.GetTab()) ?? null; }

  // --- the mark list (SdrMarkView) ---

  GetMarkedObjectList(): readonly SdrObject[] { return this.maMarkList; }
  AreObjectsMarked(): boolean { return this.maMarkList.length > 0; }
  /** The single marked object (GetMarkedObjectByIndex(0) when the mark count is 1). */
  GetMarkedObj(): SdrObject | null { return this.maMarkList.length === 1 ? this.maMarkList[0]! : null; }
  MarkObj(pObj: SdrObject, bUnmark = false, bAdd = false): void {
    if (bUnmark) { this.maMarkList = this.maMarkList.filter((o) => o !== pObj); return; }
    if (!bAdd) this.maMarkList = [];
    if (!this.maMarkList.includes(pObj)) this.maMarkList.push(pObj);
  }
  UnmarkAll(): void { this.maMarkList = []; }
  GetObjectIsMarked(pObject: SdrObject): boolean { return this.maMarkList.includes(pObject); }
  /** CheckMarked: drops marks of objects no longer on the shown sheet's page (after undo, a sheet switch). */
  CheckMarked(): void {
    const pPage = this.GetPage();
    this.maMarkList = pPage ? this.maMarkList.filter((o) => pPage.GetOrdNum(o) >= 0) : [];
  }
  /** Marks all objects of the shown sheet (MarkAllObj). */
  MarkAllObj(): void { this.maMarkList = [...(this.GetPage() ?? [])].filter((o) => o.GetLayer() !== SC_LAYER_INTERN && o.GetLayer() !== SC_LAYER_HIDDEN); }

  /**
   * SelectCurrentViewObject: shows the named object's sheet, scrolls to it and marks it. Given the
   * object too, it wins over another of the same name. An object in a group marks its group
   * (groups cannot be entered here), and a marked object stays marked, where upstream unmarks it.
   */
  SelectCurrentViewObject(rView: ScTabView, rName: string, pObject: SdrObject | null = null): boolean {
    const rDoc = this.GetDoc();
    const pDrawLayer = rDoc.GetDrawLayer();
    if (!pDrawLayer) return false;
    const Contains = (o: SdrObject, fn: (p: SdrObject) => boolean): boolean => fn(o) || [...(o.GetSubList() ?? [])].some((p) => Contains(p, fn));
    const Find = (fn: (p: SdrObject) => boolean): { pFound: SdrObject; nObjectTab: SCTAB } | null => {
      for (let i = 0; i < rDoc.GetTableCount(); i++) for (const o of pDrawLayer.GetPage(i) ?? []) if (Contains(o, fn)) return { pFound: o, nObjectTab: i };
      return null;
    };
    const r = (pObject && Find((p) => p === pObject)) ?? Find((p) => ScDrawLayer.GetVisibleName(p) === rName);
    if (!r || !rDoc.IsVisible(r.nObjectTab)) return false;

    if (r.nObjectTab !== this.GetTab()) rView.SetTabNo(r.nObjectTab); // switch sheet
    rView.ScrollToObject(r.pFound);
    this.MarkObj(r.pFound);
    return true;
  }

  /** The union of the marked objects' snap rectangles. */
  GetMarkedObjRect(): Rectangle | null {
    if (!this.maMarkList.length) return null;
    const rs = this.maMarkList.map((o) => o.GetSnapRect());
    return new Rectangle(Math.min(...rs.map((r) => r.Left())), Math.min(...rs.map((r) => r.Top())), Math.max(...rs.map((r) => r.Right())), Math.max(...rs.map((r) => r.Bottom())));
  }

  // --- undo ---

  /** Runs a change of the drawing objects as one undo action (BegUndo … EndUndo). */
  private Change(rComment: string, fn: () => void): void {
    const rDoc = this.GetDoc();
    const pLayer = rDoc.InitDrawLayer();
    const rDocShell = this.rViewData.GetDocShell();
    const bUndo = rDoc.IsUndoEnabled();
    if (bUndo) pLayer.BeginCalcUndo();
    // the marks survive the snapshot: they are the page's objects, not the snapshot's copies
    fn();
    if (bUndo) {
      const pUndo = pLayer.GetCalcUndo();
      if (pUndo) rDocShell.GetUndoManager().AddUndoAction(new ScUndoDraw(pUndo, rDocShell, rComment));
    }
    rDocShell.SetDrawModified();
  }

  // --- inserting, deleting ---

  /** InsertObjectSafe / InsertObjectAtView: inserts an object on the shown sheet and marks it. */
  InsertObjectSafe(pObj: SdrObject, bMark = true): void {
    this.Change(STR_ExchangePaste, () => {
      this.GetDoc().InitDrawLayer().GetPage(this.GetTab())!.InsertObject(pObj);
    });
    if (bMark) this.MarkObj(pObj);
  }

  /** DeleteMarked: removes the marked objects. */
  DeleteMarked(): void {
    const pPage = this.GetPage();
    if (!pPage || !this.maMarkList.length) return;
    const aMarked = this.maMarkList;
    this.Change(STR_EditDelete, () => {
      for (const p of aMarked) {
        const n = pPage.GetOrdNum(p);
        if (n >= 0) pPage.RemoveObject(n);
      }
    });
    this.UnmarkAll();
  }

  // --- geometry ---

  /** adjustAnchoredPosition: a cell anchored object that moved gets the anchor of its new place. */
  private AdjustAnchoredPosition(pObj: SdrObject): void {
    const pAnchor = ScDrawLayer.GetObjData(pObj);
    if (!pAnchor) return;
    ScDrawLayer.SetCellAnchoredFromPosition(pObj, this.GetDoc(), this.GetTab(), pAnchor.mbResizeWithCell);
  }

  /** MoveMarkedObj: moves the marked objects by (nDx, nDy) in 1/100 mm, not past the sheet's top or left edge. */
  MoveMarkedObj(nDx: number, nDy: number): void {
    const aMarked = this.maMarkList.filter((o) => !o.IsMoveProtect());
    if (!aMarked.length || (!nDx && !nDy)) return;
    const aBound = this.GetMarkedObjRect()!;
    nDx = Math.max(nDx, -aBound.Left());
    nDy = Math.max(nDy, -aBound.Top());
    this.Change(STR_EditMove, () => {
      for (const p of aMarked) {
        p.NbcMove(nDx, nDy);
        this.AdjustAnchoredPosition(p);
      }
    });
  }

  /** SetMarkedObjRect: the single marked object gets a new snap rectangle (the drag of a handle). */
  SetMarkedObjRect(rRect: Rectangle): void {
    const pObj = this.GetMarkedObj();
    if (!pObj || pObj.IsResizeProtect()) return;
    const r = rRect.clone();
    r.Normalize();
    if (r.Left() < 0) r.SetPos(new Point(0, r.Top()));
    if (r.Top() < 0) r.SetPos(new Point(r.Left(), 0));
    this.Change(STR_EditResize, () => {
      pObj.SetSnapRect(r);
      this.AdjustAnchoredPosition(pObj);
    });
  }

  /** Changes the attributes of the marked objects (SetAttributes: fill, line, flip, a graphic's description). */
  SetMarkedAttributes(rComment: string, fn: (pObj: SdrObject) => void): void {
    const aMarked = [...this.maMarkList];
    if (!aMarked.length) return;
    this.Change(rComment || STR_UNDO_SELATTR, () => { for (const p of aMarked) fn(p); });
  }

  // --- order ---

  /** PutMarkedToTop / PutMarkedToBtm (svdedtv2.cxx): the marked objects in front of or behind all others. */
  PutMarkedToTop(): void { this.Reorder(STR_EditPutToTop, (a, marked) => [...a.filter((o) => !marked.has(o)), ...a.filter((o) => marked.has(o))]); }
  PutMarkedToBtm(): void { this.Reorder(STR_EditPutToBtm, (a, marked) => [...a.filter((o) => marked.has(o)), ...a.filter((o) => !marked.has(o))]); }
  /** MovMarkedToTop / MovMarkedToBtm: one place forward or backward. */
  MovMarkedToTop(): void {
    this.Reorder(STR_EditMovToTop, (a, marked) => {
      const r = [...a];
      for (let i = r.length - 2; i >= 0; i--) if (marked.has(r[i]!) && !marked.has(r[i + 1]!)) [r[i], r[i + 1]] = [r[i + 1]!, r[i]!];
      return r;
    });
  }
  MovMarkedToBtm(): void {
    this.Reorder(STR_EditMovToBtm, (a, marked) => {
      const r = [...a];
      for (let i = 1; i < r.length; i++) if (marked.has(r[i]!) && !marked.has(r[i - 1]!)) [r[i], r[i - 1]] = [r[i - 1]!, r[i]!];
      return r;
    });
  }
  /** Whether the marked objects can go forward (IsToTopPossible) or backward (IsToBtmPossible). */
  IsToTopPossible(): boolean { const a = this.GetPage()?.GetObjects() ?? []; return this.maMarkList.some((o) => a.indexOf(o) < a.length - 1); }
  IsToBtmPossible(): boolean { const a = this.GetPage()?.GetObjects() ?? []; return this.maMarkList.some((o) => a.indexOf(o) > 0); }
  private Reorder(rComment: string, fn: (a: readonly SdrObject[], marked: Set<SdrObject>) => SdrObject[]): void {
    const pPage = this.GetPage();
    if (!pPage || !this.maMarkList.length) return;
    const marked = new Set(this.maMarkList);
    this.Change(rComment, () => pPage.SetObjects(fn(pPage.GetObjects(), marked)));
  }

  SetMarkedToLayer(nLayerNo: number): void {
    if (!this.maMarkList.length) return;
    const aMarked = [...this.maMarkList];
    this.Change(STR_UNDO_SELATTR, () => {
      for (const pObj of aMarked) if (pObj.GetLayer() !== SC_LAYER_INTERN) pObj.SetLayer(nLayerNo);
    });
  }
  /** The layer of the marked objects, or null when they differ. */
  GetMarkedLayer(): number | null {
    const a = new Set(this.maMarkList.map((o) => o.GetLayer()));
    return a.size === 1 ? [...a][0]! : null;
  }
  static readonly SC_LAYER_FRONT = SC_LAYER_FRONT;
  static readonly SC_LAYER_BACK = SC_LAYER_BACK;

  // --- anchor (drawvie3.cxx) ---

  SetPageAnchored(): void {
    if (!this.maMarkList.length) return;
    const aMarked = [...this.maMarkList];
    this.Change(SCSTR_UNDO_PAGE_ANCHOR, () => { for (const pObj of aMarked) ScDrawLayer.SetPageAnchored(pObj); });
  }

  SetCellAnchored(bResizeWithCell: boolean): void {
    if (!this.maMarkList.length) return;
    const aMarked = [...this.maMarkList];
    const rDoc = this.GetDoc(), nTab = this.GetTab();
    this.Change(SCSTR_UNDO_CELL_ANCHOR, () => { for (const pObj of aMarked) ScDrawLayer.SetCellAnchoredFromPosition(pObj, rDoc, nTab, bResizeWithCell); });
  }

  GetAnchorType(): ScAnchorType {
    let bPage = false;
    let bCell = false;
    let bCellResize = false;
    for (const pObj of this.maMarkList) {
      const aAnchorType = ScDrawLayer.GetAnchorType(pObj);
      if (aAnchorType === ScAnchorType.SCA_CELL) bCell = true;
      else if (aAnchorType === ScAnchorType.SCA_CELL_RESIZE) bCellResize = true;
      else bPage = true;
    }
    if (bPage && !bCell && !bCellResize) return ScAnchorType.SCA_PAGE;
    if (!bPage && bCell && !bCellResize) return ScAnchorType.SCA_CELL;
    if (!bPage && !bCell && bCellResize) return ScAnchorType.SCA_CELL_RESIZE;
    return ScAnchorType.SCA_DONTKNOW;
  }

  /** SID_FITCELLSIZE (ScDrawShell::ExecDrawFunc): the cell anchored object fills its anchor cell. */
  FitToCellSize(): void {
    const pObj = this.GetMarkedObj();
    const pData = pObj && ScDrawLayer.GetObjData(pObj);
    if (!pObj || !pData) return;
    const aCellRect = ScDrawLayer.GetCellRect(this.GetDoc(), pData.maStart, true);
    this.Change(STR_EditResize, () => {
      pObj.SetSnapRect(aCellRect);
      this.AdjustAnchoredPosition(pObj);
    });
  }

  // --- mapping and hit tests ---

  /** A point of the sheet (1/100 mm) in a pane's pixels: through the cell it lies in. */
  LogicToPixel(nX: number, nY: number, eWhich: ScSplitPos): { x: number; y: number } {
    const rDoc = this.GetDoc(), nTab = this.GetTab(), v = this.rViewData;
    const tx = (nX * 72) / 127, ty = (nY * 72) / 127;
    const nCol = rDoc.GetColForWidth(nTab, Math.max(0, Math.floor(tx)));
    const nRow = rDoc.GetRowForHeight(nTab, Math.max(0, Math.floor(ty)));
    const p = v.GetScrPos(nCol, nRow, eWhich, true);
    return { x: p.X + (tx - rDoc.GetColOffset(nCol, nTab)) * v.GetPPTX(), y: p.Y + (ty - rDoc.GetRowOffset(nRow, nTab)) * v.GetPPTY() };
  }

  /** A pane's pixel in the sheet's 1/100 mm. */
  PixelToLogic(x: number, y: number, eWhich: ScSplitPos): Point {
    const rDoc = this.GetDoc(), nTab = this.GetTab(), v = this.rViewData;
    const { rPosX, rPosY } = v.GetPosFromPixel(x, y, eWhich, false);
    const p = v.GetScrPos(rPosX, rPosY, eWhich, true);
    const tx = rDoc.GetColOffset(rPosX, nTab) + (x - p.X) / v.GetPPTX();
    const ty = rDoc.GetRowOffset(rPosY, nTab) + (y - p.Y) / v.GetPPTY();
    return new Point(convertTwipToMm100(tx), convertTwipToMm100(ty));
  }

  /** A rectangle of the sheet in a pane's pixels. */
  LogicRectToPixel(r: Rectangle, eWhich: ScSplitPos): { x: number; y: number; w: number; h: number } {
    const a = this.LogicToPixel(r.Left(), r.Top(), eWhich), b = this.LogicToPixel(r.Right(), r.Bottom(), eWhich);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }

  /** Whether an object is shown: visible, not hidden, its cell anchor's start cell not in a hidden row or column. */
  IsObjectShown(pObj: SdrObject): boolean {
    if (!pObj.IsVisible() || pObj.GetLayer() === SC_LAYER_HIDDEN) return false;
    const pData = ScDrawLayer.GetObjData(pObj);
    if (!pData) return true;
    const rDoc = this.GetDoc(), nTab = this.GetTab();
    return !rDoc.RowHidden(pData.maStart.Row(), nTab) && !rDoc.ColHidden(pData.maStart.Col(), nTab);
  }

  /** PickObj: the frontmost shown object at a pane's pixel (with a tolerance for lines). */
  PickObj(x: number, y: number, eWhich: ScSplitPos, nTol = 3): SdrObject | null {
    const pPage = this.GetPage();
    if (!pPage) return null;
    const a = [...pPage.GetObjects()];
    // the front layer over the back layer, each from the front
    const order = [...a.filter((o) => o.GetLayer() !== SC_LAYER_BACK).reverse(), ...a.filter((o) => o.GetLayer() === SC_LAYER_BACK).reverse()];
    for (const pObj of order) {
      if (!this.IsObjectShown(pObj)) continue;
      const r = this.LogicRectToPixel(pObj.GetSnapRect(), eWhich);
      if (x >= r.x - nTol && x <= r.x + r.w + nTol && y >= r.y - nTol && y <= r.y + r.h + nTol) return pObj;
    }
    return null;
  }

  /** The handles of the single marked object (SdrHdlList), none for a protected size. */
  GetHdlList(eWhich: ScSplitPos): SdrHdl[] {
    const pObj = this.GetMarkedObj();
    if (!pObj || pObj.IsResizeProtect()) return [];
    const r = this.LogicRectToPixel(pObj.GetSnapRect(), eWhich);
    const x0 = r.x, x1 = r.x + r.w / 2, x2 = r.x + r.w, y0 = r.y, y1 = r.y + r.h / 2, y2 = r.y + r.h;
    // a line has handles only at its ends
    if (pObj.mpShape?.m_sType === 'line') {
      const fh = !!pObj.mpShape.m_bFlipH, fv = !!pObj.mpShape.m_bFlipV;
      return fh === fv ? [{ eKind: 'UpperLeft', nX: x0, nY: y0 }, { eKind: 'LowerRight', nX: x2, nY: y2 }] : [{ eKind: 'UpperRight', nX: x2, nY: y0 }, { eKind: 'LowerLeft', nX: x0, nY: y2 }];
    }
    return [
      { eKind: 'UpperLeft', nX: x0, nY: y0 }, { eKind: 'Upper', nX: x1, nY: y0 }, { eKind: 'UpperRight', nX: x2, nY: y0 },
      { eKind: 'Left', nX: x0, nY: y1 }, { eKind: 'Right', nX: x2, nY: y1 },
      { eKind: 'LowerLeft', nX: x0, nY: y2 }, { eKind: 'Lower', nX: x1, nY: y2 }, { eKind: 'LowerRight', nX: x2, nY: y2 },
    ];
  }

  /** PickHandle: the handle at a pane's pixel. */
  PickHandle(x: number, y: number, eWhich: ScSplitPos): SdrHdl | null {
    return this.GetHdlList(eWhich).find((h) => Math.abs(h.nX - x) <= SDR_HDL_SIZE + 1 && Math.abs(h.nY - y) <= SDR_HDL_SIZE + 1) ?? null;
  }

  /**
   * The snap rectangle after dragging a handle by (nDx, nDy) in 1/100 mm (SdrDragResize): the
   * opposite side stays; a corner keeps a graphic's proportions (or with bOrtho, any object's).
   */
  static DragRect(r: Rectangle, eKind: SdrHdlKind, nDx: number, nDy: number, bKeepRatio: boolean): Rectangle {
    let l = r.Left(), t = r.Top(), rr = r.Right(), b = r.Bottom();
    if (eKind.includes('Left')) l += nDx;
    if (eKind.includes('Right')) rr += nDx;
    if (eKind.startsWith('Upper')) t += nDy;
    if (eKind.startsWith('Lower')) b += nDy;
    const bCorner = eKind.includes('Left') || eKind.includes('Right') ? eKind.startsWith('Upper') || eKind.startsWith('Lower') : false;
    if (bKeepRatio && bCorner && r.GetWidth() > 0 && r.GetHeight() > 0) {
      const f = Math.max(Math.abs(rr - l) / r.GetWidth(), Math.abs(b - t) / r.GetHeight());
      const w = r.GetWidth() * f, h = r.GetHeight() * f;
      if (eKind.includes('Left')) l = rr - w; else rr = l + w;
      if (eKind.startsWith('Upper')) t = b - h; else b = t + h;
    }
    return new Rectangle(Math.round(Math.min(l, rr)), Math.round(Math.min(t, b)), Math.round(Math.max(l, rr)), Math.round(Math.max(t, b)));
  }

  /** ScTabViewShell::GetInsertPos: the cursor cell's top left (1/100 mm). */
  GetInsertPos(): Point {
    const v = this.rViewData, rDoc = this.GetDoc(), nTab = this.GetTab();
    return new Point(convertTwipToMm100(rDoc.GetColOffset(v.GetCurX(), nTab)), convertTwipToMm100(rDoc.GetRowOffset(v.GetCurY(), nTab)));
  }

  /** Whether the marked objects are all graphics (the graphic object bar, the graphic popup). */
  /** Whether only charts are marked (ScDrawView::GetMarkedNoTextObj with OLE objects: ScOleObjectShell). */
  HasMarkedCharts(): boolean { return this.maMarkList.length > 0 && this.maMarkList.every((o) => o.IsChart()); }
  HasMarkedGraphics(): boolean { return this.maMarkList.length > 0 && this.maMarkList.every((o) => o.GetObjIdentifier() === SdrObjKind.Graphic); }

  static readonly convertMm100ToTwip = convertMm100ToTwip;
}
