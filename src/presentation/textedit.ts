// The text of the presentation object being edited (the OutlinerView of Impress's text edit): its
// paragraphs with their levels, the caret and the selection, and what typing, deleting, moving
// and changing the level do to them. The slide view paints it on the canvas and feeds it the keys;
// the edit's own undo (Ctrl+Z while editing) steps back through its changes, and ending the edit
// puts the paragraphs into the object as one undo action of the document. The paragraphs keep
// their character attribute runs and paragraph attributes through every change (editeng's
// ContentNode); attributes set without a selection are the ones typed text gets next (the edit
// engine's empty attributes at the cursor), until the caret moves.
import { CleanParagraph, type EditParaItems, type OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import {
  AppendAttribs, CollapseAttribs, ExpandAttribs, GetCharItems, GetField, GetInsertItems, InsertField, GetRangeItems, RemoveCharAttribs, SetAttribs, SplitAttribs, WithoutField,
  EDIT_CHAR_ITEMS, FindField, type CharAttribList, type EditCharItems,
} from '@lo/editeng/source/editeng/ContentNode.ts';
import { CH_FEATURE, type SvxFieldData } from '@lo/editeng/source/items/flditem.ts';
import { TransliterateText } from '@lo/editeng/source/editeng/impedit4.ts';
import { TransliterationFlags } from '@lo/i18npool/source/transliteration/transliteration_body.ts';
import { CH_LINEBR } from '@lo/editeng/source/editeng/impedit3.ts';

/** A position in the text: a paragraph and the index of a character in it. */
export interface TextPos { nPara: number; nIndex: number }

interface Snapshot { paras: OutlinerParagraph[]; caret: TextPos; anchor: TextPos }

/** A paragraph with other text and runs (the rest kept). */
const withText = (p: OutlinerParagraph, aText: string, maCharAttribs: CharAttribList): OutlinerParagraph => CleanParagraph({ ...p, aText, maCharAttribs });

const cmp = (a: TextPos, b: TextPos): number => a.nPara - b.nPara || a.nIndex - b.nIndex;

/** The word boundaries of a text (Intl.Segmenter where there is one, else runs of letters and digits). */
function wordStarts(text: string): { starts: number[]; ends: number[] } {
  const starts: number[] = [], ends: number[] = [];
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ index: number; segment: string; isWordLike?: boolean }> } }).Segmenter;
  if (Seg) {
    for (const s of new Seg(undefined, { granularity: 'word' }).segment(text)) {
      if (s.isWordLike) { starts.push(s.index); ends.push(s.index + s.segment.length); }
    }
  } else {
    for (const m of text.matchAll(/[\p{L}\p{N}_]+/gu)) { starts.push(m.index); ends.push(m.index + m[0].length); }
  }
  return { starts, ends };
}

export class SlideTextEdit {
  paras: OutlinerParagraph[];
  /** A master page's title or outline: its text does not change (maMasterViewFilter), only its formatting. */
  bReadOnly = false;
  /** What a field of the text shows (for copying it). */
  fnField: (rField: SvxFieldData) => string = () => '';
  /** An outline object: paragraphs have levels and bullets. */
  readonly bOutline: boolean;
  caret: TextPos = { nPara: 0, nIndex: 0 };
  /** The other end of the selection (the caret itself when nothing is selected). */
  anchor: TextPos = { nPara: 0, nIndex: 0 };
  /** The x a vertical move keeps to (1/100 mm in the object), null after any other move. */
  preferredX: number | null = null;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  /** What the last change was: typing joins the change before it into one undo step. */
  protected lastChange: 'type' | 'other' | null = null;
  /** The attributes set at the caret without a selection: what typed text gets (null: those of the text before it). */
  typing: Readonly<EditCharItems> | null = null;

