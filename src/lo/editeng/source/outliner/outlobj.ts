// SPDX-License-Identifier: MPL-2.0
// @upstream include/editeng/outlobj.hxx reduced
// @upstream editeng/source/outliner/outlobj.cxx reduced
// OutlinerParaObject, reduced: the paragraphs of a text object's text and each paragraph's outline
// depth (ParagraphDataVector), and the outliner mode it was made in. Of the EditTextObject's
// attributes, each paragraph keeps its character attribute runs (the character items of
// ContentNode.ts) and the paragraph attributes of EditParaItems; the others (hyphenation, asian
// typography, the writing direction), fields other than URLs and the vertical writing flag are left
// out. An OutlinerParaObject is never changed once made; edits make a new one.
// Outliner::SetText's reading of leading tabs as the depth in an outline object
// (Outliner::ImpConvertEdtToOut) is FromText.
import type { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import { EqualItems, type CharAttribList } from '../editeng/ContentNode.ts';
import type { SvxNumRule } from '../items/numitem.ts';
import type { SvxLineSpacing, SvxTabStop } from '../items/paraitem.ts';

/** OutlinerMode (include/editeng/outliner.hxx) */
export const OutlinerMode = {
  DontKnow: 0x0000,
  TextObject: 0x0001,
  TitleObject: 0x0002,
  OutlineObject: 0x0003,
  OutlineView: 0x0004,
} as const;
export type OutlinerMode = (typeof OutlinerMode)[keyof typeof OutlinerMode];

/** The paragraph attributes a paragraph keeps (ContentAttribs' item set); lengths are in 1/100 mm. */
export interface EditParaItems {
  readonly EE_PARA_JUST?: SvxAdjust;
  /** SvxLRSpaceItem: the text's left indent, the right one and the first line's offset */
  readonly EE_PARA_LRSPACE_LEFT?: number;
  readonly EE_PARA_LRSPACE_RIGHT?: number;
  readonly EE_PARA_LRSPACE_FIRST?: number;
  /** SvxULSpaceItem */
  readonly EE_PARA_ULSPACE_UPPER?: number;
  readonly EE_PARA_ULSPACE_LOWER?: number;
  /** SvxLineSpacingItem */
  readonly EE_PARA_SBL?: SvxLineSpacing;
  /** SvxTabStopItem */
  readonly EE_PARA_TABS?: readonly SvxTabStop[];
  /** SvxNumBulletItem: the bullet or number of each level; null for none (a style's) */
  readonly EE_PARA_NUMBULLET?: SvxNumRule | null;
}
export type EditParaItemId = keyof EditParaItems;
export const EDIT_PARA_ITEMS: readonly EditParaItemId[] = ['EE_PARA_JUST', 'EE_PARA_LRSPACE_LEFT', 'EE_PARA_LRSPACE_RIGHT', 'EE_PARA_LRSPACE_FIRST', 'EE_PARA_ULSPACE_UPPER', 'EE_PARA_ULSPACE_LOWER', 'EE_PARA_SBL', 'EE_PARA_TABS', 'EE_PARA_NUMBULLET'];

/** Whether two item values are equal (SfxPoolItem::operator==), members that are undefined counting as absent. */
export function EqualItemValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => EqualItemValue(x[k], y[k]));
}

/**
 * One paragraph: its text and outline depth (Paragraph::nDepth; -1 is no outline level),
 * EE_PARA_BULLETSTATE (false: an outline paragraph without its bullet; absent is on), the number
 * its numbering starts again with (Paragraph::nNumberingStartValue, absent is -1), its character
 * attribute runs and its paragraph attributes (absent: none). nPage is ParaFlag::ISPAGE with the page
 * it stands for, in the outline view only: the paragraph is the title of the slide of this number
 * (-1: of a slide not made yet).
 */
export interface OutlinerParagraph {
  readonly aText: string; readonly nDepth: number; readonly bBulletState?: boolean;
  readonly nNumberingStartValue?: number;
  readonly nPage?: number;
  readonly maCharAttribs?: CharAttribList; readonly maParaAttribs?: EditParaItems;
}

