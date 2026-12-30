// Presentation's drawing objects in the web shell: Insert > Image (FuInsertGraphic with
// View::InsertGraphic), drawing a shape, line or text box with the mouse (FuConstructCustomShape,
// FuConstructRectangle, FuText) with the attributes those give a new object, Format > Image >
// Original Size, and the clipboard of objects (copy, cut and paste of the marked objects; pasting
// an image file or plain text). The objects' edits themselves are svx's SdrEditView's.
import { GetPrefSize } from '@lo/vcl/source/graphic/Manager.ts';
import { graphicMime, IMAGE_ACCEPT } from '@shell/graphics.ts';
import { t } from '@shell/i18n.ts';
import { escapeXml } from '@lo/xmloff/source/core/xmlparse.ts';
import { Point, Rectangle } from '@lo/tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust } from '@lo/svx/source/svdraw/svdobj.ts';
import { TakeObjNameSingul } from '@lo/svx/source/svdraw/svdedtv.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE } from '@lo/sw/inc/frmfmt.ts';
import { OutlinerMode, OutlinerParaObject } from '@lo/editeng/source/outliner/outlobj.ts';
import { STR_ExchangePaste } from '@lo/include/svx/strings.ts';
import type { Controller } from './controller.ts';
import { grownHeight } from './render.ts';
import { pasteSlides } from './slideclipboard.ts';
import { IterTextObjects } from './objectpath.ts';
import { IterNoGroups } from '@lo/svx/source/svdraw/svdogrp.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import { InsertOrReplace } from '@lo/sd/source/ui/table/tablefunction.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';

/** twips to 1/100 mm */
const twipsToMm100 = (n: number) => Math.round((n * 127) / 72);

/** Insert > Image: picks an image file to insert. */
export function insertImageFromDisk(c: Controller): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = IMAGE_ACCEPT;
  input.onchange = () => { if (input.files?.[0]) void insertImageFile(c, input.files[0]); };
  input.click();
}

/**
 * View::InsertGraphic: the image in its size at 96 DPI, around the centre of the visible part of
 * the slide, shrunk to the slide when it is larger (SdrGrafObj::AdjustToMaxRect with bShrinkOnly),
 * and marked.
 */
export async function insertImageFile(c: Controller, file: Blob): Promise<void> {
  c.endTextEdit();
  let data: Uint8Array, mime: string, size: { width: number; height: number };
  try {
    data = new Uint8Array(await file.arrayBuffer());
    mime = graphicMime(data, file.type);
    size = await GetPrefSize(data, mime);
  } catch {
    c.setMessage(t('presentation.image.unreadable'));
    return;
  }
  const pPage = c.slide();
  const center = c.visibleCenter() ?? { x: pPage.GetWidth() / 2, y: pPage.GetHeight() / 2 };
  let w = twipsToMm100(size.width), h = twipsToMm100(size.height);
  // AdjustToMaxRect: a graphic larger than the page is fitted into it
  const maxW = pPage.GetWidth() - pPage.GetLeftBorder() - pPage.GetRightBorder(), maxH = pPage.GetHeight() - pPage.GetUpperBorder() - pPage.GetLowerBorder();
  if ((w > maxW || h > maxH) && h && maxH) {
    const fGrfWH = w / h, fWinWH = maxW / maxH;
    if (fGrfWH < fWinWH) { w = Math.trunc(maxH * fGrfWH); h = maxH; } else { w = maxW; h = Math.trunc(maxW / fGrfWH); }
  }
  // the marked empty placeholder of an image takes it, fitted into its rectangle
  const pMarked = c.view.GetMarkedObj();
  const pPickObj = pMarked?.IsEmptyPresObj() && !pMarked.IsTextObj() ? pMarked : null;
  if (pPickObj && w && h) {
    const p = pPickObj.GetLogicRect(), f = Math.min(p.GetWidth() / w, p.GetHeight() / h);
    w = Math.round(w * f); h = Math.round(h * f);
    center.x = p.Center().X(); center.y = p.Center().Y();
  }
  const x = Math.round(center.x - w / 2), y = Math.round(center.y - h / 2);
  const pObj = new SdrObject(SdrObjKind.Graphic, new Rectangle(x, y, x + w - 1, y + h - 1));
  pObj.mpGraphic = { maData: data, maMimeType: mime };
  c.drawTool = null;
  InsertOrReplace(c.view, pPage, pPickObj, pObj, PresObjKind.Graphic, TakeObjNameSingul(pObj));
  c.notify();
}

