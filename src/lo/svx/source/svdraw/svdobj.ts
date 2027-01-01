// SPDX-License-Identifier: MPL-2.0
// @upstream include/svx/svdobj.hxx reduced
// @upstream include/svx/svdobjkind.hxx partial
// @upstream svx/source/svdraw/svdobj.cxx reduced
// @upstream svx/source/svdraw/svdoole2.cxx reduced
// @upstream svx/source/svdraw/svdotext.cxx reduced
// @upstream svx/source/svdraw/svdpage.cxx partial
// SdrObject, reduced to what Calc's drawing layer keeps: the kind (a graphic, a custom shape or a
// line), the name, title and description, the logic rectangle (1/100 mm), the layer, visibility
// and the move and resize protection, the user data (Calc's anchor, ScDrawObjData), and the
// content: a graphic's encoded bytes (SdrGrafObj's GraphicObject) or a shape's geometry and
// attributes (SdrObjCustomShape with its item set, as Writer's SdrShape keeps them) with its text
// as plain paragraphs, or an embedded chart (SdrOle2Obj: its persist name and the chart document
// model, kept in the object rather than in an embedded object container). There is no SdrModel, no broadcasting and no item pool: an object is
// changed by replacing its members, and undo keeps clones. Rotation and slant live in the shape's
// attributes; an object without a shape keeps its rotation, its crop and the line, fill and shadow
// around it (SdrRectAttrItems) with its items.
// For Impress's text objects (SdrTextObj, SdrRectObj of kind TitleText, OutlineText or Text) the
// object keeps its OutlinerParaObject, its style sheet by name, the attributes an application sets
// on it as a plain record (SetMergedItemSet's text and paragraph items), whether it is an empty
// presentation object showing its prompt (SetEmptyPresObj), whether a master page shows it
// (SetNotVisibleAsMaster) and its user call (the page that arranges it, SetUserCall).
import type { Theme } from '../../../docmodel/source/theme/Theme.ts';
import { Point, Rectangle } from '../../../tools/source/generic/gen.ts';
import { TurnedCorners } from './svdtrans.ts';
import type { SdrShape } from '../../../sw/inc/frmfmt.ts';
import type { ChartModel } from '../../../chart2/source/model/main/ChartModel.ts';
import type { EditParaItems, OutlinerParaObject } from '../../../editeng/source/outliner/outlobj.ts';
import type { BGradient } from '../../../basegfx/source/tools/gradienttools.ts';

/** SdrObjKind */
export const SdrObjKind = {
  NONE: 0, Group: 1, Line: 2, Rectangle: 3, CircleOrEllipse: 4, Text: 16, TitleText: 20, OutlineText: 21, Graphic: 22, OLE2: 23, Caption: 25,
  Page: 28, CustomShape: 33, Media: 34, Table: 35,
} as const;
export type SdrObjKind = (typeof SdrObjKind)[keyof typeof SdrObjKind];

/** SdrLayerID */
export type SdrLayerID = number;

/** GraphicObject: an image's encoded bytes and their MIME type. */
export interface SdrGraphic { maData: Uint8Array; maMimeType: string }

/** SdrTextVertAdjust (include/svx/sdtaitm.hxx) */
export const SdrTextVertAdjust = { SDRTEXTVERTADJUST_TOP: 0, SDRTEXTVERTADJUST_CENTER: 1, SDRTEXTVERTADJUST_BOTTOM: 2, SDRTEXTVERTADJUST_BLOCK: 3 } as const;
export type SdrTextVertAdjust = (typeof SdrTextVertAdjust)[keyof typeof SdrTextVertAdjust];

/** SvxAdjust (include/editeng/svxenum.hxx) */
export const SvxAdjust = { Left: 0, Right: 1, Block: 2, Center: 3 } as const;
export type SvxAdjust = (typeof SvxAdjust)[keyof typeof SvxAdjust];

/** SdrTextLeftDistItem and so on (SDRATTR_TEXT_LEFTDIST …): the space between a text object's edges and its text, 1/100 mm; the pool's default is 0. */
export interface SdrTextDistItems {
  SDRATTR_TEXT_LEFTDIST?: number;
  SDRATTR_TEXT_RIGHTDIST?: number;
  SDRATTR_TEXT_UPPERDIST?: number;
  SDRATTR_TEXT_LOWERDIST?: number;
}
export const SDR_TEXT_DIST_ITEMS = ['SDRATTR_TEXT_LEFTDIST', 'SDRATTR_TEXT_UPPERDIST', 'SDRATTR_TEXT_RIGHTDIST', 'SDRATTR_TEXT_LOWERDIST'] as const;

/** SdrTextHorzAdjust (include/svx/sdtaitm.hxx) */
export type SdrTextHorzAdjust = 'left' | 'center' | 'right' | 'block';

/** SdrGrafCropItem */
export interface SdrGrafCrop { nLeft: number; nTop: number; nRight: number; nBottom: number }

