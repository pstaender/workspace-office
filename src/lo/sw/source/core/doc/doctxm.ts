// SPDX-License-Identifier: MPL-2.0
// @upstream sw/source/core/doc/doctxm.cxx partial
// @upstream sw/source/core/doc/DocumentContentOperationsManager.cxx partial
// SwDoc's index marks: iterating them, the keys of the alphabetical index, the marks at a
// position, inserting (InsertPoolItem of an SwTOXMark), deleting and travelling between them, and
// the index types. The marks are RES_TXTATR_TOXMARK on their text (see tox.ts); a mark's position
// is the first run that carries it. GotoTOXMark orders marks at the same position by document
// order instead of by their addresses in memory.
import { CH_TXTATR_BREAKWORD } from '../../../inc/hintids.ts';
import type { SwDoc } from '../../../inc/doc.ts';
import type { SwPaM, SwPosition } from '../../../inc/pam.ts';
import type { SwTextNode } from '../../../inc/ndtxt.ts';
import { DefaultTOXBase, FORM_ALPHA_DELIMITER, FORM_ENTRY, FORM_PRIMARY_KEY, FORM_SECONDARY_KEY, GetTOXBaseType, SwTOIOptions, SwTOXElement, SwTOXMark, SwTOXType, type SwTOXBase } from '../../../inc/tox.ts';
import { SwTOIKeyType, SwTOXSearch, ToxAuthorityField, ToxAuthorityType, TOXTypes } from '../../../inc/toxe.ts';
import { SwTOXAuthority, SwTOXContent, SwTOXCustom, SwTOXIndex, SwTOXInternational, SwTOXPara, SwTOXSortTabBase, TOXSortType } from '../tox/txmsrt.ts';

/** Where a mark is: its paragraph, its start and end (start + 1 for a mark with an alternative text). */
export interface SwTextTOXMark { pMark: SwTOXMark; pTextNd: SwTextNode; nStart: number; nEnd: number }

/** The marks of one paragraph, in the order of their start. */
export function GetTextTOXMarks(pTextNd: SwTextNode): SwTextTOXMark[] {
  const out = new Map<SwTOXMark, SwTextTOXMark>();
  for (const h of pTextNd.m_aHints) {
    for (const m of h.aAttrs.RES_TXTATR_TOXMARK ?? []) {
      const got = out.get(m);
      if (got) got.nEnd = Math.max(got.nEnd, h.nEnd);
      else out.set(m, { pMark: m, pTextNd, nStart: h.nStart, nEnd: h.nEnd });
    }
  }
  return [...out.values()].sort((a, b) => a.nStart - b.nStart);
}

/** Iterate over all SwTOXMark, if the function returns false, iteration is stopped */
export function ForEachTOXMark(rDoc: SwDoc, rFunc: (rTextMark: SwTextTOXMark) => boolean): void {
  const nodes = rDoc.GetNodes();
  for (let i = 0; i < nodes.Count(); ++i) {
    const pNode = nodes.node(i);
    if (!pNode.IsTextNode() || !pNode.m_aHints.length) continue;
    for (const m of GetTextTOXMarks(pNode)) if (!rFunc(m)) return;
  }
}

/** SwTOXMark::GetTextTOXMark: where the mark is in the document, or null. */
export function FindTextTOXMark(rDoc: SwDoc, pMark: SwTOXMark): SwTextTOXMark | null {
  let found: SwTextTOXMark | null = null;
  ForEachTOXMark(rDoc, (m) => { if (m.pMark === pMark) found = m; return !found; });
  return found;
}

/** SwTOXMark::GetText with the mark's text in the document. */
export function GetTOXMarkText(rDoc: SwDoc, pMark: SwTOXMark): string {
  const t = FindTextTOXMark(rDoc, pMark);
  return pMark.GetText(t?.pTextNd.GetText(), t?.nStart, t?.nEnd);
}

export function GetTOIKeys(rDoc: SwDoc, eTyp: SwTOIKeyType): string[] {
  const rArr: string[] = [];
  // Look up all Primary and Secondary via the Pool
  ForEachTOXMark(rDoc, ({ pMark: rItem }) => {
    const pTOXType = rItem.GetTOXType();
    if (pTOXType.GetType() !== TOXTypes.TOX_INDEX) return true;
    const sStr = SwTOIKeyType.TOI_PRIMARY === eTyp ? rItem.GetPrimaryKey() : rItem.GetSecondaryKey();
    if (sStr) rArr.push(sStr);
    return true;
  });
  return rArr;
}

