// The slide pane (View > Slide Pane, the slide sorter in Impress's left pane): a thumbnail of each
// slide, the current one marked, hidden ones dimmed. A click shows a slide, Ctrl+click toggles it in
// the selection and Shift+click extends the selection to it; the slides selected can be dragged to
// another place; the context menu is Impress's slide sorter's (pagepane).
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Controller } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { paintSlide } from '../render.ts';
import { t } from '@shell/i18n.ts';

/** A thumbnail's width, CSS pixels. */
const THUMB_W = 168;

function Thumbnail({ c, n, version }: { c: Controller; n: number; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const p = c.slide(n);
  const h = Math.round((THUMB_W * p.GetHeight()) / p.GetWidth());
  useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(THUMB_W * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d')!;
    const s = (THUMB_W * dpr) / p.GetWidth();
    ctx.setTransform(s, 0, 0, s, 0, 0);
    paintSlide(ctx, c.measurer, c.doc, p, { bEditView: false });
  }, [version, p, h, c]);
  return <canvas ref={ref} style={{ width: THUMB_W, height: h }} />;
}

export function SlidePane({ c, version }: { c: Controller; version: number }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const count = c.slideCount();

  // the current slide scrolled into view
  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>('.slide-thumb.current')?.scrollIntoView({ block: 'nearest' });
  }, [c.curPage, count]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod && !e.altKey) {
      const to = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? c.curPage - 1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? c.curPage + 1
        : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null;
      if (to !== null) { e.preventDefault(); c.setCurrentSlide(to, e.shiftKey ? 'extend' : 'only'); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); dispatch(c, '.uno:DeleteSlide'); return; }
      if (e.key === 'Enter') { e.preventDefault(); c.focusEditor(); return; }
    }
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
    const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (cmd && dispatch(c, cmd)) e.preventDefault();
    else if (cmd === '.uno:Save') e.preventDefault();
  };

  /** The slide a drop at a point goes before (in the upper half of a thumbnail: before it). */
  const dropIndex = (y: number): number => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('.slide-thumb') ?? [])];
    for (let i = 0; i < items.length; i++) {
      const r = items[i]!.getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return items.length;
  };

  return (
    <nav className="slide-pane" aria-label={t('presentation.slidePane')} data-testid="slide-pane" ref={list} tabIndex={0} onKeyDown={onKeyDown}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-slides')) { e.preventDefault(); setDrop(dropIndex(e.clientY)); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
      onDrop={(e) => { e.preventDefault(); const n = dropIndex(e.clientY); setDrop(null); c.dropSlides(n); }}>
      {Array.from({ length: count }, (_, i) => {
        const p = c.slide(i);
        const cls = `slide-thumb${i === c.curPage ? ' current' : ''}${p.IsSelected() ? ' selected' : ''}${p.IsExcluded() ? ' hidden' : ''}${drop === i ? ' drop-before' : ''}${drop === count && i === count - 1 ? ' drop-after' : ''}`;
        return (
          <div key={i} className={cls} data-testid="slide-thumb" role="button" aria-current={i === c.curPage ? 'true' : undefined}
            aria-label={p.GetName()} title={p.GetName()} draggable
            onMouseDown={(e) => {
              if (e.button === 2 && p.IsSelected()) { c.setCurrentSlide(i, 'keep'); return; }
              c.setCurrentSlide(i, e.shiftKey ? 'extend' : e.ctrlKey || e.metaKey ? 'toggle' : p.IsSelected() && e.button === 0 ? 'keep' : 'only');
            }}
            onClick={(e) => { if (!e.shiftKey && !e.ctrlKey && !e.metaKey && c.selectedSlides().length > 1) c.setCurrentSlide(i, 'only'); }}
            onDoubleClick={() => c.focusEditor()}
            onDragStart={(e) => { e.dataTransfer.setData('application/x-slides', String(i)); e.dataTransfer.effectAllowed = 'move'; }}>
            <span className="slide-number">{i + 1}</span>
            <Thumbnail c={c} n={i} version={version} />
          </div>
        );
      })}
      {menu && <ContextMenu c={c} name={c.selectedSlides().length ? 'pagepane' : 'pagepanenosel'} x={menu.x} y={menu.y} close={() => setMenu(null)} />}
    </nav>
  );
}
