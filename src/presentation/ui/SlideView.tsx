// The edit view (DrawViewShell's window): the current slide painted on a canvas, fitted into the
// window and zoomed. A click into a text object starts editing it (as a click into a placeholder
// does in Impress), the caret where it was clicked; Escape or a click outside ends it. The edited
// text, its selection and caret are painted on the canvas as well (src/presentation/textedit.ts
// holds them); the keyboard's target is a hidden text input at the caret, as in Writer, which
// also shows what an input method composes. In an outline Tab and Shift+Tab (and Promote and
// Demote) change the paragraphs' level.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Controller } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { isMac } from '@shell/ui/labels.ts';
import { caretX, hitObject, indexAtX, layoutText, lineOf, paintSlide, positionAt, type TextLayout } from '../render.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import type { SlideTextEdit, TextPos } from '../textedit.ts';
import { t } from '@shell/i18n.ts';

/** The slide's scale (CSS pixels per 1/100 mm) and its position in the window. */
export function slideFit(c: Controller): { scale: number; x: number; y: number } {
  const p = c.slide(), M = Controller.VIEW_MARGIN, { w, h } = c.viewSize;
  const scale = c.viewZoom() * Controller.PX_PER_MM100;
  return { scale, x: Math.max(M, (w - p.GetWidth() * scale) / 2), y: Math.max(M, (h - p.GetHeight() * scale) / 2) };
}

/** The caret's blink interval, ms (as the system's default). */
const BLINK_MS = 530;
/** Clicks this close in time and place count as a double or triple click. */
const MULTI_CLICK_MS = 500;

