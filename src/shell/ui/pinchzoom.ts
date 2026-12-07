// Pinch zoom for a document view, shared by the apps: it scales the document, never the page.
// A trackpad pinch arrives as ctrl+wheel (Chromium, Firefox; also Ctrl or Cmd with a mouse
// wheel) or as Safari's gesture events; a touch screen's pinch as two touches moving apart or
// together. Every listener is non-passive, so the browser's own page zoom is prevented.
// The events only prevent the page zoom and collect the factor; the view zooms once per frame.
// A pinch sends an event per frame or more: zooming (and painting) in each made Firefox, which
// waits only so long for a page to cancel a pinch's events, zoom the page itself.

/** Zooms by a factor about a point of the window (the pointer, or the middle of the fingers). */
export type ZoomAt = (factor: number, clientX: number, clientY: number) => void;

/** Attaches pinch zoom to an element; returns the function that detaches it. */
export function attachPinchZoom(el: HTMLElement, zoomAtNow: ZoomAt, isMac: boolean): () => void {
  let pending: { factor: number; x: number; y: number } | null = null;
  let frame = 0;
  const zoomAt: ZoomAt = (factor, x, y) => {
    if (pending) Object.assign(pending, { factor: pending.factor * factor, x, y });
    else pending = { factor, x, y };
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      const p = pending;
      pending = null;
      if (p && p.factor !== 1) zoomAtNow(p.factor, p.x, p.y);
    });
  };
  const wheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !(isMac && e.metaKey)) return;
    e.preventDefault();
    const dy = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
    zoomAt(Math.exp(-Math.max(-30, Math.min(30, dy)) * 0.01), e.clientX, e.clientY);
  };

  // Safari: the scale since the gesture began
  let gestureScale = 1;
  type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
  const gestureStart = (e: Event) => { e.preventDefault(); gestureScale = 1; };
  const gestureChange = (e: Event) => {
    e.preventDefault();
    const g = e as GestureEvent;
    zoomAt(g.scale / gestureScale, g.clientX, g.clientY);
    gestureScale = g.scale;
  };

  // Touch screens: the distance between two fingers; one finger still scrolls
  let touchDistance = 0;
  const two = (e: TouchEvent) => {
    const [a, b] = [e.touches[0]!, e.touches[1]!];
    return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
  };
  const touchStart = (e: TouchEvent) => {
    if (e.touches.length !== 2) { touchDistance = 0; return; }
    touchDistance = two(e).d;
  };
  const touchMove = (e: TouchEvent) => {
    if (e.touches.length !== 2 || !touchDistance) return;
    e.preventDefault();
    const t = two(e);
    if (t.d > 0) zoomAt(t.d / touchDistance, t.x, t.y);
    touchDistance = t.d;
  };
  const touchEnd = (e: TouchEvent) => { if (e.touches.length < 2) touchDistance = 0; };

  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('gesturestart', gestureStart);
  el.addEventListener('gesturechange', gestureChange);
  el.addEventListener('gestureend', gestureStart);
  el.addEventListener('touchstart', touchStart, { passive: true });
  el.addEventListener('touchmove', touchMove, { passive: false });
  el.addEventListener('touchend', touchEnd);
  el.addEventListener('touchcancel', touchEnd);
  return () => {
    cancelAnimationFrame(frame);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('gesturestart', gestureStart);
    el.removeEventListener('gesturechange', gestureChange);
    el.removeEventListener('gestureend', gestureStart);
    el.removeEventListener('touchstart', touchStart);
    el.removeEventListener('touchmove', touchMove);
    el.removeEventListener('touchend', touchEnd);
    el.removeEventListener('touchcancel', touchEnd);
  };
}
