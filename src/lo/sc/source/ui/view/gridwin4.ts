// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/view/gridwin4.cxx reduced
// @upstream sc/source/ui/view/gridwin.cxx partial
// @upstream sc/source/ui/cctrl/dpcontrol.cxx partial
// ScGridWindow::Draw / DrawContent: paints one pane of the view: the visible cells through
// ScDocument::FillInfo and ScOutputData (background, grid, borders, texts), then the overlays
// upstream keeps in overlay objects: the selection (UpdateSelectionOverlay), the cell cursor
// (UpdateCursorOverlay), the AutoFill handle (UpdateAutoFillOverlay), the drag rectangle of
// AutoFill and of a reference being picked (UpdateDragRectOverlay), the formula's references in
// their colours (the range finder, PaintRangeFinder) and the marquee of copied cells
// (UpdateCopySourceOverlay), in the page break mode the print ranges with their page breaks and
// page numbers (DrawPagePreview), the AutoFilter and validity list buttons (DrawButtons, with
// ScDPFieldButton's popup button from sc/source/ui/cctrl/dpcontrol.cxx), the note marks
// (ScOutputData::DrawNoteMarks), the drawing objects (DrawRedraw of the back layer before the
// cells, of the front layer after them: images and shapes with their text, see ScDrawView) with
// the marked objects' handles and anchor (SdrMarkView's overlay) and the rectangle of an object
// being drawn or dragged, the Detective's arrows, frames and circles (the internal layer,
// DrawDetective with the geometry of detfunc.cxx), and in place of their caption objects the note captions: those of
// shown notes and the temporary one of the note under the mouse (ScNoteOverlay, with the author
// and date as ScNoteUtil::CreateTempCaption puts them). Left out: the page
// break lines of the normal view, the visible formula marks, the pivot table buttons and the
// LibreOfficeKit tile painting.
import { ScRange, type ScAddress, type SCCOL, type SCROW } from '../../../inc/address.ts';
import { ScCaptionCreator, SC_NOTECAPTION_BORDERDIST_TEMP, SC_NOTECAPTION_HEIGHT, SC_NOTECAPTION_MAXWIDTH_TEMP, SC_NOTECAPTION_SHADOWDIST, SC_NOTECAPTION_TEXTDIST, SC_NOTECAPTION_WIDTH, type NoteEntry } from '../../core/data/postit.ts';
import { ScTableInfo } from '../../../inc/fillinfo.ts';
import { ScQueryParam } from '../../../inc/queryparam.ts';
import { ScDBDataPortion, type ScDBData } from '../../core/tool/dbdata.ts';
import { SC_STD_GRIDCOLOR, ViewOption } from '../../../inc/viewopti.ts';
import { FillInfo } from '../../core/data/fillinfo.ts';
import { cssFont, type FontDesc, type TextMeasurer } from '../../../../vcl/source/outdev/text.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { ScBreakType } from '../../../inc/global.ts';
import type { ScPageBreakData } from '../docshell/pagedata.ts';
import { ScOutputData, ScOutputType, type ScRenderContext, type ScShownLink } from './output.ts';
import type { SpellCheckContext } from './spellcheckcontext.ts';
import { SDR_HDL_SIZE, type ScDrawView } from './drawview.ts';
import { SC_LAYER_BACK, SC_LAYER_FRONT, ScDrawLayer, convertMm100ToTwip } from '../../core/data/drwlayer.ts';
import { SdrObjKind, type SdrGraphic, type SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { PaintShape } from '../../../../svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';
import { PaintChart, type ChartRenderContext, type ChartViewEnvironment } from '../../../../chart2/source/view/main/ChartView.ts';
import { GetOutputString } from '../../../../svl/source/numbers/zforlist.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { GetDetectiveObjects } from '../../core/tool/detfunc.ts';
import { ScFillMode, ScRefType, WhichH, WhichV, type ScSplitPos, type ScViewData } from './viewdata.ts';

/** A range shown in a colour (the range finder's references, ScRangeFindData). */
export interface ScRangeFindData { aRef: ScRange; nColor: string }

/** What the window paints besides the cells. */
export interface ScGridWindowOverlays {
  /** The cell being edited (its text is the editor's, not drawn). */
  editCell?: { nCol: SCCOL; nRow: SCROW } | null;
  /** The range finder's references. */
  rangeFinder?: readonly ScRangeFindData[];
  /** The cells copied (the marching ants). */
  copySource?: ScRange | null;
  /** Whether the window has the focus (the cursor is drawn darker). */
  bFocus?: boolean;
  /** The colours (the document's background, the selection, the cursor). */
  colors?: Partial<ScGridColors>;
  /** The page break mode: the print ranges and their pages (null: not computed yet). */
  pageBreakMode?: { pPageData: ScPageBreakData | null; aPageStr: string } | null;
  /** The cell showing the validity list's button (aListValPos while bListValButton). */
  listValPos?: { nCol: SCCOL; nRow: SCROW } | null;
  /** The note shown temporarily (ScGridWindow's mpNoteOverlay, under the mouse or Ctrl+F1). */
  noteOverlay?: ScAddress | null;
  /** The note being edited: its caption is painted without text (the editor shows it), sized for noteEditText. */
  noteEdit?: ScAddress | null;
  noteEditText?: string;
  /** Formats a note's date for the temporary caption (the stored date is ISO 8601). */
  formatNoteDate?: (rDate: string) => string;
  /** The automatic spell checking's misspelled words (mpSpellCheckCxt; null: off). */
  spellCheckCxt?: SpellCheckContext | null;
  /** Collects where the cells' hyperlinks are painted. */
  shownLinks?: ScShownLink[];
  /** The view's drawing objects and their marks (null: the sheet's objects are not shown). */
  drawView?: ScDrawView | null;
  /** A graphic's decoded image (null while it loads). */
  graphic?: (g: SdrGraphic) => CanvasImageSource | null;
  /** An icon set's icon by its name (ScIconSetFormat::getIconName), null while it loads. */
  iconSet?: (sName: string) => CanvasImageSource | null;
  /** A page break or print range's edge being dragged (aPagebreakDrag). */
  pagebreakDrag?: ScRange | null;
  /** The rectangle of an object being drawn, moved or resized, in the pane's pixels. */
  drawDragRect?: { x: number; y: number; w: number; h: number } | null;
}

export interface ScGridColors { doc: string; /** Beyond the last column and row (svtools::APPBACKGROUND). */ appBackground: string; grid: string; selection: string; selectionBorder: string; cursor: string; handle: string; buttonFace: string; buttonLine: string; buttonText: string; detective: string; detectiveError: string }
export const DEFAULT_GRID_COLORS: ScGridColors = { doc: '#ffffff', appBackground: '#dfdfde', grid: '#e0e0e0', selection: 'rgba(42, 107, 201, 0.16)', selectionBorder: '#2a6bc9', cursor: '#000000', handle: '#2a6bc9', buttonFace: '#f0f0f0', buttonLine: '#7a7a7a', buttonText: '#202020', detective: '#0000ff', detectiveError: '#ff0000' };

/** The AutoFill handle's size in pixels. */
export const SC_AUTOFILL_HANDLE = 6;

/** The pixel rectangle of a range in a pane (from the pane's origin), clipped to what is left of the pane's start. */
export function GetRangePixelRect(rViewData: ScViewData, rRange: ScRange, eWhich: ScSplitPos): { x: number; y: number; w: number; h: number } {
  const a = rViewData.GetScrPos(rRange.aStart.Col(), rRange.aStart.Row(), eWhich, true);
  const b = rViewData.GetScrPos(rRange.aEnd.Col() + 1, rRange.aEnd.Row() + 1, eWhich, true);
  // a right-to-left sheet: the range's end is left of its start
  if (b.X < a.X) return { x: b.X + 1, y: a.Y, w: a.X - b.X, h: b.Y - a.Y };
  return { x: a.X, y: a.Y, w: b.X - a.X, h: b.Y - a.Y };
}

/** A cell's rectangle (the merged area if the cell is merged), its left edge left of GetScrPos on a right-to-left sheet. */
export function GetCellPixelRect(rViewData: ScViewData, nX: SCCOL, nY: SCROW, eWhich: ScSplitPos): { x: number; y: number; w: number; h: number } {
  const p = rViewData.GetScrPos(nX, nY, eWhich, true);
  const s = rViewData.GetMergeSizePixel(nX, nY);
  if (rViewData.GetDocument().IsLayoutRTL(rViewData.CurrentTabForData())) return { x: p.X - s.rSizeXPix + 1, y: p.Y, w: s.rSizeXPix, h: s.rSizeYPix };
  return { x: p.X, y: p.Y, w: s.rSizeXPix, h: s.rSizeYPix };
}

/** The cell cursor's rectangle (the merged area if the cell is merged). */
export function GetCursorPixelRect(rViewData: ScViewData, eWhich: ScSplitPos): { x: number; y: number; w: number; h: number } {
  const nX = rViewData.GetCurX(), nY = rViewData.GetCurY();
  const p = rViewData.GetScrPos(nX, nY, eWhich, true);
  const s = rViewData.GetMergeSizePixel(nX, nY);
  if (rViewData.GetDocument().IsLayoutRTL(rViewData.CurrentTabForData())) return { x: p.X - s.rSizeXPix + 1, y: p.Y, w: s.rSizeXPix, h: s.rSizeYPix };
  return { x: p.X, y: p.Y, w: s.rSizeXPix, h: s.rSizeYPix };
}

/**
 * ScGridWindow::Draw: one pane at (nPaneX, nPaneY) of nPaneW × nPaneH pixels on the context.
 */
export function DrawPane(ctx: ScRenderContext, rViewData: ScViewData, eWhich: ScSplitPos, nPaneX: number, nPaneY: number, nPaneW: number, nPaneH: number, pMeasurer: TextMeasurer, o: ScGridWindowOverlays = {}): void {
  if (nPaneW <= 0 || nPaneH <= 0) return;
  const rDoc = rViewData.GetDocument();
  const nTab = rViewData.CurrentTabForData();
  const rOpts = rViewData.GetOptions();
  const colors = { ...DEFAULT_GRID_COLORS, ...o.colors };

  const eHWhich = WhichH(eWhich);
  const eVWhich = WhichV(eWhich);
  const nX1 = rViewData.GetPosX(eHWhich);
  const nY1 = rViewData.GetPosY(eVWhich);
  let nX2 = nX1 + rViewData.CellsAtX(nX1, 1, eHWhich, nPaneW) + 1;
  let nY2 = nY1 + rViewData.CellsAtY(nY1, 1, eVWhich, nPaneH) + 1;
  if (nX2 > rDoc.MaxCol()) nX2 = rDoc.MaxCol();
  if (nY2 > rDoc.MaxRow()) nY2 = rDoc.MaxRow();

  ctx.save();
  ctx.beginPath();
  ctx.rect(nPaneX, nPaneY, nPaneW, nPaneH);
  ctx.clip();

  // DrawContent
  const bFormulaMode = rOpts.GetOption(ViewOption.FORMULAS);
  const aTabInfo = new ScTableInfo(nY1, nY2, true);
  FillInfo(rDoc, aTabInfo, nX1, nY1, nX2, nY2, nTab, rViewData.GetPPTX(), rViewData.GetPPTY(), false, bFormulaMode, rViewData.GetMarkData());

  // a right-to-left sheet is painted from the last visible column's left edge (aScrPos at nEndPixel + 1)
  let nScrX = nPaneX;
  if (rDoc.IsLayoutRTL(nTab)) nScrX = nPaneX + rViewData.GetScrPos(nX2 + 1, nY1, eWhich, true).X + 1;
  const aOutputData = new ScOutputData(ctx, ScOutputType.OUTTYPE_WINDOW, aTabInfo, rDoc, nTab, nScrX, nPaneY, nX1, nY1, nX2, nY2, rViewData.GetPPTX(), rViewData.GetPPTY(), pMeasurer);
  aOutputData.maDocColor = colors.doc;
  aOutputData.mpIconSetBitmap = o.iconSet ?? null;
  // the default colour is the theme's; one chosen in the options is used as it is
  const aGridColor = rOpts.GetGridColor();
  aOutputData.SetGridColor(aGridColor && aGridColor !== SC_STD_GRIDCOLOR ? aGridColor : colors.grid);
  aOutputData.SetShowNullValues(rOpts.GetOption(ViewOption.NULLVALS));
  aOutputData.SetShowFormulas(bFormulaMode);
  aOutputData.SetSyntaxMode(rOpts.GetOption(ViewOption.SYNTAX));
  aOutputData.SetMarkClipped(true); // Office.Calc/Content/Display/ClipMarks
  if (o.editCell) aOutputData.SetEditCell(o.editCell.nCol, o.editCell.nRow);
  aOutputData.SetSpellCheckContext(o.spellCheckCxt ?? null);
  aOutputData.SetShownLinks(o.shownLinks ?? null);
  // SetPagebreakMode also initializes bPrinted Flags
  if (o.pageBreakMode) aOutputData.SetPagebreakMode(o.pageBreakMode.pPageData);

  const bGrid = rOpts.GetOption(ViewOption.GRID) && rViewData.IsGridMode();
  const bPage = rOpts.GetOption(ViewOption.PAGEBREAKS);
  const bGridFirst = !rOpts.GetOption(ViewOption.GRID_ONTOP);

  // app-background / document edge (area) (Pixel)
  if (nX2 === rDoc.MaxCol() || nY2 === rDoc.MaxRow()) {
    const bLayoutRTL = rDoc.IsLayoutRTL(nTab);
    const nScrW = aOutputData.mnScrW, nEndX = nScrX + nScrW, nEndY = nPaneY + aOutputData.mnScrH;
    ctx.fillStyle = colors.appBackground;
    if (nX2 === rDoc.MaxCol()) {
      const nLeft = bLayoutRTL ? nPaneX : nEndX, nRight = bLayoutRTL ? nScrX : nPaneX + nPaneW;
      if (nRight > nLeft) ctx.fillRect(nLeft, nPaneY, nRight - nLeft, nPaneH);
    }
    if (nY2 === rDoc.MaxRow()) {
      // no double painting of the corner
      const nLeft = nX2 === rDoc.MaxCol() && bLayoutRTL ? nScrX : nPaneX, nRight = nX2 === rDoc.MaxCol() && !bLayoutRTL ? nEndX : nPaneX + nPaneW;
      if (nPaneY + nPaneH > nEndY) ctx.fillRect(nLeft, nEndY, nRight - nLeft, nPaneY + nPaneH - nEndY);
    }
  }

  aOutputData.DrawDocumentBackground();
  // the drawing objects behind the cells
  if (o.drawView) DrawRedraw(ctx, o.drawView, eWhich, nPaneX, nPaneY, SC_LAYER_BACK, pMeasurer, rViewData, o.graphic);
  // The texts decide which grid lines they hide (bHideGrid), so they are laid out before the grid
  // is drawn: upstream's LayoutStrings runs before DrawGrid for the same reason.
  // Lay out the strings first on a context that draws nothing, to set bHideGrid.
  const nullCtx = NullContext();
  const aLayout = new ScOutputData(nullCtx, ScOutputType.OUTTYPE_WINDOW, aTabInfo, rDoc, nTab, nScrX, nPaneY, nX1, nY1, nX2, nY2, rViewData.GetPPTX(), rViewData.GetPPTY(), pMeasurer);
  aLayout.SetShowNullValues(rOpts.GetOption(ViewOption.NULLVALS));
  aLayout.SetShowFormulas(bFormulaMode);
  if (o.editCell) aLayout.SetEditCell(o.editCell.nCol, o.editCell.nRow);
  aLayout.DrawStrings();
  aLayout.DrawEdit(); // rotated and overflowing edit text hides grid lines too
  // grid lines first: cell backgrounds cover them
  if (bGridFirst && (bGrid || bPage)) aOutputData.DrawGrid(bGrid, bPage);
  aOutputData.DrawBackground();
  aOutputData.DrawFrame();
  // the clip marks were set while laying out; the real drawing sets them again
  for (let i = 0; i < aTabInfo.mnArrCount; i++) {
    const r = aTabInfo.mpRowInfo[i]!;
    for (let c = nX1; c <= nX2; c++) r.cellInfo(c).nClipMark = 0;
  }
  aOutputData.DrawStrings();
  aOutputData.DrawEdit();
  aOutputData.DrawClipMarks();
  if (!bGridFirst && (bGrid || bPage)) aOutputData.DrawGrid(bGrid, bPage);

  if (o.pageBreakMode?.pPageData) DrawPagePreview(ctx, rViewData, eWhich, nX1, nY1, nX2, nY2, nPaneX, nPaneY, nPaneW, nPaneH, o.pageBreakMode.pPageData, o.pageBreakMode.aPageStr, pMeasurer);
  DrawButtons(ctx, rViewData, eWhich, nX1, nX2, aTabInfo, nPaneX, nPaneY, colors, o.listValPos ?? null, pMeasurer);

  // Show Note Mark
  if (rOpts.GetOption(ViewOption.NOTES)) {
    aOutputData.maZoomX = rViewData.GetZoomX();
    aOutputData.DrawNoteMarks();
  }

  // the drawing objects in front of the cells
  if (o.drawView) DrawRedraw(ctx, o.drawView, eWhich, nPaneX, nPaneY, SC_LAYER_FRONT, pMeasurer, rViewData, o.graphic);

  // the Detective's objects (SC_LAYER_INTERN)
  {
    const toPixel = TwipsToPixel(rViewData, eWhich);
    DrawDetective(ctx, rDoc, nTab, rViewData.GetPPTX(), colors, (tx, ty) => { const p = toPixel(tx, ty); return { x: nPaneX + p.x, y: nPaneY + p.y }; });
  }

  // the note captions (the drawing layer's)
  DrawNoteCaptions(ctx, rViewData, eWhich, nX1, nY1, nX2, nY2, nPaneX, nPaneY, nPaneW, nPaneH, pMeasurer, o);

  // --- overlays ---
  const rect = (r: ScRange) => { const p = GetRangePixelRect(rViewData, r, eWhich); return { x: p.x + nPaneX, y: p.y + nPaneY, w: p.w, h: p.h }; };

  // the selection (without the cursor's cell when it is a single range)
  const rMark = rViewData.GetMarkData();
  if (rMark.IsMarked() || rMark.IsMultiMarked()) {
    const aRanges = rViewData.GetMultiArea();
    ctx.fillStyle = colors.selection;
    for (const r of aRanges) {
      if (r.aStart.Tab() !== nTab && rMark.GetSelectCount() <= 1 && r.aStart.Tab() !== r.aEnd.Tab()) continue;
      const p = rect(r);
      ctx.fillRect(p.x, p.y, p.w, p.h);
    }
    if (aRanges.size() === 1) {
      const p = rect(aRanges.at(0));
      ctx.fillStyle = colors.selectionBorder;
      ctx.fillRect(p.x - 1, p.y - 1, p.w + 1, 1); ctx.fillRect(p.x - 1, p.y + p.h - 1, p.w + 1, 1);
      ctx.fillRect(p.x - 1, p.y - 1, 1, p.h + 1); ctx.fillRect(p.x + p.w - 1, p.y - 1, 1, p.h + 1);
    }
  }

  // the range finder's references
  for (const f of o.rangeFinder ?? []) {
    if (f.aRef.aStart.Tab() !== nTab) continue;
    const p = rect(f.aRef);
    ctx.fillStyle = f.nColor;
    ctx.fillRect(p.x - 1, p.y - 1, p.w + 1, 2); ctx.fillRect(p.x - 1, p.y + p.h - 2, p.w + 1, 2);
    ctx.fillRect(p.x - 1, p.y - 1, 2, p.h + 1); ctx.fillRect(p.x + p.w - 2, p.y - 1, 2, p.h + 1);
    // the handle to resize the reference
    ctx.fillRect(p.x + p.w - 4, p.y + p.h - 4, 5, 5);
  }

  // the copied cells
  if (o.copySource && o.copySource.aStart.Tab() === nTab) {
    const p = rect(o.copySource);
    ctx.save();
    ctx.strokeStyle = colors.selectionBorder;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.rect(p.x, p.y, p.w - 1, p.h - 1);
    ctx.stroke();
    ctx.restore();
  }

  // the cell cursor (not while a reference is picked, then the reference rectangle shows)
  {
    const c = GetCursorPixelRect(rViewData, eWhich);
    const x = c.x + nPaneX, y = c.y + nPaneY;
    ctx.fillStyle = colors.cursor;
    ctx.fillRect(x - 2, y - 2, c.w + 3, 2); ctx.fillRect(x - 2, y + c.h - 2, c.w + 3, 2);
    ctx.fillRect(x - 2, y - 2, 2, c.h + 3); ctx.fillRect(x + c.w - 2, y - 2, 2, c.h + 3);
  }

  // the AutoFill handle, at the bottom right of the selection (or the cursor)
  if (!o.editCell && !rMark.IsMultiMarked()) {
    const r = rViewData.GetSimpleArea().rRange;
    const p = rect(r);
    ctx.fillStyle = colors.doc;
    ctx.fillRect(p.x + p.w - SC_AUTOFILL_HANDLE / 2 - 2, p.y + p.h - SC_AUTOFILL_HANDLE / 2 - 2, SC_AUTOFILL_HANDLE + 2, SC_AUTOFILL_HANDLE + 2);
    ctx.fillStyle = colors.cursor;
    ctx.fillRect(p.x + p.w - SC_AUTOFILL_HANDLE / 2 - 1, p.y + p.h - SC_AUTOFILL_HANDLE / 2 - 1, SC_AUTOFILL_HANDLE, SC_AUTOFILL_HANDLE);
  }

  // the drag rectangle of AutoFill and of a reference being picked with the mouse
  if (rViewData.IsRefMode() && rViewData.GetRefStartZ() === nTab && (rViewData.GetFillMode() !== ScFillMode.NONE || rViewData.GetRefType() === ScRefType.SC_REFTYPE_FILL)) {
    const r = new ScRange(rViewData.GetRefStartX(), rViewData.GetRefStartY(), nTab, rViewData.GetRefEndX(), rViewData.GetRefEndY(), nTab);
    r.PutInOrder();
    const p = rect(r);
    ctx.save();
    ctx.strokeStyle = colors.cursor;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.rect(p.x - 0.5, p.y - 0.5, p.w, p.h);
    ctx.stroke();
    ctx.restore();
  }

  if (o.pagebreakDrag) DrawPagebreakDrag(ctx, rViewData, o.pagebreakDrag, eWhich, nPaneX, nPaneY, colors.cursor);

  // the marked drawing objects (SdrMarkView's handles) and an object being drawn or dragged
  if (o.drawView) DrawMarks(ctx, o.drawView, eWhich, nPaneX, nPaneY, colors, o.drawDragRect ?? null);
  ctx.restore();
}

/**
 * ScGridWindow::UpdateDragRectOverlay for a dragged page break or print range: a frame of three pixels
 * around the range, or a bar for a break (a range that ends before its start).
 */
function DrawPagebreakDrag(ctx: ScRenderContext, rViewData: ScViewData, rRange: ScRange, eWhich: ScSplitPos, nPaneX: number, nPaneY: number, color: string): void {
  const nPosX = rViewData.GetPosX(WhichH(eWhich));
  const nPosY = rViewData.GetPosY(WhichV(eWhich));
  const bBreakX = rRange.aEnd.Col() < rRange.aStart.Col(), bBreakY = rRange.aEnd.Row() < rRange.aStart.Row();
  const nX1 = Math.max(rRange.aStart.Col(), nPosX), nY1 = Math.max(rRange.aStart.Row(), nPosY);
  const nX2 = Math.max(rRange.aEnd.Col(), nPosX), nY2 = Math.max(rRange.aEnd.Row(), nPosY);

  const nLayoutSign = rViewData.GetDocument().IsLayoutRTL(rViewData.CurrentTabForData()) ? -1 : 1;
  const nAdjust = 2;
  const aScrPos = rViewData.GetScrPos(nX1, nY1, eWhich, true);
  const aEnd = rViewData.GetScrPos(bBreakX ? nX1 : nX2 + 1, bBreakY ? nY1 : nY2 + 1, eWhich, true);
  let nSizeXPix = Math.abs(aEnd.X - aScrPos.X);
  let nSizeYPix = aEnd.Y - aScrPos.Y;
  if (bBreakX) {
    aScrPos.X -= nLayoutSign;
    nSizeXPix += nAdjust;
  }
  if (bBreakY) {
    aScrPos.Y -= 1;
    nSizeYPix += nAdjust;
  }

  aScrPos.X -= nAdjust * nLayoutSign;
  aScrPos.Y -= nAdjust;
  const nEndX = aScrPos.X + (nSizeXPix + nAdjust) * nLayoutSign;
  const l = Math.min(aScrPos.X, nEndX), r = Math.max(aScrPos.X, nEndX); // right to left: end position is left
  const t = aScrPos.Y, b = aScrPos.Y + nSizeYPix + nAdjust;

  ctx.fillStyle = color;
  const Rect = (x1: number, y1: number, x2: number, y2: number) => ctx.fillRect(nPaneX + x1, nPaneY + y1, x2 - x1 + 1, y2 - y1 + 1);
  Rect(l, t, l + 2, b);
  Rect(r - 2, t, r, b);
  if (r - 3 >= l + 3) {
    Rect(l + 3, t, r - 3, t + 2);
    Rect(l + 3, b - 2, r - 3, b);
  }
}

/** The colours of page breaks (svtools::CALCPAGEBREAKMANUAL, svtools::CALCPAGEBREAK). */
const CALCPAGEBREAKMANUAL = '#2300dc';
const CALCPAGEBREAK = '#000080';

/**
 * DrawPagePreview: in the page break mode, a frame around each print range, its page breaks (blue
 * for manual ones) and the page numbers in light gray across the pages.
 */
export function DrawPagePreview(ctx: ScRenderContext, rViewData: ScViewData, eWhich: ScSplitPos, nX1: SCCOL, nY1: SCROW, nX2: SCCOL, nY2: SCROW,
  nPaneX: number, nPaneY: number, nPaneW: number, nPaneH: number, pPageData: ScPageBreakData, aPageStr: string, pMeasurer: TextMeasurer): void {
  const rDoc = rViewData.GetDocument();
  const nTab = rViewData.CurrentTabForData();
  const aWinSize = { Width: nPaneW, Height: nPaneH };
  const aManual = CALCPAGEBREAKMANUAL;
  const aAutomatic = CALCPAGEBREAK;
  const rDefPattern = rDoc.getCellAttributeHelper().getDefaultCellAttribute();
  const aFont = { family: rDefPattern.GetItem('ATTR_FONT'), size: 100, bold: rDefPattern.GetItem('ATTR_FONT_WEIGHT'), italic: rDefPattern.GetItem('ATTR_FONT_POSTURE') };
  const GetScrPos = (nCol: SCCOL, nRow: SCROW) => rViewData.GetScrPos(nCol, nRow, eWhich, true);
  const DrawRect = (l: number, t: number, r: number, b: number) => ctx.fillRect(nPaneX + Math.min(l, r), nPaneY + Math.min(t, b), Math.abs(r - l) + 1, Math.abs(b - t) + 1);

  const nCount = pPageData.GetCount();
  for (let nPos = 0; nPos < nCount; nPos++) {
    const rData = pPageData.GetData(nPos);
    const aRange = rData.GetPrintRange();
    if (aRange.aStart.Col() <= nX2 + 1 && aRange.aEnd.Col() + 1 >= nX1 && aRange.aStart.Row() <= nY2 + 1 && aRange.aEnd.Row() + 1 >= nY1) {
      // 3 pixel frame around the print area
      //  (middle pixel on the grid lines)

      ctx.fillStyle = rData.IsAutomatic() ? aAutomatic : aManual;

      const aStart = GetScrPos(aRange.aStart.Col(), aRange.aStart.Row());
      const aEnd = GetScrPos(aRange.aEnd.Col() + 1, aRange.aEnd.Row() + 1);
      aStart.X -= 2;
      aStart.Y -= 2;

      // Prevent overflows:
      if (aStart.X < -10) aStart.X = -10;
      if (aStart.Y < -10) aStart.Y = -10;
      if (aEnd.X > aWinSize.Width + 10) aEnd.X = aWinSize.Width + 10;
      if (aEnd.Y > aWinSize.Height + 10) aEnd.Y = aWinSize.Height + 10;

      DrawRect(aStart.X, aStart.Y, aEnd.X, aStart.Y + 2);
      DrawRect(aStart.X, aStart.Y, aStart.X + 2, aEnd.Y);
      DrawRect(aStart.X, aEnd.Y - 2, aEnd.X, aEnd.Y);
      DrawRect(aEnd.X - 2, aStart.Y, aEnd.X, aEnd.Y);

      // Page breaks
      //! Display differently (dashed ????)

      const nColBreaks = rData.GetPagesX();
      const pColEnd = rData.GetPageEndX();
      let nColPos: number;
      for (nColPos = 0; nColPos + 1 < nColBreaks; nColPos++) {
        const nBreak = pColEnd[nColPos]! + 1;
        if (nBreak >= nX1 && nBreak <= nX2 + 1) {
          //! Search for hidden
          ctx.fillStyle = rDoc.HasColBreak(nBreak, nTab) & ScBreakType.Manual ? aManual : aAutomatic;
          const aBreak = GetScrPos(nBreak, aRange.aStart.Row());
          DrawRect(aBreak.X - 1, aStart.Y, aBreak.X, aEnd.Y);
        }
      }

      const nRowBreaks = rData.GetPagesY();
      const pRowEnd = rData.GetPageEndY();
      let nRowPos: number;
      for (nRowPos = 0; nRowPos + 1 < nRowBreaks; nRowPos++) {
        const nBreak = pRowEnd[nRowPos]! + 1;
        if (nBreak >= nY1 && nBreak <= nY2 + 1) {
          //! Search for hidden
          ctx.fillStyle = rDoc.HasRowBreak(nBreak, nTab) & ScBreakType.Manual ? aManual : aAutomatic;
          const aBreak = GetScrPos(aRange.aStart.Col(), nBreak);
          DrawRect(aStart.X, aBreak.Y - 1, aEnd.X, aBreak.Y);
        }
      }

      // Page numbers

      let nPrStartY = aRange.aStart.Row();
      for (nRowPos = 0; nRowPos < nRowBreaks; nRowPos++) {
        const nPrEndY = pRowEnd[nRowPos]!;
        if (nPrEndY >= nY1 && nPrStartY <= nY2) {
          let nPrStartX = aRange.aStart.Col();
          for (nColPos = 0; nColPos < nColBreaks; nColPos++) {
            const nPrEndX = pColEnd[nColPos]!;
            if (nPrEndX >= nX1 && nPrStartX <= nX2) {
              const aPageStart = GetScrPos(nPrStartX, nPrStartY);
              const aPageEnd = GetScrPos(nPrEndX + 1, nPrEndY + 1);

              let nPageNo = rData.GetFirstPage();
              if (rData.IsTopDown()) nPageNo += nColPos * nRowBreaks + nRowPos;
              else nPageNo += nRowPos * nColBreaks + nColPos;

              const aThisPageStr = aPageStr.replace('%1', String(nPageNo));

              //  find right font size for DrawText
              const m100 = pMeasurer.GetFontMetric(aFont);
              const aSize100 = { Width: pMeasurer.GetTextWidth(aFont, aThisPageStr), Height: m100.ascent + m100.descent };
              let nHeight = 100;
              if (aSize100.Width && aSize100.Height) {
                //  40% of width or 60% of height
                const nSizeX = (40 * (aPageEnd.X - aPageStart.X)) / aSize100.Width;
                const nSizeY = (60 * (aPageEnd.Y - aPageStart.Y)) / aSize100.Height;
                nHeight = Math.min(nSizeX, nSizeY);
              }
              if (nHeight > 0) {
                const f = nHeight / 100;
                //  centered output with DrawText
                const aTextSize = { Width: aSize100.Width * f, Height: aSize100.Height * f };
                const aPos = { X: (aPageStart.X + aPageEnd.X - aTextSize.Width) / 2, Y: (aPageStart.Y + aPageEnd.Y - aTextSize.Height) / 2 };
                ctx.save();
                ctx.fillStyle = '#c0c0c0'; // COL_LIGHTGRAY
                ctx.translate(nPaneX + aPos.X, nPaneY + aPos.Y + m100.ascent * f);
                ctx.scale(f, f);
                ctx.font = cssFont(aFont);
                ctx.fillText(aThisPageStr, 0, 0);
                ctx.restore();
              }
            }
            nPrStartX = nPrEndX + 1;
          }
        }
        nPrStartY = nPrEndY + 1;
      }
    }
  }
}

/** The popup button's rectangle in a cell's box (ScDPFieldButton::getPopupBoundingBox): at
    most 18 pixels square, at the bottom right (left with bPopupLeft). */
export function GetPopupBoundingBox(x: number, y: number, w: number, h: number, fZoomY: number, bPopupLeft = false): { x: number; y: number; w: number; h: number } {
  const fScaleFactor = 1;
  const nMaxSize = 18 * fScaleFactor; // Button max size in either dimension

  let nW = Math.min(Math.trunc(w / 2), nMaxSize);
  let nH = Math.min(h, nMaxSize);

  const fZoom = fZoomY > 1.0 ? fZoomY : 1.0;
  if (fZoom > 1.0) {
    nW = Math.trunc(fZoom * (nW - 1));
    nH = Math.trunc(fZoom * (nH - 1));
  }

  // #i114944# AutoFilter button is left-aligned in RTL.
  // DataPilot button is always right-aligned for now, so text output isn't affected.
  const rx = bPopupLeft ? x : x + w - nW;
  const ry = y + h - nH;
  return { x: rx, y: ry, w: nW, h: nH };
}

/** The AutoFilter button's box of a cell, from the pane's origin (DoAutoFilterButton's
    geometry): the merged width, the single row's height. */
export function GetAutoFilterButtonRect(rViewData: ScViewData, nCol: SCCOL, nRow: SCROW, eWhich: ScSplitPos): { x: number; y: number; w: number; h: number } {
  const rDoc = rViewData.GetDocument();
  const nTab = rViewData.CurrentTabForData();
  const aScrPos = rViewData.GetScrPos(nCol, nRow, eWhich, true);
  const { rSizeXPix: nSizeX } = rViewData.GetMergeSizePixel(nCol, nRow);
  // The button height should not use the merged cell height, should still use single row height
  const nSizeY = ScViewDataToPixel(rDoc.GetRowHeight(nRow, nTab), rViewData.GetPPTY());
  return GetPopupBoundingBox(aScrPos.X, aScrPos.Y, nSizeX - 1, nSizeY - 1, rViewData.GetZoomY());
}

function ScViewDataToPixel(nTwips: number, nFactor: number): number {
  let nRet = Math.trunc(nTwips * nFactor);
  if (!nRet && nTwips) nRet = 1;
  return nRet;
}

/** Draw the popup button (ScDPFieldButton::drawPopupButton). */
function drawPopupButton(ctx: ScRenderContext, r: { x: number; y: number; w: number; h: number }, bHasHiddenMember: boolean, colors: ScGridColors): void {
  const fScaleFactor = 1;
  // Button background color
  const aFaceColor = colors.buttonFace;
  const aBackgroundColor = bHasHiddenMember ? colors.selectionBorder : aFaceColor;

  ctx.fillStyle = colors.buttonLine;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = aBackgroundColor;
  ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);

  // the arrowhead
  const aArrowColor = bHasHiddenMember ? '#ffffff' : colors.buttonText;
  ctx.fillStyle = aArrowColor;
  const cx = r.x + Math.trunc(r.w / 2), cy = r.y + Math.trunc(r.h / 2);
  const aw = 4 * fScaleFactor, ah = 2 * fScaleFactor;
  ctx.beginPath();
  ctx.moveTo(cx - aw, cy - ah);
  ctx.lineTo(cx + aw, cy - ah);
  ctx.lineTo(cx, cy + ah);
  ctx.closePath();
  ctx.fill();

  if (bHasHiddenMember) {
    // tiny little box to display in presence of hidden member(s).
    ctx.fillRect(r.x + r.w - 5 * fScaleFactor, r.y + r.h - 5 * fScaleFactor, 3 * fScaleFactor, 3 * fScaleFactor);
  }
}

