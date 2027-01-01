// The slide show (sd's SlideshowImpl): the slides shown in turn, fitted into the screen on black,
// in full screen where the browser allows it, each going forward entering with its transition
// (the slide show engine's slide changes: the slides as bitmaps composed in the change's layers;
// a click ends it), their custom animations played by the slide show engine (SlideAnimations):
// each click starts the slide's next effects (a click while they run ends them), after the last
// the next slide comes, by itself after the slide's time when it changes automatically. Space,
// Enter, Right, Down, Page Down, N and a click go on; Left, Up, Page Up, Backspace and P go back
// (an effect at a time); Home and End go to the first and last slide; Escape and - end the show.
// After the last slide a black screen says so ("Click to exit presentation..."). Slides and that
// screen are painted on a canvas, frame by frame while effects run. Slide Show Settings: in a window
// the show only fills the browser's window, an endless one has a pause screen ("Pause...") between
// its rounds, a click on the background need not change slides, the mouse pointer may be hidden.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Controller } from '../controller.ts';
import { paintSlide } from '../render.ts';
import { linkAt, openURL } from '../hyperlinks.ts';
import { animatedPaintOptions, paintSlideChange } from '../showpaint.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_PRES_PAUSE, STR_PRES_SOFTEND } from '@lo/sd/inc/strings.ts';
import { t } from '@shell/i18n.ts';

