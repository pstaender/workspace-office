// Slide size, slide show settings, custom slide shows, and the Summary and Expand Slide functions.
import { describe, expect, it } from 'vitest';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { SdCustomShow } from '../../src/lo/sd/source/core/cusshow.ts';
import type { SdDrawDocument } from '../../src/lo/sd/source/core/drawdoc.ts';
import { CreateOrDuplicatePage } from '../../src/lo/sd/source/ui/view/viewshe3.ts';
import { DeleteActualPage } from '../../src/lo/sd/source/ui/view/drviews4.ts';
import { SetPageSizeAndBorder } from '../../src/lo/sd/source/ui/view/viewshe2.ts';
import { SdrEndTextEdit } from '../../src/lo/sd/source/ui/view/sdview.ts';
import { FuExpandPage } from '../../src/lo/sd/source/ui/func/fuexpand.ts';
import { FuSummaryPage } from '../../src/lo/sd/source/ui/func/fusumry.ts';
import { SfxStyleFamily } from '../../src/lo/sd/source/core/stlpool.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle, Size } from '../../src/lo/tools/source/generic/gen.ts';

const slide = (d: SdDrawDocument, i: number) => d.GetSdPage(i, PageKind.Standard)!;
const paras = (d: SdDrawDocument, i: number, k: PresObjKind) => {
  const o = slide(d, i).GetPresObj(k);
  return !o || o.IsEmptyPresObj() ? null : o.GetOutlinerParaObject()!.GetParagraphs().map((p) => '>'.repeat(p.nDepth + 1) + p.aText);
};
/** Three slides: a title slide "Start", "Plan" with an outline of two levels, "End". */
function deck(): DrawDocShell {
  const sh = new DrawDocShell(), d = sh.GetDoc();
  const title = (i: number, s: string) => SdrEndTextEdit(d, slide(d, i), slide(d, i).GetPresObj(PresObjKind.Title)!, OutlinerParaObject.FromText(s, OutlinerMode.TitleObject));
  title(0, 'Start');
  CreateOrDuplicatePage(d, slide(d, 0), false);
  title(1, 'Plan');
  SdrEndTextEdit(d, slide(d, 1), slide(d, 1).GetPresObj(PresObjKind.Outline)!, OutlinerParaObject.FromText('\tOne\n\t\tdetail\n\t\t\tdeeper\n\tTwo', OutlinerMode.OutlineObject));
  CreateOrDuplicatePage(d, slide(d, 1), false);
  title(2, 'End');
  d.UnselectAllPages();
  return sh;
}

describe('slide size', () => {
  it('scales the objects, the placeholders and the text heights, and undoes it', () => {
    const sh = deck(), d = sh.GetDoc();
    const p = slide(d, 1), w = p.GetWidth(), h = p.GetHeight();
    const box = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 2000, 5000, 4000));
    box.SetOutlinerParaObject(OutlinerParaObject.FromText('box', OutlinerMode.TextObject));
    box.SetMergedItemSet({ EE_CHAR_FONTHEIGHT: 800 });
    p.InsertObject(box);
    const titleHeight = () => d.GetStyleSheetPool().GetItem(slide(d, 1).TRG_GetMasterPage().GetStyleSheetForPresObj(PresObjKind.Title), 'EE_CHAR_FONTHEIGHT')!;
    const nTitle = titleHeight();
    const r0 = p.GetPresObj(PresObjKind.Title)!.GetLogicRect();
    SetPageSizeAndBorder(d, PageKind.Standard, new Size(w * 2, h / 2), -1, -1, -1, -1, true);
    for (let i = 0; i < 3; i++) expect([slide(d, i).GetWidth(), slide(d, i).GetHeight()]).toEqual([w * 2, h / 2]);
    expect(slide(d, 1).TRG_GetMasterPage().GetWidth()).toBe(w * 2);
    const b = [...slide(d, 1)].find((o) => o.GetOutlinerParaObject()?.GetText() === 'box')!;
    expect([b.GetLogicRect().Left(), b.GetLogicRect().Top(), b.GetMergedItemSet().EE_CHAR_FONTHEIGHT]).toEqual([2000, 1000, 400]);
    expect(Math.abs(b.GetLogicRect().Right() - 10000)).toBeLessThanOrEqual(2);
    const r1 = slide(d, 1).GetPresObj(PresObjKind.Title)!.GetLogicRect();
    expect(Math.abs(r1.Left() - r0.Left() * 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(r1.GetHeight() - r0.GetHeight() / 2)).toBeLessThanOrEqual(2);
    expect(titleHeight()).toBe(Math.trunc(nTitle / 2));
    expect(d.GetSdPage(1, PageKind.Notes)!.GetWidth()).toBe(21000);
    sh.GetUndoManager().Undo();
    expect([slide(d, 1).GetWidth(), titleHeight()]).toEqual([w, nTitle]);
  });

  it('without scaling keeps the objects of the user', () => {
    const d = deck().GetDoc();
    slide(d, 1).InsertObject(new SdrObject(SdrObjKind.Text, new Rectangle(1000, 2000, 5000, 4000)));
    const n = slide(d, 1).GetObjCount() - 1;
    SetPageSizeAndBorder(d, PageKind.Standard, new Size(28000, 21000), -1, -1, -1, -1, false);
    expect([...slide(d, 1)][n]!.GetLogicRect().Left()).toBe(1000);
    expect(slide(d, 1).GetHeight()).toBe(21000);
  });
});

