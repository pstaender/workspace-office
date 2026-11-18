// File > Compare Document: SwDoc::CompareDoc (doccomp.cxx).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { SwCompareMode } from '../../src/lo/sw/source/core/doc/doccomp.ts';
import { RedlineEnd, RedlineStart } from '../../src/lo/sw/source/core/doc/DocumentRedlineManager.ts';
import { ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };

const shell = (...paras: string[]) => {
  const sh = new SwWrtShell(new SwDoc(), mono);
  paras.forEach((p, i) => { if (i) sh.SplitNode(); sh.Insert(p); });
  return sh;
};
const body = (sh: SwWrtShell) => [...sh.m_pDoc.allText()].filter((n) => !n.FindFootnoteStartNode() && !n.FindFlyStartNode()).map((n) => n.GetText());
const opts = (eCmpMode: SwCompareMode) => ({ eCmpMode, bUseRsid: false, bIgnorePieces: false, nPieceLen: 1 });

/**
 * The paragraphs with their changes marked as LibreOffice's text portions show them: "[+" and "+]"
 * where an insertion starts and ends, "[-" and "-]" for a deletion (a change that takes a
 * paragraph end along ends at the start of the next paragraph).
 */
const marked = (sh: SwWrtShell): string[] => {
  const m = sh.m_pDoc.m_pDocumentRedlineManager;
  const ev = new Map<unknown, Map<number, { e: string; s: string }>>();
  const at = (n: unknown, c: number) => {
    let x = ev.get(n);
    if (!x) ev.set(n, (x = new Map()));
    let y = x.get(c);
    if (!y) x.set(c, (y = { e: '', s: '' }));
    return y;
  };
  for (const r of m.GetRedlineTable()) {
    const k = r.data.type === 'Insert' ? '+' : '-';
    const s = RedlineStart(r), e = RedlineEnd(r, (n) => m.NextInSection(n));
    at(s.node, s.content).s += `[${k}`;
    at(e.node, e.content).e += `${k}]`;
  }
  return [...sh.m_pDoc.allText()].map((n) => {
    let out = '';
    const x = ev.get(n), t = n.GetText();
    for (let i = 0; i <= t.length; i++) {
      const y = x?.get(i);
      if (y) out += y.e + y.s;
      if (i < t.length) out += t[i];
    }
    return out;
  });
};

/** Compares `newer` (the open document) with `older`. */
const compare = (older: string[], newer: string[], mode: SwCompareMode = SwCompareMode.Auto) => {
  const sh = shell(...newer);
  const n = sh.CompareDoc(shell(...older).m_pDoc, opts(mode));
  return { sh, n };
};