/** SID_ORIGINALSIZE: the marked graphic in its preferred size (at 96 DPI), its top left kept. */
export async function originalSize(c: Controller): Promise<void> {
  const pObj = c.view.GetMarkedObj();
  const g = pObj?.mpGraphic;
  if (!pObj || !g) return;
  let size: { width: number; height: number };
  try { size = await GetPrefSize(g.maData, g.maMimeType); } catch { return; }
  const r = pObj.GetSnapRect();
  c.view.SetMarkedObjRect(new Rectangle(r.Left(), r.Top(), r.Left() + twipsToMm100(size.width) - 1, r.Top() + twipsToMm100(size.height) - 1));
  c.notify();
}

/** The default size of an object made by a click without dragging (1/100 mm). */
const DEFAULT_SIZE = 3000;

/**
 * FuConstruct::MouseButtonUp: the object drawn from one corner to the other (1/100 mm). A shape
 * gets the default drawing style's fill and line and its text centred (FuConstructCustomShape::
 * SetAttributes); a line goes from the first point to the second (its flips say which diagonal);
 * a text box (FuText) grows with its text and its text is edited at once.
 */
export function createObject(c: Controller, sType: string, aStart: Point, aEnd: Point): void {
  const r = Rectangle.Normalize(aStart, aEnd);
  const bText = sType === 'text', bLine = sType === 'line';
  const bClick = r.GetWidth() < 50 && r.GetHeight() < 50;
  if (bClick) {
    // a click without dragging: an object of the default size there (a text box as wide as the rest of the slide allows)
    r.mnRight = r.Left() + (bText ? Math.max(DEFAULT_SIZE, Math.min(4 * DEFAULT_SIZE, c.slide().GetWidth() - r.Left() - 500)) : DEFAULT_SIZE) - 1;
    r.mnBottom = r.Top() + (bLine ? 0 : bText ? 0 : DEFAULT_SIZE - 1);
  }
  let pObj: SdrObject;
  if (bText) {
    pObj = new SdrObject(SdrObjKind.Text, r);
    // FuText::ImpSetAttributesForNewTextObject: the frame grows with its text
    pObj.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: true, SDRATTR_TEXT_MINFRAMEHEIGHT: bClick ? 0 : r.GetHeight() });
  } else {
    pObj = new SdrObject(bLine ? SdrObjKind.Line : SdrObjKind.CustomShape, r);
    pObj.mpShape = {
      m_sType: sType,
      m_aFill: bLine ? null : COL_DEFAULT_SHAPE_FILLING,
      m_aLine: { color: COL_DEFAULT_SHAPE_STROKE, width: 0 },
      ...(bLine && aEnd.X() < aStart.X() ? { m_bFlipH: true } : {}),
      ...(bLine && aEnd.Y() < aStart.Y() ? { m_bFlipV: true } : {}),
    };
    if (!bLine) pObj.SetMergedItemSet({ EE_PARA_JUST: SvxAdjust.Center, SDRATTR_TEXT_VERTADJUST: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER, SDRATTR_TEXT_AUTOGROWHEIGHT: false });
  }
  c.drawTool = null;
  c.view.InsertObjectAtView(pObj, TakeObjNameSingul(pObj));
  if (bText) c.beginTextEdit(pObj, true);
  c.notify();
}

// --- the clipboard of objects ---

/** The objects last copied (clones), and the id the clipboard's HTML names them by. */
let lastClip: { id: string; objs: SdrObject[] } | null = null;
const CLIP_META = 'lo-presentation-objects';

/** Copies (or cuts) the marked objects: the objects stay in the tab, the clipboard gets their text and a marker. */
export function copyObjects(c: Controller, d: DataTransfer, bCut: boolean): boolean {
  if (c.tables.copyCells(d, bCut)) return true;
  const objs = c.view.GetMarkedObjectList();
  if (!objs.length) return false;
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  lastClip = { id, objs: objs.map((o) => o.CloneSdrObject()) };
  const text = [...IterTextObjects(objs)].map((o) => o.GetOutlinerParaObject()?.GetParagraphs().map((p) => p.aText).join('\n') ?? '').filter(Boolean).join('\n');
  d.setData('text/html', `<meta name="${CLIP_META}" content="${id}"><p>${escapeXml(text)}</p>`);
  d.setData('text/plain', text);
  if (bCut) { c.view.DeleteMarked(); c.notify(); }
  return true;
}

