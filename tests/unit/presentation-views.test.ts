import { describe, expect, test } from 'vitest';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import type { SdDrawDocument } from '../../src/lo/sd/source/core/drawdoc.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { CreateOrDuplicatePage } from '../../src/lo/sd/source/ui/view/viewshe3.ts';
import { FillOutliner, UpdateDocument } from '../../src/lo/sd/source/ui/view/outlview.ts';
import { CreateSlideTransferable, GetTransferableText, PasteTransferable } from '../../src/lo/sd/source/ui/slidesorter/controller/SlsClipboard.ts';
import { Layouter, LayouterOrientation } from '../../src/lo/sd/source/ui/slidesorter/view/SlsLayouter.ts';
import { Point, Rectangle, Size } from '../../src/lo/tools/source/generic/gen.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { OutlineTextEdit } from '../../src/presentation/outlineedit.ts';

const slide = (d: SdDrawDocument, n: number) => d.GetSdPage(n, PageKind.Standard)!;
const text = (d: SdDrawDocument, n: number, k: PresObjKind, eKind: PageKind = PageKind.Standard) => {
  const o = d.GetSdPage(n, eKind)!.GetPresObj(k);
  return !o || o.IsEmptyPresObj() ? null : o.GetOutlinerParaObject()!.GetParagraphs().map((p) => '>'.repeat(Math.max(0, p.nDepth)) + p.aText);
};
const outline = (d: SdDrawDocument) => Array.from({ length: d.GetSdPageCount(PageKind.Standard) }, (_, i) => [text(d, i, PresObjKind.Title)?.join() ?? null, text(d, i, PresObjKind.Outline) ?? text(d, i, PresObjKind.Text)]);

/** Three slides: a title slide "One", "Two" with an outline of two levels, "Three". */
function make(): { sh: DrawDocShell; d: SdDrawDocument } {
  const sh = new DrawDocShell(), d = sh.GetDoc();
  CreateOrDuplicatePage(d, slide(d, 0), false);
  CreateOrDuplicatePage(d, slide(d, 1), false);
  const set = (n: number, k: PresObjKind, l: OutlinerParagraph[], m: OutlinerMode) => { const o = slide(d, n).GetPresObj(k)!; o.SetOutlinerParaObject(new OutlinerParaObject(l, m)); o.SetEmptyPresObj(false); };
  ['One', 'Two', 'Three'].forEach((s, i) => set(i, PresObjKind.Title, [{ aText: s, nDepth: -1 }], OutlinerMode.TitleObject));
  set(1, PresObjKind.Outline, [{ aText: 'a', nDepth: 0 }, { aText: 'b', nDepth: 1 }], OutlinerMode.OutlineObject);
  sh.GetUndoManager().Clear();
  return { sh, d };
}
/** An edit of the outline as the view does it: each change goes into the document. */
function edit(d: SdDrawDocument) {
  const e = new OutlineTextEdit(FillOutliner(d));
  e.fnSubTitle = (n) => slide(d, n).GetPresObj(PresObjKind.Text) !== null;
  e.fnTitleSlide = (n) => slide(d, n).GetAutoLayout() === AutoLayout.AUTOLAYOUT_TITLE;
  return { e, at: (nPara: number, nIndex: number) => e.setCaret({ nPara, nIndex }, false), commit: () => { e.paras = UpdateDocument(d, e.paras, e.nStep); } };
}