export function SlideView({ c, version }: { c: Controller; version: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const caretOn = useRef(true);
  const focused = useRef(false);
  const composing = useRef(false);
  const clicks = useRef({ n: 0, at: 0, x: 0, y: 0 });
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => { c.viewSize = { w: el.clientWidth, h: el.clientHeight }; c.notify(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [c]);

  useEffect(() => {
    c.focusEditor = () => (input.current ?? wrap.current)?.focus({ preventScroll: true });
    // the start-up's focusEditor may come before the first render: the view takes the focus nobody has
    if (document.activeElement === document.body) c.focusEditor();
    return () => { c.focusEditor = () => {}; };
  }, [c]);

  const p = c.slide();
  const fit = slideFit(c);
  const contentW = Math.max(c.viewSize.w, p.GetWidth() * fit.scale + 2 * Controller.VIEW_MARGIN);
  const contentH = Math.max(c.viewSize.h, p.GetHeight() * fit.scale + 2 * Controller.VIEW_MARGIN);
  const pEdited = c.editedObject();
  const edit = c.textEdit?.edit ?? null;

  /** The edited object's text laid out (relative to its frame). */
  const layout = (o: SdrObject, e: SlideTextEdit): TextLayout => layoutText(c.measurer, c.doc, c.slide(), o, e.paras);

  /** Paints the slide at the device's resolution (through the ref, not state: it runs after every edit and blink). */
  const paint = () => {
    const cv = canvas.current;
    if (!cv) return;
    const pg = c.slide(), f = slideFit(c);
    const dpr = window.devicePixelRatio || 1;
    const w = Math.ceil(pg.GetWidth() * f.scale), h = Math.ceil(pg.GetHeight() * f.scale);
    if (cv.width !== Math.ceil(w * dpr) || cv.height !== Math.ceil(h * dpr)) {
      cv.width = Math.ceil(w * dpr);
      cv.height = Math.ceil(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
    }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr * f.scale, 0, 0, dpr * f.scale, 0, 0);
    const e = c.textEdit?.edit;
    paintSlide(ctx, c.measurer, c.doc, pg, {
      bEditView: true, pEdited: c.editedObject(),
      edit: e ? { paras: e.paras, caret: e.caret, anchor: e.anchor, bCaret: caretOn.current && focused.current && !composing.current } : null,
    });
  };

  useLayoutEffect(paint);

  // the caret blinks while the text has the focus
  useEffect(() => {
    if (!edit) return;
    const id = setInterval(() => { caretOn.current = !caretOn.current; paint(); }, BLINK_MS);
    return () => clearInterval(id);
  }, [edit]); // eslint-disable-line react-hooks/exhaustive-deps

  /** After a change or a move: the caret shown at once, the view and the menus updated. */
  const moved = () => { caretOn.current = true; c.notify(); };

  // the input takes the focus when an edit starts
  const editedKey = c.textEdit ? `${c.textEdit.nPage}/${c.textEdit.nObj}` : '';
  useLayoutEffect(() => {
    if (editedKey) input.current?.focus({ preventScroll: true });
  }, [editedKey]);

  // what the caret is in, for a screen reader: the paragraph, or the selection
  useEffect(() => {
    const el = status.current;
    if (!el) return;
    const msg = !edit ? '' : edit.hasSelection() ? `${t('presentation.selected')} ${edit.selectedText()}` : edit.paras[edit.caret.nPara]?.aText || t('presentation.blank');
    if (el.textContent !== msg) el.textContent = msg;
  });

  /** A point of the window as a point of the slide (1/100 mm). */
  const toSlide = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / fit.scale, y: (e.clientY - r.top) / fit.scale };
  };

  /** The text position at a point of the window, in the edited object. */
  const positionAtPoint = (o: SdrObject, e: SlideTextEdit, pt: { clientX: number; clientY: number }): TextPos => {
    const { x, y } = toSlide(pt);
    const r = o.GetLogicRect();
    return positionAt(c.measurer, layout(o, e), e.paras, x - r.Left(), y - r.Top());
  };

  const onMouseDown = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    // the scroll bars are inside the view's box but outside its client area
    const w = wrap.current!, wr = w.getBoundingClientRect();
    if (e.clientX - wr.left >= w.clientWidth || e.clientY - wr.top >= w.clientHeight) return;
    e.preventDefault();
    const now = performance.now(), k = clicks.current;
    k.n = k.n > 0 && now - k.at < MULTI_CLICK_MS && Math.abs(e.clientX - k.x) < 4 && Math.abs(e.clientY - k.y) < 4 ? k.n + 1 : 1;
    k.at = now; k.x = e.clientX; k.y = e.clientY;
    const { x, y } = toSlide(e);
    const o = hitObject(c.slide(), x, y);
    if (!o) { c.endTextEdit(); wrap.current?.focus({ preventScroll: true }); return; }
    const bSame = o === c.editedObject();
    if (!bSame) c.beginTextEdit(o);
    const te = c.textEdit?.edit;
    if (!te) return;
    input.current?.focus({ preventScroll: true });
    const pos = positionAtPoint(o, te, e);
    if (k.n === 2) te.selectWord(pos);
    else if (k.n >= 3) te.selectParagraph(pos.nPara);
    else te.setCaret(pos, e.shiftKey && bSame);
    moved();
    // dragging selects
    if (k.n > 1) return;
    const onMove = (ev: MouseEvent) => {
      const cur = c.textEdit?.edit;
      if (!cur || c.editedObject() !== o) return;
      cur.setCaret(positionAtPoint(o, cur, ev), true);
      moved();
    };
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  /** The keys of the text edit (OutlinerView::PostKeyEvent): typing comes through the input. */
  const onEditKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    // a key between two clicks makes them two single clicks
    clicks.current.n = 0;
    if (composing.current || e.nativeEvent.isComposing) return;
    const te = c.textEdit?.edit;
    const o = c.editedObject();
    if (!te || !o) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const wordMod = isMac ? e.altKey : e.ctrlKey;
    const ext = e.shiftKey;
    /** A position on the line above (-1) or below (+1) the caret's, keeping to its x. */
    const vertical = (nDir: number): TextPos => {
      const lay = layout(o, te);
      const l = lineOf(lay, te.caret);
      const i = l ? lay.lines.indexOf(l) : -1;
      const x = te.preferredX ?? (l ? caretX(c.measurer, l, te.caret.nIndex, te.paras[l.nPara]!.aText) : 0);
      te.preferredX = x;
      const to = lay.lines[i + nDir];
      if (!to) return nDir < 0 ? { nPara: 0, nIndex: 0 } : te.end();
      return { nPara: to.nPara, nIndex: indexAtX(c.measurer, to, x, te.paras[to.nPara]!.aText) };
    };
    /** The start or end of the caret's line (at a wrap, the end is before the space it breaks at). */
    const lineEdge = (bEnd: boolean): TextPos => {
      const l = lineOf(layout(o, te), te.caret);
      if (!l) return te.caret;
      if (!bEnd) return { nPara: l.nPara, nIndex: l.nStart };
      const bLast = l.nEnd >= te.paras[l.nPara]!.aText.length;
      return { nPara: l.nPara, nIndex: bLast ? l.nEnd : Math.max(l.nStart, l.nEnd - 1) };
    };
    const go = (to: TextPos, bKeepX = false) => { te.setCaret(to, ext, bKeepX); };
    let handled = true;
    switch (e.key) {
      case 'Escape': c.endTextEdit(); wrap.current?.focus({ preventScroll: true }); e.preventDefault(); return;
      case 'ArrowLeft':
        if (isMac && e.metaKey) go(lineEdge(false));
        else if (wordMod) go(te.prevWord());
        else if (te.hasSelection() && !ext) go(te.selection()[0]);
        else go(te.left());
        break;
      case 'ArrowRight':
        if (isMac && e.metaKey) go(lineEdge(true));
        else if (wordMod) go(te.nextWord());
        else if (te.hasSelection() && !ext) go(te.selection()[1]);
        else go(te.right());
        break;
      case 'ArrowUp': if (isMac && e.metaKey) go({ nPara: 0, nIndex: 0 }); else go(vertical(-1), true); break;
      case 'ArrowDown': if (isMac && e.metaKey) go(te.end()); else go(vertical(1), true); break;
      case 'Home': if (mod) go({ nPara: 0, nIndex: 0 }); else go(lineEdge(false)); break;
      case 'End': if (mod) go(te.end()); else go(lineEdge(true)); break;
      case 'Backspace': if (e.altKey && !isMac) { handled = false; break; } te.deleteBackward(wordMod); break;
      case 'Delete': te.deleteForward(wordMod); break;
      case 'Enter': if (mod || e.altKey) { handled = false; break; } te.insertParagraph(); break;
      case 'Tab':
        if (mod || e.altKey) { handled = false; break; }
        if (te.bOutline) te.changeLevel(e.shiftKey ? -1 : 1);
        else if (!e.shiftKey) te.insertText('\t');
        break;
      default: handled = false;
    }
    if (handled) { e.preventDefault(); moved(); return; }
    if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyA') { e.preventDefault(); te.selectAll(); moved(); return; }
    // the clipboard keys stay native: the input's copy, cut and paste events do them
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
    // other keys with a modifier run their commands (Undo and Redo the edit's own)
    if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) {
      const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
      if (cmd && dispatch(c, cmd)) e.preventDefault();
      else if (cmd === '.uno:Save') e.preventDefault();
    }
  };

  /** What was typed into the input goes into the text (after a composition ends). */
  const commitInput = () => {
    const el = input.current;
    if (!el || composing.current || !el.value) return;
    const text = el.value;
    el.value = '';
    c.textEdit?.edit.insertText(text);
    moved();
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    clicks.current.n = 0;
    if (c.dialog || c.textEdit) return;
    const mod = e.ctrlKey || e.metaKey;
    // Enter or F2 edits the slide's first text object (the title)
    if ((e.key === 'Enter' || e.key === 'F2') && !mod && !e.altKey) {
      const o = [...c.slide()].find((x) => x.IsTextObj());
      if (o) { e.preventDefault(); c.beginTextEdit(o); }
      return;
    }
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
    if (!mod && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) { e.preventDefault(); dispatch(c, '.uno:PreviousPage'); return; }
    if (!mod && !e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) { e.preventDefault(); dispatch(c, '.uno:NextPage'); return; }
    if (!mod && !e.altKey && e.key === 'Home') { e.preventDefault(); dispatch(c, '.uno:FirstSlide'); return; }
    if (!mod && !e.altKey && e.key === 'End') { e.preventDefault(); dispatch(c, '.uno:LastSlide'); return; }
    const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (cmd && dispatch(c, cmd)) e.preventDefault();
    else if (cmd === '.uno:Save') e.preventDefault();
  };

  // the input at the caret, so that an input method's window opens there
  let inputBox: React.CSSProperties | null = null;
  if (pEdited && edit) {
    const r = pEdited.GetLogicRect();
    const l = lineOf(layout(pEdited, edit), edit.caret);
    const x = l ? caretX(c.measurer, l, edit.caret.nIndex, edit.paras[l.nPara]!.aText) : 0;
    const size = l ? l.font.size * fit.scale : 16;
    inputBox = {
      left: fit.x + (r.Left() + x) * fit.scale,
      top: fit.y + (r.Top() + (l ? l.y - l.ascent : 0)) * fit.scale,
      height: l ? (l.ascent + l.descent) * fit.scale : 20,
      fontSize: `${size}px`,
      fontFamily: l?.font.family,
    };
  }

  const kind = pEdited ? c.slide().GetPresObjKind(pEdited) : null;
  return (
    <div ref={wrap} className="slide-view" tabIndex={0} role="application" aria-label={t('presentation.slideView', { n: c.curPage + 1 })}
      data-testid="slide-view" onKeyDown={onKeyDown} onMouseDown={onMouseDown}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      <div className="slide-scroll" style={{ width: contentW, height: contentH }}>
        <canvas ref={canvas} className="slide-canvas" data-testid="slide-canvas" style={{ left: fit.x, top: fit.y }} />
        {inputBox && (
          <textarea ref={input} className="text-input" data-testid="text-editor" style={inputBox}
            aria-label={kind === PresObjKind.Title ? t('presentation.editTitle') : kind === PresObjKind.Outline ? t('presentation.editOutline') : t('presentation.editText')}
            autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
            onKeyDown={onEditKeyDown}
            onInput={commitInput}
            onFocus={() => { focused.current = true; caretOn.current = true; paint(); }}
            onBlur={() => { focused.current = false; paint(); }}
            onCompositionStart={() => { composing.current = true; input.current!.classList.add('composing'); paint(); }}
            onCompositionEnd={() => { composing.current = false; input.current!.classList.remove('composing'); commitInput(); }}
            onCopy={(e) => { e.preventDefault(); const te = c.textEdit?.edit; if (te?.hasSelection()) e.clipboardData.setData('text/plain', te.selectedText()); }}
            onCut={(e) => {
              e.preventDefault();
              const te = c.textEdit?.edit;
              if (!te?.hasSelection()) return;
              e.clipboardData.setData('text/plain', te.selectedText());
              te.deleteBackward();
              moved();
            }}
            onPaste={(e) => { e.preventDefault(); c.textEdit?.edit.insertText(e.clipboardData.getData('text/plain')); moved(); }} />
        )}
      </div>
      <div ref={status} className="sr-only" role="status" aria-live="polite" aria-atomic />
      {menu && <ContextMenu c={c} name="page" x={menu.x} y={menu.y} close={() => setMenu(null)} />}
    </div>
  );
}