  constructor(paras: readonly OutlinerParagraph[], bOutline: boolean) {
    this.bOutline = bOutline;
    this.paras = paras.length ? paras.map((p) => this.normalise(p)) : [this.normalise({ aText: '', nDepth: bOutline ? 0 : -1 })];
    this.setCaret(this.end(), false);
  }

  private normalise(p: OutlinerParagraph): OutlinerParagraph {
    return CleanParagraph({ ...p, nDepth: Math.max(-1, p.nDepth) });
  }

  /** The end of the text. */
  end(): TextPos {
    const n = this.paras.length - 1;
    return { nPara: n, nIndex: this.paras[n]!.aText.length };
  }

  hasSelection(): boolean { return cmp(this.caret, this.anchor) !== 0; }
  /** The selection's start and end, in text order. */
  selection(): [TextPos, TextPos] {
    return cmp(this.caret, this.anchor) <= 0 ? [this.caret, this.anchor] : [this.anchor, this.caret];
  }
  selectedText(): string {
    const [a, b] = this.selection();
    // a field is copied as the text it shows
    const text = (n: number, s: number, e?: number): string => {
      const p = this.paras[n]!, end = e ?? p.aText.length;
      let r = '';
      for (let i = s; i < end; i++) { const f = GetField(p.maCharAttribs, p.aText, i); r += f ? this.fnField(f) : p.aText[i]!; }
      return r;
    };
    if (a.nPara === b.nPara) return text(a.nPara, a.nIndex, b.nIndex);
    const out = [text(a.nPara, a.nIndex)];
    for (let i = a.nPara + 1; i < b.nPara; i++) out.push(text(i, 0));
    out.push(text(b.nPara, 0, b.nIndex));
    return out.join('\n');
  }
  /** The selected text for the clipboard: a line break is a line break there. */
  copiedText(): string { return this.selectedText().replaceAll(CH_LINEBR, '\n'); }
  /** Selects a part of the text (what a search found). */
  setSelection(a: TextPos, b: TextPos): void { this.setCaret(a, false); this.setCaret(b, true); }

  /** A position kept inside the text. */
  clamp(p: TextPos): TextPos {
    const nPara = Math.min(Math.max(0, p.nPara), this.paras.length - 1);
    return { nPara, nIndex: Math.min(Math.max(0, p.nIndex), this.paras[nPara]!.aText.length) };
  }

  /** Moves the caret; with bExtend the selection's other end stays. */
  setCaret(p: TextPos, bExtend: boolean, bKeepX = false): void {
    this.caret = this.clamp(p);
    if (!bExtend) this.anchor = this.caret;
    if (!bKeepX) this.preferredX = null;
    this.lastChange = null;
    this.typing = null;
  }
  selectAll(): void { this.anchor = { nPara: 0, nIndex: 0 }; this.caret = this.end(); this.preferredX = null; this.typing = null; }
  /** Selects the word at a position (a double click). */
  selectWord(p: TextPos): void {
    const t = this.paras[p.nPara]!.aText;
    const { starts, ends } = wordStarts(t);
    const k = starts.findIndex((s, i) => s <= p.nIndex && p.nIndex <= ends[i]!);
    if (k < 0) { this.setCaret(p, false); return; }
    this.anchor = { nPara: p.nPara, nIndex: starts[k]! };
    this.caret = { nPara: p.nPara, nIndex: ends[k]! };
    this.typing = null;
  }
  /** Selects the paragraph at a position (a triple click). */
  selectParagraph(nPara: number): void {
    this.anchor = { nPara, nIndex: 0 };
    this.caret = { nPara, nIndex: this.paras[nPara]!.aText.length };
    this.typing = null;
  }

  // --- moves within the text (the vertical ones and those along a line need the layout) ---

