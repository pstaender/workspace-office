// SPDX-License-Identifier: MPL-2.0
// @upstream editeng/source/editeng/ContentNode.cxx reduced
// @upstream editeng/source/editeng/editdoc.cxx partial
// ContentNode's character attributes (CharAttribList): the runs of a paragraph's text with their
// character items, and what inserting (ExpandAttribs), deleting (CollapseAttribs), splitting
// (CopyAndCutAttribs) and joining (AppendAttribs) paragraphs, and setting attributes
// (InsertAttrib, ImpEditEngine::SetAttribs) do to them.
// Reduced: an attribute list holds one item set per run instead of one EditCharAttrib per item,
// the runs not overlapping and joined where they are equal; an empty attribute at the cursor (the
// attributes typed text gets) is the edit view's own. A field (EE_FEATURE_FIELD) is the item of its
// placeholder character (CH_FEATURE), always a run of its own: it is no character attribute
// (EDIT_CHAR_ITEMS), so typing next to it does not get it and clearing attributes keeps it. A URL
// field alone is different: it is an item (EE_FEATURE_URLFIELD, upstream an EE_FEATURE_FIELD with
// an SvxURLField) of the run of characters that show it (its representation), so that it can be
// edited, found and wrapped as text; upstream it is one character. Unlike the other items it does
// not expand to text typed before or after it. A tab is the character itself.
import { CH_FEATURE, EqualField, type SvxFieldData } from '../items/flditem.ts';
import type { SvxCaseMap } from '../items/svxfont.ts';

/** FontLineStyle: true is LINESTYLE_SINGLE, false LINESTYLE_NONE. */
export type EditLineStyle = boolean | 'double' | 'dotted' | 'dash' | 'wave' | 'bold';

/**
 * The character items a portion of text carries (the EE_CHAR_* items of the edit engine's pool);
 * a missing item comes from the paragraph's style.
 */
export interface EditCharItems {
  /** SvxFontItem's family name */
  EE_CHAR_FONTINFO?: string;
  /** SvxFontHeightItem, 1/100 mm */
  EE_CHAR_FONTHEIGHT?: number;
  /** SvxWeightItem: WEIGHT_BOLD or WEIGHT_NORMAL */
  EE_CHAR_WEIGHT?: boolean;
  /** SvxPostureItem: ITALIC_NORMAL or ITALIC_NONE */
  EE_CHAR_ITALIC?: boolean;
  /** SvxUnderlineItem's line style */
  EE_CHAR_UNDERLINE?: EditLineStyle;
  /** SvxCrossedOutItem: STRIKEOUT_SINGLE or STRIKEOUT_NONE */
  EE_CHAR_STRIKEOUT?: boolean;
  /** SvxColorItem (#rrggbb); null is COL_AUTO */
  EE_CHAR_COLOR?: string | null;
  /** SvxColorItem of the background; null is COL_TRANSPARENT */
  EE_CHAR_BKGCOLOR?: string | null;
  /** SvxOverlineItem's line style */
  EE_CHAR_OVERLINE?: EditLineStyle;
  /** SvxContourItem */
  EE_CHAR_OUTLINE?: boolean;
  /** SvxShadowedItem */
  EE_CHAR_SHADOW?: boolean;
  /** SvxCaseMapItem */
  EE_CHAR_CASEMAP?: SvxCaseMap;
  /** SvxEscapementItem: the escapement in percent (DFLT_ESC_AUTO_SUPER and _SUB are automatic; 0 is none)... */
  EE_CHAR_ESCAPEMENT?: number;
  /** ... and its proportional font height in percent */
  EE_CHAR_ESCAPEMENT_PROP?: number;
  /** SvxKerningItem, 1/100 mm */
  EE_CHAR_KERNING?: number;
  /** SvxFieldItem with an SvxURLField: its URL (the run's text is its representation) */
  EE_FEATURE_URLFIELD?: string;
  /** SvxFieldItem: the field a CH_FEATURE character stands for */
  EE_FEATURE_FIELD?: SvxFieldData;
}
export type EditCharItemId = Exclude<keyof EditCharItems, 'EE_FEATURE_FIELD'>;
export const EDIT_CHAR_ITEMS: readonly EditCharItemId[] = ['EE_CHAR_FONTINFO', 'EE_CHAR_FONTHEIGHT', 'EE_CHAR_WEIGHT', 'EE_CHAR_ITALIC', 'EE_CHAR_UNDERLINE', 'EE_CHAR_STRIKEOUT', 'EE_CHAR_COLOR',
  'EE_CHAR_BKGCOLOR', 'EE_CHAR_OVERLINE', 'EE_CHAR_OUTLINE', 'EE_CHAR_SHADOW', 'EE_CHAR_CASEMAP', 'EE_CHAR_ESCAPEMENT', 'EE_CHAR_ESCAPEMENT_PROP', 'EE_CHAR_KERNING', 'EE_FEATURE_URLFIELD'];
/** The items that are attributes (EE_CHAR_START to EE_CHAR_END), not features. */
const EE_CHAR_ITEMS = EDIT_CHAR_ITEMS.filter((k) => k !== 'EE_FEATURE_URLFIELD');

