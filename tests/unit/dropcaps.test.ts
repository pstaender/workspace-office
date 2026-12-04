// Drop caps (SwFormatDrop, txtdrop.cxx): layout, the dialog's attribute and the filters.
import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { FormatParagraph } from '../../src/lo/sw/source/core/text/itrform2.ts';
import { CalcDropHeight, CalcFontSize, GetDropLen } from '../../src/lo/sw/source/core/text/txtdrop.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';
import type { SwFormatDrop } from '../../src/lo/sw/inc/hintids.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { ExportDOCX } from '../../src/lo/sw/source/filter/ww8/docxexport.ts';
import { ImportDOCX } from '../../src/lo/sw/source/writerfilter/dmapper/DomainMapper.ts';
import { readZip, writeZip } from '../../src/lo/package/source/zipapi/zip.ts';

// Glyphs from the baseline up to 70 % of the size: a drop of height h gets a font of h / 0.7.
const mono: TextMeasurer = {
  GetTextWidth: (f: FontDesc, t: string) => (t.length * f.size) / 2,
  GetFontMetric: (f: FontDesc) => ({ ascent: Math.round(f.size * 0.8), descent: Math.round(f.size * 0.2) }),
  GetTextBoundRect: (f: FontDesc, t: string) => ({ left: 0, top: -Math.round(f.size * 0.7), right: (t.length * f.size) / 2, bottom: 0 }),
};

const drop = (d: Partial<SwFormatDrop> = {}): SwFormatDrop => ({ nLines: 3, nChars: 1, nDistance: 0, bWholeWord: false, pCharFormat: null, ...d });

function para(text: string) {
  const sh = new SwWrtShell(new SwDoc(), mono);
  sh.Insert(text);
  return { sh, node: sh.m_pDoc.GetNodes().FirstTextNode() };
}

describe('Drop caps', () => {
  it('finds the drop text: characters or the first word, never a tab', () => {
    const { node } = para('Hello world');
    expect(GetDropLen(node, 1)).toBe(1);
    expect(GetDropLen(node, 0)).toBe(5);
    expect(GetDropLen(node, 40)).toBe(11);
    const { node: tab } = para('A\tB');
    expect(GetDropLen(tab, 3)).toBe(1);
  });

  it('scales the font so that the glyphs span the drop height', () => {
    const { font, nDescent } = CalcFontSize(mono, { family: 'x', size: 240, bold: false, italic: false, underline: 'none', strike: false, color: null, background: null, rise: 0, upper: false, lower: false }, 'W', 700, false);
    expect(Math.abs(font.size * 0.7 - 700)).toBeLessThan(5);
    expect(nDescent).toBe(0);
  });

  it('indents the lines beside the drop and keeps the first line as high as the text', () => {
    const { node } = para('Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua');
    node.m_aSet.RES_PARATR_DROP = drop({ nDistance: 100 });
    node.m_nVersion++;
    const p = FormatParagraph(node, 3000, mono);
    const first = p.lines[0]!;
    const d = first.portions[0]!;
    expect(d.pDrop?.nLines).toBe(3);
    expect([d.nStart, d.nLen]).toEqual([0, 1]);
    // 3 lines of 240 twips (ascent 192): the drop reaches the third line's baseline.
    expect(d.pDrop!.nDropHeight).toBe(240 * 2 + 192);
    expect(CalcDropHeight(p.lines, 3).nDropHeight).toBe(240 * 2 + 192);
    expect(first.nHeight).toBe(240);
    // Lines 2 and 3 start after the drop and its distance; the fourth at the margin.
    expect(p.lines[1]!.nX).toBe(d.nWidth);
    expect(p.lines[2]!.nX).toBe(d.nWidth);
    expect(p.lines[3]!.nX).toBe(0);
    expect(d.nWidth).toBe(d.font.size / 2 + 100);
  });

  it('drops the whole first word, and nothing in a paragraph of one line', () => {
    const { node } = para('Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore');
    node.m_aSet.RES_PARATR_DROP = drop({ bWholeWord: true, nLines: 2 });
    expect(FormatParagraph(node, 6000, mono).lines[0]!.portions[0]!.nLen).toBe(5);
    const { node: short } = para('Short');
    short.m_aSet.RES_PARATR_DROP = drop();
    expect(FormatParagraph(short, 6000, mono).lines[0]!.portions[0]!.pDrop).toBeUndefined();
  });

  it('keeps the drop and its character style through ODT', async () => {
    const { sh, node } = para('Drop');
    const cf = sh.m_pDoc.MakeCharFormat('Initial');
    node.m_aSet.RES_PARATR_DROP = drop({ nLines: 4, nChars: 2, nDistance: 567, pCharFormat: cf });
    const doc = (await ImportODT(await ExportODT(sh.m_pDoc))).doc;
    const d = doc.GetNodes().FirstTextNode().GetAttr('RES_PARATR_DROP');
    expect(d).toMatchObject({ nLines: 4, nChars: 2, bWholeWord: false });
    expect(Math.abs(d!.nDistance - 567)).toBeLessThan(2);
    expect(d!.pCharFormat).toBe(doc.FindCharFormatByName('Initial'));
    node.m_aSet.RES_PARATR_DROP = drop({ bWholeWord: true });
    const word = (await ImportODT(await ExportODT(sh.m_pDoc))).doc.GetNodes().FirstTextNode().GetAttr('RES_PARATR_DROP');
    expect(word).toMatchObject({ bWholeWord: true, nLines: 3, pCharFormat: null });
  });

  it('turns Word\'s drop cap frame into the next paragraph\'s drop', async () => {
    const { sh } = para('placeholder');
    const files = await readZip(await ExportDOCX(sh.m_pDoc));
    const xml = new TextDecoder().decode(files.get('word/document.xml'));
    const body = '<w:p><w:pPr><w:framePr w:dropCap="drop" w:lines="3" w:hSpace="113" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/></w:pPr>'
      + '<w:r><w:rPr><w:position w:val="-7"/><w:sz w:val="74"/></w:rPr><w:t>W</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>ord after the drop.</w:t></w:r></w:p>';
    files.set('word/document.xml', new TextEncoder().encode(xml.replace(/<w:body>.*?(<w:sectPr)/s, `<w:body>${body}$1`)));
    const r = await ImportDOCX(await writeZip([...files].map(([name, data]) => ({ name, data }))));
    const n = r.doc.GetNodes().FirstTextNode();
    expect(n.GetText()).toBe('Word after the drop.');
    expect(n.GetAttr('RES_PARATR_DROP')).toMatchObject({ nLines: 3, nChars: 1, nDistance: 113 });
    // The drop's own size and position are reset to the paragraph's.
    expect(n.GetCharAttrAt('RES_CHRATR_FONTSIZE', 0)).toBe(n.GetCharAttrAt('RES_CHRATR_FONTSIZE', 2));
    expect(n.GetCharAttrAt('RES_CHRATR_ESCAPEMENT', 0) ?? 0).toBe(0);
    expect(r.doc.GetNodes().GoNext(n.GetIndex())).toBeNull();
  });
});
