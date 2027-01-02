// The print preview (File > Print Preview, ScPreviewShell's window): the current page on a canvas
// between the scroll bars, its toolbar (previewbar.xml) and its status bar. The port
// (sc/source/ui/view/preview.ts, prevwsh.ts) counts and paints the pages and drags the margins.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { Controller } from '../controller.ts';
import { MAXZOOM, MAXZOOM_SLIDER, MINZOOM, MINZOOM_SLIDER } from '@lo/sc/source/ui/view/prevwsh.ts';
import type { PointerStyle } from '@lo/sc/source/ui/view/preview.ts';
import { ContextMenu, ToolButton, isImplemented } from '@shell/ui/Bars.tsx';
import { commandForKeyEvent, dispatch } from '@shell/ui/registry.ts';
import { t } from '@shell/i18n.ts';
import { graphicImage } from '../drawing.ts';
import { iconSetImage } from '../iconsets.ts';
import { toolbars, tooltip } from './labels.ts';
import { useDark } from './GridWin.tsx';

const CURSOR: Record<PointerStyle, string> = { Arrow: 'default', HSizeBar: 'ew-resize', VSizeBar: 'ns-resize', HSplit: 'col-resize' };
/** How far the wheel turns for the next page or zoom step: a notch of a mouse wheel, and a short swipe on a trackpad. */
const WHEEL_STEP = 50;

export function PreviewWin({ c, version }: { c: Controller; version: number }) {
  const sh = c.previewShell!;
  const dark = useDark();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const wheelSum = useRef(0);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);

  /** Twips of the page in pixels. */
  const px = (n: number) => (n * sh.GetPreview().GetZoom()) / 1500;

  const paint = () => {
    frame.current = 0;
    const canvas = canvasRef.current, scroller = scrollerRef.current, spacer = spacerRef.current;
    if (!canvas || !scroller || !spacer) return;
    const dpr = window.devicePixelRatio || 1;
    const W = scroller.clientWidth, H = scroller.clientHeight;
    if (!W || !H) return;
    sh.AdjustPosSizePixel(W, H);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    sh.GetPreview().Paint(ctx, {
      aBackColor: dark ? '#333333' : '#dfdfde', aBorderColor: dark ? '#8a8d93' : '#000000',
      aNoData: t('calc.preview.noData'), aEmptyRange: t('calc.preview.emptyRange'), nPixelRatio: dpr,
      fnGraphic: (g) => graphicImage(c, g), fnIconSet: (s) => iconSetImage(c, s),
    });
    // the scroll bars of a page larger than the window
    const h = sh.pHorScroll, v = sh.pVerScroll;
    spacer.style.width = h.nRange > h.nPageSize ? `${px(h.nRange)}px` : '1px';
    spacer.style.height = v.nRange > v.nPageSize ? `${px(v.nRange)}px` : '1px';
    if (Math.abs(scroller.scrollLeft - px(h.nThumbPos)) > 1) scroller.scrollLeft = px(h.nThumbPos);
    if (Math.abs(scroller.scrollTop - px(v.nThumbPos)) > 1) scroller.scrollTop = px(v.nThumbPos);
  };
  const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(paint); };

  useLayoutEffect(paint);
  useEffect(() => { schedule(); }, [version, dark]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    c.onRepaint = schedule;
    c.focusEditor = () => rootRef.current?.focus({ preventScroll: true });
    rootRef.current?.focus({ preventScroll: true });
    // the scroller's size without its scroll bars; a zoom that follows it also shows in the status bar
    const ro = new ResizeObserver(() => { schedule(); requestAnimationFrame(() => c.notify()); });
    ro.observe(scrollerRef.current!);
    const wheel = (e: WheelEvent) => {
      const bZoom = e.ctrlKey || e.metaKey;
      if (!bZoom && !sh.IsPageFit()) { wheelSum.current = 0; return; } // the page scrolls
      e.preventDefault();
      const d = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : 1);
      if (Math.sign(d) !== Math.sign(wheelSum.current)) wheelSum.current = 0;
      wheelSum.current += d;
      if (Math.abs(wheelSum.current) < WHEEL_STEP) return;
      wheelSum.current = 0;
      if (bZoom) sh.ScrollZoom(-d);
      else sh.DoScroll(d > 0 ? 'DOWN' : 'UP');
      c.notify();
    };
    const root = rootRef.current!;
    root.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); root.removeEventListener('wheel', wheel); cancelAnimationFrame(frame.current); frame.current = 0; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ScPreview::KeyInput, then the shortcuts
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const bPlain = !e.ctrlKey && !e.metaKey && !e.altKey;
    let cmd: string | undefined;
    if (bPlain && e.key === '+') cmd = '.uno:ZoomIn';
    else if (bPlain && e.key === '-') cmd = '.uno:ZoomOut';
    else if (bPlain && !e.shiftKey && e.key === 'Escape') {
      e.preventDefault();
      if (sh.GetPreview().IsDragging()) { sh.GetPreview().CancelDrag(); return; }
      cmd = c.fullScreen ? '.uno:FullScreen' : '.uno:ClosePreview';
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = rootRef.current!.getBoundingClientRect();
      setCtxMenu({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      return;
    } else cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (!cmd) return;
    if (dispatch(c, cmd) || cmd === '.uno:Save') e.preventDefault();
  };

  const at = (e: ReactPointerEvent) => { const b = scrollerRef.current!.getBoundingClientRect(); return { X: e.clientX - b.left, Y: e.clientY - b.top }; };
  const setCursor = () => { scrollerRef.current!.style.cursor = CURSOR[sh.GetPreview().GetPointer()]; };

  return (
    <div className="calc-preview" ref={rootRef} tabIndex={0} role="document" data-testid="print-preview" aria-label={`${t('calc.preview.title')}: ${sh.GetPreview().GetPosString(t('calc.preview.page'))}`}
      onKeyDown={onKeyDown}>
      <canvas ref={canvasRef} className="calc-canvas" data-testid="preview-canvas" />
      <div ref={scrollerRef} className="calc-preview-scroller" data-testid="preview-scroller"
        onScroll={(e) => {
          const s = e.currentTarget, h = sh.pHorScroll, v = sh.pVerScroll;
          if (Math.abs(s.scrollLeft - px(h.nThumbPos)) <= 1 && Math.abs(s.scrollTop - px(v.nThumbPos)) <= 1) return;
          sh.ScrollHandler(s.scrollLeft / px(1), s.scrollTop / px(1));
        }}
        onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY }); }}
        onPointerDown={(e) => {
          rootRef.current!.focus({ preventScroll: true });
          const p = at(e), s = e.currentTarget;
          if (e.button !== 0 || p.X >= s.clientWidth || p.Y >= s.clientHeight) return;
          sh.GetPreview().MouseMove(p); // a touch has no move before it
          sh.GetPreview().MouseButtonDown(p);
          if (sh.GetPreview().IsDragging()) { e.preventDefault(); s.setPointerCapture(e.pointerId); }
        }}
        onPointerMove={(e) => { sh.GetPreview().MouseMove(at(e)); setCursor(); }}
        onPointerUp={(e) => { if (sh.GetPreview().IsDragging()) { sh.GetPreview().MouseButtonUp(at(e)); setCursor(); c.notify(); } }}
        onPointerCancel={() => { sh.GetPreview().CancelDrag(); setCursor(); }}>
        <div ref={spacerRef} className="calc-spacer" />
      </div>
      {ctxMenu && <ContextMenu c={c} name="preview" x={ctxMenu.x} y={ctxMenu.y} close={() => { setCtxMenu(null); c.focusEditor(); }} />}
    </div>
  );
}

