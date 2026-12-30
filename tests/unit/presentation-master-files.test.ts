import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { exportDateStyle, getDateStyleName, importDateStyle } from '../../src/lo/xmloff/source/draw/XMLNumberStyles.ts';
import { parseXml, childElements } from '../../src/lo/xmloff/source/core/xmlparse.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { CreateOrDuplicatePage } from '../../src/lo/sd/source/ui/view/viewshe3.ts';
import { SdMasterPagesAccess_insertNew } from '../../src/lo/sd/source/ui/unoidl/unomodel.ts';
import { AssignMasterPageToPageList } from '../../src/lo/sd/source/ui/sidebar/DocumentHelper.ts';
import { DefaultHeaderFooterSettings } from '../../src/lo/sd/source/core/sdpage.ts';
import { SfxStyleFamily } from '../../src/lo/sd/source/core/stlpool.ts';
import { CH_FEATURE, SvxDateFormat, SvxTimeFormat, type SvxFieldData } from '../../src/lo/editeng/source/items/flditem.ts';
import { GetField, InsertField } from '../../src/lo/editeng/source/editeng/ContentNode.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { FillStyle, SdrObject, SdrObjKind, SvxAdjust } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';

const slide = (sh: DrawDocShell, n: number) => sh.GetDoc().GetSdPage(n, PageKind.Standard)!;
const master = (sh: DrawDocShell, n: number) => sh.GetDoc().GetMasterSdPage(n, PageKind.Standard)!;
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const FIELDS: SvxFieldData[] = [{ eKind: 'page' }, { eKind: 'pages' }, { eKind: 'pagetitle' }, { eKind: 'date', eFormat: SvxDateFormat.B }, { eKind: 'time', eFormat: SvxTimeFormat.HH24_MM_SS }];

/** Two slides with a master each: the second with styles, a background, a logo and a text box of its own. */
function document(): DrawDocShell {
  const sh = new DrawDocShell();
  const d = sh.GetDoc();
  CreateOrDuplicatePage(d, d.GetSdPage(0, PageKind.Standard), false);
  const m = SdMasterPagesAccess_insertNew(d, 1, 'Blue & 2nd');
  m.CreateTitleAndLayout(true, true);
  m.SetName('Blue & 2nd');
  d.GetStyleSheetPool().Find('Blue & 2nd~LT~Titel', SfxStyleFamily.Page)!.PutItems({ EE_CHAR_COLOR: '#0000ff', EE_CHAR_FONTHEIGHT: 1270, EE_PARA_JUST: SvxAdjust.Left });
  d.GetStyleSheetPool().Find('Blue & 2nd~LT~Gliederung 1', SfxStyleFamily.Page)!.PutItems({ EE_CHAR_COLOR: '#00aa00' });
  m.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#ffeecc' });
  m.GetPresObj(PresObjKind.Title)!.SetLogicRect(new Rectangle(1000, 500, 20999, 2499));
  const pLogo = new SdrObject(SdrObjKind.Graphic, new Rectangle(25000, 200, 26999, 2199));
  pLogo.mpGraphic = { maData: PNG, maMimeType: 'image/png' };
  m.InsertObject(pLogo);
  const pText = new SdrObject(SdrObjKind.Text, new Rectangle(2000, 13000, 9999, 13999));
  let runs = InsertField([], 4, 4, FIELDS[0]!);
  FIELDS.slice(1).forEach((f, i) => { runs = InsertField(runs, 5 + i, 5 + i, f); });
  pText.SetOutlinerParaObject(new OutlinerParaObject([{ aText: `Page${CH_FEATURE.repeat(FIELDS.length)}`, nDepth: -1, maCharAttribs: runs }], OutlinerMode.TextObject));
  m.InsertObject(pText);
  AssignMasterPageToPageList(d, m, [d.GetSdPage(1, PageKind.Standard)!]);
  slide(sh, 0).setHeaderFooterSettings({ ...DefaultHeaderFooterSettings, maFooterText: 'Kept & shown', mbSlideNumberVisible: true, mbDateTimeIsFixed: false, meDateFormat: SvxDateFormat.D, meTimeFormat: SvxTimeFormat.HH24_MM });
  slide(sh, 1).setHeaderFooterSettings({ ...DefaultHeaderFooterSettings, mbFooterVisible: false, maDateTimeText: 'Some day' });
  return sh;
}

