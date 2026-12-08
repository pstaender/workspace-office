import { describe, expect, test } from 'vitest';
import { AppendAttribs, CollapseAttribs, ExpandAttribs, GetInsertItems, GetRangeItems, SetAttribs, SplitAttribs } from '../../src/lo/editeng/source/editeng/ContentNode.ts';
import { ChangeFontSize } from '../../src/lo/editeng/source/editeng/editview.ts';
import { OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { SvxAdjust, SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import type { CanvasTextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';
import { SlideTextEdit } from '../../src/presentation/textedit.ts';
import { caretX, layoutText } from '../../src/presentation/render.ts';

const B = { EE_CHAR_WEIGHT: true } as const;
/** The runs of a paragraph as [text, items] pairs. */
const runs = (p: OutlinerParagraph) => (p.maCharAttribs ?? []).map((a) => [p.aText.slice(a.nStart, a.nEnd), a.aItems]);
/** A measurer with a fixed width per character (0.5 em; bold 0.6 em). */
const measurer = {
  GetTextWidth: (font: { size: number; bold: boolean }, text: string) => text.length * font.size * (font.bold ? 0.6 : 0.5),
  GetFontMetric: (font: { size: number }) => ({ ascent: Math.round(font.size * 0.9), descent: Math.round(font.size * 0.25) }),
} as unknown as CanvasTextMeasurer;

describe('character attribute runs (ContentNode)', () => {
  test('inserting expands the attribute before the index, or at the paragraph start the one after it', () => {
    // "aaBBcc": B bold
    const r = SetAttribs([], 6, 2, 4, B);
    expect(ExpandAttribs(r, 6, 4, 1)).toEqual([{ nStart: 2, nEnd: 5, aItems: B }]);
    expect(ExpandAttribs(r, 6, 2, 1)).toEqual([{ nStart: 3, nEnd: 5, aItems: B }]);
    const r0 = SetAttribs([], 4, 0, 2, B);
    expect(ExpandAttribs(r0, 4, 0, 1)).toEqual([{ nStart: 0, nEnd: 3, aItems: B }]);
    expect(GetInsertItems(r, 3)).toEqual(B);
    expect(GetInsertItems(r, 2)).toEqual({});
  });

  test('deleting, splitting, joining, and the items of a range', () => {
    const r = SetAttribs([], 6, 2, 4, B);
    expect(CollapseAttribs(r, 6, 1, 2)).toEqual([{ nStart: 1, nEnd: 2, aItems: B }]);
    const [a, b] = SplitAttribs(r, 6, 3);
    expect([a, b]).toEqual([[{ nStart: 2, nEnd: 3, aItems: B }], [{ nStart: 0, nEnd: 1, aItems: B }]]);
    // joined again, equal neighbours make one run
    expect(AppendAttribs(a, 3, b, 3)).toEqual(r);
    // an item the range has alike, one it does not
    const r2 = SetAttribs(r, 6, 3, 6, { EE_CHAR_COLOR: '#ff0000' });
    expect(GetRangeItems(r2, 3, 4)).toEqual({ EE_CHAR_WEIGHT: true, EE_CHAR_COLOR: '#ff0000' });
    expect(GetRangeItems(r2, 2, 5)).toEqual({});
    expect(GetRangeItems(r2, 3, 6)).toEqual({ EE_CHAR_COLOR: '#ff0000' });
    // removing an item (set to undefined) drops a run left empty
    expect(SetAttribs(r, 6, 0, 6, { EE_CHAR_WEIGHT: undefined })).toEqual([]);
  });

  test('ChangeFontSize: the standard sizes up and down', () => {
    const pt = (n: number) => Math.round((n * 2540) / 72);
    expect(ChangeFontSize(true, pt(18))).toBe(pt(20));
    expect(ChangeFontSize(false, pt(18))).toBe(pt(16));
    expect(ChangeFontSize(true, pt(10.5))).toBe(pt(11));
    // beyond the largest: a tenth more
    expect(ChangeFontSize(true, pt(96))).toBe(pt(105.6));
  });
});

describe('the slide text edit keeps and sets attributes', () => {
  test('bold set on a word, typed on, split and joined', () => {
    const e = new SlideTextEdit([{ aText: 'one two three', nDepth: -1 }], false);
    e.selectWord({ nPara: 0, nIndex: 5 });
    e.setCharItems(B);
    expect(runs(e.paras[0]!)).toEqual([['two', B]]);
    // typing after the bold word goes on in bold; before it not
    e.setCaret({ nPara: 0, nIndex: 7 }, false);
    e.insertText('s');
    e.setCaret({ nPara: 0, nIndex: 4 }, false);
    e.insertText('x');
    expect(runs(e.paras[0]!)).toEqual([['twos', B]]);
    expect(e.paras[0]!.aText).toBe('one xtwos three');
    // a paragraph break in the bold word splits it
    e.setCaret({ nPara: 0, nIndex: 7 }, false);
    e.insertParagraph();
    expect(e.paras.map(runs)).toEqual([[['tw', B]], [['os', B]]]);
    e.deleteBackward();
    expect(e.paras.map(runs)).toEqual([[['twos', B]]]);
    // undo goes back step by step
    e.undo();
    expect(e.paras).toHaveLength(2);
  });

  test('attributes without a selection are for what is typed next; paragraph attributes; clearing', () => {
    const e = new SlideTextEdit([{ aText: 'ab', nDepth: -1 }], false);
    e.setCaret({ nPara: 0, nIndex: 1 }, false);
    e.setCharItems({ EE_CHAR_ITALIC: true });
    expect(e.charItems()).toEqual({ EE_CHAR_ITALIC: true });
    e.insertText('X');
    expect(runs(e.paras[0]!)).toEqual([['X', { EE_CHAR_ITALIC: true }]]);
    // moving forgets them
    e.setCaret({ nPara: 0, nIndex: 0 }, false);
    e.insertText('Y');
    expect(e.paras[0]!.aText).toBe('YaXb');
    expect(runs(e.paras[0]!)).toEqual([['X', { EE_CHAR_ITALIC: true }]]);
    e.setParaItems({ EE_PARA_JUST: SvxAdjust.Center });
    expect(e.paraItems()).toEqual({ EE_PARA_JUST: SvxAdjust.Center });
    // a new paragraph keeps the adjustment
    e.setCaret(e.end(), false);
    e.insertParagraph();
    expect(e.paras[1]!.maParaAttribs).toEqual({ EE_PARA_JUST: SvxAdjust.Center });
    e.selectAll();
    e.clearAttribs();
    expect(e.paras.every((p) => !p.maCharAttribs && !p.maParaAttribs)).toBe(true);
  });

  test('a deleted bold selection leaves bold for what replaces it', () => {
    const e = new SlideTextEdit([{ aText: 'a bold b', nDepth: -1, maCharAttribs: [{ nStart: 2, nEnd: 6, aItems: B }] }], false);
    e.setCaret({ nPara: 0, nIndex: 2 }, false);
    e.setCaret({ nPara: 0, nIndex: 6 }, true);
    e.insertText('X');
    expect(runs(e.paras[0]!)).toEqual([['X', B]]);
  });
});

describe('formatted text laid out', () => {
  test('portions in their fonts, the caret across them, justified lines', () => {
    const sh = new DrawDocShell();
    const p = sh.GetDoc().GetSdPage(0, PageKind.Standard)!;
    const o = new SdrObject(SdrObjKind.Text, new Rectangle(0, 0, 10499, 5000));
    p.InsertObject(o);
    const para: OutlinerParagraph = { aText: 'aa bb cc dd ee ff gg hh ii jj kk ll mm nn', nDepth: -1, maCharAttribs: [{ nStart: 3, nEnd: 5, aItems: { ...B, EE_CHAR_FONTHEIGHT: 1000 } }], maParaAttribs: { EE_PARA_JUST: SvxAdjust.Block } };
    o.SetOutlinerParaObject(new OutlinerParaObject([para], OutlinerMode.TextObject));
    const lay = layoutText(measurer, sh.GetDoc(), p, o);
    const l0 = lay.lines[0]!;
    // the bold larger portion makes the line higher
    expect(l0.portions.some((q) => q.font.bold && q.font.size === 1000)).toBe(true);
    expect(l0.ascent).toBe(900);
    // the caret moves on through each portion
    const xs = [0, 2, 3, 4, 5, 6].map((n) => caretX(measurer, l0, n, para.aText));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(xs[4]! - xs[3]!).toBe(600);
    // a justified line but the last fills the width: its end is the text area's right
    expect(lay.lines.length).toBeGreaterThan(1);
    const last = l0.portions.at(-1)!;
    let nTrim = l0.nEnd;
    while (para.aText[nTrim - 1] === ' ') nTrim--;
    expect(Math.round(l0.x + last.x + measurer.GetTextWidth(last.font, para.aText.slice(last.nStart, nTrim)))).toBe(10500 - 250);
  });
});

describe('formatted text in files', () => {
  function slide() {
    const sh = new DrawDocShell();
    const d = sh.GetDoc();
    const p = d.GetSdPage(0, PageKind.Standard)!;
    const title = p.GetPresObj(PresObjKind.Title)!;
    title.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'Hello bold red world', nDepth: -1, maCharAttribs: [
      { nStart: 6, nEnd: 10, aItems: { EE_CHAR_WEIGHT: true, EE_CHAR_FONTHEIGHT: 1270 } },
      { nStart: 11, nEnd: 14, aItems: { EE_CHAR_COLOR: '#ff0000', EE_CHAR_UNDERLINE: true, EE_CHAR_STRIKEOUT: true, EE_CHAR_FONTINFO: 'DejaVu Serif' } },
    ], maParaAttribs: { EE_PARA_JUST: SvxAdjust.Right } }], OutlinerMode.TitleObject));
    title.SetEmptyPresObj(false);
    const box = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 10000, 9999, 12999));
    box.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'small italic', nDepth: -1, maCharAttribs: [{ nStart: 6, nEnd: 12, aItems: { EE_CHAR_ITALIC: true } }] }, { aText: 'centred', nDepth: -1, maParaAttribs: { EE_PARA_JUST: SvxAdjust.Center } }], OutlinerMode.TextObject));
    p.InsertObject(box);
    return { sh, title, box };
  }
  const paras = (sh: DrawDocShell, f: (o: SdrObject) => boolean) => [...sh.GetDoc().GetSdPage(0, PageKind.Standard)!].find(f)!.GetOutlinerParaObject()!.GetParagraphs();

  test('ODP: spans and paragraph styles written and read again', async () => {
    const { sh, title, box } = slide();
    const bytes = await ExportODP(sh);
    const content = new TextDecoder().decode((await readZip(bytes)).get('content.xml'));
    expect(content).toMatch(/<text:p text:style-name="P\d+">Hello <text:span text:style-name="T\d+">bold<\/text:span> <text:span text:style-name="T\d+">red<\/text:span> world<\/text:p>/);
    expect(content).toContain('style:family="text"><style:text-properties fo:font-size="36pt" fo:font-weight="bold"/>');
    const { doc, lost } = await ImportODP(bytes);
    expect(lost).toEqual([]);
    const isTitle = (o: SdrObject) => doc.GetDoc().GetSdPage(0, PageKind.Standard)!.GetPresObjKind(o) === PresObjKind.Title;
    expect(paras(doc, isTitle)).toEqual(title.GetOutlinerParaObject()!.GetParagraphs());
    expect(paras(doc, (o) => doc.GetDoc().GetSdPage(0, PageKind.Standard)!.GetPresObjKind(o) === PresObjKind.NONE)).toEqual(box.GetOutlinerParaObject()!.GetParagraphs());
  });

  test('PPTX: runs and paragraph adjustments written and read again', async () => {
    const { sh, title, box } = slide();
    const { doc, lost } = await ImportPPTX(await ExportPPTX(sh));
    expect(lost).toEqual([]);
    const isTitle = (o: SdrObject) => doc.GetDoc().GetSdPage(0, PageKind.Standard)!.GetPresObjKind(o) === PresObjKind.Title;
    expect(paras(doc, isTitle).map(runs)).toEqual(title.GetOutlinerParaObject()!.GetParagraphs().map(runs));
    expect(paras(doc, isTitle)[0]!.maParaAttribs).toEqual({ EE_PARA_JUST: SvxAdjust.Right });
    const back = paras(doc, (o) => !isTitle(o) && o.HasText() && doc.GetDoc().GetSdPage(0, PageKind.Standard)!.GetPresObjKind(o) === PresObjKind.NONE);
    expect(back.map(runs)).toEqual(box.GetOutlinerParaObject()!.GetParagraphs().map(runs));
    expect(back[1]!.maParaAttribs).toEqual({ EE_PARA_JUST: SvxAdjust.Center });
  });
});