describe('the outline', () => {
  test('is the titles and outlines of all slides', () => {
    const { d } = make();
    expect(FillOutliner(d).map((p) => [p.aText, p.nDepth, p.nPage])).toEqual([['One', -1, 0], ['Two', -1, 1], ['a', 0, undefined], ['b', 1, undefined], ['Three', -1, 2]]);
  });
  test('typing changes the slides, as one undo action', () => {
    const { sh, d } = make(), { e, at, commit } = edit(d);
    at(1, 3);
    for (const c of '!?') { e.insertText(c); commit(); }
    at(2, 1);
    e.insertText('x'); commit();
    expect(outline(d)).toEqual([['One', null], ['Two!?', ['ax', '>b']], ['Three', null]]);
    sh.GetUndoManager().Undo();
    expect(outline(d)[1]).toEqual(['Two!?', ['a', '>b']]);
    sh.GetUndoManager().Undo();
    expect(outline(d)[1]).toEqual(['Two', ['a', '>b']]);
    expect(sh.GetUndoManager().GetUndoActionCount()).toBe(0);
  });
  test('Enter in a title makes a slide; the slide stays with its text at the start of the title', () => {
    const { d } = make(), { e, at, commit } = edit(d);
    at(1, 3);
    e.insertParagraph(); commit();
    e.insertText('New'); commit();
    // (as in Impress, the outline goes with the new title)
    expect(outline(d)).toEqual([['One', null], ['Two', null], ['New', ['a', '>b']], ['Three', null]]);
    slide(d, 3).SetName('Kept');
    at(5, 0);
    e.insertParagraph(); commit();
    expect(outline(d).map((x) => x[0])).toEqual(['One', 'Two', 'New', null, 'Three']);
    expect(slide(d, 4).GetName()).toBe('Kept');
  });
  test('Tab makes a title text of the slide before, Shift+Tab text on the first level a slide', () => {
    const { sh, d } = make(), { e, at, commit } = edit(d);
    at(4, 0);
    e.changeLevel(1); commit();
    expect(outline(d)).toEqual([['One', null], ['Two', ['a', '>b', 'Three']]]);
    at(2, 0);
    e.changeLevel(-1); commit();
    expect(outline(d)).toEqual([['One', null], ['Two', null], ['a', ['>b', 'Three']]]);
    at(3, 0);
    e.changeLevel(1); commit();
    expect(outline(d)[2]).toEqual(['a', ['>>b', 'Three']]);
    for (let i = 0; i < 3; i++) sh.GetUndoManager().Undo();
    expect(outline(d)).toEqual([['One', null], ['Two', ['a', '>b']], ['Three', null]]);
  });
  test('text under a title slide is its subtitle, without levels', () => {
    const { d } = make(), { e, at, commit } = edit(d);
    at(1, 0);
    e.changeLevel(1); commit();
    expect(text(d, 0, PresObjKind.Text)?.[0]).toBe('Two');
    expect(d.GetSdPageCount(PageKind.Standard)).toBe(2);
  });
  test('moving a title moves its slide with its notes; the first paragraph stays a title', () => {
    const { d } = make(), { e, at, commit } = edit(d);
    const pNotes = d.GetSdPage(2, PageKind.Notes)!;
    at(4, 0);
    for (let i = 0; i < 3; i++) { expect(e.canMove(-1)).toBe(true); e.moveParagraphs(-1); commit(); }
    expect(outline(d).map((x) => x[0])).toEqual(['One', 'Three', 'Two']);
    expect(d.GetSdPage(1, PageKind.Notes)).toBe(pNotes);
    at(3, 0);
    expect(e.paras[3]!.aText).toBe('a');
    at(0, 0);
    expect(e.canMove(-1)).toBe(false);
  });
  test('deleting a title joins its text to the slide before', () => {
    const { d } = make(), { e, at, commit } = edit(d);
    e.setSelection({ nPara: 0, nIndex: 3 }, { nPara: 1, nIndex: 3 });
    e.deleteBackward(); commit();
    expect(outline(d).map((x) => x[0])).toEqual(['One', 'Three']);
    expect(outline(d)[0]![1]).toEqual(['a', '>b']);
    at(0, 0);
    e.selectAll(); e.deleteBackward(); commit();
    expect(outline(d)).toEqual([[null, null]]);
  });
});

