import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { ExportODP, ImportODP, PresentationPageLayoutType } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { CreateOrDuplicatePage } from '../../src/lo/sd/source/ui/view/viewshe3.ts';
import { AssignLayout } from '../../src/lo/sd/source/ui/view/ViewShellImplementation.ts';
import { SdrEndTextEdit } from '../../src/lo/sd/source/ui/view/sdview.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';

const text = (sh: DrawDocShell, i: number, k: PresObjKind, n = 1) => sh.GetDoc().GetSdPage(i, PageKind.Standard)!.GetPresObj(k, n)?.GetOutlinerParaObject()?.GetParagraphs();

describe('ODP', () => {
  test('LibreOffice\'s presentation: slides, names, layouts, hidden slides, outline depth', async () => {
    const { doc: sh, lost } = await ImportODP(new Uint8Array(readFileSync('specs/presentation/basic.odp')));
    expect(lost).toEqual([]);
    const d = sh.GetDoc();
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(3);
    expect(d.GetSdPageCount(PageKind.Notes)).toBe(3);
    const s = (i: number) => d.GetSdPage(i, PageKind.Standard)!;
    expect([0, 1, 2].map((i) => s(i).GetName())).toEqual(['Slide 1', 'Slide 2', 'Comparison']);
    expect([0, 1, 2].map((i) => s(i).GetAutoLayout())).toEqual([AutoLayout.AUTOLAYOUT_TITLE, AutoLayout.AUTOLAYOUT_TITLE_CONTENT, AutoLayout.AUTOLAYOUT_TITLE_2CONTENT]);
    expect(s(2).IsExcluded()).toBe(true);
    expect(text(sh, 0, PresObjKind.Title)).toEqual([{ aText: 'Workspace Office', nDepth: -1 }]);
    expect(text(sh, 0, PresObjKind.Text)!.map((p) => p.aText)).toEqual(['A presentation', 'made in LibreOffice']);
    expect(text(sh, 1, PresObjKind.Outline)).toEqual([{ aText: 'First point', nDepth: 0, bBulletState: false }, { aText: 'Detail', nDepth: 1 }, { aText: 'Second point', nDepth: 0, bBulletState: false }]);
    expect(text(sh, 2, PresObjKind.Outline, 2)).toEqual([{ aText: 'Right', nDepth: 0, bBulletState: false }]);
    const r = s(2).GetPresObj(PresObjKind.Outline, 2)!.GetLogicRect();
    expect([r.Left(), r.Top()]).toEqual([14313, 3685]);
    expect(d.GetSdPage(0, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)!.IsEmptyPresObj()).toBe(true);
    expect(d.GetSdPage(0, PageKind.Notes)!.GetPresObj(PresObjKind.Page)).not.toBeNull();
    expect(sh.m_xDocProps.getTitle()).toBe('Reference');
    expect(sh.IsModified()).toBe(false);
    expect(sh.GetUndoManager().GetUndoActionCount()).toBe(0);
  });

  test('a presentation written and read again', async () => {
    const sh = new DrawDocShell();
    const d = sh.GetDoc();
    const p0 = d.GetSdPage(0, PageKind.Standard)!;
    SdrEndTextEdit(d, p0, p0.GetPresObj(PresObjKind.Title)!, OutlinerParaObject.FromText('Hello  world', OutlinerMode.TitleObject));
    CreateOrDuplicatePage(d, p0, false);
    const p1 = d.GetSdPage(1, PageKind.Standard)!;
    SdrEndTextEdit(d, p1, p1.GetPresObj(PresObjKind.Outline)!, OutlinerParaObject.FromText('\tOne\n\t\tTwo\n\t\t\tThree <&>', OutlinerMode.OutlineObject));
    CreateOrDuplicatePage(d, p1, false, AutoLayout.AUTOLAYOUT_TITLE_4CONTENT);
    AssignLayout(d, d.GetSdPage(2, PageKind.Standard), AutoLayout.AUTOLAYOUT_TITLE_2CONTENT_CONTENT);
    d.GetSdPage(2, PageKind.Standard)!.SetName('Last');
    const notes = d.GetSdPage(1, PageKind.Notes)!;
    SdrEndTextEdit(d, notes, notes.GetPresObj(PresObjKind.Notes)!, OutlinerParaObject.FromText('Say this', OutlinerMode.TextObject));
    const bytes = await ExportODP(sh);
    const files = await readZip(bytes);
    expect(new TextDecoder().decode(files.get('mimetype')!)).toBe('application/vnd.oasis.opendocument.presentation');

    const { doc: back, lost } = await ImportODP(bytes);
    expect(lost).toEqual([]);
    const b = back.GetDoc();
    expect(b.GetSdPageCount(PageKind.Standard)).toBe(3);
    expect(text(back, 0, PresObjKind.Title)![0]!.aText).toBe('Hello  world');
    expect(text(back, 1, PresObjKind.Outline)).toEqual([{ aText: 'One', nDepth: 0 }, { aText: 'Two', nDepth: 1 }, { aText: 'Three <&>', nDepth: 2 }]);
    expect(b.GetSdPage(2, PageKind.Standard)!.GetAutoLayout()).toBe(AutoLayout.AUTOLAYOUT_TITLE_2CONTENT_CONTENT);
    expect(b.GetSdPage(2, PageKind.Standard)!.GetName()).toBe('Last');
    expect(b.GetSdPage(1, PageKind.Standard)!.GetName()).toBe('Slide 2');
    expect(b.GetSdPage(1, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)!.GetOutlinerParaObject()!.GetText()).toBe('Say this');
    // positions survive
    const rect = (sh2: DrawDocShell) => [...sh2.GetDoc().GetSdPage(2, PageKind.Standard)!].map((o) => { const r = o.GetLogicRect(); return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight()]; });
    expect(rect(back)).toEqual(rect(sh));
  });

  test('every AutoLayout is read back as the one written (ImpWriteAutoLayoutInfos and the type inference agree)', async () => {
    for (const eLayout of [0, 1, 3, 12, 14, 15, 16, 18, 19, 20, 32, 34] as AutoLayout[]) {
      const sh = new DrawDocShell();
      AssignLayout(sh.GetDoc(), sh.GetDoc().GetSdPage(0, PageKind.Standard), eLayout);
      const { doc } = await ImportODP(await ExportODP(sh));
      expect([eLayout, doc.GetDoc().GetSdPage(0, PageKind.Standard)!.GetAutoLayout()]).toEqual([eLayout, eLayout]);
    }
    expect(PresentationPageLayoutType([{ name: 'title', x: 0 }, { name: 'object', x: 0 }, { name: 'outline', x: 0 }])).toBe(AutoLayout.AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT);
  });
});

