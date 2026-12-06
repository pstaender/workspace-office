import { describe, expect, test } from 'vitest';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { CreateOrDuplicatePage } from '../../src/lo/sd/source/ui/view/viewshe3.ts';
import { AssignLayout } from '../../src/lo/sd/source/ui/view/ViewShellImplementation.ts';
import { DeleteActualPage } from '../../src/lo/sd/source/ui/view/drviews4.ts';
import { RenameSlide } from '../../src/lo/sd/source/ui/view/drviewsb.ts';
import { ChangeSlideExclusionState } from '../../src/lo/sd/source/ui/slidesorter/controller/SlsSlotManager.ts';
import { SdrEndTextEdit } from '../../src/lo/sd/source/ui/view/sdview.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import type { SdDrawDocument } from '../../src/lo/sd/source/core/drawdoc.ts';

const slides = (d: SdDrawDocument) => Array.from({ length: d.GetSdPageCount(PageKind.Standard) }, (_, i) => d.GetSdPage(i, PageKind.Standard)!);
const select = (d: SdDrawDocument, n: number) => { d.UnselectAllPages(); d.SetSelected(d.GetSdPage(n, PageKind.Standard)!, true); };
const rect = (o: { GetLogicRect(): { Left(): number; Top(): number; GetWidth(): number; GetHeight(): number } }) => { const r = o.GetLogicRect(); return [r.Left(), r.Top(), r.GetWidth(), r.GetHeight()]; };