/** Get current table of contents Mark. */
export function GetCurTOXMark(rPos: SwPosition): SwTOXMark[] {
  const rArr: SwTOXMark[] = [];
  // search on Position rPos for all SwTOXMarks
  const pTextNd = rPos.GetNode();
  if (!pTextNd?.IsTextNode() || !pTextNd.m_aHints.length) return rArr;
  const nCurrentPos = rPos.GetContentIndex();
  for (const pHt of GetTextTOXMarks(pTextNd)) {
    const nSttIdx = pHt.nStart;
    if (nSttIdx < nCurrentPos) {
      // also check the end
      if (pHt.pMark.IsAlternativeText() || pHt.nEnd <= nCurrentPos) continue; // keep searching
    } else if (nSttIdx > nCurrentPos) {
      // If Hint's Start is greater than rPos, break, because
      // the attributes are sorted by Start!
      break;
    }
    rArr.push(pHt.pMark);
  }
  return rArr;
}

/** The marks of [nStart, nEnd) of a paragraph with `pMark` added to (or, when null, `pOld` taken from) each run. */
export function SetMarks(pTextNd: SwTextNode, nStart: number, nEnd: number, pMark: SwTOXMark | null, pOld: SwTOXMark | null): void {
  const cuts = new Set([nStart, nEnd]);
  for (const h of pTextNd.m_aHints) for (const c of [h.nStart, h.nEnd]) if (c > nStart && c < nEnd) cuts.add(c);
  const sorted = [...cuts].sort((a, b) => a - b);
  for (let i = 0; i + 1 < sorted.length; i++) {
    const s = sorted[i]!, e = sorted[i + 1]!;
    const have = (pTextNd.GetCharAttrAt('RES_TXTATR_TOXMARK', s) ?? []).filter((m) => m !== pOld);
    const marks = pMark ? [...have, pMark] : have;
    if (marks.length) pTextNd.SetAttr(s, e, { RES_TXTATR_TOXMARK: marks });
    else pTextNd.ResetAttr(s, e, ['RES_TXTATR_TOXMARK']);
  }
}

/**
 * SwEditShell::Insert(const SwTOXMark&) and DocumentContentOperationsManager::InsertPoolItem for
 * each range: a mark with an alternative text is inserted at the start of each range on a
 * placeholder character; one without marks each non-empty range (up to the end of its first
 * paragraph). Every range gets a copy of the mark of its own. Returns the marks inserted.
 */
export function InsertTOXMark(rDoc: SwDoc, pam: SwPaM, rMark: SwTOXMark, aRanges?: { node: SwTextNode; nStart: number; nEnd: number }[]): SwTOXMark[] {
  const bInsAtPos = rMark.IsAlternativeText();
  const ranges = aRanges ?? (() => {
    const s = pam.Start(), e = pam.End();
    return [{ node: s.GetNode(), nStart: s.GetContentIndex(), nEnd: e.GetNode() === s.GetNode() ? e.GetContentIndex() : s.GetNode().Len() }];
  })();
  const todo = ranges.filter((r) => bInsAtPos || r.nEnd > r.nStart);
  if (!todo.length) return [];
  const idx = todo.map((r) => r.node.GetIndex());
  const out: SwTOXMark[] = [];
  rDoc.recorded('toxmark', pam, Math.min(...idx), Math.max(...idx), () => {
    // From the end, so that the placeholders do not move the ranges still to come.
    for (const r of [...todo].sort((a, b) => b.node.GetIndex() - a.node.GetIndex() || b.nStart - a.nStart)) {
      const pMark = out.length ? rMark.Clone() : rMark;
      out.push(pMark);
      if (bInsAtPos) {
        // Inside a marked text, the placeholder belongs to the marks around it too.
        r.node.InsertText(CH_TXTATR_BREAKWORD, r.nStart);
        r.node.SetAttr(r.nStart, r.nStart + 1, { RES_TXTATR_TOXMARK: [...(r.node.GetCharAttrAt('RES_TXTATR_TOXMARK', r.nStart) ?? []), pMark] });
      } else SetMarks(r.node, r.nStart, r.nEnd, pMark, null);
    }
  });
  return out.reverse();
}

