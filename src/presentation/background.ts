// A slide's background in the web shell: Slide > Slide Properties' Background tab (FuPage with
// the area tab page), Slide > Set Background Image (SID_SELECT_BACKGROUND: the image stretched
// over the slide), Save Background Image (SID_SAVE_BACKGROUND) and Master Background
// (SID_DISPLAY_MASTER_BACKGROUND). As in normal view upstream, they change the current slide; a
// background set to none shows the master's again (FuPage::ApplyItemSet's mbPageBckgrdDeleted).
import { t } from '@shell/i18n.ts';
import { graphicMime, IMAGE_ACCEPT } from '@shell/graphics.ts';
import { EXT_BY_MIME } from '@lo/xmloff/source/core/xmluconv.ts';
import { FillStyle, type SdrGraphic, type SdrPageFillItems } from '@lo/svx/source/svdraw/svdobj.ts';
import * as S from '@lo/sd/inc/strings.ts';
import { sdTranslate, type Controller } from './controller.ts';

/** The fill the current slide shows (MergePageBackgroundFilling: its own, else the master's), or null. */
export function slideBackground(c: Controller): Readonly<SdrPageFillItems> | null {
  return c.slide().GetBackgroundFill();
}

/** FuPage::ApplyItemSet: the current slide's own background, as one undo action; null removes it. */
export function setSlideBackground(c: Controller, r: Readonly<SdrPageFillItems> | null): void {
  c.endTextEdit();
  const p = c.slide();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_CHANGE_PAGEFORMAT));
  p.getSdrPageProperties().ClearItem();
  if (r && r.XATTR_FILLSTYLE !== FillStyle.NONE) p.getSdrPageProperties().PutItemSet(r);
  c.doc.EndUndo();
  c.notify();
}

/** Slide > Set Background Image: an image file stretched over the slide (XFillBmpStretchItem, no tiling). */
export function selectBackground(c: Controller): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = IMAGE_ACCEPT;
  input.onchange = () => { if (input.files?.[0]) void setBackgroundImage(c, input.files[0]); };
  input.click();
}

/** The image of a file as a graphic, or null when it cannot be read (then a message says so). */
export async function readGraphic(c: Controller, file: Blob): Promise<SdrGraphic | null> {
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    return { maData: data, maMimeType: graphicMime(data, file.type) };
  } catch {
    c.setMessage(t('presentation.image.unreadable'));
    return null;
  }
}

export async function setBackgroundImage(c: Controller, file: Blob): Promise<void> {
  const g = await readGraphic(c, file);
  if (g) setSlideBackground(c, { XATTR_FILLSTYLE: FillStyle.BITMAP, XATTR_FILLBITMAP: g, XATTR_FILLBMP_STRETCH: true, XATTR_FILLBMP_TILE: false });
}

/** Whether the slide shows a bitmap background (SID_SAVE_BACKGROUND's state). */
export function hasBackgroundImage(c: Controller): boolean {
  const f = slideBackground(c);
  return f?.XATTR_FILLSTYLE === FillStyle.BITMAP && !!f.XATTR_FILLBITMAP;
}

/** Slide > Save Background Image (GraphicHelper::ExportGraphic): the background's image as a file. */
export function saveBackground(c: Controller): void {
  const g = slideBackground(c)?.XATTR_FILLBITMAP;
  if (!g) return;
  c.downloadBlob(new Blob([g.maData as BlobPart], { type: g.maMimeType }), `${t('presentation.background.fileName')}.${EXT_BY_MIME[g.maMimeType] ?? 'png'}`);
}

/** Slide > Master Background: whether the master's background shows on the current slide. */
export function toggleMasterBackground(c: Controller): void {
  c.endTextEdit();
  const p = c.slide();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_CHANGE_PAGEFORMAT));
  p.SetMasterBackgroundVisible(!p.IsMasterBackgroundVisible());
  c.doc.EndUndo();
  c.notify();
}
