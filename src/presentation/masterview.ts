// The master view in the web shell (View > Master Slide: DrawViewShell with EditMode::MasterPage):
// new, deleted and renamed slide masters, the masters of slides, their elements, and formatting a
// master's title and outline, which changes the presentation styles all its slides use.
import { PageKind, PresObjKind } from '@lo/sd/inc/pres.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import type { SdStyleItems } from '@lo/sd/source/core/stlpool.ts';
import { RemoveUnnecessaryMasterPages } from '@lo/sd/source/core/drawdoc3.ts';
import { SdMasterPagesAccess_insertNew, SdMasterPagesAccess_remove } from '@lo/sd/source/ui/unoidl/unomodel.ts';
import { AssignMasterPageToPageList } from '@lo/sd/source/ui/sidebar/DocumentHelper.ts';
import { IsStylePlaceholder, SetMasterAttributes } from '@lo/sd/source/ui/view/drawview.ts';
import { RenameMasterPage } from '@lo/sd/source/ui/view/drviewsb.ts';
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import type { EditCharItems } from '@lo/editeng/source/editeng/ContentNode.ts';
import type { EditParaItems } from '@lo/editeng/source/outliner/outlobj.ts';
import type { SvxNumRule } from '@lo/editeng/source/items/numitem.ts';
import type { SvxFieldData } from '@lo/editeng/source/items/flditem.ts';
import * as S from '@lo/sd/inc/strings.ts';
import { sdTranslate, type Controller } from './controller.ts';

export const isStylePlaceholder = IsStylePlaceholder;

/** A change of formatting: the items, or a function of what a paragraph's characters have (Grow and Shrink). */
type StyleChange = Readonly<EditCharItems> | EditParaItems | ((r: Readonly<EditCharItems>, nPara: number, pObj: SdrObject) => EditCharItems);

/**
 * Puts formatting into the presentation styles of the edited title or outline of a master page (an
 * outline's by the levels of the selected paragraphs), or of the marked ones; nothing elsewhere.
 */
export function setMasterStyles(c: Controller, r: StyleChange): void {
  if (!c.isMasterView()) return;
  const p = c.slide();
  const e = c.textEdit;
  const objs = e ? [c.editedObject()].filter((o) => o !== null) : c.view.GetMarkedObjectList();
  const own = objs.filter((o) => IsStylePlaceholder(p, o));
  if (!own.length) return;
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_CHANGE_PRES_OBJECT).replace('$', sdTranslate(p.GetPresObjKind(own[0]!) === PresObjKind.Outline ? S.STR_PSEUDOSHEET_OUTLINE : S.STR_PSEUDOSHEET_TITLE)));
  for (const o of own) {
    let aLevels: number[] | null = null;
    if (e) {
      const [a, b] = e.edit.selection();
      aLevels = e.edit.paras.slice(a.nPara, b.nPara + 1).map((x) => Math.max(0, x.nDepth));
    }
    const paras = o.GetOutlinerParaObject()?.GetParagraphs() ?? [];
    SetMasterAttributes(c.doc, p, o, aLevels, (rMerged, nLevel): SdStyleItems => {
      if (typeof r !== 'function') return r as SdStyleItems;
      // only what the function changed goes into the style
      const n = r(rMerged as EditCharItems, Math.max(0, paras.findIndex((x) => x.nDepth === nLevel)), o) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(n).filter(([k, v]) => v !== (rMerged as Record<string, unknown>)[k])) as SdStyleItems;
    }, typeof r === 'function');
  }
  c.doc.EndUndo();
}

/**
 * The bullets and numbers of a master page's edited (or marked) outline: the rule's formats of the
 * selected paragraphs' levels go into the outline style's rule (its first level's style has it for
 * all levels).
 */
