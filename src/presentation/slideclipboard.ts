// The slide sorter's (and slide pane's) clipboard in the web shell: Cut, Copy and Paste of slides
// (sd's slidesorter Clipboard). The slides stay in the tab (SlsClipboard.ts); the system's
// clipboard gets their text and a marker naming them (an attribute, which the browser's cleaning of
// HTML written to and read from the clipboard keeps), so that a later copy elsewhere wins.
import { escapeXml } from '@lo/xmloff/source/core/xmlparse.ts';
import { CreateSlideTransferable, GetTransferableText, type SlideTransferable } from '@lo/sd/source/ui/slidesorter/controller/SlsClipboard.ts';
import type { Controller } from './controller.ts';

let lastClip: { id: string; slides: SlideTransferable } | null = null;
const CLIP_ATTR = 'data-lo-presentation-slides';

/** Whether Cut, Copy, Paste and Select All are about slides now: the slide sorter is shown, or the slide pane has the focus. */
export const isSlideClipboard = (c: Controller): boolean => !c.slideShow && !c.isMasterView() && !c.textEdit && (c.mainView === 'sorter' || c.slidesFocused);

export function copySlides(c: Controller, d: DataTransfer, bCut: boolean): boolean {
  const slides = CreateSlideTransferable(c.doc, c.selectedSlides());
  if (!slides) return false;
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  lastClip = { id, slides };
  const text = GetTransferableText(slides);
  d.setData('text/html', `<div ${CLIP_ATTR}="${id}">${text.split('\n').map((s) => `<p>${escapeXml(s.trimStart())}</p>`).join('')}</div>`);
  d.setData('text/plain', text);
  if (bCut && c.canDeleteSlides()) c.deleteSlides();
  return true;
}

/** Pastes slides copied here (while the clipboard still names them) after the selected ones, else at the end; false for other contents. */
export function pasteSlides(c: Controller, d: DataTransfer): boolean {
  const id = new RegExp(`${CLIP_ATTR}="([^"]+)"`).exec(d.getData('text/html'))?.[1];
  if (!id || lastClip?.id !== id) return false;
  const sel = c.selectedSlides();
  c.insertSlidesFrom(lastClip.slides, c.isMasterView() ? c.showSlideCount() : sel.length ? sel[sel.length - 1]! + 1 : c.slideCount());
  return true;
}