/** A paragraph with only the members it has (no empty attribute lists, no undefined members). */
export function CleanParagraph(p: OutlinerParagraph): OutlinerParagraph {
  const out: { -readonly [K in keyof OutlinerParagraph]: OutlinerParagraph[K] } = { aText: p.aText, nDepth: p.nDepth };
  if (p.bBulletState === false) out.bBulletState = false;
  const aRuns = p.maCharAttribs?.filter((a) => a.nEnd > a.nStart && a.nStart < p.aText.length);
  if (aRuns?.length) out.maCharAttribs = aRuns;
  if (p.nNumberingStartValue !== undefined && p.nNumberingStartValue >= 0) out.nNumberingStartValue = p.nNumberingStartValue;
  if (p.nPage !== undefined) out.nPage = p.nPage;
  if (p.maParaAttribs) {
    const r: Record<string, unknown> = {};
    for (const k of EDIT_PARA_ITEMS) if (p.maParaAttribs[k] !== undefined) r[k] = p.maParaAttribs[k];
    if (Object.keys(r).length) out.maParaAttribs = r as EditParaItems;
  }
  return out;
}

/** Whether two paragraphs are equal: text, depth, bullet state and attributes. */
export function EqualParagraph(p: OutlinerParagraph, q: OutlinerParagraph): boolean {
  const a = p.maCharAttribs ?? [], b = q.maCharAttribs ?? [];
  return p.aText === q.aText && p.nDepth === q.nDepth && (p.bBulletState !== false) === (q.bBulletState !== false)
    && p.nNumberingStartValue === q.nNumberingStartValue
    && EDIT_PARA_ITEMS.every((k) => EqualItemValue(p.maParaAttribs?.[k], q.maParaAttribs?.[k]))
    && a.length === b.length && a.every((r, i) => r.nStart === b[i]!.nStart && r.nEnd === b[i]!.nEnd && EqualItems(r.aItems, b[i]!.aItems));
}

export class OutlinerParaObject {
  private readonly maParagraphs: readonly OutlinerParagraph[];
  private readonly meOutlinerMode: OutlinerMode;

  constructor(aParagraphs: readonly OutlinerParagraph[], eMode: OutlinerMode = OutlinerMode.TextObject) {
    this.maParagraphs = aParagraphs.length ? aParagraphs.map(CleanParagraph) : [{ aText: '', nDepth: -1 }];
    this.meOutlinerMode = eMode;
  }

  /**
   * Outliner::SetText: a text with its paragraphs separated by '\n'. In an outline object each
   * paragraph's leading tabs give its depth (one tab is the first level), as ImpConvertEdtToOut
   * reads them; elsewhere the depth is -1.
   */
  static FromText(rText: string, eMode: OutlinerMode): OutlinerParaObject {
    const aParas = rText.split('\n').map((s): OutlinerParagraph => {
      if (eMode !== OutlinerMode.OutlineObject) return { aText: s, nDepth: -1 };
      const nTabs = /^\t*/.exec(s)![0].length;
      return { aText: s.slice(nTabs), nDepth: Math.max(0, nTabs - 1) };
    });
    return new OutlinerParaObject(aParas, eMode);
  }

  GetOutlinerMode(): OutlinerMode { return this.meOutlinerMode; }
  Count(): number { return this.maParagraphs.length; }
  GetParagraphs(): readonly OutlinerParagraph[] { return this.maParagraphs; }
  GetParagraph(nPara: number): OutlinerParagraph | undefined { return this.maParagraphs[nPara]; }
  GetDepth(nPara: number): number { return this.maParagraphs[nPara]?.nDepth ?? -1; }
  /** The text of all paragraphs, separated by '\n' (EditTextObject's text). */
  GetText(): string { return this.maParagraphs.map((p) => p.aText).join('\n'); }
  /** Whether any paragraph has character or paragraph attributes of its own. */
  HasAttribs(): boolean { return this.maParagraphs.some((p) => !!p.maCharAttribs || !!p.maParaAttribs); }
  /** Whether there is no text at all (a single empty paragraph). */
  IsEmpty(): boolean { return this.maParagraphs.every((p) => !p.aText); }

  equals(r: OutlinerParaObject): boolean {
    return this.meOutlinerMode === r.meOutlinerMode && this.maParagraphs.length === r.maParagraphs.length
      && this.maParagraphs.every((p, i) => EqualParagraph(p, r.maParagraphs[i]!));
  }
}
