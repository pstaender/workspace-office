import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { EditCharItems } from '../../src/lo/editeng/source/editeng/ContentNode.ts';
import { FormatDoc, type LayoutParagraph } from '../../src/lo/editeng/source/editeng/impedit3.ts';
import { ImpSearch, TransliterateText } from '../../src/lo/editeng/source/editeng/impedit4.ts';
import type { SvxNumRule } from '../../src/lo/editeng/source/items/numitem.ts';
import { DFLT_ESC_AUTO_SUB, DFLT_ESC_AUTO_SUPER } from '../../src/lo/editeng/source/items/svxfont.ts';
import { GetBulletsNumberingStatus, GetNumberFormat, ImplCalcBulletText } from '../../src/lo/editeng/source/outliner/outliner.ts';
import { ApplyBulletsNumbering, SwitchOffBulletsNumbering } from '../../src/lo/editeng/source/outliner/outlvw.ts';
import { OutlinerMode, OutlinerParaObject, type EditParaItems, type OutlinerParagraph } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { NumberingType } from '../../src/lo/i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { TransliterationFlags } from '../../src/lo/i18npool/source/transliteration/transliteration_body.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { readZip, writeZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { SdStyleSheetPool } from '../../src/lo/sd/source/core/stlpool.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { GetNumberingToggleRule } from '../../src/lo/sd/source/ui/func/fuolbull.ts';
import { SearchOnce } from '../../src/lo/sd/source/ui/view/Outliner.ts';
import { SdrObject, SdrObjKind, SvxAdjust } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { fromNumRule, toNumRule } from '../../src/presentation/numrules.ts';
import { SlideTextEdit } from '../../src/presentation/textedit.ts';

/** A measurer with a fixed width per character (0.5 em) and a line height of 1 em. */
const measurer = {
  GetTextWidth: (font: { size: number }, text: string) => text.length * font.size * 0.5,
  GetFontMetric: (font: { size: number }) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};
const std = SdStyleSheetPool.GetStandardNumRule();
const numbers: SvxNumRule = GetNumberingToggleRule(std).map((f) => ({ ...f, cBullet: '' }));
const list = (...a: [string, number, Partial<OutlinerParagraph>?][]): OutlinerParagraph[] => a.map(([aText, nDepth, r]) => ({ aText, nDepth, maParaAttribs: { EE_PARA_NUMBULLET: numbers }, ...r }));
const labels = (paras: readonly OutlinerParagraph[]) => paras.map((p, i) => { const f = GetNumberFormat(p, () => std); return f && p.bBulletState !== false ? ImplCalcBulletText(paras, i, f, () => std) : ''; });

describe('numbered lists (Outliner)', () => {
  test('numbers by level, going on after deeper ones, restarted and started', () => {
    expect(labels(list(['a', 0], ['b', 0], ['b1', 1], ['b2', 1], ['c', 0]))).toEqual(['1)', '2)', '1)', '2)', '3)']);
    expect(labels(list(['a', 0], ['b', 0, { nNumberingStartValue: 5 }], ['c', 0]))).toEqual(['1)', '5)', '6)']);
    const roman = numbers.map((f) => ({ ...f, nNumType: NumberingType.ROMAN_LOWER, sPrefix: '(', sSuffix: ')', nStart: 3 }));
    expect(labels(list(['a', 0, { maParaAttribs: { EE_PARA_NUMBULLET: roman } }], ['b', 0, { maParaAttribs: { EE_PARA_NUMBULLET: roman } }]))).toEqual(['(iii)', '(iv)']);
  });

  test('switched on and off', () => {
    const plain: OutlinerParagraph[] = [{ aText: 'a', nDepth: -1 }, { aText: 'b', nDepth: -1 }];
    const on = ApplyBulletsNumbering(plain, 0, 1, false, numbers, true, () => std);
    expect(labels(on)).toEqual(['1)', '2)']);
    expect(GetBulletsNumberingStatus(on, 0, 1, () => std)).toBe(1);
    const off = SwitchOffBulletsNumbering(on, 0, 0, OutlinerMode.TextObject);
    expect(off.map((p) => p.nDepth)).toEqual([-1, 0]);
    expect(GetBulletsNumberingStatus(off, 0, 1, () => std)).toBe(2);
  });

  test('the dialog\'s rule and back keeps what was not changed', () => {
    const shown = toNumRule(numbers);
    const back = fromNumRule(shown, numbers, shown);
    expect(back[0]).toMatchObject({ nNumType: NumberingType.ARABIC, sSuffix: ')', nAbsLSpace: numbers[0]!.nAbsLSpace, nFirstLineOffset: numbers[0]!.nFirstLineOffset, nBulletRelSize: 100 });
  });
});

describe('the layout of a paragraph (ImpEditEngine)', () => {
  const para = (aText: string, aItems: EditParaItems = {}, aStyle: EditCharItems = {}): LayoutParagraph => ({ aText, aStyle: { EE_CHAR_FONTHEIGHT: 1000, ...aStyle }, aItems, pFmt: null, aBulletText: '' });
  const layout = (paras: LayoutParagraph[], bULSpaceSummation = false) => FormatDoc(measurer as never, paras, { nWidth: 10000, fScale: 1, bULSpaceSummation, nDefTab: 1250 });

  test('line spacing: proportional, fixed, at least, leading', () => {
    const two = 'aaaaaaaaaaaaaaa bbbbbbbbbbbbb';
    const baselines = (r: EditParaItems) => layout([para(two, r)]).lines.map((l) => l.y);
    const distance = (r: EditParaItems) => { const [a, b] = baselines(r); return b! - a!; };
    expect(distance({})).toBe(1000);
    expect(distance({ EE_PARA_SBL: { rule: 'proportional', value: 150 } })).toBe(1500);
    expect(distance({ EE_PARA_SBL: { rule: 'proportional', value: 80 } })).toBe(800);
    expect(distance({ EE_PARA_SBL: { rule: 'fix', value: 700 } })).toBe(700);
    expect(distance({ EE_PARA_SBL: { rule: 'min', value: 1300 } })).toBe(1300);
    expect(distance({ EE_PARA_SBL: { rule: 'min', value: 300 } })).toBe(1000);
    expect(distance({ EE_PARA_SBL: { rule: 'leading', value: 250 } })).toBe(1250);
  });

  test('font-independent line spacing: 1.2 times the font height', () => {
    const l = FormatDoc(measurer as never, [para('a'), para('b')], { nWidth: 10000, fScale: 1, bULSpaceSummation: false, nDefTab: 1250, bFixedCellHeight: true }).lines;
    expect(l.map((x) => x.y)).toEqual([1000, 2200]);
  });

  test('the space between paragraphs is the larger one, or their sum', () => {
    const paras = [para('a', { EE_PARA_ULSPACE_LOWER: 300 }), para('b', { EE_PARA_ULSPACE_UPPER: 500 })];
    const gap = (l: ReturnType<typeof layout>) => l.lines[1]!.y - l.lines[0]!.y - 1000;
    expect(gap(layout(paras))).toBe(500);
    expect(gap(layout(paras, true))).toBe(800);
  });

  test('indents, tab stops, line breaks', () => {
    const l = layout([para('aaaaaaaaaaaaaaa bbbbbbbbbbbbb', { EE_PARA_LRSPACE_LEFT: 1000, EE_PARA_LRSPACE_FIRST: -400, EE_PARA_LRSPACE_RIGHT: 500 })]).lines;
    expect(l.map((x) => x.x)).toEqual([600, 1000]);
    const right = layout([para('a\tbb', { EE_PARA_TABS: [{ nTabPos: 5000, eAdjustment: 'right' }] })]).lines[0]!;
    // the text ends at the stop
    expect(right.portions.at(-1)!.x + right.portions.at(-1)!.width).toBe(5000);
    const def = layout([para('a\tb')]).lines[0]!;
    expect(def.portions.at(-1)!.x).toBe(1250);
    expect(layout([para('a\vb')]).lines.map((x) => [x.nStart, x.nEnd])).toEqual([[0, 2], [2, 3]]);
  });

  test('superscript and subscript make smaller, moved portions, small capitals smaller letters', () => {
    const p = (aItems: EditCharItems) => layout([{ ...para('ab'), maCharAttribs: [{ nStart: 1, nEnd: 2, aItems }] }]).lines[0]!.portions.at(-1)!;
    const sup = p({ EE_CHAR_ESCAPEMENT: 33, EE_CHAR_ESCAPEMENT_PROP: 58 });
    expect(sup.font.size).toBeCloseTo(580);
    expect(sup.nEscape).toBeCloseTo(330);
    expect(p({ EE_CHAR_ESCAPEMENT: DFLT_ESC_AUTO_SUB, EE_CHAR_ESCAPEMENT_PROP: 58 }).nEscape).toBeLessThan(0);
    expect(p({ EE_CHAR_CASEMAP: 'smallcaps' }).font.size).toBeCloseTo(800);
    expect(p({ EE_CHAR_KERNING: 100 }).width).toBe(600);
  });
});

describe('editing', () => {
  test('a link is typed into only inside it, edited and removed', () => {
    const e = new SlideTextEdit([{ aText: 'see ', nDepth: -1 }], false);
    e.setCaret(e.end(), false);
    e.insertURLField('https://example.org/', 'here');
    e.setCaret(e.end(), false);
    e.insertText('!');
    expect(e.paras[0]).toMatchObject({ aText: 'see here!', maCharAttribs: [{ nStart: 4, nEnd: 8, aItems: { EE_FEATURE_URLFIELD: 'https://example.org/' } }] });
    e.setCaret({ nPara: 0, nIndex: 6 }, false);
    expect(e.fieldAtCaret()).toMatchObject({ aURL: 'https://example.org/', aText: 'here' });
    e.insertURLField('#Slide 2', 'there');
    expect(e.paras[0]!.aText).toBe('see there!');
    e.setCaret({ nPara: 0, nIndex: 6 }, false);
    e.removeField();
    expect(e.paras[0]!.aText).toBe('see there!');
    expect(e.paras[0]!.maCharAttribs?.some((a) => a.aItems.EE_FEATURE_URLFIELD)).toBeFalsy();
    while (e.undo()) { /* all of it */ }
    expect(e.paras[0]!.aText).toBe('see ');
  });

  test('search and change of case', () => {
    expect(ImpSearch({ aSearchString: 'one' }, ['stone', 'One one'], { nPara: 0, nIndex: 0 })).toEqual({ nPara: 0, nStart: 2, nEnd: 5 });
    expect(ImpSearch({ aSearchString: 'one', bWordOnly: true, bMatchCase: true }, ['stone', 'One one'], { nPara: 0, nIndex: 0 })).toEqual({ nPara: 1, nStart: 4, nEnd: 7 });
    expect(ImpSearch({ aSearchString: 'one', bBackward: true }, ['stone', 'One one'], { nPara: 1, nIndex: 4 })).toEqual({ nPara: 1, nStart: 0, nEnd: 3 });
    expect(TransliterateText('the red fox', 4, 11, TransliterationFlags.TITLE_CASE)).toEqual([{ nStart: 8, nLen: 3, aNewText: 'Fox' }, { nStart: 4, nLen: 3, aNewText: 'Red' }]);
  });

  test('the search goes through the slides, then the notes, and wraps around', () => {
    const sh = new DrawDocShell();
    const d = sh.GetDoc();
    const n = d.CreatePage(d.GetSdPage(0, PageKind.Standard)!, PageKind.Standard, '', '', AutoLayout.AUTOLAYOUT_TITLE_CONTENT, AutoLayout.AUTOLAYOUT_NOTES, true, true);
    const set = (o: SdrObject, s: string) => { o.SetOutlinerParaObject(OutlinerParaObject.FromText(s, OutlinerMode.TextObject)); o.SetEmptyPresObj(false); };
    set(d.GetSdPage(0, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)!, 'fox in the notes');
    set(d.GetSdPage(n, PageKind.Standard)!.GetPresObj(PresObjKind.Title)!, 'a fox');
    const text = (p: { pObj: SdrObject }) => p.pObj.GetOutlinerParaObject()?.GetParagraphs().map((x) => x.aText) ?? [];
    const a = SearchOnce(d, { aSearchString: 'fox' }, { ePageKind: PageKind.Standard, nPageIndex: 0 }, text)!;
    expect([a.aPosition.ePageKind, a.aPosition.nPageIndex, a.aSelection, a.bWrapped]).toEqual([PageKind.Standard, 1, { nPara: 0, nStart: 2, nEnd: 5 }, false]);
    const b = SearchOnce(d, { aSearchString: 'fox' }, { ...a.aPosition, aSelection: a.aSelection }, text)!;
    expect([b.aPosition.ePageKind, b.aPosition.nPageIndex, b.bWrapped]).toEqual([PageKind.Notes, 0, false]);
    expect(SearchOnce(d, { aSearchString: 'fox' }, { ...b.aPosition, aSelection: b.aSelection }, text)!.bWrapped).toBe(true);
  });
});

// --- files ---

const CHARS: [string, EditCharItems][] = [
  ['sup', { EE_CHAR_ESCAPEMENT: 33, EE_CHAR_ESCAPEMENT_PROP: 58 }],
  ['sub', { EE_CHAR_ESCAPEMENT: -8, EE_CHAR_ESCAPEMENT_PROP: 58 }],
  ['highlight', { EE_CHAR_BKGCOLOR: '#ffff00' }],
  ['outline', { EE_CHAR_OUTLINE: true, EE_CHAR_COLOR: '#008000' }],
  ['double', { EE_CHAR_UNDERLINE: 'double' }],
  ['wave', { EE_CHAR_UNDERLINE: 'wave' }],
  ['caps', { EE_CHAR_CASEMAP: 'uppercase' }],
  ['small', { EE_CHAR_CASEMAP: 'smallcaps' }],
  ['wide', { EE_CHAR_KERNING: 106 }],
];
const SHADOWS: [string, EditCharItems][] = [['shadow', { EE_CHAR_SHADOW: true }], ['over', { EE_CHAR_OVERLINE: true }], ['auto', { EE_CHAR_ESCAPEMENT: DFLT_ESC_AUTO_SUPER, EE_CHAR_ESCAPEMENT_PROP: 58 }]];
const LINKS: [string, string][] = [['web', 'https://example.org/?a=1&b=2'], ['slide', '#Slide 2'], ['jump', '#action?jump=nextslide']];
const PARAS: OutlinerParagraph[] = [
  { aText: 'proportional', nDepth: -1, maParaAttribs: { EE_PARA_SBL: { rule: 'proportional', value: 150 }, EE_PARA_ULSPACE_UPPER: 353, EE_PARA_ULSPACE_LOWER: 706 } },
  { aText: 'fixed', nDepth: -1, maParaAttribs: { EE_PARA_SBL: { rule: 'fix', value: 706 }, EE_PARA_JUST: SvxAdjust.Center } },
  { aText: 'indented', nDepth: -1, maParaAttribs: { EE_PARA_LRSPACE_LEFT: 1000, EE_PARA_LRSPACE_FIRST: -500, EE_PARA_LRSPACE_RIGHT: 750 } },
  { aText: 'a\tb', nDepth: -1, maParaAttribs: { EE_PARA_TABS: [{ nTabPos: 2000 }, { nTabPos: 5000, eAdjustment: 'right' }] } },
  { aText: 'one\vline break', nDepth: -1 },
];
const letters: SvxNumRule = numbers.map((f, i) => (i === 1 ? { ...f, nNumType: NumberingType.CHARS_LOWER_LETTER, sPrefix: '(', sSuffix: ')', nBulletColor: '#ff0000', nStart: 3 } : f));
const LIST = list(['first', 0], ['second', 0], ['third', 1, { maParaAttribs: { EE_PARA_NUMBULLET: letters } }], ['fourth', 1, { maParaAttribs: { EE_PARA_NUMBULLET: letters } }], ['fifth', 0]);

const inline = (a: readonly [string, EditCharItems][]): OutlinerParagraph => {
  let aText = '';
  const maCharAttribs = a.map(([s, aItems]) => { const nStart = aText.length; aText += s; const r = { nStart, nEnd: aText.length, aItems }; aText += ' '; return r; });
  return { aText, nDepth: -1, maCharAttribs };
};

/** A document with everything in a text box, the numbered list also in the outline. */
function rich(chars: readonly [string, EditCharItems][]) {
  const sh = new DrawDocShell();
  const d = sh.GetDoc();
  const n = d.CreatePage(d.GetSdPage(0, PageKind.Standard)!, PageKind.Standard, '', '', AutoLayout.AUTOLAYOUT_TITLE_CONTENT, AutoLayout.AUTOLAYOUT_NOTES, true, true);
  const p = d.GetSdPage(n, PageKind.Standard)!;
  const outline = p.GetPresObj(PresObjKind.Outline)!;
  outline.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'bullet', nDepth: 0 }, ...LIST, { aText: 'plain', nDepth: 0, bBulletState: false }], OutlinerMode.OutlineObject));
  outline.SetEmptyPresObj(false);
  const box = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 6000, 20000, 9000));
  box.SetOutlinerParaObject(new OutlinerParaObject([inline(chars), inline(LINKS.map(([s, u]) => [s, { EE_FEATURE_URLFIELD: u }])), ...PARAS, ...LIST], OutlinerMode.TextObject));
  p.InsertObject(box);
  return sh;
}
const textsOf = (sh: DrawDocShell) => {
  const p = sh.GetDoc().GetSdPage(1, PageKind.Standard)!;
  return { outline: p.GetPresObj(PresObjKind.Outline)!.GetOutlinerParaObject()!.GetParagraphs(), box: [...p].find((o) => p.GetPresObjKind(o) === PresObjKind.NONE)!.GetOutlinerParaObject()!.GetParagraphs() };
};
/** The number format of each paragraph as it shows: its label and its indents. */
const listOf = (paras: readonly OutlinerParagraph[], rule: SvxNumRule) => paras.map((p, i) => {
  const f = p.bBulletState === false ? null : GetNumberFormat(p, () => rule);
  return f && [ImplCalcBulletText(paras, i, f, () => rule), f.nAbsLSpace, f.nFirstLineOffset, f.nBulletColor ?? null];
});

