// The input line showing the text with its formatting (font, bold, italic, lines, colour; not the
// size): an editable element in place of the plain text field, over the same input (c.edit), whose
// character attribute runs it shows. The browser edits the element's text; the runs follow it
// (RemapRuns), and the element is built anew only when it does not show them already, so that input
// methods and the caret are left alone.
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import type { Controller } from '../controller.ts';
import { TextParts, type TextPart } from '../inputline.ts';
import type { TextRun } from '../richtext.ts';
import { t } from '@shell/i18n.ts';
import { IsFormulaText } from '@lo/sc/source/ui/app/inputhdl.ts';
import type { FormulaAssist } from './FormulaAssist.tsx';

/** Whether the browser has editable elements that take plain text only (else formatting is kept out by hand). */
const PLAIN_ONLY = (() => { try { const d = document.createElement('div'); d.contentEditable = 'plaintext-only'; return d.contentEditable === 'plaintext-only'; } catch { return false; } })();

const isBreak = (n: Node | null) => n instanceof HTMLBRElement;

/** Whether the element shows these parts already. */
function shows(el: HTMLElement, parts: readonly TextPart[], bBreak: boolean): boolean {
  const nodes = [...el.childNodes];
  const last = nodes[nodes.length - 1] ?? null;
  if (isBreak(last) !== bBreak) return false;
  if (bBreak) nodes.pop();
  return nodes.length === parts.length && nodes.every((n, i) => n instanceof HTMLElement && n.dataset.css === parts[i]!.css && n.textContent === parts[i]!.text && !n.querySelector('*'));
}

function build(el: HTMLElement, parts: readonly TextPart[], bBreak: boolean): void {
  const nodes: Node[] = parts.map((p) => {
    const s = document.createElement('span');
    s.dataset.css = p.css;
    s.style.cssText = p.css;
    s.textContent = p.text;
    return s;
  });
  // A line break at the end shows its empty line only with something after it.
  if (bBreak) nodes.push(document.createElement('br'));
  el.replaceChildren(...nodes);
}

