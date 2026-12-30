// SPDX-License-Identifier: MPL-2.0
// @upstream editeng/source/editeng/impedit4.cxx partial
// ImpEditEngine's search (ImpSearch) and change of case (TransliterateText) over the paragraphs of
// a text. Reduced in them: the search options are match case, whole words, regular expressions and
// the direction (no similarity search, attributes or transliterations, and no search in a
// selection); words and sentences come from the platform's segmentation instead of the break
// iterator, and a paragraph is transliterated in one language. The other functions of the file
// (RTF and text import and export, spelling, conversion) are not here.
import { SearchParam, SearchType, TextSearch } from '../../../unotools/source/i18n/textsearch.ts';
import { transliterate, TransliterationFlags } from '../../../i18npool/source/transliteration/transliteration_body.ts';

/** The SvxSearchItem's options. */
export interface SearchItem { aSearchString: string; bMatchCase?: boolean; bWordOnly?: boolean; bRegExp?: boolean; bBackward?: boolean }
/** An EditPaM: a paragraph and an index in it. */
export interface EditPaM { nPara: number; nIndex: number }
/** An EditSelection inside a paragraph (a match does not go over a paragraph's end). */
export interface FoundSelection { nPara: number; nStart: number; nEnd: number }

const isWordChar = (s: string, i: number): boolean => i >= 0 && i < s.length && /[\p{L}\p{N}_]/u.test(s[i]!);

/** The first match from a position on, or null. */
export function ImpSearch(rSearchItem: SearchItem, rParas: readonly string[], rStartPos: EditPaM): FoundSelection | null {
  if (!rSearchItem.aSearchString) return null;
  const bBack = !!rSearchItem.bBackward;
  const nStartNode = rStartPos.nPara;
  const nEndNode = bBack ? 0 : rParas.length - 1;

  const aSearcher = new TextSearch(new SearchParam(rSearchItem.aSearchString, rSearchItem.bRegExp ? SearchType.Regexp : SearchType.Normal, !!rSearchItem.bMatchCase));

  // iterate over the paragraphs ...
  for (let nNode = nStartNode; bBack ? nNode >= nEndNode : nNode <= nEndNode; bBack ? nNode-- : nNode++) {
    const aParaStr = rParas[nNode]!;
    let nStartPos = 0;
    let nEndPos = aParaStr.length;
    if (nNode === nStartNode) {
      if (bBack) nEndPos = rStartPos.nIndex;
      else nStartPos = rStartPos.nIndex;
    }

    // Searching ...
    while (nStartPos <= nEndPos) {
      const r = bBack ? aSearcher.SearchBackward(aParaStr, nEndPos, nStartPos) : aSearcher.SearchForward(aParaStr, nStartPos, nEndPos);
      if (!r.bFound) break;
      const nFrom = Math.min(r.nStart, r.nEnd), nTo = Math.max(r.nStart, r.nEnd);
      // an empty match of a regular expression is none
      if (nTo > nFrom && (!rSearchItem.bWordOnly || !((isWordChar(aParaStr, nFrom - 1) && isWordChar(aParaStr, nFrom)) || (isWordChar(aParaStr, nTo - 1) && isWordChar(aParaStr, nTo))))) return { nPara: nNode, nStart: nFrom, nEnd: nTo };
      if (bBack) nEndPos = nTo - 1;
      else nStartPos = nFrom + 1;
    }
  }
  return null;
}

/** ImpEditEngine::HasText */
export const HasText = (rSearchItem: SearchItem, rParas: readonly string[]): boolean => ImpSearch({ ...rSearchItem, bBackward: false }, rParas, { nPara: 0, nIndex: 0 }) !== null;

/** A change a transliteration makes to a paragraph's text (eeTransliterationChgData). */
export interface TransliterationChange { nStart: number; nLen: number; aNewText: string }

/** TransliterateText for a paragraph's range: the changes, from the last to the first. */
export function TransliterateText(aNodeStr: string, nStartPos: number, nEndPos: number, nTransliterationMode: TransliterationFlags, sLang = 'en'): TransliterationChange[] {
  const aChanges: TransliterationChange[] = [];
  const add = (s: number, e: number): void => {
    if (e <= s) return;
    const aNewText = transliterate(nTransliterationMode, aNodeStr.slice(s, e), sLang);
    if (aNewText !== aNodeStr.slice(s, e)) aChanges.push({ nStart: s, nLen: e - s, aNewText });
  };
  if (nTransliterationMode === TransliterationFlags.TITLE_CASE) {
    // for 'capitalize every word' we need to iterate over each word
    for (const w of new Intl.Segmenter(sLang, { granularity: 'word' }).segment(aNodeStr)) {
      const ws = w.index, we = ws + w.segment.length;
      if (we > nStartPos && ws < nEndPos && w.segment.trim()) add(Math.max(ws, nStartPos), we);
    }
  } else if (nTransliterationMode === TransliterationFlags.SENTENCE_CASE) {
    // for 'sentence case' we need to iterate sentence by sentence
    for (const s of new Intl.Segmenter(sLang, { granularity: 'sentence' }).segment(aNodeStr)) {
      let ss = Math.max(s.index, nStartPos);
      const se = Math.min(s.index + s.segment.trimEnd().length, nEndPos);
      while (ss < se && /\s/.test(aNodeStr[ss]!)) ss++;
      add(ss, se);
    }
  } else add(nStartPos, nEndPos);
  return aChanges.reverse();
}
