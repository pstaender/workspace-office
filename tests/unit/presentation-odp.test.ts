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
