import { describe, expect, it } from 'vitest';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import type { SwTextNode } from '../../src/lo/sw/inc/ndtxt.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { SwTOXMgr } from '../../src/lo/sw/source/uibase/index/toxmgr.ts';
import { TOXTypes, ToxAuthorityField } from '../../src/lo/sw/inc/toxe.ts';
import { SwAuthEntry } from '../../src/lo/sw/inc/authfld.ts';
import { DefaultTOXBase, SwTOIOptions, SwTOXElement } from '../../src/lo/sw/inc/tox.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
const desc = (meTOXType: TOXTypes, extra: Partial<Parameters<SwTOXMgr['InsertTOXMark']>[0]> = {}) => ({ meTOXType, mnLevel: 1, mbMainEntry: false, ...extra });
const lastPara = (sh: SwWrtShell) => sh.m_pCursor.GetPoint().GetNode();
/** The index's paragraphs: style and text. */
const index = (sh: SwWrtShell | SwDoc, id: string) => ((sh as SwWrtShell).m_pDoc ?? sh).GetTocParas(id).map((n: SwTextNode) => `${n.GetTextColl().GetName()}|${n.GetText()}`);

/** Marks `word` in the current paragraph (which must contain it) as an index entry. */
function mark(sh: SwWrtShell, word: string, eType: TOXTypes, extra: Partial<Parameters<SwTOXMgr['InsertTOXMark']>[0]> = {}) {
  const n = lastPara(sh);
  const at = n.GetText().indexOf(word);
  sh.SelectRange(n, at, at + word.length);
  new SwTOXMgr(sh).InsertTOXMark(desc(eType, extra));
  sh.SelectRange(n, n.Len(), n.Len());
}

/** Three pages: "apple" on page 1, "Banana" and "apple" on page 2, "banana" (main entry) and "cherry" on page 3. */
function fruits() {
  const sh = new SwWrtShell(new SwDoc(), mono);
  sh.Insert('An apple a day');
  mark(sh, 'apple', TOXTypes.TOX_INDEX);
  sh.InsertPageBreak(null);
  sh.Insert('Banana bread and apple pie');
  mark(sh, 'Banana', TOXTypes.TOX_INDEX, { maPrimKey: 'Fruit' });
  mark(sh, 'apple', TOXTypes.TOX_INDEX);
  sh.InsertPageBreak(null);
  sh.Insert('banana split, cherry cake');
  mark(sh, 'banana', TOXTypes.TOX_INDEX, { maPrimKey: 'Fruit', mbMainEntry: true });
  mark(sh, 'cherry', TOXTypes.TOX_INDEX);
  sh.InsertPageBreak(null);
  return sh;
}

describe('alphabetical index', () => {
  it('sorts entries, combines identical ones with their pages and groups them under keys', () => {
    const sh = fruits();
    const id = sh.InsertTableOf({ ...DefaultTOXBase(TOXTypes.TOX_INDEX), nOptions: SwTOIOptions.SameEntry | SwTOIOptions.CaseSensitive });
    expect(index(sh, id)).toEqual([
      'Index Heading|Alphabetical Index',
      'Index 1|apple\t1, 2',
      'Index 1|cherry\t3',
      'Index 1|Fruit\t',
      'Index 2|banana\t3',
      'Index 2|Banana\t2',
    ]);
    // The main entry's page number is in the "Main Index Entry" style.
    const banana = sh.m_pDoc.GetTocParas(id)[4]!;
    expect(banana.GetCharAttrAt('RES_TXTATR_CHARFMT', banana.Len() - 1)?.GetName()).toBe('Main Index Entry');
  });

  it('follows the options: case, following pages, delimiters, keys as entries, capitals', () => {
    const sh = fruits();
    const id = sh.InsertTableOf({ ...DefaultTOXBase(TOXTypes.TOX_INDEX), title: '', nOptions: SwTOIOptions.SameEntry | SwTOIOptions.FF | SwTOIOptions.AlphaDelimiter | SwTOIOptions.KeyAsEntry | SwTOIOptions.InitialCaps });
    expect(index(sh, id)).toEqual([
      'Index Separator|A',
      'Index 1|Apple\t1 f.',
      'Index Separator|B',
      'Index 1|Banana\t2, 3', // the main entry on page 3 breaks the run
      'Index Separator|C',
      'Index 1|Cherry\t3',
      'Index Separator|F',
      'Index 1|Fruit\t2, 3',
    ]);
    // Without combining, each mark is an entry of its own; with a dash, following pages are a range.
    sh.ChangeTableOf(id, { ...DefaultTOXBase(TOXTypes.TOX_INDEX), title: '', nOptions: SwTOIOptions.Dash });
    expect(index(sh, id)).toEqual([
      'Index 1|apple\t1',
      'Index 1|apple\t2',
      'Index 1|cherry\t3',
      'Index 1|Fruit\t',
      'Index 2|Banana\t2',
      'Index 2|banana\t3',
    ]);
  });

  it('keeps its settings through ODT and regenerates the same', async () => {
    const sh = fruits();
    const id = sh.InsertTableOf({ ...DefaultTOXBase(TOXTypes.TOX_INDEX), nOptions: SwTOIOptions.SameEntry | SwTOIOptions.AlphaDelimiter });
    const before = index(sh, id);
    const bytes = await ExportODT(sh.m_pDoc);
    const content = new TextDecoder().decode((await readZip(bytes)).get('content.xml'));
    expect(content).toContain('<text:alphabetical-index text:protected="true" text:name="Alphabetical Index1">');
    expect(content).toContain('text:alphabetical-separators="true"');
    const { doc, lost } = await ImportODT(bytes);
    expect(lost).toEqual([]);
    expect(index(doc, id)).toEqual(before);
    expect(doc.m_aTocSettings.get(id)).toMatchObject({ eType: TOXTypes.TOX_INDEX, nOptions: SwTOIOptions.SameEntry | SwTOIOptions.AlphaDelimiter, sMainEntryCharStyle: 'Main Index Entry' });
    const sh2 = new SwWrtShell(doc, mono);
    sh2.UpdateTableOf(id);
    expect(index(doc, id)).toEqual(before);
  });
});