/** The AutoFilter buttons, the pivot tables' field buttons and the validity list's button of the visible rows (DrawButtons). */
function DrawButtons(ctx: ScRenderContext, rViewData: ScViewData, eWhich: ScSplitPos, nX1: SCCOL, nX2: SCCOL, rTabInfo: ScTableInfo, nPaneX: number, nPaneY: number, colors: ScGridColors, aListValPos: { nCol: SCCOL; nRow: SCROW } | null, pMeasurer: TextMeasurer): void {
  const rDoc = rViewData.GetDocument();
  const nTab = rViewData.CurrentTabForData();
  let pDBData: ScDBData | null = null;
  let pQueryParam: ScQueryParam | null = null;

  const pRowInfo = rTabInfo.mpRowInfo;
  const nArrCount = rTabInfo.mnArrCount;

  for (let nArrY = 1; nArrY + 1 < nArrCount; nArrY++) {
    const pThisRowInfo = pRowInfo[nArrY]!;
    if (pThisRowInfo.bAutoFilter && pThisRowInfo.bChanged) {
      const nRow = pThisRowInfo.nRowNo;

      for (let nCol = nX1; nCol <= nX2; nCol++) {
        const pInfo = pThisRowInfo.cellInfo(nCol);
        //if several columns merged on a row, there should be only one auto button at the end of the columns.
        //if several rows merged on a column, the button may be in the middle, so "!pInfo->bVOverlapped" should not be used
        if (pInfo.bAutoFilter && !pInfo.bHOverlapped) {
          let bNewData = true;
          if (pDBData) {
            const a = pDBData.GetAreaVars();
            if (nCol >= a.nCol1 && nCol <= a.nCol2 && nRow >= a.nRow1 && nRow <= a.nRow2) bNewData = false;
          }
          if (bNewData) {
            pDBData = rDoc.GetDBAtCursor(nCol, nRow, nTab, ScDBDataPortion.AREA);
            pQueryParam = pDBData ? pDBData.GetQueryParam() : new ScQueryParam();
            // (can also be part of DataPilot table)
          }

          let bArrowState = false;
          if (pQueryParam && pQueryParam.bInplace) {
            const nCount = pQueryParam.GetEntryCount();
            for (let nQuery = 0; nQuery < nCount; ++nQuery) {
              //  Do no restrict to EQUAL here
              //  (Column head should become blue also when ">1")
              const rEntry = pQueryParam.GetEntry(nQuery);
              if (rEntry.bDoQuery && rEntry.nField === nCol) {
                bArrowState = true;
                break;
              }
            }
          }

          const r = GetAutoFilterButtonRect(rViewData, nCol, nRow, eWhich);
          drawPopupButton(ctx, { x: r.x + nPaneX, y: r.y + nPaneY, w: r.w, h: r.h }, bArrowState, colors);
        }
      }
    }

    if ((pThisRowInfo.bPivotToggle || pThisRowInfo.bPivotButton) && pThisRowInfo.bChanged) {
      const nRow = pThisRowInfo.nRowNo;
      for (let nCol = nX1; nCol <= nX2; nCol++) {
        const pInfo = pThisRowInfo.cellInfo(nCol);
        if (pInfo.bHOverlapped || pInfo.bVOverlapped) continue;

        const aScrPos = rViewData.GetScrPos(nCol, nRow, eWhich, true);
        const { rSizeXPix: nSizeX, rSizeYPix: nSizeY } = rViewData.GetMergeSizePixel(nCol, nRow);
        const aBox = { x: aScrPos.X + nPaneX, y: aScrPos.Y + nPaneY, w: nSizeX - 1, h: nSizeY - 1 };

        const bDrawToggle = pInfo.bPivotCollapseButton || pInfo.bPivotExpandButton;
        const aStr = bDrawToggle ? '' : rDoc.GetString(nCol, nRow, nTab);
        const nIndent = rDoc.GetAttr(nCol, nRow, nTab, 'ATTR_INDENT');
        // ScDPFieldButton::draw; DataPilot popup is always right-aligned for now
        if (pInfo.bPivotButton) drawBaseButton(ctx, rViewData, aBox, aStr, colors, pMeasurer);
        if (pInfo.bPivotPopupButton || pInfo.bPivotPopupButtonMulti) {
          const r = GetPopupBoundingBox(aBox.x, aBox.y, aBox.w, aBox.h, rViewData.GetZoomY());
          drawPopupButton(ctx, r, pInfo.bFilterActive, colors);
        }
        if (bDrawToggle) drawToggleButton(ctx, aBox, pInfo.bPivotCollapseButton, nIndent, rViewData.GetZoomY());
      }
    }

    if (aListValPos && pThisRowInfo.nRowNo === aListValPos.nRow && pThisRowInfo.bChanged) {
      const r = GetListValButtonRect(rViewData, aListValPos.nCol, aListValPos.nRow, eWhich);
      drawPopupButton(ctx, { x: r.x + nPaneX, y: r.y + nPaneY, w: r.w, h: r.h }, false, colors);
    }
  }
}

