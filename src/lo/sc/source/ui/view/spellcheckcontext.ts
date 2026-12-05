// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/spellcheckcontext.hxx reduced
// @upstream sc/source/ui/view/spellcheckcontext.cxx reduced
// sc::SpellCheckContext: the misspelled words of the cells, cached for the grid windows'
// automatic spell checking. Reduced: upstream lets an edit engine (ScTabEditEngine with
// CompleteOnlineSpelling) find the misspelled words; here each paragraph's words are found with
// Intl.Segmenter (as Writer's SwScanner does) and checked by the spell checker in the cell's
// language (ATTR_FONT_LANGUAGE), the primary language only as upstream. Edit text cells are cached
// by their text and language like string cells (upstream: by position, dropped when content
// changes); the cache is dropped when the spell checker's dictionaries or lists change (upstream
// sets the edit engine up again when the default language changes). Pivot tables are not ported,
// so their check is left out. Added: the painted misspelled words' positions (addShownWord), the
// hit test of the spelling popup (upstream asks the edit engine under the mouse).
import { ScAddress, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_EDIT, CELLTYPE_STRING, type ScRefCellValue } from '../../../inc/cellvalue.ts';
import { LANGUAGE_NONE, type SpellChecker } from '../../../../lingucomponent/source/spellcheck/spell/sspellimp.ts';
import type { ScDocument } from '../../core/data/document.ts';

/** editeng::MisspellRange: a misspelled word in a paragraph. */
export interface MisspellRange { mnStart: number; mnEnd: number }
/** editeng::MisspellRanges: the misspelled words of one paragraph. */
export interface MisspellRanges { mnParagraph: number; maRanges: MisspellRange[] }
export type MisspellRangesVec = MisspellRanges[];

/** A misspelled word as the grid window painted it, in the window's pixels. */
export interface ShownMisspelling { nCol: SCCOL; nRow: SCROW; nPara: number; nStart: number; nEnd: number; nLeft: number; nRight: number; nTop: number; nBottom: number }

/** LANGUAGE_SYSTEM: the cell has no language of its own (the pool default). */
const LANGUAGE_SYSTEM = '';

export class MisspellRangeResult {
  mpRanges: MisspellRangesVec | null;
  meCellLang: string;
  constructor(pRanges: MisspellRangesVec | null = null, eCellLang = '') {
    this.mpRanges = pRanges;
    this.meCellLang = eCellLang;
  }
  HasRanges(): boolean { return this.mpRanges !== null; }
}

const words = new Intl.Segmenter(undefined, { granularity: 'word' });