describe('Compare Document', () => {
  it('finds nothing in equal documents, and makes no undo step', () => {
    const { sh, n } = compare(['One', 'Two'], ['One', 'Two']);
    const nUndo = shell('One', 'Two').m_pDoc.m_aUndo.length;
    expect(n).toBe(0);
    expect(marked(sh)).toEqual(['One', 'Two']);
    expect(sh.m_pDoc.m_aUndo.length).toBe(nUndo);
  });

  // The expected results are LibreOffice 26.2's.
  it('shows a changed word as the new one, then the old one deleted', () => {
    const { sh, n } = compare(['The quick brown fox jumps'], ['The quick red fox jumps']);
    expect(n).toBeGreaterThan(0);
    expect(marked(sh)).toEqual(['The quick [+red+][-brown-] fox jumps']);
  });

  it('compares by character', () => {
    expect(marked(compare(['colour'], ['color'], SwCompareMode.ByChar).sh)).toEqual(['colo[-u-]r']);
  });

  it('puts paragraphs deleted at the start of the differing ones at the end, as upstream does', () => {
    expect(marked(compare(['Intro', 'Title', 'Text', 'More'], ['Intro', 'Text', 'More']).sh)).toEqual(['Intro', 'Text', 'More[-', 'Title-]']);
    // CompareData::ShowDelete inserts at the end of the text when the insert position is 0.
    const { sh } = compare(['One', 'Two', 'Three', 'Four'], ['One', 'Three', 'Four', 'Five']);
    // LibreOffice stacks the deletion on the insertion at the end of "Five" ("[+Five[-", "+]Two-]"),
    // which tracked changes cannot here: the deletion has the paragraph end.
    expect(marked(sh)).toEqual(['One', 'Three', 'Four', '[+Five+][-', 'Two-]']);
    sh.AcceptRejectAll(true);
    expect(body(sh)).toEqual(['One', 'Three', 'Four', 'Five']);
  });

  it('gives the results of LibreOffice for random documents', () => {
    const cases = JSON.parse(readFileSync(new URL('data/doccomp-lo.json', import.meta.url), 'utf8')) as { old: string[]; new: string[]; mode: SwCompareMode; result: string[] }[];
    for (const c of cases) {
      const { sh } = compare(c.old, c.new, c.mode);
      expect(marked(sh), JSON.stringify(c)).toEqual(c.result);
    }
  });

  it('gives the newer document when all changes are accepted, the older one when all are rejected', () => {
    const roundTrip = (older: string[], newer: string[], mode: SwCompareMode = SwCompareMode.Auto) => {
      const a = compare(older, newer, mode).sh;
      a.AcceptRejectAll(true);
      expect(body(a)).toEqual(newer);
      const r = compare(older, newer, mode).sh;
      r.AcceptRejectAll(false);
      expect(body(r)).toEqual(older);
    };
    roundTrip(['The quick brown fox jumps over the lazy dog.'], ['The quick red fox jumped over the dog.']);
    roundTrip(['A first paragraph of some length', 'Middle', 'Last one here'], ['A first paragraph of a greater length', 'Inserted', 'Middle', 'Last one']);
    roundTrip(['One two three', 'four five', 'six'], ['One three', 'four and five', 'six seven']);
    roundTrip(['Head', 'colour of the grey sea', 'Tail'], ['Head', 'color of the gray sea', 'Tail'], SwCompareMode.ByChar);
  });

  it('ignores short pieces of matched text when asked to', () => {
    const sh = shell('abcXdefYghi');
    sh.CompareDoc(shell('abcQdefZghi').m_pDoc, opts(SwCompareMode.ByChar));
    expect(marked(sh)).toEqual(['abc[+X+][-Q-]def[+Y+][-Z-]ghi']);
    const ignore = shell('abcXdefYghi');
    ignore.CompareDoc(shell('abcQdefZghi').m_pDoc, { eCmpMode: SwCompareMode.ByChar, bUseRsid: false, bIgnorePieces: true, nPieceLen: 3 });
    // "def" is an isolated piece of 3 characters: it counts as changed.
    expect(marked(ignore)).toEqual(['abc[+XdefY+][-QdefZ-]ghi']);
  });

  it('is one undo step', () => {
    const { sh } = compare(['One', 'Two'], ['One', 'Two changed', 'Three']);
    const changed = marked(sh);
    expect(changed).not.toEqual(['One', 'Two changed', 'Three']);
    sh.Undo();
    expect(marked(sh)).toEqual(['One', 'Two changed', 'Three']);
    sh.Redo();
    expect(marked(sh)).toEqual(changed);
  });

  it('leaves the deletions this document tracks as they are and compares without them', () => {
    const sh = shell('Hello old world');
    sh.SttDoc();
    for (let i = 0; i < 6; i++) sh.Right();
    sh.SetRedlineOn(true);
    for (let i = 0; i < 4; i++) sh.Right(true);
    sh.DelRight();
    sh.SetRedlineOn(false);
    expect(marked(sh)).toEqual(['Hello [-old -]world']);
    // The other document is the text without the deletion: nothing else differs.
    expect(sh.CompareDoc(shell('Hello world').m_pDoc)).toBe(0);
    expect(sh.CompareDoc(shell('Hello new world').m_pDoc)).toBeGreaterThan(0);
    expect(marked(sh)).toEqual(['Hello [-old new -]world']);
  });

  it('hides the deletions the other document tracks', () => {
    const other = shell('Hello old world');
    other.SttDoc();
    for (let i = 0; i < 6; i++) other.Right();
    other.SetRedlineOn(true);
    for (let i = 0; i < 4; i++) other.Right(true);
    other.DelRight();
    expect(shell('Hello world').CompareDoc(other.m_pDoc)).toBe(0);
  });

  it('copies deleted paragraphs with their style', () => {
    const older = shell('Title', 'Text');
    older.SttDoc();
    older.SetTextFormatColl('Heading 1');
    const sh = shell('Text');
    sh.CompareDoc(older.m_pDoc);
    // At the end, as in LibreOffice (see above).
    const [text, title] = [...sh.m_pDoc.allText()];
    expect(marked(sh)).toEqual(['Text[-', 'Title-]']);
    expect(title!.GetTextColl().GetName()).toBe('Heading 1');
    expect(text!.GetTextColl().GetName()).toBe('Standard');
  });

  it('compares tables as a whole', () => {
    const older = shell('Before', 'After');
    older.SttDoc();
    older.InsertTable(2, 2);
    older.Insert('cell');
    const newer = shell('Before', 'After');
    newer.SttDoc();
    newer.InsertTable(2, 2);
    newer.Insert('cell');
    expect(newer.CompareDoc(older.m_pDoc)).toBe(0);
    newer.Insert(' changed');
    expect(newer.CompareDoc(older.m_pDoc)).toBeGreaterThan(0);
  });

  it('takes the changes\' author and time from the document properties of an unmodified document', async () => {
    // sw/qa/core/edit/data: Bob changed the document Alice wrote.
    const data = (f: string) => readFileSync(new URL(`data/doccomp/${f}`, import.meta.url));
    const sh = new SwWrtShell((await ImportODT(data('compare-new.odt'))).doc, mono);
    expect(sh.CompareDoc((await ImportODT(data('compare-old.odt'))).doc)).toBeGreaterThan(0);
    expect(marked(sh)).toEqual(['Baseline [+new+][-old-]']);
    const table = sh.m_pDoc.m_pDocumentRedlineManager.GetRedlineTable();
    expect(table.map((r) => r.data.author)).toEqual(['Bob', 'Bob']);
    expect(table[0]!.data.date).toBe('2026-02-12T13:52:55');
  });
});

