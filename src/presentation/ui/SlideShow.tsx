// The slide show (sd's SlideshowImpl, without transitions and effects): the slides shown in turn,
// fitted into the screen on black, in full screen where the browser allows it. Space, Enter,
// Right, Down, Page Down, N and a click go on; Left, Up, Page Up, Backspace and P go back; Home
// and End go to the first and last slide; Escape and - end the show. After the last slide a black
// screen says so ("Click to exit presentation..."). Slides and that screen are painted on a canvas.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Controller } from '../controller.ts';
import { paintSlide } from '../render.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_PRES_SOFTEND } from '@lo/sd/inc/strings.ts';
import { t } from '@shell/i18n.ts';

export function SlideShow({ c, version }: { c: Controller; version: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const s = c.slideShow!;

  useEffect(() => {
    const el = wrap.current!;
    el.focus();
    // full screen as Impress's show is; a browser that refuses leaves the window filled
    if (!document.fullscreenElement) void el.requestFullscreen?.().catch(() => {});
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    // leaving the full screen the show entered (Escape in the browser) ends the show
    let bEntered = false;
    const fs = () => {
      if (document.fullscreenElement === el) bEntered = true;
      else if (bEntered && !document.fullscreenElement && c.slideShow) c.endShow();
    };
    document.addEventListener('fullscreenchange', fs);
    return () => { ro.disconnect(); document.removeEventListener('fullscreenchange', fs); };
  }, [c]);

  useLayoutEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const size2 = (w: number, h: number) => {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      return cv.getContext('2d')!;
    };
    if (s.bEnd) {
      // the end screen: black, the message at its top left
      const ctx = size2(size.w, size.h);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.fillStyle = '#ffffff';
      ctx.font = '16px system-ui, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(SdResId(STR_PRES_SOFTEND), 12, 12);
      return;
    }
    const p = c.slide(s.nPage);
    const scale = Math.min(size.w / p.GetWidth(), size.h / p.GetHeight());
    const ctx = size2(Math.floor(p.GetWidth() * scale), Math.floor(p.GetHeight() * scale));
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
    paintSlide(ctx, c.measurer, c.doc, p, { bEditView: false, fnGraphic: c.graphic });
  }, [s.nPage, s.bEnd, size, version, c]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if ([' ', 'Enter', 'ArrowRight', 'ArrowDown', 'PageDown', 'n', 'N'].includes(k)) c.showNext();
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'].includes(k)) c.showPrevious();
    else if (k === 'Home') c.showFirstOrLast(false);
    else if (k === 'End') c.showFirstOrLast(true);
    else if (k === 'Escape' || k === '-') c.endShow();
    else return;
    e.preventDefault();
  };

  return (
    <div ref={wrap} className="slide-show" data-testid="slide-show" tabIndex={0} role="dialog" aria-label={t('presentation.slideShow')}
      onKeyDown={onKeyDown} onClick={() => c.showNext()} onContextMenu={(e) => { e.preventDefault(); c.showPrevious(); }}>
      <canvas ref={canvas} data-testid="show-canvas" data-end={s.bEnd || undefined} />
      {/* what the canvas shows, for a screen reader */}
      <div className="sr-only" role="status" aria-live="polite">{s.bEnd ? SdResId(STR_PRES_SOFTEND) : t('presentation.slideOf', { n: s.nPage + 1, count: c.slideCount() })}</div>
    </div>
  );
}
