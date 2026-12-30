// The slide pane (View > Slide Pane, the slide sorter in Impress's left pane), painted on one
// canvas: a thumbnail of each slide with its number, the current one marked, the selected ones
// highlighted, hidden ones dimmed. Only the slides in view are painted; each thumbnail is kept
// until its slide or the document changes. A click shows a slide, Ctrl+click toggles it in the
// selection and Shift+click extends the selection to it; the slides selected can be dragged to
// another place; the context menu is Impress's slide sorter's (pagepane).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { Controller } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { paintSlide } from '../render.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import { t } from '@shell/i18n.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_LEFT_PANE_IMPRESS_TITLE_MASTER } from '@lo/sd/inc/strings.ts';

/** The pane's padding, the space between two slides, a slide's frame and the width of its number. */
const PAD_X = 6, PAD_Y = 8, GAP = 10, FRAME = 3, NUMBER_W = 16, NUMBER_GAP = 4;
/** A drag starts once the mouse moved this far (CSS pixels). */
const DRAG_START = 4;

/** Where the slides are in a pane of a width (CSS pixels, from the top of its content): the thumbnails fill its width. */
function paneGeometry(c: Controller, nWidth: number): { rowH: number; thumbW: number; thumbH: number; top: (n: number) => number; height: number; thumbX: number } {
  const p = c.slide(0);
  const thumbX = PAD_X + FRAME + NUMBER_W + NUMBER_GAP;
  const thumbW = Math.max(40, Math.floor(nWidth - thumbX - FRAME - PAD_X));
  const thumbH = Math.round((thumbW * p.GetHeight()) / p.GetWidth());
  const rowH = thumbH + 2 * FRAME;
  return { rowH, thumbW, thumbH, top: (n) => PAD_Y + n * (rowH + GAP), height: 2 * PAD_Y + c.slideCount() * (rowH + GAP) - GAP, thumbX };
}

/**
 * A colour of the shell's theme as the canvas takes it: custom properties hold light-dark() and
 * other values a canvas may not parse (WebKit's keeps its previous colour), so the colour is
 * resolved through an element's computed colour.
 */
