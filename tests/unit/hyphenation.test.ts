// Automatic hyphenation: libhyphen's patterns (hyphenimp.ts), the hyphenator's rules and the
// line breaking with SwHyphPortion.
import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { FormatParagraph } from '../../src/lo/sw/source/core/text/itrform2.ts';
import { Hyphenator, hnj_hyphen_hyphenate3, hnj_hyphen_load_data } from '../../src/lo/lingucomponent/source/hyphenator/hyphen/hyphenimp.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';
import { POOL_DEFAULTS, type SvxHyphenZoneItem } from '../../src/lo/sw/inc/hintids.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { ExportDOCX } from '../../src/lo/sw/source/filter/ww8/docxexport.ts';
import { ImportDOCX } from '../../src/lo/sw/source/writerfilter/dmapper/DomainMapper.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';

const mono: TextMeasurer = {
  GetTextWidth: (f: FontDesc, t: string) => (t.length * f.size) / 2,
  GetFontMetric: (f: FontDesc) => ({ ascent: Math.round(f.size * 0.8), descent: Math.round(f.size * 0.2) }),
};

// Patterns as substrings.pl leaves them (each with the values of the patterns inside it).
const EN = 'UTF-8\nLEFTHYPHENMIN 2\nRIGHTHYPHENMIN 2\nhy3ph\nhen5at\n1tio\nre1s2\nco1m\n';
const show = (w: string, h: number[] | null) => (h ? [...w].map((c, i) => c + (h[i]! & 1 ? '-' : '')).join('') : null);
const values = { MinLeading: 2, MinTrailing: 2, NoCaps: false, MinWordLength: 0, CompoundMinLeading: 2 };

describe('libhyphen', () => {
  it('finds the points of the patterns and keeps the minimum lengths', () => {
    const d = hnj_hyphen_load_data(EN);
    expect(show('hyphenation', hnj_hyphen_hyphenate3(d, 'hyphenation', 2, 2, 2, 2))).toBe('hy-phen-a-tion');
    expect(show('hyphenation', hnj_hyphen_hyphenate3(d, 'hyphenation', 3, 5, 2, 2))).toBe('hyphen-ation');
    // NOHYPHEN of the default first level: no point next to a hyphen; the parts are hyphenated
    expect(show('re-hyphenation', hnj_hyphen_hyphenate3(d, 're-hyphenation', 2, 2, 2, 2))).toBe('re-hy-phen-a-tion');
  });

  it('reads two levels: compound boundaries first, then the parts', () => {
    const d = hnj_hyphen_load_data('ISO8859-1\nCOMPOUNDLEFTHYPHENMIN 2\nCOMPOUNDRIGHTHYPHENMIN 2\nhaus1\nNEXTLEVEL\n1tü\nü1r\n');
    expect(show('haustür', hnj_hyphen_hyphenate3(d, 'haustür', 2, 2, 2, 2))).toBe('haus-tür');
  });
});

describe('Hyphenator', () => {
  const h = new Hyphenator();
  h.SetDictionary('en-US', hnj_hyphen_load_data(EN));
  it('gives the last point before the maximum leading characters', () => {
    expect(h.hyphenate('hyphenation', 'en-GB', 9, values)?.nHyphenationPos).toBe(6);
    expect(h.hyphenate('hyphenation', 'en-US', 6, values)?.nHyphenationPos).toBe(5);
    expect(h.hyphenate('hyphenation', 'en-US', 5, values)?.nHyphenationPos).toBe(1);
    expect(h.hyphenate('hyphenation', 'en-US', 1, values)).toBeNull();
    expect(h.hyphenate('hyphenation', 'de-DE', 9, values)).toBeNull();
  });
  it('keeps upper case words and short words whole when asked', () => {
    expect(h.hyphenate('HYPHENATION', 'en-US', 9, { ...values, NoCaps: true })).toBeNull();
    expect(h.hyphenate('HYPHENATION', 'en-US', 9, values)?.nHyphenationPos).toBe(6);
    expect(h.hyphenate('hyphenation', 'en-US', 9, { ...values, MinWordLength: 12 })).toBeNull();
  });
  it('avoids points near compound boundaries the analyzer reports', () => {
    // hy-phen-a-tion as "hyphen||ation": with 3 characters after a boundary, a-tion goes
    const v = { ...values, CompoundMinLeading: 3 };
    h.SetAnalyzer(() => 'hyphen||ation');
    expect(h.hyphenate('hyphenation', 'en-US', 9, v)?.nHyphenationPos).toBe(5);
    h.SetAnalyzer(null);
    expect(h.hyphenate('hyphenation', 'en-US', 9, v)?.nHyphenationPos).toBe(6);
  });
});