/** .uno:ScalingFactor (ScZoomSliderControl of SID_PREVIEW_SCALINGFACTOR): the page style's scaling, set when the slider is let go. */
function ScalingFactor({ c }: { c: Controller }) {
  const n = c.previewShell!.GetScalingFactor();
  const [moving, setMoving] = useState<number | null>(null);
  const apply = () => { if (moving !== null) { c.previewShell?.SetScalingFactor(moving); setMoving(null); c.notify(); } };
  const label = tooltip('.uno:ScalingFactor');
  return (
    <label className="preview-scale" title={label}>{label}
      <input type="range" data-testid="scaling-factor" aria-label={label} min={MINZOOM_SLIDER} max={MAXZOOM_SLIDER} disabled={n === null} value={moving ?? n ?? 100}
        onChange={(e) => setMoving(Number(e.target.value))} onPointerUp={apply} onKeyUp={apply} onBlur={apply} />
      <span className="zoom-value">{n === null ? '' : `${moving ?? n}%`}</span>
    </label>
  );
}

/** The Print Preview toolbar (previewbar.xml), which takes the place of the others; with Print, as in the ribbon's tab. */
export function PreviewBar({ c }: { c: Controller }) {
  const items = toolbars.previewbar!.filter((tb) => tb.sep || (tb.visible && tb.cmd && (tb.cmd === '.uno:ScalingFactor' || isImplemented(tb.cmd))));
  return (
    <div className="toolbar" role="toolbar" aria-label={t('calc.preview.toolbar')}>
      <ToolButton c={c} cmd=".uno:Print" />
      <span className="tool-sep" />
      {items.map((tb, i) => (tb.sep ? <span key={i} className="tool-sep" />
        : tb.cmd === '.uno:ScalingFactor' ? <ScalingFactor key={tb.cmd} c={c} />
        : tb.cmd === '.uno:ClosePreview' ? <button key={tb.cmd} className="tool preview-close" onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ClosePreview')}>{tooltip('.uno:ClosePreview')}</button>
        : <ToolButton key={tb.cmd} c={c} cmd={tb.cmd!} />))}
    </div>
  );
}

/** The preview's status bar: the page (SID_STATUS_DOCPOS), the page style and the zoom. */
export function PreviewStatusBar({ c }: { c: Controller }) {
  const pPreview = c.previewShell!.GetPreview(), nZoom = pPreview.GetZoom();
  return (
    <div className="statusbar" role="status">
      <span data-testid="preview-page">{pPreview.GetPosString(t('calc.preview.page'))}</span>
      <span>{c.sh.GetDocument().GetPageStyle(pPreview.GetTab())}</span>
      <span className="spacer" />
      <button aria-label={t('calc.zoomOut')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomOut')}>−</button>
      <input aria-label={t('calc.zoom')} data-testid="zoom-slider" type="range" min={MINZOOM} max={MAXZOOM} value={nZoom} onChange={(e) => c.setZoom(Number(e.target.value) / 100)} />
      <button aria-label={t('calc.zoomIn')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomIn')}>+</button>
      <span className="zoom-value">{nZoom}%</span>
    </div>
  );
}
