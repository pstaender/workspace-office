// View > Outline in the web shell (sd's OutlineView over its Outliner): the titles and outlines of
// all slides edited as one text. The text is a SlideTextEdit whose title paragraphs carry their
// slide's number; after each change it goes into the document (UpdateDocument), typing being
// one undo action, so that undo and redo are the document's, after which the text is taken from
// the document again. The slide of the cursor's paragraph is the current slide.
import type { Controller } from './controller.ts';
import { SlideTextEdit, type TextPos } from './textedit.ts';
import { AutoLayout } from '@lo/include/xmloff/autolayout.ts';
import { CleanParagraph, EqualParagraph, type OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { PageKind, PresObjKind } from '@lo/sd/inc/pres.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import { CalcFieldValue } from '@lo/sd/source/ui/app/sdmod2.ts';
import { FillOutliner, GetOutlineTextObject, GetTitleTextObject, UpdateDocument } from '@lo/sd/source/ui/view/outlview.ts';
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';

/** The last undo step of an outline edit (unique, as the undo merges the changes of a step). */
let nLastStep = 0;

export class OutlineTextEdit extends SlideTextEdit {
  /** The step the last change belongs to: typing goes on in one. */
  nStep = 0;
  /** Whether a slide's text object is a subtitle, whose paragraphs have no levels. */
  fnSubTitle: (nPage: number) => boolean = () => false;
  /** Whether a slide has the title slide's layout. */
  fnTitleSlide: (nPage: number) => boolean = () => false;

  constructor(paras: readonly OutlinerParagraph[]) { super(paras, true); }

  protected override snapshot(kind: 'type' | 'other'): void {
    if (!(kind === 'type' && this.lastChange === 'type')) this.nStep = ++nLastStep;
    super.snapshot(kind);
  }

  /** The number of the slide a paragraph belongs to (-1: of a slide not made yet). */
  pageOf(nPara: number): number {
    for (let i = nPara; i >= 0; i--) { const n = this.paras[i]?.nPage; if (n !== undefined) return n; }
    return 0;
  }
  /** The title paragraph of a slide. */
  titleOf(nPage: number): number { return Math.max(0, this.paras.findIndex((p) => p.nPage === nPage)); }

  /** A paragraph after a title is a slide's title (ParagraphInsertedHdl); the slide stays with its text when it goes down. */
  protected override paragraphsMade(rOld: OutlinerParagraph, rMade: OutlinerParagraph[]): void {
    if (rOld.nPage === undefined || rMade.length < 2) return;
    const nKeep = !rMade[0]!.aText && rMade[rMade.length - 1]!.aText ? rMade.length - 1 : 0;
    rMade.forEach((p, i) => { rMade[i] = { ...p, nDepth: -1, nPage: i === nKeep ? rOld.nPage! : -1 }; });
  }

  /** OutlinerView::Indent with DepthChangedHdl: a title demoted is text of the slide before, text on the first level promoted is a slide. */
  override changeLevel(nDelta: number): void {
    const [a, b] = this.selection();
    const l = [...this.paras];
    let bChanged = false;
    for (let i = a.nPara; i <= b.nPara; i++) {
      const p = l[i]!;
      let q = p;
      let nPrev = i - 1;
      while (nPrev > 0 && l[nPrev]!.nPage === undefined) nPrev--;
      const nPage = l[Math.max(0, nPrev)]!.nPage ?? 0;
      if (p.nPage !== undefined) {
        if (i && nDelta > 0) q = CleanParagraph({ ...p, nPage: undefined, nDepth: nPage >= 0 && this.fnTitleSlide(nPage) ? -1 : 0 });
      } else if (i && nDelta < 0 && p.nDepth <= 0) {
        const { EE_PARA_NUMBULLET: _rule, ...attribs } = p.maParaAttribs ?? {};
        q = CleanParagraph({ ...p, nPage: -1, nDepth: -1, bBulletState: undefined, maParaAttribs: attribs });
      } else if (p.nDepth !== -1) {
        const n = nPage >= 0 && this.fnSubTitle(nPage) ? 0 : Math.min(8, Math.max(0, p.nDepth + nDelta));
        if (n !== p.nDepth) q = CleanParagraph({ ...p, nDepth: n, bBulletState: undefined });
      }
      if (q !== p) { l[i] = q; bChanged = true; }
    }
    if (!bChanged) return;
    this.snapshot('other');
    this.paras = l;
    this.lastChange = null;
  }

  /** The states of Move Up and Move Down (TextObjectBar::GetAttrState): the first paragraph is always a title. */
  canMove(nDiff: number): boolean {
    const [a, b] = this.selection();
    if (nDiff < 0) return a.nPara > 1 || (a.nPara > 0 && this.paras[0 + a.nPara]!.nPage !== undefined);
    return b.nPara < this.paras.length - 1 && !(a.nPara === 0 && this.paras[b.nPara + 1]!.nPage === undefined);
  }
  override moveParagraphs(nDiff: number): void { if (this.canMove(nDiff)) super.moveParagraphs(nDiff); }
  /** The states of Promote and Demote. */
  canChangeLevel(nDelta: number): boolean {
    const [a, b] = this.selection();
    return this.paras.slice(a.nPara, b.nPara + 1).some((p, i) => (nDelta < 0 ? p.nPage === undefined
      : p.nPage !== undefined ? a.nPara + i > 0 : p.nDepth >= 0 && p.nDepth < 8));
  }
}

/** Where a paragraph's formatting comes from: its slide, the kind of its object, and the object if it is there. */
export interface ParagraphSource { pPage: SdPage; eKind: PresObjKind; pObj: SdrObject | null }

export class OutlineEdit {
  private readonly c: Controller;
  readonly edit: OutlineTextEdit;
  /** The paragraphs as they are in the document. */
  private committed: readonly OutlinerParagraph[];
  private bCommitting = false;

  constructor(c: Controller) {
    this.c = c;
    const e = this.edit = new OutlineTextEdit(FillOutliner(c.doc));
    e.fnField = (f) => CalcFieldValue(c.doc, f, this.page(e.pageOf(e.caret.nPara)));
    e.fnSubTitle = (n) => this.page(n).GetPresObj(PresObjKind.Text) !== null;
    e.fnTitleSlide = (n) => this.page(n).GetAutoLayout() === AutoLayout.AUTOLAYOUT_TITLE;
    this.committed = e.paras;
    e.setCaret({ nPara: e.titleOf(c.curPage), nIndex: 0 }, false);
  }

  private page(n: number): SdPage { return this.c.doc.GetSdPage(Math.min(Math.max(0, n), this.c.showSlideCount() - 1), PageKind.Standard)!; }

  /** The source of a paragraph's style. */
  sourceOf(nPara: number): ParagraphSource {
    const pPage = this.page(this.edit.pageOf(nPara));
    if (this.edit.paras[nPara]?.nPage !== undefined) return { pPage, eKind: PresObjKind.Title, pObj: GetTitleTextObject(pPage) };
    const pText = pPage.GetPresObj(PresObjKind.Text);
    return pText ? { pPage, eKind: PresObjKind.Text, pObj: pText } : { pPage, eKind: PresObjKind.Outline, pObj: GetOutlineTextObject(pPage) };
  }

  /** After a change or a move of the cursor: the text goes into the document, and the cursor's slide is the current one. */
  commit(): void {
    const e = this.edit;
    if (e.paras !== this.committed) {
      this.bCommitting = true;
      try { this.committed = e.paras = UpdateDocument(this.c.doc, e.paras, e.nStep); } finally { this.bCommitting = false; }
      this.syncPage(true);
    } else this.syncPage(false);
  }
  private syncPage(bSelect: boolean): void {
    const n = this.edit.pageOf(this.edit.caret.nPara);
    if (n === this.c.curPage && !bSelect) return;
    this.c.curPage = n;
    this.c.selectOnly(n);
  }

  /** The cursor goes to a slide's title, unless it is on that slide. */
  showSlide(n: number): void {
    const e = this.edit;
    if (e.pageOf(e.caret.nPara) !== n) e.setCaret({ nPara: e.titleOf(n), nIndex: 0 }, false);
  }

  /** The document was changed (undo, or a slide command): the text is taken from it, the cursor to the end of what changed. */
  documentChanged(): void {
    if (this.bCommitting) return;
    const e = this.edit, a = e.paras, b = FillOutliner(this.c.doc);
    const same = (p: OutlinerParagraph, q: OutlinerParagraph) => EqualParagraph(p, q) && (p.nPage === undefined) === (q.nPage === undefined);
    let s = 0;
    while (s < a.length && s < b.length && same(a[s]!, b[s]!)) s++;
    let to: TextPos = e.caret;
    if (s < a.length || s < b.length) {
      let n = 0;
      while (n < a.length - s && n < b.length - s && same(a[a.length - 1 - n]!, b[b.length - 1 - n]!)) n++;
      const nPara = Math.max(Math.min(s, b.length - 1), b.length - 1 - n);
      const x = a[nPara]?.aText ?? '', y = b[nPara]!.aText;
      let nEnd = 0;
      if (a.length === b.length) while (nEnd < x.length && nEnd < y.length && x[x.length - 1 - nEnd] === y[y.length - 1 - nEnd]) nEnd++;
      to = { nPara, nIndex: y.length - nEnd };
    }
    // (paragraphs that did not change stay the objects they are, which their layout is kept by)
    e.paras = b.map((p, i) => { const q = a[i]; return q && EqualParagraph(p, q) && p.nPage === q.nPage ? q : p; });
    this.committed = e.paras;
    e.setCaret(to, false);
    this.syncPage(false);
  }
}
