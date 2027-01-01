// The edit view (DrawViewShell's window): the current slide painted on a canvas, fitted into the
// window and zoomed. A click into a text object starts editing it (as a click into a placeholder
// does in Impress), the caret where it was clicked; Escape or a click outside ends it. A click on
// another object (a picture, a shape, a placeholder's border) marks it, Shift+click adds to the
// marks, dragging moves the marked objects and their handles resize them; dragging on the empty
// slide marks the objects inside; a double click (or typing, Enter, F2) edits a shape's text. With
// a drawing tool chosen, dragging draws the object (FuConstruct). Delete removes the marked
// objects, the arrow keys move them (Alt by a pixel), Tab marks the next one. A click on marked objects
// shows their rotation handles (turnhandles.ts), a second one the size handles again. The edited
// text, its selection and caret are painted on the canvas as well (src/presentation/textedit.ts
// holds them); the keyboard's target is a hidden text input at the caret, as in Writer, which
// also shows what an input method composes. In an outline Tab and Shift+Tab (and Promote and
// Demote) change the paragraphs' level. A click into a table edits the cell's text, dragging over
// cells selects them, dragging an edge changes the column's width or row's height; Tab goes to the
// next cell. A double click on a group enters it, one on the empty slide leaves it.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Controller } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { isMac } from '@shell/ui/labels.ts';
import { caretX, editsOnClick, indexAtX, layoutText, lineOf, paintSlide, positionAt, type TextFrame } from '../render.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import { SdrObjKind, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import type { SdrHdl, SdrHdlKind } from '@lo/svx/source/svdraw/svdedtv.ts';
import { Point, Rectangle } from '@lo/tools/source/generic/gen.ts';
import { TurnedCorners, UnturnPoint } from '@lo/svx/source/svdraw/svdtrans.ts';
import { SetMarkedLogicRect, TurnedDragRect } from '@lo/svx/source/svdraw/svddrgmt.ts';
import { croppable, croppedTo, putCrop } from '../objectcommands.ts';
import { beginTurn, isTurnHandle, paintTurnHandles, turnCursor, turnedCursor, type TurnDrag } from './turnhandles.ts';
import { copyObjects, createObject, insertImageFile, pasteClipboard } from '../drawing.ts';
import type { SlideTextEdit, TextPos } from '../textedit.ts';
import { linkAt, linkAtCursor, openURL } from '../hyperlinks.ts';
import { t } from '@shell/i18n.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { editChart } from '../charts.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';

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
/** The handles' half size and the hit tolerance, CSS pixels. */
const HDL = 4, HIT_TOL = 4;
/** A drag starts once the mouse moved this far (CSS pixels). */
const DRAG_START = 3;

/** What the mouse drags: the marked objects, a handle, a new object, or a rubber band marking objects. */
type Drag =
  | TurnDrag
  | { kind: 'move'; start: Point; dx: number; dy: number; bStarted: boolean }
  | { kind: 'resize'; hdl: SdrHdl; rect: Rectangle; cur: Rectangle | null; line?: [Point, Point]; turned?: SdrObject }
  | { kind: 'create'; tool: string; start: Point; end: Point }
  | { kind: 'edge'; pTable: SdrTableObj; bHorizontal: boolean; nEdge: number; nPos: number; nMin: number; nMax: number; nOffset: number }
  | { kind: 'band'; start: Point; end: Point; bAdd: boolean };

/** What a double click on an empty placeholder of a kind inserts. */
const EMPTY_OBJECT_COMMANDS: Partial<Record<PresObjKind, string>> = { [PresObjKind.Table]: '.uno:InsertTable', [PresObjKind.Graphic]: '.uno:InsertGraphic', [PresObjKind.Chart]: '.uno:InsertObjectChart' };

/** The cursor over a handle. */
const HANDLE_CURSOR: Record<SdrHdlKind, string> = {
  UpperLeft: 'nwse-resize', LowerRight: 'nwse-resize', UpperRight: 'nesw-resize', LowerLeft: 'nesw-resize',
  Upper: 'ns-resize', Lower: 'ns-resize', Left: 'ew-resize', Right: 'ew-resize', Poly0: 'crosshair', Poly1: 'crosshair',
};

/**
 * SdrDragResize: the rectangle a handle dragged to a point makes of the marked rectangle; a corner
 * keeps the proportions when bKeepRatio (a graphic's, or with Shift).
 */