function checkMasters(sh: DrawDocShell): void {
  expect(sh.GetDoc().GetMasterSdPageCount(PageKind.Standard)).toBe(2);
  expect(sh.GetDoc().GetMasterSdPageCount(PageKind.Notes)).toBe(2);
  const [a, b] = [slide(sh, 0).TRG_GetMasterPage(), slide(sh, 1).TRG_GetMasterPage()];
  expect(a).not.toBe(b);
  // the second master's own objects, behind the slide in their order
  const aObjs = slide(sh, 1).GetVisibleMasterObjects().filter((o) => !b.IsPresObj(o));
  const pLogo = aObjs.find((o) => o.mpGraphic)!, pText = aObjs.find((o) => o.GetOutlinerParaObject())!;
  expect(aObjs).toHaveLength(2);
  expect(pLogo.mpGraphic!.maData).toEqual(PNG);
  expect(Math.abs(pLogo.GetLogicRect().Left() - 25000)).toBeLessThan(3);
  const p = pText.GetOutlinerParaObject()!.GetParagraphs()[0]!;
  expect(p.aText).toBe(`Page${CH_FEATURE.repeat(FIELDS.length)}`);
  expect(slide(sh, 0).GetVisibleMasterObjects().filter((o) => !a.IsPresObj(o))).toHaveLength(0);
  // its styles and background
  const pPool = sh.GetDoc().GetStyleSheetPool();
  const style = (pMaster: typeof a, s: string) => pPool.GetResolvedItems(pPool.Find(pMaster.GetLayoutName().replace(/~LT~.*/, `~LT~${s}`), SfxStyleFamily.Page));
  expect(style(b, 'Titel')).toMatchObject({ EE_CHAR_COLOR: '#0000ff', EE_CHAR_FONTHEIGHT: 1270, EE_PARA_JUST: SvxAdjust.Left });
  expect(style(b, 'Gliederung 1').EE_CHAR_COLOR).toBe('#00aa00');
  expect(style(a, 'Titel').EE_CHAR_COLOR ?? '#000000').toBe('#000000');
  expect(b.getSdrPageProperties().GetItemSet().XATTR_FILLCOLOR).toBe('#ffeecc');
  expect(a.getSdrPageProperties().GetItemSet().XATTR_FILLCOLOR ?? '#ffffff').toBe('#ffffff');
  expect(Math.abs(b.GetPresObj(PresObjKind.Title)!.GetLogicRect().Left() - 1000)).toBeLessThan(3);
  expect(slide(sh, 1).GetPresObj(PresObjKind.Title)!.GetStyleSheetName()).toBe(b.GetLayoutName().replace(/~LT~.*/, '~LT~Titel'));
  for (const m of [a, b]) for (const k of [PresObjKind.DateTime, PresObjKind.Footer, PresObjKind.SlideNumber]) expect(m.GetPresObj(k)).not.toBeNull();
  expect(b.GetPresObj(PresObjKind.SlideNumber)!.GetMergedItemSet().EE_PARA_JUST).toBe(SvxAdjust.Right);
}