/**
 * The line, fill and shadow items (XATTR_FILL… and XATTR_LINE…, SDRATTR_SHADOW…) of an object without
 * a shape, a text frame, placeholder or graphic, or of its style: as a rectangle's.
 */
export interface SdrRectAttrItems { XATTR_RECT?: SdrShape }

/**
 * The items an application sets on a text object (SetMergedItemSet), as far as kept: the font
 * height (EE_CHAR_FONTHEIGHT, 1/100 mm), the paragraph adjustment (EE_PARA_JUST), the vertical
 * text anchor (SDRTEXTVERTADJUST), the minimum frame height, the automatic height growth, and the
 * other paragraph items of its text.
 */
export interface SdrTextItems extends EditParaItems, SdrTextDistItems, SdrRectAttrItems {
  /** SdrTextObj's GeoStat::m_nRotationAngle of an object without a shape: degrees, clockwise, about its centre. */
  SDRATTR_ROTATEANGLE?: number;
  /** SdrGrafCropItem: what is cut off (negative: added around) the image in its own size, 1/100 mm. */
  SDRATTR_GRAFCROP?: SdrGrafCrop;
  /** SdrGrafTransparenceItem, percent. */
  SDRATTR_GRAFTRANSPARENCE?: number;
  /** SdrGrafObj's mirroring (GraphicAttr::SetMirrorFlags). */
  SDRATTR_GRAFMIRROR?: { bHori?: boolean; bVert?: boolean };
  /** SdrTextWordWrapItem; on by default. */
  SDRATTR_TEXT_WORDWRAP?: boolean;
  /** SdrTextFitToSizeTypeItem as set on the object: AUTOFIT, or not. */
  SDRATTR_TEXT_FITTOSIZE_AUTOFIT?: boolean;
  /** SdrTextHorzAdjustItem: where a text that does not wrap sits (block by default: over the object's width). */
  SDRATTR_TEXT_HORZADJUST?: SdrTextHorzAdjust;
  EE_CHAR_FONTHEIGHT?: number;
  EE_PARA_JUST?: SvxAdjust;
  SDRATTR_TEXT_VERTADJUST?: SdrTextVertAdjust;
  SDRATTR_TEXT_MINFRAMEHEIGHT?: number;
  SDRATTR_TEXT_AUTOGROWHEIGHT?: boolean;
  /** Font-independent line spacing (SdrTextFixedCellHeightItem): lines are 1.2 times the font height, as PowerPoint's. */
  SDRATTR_TEXT_USEFIXEDCELLHEIGHT?: boolean;
}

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
  /** SdrTextObj's text (Impress's text objects); replaced, never changed. */
  private mpOutlinerParaObject: OutlinerParaObject | null = null;
  /** The style sheet's name (SdrObject::GetStyleSheet), in the model's style sheet pool. */
  private maStyleSheetName: string | null = null;
  /** The items set on the object (SetMergedItemSet). */
  private maItems: SdrTextItems = {};
  /** SdrObject::m_bEmptyPresObj: a presentation object showing its prompt text. */
  private mbEmptyPresObj = false;
  /** SdrObject::m_bNotVisibleAsMaster */
  private mbNotVisibleAsMaster = false;
  /** SdrObject::m_pUserCall: the page arranging the object (SdPage for its layout's placeholders). */
  private mpUserCall: object | null = null;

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
    const nRotate = this.GetRotateAngle(), nShear = this.GetShearAngle();
    if (!nRotate && !nShear) return this.GetLogicRect();
    const pts = TurnedCorners(this.maLogicRect, nShear, nRotate);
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
  /** SdrObject::GetRotateAngle: degrees, clockwise (upstream 1/100 degree, counterclockwise). */
  GetRotateAngle(): number { return (this.mpShape ? this.mpShape.m_nRotate : this.maItems.SDRATTR_ROTATEANGLE) ?? 0; }
  SetRotateAngle(nAngle: number): void {
    if (this.mpShape) this.mpShape = { ...this.mpShape, m_nRotate: nAngle || undefined };
    else if (nAngle !== this.GetRotateAngle()) this.SetMergedItemSet({ SDRATTR_ROTATEANGLE: nAngle || undefined });
  }
  /** SdrObject::GetShearAngle: degrees, positive leaning the top to the right; only shapes slant. */
  GetShearAngle(): number { return this.mpShape?.m_nShear ?? 0; }
  SetShearAngle(nAngle: number): void { if (this.mpShape) this.mpShape = { ...this.mpShape, m_nShear: nAngle || undefined }; }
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

  /** SdrTextObj::GetOutlinerParaObject */
  GetOutlinerParaObject(): OutlinerParaObject | null { return this.mpOutlinerParaObject; }
  /** SdrTextObj::NbcSetOutlinerParaObject */
  SetOutlinerParaObject(p: OutlinerParaObject | null): void { this.mpOutlinerParaObject = p; }
  /** SdrTextObj::HasText */
  HasText(): boolean { return !!this.mpOutlinerParaObject && !this.mpOutlinerParaObject.IsEmpty(); }
  /** Whether the object is a text object (DynCastSdrTextObj). */
  IsTextObj(): boolean {
    return this.meKind === SdrObjKind.Text || this.meKind === SdrObjKind.TitleText || this.meKind === SdrObjKind.OutlineText || this.meKind === SdrObjKind.CustomShape || this.meKind === SdrObjKind.Rectangle || this.meKind === SdrObjKind.CircleOrEllipse;
  }

  GetStyleSheetName(): string | null { return this.maStyleSheetName; }
  SetStyleSheet(sName: string | null): void { this.maStyleSheetName = sName; }

  GetMergedItemSet(): Readonly<SdrTextItems> { return this.maItems; }
  /** Puts the items into the object's set (a new record: sets are shared by clones). */
  SetMergedItemSet(rSet: SdrTextItems): void { this.maItems = { ...this.maItems, ...rSet }; }
  /** Replaces the object's set. */
  SetItemSet(rSet: SdrTextItems): void { this.maItems = { ...rSet }; }

  IsEmptyPresObj(): boolean { return this.mbEmptyPresObj; }
  SetEmptyPresObj(bEpt: boolean): void { this.mbEmptyPresObj = bEpt; }
  IsNotVisibleAsMaster(): boolean { return this.mbNotVisibleAsMaster; }
  SetNotVisibleAsMaster(bFlg: boolean): void { this.mbNotVisibleAsMaster = bFlg; }
  GetUserCall(): object | null { return this.mpUserCall; }
  SetUserCall(pUser: object | null): void { this.mpUserCall = pUser; }

  /** SdrTextObj::AdjustToMaxRect: the object takes the rectangle (no text auto growth here). */
  AdjustToMaxRect(rMaxRect: Rectangle): void { this.SetLogicRect(rMaxRect); }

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
    this.CopyMembersTo(p);
    return p;
  }
  /** What every kind of object copies (SdrObject's copy constructor). */
  protected CopyMembersTo(p: SdrObject): void {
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
    p.mpOutlinerParaObject = this.mpOutlinerParaObject;
    p.maStyleSheetName = this.maStyleSheetName;
    p.maItems = this.maItems;
    p.mbEmptyPresObj = this.mbEmptyPresObj;
    p.mbNotVisibleAsMaster = this.mbNotVisibleAsMaster;
    p.mpUserCall = this.mpUserCall;
  }

  /** The objects of a group object (SdrObjGroup), null for others. */
  GetSubList(): SdrObjList | null { return null; }
  IsGroupObject(): boolean { return this.GetSubList() !== null; }
}