/** The field button of a pivot table: the face, a light and a shadow border and the field's name
    in the default cell font (ScDPFieldButton::draw with mbBaseButton). */
function drawBaseButton(ctx: ScRenderContext, rViewData: ScViewData, r: { x: number; y: number; w: number; h: number }, aText: string, colors: ScGridColors, pMeasurer: TextMeasurer): void {
  // Background
  ctx.fillStyle = colors.buttonFace;
  ctx.fillRect(r.x, r.y, r.w + 1, r.h + 1);
  // Border lines
  ctx.fillStyle = '#ffffff'; // GetLightColor
  ctx.fillRect(r.x, r.y, 1, r.h);
  ctx.fillRect(r.x, r.y, r.w, 1);
  ctx.fillStyle = colors.buttonLine; // GetShadowColor
  ctx.fillRect(r.x, r.y + r.h, r.w + 1, 1);
  ctx.fillRect(r.x + r.w, r.y, 1, r.h + 1);

  // Field name, in the size of the default cell attribute (measured in twips, painted scaled).
  const rDefPattern = rViewData.GetDocument().getCellAttributeHelper().getDefaultCellAttribute();
  const aFont = { family: rDefPattern.GetItem('ATTR_FONT'), size: rDefPattern.GetItem('ATTR_FONT_HEIGHT'), bold: false, italic: false };
  const f = rViewData.GetPPTY();
  const m = pMeasurer.GetFontMetric(aFont);
  const nTHeight = (m.ascent + m.descent) * f;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w + 1, r.h + 1);
  ctx.clip();
  ctx.fillStyle = colors.buttonText;
  ctx.translate(r.x + 2, r.y + (r.h - nTHeight) / 2 + m.ascent * f); // 2 = Margin
  ctx.scale(f, f);
  ctx.font = cssFont(aFont);
  ctx.fillText(aText, 0, 0);
  ctx.restore();
}