describe('ODP drawing objects', () => {
  // a 1×1 PNG
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
  test('pictures, shapes, lines and text boxes written and read again', async () => {
    const sh = new DrawDocShell();
    const d = sh.GetDoc();
    const p = d.GetSdPage(0, PageKind.Standard)!;
    const g = new SdrObject(SdrObjKind.Graphic, new Rectangle(1000, 1000, 4999, 2999));
    g.mpGraphic = { maData: PNG, maMimeType: 'image/png' };
    g.SetName('Logo');
    p.InsertObject(g);
    const s = new SdrObject(SdrObjKind.CustomShape, new Rectangle(6000, 1000, 8999, 3999));
    s.mpShape = { m_sType: 'ellipse', m_aFill: '#ff0000', m_aLine: { color: '#0000ff', width: 30 } };
    s.SetMergedItemSet({ EE_PARA_JUST: SvxAdjust.Center, SDRATTR_TEXT_VERTADJUST: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER });
    s.SetOutlinerParaObject(OutlinerParaObject.FromText('In the shape', OutlinerMode.TextObject));
    p.InsertObject(s);
    const l = new SdrObject(SdrObjKind.Line, new Rectangle(1000, 5000, 5999, 6999));
    l.mpShape = { m_sType: 'line', m_aFill: null, m_aLine: { color: '#00ff00', width: 0 }, m_bFlipV: true };
    p.InsertObject(l);
    const tb = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 8000, 9999, 8999));
    tb.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: true, EE_PARA_JUST: SvxAdjust.Right });
    tb.SetOutlinerParaObject(OutlinerParaObject.FromText('First\nSecond', OutlinerMode.TextObject));
    p.InsertObject(tb);
    const nPres = p.GetObjCount() - 4;

    const bytes = await ExportODP(sh);
    const files = await readZip(bytes);
    expect(files.get('Pictures/0001.png')).toEqual(PNG);
    const { doc: back, lost } = await ImportODP(bytes);
    expect(lost).toEqual([]);
    const b = back.GetDoc().GetSdPage(0, PageKind.Standard)!;
    expect(b.GetObjCount()).toBe(nPres + 4);
    const [bg, bs, bl, bt] = [...b].slice(nPres);
    expect(bg!.mpGraphic?.maData).toEqual(PNG);
    expect(bg!.GetName()).toBe('Logo');
    expect([bg!.GetSnapRect().Left(), bg!.GetSnapRect().GetWidth()]).toEqual([1000, 4000]);
    expect(bs!.mpShape?.m_sType).toBe('ellipse');
    expect(bs!.mpShape?.m_aFill).toBe('#ff0000');
    expect(bs!.mpShape?.m_aLine?.color).toBe('#0000ff');
    expect(bs!.GetOutlinerParaObject()?.GetParagraphs().map((x) => x.aText)).toEqual(['In the shape']);
    expect(bs!.GetMergedItemSet().EE_PARA_JUST).toBe(SvxAdjust.Center);
    expect(bl!.GetObjIdentifier()).toBe(SdrObjKind.Line);
    expect(!!bl!.mpShape?.m_bFlipV).toBe(true);
    expect(bt!.GetObjIdentifier()).toBe(SdrObjKind.Text);
    expect(bt!.mpShape).toBeFalsy();
    expect(bt!.GetOutlinerParaObject()?.GetParagraphs().map((x) => x.aText)).toEqual(['First', 'Second']);
    expect(bt!.GetMergedItemSet().EE_PARA_JUST).toBe(SvxAdjust.Right);
    expect(bt!.GetMergedItemSet().SDRATTR_TEXT_AUTOGROWHEIGHT).toBe(true);
  });
});