/** A run of characters [nStart, nEnd) with its items. */
export interface EditCharAttrib { readonly nStart: number; readonly nEnd: number; readonly aItems: Readonly<EditCharItems> }
export type CharAttribList = readonly EditCharAttrib[];

const NONE: Readonly<EditCharItems> = Object.freeze({});

/** Whether an item set has no item. */
export const IsEmptyItems = (r: Readonly<EditCharItems>): boolean => r.EE_FEATURE_FIELD === undefined && EDIT_CHAR_ITEMS.every((k) => r[k] === undefined);
/** Whether two item sets are equal. */
export const EqualItems = (a: Readonly<EditCharItems>, b: Readonly<EditCharItems>): boolean => EDIT_CHAR_ITEMS.every((k) => a[k] === b[k]) && EqualField(a.EE_FEATURE_FIELD, b.EE_FEATURE_FIELD);
/** The items of a set without those undefined. */
function cleanItems(r: Readonly<EditCharItems>): Readonly<EditCharItems> {
  const out: Record<string, unknown> = {};
  for (const k of EDIT_CHAR_ITEMS) if (r[k] !== undefined) out[k] = r[k];
  if (r.EE_FEATURE_FIELD) out['EE_FEATURE_FIELD'] = r.EE_FEATURE_FIELD;
  return IsEmptyItems(out as EditCharItems) ? NONE : out as EditCharItems;
}

/** The items without a field (what text next to the field's character takes). */
export function WithoutField(r: Readonly<EditCharItems>): Readonly<EditCharItems> {
  if (!r.EE_FEATURE_FIELD) return r;
  const { EE_FEATURE_FIELD: _, ...rest } = r;
  return rest;
}

/** The items of each character of a text of nLen characters. */
function toChars(rList: CharAttribList | undefined, nLen: number): Readonly<EditCharItems>[] {
  const out: Readonly<EditCharItems>[] = new Array(nLen).fill(NONE);
  for (const a of rList ?? []) for (let i = Math.max(0, a.nStart); i < Math.min(nLen, a.nEnd); i++) out[i] = a.aItems;
  return out;
}

/** The runs of characters' items (CharAttribList::OptimizeRanges: equal neighbours joined, empty ones dropped). */
function fromChars(aChars: readonly Readonly<EditCharItems>[]): CharAttribList {
  const out: EditCharAttrib[] = [];
  let nStart = 0;
  for (let i = 1; i <= aChars.length; i++) {
    if (i < aChars.length && !aChars[i]!.EE_FEATURE_FIELD && EqualItems(aChars[i]!, aChars[nStart]!)) continue;
    const r = aChars[nStart]!;
    if (!IsEmptyItems(r)) out.push({ nStart, nEnd: i, aItems: r });
    nStart = i;
  }
  return out;
}

/**
 * The items of the character at an index (CharAttribList::FindAttrib for each item): those of the
 * run containing it.
 */
export function GetCharItems(rList: CharAttribList | undefined, nIndex: number): Readonly<EditCharItems> {
  return rList?.find((a) => a.nStart <= nIndex && nIndex < a.nEnd)?.aItems ?? NONE;
}

/**
 * The items text inserted at an index gets (ExpandAttribs): an attribute ending at the index, or
 * going past it, expands; one starting there moves on, unless it starts the paragraph. A URL
 * field only goes on inside it.
 */
export function GetInsertItems(rList: CharAttribList | undefined, nIndex: number): Readonly<EditCharItems> {
  const r = WithoutField(nIndex > 0 ? GetCharItems(rList, nIndex - 1) : GetCharItems(rList, 0));
  if (r.EE_FEATURE_URLFIELD === undefined || (nIndex > 0 && GetCharItems(rList, nIndex).EE_FEATURE_URLFIELD === r.EE_FEATURE_URLFIELD)) return r;
  return cleanItems({ ...r, EE_FEATURE_URLFIELD: undefined });
}

/** ContentNode::ExpandAttribs: nNew characters inserted at nIndex, with the items they get (by default those of GetInsertItems). */
export function ExpandAttribs(rList: CharAttribList | undefined, nLen: number, nIndex: number, nNew: number, rItems?: Readonly<EditCharItems>): CharAttribList {
  if (!nNew) return rList ?? [];
  const aChars = toChars(rList, nLen);
  const r = rItems ? cleanItems(WithoutField(rItems)) : GetInsertItems(rList, nIndex);
  aChars.splice(nIndex, 0, ...new Array<Readonly<EditCharItems>>(nNew).fill(r));
  return fromChars(aChars);
}

/** ContentNode::CollapseAttribs: nDeleted characters removed at nIndex. */
export function CollapseAttribs(rList: CharAttribList | undefined, nLen: number, nIndex: number, nDeleted: number): CharAttribList {
  if (!nDeleted) return rList ?? [];
  const aChars = toChars(rList, nLen);
  aChars.splice(nIndex, nDeleted);
  return fromChars(aChars);
}

