// The slide sorter: Impress's left pane (View > Slide Pane) with the slides in one column, and with
// bMain the Slide Sorter view (View > Slide Sorter) with the slides in rows. Painted on one
// canvas: a thumbnail of each slide with its number, the current one marked, the selected ones
// highlighted, hidden ones dimmed. Only the slides in view are painted; each thumbnail is kept
// until its slide or the document changes. A click shows a slide, Ctrl+click toggles it in the
// selection and Shift+click extends the selection to it; the slides selected can be dragged to
// another place, with Ctrl a copy of them; Cut, Copy and Paste are the slides'. In the Slide Sorter
// view dragging from an empty place selects the slides passed, a double click on a slide edits it
// in Normal view, one between slides inserts a slide there, and Ctrl with the arrow keys moves the
// focus alone, Ctrl+Space selecting. The places are sd's Layouter's; the context menu is Impress's
// slide sorter's (pagepane).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { Controller } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { paintSlide } from '../render.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import { t } from '@shell/i18n.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_LEFT_PANE_IMPRESS_TITLE_MASTER, STR_SLIDE_SORTER_MODE } from '@lo/sd/inc/strings.ts';
import { Layouter, LayouterOrientation, type InsertPosition } from '@lo/sd/source/ui/slidesorter/view/SlsLayouter.ts';
import { PageObjectLayouter, PageObjectLayouterPart } from '@lo/sd/source/ui/slidesorter/view/SlsPageObjectLayouter.ts';
import { Point, Rectangle, Size } from '@lo/tools/source/generic/gen.ts';
import { copySlides, isSlideClipboard, pasteSlides } from '../slideclipboard.ts';

/** A drag starts once the mouse moved this far (CSS pixels). */
const DRAG_START = 4;

/** The size of a digit of the slides' numbers (11px), for the number's area. */
const DIGIT_W = 7, NUMBER_H = 14;

