import { describe, expect, test } from 'vitest';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { CreateOrDuplicatePage } from '../../src/lo/sd/source/ui/view/viewshe3.ts';
import { SdMasterPagesAccess_insertNew, SdMasterPagesAccess_remove } from '../../src/lo/sd/source/ui/unoidl/unomodel.ts';
import { AddNewMasterPageFromExisting, GenerateNewLayoutName, RemoveUnnecessaryMasterPages, SetMasterPage } from '../../src/lo/sd/source/core/drawdoc3.ts';
import { AssignMasterPageToPageList } from '../../src/lo/sd/source/ui/sidebar/DocumentHelper.ts';
import { RenameMasterPage } from '../../src/lo/sd/source/ui/view/drviewsb.ts';
import { SetMasterAttributes } from '../../src/lo/sd/source/ui/view/drawview.ts';
import { ApplyHeaderFooter, IsNotOnTitle } from '../../src/lo/sd/source/ui/dlg/headerfooterdlg.ts';
import { ApplyMasterElements, GetMasterElements } from '../../src/lo/sd/source/ui/dlg/masterlayoutdlg.ts';
import { CalcFieldValue } from '../../src/lo/sd/source/ui/app/sdmod2.ts';
import { CH_FEATURE, SvxDateFormat, SvxDateTimeField_GetFormatted, SvxTimeFormat } from '../../src/lo/editeng/source/items/flditem.ts';
import { GetField } from '../../src/lo/editeng/source/editeng/ContentNode.ts';
import { DefaultHeaderFooterSettings } from '../../src/lo/sd/source/core/sdpage.ts';
import { SfxStyleFamily } from '../../src/lo/sd/source/core/stlpool.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { SlideTextEdit } from '../../src/presentation/textedit.ts';

function twoMasters() {
  const sh = new DrawDocShell();
  const d = sh.GetDoc();
  CreateOrDuplicatePage(d, d.GetSdPage(0, PageKind.Standard), false);
  const m = SdMasterPagesAccess_insertNew(d, 1);
  m.CreateTitleAndLayout(true, true);
  return { sh, d, m };
}
const slide = (d: ReturnType<DrawDocShell['GetDoc']>, n: number) => d.GetSdPage(n, PageKind.Standard)!;
const master = (d: ReturnType<DrawDocShell['GetDoc']>, n: number) => d.GetMasterSdPage(n, PageKind.Standard)!;

