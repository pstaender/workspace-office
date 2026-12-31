// Heading Numbering, Line Numbering and Footnote/Endnote Settings: model, layout, ODT and DOCX.
import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { ExportDOCX } from '../../src/lo/sw/source/filter/ww8/docxexport.ts';
import { ImportDOCX } from '../../src/lo/sw/source/writerfilter/dmapper/DomainMapper.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { SwFootnoteNum } from '../../src/lo/sw/inc/ftninfo.ts';
import { PaintPageContent } from '../../src/lo/sw/source/core/view/paint.ts';
import { NumberingType } from '../../src/lo/i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
const shell = (doc = new SwDoc()) => new SwWrtShell(doc, mono);
/** Paragraphs [style, text]. */
function write(sh: SwWrtShell, paras: [string, string][]) {
  paras.forEach(([style, text], i) => {
    if (i) sh.SplitNode();
    sh.SetTextFormatColl(style);
    sh.Insert(text);
  });
}
const labels = (sh: SwWrtShell) => [...sh.m_pRoot.m_aNums].filter(([, n]) => !n.footnote).map(([n, x]) => `${x.label}|${n.GetText()}`);
const xmlOf = async (bytes: Uint8Array, name: string) => new TextDecoder().decode((await readZip(bytes)).get(name));

describe('heading numbering', () => {
  const headings = () => {
    const sh = shell();
    write(sh, [['Heading 1', 'A'], ['Heading 2', 'B'], ['Heading 2', 'C'], ['Standard', 'text'], ['Heading 1', 'D']]);
    const r = sh.m_pDoc.GetOutlineNumRule().Clone();
    for (const [i, n] of [[0, 1], [1, 2]] as const) {
      const f = r.Get(i).Clone();
      f.SetNumberingType(NumberingType.ARABIC); f.SetLabelFollowedBy('listtab'); f.SetIncludeUpperLevels(n); f.SetListFormat('', i ? '' : '.', i);
      r.Set(i, f);
    }
    sh.m_pDoc.SetOutlineNumRule(sh.m_pCursor, r);
    return sh;
  };
  it('numbers the headings by their styles, undoes, and keeps new headings numbered', () => {
    const sh = headings();
    expect(labels(sh)).toEqual(['1.|A', '1.1|B', '1.2|C', '2.|D']);
    sh.Undo();
    expect(labels(sh)).toEqual([]);
    sh.Redo();
    expect(labels(sh)).toEqual(['1.|A', '1.1|B', '1.2|C', '2.|D']);
  });
  it('ODT writes the outline style, no lists; DOCX the numbers', async () => {
    const sh = headings();
    const odt = await ExportODT(sh.m_pDoc);
    expect(await xmlOf(odt, 'styles.xml')).toContain('<text:outline-style style:name="Outline">');
    expect(await xmlOf(odt, 'content.xml')).not.toContain('<text:list');
    const back = shell((await ImportODT(odt)).doc);
    expect(labels(back)).toEqual(['1.|A', '1.1|B', '1.2|C', '2.|D']);
    const docx = shell((await ImportDOCX(await ExportDOCX(sh.m_pDoc))).doc);
    expect(labels(docx)).toEqual(['1.|A', '1.1|B', '1.2|C', '2.|D']);
    // the dialog starts with the numbers of a Word document's headings, and changes them
    const r = docx.m_pDoc.GetOutlineNumRule().Clone();
    expect(r.Get(1).GetNumberingType()).toBe(NumberingType.ARABIC);
    const f = r.Get(0).Clone(); f.SetNumberingType(NumberingType.ROMAN_UPPER); r.Set(0, f);
    docx.m_pDoc.SetOutlineNumRule(docx.m_pCursor, r);
    expect(labels(docx)).toEqual(['I.|A', 'I.1|B', 'I.2|C', 'II.|D']);
  });
  it('a document without heading numbers has no rule', async () => {
    const sh = shell();
    write(sh, [['Heading 1', 'A']]);
    expect((await ImportODT(await ExportODT(sh.m_pDoc))).doc.m_aNumRules.has('Outline')).toBe(false);
  });
});