describe('Merge Documents', () => {
  /** Edits made with changes recorded: [paragraph, offset, text to insert | characters to delete | 'split']. */
  type Edit = [number, number, string | number];
  const edited = (paras: string[], edits: Edit[], author = 'Reviewer') => {
    const sh = shell(...paras);
    sh.m_pDoc.m_pDocumentRedlineManager.m_sAuthor = author;
    sh.SetRedlineOn(true);
    for (const [p, at, what] of edits) {
      const n = [...sh.m_pDoc.allText()][p]!;
      sh.SelectRange(n, at, typeof what === 'number' ? at + what : at);
      if (what === 'split') sh.SplitNode();
      else if (typeof what === 'number') sh.DelRight();
      else sh.Insert(what);
    }
    sh.SetRedlineOn(false);
    return sh;
  };
  const merge = (sh: SwWrtShell, other: SwWrtShell) => sh.MergeDoc(other.m_pDoc);

  it('carries over the insertions and deletions of a copy of the same original', () => {
    const base = ['The quick brown fox', 'jumps over the dog'];
    const other = edited(base, [[0, 4, 'very '], [1, 10, 4]]);
    const sh = shell(...base);
    expect(merge(sh, other)).toBe(2);
    expect(marked(sh)).toEqual(['The [+very +]quick brown fox', 'jumps over[- the-] dog']);
    expect(sh.m_pDoc.m_pDocumentRedlineManager.GetRedlineTable().map((r) => r.data.author)).toEqual(['Reviewer', 'Reviewer']);
    // One undo step.
    sh.Undo();
    expect(marked(sh)).toEqual(base);
  });

  it('carries over paragraphs split and inserted', () => {
    const base = ['First second', 'Last'];
    const other = edited(base, [[0, 5, 'split'], [2, 4, ' line']]);
    expect(marked(other)).toEqual(['First[+', '+] second', 'Last[+ line+]']);
    const sh = shell(...base);
    expect(merge(sh, other)).toBe(2);
    expect(marked(sh)).toEqual(marked(other));
    sh.AcceptRejectAll(false);
    expect(body(sh)).toEqual(base);
  });

  it('keeps the changes of this document and adds the other one\'s', () => {
    const base = ['One two three four'];
    const other = edited(base, [[0, 3, ' and']], 'Bob');
    const sh = edited(base, [[0, 8, 6]], 'Alice');
    expect(merge(sh, other)).toBe(1);
    expect(marked(sh)).toEqual(['One[+ and+] two [-three -]four']);
  });

  it('gives the results of LibreOffice for random edits, but tracks the insertions within paragraphs', () => {
    // LibreOffice 26.2 copies an insertion within a paragraph as plain text: the redline
    // SaveMergeRedline::InsertRedline appends over the copy comes out empty. Its insertion marks
    // are left out of the comparison.
    const strip = (a: string[]) => a.map((x) => x.replace(/\[\+|\+\]/g, ''));
    const cases = JSON.parse(readFileSync(new URL('data/mergedoc-lo.json', import.meta.url), 'utf8')) as { base: string[]; other: Edit[]; this: Edit[]; result: string[] }[];
    for (const c of cases) {
      const other = edited(c.base, c.other);
      const sh = edited(c.base, c.this, 'Me');
      expect(merge(sh, other), JSON.stringify(c)).toBeGreaterThan(0);
      const result = marked(sh);
      expect(strip(result), JSON.stringify(c)).toEqual(strip(c.result));
      // The deletions are LibreOffice's (above); its insertions are tracked here too.
      expect(result.join('¶').match(/\[\+/g)?.length ?? 0).toBeGreaterThanOrEqual(c.result.join('¶').match(/\[\+/g)?.length ?? 0);
    }
  });

  it('does not merge documents of different originals', () => {
    const sh = shell('One');
    expect(merge(sh, edited(['Two'], [[0, 0, 'x']]))).toBe(0);
    expect(marked(sh)).toEqual(['One']);
    expect(merge(sh, shell('One'))).toBe(0);
  });
});