/** Where the slides are (CSS pixels, from the top left of the content). */
function layoutSlides(c: Controller, w: number, h: number, bMain: boolean): Layouter {
  const l = new Layouter(), p = c.slide(0), n = c.slideCount();
  l.SetColumnCount(c.slidesPerRow, c.slidesPerRow);
  l.Rearrange(bMain ? LayouterOrientation.GRID : LayouterOrientation.VERTICAL, new Size(Math.max(1, w), Math.max(1, h)), p.GetSize(), n,
    new Size(PageObjectLayouter.GetPageNumberTemplate(n).length * DIGIT_W, NUMBER_H));
  return l;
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

export function SlidePane({ c, version, bMain = false }: { c: Controller; version: number; /** The Slide Sorter view, not the pane. */ bMain?: boolean }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const pane = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const thumbs = useRef(new WeakMap<SdPage, Thumb>());
  /** Where a drag would drop the slides, while slides are dragged. */
  const drop = useRef<InsertPosition | null>(null);
  /** The rubber band (in the content's coordinates), while it is dragged. */
  const band = useRef<Rectangle | null>(null);
  /** The slide with the focus when Ctrl and the arrow keys moved it off the current one (FocusManager). */
  const focus = useRef<number | null>(null);
  const [size, setSize] = useState({ w: 199, h: 400 });
  const count = c.slideCount();
  const g = layoutSlides(c, size.w, size.h, bMain);
  const box = (n: number) => g.GetPageObjectBox(n);
  const preview = g.GetPageObjectLayouter().GetPreviewSize();
  const total = g.GetTotalBoundingBox();

  useEffect(() => {
    const el = pane.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the Slide Sorter view takes the keyboard as the edit view does
  useEffect(() => {
    if (!bMain) return;
    c.focusEditor = () => pane.current?.focus({ preventScroll: true });
    if (document.activeElement === document.body) c.focusEditor();
    return () => { c.focusEditor = () => {}; };
  }, [c, bMain]);

  /** A slide's thumbnail, painted when its slide or the document changed. */
  const thumbOf = (n: number, dpr: number): HTMLCanvasElement => {
    const p = c.slide(n);
    const have = thumbs.current.get(p);
    const tw = Math.round(preview.Width() * dpr);
    if (have && have.version === version && have.dpr === dpr && have.bmp.width === tw) return have.bmp;
    const bmp = have?.bmp ?? document.createElement('canvas');
    bmp.width = tw;
    bmp.height = Math.round(preview.Height() * dpr);
    const ctx = bmp.getContext('2d')!;
    const s = tw / p.GetWidth();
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
    const scroll = el.scrollTop, scrollX = el.scrollLeft;
    ctx.translate(-scrollX, -scroll);
    const bFocus = document.activeElement === el && (el.matches(':focus-visible') || focus.current !== null);
    const nFocus = focus.current ?? c.curPage;
    const [first, last] = g.GetRangeOfVisiblePageObjects(Rectangle.FromPointSize(new Point(scrollX, scroll), new Size(Math.max(1, w), Math.max(1, h))));
    for (let n = Math.max(0, first); n <= last; n++) {
      const p = c.slide(n);
      const r = g.GetPartBox(n, PageObjectLayouterPart.PageObject);
      if (p.IsSelected()) {
        ctx.fillStyle = accentSoft;
        ctx.beginPath();
        ctx.roundRect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight(), 4);
        ctx.fill();
      }
      // the slide's number, struck through when it is hidden
      ctx.font = `11px ${css.fontFamily}`;
      ctx.fillStyle = muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      const num = String(n + 1);
      const nr = g.GetPartBox(n, PageObjectLayouterPart.PageNumber);
      const nx = nr.Right() + 1, ny = nr.Top() + 3;
      ctx.fillText(num, nx, ny);
      if (p.IsExcluded()) {
        const nw = ctx.measureText(num).width;
        ctx.fillRect(nx - nw, ny + 6, nw, 1);
      }
      // the thumbnail in its frame
      const t = g.GetPartBox(n, PageObjectLayouterPart.Preview);
      ctx.globalAlpha = p.IsExcluded() ? 0.45 : 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(t.Left(), t.Top(), t.GetWidth(), t.GetHeight());
      ctx.drawImage(thumbOf(n, dpr), t.Left(), t.Top(), t.GetWidth(), t.GetHeight());
      ctx.globalAlpha = 1;
      const bCur = n === c.curPage;
      ctx.strokeStyle = bCur ? accent : line;
      ctx.lineWidth = bCur ? 2 : 1;
      const d = bCur ? 1 : 0.5;
      ctx.strokeRect(t.Left() - d, t.Top() - d, t.GetWidth() + 2 * d, t.GetHeight() + 2 * d);
      if (n === nFocus && bFocus) {
        const f = box(n);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(f.Left() + 1, f.Top() + 1, f.GetWidth() - 2, f.GetHeight() - 2);
      }
    }
    // where dragged slides would go
    const pos = drop.current;
    if (pos) {
      ctx.fillStyle = accent;
      if (bMain && g.GetColumnCount() > 1) {
        const r = pos.mbIsAtRunEnd ? box(Math.max(0, pos.mnIndex - 1)) : box(pos.mnIndex);
        ctx.fillRect((pos.mbIsAtRunEnd ? r.Right() + 2 : r.Left() - 2) - 1, r.Top(), 3, r.GetHeight());
      } else {
        const r = pos.mnIndex < count ? box(pos.mnIndex) : box(count - 1);
        ctx.fillRect(r.Left(), (pos.mnIndex < count ? r.Top() - 2 : r.Bottom() + 2) - 1, r.GetWidth(), 2);
      }
    }
    if (band.current) {
      const r = band.current;
      ctx.fillStyle = accentSoft;
      ctx.fillRect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(r.Left() + 0.5, r.Top() + 0.5, r.GetWidth() - 1, r.GetHeight() - 1);
    }
  };

  useLayoutEffect(paint);

  /** Scrolls a slide into view. */
  const show = (n: number) => {
    const el = pane.current;
    if (!el || n >= count) return;
    const r = box(n);
    if (r.Top() < el.scrollTop) el.scrollTop = r.Top() - 5;
    else if (r.Bottom() > el.scrollTop + el.clientHeight) el.scrollTop = r.Bottom() + 5 - el.clientHeight;
  };
  // the current slide scrolled into view
  const nColumns = g.GetColumnCount();
  useLayoutEffect(() => { focus.current = null; show(c.curPage); }, [c.curPage, count, nColumns, size.w]); // eslint-disable-line react-hooks/exhaustive-deps

  // the current slide, for a screen reader
  useEffect(() => {
    const el = status.current;
    if (!el) return;
    const p = c.slide(c.curPage);
    const msg = t(p.IsExcluded() ? 'presentation.slideOfHidden' : 'presentation.slideOfNamed', { n: c.curPage + 1, count, name: p.GetName() });
    if (el.textContent !== msg) el.textContent = msg;
  });

  /** A point of the window in the content's coordinates. */
  const toContent = (e: { clientX: number; clientY: number }): Point => {
    const el = pane.current!, r = el.getBoundingClientRect();
    return new Point(Math.round(e.clientX - r.left + el.scrollLeft), Math.round(e.clientY - r.top + el.scrollTop));
  };
  /** The slide at a point of the window, or null between and after the slides. */
  const slideAt = (e: { clientX: number; clientY: number }): number | null => {
    const n = g.GetIndexAtPoint(toContent(e));
    return n < 0 ? null : n;
  };
  /** Dragging at an edge scrolls. */
  const autoScroll = (ev: MouseEvent) => {
    const el = pane.current!, r = el.getBoundingClientRect();
    if (ev.clientY < r.top + 16) el.scrollTop -= 12;
    else if (ev.clientY > r.bottom - 16) el.scrollTop += 12;
  };
  const track = (onMove: (ev: MouseEvent) => void, onUp: (ev: MouseEvent) => void) => {
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', up);
      onUp(ev);
      paint();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', up);
  };

  /** A press on an empty place of the Slide Sorter: a click selects nothing, dragging selects the slides passed (added with Shift, toggled with Ctrl). */
  const startBand = (e: ReactMouseEvent) => {
    const p0 = toContent(e);
    const bAdd = e.shiftKey, bToggle = !bAdd && (e.ctrlKey || e.metaKey);
    const before = bAdd || bToggle ? c.selectedSlides() : [];
    if (e.detail === 2) { c.insertSlideAt(g.GetInsertPosition(p0).mnIndex); return; }
    if (!bAdd && !bToggle) c.selectSlides(new Set());
    track((ev) => {
      const p1 = toContent(ev);
      if (!band.current && Math.hypot(p1.X() - p0.X(), p1.Y() - p0.Y()) < DRAG_START) return;
      band.current = Rectangle.Normalize(p0, p1);
      // the slides in the text's order between the two points
      const i0 = g.GetInsertPosition(p0).mnIndex, i1 = g.GetInsertPosition(p1).mnIndex, nUnder = g.GetIndexAtPoint(p1);
      const sel = new Set(before);
      const take = new Set<number>(nUnder >= 0 ? [nUnder] : []);
      for (let i = Math.min(i0, i1); i < Math.max(i0, i1); i++) take.add(i);
      for (const i of take) if (bToggle && sel.has(i)) sel.delete(i); else sel.add(i);
      autoScroll(ev);
      c.selectSlides(sel);
      paint();
    }, () => { band.current = null; });
  };

  const onMouseDown = (e: ReactMouseEvent) => {
    const el = pane.current!, er = el.getBoundingClientRect();
    // the scroll bar is inside the pane's box but outside its client area
    if (e.clientX - er.left >= el.clientWidth || e.clientY - er.top >= el.clientHeight) return;
    el.focus({ preventScroll: true });
    focus.current = null;
    const n = slideAt(e);
    if (n === null) {
      if (bMain) { e.preventDefault(); if (e.button === 0) startBand(e); else if (e.button === 2) c.selectSlides(new Set()); }
      return;
    }
    e.preventDefault();
    const p = c.slide(n);
    if (e.button === 2) { if (p.IsSelected()) c.setCurrentSlide(n, 'keep'); else c.setCurrentSlide(n, 'only'); return; }
    if (e.button !== 0) return;
    if (e.detail === 2) { if (bMain) { c.setCurrentSlide(n); c.setMainView('normal'); } else c.focusEditor(); return; }
    c.setCurrentSlide(n, e.shiftKey ? 'extend' : e.ctrlKey || e.metaKey ? 'toggle' : p.IsSelected() ? 'keep' : 'only');
    const bPlain = !e.shiftKey && !e.ctrlKey && !e.metaKey;
    const x0 = e.clientX, y0 = e.clientY;
    let bDrag = false;
    track((ev) => {
      if (!bDrag && Math.hypot(bMain ? ev.clientX - x0 : 0, ev.clientY - y0) < DRAG_START) return;
      // master slides have no order to change
      if (c.isMasterView()) return;
      bDrag = bDrag || c.selectedSlides().length > 0;
      if (!bDrag) return;
      drop.current = g.GetInsertPosition(toContent(ev));
      el.style.cursor = ev.ctrlKey || ev.altKey ? 'copy' : 'grabbing';
      autoScroll(ev);
      paint();
    }, (ev) => {
      el.style.cursor = '';
      if (bDrag) {
        const to = g.GetInsertPosition(toContent(ev)).mnIndex;
        drop.current = null;
        c.dropSlides(to, ev.ctrlKey || ev.altKey);
      } else if (bPlain && c.selectedSlides().length > 1) {
        // a click into a selection of several slides selects the one clicked
        c.setCurrentSlide(n, 'only');
      }
    });
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const nFrom = focus.current ?? c.curPage;
    const step = bMain ? nColumns : 1;
    const to = e.key === 'ArrowLeft' ? nFrom - 1 : e.key === 'ArrowRight' ? nFrom + 1 : e.key === 'ArrowUp' ? nFrom - step : e.key === 'ArrowDown' ? nFrom + step
      : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null;
    if (!mod && !e.altKey) {
      // (in the rows of the Slide Sorter, Up and Down stay where there is no slide)
      if (to !== null) { e.preventDefault(); if (step === 1 || (to >= 0 && to < count)) c.setCurrentSlide(to, e.shiftKey ? 'extend' : 'only'); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); dispatch(c, c.isMasterView() ? '.uno:DeleteMasterPage' : '.uno:DeleteSlide'); return; }
      if (e.key === 'Enter') { e.preventDefault(); if (bMain) { c.setCurrentSlide(nFrom); c.setMainView('normal'); } else c.focusEditor(); return; }
      if (bMain && e.key === 'Escape') { e.preventDefault(); c.selectSlides(new Set()); return; }
    } else if (bMain && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      // the focus moves alone, Ctrl+Space toggles its slide in the selection
      if (to !== null) { e.preventDefault(); if (to >= 0 && to < count) { focus.current = to; show(to); paint(); } return; }
      if (e.key === ' ') {
        e.preventDefault();
        const sel = new Set(c.selectedSlides());
        if (!sel.delete(nFrom)) sel.add(nFrom);
        c.selectSlides(sel);
        return;
      }
    }
    if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyA' && !c.isMasterView()) { e.preventDefault(); c.selectAllSlides(); return; }
    // the clipboard keys stay native: the pane's copy, cut and paste events do them
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
    const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (cmd && dispatch(c, cmd)) e.preventDefault();
    else if (cmd === '.uno:Save') e.preventDefault();
  };

  const name = c.isMasterView() ? SdResId(STR_LEFT_PANE_IMPRESS_TITLE_MASTER) : bMain ? SdResId(STR_SLIDE_SORTER_MODE) : t('presentation.slidePane');
  const r0 = box(0), nRowStep = count > nColumns ? box(nColumns).Top() - r0.Top() : r0.GetHeight() + 4;
  return (
    <nav className={bMain ? 'slide-sorter' : 'slide-pane'} aria-label={name} data-testid={bMain ? 'slide-sorter' : 'slide-pane'} ref={pane} tabIndex={0}
      data-row-top={r0.Top()} data-row-step={nRowStep} data-row-height={r0.GetHeight()} data-columns={nColumns} data-column-left={r0.Left()} data-column-step={r0.GetWidth() + 4} data-column-width={r0.GetWidth()}
      onKeyDown={onKeyDown} onScroll={paint} onFocus={() => { c.setSlidesFocused(true); paint(); }} onBlur={paint} onMouseDown={onMouseDown}
      onCopy={(e) => { if (isSlideClipboard(c) && copySlides(c, e.clipboardData, false)) e.preventDefault(); }}
      onCut={(e) => { if (isSlideClipboard(c) && copySlides(c, e.clipboardData, true)) e.preventDefault(); }}
      onPaste={(e) => { if (isSlideClipboard(c)) { e.preventDefault(); pasteSlides(c, e.clipboardData); } }}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      {/* the slides' extent, which the pane scrolls; the canvas stays in view at its top left */}
      <div className="slide-pane-extent" style={{ height: Math.max(total.GetHeight(), size.h), width: total.GetWidth() > size.w ? total.GetWidth() : undefined }}>
        <canvas ref={canvas} className="slide-pane-canvas" data-testid={bMain ? 'slide-sorter-canvas' : 'slide-pane-canvas'} />
      </div>
      <div ref={status} className="sr-only" role="status" aria-live="polite" aria-atomic />
      {menu && <ContextMenu c={c} name={(c.selectedSlides().length ? 'pagepane' : 'pagepanenosel') + (c.isMasterView() ? 'master' : '')} x={menu.x} y={menu.y} close={() => setMenu(null)} />}
    </nav>
  );
}