describe('master pages', () => {
  test('a new master page has its notes master, styles and placeholders, and is undone with them', () => {
    const { sh, d, m } = twoMasters();
    expect(d.GetMasterSdPageCount(PageKind.Standard)).toBe(2);
    expect(d.GetMasterSdPageCount(PageKind.Notes)).toBe(2);
    expect(m.GetName()).toBe('Default 1');
    expect(m.GetPresObj(PresObjKind.Title)!.GetStyleSheetName()).toBe('Default 1~LT~Titel');
    expect(d.GetStyleSheetPool().Find('Default 1~LT~Gliederung 9', SfxStyleFamily.Page)).not.toBeNull();
    while (d.GetMasterSdPageCount(PageKind.Standard) > 1) sh.GetUndoManager().Undo();
    expect(d.GetMasterSdPageCount(PageKind.Notes)).toBe(1);
    expect(d.GetStyleSheetPool().GetLayoutStyles('Default 1')).toHaveLength(0);
  });

  test('assigning a master changes the slide, its notes page and the styles of its text; undo brings the old one back', () => {
    const { sh, d, m } = twoMasters();
    AssignMasterPageToPageList(d, m, [slide(d, 1)]);
    expect(slide(d, 1).TRG_GetMasterPage()).toBe(m);
    expect(slide(d, 1).GetPresObj(PresObjKind.Title)!.GetStyleSheetName()).toBe('Default 1~LT~Titel');
    expect(d.GetSdPage(1, PageKind.Notes)!.TRG_GetMasterPage().GetName()).toBe('Default 1 (Notes)');
    expect(slide(d, 0).TRG_GetMasterPage()).toBe(master(d, 0));
    // the first master is still used, and a precious one stays unused
    expect(d.GetMasterPageUserCount(master(d, 0))).toBe(1);
    // a used master cannot be removed
    expect(SdMasterPagesAccess_remove(d, m)).toBe(false);
    sh.GetUndoManager().Undo();
    expect(slide(d, 1).TRG_GetMasterPage().GetName()).toBe('Default');
    expect(SdMasterPagesAccess_remove(d, master(d, 1))).toBe(true);
    expect(d.GetMasterPageCount()).toBe(3);
  });

  test('unused masters go when they are not precious; SetMasterPage without a source makes an empty master', () => {
    const { d, m } = twoMasters();
    RemoveUnnecessaryMasterPages(d);
    expect(d.GetMasterSdPageCount(PageKind.Standard)).toBe(2);
    m.SetPrecious(false);
    RemoveUnnecessaryMasterPages(d);
    expect(d.GetMasterSdPageCount(PageKind.Standard)).toBe(1);
    SetMasterPage(d, 1, '', null, false, false);
    expect(slide(d, 1).TRG_GetMasterPage().GetName()).toBe('Default1');
    expect(slide(d, 1).TRG_GetMasterPage()).not.toBe(slide(d, 0).TRG_GetMasterPage());
  });

  test('renaming a master renames its styles and the layout of its slides', () => {
    const { sh, d } = twoMasters();
    expect(RenameMasterPage(d, 0, 'Default 1')).toBe(false);
    expect(RenameMasterPage(d, 0, 'Corporate')).toBe(true);
    expect(master(d, 0).GetName()).toBe('Corporate');
    expect(slide(d, 0).GetLayoutName()).toBe('Corporate~LT~Gliederung');
    expect(slide(d, 0).GetPresObj(PresObjKind.Title)!.GetStyleSheetName()).toBe('Corporate~LT~Titel');
    const pool = d.GetStyleSheetPool();
    expect(pool.Find('Corporate~LT~Gliederung 2', SfxStyleFamily.Page)!.GetParent()).toBe('Corporate~LT~Gliederung 1');
    expect(pool.GetLayoutStyles('Default')).toHaveLength(0);
    sh.GetUndoManager().Undo();
    expect(slide(d, 0).GetPresObj(PresObjKind.Title)!.GetStyleSheetName()).toBe('Default~LT~Titel');
  });

  test('a copied master has its own styles', () => {
    const { d, m } = twoMasters();
    expect(GenerateNewLayoutName('Default')).toBe('1_Default');
    expect(GenerateNewLayoutName('1_Default')).toBe('2_Default');
    const c = AddNewMasterPageFromExisting(d, m, 'Default');
    expect(c.GetName()).toBe('1_Default');
    expect(c.GetPresObj(PresObjKind.Title)!.GetStyleSheetName()).toBe('1_Default~LT~Titel');
    expect(d.GetMasterSdPageCount(PageKind.Notes)).toBe(3);
  });

  test('formatting a placeholder of the master changes the styles, by outline level', () => {
    const { sh, d } = twoMasters();
    const p = master(d, 0), pool = d.GetStyleSheetPool();
    const get = (n: string, k: 'EE_CHAR_COLOR' | 'EE_CHAR_WEIGHT') => pool.GetItem(pool.Find(n, SfxStyleFamily.Page), k);
    SetMasterAttributes(d, p, p.GetPresObj(PresObjKind.Title)!, null, () => ({ EE_CHAR_COLOR: '#ff0000' }));
    expect(get('Default~LT~Titel', 'EE_CHAR_COLOR')).toBe('#ff0000');
    expect(get('Default 1~LT~Titel', 'EE_CHAR_COLOR')).not.toBe('#ff0000');
    const o = p.GetPresObj(PresObjKind.Outline)!;
    SetMasterAttributes(d, p, o, [1], () => ({ EE_CHAR_WEIGHT: true }));
    expect([1, 2, 3].map((n) => !!get(`Default~LT~Gliederung ${n}`, 'EE_CHAR_WEIGHT'))).toEqual([false, true, true]);
    SetMasterAttributes(d, p, o, null, () => ({ EE_CHAR_WEIGHT: false }));
    expect(get('Default~LT~Gliederung 2', 'EE_CHAR_WEIGHT')).toBe(false);
    for (let i = 0; i < 3; i++) sh.GetUndoManager().Undo();
    expect(d.GetStyleSheetPool().GetItem(d.GetStyleSheetPool().Find('Default~LT~Titel', SfxStyleFamily.Page), 'EE_CHAR_COLOR')).not.toBe('#ff0000');
  });
});

