// SPDX-License-Identifier: MPL-2.0
// @upstream lingucomponent/source/hyphenator/hyphen/hyphenimp.cxx partial
// @upstream linguistic/source/hyphdsp.cxx reduced
// The hyphenator: Hyphenator::hyphenate and getHyphens, over libhyphen's pattern dictionaries
// (hyph_*.dic). The dictionaries are supplied per locale by the caller (the web shell loads them,
// as it loads the spelling dictionaries). libhyphen itself (external/hyphen, hyphen.c, not part of
// the core repository) is translated below from its hnj_hyphen_load_line, hnj_hyphen_load_impl,
// hnj_hyphen_hyph_depth, hnj_hyphen_lhmin, hnj_hyphen_rhmin, hnj_hyphen_nohyphen and
// hnj_hyphen_hyphenate3, working on UTF-16 strings instead of bytes (the dictionary is decoded
// from its charset first, so hnj_hyphen_norm and the UTF-8 byte counting fall away).
// Reduced: non-standard hyphenation (patterns with a /replacement, such as Hungarian "ssz/sz=sz")
// is left out: such patterns are not loaded, so there is no break at their points; ligatures are
// not counted (hnj_ligature). The morphological analysis that keeps compound words from being
// hyphenated near their stem boundaries comes from an analyzer the caller sets (upstream asks the
// spell checker with SPELLML; here the web shell supplies LanguageTool's compound splitter).

// ---------------------------------------------------------------------------------------------
// libhyphen

/** HyphenDict: one level of patterns. States are the prefixes of the patterns' words. */
export class HyphenDict {
  cset = '';
  utf8 = false;
  lhmin = 0;
  rhmin = 0;
  clhmin = 0;
  crhmin = 0;
  nohyphen: string[] = [];
  /** The states (every prefix of a pattern word, '' included) and the match of those that are patterns. */
  states = new Map<string, number[] | null>();
  /** fallback_state: the longest proper suffix of a state that is a state ('' falls back to none). */
  private fallback = new Map<string, string | null>();
  nextlevel: HyphenDict | null = null;

  constructor() { this.states.set('', null); }

  /** hnj_hyphen_load_line */
  load_line(buf: string): void {
    if (buf.startsWith('LEFTHYPHENMIN')) { this.lhmin = parseInt(buf.slice(13), 10) || 0; return; }
    if (buf.startsWith('RIGHTHYPHENMIN')) { this.rhmin = parseInt(buf.slice(14), 10) || 0; return; }
    if (buf.startsWith('COMPOUNDLEFTHYPHENMIN')) { this.clhmin = parseInt(buf.slice(21), 10) || 0; return; }
    if (buf.startsWith('COMPOUNDRIGHTHYPHENMIN')) { this.crhmin = parseInt(buf.slice(22), 10) || 0; return; }
    if (buf.startsWith('NOHYPHEN')) {
      const space = buf.slice(8).replace(/^[ \t]+/, '').replace(/[\r\n]+$/, '');
      this.nohyphen = space ? space.split(',') : [];
      return;
    }
    // non-standard hyphenation is not ported (see the header)
    if (buf.includes('/')) return;
    let word = '';
    const pattern: number[] = [0];
    for (let i = 0; i < buf.length && buf.charCodeAt(i) > 32; i++) {
      const c = buf[i]!;
      if (c >= '0' && c <= '9') pattern[pattern.length - 1] = c.charCodeAt(0) - 48;
      else { word += c; pattern.push(0); }
    }
    if (!word) return;
    // Optimize away leading zeroes
    let i = 0;
    for (; i < pattern.length && pattern[i] === 0; i++);
    this.states.set(word, pattern.slice(i));
    // now, put in the prefix transitions
    for (let j = word.length - 1; j > 0; j--) {
      const prefix = word.slice(0, j);
      if (this.states.has(prefix)) break;
      this.states.set(prefix, null);
    }
  }