describe('table of contents and user-defined index from index entries', () => {
  it('a table of contents takes headings and entries up to its level', () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Intro');
    sh.SetTextFormatColl('Heading 1');
    sh.SplitNode();
    sh.Insert('A remark worth listing');
    mark(sh, 'remark', TOXTypes.TOX_CONTENT, { mnLevel: 2 });
    mark(sh, 'worth', TOXTypes.TOX_CONTENT, { mnLevel: 5 });
    sh.SttDoc();
    const id = sh.InsertTableOf({ ...DefaultTOXBase(TOXTypes.TOX_CONTENT), levels: 3 });
    expect(index(sh, id)).toEqual(['Contents Heading|Table of Contents', 'Contents 1|Intro\t1', 'Contents 2|remark\t1']);
    // Only the entries.
    sh.ChangeTableOf(id, { ...DefaultTOXBase(TOXTypes.TOX_CONTENT), levels: 10, nCreateType: SwTOXElement.Mark });
    expect(index(sh, id)).toEqual(['Contents Heading|Table of Contents', 'Contents 2|remark\t1', 'Contents 5|worth\t1']);
  });

  it('a user-defined index lists its own entries in document order', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Zeta comes before alpha here');
    mark(sh, 'Zeta', TOXTypes.TOX_USER, { mnLevel: 1 });
    mark(sh, 'alpha', TOXTypes.TOX_USER, { mnLevel: 2 });
    mark(sh, 'here', TOXTypes.TOX_INDEX);
    sh.SplitNode();
    const id = sh.InsertTableOf(DefaultTOXBase(TOXTypes.TOX_USER));
    expect(index(sh, id)).toEqual(['User Index Heading|User-Defined Index', 'User Index 1|Zeta\t1', 'User Index 2|alpha\t1']);
    const { doc, lost } = await ImportODT(await ExportODT(sh.m_pDoc));
    expect(lost).toEqual([]);
    expect(doc.m_aTocSettings.get(id)).toMatchObject({ eType: TOXTypes.TOX_USER, sTypeName: 'User-Defined' });
    expect(index(doc, id)).toEqual(index(sh, id));
  });
});

describe('bibliography', () => {
  const entry = (id: string, type: number, author: string, title: string, year: string, url = '') => {
    const e = new SwAuthEntry();
    e.SetAuthorField(ToxAuthorityField.AUTH_FIELD_IDENTIFIER, id);
    e.SetAuthorField(ToxAuthorityField.AUTH_FIELD_AUTHORITY_TYPE, String(type));
    e.SetAuthorField(ToxAuthorityField.AUTH_FIELD_AUTHOR, author);
    e.SetAuthorField(ToxAuthorityField.AUTH_FIELD_TITLE, title);
    e.SetAuthorField(ToxAuthorityField.AUTH_FIELD_YEAR, year);
    e.SetAuthorField(ToxAuthorityField.AUTH_FIELD_URL, url);
    return e;
  };

  it('lists each cited source once, in document order or sorted, numbered like the citations', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.InsertFormatField({ type: 'TableOfAuthorities', m_xAuthEntry: entry('Lamport86', 1, 'Lamport', 'LaTeX', '1986') });
    sh.Insert(' and ');
    sh.InsertFormatField({ type: 'TableOfAuthorities', m_xAuthEntry: entry('Knuth84', 1, 'Knuth', 'The TeXbook', '1984') });
    sh.Insert(' and ');
    sh.InsertFormatField({ type: 'TableOfAuthorities', m_xAuthEntry: entry('Lamport86', 1, 'Lamport', 'LaTeX', '1986') });
    sh.InsertFormatField({ type: 'TableOfAuthorities', m_xAuthEntry: entry('W3C', 16, 'W3C', 'HTML', '2024', 'https://html.spec.whatwg.org/#page=3') });
    sh.SplitNode();
    const id = sh.InsertTableOf(DefaultTOXBase(TOXTypes.TOX_AUTHORITIES));
    expect(index(sh, id)).toEqual([
      'Bibliography Heading|Bibliography',
      'Bibliography 1|Lamport86: Lamport, LaTeX, 1986',
      'Bibliography 1|Knuth84: Knuth, The TeXbook, 1984',
      'Bibliography 1|W3C: W3C, HTML, 2024, https://html.spec.whatwg.org/',
    ]);
    const pType = sh.m_pDoc.m_pAuthorityFieldType;
    pType.SetSequence(true);
    pType.SetSortByDocument(false);
    pType.SetSortKeys([{ eField: ToxAuthorityField.AUTH_FIELD_AUTHOR, bSortAscending: true }]);
    sh.UpdateTableOf(id);
    expect(index(sh, id).slice(1)).toEqual([
      'Bibliography 1|1: Knuth, The TeXbook, 1984',
      'Bibliography 1|2: Lamport, LaTeX, 1986',
      'Bibliography 1|3: W3C, HTML, 2024, https://html.spec.whatwg.org/',
    ]);
    const { doc, lost } = await ImportODT(await ExportODT(sh.m_pDoc));
    expect(lost).toEqual([]);
    expect(doc.m_aTocSettings.get(id)).toMatchObject({ eType: TOXTypes.TOX_AUTHORITIES, title: 'Bibliography' });
    expect(index(doc, id)).toEqual(index(sh, id));
  });
});
