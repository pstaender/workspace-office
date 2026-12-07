// The text of the presentation object being edited (the OutlinerView of Impress's text edit): its
// paragraphs with their levels, the caret and the selection, and what typing, deleting, moving
// and changing the level do to them. The slide view paints it on the canvas and feeds it the keys;
// the edit's own undo (Ctrl+Z while editing) steps back through its changes, and ending the edit
// puts the paragraphs into the object as one undo action of the document.
import type { OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';

/** A position in the text: a paragraph and the index of a character in it. */
export interface TextPos { nPara: number; nIndex: number }

interface Snapshot { paras: OutlinerParagraph[]; caret: TextPos; anchor: TextPos }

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
  private lastChange: 'type' | 'other' | null = null;

  constructor(paras: readonly OutlinerParagraph[], bOutline: boolean) {
    this.bOutline = bOutline;
    this.paras = paras.length ? paras.map((p) => this.normalise(p)) : [this.normalise({ aText: '', nDepth: 0 })];
    this.setCaret(this.end(), false);
  }

  private normalise(p: OutlinerParagraph): OutlinerParagraph {
    if (!this.bOutline) return { aText: p.aText, nDepth: -1 };
    const nDepth = Math.max(0, p.nDepth);
    return p.bBulletState === false ? { aText: p.aText, nDepth, bBulletState: false } : { aText: p.aText, nDepth };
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
    if (a.nPara === b.nPara) return this.paras[a.nPara]!.aText.slice(a.nIndex, b.nIndex);
    const out = [this.paras[a.nPara]!.aText.slice(a.nIndex)];
    for (let i = a.nPara + 1; i < b.nPara; i++) out.push(this.paras[i]!.aText);
    out.push(this.paras[b.nPara]!.aText.slice(0, b.nIndex));
    return out.join('\n');
  }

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
  }
  selectAll(): void { this.anchor = { nPara: 0, nIndex: 0 }; this.caret = this.end(); this.preferredX = null; }
  /** Selects the word at a position (a double click). */
  selectWord(p: TextPos): void {
    const t = this.paras[p.nPara]!.aText;
    const { starts, ends } = wordStarts(t);
    const k = starts.findIndex((s, i) => s <= p.nIndex && p.nIndex <= ends[i]!);
    if (k < 0) { this.setCaret(p, false); return; }
    this.anchor = { nPara: p.nPara, nIndex: starts[k]! };
    this.caret = { nPara: p.nPara, nIndex: ends[k]! };
  }
  /** Selects the paragraph at a position (a triple click). */
  selectParagraph(nPara: number): void {
    this.anchor = { nPara, nIndex: 0 };
    this.caret = { nPara, nIndex: this.paras[nPara]!.aText.length };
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

  private snapshot(kind: 'type' | 'other'): void {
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
    return true;
  }
  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.undoStack.push({ paras: this.paras, caret: this.caret, anchor: this.anchor });
    ({ paras: this.paras, caret: this.caret, anchor: this.anchor } = s);
    this.lastChange = null;
    this.preferredX = null;
    return true;
  }

  /** The selection removed (without an undo step of its own); the caret where it began. */
  private removeSelection(): void {
    if (!this.hasSelection()) return;
    const [a, b] = this.selection();
    const first = this.paras[a.nPara]!, last = this.paras[b.nPara]!;
    const joined = { ...first, aText: first.aText.slice(0, a.nIndex) + last.aText.slice(b.nIndex) };
    this.paras = [...this.paras.slice(0, a.nPara), joined, ...this.paras.slice(b.nPara + 1)];
    this.caret = this.anchor = a;
  }

  /** Types a text at the caret, replacing the selection; a line break in it starts a new paragraph (a paste). */
  insertText(text: string): void {
    text = text.replace(/\r\n?/g, '\n');
    if (!text) return;
    const bLines = text.includes('\n');
    this.snapshot(bLines || this.hasSelection() ? 'other' : 'type');
    this.removeSelection();
    const parts = text.split('\n');
    const c = this.caret;
    const p = this.paras[c.nPara]!;
    const before = p.aText.slice(0, c.nIndex), after = p.aText.slice(c.nIndex);
    const made: OutlinerParagraph[] = parts.map((s, i) => ({ ...p, aText: (i === 0 ? before : '') + s + (i === parts.length - 1 ? after : '') }));
    // a new paragraph keeps the level of the one it was split from, and has its bullet again
    for (let i = 1; i < made.length; i++) made[i] = this.normalise({ aText: made[i]!.aText, nDepth: p.nDepth });
    this.paras = [...this.paras.slice(0, c.nPara), ...made, ...this.paras.slice(c.nPara + 1)];
    const last = parts[parts.length - 1]!;
    this.caret = this.anchor = { nPara: c.nPara + parts.length - 1, nIndex: (parts.length === 1 ? c.nIndex : 0) + last.length };
    this.preferredX = null;
    if (bLines) this.lastChange = 'other';
  }

  /** Enter: a new paragraph at the caret, of the same level. */
  insertParagraph(): void { this.insertText('\n'); }

  /** Backspace (or with bWord, the word before the caret). */
  deleteBackward(bWord = false): void {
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
    if (!this.bOutline) return;
    this.snapshot('other');
    const [a, b] = this.selection();
    this.paras = this.paras.map((p, i) => {
      if (i < a.nPara || i > b.nPara) return p;
      // a level changed gets its bullet (OutlineView switches the bullet on with the level)
      return { aText: p.aText, nDepth: Math.min(8, Math.max(0, p.nDepth + nDelta)) };
    });
    this.lastChange = null;
  }
}