  /** The state after `state` reading `ch` (the transitions and the fallback states of the automaton). */
  next(state: string, ch: string): string {
    let s: string | null = state;
    for (;;) {
      if (s === null) return '';
      if (this.states.has(s + ch)) return s + ch;
      s = this.fallbackOf(s);
    }
  }

  private fallbackOf(s: string): string | null {
    if (s === '') return null;
    let f = this.fallback.get(s);
    if (f !== undefined) return f;
    for (let j = 1; ; j++) if (this.states.has(s.slice(j))) { f = s.slice(j); break; }
    this.fallback.set(s, f);
    return f;
  }
}

/** hnj_hyphen_load_impl: one or two levels (separated by NEXTLEVEL) from the decoded file. */
export function hnj_hyphen_load_data(text: string): HyphenDict {
  const lines = text.split(/\r?\n/);
  const dict: HyphenDict[] = [];
  let nextlevel = false;
  let li = 0;
  // read in character set info
  const cset = (lines[li++] ?? '').trim();
  for (let k = 0; k < 2; k++) {
    const d = new HyphenDict();
    d.cset = cset;
    d.utf8 = cset === 'UTF-8';
    dict.push(d);
    if (k === 0 || nextlevel) {
      for (; li < lines.length; li++) {
        const buf = lines[li]!;
        if (buf.startsWith('NEXTLEVEL')) { nextlevel = true; li++; break; }
        if (buf[0] !== '%') d.load_line(buf);
      }
    } else {
      // default first level: hyphen and ASCII apostrophe
      d.load_line(d.utf8 ? "NOHYPHEN ',–,’,-" : "NOHYPHEN ',-");
      d.load_line('1-1'); // remove hyphen
      d.load_line("1'1"); // ASCII apostrophe
      if (d.utf8) {
        d.load_line('1–1'); // endash
        d.load_line('1’1'); // apostrophe
      }
    }
  }
  const [d0, d1] = dict as [HyphenDict, HyphenDict];
  if (nextlevel) { d0.nextlevel = d1; return d0; }
  d1.nextlevel = d0;
  d1.lhmin = d0.lhmin;
  d1.rhmin = d0.rhmin;
  d1.clhmin = d0.clhmin ? d0.clhmin : d0.lhmin ? d0.lhmin : 3;
  d1.crhmin = d0.crhmin ? d0.crhmin : d0.rhmin ? d0.rhmin : 3;
  return d1;
}

const MAX_WORD_SIZE = 100;
const MAX_COMPOUND_DEPTH = 10;
const hnj_prep_char = (c: string): string => (c <= '9' && c >= '0' ? '.' : c);

/** hnj_hyphen_hyph_depth without replacements: the odd values of `hyphens` are the points. */
function hnj_hyphen_hyph_depth(dict: HyphenDict, word: string, hyphens: number[], clhmin: number, crhmin: number, lend: boolean, rend: boolean, depth: number, work: { n: number }): void {
  const word_size = word.length;
  const prep_word = `.${[...word].map(hnj_prep_char).join('')}.`;
  const j = prep_word.length;
  const h = new Array<number>(j + 1).fill(0);
  // now, run the finite state machine
  let state = '';
  for (let i = 0; i < j; i++) {
    state = dict.next(state, prep_word[i]!);
    const match = dict.states.get(state);
    if (match) {
      const offset = i + 1 - match.length;
      for (let k = offset < 0 ? -offset : 0; k < match.length; k++) if (h[offset + k]! < match[k]!) h[offset + k] = match[k]!;
    }
  }
  let i = 0;
  for (; i < j - 3; i++) hyphens[i] = h[i + 1]!;
  for (; i < word_size; i++) hyphens[i] = 0;
  hyphens.length = word_size;

  // recursive hyphenation of the first (compound) level segments
  if (dict.nextlevel) {
    let begin = 0;
    const split = depth < MAX_COMPOUND_DEPTH && work.n >= word_size;
    if (split) work.n -= word_size;
    for (let i2 = 0; i2 < word_size && split; i2++) {
      if ((hyphens[i2]! & 1) || (begin > 0 && i2 + 1 === word_size)) {
        if (i2 - begin > 0) {
          const part = word.slice(begin, i2 + 1);
          const hyphens2: number[] = [];
          hnj_hyphen_hyph_depth(dict, part, hyphens2, clhmin, crhmin, begin > 0 ? false : lend, (hyphens[i2]! & 1) ? false : rend, depth + 1, work);
          for (let k = 0; k < i2 - begin; k++) hyphens[begin + k] = hyphens2[k] ?? 0;
        }
        begin = i2 + 1;
      }
    }
    // non-compound
    if (begin === 0) {
      hnj_hyphen_hyph_depth(dict.nextlevel, word, hyphens, clhmin, crhmin, lend, rend, depth + 1, work);
      if (!lend) hnj_hyphen_lhmin(word, hyphens, clhmin);
      if (!rend) hnj_hyphen_rhmin(word, hyphens, crhmin);
    }
  }
}