/** The expand or collapse box of a compact layout's member (ScDPFieldButton::drawToggleButton
    with getToggleBoundingBox). */
function drawToggleButton(ctx: ScRenderContext, r: { x: number; y: number; w: number; h: number }, bCollapse: boolean, nToggleIndent: number, fZoomY: number): void {
  const nMaxSize = 13; // Button max size in either dimension
  let nMargin = 3;
  let nIndent = Math.trunc(nToggleIndent / 15); // twips to pixels
  let nW = Math.min(Math.trunc(r.w / 2), nMaxSize);
  let nH = Math.min(r.h, nMaxSize);
  nIndent = Math.min(nIndent, r.w);
  const fZoom = fZoomY > 1.0 ? fZoomY : 1.0;
  if (fZoom > 1.0) {
    nW = Math.trunc(fZoom * (nW - 1));
    nH = Math.trunc(fZoom * (nH - 1));
    nIndent = Math.trunc(fZoom * (nIndent - 1));
    nMargin = Math.trunc(fZoom * (nMargin - 1));
  }
  const x = r.x + nIndent - nW + nMargin;
  const y = r.y + Math.trunc(r.h / 2) - Math.trunc(nH / 2) + nMargin;
  const w = nW - nMargin - 1, h = nH - nMargin - 1;

  // Background & outer black border
  ctx.fillStyle = '#000000';
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);
  const cx = x + Math.trunc(w / 2), cy = y + Math.trunc(h / 2);
  ctx.fillRect(x + 2, cy, w - 4, 1);
  if (!bCollapse) ctx.fillRect(cx, y + 2, 1, h - 4);
}

