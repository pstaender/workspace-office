// Edit > Find and Replace in a presentation (sd's FuSearch over SdOutliner): the text of all
// slides and of their notes. A match on a slide is shown selected in its text, one in the notes in
// the Notes view, the view changing to it (SdOutliner::SetViewMode); in the Outline view the
// outline's text is searched. Replace All is one undo action.
import type { Controller } from './controller.ts';
import { EditMode, PageKind, PresObjKind } from '@lo/sd/inc/pres.ts';
import { HasText, ImpSearch, type SearchItem } from '@lo/editeng/source/editeng/impedit4.ts';
import { CreateDocumentIterator, IsSameObject, SearchOnce, type IteratorPosition, type SearchStart } from '@lo/sd/source/ui/view/Outliner.ts';
import { OutlinerParaObject, type OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import type { FindOptions } from '@shell/ui/FindReplaceBar.tsx';
import { t } from '@shell/i18n.ts';
import { grownHeight } from './render.ts';
import { objectAt } from './objectpath.ts';
import { SlideTextEdit } from './textedit.ts';

const itemOf = (q: string, o: FindOptions, bBackward: boolean): SearchItem => ({ aSearchString: q, bMatchCase: o.matchCase, bWordOnly: o.wholeWords, bBackward });

/** Where the next search starts: at the edited text's selection, or the slide or notes page shown. */
function searchStart(c: Controller): SearchStart {
  const e = c.textEdit;
  if (e) {
    const [a, b] = e.edit.selection();
    return { ePageKind: e.ePageKind, nPageIndex: e.nPage, nObj: e.nObj, ...(e.aPath ? { aPath: e.aPath } : {}), ...(e.aCell ? { aCell: e.aCell } : {}), aSelection: a.nPara === b.nPara ? { nPara: a.nPara, nStart: a.nIndex, nEnd: b.nIndex } : { nPara: b.nPara, nStart: b.nIndex, nEnd: b.nIndex } };
  }
  return { ePageKind: c.pageKind(), nPageIndex: c.curPage };
}

const isEdited = (c: Controller, p: IteratorPosition): boolean => !!c.textEdit && !c.textEdit.bMaster && IsSameObject({ ...c.textEdit, nPageIndex: c.textEdit.nPage }, p);
const parasOf = (c: Controller, p: IteratorPosition): readonly OutlinerParagraph[] => (isEdited(c, p) ? c.textEdit!.edit.paras : p.pObj.GetOutlinerParaObject()?.GetParagraphs() ?? []);

/** Finds in the outline's text, from the cursor on, and around its end. */
function findInOutline(c: Controller, item: SearchItem): boolean | string {
  const e = c.outline!.edit, l = e.paras.map((x) => x.aText), [a, b] = e.selection();
  let r = ImpSearch(item, l, item.bBackward ? a : b), wrapped = '';
  if (!r) {
    r = ImpSearch(item, l, item.bBackward ? e.end() : { nPara: 0, nIndex: 0 });
    wrapped = t(item.bBackward ? 'find.wrappedToEnd' : 'find.wrappedToStart');
  }
  if (!r) return false;
  e.setSelection({ nPara: r.nPara, nIndex: r.nStart }, { nPara: r.nPara, nIndex: r.nEnd });
  c.editChanged();
  return wrapped || true;
}

/** Finds the next match and shows it: what the bar says (true: found and shown, false: nothing found). */
export function findNext(c: Controller, q: string, o: FindOptions, bBackward: boolean): boolean | string {
  if (!q) return false;
  if (c.outline) return findInOutline(c, itemOf(q, o, bBackward));
  const r = SearchOnce(c.doc, itemOf(q, o, bBackward), searchStart(c), (p) => parasOf(c, p).map((x) => x.aText));
  if (!r) return false;
  const { aPosition: p, aSelection: s } = r;
  const wrapped = r.bWrapped ? t(bBackward ? 'find.wrappedToEnd' : 'find.wrappedToStart') : '';
  if (!isEdited(c, p)) {
    c.endTextEdit();
    c.setMainView(p.ePageKind === PageKind.Notes ? 'notes' : 'normal', EditMode.Page, false);
    if (p.nPageIndex !== c.curPage) c.setCurrentSlide(p.nPageIndex);
    c.beginTextEdit(objectAt(c.slide(), p)!);
  }
  c.textEdit!.edit.setSelection({ nPara: s.nPara, nIndex: s.nStart }, { nPara: s.nPara, nIndex: s.nEnd });
  c.notify();
  return wrapped || true;
}

/** Whether a range of a paragraph is a match. */
function isMatch(item: SearchItem, text: string, s: number, e: number): boolean {
  const r = e > s ? ImpSearch({ ...item, bBackward: false }, [text], { nPara: 0, nIndex: s }) : null;
  return !!r && r.nStart === s && r.nEnd === e;
}

/** Replaces matches in an object's text, keeping the attributes; the frame takes its new height. */
function replaceIn(c: Controller, p: IteratorPosition, fn: (e: SlideTextEdit) => void): void {
  const pPage = c.doc.GetSdPage(p.nPageIndex, p.ePageKind)!, pObj = objectAt(pPage, p)!;
  const opo = pObj.GetOutlinerParaObject()!;
  const e = new SlideTextEdit(opo.GetParagraphs(), pPage.GetPresObjKind(pObj) === PresObjKind.Outline);
  fn(e);
  pObj.SetOutlinerParaObject(new OutlinerParaObject(e.paras, opo.GetOutlinerMode()));
  const h = grownHeight(c.measurer, c.doc, pPage, pObj);
  if (h !== null && h !== pObj.GetLogicRect().GetHeight()) { const r = pObj.GetLogicRect(); pObj.SetLogicRect(new Rectangle(r.Left(), r.Top(), r.Right(), r.Top() + h - 1)); }
}
const replaceRange = (e: SlideTextEdit, nPara: number, nStart: number, nEnd: number, sNew: string): void => {
  e.setSelection({ nPara, nIndex: nStart }, { nPara, nIndex: nEnd });
  if (sNew) e.insertText(sNew); else e.deleteForward();
};

/** SvxSearchCmd::REPLACE: the selected match replaced, then the next one found. */
export function replaceNext(c: Controller, q: string, sNew: string, o: FindOptions): boolean | string {
  if (!q) return false;
  const item = itemOf(q, o, false);
  const e = c.activeEdit;
  if (e && !e.bReadOnly) {
    const [a, b] = e.selection();
    if (a.nPara === b.nPara && isMatch(item, e.paras[a.nPara]!.aText, a.nIndex, b.nIndex)) { replaceRange(e, a.nPara, a.nIndex, b.nIndex, sNew); c.editChanged(); }
  }
  return findNext(c, q, o, false);
}

/** SvxSearchCmd::REPLACE_ALL: every match in all slides and notes (in the Outline view in the titles and outlines), as one undo action; how many. */
export function replaceAll(c: Controller, q: string, sNew: string, o: FindOptions): number {
  if (!q) return 0;
  c.endTextEdit();
  const item = itemOf(q, o, false);
  const inOutline = (p: IteratorPosition) => p.ePageKind === PageKind.Standard && [PresObjKind.Title, PresObjKind.Outline, PresObjKind.Text].some((k) => k === c.showSlide(p.nPageIndex).GetPresObjKind(p.pObj));
  const list = CreateDocumentIterator(c.doc).filter((p) => (!c.outline || inOutline(p)) && HasText(item, parasOf(c, p).map((x) => x.aText)));
  if (!list.length) return 0;
  let n = 0;
  c.doc.BegUndo(t('find.replaceAll'));
  for (const p of list) {
    replaceIn(c, p, (e) => {
      let aPam = { nPara: 0, nIndex: 0 };
      for (;;) {
        const s = ImpSearch(item, e.paras.map((x) => x.aText), aPam);
        if (!s) break;
        replaceRange(e, s.nPara, s.nStart, s.nEnd, sNew);
        aPam = { nPara: s.nPara, nIndex: s.nStart + sNew.length };
        n++;
      }
    });
  }
  c.doc.SetChanged();
  c.doc.EndUndo();
  c.notify();
  return n;
}
