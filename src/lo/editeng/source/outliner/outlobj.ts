// SPDX-License-Identifier: MPL-2.0
// @upstream include/editeng/outlobj.hxx reduced
// @upstream editeng/source/outliner/outlobj.cxx reduced
// OutlinerParaObject, reduced: the paragraphs of a text object's text and each paragraph's outline
// depth (ParagraphDataVector), and the outliner mode it was made in. Of the EditTextObject's
// attributes, each paragraph keeps its character attribute runs (the character items of
// ContentNode.ts) and its adjustment (EE_PARA_JUST); its other paragraph attributes, fields and
// the vertical writing flag are left out. An OutlinerParaObject is never changed once made; edits
// make a new one.
// Outliner::SetText's reading of leading tabs as the depth in an outline object
// (Outliner::ImpConvertEdtToOut) is FromText.
import type { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import { EqualItems, type CharAttribList } from '../editeng/ContentNode.ts';

/** OutlinerMode (include/editeng/outliner.hxx) */
export const OutlinerMode = {
  DontKnow: 0x0000,
  TextObject: 0x0001,
  TitleObject: 0x0002,
  OutlineObject: 0x0003,
  OutlineView: 0x0004,
} as const;
export type OutlinerMode = (typeof OutlinerMode)[keyof typeof OutlinerMode];

/** The paragraph attributes a paragraph keeps (ContentAttribs' item set): its adjustment. */
export interface EditParaItems { readonly EE_PARA_JUST?: SvxAdjust }

/**
 * One paragraph: its text and outline depth (Paragraph::nDepth; -1 is no outline level),
 * EE_PARA_BULLETSTATE (false: an outline paragraph without its bullet; absent is on), its
 * character attribute runs and its paragraph attributes (absent: none).
 */
export interface OutlinerParagraph {
  readonly aText: string; readonly nDepth: number; readonly bBulletState?: boolean;
  readonly maCharAttribs?: CharAttribList; readonly maParaAttribs?: EditParaItems;
}

/** A paragraph with only the members it has (no empty attribute lists, no undefined members). */
export function CleanParagraph(p: OutlinerParagraph): OutlinerParagraph {
  const out: { -readonly [K in keyof OutlinerParagraph]: OutlinerParagraph[K] } = { aText: p.aText, nDepth: p.nDepth };
  if (p.bBulletState === false) out.bBulletState = false;
  const aRuns = p.maCharAttribs?.filter((a) => a.nEnd > a.nStart && a.nStart < p.aText.length);
  if (aRuns?.length) out.maCharAttribs = aRuns;
  if (p.maParaAttribs?.EE_PARA_JUST !== undefined) out.maParaAttribs = { EE_PARA_JUST: p.maParaAttribs.EE_PARA_JUST };
  return out;
}

/** Whether two paragraphs are equal: text, depth, bullet state and attributes. */
export function EqualParagraph(p: OutlinerParagraph, q: OutlinerParagraph): boolean {
  const a = p.maCharAttribs ?? [], b = q.maCharAttribs ?? [];
  return p.aText === q.aText && p.nDepth === q.nDepth && (p.bBulletState !== false) === (q.bBulletState !== false)
    && p.maParaAttribs?.EE_PARA_JUST === q.maParaAttribs?.EE_PARA_JUST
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
