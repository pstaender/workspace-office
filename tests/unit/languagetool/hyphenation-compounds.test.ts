// LanguageTool's compound splitter as the hyphenator's morphological analysis (what the worker's
// /hyphenation/split answers): no hyphen right after a compound boundary when "Compound characters
// at line end" asks for more characters there.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { EmbeddedGermanDictionary } from '../../../src/languagetool/jwordsplitter/de/danielnaber/jwordsplitter/EmbeddedGermanDictionary.ts';
import { GermanWordSplitter } from '../../../src/languagetool/jwordsplitter/de/danielnaber/jwordsplitter/GermanWordSplitter.ts';
import { Hyphenator, hnj_hyphen_load_data } from '../../../src/lo/lingucomponent/source/hyphenator/hyphen/hyphenimp.ts';
import { installNodeBroker } from './broker.ts';

const DATA = join(resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), 'public/languagetool');
const hasData = existsSync(join(DATA, EmbeddedGermanDictionary.DICT)) && existsSync(join(DATA, GermanWordSplitter.EXCEPTION_DICT));

describe.skipIf(!hasData)('Hyphenation with jwordsplitter compounds', () => {
  let ws: GermanWordSplitter;
  beforeAll(() => {
    installNodeBroker([DATA]);
    ws = new GermanWordSplitter(false);
  });

  it('splits compounds into parts that make up the word', () => {
    expect(ws.splitWord('Zeitungsartikel')).toEqual(['Zeitungs', 'artikel']);
  });

  it('keeps a hyphen away from the boundary', () => {
    // zei-tungs-ar-ti-kel
    const h = new Hyphenator();
    h.SetDictionary('de-DE', hnj_hyphen_load_data('ISO8859-1\n1tu\n1ar\n1ti\n1kel\n'));
    const v = { MinLeading: 2, MinTrailing: 2, NoCaps: false, MinWordLength: 0, CompoundMinLeading: 3 };
    expect(h.hyphenate('Zeitungsartikel', 'de-DE', 11, v)?.nHyphenationPos).toBe(9);
    h.SetAnalyzer((w) => ws.splitWord(w).join('||'));
    expect(h.hyphenate('Zeitungsartikel', 'de-DE', 11, v)?.nHyphenationPos).toBe(7);
  });
});