/**
 * Pastes: objects copied here (while the clipboard still names them) at their places, marked;
 * an image file as Insert > Image does; plain text as a new text box in the middle of the slide.
 */
export function pasteClipboard(c: Controller, d: DataTransfer): void {
  // slides copied in the slide pane or the slide sorter
  if (!c.isMasterView() && pasteSlides(c, d)) return;
  const html = d.getData('text/html');
  const id = new RegExp(`<meta name="${CLIP_META}" content="([^"]+)"`).exec(html)?.[1];
  if (id && lastClip?.id === id) {
    c.endTextEdit();
    const pPage = c.slide();
    c.doc.BegUndo(STR_ExchangePaste);
    const added = lastClip.objs.map((o) => { const n = o.CloneSdrObject(); n.SetUserCall(null); for (const x of IterNoGroups([n])) if (x instanceof SdrTableObj) x.SetSdrModel(c.doc); (c.view.GetObjList() ?? pPage).InsertObject(n); return n; });
    c.doc.SetChanged();
    c.doc.EndUndo();
    c.view.UnmarkAll();
    for (const o of added) c.view.MarkObj(o, false, true);
    c.notify();
    return;
  }
  const file = [...(d.files ?? [])].find((f) => f.type.startsWith('image/'));
  if (file) { void insertImageFile(c, file); return; }
  const text = d.getData('text/plain');
  if (!text) return;
  if (c.tables.pasteCells(text)) return;
  // a text object made of the text (SdrTextObj from the clipboard's string)
  const pPage = c.slide();
  const w = Math.round(pPage.GetWidth() / 2), x = Math.round((pPage.GetWidth() - w) / 2), y = Math.round(pPage.GetHeight() / 3);
  const pObj = new SdrObject(SdrObjKind.Text, new Rectangle(x, y, x + w - 1, y + 999));
  pObj.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: true });
  pObj.SetOutlinerParaObject(new OutlinerParaObject(text.replace(/\r\n?/g, '\n').split('\n').map((aText) => ({ aText, nDepth: -1 })), OutlinerMode.TextObject));
  const h = grownHeight(c.measurer, c.doc, pPage, pObj);
  if (h) pObj.SetLogicRect(new Rectangle(x, y, x + w - 1, y + h - 1));
  c.endTextEdit();
  c.view.InsertObjectAtView(pObj, STR_ExchangePaste);
  c.notify();
}

/** A DataTransfer for the menus' clipboard commands (navigator.clipboard). */
class MapTransfer {
  readonly m = new Map<string, string>();
  files: File[] = [];
  setData(k: string, v: string): void { this.m.set(k, v); }
  getData(k: string): string { return this.m.get(k) ?? ''; }
}

/** The last writing to the clipboard, which a paste right after it waits for. */
let pendingCopy: Promise<void> = Promise.resolve();

/** Edit > Cut and Copy from a menu (the keys stay native): of objects, or with fnCopy of slides. */
export async function copyCommand(c: Controller, bCut: boolean, fnCopy = copyObjects): Promise<void> {
  const d = new MapTransfer();
  if (!fnCopy(c, d as unknown as DataTransfer, bCut)) return;
  try {
    await (pendingCopy = navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([d.getData('text/html')], { type: 'text/html' }),
      'text/plain': new Blob([d.getData('text/plain')], { type: 'text/plain' }),
    })]));
  } catch { /* the browser refused: the objects are still in the tab's clipboard */ }
}

/** Edit > Paste from a menu. */
export async function pasteCommand(c: Controller, fnPaste: (c: Controller, d: DataTransfer) => unknown = pasteClipboard): Promise<void> {
  const d = new MapTransfer();
  await pendingCopy.catch(() => {});
  try {
    for (const item of await navigator.clipboard.read()) {
      const img = item.types.find((k) => k.startsWith('image/'));
      if (img) d.files.push(new File([await item.getType(img)], 'image', { type: img }));
      if (item.types.includes('text/html')) d.setData('text/html', await (await item.getType('text/html')).text());
      if (item.types.includes('text/plain')) d.setData('text/plain', await (await item.getType('text/plain')).text());
    }
  } catch {
    try { d.setData('text/plain', await navigator.clipboard.readText()); } catch { return; }
  }
  fnPaste(c, d as unknown as DataTransfer);
}