function resizedRect(r: Rectangle, eKind: SdrHdlKind, p: Point, bKeepRatio: boolean): Rectangle {
  let l = r.Left(), t = r.Top(), rt = r.Right(), b = r.Bottom();
  if (eKind === 'UpperLeft' || eKind === 'Left' || eKind === 'LowerLeft') l = p.X();
  if (eKind === 'UpperRight' || eKind === 'Right' || eKind === 'LowerRight') rt = p.X();
  if (eKind === 'UpperLeft' || eKind === 'Upper' || eKind === 'UpperRight') t = p.Y();
  if (eKind === 'LowerLeft' || eKind === 'Lower' || eKind === 'LowerRight') b = p.Y();
  const bCorner = eKind === 'UpperLeft' || eKind === 'UpperRight' || eKind === 'LowerLeft' || eKind === 'LowerRight';
  if (bKeepRatio && bCorner && r.GetWidth() > 1 && r.GetHeight() > 1) {
    const fx = (rt - l) / (r.Right() - r.Left() || 1), fy = (b - t) / (r.Bottom() - r.Top() || 1);
    const f = Math.abs(fx) > Math.abs(fy) ? fx : fy;
    const w = (r.Right() - r.Left()) * Math.abs(f) * Math.sign(fx || 1), h = (r.Bottom() - r.Top()) * Math.abs(f) * Math.sign(fy || 1);
    if (eKind === 'UpperLeft') { l = rt - w; t = b - h; } else if (eKind === 'UpperRight') { rt = l + w; t = b - h; } else if (eKind === 'LowerLeft') { l = rt - w; b = t + h; } else { rt = l + w; b = t + h; }
  }
  const out = new Rectangle(Math.round(Math.min(l, rt)), Math.round(Math.min(t, b)), Math.round(Math.max(l, rt)), Math.round(Math.max(t, b)));
  if (out.Right() - out.Left() < 10) out.mnRight = out.mnLeft + 10;
  if (out.Bottom() - out.Top() < 10) out.mnBottom = out.mnTop + 10;
  return out;
}

/** Whether an object is in a group of a list. */
function insideOf(rList: Iterable<SdrObject>, pObj: SdrObject): boolean {
  for (const o of rList) { const p = o.GetSubList(); if (o === pObj || (p && insideOf(p, pObj))) return true; }
  return false;
}