describe('SdDrawDocument', () => {
  test('a new presentation: handout, a title slide and its notes page, as LibreOffice makes it', () => {
    const d = new DrawDocShell().GetDoc();
    expect(d.GetPageCount()).toBe(3);
    expect(d.GetMasterPageCount()).toBe(3);
    const p = d.GetSdPage(0, PageKind.Standard)!;
    expect(p.GetName()).toBe('Slide 1');
    expect(d.GetSdPage(0, PageKind.Notes)!.GetName()).toBe('Slide 1 (Notes)');
    expect([p.GetWidth(), p.GetHeight()]).toEqual([28000, 15750]);
    expect(p.GetAutoLayout()).toBe(AutoLayout.AUTOLAYOUT_TITLE);
    const title = p.GetPresObj(PresObjKind.Title)!;
    const subtitle = p.GetPresObj(PresObjKind.Text)!;
    // the positions LibreOffice gives a new 16:9 presentation's title slide
    expect(rect(title)).toEqual([1400, 628, 25200, 2630]);
    expect(rect(subtitle)).toEqual([1400, 3685, 25200, 9135]);
    expect(title.IsEmptyPresObj()).toBe(true);
    expect(title.GetOutlinerParaObject()!.GetText()).toBe('Click to add Title');
    expect(title.GetStyleSheetName()).toBe('Default~LT~Titel');
    expect(subtitle.GetStyleSheetName()).toBe('Default~LT~Untertitel');
    const master = p.TRG_GetMasterPage();
    expect(master.GetName()).toBe('Default');
    expect(master.GetPresObj(PresObjKind.Outline)!.GetOutlinerParaObject()!.Count()).toBe(7);
    expect(master.GetPresObj(PresObjKind.SlideNumber)).not.toBeNull();
  });

  test('new, duplicated, moved, renamed, hidden and deleted slides, each undone', () => {
    const sh = new DrawDocShell();
    const d = sh.GetDoc();
    const um = sh.GetUndoManager();
    expect(CreateOrDuplicatePage(d, d.GetSdPage(0, PageKind.Standard), false)).toBe(1);
    const s2 = d.GetSdPage(1, PageKind.Standard)!;
    // the slide after a title slide gets Title, Content
    expect(s2.GetAutoLayout()).toBe(AutoLayout.AUTOLAYOUT_TITLE_CONTENT);
    expect(s2.GetPresObj(PresObjKind.Outline)!.GetOutlinerParaObject()!.GetText()).toBe('Click to add Text');
    expect(d.GetPage(4)!.GetPageKind()).toBe(PageKind.Notes);
    expect(sh.IsModified()).toBe(true);

    SdrEndTextEdit(d, s2, s2.GetPresObj(PresObjKind.Title)!, OutlinerParaObject.FromText('Agenda', OutlinerMode.TitleObject));
    expect(CreateOrDuplicatePage(d, s2, true)).toBe(2);
    expect(slides(d).map((p) => p.GetPresObj(PresObjKind.Title)!.GetOutlinerParaObject()!.GetText())).toEqual(['Click to add Title', 'Agenda', 'Agenda']);
    expect(slides(d)[2]!.GetPresObj(PresObjKind.Title)!.IsEmptyPresObj()).toBe(false);

    select(d, 0);
    d.MoveSelectedPages(2);
    expect(slides(d).map((p) => p.GetAutoLayout())).toEqual([AutoLayout.AUTOLAYOUT_TITLE_CONTENT, AutoLayout.AUTOLAYOUT_TITLE_CONTENT, AutoLayout.AUTOLAYOUT_TITLE]);
    expect(d.GetPage(6)!.GetPageKind()).toBe(PageKind.Notes);
    um.Undo();
    expect(slides(d)[0]!.GetAutoLayout()).toBe(AutoLayout.AUTOLAYOUT_TITLE);

    expect(RenameSlide(d, 1, 'Intro')).toBe(true);
    expect(RenameSlide(d, 2, 'Intro')).toBe(false);
    expect(d.GetSdPage(1, PageKind.Notes)!.GetName()).toBe('Intro (Notes)');

    select(d, 2);
    ChangeSlideExclusionState(d, true);
    expect(d.GetActiveSdPageCount()).toBe(2);
    DeleteActualPage(d);
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(2);
    expect(d.GetPageCount()).toBe(5);
    um.Undo();
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(3);
    expect(d.GetSdPage(2, PageKind.Standard)!.IsExcluded()).toBe(true);
    um.Undo();
    expect(d.GetActiveSdPageCount()).toBe(3);
    um.Undo();
    expect(d.GetSdPage(1, PageKind.Standard)!.GetName()).toBe('Slide 2');
    um.Redo();
    expect(d.GetSdPage(1, PageKind.Standard)!.GetName()).toBe('Intro');
    // undo restores pages that still point at the restored master pages
    for (const p of slides(d)) expect(d.GetMasterPageNum(p.TRG_GetMasterPage())).toBe(1);
  });

  test('changing the layout keeps the text: subtitle to outline and back, two contents', () => {
    const d = new DrawDocShell().GetDoc();
    const p = () => d.GetSdPage(0, PageKind.Standard)!;
    SdrEndTextEdit(d, p(), p().GetPresObj(PresObjKind.Text)!, OutlinerParaObject.FromText('First\nSecond', OutlinerMode.TextObject));
    AssignLayout(d, p(), AutoLayout.AUTOLAYOUT_TITLE_CONTENT);
    expect(p().GetPresObj(PresObjKind.Text)).toBeNull();
    const outline = p().GetPresObj(PresObjKind.Outline)!;
    expect(outline.GetOutlinerParaObject()!.GetParagraphs()).toEqual([{ aText: 'First', nDepth: 0 }, { aText: 'Second', nDepth: 0 }]);
    expect(rect(outline)).toEqual([1400, 3685, 25200, 9135]);

    AssignLayout(d, p(), AutoLayout.AUTOLAYOUT_TITLE_2CONTENT);
    const [a, b] = [p().GetPresObj(PresObjKind.Outline, 1)!, p().GetPresObj(PresObjKind.Outline, 2)!];
    expect(a.GetOutlinerParaObject()!.GetText()).toBe('First\nSecond');
    expect(b.IsEmptyPresObj()).toBe(true);
    expect(rect(a)[2]).toBe(12298);
    expect(rect(b)[0]).toBe(1400 + Math.round(12298 * 1.05));

    AssignLayout(d, p(), AutoLayout.AUTOLAYOUT_TITLE);
    expect(p().GetPresObj(PresObjKind.Text)!.GetOutlinerParaObject()!.GetText()).toBe('First\nSecond');
    expect(p().GetPresObj(PresObjKind.Outline)).toBeNull();

    // an emptied title gets its prompt back
    const t = p().GetPresObj(PresObjKind.Title)!;
    SdrEndTextEdit(d, p(), t, OutlinerParaObject.FromText('X', OutlinerMode.TitleObject));
    SdrEndTextEdit(d, p(), p().GetPresObj(PresObjKind.Title)!, OutlinerParaObject.FromText('', OutlinerMode.TitleObject));
    expect(p().GetPresObj(PresObjKind.Title)!.IsEmptyPresObj()).toBe(true);
    expect(p().GetPresObj(PresObjKind.Title)!.GetOutlinerParaObject()!.GetText()).toBe('Click to add Title');
  });
});