describe('header and footer', () => {
  test('what a slide shows of its master', () => {
    const { sh, d } = twoMasters();
    const p = master(d, 0), s = slide(d, 1);
    const logo = new SdrObject(SdrObjKind.CustomShape, new Rectangle(100, 100, 1099, 1099));
    p.InsertObject(logo);
    const kinds = () => s.GetVisibleMasterObjects().map((o) => s.TRG_GetMasterPage().GetPresObjKind(o));
    // a new slide shows the date and the footer (empty), but no slide number; never the title or the outline
    expect(kinds()).toEqual(expect.arrayContaining([PresObjKind.NONE, PresObjKind.DateTime, PresObjKind.Footer]));
    expect(kinds()).toHaveLength(3);
    ApplyHeaderFooter(d, s, { ...DefaultHeaderFooterSettings, mbDateTimeVisible: false, maFooterText: 'Confidential', mbSlideNumberVisible: true }, true);
    expect(kinds()).not.toContain(PresObjKind.DateTime);
    expect(kinds()).toContain(PresObjKind.SlideNumber);
    expect(IsNotOnTitle(d)).toBe(true);
    expect(slide(d, 0).GetVisibleMasterObjects()).toEqual([logo]);
    s.SetMasterObjectsVisible(false);
    expect(kinds()).toEqual([]);
    sh.GetUndoManager().Undo();
    expect(slide(d, 1).getHeaderFooterSettings()).toEqual(DefaultHeaderFooterSettings);
  });

  test('the fields of the placeholders', () => {
    const { d } = twoMasters();
    const s = slide(d, 1), p = master(d, 0);
    const field = (k: PresObjKind) => { const q = p.GetPresObj(k)!.GetOutlinerParaObject()!.GetParagraph(0)!; expect(q.aText).toBe(CH_FEATURE); return GetField(q.maCharAttribs, q.aText, 0)!; };
    const now = new Date(2024, 1, 13, 15, 5, 9);
    expect(CalcFieldValue(d, field(PresObjKind.SlideNumber), s)).toBe('2');
    expect(CalcFieldValue(d, field(PresObjKind.SlideNumber), p)).toBe('<number>');
    expect(CalcFieldValue(d, field(PresObjKind.Footer), p)).toBe('<footer>');
    expect(CalcFieldValue(d, field(PresObjKind.Footer), s)).toBe(' ');
    s.setHeaderFooterSettings({ ...DefaultHeaderFooterSettings, maFooterText: 'Foot', maDateTimeText: 'Today' });
    expect(CalcFieldValue(d, field(PresObjKind.Footer), s)).toBe('Foot');
    expect(CalcFieldValue(d, field(PresObjKind.DateTime), s)).toBe('Today');
    s.setHeaderFooterSettings({ ...DefaultHeaderFooterSettings, mbDateTimeIsFixed: false, meDateFormat: SvxDateFormat.B, meTimeFormat: SvxTimeFormat.HH24_MM });
    expect(CalcFieldValue(d, field(PresObjKind.DateTime), s, now)).toBe('02/13/2024 15:05');
    expect(CalcFieldValue(d, { eKind: 'pages' }, s)).toBe('2');
    expect(CalcFieldValue(d, { eKind: 'pagetitle' }, s)).toBe('Slide 2');
  });

  test('date and time formats by language', () => {
    const n = Date.UTC(2024, 1, 13, 15, 5, 9);
    const f = (e: SvxDateFormat, l: string) => SvxDateTimeField_GetFormatted(n, e, SvxTimeFormat.AppDefault, l);
    expect([f(SvxDateFormat.A, 'en-US'), f(SvxDateFormat.D, 'en-US'), f(SvxDateFormat.F, 'en-US')]).toEqual(['02/13/24', 'February 13, 2024', 'Tuesday, February 13, 2024']);
    expect([f(SvxDateFormat.B, 'de'), f(SvxDateFormat.D, 'de')]).toEqual(['13.02.2024', '13. Februar 2024']);
    expect(f(SvxDateFormat.D, 'es')).toBe('13 de febrero de 2024');
    expect(SvxDateTimeField_GetFormatted(n, SvxDateFormat.AppDefault, SvxTimeFormat.HH12_MM, 'en-US')).toBe('03:05 PM');
  });

  test('Master Elements removes and adds placeholders', () => {
    const { sh, d } = twoMasters();
    ApplyMasterElements(d, master(d, 0), { bFooter: false, bDate: true, bPageNumber: true });
    expect(GetMasterElements(master(d, 0))).toMatchObject({ bFooter: false, bDate: true, bPageNumber: true });
    ApplyMasterElements(d, master(d, 0), { bFooter: true, bDate: true, bPageNumber: true });
    expect(master(d, 0).GetPresObj(PresObjKind.Footer)!.GetOutlinerParaObject()!.GetText()).toBe(CH_FEATURE);
    sh.GetUndoManager().Undo();
    expect(GetMasterElements(master(d, 0)).bFooter).toBe(false);
  });

  test('typing next to a field does not become part of it, and it is copied as its value', () => {
    const e = new SlideTextEdit([], false);
    e.fnField = () => '7';
    e.insertText('Page ');
    e.insertField({ eKind: 'page' });
    e.insertText(' of');
    const p = e.paras[0]!;
    expect(p.aText).toBe(`Page ${CH_FEATURE} of`);
    expect(p.maCharAttribs).toHaveLength(1);
    e.selectAll();
    expect(e.selectedText()).toBe('Page 7 of');
    e.setCharItems({ EE_CHAR_WEIGHT: true });
    expect(GetField(e.paras[0]!.maCharAttribs, e.paras[0]!.aText, 5)).toEqual({ eKind: 'page' });
    e.bReadOnly = true;
    e.insertText('x'); e.deleteBackward();
    expect(e.paras[0]!.aText).toBe(p.aText);
  });
});