/** hnj_hyphen_lhmin: no point before the first `lhmin` letters (numbers at the start not counted). */
function hnj_hyphen_lhmin(word: string, hyphens: number[], lhmin: number): void {
  let i = 1, j = 0;
  // ignore numbers
  for (; j < word.length && word[j]! <= '9' && word[j]! >= '0'; j++) i--;
  for (j = 0; i < lhmin && j < word.length; i++, j++) hyphens[j] = 0;
}

/** hnj_hyphen_rhmin: no point within the last `rhmin` letters. */
function hnj_hyphen_rhmin(word: string, hyphens: number[], rhmin: number): void {
  let i = 0, j = word.length - 1;
  // ignore numbers
  for (; j > 0 && word[j]! <= '9' && word[j]! >= '0'; j--) i--;
  for (j = word.length - 1; i < rhmin && j > 0; j--, i++) hyphens[j] = 0;
}

/** hnj_hyphen_nohyphen: no hyphenation next to a NOHYPHEN string. */
function hnj_hyphen_nohyphen(dict: HyphenDict, word: string, hyphens: number[]): void {
  for (const nh of dict.nohyphen) {
    if (!nh) continue;
    for (let k = 0; k + nh.length <= word.length; k++) {
      if (word.startsWith(nh, k)) {
        hyphens[k + nh.length - 1] = 0;
        if (k > 0) hyphens[k - 1] = 0;
      }
    }
  }
}

/**
 * hnj_hyphen_hyphenate3: the hyphenation values after each character of `word` (odd: a point),
 * or null when the word cannot be hyphenated (empty or too long).
 */
export function hnj_hyphen_hyphenate3(dict: HyphenDict, word: string, lhmin: number, rhmin: number, clhmin: number, crhmin: number): number[] | null {
  if (word.length < 1 || word.length > MAX_WORD_SIZE) return null;
  lhmin = lhmin > dict.lhmin ? lhmin : dict.lhmin;
  rhmin = rhmin > dict.rhmin ? rhmin : dict.rhmin;
  clhmin = clhmin > dict.clhmin ? clhmin : dict.clhmin;
  crhmin = crhmin > dict.crhmin ? crhmin : dict.crhmin;
  // hnj_hyphen_hyphenate_hyphenmin
  const hyphens: number[] = [];
  hnj_hyphen_hyph_depth(dict, word, hyphens, clhmin, crhmin, true, true, 0, { n: MAX_COMPOUND_DEPTH * (word.length + 256) });
  hnj_hyphen_lhmin(word, hyphens, lhmin > 0 ? lhmin : 2);
  hnj_hyphen_rhmin(word, hyphens, rhmin > 0 ? rhmin : 2);
  if (dict.nohyphen.length) hnj_hyphen_nohyphen(dict, word, hyphens);
  return hyphens;
}

// ---------------------------------------------------------------------------------------------
// Hyphenator

/** The hyphenation values (lcl_InitHyphValues: UPN_HYPH_MIN_LEADING and the others). */
export interface HyphValues {
  MinLeading: number;
  MinTrailing: number;
  NoCaps: boolean;
  MinWordLength: number;
  CompoundMinLeading: number;
}

