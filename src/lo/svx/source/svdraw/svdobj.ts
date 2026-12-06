// SPDX-License-Identifier: MPL-2.0
// @upstream include/svx/svdobj.hxx reduced
// @upstream include/svx/svdobjkind.hxx partial
// @upstream svx/source/svdraw/svdobj.cxx reduced
// @upstream svx/source/svdraw/svdoole2.cxx reduced
// SdrObject, reduced to what Calc's drawing layer keeps: the kind (a graphic, a custom shape or a
// line), the name, title and description, the logic rectangle (1/100 mm), the layer, visibility
// and the move and resize protection, the user data (Calc's anchor, ScDrawObjData), and the
// content: a graphic's encoded bytes (SdrGrafObj's GraphicObject) or a shape's geometry and
// attributes (SdrObjCustomShape with its item set, as Writer's SdrShape keeps them) with its text
// as plain paragraphs, or an embedded chart (SdrOle2Obj: its persist name and the chart document
// model, kept in the object rather than in an embedded object container). There is no SdrModel, no broadcasting and no item pool: an object is
// changed by replacing its members, and undo keeps clones. Rotation lives in the shape's
// attributes; a graphic is not rotated, so its snap rectangle is its logic rectangle.
import { Point, Rectangle } from '../../../tools/source/generic/gen.ts';
import type { SdrShape } from '../../../sw/inc/frmfmt.ts';
import type { ChartModel } from '../../../chart2/source/model/main/ChartModel.ts';

/** SdrObjKind */
export const SdrObjKind = {
  NONE: 0, Group: 1, Line: 2, Rectangle: 3, CircleOrEllipse: 4, Text: 16, Graphic: 22, OLE2: 23, Caption: 25, CustomShape: 33,
} as const;
export type SdrObjKind = (typeof SdrObjKind)[keyof typeof SdrObjKind];

/** SdrLayerID */
export type SdrLayerID = number;

/** GraphicObject: an image's encoded bytes and their MIME type. */
export interface SdrGraphic { maData: Uint8Array; maMimeType: string }

/** SdrObjUserData: data an application attaches to an object, told apart by its id. */
export interface SdrObjUserData { readonly mnId: number; Clone(): SdrObjUserData }

export class SdrObject {
  meKind: SdrObjKind;
  private maName = '';
  private maTitle = '';
  private maDescription = '';
  /** The unrotated rectangle (1/100 mm). */
  private maLogicRect: Rectangle;
  private mnLayer: SdrLayerID = 0;
  private mbVisible = true;
  private mbMoveProtect = false;
  private mbResizeProtect = false;
  private maUserData: SdrObjUserData[] = [];
  /** SdrGrafObj's graphic. */
  mpGraphic: SdrGraphic | null = null;
  /** SdrObjCustomShape's geometry and attributes (also a line's: type "line"). */
  mpShape: SdrShape | null = null;
  /** SdrTextObj's text, its paragraphs separated by '\n'. */
  maText = '';
  /** SdrOle2Obj's chart (the embedded object's model); replaced, never changed, by edits. */
  mpChart: ChartModel | null = null;
  /** SdrOle2Obj's persist name (the object's stream in the package, "Object 1"). */
  maPersistName = '';

  constructor(eKind: SdrObjKind, rRect: Rectangle) {
    this.meKind = eKind;
    this.maLogicRect = rRect.clone();
  }

  GetObjIdentifier(): SdrObjKind { return this.meKind; }

  GetName(): string { return this.maName; }
  SetName(rStr: string): void { this.maName = rStr; }
  GetTitle(): string { return this.maTitle; }
  SetTitle(rStr: string): void { this.maTitle = rStr; }
  GetDescription(): string { return this.maDescription; }
  SetDescription(rStr: string): void { this.maDescription = rStr; }

  GetLayer(): SdrLayerID { return this.mnLayer; }
  SetLayer(nLayer: SdrLayerID): void { this.mnLayer = nLayer; }
  IsVisible(): boolean { return this.mbVisible; }
  SetVisible(bVisible: boolean): void { this.mbVisible = bVisible; }
  IsMoveProtect(): boolean { return this.mbMoveProtect; }
  SetMoveProtect(b: boolean): void { this.mbMoveProtect = b; }
  IsResizeProtect(): boolean { return this.mbResizeProtect; }
  SetResizeProtect(b: boolean): void { this.mbResizeProtect = b; }