export function SlideShow({ c, version }: { c: Controller; version: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const s = c.slideShow!;
  const rSettings = c.doc.getPresentationSettings();
  const sScreen = s.bEnd ? SdResId(STR_PRES_SOFTEND) : s.bPause ? SdResId(STR_PRES_PAUSE) : null;

  useEffect(() => {
    const el = wrap.current!;
    el.focus();
    // full screen as Impress's show is; a browser that refuses leaves the window filled
    if (!document.fullscreenElement && c.doc.getPresentationSettings().mbFullScreen) void el.requestFullscreen?.().catch(() => {});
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
    if (sScreen !== null) {
      // the end or pause screen: black, the message at its top left
      const ctx = size2(size.w, size.h);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.fillStyle = '#ffffff';
      ctx.font = '16px system-ui, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(sScreen, 12, 12);
      return;
    }
    const p = c.showSlide(s.nPage);
    const scale = Math.min(size.w / p.GetWidth(), size.h / p.GetHeight());
    const ctx = size2(Math.floor(p.GetWidth() * scale), Math.floor(p.GetHeight() * scale));
    /** A slide at its clicks' effects at a time, painted into a context. */
    const paintPage = (x: CanvasRenderingContext2D, nPage: number, nClicks: number, fTime: number): void => {
      const pPage = c.showSlide(nPage);
      const anim = c.slideAnimations(nPage);
      const nGroup = anim.getGroupAfterClicks(nClicks);
      x.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
      x.globalAlpha = 1;
      const o = anim.hasEffects() ? animatedPaintOptions(pPage, anim.getStates(nGroup, fTime)) : {};
      paintSlide(x, c.measurer, c.doc, pPage, { bEditView: false, fnGraphic: c.graphic, ...o });
    };
    // the transition: the slides it changes between as bitmaps (the leaving one with all its
    // effects, the entering one before its first), composed in the change's layers
    const tr = s.trans;
    let paintTransition: ((t: number) => void) | null = null;
    if (tr) {
      const bitmap = (nPage: number, nClicks: number, fTime: number): HTMLCanvasElement => {
        const b = document.createElement('canvas');
        b.width = cv.width;
        b.height = cv.height;
        const x = b.getContext('2d')!;
        if (nPage < 0) { x.fillStyle = '#000000'; x.fillRect(0, 0, b.width, b.height); } else paintPage(x, nPage, nClicks, fTime);
        return b;
      };
      const leaving = bitmap(tr.nFrom, tr.nFrom < 0 ? 0 : c.slideAnimations(tr.nFrom).getClickCount(), Infinity);
      const entering = bitmap(s.nPage, 0, 0);
      paintTransition = (t: number) => paintSlideChange(ctx, tr.change(t), leaving, entering);
    }
    const anim = c.slideAnimations(s.nPage);
    const nGroup = anim.getGroupAfterClicks(s.nClicks);
    const fDuration = nGroup >= 0 ? anim.getGroupDuration(nGroup) : 0;
    // the slide at a time of its last click's effects
    const paint = (fTime: number): void => paintPage(ctx, s.nPage, s.nClicks, fTime);
    const bTransition = (now: number) => !!tr && paintTransition && (now - tr.fStart) / 1000 < tr.fDuration;
    if (!bTransition(performance.now()) && (s.fStart === -Infinity || nGroup < 0 || fDuration === 0)) {
      paint(Infinity);
      canvas.current?.setAttribute('data-effects-done', 'true');
      return;
    }
    // the transition, then the effects run: a frame at a time until their end
    let nFrame = 0;
    const frame = (): void => {
      const now = performance.now();
      if (bTransition(now)) {
        paintTransition!((now - tr!.fStart) / 1000 / tr!.fDuration);
        nFrame = requestAnimationFrame(frame);
        return;
      }
      const fTime = Math.max(0, (now - s.fStart) / 1000);
      paint(nGroup < 0 || fTime >= fDuration ? Infinity : fTime);
      if (nGroup >= 0 && fTime < fDuration) nFrame = requestAnimationFrame(frame);
      else canvas.current?.setAttribute('data-effects-done', 'true');
    };
    canvas.current?.removeAttribute('data-effects-done');
    frame();
    return () => cancelAnimationFrame(nFrame);
  }, [s.nPage, sScreen, s.nClicks, s.fStart, s.trans, size, version, c]);

  // a slide that changes automatically goes on its time after its transition and effects
  // (notifySlideAnimationsEnded's interruptable delay)
  useEffect(() => {
    const fWait = c.showAutomaticNext();
    if (fWait === null) return;
    const now = performance.now();
    const anim = c.slideAnimations(s.nPage);
    const nGroup = anim.getGroupAfterClicks(s.nClicks);
    const fEnd = s.fStart === -Infinity ? now : s.fStart + (nGroup >= 0 ? anim.getGroupDuration(nGroup) : 0) * 1000;
    const id = setTimeout(() => c.showNext(), Math.max(0, fEnd - now) + fWait * 1000);
    return () => clearTimeout(id);
  }, [s, c]);

  // the pause of an endless show
  useEffect(() => {
    if (!s.bPause) return;
    const id = setTimeout(() => c.showNext(), c.doc.getPresentationSettings().mnPauseTimeout * 1000);
    return () => clearTimeout(id);
  }, [s, c]);

  // Rehearse Timings (RehearseTimingsActivity): the clock runs from the end of the slide's effects
  const [clock, setClock] = useState<{ fStart: number; nSeconds: number } | null>(null);
  useEffect(() => {
    setClock(null);
    if (!c.rehearsing || s.bEnd) return;
    const anim = c.slideAnimations(s.nPage);
    if (s.nClicks < anim.getClickCount()) return;
    const nGroup = anim.getGroupAfterClicks(s.nClicks);
    const fStart = s.fStart === -Infinity ? performance.now() : s.fStart + (nGroup >= 0 ? anim.getGroupDuration(nGroup) : 0) * 1000;
    const tick = () => { const f = (performance.now() - fStart) / 1000; if (f >= 0) setClock({ fStart, nSeconds: Math.trunc(f) }); };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [s, c]);
  const clockText = (n: number) => [Math.trunc(n / 3600), Math.trunc((n % 3600) / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':');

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

  /** The link under the mouse (not while the transition runs). */
  const linkUnder = (e: React.MouseEvent): string | null => {
    const r = canvas.current?.getBoundingClientRect();
    if (!r || s.bEnd || s.bPause || c.showTransitionRunning()) return null;
    const p = c.slide(s.nPage), f = p.GetWidth() / r.width;
    return linkAt(c, p, (e.clientX - r.left) * f, (e.clientY - r.top) * f);
  };
  const onClick = (e: React.MouseEvent) => {
    const url = linkUnder(e);
    if (url) openURL(c, url); else if (s.bEnd || !rSettings.mbLockedPages) c.showNext();
  };

  return (
    <div ref={wrap} className="slide-show" data-testid="slide-show" tabIndex={0} role="dialog" aria-label={t('presentation.slideShow')}
      onKeyDown={onKeyDown} onClick={onClick} onMouseMove={(e) => { const cur = linkUnder(e) ? 'pointer' : rSettings.mbMouseVisible ? 'default' : ''; if (e.currentTarget.style.cursor !== cur) e.currentTarget.style.cursor = cur; }} onContextMenu={(e) => { e.preventDefault(); c.showPrevious(); }}>
      <canvas ref={canvas} data-testid="show-canvas" data-end={s.bEnd || undefined} data-pause={s.bPause || undefined} />
      {clock && !s.bEnd && <button type="button" className="rehearse-clock" data-testid="rehearse-clock" tabIndex={-1} title={t('presentation.rehearse.take')}
        onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); c.takeRehearsedTime((performance.now() - clock.fStart) / 1000); }}>{clockText(clock.nSeconds)}</button>}
      {/* what the canvas shows, for a screen reader */}
      <div className="sr-only" role="status" aria-live="polite">{sScreen ?? t('presentation.slideOf', { n: s.nPage + 1, count: c.showSlideCount() })}</div>
    </div>
  );
}