/** XHyphenatedWord: the word and the position after which it is hyphenated. */
export interface XHyphenatedWord {
  aWord: string;
  nHyphenationPos: number;
  aHyphenatedWord: string;
  nHyphenPos: number;
  bIsAlternativeSpelling: boolean;
}

/**
 * The morphological analysis of a word as the hyphenator uses it: its stems separated by "|", a
 * weighted (compound) boundary by "||" (`com||pound|word`), or null when the word is not known.
 */
export type CompoundAnalyzer = (word: string, lang: string) => string | null;

/** linguistic::GetPosInWordToCheck: the index in the word without its soft hyphens. */
function GetPosInWordToCheck(rTxt: string, nPos: number): number {
  let nRes = -1;
  const nLen = rTxt.length;
  if (0 <= nPos && nPos < nLen) {
    nRes = 0;
    for (let i = 0; i < nPos; ++i) {
      const cChar = rTxt[i];
      if (cChar !== '­' && cChar !== '​') ++nRes;
    }
  }
  return nRes;
}

/** CharClass upper and lower case of the dictionary's locale. */
const makeLowerCase = (aTerm: string, lang: string): string => { try { return aTerm.toLocaleLowerCase(lang); } catch { return aTerm.toLowerCase(); } };
const makeUpperCase = (aTerm: string, lang: string): string => { try { return aTerm.toLocaleUpperCase(lang); } catch { return aTerm.toUpperCase(); } };

/** getHyphens: the word in lower case with its quotes made plain, hyphenated; null if that fails. */
function getHyphens(word: string, dict: HyphenDict, lang: string, minLead: number, minTrail: number): { n: number; hyphens: number[] } | null {
  // first convert any smart quotes or apostrophes to normal ones
  const aBuf = word.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  // now convert word to all lowercase for pattern recognition
  const nTerm = makeLowerCase(aBuf, lang);
  // now strip off any ending periods
  const n = nTerm.replace(/\.+$/, '').length;
  if (!n) return null;
  const hyphens = hnj_hyphen_hyphenate3(dict, nTerm.slice(0, n), minLead, minTrail,
    Math.max(dict.clhmin, 2) + Math.max(0, minLead - Math.max(dict.lhmin, 2)),
    Math.max(dict.crhmin, 2) + Math.max(0, minTrail - Math.max(dict.rhmin, 2)));
  return hyphens ? { n, hyphens } : null;
}

export class Hyphenator {
  /** mvDicts: the loaded dictionaries by BCP 47 locale. */
  private mvDicts = new Map<string, HyphenDict>();
  /** The morphological analysis for compound words (upstream: the spell checker's SPELLML analysis). */
  m_pAnalyzer: CompoundAnalyzer | null = null;
  /** Bumped when dictionaries change, so that paragraphs are formatted again. */
  m_nVersion = 0;
  /** Called (once per language) when a word of a language without a dictionary is to be hyphenated. */
  m_fnMissing: ((lang: string) => void) | null = null;
  private m_aMissing = new Set<string>();

  SetDictionary(locale: string, d: HyphenDict | null): void {
    if (d) this.mvDicts.set(locale, d); else this.mvDicts.delete(locale);
    this.m_nVersion++;
  }

  SetAnalyzer(a: CompoundAnalyzer | null): void {
    this.m_pAnalyzer = a;
    this.m_nVersion++;
  }

  getLocales(): string[] { return [...this.mvDicts.keys()]; }

  /** getMatchingDict: the locale's dictionary, else one of the same language. */
  getMatchingDict(lang: string): HyphenDict | null {
    const exact = this.mvDicts.get(lang);
    if (exact) return exact;
    const primary = lang.split('-')[0]!.toLowerCase();
    for (const [l, d] of this.mvDicts) if (l.split('-')[0]!.toLowerCase() === primary) return d;
    return null;
  }

  hasLocale(lang: string): boolean { return !!this.getMatchingDict(lang); }