export function setMasterNumRule(c: Controller, aRule: SvxNumRule): void {
  if (!c.isMasterView()) return;
  const p = c.slide(), e = c.textEdit?.edit;
  const objs = e ? [c.editedObject()] : c.view.GetMarkedObjectList();
  const pObj = objs.find((o) => o && IsStylePlaceholder(p, o) && p.GetPresObjKind(o) === PresObjKind.Outline);
  if (!pObj) return;
  const [a, b] = e ? e.selection() : [null, null];
  const aLevels = e ? new Set(e.paras.slice(a!.nPara, b!.nPara + 1).map((x) => Math.max(0, x.nDepth))) : null;
  SetMasterAttributes(c.doc, p, pObj, [0], (r) => ({ EE_PARA_NUMBULLET: (r.EE_PARA_NUMBULLET ?? aRule).map((f, i) => (!aLevels || aLevels.has(i) ? aRule[i] ?? f : f)) }));
}

/** Slide > New Master (SlotManager::InsertSlide in the master view): after the current one, with its title and outline. */
export function insertMasterPage(c: Controller): void {
  c.endTextEdit();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_INSERTPAGES));
  const pNew = SdMasterPagesAccess_insertNew(c.doc, c.curPage + 1);
  pNew.CreateTitleAndLayout(true, true);
  c.doc.EndUndo();
  c.setCurrentSlide(c.curPage + 1);
}

/** The selected masters (or the current one). */
function selectedMasters(c: Controller): SdPage[] {
  const sel = c.selectedSlides();
  return (sel.length ? sel : [c.curPage]).map((i) => c.slide(i));
}
/** Delete Master is there when another master stays and none of the selected is used by a slide. */
export function canDeleteMasterPages(c: Controller): boolean {
  if (!c.isMasterView()) return false;
  const l = selectedMasters(c);
  return c.slideCount() > l.length && l.every((p) => c.doc.GetMasterPageUserCount(p) === 0);
}
export function deleteMasterPages(c: Controller): void {
  c.endTextEdit();
  const l = selectedMasters(c);
  const nFirst = c.selectedSlides()[0] ?? c.curPage;
  c.view.UnmarkAll();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_DELETEPAGES));
  for (const p of l) SdMasterPagesAccess_remove(c.doc, p);
  c.doc.EndUndo();
  c.setCurrentSlide(Math.min(nFirst, c.slideCount() - 1));
}

export function renameMasterPage(c: Controller, sName: string): boolean {
  const b = RenameMasterPage(c.doc, c.curPage, sName);
  c.notify();
  return b;
}

/** The slide masters. */
export function masterPages(c: Controller): SdPage[] {
  return Array.from({ length: c.doc.GetMasterSdPageCount(PageKind.Standard) }, (_, i) => c.doc.GetMasterSdPage(i, PageKind.Standard)!);
}

/**
 * Slide > Change Slide Master (FuPresentationLayout): the master for the selected slides, or with
 * bExchange for all slides that use the current slide's; bDeleteUnused removes the masters no slide uses.
 */
export function applyMasterPage(c: Controller, pMaster: SdPage, bExchange: boolean, bDeleteUnused: boolean): void {
  c.endTextEdit();
  c.view.UnmarkAll();
  const sel = c.selectedSlides();
  const all = Array.from({ length: c.slideCount() }, (_, i) => c.slide(i));
  const old = c.slide(c.curPage).TRG_GetMasterPage();
  const list = bExchange ? all.filter((p) => p.TRG_GetMasterPage() === old) : (sel.length ? sel : [c.curPage]).map((i) => c.slide(i));
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_SET_PRESLAYOUT));
  AssignMasterPageToPageList(c.doc, pMaster, list);
  if (bDeleteUnused) {
    for (const p of masterPages(c)) p.SetPrecious(false);
    RemoveUnnecessaryMasterPages(c.doc);
    for (const p of masterPages(c)) p.SetPrecious(true);
  }
  c.doc.EndUndo();
  c.notify();
}

/** Slide > Master Objects (SID_DISPLAY_MASTER_OBJECTS): whether the master's objects show on the current slide. */
export function toggleMasterObjects(c: Controller): void {
  c.endTextEdit();
  const p = c.slide();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_CHANGE_PAGEFORMAT));
  p.SetMasterObjectsVisible(!p.IsMasterObjectsVisible());
  c.doc.EndUndo();
  c.notify();
}

/** Insert > Field: a field at the caret of the edited text. */
export function insertField(c: Controller, rField: SvxFieldData): void {
  c.activeEdit?.insertField(rField);
  c.editChanged();
}