/** EditDoc::InsertParaBreak's CopyAndCutAttribs: the runs of a paragraph split at an index, before and after it. */
export function SplitAttribs(rList: CharAttribList | undefined, nLen: number, nIndex: number): [CharAttribList, CharAttribList] {
  const aChars = toChars(rList, nLen);
  return [fromChars(aChars.slice(0, nIndex)), fromChars(aChars.slice(nIndex))];
}

/** ContentNode::AppendAttribs: the runs of a paragraph of nLen characters joined by another's. */
export function AppendAttribs(rList: CharAttribList | undefined, nLen: number, rNext: CharAttribList | undefined, nNextLen: number): CharAttribList {
  return fromChars([...toChars(rList, nLen), ...toChars(rNext, nNextLen)]);
}

/**
 * ImpEditEngine::SetAttribs on a paragraph's range: the items set on its characters [nStart, nEnd)
 * (an item set to undefined is removed: RemoveCharAttribs for that item).
 */
export function SetAttribs(rList: CharAttribList | undefined, nLen: number, nStart: number, nEnd: number, rItems: Readonly<EditCharItems>): CharAttribList {
  const aChars = toChars(rList, nLen);
  for (let i = Math.max(0, nStart); i < Math.min(nLen, nEnd); i++) aChars[i] = cleanItems({ ...aChars[i], ...rItems });
  return fromChars(aChars);
}

/** ImpEditEngine::RemoveCharAttribs: the items (by default all attributes, not the features) removed from the range. */
export function RemoveCharAttribs(rList: CharAttribList | undefined, nLen: number, nStart: number, nEnd: number, aWhich: readonly EditCharItemId[] = EE_CHAR_ITEMS): CharAttribList {
  const r: EditCharItems = {};
  for (const k of aWhich) (r as Record<string, undefined>)[k] = undefined;
  return SetAttribs(rList, nLen, nStart, nEnd, r);
}

/** The runs of a part of a paragraph [nStart, nEnd), starting at 0 (a copy of the part's text). */
export function CopyAttribs(rList: CharAttribList | undefined, nLen: number, nStart: number, nEnd: number): CharAttribList {
  return fromChars(toChars(rList, nLen).slice(nStart, nEnd));
}

/** The whole run around an index carrying the same URL field (EditEngine's GetFieldAtSelection), or null. */
export function FindField(rList: CharAttribList | undefined, nIndex: number): { nStart: number; nEnd: number; aURL: string } | null {
  const l = rList ?? [];
  let i = l.findIndex((a) => a.nStart <= nIndex && nIndex < a.nEnd && a.aItems.EE_FEATURE_URLFIELD !== undefined);
  if (i < 0) i = l.findIndex((a) => a.nEnd === nIndex && a.aItems.EE_FEATURE_URLFIELD !== undefined);
  if (i < 0) return null;
  const aURL = l[i]!.aItems.EE_FEATURE_URLFIELD!;
  let s = i, e = i;
  while (s > 0 && l[s - 1]!.nEnd === l[s]!.nStart && l[s - 1]!.aItems.EE_FEATURE_URLFIELD === aURL) s--;
  while (e < l.length - 1 && l[e + 1]!.nStart === l[e]!.nEnd && l[e + 1]!.aItems.EE_FEATURE_URLFIELD === aURL) e++;
  return { nStart: l[s]!.nStart, nEnd: l[e]!.nEnd, aURL };
}

/**
 * The items of a range of characters (ImpEditEngine::GetAttribs with EditEngineAttribs::All): an
 * item all characters have the same, undefined where they differ (SfxItemState::INVALID) or none
 * has it. An empty range gives the items text inserted there gets.
 */
export function GetRangeItems(rList: CharAttribList | undefined, nStart: number, nEnd: number): Readonly<EditCharItems> {
  if (nEnd <= nStart) return GetInsertItems(rList, nStart);
  const aChars = toChars(rList, nEnd).slice(nStart, nEnd);
  const out: Record<string, unknown> = { ...WithoutField(aChars[0]!) };
  for (const r of aChars) for (const k of EDIT_CHAR_ITEMS) if (out[k] !== r[k]) delete out[k];
  return out as EditCharItems;
}

/**
 * ImpEditEngine::InsertField: the runs of a paragraph of nLen characters with a field's character
 * (CH_FEATURE) inserted at nIndex, with the attributes text typed there gets.
 */
export function InsertField(rList: CharAttribList | undefined, nLen: number, nIndex: number, rField: SvxFieldData, rItems?: Readonly<EditCharItems>): CharAttribList {
  const aChars = toChars(rList, nLen);
  aChars.splice(nIndex, 0, cleanItems({ ...WithoutField(rItems ?? GetInsertItems(rList, nIndex)), EE_FEATURE_FIELD: rField }));
  return fromChars(aChars);
}

/** The field a character of a paragraph stands for (EditEngine::GetFieldInfo), or undefined. */
export function GetField(rList: CharAttribList | undefined, rText: string, nIndex: number): SvxFieldData | undefined {
  return rText[nIndex] === CH_FEATURE ? GetCharItems(rList, nIndex).EE_FEATURE_FIELD : undefined;
}
