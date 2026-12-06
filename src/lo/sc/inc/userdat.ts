// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/userdat.hxx reduced
// @upstream sc/source/core/data/userdat.cxx reduced
// ScDrawObjData: the cell anchor of a drawing object (its start and end cells with the offsets of
// the object's corners in them, in 1/100 mm) and whether it resizes with the cell. Only drawing
// objects use it: notes have no caption objects, and the detective and validation circles are not
// ported. ScMacroInfo is left out.
import { ScAddress } from './address.ts';
import { Point, Rectangle } from '../../tools/source/generic/gen.ts';
import type { SdrObjUserData } from '../../svx/source/svdraw/svdobj.ts';

// Object IDs for UserData
export const SC_UD_OBJDATA = 1;
// SVX_IMAPINFO_ID = 2
export const SC_UD_MACRODATA = 3;

export class ScDrawObjData implements SdrObjUserData {
  readonly mnId = SC_UD_OBJDATA;
  static readonly CellNote = 0;
  static readonly ValidationCircle = 1;
  static readonly DetectiveArrow = 2;
  static readonly DrawingObject = 3;

  maStart = ScAddress.Invalid();
  maEnd = ScAddress.Invalid();
  maStartOffset = new Point();
  maEndOffset = new Point();
  meType: number = ScDrawObjData.DrawingObject;
  mbResizeWithCell = false;
  mbWasInHiddenRow = false;

  /** Stores the last cell rect this shape was anchored to. Needed when the cell is resized to resize the image accordingly. */
  private maLastCellRect = new Rectangle();
  /** Stores the rect of the shape to which this ScDrawObjData belongs. */
  private maShapeRect = new Rectangle();

  getShapeRect(): Rectangle { return this.maShapeRect; }
  getLastCellRect(): Rectangle { return this.maLastCellRect; }
  /** rLastCellRect: ScDrawLayer::GetCellRect of maStart (passed in, as the document is not at hand here). */
  setShapeRect(fnCellRect: ((rPos: ScAddress) => Rectangle) | null, rNewRect: Rectangle, bIsVisible = true): void {
    // bIsVisible should be false when the object is hidden obviously. We don't want to store the old cell rect in that
    // case because it will have height=0
    if (this.maStart.IsValid() && this.mbResizeWithCell && bIsVisible && fnCellRect) this.maLastCellRect = fnCellRect(this.maStart);
    this.maShapeRect = rNewRect.clone();
    this.mbWasInHiddenRow = !bIsVisible;
  }

  Clone(): ScDrawObjData {
    const p = new ScDrawObjData();
    p.maStart = this.maStart.clone();
    p.maEnd = this.maEnd.clone();
    p.maStartOffset = this.maStartOffset.clone();
    p.maEndOffset = this.maEndOffset.clone();
    p.meType = this.meType;
    p.mbResizeWithCell = this.mbResizeWithCell;
    p.mbWasInHiddenRow = this.mbWasInHiddenRow;
    p.maLastCellRect = this.maLastCellRect.clone();
    p.maShapeRect = this.maShapeRect.clone();
    return p;
  }
}
