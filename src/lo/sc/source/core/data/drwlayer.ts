// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/drwlayer.hxx reduced
// @upstream sc/source/core/data/drwlayer.cxx reduced
// ScDrawLayer: the drawing objects of a spreadsheet, one page per sheet (images and shapes, see
// SdrObject), with their anchors: a page anchored object keeps its rectangle (1/100 mm from the
// sheet's top left), a cell anchored one (ScDrawObjData) moves with its start cell and, when it
// resizes with the cell, ends at its end cell (RecalcPos with ResizeLastRectFromAnchor). Inserting
// and deleting rows and columns moves the anchors (MoveArea, MoveCells); RecalcPos runs for every
// cell anchored object of a sheet whenever the sheet's geometry may have changed (SetPageSize, here
// called before painting, hit testing and saving rather than from every place that changes a
// width or height). Reduced: only the snap rectangle's anchor is kept (upstream also keeps the
// unrotated logic rectangle's, which ODF stores: here it is computed from the logic rectangle when
// saving); objects in a hidden start row or column are not shown rather than set invisible; note
// captions, the detective's arrows and validation circles, OLE objects other than charts, groups, the
// item pool, styles and the link manager are not ported; right-to-left sheets are not mirrored.
// Undo snapshots the pages (BeginCalcUndo and GetCalcUndo) instead of collecting SdrUndo actions.
import { ScAddress, ScRange, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { ScDrawObjData, SC_UD_OBJDATA } from '../../../inc/userdat.ts';
import { Point, Rectangle } from '../../../../tools/source/generic/gen.ts';
import { SdrObjKind, SdrPage, type SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import type { ScDocument } from './document.ts';

/** ScAnchorType: the anchor of a drawing object. */
export const ScAnchorType = {
  SCA_CELL: 0, // anchor to cell, move with cell
  SCA_CELL_RESIZE: 1, // anchor to cell, move and resize with cell
  SCA_PAGE: 2, // anchor to page, independent of any cells
  SCA_DONTKNOW: 3, // for multi selection
} as const;
export type ScAnchorType = (typeof ScAnchorType)[keyof typeof ScAnchorType];

/** The layers of the drawing objects (global.hxx). */
export const SC_LAYER_FRONT = 0;
export const SC_LAYER_BACK = 1;
export const SC_LAYER_INTERN = 2;
export const SC_LAYER_CONTROLS = 3;
export const SC_LAYER_HIDDEN = 4;

/** STR_GRAPHICNAME */
const STR_GRAPHICNAME = 'Image';
/** STR_CHARTNAME, the name of an inserted chart (ScDrawLayer::GetNewGraphicName's base for charts) */
const STR_CHARTNAME = 'Chart';

/** o3tl::convert(twip, mm100) */
export function convertTwipToMm100(n: number): number { return Math.round((n * 127) / 72); }
/** o3tl::convert(mm100, twip) */
export function convertMm100ToTwip(n: number): number { return Math.round((n * 72) / 127); }

/** The pages of all sheets, before and after an action (the undo of the drawing layer's changes). */
export class ScDrawUndoSnapshot {
  private readonly maBefore: SdrObject[][];
  private readonly maAfter: SdrObject[][];
  constructor(maBefore: SdrObject[][], maAfter: SdrObject[][]) {
    this.maBefore = maBefore;
    this.maAfter = maAfter;
  }
  Undo(rLayer: ScDrawLayer): void { rLayer.RestorePages(this.maBefore); }
  Redo(rLayer: ScDrawLayer): void { rLayer.RestorePages(this.maAfter); }
}

function lcl_AreRectanglesApproxEqual(rRectA: Rectangle, rRectB: Rectangle): boolean {
  // Twips <-> Hmm conversions introduce +-1 differences although there are no real changes in the object.
  // Therefore test with == is not appropriate in some cases.
  if (Math.abs(rRectA.Left() - rRectB.Left()) > 1) return false;
  if (Math.abs(rRectA.Top() - rRectB.Top()) > 1) return false;
  if (Math.abs(rRectA.Right() - rRectB.Right()) > 1) return false;
  if (Math.abs(rRectA.Bottom() - rRectB.Bottom()) > 1) return false;
  return true;
}

function lcl_calcAvailableDiff(rDoc: ScDocument, nCol: SCCOL, nRow: SCROW, nTab: SCTAB, aWantedDiff: Point): Point {
  const aAvailableDiff = aWantedDiff.clone();
  const nHeight = convertTwipToMm100(rDoc.GetRowHeight(nRow, nTab));
  const nWidth = convertTwipToMm100(rDoc.GetColWidth(nCol, nTab));
  if (aAvailableDiff.Y() > nHeight) aAvailableDiff.setY(nHeight);
  if (aAvailableDiff.X() > nWidth) aAvailableDiff.setX(nWidth);
  return aAvailableDiff;
}

function IsInBlock(rPos: ScAddress, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW): boolean {
  return rPos.Col() >= nCol1 && rPos.Col() <= nCol2 && rPos.Row() >= nRow1 && rPos.Row() <= nRow2;
}

export class ScDrawLayer {
  private readonly pDoc: ScDocument;
  private maPages: SdrPage[] = [];
  private bRecording = false;
  private bAdjustEnabled = true;
  /** The pages when the recording began (BeginCalcUndo). */
  private pUndoBefore: SdrObject[][] | null = null;

  constructor(pDocument: ScDocument) {
    this.pDoc = pDocument;
  }

  GetDocument(): ScDocument { return this.pDoc; }

  HasObjects(): boolean { return this.maPages.some((p) => p.GetObjCount() > 0); }
  GetPageCount(): number { return this.maPages.length; }
  GetPage(nTab: SCTAB): SdrPage | null { return this.maPages[nTab] ?? null; }

  EnableAdjust(bSet = true): void { this.bAdjustEnabled = bSet; }

  /** Begins recording the changes for undo: a snapshot of all pages. */
  BeginCalcUndo(): void {
    this.pUndoBefore = this.SnapshotPages();
    this.bRecording = true;
  }
  IsRecording(): boolean { return this.bRecording; }
  /** Ends the recording: the changes since BeginCalcUndo (null when nothing changed). */
  GetCalcUndo(): ScDrawUndoSnapshot | null {
    const pBefore = this.pUndoBefore;
    this.pUndoBefore = null;
    this.bRecording = false;
    if (!pBefore) return null;
    const pAfter = this.SnapshotPages();
    const bSame = pBefore.length === pAfter.length && pBefore.every((a, i) => a.length === pAfter[i]!.length && a.every((o, k) => SameObject(o, pAfter[i]![k]!)));
    return bSame ? null : new ScDrawUndoSnapshot(pBefore, pAfter);
  }
  /** Copies of the objects of all pages. */
  SnapshotPages(): SdrObject[][] { return this.maPages.map((p) => p.GetObjects().map((o) => o.CloneSdrObject())); }
  /** Puts back the pages of a snapshot (copies of them, the snapshot stays for redo). */
  RestorePages(aPages: SdrObject[][]): void {
    this.maPages = aPages.map((a) => {
      const p = new SdrPage();
      p.SetObjects(a.map((o) => o.CloneSdrObject()));
      return p;
    });
  }

  ScAddPage(nTab: SCTAB): boolean {
    const pPage = new SdrPage();
    if (nTab >= this.maPages.length) this.maPages.push(pPage);
    else this.maPages.splice(nTab, 0, pPage);
    this.ResetTab(nTab, this.pDoc.GetTableCount() - 1);
    return true; // inserted
  }

  ScRemovePage(nTab: SCTAB): void {
    this.maPages.splice(nTab, 1);
    this.ResetTab(nTab, this.pDoc.GetTableCount() - 1);
  }

  ScMovePage(nOldPos: number, nNewPos: number): void {
    const [p] = this.maPages.splice(nOldPos, 1);
    if (p) this.maPages.splice(nNewPos, 0, p);
    const nMinPos = Math.min(nOldPos, nNewPos);
    this.ResetTab(nMinPos, this.pDoc.GetTableCount() - 1);
  }

  ScCopyPage(nOldPos: number, nNewPos: number): void {
    const pOldPage = this.GetPage(nOldPos);
    const pNewPage = this.GetPage(nNewPos);

    // Copying

    if (pOldPage && pNewPage) {
      for (const pOldObject of pOldPage) {
        const pNewObject = pOldObject.CloneSdrObject();
        pNewPage.InsertObject(pNewObject);
        const pNewData = ScDrawLayer.GetObjData(pNewObject);
        if (pNewData) {
          pNewData.maStart.SetTab(nNewPos);
          pNewData.maEnd.SetTab(nNewPos);
        }
      }
    }

    this.ResetTab(nNewPos, this.pDoc.GetTableCount() - 1);
  }

  ResetTab(nStart: SCTAB, nEnd: SCTAB): void {
    const nPageSize = this.GetPageCount();
    if (nEnd >= nPageSize)
      // Avoid iterating beyond the last existing page.
      nEnd = nPageSize - 1;

    for (let i = nStart; i <= nEnd; ++i) {
      const pPage = this.GetPage(i);
      if (!pPage) continue;
      for (const pObj of pPage) {
        const pData = ScDrawLayer.GetObjData(pObj);
        if (!pData) continue;
        pData.maStart.SetTab(i);
        pData.maEnd.SetTab(i);
      }
    }
  }

  MoveCells(nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, nDx: SCCOL, nDy: SCROW): void {
    const pPage = this.GetPage(nTab);
    if (!pPage) return;

    for (const pObj of pPage) {
      const pData = ScDrawLayer.GetObjDataTab(pObj, nTab);
      if (pData) {
        const aOldStt = pData.maStart.clone();
        const aOldEnd = pData.maEnd.clone();
        let bChange = false;
        if (aOldStt.IsValid() && IsInBlock(aOldStt, nCol1, nRow1, nCol2, nRow2)) {
          pData.maStart.IncCol(nDx);
          pData.maStart.IncRow(nDy);
          bChange = true;
        }
        if (aOldEnd.IsValid() && IsInBlock(aOldEnd, nCol1, nRow1, nCol2, nRow2)) {
          pData.maEnd.IncCol(nDx);
          pData.maEnd.IncRow(nDy);
          bChange = true;
        }
        if (bChange) {
          if (pData.maStart.IsValid() && pData.maEnd.IsValid()) pData.maStart.PutInOrder(pData.maEnd);
          this.RecalcPos(pObj, pData);
        }
      }
    }
  }

  /** ScTable::SetDrawPageSize: the cell anchored objects follow the sheet's current widths and heights. */
  SetPageSize(nTab: SCTAB): void {
    const pPage = this.GetPage(nTab);
    if (!pPage || !this.bAdjustEnabled) return;
    for (const pObj of pPage) {
      const pData = ScDrawLayer.GetObjDataTab(pObj, nTab);
      if (pData) this.RecalcPos(pObj, pData);
    }
  }

  ResizeLastRectFromAnchor(pObj: SdrObject, rData: ScDrawObjData, bCanResize: boolean): void {
    const pDoc = this.pDoc;
    let aRect = pObj.GetSnapRect();
    const nCol1 = rData.maStart.Col();
    const nRow1 = rData.maStart.Row();
    const nTab1 = rData.maStart.Tab();
    const nCol2 = rData.maEnd.Col();
    const nRow2 = rData.maEnd.Row();
    const nTab2 = rData.maEnd.Tab();
    let aPos = new Point(pDoc.GetColOffset(nCol1, nTab1, /*bHiddenAsZero*/ true), pDoc.GetRowOffset(nRow1, nTab1, /*bHiddenAsZero*/ true));
    aPos.setX(convertTwipToMm100(aPos.X()));
    aPos.setY(convertTwipToMm100(aPos.Y()));
    const aDiff = lcl_calcAvailableDiff(pDoc, nCol1, nRow1, nTab1, rData.maStartOffset);
    aPos = new Point(aPos.X() + aDiff.X(), aPos.Y() + aDiff.Y());

    // this sets the needed changed position (translation)
    aRect.SetPos(aPos);

    if (bCanResize) {
      // all this stuff is additional stuff to evtl. not only translate the
      // range (Rectangle), but also check for and evtl. do corrections for it's size
      const aLastCellRect = rData.getLastCellRect();

      // If the row was hidden before, or we don't have a valid cell rect, calculate the
      // new rect based on the end point.
      // Also when the end point is set, we need to consider it.
      if (rData.mbWasInHiddenRow || aLastCellRect.IsEmpty() || nRow1 !== nRow2 || nCol1 !== nCol2) {
        let aEnd = new Point(pDoc.GetColOffset(nCol2, nTab2, /*bHiddenAsZero*/ true), pDoc.GetRowOffset(nRow2, nTab2, /*bHiddenAsZero*/ true));
        aEnd.setX(convertTwipToMm100(aEnd.X()));
        aEnd.setY(convertTwipToMm100(aEnd.Y()));
        const aEndDiff = lcl_calcAvailableDiff(pDoc, nCol2, nRow2, nTab2, rData.maEndOffset);
        aEnd = new Point(aEnd.X() + aEndDiff.X(), aEnd.Y() + aEndDiff.Y());

        aRect = new Rectangle(aPos.X(), aPos.Y(), aEnd.X(), aEnd.Y());
      } else if (!aLastCellRect.IsEmpty()) {
        // We calculate based on the last cell rect to be able to scale the image
        // as much as the cell was scaled.
        // Still, we keep the image in its current cell (to keep start anchor == end anchor)
        const aCurrentCellRect = ScDrawLayer.GetCellRect(pDoc, rData.maStart, true);
        let nCurrentWidth = aCurrentCellRect.GetWidth();
        let nCurrentHeight = aCurrentCellRect.GetHeight();
        const nLastWidth = aLastCellRect.GetWidth();
        const nLastHeight = aLastCellRect.GetHeight();

        // tdf#116931 Avoid and correct nifty numerical problems with the integer
        // based and converted values (GetCellRect uses multiplies with HMM_PER_TWIPS)
        if (nCurrentWidth + 1 === nLastWidth || nCurrentWidth === nLastWidth + 1) nCurrentWidth = nLastWidth;
        if (nCurrentHeight + 1 === nLastHeight || nCurrentHeight === nLastHeight + 1) nCurrentHeight = nLastHeight;

        // get initial ScalingFactors
        let fWidthFactor = nCurrentWidth === nLastWidth || 0 === nLastWidth ? 1.0 : nCurrentWidth / nLastWidth;
        let fHeightFactor = nCurrentHeight === nLastHeight || 0 === nLastHeight ? 1.0 : nCurrentHeight / nLastHeight;

        // check if we grow or shrink - and at all
        const bIsGrowing = nCurrentWidth > nLastWidth || nCurrentHeight > nLastHeight;
        const bIsShrinking = nCurrentWidth < nLastWidth || nCurrentHeight < nLastHeight;
        const bIsSizeChanged = bIsGrowing || bIsShrinking;

        // handle AspectRatio, only needed if size does change
        if (bIsSizeChanged && pObj.shouldKeepAspectRatio()) {
          const nWidth = aRect.GetWidth() + rData.maStartOffset.X();
          const nHeight = aRect.GetHeight() + rData.maStartOffset.Y();
          const fMaxWidthFactor = nWidth ? nCurrentWidth / nWidth : 1;
          const fMaxHeightFactor = nHeight ? nCurrentHeight / nHeight : 1;
          const fMaxFactor = Math.min(fMaxHeightFactor, fMaxWidthFactor);

          if (bIsGrowing) {
            // cell is growing larger
            // To actually grow the image, we need to take the max
            fWidthFactor = Math.max(fWidthFactor, fHeightFactor);
          } else if (bIsShrinking) {
            // cell is growing smaller, take the min
            fWidthFactor = Math.min(fWidthFactor, fHeightFactor);
          }

          // We don't want the image to become larger than the current cell
          fWidthFactor = fHeightFactor = Math.min(fWidthFactor, fMaxFactor);
        }

        if (bIsSizeChanged) {
          // tdf#116931 re-organized scaling (if needed)
          // Check if we need to scale at all. Always scale on growing.
          let bNeedToScale = bIsGrowing;

          if (!bNeedToScale && bIsShrinking) {
            // Check if original still fits into space. Do *not* forget to
            // compare with evtl. numerically corrected aCurrentCellRect
            const bFitsInX = aRect.Right() <= aCurrentCellRect.Left() + nCurrentWidth;
            const bFitsInY = aRect.Bottom() <= aCurrentCellRect.Top() + nCurrentHeight;

            // If the image still fits in the smaller cell, don't resize it at all
            bNeedToScale = !bFitsInX || !bFitsInY;
          }

          if (bNeedToScale) {
            // scale relative to the top left of the current cell rect
            const x0 = aCurrentCellRect.Left(), y0 = aCurrentCellRect.Top();
            aRect = new Rectangle(
              Math.round(x0 + (aRect.Left() - x0) * fWidthFactor), Math.round(y0 + (aRect.Top() - y0) * fHeightFactor),
              Math.round(x0 + (aRect.Right() - x0) * fWidthFactor), Math.round(y0 + (aRect.Bottom() - y0) * fHeightFactor));
          }
        }
      }
    }

    rData.setShapeRect(this.CellRectFn(), lcl_makeSafeRectangle(aRect), pObj.IsVisible());
  }

  /** The cell rectangle function setShapeRect needs. */
  private CellRectFn(): (rPos: ScAddress) => Rectangle { return (rPos) => ScDrawLayer.GetCellRect(this.pDoc, rPos, true); }

  RecalcPos(pObj: SdrObject, rData: ScDrawObjData): void {
    // Do not change hidden objects. That would produce zero height or width and loss of offsets.
    if (!pObj.IsVisible()) return;

    const bValid2 = rData.maEnd.IsValid();
    const bCanResize = bValid2 && !pObj.IsResizeProtect() && rData.mbResizeWithCell;

    // update anchor with snap rect
    this.ResizeLastRectFromAnchor(pObj, rData, bCanResize);

    if (bCanResize) {
      const aNew = rData.getShapeRect();
      const aOld = pObj.GetSnapRect();
      if (!lcl_AreRectanglesApproxEqual(aNew, aOld)) {
        rData.setShapeRect(this.CellRectFn(), lcl_makeSafeRectangle(rData.getShapeRect()), pObj.IsVisible());
        pObj.SetSnapRect(rData.getShapeRect());
      }
    } else {
      const aPos = rData.getShapeRect().TopLeft();
      if (!pObj.GetRelativePos().equals(aPos)) pObj.SetRelativePos(aPos);
    }
    /*
     * If we were not allowed resize the object, then the end cell anchor
     * is possibly incorrect now, and if the object has no end-cell (e.g.
     * missing in original .xml) we are also forced to generate one
     */
    const bEndAnchorIsBad = !bValid2 || pObj.IsResizeProtect();
    if (bEndAnchorIsBad) ScDrawLayer.UpdateCellAnchorFromPositionEnd(pObj, rData, this.pDoc, rData.maStart.Tab(), false);
  }

  /** The area covered by the objects (for the print area and the used area). */
  GetPrintArea(rRange: ScRange, bSetHor: boolean, bSetVer: boolean): boolean {
    const pDoc = this.pDoc;
    const nTab = rRange.aStart.Tab();

    let bAny = false;
    let nEndX = 0;
    let nEndY = 0;
    let nStartX = Number.MAX_SAFE_INTEGER;
    let nStartY = Number.MAX_SAFE_INTEGER;

    // Calculate borders

    if (!bSetHor) {
      nStartX = pDoc.GetColOffset(rRange.aStart.Col(), nTab);
      nEndX = nStartX;
      for (let i = rRange.aStart.Col(); i <= rRange.aEnd.Col(); i++) nEndX += pDoc.GetColWidth(i, nTab);
      nStartX = convertTwipToMm100(nStartX);
      nEndX = convertTwipToMm100(nEndX);
    }
    if (!bSetVer) {
      nStartY = pDoc.GetRowOffset(rRange.aStart.Row(), nTab);
      nEndY = nStartY + pDoc.GetRowOffset(rRange.aEnd.Row() + 1, nTab) - pDoc.GetRowOffset(rRange.aStart.Row(), nTab);
      nStartY = convertTwipToMm100(nStartY);
      nEndY = convertTwipToMm100(nEndY);
    }

    const pPage = this.GetPage(nTab);
    if (pPage) {
      this.SetPageSize(nTab);
      for (const pObject of pPage) {
        const aObjRect = pObject.GetSnapRect();
        let bFit = true;
        if (!bSetHor && (aObjRect.Right() < nStartX || aObjRect.Left() > nEndX)) bFit = false;
        if (!bSetVer && (aObjRect.Bottom() < nStartY || aObjRect.Top() > nEndY)) bFit = false;
        // #i104716# don't include hidden note objects
        if (bFit && pObject.GetLayer() !== SC_LAYER_HIDDEN) {
          if (bSetHor) {
            if (aObjRect.Left() < nStartX) nStartX = aObjRect.Left();
            if (aObjRect.Right() > nEndX) nEndX = aObjRect.Right();
          }
          if (bSetVer) {
            if (aObjRect.Top() < nStartY) nStartY = aObjRect.Top();
            if (aObjRect.Bottom() > nEndY) nEndY = aObjRect.Bottom();
          }
          bAny = true;
        }
      }
    }

    if (bAny) {
      // the cells of the borders
      if (bSetHor) {
        rRange.aStart.SetCol(pDoc.GetColForWidth(nTab, convertMm100ToTwip(nStartX)));
        rRange.aEnd.SetCol(pDoc.GetColForWidth(nTab, convertMm100ToTwip(nEndX)));
      }
      if (bSetVer) {
        rRange.aStart.SetRow(pDoc.GetRowForHeight(nTab, convertMm100ToTwip(nStartY)));
        rRange.aEnd.SetRow(pDoc.GetRowForHeight(nTab, convertMm100ToTwip(nEndY)));
      }
    }
    return bAny;
  }

  MoveArea(nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, nDx: SCCOL, nDy: SCROW): void {
    if (!this.bAdjustEnabled) return;
    //      Detectiv arrows: Adjust cell position
    this.MoveCells(nTab, nCol1, nRow1, nCol2, nRow2, nDx, nDy);
  }

  /** Deletes the objects inside the area (only the cell anchored ones with bAnchored). */
  DeleteObjectsInArea(nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, bAnchored = false): void {
    const pPage = this.GetPage(nTab);
    if (!pPage) return;

    const nObjCount = pPage.GetObjCount();
    if (!nObjCount) return;

    const aDelRect = this.pDoc.GetMMRect(nCol1, nRow1, nCol2, nRow2, nTab);

    const ppObj: SdrObject[] = [];
    for (const pObject of pPage) {
      const aObjRect = pObject.GetSnapRect();
      if (RectContains(aDelRect, aObjRect)) {
        if (bAnchored) {
          const aAnchorType = ScDrawLayer.GetAnchorType(pObject);
          if (aAnchorType === ScAnchorType.SCA_CELL || aAnchorType === ScAnchorType.SCA_CELL_RESIZE) ppObj.push(pObject);
        } else ppObj.push(pObject);
      }
    }

    for (const p of ppObj) pPage.RemoveObject(pPage.GetOrdNum(p));
  }

  static GetCellRect(rDoc: ScDocument, rPos: ScAddress, bMergedCell: boolean): Rectangle {
    let aCellRect = new Rectangle();
    if (rDoc.ValidColRowTab(rPos.Col(), rPos.Row(), rPos.Tab())) {
      // find top left position of passed cell address
      const aTopLeft = new Point(rDoc.GetColOffset(rPos.Col(), rPos.Tab()), rDoc.GetRowOffset(rPos.Row(), rPos.Tab()));

      // find bottom-right position of passed cell address
      const aEndPos = rPos.clone();
      if (bMergedCell) {
        const rMerge = rDoc.GetAttr(rPos.Col(), rPos.Row(), rPos.Tab(), 'ATTR_MERGE');
        if (rMerge.nColMerge > 1) aEndPos.IncCol(rMerge.nColMerge - 1);
        if (rMerge.nRowMerge > 1) aEndPos.IncRow(rMerge.nRowMerge - 1);
      }
      const aBotRight = aTopLeft.clone();
      for (let nCol = rPos.Col(); nCol <= aEndPos.Col(); ++nCol) aBotRight.AdjustX(rDoc.GetColWidth(nCol, rPos.Tab()));
      aBotRight.AdjustY(rDoc.GetRowOffset(aEndPos.Row() + 1, rPos.Tab()) - rDoc.GetRowOffset(rPos.Row(), rPos.Tab()));

      // twips -> 1/100 mm
      aCellRect = new Rectangle(convertTwipToMm100(aTopLeft.X()), convertTwipToMm100(aTopLeft.Y()), convertTwipToMm100(aBotRight.X()), convertTwipToMm100(aBotRight.Y()));
    }
    return aCellRect;
  }

  static GetVisibleName(pObj: SdrObject): string {
    const aName = pObj.GetName();
    //  For OLE, the user defined name (GetName) is used
    //  if it's not empty (accepting possibly duplicate names),
    //  otherwise the persist name is used so every object appears
    //  in the Navigator at all.
    return pObj.GetObjIdentifier() === SdrObjKind.OLE2 && !aName ? pObj.maPersistName ?? '' : aName;
  }

  /** The object of a name on any sheet (nId: of that kind only, unless NONE). */
  GetNamedObject(rName: string, nId: SdrObjKind, rFoundTab?: { value: SCTAB }): SdrObject | null {
    for (let nTab = 0; nTab < this.GetPageCount(); nTab++) {
      for (const pObject of this.GetPage(nTab)!) {
        if ((nId === SdrObjKind.NONE || pObject.GetObjIdentifier() === nId) && pObject.GetName() === rName) {
          if (rFoundTab) rFoundTab.value = nTab;
          return pObject;
        }
      }
    }
    return null;
  }

  GetNewGraphicName(pnCounter?: { value: number }, bChart = false): string {
    const aBase = (bChart ? STR_CHARTNAME : STR_GRAPHICNAME) + ' ';

    let bThere = true;
    let aGraphicName = '';
    let nId = pnCounter ? pnCounter.value : 0;
    while (bThere) {
      ++nId;
      aGraphicName = aBase + String(nId);
      bThere = this.GetNamedObject(aGraphicName, SdrObjKind.NONE) !== null;
    }

    if (pnCounter) pnCounter.value = nId;

    return aGraphicName;
  }

  /** The charts of all sheets with their sheets. */
  *GetCharts(): Generator<{ pObj: SdrObject; nTab: SCTAB }> {
    for (let nTab = 0; nTab < this.GetPageCount(); nTab++) for (const pObj of this.GetPage(nTab) ?? []) if (pObj.IsChart()) yield { pObj, nTab };
  }

  /** A persist name no object uses yet ("Object 1", EmbeddedObjectContainer::CreateUniqueObjectName). */
  GetNewPersistName(): string {
    const aUsed = new Set([...this.GetCharts()].map((c) => c.pObj.maPersistName));
    let n = 1;
    while (aUsed.has(`Object ${n}`)) n++;
    return `Object ${n}`;
  }

  /** make sure all graphic objects have names (after Excel import etc.) */
  EnsureGraphicNames(): void {
    for (let nTab = 0; nTab < this.GetPageCount(); nTab++) {
      /* The index passed to GetNewGraphicName() will be set to
          the used index in each call. This prevents the repeated search
          for all names from 1 to current index. */
      const nCounter = { value: 0 };
      for (const pObject of this.GetPage(nTab)!) {
        if (pObject.GetObjIdentifier() === SdrObjKind.Graphic && !pObject.GetName()) pObject.SetName(this.GetNewGraphicName(nCounter));
      }
    }
  }

  static SetCellAnchored(rObj: SdrObject, rAnchor: ScDrawObjData): void {
    const pAnchor = ScDrawLayer.GetObjData(rObj, true)!;
    pAnchor.maStart = rAnchor.maStart.clone();
    pAnchor.maEnd = rAnchor.maEnd.clone();
    pAnchor.maStartOffset = rAnchor.maStartOffset.clone();
    pAnchor.maEndOffset = rAnchor.maEndOffset.clone();
    pAnchor.mbResizeWithCell = rAnchor.mbResizeWithCell;
  }

  static SetCellAnchoredFromPosition(rObj: SdrObject, rDoc: ScDocument, nTab: SCTAB, bResizeWithCell: boolean): void {
    if (!rObj.IsVisible()) return;
    const aAnchor = new ScDrawObjData();
    // set anchor in terms of the visual ( SnapRect )
    // object ( e.g. for when object is rotated )
    const aObjRect = rObj.GetSnapRect();
    ScDrawLayer.GetCellAnchorFromPosition(aObjRect, aAnchor, rDoc, nTab);

    aAnchor.mbResizeWithCell = bResizeWithCell;
    ScDrawLayer.SetCellAnchored(rObj, aAnchor);

    // absolutely necessary to set flag, ScDrawLayer::RecalcPos expects it.
    const pAnchor = ScDrawLayer.GetObjData(rObj);
    if (pAnchor) pAnchor.setShapeRect((rPos) => ScDrawLayer.GetCellRect(rDoc, rPos, true), rObj.GetSnapRect());
  }

  static GetCellAnchorFromPosition(rObjRect: Rectangle, rAnchor: ScDrawObjData, rDoc: ScDocument, nTab: SCTAB, bHiddenAsZero = true): void {
    const aRange = rDoc.GetRange(nTab, rObjRect, bHiddenAsZero);

    rAnchor.maStart = aRange.aStart.clone();
    let aCellRect = rDoc.GetMMRect(aRange.aStart.Col(), aRange.aStart.Row(), aRange.aStart.Col(), aRange.aStart.Row(), aRange.aStart.Tab(), bHiddenAsZero);
    rAnchor.maStartOffset.setY(rObjRect.Top() - aCellRect.Top());
    rAnchor.maStartOffset.setX(rObjRect.Left() - aCellRect.Left());

    rAnchor.maEnd = aRange.aEnd.clone();
    aCellRect = rDoc.GetMMRect(aRange.aEnd.Col(), aRange.aEnd.Row(), aRange.aEnd.Col(), aRange.aEnd.Row(), aRange.aEnd.Tab(), bHiddenAsZero);
    if (!rObjRect.IsEmpty()) rAnchor.maEndOffset.setY(rObjRect.Bottom() - aCellRect.Top());
    if (!rObjRect.IsEmpty()) rAnchor.maEndOffset.setX(rObjRect.Right() - aCellRect.Left());
  }

  static UpdateCellAnchorFromPositionEnd(rObj: SdrObject, rAnchor: ScDrawObjData, rDoc: ScDocument, nTab: SCTAB, bUseLogicRect = true): void {
    const aObjRect = bUseLogicRect ? rObj.GetLogicRect() : rObj.GetSnapRect();
    const aRange = rDoc.GetRange(nTab, aObjRect);

    const pAnchor = rAnchor;
    pAnchor.maEnd = aRange.aEnd.clone();

    const aCellRect = rDoc.GetMMRect(aRange.aEnd.Col(), aRange.aEnd.Row(), aRange.aEnd.Col(), aRange.aEnd.Row(), aRange.aEnd.Tab());
    pAnchor.maEndOffset.setY(aObjRect.Bottom() - aCellRect.Top());
    pAnchor.maEndOffset.setX(aObjRect.Right() - aCellRect.Left());
  }

  static IsCellAnchored(rObj: SdrObject): boolean {
    // Cell anchored object always has a user data, to store the anchor cell
    // info. If it doesn't then it's page-anchored.
    return GetFirstUserDataOfType(rObj, SC_UD_OBJDATA) !== null && rObj.GetObjIdentifier() !== SdrObjKind.Caption;
  }

  static IsResizeWithCell(rObj: SdrObject): boolean {
    const pDrawObjData = ScDrawLayer.GetObjData(rObj);
    if (!pDrawObjData) return false;
    return pDrawObjData.mbResizeWithCell;
  }

  static SetPageAnchored(rObj: SdrObject): void {
    DeleteFirstUserDataOfType(rObj, SC_UD_OBJDATA);
  }

  static GetAnchorType(rObj: SdrObject): ScAnchorType {
    //If this object has a cell anchor associated with it
    //then it's cell-anchored, otherwise it's page-anchored
    const pObjData = ScDrawLayer.GetObjData(rObj);

    // When there is no cell anchor, it is page anchored.
    if (!pObjData) return ScAnchorType.SCA_PAGE;

    // It's cell-anchored, check if the object resizes with the cell
    if (pObjData.mbResizeWithCell) return ScAnchorType.SCA_CELL_RESIZE;

    return ScAnchorType.SCA_CELL;
  }

  static GetObjData(pObj: SdrObject | null, bCreate = false): ScDrawObjData | null {
    if (!pObj) return null;
    const pData = GetFirstUserDataOfType(pObj, SC_UD_OBJDATA);
    if (pData) return pData as ScDrawObjData;
    if (bCreate) {
      const pNew = new ScDrawObjData();
      pObj.AppendUserData(pNew);
      return pNew;
    }
    return null;
  }

  static GetObjDataTab(pObj: SdrObject, nTab: SCTAB): ScDrawObjData | null {
    const pData = ScDrawLayer.GetObjData(pObj);
    if (pData) {
      if (pData.maStart.IsValid()) pData.maStart.SetTab(nTab);
      if (pData.maEnd.IsValid()) pData.maEnd.SetTab(nTab);
    }
    return pData;
  }
}

function GetFirstUserDataOfType(pObj: SdrObject, nId: number): unknown {
  for (let i = 0; i < pObj.GetUserDataCount(); i++) {
    const pData = pObj.GetUserData(i);
    if (pData && pData.mnId === nId) return pData;
  }
  return null;
}

function DeleteFirstUserDataOfType(pObj: SdrObject, nId: number): void {
  for (let i = pObj.GetUserDataCount(); i > 0; i--) {
    const pData = pObj.GetUserData(i - 1);
    if (pData && pData.mnId === nId) pObj.DeleteUserData(i - 1);
  }
}

/** lcl_makeSafeRectangle: a rectangle of at least 1 × 1. */
function lcl_makeSafeRectangle(rNew: Rectangle): Rectangle {
  const aRect = rNew.clone();
  if (aRect.Bottom() === aRect.Top()) aRect.mnBottom = aRect.Top() + 1;
  else if (aRect.Bottom() < aRect.Top()) [aRect.mnTop, aRect.mnBottom] = [aRect.Bottom(), aRect.Top()];
  if (aRect.Right() === aRect.Left()) aRect.mnRight = aRect.Left() + 1;
  else if (aRect.Right() < aRect.Left()) [aRect.mnLeft, aRect.mnRight] = [aRect.Right(), aRect.Left()];
  return aRect;
}

/** tools::Rectangle::Contains(Rectangle) */
function RectContains(a: Rectangle, b: Rectangle): boolean {
  return b.Left() >= a.Left() && b.Right() <= a.Right() && b.Top() >= a.Top() && b.Bottom() <= a.Bottom();
}

/** Whether two snapshot copies are the same object state. */
function SameObject(a: SdrObject, b: SdrObject): boolean {
  if (a.meKind !== b.meKind || !a.GetLogicRect().equals(b.GetLogicRect()) || a.GetName() !== b.GetName() || a.GetTitle() !== b.GetTitle() || a.GetDescription() !== b.GetDescription()) return false;
  if (a.GetLayer() !== b.GetLayer() || a.IsVisible() !== b.IsVisible() || a.mpGraphic !== b.mpGraphic || a.mpShape !== b.mpShape || a.maText !== b.maText) return false;
  const da = ScDrawLayer.GetObjData(a), db = ScDrawLayer.GetObjData(b);
  if (!da || !db) return !da && !db;
  return da.maStart.equals(db.maStart) && da.maEnd.equals(db.maEnd) && da.maStartOffset.equals(db.maStartOffset) && da.maEndOffset.equals(db.maEndOffset) && da.mbResizeWithCell === db.mbResizeWithCell;
}

