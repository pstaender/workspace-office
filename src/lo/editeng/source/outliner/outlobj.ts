// SPDX-License-Identifier: MPL-2.0
// @upstream include/editeng/outlobj.hxx reduced
// @upstream editeng/source/outliner/outlobj.cxx reduced
// OutlinerParaObject, reduced: the paragraphs of a text object's text and each paragraph's outline
// depth (ParagraphDataVector), and the outliner mode it was made in. The EditTextObject's
// character and paragraph attributes, fields and the vertical writing flag are left out: the
// text is plain. An OutlinerParaObject is never changed once made; edits make a new one.
// Outliner::SetText's reading of leading tabs as the depth in an outline object
// (Outliner::ImpConvertEdtToOut) is FromText.

/** OutlinerMode (include/editeng/outliner.hxx) */
export const OutlinerMode = {
  DontKnow: 0x0000,
  TextObject: 0x0001,
  TitleObject: 0x0002,
  OutlineObject: 0x0003,
  OutlineView: 0x0004,
} as const;
export type OutlinerMode = (typeof OutlinerMode)[keyof typeof OutlinerMode];

/**
 * One paragraph: its text and outline depth (Paragraph::nDepth; -1 is no outline level), and
 * EE_PARA_BULLETSTATE (false: an outline paragraph without its bullet; absent is on).
 */
export interface OutlinerParagraph { readonly aText: string; readonly nDepth: number; readonly bBulletState?: boolean }

export class OutlinerParaObject {
  private readonly maParagraphs: readonly OutlinerParagraph[];
  private readonly meOutlinerMode: OutlinerMode;

  constructor(aParagraphs: readonly OutlinerParagraph[], eMode: OutlinerMode = OutlinerMode.TextObject) {
    this.maParagraphs = aParagraphs.length ? aParagraphs.map((p) => (p.bBulletState === false ? { aText: p.aText, nDepth: p.nDepth, bBulletState: false } : { aText: p.aText, nDepth: p.nDepth })) : [{ aText: '', nDepth: -1 }];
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
  /** Whether there is no text at all (a single empty paragraph). */
  IsEmpty(): boolean { return this.maParagraphs.every((p) => !p.aText); }

  equals(r: OutlinerParaObject): boolean {
    return this.meOutlinerMode === r.meOutlinerMode && this.maParagraphs.length === r.maParagraphs.length
      && this.maParagraphs.every((p, i) => p.aText === r.maParagraphs[i]!.aText && p.nDepth === r.maParagraphs[i]!.nDepth && (p.bBulletState !== false) === (r.maParagraphs[i]!.bBulletState !== false));
  }
}