  /**
   * Hyphenator::hyphenate: the last hyphenation position of `aWord` before `nMaxLeading` (the
   * index of the first character that does not fit, counted from the word's start).
   */
  hyphenate(aWord: string, lang: string, nMaxLeading: number, aProperties: HyphValues): XHyphenatedWord | null {
    const minTrail = aProperties.MinTrailing;
    const minLead = aProperties.MinLeading;
    const minCompoundLead = aProperties.CompoundMinLeading;
    const minLen = aProperties.MinWordLength;
    const bNoHyphenateCaps = aProperties.NoCaps;
    // if we have a hyphenation dictionary matching this locale
    // a locale without its own dictionary asks for it, and meanwhile uses one of its language
    if (!this.mvDicts.has(lang) && this.m_fnMissing && !this.m_aMissing.has(lang)) { this.m_aMissing.add(lang); this.m_fnMissing(lang); }
    const pHDInfo = this.getMatchingDict(lang);
    if (!pHDInfo) return null;
    let nHyphenationPos = -1;
    // Don't hyphenate uppercase words if requested
    if (bNoHyphenateCaps && aWord === makeUpperCase(aWord, lang)) return null;
    const result = getHyphens(aWord, pHDInfo, lang, minLead, minTrail);
    if (!result) return null;
    const Leading = GetPosInWordToCheck(aWord, nMaxLeading);
    // use morphological analysis to get better hyphenation of compound words
    let bAnalyzed = false; // enough the analyse once the word
    let bCompoundHyphenation = true; // try to hyphenate compound words better
    let sStems = ''; // processed result of the compound word analysis, e.g. com|pound|word
    const nSuffixLen = 0; // do not remove break points in suffixes
    for (let i = 0; i < result.n; i++) {
      let hit = result.n >= minLen;
      hit = hit && !!(result.hyphens[i]! & 1) && i < Leading;
      hit = hit && i >= minLead - 1;
      hit = hit && result.n - i - 1 >= minTrail;
      if (hit) {
        // skip hyphenation right after stem boundaries in compound words
        // if minCompoundLead > 2 (default value: less than n=minCompoundLead character distance)
        if (bCompoundHyphenation && minCompoundLead > 2 && nHyphenationPos > -1 && i - nHyphenationPos < minCompoundLead) {
          if (!bAnalyzed) {
            sStems = this.m_pAnalyzer?.(aWord, lang) ?? '';
            bAnalyzed = true;
          }
          // handle string separated by |, e.g "program hy:pro|gram"
          if (sStems.includes('|')) {
            let nLetters = 0; // count not separator characters
            let nSepPos = -1; // position of last character | used for stem boundaries
            let bWeightedSep = false; // double separator || = weighted stem boundary
            let j = 0;
            for (; j < sStems.length && nLetters <= i; j++) {
              if (sStems[j] === '|') {
                bWeightedSep = nSepPos > -1 && j - 1 === nSepPos;
                nSepPos = j;
              } else if (sStems[j] !== '-' && sStems[j] !== '=' && sStems[j] !== '*') ++nLetters;
            }
            // skip break points near stem boundaries
            if (
              // there is a stem boundary before the actual break point
              nSepPos > -1 &&
              // and the break point is within a stem, i.e. not in the suffix of the last stem
              i < aWord.length - nSuffixLen - 1 &&
              // and it is not another stem boundary
              j + 1 < sStems.length &&
              (sStems[j + 1] !== '|' ||
                // except if it's only the previous was a weighted one
                (bWeightedSep && (j + 2 === sStems.length || sStems[j + 2] !== '|')))
            ) continue;
          } else {
            // not a compound word
            bCompoundHyphenation = false;
          }
        }
        nHyphenationPos = i;
      }
    }
    if (nHyphenationPos === -1) return null;
    return {
      aWord, nHyphenationPos, aHyphenatedWord: aWord, nHyphenPos: nHyphenationPos, bIsAlternativeSpelling: false,
    };
  }
}