describe('footnote settings', () => {
  const notes = () => {
    const sh = shell();
    for (const [i, [style, text]] of ([['Heading 1', 'A'], ['Standard', 'one'], ['Standard', 'two'], ['Heading 1', 'B'], ['Standard', 'three']] as const).entries()) {
      if (i) sh.SplitNode();
      sh.SetTextFormatColl(style);
      sh.Insert(text);
      if (style === 'Standard') { sh.InsertFootnote(); sh.Insert('note'); sh.GotoFootnoteOrAnchor(); sh.EndDoc(); }
    }
    return sh;
  };
  const nums = (sh: SwWrtShell) => [...sh.m_pRoot.m_aFootnoteNums.values()];
  const inArea = (sh: SwWrtShell) => [...sh.m_pRoot.m_aNums.values()].filter((n) => n.footnote).map((n) => n.label);
  it('type, start, texts around the number in the note, per chapter; undo', async () => {
    const sh = notes(), d = sh.m_pDoc;
    expect(nums(sh)).toEqual(['1', '2', '3']);
    d.SetFootnoteInfos(sh.m_pCursor, { ...d.m_aFootnoteInfo, m_aFormat: NumberingType.CHARS_LOWER_LETTER, m_nFootnoteOffset: 2, m_sSuffix: ')' }, d.m_aEndNoteInfo);
    expect([nums(sh), inArea(sh)]).toEqual([['c', 'd', 'e'], ['c)', 'd)', 'e)']]);
    const odt = await ImportODT(await ExportODT(d)), docx = await ImportDOCX(await ExportDOCX(d));
    expect(odt.doc.m_aFootnoteInfo).toEqual(d.m_aFootnoteInfo);
    expect(odt.doc.m_aEndNoteInfo).toEqual(d.m_aEndNoteInfo);
    expect(docx.doc.m_aFootnoteInfo).toEqual({ ...d.m_aFootnoteInfo, m_sSuffix: '', m_aFormat: NumberingType.CHARS_LOWER_LETTER_N /* Word's: aa, bb after z */ });
    sh.Undo();
    expect(nums(sh)).toEqual(['1', '2', '3']);
    d.SetFootnoteInfos(sh.m_pCursor, { ...d.m_aFootnoteInfo, m_eNum: SwFootnoteNum.FTNNUM_CHAPTER }, d.m_aEndNoteInfo);
    expect(nums(sh)).toEqual(['1', '2', '1']);
    expect((await ImportODT(await ExportODT(d))).doc.m_aFootnoteInfo.m_eNum).toBe(SwFootnoteNum.FTNNUM_CHAPTER);
  });
});

describe('line numbering', () => {
  /** The texts a page's painting writes, with where. */
  const painted = (sh: SwWrtShell, n: number) => {
    const out: { s: string; x: number }[] = [];
    const ctx = new Proxy({}, { get: (_t, k) => (k === 'fillText' ? (s: string, x: number) => out.push({ s, x }) : k === 'measureText' ? (s: string) => ({ width: s.length * 100 }) : () => {}), set: () => true });
    PaintPageContent(ctx as CanvasRenderingContext2D, sh.m_pRoot.pages[n]!, { autoColor: '#000000', fieldShading: null, bounds: null, controlCodes: null } as never);
    return out;
  };
  it('numbers every nth line of the body, blank lines too, and starts again on a page', () => {
    const sh = shell(), d = sh.m_pDoc;
    for (let i = 0; i < 120; i++) { if (i) sh.SplitNode(); if (i !== 1) sh.Insert('x'); }
    const left = sh.m_pRoot.pages[0]!.frames[0]!.nLeft;
    d.SetLineNumberInfo({ ...d.m_aLineNumberInfo, m_bPaintLineNumbers: true, m_nCountBy: 2, m_aDivider: '-', m_nDividerCountBy: 3 });
    const lines = (n: number) => painted(sh, n).filter((p) => p.s !== 'x');
    expect(lines(0).slice(0, 4).map((p) => p.s)).toEqual(['2', '-', '4', '6']);
    expect(lines(0)[0]!.x).toBe(left - 283 - 100);
    const nFirst = sh.m_pRoot.pages[0]!.frames.length;
    expect(Number(lines(1).find((p) => p.s !== '-')!.s)).toBeGreaterThan(nFirst);
    d.SetLineNumberInfo({ ...d.m_aLineNumberInfo, m_bRestartEachPage: true, m_bCountBlankLines: false, m_aDivider: '' });
    expect(lines(1)[0]!.s).toBe('2');
    expect(lines(0).length).toBe(Math.floor((nFirst - 1) / 2));
    d.SetLineNumberInfo({ ...d.m_aLineNumberInfo, m_bPaintLineNumbers: false });
    expect(lines(0)).toEqual([]);
  });
  it('leaves out paragraphs that are not counted, and ODT and DOCX keep the settings', async () => {
    const sh = shell(), d = sh.m_pDoc;
    write(sh, [['Standard', 'a'], ['Standard', 'b'], ['Standard', 'c']]);
    const n = d.GetNodes().FirstTextNode();
    n.m_aSet = { ...n.m_aSet, RES_LINENUMBER: { bCount: false, nStart: 0 } };
    d.SetLineNumberInfo({ ...d.m_aLineNumberInfo, m_bPaintLineNumbers: true, m_nCountBy: 1, m_nPosFromLeft: 567, m_bRestartEachPage: true });
    expect(painted(sh, 0).map((p) => p.s)).toEqual(['a', 'b', '1', 'c', '2']);
    for (const doc of [(await ImportODT(await ExportODT(d))).doc, (await ImportDOCX(await ExportDOCX(d))).doc]) {
      expect(doc.m_aLineNumberInfo).toEqual(d.m_aLineNumberInfo);
      expect(doc.GetNodes().FirstTextNode().GetAttr('RES_LINENUMBER').bCount).toBe(false);
    }
    // a new document's settings stay off
    expect((await ImportODT(await ExportODT(new SwDoc()))).doc.m_aLineNumberInfo.m_bPaintLineNumbers).toBe(false);
  });
});