/** Delete table of contents Mark */
export function DeleteTOXMark(rDoc: SwDoc, pam: SwPaM, pTOXMark: SwTOXMark): void {
  const pTextTOXMark = FindTextTOXMark(rDoc, pTOXMark);
  if (!pTextTOXMark) return;
  const rTextNd = pTextTOXMark.pTextNd;
  rDoc.recorded('toxmark-delete', pam, rTextNd.GetIndex(), rTextNd.GetIndex(), () => {
    if (pTOXMark.IsAlternativeText()) rTextNd.EraseText(pTextTOXMark.nStart, 1);
    else SetMarks(rTextNd, pTextTOXMark.nStart, pTextTOXMark.nEnd, null, pTOXMark);
  });
}

/** Replaces a mark by a changed copy of it, where it is (SwTOXMgr::UpdateTOXMark changes it in place). */
export function ReplaceTOXMark(rDoc: SwDoc, pam: SwPaM, pOld: SwTOXMark, pNew: SwTOXMark): void {
  const t = FindTextTOXMark(rDoc, pOld);
  if (!t) return;
  rDoc.recorded('toxmark', pam, t.pTextNd.GetIndex(), t.pTextNd.GetIndex(), () => {
    for (const h of t.pTextNd.m_aHints) {
      const marks = h.aAttrs.RES_TXTATR_TOXMARK;
      if (marks?.includes(pOld)) h.aAttrs = { ...h.aAttrs, RES_TXTATR_TOXMARK: marks.map((m) => (m === pOld ? pNew : m)) };
    }
    t.pTextNd.m_nVersion++;
  });
}

/** Travel between table of content Marks */
export function GotoTOXMark(rDoc: SwDoc, rCurTOXMark: SwTOXMark, eDir: SwTOXSearch): SwTOXMark {
  const pType = rCurTOXMark.GetTOXType();
  const aMarks: SwTextTOXMark[] = [];
  ForEachTOXMark(rDoc, (m) => { if (m.pMark.GetTOXType() === pType) aMarks.push(m); return true; });
  const nCur = aMarks.findIndex((m) => m.pMark === rCurTOXMark);
  if (nCur < 0) return rCurTOXMark;
  const text = (m: SwTextTOXMark) => m.pMark.GetText(m.pTextNd.GetText(), m.nStart, m.nEnd);
  const sCur = text(aMarks[nCur]!);
  const bSame = eDir === SwTOXSearch.TOX_SAME_NXT || eDir === SwTOXSearch.TOX_SAME_PRV;
  const nStep = eDir === SwTOXSearch.TOX_NXT || eDir === SwTOXSearch.TOX_SAME_NXT ? 1 : -1;
  for (let i = nCur + nStep; i >= 0 && i < aMarks.length; i += nStep) {
    if (bSame && text(aMarks[i]!) !== sCur) continue;
    return aMarks[i]!.pMark;
  }
  // We couldn't find a successor
  return rCurTOXMark;
}

export function GetTOXTypeCount(rDoc: SwDoc, eTyp: TOXTypes): number {
  return rDoc.m_pTOXTypes.filter((t) => t.GetType() === eTyp).length;
}

export function GetTOXType(rDoc: SwDoc, eTyp: TOXTypes, nId: number): SwTOXType | null {
  return rDoc.m_pTOXTypes.filter((t) => t.GetType() === eTyp)[nId] ?? null;
}

export function InsertTOXType(rDoc: SwDoc, rTyp: SwTOXType): SwTOXType {
  rDoc.m_pTOXTypes.push(rTyp);
  return rTyp;
}

/** SwTOXMgr::GetUserTypeID: the user-defined index of that name, created when missing. */
export function GetUserTOXType(rDoc: SwDoc, rStr: string): SwTOXType {
  const got = rDoc.m_pTOXTypes.find((t) => t.GetType() === TOXTypes.TOX_USER && t.GetTypeName() === rStr);
  return got ?? InsertTOXType(rDoc, new SwTOXType(TOXTypes.TOX_USER, rStr));
}

/** A page an entry's source is on: its number, and that number as the page style shows it. */
export interface SwTOXPageNum { nNum: number; sNum: string }

/** An entry as ToxTextGenerator::GenerateText makes it: its level, text and placeholders. */
export interface SwTOXGeneratedEntry {
  nLevel: number;
  sText: string;
  /** Where the page numbers go (C_NUM_REPL), or -1 without page numbers. */
  nPageNums: number;
  /** The sort element, for the page numbers and links of its sources. */
  pSort: SwTOXSortTabBase;
}

