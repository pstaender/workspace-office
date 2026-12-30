import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { getLayoutFromValueToken, ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { SfxStyleFamily } from '../../src/lo/sd/source/core/stlpool.ts';
import * as S from '../../src/lo/sd/inc/strings.ts';
import { SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { readZip, writeZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';

const page = (sh: DrawDocShell, i: number) => sh.GetDoc().GetSdPage(i, PageKind.Standard)!;
const paras = (sh: DrawDocShell, i: number, k: PresObjKind, n = 1) => page(sh, i).GetPresObj(k, n)?.GetOutlinerParaObject()?.GetParagraphs();
const spec = () => new Uint8Array(readFileSync('specs/presentation/powerpoint.pptx'));

describe('PPTX', () => {
  test('a PowerPoint presentation: slide size, layouts, placeholders, text, levels, notes, hidden slides', async () => {
    const { doc: sh, lost, template } = await ImportPPTX(spec());
    expect(lost).toEqual([]);
    expect(template).toBe(false);
    expect(sh.m_xDocProps.getTitle()).toBe('Quarterly Review');
    expect(sh.IsModified()).toBe(false);
    const d = sh.GetDoc();
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(3);
    // 16:9 (12192000 × 6858000 EMU)
    expect([page(sh, 0).GetWidth(), page(sh, 0).GetHeight()]).toEqual([33867, 19050]);
    expect(d.GetMasterSdPage(0, PageKind.Standard)!.GetWidth()).toBe(33867);
    expect([0, 1, 2].map((i) => page(sh, i).GetAutoLayout())).toEqual([AutoLayout.AUTOLAYOUT_TITLE, AutoLayout.AUTOLAYOUT_OBJ, AutoLayout.AUTOLAYOUT_TITLE_2CONTENT]);
    expect([0, 1, 2].map((i) => page(sh, i).IsExcluded())).toEqual([false, false, true]);

    // the title slide: centred title and subtitle where the layout puts them, a:br a line break
    expect(paras(sh, 0, PresObjKind.Title)!.map((p) => p.aText)).toEqual(['Quarterly Review']);
    expect(paras(sh, 0, PresObjKind.Text)!.map((p) => p.aText)).toEqual(['Workspace Office\vDecember 2026']);
    const title = page(sh, 0).GetPresObj(PresObjKind.Title)!;
    expect(title.GetLogicRect().Left()).toBe(4233);
    expect(title.GetLogicRect().Top()).toBe(3118);
    expect(title.GetMergedItemSet().EE_PARA_JUST).toBe(SvxAdjust.Center);
    expect(title.GetMergedItemSet().EE_CHAR_FONTHEIGHT).toBe(2117); // the layout's 60 pt

    // the outline keeps its levels; the body is where the master puts it
    expect(paras(sh, 1, PresObjKind.Outline)!.map((p) => [p.nDepth, p.aText])).toEqual([[0, 'Where we are'], [1, 'Slides and layouts'], [1, 'Text and outlines'], [0, 'What comes next'], [0, 'Questions']]);
    expect(page(sh, 1).GetPresObj(PresObjKind.Outline)!.GetLogicRect().Top()).toBe(5071);
    // two columns, each its own outline
    expect(paras(sh, 2, PresObjKind.Outline, 1)!.map((p) => p.aText)).toEqual(['Before', 'Desktop only']);
    expect(paras(sh, 2, PresObjKind.Outline, 2)!.map((p) => p.aText)).toEqual(['After', 'In the browser']);
    expect(page(sh, 2).GetPresObj(PresObjKind.Outline, 2)!.GetLogicRect().Left()).toBe(17147);

    // the notes
    const notes = d.GetSdPage(1, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)!;
    expect(notes.GetOutlinerParaObject()!.GetParagraphs().map((p) => p.aText)).toEqual(['Start with the agenda.']);

    // each layout is a master page of its name; the master's text styles and the theme's fonts are its presentation styles
    expect([0, 1, 2].map((i) => page(sh, i).TRG_GetMasterPage().GetName())).toEqual(['Title Slide', 'Title and Content', 'Two Content']);
    expect(d.GetMasterSdPageCount(PageKind.Standard)).toBe(3);
    const pool = d.GetStyleSheetPool();
    const items = (n: string) => pool.GetResolvedItems(pool.Find(`Title and Content${S.SD_LT_SEPARATOR}${n}`, SfxStyleFamily.Page));
    expect(items(S.STR_LAYOUT_TITLE).EE_CHAR_FONTINFO).toBe('Calibri Light');
    expect(items(S.STR_LAYOUT_TITLE).EE_CHAR_FONTHEIGHT).toBe(1552); // 44 pt
    expect(items(`${S.STR_LAYOUT_OUTLINE} 1`).EE_CHAR_FONTINFO).toBe('Calibri');
    expect(items(`${S.STR_LAYOUT_OUTLINE} 1`).EE_CHAR_FONTHEIGHT).toBe(988); // 28 pt
    expect(items(`${S.STR_LAYOUT_OUTLINE} 2`).EE_CHAR_FONTHEIGHT).toBe(847); // 24 pt
    const bullets = items(`${S.STR_LAYOUT_OUTLINE} 1`).EE_PARA_NUMBULLET!;
    expect(bullets[0]).toMatchObject({ cBullet: '•', nAbsLSpace: 635, nFirstLineOffset: -635 });
    expect(bullets[1]!.nAbsLSpace).toBe(1905);
  });

  test('it survives being kept as ODP', async () => {
    const { doc } = await ImportPPTX(spec());
    const { doc: back, lost } = await ImportODP(await ExportODP(doc));
    expect(lost).toEqual([]);
    expect(back.GetDoc().GetSdPageCount(PageKind.Standard)).toBe(3);
    expect(paras(back, 1, PresObjKind.Outline)!.map((p) => p.nDepth)).toEqual([0, 1, 1, 0, 0]);
    expect(page(back, 2).IsExcluded()).toBe(true);
    expect(page(back, 0).GetWidth()).toBe(33867);
  });

  test('what is not imported is reported', async () => {
    // a picture and a transition with a sound added to the spec's second slide
    const files = await readZip(spec());
    const s = new TextDecoder().decode(files.get('ppt/slides/slide2.xml'));
    const pic = '<p:pic><p:nvPicPr><p:cNvPr id="9" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill/><p:spPr/></p:pic>';
    files.set('ppt/slides/slide2.xml', new TextEncoder().encode(s.replace('</p:spTree>', `${pic}</p:spTree>`).replace('</p:sld>', '<p:transition><p:fade/><p:sndAc><p:stSnd><p:snd r:embed="rId9" name="x.wav"/></p:stSnd></p:sndAc></p:transition></p:sld>')));
    const { lost } = await ImportPPTX(await writeZip([...files].map(([name, data]) => ({ name, data }))));
    expect(lost).toEqual(expect.arrayContaining(['Pictures', 'Slide transition sounds']));
  });

  test('the old binary format and encrypted files are refused', async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]);
    await expect(ImportPPTX(ole)).rejects.toThrow(/\.ppt/);
  });

  test('SlidePersist::getLayoutFromValueToken', () => {
    expect(getLayoutFromValueToken('title')).toBe(AutoLayout.AUTOLAYOUT_TITLE);
    expect(getLayoutFromValueToken('obj')).toBe(AutoLayout.AUTOLAYOUT_OBJ);
    expect(getLayoutFromValueToken('titleOnly')).toBe(AutoLayout.AUTOLAYOUT_TITLE_ONLY);
    expect(getLayoutFromValueToken('cust')).toBe(AutoLayout.AUTOLAYOUT_NONE);
  });

  // upstream's test documents, most of them written by PowerPoint
  const dir = 'upstream/core/sd/qa/unit/data/pptx/';
  test.skipIf(!existsSync(dir))('upstream\'s PPTX test documents import and survive being kept as ODP', async () => {
    const failed: string[] = [];
    for (const f of readdirSync(dir).filter((n) => /\.(pptx|pptm|potx)$/i.test(n))) {
      try {
        const { doc } = await ImportPPTX(new Uint8Array(readFileSync(dir + f)));
        const { doc: back } = await ImportODP(await ExportODP(doc));
        if (back.GetDoc().GetSdPageCount(PageKind.Standard) !== doc.GetDoc().GetSdPageCount(PageKind.Standard)) failed.push(f);
      } catch (e) { failed.push(`${f}: ${(e as Error).message}`); }
    }
    expect(failed).toEqual([]);
  }, 120000);
});