  left(): TextPos {
    const c = this.caret;
    if (c.nIndex > 0) return { nPara: c.nPara, nIndex: c.nIndex - 1 };
    return c.nPara > 0 ? { nPara: c.nPara - 1, nIndex: this.paras[c.nPara - 1]!.aText.length } : c;
  }
  right(): TextPos {
    const c = this.caret;
    if (c.nIndex < this.paras[c.nPara]!.aText.length) return { nPara: c.nPara, nIndex: c.nIndex + 1 };
    return c.nPara < this.paras.length - 1 ? { nPara: c.nPara + 1, nIndex: 0 } : c;
  }
  prevWord(from: TextPos = this.caret): TextPos {
    if (from.nIndex === 0) return from.nPara > 0 ? { nPara: from.nPara - 1, nIndex: this.paras[from.nPara - 1]!.aText.length } : from;
    const { starts } = wordStarts(this.paras[from.nPara]!.aText);
    const s = starts.filter((x) => x < from.nIndex);
    return { nPara: from.nPara, nIndex: s.length ? s[s.length - 1]! : 0 };
  }
  nextWord(from: TextPos = this.caret): TextPos {
    const t = this.paras[from.nPara]!.aText;
    if (from.nIndex >= t.length) return from.nPara < this.paras.length - 1 ? { nPara: from.nPara + 1, nIndex: 0 } : from;
    // to the start of the next word (as EditEngine's word travel does)
    const { starts } = wordStarts(t);
    return { nPara: from.nPara, nIndex: starts.find((x) => x > from.nIndex) ?? t.length };
  }

  // --- changes ---