describe('the clipboard of slides', () => {
  test('pastes copies after a slide as one undo action', () => {
    const { sh, d } = make();
    const t = CreateSlideTransferable(d, [1, 2])!;
    expect(GetTransferableText(t)).toBe('Two\na\n\tb\nThree');
    expect(PasteTransferable(d, t, 0)).toBe(2);
    expect(outline(d).map((x) => x[0])).toEqual(['Two', 'Three', 'One', 'Two', 'Three']);
    expect(d.GetSdPage(1, PageKind.Notes)!.GetPageKind()).toBe(PageKind.Notes);
    sh.GetUndoManager().Undo();
    expect(outline(d).map((x) => x[0])).toEqual(['One', 'Two', 'Three']);
  });
  test('into another document with another master brings the master', () => {
    const { d } = make(), other = make().d;
    const pMaster = other.GetMasterSdPage(0, PageKind.Standard)!;
    const o = pMaster.GetPresObj(PresObjKind.Title)!, r = o.GetLogicRect();
    o.SetLogicRect(new Rectangle(r.Left() + 500, r.Top(), r.Right(), r.Bottom()));
    PasteTransferable(d, CreateSlideTransferable(other, [1])!, 1);
    expect(d.GetMasterSdPageCount(PageKind.Standard)).toBe(2);
    expect(slide(d, 1).TRG_GetMasterPage()).not.toBe(slide(d, 0).TRG_GetMasterPage());
    PasteTransferable(d, CreateSlideTransferable(make().d, [1])!, 1);
    expect(d.GetMasterSdPageCount(PageKind.Standard)).toBe(2);
  });
});

test('the slide sorter puts the slides in rows', () => {
  const l = new Layouter();
  l.SetColumnCount(4, 4);
  l.Rearrange(LayouterOrientation.GRID, new Size(1000, 600), new Size(28000, 15750), 10, new Size(14, 14));
  expect(l.GetColumnCount()).toBe(4);
  const b = l.GetPageObjectBox(5), c = b.Center();
  expect(l.GetIndexAtPoint(c)).toBe(5);
  expect(l.GetPageObjectBox(1).Top()).toBe(l.GetPageObjectBox(0).Top());
  expect(l.GetInsertPosition(new Point(b.Left() + 5, c.Y())).mnIndex).toBe(5);
  expect(l.GetInsertPosition(new Point(b.Right() - 5, c.Y())).mnIndex).toBe(6);
  // the end of a row
  const e = l.GetInsertPosition(new Point(l.GetPageObjectBox(3).Right() - 2, l.GetPageObjectBox(3).Center().Y()));
  expect([e.mnIndex, e.mbIsAtRunEnd]).toEqual([4, true]);
  expect(l.GetInsertPosition(new Point(990, 5000)).mnIndex).toBe(10);
});

describe('notes', () => {
  test.each(['ODP', 'PPTX'])('go through %s', async (f) => {
    const { sh, d } = make();
    const o = d.GetSdPage(1, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)!;
    o.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'Say this', nDepth: -1, maCharAttribs: [{ nStart: 0, nEnd: 3, aItems: { EE_CHAR_WEIGHT: true } }] }, { aText: 'and that', nDepth: -1 }], OutlinerMode.TextObject));
    o.SetEmptyPresObj(false);
    const r = f === 'ODP' ? await ImportODP(await ExportODP(sh)) : await ImportPPTX(await ExportPPTX(sh));
    const q = r.doc.GetDoc(), p = q.GetSdPage(1, PageKind.Notes)!;
    expect(text(q, 1, PresObjKind.Notes, PageKind.Notes)).toEqual(['Say this', 'and that']);
    expect(p.GetPresObj(PresObjKind.Notes)!.GetOutlinerParaObject()!.GetParagraphs()[0]!.maCharAttribs?.[0]?.aItems.EE_CHAR_WEIGHT).toBe(true);
    // the notes page shows its slide, also one without notes
    for (let i = 0; i < 3; i++) expect(q.GetSdPage(i, PageKind.Notes)!.GetPresObj(PresObjKind.Page)).not.toBeNull();
    expect(q.GetSdPage(0, PageKind.Notes)!.GetPresObj(PresObjKind.Notes)).not.toBeNull();
    // the outline reads the imported titles
    expect(FillOutliner(q).map((x) => x.aText)).toEqual(['One', 'Two', 'a', 'b', 'Three']);
  });
});
