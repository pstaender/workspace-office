// Arrange > In Front of Object, Behind Object and Reverse (SdrEditView), and Slide > Insert Slide
// from File (the slides of another document, scaled, with their master).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { PageKind } from '../../src/lo/sd/inc/pres.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { SdrEditView } from '../../src/lo/svx/source/svdraw/svdedtv.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { insertSlidesFromFile, readSlideSource } from '../../src/presentation/insertslides.ts';
import type { Controller } from '../../src/presentation/controller.ts';
import { PasteTransferable } from '../../src/lo/sd/source/ui/slidesorter/controller/SlsClipboard.ts';

function objects() {
  const sh = new DrawDocShell(), doc = sh.GetDoc();
  const page = () => doc.GetSdPage(0, PageKind.Standard)!;
  while (page().GetObjCount()) page().RemoveObject(0);
  for (const s of 'abcde') { const o = new SdrObject(SdrObjKind.Text, new Rectangle(0, 0, 100, 100)); o.SetName(s); page().InsertObject(o); }
  const view = new SdrEditView(doc, () => page());
  const mark = (names: string) => { view.UnmarkAll(); for (const o of page()) if (names.includes(o.GetName())) view.MarkObj(o, false, true); };
  const get = (s: string) => [...page()].find((o) => o.GetName() === s)!;
  return { doc, view, mark, get, order: () => [...page()].map((o) => o.GetName()).join('') };
}

describe('the order of objects', () => {
  test('in front of and behind another object, from either side', () => {
    const { doc, view, mark, get, order } = objects();
    mark('ae'); view.PutMarkedInFrontOfObj(get('c'));
    expect(order()).toBe('bcaed');
    doc.GetUndoManager()!.Undo();
    expect(order()).toBe('abcde');
    mark('ae'); view.PutMarkedBehindObj(get('c'));
    expect(order()).toBe('baecd');
  });
  test('the object itself may be among the marked ones', () => {
    const { view, mark, get, order } = objects();
    mark('abd'); view.PutMarkedBehindObj(get('b'));
    expect(order()).toBe('adbce');
  });
  test('reverse swaps the marked objects\' places', () => {
    const { view, mark, order } = objects();
    mark('a'); expect(view.IsReverseOrderPossible()).toBe(false);
    mark('acde'); view.ReverseOrderOfMarked();
    expect(order()).toBe('ebdca');
  });
});

describe('slides from a file', () => {
  /** What insertSlidesFromFile needs of the controller. */
  const controller = (sh: DrawDocShell) => {
    const doc = sh.GetDoc();
    return { doc, curPage: 0, slide: () => doc.GetSdPage(0, PageKind.Standard)!, endTextEdit() {}, notify() {}, insertSlidesFrom(clip: Parameters<typeof PasteTransferable>[1], n: number) { PasteTransferable(doc, clip, n); } } as unknown as Controller;
  };
  for (const name of ['basic.odp', 'powerpoint.pptx']) {
    test(`${name}: the chosen slides at this document's size, in one undo step`, async () => {
      const src = await readSlideSource(name, new Uint8Array(readFileSync(`specs/presentation/${name}`)));
      const sh = new DrawDocShell(), doc = sh.GetDoc(), c = controller(sh);
      const w = c.slide().GetWidth(), nMasters = doc.GetMasterPageCount();
      const last = src.aNames.length - 1;
      insertSlidesFromFile(c, src, [0, last], true);
      expect(doc.GetSdPageCount(PageKind.Standard)).toBe(3);
      for (let i = 0; i < 3; i++) {
        const p = doc.GetSdPage(i, PageKind.Standard)!;
        expect(p.GetWidth()).toBe(w);
        expect(p.TRG_GetMasterPage().GetWidth()).toBe(w);
        for (const o of p) expect(o.GetSnapRect().Left()).toBeLessThan(w);
      }
      expect([...doc.GetSdPage(1, PageKind.Standard)!].length).toBe([...src.doc.GetSdPage(0, PageKind.Standard)!].length);
      doc.GetUndoManager()!.Undo();
      expect(doc.GetSdPageCount(PageKind.Standard)).toBe(1);
      expect(doc.GetMasterPageCount()).toBe(nMasters);
    });
  }
});