/**
 * A presentation's slides as text: layout, hidden state, and each object's kind, place and
 * paragraphs. An empty paragraph's bullet state is left out: upstream's export writes no bullet
 * on an empty line (WriteParagraphProperties' bIsLineEmpty).
 */
function slidesOf(sh: DrawDocShell) {
  const d = sh.GetDoc();
  return Array.from({ length: d.GetSdPageCount(PageKind.Standard) }, (_, i) => {
    const p = page(sh, i);
    return {
      layout: p.GetAutoLayout(), hidden: p.IsExcluded(),
      objects: [...p].map((o) => ({ kind: p.GetPresObjKind(o), rect: [o.GetLogicRect().Left(), o.GetLogicRect().Top(), o.GetLogicRect().GetWidth(), o.GetLogicRect().GetHeight()], empty: o.IsEmptyPresObj(), paras: o.IsEmptyPresObj() ? [] : o.GetOutlinerParaObject()?.GetParagraphs().map((q) => [q.nDepth, q.aText, !q.aText || q.bBulletState !== false]) })),
      notes: d.GetSdPage(i, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)?.IsEmptyPresObj() ? '' : d.GetSdPage(i, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)?.GetOutlinerParaObject()?.GetText(),
    };
  });
}
const partOf = async (bytes: Uint8Array, name: string) => new TextDecoder().decode((await readZip(bytes)).get(name));