  GetLogicRect(): Rectangle { return this.maLogicRect.clone(); }
  /** The bounding rectangle of the object as shown: a rotated shape's turned corners. */
  GetSnapRect(): Rectangle {
    const nRotate = this.mpShape?.m_nRotate ?? 0;
    if (!nRotate) return this.GetLogicRect();
    const r = this.maLogicRect, c = r.Center();
    const a = (nRotate * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
    const pts = [r.TopLeft(), r.TopRight(), r.BottomLeft(), r.BottomRight()].map((p) => {
      const dx = p.X() - c.X(), dy = p.Y() - c.Y();
      return new Point(Math.round(c.X() + dx * cos - dy * sin), Math.round(c.Y() + dx * sin + dy * cos));
    });
    return new Rectangle(Math.min(...pts.map((p) => p.X())), Math.min(...pts.map((p) => p.Y())), Math.max(...pts.map((p) => p.X())), Math.max(...pts.map((p) => p.Y())));
  }
  SetLogicRect(rRect: Rectangle): void { this.maLogicRect = rRect.clone(); }
  /** Moves the snap rectangle to rRect (the logic rectangle keeps its size when rotated). */
  SetSnapRect(rRect: Rectangle): void {
    const aSnap = this.GetSnapRect();
    if (aSnap.equals(this.maLogicRect)) { this.maLogicRect = rRect.clone(); return; }
    // a rotated shape: scale the logic rectangle as the snap rectangle changes, around its centre
    const fX = aSnap.GetWidth() ? rRect.GetWidth() / aSnap.GetWidth() : 1, fY = aSnap.GetHeight() ? rRect.GetHeight() / aSnap.GetHeight() : 1;
    const w = Math.round(this.maLogicRect.GetWidth() * fX), h = Math.round(this.maLogicRect.GetHeight() * fY);
    const c = rRect.Center();
    this.maLogicRect = new Rectangle(c.X() - Math.trunc(w / 2), c.Y() - Math.trunc(h / 2), c.X() - Math.trunc(w / 2) + w - 1, c.Y() - Math.trunc(h / 2) + h - 1);
  }
  GetRelativePos(): Point { return this.GetSnapRect().TopLeft(); }
  /** Moves the object so that its snap rectangle starts at rPnt. */
  SetRelativePos(rPnt: Point): void {
    const p = this.GetRelativePos();
    this.NbcMove(rPnt.X() - p.X(), rPnt.Y() - p.Y());
  }
  NbcMove(nDx: number, nDy: number): void {
    const r = this.maLogicRect;
    this.maLogicRect = new Rectangle(r.mnLeft + nDx, r.mnTop + nDy, r.IsWidthEmpty() ? r.mnRight : r.mnRight + nDx, r.IsHeightEmpty() ? r.mnBottom : r.mnBottom + nDy);
  }

  /** Whether resizing keeps the proportions (a graphic's, as SdrGrafObj::shouldKeepAspectRatio). */
  shouldKeepAspectRatio(): boolean { return this.meKind === SdrObjKind.Graphic; }
  /** SdrOle2Obj::IsChart */
  IsChart(): boolean { return this.meKind === SdrObjKind.OLE2 && !!this.mpChart; }

  GetUserDataCount(): number { return this.maUserData.length; }
  GetUserData(nNum: number): SdrObjUserData | null { return this.maUserData[nNum] ?? null; }
  AppendUserData(pData: SdrObjUserData): void { this.maUserData.push(pData); }
  DeleteUserData(nNum: number): void { this.maUserData.splice(nNum, 1); }

  /** A copy: the user data is cloned, the graphic's bytes and the shape's attributes are shared (they are replaced, not changed). */
  CloneSdrObject(): SdrObject {
    const p = new SdrObject(this.meKind, this.maLogicRect);
    p.maName = this.maName;
    p.maTitle = this.maTitle;
    p.maDescription = this.maDescription;
    p.mnLayer = this.mnLayer;
    p.mbVisible = this.mbVisible;
    p.mbMoveProtect = this.mbMoveProtect;
    p.mbResizeProtect = this.mbResizeProtect;
    p.maUserData = this.maUserData.map((u) => u.Clone());
    p.mpGraphic = this.mpGraphic;
    p.mpShape = this.mpShape;
    p.maText = this.maText;
    p.mpChart = this.mpChart;
    p.maPersistName = this.maPersistName;
    return p;
  }
}

/** SdrPage: the objects of a page (a sheet in Calc), the first at the back. */
export class SdrPage {
  private maList: SdrObject[] = [];
  GetObjCount(): number { return this.maList.length; }
  GetObj(nNum: number): SdrObject | null { return this.maList[nNum] ?? null; }
  [Symbol.iterator](): Iterator<SdrObject> { return this.maList[Symbol.iterator](); }
  InsertObject(pObj: SdrObject, nPos = 0xffffffff): void {
    if (nPos >= this.maList.length) this.maList.push(pObj);
    else this.maList.splice(nPos, 0, pObj);
  }
  RemoveObject(nNum: number): SdrObject | null { return this.maList.splice(nNum, 1)[0] ?? null; }
  GetOrdNum(pObj: SdrObject): number { return this.maList.indexOf(pObj); }
  /** Moves an object to another place in the order (SetObjectOrdNum). */
  SetObjectOrdNum(nOldObjNum: number, nNewObjNum: number): void {
    const [p] = this.maList.splice(nOldObjNum, 1);
    if (p) this.maList.splice(Math.min(nNewObjNum, this.maList.length), 0, p);
  }
  /** The objects (the undo's snapshot). */
  GetObjects(): readonly SdrObject[] { return this.maList; }
  SetObjects(a: readonly SdrObject[]): void { this.maList = [...a]; }
  ClearSdrObjList(): void { this.maList = []; }
}
