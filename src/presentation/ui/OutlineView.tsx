// View > Outline (sd's OutlineViewShell's window): the titles and outlines of all slides as one
// text, with each slide's number and icon beside its title, painted on one canvas (only the part
// in view). The text is c.outline's; typing comes through a hidden input at the caret, as in the
// edit view. Enter in a title makes a new slide; Tab and Shift+Tab
// change the level, a title becoming text of the slide before and text on the first level a
// slide. A click on a slide's icon selects its paragraphs. Undo and Redo are the document's.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Controller } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { isMac } from '@shell/ui/labels.ts';
import { t } from '@shell/i18n.ts';
import { cssFont } from '@lo/vcl/source/outdev/text.ts';
import type { TextLayout, TextLine } from '@lo/editeng/source/editeng/impedit3.ts';
import { STR_OUTLINE_MODE } from '@lo/sd/inc/strings.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { caretX, indexAtX, lineOf, paintEdit, positionAt } from '../render.ts';
import { paintPortion } from '../textpaint.ts';
import { layoutOutline } from '../outlinelayout.ts';
import { openURL } from '../hyperlinks.ts';
import type { TextPos } from '../textedit.ts';

const BLINK_MS = 530, MULTI_CLICK_MS = 500;
/** The space around the text, CSS pixels. */
const MARGIN = 12;