describe('PPTX export', () => {
  test('a PowerPoint presentation survives being written back', async () => {
    const { doc } = await ImportPPTX(spec());
    const bytes = await ExportPPTX(doc);
    const { doc: back, lost, template } = await ImportPPTX(bytes);
    expect(lost).toEqual([]);
    expect(template).toBe(false);
    expect(slidesOf(back)).toEqual(slidesOf(doc));
    expect([page(back, 0).GetWidth(), page(back, 0).GetHeight()]).toEqual([33867, 19050]);
    expect(back.m_xDocProps.getTitle()).toBe('Quarterly Review');
    // the title's size and alignment, the presentation styles with their fonts and bullets
    expect(page(back, 0).GetPresObj(PresObjKind.Title)!.GetMergedItemSet()).toMatchObject({ EE_PARA_JUST: SvxAdjust.Center, EE_CHAR_FONTHEIGHT: 2117 });
    const pool = back.GetDoc().GetStyleSheetPool();
    const items = (n: string) => pool.GetResolvedItems(pool.Find(`Title and Content${S.SD_LT_SEPARATOR}${n}`, SfxStyleFamily.Page));
    expect(items(S.STR_LAYOUT_TITLE)).toMatchObject({ EE_CHAR_FONTINFO: 'Calibri Light', EE_CHAR_FONTHEIGHT: 1552 });
    expect(items(`${S.STR_LAYOUT_OUTLINE} 2`)).toMatchObject({ EE_CHAR_FONTINFO: 'Calibri', EE_CHAR_FONTHEIGHT: 847 });
    expect(items(`${S.STR_LAYOUT_OUTLINE} 1`).EE_PARA_NUMBULLET![1]).toMatchObject({ cBullet: '•', nAbsLSpace: 1905, nFirstLineOffset: -635 });
  });

  test('the package: slides, layouts, master, notes and hidden slides', async () => {
    const { doc } = await ImportPPTX(spec());
    const bytes = await ExportPPTX(doc);
    const files = await readZip(bytes);
    const types = await partOf(bytes, '[Content_Types].xml');
    expect(types).toContain('PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"');
    const pres = await partOf(bytes, 'ppt/presentation.xml');
    expect(pres.match(/<p:sldId /g)).toHaveLength(3);
    expect(pres).toContain('<p:sldSz cx="12192120" cy="6858000"/>');
    expect(pres).toContain('<p:notesMasterIdLst>');
    // one layout per AutoLayout the slides use, by its PowerPoint type
    const layouts = [...files.keys()].filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n));
    expect(await Promise.all(layouts.map(async (n) => /type="(\w+)"/.exec(await partOf(bytes, n))![1]))).toEqual(['title', 'obj', 'twoObj']);
    expect(await partOf(bytes, 'ppt/slides/slide3.xml')).toContain(' show="0"');
    expect(await partOf(bytes, 'ppt/slides/_rels/slide2.xml.rels')).toContain('../notesSlides/notesSlide2.xml');
    expect(files.has('ppt/notesSlides/notesSlide1.xml')).toBe(false);
    // the master's placeholders carry the presentation styles as their list styles
    const master = await partOf(bytes, 'ppt/slideMasters/slideMaster1.xml');
    expect(master).toMatch(/<p:ph type="title"\/>.*<a:lstStyle><a:lvl1pPr/);
    expect([...files.keys()].filter((n) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(n))).toHaveLength(3);
    expect(await partOf(bytes, 'ppt/slideMasters/slideMaster2.xml')).toContain('<p:ph type="body"/>');
    expect(await partOf(bytes, 'ppt/slideLayouts/_rels/slideLayout2.xml.rels')).toContain('../slideMasters/slideMaster2.xml');
    expect(await partOf(bytes, 'ppt/theme/theme1.xml')).toContain('<a:latin typeface="Calibri Light"');
  });

  test('a new presentation: its default bullets, a paragraph without its bullet, no notes master', async () => {
    const sh = new DrawDocShell();
    const d = sh.GetDoc();
    const n = d.CreatePage(page(sh, 0), PageKind.Standard, '', '', AutoLayout.AUTOLAYOUT_TITLE_CONTENT, AutoLayout.AUTOLAYOUT_NOTES, true, true);
    const pOutline = d.GetSdPage(n, PageKind.Standard)!.GetPresObj(PresObjKind.Outline)!;
    pOutline.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'Intro', nDepth: 0, bBulletState: false }, { aText: 'One', nDepth: 0 }, { aText: 'Two', nDepth: 1 }], OutlinerMode.OutlineObject));
    pOutline.SetEmptyPresObj(false);
    const bytes = await ExportPPTX(sh);
    const slide = await partOf(bytes, 'ppt/slides/slide2.xml');
    // OpenSymbol's bullets as Wingdings and Symbol characters (bestFitOpenSymbolToMSFont)
    expect(slide).toContain('<a:pPr marL="0" indent="0" algn="l"><a:spcBef><a:spcPts val="1417"/></a:spcBef><a:buNone/></a:pPr>');
    expect(slide).toContain('<a:buSzPct val="45000"/><a:buFont typeface="Wingdings" charset="2"/><a:buChar char="\uf06c"/>');
    expect(slide).toContain('<a:buFont typeface="Symbol" charset="2"/><a:buChar char="\uf02d"/>');
    expect(slide).toMatch(/<p:ph type="title"\/>.*<a:p><a:pPr indent="0" algn="ctr"><a:buNone\/><\/a:pPr><a:endParaRPr/);
    expect((await readZip(bytes)).has('ppt/notesMasters/notesMaster1.xml')).toBe(false);
    const { doc: back, lost } = await ImportPPTX(bytes);
    expect(lost).toEqual([]);
    expect(slidesOf(back)).toEqual(slidesOf(sh));
    expect(back.GetDoc().GetStyleSheetPool().GetItem(back.GetDoc().GetStyleSheetPool().Find(`${S.STR_LAYOUT_DEFAULT_NAME}${S.SD_LT_SEPARATOR}${S.STR_LAYOUT_OUTLINE} 1`, SfxStyleFamily.Page), 'EE_PARA_NUMBULLET')![0]!.cBullet).toBe('●');
    // a template
    expect(await partOf(await ExportPPTX(sh, true), '[Content_Types].xml')).toContain('presentationml.template.main+xml');
  });

  test('an ODF presentation written as PowerPoint', async () => {
    const { doc } = await ImportODP(new Uint8Array(readFileSync('specs/presentation/basic.odp')));
    const { doc: back, lost } = await ImportPPTX(await ExportPPTX(doc));
    expect(lost).toEqual([]);
    expect(slidesOf(back)).toEqual(slidesOf(doc));
  });

  const dir = 'upstream/core/sd/qa/unit/data/pptx/';
  test.skipIf(!existsSync(dir))('upstream\'s PPTX test documents survive being written back', async () => {
    const failed: string[] = [];
    for (const f of readdirSync(dir).filter((n) => /\.(pptx|pptm|potx)$/i.test(n))) {
      try {
        const { doc } = await ImportPPTX(new Uint8Array(readFileSync(dir + f)));
        const { doc: back } = await ImportPPTX(await ExportPPTX(doc));
        const a = slidesOf(doc), b = slidesOf(back);
        if (JSON.stringify(a) !== JSON.stringify(b)) failed.push(f);
      } catch (e) { failed.push(`${f}: ${(e as Error).message}`); }
    }
    expect(failed).toEqual([]);
  }, 180000);
});