export function SlideView({ c, version }: { c: Controller; version: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [orderRef, setOrderRef] = useState<SdrObject | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const caretOn = useRef(true);
  const focused = useRef(false);
  const composing = useRef(false);
  const clicks = useRef({ n: 0, at: 0, x: 0, y: 0 });
  const [menu, setMenu] = useState<{ x: number; y: number; name: string } | null>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => { c.viewSize = { w: el.clientWidth, h: el.clientHeight }; c.notify(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [c]);

  useEffect(() => {
    // the centre of the slide's visible part, where Insert > Image puts an image
    c.visibleCenter = () => {
      const w = wrap.current, cv = canvas.current;
      if (!w || !cv) return null;
      const wr = w.getBoundingClientRect(), r = cv.getBoundingClientRect(), f = slideFit(c);
      const x = (Math.max(wr.left, r.left) + Math.min(wr.right, r.right)) / 2, y = (Math.max(wr.top, r.top) + Math.min(wr.bottom, r.bottom)) / 2;
      return { x: (x - r.left) / f.scale, y: (y - r.top) / f.scale };
    };
    return () => { c.visibleCenter = () => null; };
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
  const layout = (o: SdrObject, e: SlideTextEdit): TextFrame => layoutText(c.measurer, c.doc, c.slide(), o, e.paras);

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
    // the edited cell grows with its text, and its row with it
    const pEditedNow = c.editedObject();
    if (pEditedNow instanceof Cell) pEditedNow.notifyModified();
    const pEntered = c.view.GetGroups();
    paintSlide(ctx, c.measurer, c.doc, pg, {
      bEditView: true, pEdited: pEditedNow, fnGraphic: c.graphic,
      // with a group entered the objects outside it are paler (its own are painted inside it)
      ...(pEntered.length ? { fnGhosted: (o: SdrObject) => { const pList = pEntered.at(-1)!.GetSubList()!; return !pEntered.includes(o) && pList.GetOrdNum(o) < 0 && !insideOf(pList, o); } } : {}),
      edit: e ? { paras: e.paras, caret: e.caret, anchor: e.anchor, bCaret: caretOn.current && focused.current && !composing.current } : null,
    });
    paintMarks(ctx, f.scale);
  };

  /** The marked objects' handles (SdrHdlList) and what a drag shows: the outline the objects go to, the band, the new object. */
  const paintMarks = (ctx: CanvasRenderingContext2D, scale: number) => {
    const px = 1 / scale;
    const d = drag.current;
    ctx.save();
    ctx.lineWidth = px;
    const dashed = (r: Rectangle) => {
      ctx.setLineDash([3 * px, 3 * px]);
      ctx.strokeStyle = '#000000';
      ctx.strokeRect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
      ctx.setLineDash([3 * px, 3 * px]);
      ctx.lineDashOffset = 3 * px;
      ctx.strokeStyle = '#ffffff';
      ctx.strokeRect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
      ctx.lineDashOffset = 0;
    };
    /** An object's outline, turned and slanted as it is, moved by (dx, dy). */
    const outline = (o: SdrObject, dx = 0, dy = 0, r = o.GetLogicRect()) => {
      const [a, b, d2, c2] = TurnedCorners(r, o.GetShearAngle(), o.GetRotateAngle());
      for (const [color, off] of [['#000000', 0], ['#ffffff', 3 * px]] as const) {
        ctx.setLineDash([3 * px, 3 * px]);
        ctx.lineDashOffset = off;
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (const [i, q] of [a, b, c2, d2].entries()) (i ? ctx.lineTo : ctx.moveTo).call(ctx, q.X() + dx, q.Y() + dy);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.lineDashOffset = 0;
    };
    const dashedLine = (a: Point, b: Point) => {
      ctx.setLineDash([3 * px, 3 * px]);
      ctx.strokeStyle = '#000000';
      ctx.beginPath(); ctx.moveTo(a.X(), a.Y()); ctx.lineTo(b.X(), b.Y()); ctx.stroke();
    };
    if (d?.kind === 'move' && d.bStarted) {
      for (const o of c.view.GetMarkedObjectList()) outline(o, d.dx, d.dy);
    } else if (d?.kind === 'turn') {
      for (const o of d.preview) outline(o);
    } else if (d?.kind === 'resize' && d.cur) {
      if (d.line) dashedLine(d.line[0], d.line[1]); else if (d.turned) outline(d.turned, 0, 0, d.cur); else dashed(d.cur);
    } else if (d?.kind === 'band' || (d?.kind === 'create' && d.tool !== 'line')) {
      dashed(Rectangle.Normalize(d.start, d.end));
    } else if (d?.kind === 'create') dashedLine(d.start, d.end);
    else if (d?.kind === 'edge') {
      const r = d.pTable.GetSnapRect(), n = d.nPos + d.nOffset;
      if (d.bHorizontal) dashedLine(new Point(r.Left(), r.Top() + n), new Point(r.Right(), r.Top() + n));
      else dashedLine(new Point(r.Left() + n, r.Top()), new Point(r.Left() + n, r.Bottom()));
    }
    // the selected cells of a table
    const sel = c.tables.selectionRect();
    if (sel) { ctx.setLineDash([]); ctx.fillStyle = 'rgba(0, 120, 215, 0.3)'; ctx.fillRect(sel.Left(), sel.Top(), sel.GetWidth(), sel.GetHeight()); }
    if (!c.textEdit) {
      ctx.setLineDash([]);
      if (c.handleMode() === 'rotate') paintTurnHandles(ctx, c, HDL * px, px, d?.kind === 'turn' ? d : null);
      else for (const h of c.view.GetHdlList()) {
        const x = h.aPos.X(), y = h.aPos.Y(), s2 = HDL * px;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - s2, y - s2, 2 * s2, 2 * s2);
        ctx.strokeStyle = '#1e6fd9';
        ctx.lineWidth = 1.5 * px;
        if (c.handleMode() === 'crop') { ctx.fillStyle = '#1e6fd9'; ctx.fillRect(x - s2, y - s2, 2 * s2, 2 * s2); }
        ctx.strokeRect(x - s2, y - s2, 2 * s2, 2 * s2);
      }
    }
    ctx.restore();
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
  const editedKey = c.textEdit ? `${c.textEdit.nPage}/${c.textEdit.nObj}/${c.textEdit.aPath ?? ''}/${c.textEdit.aCell ? `${c.textEdit.aCell.mnCol},${c.textEdit.aCell.mnRow}` : ''}` : '';
  useLayoutEffect(() => {
    // not from the Find and Replace bar, whose matches are edited texts
    if (editedKey && !document.activeElement?.closest('.findbar')) input.current?.focus({ preventScroll: true });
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
  const positionAtPoint = (o: SdrObject, e: SlideTextEdit, pt: { clientX: number; clientY: number }, bTurned = false): TextPos => {
    const q = toSlide(pt);
    // (while it is edited, the text of a turned object is shown upright, as in Impress; the click that starts it is on the turned text)
    const u = bTurned ? UnturnPoint(new Point(Math.round(q.x), Math.round(q.y)), o) : null;
    const [x, y] = u ? [u.X(), u.Y()] : [q.x, q.y];
    const lay = layout(o, e);
    return positionAt(c.measurer, lay, e.paras, x - lay.frame.Left(), y - lay.frame.Top());
  };

  /** Starts or goes on editing an object's text at the clicked point (a double click selects a word, a triple click the paragraph). */
  const editAt = (o: SdrObject, e: ReactMouseEvent, n: number) => {
    const bSame = o === c.editedObject();
    if (!bSame) {
      (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.findbar')?.querySelector<HTMLElement>(':focus')?.blur();
      c.beginTextEdit(o);
    }
    const te = c.textEdit?.edit;
    if (!te) return;
    input.current?.focus({ preventScroll: true });
    const pos = positionAtPoint(o, te, e, !bSame);
    if (n === 2 && bSame) te.selectWord(pos);
    else if (n >= 3) te.selectParagraph(pos.nPara);
    else te.setCaret(pos, e.shiftKey && bSame);
    moved();
    // dragging selects
    if (n > 1) return;
    const pTable = o instanceof Cell ? o.GetObject() : null, aFrom = c.textEdit?.aCell;
    const onMove = (ev: MouseEvent) => {
      if (pTable && aFrom) {
        // out of the cell: the cells from it to the mouse's are selected
        const q = toSlide(ev), h = pTable.CheckTableHit(new Point(Math.round(q.x), Math.round(q.y)), 0);
        const bCells = c.tables.controller.isCellSelectionMode();
        if (h.eKind !== 'NONE' && c.tables.dragTo(aFrom, { mnCol: Math.min(h.aPos.mnCol, pTable.getColumnCount() - 1), mnRow: Math.min(h.aPos.mnRow, pTable.getRowCount() - 1) })) {
          if (!bCells) wrap.current?.focus({ preventScroll: true });
          return;
        }
      }
      const cur = c.textEdit?.edit;
      if (!cur || c.editedObject() !== o) return;
      cur.setCaret(positionAtPoint(o, cur, ev), true);
      moved();
    };
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  /** Follows the mouse until it is released (a drag of the view), repainting. */
  const track = (onMove: (p: Point, ev: MouseEvent) => void, onUp: (ev: MouseEvent) => void) => {
    const move = (ev: MouseEvent) => { const q = toSlide(ev); onMove(new Point(Math.round(q.x), Math.round(q.y)), ev); paint(); };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      onUp(ev);
      drag.current = null;
      c.notify();
      paint();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  /** Whether a point is on the border of an object's frame (where a placeholder is taken, not its text). */
  const onBorder = (o: SdrObject, pt: Point, tol: number) => {
    const r = o.GetLogicRect(), p = UnturnPoint(pt, o);
    return p.X() - r.Left() <= tol || r.Right() - p.X() <= tol || p.Y() - r.Top() <= tol || r.Bottom() - p.Y() <= tol;
  };

  /** The object at a point; the edited one also where its text is shown upright. */
  const pick = (pt: Point, tol: number): SdrObject | null => {
    const pEd = c.editedObject(), r = pEd?.GetRotateAngle() || pEd?.GetShearAngle() ? pEd!.GetLogicRect() : null;
    return r && pt.X() >= r.Left() && pt.X() <= r.Right() && pt.Y() >= r.Top() && pt.Y() <= r.Bottom() ? pEd : c.view.PickObj(pt, tol);
  };
  /** A table's inner edge at a point (or its right or bottom one), for dragging the column's width or the row's height. */
  const tableEdgeAt = (o: SdrObject | null, p: Point): Extract<Drag, { kind: 'edge' }> | null => {
    if (!(o instanceof SdrTableObj) || o.IsMoveProtect() || o.IsResizeProtect()) return null;
    const r = o.GetSnapRect(), tol = 3 / fit.scale, x = p.X() - r.Left(), y = p.Y() - r.Top();
    if (x < -tol || y < -tol || x > r.GetWidth() + tol || y > r.GetHeight() + tol) return null;
    const lay = o.getTableLayouter();
    // (an edge inside a merged cell is none)
    const at = (nCol: number, nRow: number) => o.CheckTableHit(new Point(r.Left() + nCol, r.Top() + nRow), 0).aPos;
    for (const bHorizontal of [false, true]) {
      for (const g of bHorizontal ? lay.getHorizontalEdges() : lay.getVerticalEdges()) {
        const n = bHorizontal ? y : x;
        if (!g.nIndex || Math.abs(n - g.nPosition) > tol) continue;
        const bLast = g.nIndex === (bHorizontal ? o.getRowCount() : o.getColumnCount());
        if (!bLast) {
          const a = bHorizontal ? at(x, g.nPosition - 2) : at(g.nPosition - 2, y), b = bHorizontal ? at(x, g.nPosition + 2) : at(g.nPosition + 2, y);
          if (a.mnCol === b.mnCol && a.mnRow === b.mnRow) continue;
        }
        return { kind: 'edge', pTable: o, bHorizontal, nEdge: g.nIndex, nPos: g.nPosition, nMin: g.nMin, nMax: g.nMax, nOffset: 0 };
      }
    }
    return null;
  };

  const onMouseDown = (e: ReactMouseEvent) => {
    // (the context menu is inside the view too: a click on it is not one on the slide)
    if (e.button !== 0 || (e.target as Element).closest('.context-menu')) return;
    // the scroll bars are inside the view's box but outside its client area
    const w = wrap.current!, wr = w.getBoundingClientRect();
    if (e.clientX - wr.left >= w.clientWidth || e.clientY - wr.top >= w.clientHeight) return;
    e.preventDefault();
    const now = performance.now(), k = clicks.current;
    k.n = k.n > 0 && now - k.at < MULTI_CLICK_MS && Math.abs(e.clientX - k.x) < 4 && Math.abs(e.clientY - k.y) < 4 ? k.n + 1 : 1;
    k.at = now; k.x = e.clientX; k.y = e.clientY;
    const q = toSlide(e);
    const pt = new Point(Math.round(q.x), Math.round(q.y));
    const tol = HIT_TOL / fit.scale;
    // In Front of Object and Behind Object: the object clicked (FuDisplayOrder)
    if (c.displayOrder) { setOrderRef(null); c.applyDisplayOrder(c.view.PickObj(pt, tol)); return; }
    // a drawing tool: the object is drawn from here (FuConstruct)
    if (c.drawTool) {
      c.endTextEdit();
      wrap.current?.focus({ preventScroll: true });
      const d: Drag = { kind: 'create', tool: c.drawTool, start: pt, end: pt };
      drag.current = d;
      track((p) => { d.end = p; }, () => createObject(c, d.tool, d.start, d.end));
      return;
    }
    // a handle of the rotation mode: turning or slanting the marked objects, or moving the pivot
    const turn = c.handleMode() === 'rotate' ? beginTurn(c, pt, (HDL + 2) / fit.scale) : null;
    if (turn) {
      drag.current = turn.drag;
      track(turn.move, () => turn.end());
      return;
    }
    // a handle of the marked objects: resizing them (or cropping the image)
    const hdl = !c.textEdit && c.handleMode() !== 'rotate' && c.view.IsResizeAllowed() ? c.view.PickHandle(pt, (HDL + 1) / fit.scale) : null;
    if (hdl) {
      const pObj = c.view.GetMarkedObj();
      const crop = c.handleMode() === 'crop' ? croppable(c) : null;
      // a turned object (and a cropped image) is resized along its own axes
      const turned = pObj && (crop || pObj.GetRotateAngle() || pObj.GetShearAngle()) && hdl.eKind !== 'Poly0' && hdl.eKind !== 'Poly1' ? pObj : undefined;
      const rect = turned ? turned.GetLogicRect() : c.view.GetMarkedObjRect()!;
      let aNew: Rectangle | null = null;
      const d: Drag = { kind: 'resize', hdl, rect, cur: null, turned };
      drag.current = d;
      track((p, ev) => {
        if (hdl.eKind === 'Poly0' || hdl.eKind === 'Poly1') {
          const [a, b] = c.view.GetHdlList().map((h) => h.aPos) as [Point, Point];
          d.line = hdl.eKind === 'Poly0' ? [p, b] : [a, p];
          d.cur = Rectangle.Normalize(d.line[0], d.line[1]);
        } else if (turned) {
          aNew = resizedRect(rect, hdl.eKind, UnturnPoint(p, turned), !crop && turned.shouldKeepAspectRatio() !== ev.shiftKey);
          d.cur = TurnedDragRect(turned, aNew);
        } else d.cur = resizedRect(rect, hdl.eKind, p, !!pObj?.shouldKeepAspectRatio() !== ev.shiftKey);
      }, () => {
        if (!d.cur) return;
        if (crop && aNew) {
          const aCrop = croppedTo(crop.pObj, crop.aSize, crop.aCrop, aNew), r = d.cur;
          c.view.SetAttrToMarked((o) => { putCrop(o, aCrop); o.SetLogicRect(r); });
        } else if (turned) SetMarkedLogicRect(c.view, d.cur);
        else if (d.line) c.view.SetMarkedLinePoint(hdl.eKind === 'Poly0' ? 0 : 1, hdl.eKind === 'Poly0' ? d.line[0] : d.line[1]);
        else c.view.SetMarkedObjRect(d.cur);
      });
      return;
    }
    // a link opens with Ctrl+click (or a click, as Tools > Options > Security says)
    if ((c.ctrlClickHyperlink ? (isMac ? e.metaKey : e.ctrlKey) : !(isMac ? e.metaKey : e.ctrlKey)) && !e.shiftKey && k.n === 1) {
      const url = linkAt(c, c.slide(), q.x, q.y);
      if (url) { openURL(c, url); return; }
    }
    const pPage = c.slide();
    let o = pick(pt, tol);
    if (o instanceof SdrTableObj && !e.shiftKey) {
      const pTable = o;
      const bActive = pTable === c.tables.GetTable();
      // an edge: the column's width or the row's height
      const edge = bActive ? tableEdgeAt(pTable, pt) : null;
      if (edge) {
        c.endTextEdit();
        drag.current = edge;
        track((p) => {
          const n = edge.bHorizontal ? p.Y() - pt.Y() : p.X() - pt.X();
          edge.nOffset = Math.max(edge.nMin, Math.min(edge.nMax, edge.nPos + n)) - edge.nPos;
        }, () => { if (Math.abs(edge.nOffset) * fit.scale >= 1) c.view.SetAttrToMarked((x) => { if (x instanceof SdrTableObj) x.DragEdge(edge.bHorizontal, edge.nEdge, edge.nOffset); }); });
        return;
      }
      if (!onBorder(pTable, pt, tol)) {
        // a click into a cell edits its text
        const pCell = pTable.getCell(pTable.CheckTableHit(pt, 0).aPos);
        if (pCell) {
          if (!bActive) { c.endTextEdit(); c.markObject(pTable); }
          c.tables.controller.RemoveSelection();
          editAt(pCell, e, pCell === c.editedObject() ? k.n : 1);
          return;
        }
      }
    }
    if (o instanceof SdrTableObj && e.shiftKey && o === c.tables.GetTable() && !onBorder(o, pt, tol)) {
      // Shift+click: the cells from the edited or first selected one
      const h = o.CheckTableHit(pt, 0).aPos;
      c.tables.controller.gotoCell(h, true);
      wrap.current?.focus({ preventScroll: true });
      c.notify();
      return;
    }
    // a double click on a group enters it, one outside the entered group leaves it
    if (k.n === 2 && o?.IsGroupObject() && c.view.IsObjMarked(o) && !e.shiftKey) {
      c.endTextEdit();
      c.view.EnterMarkedGroup();
      const pSub = c.view.PickObj(pt, tol);
      c.markObject(pSub);
      return;
    }
    if (k.n === 2 && !o && c.view.IsGroupEntered()) { c.view.LeaveOneGroup(); c.notify(); return; }
    if (!o) {
      // the empty slide: the marks go, dragging marks the objects inside the band
      c.endTextEdit();
      if (!e.shiftKey) c.view.UnmarkAll();
      c.notify();
      wrap.current?.focus({ preventScroll: true });
      const d: Drag = { kind: 'band', start: pt, end: pt, bAdd: e.shiftKey };
      drag.current = d;
      track((p) => { d.end = p; }, () => {
        const r = Rectangle.Normalize(d.start, d.end);
        if (r.GetWidth() * fit.scale > DRAG_START || r.GetHeight() * fit.scale > DRAG_START) c.view.MarkObjInRect(r, d.bAdd);
      });
      return;
    }
    // an empty placeholder of an image, a table …: a double click inserts it
    if (k.n === 2 && o.IsEmptyPresObj() && !o.IsTextObj()) {
      const cmd = EMPTY_OBJECT_COMMANDS[pPage.GetPresObjKind(o)];
      if (cmd) { dispatch(c, cmd); return; }
    }
    // a double click on a chart opens its dialog (the OLE object's activation)
    if (k.n === 2 && o.mpChart && !e.shiftKey) { editChart(c, o); return; }
    // the edited object, a placeholder's or text frame's inside, a shape by a double click: its text
    if (o === c.editedObject() || (!e.shiftKey && editsOnClick(pPage, o) && !c.view.IsObjMarked(o) && !onBorder(o, pt, tol)) || (k.n === 2 && o.IsTextObj() && !o.mpGraphic && c.view.IsObjMarked(o))) {
      editAt(o, e, o === c.editedObject() ? k.n : 1);
      return;
    }
    // otherwise the object is marked (Shift toggles it), and dragging moves the marked objects
    c.endTextEdit();
    wrap.current?.focus({ preventScroll: true });
    if (e.shiftKey) c.markObject(o, true);
    // a click on objects already marked switches between their size and rotation handles (FuSelection's bTempRotation)
    const bWasMarked = !e.shiftKey && c.view.IsObjMarked(o);
    if (!e.shiftKey && !bWasMarked) c.markObject(o);
    const toggleTurn = () => { if (bWasMarked && k.n === 1) { if (c.handleMode()) c.setHandleMode(null); else dispatch(c, '.uno:ToggleObjectRotateMode'); } };
    if (!c.view.IsObjMarked(o)) return;
    if (!c.view.IsMoveAllowed()) return;
    const d: Drag = { kind: 'move', start: pt, dx: 0, dy: 0, bStarted: false };
    drag.current = d;
    track((p) => {
      d.dx = p.X() - d.start.X(); d.dy = p.Y() - d.start.Y();
      if (Math.hypot(d.dx, d.dy) * fit.scale > DRAG_START) d.bStarted = true;
    }, () => { if (d.bStarted) { c.view.MoveMarkedObj(d.dx, d.dy); if (c.pivot) c.pivot = new Point(c.pivot.X() + d.dx, c.pivot.Y() + d.dy); } else toggleTurn(); });
  };

  /** The cursor over the slide: a cross to draw, a resize arrow over a handle, a move cross over a marked object. */
  const onHover = (e: ReactMouseEvent) => {
    if (drag.current || e.buttons) return;
    const el = wrap.current!;
    const q = toSlide(e), pt = new Point(Math.round(q.x), Math.round(q.y));
    if (c.displayOrder) { setOrderRef(c.view.PickObj(pt, HIT_TOL / fit.scale)); el.style.cursor = 'pointer'; return; }
    let cursor = '';
    if (c.drawTool) cursor = 'crosshair';
    else if (!c.textEdit) {
      const bTurn = c.handleMode() === 'rotate' && isTurnHandle(c, pt, (HDL + 2) / fit.scale);
      const h = c.handleMode() !== 'rotate' && c.view.IsResizeAllowed() ? c.view.PickHandle(pt, (HDL + 1) / fit.scale) : null;
      if (bTurn) cursor = turnCursor(c, pt, (HDL + 2) / fit.scale);
      else if (h) cursor = turnedCursor(HANDLE_CURSOR[h.eKind], c.view.GetMarkedObj()?.GetRotateAngle() ?? 0);
      else {
        const o = c.view.PickObj(pt, HIT_TOL / fit.scale);
        const edge = o === c.tables.GetTable() ? tableEdgeAt(o, pt) : null;
        if (edge) cursor = edge.bHorizontal ? 'row-resize' : 'col-resize';
        else if (o instanceof SdrTableObj) cursor = onBorder(o, pt, HIT_TOL / fit.scale) ? 'move' : 'text';
        else if (o && (c.view.IsObjMarked(o) || !editsOnClick(c.slide(), o) || onBorder(o, pt, HIT_TOL / fit.scale))) cursor = 'move';
        else if (o) cursor = 'text';
      }
    } else {
      const o = pick(pt, HIT_TOL / fit.scale);
      const edge = o === c.tables.GetTable() ? tableEdgeAt(o, pt) : null;
      if (edge) cursor = edge.bHorizontal ? 'row-resize' : 'col-resize';
      else if (o && (o === c.editedObject() || o instanceof SdrTableObj || editsOnClick(c.slide(), o))) cursor = 'text';
    }
    const url = c.drawTool ? null : linkAt(c, c.slide(), q.x, q.y);
    if (url && (!c.ctrlClickHyperlink || (isMac ? e.metaKey : e.ctrlKey))) cursor = 'pointer';
    const tip = !url ? '' : c.ctrlClickHyperlink ? t('link.ctrlClick', { key: isMac ? '⌘' : 'Ctrl', link: url }) : t('link.click', { link: url });
    if (el.title !== tip) el.title = tip;
    if (el.style.cursor !== cursor) el.style.cursor = cursor;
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
    // a table's cell: Tab, and the arrows out of its text, go to other cells
    if (o instanceof Cell && !((mod || e.altKey) && e.key === 'Tab')) {
      const leaves = () => {
        const lay = layout(o, te), l = lineOf(lay, te.caret);
        switch (e.key) {
          case 'ArrowLeft': return te.caret.nPara === 0 && te.caret.nIndex === 0;
          case 'ArrowRight': { const x = te.end(); return te.caret.nPara === x.nPara && te.caret.nIndex === x.nIndex; }
          case 'ArrowUp': return !l || lay.lines.indexOf(l) === 0;
          case 'ArrowDown': return !l || lay.lines.indexOf(l) === lay.lines.length - 1;
          default: return false;
        }
      };
      if (c.tables.onKeyInput({ key: e.key, bShift: ext, bMod1: isMac ? e.metaKey : e.ctrlKey, bMod2: e.altKey }, leaves)) {
        e.preventDefault();
        if (!c.textEdit) wrap.current?.focus({ preventScroll: true });
        moved();
        return;
      }
    }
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
      case 'Enter': if (mod || e.altKey) { handled = false; break; } if (e.shiftKey) te.insertLineBreak(); else te.insertParagraph(); break;
      case 'Tab':
        if (mod || e.altKey) { handled = false; break; }
        // in a list Tab at a paragraph's start (or on whole paragraphs) changes the level, as in an outline
        if (te.bOutline || (te.paras[te.caret.nPara]!.nDepth >= 0 && (te.hasSelection() || te.caret.nIndex === 0))) te.changeLevel(e.shiftKey ? -1 : 1);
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
    const marked = c.view.GetMarkedObjectList();
    const single = c.view.GetMarkedObj();
    // a marked table: the keys of its cell selection, Enter and F2 (its first cell)
    if (single instanceof SdrTableObj && !(e.key === 'Escape' && !c.tables.controller.isCellSelectionMode()) && !(mod && (e.key === 'Tab' || e.key === 'Enter'))
      && c.tables.onKeyInput({ key: e.key, bShift: e.shiftKey, bMod1: mod, bMod2: e.altKey })) { e.preventDefault(); return; }
    if (e.key === 'Escape' && !c.drawTool && c.view.IsGroupEntered() && !marked.length) { e.preventDefault(); c.view.LeaveOneGroup(); c.notify(); return; }
    if (e.key === 'Escape' && c.displayOrder) { e.preventDefault(); setOrderRef(null); c.setDisplayOrder(null); return; }
    // Escape: the drawing tool, then the marks go
    if (e.key === 'Escape' && (c.drawTool || marked.length)) {
      e.preventDefault();
      if (c.handleMode()) c.setHandleMode(null); else if (c.drawTool) c.setDrawTool(null); else c.markObject(null);
      return;
    }
    // the marked objects: Delete removes them, the arrow keys move them (Alt: by a pixel)
    if (marked.length && !mod && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); dispatch(c, '.uno:Delete'); return; }
    if (marked.length && !mod && e.key.startsWith('Arrow')) {
      e.preventDefault();
      if (!c.view.IsMoveAllowed()) return;
      const step = e.altKey ? Math.max(1, Math.round(1 / fit.scale)) : 100;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      c.view.MoveMarkedObj(dx, dy);
      c.notify();
      return;
    }
    // Tab and Shift+Tab mark the next and previous object
    if (e.key === 'Tab' && !mod && !e.altKey) {
      const objs = [...(c.view.GetObjList() ?? [])].filter((o) => o.IsVisible());
      if (!objs.length) return;
      e.preventDefault();
      const i = single ? objs.indexOf(single) : -1;
      c.markObject(objs[(i + (e.shiftKey ? -1 : 1) + objs.length + (i < 0 && e.shiftKey ? 1 : 0)) % objs.length]!);
      return;
    }
    // Enter or F2 edits the marked object's text, else the slide's first text object (the title)
    if ((e.key === 'Enter' || e.key === 'F2') && !mod && !e.altKey) {
      if (single?.mpChart) { e.preventDefault(); editChart(c, single); return; }
      const o = single && single.IsTextObj() && !single.mpGraphic ? single : marked.length ? null : [...c.slide()].find((x) => x.IsTextObj() && !x.mpShape);
      if (o) { e.preventDefault(); c.beginTextEdit(o); }
      return;
    }
    // typing into a marked shape or text frame starts editing its text with what was typed
    if (single && single.IsTextObj() && !single.mpGraphic && !mod && !e.altKey && e.key.length === 1) {
      e.preventDefault();
      c.beginTextEdit(single);
      const te = (c.textEdit as Controller['textEdit'])?.edit;
      if (te) { te.setCaret(te.end(), false); te.insertText(e.key); moved(); }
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
    const lay = layout(pEdited, edit);
    const r = lay.frame;
    const l = lineOf(lay, edit.caret);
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
  /** SdrDropMarkerOverlay: the frame around the object the marked ones would go next to. */
  const refBox = (o: SdrObject) => { const r = o.GetSnapRect(); return { left: fit.x + r.Left() * fit.scale, top: fit.y + r.Top() * fit.scale, width: r.GetWidth() * fit.scale, height: r.GetHeight() * fit.scale }; };
  return (
    <div ref={wrap} className="slide-view" tabIndex={0} role="application" aria-label={t('presentation.slideView', { n: c.curPage + 1 })}
      data-testid="slide-view" onKeyDown={onKeyDown} onFocus={() => c.setSlidesFocused(false)} onMouseDown={onMouseDown} onMouseMove={onHover}
      onContextMenu={(e) => {
        e.preventDefault();
        // the object under the mouse is marked first; the menu is its kind's (draw, graphic, multiselect) or the page's
        const q = toSlide(e), pt = new Point(Math.round(q.x), Math.round(q.y));
        const pPicked = c.view.PickObj(pt, HIT_TOL / fit.scale);
        // a table: the cell under the mouse is edited unless it is selected
        if (pPicked instanceof SdrTableObj) {
          const aPos = pPicked.CheckTableHit(pt, 0).aPos, pCell = pPicked.getCell(aPos);
          if (pPicked !== c.tables.GetTable()) { c.endTextEdit(); c.markObject(pPicked); }
          if (pCell && pCell !== c.editedObject() && !(c.tables.controller.isCellSelectionMode() && c.tables.controller.selectedCells().includes(pCell))) {
            c.tables.controller.RemoveSelection();
            c.beginTextEdit(pCell);
          }
          const te = c.textEdit?.edit;
          if (te && pCell && pCell === c.editedObject() && !te.hasSelection()) { te.setCaret(positionAtPoint(pCell, te, e), false); moved(); }
          setMenu({ x: e.clientX, y: e.clientY, name: 'table' });
          return;
        }
        // in the edited text the caret goes there, unless something is selected
        const te = c.textEdit?.edit, pEd = c.editedObject();
        if (te && pEd && !te.hasSelection()) { te.setCaret(positionAtPoint(pEd, te, e), false); moved(); }
        const o = c.textEdit ? null : pPicked;
        if (o && !c.view.IsObjMarked(o)) c.markObject(o);
        if (!o && !c.textEdit && c.view.AreObjectsMarked()) c.markObject(null);
        const l = c.view.GetMarkedObjectList();
        const name = c.textEdit ? (!linkAtCursor(c) && c.slide().IsPresObj(c.editedObject()) ? 'outline' : 'drawtext') : l.length > 1 ? 'multiselect' : l[0]?.mpGraphic ? 'graphic' : l[0]?.mpChart ? 'oleobject' : l[0] && (l[0].mpShape || l[0].IsGroupObject() || l[0].GetObjIdentifier() === SdrObjKind.Text) ? 'draw' : l[0] ? 'textbox' : 'page';
        setMenu({ x: e.clientX, y: e.clientY, name });
      }}
      onCopy={(e) => { if (c.textEdit) return; if (copyObjects(c, e.clipboardData, false)) e.preventDefault(); }}
      onCut={(e) => { if (c.textEdit) return; if (copyObjects(c, e.clipboardData, true)) e.preventDefault(); }}
      onPaste={(e) => { if (c.textEdit) return; e.preventDefault(); pasteClipboard(c, e.clipboardData); }}
      onDragOver={(e) => { if ([...e.dataTransfer.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'))) e.preventDefault(); }}
      onDrop={(e) => {
        const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
        if (!f) return;
        e.preventDefault();
        void insertImageFile(c, f);
      }}>
      <div className="slide-scroll" style={{ width: contentW, height: contentH }}>
        <canvas ref={canvas} className="slide-canvas" data-testid="slide-canvas" style={{ left: fit.x, top: fit.y }} />
        {c.displayOrder && orderRef && <div className="order-ref" data-testid="order-ref" style={refBox(orderRef)} />}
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
            onCopy={(e) => { e.preventDefault(); const te = c.textEdit?.edit; if (te?.hasSelection()) e.clipboardData.setData('text/plain', te.copiedText()); }}
            onCut={(e) => {
              e.preventDefault();
              const te = c.textEdit?.edit;
              if (!te?.hasSelection()) return;
              e.clipboardData.setData('text/plain', te.copiedText());
              te.deleteBackward();
              moved();
            }}
            onPaste={(e) => { e.preventDefault(); c.textEdit?.edit.insertText(e.clipboardData.getData('text/plain')); moved(); }} />
        )}
      </div>
      <div ref={status} className="sr-only" role="status" aria-live="polite" aria-atomic />
      {menu && <ContextMenu c={c} name={menu.name} x={menu.x} y={menu.y} close={() => setMenu(null)} />}
    </div>
  );
}
