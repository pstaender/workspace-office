// Hyperlinks in a presentation (DrawViewShell's SID_HYPERLINK_SETLINK, SID_EDIT_HYPERLINK,
// SID_REMOVE_HYPERLINK, SID_OPEN_HYPERLINK, SID_COPY_HYPERLINK_LOCATION): URL fields in the edited
// text (InsertURLField); without a text being edited a link goes into a new text frame. The slide
// show opens a clicked link; "#Slide 2" goes to a slide of the presentation.
import type { Controller } from './controller.ts';
import type { CommandTable } from '@shell/commands.ts';
import { t } from '@shell/i18n.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import { FindField } from '@lo/editeng/source/editeng/ContentNode.ts';
import { Point } from '@lo/tools/source/generic/gen.ts';
import { createObject } from './drawing.ts';
import { RotatePoint, UnturnPoint } from '@lo/svx/source/svdraw/svdtrans.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { IterTextObjects } from './objectpath.ts';
import { cellRotation, layoutText, positionAt } from './render.ts';
import { STR_PAGE } from '@lo/sd/inc/strings.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';

/** The link at the edited text's caret. */
export const linkAtCursor = (c: Controller): { aURL: string; aText: string } | null => c.activeEdit?.fieldAtCaret() ?? null;

/** DrawViewShell::InsertURLField */
export function insertHyperlink(c: Controller, url: string, text: string): void {
  if (!c.activeEdit) {
    // a new text frame in the middle of the slide, as wide as the slide allows
    const p = c.slide(), w = Math.round(p.GetWidth() / 2), x = Math.round((p.GetWidth() - w) / 2), y = Math.round(p.GetHeight() / 2);
    createObject(c, 'text', new Point(x, y), new Point(x + w, y + 1000));
  }
  c.activeEdit?.insertURLField(url, text || url);
  c.editChanged();
}

/** The slide a link into the presentation goes to: "#Slide 3", "#name" (GetPageByName), or null. */
export function linkedSlide(c: Controller, url: string): number | null {
  if (!url.startsWith('#')) return null;
  let sName = url.slice(1);
  try { sName = decodeURIComponent(sName); } catch { /* kept as it is */ }
  for (let i = 0; i < c.showSlideCount(); i++) if (c.showSlide(i).GetName() === sName) return i;
  const m = /^(?:page|slide|(.+?)) ?(\d+)$/i.exec(sName);
  const n = m && (!m[1] || m[1] === SdResId(STR_PAGE)) ? Number(m[2]) - 1 : -1;
  return n >= 0 && n < c.showSlideCount() ? n : null;
}

/** Opens a link: a slide of the presentation, or outside it. */
export function openURL(c: Controller, url: string): void {
  if (!url.startsWith('#')) { c.openExternalURL(url); return; }
  // PowerPoint's show actions, as LibreOffice's import keeps them
  const jump = /^#action\?jump=(\w+)$/.exec(url)?.[1];
  if (jump) {
    if (c.slideShow) {
      if (jump === 'nextslide') c.showNext();
      else if (jump === 'previousslide') c.showPrevious();
      else if (jump === 'firstslide') c.showGoTo(0);
      else if (jump === 'lastslide') c.showGoTo(c.showSlideCount() - 1);
      else if (jump === 'endshow') c.endShow();
    }
    return;
  }
  const n = linkedSlide(c, url);
  if (n === null) { c.setMessage(t('link.targetMissing', { target: url.slice(1) })); return; }
  if (c.slideShow) c.showGoTo(n);
  else { c.endTextEdit(); c.setCurrentSlide(n); }
}

/** The link at a point of a slide (1/100 mm), of its topmost object with a text there. */
export function linkAt(c: Controller, pPage: SdPage, x: number, y: number): string | null {
  const pEdited = pPage === c.slide() ? c.editedObject() : null;
  for (const pObj of [...IterTextObjects(pPage)].reverse()) {
    if (!pObj.IsVisible() || !pObj.IsTextObj() || pObj.IsEmptyPresObj()) continue;
    const paras = pObj === pEdited ? c.textEdit!.edit.paras : pObj.GetOutlinerParaObject()?.GetParagraphs() ?? [];
    if (!paras.some((p) => p.maCharAttribs?.some((a) => a.aItems.EE_FEATURE_URLFIELD))) {
      const r = pObj.GetSnapRect();
      // another object's fill covers what is below it
      if ((pObj.mpShape?.m_aFill || (pObj instanceof Cell && pObj.GetItemSet().XATTR_FILLCOLOR)) && x >= r.Left() && x <= r.Right() && y >= r.Top() && y <= r.Bottom()) return null;
      continue;
    }
    const lay = layoutText(c.measurer, c.doc, pPage, pObj, paras);
    // (where the point is in the text laid out unturned)
    const q0 = pObj instanceof Cell ? RotatePoint(new Point(Math.round(x), Math.round(y)), pObj.GetLogicRect().Center(), -cellRotation(pObj)) : UnturnPoint(new Point(Math.round(x), Math.round(y)), pObj);
    const px = q0.X() - lay.frame.Left(), py = q0.Y() - lay.frame.Top();
    const l = lay.lines.find((k) => py >= k.y - k.ascent && py <= k.y + k.descent);
    const q = l?.portions.find((k) => px >= l.x + k.x && px < l.x + k.x + k.width);
    if (!l || !q) continue;
    const pos = positionAt(c.measurer, lay, paras, px, l.y);
    const f = FindField(paras[l.nPara]!.maCharAttribs, Math.min(Math.max(pos.nIndex, q.nStart), q.nEnd - 1));
    if (f) return f.aURL;
  }
  return null;
}

const hasLink = (c: Controller) => !c.slideShow && linkAtCursor(c) !== null;
const dialog = (c: Controller) => c.setDialog('hyperlink');

export const HYPERLINK_COMMANDS: CommandTable<Controller> = {
  '.uno:HyperlinkDialog': { exec: dialog, enabled: (c) => !c.slideShow && c.mainView !== 'sorter' },
  '.uno:InsertHyperlink': { exec: dialog, enabled: (c) => !c.slideShow && c.mainView !== 'sorter' && !linkAtCursor(c) },
  '.uno:EditHyperlink': { exec: dialog, enabled: hasLink },
  '.uno:RemoveHyperlink': { exec: (c) => { c.activeEdit?.removeField(); c.editChanged(); }, enabled: hasLink },
  '.uno:CopyHyperlinkLocation': { exec: (c) => { void navigator.clipboard.writeText(linkAtCursor(c)!.aURL); }, enabled: hasLink },
  '.uno:OpenHyperlinkOnCursor': { exec: (c) => openURL(c, linkAtCursor(c)!.aURL), enabled: hasLink },
};