/** The words of a paragraph worth checking, with their offsets (the edit engine's word scan). */
export function* SpellWords(rText: string): Generator<{ word: string; start: number; end: number }> {
  for (const s of words.segment(rText)) {
    if (!s.isWordLike) continue;
    let word = s.segment, start = s.index;
    // Apostrophes at the ends are punctuation.
    while (word.length && /['’]/.test(word[0]!)) { word = word.slice(1); start++; }
    while (word.length && /['’]/.test(word[word.length - 1]!)) word = word.slice(0, -1);
    // Only words with letters are checked.
    if (!word || !/\p{L}/u.test(word)) continue;
    yield { word, start, end: start + word.length };
  }
}

/** The paragraphs of a text cell: a string cell's lines, an edit cell's paragraphs. */
export function CellParagraphs(rCell: ScRefCellValue): string[] {
  if (rCell.getType() === CELLTYPE_EDIT) {
    const pEdit = rCell.getEditText()!;
    const out: string[] = [];
    for (let i = 0; i < pEdit.GetParagraphCount(); i++) out.push(pEdit.GetText(i));
    return out;
  }
  return rCell.getString().split(/\r\n|\r|\n/);
}

/** SpellCheckContext::SpellCheckCache, reduced to one map by language and text. */
class SpellCheckCache {
  private maStringMisspells = new Map<string, MisspellRangesVec | null>();
  private static key(eLang: string, aText: string): string { return `${eLang}\u0000${aText}`; }

  query(eLang: string, aText: string): { bFound: boolean; pRanges: MisspellRangesVec | null } {
    const k = SpellCheckCache.key(eLang, aText);
    if (!this.maStringMisspells.has(k)) return { bFound: false, pRanges: null }; // Not available
    return { bFound: true, pRanges: this.maStringMisspells.get(k)! };
  }

  set(eLang: string, aText: string, pRanges: MisspellRangesVec | null): void { this.maStringMisspells.set(SpellCheckCache.key(eLang, aText), pRanges); }

  clear(): void { this.maStringMisspells.clear(); }
}

/** SpellCheckContext::SpellCheckResult: the last queried cell's result. */
class SpellCheckResult {
  mnCol: SCCOL = -1;
  mnRow: SCROW = -1;
  maRanges = new MisspellRangeResult();

  set(nCol: SCCOL, nRow: SCROW, rMisspells: MisspellRangeResult): void {
    this.mnCol = nCol;
    this.mnRow = nRow;
    this.maRanges = rMisspells;
  }

  query(): MisspellRangeResult { return this.maRanges; }

  clear(): void {
    this.mnCol = -1;
    this.mnRow = -1;
    this.maRanges = new MisspellRangeResult();
  }
}

/** Class shared between grid windows to cache spelling results. */
export class SpellCheckContext {
  private mpCache: SpellCheckCache | null = null;
  private mpResult: SpellCheckResult | null = null;
  private readonly rDoc: ScDocument;
  private readonly mpSpeller: SpellChecker;
  /** ScGlobal::GetEditDefaultLanguage: the language of cells without one. */
  private readonly mfnDefaultLanguage: () => string;
  private mnTab: SCTAB;
  private meLanguage: string;
  /** The spell checker's state the cache belongs to. */
  private mnSpellerVersion = -1;

  constructor(rDocument: ScDocument, nTab: SCTAB, pSpeller: SpellChecker, fnDefaultLanguage: () => string) {
    this.rDoc = rDocument;
    this.mnTab = nTab;
    this.mpSpeller = pSpeller;
    this.mfnDefaultLanguage = fnDefaultLanguage;
    this.meLanguage = fnDefaultLanguage();
    // defer init of the cache till the first query/set
  }

  /** The misspelled words of the last paint. */
  private maShownWords: ShownMisspelling[] = [];
  clearShownWords(): void { this.maShownWords = []; }
  addShownWord(r: ShownMisspelling): void { this.maShownWords.push(r); }
  /** The painted misspelled word at a point of the window, if any. */
  getShownWordAt(nX: number, nY: number): ShownMisspelling | null {
    return this.maShownWords.find((w) => nX >= w.nLeft && nX <= w.nRight && nY >= w.nTop && nY <= w.nBottom) ?? null;
  }

  dispose(): void {
    this.mpCache = null;
  }

  setTabNo(nTab: SCTAB): void {
    if (this.mnTab === nTab) return;
    this.mnTab = nTab;
    this.reset();
  }

  isMisspelled(nCol: SCCOL, nRow: SCROW): boolean {
    this.ensureResults(nCol, nRow);
    return !!this.mpResult!.query().mpRanges;
  }

  getMisspellRanges(nCol: SCCOL, nRow: SCROW): MisspellRangeResult {
    this.ensureResults(nCol, nRow);
    return this.mpResult!.query();
  }

  setMisspellRanges(nCol: SCCOL, nRow: SCROW, rRangeResult: MisspellRangeResult): void {
    if (!this.mpCache) this.reset();

    const aCell = this.rDoc.GetRefCellValue(new ScAddress(nCol, nRow, this.mnTab));
    const eType = aCell.getType();

    if (eType !== CELLTYPE_STRING && eType !== CELLTYPE_EDIT) return;

    const pRanges = rRangeResult.mpRanges;
    this.mpCache!.set(rRangeResult.meCellLang, CellParagraphs(aCell).join('\n'), pRanges ? pRanges.map((r) => ({ mnParagraph: r.mnParagraph, maRanges: [...r.maRanges] })) : null);
  }

  reset(): void {
    this.meLanguage = this.mfnDefaultLanguage();
    this.resetCache();
  }

  resetForContentChange(): void {
    this.resetCache(true /* bContentChangeOnly */);
  }

  private ensureResults(nCol: SCCOL, nRow: SCROW): void {
    if (!this.mpCache || this.mfnDefaultLanguage() !== this.meLanguage || this.mpSpeller.m_nVersion !== this.mnSpellerVersion) {
      this.reset();
      this.mnSpellerVersion = this.mpSpeller.m_nVersion;
    }

    const aCell = this.rDoc.GetRefCellValue(new ScAddress(nCol, nRow, this.mnTab));
    const eType = aCell.getType();

    if (eType !== CELLTYPE_STRING && eType !== CELLTYPE_EDIT) {
      // No spell-check required.
      this.mpResult!.set(nCol, nRow, new MisspellRangeResult());
      return;
    }

    // Cell content is either shared-string or EditTextObject

    // For spell-checking, we currently only use the primary
    // language; not CJK nor CTL.
    const pPattern = this.rDoc.GetPattern(nCol, nRow, this.mnTab);
    let eCellLang = pPattern.GetItem('ATTR_FONT_LANGUAGE');

    if (eCellLang === LANGUAGE_SYSTEM) eCellLang = this.meLanguage; // never use SYSTEM for spelling

    if (eCellLang === LANGUAGE_NONE) {
      this.mpResult!.set(nCol, nRow, new MisspellRangeResult()); // No need to spell check this cell.
      return;
    }

    const aParas = CellParagraphs(aCell);
    const aText = aParas.join('\n');
    const { bFound, pRanges: pCacheRanges } = this.mpCache!.query(eCellLang, aText);
    if (bFound) {
      // Cache hit.
      this.mpResult!.set(nCol, nRow, new MisspellRangeResult(pCacheRanges, eCellLang));
      return;
    }

    // Cache miss, the cell needs spell-check..
    let pRanges: MisspellRangesVec | null = [];
    aParas.forEach((rPara, nPara) => {
      const maRanges: MisspellRange[] = [];
      for (const w of SpellWords(rPara)) if (this.mpSpeller.isValid(w.word, eCellLang) === false) maRanges.push({ mnStart: w.start, mnEnd: w.end });
      if (maRanges.length) pRanges!.push({ mnParagraph: nPara, maRanges });
    });
    if (!pRanges.length) pRanges = null;

    this.mpResult!.set(nCol, nRow, new MisspellRangeResult(pRanges, eCellLang));
    this.mpCache!.set(eCellLang, aText, pRanges);
  }

  private resetCache(bContentChangeOnly = false): void {
    if (!this.mpResult) this.mpResult = new SpellCheckResult();
    else this.mpResult.clear();

    if (!this.mpCache) this.mpCache = new SpellCheckCache();
    else if (!bContentChangeOnly) this.mpCache.clear();
  }
}