describe('ODP master pages', () => {
  test('two masters with their styles, backgrounds, objects and fields are kept', async () => {
    const bytes = await ExportODP(document());
    const { doc: sh, lost } = await ImportODP(bytes);
    expect(lost).toEqual([]);
    checkMasters(sh);
    expect(slide(sh, 1).TRG_GetMasterPage().GetName()).toBe('Blue & 2nd');
    const p = [...master(sh, 1)].find((o) => o.GetOutlinerParaObject()?.GetParagraphs()[0]?.aText.startsWith('Page'))!.GetOutlinerParaObject()!.GetParagraphs()[0]!;
    expect(FIELDS.map((_, i) => GetField(p.maCharAttribs, p.aText, 4 + i))).toEqual(FIELDS);
    // the names are encoded, with their display names
    const styles = new TextDecoder().decode((await readZip(bytes)).get('styles.xml'));
    expect(styles).toContain('<style:master-page style:name="Blue_20__26__20_2nd" style:display-name="Blue &amp; 2nd"');
    expect(styles).toContain('style:name="Blue_20__26__20_2nd-title" style:display-name="Blue &amp; 2nd-title"');
  });

  test('header and footer declarations and what a slide shows of its master', async () => {
    const src = document();
    slide(src, 1).SetMasterObjectsVisible(false);
    slide(src, 1).SetMasterBackgroundVisible(false);
    const pNotes = src.GetDoc().GetSdPage(0, PageKind.Notes)!;
    pNotes.setHeaderFooterSettings({ ...DefaultHeaderFooterSettings, maHeaderText: 'Notes header', mbFooterVisible: false });
    const { doc: sh } = await ImportODP(await ExportODP(src));
    for (const n of [0, 1]) expect(slide(sh, n).getHeaderFooterSettings()).toEqual(slide(src, n).getHeaderFooterSettings());
    expect(sh.GetDoc().GetSdPage(0, PageKind.Notes)!.getHeaderFooterSettings()).toEqual(pNotes.getHeaderFooterSettings());
    expect([slide(sh, 0).IsMasterObjectsVisible(), slide(sh, 1).IsMasterObjectsVisible(), slide(sh, 1).IsMasterBackgroundVisible()]).toEqual([true, false, false]);
  });

  test('placeholders removed from a master stay removed', async () => {
    const src = document();
    const m = master(src, 0);
    m.RemoveObject(m.GetOrdNum(m.GetPresObj(PresObjKind.Footer)!));
    const { doc: sh } = await ImportODP(await ExportODP(src));
    expect(master(sh, 0).GetPresObj(PresObjKind.Footer)).toBeNull();
    expect(master(sh, 0).GetPresObj(PresObjKind.DateTime)).not.toBeNull();
  });

  test('every date and time format is read back from its data style', () => {
    for (let nDate = 0; nDate <= 9; nDate++) for (let nTime = 0; nTime <= 8; nTime++) {
      if (nDate === 1 || nTime === 1 || (!nDate && !nTime)) continue;
      const n = nDate | (nTime << 4);
      // (T1 within a date-time and T6 have the same elements)
      if (nDate && nTime === 2) continue;
      const e = childElements(parseXml(`<x>${exportDateStyle(n)}</x>`)).at(-1)!;
      const style = e.name.startsWith('number:') ? e : childElements(e)[0]!;
      expect([getDateStyleName(n), importDateStyle(style)]).toEqual([getDateStyleName(n), n]);
    }
  });

  const DATA = 'upstream/core/sd/qa/unit/data/odp/';
  test.skipIf(!existsSync(DATA))('LibreOffice\'s documents with several masters', async () => {
    const { doc: sh, lost } = await ImportODP(new Uint8Array(readFileSync(`${DATA}tdf116266.odp`)));
    expect(lost).not.toContain('Master slides');
    expect(sh.GetDoc().GetMasterSdPageCount(PageKind.Standard)).toBeGreaterThan(1);
    expect(slide(sh, 1).TRG_GetMasterPage().GetName()).toBe('file:///tmp/Alizarin.otp');
    expect(slide(sh, 0).getHeaderFooterSettings()).toMatchObject({ maFooterText: 'フッターテスト', mbFooterVisible: false, mbDateTimeIsFixed: false, meDateFormat: SvxDateFormat.E });
    expect(slide(sh, 1).GetVisibleMasterObjects().filter((o) => o.mpShape)).toHaveLength(4);
  });
});