export function OutlineView({ c }: { c: Controller }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const caretOn = useRef(true);
  const focused = useRef(false);
  const composing = useRef(false);
  const clicks = useRef({ n: 0, at: 0, x: 0, y: 0 });
  const cache = useRef<{ key: readonly unknown[]; lay: TextLayout } | null>(null);
  const shownCaret = useRef<TextPos | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const edit = c.outline!.edit;
  const scale = c.outlineZoom * Controller.PX_PER_MM100;

  /** The text laid out, kept until it, its styles, the fonts or the width change. */
  const layout = (): TextLayout => {
    const key = [edit.paras, c.changeCount, c.laidOutWith, size.w, scale];
    if (!cache.current || key.some((k, i) => k !== cache.current!.key[i])) cache.current = { key, lay: layoutOutline(c, (size.w - 2 * MARGIN) / scale) };
    return cache.current.lay;
  };
  const lay = layout();
  const height = Math.max(size.h, lay.height * scale + 2 * MARGIN + size.h / 3);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    c.focusEditor = () => input.current?.focus({ preventScroll: true });
    if (document.activeElement === document.body) c.focusEditor();
    return () => { c.focusEditor = () => {}; };
  }, [c]);

  /** Paints the lines in view (through the ref: it runs on scrolling, after every edit and blink). */
  const paint = () => {
    const el = wrap.current, cv = canvas.current;
    if (!el || !cv || !c.outline) return;
    const dpr = window.devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
    }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    const s = dpr * scale;
    ctx.setTransform(s, 0, 0, s, MARGIN * dpr, (MARGIN - el.scrollTop) * dpr);
    ctx.textBaseline = 'alphabetic';
    const y0 = (el.scrollTop - MARGIN) / scale, y1 = y0 + h / scale;
    const lines = layout().lines.filter((l) => l.y + l.descent >= y0 && l.y - l.ascent <= y1);
    for (const l of lines) {
      const p = edit.paras[l.nPara]!;
      if (p.nPage !== undefined && l.nStart === 0) paintSlideMark(ctx, l, p.nPage + 1);
      if (l.bullet) {
        ctx.fillStyle = c.outlineNoColors ? '#000000' : l.bullet.color;
        ctx.font = cssFont(l.bullet.font);
        ctx.fillText(l.bullet.char, l.bullet.x, l.y + l.bullet.dy);
      }
      for (const q of l.portions) paintPortion(ctx, c.measurer, l, c.outlineNoColors ? { ...q, color: '#000000', aBackground: null } : q, p.aText, q.nEnd, l.x + q.x, l.y);
    }
    const l = lineOf(layout(), edit.caret);
    paintEdit(ctx, c.measurer, { lines, height: 0 }, {
      paras: edit.paras, caret: edit.caret, anchor: edit.anchor, bCaret: caretOn.current && focused.current && !composing.current && !!l && lines.includes(l),
    }, 0, 0);
  };

  /** The slide's number and icon left of its title (OutlineView::PaintingFirstLineHdl). */
  const paintSlideMark = (ctx: CanvasRenderingContext2D, l: TextLine, n: number) => {
    const nBulletHeight = l.ascent + l.descent;
    const h = Math.min(700, nBulletHeight * 4 / 7), w = h * 4 / 3;
    const x = 2000 - w - 100, y = l.y - l.ascent + (nBulletHeight - h) / 2;
    ctx.lineWidth = 1 / scale;
    ctx.strokeStyle = '#606060';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = '#a0a0a0';
    ctx.fillRect(x + w * 0.15, y + h * 0.18, w * 0.7, h * 0.16);
    ctx.fillRect(x + w * 0.15, y + h * 0.5, w * 0.5, h * 0.08);
    ctx.fillRect(x + w * 0.15, y + h * 0.68, w * 0.5, h * 0.08);
    ctx.font = `${Math.max(12 / scale, nBulletHeight / 5)}px sans-serif`;
    ctx.fillStyle = '#606060';
    ctx.textAlign = 'right';
    ctx.fillText(String(n), x - 100, y + h * 0.8);
    ctx.textAlign = 'left';
  };

  useLayoutEffect(() => {
    // the caret is scrolled into view when it moved
    const el = wrap.current!, l = lineOf(lay, edit.caret);
    if (l && shownCaret.current !== edit.caret) {
      shownCaret.current = edit.caret;
      const top = (l.y - l.ascent) * scale + MARGIN, bottom = (l.y + l.descent) * scale + MARGIN;
      if (top < el.scrollTop) el.scrollTop = Math.max(0, top - MARGIN);
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom + MARGIN - el.clientHeight;
    }
    paint();
  });

  useEffect(() => {
    const id = setInterval(() => { caretOn.current = !caretOn.current; paint(); }, BLINK_MS);
    return () => clearInterval(id);
  }, [edit]); // eslint-disable-line react-hooks/exhaustive-deps

  // the paragraph the caret is in, or the selection, for a screen reader
  useEffect(() => {
    const el = status.current;
    if (!el) return;
    const p = edit.paras[edit.caret.nPara];
    const text = edit.hasSelection() ? `${t('presentation.selected')} ${edit.selectedText()}` : p?.aText || t('presentation.blank');
    const msg = p?.nPage !== undefined ? `${t('presentation.slideOf', { n: p.nPage + 1, count: c.showSlideCount() })}: ${text}` : text;
    if (el.textContent !== msg) el.textContent = msg;
  });

  /** After a move of the caret or a change: the text goes into the slides, the caret is shown at once. */
  const moved = () => { caretOn.current = true; c.editChanged(); };

  const toText = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - MARGIN) / scale, y: (e.clientY - r.top + wrap.current!.scrollTop - MARGIN) / scale };
  };
  const positionAtPoint = (e: { clientX: number; clientY: number }): TextPos => { const { x, y } = toText(e); return positionAt(c.measurer, layout(), edit.paras, x, y); };

  const onMouseDown = (e: ReactMouseEvent) => {
    const el = wrap.current!, er = el.getBoundingClientRect();
    if (e.clientX - er.left >= el.clientWidth || (e.target as Element).closest('.context-menu, .menu')) return;
    e.preventDefault();
    input.current?.focus({ preventScroll: true });
    const pos = positionAtPoint(e);
    if (e.button === 2) { if (!edit.hasSelection()) { edit.setCaret(pos, false); moved(); } return; }
    if (e.button !== 0) return;
    const k = clicks.current, now = performance.now();
    const n = now - k.at < MULTI_CLICK_MS && Math.hypot(e.clientX - k.x, e.clientY - k.y) < 4 ? k.n + 1 : 1;
    clicks.current = { n, at: now, x: e.clientX, y: e.clientY };
    const p = edit.paras[pos.nPara]!;
    if (toText(e).x < 2000 && p.nPage !== undefined && !e.shiftKey) {
      // the icon: the slide's title and text (Outliner::SelectParagraph with its children)
      let nEnd = pos.nPara;
      while (nEnd + 1 < edit.paras.length && edit.paras[nEnd + 1]!.nPage === undefined) nEnd++;
      edit.setSelection({ nPara: pos.nPara, nIndex: 0 }, { nPara: nEnd, nIndex: edit.paras[nEnd]!.aText.length });
      moved();
      return;
    }
    if (n === 2) edit.selectWord(pos); else if (n >= 3) edit.selectParagraph(pos.nPara); else edit.setCaret(pos, e.shiftKey);
    moved();
    const url = n === 1 && !e.shiftKey && (e.ctrlKey || e.metaKey) ? edit.fieldAtCaret()?.aURL : null;
    if (url) { openURL(c, url); return; }
    if (n > 1) return;
    const onMove = (ev: MouseEvent) => { if (c.outline?.edit !== edit) return; edit.setCaret(positionAtPoint(ev), true); moved(); };
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  /** The keys of the text (OutlinerView::PostKeyEvent); typing comes through the input. */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    clicks.current.n = 0;
    if (composing.current || e.nativeEvent.isComposing || c.slideShow) return;
    const mod = isMac ? e.metaKey : e.ctrlKey, wordMod = isMac ? e.altKey : e.ctrlKey, ext = e.shiftKey;
    const lines = layout().lines;
    const line = lineOf(layout(), edit.caret);
    /** A position nLines below the caret's line, keeping to its x. */
    const vertical = (nLines: number): TextPos => {
      const x = edit.preferredX ?? (line ? caretX(c.measurer, line, edit.caret.nIndex, edit.paras[line.nPara]!.aText) : 0);
      edit.preferredX = x;
      const i = line ? lines.indexOf(line) + nLines : 0;
      const to = lines[Math.abs(nLines) > 1 ? Math.min(lines.length - 1, Math.max(0, i)) : i];
      if (!to) return nLines < 0 ? { nPara: 0, nIndex: 0 } : edit.end();
      return { nPara: to.nPara, nIndex: indexAtX(c.measurer, to, x, edit.paras[to.nPara]!.aText) };
    };
    /** The start or end of the caret's line (at a wrap, the end is before the space it breaks at). */
    const lineEdge = (bEnd: boolean): TextPos => {
      if (!line) return edit.caret;
      if (!bEnd) return { nPara: line.nPara, nIndex: line.nStart };
      return { nPara: line.nPara, nIndex: line.nEnd >= edit.paras[line.nPara]!.aText.length ? line.nEnd : Math.max(line.nStart, line.nEnd - 1) };
    };
    const nPageLines = Math.max(1, Math.floor(size.h * 0.8 / Math.max(1, ((line?.ascent ?? 0) + (line?.descent ?? 500)) * scale)));
    const go = (to: TextPos, bKeepX = false) => edit.setCaret(to, ext, bKeepX);
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft':
        if (isMac && e.metaKey) go(lineEdge(false)); else if (wordMod && !ext && !isMac && e.altKey) handled = false;
        else if (wordMod) go(edit.prevWord()); else if (edit.hasSelection() && !ext) go(edit.selection()[0]); else go(edit.left());
        break;
      case 'ArrowRight':
        if (isMac && e.metaKey) go(lineEdge(true)); else if (wordMod && !ext && !isMac && e.altKey) handled = false;
        else if (wordMod) go(edit.nextWord()); else if (edit.hasSelection() && !ext) go(edit.selection()[1]); else go(edit.right());
        break;
      case 'ArrowUp': if (e.altKey) handled = false; else go(isMac && e.metaKey ? { nPara: 0, nIndex: 0 } : vertical(-1), !e.metaKey); break;
      case 'ArrowDown': if (e.altKey) handled = false; else go(isMac && e.metaKey ? edit.end() : vertical(1), !e.metaKey); break;
      case 'PageUp': if (mod || e.altKey) handled = false; else go(vertical(-nPageLines), true); break;
      case 'PageDown': if (mod || e.altKey) handled = false; else go(vertical(nPageLines), true); break;
      case 'Home': go(mod ? { nPara: 0, nIndex: 0 } : lineEdge(false)); break;
      case 'End': go(mod ? edit.end() : lineEdge(true)); break;
      case 'Backspace': if (e.altKey && !isMac) { handled = false; break; } edit.deleteBackward(wordMod); break;
      case 'Delete': edit.deleteForward(wordMod); break;
      case 'Enter':
        if (mod || e.altKey) { handled = false; break; }
        if (ext) edit.insertLineBreak(); else edit.insertParagraph();
        break;
      case 'Tab': if (mod || e.altKey) { handled = false; break; } edit.changeLevel(ext ? -1 : 1); break;
      default: handled = false;
    }
    if (handled) { e.preventDefault(); moved(); return; }
    if (mod && !e.altKey && !ext && e.code === 'KeyA') { e.preventDefault(); edit.selectAll(); moved(); return; }
    // the clipboard keys stay native: the input's copy, cut and paste events do them
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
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
    edit.insertText(text);
    moved();
  };

  // the input at the caret, so that an input method's window opens there
  const l = lineOf(lay, edit.caret);
  const inputBox = {
    left: MARGIN + (l ? caretX(c.measurer, l, edit.caret.nIndex, edit.paras[l.nPara]!.aText) : 0) * scale,
    top: MARGIN + (l ? l.y - l.ascent : 0) * scale, height: l ? (l.ascent + l.descent) * scale : 20,
    fontSize: `${l ? l.font.size * scale : 16}px`, fontFamily: l?.font.family,
  };
  return (
    <div ref={wrap} className="outline-view" role="region" aria-label={SdResId(STR_OUTLINE_MODE)} data-testid="outline-view"
      onScroll={paint} onFocus={() => c.setSlidesFocused(false)} onMouseDown={onMouseDown}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      <div className="outline-extent" style={{ height }}>
        <canvas ref={canvas} className="slide-pane-canvas" data-testid="outline-canvas" />
        <textarea ref={input} className="text-input" data-testid="outline-editor" style={inputBox} aria-label={SdResId(STR_OUTLINE_MODE)}
          autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
          onKeyDown={onKeyDown} onInput={commitInput}
          onFocus={() => { focused.current = true; caretOn.current = true; paint(); }}
          onBlur={() => { focused.current = false; paint(); }}
          onCompositionStart={() => { composing.current = true; input.current!.classList.add('composing'); paint(); }}
          onCompositionEnd={() => { composing.current = false; input.current!.classList.remove('composing'); commitInput(); }}
          onCopy={(e) => { e.preventDefault(); if (edit.hasSelection()) e.clipboardData.setData('text/plain', edit.copiedText()); }}
          onCut={(e) => {
            e.preventDefault();
            if (!edit.hasSelection()) return;
            e.clipboardData.setData('text/plain', edit.copiedText());
            edit.deleteBackward();
            moved();
          }}
          onPaste={(e) => { e.preventDefault(); edit.insertText(e.clipboardData.getData('text/plain')); moved(); }} />
      </div>
      <div ref={status} className="sr-only" role="status" aria-live="polite" aria-atomic />
      {menu && <ContextMenu c={c} name="outline" x={menu.x} y={menu.y} close={() => setMenu(null)} />}
    </div>
  );
}
