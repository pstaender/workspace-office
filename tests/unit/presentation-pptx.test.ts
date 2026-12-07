import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { getLayoutFromValueToken, ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { SfxStyleFamily } from '../../src/lo/sd/source/core/stlpool.ts';
import * as S from '../../src/lo/sd/inc/strings.ts';
import { SvxAdjust } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { readZip, writeZip } from '../../src/lo/package/source/zipapi/zip.ts';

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

    // the title slide: centred title and subtitle where the layout puts them, a:br a new paragraph
    expect(paras(sh, 0, PresObjKind.Title)!.map((p) => p.aText)).toEqual(['Quarterly Review']);
    expect(paras(sh, 0, PresObjKind.Text)!.map((p) => p.aText)).toEqual(['Workspace Office', 'December 2026']);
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

    // the master's text styles and the theme's fonts are the presentation styles
    const pool = d.GetStyleSheetPool();
    const items = (n: string) => pool.GetResolvedItems(pool.Find(`${S.STR_LAYOUT_DEFAULT_NAME}${S.SD_LT_SEPARATOR}${n}`, SfxStyleFamily.Page));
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
    // a picture and a transition added to the spec's second slide
    const files = await readZip(spec());
    const s = new TextDecoder().decode(files.get('ppt/slides/slide2.xml'));
    const pic = '<p:pic><p:nvPicPr><p:cNvPr id="9" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill/><p:spPr/></p:pic>';
    files.set('ppt/slides/slide2.xml', new TextEncoder().encode(s.replace('</p:spTree>', `${pic}</p:spTree>`).replace('</p:sld>', '<p:transition><p:fade/></p:transition></p:sld>')));
    const { lost } = await ImportPPTX(await writeZip([...files].map(([name, data]) => ({ name, data }))));
    expect(lost).toEqual(expect.arrayContaining(['Pictures', 'Slide transitions']));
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