describe('PPTX drawing objects', () => {
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
  test('pictures, shapes, lines and text boxes written and read again', async () => {
    const sh = new DrawDocShell();
    const p = page(sh, 0);
    const nPres = p.GetObjCount();
    const g = new SdrObject(SdrObjKind.Graphic, new Rectangle(1000, 1000, 4999, 2999));
    g.mpGraphic = { maData: PNG, maMimeType: 'image/png' };
    g.SetName('Logo');
    p.InsertObject(g);
    const s = new SdrObject(SdrObjKind.CustomShape, new Rectangle(6000, 1000, 8999, 3999));
    s.mpShape = { m_sType: 'ellipse', m_aFill: '#ff0000', m_aLine: { color: '#0000ff', width: 30 } };
    s.SetMergedItemSet({ EE_PARA_JUST: SvxAdjust.Center, SDRATTR_TEXT_VERTADJUST: SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM });
    s.SetOutlinerParaObject(OutlinerParaObject.FromText('In the shape', OutlinerMode.TextObject));
    p.InsertObject(s);
    const l = new SdrObject(SdrObjKind.Line, new Rectangle(1000, 5000, 5999, 6999));
    l.mpShape = { m_sType: 'line', m_aFill: null, m_aLine: { color: '#00ff00', width: 0 } };
    p.InsertObject(l);
    const tb = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 8000, 9999, 8999));
    tb.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: true, EE_PARA_JUST: SvxAdjust.Right });
    tb.SetOutlinerParaObject(OutlinerParaObject.FromText('First\nSecond', OutlinerMode.TextObject));
    p.InsertObject(tb);

    const bytes = await ExportPPTX(sh);
    const files = await readZip(bytes);
    expect(files.get('ppt/media/image1.png')).toEqual(PNG);
    expect(new TextDecoder().decode(files.get('[Content_Types].xml')!)).toContain('Extension="png"');
    const { doc: back } = await ImportPPTX(bytes);
    const b = page(back, 0);
    expect(b.GetObjCount()).toBe(nPres + 4);
    const [bg, bs, bl, bt] = [...b].slice(nPres);
    expect(bg!.mpGraphic?.maData).toEqual(PNG);
    expect(bg!.GetName()).toBe('Logo');
    expect(bs!.mpShape?.m_aFill).toBe('#ff0000');
    expect(bs!.GetOutlinerParaObject()?.GetParagraphs().map((x) => x.aText)).toEqual(['In the shape']);
    expect(bs!.GetMergedItemSet().EE_PARA_JUST).toBe(SvxAdjust.Center);
    expect(bs!.GetMergedItemSet().SDRATTR_TEXT_VERTADJUST).toBe(SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM);
    expect(bl!.GetObjIdentifier()).toBe(SdrObjKind.Line);
    expect(bt!.GetObjIdentifier()).toBe(SdrObjKind.Text);
    expect(bt!.GetOutlinerParaObject()?.GetParagraphs().map((x) => x.aText)).toEqual(['First', 'Second']);
    expect(bt!.GetMergedItemSet().EE_PARA_JUST).toBe(SvxAdjust.Right);
    expect(bt!.GetMergedItemSet().SDRATTR_TEXT_AUTOGROWHEIGHT).toBe(true);
  });
});