/**
 * SwTOXBaseSection, reduced: collecting and sorting an index's entries (Update's UpdateMarks,
 * UpdateOutline, UpdateAuthorities, InsertAlphaDelimiter, InsertSorted, GetKeyRange) and their text
 * (ToxTextGenerator::GenerateText with SwForm's default patterns) and page numbers
 * (UpdatePageNum_). Making the paragraphs is SwDoc::InsertTableOf's. Not ported: entries from
 * styles, objects, tables, frames and captions, from the own chapter only, comma separated forms,
 * and the form's own patterns (the Entries page).
 */
export class SwTOXBaseSection {
  m_rDoc: SwDoc;
  m_rBase: SwTOXBase;
  m_aSortArr: SwTOXSortTabBase[] = [];

  constructor(rDoc: SwDoc, rBase: SwTOXBase) {
    this.m_rDoc = rDoc;
    this.m_rBase = rBase;
  }

  GetType(): TOXTypes { return GetTOXBaseType(this.m_rBase); }
  GetOptions(): number { return this.m_rBase.nOptions ?? 0; }
  GetLevel(): number { return this.m_rBase.levels; }
  GetCreateType(): number { return this.m_rBase.nCreateType ?? DefaultTOXBase(this.GetType()).nCreateType!; }

  /** The entries of SwTOXBaseSection::Update, sorted. */
  Update(): void {
    const rDoc = this.m_rDoc;
    const aIntl = new SwTOXInternational(rDoc.m_aDefaults.RES_CHRATR_LANGUAGE ?? 'en-US', TOXTypes.TOX_INDEX === this.GetType() ? this.GetOptions() : SwTOIOptions.NONE);
    SwTOXSortTabBase.nOpt = TOXTypes.TOX_INDEX === this.GetType() ? this.GetOptions() : SwTOIOptions.NONE;
    this.m_aSortArr = [];
    if (this.GetCreateType() & SwTOXElement.Mark) this.UpdateMarks(aIntl);
    if (this.GetCreateType() & SwTOXElement.OutlineLevel) this.UpdateOutline(aIntl);
    if (TOXTypes.TOX_AUTHORITIES === this.GetType()) this.UpdateAuthorities(aIntl);
    // Insert AlphaDelimiters if needed (just for keywords)
    if (TOXTypes.TOX_INDEX === this.GetType() && this.GetOptions() & SwTOIOptions.AlphaDelimiter) this.InsertAlphaDelimiter(aIntl);
  }

  /** Whether a paragraph's entries count: in the body, not an index's own paragraph. */
  private UseNode(pNd: SwTextNode): boolean {
    return !pNd.m_aSet.RES_PARATR_TOX_ID && pNd.m_pStartOfSection === this.m_rDoc.GetNodes().m_pStartOfContent;
  }

  InsertAlphaDelimiter(rIntl: SwTOXInternational): void {
    let sLastDeli = '';
    let i = 0;
    while (i < this.m_aSortArr.length) {
      const nLevel = this.m_aSortArr[i]!.GetLevel();
      // Skip AlphaDelimiter
      if (nLevel === FORM_ALPHA_DELIMITER) { i++; continue; }
      const sDeli = rIntl.GetIndexKey(this.m_aSortArr[i]!.GetText());
      // Do we already have a Delimiter?
      if (sDeli && sLastDeli !== sDeli) {
        // We skip all that are less than a small Blank (these are special characters)
        if (' ' <= sDeli[0]!) {
          this.m_aSortArr.splice(i, 0, new SwTOXCustom({ sText: sDeli, sReading: '' }, FORM_ALPHA_DELIMITER, rIntl));
          i++;
        }
        sLastDeli = sDeli;
      }
      // Skip until we get to the same or a lower Level
      do { i++; } while (i < this.m_aSortArr.length && this.m_aSortArr[i]!.GetLevel() > nLevel);
    }
  }

