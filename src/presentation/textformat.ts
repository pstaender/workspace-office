// Character and paragraph formatting of text (the Text Formatting bar and the Format menu: sd's
// TextObjectBar::Execute and DrawViewShell's text slots). While a text is edited they apply to the
// edit's selection (OutlinerView::SetAttribs), or without one to the text typed next; with text
// objects marked they apply to all their text, as one undo action (SdrEditView::SetAttrToMarked).
// What a command shows (bold on, the font in the font box) is the selection's attribute over the
// paragraph's presentation style (or the default drawing style).
import type { Controller } from './controller.ts';
import { SdrObjKind, SvxAdjust, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { EDIT_PARA_ITEMS, EqualItemValue, OutlinerMode, OutlinerParaObject, CleanParagraph, EqualParagraph, type EditParaItems, type OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { DFLT_ESC_AUTO_SUB, DFLT_ESC_AUTO_SUPER, DFLT_ESC_PROP } from '@lo/editeng/source/items/svxfont.ts';
import type { SvxNumRule } from '@lo/editeng/source/items/numitem.ts';
import { GetBulletsNumberingStatus, type StyleNumRule } from '@lo/editeng/source/outliner/outliner.ts';
import { ApplyBulletsNumbering, ShouldToggleOn, SwitchOffBulletsNumbering } from '@lo/editeng/source/outliner/outlvw.ts';
import { GetBulletToggleRule, GetNumberingToggleRule } from '@lo/sd/source/ui/func/fuolbull.ts';
import { SetIndent, SetParaSpace } from '@lo/sd/source/ui/view/drtxtob1.ts';
import type { EditLineStyle } from '@lo/editeng/source/editeng/ContentNode.ts';
import type { TransliterationFlags } from '@lo/i18npool/source/transliteration/transliteration_body.ts';
import { SlideTextEdit } from './textedit.ts';
import { GetCharItems, GetRangeItems, RemoveCharAttribs, SetAttribs, EDIT_CHAR_ITEMS, type EditCharItems } from '@lo/editeng/source/editeng/ContentNode.ts';
import { ChangeFontSize } from '@lo/editeng/source/editeng/editview.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { grownHeight, paragraphStyle, resolvedParaItems, styleNumRule } from './render.ts';
import { isStylePlaceholder, setMasterNumRule, setMasterStyles } from './masterview.ts';
import type { ParagraphSource } from './outlineedit.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { STR_EditSetAttributes } from '@lo/include/svx/strings.ts';
import { IterTextObjects } from './objectpath.ts';

/** An item the characters differ in. */
const MIXED = Symbol('mixed');

type CharFn = (r: Readonly<EditCharItems>, nPara: number, pObj: SdrObject | null) => EditCharItems;

/** What an object's paragraphs take their style from. */
const objSource = (c: Controller, pObj: SdrObject): ParagraphSource => { const pPage = c.slide(); return { pPage, eKind: pPage.GetPresObjKind(pObj), pObj }; };
/** What a paragraph of the edited text (an object's or the outline) takes its style from. */
const editSource = (c: Controller, nPara: number): ParagraphSource | null => {
  if (c.outline) return c.outline.sourceOf(nPara);
  const pObj = c.editedObject();
  return pObj && objSource(c, pObj);
};

/** The marked objects, those of a group and the cells of a table (the selected ones) in their place. */
const textObjects = (c: Controller): SdrObject[] => (c.tables.GetTable() ? c.tables.controller.selectedCells() : [...IterTextObjects(c.view.GetMarkedObjectList())]);

/** The text objects of the marked ones that have text (an empty placeholder's prompt is not its text), and a table's cells without. */
function markedTextObjects(c: Controller): SdrObject[] {
  return textObjects(c).filter((o) => o.IsTextObj() && (!o.IsEmptyPresObj() || isStylePlaceholder(c.slide(), o)) && (!!o.GetOutlinerParaObject() || o instanceof Cell));
}
/** An object's paragraphs; an empty cell's one. */
const parasOf = (o: SdrObject): readonly OutlinerParagraph[] => { const l = o.GetOutlinerParaObject()?.GetParagraphs(); return l?.length ? l : [{ aText: '', nDepth: -1 }]; };
const modeOf = (o: SdrObject): OutlinerMode => o.GetOutlinerParaObject()?.GetOutlinerMode() ?? OutlinerMode.TextObject;

/** Whether text formatting applies: a text is edited, or text objects are marked. */
export function canFormatText(c: Controller): boolean {
  return !c.slideShow && (!!c.activeEdit || markedTextObjects(c).length > 0);
}

/** The paragraph's style's items (its presentation style by level, or the default drawing style). */
function styleItems(c: Controller, { pPage, eKind, pObj }: ParagraphSource, nDepth: number): Readonly<EditCharItems> & EditParaItems {
  const st = paragraphStyle(c.doc, pPage, eKind, nDepth, pObj ?? undefined);
  const own = pObj?.GetMergedItemSet() ?? {};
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
  changeMarkedTexts(c, (paras, pObj) => paras.map((p, i) => fn(p, i, pObj)));
}
function changeMarkedTexts(c: Controller, fn: (rParas: readonly OutlinerParagraph[], pObj: SdrObject) => OutlinerParagraph[]): void {
  const objs = markedTextObjects(c).filter((o) => !isStylePlaceholder(c.slide(), o));
  if (!objs.length) return;
  const pPage = c.slide();
  // (all of them at the first marked object, as they may be in groups and tables)
  c.view.SetAttrToMarked(() => { for (const o of objs.splice(0)) change(o); });
  function change(o: SdrObject): void {
    const aOld = parasOf(o), aNew = fn(aOld, o);
    if (!o.GetOutlinerParaObject() && aNew.length === 1 && EqualParagraph(aNew[0]!, aOld[0]!)) return;
    o.SetOutlinerParaObject(new OutlinerParaObject(aNew, modeOf(o)));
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
  const e = c.activeEdit;
  if (e?.bReadOnly) { c.notify(); return; }
  if (e) {
    const pObj = c.editedObject();
    e.setCharItems(typeof r === 'function' ? (x, nPara) => r(x, nPara, pObj) : r);
  } else if (c.tables.GetTable() && typeof r !== 'function') {
    // the selected cells' own items, for empty cells too (SvxTableController::SetAttributes)
    c.tables.controller.SetAttrToSelectedCells(r);
  } else {
    c.doc.BegUndo(STR_EditSetAttributes);
    // (a cell without text takes them itself)
    const aEmpty = markedTextObjects(c).filter((o) => o instanceof Cell).filter((o) => !o.hasText());
    if (aEmpty.length) c.view.SetAttrToMarked(() => { for (const o of aEmpty.splice(0)) o.SetCellItems(typeof r === 'function' ? r({}, 0, o) : r); });
    changeMarked(c, (p, i, o) => mapRuns(p, 0, p.aText.length, (x) => (typeof r === 'function' ? r(x, i, o) : { ...x, ...r })));
    c.doc.EndUndo();
  }
  c.editChanged();
}

/** Paragraph items set on the edit's selected paragraphs or all paragraphs of the marked objects. */
export function applyParaItems(c: Controller, r: EditParaItems): void {
  setMasterStyles(c, r);
  const e = c.activeEdit;
  if (e?.bReadOnly) { c.notify(); return; }
  if (e) e.setParaItems(r);
  else if (c.tables.GetTable()) c.tables.controller.SetAttrToSelectedCells(r);
  else changeMarked(c, (p) => CleanParagraph({ ...p, maParaAttribs: { ...p.maParaAttribs, ...r } }));
  c.editChanged();
}

/** Format > Clear Direct Formatting (SID_SET_DEFAULT): the attributes of the selection, or of the marked objects' text, removed. */
export function clearDirectFormatting(c: Controller): void {
  const e = c.activeEdit;
  if (e?.bReadOnly) return;
  if (e) e.clearAttribs();
  else {
    c.doc.BegUndo(STR_EditSetAttributes);
    changeMarked(c, (p) => CleanParagraph({ ...p, maCharAttribs: undefined, maParaAttribs: undefined }));
    // a cell keeps its borders, background and distances
    const aCells = markedTextObjects(c).filter((o) => o instanceof Cell);
    if (aCells.length) c.view.SetAttrToMarked(() => { for (const x of aCells.splice(0)) x.SetCellItems(Object.fromEntries(Object.entries(x.GetObjectItemSet()).filter(([k]) => !k.startsWith('EE_'))), true); });
    c.doc.EndUndo();
  }
  c.editChanged();
}

/**
 * The character attributes of the selection over its first paragraph's style: an item the
 * characters differ in is undefined (the controls show no value).
 */
export function charAttribs(c: Controller): Readonly<EditCharItems> {
  if (c.activeEdit) {
    if (!editSource(c, 0)) return {};
    const out: Record<string, unknown> = {};
    for (const k of EDIT_CHAR_ITEMS) {
      const v = selectionValue(c, k);
      if (v !== MIXED) out[k] = v;
    }
    return out as EditCharItems;
  }
  const objs = markedTextObjects(c);
  let out: Record<string, unknown> | null = null;
  for (const o of objs) {
    // (a master page's outline shows its first level's style, which formatting it changes)
    for (const p of parasOf(o).slice(0, isStylePlaceholder(c.slide(), o) ? 1 : undefined)) {
      const st = styleItems(c, objSource(c, o), p.nDepth);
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
function selectionValue(c: Controller, k: keyof EditCharItems): unknown {
  const e = c.activeEdit!;
  const [a, b] = e.selection();
  let v: unknown = MIXED, bFirst = true;
  for (let i = a.nPara; i <= b.nPara; i++) {
    const p = e.paras[i]!;
    const s = i === a.nPara ? a.nIndex : 0, t = i === b.nPara ? b.nIndex : p.aText.length;
    if (s === t) continue;
    const st = styleItems(c, editSource(c, i)!, p.nDepth);
    for (let n = s; n < t; n++) {
      const x = GetCharItems(p.maCharAttribs, n)[k];
      const val = x !== undefined ? x : st[k];
      if (bFirst) { v = val; bFirst = false; } else if (val !== v) return MIXED;
    }
  }
  if (!bFirst) return v;
  const own = e.charItems()[k];
  return own !== undefined ? own : styleItems(c, editSource(c, e.caret.nPara)!, e.paras[e.caret.nPara]?.nDepth ?? 0)[k];
}

/** The paragraphs the paragraph attributes apply to: the edit's selected ones, or all of the marked objects. */
function formattedParagraphs(c: Controller): { p: OutlinerParagraph; src: ParagraphSource }[] {
  const e = c.activeEdit;
  if (e) {
    const [a, b] = e.selection();
    return e.paras.slice(a.nPara, b.nPara + 1).flatMap((p, i) => { const src = editSource(c, a.nPara + i); return src ? [{ p, src }] : []; });
  }
  return markedTextObjects(c).flatMap((pObj) => parasOf(pObj).map((p) => ({ p, src: objSource(c, pObj) })));
}

/** A paragraph's attributes over its style's. */
function paraItemsOf(c: Controller, { pPage, eKind, pObj }: ParagraphSource, p: OutlinerParagraph): EditParaItems {
  return resolvedParaItems(paragraphStyle(c.doc, pPage, eKind, p.nDepth), pObj?.GetMergedItemSet() ?? {}, p);
}

/** The paragraph attributes of the selection over the styles': an item the paragraphs differ in is undefined. */
export function paraAttribs(c: Controller): EditParaItems {
  let out: Record<string, unknown> | null = null;
  for (const { p, src } of formattedParagraphs(c)) {
    const r = paraItemsOf(c, src, p) as Record<string, unknown>;
    if (!out) out = { ...r };
    else for (const k of EDIT_PARA_ITEMS) if (!EqualItemValue(out[k], r[k])) out[k] = undefined;
  }
  return (out ?? {}) as EditParaItems;
}

/** The adjustment of the selection's first paragraph (or the marked objects' first). */
export function paraAdjust(c: Controller): SvxAdjust | undefined {
  const f = formattedParagraphs(c)[0];
  return f && (paraItemsOf(c, f.src, f.p).EE_PARA_JUST ?? SvxAdjust.Left);
}

type CharToggle = 'EE_CHAR_WEIGHT' | 'EE_CHAR_ITALIC' | 'EE_CHAR_UNDERLINE' | 'EE_CHAR_STRIKEOUT' | 'EE_CHAR_OVERLINE' | 'EE_CHAR_SHADOW' | 'EE_CHAR_OUTLINE';
/** Bold, Italic, Underline, Strikeout and so on: on where the selection does not have it throughout (TextObjectBar's toggles). */
export function toggleChar(c: Controller, k: CharToggle): void {
  applyCharItems(c, { [k]: charAttribs(c)[k] !== true });
}
/** The underline styles of the Underline button's list (SID_ULINE_VAL_SINGLE …): a style on, or off where it is on. */
export function toggleUnderline(c: Controller, eNew: EditLineStyle): void {
  applyCharItems(c, { EE_CHAR_UNDERLINE: charAttribs(c).EE_CHAR_UNDERLINE === eNew ? false : eNew });
}

/** Format > Text > UPPERCASE and so on (OutlinerView::TransliterateText): the selection, the word at the caret or the marked objects' text. */
export function changeCase(c: Controller, eMode: TransliterationFlags): void {
  if (c.activeEdit) c.activeEdit.transliterate(eMode);
  else changeMarkedTexts(c, (l, o) => { const e = new SlideTextEdit(l, modeOf(o) === OutlinerMode.OutlineObject); e.selectAll(); e.transliterate(eMode); return e.paras; });
  c.editChanged();
}

/** Superscript and subscript (SvxEscapementItem::GetEscapement). */
export const escapementOf = (r: Readonly<EditCharItems>): 'super' | 'sub' | 'off' => ((r.EE_CHAR_ESCAPEMENT ?? 0) > 0 ? 'super' : (r.EE_CHAR_ESCAPEMENT ?? 0) < 0 ? 'sub' : 'off');
/** SID_SET_SUPER_SCRIPT and SID_SET_SUB_SCRIPT (SvxEscapementItem::SetEscapement) */
export function toggleEscapement(c: Controller, e: 'super' | 'sub'): void {
  const bOff = escapementOf(charAttribs(c)) === e;
  applyCharItems(c, bOff ? { EE_CHAR_ESCAPEMENT: 0, EE_CHAR_ESCAPEMENT_PROP: 100 }
    : { EE_CHAR_ESCAPEMENT: e === 'super' ? DFLT_ESC_AUTO_SUPER : DFLT_ESC_AUTO_SUB, EE_CHAR_ESCAPEMENT_PROP: DFLT_ESC_PROP });
}

/** A paragraph to work out a style's changed attributes with. */
const NO_TEXT: OutlinerParagraph = { aText: '', nDepth: 0 };
/** Increase and Decrease Indent (SID_INC_INDENT): without a selection all paragraphs of the edited text. */
export function changeIndent(c: Controller, bInc: boolean): void {
  setMasterStyles(c, (r) => ({ ...r, ...SetIndent(NO_TEXT, r as EditParaItems, bInc).maParaAttribs }));
  changeEach(c, (p, src) => SetIndent(p, paraItemsOf(c, src, p), bInc));
}
/** Increase and Decrease Paragraph Spacing (SID_PARASPACE_INCREASE) */
export function changeParaSpace(c: Controller, bInc: boolean): void {
  setMasterStyles(c, (r) => ({ ...r, ...SetParaSpace(NO_TEXT, r as EditParaItems, bInc).maParaAttribs }));
  changeEach(c, (p, src) => SetParaSpace(p, paraItemsOf(c, src, p), bInc));
}
function changeEach(c: Controller, fn: (p: OutlinerParagraph, src: ParagraphSource) => OutlinerParagraph): void {
  const e = c.activeEdit;
  if (e && editSource(c, 0)) {
    // (in the outline only the cursor's paragraph)
    const bAll = !e.hasSelection() && !c.outline;
    e.changeParagraphs((l, a, b) => l.map((p, i) => (bAll || (i >= a && i <= b) ? fn(p, editSource(c, i)!) : p)));
  } else changeMarked(c, (p, _i, o) => fn(p, objSource(c, o)));
  c.editChanged();
}

// --- bullets and numbering (FuBulletAndPosition::SetCurrentBulletsNumbering, View::ChangeMarkedObjectsBulletsNumbering) ---

const ruleOf = (c: Controller, { pPage, eKind, pObj }: ParagraphSource): StyleNumRule => styleNumRule(c.doc, pPage, eKind, pObj?.GetMergedItemSet());
/** The paragraphs of the outline's selection that can have bullets: a slide's title has none. */
const isTitleSelected = (c: Controller): boolean => { const e = c.outline?.edit; if (!e) return false; const [a, b] = e.selection(); return e.paras.slice(a.nPara, b.nPara + 1).some((p) => p.nPage !== undefined); };
export const canFormatBullets = (c: Controller): boolean => canFormatText(c) && !isTitleSelected(c);

/** Whether the selection's paragraphs all have bullets (0) or numbers (1), or not (2). */
export function bulletsNumberingStatus(c: Controller): 0 | 1 | 2 {
  const e = c.activeEdit, src = e && editSource(c, e.selection()[0].nPara);
  if (e && src) { const [a, b] = e.selection(); return GetBulletsNumberingStatus(e.paras, a.nPara, b.nPara, ruleOf(c, src)); }
  const st = markedTextObjects(c).map((o) => { const l = parasOf(o); return GetBulletsNumberingStatus(l, 0, l.length - 1, ruleOf(c, objSource(c, o))); });
  return st.length && st.every((x) => x === st[0]) ? st[0]! : 2;
}

/** The rule in use at the selection's first paragraph, and its level (-1: no list there). */
export function currentNumRule(c: Controller): { aRule: SvxNumRule; nDepth: number; bHas: boolean } | null {
  const f = formattedParagraphs(c)[0];
  if (!f) return null;
  const own = f.p.maParaAttribs?.EE_PARA_NUMBULLET;
  return { aRule: own ?? ruleOf(c, f.src)(f.p) ?? [], nDepth: f.p.nDepth, bHas: f.p.nDepth >= 0 && f.p.bBulletState !== false };
}

/** Unordered List and Ordered List: bullets (or numbers) on, or off where all paragraphs have them. */
export function toggleBullets(c: Controller, bHandleBullets: boolean): void {
  const cur = currentNumRule(c);
  if (!cur) return;
  const aRule = bHandleBullets ? GetBulletToggleRule(cur.aRule) : GetNumberingToggleRule(cur.aRule);
  if (bulletsNumberingStatus(c) !== (bHandleBullets ? 0 : 1)) setMasterNumRule(c, aRule);
  const e = c.activeEdit, src = e && editSource(c, e.selection()[0].nPara);
  if (e && src) {
    const fn = ruleOf(c, src);
    e.changeParagraphs((l, a, b) => (ShouldToggleOn(l, a, b, bHandleBullets, fn) ? ApplyBulletsNumbering(l, a, b, bHandleBullets, aRule, true, fn)
      : SwitchOffBulletsNumbering(l, a, b, e.bOutline ? OutlinerMode.OutlineObject : OutlinerMode.TextObject)));
  } else {
    const bOn = bulletsNumberingStatus(c) !== (bHandleBullets ? 0 : 1);
    changeMarkedTexts(c, (l, o) => (bOn ? ApplyBulletsNumbering(l, 0, l.length - 1, bHandleBullets, aRule, true, ruleOf(c, objSource(c, o)))
      : SwitchOffBulletsNumbering(l, 0, l.length - 1, modeOf(o))));
  }
  c.editChanged();
}

/** The Bullets and Numbering dialog's rule on the selection (EnsureNumberingIsOn, then SetAttributes); null removes the list. */
export function applyNumRule(c: Controller, aRule: SvxNumRule | null): void {
  if (aRule) setMasterNumRule(c, aRule);
  const f = (l: readonly OutlinerParagraph[], a: number, b: number, eMode: OutlinerMode): OutlinerParagraph[] => (aRule ? ApplyBulletsNumbering(l, a, b, false, null, false, () => null)
    .map((p, i) => (i < a || i > b ? p : CleanParagraph({ ...p, maParaAttribs: { ...p.maParaAttribs, EE_PARA_NUMBULLET: aRule } }))) : SwitchOffBulletsNumbering(l, a, b, eMode));
  const e = c.activeEdit;
  if (e) { e.changeParagraphs((l, a, b) => f(l, a, b, e.bOutline ? OutlinerMode.OutlineObject : OutlinerMode.TextObject)); }
  else changeMarkedTexts(c, (l, o) => f(l, 0, l.length - 1, modeOf(o)));
  c.editChanged();
}

/** Grow and Shrink (FuText::ChangeFontSize): each run's height one standard size up or down. */
export function changeFontSize(c: Controller, bGrow: boolean): void {
  applyCharItems(c, (r, nPara, pObj) => {
    const nDepth = c.activeEdit ? c.activeEdit.paras[nPara]?.nDepth ?? 0 : pObj?.GetOutlinerParaObject()?.GetDepth(nPara) ?? 0;
    const src = c.outline ? c.outline.sourceOf(nPara) : objSource(c, pObj!);
    const nHeight = r.EE_CHAR_FONTHEIGHT ?? styleItems(c, src, nDepth).EE_CHAR_FONTHEIGHT ?? 635;
    const n = ChangeFontSize(bGrow, nHeight);
    return n === null ? { ...r } : { ...r, EE_CHAR_FONTHEIGHT: n };
  });
}