/** The validity list button's box, next to the cell's right edge (GetListValButtonRect). */
export function GetListValButtonRect(rViewData: ScViewData, nCol: SCCOL, nRow: SCROW, eWhich: ScSplitPos): { x: number; y: number; w: number; h: number } {
  const aPos = rViewData.GetScrPos(nCol, nRow, eWhich, true);
  const { rSizeXPix: nSizeX, rSizeYPix: nSizeY } = rViewData.GetMergeSizePixel(nCol, nRow);
  // the button is a square of the row's height (at most 18 pixels) beside the cell
  const nBtnSize = Math.min(nSizeY, 18);
  return { x: aPos.X + nSizeX, y: aPos.Y + nSizeY - nBtnSize, w: nBtnSize, h: nBtnSize };
}

/** A context that draws nothing (for laying the strings out before the grid is drawn). */
function NullContext(): ScRenderContext {
  const nop = () => {};
  return {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    save: nop, restore: nop, beginPath: nop, closePath: nop, rect: nop, clip: nop, fill: nop, stroke: nop, moveTo: nop, lineTo: nop,
    fillRect: nop, fillText: nop, translate: nop, scale: nop, rotate: nop, setLineDash: nop,
  };
}

/** The colours of note captions: the fill (svtools::CALCNOTESBACKGROUND), the line and the shadow (COL_GRAY). */
export const NOTE_COLORS = { fill: '#ffffc0', line: '#000000', shadow: '#808080', text: '#000000' };
/** The font of note captions: the default cell font (the Note drawing style takes it). */
const NOTE_FONT: FontDesc = { family: 'Liberation Sans', size: 200, bold: false, italic: false };
/** 1/100 mm in twips. */
const HMM_TO_TWIPS = 1440 / 2540;

/** A note caption in a pane's pixels: its text rectangle, its tail, and its lines of text. */
export interface ScNoteCaption {
  x: number; y: number; w: number; h: number;
  nTailX: number; nTailY: number;
  /** The text's distance to the rectangle's edges. */
  nTextDist: number;
  /** The lines (bold for the author and date of a temporary caption) and their height. */
  aLines: { text: string; bold: boolean }[];
  nLineHeight: number;
  nAscent: number;
  /** The font size in pixels. */
  nFontPx: number;
}