  /** Create from Marks */
  UpdateMarks(rIntl: SwTOXInternational): void {
    const eTOXTyp = this.GetType();
    ForEachTOXMark(this.m_rDoc, (rMark) => {
      const rTOXMark = rMark.pMark;
      const pType = rTOXMark.GetTOXType();
      if (pType.GetType() !== eTOXTyp || (eTOXTyp === TOXTypes.TOX_USER && pType.GetTypeName() !== (this.m_rBase.sTypeName ?? 'User-Defined'))) return true;
      if (!this.UseNode(rMark.pTextNd)) return true;
      if (TOXTypes.TOX_INDEX === eTOXTyp) {
        // index entry mark
        this.InsertSorted(new SwTOXIndex(rMark.pTextNd, rMark, this.GetOptions(), FORM_ENTRY, rIntl));
        if (this.GetOptions() & SwTOIOptions.KeyAsEntry && rTOXMark.GetPrimaryKey()) {
          this.InsertSorted(new SwTOXIndex(rMark.pTextNd, rMark, this.GetOptions(), FORM_PRIMARY_KEY, rIntl));
          if (rTOXMark.GetSecondaryKey()) this.InsertSorted(new SwTOXIndex(rMark.pTextNd, rMark, this.GetOptions(), FORM_SECONDARY_KEY, rIntl));
        }
      } else if (TOXTypes.TOX_USER === eTOXTyp || rTOXMark.GetLevel() <= this.GetLevel()) {
        // table of content mark, also used for user marks
        this.InsertSorted(new SwTOXContent(rMark.pTextNd, rMark, rIntl));
      }
      return true;
    });
  }

  /** Generate table of contents from outline */
  UpdateOutline(rIntl: SwTOXInternational): void {
    for (const pTextNd of this.m_rDoc.allText()) {
      if (!this.UseNode(pTextNd)) continue;
      const nLevel = (this.m_rDoc.constructor as typeof SwDoc).OutlineLevel(pTextNd);
      if (nLevel > 0 && nLevel <= this.GetLevel() && pTextNd.GetText().trim()) this.InsertSorted(new SwTOXPara(pTextNd, nLevel, rIntl));
    }
  }

  UpdateAuthorities(rIntl: SwTOXInternational): void {
    const pType = this.m_rDoc.m_pAuthorityFieldType;
    for (const pTextNode of this.m_rDoc.allText()) {
      if (!this.UseNode(pTextNode) && pTextNode.m_aSet.RES_PARATR_TOX_ID) continue;
      for (const h of pTextNode.m_aHints) {
        const f = h.aAttrs.RES_TXTATR_FIELD;
        if (f?.type !== 'TableOfAuthorities' || !f.m_xAuthEntry) continue;
        if (h.aAttrs.RES_TXTATR_REDLINE?.type === 'Delete') continue;
        this.InsertSorted(new SwTOXAuthority(pTextNode, h.nStart, f, pType, rIntl));
      }
    }
  }

  InsertSorted(pNew: SwTOXSortTabBase): void {
    let aRange: [number, number] = [0, this.m_aSortArr.length];
    if (TOXTypes.TOX_INDEX === this.GetType() && pNew.pTextMark) {
      const rMark = pNew.pTextMark.pMark;
      // Evaluate Key
      // Calculate the range where to insert
      if (!(this.GetOptions() & SwTOIOptions.KeyAsEntry) && rMark.GetPrimaryKey()) {
        aRange = this.GetKeyRange(rMark.GetPrimaryKey(), rMark.GetPrimaryKeyReading(), pNew, FORM_PRIMARY_KEY, aRange);
        if (rMark.GetSecondaryKey()) aRange = this.GetKeyRange(rMark.GetSecondaryKey(), rMark.GetSecondaryKeyReading(), pNew, FORM_SECONDARY_KEY, aRange);
      }
    }
    // Search for identical entries and remove the trailing one
    if (TOXTypes.TOX_AUTHORITIES === this.GetType()) {
      for (let i = aRange[0]; i < aRange[1]; ++i) {
        const pOld = this.m_aSortArr[i]!;
        if (pOld.equivalent(pNew)) {
          if (pOld.sort_lt(pNew)) return;
          // remove the old content
          this.m_aSortArr.splice(i, 1);
          aRange = [aRange[0], aRange[1] - 1];
          break;
        }
      }
    }
    // find position and insert
    let i: number;
    for (i = aRange[0]; i < aRange[1]; ++i) {
      // Only check for same level
      const pOld = this.m_aSortArr[i]!;
      if (pOld.equivalent(pNew)) {
        if (TOXTypes.TOX_AUTHORITIES !== this.GetType()) {
          // Own entry for double entries or keywords
          if (pOld.nType === TOXSortType.TOX_SORT_CUSTOM && SwTOXSortTabBase.GetOptions() & SwTOIOptions.KeyAsEntry) continue;
          if (!(SwTOXSortTabBase.GetOptions() & SwTOIOptions.SameEntry)) {
            // Own entry
            this.m_aSortArr.splice(i, 0, pNew);
            return;
          }
          // If the own entry is already present, add it to the references list
          pOld.aTOXSources.push(pNew.aTOXSources[0]!);
          return;
        }
      }
      if (pNew.sort_lt(pOld)) break;
    }
    // Skip SubLevel
    while (TOXTypes.TOX_INDEX === this.GetType() && i < aRange[1] && this.m_aSortArr[i]!.GetLevel() > pNew.GetLevel()) i++;
    // Insert at position i
    this.m_aSortArr.splice(i, 0, pNew);
  }

