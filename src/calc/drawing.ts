// Calc's drawing objects in the web shell: the decoded images the grid paints, Insert > Image
// (FuInsertGraphic with lcl_InsertGraphic), drawing a shape with the mouse (FuConstRectangle,
// FuConstCustomShape) and the shape's defaults (the drawing layer's default style).
import { GetPrefSize, ImportBitmap } from '@lo/vcl/source/graphic/Manager.ts';
import { graphicMime, IMAGE_ACCEPT } from '@shell/graphics.ts';
import { t } from '@shell/i18n.ts';
import { Point, Rectangle } from '@lo/tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind, type SdrGraphic } from '@lo/svx/source/svdraw/svdobj.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE } from '@lo/sw/inc/frmfmt.ts';
import { ScDrawLayer, convertTwipToMm100 } from '@lo/sc/source/core/data/drwlayer.ts';
import type { Controller } from './controller.ts';

/** Decoded images by graphic (a graphic's bytes are never changed, only replaced). */
const images = new WeakMap<SdrGraphic, ImageBitmap | 'pending' | 'failed'>();

/** The decoded image of a graphic, or null while it decodes (repainting when it is ready). */
export function graphicImage(c: Controller, g: SdrGraphic): ImageBitmap | null {
  const d = images.get(g);
  if (d === undefined) {
    images.set(g, 'pending');
    ImportBitmap(g.maData, g.maMimeType)
      .then((b) => { images.set(g, b); c.onRepaint(); })
      .catch(() => images.set(g, 'failed'));
    return null;
  }
  return typeof d === 'string' ? null : d;
}

/** Insert > Image: picks an image file to insert at the cursor. */
export function insertImageFromDisk(c: Controller): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = IMAGE_ACCEPT;
  input.onchange = () => { if (input.files?.[0]) void insertImageFile(c, input.files[0]); };
  input.click();
}

/**
 * lcl_InsertGraphic: the image at the cursor cell's top left in its size at 96 DPI (1:1 at 100%
 * zoom), kept on the sheet (ScLimitSizeOnDrawPage), named "Image N", anchored to the cell as the
 * Insert Image dialog's default anchor says, and marked.
 */
export async function insertImageFile(c: Controller, file: Blob): Promise<void> {
  if (c.edit) c.commitEdit('none');
  let data: Uint8Array, mime: string, size: { width: number; height: number };
  try {
    data = new Uint8Array(await file.arrayBuffer());
    mime = graphicMime(data, file.type);
    size = await GetPrefSize(data, mime);
  } catch {
    c.setMessage(t('calc.image.unreadable'));
    return;
  }
  const rDoc = c.sh.GetDocument();
  const pView = c.view.GetScDrawView();
  const nTab = c.view.GetViewData().CurrentTabForData();
  const aInsertPos = pView.GetInsertPos();
  // Rectangle(Point, Size): the right and bottom are inside
  const w = convertTwipToMm100(size.width), h = convertTwipToMm100(size.height);
  const pObj = new SdrObject(SdrObjKind.Graphic, new Rectangle(aInsertPos.X(), aInsertPos.Y(), aInsertPos.X() + w - 1, aInsertPos.Y() + h - 1));
  pObj.mpGraphic = { maData: data, maMimeType: mime };
  pObj.SetName(rDoc.InitDrawLayer().GetNewGraphicName());
  ScDrawLayer.SetCellAnchoredFromPosition(pObj, rDoc, nTab, false);
  pView.InsertObjectSafe(pObj);
  c.notify();
}

/** SID_ORIGINALSIZE: the marked graphic in its preferred size (at 96 DPI), its top left kept. */
export async function originalSize(c: Controller): Promise<void> {
  const pView = c.view.GetScDrawView();
  const pObj = pView.GetMarkedObj();
  const g = pObj?.mpGraphic;
  if (!pObj || !g) return;
  let size: { width: number; height: number };
  try { size = await GetPrefSize(g.maData, g.maMimeType); } catch { return; }
  const r = pObj.GetSnapRect();
  pView.SetMarkedObjRect(new Rectangle(r.Left(), r.Top(), r.Left() + convertTwipToMm100(size.width) - 1, r.Top() + convertTwipToMm100(size.height) - 1));
  c.notify();
}

/**
 * FuConstruct::MouseButtonUp: the shape drawn from one corner to the other (1/100 mm), with the
 * default style's fill and line; a line goes from the first point to the second (its flips say
 * which diagonal). New shapes are anchored to the page, as upstream draws them.
 */
export function createShape(c: Controller, type: string, aStart: Point, aEnd: Point): void {
  const r = Rectangle.Normalize(aStart, aEnd);
  // a click without dragging: the default size (1 cm × 1 cm, as SdrCreateView's minimum is too small)
  if (r.GetWidth() < 50 && r.GetHeight() < 50) {
    r.mnRight = r.Left() + 1000;
    r.mnBottom = r.Top() + (type === 'line' ? 0 : 1000);
  }
  const bLine = type === 'line';
  const pObj = new SdrObject(bLine ? SdrObjKind.Line : SdrObjKind.CustomShape, r);
  pObj.mpShape = {
    m_sType: type,
    m_aFill: bLine ? null : COL_DEFAULT_SHAPE_FILLING,
    m_aLine: { color: COL_DEFAULT_SHAPE_STROKE, width: 0 },
    ...(bLine && aEnd.X() < aStart.X() ? { m_bFlipH: true } : {}),
    ...(bLine && aEnd.Y() < aStart.Y() ? { m_bFlipV: true } : {}),
  };
  c.view.GetScDrawView().InsertObjectSafe(pObj);
  c.drawShape = null;
  c.notify();
}