describe('Summary Slide and Expand Slide', () => {
  it('lists the titles from the selected slide on, or of the selected slides', () => {
    const sh = deck(), d = sh.GetDoc();
    d.SetSelected(slide(d, 1), true);
    expect(FuSummaryPage(d)).toBe(3);
    expect(paras(d, 3, PresObjKind.Outline)).toEqual(['>Plan', '>End']);
    expect(d.GetSdPageCount(PageKind.Notes)).toBe(4);
    sh.GetUndoManager().Undo();
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(3);
    d.UnselectAllPages();
    d.SetSelected(slide(d, 0), true);
    d.SetSelected(slide(d, 2), true);
    FuSummaryPage(d);
    expect(paras(d, 3, PresObjKind.Outline)).toEqual(['>Start', '>End']);
  });

  it('makes a slide of each first level paragraph', () => {
    const sh = deck(), d = sh.GetDoc();
    d.SetSelected(slide(d, 1), true);
    FuExpandPage(d);
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(5);
    expect(d.GetSdPageCount(PageKind.Notes)).toBe(5);
    expect([0, 1, 2, 3, 4].map((i) => paras(d, i, PresObjKind.Title))).toEqual([['Start'], ['Plan'], ['One'], ['Two'], ['End']]);
    expect(paras(d, 2, PresObjKind.Outline)).toEqual(['>detail', '>>deeper']);
    expect(paras(d, 3, PresObjKind.Outline)).toBeNull();
    sh.GetUndoManager().Undo();
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(3);
  });
});

describe('custom slide shows and the slide show settings', () => {
  const names = (d: SdDrawDocument, n = 0) => d.GetCustomShowList()[n]!.PagesVector(d).map((p) => paras(d, (p.GetPageNum() - 1) / 2, PresObjKind.Title)![0]);
  const withShows = () => {
    const sh = deck(), d = sh.GetDoc();
    d.SetCustomShowList([new SdCustomShow('Short', [slide(d, 2), slide(d, 0), slide(d, 2)]), new SdCustomShow('A & B', [slide(d, 1)])], 1);
    return sh;
  };

  it('a deleted slide leaves the show and comes back with undo', () => {
    const sh = withShows(), d = sh.GetDoc();
    d.SetSelected(slide(d, 2), true);
    DeleteActualPage(d);
    expect(names(d)).toEqual(['Start']);
    sh.GetUndoManager().Undo();
    expect(names(d)).toEqual(['End', 'Start', 'End']);
    // a duplicate is another slide
    CreateOrDuplicatePage(d, slide(d, 0), true);
    expect(names(d)).toEqual(['End', 'Start', 'End']);
  });

  it('ODP and PPTX keep them', async () => {
    const sh = withShows(), d = sh.GetDoc();
    const s = d.getPresentationSettings();
    Object.assign(s, { mbCustomShow: true, mbAll: false, mbEndless: true, mnPauseTimeout: 75, mbManual: true, mbLockedPages: true, mbFullScreen: false, mbMouseVisible: true });
    const odp = await ImportODP(await ExportODP(sh));
    expect(odp.lost).toEqual([]);
    const o = odp.doc.GetDoc();
    expect(o.getPresentationSettings()).toEqual(s);
    expect([names(o), names(o, 1), o.GetCurCustomShow()!.GetName()]).toEqual([['End', 'Start', 'End'], ['Plan'], 'A & B']);
    const ppt = await ImportPPTX(await ExportPPTX(sh));
    const p = ppt.doc.GetDoc();
    expect([names(p), names(p, 1), p.GetCurCustomShow()!.GetName()]).toEqual([['End', 'Start', 'End'], ['Plan'], 'A & B']);
    expect(p.getPresentationSettings()).toMatchObject({ mbCustomShow: true, mbEndless: true, mbManual: true });
  });

  it('the first slide of the show', async () => {
    const sh = deck(), d = sh.GetDoc();
    Object.assign(d.getPresentationSettings(), { mbAll: false, maPresPage: slide(d, 1).GetName() });
    for (const r of [await ImportODP(await ExportODP(sh)), await ImportPPTX(await ExportPPTX(sh))]) {
      expect(r.doc.GetDoc().getPresentationSettings()).toMatchObject({ mbAll: false, mbCustomShow: false, maPresPage: 'Slide 2' });
    }
  });
});