  /** Find Key Range and insert if possible */
  GetKeyRange(rStr: string, rStrReading: string, rNew: SwTOXSortTabBase, nLevel: number, rRange: [number, number]): [number, number] {
    const rIntl = rNew.pTOXIntl;
    const aToCompare = { sText: rStr, sReading: rStrReading };
    if (SwTOIOptions.InitialCaps & this.GetOptions()) aToCompare.sText = rIntl.ToUpper(aToCompare.sText, 0) + aToCompare.sText.slice(1);
    const [nMin, nMax] = rRange;
    let i: number;
    for (i = nMin; i < nMax; ++i) {
      const pBase = this.m_aSortArr[i]!;
      if (rIntl.IsEqual(pBase.GetText(), aToCompare) && pBase.GetLevel() === nLevel) break;
    }
    if (i === nMax) {
      // If not already present, create and insert
      const pKey = new SwTOXCustom(aToCompare, nLevel, rIntl);
      for (i = nMin; i < nMax; ++i) if (nLevel === this.m_aSortArr[i]!.GetLevel() && pKey.sort_lt(this.m_aSortArr[i]!)) break;
      this.m_aSortArr.splice(i, 0, pKey);
    }
    const nStart = i + 1;
    const nEnd = this.m_aSortArr.length;
    // Find end of range
    for (i = nStart; i < nEnd; ++i) if (this.m_aSortArr[i]!.GetLevel() <= nLevel) return [nStart, i];
    return [nStart, nEnd];
  }

  /**
   * ToxTextGenerator::GenerateText with the default pattern of the entry's level (SwForm::SwForm):
   * the entry (a bibliography's "Short name: Author, Title, Year", with the URL for web pages), then
   * a tab and the page numbers, except for a bibliography and an alphabetical delimiter.
   */
  GenerateText(nCnt: number): SwTOXGeneratedEntry {
    const rBase = this.m_aSortArr[nCnt]!;
    const nLvl = rBase.GetLevel();
    const eType = this.GetType();
    let sText = '';
    let nPageNums = -1;
    if (TOXTypes.TOX_AUTHORITIES === eType) {
      // lcl_FillAuthPattern
      sText += rBase.FillText(ToxAuthorityField.AUTH_FIELD_IDENTIFIER) + ': ';
      const nVals = [ToxAuthorityField.AUTH_FIELD_AUTHOR, ToxAuthorityField.AUTH_FIELD_TITLE, ToxAuthorityField.AUTH_FIELD_YEAR,
        nLvl - 1 === ToxAuthorityType.AUTH_TYPE_WWW ? ToxAuthorityField.AUTH_FIELD_URL : ToxAuthorityField.AUTH_FIELD_END];
      for (let i = 0; i < nVals.length; ++i) {
        if (nVals[i] === ToxAuthorityField.AUTH_FIELD_END) break;
        if (i > 0) sText += ', ';
        sText += rBase.FillText(nVals[i]!);
      }
    } else {
      sText += rBase.GetText().sText;
      if (!(TOXTypes.TOX_INDEX === eType && nLvl === FORM_ALPHA_DELIMITER)) {
        sText += '\t';
        // ConstructPageNumberPlaceholder: nothing for an entry without sources (a key)
        if (rBase.aTOXSources.length) nPageNums = sText.length;
      }
    }
    return { nLevel: nLvl, sText, nPageNums, pSort: rBase };
  }