describe('PPTX slide masters', () => {
  test('two masters with their layouts, styles, backgrounds, objects and fields are kept', async () => {
    const bytes = await ExportPPTX(document());
    const files = await readZip(bytes);
    const part = (n: string) => new TextDecoder().decode(files.get(n));
    expect(part('ppt/presentation.xml').match(/<p:sldMasterId /g)).toHaveLength(2);
    expect(part('ppt/slides/_rels/slide2.xml.rels')).toContain('slideLayout2.xml');
    expect(part('ppt/slideLayouts/_rels/slideLayout2.xml.rels')).toContain('slideMaster2.xml');
    expect(part('ppt/slideMasters/slideMaster2.xml')).toMatch(/<p:ph type="dt" idx="\d+"\/>.*&lt;date\/time&gt;/);
    expect(part('ppt/slideMasters/slideMaster2.xml')).toMatch(/type="slidecount"/);
    const { doc: sh, lost } = await ImportPPTX(bytes);
    expect(lost).toEqual([]);
    checkMasters(sh);
    expect(slide(sh, 1).TRG_GetMasterPage().GetName()).toBe('Blue & 2nd');
    // the footers are shown through the master's placeholders
    expect(slide(sh, 0).getHeaderFooterSettings()).toMatchObject({ maFooterText: 'Kept & shown', mbFooterVisible: true, mbSlideNumberVisible: true, mbDateTimeVisible: true, mbDateTimeIsFixed: false });
    expect(slide(sh, 1).getHeaderFooterSettings()).toMatchObject({ mbFooterVisible: false, mbSlideNumberVisible: false, mbDateTimeVisible: true, mbDateTimeIsFixed: true, maDateTimeText: 'Some day' });
    expect(slide(sh, 0).GetObjCount()).toBe(slide(document(), 0).GetObjCount());
    // and written the same again
    const { doc: again } = await ImportPPTX(await ExportPPTX(sh));
    checkMasters(again);
  });

  test('a slide without its master\'s objects', async () => {
    const src = document();
    slide(src, 1).SetMasterObjectsVisible(false);
    const { doc: sh } = await ImportPPTX(await ExportPPTX(src));
    expect([0, 1].map((n) => slide(sh, n).IsMasterObjectsVisible())).toEqual([true, false]);
    expect(slide(sh, 1).GetVisibleMasterObjects()).toEqual([]);
  });

  const DATA = 'upstream/core/sd/qa/unit/data/pptx/';
  const load = async (sName: string) => ImportPPTX(new Uint8Array(readFileSync(DATA + sName)));
  test.skipIf(!existsSync(DATA))('LibreOffice\'s documents: footers as settings, layouts as masters', async () => {
    const { doc: sh, lost } = await load('multiplelayoutfooter.pptx');
    expect(lost).toEqual([]);
    expect(sh.GetDoc().GetMasterSdPageCount(PageKind.Standard)).toBe(2);
    expect(slide(sh, 0).TRG_GetMasterPage().GetName()).toBe('Agenda Light - Flow');
    expect(slide(sh, 0).getHeaderFooterSettings()).toMatchObject({ mbFooterVisible: true, maFooterText: 'Prislista' });
  });

  test.skipIf(!existsSync(DATA))('colour maps, and a layout\'s other body placeholders', async () => {
    // the master's bg1 is the theme's dk1
    const { doc: sh } = await load('onemaster-twolayouts.pptx');
    expect(slide(sh, 0).GetBackgroundFill()?.XATTR_FILLCOLOR).toBeDefined();
    expect(slide(sh, 0).GetBackgroundFill()!.XATTR_FILLCOLOR).not.toBe('#ffffff');
    // body placeholders of 10, 60 and 18 pt
    const { doc: b } = await load('master-slides.pptx');
    const sizes = [...slide(b, 0)].map((o) => o.GetOutlinerParaObject()?.GetParagraphs()[0]!.maCharAttribs?.[0]?.aItems.EE_CHAR_FONTHEIGHT);
    expect(sizes).toContain(2117);
    expect(sizes).toContain(635);
  });

  test.skipIf(!existsSync(DATA))('a slide number field in a text box', async () => {
    const { doc: sh } = await load('slidenum_field.pptx');
    const o = slide(sh, 0).GetObj(0)!;
    // its size, alignment and colour are its own list style's
    expect(o.GetMergedItemSet().EE_PARA_JUST).toBe(SvxAdjust.Right);
    expect(o.GetOutlinerParaObject()!.GetParagraphs()[0]!.maCharAttribs![0]!.aItems).toMatchObject({ EE_FEATURE_FIELD: { eKind: 'page' }, EE_CHAR_FONTHEIGHT: 423 });
  });
});
