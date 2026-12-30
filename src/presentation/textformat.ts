// Character and paragraph formatting of text (the Text Formatting bar and the Format menu: sd's
// TextObjectBar::Execute and DrawViewShell's text slots). While a text is edited they apply to the
// edit's selection (OutlinerView::SetAttribs), or without one to the text typed next; with text
// objects marked they apply to all their text, as one undo action (SdrEditView::SetAttrToMarked).
// What a command shows (bold on, the font in the font box) is the selection's attribute over the
// paragraph's presentation style (or the default drawing style).
import type { Controller } from './controller.ts';
import { SdrObjKind, SvxAdjust, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { OutlinerParaObject, CleanParagraph, type EditParaItems, type OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { GetCharItems, GetRangeItems, RemoveCharAttribs, SetAttribs, EDIT_CHAR_ITEMS, type EditCharItems } from '@lo/editeng/source/editeng/ContentNode.ts';
import { ChangeFontSize } from '@lo/editeng/source/editeng/editview.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { grownHeight, paragraphStyle } from './render.ts';
import { IterNoGroups } from '@lo/svx/source/svdraw/svdogrp.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import { isStylePlaceholder, setMasterStyles } from './masterview.ts';

/** An item the characters differ in. */
const MIXED = Symbol('mixed');

type CharFn = (r: Readonly<EditCharItems>, nPara: number, pObj: SdrObject) => EditCharItems;

/** The marked objects, those of a group and the cells of a table (the selected ones) in their place. */
function textObjects(c: Controller): SdrObject[] {
  if (c.tables.GetTable()) return c.tables.controller.selectedCells();
  return [...IterNoGroups(c.view.GetMarkedObjectList())].flatMap((o) => (o instanceof SdrTableObj ? o.getTable().getRows().flatMap((r) => r.maCells) : [o]));
}

/** The text objects of the marked ones that have text (an empty placeholder's prompt is not its text). */
function markedTextObjects(c: Controller): SdrObject[] {
  return textObjects(c).filter((o) => o.IsTextObj() && (!o.IsEmptyPresObj() || isStylePlaceholder(c.slide(), o)) && !!o.GetOutlinerParaObject());
}

/** Whether text formatting applies: a text is edited, or text objects are marked. */
export function canFormatText(c: Controller): boolean {
  return !c.slideShow && (!!c.textEdit || markedTextObjects(c).length > 0);
}

/** The paragraph's style's items (its presentation style by level, or the default drawing style). */
function styleItems(c: Controller, pObj: SdrObject, nDepth: number): Readonly<EditCharItems> & EditParaItems {
  const p = c.slide();
  const st = paragraphStyle(c.doc, p, p.GetPresObjKind(pObj), nDepth, pObj);
  const own = pObj.GetMergedItemSet();
  return { ...st, ...(own.EE_CHAR_FONTHEIGHT !== undefined ? { EE_CHAR_FONTHEIGHT: own.EE_CHAR_FONTHEIGHT } : {}), ...(own.EE_PARA_JUST !== undefined ? { EE_PARA_JUST: own.EE_PARA_JUST } : {}) };
}

/** A paragraph's characters [nStart, nEnd) with their items mapped (each run apart). */
function mapRuns(p: OutlinerParagraph, nStart: number, nEnd: number, fn: (r: Readonly<EditCharItems>) => EditCharItems): OutlinerParagraph {
  let runs = p.maCharAttribs ?? [];
  for (let k = nStart; k < nEnd;) {
    const r = GetCharItems(runs, k);
    let n = k + 1;
    while (n < nEnd && GetCharItems(runs, n) === r) n++;
    runs = SetAttribs(RemoveCharAttribs(runs, p.aText.length, k, n), p.aText.length, k, n, fn(r));
    k = n;
  }
  return CleanParagraph({ ...p, maCharAttribs: runs });
}

/** A change of the marked text objects' paragraphs, as one undo action; a frame growing with its text takes its new height. */
function changeMarked(c: Controller, fn: (p: OutlinerParagraph, i: number, pObj: SdrObject) => OutlinerParagraph): void {
  const objs = markedTextObjects(c).filter((o) => !isStylePlaceholder(c.slide(), o));
  if (!objs.length) return;
  const pPage = c.slide();
  c.view.SetAttrToMarked((pMarked) => { for (const o of new Set([pMarked, ...objs])) change(o); });
  function change(o: SdrObject): void {
    if (!objs.includes(o)) return;
    objs.splice(objs.indexOf(o), 1);
    const opo = o.GetOutlinerParaObject()!;
    o.SetOutlinerParaObject(new OutlinerParaObject(opo.GetParagraphs().map((p, i) => fn(p, i, o)), opo.GetOutlinerMode()));
    if (o.GetObjIdentifier() === SdrObjKind.Text) {
      const h = grownHeight(c.measurer, c.doc, pPage, o);
      if (h !== null && h !== o.GetLogicRect().GetHeight()) { const r = o.GetLogicRect(); o.SetLogicRect(new Rectangle(r.Left(), r.Top(), r.Right(), r.Top() + h - 1)); }
    }
  }
}

/** Character items set (or mapped run by run) on the edit's selection or the marked objects' text. */
export function applyCharItems(c: Controller, r: Readonly<EditCharItems> | CharFn): void {
  // a master page's title and outline: their presentation styles (DrawView::SetAttributes)
  setMasterStyles(c, r);
  const e = c.textEdit;
  if (e?.edit.bReadOnly) { c.notify(); return; }
  if (e) {
    const pObj = c.editedObject()!;
    e.edit.setCharItems(typeof r === 'function' ? (x, nPara) => r(x, nPara, pObj) : r);
  } else if (c.tables.GetTable() && typeof r !== 'function') {
    // the selected cells' own items, for empty cells too (SvxTableController::SetAttributes)
    c.tables.controller.SetAttrToSelectedCells(r);
  } else {
    changeMarked(c, (p, i, o) => mapRuns(p, 0, p.aText.length, (x) => (typeof r === 'function' ? r(x, i, o) : { ...x, ...r })));
  }
  c.notify();
}

/** Paragraph items set on the edit's selected paragraphs or all paragraphs of the marked objects. */
export function applyParaItems(c: Controller, r: EditParaItems): void {
  setMasterStyles(c, r);
  if (c.textEdit?.edit.bReadOnly) { c.notify(); return; }
  if (c.textEdit) c.textEdit.edit.setParaItems(r);
  else if (c.tables.GetTable() && Object.keys(r).every((k) => k === 'EE_PARA_JUST')) c.tables.controller.SetAttrToSelectedCells(r);
  else changeMarked(c, (p) => CleanParagraph({ ...p, maParaAttribs: { ...p.maParaAttribs, ...r } }));
  c.notify();
}

/** Format > Clear Direct Formatting (SID_SET_DEFAULT): the attributes of the selection, or of the marked objects' text, removed. */
export function clearDirectFormatting(c: Controller): void {
  if (c.textEdit?.edit.bReadOnly) return;
  if (c.textEdit) c.textEdit.edit.clearAttribs();
  else changeMarked(c, (p) => CleanParagraph({ ...p, maCharAttribs: undefined, maParaAttribs: undefined }));
  c.notify();
}

/**
 * The character attributes of the selection over its first paragraph's style: an item the
 * characters differ in is undefined (the controls show no value).
 */
export function charAttribs(c: Controller): Readonly<EditCharItems> {
  const e = c.textEdit;
  if (e) {
    const pObj = c.editedObject();
    if (!pObj) return {};
    const out: Record<string, unknown> = {};
    for (const k of EDIT_CHAR_ITEMS) {
      const v = selectionValue(c, pObj, k);
      if (v !== MIXED) out[k] = v;
    }
    return out as EditCharItems;
  }
  const objs = markedTextObjects(c);
  let out: Record<string, unknown> | null = null;
  for (const o of objs) {
    // (a master page's outline shows its first level's style, which formatting it changes)
    for (const p of o.GetOutlinerParaObject()!.GetParagraphs().slice(0, isStylePlaceholder(c.slide(), o) ? 1 : undefined)) {
      const st = styleItems(c, o, p.nDepth);
      const own = p.aText ? GetRangeItems(p.maCharAttribs, 0, p.aText.length) : {};
      const r: Record<string, unknown> = {};
      for (const k of EDIT_CHAR_ITEMS) {
        // where the runs differ, the item is mixed
        const bSame = !p.aText || own[k] !== undefined || (p.maCharAttribs ?? []).every((a) => a.aItems[k] === undefined);
        r[k] = !bSame ? MIXED : own[k] !== undefined ? own[k] : st[k];
      }
      if (!out) out = r;
      else for (const k of EDIT_CHAR_ITEMS) if (out[k] !== r[k]) out[k] = MIXED;
    }
  }
  const res: Record<string, unknown> = {};
  for (const k of EDIT_CHAR_ITEMS) if (out && out[k] !== MIXED) res[k] = out[k];
  return res as EditCharItems;
}

/**
 * An item's value over the edit's selection: each character's (its run's, else its paragraph
 * style's), MIXED where they differ; without a selection (or none of a character) what typed text gets.
 */
function selectionValue(c: Controller, pObj: SdrObject, k: keyof EditCharItems): unknown {
  const e = c.textEdit!.edit;
  const [a, b] = e.selection();
  let v: unknown = MIXED, bFirst = true;
  for (let i = a.nPara; i <= b.nPara; i++) {
    const p = e.paras[i]!;
    const s = i === a.nPara ? a.nIndex : 0, t = i === b.nPara ? b.nIndex : p.aText.length;
    const st = styleItems(c, pObj, p.nDepth);
    for (let n = s; n < t; n++) {
      const x = GetCharItems(p.maCharAttribs, n)[k];
      const val = x !== undefined ? x : st[k];
      if (bFirst) { v = val; bFirst = false; } else if (val !== v) return MIXED;
    }
  }
  if (!bFirst) return v;
  const own = e.charItems()[k];
  return own !== undefined ? own : styleItems(c, pObj, e.paras[e.caret.nPara]?.nDepth ?? 0)[k];
}

/** The adjustment of the selection's first paragraph (or the marked objects' first). */
export function paraAdjust(c: Controller): SvxAdjust | undefined {
  const e = c.textEdit;
  const pObj = e ? c.editedObject() : markedTextObjects(c)[0];
  if (!pObj) return undefined;
  const p = e ? e.edit.paras[e.edit.selection()[0].nPara] : pObj.GetOutlinerParaObject()?.GetParagraph(0);
  return p?.maParaAttribs?.EE_PARA_JUST ?? styleItems(c, pObj, p?.nDepth ?? 0).EE_PARA_JUST ?? SvxAdjust.Left;
}

/** Bold, Italic, Underline and Strikeout: on where the selection does not have it throughout (TextObjectBar's toggles). */
export function toggleChar(c: Controller, k: 'EE_CHAR_WEIGHT' | 'EE_CHAR_ITALIC' | 'EE_CHAR_UNDERLINE' | 'EE_CHAR_STRIKEOUT'): void {
  applyCharItems(c, { [k]: !charAttribs(c)[k] });
}

/** Grow and Shrink (FuText::ChangeFontSize): each run's height one standard size up or down. */
export function changeFontSize(c: Controller, bGrow: boolean): void {
  applyCharItems(c, (r, nPara, pObj) => {
    const nDepth = c.textEdit ? c.textEdit.edit.paras[nPara]?.nDepth ?? 0 : pObj.GetOutlinerParaObject()?.GetDepth(nPara) ?? 0;
    const nHeight = r.EE_CHAR_FONTHEIGHT ?? styleItems(c, pObj, nDepth).EE_CHAR_FONTHEIGHT ?? 635;
    const n = ChangeFontSize(bGrow, nHeight);
    return n === null ? { ...r } : { ...r, EE_CHAR_FONTHEIGHT: n };
  });
}