/** The selection within the element, in characters of its text. */
function selectionIn(el: HTMLElement): { nStart: number; nEnd: number } | null {
  const s = getSelection();
  if (!s?.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
  const to = (n: Node, o: number) => { const q = document.createRange(); q.setStart(el, 0); q.setEnd(n, o); return q.toString().length; };
  return { nStart: to(r.startContainer, r.startOffset), nEnd: to(r.endContainer, r.endOffset) };
}

/** The place of a character in the element: at a part's end rather than the next one's start, whose text typing extends. */
function placeOf(el: HTMLElement, n: number): [Node, number] {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Node | null = null;
  for (let x = w.nextNode(); x; x = w.nextNode()) {
    const len = x.textContent!.length;
    if (n <= len) return [x, n];
    n -= len;
    last = x;
  }
  return last ? [last, last.textContent!.length] : [el, 0];
}

function select(el: HTMLElement, nStart: number, nEnd: number): void {
  const a = placeOf(el, nStart), b = placeOf(el, nEnd);
  getSelection()?.setBaseAndExtent(a[0], a[1], b[0], b[1]);
}

/** Scrolls the caret into the line: the browser does so only for its own edits. */
function showCaret(el: HTMLElement): void {
  const s = getSelection();
  if (!s?.rangeCount || !el.contains(s.focusNode)) return;
  const r = document.createRange();
  r.setStart(s.focusNode!, s.focusOffset);
  const c = r.getClientRects()[0], b = el.getBoundingClientRect();
  if (!c) return;
  if (c.left < b.left + 6) el.scrollLeft -= b.left + 6 - c.left;
  else if (c.right > b.right - 6) el.scrollLeft += c.right - b.right + 6;
  if (c.top < b.top + 3) el.scrollTop -= b.top + 3 - c.top;
  else if (c.bottom > b.bottom - 3) el.scrollTop += c.bottom - b.bottom + 3;
}

interface Step { text: string; runs: TextRun[]; selStart: number; selEnd: number }

export function RichInputLine({ c, lineRef, expanded, assist, onKeyDown }: {
  c: Controller; lineRef: RefObject<HTMLElement | null>; expanded: boolean; assist: FormulaAssist;
  onKeyDown: (ev: ReactKeyboardEvent<HTMLElement>) => void;
}) {
  const composing = useRef(false);
  // The input's own undo: building the element anew empties the browser's.
  // (nTyped: the caret after a character typed, whose word goes on there)
  const history = useRef<{ edit: unknown; steps: Step[]; at: number; nTyped: number }>({ edit: null, steps: [], at: 0, nTyped: -1 });

  // The input's selection the element has or had: the element's own is changed only when the input's
  // moved away from it (a reference picked, undo), never back to one the user has just left, which
  // a rendering before the browser's selectionchange event would do.
  const synced = useRef<{ nStart: number; nEnd: number } | null>(null);
  const byPointer = useRef(false);
  /** Takes the element's selection into the input; true when it changed. */
  const takeSelection = (el: HTMLElement): boolean => {
    const e = c.edit;
    if (!e || e.where !== 'bar' || composing.current || document.activeElement !== el || el.textContent !== e.text) return false;
    const k = synced.current;
    if (!k || k.nStart !== e.selStart || k.nEnd !== e.selEnd) return false; // the input's is newer
    const n = selectionIn(el);
    if (!n || (n.nStart === e.selStart && n.nEnd === e.selEnd)) return false;
    e.selStart = n.nStart;
    e.selEnd = n.nEnd;
    e.refSel = null;
    synced.current = n;
    return true;
  };

  useLayoutEffect(() => {
    const el = lineRef.current;
    if (!el || composing.current) return;
    const { text, runs, aCell, rBackground } = c.inputLineRich();
    const bFormula = IsFormulaText(text);
    el.classList.toggle('formula', bFormula);
    const parts: TextPart[] = !text ? [] : bFormula ? [{ text, css: '' }] : TextParts(text, runs, aCell, rBackground);
    const bBreak = text.endsWith('\n');
    const bBuilt = !shows(el, parts, bBreak);
    if (bBuilt) build(el, parts, bBreak);
    // an empty line's caret, and the first character typed, already have the cell's font
    el.style.font = bFormula ? '' : c.inputLineFont();

    const e = c.edit;
    const h = history.current;
    if (h.edit !== e) history.current = { edit: e, steps: e ? [{ text: e.text, runs: e.runs, selStart: e.selStart, selEnd: e.selEnd }] : [], at: 0, nTyped: -1 };
    else if (e) {
      const cur = h.steps[h.at]!;
      if (cur.text !== e.text || cur.runs !== e.runs) {
        const step: Step = { text: e.text, runs: e.runs, selStart: e.selStart, selEnd: e.selEnd };
        // a word typed is one step
        const n = e.selStart;
        const bTyping = n > 0 && !/\s/.test(e.text[n - 1]!) && e.text.slice(0, n - 1) + e.text.slice(n) === cur.text;
        if (bTyping && h.nTyped === n - 1 && h.at > 0) h.steps.splice(h.at, Infinity, step);
        else { h.steps.splice(h.at + 1, Infinity, step); h.at++; }
        h.nTyped = bTyping ? n : -1;
      } else { cur.selStart = e.selStart; cur.selEnd = e.selEnd; }
    }

    if (e?.where === 'bar' && document.activeElement === el) {
      const k = synced.current;
      if (bBuilt || !k || k.nStart !== e.selStart || k.nEnd !== e.selEnd) {
        const s = selectionIn(el);
        if (!s || s.nStart !== e.selStart || s.nEnd !== e.selEnd) select(el, e.selStart, e.selEnd);
        synced.current = { nStart: e.selStart, nEnd: e.selEnd };
      }
      showCaret(el);
    } else {
      synced.current = null;
      if (!e) { el.scrollLeft = 0; el.scrollTop = 0; }
    }
  });

  const step = (n: number) => {
    const h = history.current;
    const s = h.steps[h.at + n];
    if (!s || h.edit !== c.edit) return;
    h.at += n;
    h.nTyped = -1;
    c.restoreEdit(s.text, s.runs, s.selStart, s.selEnd);
  };
  const replaceSelection = (text: string) => {
    const e = c.edit;
    if (e) c.setEditText(e.text.slice(0, e.selStart) + text + e.text.slice(e.selEnd), e.selStart + text.length);
  };
  const live = useRef({ step, takeSelection });
  live.current = { step, takeSelection };

  useEffect(() => {
    const el = lineRef.current!;
    const beforeInput = (ev: InputEvent) => {
      if (ev.inputType === 'historyUndo' || ev.inputType === 'historyRedo') { ev.preventDefault(); live.current.step(ev.inputType === 'historyUndo' ? -1 : 1); }
      else if (ev.inputType.startsWith('format')) ev.preventDefault();
    };
    // React's onSelect knows no plain text elements.
    const selection = () => { if (live.current.takeSelection(el)) c.notify(); }; // the toolbar shows the selection's formatting
    el.addEventListener('beforeinput', beforeInput);
    document.addEventListener('selectionchange', selection);
    return () => { el.removeEventListener('beforeinput', beforeInput); document.removeEventListener('selectionchange', selection); };
  }, [c, lineRef]);

  const input = (el: HTMLElement, bTyped: boolean) => {
    const text = el.textContent ?? '';
    const s = selectionIn(el) ?? { nStart: text.length, nEnd: text.length };
    synced.current = s;
    if (!c.edit) c.startEdit(text, 'bar', s.nStart); else c.setEditText(text, s.nStart, s.nEnd, bTyped);
    if (IsFormulaText(text)) assist.update(text, s.nStart); else assist.close();
  };

  return (
    <div ref={lineRef as RefObject<HTMLDivElement | null>} className={`input-line rich${expanded ? ' expanded' : ''}`} data-testid="input-line"
      role="textbox" aria-multiline="true" aria-label={t('calc.inputLine')} tabIndex={0} spellCheck={false}
      contentEditable={PLAIN_ONLY ? 'plaintext-only' : true} suppressContentEditableWarning
      onPointerDown={() => { byPointer.current = true; }}
      onPointerUp={() => { byPointer.current = false; }}
      onFocus={() => {
        if (!c.edit) c.startEdit(undefined, 'bar'); else if (c.edit.where !== 'bar') { c.edit.where = 'bar'; c.notify(); }
        // a click places the caret, any other focus takes the input's
        synced.current = byPointer.current && c.edit ? { nStart: c.edit.selStart, nEnd: c.edit.selEnd } : null;
        byPointer.current = false;
      }}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={(ev) => { composing.current = false; input(ev.currentTarget, true); }}
      onInput={(ev) => { if (!composing.current) input(ev.currentTarget, (ev.nativeEvent as InputEvent).inputType === 'insertText'); }}
      onPaste={(ev) => { ev.preventDefault(); takeSelection(ev.currentTarget); replaceSelection(ev.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')); }}
      onDrop={(ev) => ev.preventDefault()}
      onBlur={() => assist.close()}
      onKeyDown={(ev) => {
        takeSelection(ev.currentTarget);
        const mod = (ev.ctrlKey || ev.metaKey) && !ev.altKey;
        if (mod && ev.code === 'KeyZ') { ev.preventDefault(); step(ev.shiftKey ? 1 : -1); return; }
        if (mod && ev.code === 'KeyY') { ev.preventDefault(); step(1); return; }
        onKeyDown(ev);
      }} />
  );
}