  protected snapshot(kind: 'type' | 'other'): void {
    if (!(kind === 'type' && this.lastChange === 'type')) {
      this.undoStack.push({ paras: this.paras, caret: this.caret, anchor: this.anchor });
      if (this.undoStack.length > 200) this.undoStack.shift();
    }
    this.redoStack = [];
    this.lastChange = kind;
  }
  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }
  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.redoStack.push({ paras: this.paras, caret: this.caret, anchor: this.anchor });
    ({ paras: this.paras, caret: this.caret, anchor: this.anchor } = s);
    this.lastChange = null;
    this.preferredX = null;
    this.typing = null;
    return true;
  }
  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.undoStack.push({ paras: this.paras, caret: this.caret, anchor: this.anchor });
    ({ paras: this.paras, caret: this.caret, anchor: this.anchor } = s);
    this.lastChange = null;
    this.preferredX = null;
    this.typing = null;
    return true;
  }

  /**
   * The selection removed (without an undo step of its own); the caret where it began. Text typed
   * there gets the attributes of the first character removed (CollapseAttribs keeps an attribute
   * the deletion covers as an empty one).
   */
  private removeSelection(): void {
    if (!this.hasSelection()) return;
    const [a, b] = this.selection();
    const first = this.paras[a.nPara]!, last = this.paras[b.nPara]!;
    const typing = GetCharItems(first.maCharAttribs, a.nIndex);
    let runs: CharAttribList;
    if (a.nPara === b.nPara) runs = CollapseAttribs(first.maCharAttribs, first.aText.length, a.nIndex, b.nIndex - a.nIndex);
    else {
      const [head] = SplitAttribs(first.maCharAttribs, first.aText.length, a.nIndex);
      const [, tail] = SplitAttribs(last.maCharAttribs, last.aText.length, b.nIndex);
      runs = AppendAttribs(head, a.nIndex, tail, last.aText.length - b.nIndex);
    }
    const joined = withText(first, first.aText.slice(0, a.nIndex) + last.aText.slice(b.nIndex), runs);
    this.paras = [...this.paras.slice(0, a.nPara), joined, ...this.paras.slice(b.nPara + 1)];
    this.caret = this.anchor = a;
    // a link goes with its characters: what is typed is in it only inside the rest of it
    this.typing = { ...WithoutField(typing), EE_FEATURE_URLFIELD: GetInsertItems(joined.maCharAttribs, a.nIndex).EE_FEATURE_URLFIELD };
  }

  /** Types a text at the caret, replacing the selection; a line break in it starts a new paragraph (a paste). */
  insertText(text: string): void {
    text = text.replace(/\r\n?/g, '\n').replaceAll(CH_FEATURE, '');
    if (!text || this.bReadOnly) return;
    const bLines = text.includes('\n');
    this.snapshot(bLines || this.hasSelection() ? 'other' : 'type');
    this.removeSelection();
    const parts = text.split('\n');
    const c = this.caret;
    const p = this.paras[c.nPara]!;
    const before = p.aText.slice(0, c.nIndex), after = p.aText.slice(c.nIndex);
    // the text inserted with the attributes it gets (ExpandAttribs), then split into its paragraphs (InsertParaBreak)
    const nNew = parts.reduce((n, s) => n + s.length, 0);
    const typing = this.typing ?? GetInsertItems(p.maCharAttribs, c.nIndex);
    let rest = ExpandAttribs(p.maCharAttribs, p.aText.length, c.nIndex, nNew, typing);
    let restLen = p.aText.length + nNew;
    const made: OutlinerParagraph[] = parts.map((s, i) => {
      const aText = (i === 0 ? before : '') + s + (i === parts.length - 1 ? after : '');
      const [own, next] = i === parts.length - 1 ? [rest, [] as CharAttribList] : SplitAttribs(rest, restLen, aText.length);
      rest = next;
      restLen -= aText.length;
      // a new paragraph keeps the level and paragraph attributes of the one it was split from, and has its bullet again
      return i === 0 ? withText(p, aText, own) : this.normalise({ aText, nDepth: p.nDepth, maCharAttribs: own, ...(p.maParaAttribs ? { maParaAttribs: p.maParaAttribs } : {}) });
    });
    this.paragraphsMade(p, made);
    // an empty paragraph made keeps the attributes for typing
    if (parts.length > 1 && !after && !parts[parts.length - 1]) this.typing = typing;
    this.paras = [...this.paras.slice(0, c.nPara), ...made, ...this.paras.slice(c.nPara + 1)];
    const last = parts[parts.length - 1]!;
    this.caret = this.anchor = { nPara: c.nPara + parts.length - 1, nIndex: (parts.length === 1 ? c.nIndex : 0) + last.length };
    this.preferredX = null;
    if (bLines) this.lastChange = 'other';
    if (!(parts.length > 1 && !after && !last)) this.typing = null;
  }

  /** Called with the paragraphs a paragraph was split into (the outline's: a title split makes a slide). */
  protected paragraphsMade(_rOld: OutlinerParagraph, _rMade: OutlinerParagraph[]): void { /* nothing here */ }

  /** Inserts a field at the caret, replacing the selection (OutlinerView::InsertField). */
  insertField(rField: SvxFieldData): void {
    if (this.bReadOnly) return;
    this.snapshot('other');
    this.removeSelection();
    const c = this.caret, p = this.paras[c.nPara]!;
    const runs = InsertField(p.maCharAttribs, p.aText.length, c.nIndex, rField, this.typing ?? undefined);
    this.paras = this.paras.map((x, i) => (i === c.nPara ? withText(p, p.aText.slice(0, c.nIndex) + CH_FEATURE + p.aText.slice(c.nIndex), runs) : x));
    this.caret = this.anchor = { nPara: c.nPara, nIndex: c.nIndex + 1 };
    this.preferredX = null;
    this.typing = null;
  }

  /** Enter: a new paragraph at the caret, of the same level. */
  insertParagraph(): void { this.insertText('\n'); }
  /** Shift+Enter: a line break in the paragraph (EE_FEATURE_LINEBR). */
  insertLineBreak(): void { this.insertText(CH_LINEBR); }

  /** Backspace (or with bWord, the word before the caret). */
  deleteBackward(bWord = false): void {
    if (this.bReadOnly) return;
    if (!this.hasSelection()) {
      const to = bWord ? this.prevWord() : this.left();
      if (cmp(to, this.caret) === 0) return;
      this.anchor = to;
    }
    this.snapshot('other');
    this.removeSelection();
    this.preferredX = null;
  }
  /** Delete (or with bWord, to the start of the next word). */
  deleteForward(bWord = false): void {
    if (this.bReadOnly) return;
    if (!this.hasSelection()) {
      const to = bWord ? this.nextWord() : this.right();
      if (cmp(to, this.caret) === 0) return;
      this.anchor = to;
    }
    this.snapshot('other');
    this.removeSelection();
    this.preferredX = null;
  }

  /** Promote (-1) or demote (+1) the selected paragraphs, between the first and the ninth level. */
  changeLevel(nDelta: number): void {
    if (this.bReadOnly) return;
    const [a, b] = this.selection();
    // do not indent if there is no numeration enabled (OutlinerView::Indent)
    if (!this.bOutline && !this.paras.slice(a.nPara, b.nPara + 1).some((p) => p.nDepth >= 0)) return;
    this.snapshot('other');
    this.paras = this.paras.map((p, i) => {
      if (i < a.nPara || i > b.nPara || (p.nDepth === -1 && (!this.bOutline || nDelta < 0))) return p;
      // a level changed gets its bullet (OutlineView switches the bullet on with the level)
      return CleanParagraph({ ...p, nDepth: Math.min(8, Math.max(0, p.nDepth + nDelta)), bBulletState: undefined });
    });
    this.lastChange = null;
  }

  /** Moves the selected paragraphs one up (-1) or down (+1), the selection with them (OutlinerView::AdjustHeight, EditView::MoveParagraphs). */
  moveParagraphs(nDiff: number): void {
    if (this.bReadOnly) return;
    const [a, b] = this.selection();
    if (nDiff < 0 ? a.nPara === 0 : b.nPara >= this.paras.length - 1) return;
    this.snapshot('other');
    const l = [...this.paras];
    if (nDiff < 0) l.splice(b.nPara, 0, ...l.splice(a.nPara - 1, 1));
    else l.splice(a.nPara, 0, ...l.splice(b.nPara + 1, 1));
    this.paras = l;
    const n = nDiff < 0 ? -1 : 1;
    this.caret = { ...this.caret, nPara: this.caret.nPara + n };
    this.anchor = { ...this.anchor, nPara: this.anchor.nPara + n };
    this.lastChange = null;
  }

  // --- attributes (OutlinerView::SetAttribs, GetAttribs, RemoveAttribs) ---

  /** The selected part [nStart, nEnd) of each paragraph the selection touches. */
  private selectedRanges(): [number, number, number][] {
    const [a, b] = this.selection();
    const out: [number, number, number][] = [];
    for (let i = a.nPara; i <= b.nPara; i++) out.push([i, i === a.nPara ? a.nIndex : 0, i === b.nPara ? b.nIndex : this.paras[i]!.aText.length]);
    return out;
  }

  /**
   * The character items of the selection: those all its characters have alike (an item that
   * differs is undefined); without a selection those typed text gets.
   */
  charItems(): Readonly<EditCharItems> {
    if (!this.hasSelection()) return this.typing ?? GetInsertItems(this.paras[this.caret.nPara]!.maCharAttribs, this.caret.nIndex);
    let out: Record<string, unknown> | null = null;
    for (const [i, s, e] of this.selectedRanges()) {
      if (s === e) continue;
      const r = GetRangeItems(this.paras[i]!.maCharAttribs, s, e);
      if (!out) { out = { ...r }; continue; }
      for (const k of EDIT_CHAR_ITEMS) if (out[k] !== r[k]) delete out[k];
    }
    return (out ?? {}) as EditCharItems;
  }

  /**
   * Character items set on the selection, each run's items mapped by a function of them and its
   * paragraph (Grow and Shrink); without a selection, on what is typed next.
   */
  setCharItems(fn: Readonly<EditCharItems> | ((r: Readonly<EditCharItems>, nPara: number) => EditCharItems)): void {
    const map = typeof fn === 'function' ? fn : (r: Readonly<EditCharItems>) => ({ ...r, ...fn });
    if (!this.hasSelection()) { this.typing = map(this.charItems(), this.caret.nPara); return; }
    this.snapshot('other');
    // the snapshot keeps the old array
    this.paras = [...this.paras];
    const caret = this.caret, anchor = this.anchor;
    for (const [i, s, e] of this.selectedRanges()) {
      const p = this.paras[i]!;
      let runs = p.maCharAttribs ?? [];
      // each part of the range with the items its characters have
      for (let k = s; k < e;) {
        const r = GetCharItems(runs, k);
        let n = k + 1;
        while (n < e && GetCharItems(runs, n) === r) n++;
        runs = SetAttribs(RemoveCharAttribs(runs, p.aText.length, k, n), p.aText.length, k, n, map(r, i));
        k = n;
      }
      this.paras[i] = withText(p, p.aText, runs);
    }
    this.caret = caret; this.anchor = anchor;
    this.lastChange = null;
  }

  /** The paragraph attributes of the first selected paragraph. */
  paraItems(): EditParaItems { return this.paras[this.selection()[0].nPara]!.maParaAttribs ?? {}; }

  /** Paragraph attributes set on the selected paragraphs (or the caret's). */
  setParaItems(r: EditParaItems): void {
    if (this.bReadOnly) return;
    this.snapshot('other');
    const [a, b] = this.selection();
    this.paras = this.paras.map((p, i) => (i < a.nPara || i > b.nPara ? p : CleanParagraph({ ...p, maParaAttribs: { ...p.maParaAttribs, ...r } })));
    this.lastChange = null;
  }

  /**
   * Format > Clear Direct Formatting (SetAttributes with an empty set, replacing all): the
   * character attributes of the selection and the paragraph attributes of its paragraphs removed.
   */
  clearAttribs(): void {
    if (this.bReadOnly) return;
    this.typing = null;
    this.snapshot('other');
    const ranges = this.selectedRanges();
    this.paras = [...this.paras];
    for (const [i, s, e] of ranges) {
      const p = this.paras[i]!;
      this.paras[i] = CleanParagraph({ ...p, maCharAttribs: RemoveCharAttribs(p.maCharAttribs, p.aText.length, s, e), maParaAttribs: undefined });
    }
    this.lastChange = null;
  }

  /** The selected paragraphs changed by a function (the bullets and numbering of outlvw.cxx), as one step. */
  changeParagraphs(fn: (rParas: readonly OutlinerParagraph[], nStart: number, nEnd: number) => OutlinerParagraph[]): void {
    if (this.bReadOnly) return;
    const [a, b] = this.selection();
    this.snapshot('other');
    this.paras = fn(this.paras, a.nPara, b.nPara);
    this.lastChange = null;
  }

  /** Changes the case of the selection, or of the word (or the sentence) at the caret, as one step (ImpEditEngine::TransliterateText). */
  transliterate(eMode: TransliterationFlags): void {
    if (this.bReadOnly) return;
    const caret = this.caret, anchor = this.anchor;
    let [a, b] = this.selection();
    if (!this.hasSelection()) {
      const text = this.paras[a.nPara]!.aText;
      const seg = [...new Intl.Segmenter(undefined, { granularity: eMode === TransliterationFlags.SENTENCE_CASE ? 'sentence' : 'word' }).segment(text)];
      const s = seg.find((x) => x.index <= a.nIndex && a.nIndex < x.index + x.segment.length && x.segment.trim()) ?? seg.find((x) => x.index + x.segment.length === a.nIndex);
      if (!s) return;
      a = { nPara: a.nPara, nIndex: s.index };
      b = { nPara: a.nPara, nIndex: s.index + s.segment.length };
    }
    const bWasForward = cmp(caret, anchor) >= 0;
    this.lastChange = null;
    this.snapshot('other');
    const n = this.undoStack.length;
    let nEnd = b.nIndex;
    for (let i = b.nPara; i >= a.nPara; i--) {
      const text = this.paras[i]!.aText;
      for (const x of TransliterateText(text, i === a.nPara ? a.nIndex : 0, i === b.nPara ? b.nIndex : text.length, eMode)) {
        const p = this.paras[i]!;
        // the attributes stay with their characters; where the length changes the new text gets those of the first
        if (x.aNewText.length === x.nLen) {
          this.paras = [...this.paras];
          this.paras[i] = withText(p, p.aText.slice(0, x.nStart) + x.aNewText + p.aText.slice(x.nStart + x.nLen), p.maCharAttribs ?? []);
        } else {
          this.setSelection({ nPara: i, nIndex: x.nStart }, { nPara: i, nIndex: x.nStart + x.nLen });
          this.insertText(x.aNewText);
          if (i === b.nPara) nEnd += x.aNewText.length - x.nLen;
        }
      }
    }
    this.undoStack.length = n;
    this.lastChange = null;
    if (cmp(caret, anchor) === 0) { this.caret = this.anchor = { nPara: caret.nPara, nIndex: Math.min(caret.nIndex, this.paras[caret.nPara]!.aText.length) }; return; }
    const e = { nPara: b.nPara, nIndex: nEnd };
    [this.anchor, this.caret] = bWasForward ? [a, e] : [e, a];
  }

  // --- URL fields (OutlinerView::GetFieldAtSelection, InsertField) ---

  /** The URL field at the caret, or the one a selection is in. */
  fieldAtCaret(): { nPara: number; nStart: number; nEnd: number; aURL: string; aText: string } | null {
    const [a, b] = this.selection();
    if (a.nPara !== b.nPara) return null;
    const p = this.paras[a.nPara]!;
    const f = FindField(p.maCharAttribs, a.nIndex);
    return f && b.nIndex <= f.nEnd && (this.hasSelection() ? b.nIndex > f.nStart : true) ? { nPara: a.nPara, ...f, aText: p.aText.slice(f.nStart, f.nEnd) } : null;
  }
  /** Selects the URL field at the caret (SelectFieldAtCursor). */
  selectField(): boolean {
    const f = this.fieldAtCaret();
    if (!f) return false;
    this.setSelection({ nPara: f.nPara, nIndex: f.nStart }, { nPara: f.nPara, nIndex: f.nEnd });
    return true;
  }
  /** Inserts a URL field with its text, in place of the selection or of the field at the caret; the caret goes behind it. */
  insertURLField(aURL: string, aText: string): void {
    if (this.bReadOnly) return;
    this.selectField();
    this.lastChange = null;
    const [a] = this.selection();
    const n = this.undoStack.length;
    const r = { ...this.charItems() };
    const text = aText.replace(/[\r\n\v]+/g, ' ');
    if (text !== this.selectedText() || !this.hasSelection()) {
      this.insertText(text);
      // the text and its field are one step
      this.setSelection(a, { nPara: a.nPara, nIndex: a.nIndex + text.length });
      this.setCharItems({ ...r, EE_FEATURE_URLFIELD: aURL });
      this.undoStack.length = Math.min(this.undoStack.length, n + 1);
    } else this.setCharItems({ EE_FEATURE_URLFIELD: aURL });
    this.setCaret({ nPara: a.nPara, nIndex: a.nIndex + text.length }, false);
  }
  /** Removes the URL field at the caret, its text stays (SID_REMOVE_HYPERLINK). */
  removeField(): boolean {
    if (this.bReadOnly) return false;
    const caret = this.caret, anchor = this.anchor;
    if (!this.selectField()) return false;
    this.setCharItems({ EE_FEATURE_URLFIELD: undefined });
    this.caret = caret; this.anchor = anchor;
    return true;
  }
}