/** Breaks a paragraph into lines that fit nWidth twips, at spaces where possible. */
function WrapText(rText: string, aFont: FontDesc, nWidth: number, pMeasurer: TextMeasurer): string[] {
  const aLines: string[] = [];
  for (const aPara of rText.split('\n')) {
    let aLine = '';
    for (const aWord of aPara.split(/(?<= )/)) {
      if (!aLine || pMeasurer.GetTextWidth(aFont, aLine + aWord) <= nWidth) { aLine += aWord; continue; }
      aLines.push(aLine.trimEnd());
      aLine = aWord;
      // a word wider than the line breaks anywhere
      while (aLine.length > 1 && pMeasurer.GetTextWidth(aFont, aLine) > nWidth) {
        let n = aLine.length - 1;
        while (n > 1 && pMeasurer.GetTextWidth(aFont, aLine.slice(0, n)) > nWidth) n--;
        aLines.push(aLine.slice(0, n));
        aLine = aLine.slice(n);
      }
    }
    aLines.push(aLine.trimEnd());
  }
  return aLines;
}

/**
 * The caption of a cell's note in a pane (nPaneW × nPaneH pixels): a shown note's (bTemp false) is
 * SC_NOTECAPTION_WIDTH wide with its height growing with the text, placed next to the cell in the
 * sheet (ScPostIt::CreateCaptionFromInitData with the default position); a temporary one
 * (ScNoteUtil::CreateTempCaption) grows in width too, starts with the author and date, and is kept
 * inside the pane. rText replaces the note's text (the text being edited).
 */
export function GetNoteCaption(rViewData: ScViewData, eWhich: ScSplitPos, rPos: ScAddress, nPaneW: number, nPaneH: number, pMeasurer: TextMeasurer, bTemp: boolean, rText?: string, formatDate?: (rDate: string) => string): ScNoteCaption | null {
  const rDoc = rViewData.GetDocument();
  const pNote = rDoc.GetNote(rPos);
  if (!pNote && rText === undefined) return null;
  const nPPTX = rViewData.GetPPTX(), nPPTY = rViewData.GetPPTY();
  const fScale = HMM_TO_TWIPS * nPPTX;
  const hmm = (n: number) => Math.round(n * fScale);

  // the cell's rectangle (ScDrawLayer::GetCellRect with the merged area)
  const p = rViewData.GetScrPos(rPos.Col(), rPos.Row(), eWhich, true);
  const { rSizeXPix, rSizeYPix } = rViewData.GetMergeSizePixel(rPos.Col(), rPos.Row());
  const aCellRect = { Left: p.X, Top: p.Y, Right: p.X + rSizeXPix - 1, Bottom: p.Y + rSizeYPix - 1 };

  // the text
  const aLines: { text: string; bold: boolean }[] = [];
  let aText = rText ?? pNote!.GetText();
  const nTextDist = hmm(SC_NOTECAPTION_TEXTDIST);
  let nWidth: number;
  const aBoldFont = { ...NOTE_FONT, bold: true };
  if (bTemp) {
    // adjust caption size to text size
    const nVisW = nPaneW - 2 * hmm(SC_NOTECAPTION_BORDERDIST_TEMP);
    const nMaxWidth = Math.min(nVisW * 2 / 3, hmm(SC_NOTECAPTION_MAXWIDTH_TEMP));
    const nMaxText = Math.max(1, (nMaxWidth - 2 * nTextDist) / nPPTX);
    // Office.Calc/Content/Display/NoteAuthor: the author and date in bold, then a rule
    const aUser = pNote ? pNote.GetAuthor() + (pNote.GetDate() ? ', ' + (formatDate ? formatDate(pNote.GetDate()) : pNote.GetDate()) : '') : '';
    const aUserLines = aUser ? WrapText(aUser, aBoldFont, nMaxText, pMeasurer) : [];
    if (aUser) aText = '--------\n' + aText;
    const aTextLines = WrapText(aText, NOTE_FONT, nMaxText, pMeasurer);
    let nMax = 0;
    for (const l of aUserLines) nMax = Math.max(nMax, pMeasurer.GetTextWidth(aBoldFont, l));
    for (const l of aTextLines) nMax = Math.max(nMax, pMeasurer.GetTextWidth(NOTE_FONT, l));
    nWidth = Math.min(nMaxWidth, Math.max(hmm(SC_NOTECAPTION_WIDTH), Math.ceil(nMax * nPPTX) + 2 * nTextDist + 1));
    for (const l of aUserLines) aLines.push({ text: l, bold: true });
    for (const l of aTextLines) aLines.push({ text: l, bold: false });
  } else {
    nWidth = hmm(SC_NOTECAPTION_WIDTH);
    for (const l of WrapText(aText, NOTE_FONT, Math.max(1, (nWidth - 2 * nTextDist) / nPPTX), pMeasurer)) aLines.push({ text: l, bold: false });
  }
  const m = pMeasurer.GetFontMetric(NOTE_FONT);
  const nLineHeight = Math.ceil((m.ascent + m.descent) * nPPTY);
  const nTextHeight = aLines.length * nLineHeight + 2 * nTextDist;
  const nHeight = bTemp ? nTextHeight : Math.max(hmm(SC_NOTECAPTION_HEIGHT), nTextHeight);

  const aCreator = new ScCaptionCreator(aCellRect, rDoc.IsLayoutRTL(rPos.Tab()), nWidth, nHeight, false, fScale);
  if (bTemp) {
    // move caption into visible area
    const d = hmm(SC_NOTECAPTION_BORDERDIST_TEMP);
    aCreator.AutoPlaceCaption({ Left: d, Top: d, Right: nPaneW - 1 - d, Bottom: nPaneH - 1 - d });
  } else {
    // the page: from the sheet's first cell
    const nLeft = -rViewData.GetColPixelOffset(rViewData.GetPosX(WhichH(eWhich))), nTop = -rViewData.GetRowPixelOffset(rViewData.GetPosY(WhichV(eWhich)));
    aCreator.AutoPlaceCaption({ Left: nLeft, Top: nTop, Right: nLeft + 0x3fffffff, Bottom: nTop + 0x3fffffff });
  }
  const r = aCreator.maCaptRect;
  return {
    x: r.Left, y: r.Top, w: r.Right - r.Left + 1, h: r.Bottom - r.Top + 1, nTailX: aCreator.maTailPos.X, nTailY: aCreator.maTailPos.Y,
    nTextDist, aLines, nLineHeight, nAscent: Math.round(m.ascent * nPPTY), nFontPx: NOTE_FONT.size * nPPTY,
  };
}

/** Paints a caption: its tail line with the arrow at the cell, the shadow, the box and the text. */
export function PaintNoteCaption(ctx: ScRenderContext, c: ScNoteCaption, nOffX: number, nOffY: number, fScale: number, bText = true): void {
  const x = c.x + nOffX, y = c.y + nOffY;
  const tx = c.nTailX + nOffX, ty = c.nTailY + nOffY;
  // the tail from the nearest point of the box (SdrCaptionEscDir::BestFit)
  const sx = Math.min(Math.max(tx, x), x + c.w - 1), sy = Math.min(Math.max(ty, y + Math.min(c.h / 2, 10)), y + c.h - 1);
  ctx.save();
  ctx.strokeStyle = NOTE_COLORS.line;
  ctx.fillStyle = NOTE_COLORS.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(sx + 0.5, sy + 0.5);
  ctx.lineTo(tx + 0.5, ty + 0.5);
  ctx.stroke();
  // the line start: a triangle 200 (1/100 mm) wide at the tail
  const nArrow = Math.max(4, 200 * fScale);
  const a = Math.atan2(sy - ty, sx - tx);
  ctx.beginPath();
  ctx.moveTo(tx + 0.5, ty + 0.5);
  ctx.lineTo(tx + 0.5 + Math.cos(a + 0.33) * nArrow * 1.5, ty + 0.5 + Math.sin(a + 0.33) * nArrow * 1.5);
  ctx.lineTo(tx + 0.5 + Math.cos(a - 0.33) * nArrow * 1.5, ty + 0.5 + Math.sin(a - 0.33) * nArrow * 1.5);
  ctx.closePath();
  ctx.fill();
  // the shadow and the box
  const nShadow = Math.max(1, Math.round(SC_NOTECAPTION_SHADOWDIST * fScale));
  ctx.fillStyle = NOTE_COLORS.shadow;
  ctx.fillRect(x + nShadow, y + nShadow, c.w, c.h);
  ctx.fillStyle = NOTE_COLORS.fill;
  ctx.fillRect(x, y, c.w, c.h);
  ctx.beginPath();
  ctx.rect(x + 0.5, y + 0.5, c.w - 1, c.h - 1);
  ctx.stroke();
  if (bText) {
    ctx.beginPath();
    ctx.rect(x, y, c.w, c.h);
    ctx.clip();
    ctx.fillStyle = NOTE_COLORS.text;
    let nBase = y + c.nTextDist + c.nAscent;
    for (const l of c.aLines) {
      ctx.font = cssFont({ ...NOTE_FONT, size: c.nFontPx, bold: l.bold });
      ctx.fillText(l.text, x + c.nTextDist, nBase);
      nBase += c.nLineHeight;
    }
  }
  ctx.restore();
}