  /**
   * UpdatePageNum and UpdatePageNum_: the page numbers of an entry's sources, sorted, an
   * alphabetical index's following pages as "f."/"ff." or a range; with the ranges of the numbers of
   * main entries, which get the main entry character style.
   */
  PageNumText(pSortBase: SwTOXSortTabBase, pageOf: (pNd: SwTextNode, nPos: number) => SwTOXPageNum): { sText: string; aMain: [number, number][] } {
    const aNums: SwTOXPageNum[] = []; // the PageNumber
    const aMainNums: number[] = []; // contains page numbers of main entries
    for (const rTOXSource of pSortBase.aTOXSources) {
      const nPage = pageOf(rTOXSource.pNd, rTOXSource.nPos);
      // Insert as sorted
      let i: number;
      for (i = 0; i < aNums.length && aNums[i]!.nNum < nPage.nNum; ++i);
      if (i >= aNums.length || aNums[i]!.nNum !== nPage.nNum) aNums.splice(i, 0, nPage);
      // is it a main entry?
      if (TOXSortType.TOX_SORT_INDEX === pSortBase.nType && rTOXSource.bMainEntry) aMainNums.push(nPage.nNum);
    }
    const aIntl = pSortBase.pTOXIntl;
    const lcl_HasMainEntry = (n: number) => aMainNums.includes(n);
    const xCharStyleIdx: number[] = [];
    if (!aNums.length) return { sText: '', aMain: [] };
    let nOld = aNums[0]!.nNum, nBeg = nOld, nCount = 0;
    let aNumStr = aNums[0]!.sNum;
    let nBegIdx = 0;
    if (lcl_HasMainEntry(nBeg)) xCharStyleIdx.push(0);
    const S_PAGE_DELI = ', ';
    const opts = this.GetOptions();
    let i: number;
    for (i = 1; i < aNums.length; ++i) {
      if (TOXTypes.TOX_INDEX === this.GetType()) {
        // Summarize for the following
        // Add up all following
        // break up if main entry starts or ends and
        // insert a char style index
        const bMainEntryChanges = lcl_HasMainEntry(nOld) !== lcl_HasMainEntry(aNums[i]!.nNum);
        if (nOld === aNums[i]!.nNum - 1 && !bMainEntryChanges && opts & (SwTOIOptions.FF | SwTOIOptions.Dash)) nCount++;
        else {
          // Flush for the following old values
          if (opts & SwTOIOptions.FF) {
            if (nCount >= 1) aNumStr += aIntl.GetFollowingText(nCount > 1);
          } else if (nCount) {
            //#58127# If nCount == 0, then the only PageNumber is already in aNumStr!
            aNumStr += nCount === 1 ? S_PAGE_DELI : '-';
            aNumStr += aNums[nBegIdx + nCount]!.sNum;
          }
          // Create new String
          nBeg = aNums[i]!.nNum;
          nBegIdx = i;
          aNumStr += S_PAGE_DELI;
          //the change of the character style must apply after sPageDeli is appended
          if (bMainEntryChanges) xCharStyleIdx.push(aNumStr.length);
          aNumStr += aNums[i]!.sNum;
          nCount = 0;
        }
        nOld = aNums[i]!.nNum;
      } else {
        // Insert all Numbers
        aNumStr += aNums[i]!.sNum;
        if (i + 1 !== aNums.length) aNumStr += S_PAGE_DELI;
      }
    }
    // Other indexes list every number (upstream's loop runs the first two together).
    if (TOXTypes.TOX_INDEX !== this.GetType()) aNumStr = aNums.map((n) => n.sNum).join(S_PAGE_DELI);
    // Flush when ending and the following old values
    if (TOXTypes.TOX_INDEX === this.GetType()) {
      if (opts & SwTOIOptions.FF) {
        if (nCount >= 1) aNumStr += aIntl.GetFollowingText(nCount > 1);
      } else {
        if (nCount >= 2) aNumStr += '-';
        else if (nCount === 1) aNumStr += S_PAGE_DELI;
        //#58127# If nCount == 0, then the only PageNumber is already in aNumStr!
        if (nCount) aNumStr += aNums[nBegIdx + nCount]!.sNum;
      }
    }
    // eventually the last index must me appended
    if (xCharStyleIdx.length & 0x01) xCharStyleIdx.push(aNumStr.length);
    const aMain: [number, number][] = [];
    for (let j = 0; j + 1 < xCharStyleIdx.length; j += 2) aMain.push([xCharStyleIdx[j]!, xCharStyleIdx[j + 1]!]);
    return { sText: aNumStr, aMain };
  }
}
