// SPDX-License-Identifier: MPL-2.0
// @upstream sw/source/core/doc/DocumentStatisticsManager.cxx reduced
// @upstream sw/inc/docstat.hxx partial
// The document statistics (SwDocStat) the word count and the statistics fields show, counted at
// once instead of incrementally on idle. SwTextNode::CountWords is reduced to the word
// boundaries of Intl.Segmenter and the characters as graphemes, each paragraph counted again only
// when its text changed; a field counts as one character and its text is not counted (upstream
// counts the fields' expansions); numbering labels, hidden paragraphs, deleted tracked changes
// and the paragraphs of comments are not counted separately. Images and OLE objects are the graphics and
// formulas in frames (the model keeps no SwGrfNode or SwOLENode), tables the table nodes. The
// characters excluding spaces are the graphemes that are not white space (upstream adds up the
// graphemes of the words of WordType::WORD_COUNT). UpdateDocStat writes the counts to the
// document properties when the document is saved, instead of on idle.
import type { SwDoc } from '../../../inc/doc.ts';
import type { SwTextNode } from '../../../inc/ndtxt.ts';

/** SwDocStat */
export interface SwDocStat {
  nTable: number;
  nGrf: number;
  nOLE: number;
  nPage: number;
  /** paragraphs with text */
  nPara: number;
  nWord: number;
  nChar: number;
  nCharExcludingSpaces: number;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });
/** SwTextNode::CountWords' cached counts (m_pParaIdleData_Impl's word and character counts), by paragraph. */
const paraStats = new WeakMap<SwTextNode, { text: string; words: number; chars: number; charsExcludingSpaces: number }>();

/** SwTextNode::CountWords for the whole paragraph: its words and characters (all, and those that are not white space). */
export function CountWords(n: SwTextNode): { words: number; chars: number; charsExcludingSpaces: number } {
  const text = n.GetText();
  let stat = paraStats.get(n);
  if (!stat || stat.text !== text) {
    let nWords = 0;
    for (const seg of words.segment(text)) if (seg.isWordLike) nWords++;
    let nChars = 0, nCharsExcludingSpaces = 0;
    for (const g of graphemes.segment(text)) {
      ++nChars;
      if (!/^\s+$/u.test(g.segment)) ++nCharsExcludingSpaces;
    }
    stat = { text, words: nWords, chars: nChars, charsExcludingSpaces: nCharsExcludingSpaces };
    paraStats.set(n, stat);
  }
  return stat;
}

/**
 * DocumentStatisticsManager::IncrementalDocStatCalculate, all at once: the text paragraphs from
 * the first of the body on, the tables, graphics and objects; `nPage` from the layout.
 */
export function GetUpdatedDocStat(rDoc: SwDoc, nPage = 0): SwDocStat {
  const aDocStat: SwDocStat = { nTable: 0, nGrf: 0, nOLE: 0, nPage, nPara: 0, nWord: 0, nChar: 0, nCharExcludingSpaces: 0 };
  const nodes = rDoc.GetNodes();
  for (let n: SwTextNode | null = nodes.FirstTextNode(); n; n = nodes.GoNext(n.GetIndex())) {
    const stat = CountWords(n);
    // count of non-empty paras
    if (n.GetText()) ++aDocStat.nPara;
    aDocStat.nWord += stat.words;
    aDocStat.nChar += stat.chars;
    aDocStat.nCharExcludingSpaces += stat.charsExcludingSpaces;
  }
  for (let i = 0; i < nodes.Count(); i++) if (nodes.node(i).IsTableNode()) ++aDocStat.nTable;
  for (const f of rDoc.GetFlyFormats()) {
    if (f.asChar ? f.asChar.math : f.fmt?.m_pMath) ++aDocStat.nOLE;
    else if (f.asChar ? f.asChar.graphic && !f.asChar.shape : f.fmt?.graphic) ++aDocStat.nGrf;
  }
  return aDocStat;
}

/**
 * DocumentStatisticsManager::UpdateDocStat's end of IncrementalDocStatCalculate: the counts to
 * the document properties (the page count only when there is a layout), without setting the
 * document modified (#i96786#).
 */
export function UpdateDocStat(rDoc: SwDoc, nPage = 0): SwDocStat {
  const aDocStat = GetUpdatedDocStat(rDoc, nPage);
  const aStat: [string, number][] = [['TableCount', aDocStat.nTable], ['ImageCount', aDocStat.nGrf], ['ObjectCount', aDocStat.nOLE]];
  if (aDocStat.nPage) aStat.push(['PageCount', aDocStat.nPage]);
  aStat.push(['ParagraphCount', aDocStat.nPara], ['WordCount', aDocStat.nWord], ['CharacterCount', aDocStat.nChar], ['NonWhitespaceCharacterCount', aDocStat.nCharExcludingSpaces]);
  rDoc.m_xDocProps.setDocumentStatistics(aStat);
  return aDocStat;
}