/** The captions of the shown notes near the pane's cells, and the temporary caption. */
function DrawNoteCaptions(ctx: ScRenderContext, rViewData: ScViewData, eWhich: ScSplitPos, nX1: SCCOL, nY1: SCROW, nX2: SCCOL, nY2: SCROW,
  nPaneX: number, nPaneY: number, nPaneW: number, nPaneH: number, pMeasurer: TextMeasurer, o: ScGridWindowOverlays): void {
  const rDoc = rViewData.GetDocument();
  const nTab = rViewData.CurrentTabForData();
  const fScale = HMM_TO_TWIPS * rViewData.GetPPTX();
  if (!rDoc.HasTabNotes(nTab) && !o.noteEdit) return;
  const aNotes: NoteEntry[] = [];
  // the notes whose captions may reach into the pane (a caption is next to its cell)
  rDoc.GetNotesInRange(new ScRangeList(new ScRange(Math.max(0, nX1 - 8), Math.max(0, nY1 - 30), nTab, nX2, nY2, nTab)), aNotes);
  for (const e of aNotes) {
    if (!e.mpNote.IsCaptionShown() || (o.noteEdit && o.noteEdit.equals(e.maPos)) || rDoc.ColHidden(e.maPos.Col(), nTab) || rDoc.RowHidden(e.maPos.Row(), nTab)) continue;
    const c = GetNoteCaption(rViewData, eWhich, e.maPos, nPaneW, nPaneH, pMeasurer, false);
    if (c) PaintNoteCaption(ctx, c, nPaneX, nPaneY, fScale);
  }
  if (o.noteEdit && o.noteEdit.Tab() === nTab) {
    const c = GetNoteCaption(rViewData, eWhich, o.noteEdit, nPaneW, nPaneH, pMeasurer, false, o.noteEditText ?? '');
    if (c) PaintNoteCaption(ctx, c, nPaneX, nPaneY, fScale, false);
  }
  const t = o.noteOverlay;
  if (t && t.Tab() === nTab && !(o.noteEdit && o.noteEdit.equals(t)) && !rDoc.GetNote(t)?.IsCaptionShown()) {
    const c = GetNoteCaption(rViewData, eWhich, t, nPaneW, nPaneH, pMeasurer, true, undefined, o.formatNoteDate);
    if (c) PaintNoteCaption(ctx, c, nPaneX, nPaneY, fScale);
  }
}

/** What a chart of the document needs to be painted: the measurer and the document's number formatter. */
export function ScChartEnvironment(rDoc: ScDocument, pMeasurer: TextMeasurer): ChartViewEnvironment {
  const lang = rDoc.GetDefPattern().GetItem('ATTR_LANGUAGE_FORMAT') || 'en-US';
  return {
    pMeasurer,
    fnFormat: (v, sFormat) => GetOutputString(v, sFormat === 'percent' ? '0%' : sFormat || 'General', lang).text,
  };
}

/** A shape's text font: the drawing layer's default (12pt, ScDrawLayer's pool default). */
const SHAPE_TEXT_FONT: FontDesc = { family: 'Liberation Sans', size: 240, bold: false, italic: false };

/** The drawing objects of a layer (DrawRedraw; SC_LAYER_FRONT also paints the other layers but the back and hidden ones). */
export function DrawRedraw(ctx: ScRenderContext, rDrawView: ScDrawView, eWhich: ScSplitPos, nPaneX: number, nPaneY: number, nLayer: number, pMeasurer: TextMeasurer,
  rViewData: ScViewData, fnGraphic?: (g: SdrGraphic) => CanvasImageSource | null): void {
  const pPage = rDrawView.GetPage();
  if (!pPage || !pPage.GetObjCount()) return;
  rViewData.GetDocument().SetDrawPageSize(rViewData.CurrentTabForData());
  for (const pObj of pPage) {
    const bBack = pObj.GetLayer() === SC_LAYER_BACK;
    if ((nLayer === SC_LAYER_BACK) !== bBack || !rDrawView.IsObjectShown(pObj)) continue;
    const r = rDrawView.LogicRectToPixel(pObj.GetLogicRect(), eWhich);
    PaintSdrObject(ctx, pObj, nPaneX + r.x, nPaneY + r.y, r.w, r.h, rViewData.GetPPTX(), pMeasurer, fnGraphic, rViewData.GetDocument());
  }
}

/**
 * An object in a rectangle of pixels: a graphic scaled to it, a shape (SdrObjCustomShape's
 * primitives, sized in twips so that its line widths follow the zoom) with its text centred.
 */
export function PaintSdrObject(ctx: ScRenderContext, pObj: SdrObject, x: number, y: number, w: number, h: number, nPPTX: number, pMeasurer: TextMeasurer | null,
  fnGraphic?: (g: SdrGraphic) => CanvasImageSource | null, rDoc?: ScDocument): void {
  const c2d = ctx as unknown as CanvasRenderingContext2D;
  if (pObj.IsChart()) {
    // SdrOle2Obj: the chart laid out for the object's size (its visual area follows the object)
    const r = pObj.GetLogicRect();
    if (pMeasurer && rDoc) PaintChart(ctx as unknown as ChartRenderContext, pObj.mpChart!, x, y, w, h, { Width: r.GetWidth(), Height: r.GetHeight() }, ScChartEnvironment(rDoc, pMeasurer));
    return;
  }
  if (pObj.GetObjIdentifier() === SdrObjKind.Graphic && pObj.mpGraphic) {
    const img = fnGraphic?.(pObj.mpGraphic) ?? null;
    if (img && typeof c2d.drawImage === 'function') c2d.drawImage(img, x, y, w, h);
    else {
      // still loading, or a format the browser cannot show: a grey placeholder
      ctx.fillStyle = '#e9ecef';
      ctx.fillRect(x, y, w, h);
    }
    return;
  }
  const pShape = pObj.mpShape;
  if (!pShape) return;
  const r = pObj.GetLogicRect();
  const nTwW = Math.max(1, convertMm100ToTwip(r.GetWidth())), nTwH = Math.max(1, convertMm100ToTwip(r.GetHeight()));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / nTwW || nPPTX, h / nTwH || nPPTX);
  PaintShape(c2d, pShape, 0, 0, nTwW, nTwH, { fnGraphic });
  if (pObj.maText && pMeasurer) PaintShapeText(ctx, pObj.maText, pShape.m_eTextVertAdjust ?? 'center', nTwW, nTwH, pMeasurer);
  ctx.restore();
}

/** The text of a shape: its paragraphs centred in it (SdrTextObj's default text frame), in twips. */
function PaintShapeText(ctx: ScRenderContext, rText: string, eVert: 'top' | 'center' | 'bottom', nW: number, nH: number, pMeasurer: TextMeasurer): void {
  const nDist = 142; // the text distances, 250 (1/100 mm)
  const aLines: string[] = [];
  for (const para of rText.split('\n')) aLines.push(...WrapText(para, SHAPE_TEXT_FONT, Math.max(1, nW - 2 * nDist), pMeasurer));
  const m = pMeasurer.GetFontMetric(SHAPE_TEXT_FONT);
  const nLine = m.ascent + m.descent;
  const nTotal = aLines.length * nLine;
  let nY = eVert === 'top' ? nDist : eVert === 'bottom' ? nH - nDist - nTotal : (nH - nTotal) / 2;
  ctx.font = cssFont(SHAPE_TEXT_FONT);
  ctx.fillStyle = '#000000';
  for (const l of aLines) {
    ctx.fillText(l, (nW - pMeasurer.GetTextWidth(SHAPE_TEXT_FONT, l)) / 2, nY + m.ascent);
    nY += nLine;
  }
}