describe('Automatic hyphenation in the layout', () => {
  const hyph = new Hyphenator();
  hyph.SetDictionary('en-US', hnj_hyphen_load_data(EN));
  function para(text: string, zone: Partial<SvxHyphenZoneItem> = {}) {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert(text);
    const node = sh.m_pDoc.GetNodes().FirstTextNode();
    node.m_aSet.RES_PARATR_HYPHENZONE = { ...node.GetAttr('RES_PARATR_HYPHENZONE'), bHyphen: true, ...zone };
    return node;
  }
  const lines = (p: ReturnType<typeof FormatParagraph>, text: string) => p.lines.map((l) => text.slice(l.nStart, l.nStart + l.nLen) + (l.portions.at(-1)?.bHyph ? '-' : ''));

  it('hyphenates the word at the end of the line', () => {
    // 120 twips a character: 11 characters a line of 1320
    const text = 'aaa hyphenation';
    const n = para(text);
    expect(lines(FormatParagraph(n, 1320, mono, undefined, undefined, undefined, { pHyph: hyph }), text)).toEqual(['aaa hyphen-', 'ation']);
    // without the hyphenator, or with hyphenation off, the word moves to the next line
    expect(lines(FormatParagraph(n, 1320, mono), text)).toEqual(['aaa ', 'hyphenation']);
    n.m_aSet.RES_PARATR_HYPHENZONE = { ...n.GetAttr('RES_PARATR_HYPHENZONE'), bHyphen: false };
    expect(lines(FormatParagraph(n, 1320, mono, undefined, undefined, undefined, { pHyph: hyph }), text)).toEqual(['aaa ', 'hyphenation']);
  });

  it('keeps the limits of consecutive lines, the zone and the last word', () => {
    const text = 'aaa hyphenation hyphenation';
    const f = (z: Partial<SvxHyphenZoneItem>) => lines(FormatParagraph(para(text, z), 1320, mono, undefined, undefined, undefined, { pHyph: hyph }), text);
    expect(f({})).toEqual(['aaa hyphen-', 'ation hy-', 'phenation']);
    expect(f({ nMaxHyphens: 1 })).toEqual(['aaa hyphen-', 'ation ', 'hyphenation']);
    expect(f({ bNoLastWordHyphenation: true })).toEqual(['aaa hyphen-', 'ation ', 'hyphenation']);
    // a zone of 6 characters: "aaa " leaves 7 characters free, "ation " 5
    expect(f({ nTextHyphenZone: 720 })).toEqual(['aaa hyphen-', 'ation ', 'hyphenation']);
  });
});

describe('Hyphenation in files', () => {
  const zone: SvxHyphenZoneItem = { ...POOL_DEFAULTS.RES_PARATR_HYPHENZONE, bHyphen: true, nMinLead: 3, nMinTrail: 4, nMaxHyphens: 2, nMinWordLength: 6, bNoCapsHyphenation: true, nTextHyphenZone: 567, nCompoundMinLead: 3 };
  function doc() {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('One');
    sh.SplitNode();
    sh.Insert('Two');
    const std = sh.m_pDoc.FindTextFormatCollByName('Standard')!;
    std.m_aSet = { ...std.m_aSet, RES_PARATR_HYPHENZONE: zone };
    const second = sh.m_pDoc.GetNodes().GoNext(sh.m_pDoc.GetNodes().FirstTextNode().GetIndex())!;
    second.m_aSet.RES_PARATR_HYPHENZONE = { ...zone, bHyphen: false };
    return sh.m_pDoc;
  }

  it('keeps the hyphenation item of styles and paragraphs in ODT', async () => {
    const d = (await ImportODT(await ExportODT(doc()))).doc;
    const got = d.FindTextFormatCollByName('Standard')!.GetFormatAttr('RES_PARATR_HYPHENZONE');
    expect({ ...got, nTextHyphenZone: Math.round(got.nTextHyphenZone / 10) }).toEqual({ ...zone, nTextHyphenZone: 57 });
    const n = d.GetNodes().FirstTextNode();
    expect(n.GetAttr('RES_PARATR_HYPHENZONE').bHyphen).toBe(true);
    expect(d.GetNodes().GoNext(n.GetIndex())!.GetAttr('RES_PARATR_HYPHENZONE').bHyphen).toBe(false);
  });

  it('writes Word\'s document setting and the paragraphs\' exceptions in DOCX', async () => {
    const bytes = await ExportDOCX(doc());
    const files = await readZip(bytes);
    const settings = new TextDecoder().decode(files.get('word/settings.xml'));
    expect(settings).toContain('<w:autoHyphenation w:val="true"/><w:consecutiveHyphenLimit w:val="2"/><w:hyphenationZone w:val="567"/><w:doNotHyphenateCaps/>');
    const d = (await ImportDOCX(bytes)).doc;
    const std = d.FindTextFormatCollByName('Standard')!.GetFormatAttr('RES_PARATR_HYPHENZONE');
    expect(std).toMatchObject({ bHyphen: true, nMaxHyphens: 2, nTextHyphenZone: 567, bNoCapsHyphenation: true });
    const n = d.GetNodes().FirstTextNode();
    expect(n.GetAttr('RES_PARATR_HYPHENZONE').bHyphen).toBe(true);
    expect(d.GetNodes().GoNext(n.GetIndex())!.GetAttr('RES_PARATR_HYPHENZONE').bHyphen).toBe(false);
  });

  it('does not turn hyphenation on in a DOCX round trip of a document without it', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Plain');
    const d = (await ImportDOCX(await ExportDOCX(sh.m_pDoc))).doc;
    expect(d.GetNodes().FirstTextNode().GetAttr('RES_PARATR_HYPHENZONE').bHyphen).toBe(false);
  });
});
