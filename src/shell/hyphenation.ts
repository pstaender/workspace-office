// Hyphenation patterns: LibreOffice's libhyphen dictionaries (hyph_*.dic), loaded on demand from
// the pinned release of the dictionaries repository and kept in the browser's cache, as the
// spelling dictionaries are. With LanguageTool running in this browser, its German compound
// splitter (jwordsplitter) is the hyphenator's morphological analysis.
import generated from './generated/dictionaries.json';
import { hnj_hyphen_load_data, type CompoundAnalyzer, type HyphenDict } from '@lo/lingucomponent/source/hyphenator/hyphen/hyphenimp.ts';
import { fetchCached } from './spell.ts';
import { localLanguageTool } from './languagetool.ts';

export interface HyphenationInfo { locale: string; dic: string }
export const HYPHENATION: HyphenationInfo[] = generated.hyphenation;

/** The patterns for a language: the same locale, or another of its language. */
export function findHyphenation(lang: string): HyphenationInfo | undefined {
  const exact = HYPHENATION.find((d) => d.locale.toLowerCase() === lang.toLowerCase());
  if (exact) return exact;
  const primary = lang.split('-')[0]!.toLowerCase();
  const same = HYPHENATION.filter((d) => d.locale.split('-')[0]!.toLowerCase() === primary);
  return same.find((d) => d.locale.toLowerCase() === `${primary}-${primary}`) ?? same.find((d) => d.locale === 'en-US') ?? same[0];
}

/** Loads a pattern file, decoded from the character set its first line names. */
export async function loadHyphenation(d: HyphenationInfo): Promise<HyphenDict> {
  const bytes = await fetchCached(d.dic);
  const cset = new TextDecoder('latin1').decode(bytes.subarray(0, 64)).split(/\r?\n/)[0]!.trim();
  const label = cset.replace(/^ISO8859/i, 'ISO-8859').replace(/^microsoft-cp/i, 'windows-');
  let dec: TextDecoder;
  try { dec = new TextDecoder(label); } catch { dec = new TextDecoder('utf-8'); }
  return hnj_hyphen_load_data(dec.decode(bytes));
}

/**
 * The compound analysis of German words by LanguageTool's jwordsplitter, in its worker. Layout
 * asks synchronously: a word not analysed yet has no analysis this time; the words asked for are
 * sent in one request, and `changed` is called when their parts are known.
 */
export function languageToolCompounds(changed: () => void): CompoundAnalyzer {
  const known = new Map<string, string | null>();
  let wanted = new Set<string>();
  let scheduled = false;
  const send = async () => {
    scheduled = false;
    const words = [...wanted];
    wanted = new Set();
    try {
      const r = await localLanguageTool('languagetool:browser/hyphenation/split', { method: 'POST', headers: {}, body: JSON.stringify(words) });
      if (r.status !== 200) throw new Error(String(r.status));
      const splits = JSON.parse(await r.text()) as Record<string, string[]>;
      // weighted stem boundaries (||) between the parts, as Hunspell's pa: fields give them
      for (const w of words) known.set(w, splits[w]?.length ? splits[w]!.join('||') : null);
    } catch {
      for (const w of words) known.set(w, null);
    }
    changed();
  };
  return (word, lang) => {
    if (!lang.toLowerCase().startsWith('de')) return null;
    const hit = known.get(word);
    if (hit !== undefined) return hit;
    if (!wanted.has(word)) {
      wanted.add(word);
      if (!scheduled) { scheduled = true; queueMicrotask(() => void send()); }
    }
    return null;
  };
}