function colorOf(el: HTMLElement, sVar: string, sDefault: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${sVar}, ${sDefault})`;
  probe.style.display = 'none';
  el.appendChild(probe);
  const v = getComputedStyle(probe).color;
  probe.remove();
  return v || sDefault;
}

/** The thumbnails painted, by slide: kept while the document and the size are the same. */
interface Thumb { version: number; dpr: number; bmp: HTMLCanvasElement }

export function SlidePane({ c, version }: { c: Controller; version: number }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const pane = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const thumbs = useRef(new WeakMap<SdPage, Thumb>());
  /** The slide a drag would drop before, while slides are dragged. */
  const drop = useRef<number | null>(null);
  const [size, setSize] = useState({ w: 199, h: 400 });
  const count = c.slideCount();
  const g = paneGeometry(c, size.w);

  useEffect(() => {
    const el = pane.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** A slide's thumbnail, painted when its slide or the document changed. */
  const thumbOf = (n: number, dpr: number): HTMLCanvasElement => {
    const p = c.slide(n);
    const have = thumbs.current.get(p);
    if (have && have.version === version && have.dpr === dpr && have.bmp.width === Math.round(g.thumbW * dpr)) return have.bmp;
    const bmp = have?.bmp ?? document.createElement('canvas');
    bmp.width = Math.round(g.thumbW * dpr);
    bmp.height = Math.round(g.thumbH * dpr);
    const ctx = bmp.getContext('2d')!;
    const s = (g.thumbW * dpr) / p.GetWidth();
    ctx.setTransform(s, 0, 0, s, 0, 0);
    paintSlide(ctx, c.measurer, c.doc, p, { bEditView: false, fnGraphic: c.graphic });
    thumbs.current.set(p, { version, dpr, bmp });
    return bmp;
  };

  /** Paints the slides in view (through the ref: it runs on scrolling and after every edit). */
  const paint = () => {
    const el = pane.current, cv = canvas.current;
    if (!el || !cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = el.clientWidth, h = el.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
    }
    const css = getComputedStyle(el);
    const accent = colorOf(el, '--accent', '#fe9604');
    const accentSoft = colorOf(el, '--accent-soft', 'rgba(254, 150, 4, 0.15)');
    const line = colorOf(el, '--line', '#cccccc');
    const muted = colorOf(el, '--muted', '#808080');
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const scroll = el.scrollTop;
    const bFocus = document.activeElement === el && el.matches(':focus-visible');
    const first = Math.max(0, Math.floor((scroll - PAD_Y) / (g.rowH + GAP)));
    for (let n = first; n < count; n++) {
      const y = g.top(n) - scroll;
      if (y > h) break;
      const p = c.slide(n);
      const x0 = PAD_X;
      if (p.IsSelected()) {
        ctx.fillStyle = accentSoft;
        ctx.beginPath();
        ctx.roundRect(x0, y, w - 2 * PAD_X, g.rowH, 4);
        ctx.fill();
      }
      // the slide's number, struck through when it is hidden
      ctx.font = `11px ${css.fontFamily}`;
      ctx.fillStyle = muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      const num = String(n + 1);
      const nx = x0 + FRAME + NUMBER_W, ny = y + FRAME + 1;
      ctx.fillText(num, nx, ny);
      if (p.IsExcluded()) {
        const nw = ctx.measureText(num).width;
        ctx.fillRect(nx - nw, ny + 6, nw, 1);
      }
      // the thumbnail in its frame
      const tx = g.thumbX, ty = y + FRAME;
      ctx.globalAlpha = p.IsExcluded() ? 0.45 : 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(tx, ty, g.thumbW, g.thumbH);
      ctx.drawImage(thumbOf(n, dpr), tx, ty, g.thumbW, g.thumbH);
      ctx.globalAlpha = 1;
      const bCur = n === c.curPage;
      ctx.strokeStyle = bCur ? accent : line;
      ctx.lineWidth = bCur ? 2 : 1;
      const d = bCur ? 1 : 0.5;
      ctx.strokeRect(tx - d, ty - d, g.thumbW + 2 * d, g.thumbH + 2 * d);
      if (bCur && bFocus) {
        ctx.lineWidth = 2;
        ctx.strokeRect(x0 - 1, y - 1, w - 2 * PAD_X + 2, g.rowH + 2);
      }
    }
    // where dragged slides would go
    if (drop.current !== null) {
      const n = drop.current;
      const y = (n < count ? g.top(n) - GAP / 2 : g.top(count - 1) + g.rowH + GAP / 2) - scroll;
      ctx.fillStyle = accent;
      ctx.fillRect(PAD_X, y - 1, w - 2 * PAD_X, 2);
    }
  };

  useLayoutEffect(paint);

  // the current slide scrolled into view
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return;
    const y = g.top(c.curPage);
    if (y < el.scrollTop) el.scrollTop = y - PAD_Y;
    else if (y + g.rowH > el.scrollTop + el.clientHeight) el.scrollTop = y + g.rowH + PAD_Y - el.clientHeight;
  }, [c.curPage, count]); // eslint-disable-line react-hooks/exhaustive-deps

  // the current slide, for a screen reader
  useEffect(() => {
    const el = status.current;
    if (!el) return;
    const p = c.slide();
    const msg = t(p.IsExcluded() ? 'presentation.slideOfHidden' : 'presentation.slideOfNamed', { n: c.curPage + 1, count, name: p.GetName() });
    if (el.textContent !== msg) el.textContent = msg;
  });

  /** The slide at a point of the window, or null between and after the slides. */
  const slideAt = (clientY: number): number | null => {
    const el = pane.current!;
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop;
    const n = Math.floor((y - PAD_Y) / (g.rowH + GAP));
    if (n < 0 || n >= count || y - g.top(n) > g.rowH) return null;
    return n;
  };
  /** The slide a drop at a point goes before (in the upper half of a slide: before it). */
  const dropIndex = (clientY: number): number => {
    const el = pane.current!;
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop;
    for (let i = 0; i < count; i++) if (y < g.top(i) + g.rowH / 2) return i;
    return count;
  };

  const onMouseDown = (e: ReactMouseEvent) => {
    const el = pane.current!;
    // the scroll bar is inside the pane's box but outside its client area
    if (e.clientX - el.getBoundingClientRect().left >= el.clientWidth) return;
    el.focus({ preventScroll: true });
    const n = slideAt(e.clientY);
    if (n === null) return;
    e.preventDefault();
    const p = c.slide(n);
    if (e.button === 2) { if (p.IsSelected()) c.setCurrentSlide(n, 'keep'); else c.setCurrentSlide(n, 'only'); return; }
    if (e.button !== 0) return;
    if (e.detail === 2) { c.focusEditor(); return; }
    c.setCurrentSlide(n, e.shiftKey ? 'extend' : e.ctrlKey || e.metaKey ? 'toggle' : p.IsSelected() ? 'keep' : 'only');
    const bPlain = !e.shiftKey && !e.ctrlKey && !e.metaKey;
    const y0 = e.clientY;
    let bDrag = false;
    const onMove = (ev: MouseEvent) => {
      if (!bDrag && Math.abs(ev.clientY - y0) < DRAG_START) return;
      // master slides have no order to change
      if (c.isMasterView()) return;
      bDrag = bDrag || c.selectedSlides().length > 0;
      if (!bDrag) return;
      drop.current = dropIndex(ev.clientY);
      // dragging at an edge scrolls the pane
      const r = el.getBoundingClientRect();
      if (ev.clientY < r.top + 16) el.scrollTop -= 12;
      else if (ev.clientY > r.bottom - 16) el.scrollTop += 12;
      paint();
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (bDrag) {
        const to = dropIndex(ev.clientY);
        drop.current = null;
        c.dropSlides(to);
        paint();
      } else if (bPlain && c.selectedSlides().length > 1) {
        // a click into a selection of several slides selects the one clicked
        c.setCurrentSlide(n, 'only');
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod && !e.altKey) {
      const to = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? c.curPage - 1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? c.curPage + 1
        : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null;
      if (to !== null) { e.preventDefault(); c.setCurrentSlide(to, e.shiftKey ? 'extend' : 'only'); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); dispatch(c, c.isMasterView() ? '.uno:DeleteMasterPage' : '.uno:DeleteSlide'); return; }
      if (e.key === 'Enter') { e.preventDefault(); c.focusEditor(); return; }
    }
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
    const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (cmd && dispatch(c, cmd)) e.preventDefault();
    else if (cmd === '.uno:Save') e.preventDefault();
  };

  return (
    <nav className="slide-pane" aria-label={c.isMasterView() ? SdResId(STR_LEFT_PANE_IMPRESS_TITLE_MASTER) : t('presentation.slidePane')} data-testid="slide-pane" ref={pane} data-row-top={g.top(0)} data-row-step={g.rowH + GAP} data-row-height={g.rowH} tabIndex={0} onKeyDown={onKeyDown}
      onScroll={paint} onFocus={paint} onBlur={paint} onMouseDown={onMouseDown}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      {/* the slides' extent, which the pane scrolls; the canvas stays in view at its top */}
      <div className="slide-pane-extent" style={{ height: Math.max(g.height, size.h) }}>
        <canvas ref={canvas} className="slide-pane-canvas" data-testid="slide-pane-canvas" />
      </div>
      <div ref={status} className="sr-only" role="status" aria-live="polite" aria-atomic />
      {menu && <ContextMenu c={c} name={(c.selectedSlides().length ? 'pagepane' : 'pagepanenosel') + (c.isMasterView() ? 'master' : '')} x={menu.x} y={menu.y} close={() => setMenu(null)} />}
    </nav>
  );
}