/** css::drawing::FillStyle */
export const FillStyle = { NONE: 'NONE', SOLID: 'SOLID', GRADIENT: 'GRADIENT', HATCH: 'HATCH', BITMAP: 'BITMAP' } as const;
export type FillStyle = (typeof FillStyle)[keyof typeof FillStyle];

/**
 * A page's fill items (XATTR_FILL_FIRST … XATTR_FILL_LAST of SdrPageProperties): the style, the
 * colour, the gradient, and the bitmap with whether it is tiled or stretched over the page.
 */
export interface SdrPageFillItems {
  readonly XATTR_FILLSTYLE?: FillStyle;
  readonly XATTR_FILLCOLOR?: string;
  readonly XATTR_FILLGRADIENT?: BGradient;
  readonly XATTR_FILLBITMAP?: SdrGraphic;
  /** XFillBmpTileItem */
  readonly XATTR_FILLBMP_TILE?: boolean;
  /** XFillBmpStretchItem */
  readonly XATTR_FILLBMP_STRETCH?: boolean;
}

/**
 * SdrPageProperties: a page's own attributes, its background fill. Reduced: the items only (a
 * master page's style sheet, the "background" presentation style, is not connected); an item set
 * is replaced, never changed, so a copy of the page can share it.
 */
export class SdrPageProperties {
  private maItemSet: Readonly<SdrPageFillItems> = {};
  GetItemSet(): Readonly<SdrPageFillItems> { return this.maItemSet; }
  PutItemSet(r: Readonly<SdrPageFillItems>): void { this.maItemSet = { ...this.maItemSet, ...r }; }
  /** ClearItem without a which: all items. */
  ClearItem(): void { this.maItemSet = {}; }
  /** Whether the page has a fill of its own (a fill style other than none). */
  HasFill(): boolean { return !!this.maItemSet.XATTR_FILLSTYLE && this.maItemSet.XATTR_FILLSTYLE !== FillStyle.NONE; }
  /** The theme of a master page (null: none of its own). */
  private mpTheme: Theme | null = null;
  setTheme(pTheme: Theme | null): void { this.mpTheme = pTheme; }
  getTheme(): Theme | null { return this.mpTheme; }
}

/** SdrObjList: the objects of a page or of a group, the first at the back. */
export class SdrObjList {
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

/** SdrPage: the objects of a page (a sheet in Calc) and its own attributes. */
export class SdrPage extends SdrObjList {
  private mpSdrPageProperties = new SdrPageProperties();
  getSdrPageProperties(): SdrPageProperties { return this.mpSdrPageProperties; }
}
