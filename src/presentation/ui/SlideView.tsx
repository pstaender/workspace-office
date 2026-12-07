// The edit view (DrawViewShell's window): the current slide painted on a canvas, fitted into the
// window and zoomed, and the text editor over the presentation object being edited. A click into
// a text object starts editing it (as a click into a placeholder does in Impress); Escape or a click
// outside ends it. The editor is an editable element with one block per paragraph; in an outline
// Tab and Shift+Tab (and Alt+Shift+Right and Left, Promote and Demote) change the paragraphs' level.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Controller } from '../controller.ts';
import { dispatch, outlineLevel } from '../commands.ts';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { attachPinchZoom } from '@shell/ui/pinchzoom.ts';
import { isMac } from './labels.ts';
import { fontStack } from '@lo/vcl/source/outdev/text.ts';
import { hitObject, paintSlide, paragraphStyle, TEXT_LEFT_DIST, TEXT_LOWER_DIST, TEXT_RIGHT_DIST, TEXT_UPPER_DIST } from '../render.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import { SdrTextVertAdjust, SvxAdjust } from '@lo/svx/source/svdraw/svdobj.ts';
import type { OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { t } from '@shell/i18n.ts';

/** The slide's scale (CSS pixels per 1/100 mm) and its position in the window. */
export function slideFit(c: Controller): { scale: number; x: number; y: number } {
  const p = c.slide(), M = Controller.VIEW_MARGIN, { w, h } = c.viewSize;
  const scale = c.viewZoom() * Controller.PX_PER_MM100;
  return { scale, x: Math.max(M, (w - p.GetWidth() * scale) / 2), y: Math.max(M, (h - p.GetHeight() * scale) / 2) };
}

export function SlideView({ c, version }: { c: Controller; version: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The slide's place in the view (the canvas paints only its visible part). */
  const page = useRef<HTMLDivElement>(null);
  /** Paints the visible part of the slide (on scrolling too). */
  const paint = useRef<() => void>(() => {});
  const editor = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  /** The slide point (1/100 mm) kept under the pointer or the fingers while pinch zooming, and where it is in the window. */
  const zoomAnchor = useRef<{ x: number; y: number; clientX: number; clientY: number } | null>(null);
  useEffect(() => {
    const el = wrap.current!;
    // Pinch zoom (trackpad, touch screen, Ctrl+wheel) zooms the slide about the point under the
    // pointer or the fingers, not the page
    const detachPinch = attachPinchZoom(el, (factor, clientX, clientY) => {
      const pg = page.current;
      if (!pg) return;
      // several events can arrive before a paint: the first anchor's slide point is kept
      if (!zoomAnchor.current) {
        const r = pg.getBoundingClientRect();
        const s = slideFit(c).scale;
        zoomAnchor.current = { x: (clientX - r.left) / s, y: (clientY - r.top) / s, clientX, clientY };
      } else Object.assign(zoomAnchor.current, { clientX, clientY });
      c.setZoom(c.viewZoom() * factor);
    }, isMac);
    const ro = new ResizeObserver(() => { c.viewSize = { w: el.clientWidth, h: el.clientHeight }; c.notify(); });
    ro.observe(el);
    let frame = 0;
    const onScroll = () => { frame ||= requestAnimationFrame(() => { frame = 0; paint.current(); }); };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { ro.disconnect(); detachPinch(); el.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, [c]);

  useEffect(() => {
    c.focusEditor = () => (editor.current ?? wrap.current)?.focus({ preventScroll: true });
    // the start-up's focusEditor may come before the first render: the view takes the focus nobody has
    if (document.activeElement === document.body) c.focusEditor();
    return () => { c.focusEditor = () => {}; };
  }, [c]);

  const p = c.slide();
  const fit = slideFit(c);
  const contentW = Math.max(c.viewSize.w, p.GetWidth() * fit.scale + 2 * Controller.VIEW_MARGIN);
  const contentH = Math.max(c.viewSize.h, p.GetHeight() * fit.scale + 2 * Controller.VIEW_MARGIN);
  const pEdited = c.editedObject();

  // after a pinch zoom, the view scrolls so the anchored slide point is under the pointer again
  useLayoutEffect(() => {
    const a = zoomAnchor.current, el = wrap.current;
    if (!a || !el) return;
    zoomAnchor.current = null;
    const r = el.getBoundingClientRect();
    el.scrollLeft = fit.x + a.x * fit.scale - (a.clientX - r.left);
    el.scrollTop = fit.y + a.y * fit.scale - (a.clientY - r.top);
  });

  // the slide painted at the device's resolution (through the ref, not state: it runs after every edit)
  useLayoutEffect(() => {
    // Only the part of the slide in the window is painted: a zoomed slide's whole canvas would be
    // too large to paint at every zoom step (and to keep in memory)
    paint.current = () => {
      const cv = canvas.current, el = wrap.current;
      if (!cv || !el) return;
      const dpr = window.devicePixelRatio || 1;
      const w = p.GetWidth() * fit.scale, h = p.GetHeight() * fit.scale;
      const left = Math.max(fit.x, Math.floor(el.scrollLeft)), top = Math.max(fit.y, Math.floor(el.scrollTop));
      const right = Math.min(fit.x + w, Math.ceil(el.scrollLeft + el.clientWidth)), bottom = Math.min(fit.y + h, Math.ceil(el.scrollTop + el.clientHeight));
      const vw = Math.max(0, Math.ceil(right - left)), vh = Math.max(0, Math.ceil(bottom - top));
      cv.width = Math.ceil(vw * dpr);
      cv.height = Math.ceil(vh * dpr);
      Object.assign(cv.style, { left: `${left}px`, top: `${top}px`, width: `${vw}px`, height: `${vh}px` });
      if (!vw || !vh) return;
      const ctx = cv.getContext('2d')!;
      ctx.setTransform(dpr * fit.scale, 0, 0, dpr * fit.scale, (fit.x - left) * dpr, (fit.y - top) * dpr);
      paintSlide(ctx, c.measurer, c.doc, p, { bEditView: true, pEdited });
    };
    paint.current();
  });

  // the edited text from the editor's blocks
  useEffect(() => {
    c.readEditedText = () => {
      const el = editor.current;
      if (!el) return null;
      return readParagraphs(el, c.slide().GetPresObjKind(c.editedObject()) === PresObjKind.Outline);
    };
    outlineLevel.change = (n) => { if (editor.current) changeLevel(editor.current, n, restyle); };
    return () => { c.readEditedText = () => null; outlineLevel.change = () => {}; };
  });

  /** Each paragraph block styled as its level is (font, indent, bullet). */
  const restyle = () => {
    const el = editor.current;
    const o = c.editedObject();
    if (!el || !o) return;
    const eKind = c.slide().GetPresObjKind(o);
    for (const b of blocksOf(el)) {
      const nDepth = eKind === PresObjKind.Outline ? Number(b.dataset.depth ?? 0) : -1;
      const st = paragraphStyle(c.doc, c.slide(), eKind, nDepth);
      const fmt = eKind === PresObjKind.Outline ? paragraphStyle(c.doc, c.slide(), PresObjKind.Outline, 0).EE_PARA_NUMBULLET?.[Math.min(8, nDepth)] : undefined;
      const size = (o.GetMergedItemSet().EE_CHAR_FONTHEIGHT ?? st.EE_CHAR_FONTHEIGHT ?? 635) * fit.scale;
      b.style.fontSize = `${size}px`;
      b.style.fontFamily = fontStack(st.EE_CHAR_FONTINFO ?? 'Liberation Sans');
      b.style.fontWeight = st.EE_CHAR_WEIGHT ? 'bold' : 'normal';
      b.style.fontStyle = st.EE_CHAR_ITALIC ? 'italic' : 'normal';
      b.style.color = st.EE_CHAR_COLOR ?? '#000';
      b.style.marginTop = `${(st.EE_PARA_ULSPACE_UPPER ?? 0) * fit.scale}px`;
      const adjust = o.GetMergedItemSet().EE_PARA_JUST ?? st.EE_PARA_JUST ?? SvxAdjust.Left;
      b.style.textAlign = adjust === SvxAdjust.Center ? 'center' : adjust === SvxAdjust.Right ? 'right' : 'left';
      const bBullet = !!fmt && b.dataset.bullet !== 'off';
      b.style.paddingLeft = fmt && !(b.dataset.bullet === 'off' && nDepth <= 0) ? `${fmt.nAbsLSpace * fit.scale}px` : '0';
      b.dataset.mark = bBullet ? fmt.cBullet : '';
      b.style.setProperty('--mark-left', `${fmt ? (fmt.nAbsLSpace + fmt.nFirstLineOffset) * fit.scale : 0}px`);
      b.style.setProperty('--mark-size', `${fmt ? fmt.nBulletRelSize : 100}%`);
    }
  };

  // the editor filled with the object's text when editing starts
  const editedKey = c.textEdit ? `${c.textEdit.nPage}/${c.textEdit.nObj}` : '';
  useLayoutEffect(() => {
    const el = editor.current;
    const o = c.editedObject();
    if (!el || !o) return;
    const opo = o.GetOutlinerParaObject();
    // an empty placeholder starts empty: its prompt goes (as Impress's does)
    const paras = o.IsEmptyPresObj() || !opo ? [{ aText: '', nDepth: 0 }] : opo.GetParagraphs();
    el.replaceChildren(...paras.map((pa) => {
      const d = document.createElement('div');
      d.dataset.depth = String(Math.max(0, pa.nDepth));
      if (pa.bBulletState === false) d.dataset.bullet = 'off';
      if (pa.aText) d.textContent = pa.aText; else d.appendChild(document.createElement('br'));
      return d;
    }));
    restyle();
    el.focus({ preventScroll: true });
    // the caret at the end of the text
    const sel = window.getSelection();
    sel?.selectAllChildren(el);
    sel?.collapseToEnd();
  }, [editedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => { restyle(); }, [fit.scale, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const toSlide = (e: { clientX: number; clientY: number }) => {
    const r = page.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / fit.scale, y: (e.clientY - r.top) / fit.scale };
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (editor.current?.contains(e.target as Node)) return;
    const { x, y } = toSlide(e);
    const o = hitObject(c.slide(), x, y);
    if (o && o === pEdited) return;
    e.preventDefault();
    if (o) c.beginTextEdit(o);
    else { c.endTextEdit(); wrap.current?.focus({ preventScroll: true }); }
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (c.dialog) return;
    const mod = e.ctrlKey || e.metaKey;
    if (c.textEdit) {
      if (e.key === 'Escape') { e.preventDefault(); c.endTextEdit(); wrap.current?.focus({ preventScroll: true }); return; }
      const bOutline = c.slide().GetPresObjKind(pEdited) === PresObjKind.Outline;
      if (e.key === 'Tab' && !mod && !e.altKey && bOutline) {
        e.preventDefault();
        changeLevel(editor.current!, e.shiftKey ? -1 : 1, restyle);
        return;
      }
      // clipboard keys stay native; other commands with a modifier run (Undo ends the edit first)
      if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV', 'KeyA'].includes(e.code)) return;
      if (mod || e.altKey || /^F\d+$/.test(e.key)) {
        const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
        if (cmd === '.uno:Undo' || cmd === '.uno:Redo') return; // the editor's own undo while editing
        if (cmd && dispatch(c, cmd)) e.preventDefault();
      }
      return;
    }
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

  // the editor over the edited object
  let editorBox: React.CSSProperties | null = null;
  if (pEdited) {
    const r = pEdited.GetLogicRect();
    const st = paragraphStyle(c.doc, c.slide(), c.slide().GetPresObjKind(pEdited), 0);
    const eV = pEdited.GetMergedItemSet().SDRATTR_TEXT_VERTADJUST ?? st.SDRATTR_TEXT_VERTADJUST ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
    editorBox = {
      left: fit.x + r.Left() * fit.scale, top: fit.y + r.Top() * fit.scale,
      width: r.GetWidth() * fit.scale, minHeight: r.GetHeight() * fit.scale,
      padding: `${TEXT_UPPER_DIST * fit.scale}px ${TEXT_RIGHT_DIST * fit.scale}px ${TEXT_LOWER_DIST * fit.scale}px ${TEXT_LEFT_DIST * fit.scale}px`,
      justifyContent: eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? 'center' : eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? 'flex-end' : 'flex-start',
    };
  }

  return (
    <div ref={wrap} className="slide-view" tabIndex={0} role="application" aria-label={t('presentation.slideView', { n: c.curPage + 1 })}
      data-testid="slide-view" onKeyDown={onKeyDown} onMouseDown={onMouseDown}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      <div className="slide-scroll" style={{ width: contentW, height: contentH }}>
        <div ref={page} className="slide-page" data-testid="slide-page" style={{ left: fit.x, top: fit.y, width: p.GetWidth() * fit.scale, height: p.GetHeight() * fit.scale }} />
        <canvas ref={canvas} className="slide-canvas" data-testid="slide-canvas" />
        {editorBox && (
          <div ref={editor} className="text-editor" contentEditable suppressContentEditableWarning spellCheck
            data-testid="text-editor" role="textbox" aria-multiline="true" style={editorBox}
            onInput={restyle} onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }} />
        )}
      </div>
      {menu && <ContextMenu c={c} name="page" x={menu.x} y={menu.y} close={() => setMenu(null)} />}
    </div>
  );
}

/** The editor's paragraph blocks (a stray text node is wrapped into one). */
function blocksOf(el: HTMLElement): HTMLElement[] {
  for (const n of [...el.childNodes]) {
    if (n.nodeType === Node.TEXT_NODE || (n instanceof HTMLElement && n.tagName !== 'DIV' && n.tagName !== 'P')) {
      const d = document.createElement('div');
      d.dataset.depth = '0';
      el.replaceChild(d, n);
      d.appendChild(n);
    }
  }
  return [...el.children] as HTMLElement[];
}

/** The paragraphs of the editor: each block's text and level. */
function readParagraphs(el: HTMLElement, bOutline: boolean): OutlinerParagraph[] {
  return blocksOf(el).map((b) => {
    const aText = (b.innerText ?? b.textContent ?? '').replace(/\n$/, '').replace(/\n/g, ' ');
    if (!bOutline) return { aText, nDepth: -1 };
    const nDepth = Number(b.dataset.depth ?? 0);
    return b.dataset.bullet === 'off' ? { aText, nDepth, bBulletState: false } : { aText, nDepth };
  });
}

/** Promote (-1) or demote (+1) the paragraphs of the selection, between the first and the ninth level. */
function changeLevel(el: HTMLElement, nDelta: number, restyle: () => void): void {
  const sel = window.getSelection();
  const blocks = blocksOf(el);
  const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  const hit = range ? blocks.filter((b) => range.intersectsNode(b)) : [];
  for (const b of hit.length ? hit : blocks.slice(-1)) {
    const n = Math.min(8, Math.max(0, Number(b.dataset.depth ?? 0) + nDelta));
    b.dataset.depth = String(n);
    // a level changed gets its bullet (OutlineView switches the bullet on with the level)
    delete b.dataset.bullet;
  }
  restyle();
}