describe('the text features in files', () => {
  test('ODP: written and read again', async () => {
    const sh = rich([...CHARS, ...SHADOWS]);
    sh.GetDoc().SetSummationOfParagraphs();
    sh.GetDoc().SetDefaultTabulator(2000);
    const bytes = await ExportODP(sh);
    const { doc, lost } = await ImportODP(bytes);
    expect(lost).toEqual([]);
    const a = textsOf(sh), b = textsOf(doc);
    expect(b.box).toEqual(a.box);
    expect(b.outline).toEqual(a.outline);
    expect(doc.GetDoc().IsSummationOfParagraphs()).toBe(true);
    expect(doc.GetDoc().GetDefaultTabulator()).toBe(2000);
    const content = new TextDecoder().decode((await readZip(bytes)).get('content.xml'));
    expect(content).toContain('<text:a xlink:href="https://example.org/?a=1&amp;b=2" xlink:type="simple">web</text:a>');
    expect(content).toContain('one<text:line-break/>line break');
    expect(content).toContain('style:num-format="1"');
    expect(content).toContain('style:text-position="super 58%"');
  });

  test('ODP: a list of its own starts again, one continued does not', async () => {
    const sh = rich([]);
    const files = await readZip(await ExportODP(sh));
    const s = new TextDecoder().decode(files.get('content.xml'));
    const cut = s.replace(/ text:continue-numbering="true"/g, '');
    const { doc } = await ImportODP(await writeZip([...files].map(([name, data]) => ({ name, data: name === 'content.xml' ? new TextEncoder().encode(cut) : data }))));
    expect(labels(textsOf(doc).box).filter(Boolean)).toEqual(['1)', '1)', '(c)', '(c)', '1)']);
  });

  test('PPTX: written and read again', async () => {
    const sh = rich(CHARS);
    const bytes = await ExportPPTX(sh);
    const { doc, lost } = await ImportPPTX(bytes);
    expect(lost).toEqual([]);
    const a = textsOf(sh), b = textsOf(doc);
    expect(b.box[0]).toEqual(a.box[0]);
    // the lines are as high as PowerPoint's, also when kept as ODP
    const fixed = (d: DrawDocShell) => [...d.GetDoc().GetSdPage(1, PageKind.Standard)!].filter((o) => !o.IsEmptyPresObj()).map((o) => o.GetMergedItemSet().SDRATTR_TEXT_USEFIXEDCELLHEIGHT);
    expect(fixed(doc)).toEqual([true, true]);
    expect(fixed((await ImportODP(await ExportODP(doc))).doc)).toEqual([true, true]);
    expect(b.box[1]!.maCharAttribs!.map((x) => x.aItems.EE_FEATURE_URLFIELD)).toEqual(LINKS.map(([, u]) => u));
    expect(b.box.slice(2, 7)).toEqual(PARAS);
    expect(b.box.map((p) => [p.aText, p.nDepth])).toEqual(a.box.map((p) => [p.aText, p.nDepth]));
    expect(listOf(b.box, std)).toEqual(listOf(a.box, std));
    const rule = (d: DrawDocShell) => d.GetDoc().GetStyleSheetPool().GetStyles().find((s) => s.GetName().endsWith('Outline 1') || s.GetItemSet().EE_PARA_NUMBULLET)!.GetItemSet().EE_PARA_NUMBULLET!;
    expect(listOf(b.outline, rule(doc))).toEqual(listOf(a.outline, rule(sh)));
    const files = await readZip(bytes);
    const slide = new TextDecoder().decode(files.get('ppt/slides/slide2.xml'));
    expect(slide).toContain('<a:buClr><a:srgbClr val="FF0000"/></a:buClr>');
    expect(slide).toContain('<a:buAutoNum type="alphaLcParenBoth" startAt="3"/>');
    expect(slide).toContain('action="ppaction://hlinksldjump"');
    expect(new TextDecoder().decode(files.get('ppt/slides/_rels/slide2.xml.rels'))).toContain('Target="https://example.org/?a=1&amp;b=2" TargetMode="External"');
  });

  test('PPTX: PowerPoint\'s numbering starts again after another paragraph; symbols and percent spacing', async () => {
    const files = await readZip(await ExportPPTX(rich([])));
    const p = (s: string, pPr: string) => `<a:p><a:pPr marL="342900" indent="-342900">${pPr}</a:pPr><a:r><a:rPr sz="2000"/><a:t>${s}</a:t></a:r></a:p>`;
    const num = '<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>';
    const body = p('a', num) + p('b', num) + p('x', '<a:buNone/>') + p('c', num) + p('w', '<a:spcBef><a:spcPct val="50000"/></a:spcBef><a:buSzPct val="80000"/><a:buFont typeface="Wingdings" pitchFamily="2" charset="2"/><a:buChar char="§"/>');
    const s = new TextDecoder().decode(files.get('ppt/slides/slide2.xml')).replace(/(<p:cNvSpPr txBox="1"\/>.*?<a:bodyPr[^]*?<a:p>)[^]*?(<\/p:txBody>)/, (_, x: string, y: string) => x.replace(/<a:p>$/, '') + body + y);
    files.set('ppt/slides/slide2.xml', new TextEncoder().encode(s));
    const { doc } = await ImportPPTX(await writeZip([...files].map(([name, data]) => ({ name, data }))));
    const { box } = textsOf(doc);
    expect(labels(box)).toEqual(['1.', '2.', '', '1.', '▪']);
    expect(box[2]!.maParaAttribs).toMatchObject({ EE_PARA_LRSPACE_LEFT: 953, EE_PARA_LRSPACE_FIRST: -952 });
    expect(box[4]!.maParaAttribs).toMatchObject({ EE_PARA_ULSPACE_UPPER: 353 });
    expect(GetNumberFormat(box[4], () => std)!.nBulletRelSize).toBe(80);
  });

  const dir = 'upstream/core/sd/qa/unit/data/odp/';
  test.skipIf(!existsSync(dir))('upstream\'s ODP test documents import, and survive both formats', async () => {
    const failed: string[] = [];
    const shown = (sh: DrawDocShell) => { const d = sh.GetDoc(); return Array.from({ length: d.GetSdPageCount(PageKind.Standard) }, (_, i) => [...d.GetSdPage(i, PageKind.Standard)!].map((o) => (o.IsEmptyPresObj() ? [] : o.GetOutlinerParaObject()?.GetParagraphs() ?? []))); };
    for (const f of readdirSync(dir).filter((n) => /\.(odp|otp)$/i.test(n))) {
      try {
        let doc: DrawDocShell;
        try { ({ doc } = await ImportODP(new Uint8Array(readFileSync(dir + f)))); } catch (e) { if (/password|broken|Invalid|zip|content\.xml/i.test((e as Error).message)) continue; throw e; }
        const { doc: back } = await ImportODP(await ExportODP(doc));
        if (JSON.stringify(shown(back)) !== JSON.stringify(shown(doc))) failed.push(f);
        await ImportPPTX(await ExportPPTX(doc));
      } catch (e) { failed.push(`${f}: ${(e as Error).message}`); }
    }
    expect(failed).toEqual([]);
  }, 180000);
});
