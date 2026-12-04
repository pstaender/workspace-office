// Hidden text (RES_CHRATR_HIDDEN): layout, hidden paragraphs, the cursor and the filters.
import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { CalcHiddenRanges, FormatParagraph, HiddenCharsHidePara } from '../../src/lo/sw/source/core/text/itrform2.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { ExportDOCX } from '../../src/lo/sw/source/filter/ww8/docxexport.ts';
import { ImportDOCX } from '../../src/lo/sw/source/writerfilter/dmapper/DomainMapper.ts';
import { ExportHTML } from '../../src/lo/sw/source/filter/html/wrthtml.ts';
import type { SwTextNode } from '../../src/lo/sw/inc/ndtxt.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };

function shell(...paras: string[]) {
  const sh = new SwWrtShell(new SwDoc(), mono);
  paras.forEach((p, i) => { if (i) sh.SplitNode(); sh.Insert(p); });
  return sh;
}
const paras = (sh: SwWrtShell) => { const o: SwTextNode[] = []; const nodes = sh.m_pDoc.GetNodes(); for (let n: SwTextNode | null = nodes.FirstTextNode(); n; n = nodes.GoNext(n.GetIndex())) o.push(n); return o; };
const hide = (sh: SwWrtShell, para: number, a: number, b: number) => { const n = paras(sh)[para]!; sh.SelectRange(n, a, b); sh.SetCharAttr({ RES_CHRATR_HIDDEN: true }); };

describe('Hidden text', () => {
  it('takes no space unless the view shows hidden characters', () => {
    const sh = shell('abc hidden def');
    hide(sh, 0, 4, 11);
    const n = paras(sh)[0]!;
    expect(CalcHiddenRanges(n)).toEqual([[4, 11]]);
    const width = (hideHidden: boolean) => FormatParagraph(n, 100000, mono, undefined, undefined, undefined, { hideHidden }).lines[0]!.nWidth;
    expect(width(true)).toBe(700);
    expect(width(false)).toBe(1400);
    // Shown, it is underlined dotted (SwAttrHandler's RES_CHRATR_HIDDEN).
    const shown = FormatParagraph(n, 100000, mono, undefined, undefined, undefined, { hideHidden: false }).lines[0]!.portions.find((p) => p.nStart === 4)!;
    expect(shown.font.underline).toBe('dotted');
  });

  it('hides a paragraph whose text is all hidden, and shows it with formatting marks', () => {
    const sh = shell('one', 'two', 'three');
    hide(sh, 1, 0, 3);
    expect(HiddenCharsHidePara(paras(sh)[1]!)).toBe(true);
    sh.m_pRoot.Layout();
    const shownNodes = () => sh.m_pRoot.pages.flatMap((p) => p.frames.map((f) => f.node.GetText()));
    expect(shownNodes()).toEqual(['one', 'three']);
    sh.m_pRoot.m_pViewOpt.SetViewMetaChars(true);
    sh.m_pRoot.Layout();
    expect(shownNodes()).toEqual(['one', 'two', 'three']);
    // Without "Hidden characters", formatting marks do not show it.
    sh.m_pRoot.m_pViewOpt.SetShowHiddenChar(false);
    sh.m_pRoot.Layout();
    expect(shownNodes()).toEqual(['one', 'three']);
  });

  it('passes the cursor over hidden text and hidden paragraphs', () => {
    const sh = shell('ab', 'hidden', 'cd');
    hide(sh, 1, 0, 6);
    const ps = paras(sh);
    sh.SelectRange(ps[0]!, 2, 2);
    sh.Right();
    expect([sh.m_pCursor.GetPoint().GetNode().GetText(), sh.m_pCursor.GetPoint().GetContentIndex()]).toEqual(['cd', 0]);
    sh.Left();
    expect([sh.m_pCursor.GetPoint().GetNode().GetText(), sh.m_pCursor.GetPoint().GetContentIndex()]).toEqual(['ab', 2]);
    const sh2 = shell('aXXb');
    hide(sh2, 0, 1, 3);
    sh2.SelectRange(paras(sh2)[0]!, 1, 1);
    sh2.Right();
    expect(sh2.m_pCursor.GetPoint().GetContentIndex()).toBe(4);
    // Before "b", which is where the hidden text is; once more, past it before "a".
    sh2.Left();
    expect(sh2.m_pCursor.GetPoint().GetContentIndex()).toBe(3);
    sh2.Left();
    expect(sh2.m_pCursor.GetPoint().GetContentIndex()).toBe(0);
  });

  it('is kept through ODT and DOCX and written to HTML as display: none', async () => {
    const sh = shell('abc hidden def');
    hide(sh, 0, 4, 10);
    const odt = await ImportODT(await ExportODT(sh.m_pDoc));
    expect(CalcHiddenRanges(odt.doc.GetNodes().FirstTextNode())).toEqual([[4, 10]]);
    const docx = await ImportDOCX(await ExportDOCX(sh.m_pDoc));
    expect(CalcHiddenRanges(docx.doc.GetNodes().FirstTextNode())).toEqual([[4, 10]]);
    expect([...docx.lost]).toEqual([]);
    expect(ExportHTML(sh.m_pDoc)).toContain('display: none');
  });
});