/** The marked objects' frames and handles, the anchor of a cell anchored one, and a dragged rectangle. */
function DrawMarks(ctx: ScRenderContext, rDrawView: ScDrawView, eWhich: ScSplitPos, nPaneX: number, nPaneY: number, colors: ScGridColors,
  aDrag: { x: number; y: number; w: number; h: number } | null): void {
  if (aDrag) {
    ctx.save();
    ctx.strokeStyle = colors.selectionBorder;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.rect(nPaneX + Math.round(aDrag.x) + 0.5, nPaneY + Math.round(aDrag.y) + 0.5, Math.round(aDrag.w), Math.round(aDrag.h));
    ctx.stroke();
    ctx.restore();
  }
  for (const pObj of rDrawView.GetMarkedObjectList()) {
    if (!rDrawView.IsObjectShown(pObj)) continue;
    const r = rDrawView.LogicRectToPixel(pObj.GetSnapRect(), eWhich);
    ctx.save();
    ctx.strokeStyle = colors.selectionBorder;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.rect(nPaneX + Math.round(r.x) + 0.5, nPaneY + Math.round(r.y) + 0.5, Math.round(r.w), Math.round(r.h));
    ctx.stroke();
    ctx.restore();
    // the anchor: a small anchor at the start cell's top left (ScDrawView::AddCustomHdl, ScGridWindow's anchor handle)
    const pData = ScDrawLayer.GetObjData(pObj);
    if (pData && pData.maStart.IsValid()) {
      const p = rDrawView.LogicToPixel(ScDrawLayer.GetCellRect(rDrawView.GetDoc(), pData.maStart, true).Left(), ScDrawLayer.GetCellRect(rDrawView.GetDoc(), pData.maStart, true).Top(), eWhich);
      DrawAnchor(ctx, nPaneX + p.x, nPaneY + p.y, colors.selectionBorder);
    }
  }
  for (const h of rDrawView.GetHdlList(eWhich)) {
    const hx = nPaneX + Math.round(h.nX), hy = nPaneY + Math.round(h.nY);
    ctx.fillStyle = colors.handle;
    ctx.fillRect(hx - SDR_HDL_SIZE, hy - SDR_HDL_SIZE, 2 * SDR_HDL_SIZE + 1, 2 * SDR_HDL_SIZE + 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(hx - SDR_HDL_SIZE + 1, hy - SDR_HDL_SIZE + 1, 2 * SDR_HDL_SIZE - 1, 2 * SDR_HDL_SIZE - 1);
  }
}

/** Maps a position of the shown sheet in twips to a pane's pixels. */
function TwipsToPixel(rViewData: ScViewData, eWhich: ScSplitPos): (nTwipsX: number, nTwipsY: number) => { x: number; y: number } {
  const rDoc = rViewData.GetDocument(), nTab = rViewData.CurrentTabForData();
  const nSign = rDoc.IsLayoutRTL(nTab) ? -1 : 1;
  return (tx, ty) => {
    const nCol = rDoc.GetColForWidth(nTab, Math.max(0, Math.floor(tx))), nRow = rDoc.GetRowForHeight(nTab, Math.max(0, Math.floor(ty)));
    const p = rViewData.GetScrPos(nCol, nRow, eWhich, true);
    return { x: p.X + nSign * (tx - rDoc.GetColOffset(nCol, nTab)) * rViewData.GetPPTX(), y: p.Y + (ty - rDoc.GetRowOffset(nRow, nTab)) * rViewData.GetPPTY() };
  };
}

/** ScDetectiveFunc::GetDrawPos with DrawPosMode::DetectiveArrow, in twips. */
const DetectiveArrowPos = (rDoc: ScDocument, a: ScAddress, nTab: number) => ({
  tx: rDoc.GetColOffset(a.Col(), nTab) + rDoc.GetColWidth(a.Col(), nTab) / 4,
  ty: rDoc.GetRowOffset(a.Row(), nTab) + rDoc.GetRowHeight(a.Row(), nTab) / 2,
});

const HITPIX = 2; // hit tolerance in pixels (ScDrawView's SetHitTolerancePixel)

/**
 * FuSelection::TestDetective: where a double-click at a position of the pane goes along the
 * Detective's arrow there: to its farther end, or, with the cursor at one end, to the other. null
 * without an arrow; arrows from or to other sheets are not followed.
 */
export function TestDetective(rViewData: ScViewData, eWhich: ScSplitPos, x: number, y: number): ScAddress | null {
  const rDoc = rViewData.GetDocument(), nTab = rViewData.CurrentTabForData();
  const toPixel = TwipsToPixel(rViewData, eWhich);
  for (const o of GetDetectiveObjects(rDoc, nTab)) {
    if (o.kind !== 'arrow' || !o.aStart || !o.aEnd) continue; // IsNonAlienArrow
    const s = DetectiveArrowPos(rDoc, o.aStart, nTab), e = DetectiveArrowPos(rDoc, o.aEnd, nTab);
    const a = toPixel(s.tx, s.ty), b = toPixel(e.tx, e.ty);
    const nLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (!nLen) continue;
    // the distance from the line, widened at its ends by the circle and the arrowhead (see DrawDetective)
    const px = (n: number) => convertMm100ToTwip(n) * rViewData.GetPPTX();
    const t = Math.min(nLen, Math.max(0, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / nLen));
    const nDist = Math.hypot(x - (a.x + ((b.x - a.x) * t) / nLen), y - (a.y + ((b.y - a.y) * t) / nLen));
    const nHead = nLen - t < px(300) ? (px(100) * (nLen - t)) / px(300) : 0;
    const bHit = nDist <= HITPIX + Math.max(o.bArea ? px(25) : 0, nHead) || Math.hypot(x - a.x, y - a.y) <= px(100) + HITPIX;
    if (!bHit) continue;

    const Diff = (p: { x: number; y: number }) => Math.abs(x - p.x) + Math.abs(y - p.y);
    let bStart = Diff(a) > Diff(b);
    const nCurX = rViewData.GetCurX(), nCurY = rViewData.GetCurY();
    if (nCurX === o.aStart.Col() && nCurY === o.aStart.Row()) bStart = false;
    else if (nCurX === o.aEnd.Col() && nCurY === o.aEnd.Row()) bStart = true;
    return bStart ? o.aStart : o.aEnd;
  }
  return null;
}

/**
 * The Detective's objects of a sheet, with the sizes ScDetectiveFunc and ScDetectiveData give them
 * (in 1/100 mm). fnToPixel maps a position of the sheet in twips, counted from its first column.
 */
export function DrawDetective(ctx: ScRenderContext, rDoc: ScDocument, nTab: number, nPPTX: number, colors: { detective: string; detectiveError: string },
  fnToPixel: (nTwipsX: number, nTwipsY: number) => { x: number; y: number }): void {
  const aObjects = GetDetectiveObjects(rDoc, nTab);
  if (!aObjects.length) return;
  const mm = convertMm100ToTwip;
  const arrowPos = (a: ScAddress) => DetectiveArrowPos(rDoc, a, nTab);
  const polygon = (aPoints: readonly { x: number; y: number }[]) => {
    ctx.beginPath();
    aPoints.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  };
  const ellipse = (x: number, y: number, rx: number, ry: number) =>
    polygon(Array.from({ length: 48 }, (_, i) => ({ x: x + rx * Math.cos((i * Math.PI) / 24), y: y + ry * Math.sin((i * Math.PI) / 24) })));
  ctx.save();
  ctx.setLineDash([]);
  for (const o of aObjects) {
    if (o.kind === 'box') {
      const a = fnToPixel(rDoc.GetColOffset(o.aRef.aStart.Col(), nTab), rDoc.GetRowOffset(o.aRef.aStart.Row(), nTab));
      const b = fnToPixel(rDoc.GetColOffset(o.aRef.aEnd.Col() + 1, nTab), rDoc.GetRowOffset(o.aRef.aEnd.Row() + 1, nTab));
      ctx.strokeStyle = colors.detective;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(Math.min(a.x, b.x), a.y, Math.abs(b.x - a.x), b.y - a.y);
      ctx.stroke();
      continue;
    }
    if (o.kind === 'circle') {
      const r = ScDrawLayer.GetCellRect(rDoc, o.aPos, true); // the whole merged area
      const nLeft = rDoc.GetColOffset(o.aPos.Col(), nTab), nTop = rDoc.GetRowOffset(o.aPos.Row(), nTab);
      const a = fnToPixel(nLeft - mm(250), nTop - mm(70)), b = fnToPixel(nLeft + mm(r.GetWidth() + 250), nTop + mm(r.GetHeight() + 70));
      ctx.strokeStyle = colors.detectiveError;
      ctx.lineWidth = Math.max(1, mm(55) * nPPTX);
      ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2);
      ctx.stroke();
      continue;
    }
    const s = o.aStart ? arrowPos(o.aStart) : arrowPos(o.aEnd!), e = o.aEnd ? arrowPos(o.aEnd) : arrowPos(o.aStart!);
    if (!o.aStart) { // from another sheet
      s.tx -= mm(1000);
      s.ty -= mm(1000);
      if (s.tx < 0) s.tx += mm(2000);
      if (s.ty < 0) s.ty += mm(2000);
    } else if (!o.aEnd) { // to another sheet
      e.tx += mm(1000);
      e.ty -= mm(1000);
      if (e.ty < 0) e.ty += mm(2000);
    }
    const a = fnToPixel(s.tx, s.ty), b = fnToPixel(e.tx, e.ty);
    const nLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (!nLen) continue;
    const ux = (b.x - a.x) / nLen, uy = (b.y - a.y) / nLen;
    const px = (n: number) => mm(n) * nPPTX;
    /** A point n1 back from the end b (or from p) and n2 to its side. */
    const at = (p: { x: number; y: number }, n1: number, n2: number) => ({ x: p.x - ux * n1 - uy * n2, y: p.y - uy * n1 + ux * n2 });
    const square = (p: { x: number; y: number }, n1: number) => { const w = px(300); polygon([at(p, n1, -w / 2), at(p, n1, w / 2), at(p, n1 + w, w / 2), at(p, n1 + w, -w / 2)]); ctx.fill(); };
    ctx.strokeStyle = ctx.fillStyle = o.bRed ? colors.detectiveError : colors.detective;
    ctx.lineWidth = Math.max(1, o.bArea ? px(50) : 0);
    // the line stops inside its end, whose tip is at the position
    const aLineEnd = at(b, Math.min(nLen, px(200)), 0);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(aLineEnd.x, aLineEnd.y);
    ctx.stroke();
    if (o.aStart) { ellipse(a.x, a.y, px(100), px(100)); ctx.fill(); } else square(a, -px(150));
    if (o.aEnd) { polygon([b, at(b, px(300), px(100)), at(b, px(300), -px(100))]); ctx.fill(); } else square(b, 0);
  }
  ctx.restore();
}

/** The anchor symbol (SdrHdlKind::Anchor): a ring, a shank and arms, 11 pixels high. */
function DrawAnchor(ctx: ScRenderContext, x: number, y: number, rColor: string): void {
  ctx.save();
  ctx.fillStyle = rColor;
  ctx.fillRect(x + 4, y + 2, 3, 1);
  ctx.fillRect(x + 4, y + 4, 3, 1);
  ctx.fillRect(x + 5, y + 3, 1, 8);
  ctx.fillRect(x + 1, y + 7, 1, 2);
  ctx.fillRect(x + 9, y + 7, 1, 2);
  ctx.fillRect(x + 2, y + 9, 7, 1);
  ctx.fillRect(x + 3, y + 10, 5, 1);
  ctx.restore();
}
