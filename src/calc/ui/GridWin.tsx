// The spreadsheet's window: ScTabView's grid windows (the panes, frozen or not), the outline bars
// (ScOutlineWindow) above the column and beside the row headers, the column and row headers, the corner, the scroll bars, and the cell editor over the cell being edited. The
// cells are painted on one canvas (src/lo's ScGridWindow DrawPane and ScHeaderControl); a
// transparent scroller over the cells gives the native scroll bars and takes the mouse; a
// textarea is the keyboard's target and becomes the cell editor when typing starts.
import { DARK_DOC, DARK_GRID_COLORS } from './gridcolors.ts';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Controller } from '../controller.ts';
import { DrawPane, TestDetective, SC_AUTOFILL_HANDLE, GetCellPixelRect, GetListValButtonRect, GetNoteCaption, GetRangePixelRect, NOTE_COLORS } from '@lo/sc/source/ui/view/gridwin4.ts';
import { ScHeaderControl, DEFAULT_HEADER_COLORS, type ScHeaderColors } from '@lo/sc/source/ui/view/hdrcont.ts';
import { gridBorders, HEADER_HEIGHT } from '../gridlayout.ts';
import { ScOutlineWindow, ScOutlineMode } from '@lo/sc/source/ui/view/olinewin.ts';
import { editChart } from '../chart.ts';
import {
  SC_SPLIT_BOTTOM, SC_SPLIT_BOTTOMLEFT, SC_SPLIT_BOTTOMRIGHT, SC_SPLIT_LEFT, SC_SPLIT_RIGHT, SC_SPLIT_TOP, SC_SPLIT_TOPLEFT, SC_SPLIT_TOPRIGHT,
  SPLIT_HANDLE_SIZE, ScFollowMode, ScRefType, ScSplitMode, WhichH, WhichV, type ScSplitPos,
} from '@lo/sc/source/ui/view/viewdata.ts';
import { KEY_MOD1, KEY_SHIFT } from '@lo/sc/source/ui/view/tabview.ts';
import { ScAddress, ScRange } from '@lo/sc/inc/address.ts';
import type { ScPatternAttr } from '@lo/sc/inc/patattr.ts';
import type { NoteEntry } from '@lo/sc/source/core/data/postit.ts';
import { ViewOption } from '@lo/sc/inc/viewopti.ts';
import { ScMF } from '@lo/sc/inc/scitems.ts';
import { FillDir, ScSizeMode } from '@lo/sc/inc/global.ts';
import { IsFormulaText } from '@lo/sc/source/ui/app/inputhdl.ts';
import { useFormulaAssist } from './FormulaAssist.tsx';
import { isMac, tooltip } from './labels.ts';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { EDIT_SHELL_COMMANDS, dispatch } from '../commands.ts';
import { SyncField, TextParts, type SyncedSelection } from '../inputline.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { t } from '@shell/i18n.ts';
import { copySelection, pasteClipboard } from '../clipboard.ts';
import { DPTestFieldPopupArrow, DoAutoFilterButton, GetListValidation, LaunchAutoFilterMenu, LaunchDataSelectMenu } from '@lo/sc/source/ui/view/gridwin.ts';
import './data.css';
import { AutoFilterPopup, PivotFieldPopup } from './AutoFilterPopup.tsx';
import { CellParagraphs, type ShownMisspelling } from '@lo/sc/source/ui/view/spellcheckcontext.ts';
import type { ScShownLink } from '@lo/sc/source/ui/view/output.ts';
import { ScDrawView, type SdrHdlKind } from '@lo/sc/source/ui/view/drawview.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import {
  HitPageBreak, ScPagebreakDrag, SC_PD_BREAK_H, SC_PD_BREAK_V, SC_PD_RANGE_B, SC_PD_RANGE_BL, SC_PD_RANGE_BR, SC_PD_RANGE_L, SC_PD_RANGE_R, SC_PD_RANGE_T, SC_PD_RANGE_TL,
  SC_PD_RANGE_TR,
} from '@lo/sc/source/ui/view/gridwin2.ts';
import { createShape, graphicImage } from '../drawing.ts';
import { iconSetImage } from '../iconsets.ts';

/** The pointer over a drawing object's handle (SdrHdl's pointer). */
const HDL_CURSOR: Record<SdrHdlKind, string> = {
  UpperLeft: 'nwse-resize', LowerRight: 'nwse-resize', UpperRight: 'nesw-resize', LowerLeft: 'nesw-resize',
  Upper: 'ns-resize', Lower: 'ns-resize', Left: 'ew-resize', Right: 'ew-resize',
};

/** The pointer over a page break or a print range's edge in the page break view (ScGridWindow::HandleMouseMove). */
const PAGEBREAK_CURSOR: Record<number, string> = {
  [SC_PD_RANGE_L]: 'ew-resize', [SC_PD_RANGE_R]: 'ew-resize', [SC_PD_BREAK_H]: 'ew-resize',
  [SC_PD_RANGE_T]: 'ns-resize', [SC_PD_RANGE_B]: 'ns-resize', [SC_PD_BREAK_V]: 'ns-resize',
  [SC_PD_RANGE_TL]: 'nwse-resize', [SC_PD_RANGE_BR]: 'nwse-resize', [SC_PD_RANGE_TR]: 'nesw-resize', [SC_PD_RANGE_BL]: 'nesw-resize',
};
/** How often the sheet scrolls on while a page break is held outside the pane, in milliseconds. */
const PAGEBREAK_SCROLL_MS = 50;

/** The split boxes' size along the scroll bar. */
const SPLIT_BOX_SIZE = 6;
/** The largest the scroll bars' area may get before positions are scaled (browsers limit element sizes). */
const MAX_SCROLL_PX = 8_000_000;

interface Geometry {
  /** The outline bars' breadths (0 without outline groups): olW beside the row headers, olH above the column headers. */
  olW: number; olH: number;
  hdrW: number; hdrH: number;
  gx: number; gy: number; gw: number; gh: number;
  splitX: number; splitY: number;
  /** The pixels between the panes (a movable split's bar). */
  sepX: number; sepY: number;
  bH: boolean; bV: boolean;
}

/** A note's date for its temporary caption: an ISO 8601 date in the browser's locale, others as they are. */
export function formatNoteDate(rDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(rDate);
  if (!m) return rDate;
  const d = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return m[4] ? d.toLocaleString() : d.toLocaleDateString();
}

/** The document background in dark mode. */
/** The colours of the window, light or dark. */
export function useDark(): boolean {
  const [dark, setDark] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const f = () => setDark(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return dark;
}

const DARK_HEADERS: ScHeaderColors = {
  face: '#2b2d31', text: '#d0d0d0', line: '#45474c', selFace: '#33475f', selText: '#ffffff', fullFace: '#3f6aa5', fullText: '#ffffff', selLine: '#7aa7e6',
};


/** The spelling popup: the suggestions, Ignore All, Add to Dictionary and the Spelling dialog. */
function SpellMenu({ x, y, sugg, close, replace, ignoreAll, add, dialog }: { x: number; y: number; sugg: string[]; close: () => void; replace: (s: string) => void; ignoreAll: () => void; add: () => void; dialog: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    window.addEventListener('mousedown', down);
    return () => window.removeEventListener('mousedown', down);
  });
  const act = (f: () => void) => () => { close(); f(); };
  return (
    <div ref={ref} className="spell-menu" role="menu" aria-label={t('spell.spelling')} style={{ left: Math.min(x, window.innerWidth - 260), top: Math.min(y, window.innerHeight - 300) }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      {sugg.length ? sugg.map((s) => <button key={s} role="menuitem" className="suggestion" onClick={act(() => replace(s))}>{s}</button>) : <div className="muted">{t('spell.noSuggestions')}</div>}
      <hr />
      <button role="menuitem" onClick={act(ignoreAll)}>{t('spell.ignoreAll')}</button>
      <button role="menuitem" onClick={act(add)}>{t('spell.addToDictionary')}</button>
      <button role="menuitem" onClick={act(dialog)}>{t('spell.dialog')}</button>
    </div>
  );
}

export function GridWin({ c, version }: { c: Controller; version: number }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editViewRef = useRef<HTMLDivElement>(null);
  const synced = useRef<SyncedSelection | null>(null);
  const frame = useRef(0);
  const geo = useRef<Geometry>({ olW: 0, olH: 0, hdrW: 40, hdrH: HEADER_HEIGHT, gx: 40, gy: HEADER_HEIGHT, gw: 0, gh: 0, splitX: 0, splitY: 0, sepX: 0, sepY: 0, bH: false, bV: false });
  /** Per scroller: its scale, and whether the next scroll event is our own. */
  const scrollScale = useRef(new WeakMap<HTMLElement, { x: number; y: number; baseX: number; baseY: number; ignore: boolean }>());
  const composing = useRef(false);
  const focused = useRef(false);
  const dark = useDark();
  const [ctxMenu, setCtxMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  /** The spelling popup on a misspelled word (ScGridWindow::Command's spelling popup). */
  const [spellMenu, setSpellMenu] = useState<{ x: number; y: number; w: ShownMisspelling; word: string; sugg: string[] } | null>(null);
  const [cursorStyle, setCursorStyle] = useState('cell');
  /** The hyperlinks of the last paint (ScGridWindow::GetEditUrl's hit test). */
  const shownLinks = useRef<ScShownLink[]>([]);
  /** The hyperlink at a point of the grid (relative to it). */
  const linkAt = (px: number, py: number) => shownLinks.current.find((l) => px >= l.nLeft && px < l.nRight && py >= l.nTop && py < l.nBottom) ?? null;
  const [valList, setValList] = useState<{ nCol: number; nRow: number; x: number; y: number; w: number; items: string[]; sel: number } | null>(null);
  const assist = useFormulaAssist(c, 'cell');
  const drag = useRef<
    | { kind: 'select'; anchorX: number; anchorY: number; started: boolean }
    | { kind: 'ref' }
    | { kind: 'fill'; r: ScRange }
    | { kind: 'colsel' | 'rowsel' }
    | { kind: 'resize'; bCol: boolean; nEntry: number; start: number; size: number; cols: number[] }
    | { kind: 'outline' }
    // a page break or a print range's edge in the page break view (nPagebreakMouse); the pointer's last position, and the timer for scrolling
    | { kind: 'pagebreak'; p: ScPagebreakDrag; x: number; y: number; timer: number }
    // the split between two panes (the frame window's position, as the mouse is)
    | { kind: 'split'; bH: boolean; pos: number; moved: boolean }
    // dragging the marked drawing objects or one's handle (SdrDragMove, SdrDragResize)
    | { kind: 'obj'; ePos: ScSplitPos; x0: number; y0: number; aRect: Rectangle; eHdl: SdrHdlKind | null; bKeepRatio: boolean; moved: boolean; aNew: Rectangle; nDx: number; nDy: number }
    // drawing a new shape (FuConstruct)
    | { kind: 'create'; ePos: ScSplitPos; x0: number; y0: number; type: string; x1: number; y1: number }
    | null
  >(null);
  /** The rectangle dragged (objects moved, resized or drawn) in a pane's pixels. */
  const dragRect = useRef<{ ePos: ScSplitPos; r: { x: number; y: number; w: number; h: number } } | null>(null);

  /** The pane a drag over the cells started in. */
  const dragPane = useRef<ScSplitPos>(SC_SPLIT_BOTTOMLEFT);
  /** The scrollers of the panes of a movable split but the last (scrollerRef), and the splitters. */
  const extraScrollers = useRef(new Map<ScSplitPos, HTMLDivElement>());
  const hSplitRef = useRef<HTMLDivElement>(null);
  const vSplitRef = useRef<HTMLDivElement>(null);

  const v = () => c.view.GetViewData();

  const bRTL = () => c.sh.GetDocument().IsLayoutRTL(v().GetTabNo());
  /** Whether a point of the canvas is in the right panes (the left ones on a right-to-left sheet). */
  const inRight = (px: number) => geo.current.bH && (bRTL() ? geo.current.gx + geo.current.gw - px : px - geo.current.gx) >= geo.current.splitX;

  /** The pixel rectangle of a pane in the canvas. */
  const paneRect = (ePos: ScSplitPos) => {
    const g = geo.current;
    const left = WhichH(ePos) === SC_SPLIT_LEFT;
    const top = WhichV(ePos) === SC_SPLIT_TOP;
    const w = g.bH ? (left ? g.splitX : Math.max(0, g.gw - g.splitX - g.sepX)) : left ? g.gw : 0;
    // on a right-to-left sheet the first columns, and so the left pane, are on the right
    const x = g.gx + (g.bH && left === bRTL() ? g.gw - w : 0);
    const y = g.gy + (top ? 0 : g.bV ? g.splitY + g.sepY : 0);
    const h = g.bV ? (top ? g.splitY : Math.max(0, g.gh - g.splitY - g.sepY)) : top ? 0 : g.gh;
    return { x, y, w, h };
  };

  /** The pane at a point of the cell area (canvas coordinates), and the point in it. */
  const paneAt = (px: number, py: number): { ePos: ScSplitPos; x: number; y: number } => {
    const g = geo.current;
    const right = inRight(px);
    const bottom = !g.bV || py - g.gy >= g.splitY;
    const ePos = bottom ? (right ? SC_SPLIT_BOTTOMRIGHT : SC_SPLIT_BOTTOMLEFT) : right ? SC_SPLIT_TOPRIGHT : SC_SPLIT_TOPLEFT;
    const r = paneRect(ePos);
    return { ePos, x: px - r.x, y: py - r.y };
  };

  /** The geometry from the window's size and the view's split. */
  const layout = () => {
    const root = rootRef.current;
    if (!root) return;
    const vd = v();
    const { olW, olH, hdrW, hdrH } = gridBorders(vd);
    const gw = Math.max(0, root.clientWidth - olW - hdrW), gh = Math.max(0, root.clientHeight - olH - hdrH);
    vd.SetScrSize(gw, gh);
    vd.SetWinStart(olW + hdrW, olH + hdrH);
    if (c.view.DoResize()) queueMicrotask(() => c.notify()); // the window is too small for the split
    geo.current = {
      olW, olH, hdrW, hdrH, gx: olW + hdrW, gy: olH + hdrH, gw, gh,
      splitX: vd.GetHSplitPos(), splitY: vd.GetVSplitPos(), sepX: vd.GetHSplitSize(), sepY: vd.GetVSplitSize(),
      bH: vd.GetHSplitMode() !== ScSplitMode.SC_SPLIT_NONE, bV: vd.GetVSplitMode() !== ScSplitMode.SC_SPLIT_NONE,
    };
  };

  const paint = () => {
    frame.current = 0;
    const canvas = canvasRef.current, root = rootRef.current;
    if (!canvas || !root) return;
    layout();
    const g = geo.current;
    const dpr = window.devicePixelRatio || 1;
    const W = root.clientWidth, H = root.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textBaseline = 'alphabetic';
    const vd = v();
    const colors = dark ? DARK_GRID_COLORS : {};
    const parts = c.view.GetVisibleParts();
    const editCell = c.edit && c.edit.nTab === vd.GetTabNo() ? { nCol: c.edit.nCol, nRow: c.edit.nRow } : null;
    // View > Page Break: the print ranges and their pages
    if (vd.IsPagebreakMode() && !c.view.GetPageBreakData()) c.view.UpdatePageBreakData();
    const pageBreakMode = vd.IsPagebreakMode() ? { pPageData: c.view.GetPageBreakData(), aPageStr: t('calc.pagebreak.page') } : null;
    c.spellCheckContext()?.clearShownWords();
    shownLinks.current = [];
    for (const ePos of parts) {
      const r = paneRect(ePos);
      DrawPane(ctx, vd, ePos, r.x, r.y, r.w, r.h, c.measurer, {
        spellCheckCxt: c.spellCheckContext(), shownLinks: shownLinks.current,
        editCell, rangeFinder: c.rangeFinder?.maEntries, copySource: c.copySource, colors, pageBreakMode, listValPos: listValPos(),
        noteOverlay: c.noteOverlay?.aPos ?? null, noteEdit: c.noteEdit?.aPos ?? null, noteEditText: c.noteEdit?.text, formatNoteDate,
        drawView: c.view.GetScDrawView(), pagebreakDrag: drag.current?.kind === 'pagebreak' && drag.current.p.eWhich === ePos ? drag.current.p.GetDragRange() : null, graphic: (g) => graphicImage(c, g), iconSet: (s) => iconSetImage(c, s), drawDragRect: dragRect.current?.ePos === ePos ? dragRect.current.r : null,
      });
    }
    // the frozen panes' separating lines
    ctx.fillStyle = dark ? '#8a8d93' : '#6b6b6b';
    if (g.bH && !g.sepX) ctx.fillRect(g.gx + (bRTL() ? g.gw - g.splitX : g.splitX - 1), g.gy, 1, g.gh);
    if (g.bV && !g.sepY) ctx.fillRect(g.gx, g.gy + g.splitY - 1, g.gw, 1);
    // headers
    if (g.hdrH) {
      const hc = dark ? DARK_HEADERS : DEFAULT_HEADER_COLORS;
      for (const eH of g.bH ? [SC_SPLIT_LEFT, SC_SPLIT_RIGHT] as const : [SC_SPLIT_LEFT] as const) {
        const r = paneRect(eH === SC_SPLIT_LEFT ? SC_SPLIT_BOTTOMLEFT : SC_SPLIT_BOTTOMRIGHT);
        new ScHeaderControl(vd, false, eH).Paint(ctx, r.x, g.olH, r.w, g.hdrH, hc, vd.GetZoomX(), c.inputOptions.GetMarkHeader());
      }
      for (const eV of g.bV ? [SC_SPLIT_TOP, SC_SPLIT_BOTTOM] as const : [SC_SPLIT_BOTTOM] as const) {
        const r = paneRect(eV === SC_SPLIT_TOP ? SC_SPLIT_TOPLEFT : SC_SPLIT_BOTTOMLEFT);
        new ScHeaderControl(vd, true, eV).Paint(ctx, g.olW, r.y, r.h, g.hdrW, hc, vd.GetZoomY(), c.inputOptions.GetMarkHeader());
      }
      ctx.fillStyle = hc.face;
      ctx.fillRect(g.olW, g.olH, g.hdrW, g.hdrH);
      ctx.fillStyle = hc.line;
      ctx.fillRect(g.gx - 1, g.olH, 1, g.hdrH);
      ctx.fillRect(g.olW, g.gy - 1, g.hdrW, 1);
      // the corner's triangle (select all)
      ctx.beginPath(); ctx.moveTo(g.gx - 4, g.gy - 12); ctx.lineTo(g.gx - 4, g.gy - 4); ctx.lineTo(g.gx - 12, g.gy - 4); ctx.closePath(); ctx.fillStyle = hc.line; ctx.fill();
    }
    // the outline bars, and the empty corner where they meet
    if (g.olW || g.olH) {
      const hc = dark ? DARK_HEADERS : DEFAULT_HEADER_COLORS;
      const oc = { face: hc.face, line: hc.line, text: hc.text };
      for (const o of outlineWindows()) o.win.Paint(ctx, o.x, o.y, oc);
      ctx.fillStyle = hc.face;
      ctx.fillRect(0, 0, g.olW, g.olH);
    }
    // where a dragged split would go
    if (drag.current?.kind === 'split' && drag.current.moved) {
      ctx.fillStyle = dark ? 'rgba(232, 232, 232, 0.5)' : 'rgba(0, 0, 0, 0.4)';
      if (drag.current.bH) ctx.fillRect(drag.current.pos, 0, SPLIT_HANDLE_SIZE, H);
      else ctx.fillRect(0, drag.current.pos, W, SPLIT_HANDLE_SIZE);
    }
    updateScrollers();
    placeSplitters();
    placeEditor();
    placeEditView();
  };
  const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(paint); };

  /** The outline windows of the panes (ScTabView's pColOutline and pRowOutline) and where they are
      in the canvas; the first of each direction also covers the headers' breadth (SetHeaderSize). */
  const outlineWindows = () => {
    const g = geo.current, vd = v();
    const out: { win: ScOutlineWindow; x: number; y: number; w: number; h: number }[] = [];
    if (g.olH) {
      for (const eH of g.bH ? [SC_SPLIT_LEFT, SC_SPLIT_RIGHT] as const : [SC_SPLIT_LEFT] as const) {
        const ePos = eH === SC_SPLIT_LEFT ? SC_SPLIT_BOTTOMLEFT : SC_SPLIT_BOTTOMRIGHT;
        const r = paneRect(ePos);
        const nHeader = eH === SC_SPLIT_LEFT ? g.hdrW : 0;
        const x = r.x - nHeader, w = r.w + nHeader;
        out.push({ win: new ScOutlineWindow(vd, ScOutlineMode.SC_OUTLINE_HOR, ePos, w, g.olH, nHeader), x, y: 0, w, h: g.olH });
      }
    }
    if (g.olW) {
      for (const eV of g.bV ? [SC_SPLIT_TOP, SC_SPLIT_BOTTOM] as const : [SC_SPLIT_BOTTOM] as const) {
        const ePos = eV === SC_SPLIT_TOP ? SC_SPLIT_TOPLEFT : SC_SPLIT_BOTTOMLEFT;
        const r = paneRect(ePos);
        const bFirst = !g.bV || eV === SC_SPLIT_TOP;
        const nHeader = bFirst ? g.hdrH : 0;
        const y = r.y - nHeader, h = r.h + nHeader;
        out.push({ win: new ScOutlineWindow(vd, ScOutlineMode.SC_OUTLINE_VER, ePos, g.olW, h, nHeader), x: 0, y, w: g.olW, h });
      }
    }
    return out;
  };
  /** The outline window at a point of the canvas, and the point in it. */
  const outlineAt = (px: number, py: number) => {
    for (const o of outlineWindows()) if (px >= o.x && px < o.x + o.w && py >= o.y && py < o.y + o.h) return { win: o.win, x: px - o.x, y: py - o.y };
    return null;
  };

  /**
   * The panes that scroll by themselves (ScTabView::UpdateShow's scroll bars): a movable split has
   * two in its direction, frozen panes only the right or bottom one. The last is the main one.
   */
  const scrollPanes = (): ScSplitPos[] => {
    const vd = v(), { SC_SPLIT_NONE, SC_SPLIT_NORMAL } = ScSplitMode;
    const eHMode = vd.GetHSplitMode(), eVMode = vd.GetVSplitMode();
    const out: ScSplitPos[] = [];
    for (const top of eVMode === SC_SPLIT_NORMAL ? [true, false] : [false]) {
      for (const right of eHMode === SC_SPLIT_NORMAL ? [false, true] : [eHMode !== SC_SPLIT_NONE]) {
        out.push(top ? (right ? SC_SPLIT_TOPRIGHT : SC_SPLIT_TOPLEFT) : right ? SC_SPLIT_BOTTOMRIGHT : SC_SPLIT_BOTTOMLEFT);
      }
    }
    return out;
  };

  /** The scroll bars: the spacers' size and the positions follow the view (UpdateScrollBars). */
  const updateScrollers = () => {
    const vd = v(), rDoc = c.sh.GetDocument(), nTab = vd.GetTabNo();
    const root = rootRef.current!;
    const area = rDoc.GetPrintArea(nTab);
    const panes = scrollPanes();
    for (const ePos of panes) {
      const bMain = ePos === panes[panes.length - 1];
      const s = bMain ? scrollerRef.current : extraScrollers.current.get(ePos);
      const sp = s?.firstElementChild as HTMLElement | null | undefined;
      if (!s || !sp) continue; // rendered after the split changed
      const r = paneRect(ePos);
      if (bMain) {
        s.style.left = `${r.x}px`;
        s.style.top = `${r.y}px`;
        s.style.right = `${Math.max(0, root.clientWidth - r.x - r.w)}px`;
      } else {
        // the window's right and bottom edges have the scroll bars: those inside are moved out of the pane
        const el = s.parentElement!;
        el.style.left = `${r.x}px`;
        el.style.top = `${r.y}px`;
        el.style.width = `${r.w}px`;
        el.style.height = `${r.h}px`;
        const bRightEdge = r.x + r.w >= root.clientWidth - 1, bBottomEdge = r.y + r.h >= root.clientHeight - 1;
        s.style.width = `${r.w + (bRightEdge ? 0 : s.offsetWidth - s.clientWidth)}px`;
        s.style.height = `${r.h + (bBottomEdge ? 0 : s.offsetHeight - s.clientHeight)}px`;
      }
      const eH = WhichH(ePos), eV = WhichV(ePos);
      const originX = vd.GetHSplitMode() === ScSplitMode.SC_SPLIT_FIX ? vd.GetFixPosX() : 0, originY = vd.GetVSplitMode() === ScSplitMode.SC_SPLIT_FIX ? vd.GetFixPosY() : 0;
      const posX = vd.GetPosX(eH), posY = vd.GetPosY(eV);
      const visX = vd.VisibleCellsX(eH), visY = vd.VisibleCellsY(eV);
      const maxX = Math.min(rDoc.MaxCol() + 1, Math.max(area.nEndCol, vd.GetCurX(), posX + visX) + visX + 1);
      const maxY = Math.min(rDoc.MaxRow() + 1, Math.max(area.nEndRow, vd.GetCurY(), posY + visY) + visY + 1);
      const baseX = vd.GetColPixelOffset(originX), baseY = vd.GetRowPixelOffset(originY);
      const extX = vd.GetColPixelOffset(maxX) - baseX, extY = vd.GetRowPixelOffset(maxY) - baseY;
      const sx = extX > MAX_SCROLL_PX ? MAX_SCROLL_PX / extX : 1, sy = extY > MAX_SCROLL_PX ? MAX_SCROLL_PX / extY : 1;
      const scale = { x: sx, y: sy, baseX, baseY, ignore: scrollScale.current.get(s)?.ignore ?? false };
      scrollScale.current.set(s, scale);
      sp.style.width = `${Math.round(extX * sx) + s.clientWidth}px`;
      sp.style.height = `${Math.round(extY * sy) + s.clientHeight}px`;
      const wantLeft = Math.round((vd.GetColPixelOffset(posX) - baseX) * sx), wantTop = Math.round((vd.GetRowPixelOffset(posY) - baseY) * sy);
      if (Math.abs(s.scrollLeft - wantLeft) > 1 || Math.abs(s.scrollTop - wantTop) > 1) {
        scale.ignore = true;
        s.scrollLeft = wantLeft;
        s.scrollTop = wantTop;
      }
    }
  };

  /** The scroll bars of a pane moved: the view scrolls to the column and row there. */
  const onScroll = (e: React.UIEvent<HTMLDivElement>, ePos: ScSplitPos) => {
    const s = e.currentTarget;
    const sc = scrollScale.current.get(s);
    if (!sc) return;
    if (sc.ignore) { sc.ignore = false; return; }
    const vd = v();
    const eH = WhichH(ePos), eV = WhichV(ePos);
    const col = vd.GetColAtPixelOffset(s.scrollLeft / sc.x + sc.baseX);
    const row = vd.GetRowAtPixelOffset(s.scrollTop / sc.y + sc.baseY);
    if (col !== vd.GetPosX(eH)) c.view.ScrollX(col - vd.GetPosX(eH), eH);
    if (row !== vd.GetPosY(eV)) c.view.ScrollY(row - vd.GetPosY(eV), eV);
    schedule();
  };

  /** The splitters (pHSplitter, pVSplitter): the bar between two panes, or the box at the end of the scroll bar to drag one from. */
  const placeSplitters = () => {
    const g = geo.current, vd = v();
    for (const [el, bH] of [[hSplitRef.current, true], [vSplitRef.current, false]] as const) {
      if (!el) continue;
      const eMode = bH ? vd.GetHSplitMode() : vd.GetVSplitMode();
      el.style.display = eMode === ScSplitMode.SC_SPLIT_FIX ? 'none' : '';
      el.classList.toggle('box', eMode === ScSplitMode.SC_SPLIT_NONE);
      if (eMode === ScSplitMode.SC_SPLIT_NORMAL) {
        if (bH) el.style.left = `${g.gx + (bRTL() ? g.gw - g.splitX - g.sepX : g.splitX)}px`;
        else el.style.top = `${g.gy + g.splitY}px`;
      } else if (bH) el.style.left = '';
      else el.style.top = `${Math.max(0, g.gy - SPLIT_BOX_SIZE)}px`;
    }
  };

  /** The cell's font colour while it is edited; '' (the stylesheet's) for an automatic one without a background. */
  const editColor = (pat: ScPatternAttr) => (pat.GetItem('ATTR_FONT_COLOR') || pat.GetItem('ATTR_BACKGROUND') ? pat.fillColor(dark ? DARK_DOC : '#ffffff') : '');

  /** The editor over the cell being edited, or (not editing) a hidden one at the cursor for the keyboard. */
  const placeEditor = () => {
    const el = inputRef.current;
    if (!el) return;
    const vd = v();
    const e = c.edit;
    const nCol = e?.nCol ?? vd.GetCurX(), nRow = e?.nRow ?? vd.GetCurY();
    const ePos = vd.GetActivePart();
    const r = paneRect(ePos);
    const q = GetCellPixelRect(vd, nCol, nRow, ePos);
    const p = { X: q.x, Y: q.y };
    const sz = vd.GetMergeSizePixel(nCol, nRow);
    const x = r.x + p.X, y = r.y + p.Y;
    el.style.left = `${Math.max(r.x, x)}px`;
    el.style.top = `${Math.max(r.y, y)}px`;
    const bEditing = !!e && e.where === 'cell';
    el.style.minWidth = bEditing ? `${Math.max(0, sz.rSizeXPix - 1)}px` : '';
    el.style.minHeight = bEditing ? `${Math.max(0, sz.rSizeYPix - 1)}px` : '';
    el.style.maxWidth = `${Math.max(sz.rSizeXPix, r.x + r.w - Math.max(r.x, x))}px`;
    if (e && e.where === 'cell') {
      el.classList.add('editing');
      const pat = c.sh.GetDocument().GetPattern(nCol, nRow, vd.GetTabNo());
      el.style.font = c.cellFont(nCol, nRow, vd.GetTabNo());
      el.style.textAlign = pat.GetItem('ATTR_HOR_JUSTIFY') === 'Right' ? 'right' : pat.GetItem('ATTR_HOR_JUSTIFY') === 'Center' ? 'center' : 'left';
      el.style.background = pat.GetItem('ATTR_BACKGROUND') ?? '';
      el.style.color = editColor(pat);
    } else el.classList.remove('editing');
  };

  /** The cell being edited in the formula bar: the grid leaves out its old value, so the input shows there as it is typed. */
  const placeEditView = () => {
    const el = editViewRef.current;
    if (!el) return;
    const vd = v();
    const e = c.edit;
    el.style.display = 'none';
    if (!e || e.where !== 'bar' || e.nTab !== vd.GetTabNo()) return;
    const ePos = vd.GetActivePart();
    const r = paneRect(ePos);
    const q = GetCellPixelRect(vd, e.nCol, e.nRow, ePos);
    if (q.x < 0 || q.y < 0 || q.x >= r.w || q.y >= r.h) return; // scrolled out of view
    const sz = vd.GetMergeSizePixel(e.nCol, e.nRow);
    const { runs, aCell, rBackground } = c.inputLineRich();
    const pat = c.sh.GetDocument().GetPattern(e.nCol, e.nRow, e.nTab);
    const eJust = pat.GetItem('ATTR_HOR_JUSTIFY');
    el.style.cssText = `display:block;left:${r.x + q.x}px;top:${r.y + q.y}px;min-width:${Math.max(0, sz.rSizeXPix - 1)}px;min-height:${Math.max(0, sz.rSizeYPix - 1)}px;`
      + `max-width:${Math.max(sz.rSizeXPix, r.w - q.x)}px;max-height:${Math.max(sz.rSizeYPix, r.h - q.y)}px;text-align:${eJust === 'Right' ? 'right' : eJust === 'Center' ? 'center' : 'left'};`;
    if (rBackground) el.style.background = rBackground;
    el.style.color = editColor(pat);
    // an AutoInput completion is part of what Enter will put into the cell
    el.replaceChildren(...TextParts(e.text + (e.completion ?? ''), runs, aCell, rBackground, vd.GetPPTY()).map((p) => {
      const s = document.createElement('span');
      s.style.cssText = p.css;
      s.textContent = p.text;
      return s;
    }));
  };

  // the editor's text follows the input (a change in the formula bar, a reference pointed at)
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || composing.current) return;
    const e = c.edit;
    if (e && e.where === 'cell') {
      const full = e.text + (e.completion ?? '');
      synced.current = SyncField(el, full, { edit: e, nStart: e.selStart, nEnd: e.completion ? full.length : e.selEnd }, synced.current);
    } else {
      synced.current = null;
      if (!e && el.value) el.value = '';
    }
  });

  useLayoutEffect(paint);
  useEffect(() => { schedule(); }, [version, dark]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    c.onRepaint = schedule;
    c.focusEditor = () => inputRef.current?.focus({ preventScroll: true });
    c.focusCellEditor = () => { schedule(); inputRef.current?.focus({ preventScroll: true }); };
    inputRef.current?.focus({ preventScroll: true });
    const ro = new ResizeObserver(() => { schedule(); });
    ro.observe(rootRef.current!);
    // Ctrl+wheel zooms (the browser would zoom the page)
    const wheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) {
        // over frozen cells or a header: the scrolling pane moves (the other panes scroll natively)
        if (e.target !== canvasRef.current) return;
        const n = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : 1;
        scrollerRef.current?.scrollBy(e.deltaX * n, e.deltaY * n);
        e.preventDefault();
        return;
      }
      e.preventDefault();
      c.setZoom(c.view.GetViewData().GetZoomX() * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    const root = rootRef.current!;
    root.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); root.removeEventListener('wheel', wheel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- mouse ---

  /** The cell under a point of the canvas (client coordinates), and the pane. */
  const cellAt = (clientX: number, clientY: number) => {
    const b = rootRef.current!.getBoundingClientRect();
    const { ePos, x, y } = paneAt(clientX - b.left, clientY - b.top);
    const { rPosX, rPosY } = v().GetPosFromPixel(x, y, ePos);
    return { ePos, nCol: rPosX, nRow: rPosY, x, y };
  };

  /**
   * The cell under the mouse while dragging from a cell, and the pane to keep it visible in: beyond a
   * movable split the pane the drag started in scrolls on; frozen panes are one area.
   */
  const dragCellAt = (clientX: number, clientY: number): { nCol: number; nRow: number; eAlign?: ScSplitPos } => {
    const vd = v(), b = rootRef.current!.getBoundingClientRect();
    const at = paneAt(clientX - b.left, clientY - b.top).ePos, from = dragPane.current;
    const bRight = WhichH(vd.GetHSplitMode() === ScSplitMode.SC_SPLIT_NORMAL ? from : at) === SC_SPLIT_RIGHT;
    const bTop = WhichV(vd.GetVSplitMode() === ScSplitMode.SC_SPLIT_NORMAL ? from : at) === SC_SPLIT_TOP;
    const ePos = bTop ? (bRight ? SC_SPLIT_TOPRIGHT : SC_SPLIT_TOPLEFT) : bRight ? SC_SPLIT_BOTTOMRIGHT : SC_SPLIT_BOTTOMLEFT;
    const r = paneRect(ePos);
    const { rPosX, rPosY } = vd.GetPosFromPixel(clientX - b.left - r.x, clientY - b.top - r.y, ePos);
    return { nCol: rPosX, nRow: rPosY, eAlign: c.view.HasFrozenPanes() ? undefined : ePos };
  };

  /** A point of the canvas (client coordinates) in a given pane's pixels. */
  const inPane = (clientX: number, clientY: number, ePos: ScSplitPos) => {
    const b = rootRef.current!.getBoundingClientRect();
    const r = paneRect(ePos);
    return { x: clientX - b.left - r.x, y: clientY - b.top - r.y };
  };

  /** Whether a point is on the AutoFill handle of the selection. */
  const onFillHandle = (clientX: number, clientY: number): ScRange | null => {
    if (c.edit) return null;
    const vd = v();
    if (vd.GetMarkData().IsMultiMarked()) return null;
    const { rRange } = vd.GetSimpleArea();
    const b = rootRef.current!.getBoundingClientRect();
    const { ePos, x, y } = paneAt(clientX - b.left, clientY - b.top);
    const p = GetRangePixelRect(vd, rRange, ePos);
    const hx = p.x + p.w - 1, hy = p.y + p.h - 1;
    return Math.abs(x - hx) <= SC_AUTOFILL_HANDLE && Math.abs(y - hy) <= SC_AUTOFILL_HANDLE ? rRange : null;
  };

  /** The page break or print range's edge at a point of a pane in the page break view. */
  const pageBreakAt = (ePos: ScSplitPos, x: number, y: number) => {
    const hit = v().IsPagebreakMode() ? HitPageBreak(c.view, { X: x, Y: y }, ePos) : null;
    return hit?.nFound ? hit : null;
  };
  /** The dragged page break follows the pointer, and the sheet scrolls while it is held outside the pane. */
  const pagebreakMove = (bUp: boolean) => {
    const d = drag.current;
    if (d?.kind !== 'pagebreak') return;
    window.clearTimeout(d.timer);
    if (!rootRef.current) return;
    const { x, y } = inPane(d.x, d.y, d.p.eWhich), r = paneRect(d.p.eWhich);
    if (d.p.PagebreakMove({ X: x, Y: y }, { Width: r.w, Height: r.h }, bUp)) d.timer = window.setTimeout(() => pagebreakMove(false), PAGEBREAK_SCROLL_MS);
    schedule();
  };

  /** The shown note whose caption is at a point of a pane. */
  const captionAt = (ePos: ScSplitPos, x: number, y: number): ScAddress | null => {
    const vd = v();
    const rDoc = c.sh.GetDocument();
    const nTab = vd.CurrentTabForData();
    if (!rDoc.HasTabNotes(nTab) || !vd.GetOptions().GetOption(ViewOption.NOTES)) return null;
    const r = paneRect(ePos);
    const aNotes: NoteEntry[] = [];
    rDoc.GetAllNoteEntries(nTab, aNotes);
    for (const n of aNotes.reverse()) {
      if (!n.mpNote.IsCaptionShown()) continue;
      const cap = GetNoteCaption(vd, ePos, n.maPos, r.w, r.h, c.measurer, false);
      if (cap && x >= cap.x && x < cap.x + cap.w && y >= cap.y && y < cap.y + cap.h) return n.maPos;
    }
    return null;
  };

  /** The cursor's cell when it has a validity selection list (aListValPos, bListValButton). */
  const listValPos = () => {
    const vd = v();
    if (c.edit) return null;
    return GetListValidation(vd, vd.GetCurX(), vd.GetCurY()) ? { nCol: vd.GetCurX(), nRow: vd.GetCurY() } : null;
  };
  /** Open the validity list below the cell (LaunchDataSelectMenu). */
  const openValList = (nCol: number, nRow: number, ePos: ScSplitPos) => {
    const d = LaunchDataSelectMenu(v(), nCol, nRow);
    if (!d) return;
    const r = paneRect(ePos);
    const q = GetCellPixelRect(v(), nCol, nRow, ePos);
    const p = { X: q.x, Y: q.y };
    const { rSizeXPix, rSizeYPix } = v().GetMergeSizePixel(nCol, nRow);
    setValList({ nCol, nRow, x: r.x + p.X, y: r.y + p.Y + rSizeYPix, w: rSizeXPix, items: d.aStrings, sel: Math.max(0, d.nSelPos) });
  };
  const chooseValList = (i: number) => {
    const l = valList;
    setValList(null);
    if (!l) return;
    const nTab = v().GetTabNo();
    c.view.EnterData(l.nCol, l.nRow, nTab, l.items[i]!);
    c.notify();
    c.focusEditor();
  };

  /** Open the AutoFilter popup below the cell (LaunchAutoFilterMenu). */
  const openAutoFilter = (nCol: number, nRow: number, ePos: ScSplitPos) => {
    const data = LaunchAutoFilterMenu(v(), nCol, nRow);
    if (!data) return;
    const r = paneRect(ePos);
    const q = GetCellPixelRect(v(), nCol, nRow, ePos);
    const p = { X: q.x, Y: q.y };
    const { rSizeXPix, rSizeYPix } = v().GetMergeSizePixel(nCol, nRow);
    c.autoFilter = { data, x: r.x + p.X, y: r.y + p.Y + rSizeYPix, w: rSizeXPix };
    c.notify();
  };
  c.openAutoFilterAt = (nCol: number, nRow: number) => openAutoFilter(nCol, nRow, v().GetActivePart());

  const onCellMouseDown = (e: React.MouseEvent) => {
    if (e.button === 2) return;
    e.preventDefault();
    inputRef.current?.focus({ preventScroll: true });
    assist.close();
    const vd = v();
    const nTab = vd.GetTabNo();
    const { nCol, nRow, ePos, x, y } = cellAt(e.clientX, e.clientY);
    if (c.noteOverlay) { c.noteOverlay = null; schedule(); }
    dragPane.current = ePos;
    if (!(c.edit && c.isRefInput())) {
      // the cell being edited is entered from its own pane
      if (c.edit && ePos !== vd.GetActivePart()) c.commitEdit('none');
      c.view.ActivatePart(ePos);
    }
    // drawing objects (ScGridWindow::MouseButtonDown's draw function: FuConstruct, FuSelection)
    const pView = c.view.GetScDrawView();
    if (c.drawShape && !c.edit) {
      drag.current = { kind: 'create', ePos, x0: x, y0: y, type: c.drawShape, x1: x, y1: y };
      return;
    }
    if (!(c.edit && c.isRefInput())) {
      // in the page break view, a page break or print range's edge (before the drawing objects, after the fill handle)
      const aHit = pView.PickHandle(x, y, ePos) || onFillHandle(e.clientX, e.clientY) ? null : pageBreakAt(ePos, x, y);
      if (aHit) {
        if (c.edit) c.commitEdit('none');
        setValList(null);
        drag.current = { kind: 'pagebreak', p: new ScPagebreakDrag(c.view, ePos, aHit), x: e.clientX, y: e.clientY, timer: 0 };
        pagebreakMove(false);
        return;
      }
      const pHdl = pView.PickHandle(x, y, ePos);
      const pObj = pHdl ? pView.GetMarkedObj() : pView.PickObj(x, y, ePos);
      if (pObj) {
        if (c.edit) c.commitEdit('none');
        setValList(null);
        // a double-click on a chart edits it (the OLE object's activation)
        if (!pHdl && e.detail === 2 && pObj.IsChart()) { pView.UnmarkAll(); pView.MarkObj(pObj); editChart(c, pObj); return; }
        if (!pHdl) {
          if (e.shiftKey) pView.MarkObj(pObj, pView.GetObjectIsMarked(pObj), true);
          else if (!pView.GetObjectIsMarked(pObj)) { pView.UnmarkAll(); pView.MarkObj(pObj); }
        }
        const aRect = pView.GetMarkedObjRect();
        const bProtected = c.sh.GetDocument().IsTabProtected(nTab);
        if (aRect && !bProtected && (pHdl || pView.GetMarkedObjectList().some((o) => !o.IsMoveProtect()))) {
          drag.current = {
            kind: 'obj', ePos, x0: x, y0: y, aRect, eHdl: pHdl?.eKind ?? null, bKeepRatio: !!pView.GetMarkedObj()?.shouldKeepAspectRatio(),
            moved: false, aNew: aRect, nDx: 0, nDy: 0,
          };
        }
        c.notify();
        schedule();
        return;
      }
      if (pView.AreObjectsMarked()) { pView.UnmarkAll(); c.notify(); schedule(); }
    }
    // a hyperlink opens with Ctrl+click, or a click when the option does not ask for Ctrl (ScGridWindow::MouseButtonUp)
    if (!c.edit) {
      const b = rootRef.current!.getBoundingClientRect();
      const pLink = linkAt(e.clientX - b.left, e.clientY - b.top);
      if (pLink && ((isMac ? e.metaKey : e.ctrlKey) || !c.ctrlClickHyperlink)) { c.openURL(pLink.aURL); return; }
    }
    // a shown note's caption: a double-click edits it (FuSelection::TestComment)
    const hitNote = captionAt(ePos, x, y);
    if (hitNote) {
      if (e.detail === 2 && !c.edit) {
        c.view.MoveCursorAbs(hitNote.Col(), hitNote.Row(), ScFollowMode.SC_FOLLOW_NONE, false, false);
        c.EditNote();
      }
      return;
    }
    // a double-click on an arrow of the Detective goes to its other end (FuSelection::TestDetective)
    if (!c.edit && e.detail === 2) {
      const aEnd = TestDetective(vd, ePos, x, y);
      if (aEnd) {
        c.view.MoveCursorAbs(aEnd.Col(), aEnd.Row(), ScFollowMode.SC_FOLLOW_JUMP, false, false);
        return;
      }
    }
    // the AutoFilter button of a header cell (DoAutoFilterButton)
    if (!c.edit && DoAutoFilterButton(vd, nCol, nRow, ePos, x, y)) {
      openAutoFilter(nCol, nRow, ePos);
      return;
    }
    // the popup button of a pivot table's field (DoPushPivotButton, DPTestFieldPopupArrow)
    const dp = !c.edit ? DPTestFieldPopupArrow(vd, nCol, nRow, ePos, x, y) : null;
    if (dp) {
      const r = paneRect(ePos);
      const q = GetCellPixelRect(vd, nCol, nRow, ePos);
      const { rSizeXPix, rSizeYPix } = vd.GetMergeSizePixel(nCol, nRow);
      c.pivotPopup = { data: dp, x: r.x + q.x, y: r.y + q.y + rSizeYPix, w: rSizeXPix };
      c.notify();
      return;
    }
    // the Filter button above a pivot table (DoPushPivotButton)
    if (!c.edit && c.sh.GetDocument().GetDPAtCursor(nCol, nRow, nTab)?.IsFilterButton(new ScAddress(nCol, nRow, nTab))) {
      c.view.ClickCursor(nCol, nRow);
      dispatch(c, '.uno:DataPilotFilter');
      return;
    }
    // the validity list's button beside the cursor's cell
    const lv = listValPos();
    if (lv) {
      const b = GetListValButtonRect(vd, lv.nCol, lv.nRow, ePos);
      if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) {
        if (valList) setValList(null);
        else openValList(lv.nCol, lv.nRow, ePos);
        return;
      }
    }
    setValList(null);
    // a formula being edited: the click points at a reference
    if (c.edit && c.isRefInput()) {
      if (e.shiftKey && vd.IsRefMode()) c.view.UpdateRef(nCol, nRow, nTab);
      else {
        c.view.DoneRefMode();
        c.view.InitRefMode(nCol, nRow, nTab, ScRefType.SC_REFTYPE_REF);
      }
      drag.current = { kind: 'ref' };
      return;
    }
    if (c.edit) c.commitEdit('none');
    // a protected sheet may not allow the cursor on this cell (ScViewFunctionSet::SetCursorAtCell)
    if (!c.view.CanSetCursorAtCell(nCol, nRow)) return;
    if (e.detail === 2) {
      // double-click: edit the cell (SID_SETINPUTMODE)
      c.view.ClickCursor(nCol, nRow);
      c.startEdit(undefined, 'cell');
      return;
    }
    const fill = onFillHandle(e.clientX, e.clientY);
    if (fill) {
      vd.SetFillMode(fill.aStart.Col(), fill.aStart.Row(), fill.aEnd.Col(), fill.aEnd.Row());
      c.view.InitRefMode(fill.aStart.Col(), fill.aStart.Row(), nTab, ScRefType.SC_REFTYPE_FILL);
      c.view.UpdateRef(fill.aEnd.Col(), fill.aEnd.Row(), nTab);
      drag.current = { kind: 'fill', r: fill };
      return;
    }
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (e.shiftKey) {
      // extend from the cursor (ScViewFunctionSet with Shift)
      if (!c.view.IsBlockMode()) c.view.InitBlockMode(vd.GetCurX(), vd.GetCurY(), nTab, true);
      c.view.MarkCursor(nCol, nRow, nTab, false, false, true);
      c.view.SelectionChanged();
      drag.current = { kind: 'select', anchorX: vd.GetCurX(), anchorY: vd.GetCurY(), started: true };
      return;
    }
    if (mod) {
      // add a range to the selection
      const rMark = vd.GetMarkData();
      if (!rMark.IsMarked() && !rMark.IsMultiMarked()) {
        c.view.InitBlockMode(vd.GetCurX(), vd.GetCurY(), nTab, true);
        c.view.MarkCursor(vd.GetCurX(), vd.GetCurY(), nTab);
      }
      c.view.DoneBlockMode(true);
      c.view.InitBlockMode(nCol, nRow, nTab, true);
      c.view.MarkCursor(nCol, nRow, nTab);
      c.view.SetCursor(nCol, nRow);
      c.view.SelectionChanged();
      drag.current = { kind: 'select', anchorX: nCol, anchorY: nRow, started: true };
      return;
    }
    c.view.DoneBlockMode();
    vd.GetMarkData().ResetMark();
    c.view.MoveCursorAbs(nCol, nRow, ScFollowMode.SC_FOLLOW_LINE, false, false);
    vd.SetTabStartCol(-1);
    drag.current = { kind: 'select', anchorX: nCol, anchorY: nRow, started: false };
  };

  const onHeaderMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const b = rootRef.current!.getBoundingClientRect();
    const px = e.clientX - b.left, py = e.clientY - b.top;
    const g = geo.current;
    if (px >= g.gx && py >= g.gy) { onCellMouseDown(e); return; } // a frozen pane
    if (e.button === 2) return;
    e.preventDefault();
    inputRef.current?.focus({ preventScroll: true });
    const vd = v();
    if (px < g.olW || py < g.olH) {
      // the outline bars (ScOutlineWindow::MouseButtonDown)
      const o = outlineAt(px, py);
      if (!o) return;
      if (c.edit) c.commitEdit('none');
      if (o.win.MouseButtonDown(c.view, o.x, o.y, e.detail)) {
        if (ScOutlineWindow.IsMouseTracking()) drag.current = { kind: 'outline' };
        c.notify();
      }
      schedule();
      return;
    }
    if (px < g.gx && py < g.gy) {
      // the corner: select all
      if (c.edit) c.commitEdit('none');
      c.view.SelectAll();
      return;
    }
    const bCol = py < g.gy;
    const hit = headerHit(px, py);
    if (!hit) return;
    if (!c.edit) {
      // ScColBar::SelectWindow, ScRowBar::SelectWindow: the header's pane becomes the active one
      const eActive = vd.GetActivePart();
      const bRight = bCol ? inRight(px) : WhichH(eActive) === SC_SPLIT_RIGHT;
      const bTop = bCol ? WhichV(eActive) === SC_SPLIT_TOP : g.bV && py - g.gy < g.splitY;
      c.view.ActivatePart(bTop ? (bRight ? SC_SPLIT_TOPRIGHT : SC_SPLIT_TOPLEFT) : bRight ? SC_SPLIT_BOTTOMRIGHT : SC_SPLIT_BOTTOMLEFT);
    }
    const nModifier = (e.shiftKey ? KEY_SHIFT : 0) | ((isMac ? e.metaKey : e.ctrlKey) ? KEY_MOD1 : 0);
    if (hit.bBorder) {
      if (e.detail === 2) {
        // double-click on the edge: the optimal width or height (SetMarkedWidthOrHeight with SC_SIZE_OPTIMAL)
        const marked = bCol ? vd.SimpleColMarked() : vd.SimpleRowMarked();
        const spans = marked ? c.view.GetMarkedColRowSpans(bCol) : [{ mnStart: hit.nEntry, mnEnd: hit.nEntry }];
        c.view.SetWidthOrHeight(bCol, spans, bCol ? ScSizeMode.SC_SIZE_OPTIMAL : ScSizeMode.SC_SIZE_OPTIMAL, bCol ? 113 : 0);
        return;
      }
      const rDoc = c.sh.GetDocument();
      const size = bCol ? rDoc.GetColWidth(hit.nEntry, vd.GetTabNo()) : rDoc.GetRowHeight(hit.nEntry, vd.GetTabNo());
      const marked = bCol ? vd.SimpleColMarked() : vd.SimpleRowMarked();
      const spans = marked ? c.view.GetMarkedColRowSpans(bCol) : [];
      const inSel = spans.some((s) => s.mnStart <= hit.nEntry && hit.nEntry <= s.mnEnd);
      const cols: number[] = inSel ? spans.flatMap((s) => Array.from({ length: s.mnEnd - s.mnStart + 1 }, (_, i) => s.mnStart + i)) : [hit.nEntry];
      drag.current = { kind: 'resize', bCol, nEntry: hit.nEntry, start: bCol ? e.clientX : e.clientY, size, cols };
      return;
    }
    if (c.edit && !c.isRefInput()) c.commitEdit('none');
    if (bCol) c.view.MarkColumns(hit.nEntry, nModifier);
    else c.view.MarkRows(hit.nEntry, nModifier);
    drag.current = { kind: bCol ? 'colsel' : 'rowsel' };
  };

  /** The header entry at a point of the canvas. */
  const headerHit = (px: number, py: number) => {
    const g = geo.current;
    const vd = v();
    if (py < g.gy && py >= g.olH && px >= g.gx) {
      const right = inRight(px);
      const r = paneRect(right ? SC_SPLIT_BOTTOMRIGHT : SC_SPLIT_BOTTOMLEFT);
      return new ScHeaderControl(vd, false, right ? SC_SPLIT_RIGHT : SC_SPLIT_LEFT).GetMousePos(px - r.x, r.w);
    }
    if (px < g.gx && px >= g.olW && py >= g.gy) {
      const top = g.bV && py - g.gy < g.splitY;
      const r = paneRect(top ? SC_SPLIT_TOPLEFT : SC_SPLIT_BOTTOMLEFT);
      return new ScHeaderControl(vd, true, top ? SC_SPLIT_TOP : SC_SPLIT_BOTTOM).GetMousePos(py - r.y);
    }
    return null;
  };

  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = drag.current;
      const vd = v();
      const nTab = vd.GetTabNo();
      if (!d) {
        // the pointer's shape: resize over header edges, a cross over the fill handle
        const root = rootRef.current;
        if (!root) return;
        const b = root.getBoundingClientRect();
        const px = e.clientX - b.left, py = e.clientY - b.top;
        if (px < 0 || py < 0 || px > b.width || py > b.height) return;
        const g = geo.current;
        let cur = 'cell';
        if (px < g.olW || py < g.olH) cur = 'default';
        else if (px < g.gx || py < g.gy) {
          const h = headerHit(px, py);
          cur = h?.bBorder ? (py < g.gy ? 'col-resize' : 'row-resize') : 'default';
        } else if (c.drawShape && !c.edit) cur = 'crosshair';
        else if (onFillHandle(e.clientX, e.clientY)) cur = 'crosshair';
        else if (!c.edit) {
          // over a drawing object: move, or its handle's resize
          const pv = c.view.GetScDrawView();
          const { ePos, x, y } = paneAt(px, py);
          const pHdl = pv.PickHandle(x, y, ePos);
          const aHit = pHdl ? null : pageBreakAt(ePos, x, y);
          if (pHdl) cur = HDL_CURSOR[pHdl.eKind];
          else if (aHit) cur = PAGEBREAK_CURSOR[aHit.nFound]!;
          else if (pv.PickObj(x, y, ePos)) cur = 'move';
        }
        // over a hyperlink: its tip, and the hand when a click opens it
        const pLink = !c.edit ? linkAt(px, py) : null;
        if (pLink && ((isMac ? e.metaKey : e.ctrlKey) || !c.ctrlClickHyperlink)) cur = 'pointer';
        const sTip = pLink ? (c.ctrlClickHyperlink ? t('link.ctrlClick', { key: isMac ? '⌘' : 'Ctrl', link: pLink.aURL }) : t('link.click', { link: pLink.aURL })) : '';
        if (scrollerRef.current && scrollerRef.current.title !== sTip) scrollerRef.current.title = sTip;
        if (cur !== cursorStyle) setCursorStyle(cur);
        // a note under the mouse shows its caption (ScGridWindow::RequestHelp, ShowNoteMarker)
        const bCells = px >= g.gx && py >= g.gy && !c.noteEdit;
        const at = bCells ? cellAt(e.clientX, e.clientY) : null;
        const aPos = at ? new ScAddress(at.nCol, at.nRow, nTab) : null;
        const pNote = aPos && vd.GetOptions().GetOption(ViewOption.NOTES) ? c.sh.GetDocument().GetNote(aPos) : null;
        const ov = c.noteOverlay;
        if (pNote && !pNote.IsCaptionShown()) {
          if (!ov || (!ov.aPos.equals(aPos!) && !ov.bKeyboard)) { c.noteOverlay = { aPos: aPos!, bKeyboard: false }; schedule(); }
        } else if (ov && !ov.bKeyboard) { c.noteOverlay = null; schedule(); }
        return;
      }
      if (d.kind === 'obj') {
        const { x, y } = inPane(e.clientX, e.clientY, d.ePos);
        if (!d.moved && Math.abs(x - d.x0) < 3 && Math.abs(y - d.y0) < 3) return;
        d.moved = true;
        const pView = c.view.GetScDrawView();
        const a = pView.PixelToLogic(d.x0, d.y0, d.ePos), b = pView.PixelToLogic(x, y, d.ePos);
        d.nDx = b.X() - a.X();
        d.nDy = b.Y() - a.Y();
        const r = d.aRect;
        // Shift turns keeping the proportions on or off (SdrView's bOrtho)
        d.aNew = d.eHdl ? ScDrawView.DragRect(r, d.eHdl, d.nDx, d.nDy, d.bKeepRatio !== e.shiftKey)
          : new Rectangle(r.Left() + d.nDx, r.Top() + d.nDy, r.Right() + d.nDx, r.Bottom() + d.nDy);
        dragRect.current = { ePos: d.ePos, r: pView.LogicRectToPixel(d.aNew, d.ePos) };
        schedule();
        return;
      }
      if (d.kind === 'create') {
        const { x, y } = inPane(e.clientX, e.clientY, d.ePos);
        d.x1 = x;
        d.y1 = y;
        dragRect.current = { ePos: d.ePos, r: { x: Math.min(d.x0, x), y: Math.min(d.y0, y), w: Math.abs(x - d.x0), h: Math.abs(y - d.y0) } };
        schedule();
        return;
      }
      if (d.kind === 'split') {
        const b = rootRef.current!.getBoundingClientRect();
        const pos = Math.round(d.bH ? Math.min(Math.max(e.clientX - b.left, 0), b.width) : Math.min(Math.max(e.clientY - b.top, 0), b.height));
        if (pos !== d.pos) { d.pos = pos; d.moved = true; schedule(); }
        return;
      }
      if (d.kind === 'pagebreak') {
        d.x = e.clientX;
        d.y = e.clientY;
        pagebreakMove(false);
        return;
      }
      if (d.kind === 'outline') {
        const b = rootRef.current!.getBoundingClientRect();
        const o = outlineAt(e.clientX - b.left, e.clientY - b.top);
        // outside the bars: the button is drawn released until the pointer is back
        const bChanged = o ? o.win.MouseMove(o.x, o.y) : outlineWindows().some((w) => w.win.MouseMove(-1, -1));
        if (bChanged) schedule();
        return;
      }
      if (d.kind === 'resize') {
        const delta = (d.bCol ? e.clientX : e.clientY) - d.start;
        const ppt = d.bCol ? vd.GetPPTX() : vd.GetPPTY();
        const twips = Math.max(0, Math.round(d.size + delta / ppt));
        // a live preview: the size is set without undo, then once with undo on release
        const rDoc = c.sh.GetDocument();
        for (const n of d.cols) {
          if (d.bCol) rDoc.SetColWidth(n, nTab, twips);
          else { rDoc.SetRowHeight(n, nTab, twips); rDoc.SetManualHeight(n, n, nTab, true); }
        }
        vd.RecalcPixPos();
        schedule();
        return;
      }
      if (d.kind === 'colsel' || d.kind === 'rowsel') {
        const b = rootRef.current!.getBoundingClientRect();
        const h = headerHit(d.kind === 'colsel' ? Math.max(geo.current.gx, e.clientX - b.left) : geo.current.olW, d.kind === 'colsel' ? geo.current.olH : Math.max(geo.current.gy, e.clientY - b.top));
        if (!h) return;
        const rDoc = c.sh.GetDocument();
        if (vd.IsRefMode()) c.view.UpdateRef(d.kind === 'colsel' ? h.nEntry : rDoc.MaxCol(), d.kind === 'colsel' ? rDoc.MaxRow() : h.nEntry, nTab);
        else if (d.kind === 'colsel') c.view.MarkCursor(h.nEntry, rDoc.MaxRow(), nTab, true, false);
        else c.view.MarkCursor(rDoc.MaxCol(), h.nEntry, nTab, false, true);
        c.view.SelectionChanged();
        return;
      }
      const { nCol, nRow, eAlign } = dragCellAt(e.clientX, e.clientY);
      if (d.kind === 'ref') {
        c.view.UpdateRef(nCol, nRow, nTab);
        c.view.AlignToCursor(nCol, nRow, ScFollowMode.SC_FOLLOW_LINE, eAlign);
        return;
      }
      if (d.kind === 'fill') {
        // fill only ever in one direction (ScViewFunctionSet::SetCursorAtCell's fill mode)
        const r = d.r;
        const rDoc = c.sh.GetDocument();
        let nPosX = nCol, nPosY = nRow;
        if (nPosX >= r.aStart.Col() && nPosX <= r.aEnd.Col() && nPosY >= r.aStart.Row() && nPosY <= r.aEnd.Row()) {
          nPosX = r.aEnd.Col(); nPosY = r.aEnd.Row();
        } else {
          const bNegX = nPosX < r.aStart.Col(), bNegY = nPosY < r.aStart.Row();
          const nSizeX = bNegX ? rDoc.GetColWidthRange(nPosX, r.aStart.Col() - 1, nTab) : nPosX > r.aEnd.Col() ? rDoc.GetColWidthRange(r.aEnd.Col() + 1, nPosX, nTab) : 0;
          const nSizeY = bNegY ? rDoc.GetRowHeightRange(nPosY, r.aStart.Row() - 1, nTab) : nPosY > r.aEnd.Row() ? rDoc.GetRowHeightRange(r.aEnd.Row() + 1, nPosY, nTab) : 0;
          let refStX = r.aStart.Col(), refStY = r.aStart.Row();
          if (nSizeX > nSizeY) { nPosY = bNegX ? r.aStart.Row() : r.aEnd.Row(); if (bNegX) { refStX = r.aEnd.Col(); refStY = r.aEnd.Row(); nPosY = r.aStart.Row(); } }
          else { nPosX = bNegY ? r.aStart.Col() : r.aEnd.Col(); if (bNegY) { refStX = r.aEnd.Col(); refStY = r.aEnd.Row(); nPosX = r.aStart.Col(); } }
          if (refStX !== vd.GetRefStartX() || refStY !== vd.GetRefStartY()) {
            c.view.DoneRefMode();
            c.view.InitRefMode(refStX, refStY, nTab, ScRefType.SC_REFTYPE_FILL);
          }
        }
        c.view.UpdateRef(nPosX, nPosY, nTab);
        c.view.AlignToCursor(nCol, nRow, ScFollowMode.SC_FOLLOW_LINE, eAlign);
        schedule();
        return;
      }
      // selection
      if (d.kind !== 'select') return;
      if (!d.started) {
        if (nCol === d.anchorX && nRow === d.anchorY) return;
        c.view.InitBlockMode(d.anchorX, d.anchorY, nTab, true);
        d.started = true;
      }
      c.view.MarkCursor(nCol, nRow, nTab, false, false, true);
      c.view.AlignToCursor(nCol, nRow, ScFollowMode.SC_FOLLOW_LINE, eAlign);
      c.view.SelectionChanged();
    };
    const up = (e: MouseEvent) => {
      if (drag.current?.kind === 'pagebreak') {
        drag.current.x = e.clientX;
        drag.current.y = e.clientY;
        pagebreakMove(true);
        drag.current = null;
        c.notify();
        return;
      }
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      const vd = v();
      const nTab = vd.GetTabNo();
      if (d.kind === 'obj' || d.kind === 'create') {
        dragRect.current = null;
        const pView = c.view.GetScDrawView();
        if (d.kind === 'create') createShape(c, d.type, pView.PixelToLogic(d.x0, d.y0, d.ePos), pView.PixelToLogic(d.x1, d.y1, d.ePos));
        else if (d.moved) {
          if (d.eHdl) pView.SetMarkedObjRect(d.aNew);
          else pView.MoveMarkedObj(d.nDx, d.nDy);
        }
        c.notify();
        schedule();
        return;
      }
      if (d.kind === 'split') {
        const g = geo.current;
        if (d.moved) c.view.SplitHdl(d.bH, d.bH && bRTL() ? g.gx + g.gx + g.gw - d.pos : d.pos);
        c.notify();
        schedule();
        return;
      }
      if (d.kind === 'outline') {
        const b = rootRef.current!.getBoundingClientRect();
        const o = outlineAt(e.clientX - b.left, e.clientY - b.top);
        if (o) o.win.MouseButtonUp(c.view, o.x, o.y);
        ScOutlineWindow.EndMouseTracking();
        c.notify();
        schedule();
        return;
      }
      if (d.kind === 'resize') {
        const rDoc = c.sh.GetDocument();
        const size = d.bCol ? rDoc.GetColWidth(d.nEntry, nTab) : rDoc.GetRowHeight(d.nEntry, nTab);
        // back to the old size, and the new one with undo
        for (const n of d.cols) { if (d.bCol) rDoc.SetColWidth(n, nTab, d.size); else rDoc.SetRowHeight(n, nTab, d.size); }
        const spans = d.cols.map((n) => ({ mnStart: n, mnEnd: n }));
        c.view.SetWidthOrHeight(d.bCol, spans, ScSizeMode.SC_SIZE_DIRECT, size);
        return;
      }
      if (d.kind === 'fill') {
        // ScGridWindow::DropScroll/ButtonUp: FillAuto in the dragged direction
        const r = d.r;
        const s = new ScRange(vd.GetRefStartX(), vd.GetRefStartY(), nTab, vd.GetRefEndX(), vd.GetRefEndY(), nTab);
        s.PutInOrder();
        c.view.DoneRefMode();
        vd.ResetFillMode();
        if (s.aEnd.Row() > r.aEnd.Row()) c.view.FillAuto(FillDir.FILL_TO_BOTTOM, r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), s.aEnd.Row() - r.aEnd.Row());
        else if (s.aStart.Row() < r.aStart.Row()) c.view.FillAuto(FillDir.FILL_TO_TOP, r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), r.aStart.Row() - s.aStart.Row());
        else if (s.aEnd.Col() > r.aEnd.Col()) c.view.FillAuto(FillDir.FILL_TO_RIGHT, r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), s.aEnd.Col() - r.aEnd.Col());
        else if (s.aStart.Col() < r.aStart.Col()) c.view.FillAuto(FillDir.FILL_TO_LEFT, r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), r.aStart.Col() - s.aStart.Col());
        schedule();
        return;
      }
      if (d.kind === 'ref') {
        // the reference stays in the formula; pointing again starts a new one
        c.focusEditor();
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  });

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const b = rootRef.current!.getBoundingClientRect();
    const px = e.clientX - b.left, py = e.clientY - b.top;
    const g = geo.current;
    const vd = v();
    if (c.edit) c.commitEdit('none');
    if (px < g.gx && py < g.gy) return;
    if (py < g.gy || px < g.gx) {
      const h = headerHit(px, py);
      if (!h) return;
      const bCol = py < g.gy;
      // a header outside the selection selects its column or row first
      const spans = c.view.GetMarkedColRowSpans(bCol);
      const marked = bCol ? vd.SimpleColMarked() || vd.GetMarkData().IsMultiMarked() : vd.SimpleRowMarked() || vd.GetMarkData().IsMultiMarked();
      if (!marked || !spans.some((s) => s.mnStart <= h.nEntry && h.nEntry <= s.mnEnd)) {
        if (bCol) c.view.MarkColumns(h.nEntry); else c.view.MarkRows(h.nEntry);
      }
      setCtxMenu({ name: bCol ? 'colheader' : 'rowheader', x: e.clientX, y: e.clientY });
      return;
    }
    const { nCol, nRow, ePos: ePane, x: xPane, y: yPane } = cellAt(e.clientX, e.clientY);
    c.view.ActivatePart(ePane);
    // on a drawing object: its menu (ScDrawShell's popup: graphic for images, draw for shapes)
    const pView = c.view.GetScDrawView();
    const pObj = pView.PickObj(xPane, yPane, ePane);
    if (pObj) {
      if (!pView.GetObjectIsMarked(pObj)) { pView.UnmarkAll(); pView.MarkObj(pObj); }
      setSpellMenu(null);
      setCtxMenu({ name: pView.HasMarkedGraphics() ? 'graphic' : pView.HasMarkedCharts() ? 'oleobject' : 'draw', x: e.clientX, y: e.clientY });
      c.notify();
      schedule();
      return;
    }
    if (pView.AreObjectsMarked()) { pView.UnmarkAll(); c.notify(); }
    // on a misspelled word: its suggestions instead of the cell's menu
    const w = c.spellCheckContext()?.getShownWordAt(px, py);
    if (w && w.nCol === nCol && w.nRow === nRow) {
      const aCell = vd.GetDocument().GetRefCellValue(new ScAddress(nCol, nRow, vd.GetTabNo()));
      const word = CellParagraphs(aCell)[w.nPara]?.slice(w.nStart, w.nEnd) ?? '';
      const lang = vd.GetDocument().GetPattern(nCol, nRow, vd.GetTabNo()).GetItem('ATTR_FONT_LANGUAGE') || c.defaultLanguage();
      c.view.MoveCursorAbs(nCol, nRow, ScFollowMode.SC_FOLLOW_NONE, false, false);
      setCtxMenu(null);
      setSpellMenu({ x: e.clientX, y: e.clientY, w, word, sugg: c.spell.getSuggestions(word, lang).slice(0, 8) });
      return;
    }
    setSpellMenu(null);
    const rMark = vd.GetMarkData();
    if (!rMark.IsCellMarked(nCol, nRow)) {
      c.view.DoneBlockMode();
      rMark.ResetMark();
      c.view.MoveCursorAbs(nCol, nRow, ScFollowMode.SC_FOLLOW_NONE, false, false);
    }
    // on a pivot table: the pivot shell's menu (ScPivotShell); in the page break view ScPageBreakShell's
    const bPivot = vd.GetDocument().GetDPAtCursor(vd.GetCurX(), vd.GetCurY(), vd.CurrentTabForData()) !== null;
    setCtxMenu({ name: bPivot ? 'pivot' : vd.IsPagebreakMode() ? 'pagebreak' : 'cell', x: e.clientX, y: e.clientY });
  };

  // --- keyboard ---

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || e.nativeEvent.isComposing) return;
    // while a page break is dragged: Escape cancels it, other keys wait (ScGridWindow::Tracking)
    if (drag.current?.kind === 'pagebreak') {
      e.preventDefault();
      if (e.key === 'Escape') { window.clearTimeout(drag.current.timer); drag.current = null; schedule(); }
      return;
    }
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const ed = c.edit;
    const vd = v();
    // the validity list's keys
    if (valList && !ed) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setValList({ ...valList, sel: Math.max(0, Math.min(valList.items.length - 1, valList.sel + (e.key === 'ArrowDown' ? 1 : -1))) }); return; }
      if (e.key === 'Enter') { e.preventDefault(); chooseValList(valList.sel); return; }
      if (e.key === 'Escape') { e.preventDefault(); setValList(null); return; }
    }
    if (!ed && e.altKey && e.key === 'ArrowDown' && GetListValidation(vd, vd.GetCurX(), vd.GetCurY())) {
      e.preventDefault();
      openValList(vd.GetCurX(), vd.GetCurY(), vd.GetActivePart());
      return;
    }
    // Alt+Down on a cell with an AutoFilter button opens its popup (ScGridWindow::KeyInput)
    if (!ed && e.altKey && e.key === 'ArrowDown' && (c.sh.GetDocument().GetAttr(vd.GetCurX(), vd.GetCurY(), vd.GetTabNo(), 'ATTR_MERGE_FLAG') & ScMF.Auto)) {
      e.preventDefault();
      openAutoFilter(vd.GetCurX(), vd.GetCurY(), vd.GetActivePart());
      return;
    }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = paneRect(vd.GetActivePart());
      const p = vd.GetScrPos(vd.GetCurX(), vd.GetCurY(), vd.GetActivePart(), true);
      const b = rootRef.current!.getBoundingClientRect();
      const pView = c.view.GetScDrawView();
      const pObj = !ed ? pView.GetMarkedObj() : null;
      if (pObj) {
        const q = pView.LogicRectToPixel(pObj.GetSnapRect(), vd.GetActivePart());
        setCtxMenu({ name: pView.HasMarkedGraphics() ? 'graphic' : pView.HasMarkedCharts() ? 'oleobject' : 'draw', x: b.left + r.x + q.x + 10, y: b.top + r.y + q.y + 10 });
        return;
      }
      setCtxMenu({ name: vd.IsPagebreakMode() ? 'pagebreak' : 'cell', x: b.left + r.x + p.X + 10, y: b.top + r.y + p.Y + 10 });
      return;
    }
    // drawing objects' keys (ScDrawView::KeyInput, FuDraw::KeyInput): Escape ends drawing or the
    // object selection, Delete deletes them, the arrows move them (Alt by a pixel), Tab marks the next
    if (!ed && c.drawShape && e.key === 'Escape') { e.preventDefault(); c.drawShape = null; c.notify(); return; }
    const pDrawView = c.view.GetScDrawView();
    if (!ed && pDrawView.AreObjectsMarked()) {
      const bEditable = !c.sh.GetDocument().IsTabProtected(vd.GetTabNo());
      const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (e.key === 'Escape') { e.preventDefault(); pDrawView.UnmarkAll(); c.notify(); schedule(); return; }
      // Enter activates the marked OLE object (a chart: its dialog)
      const pChart = pDrawView.GetMarkedObj();
      if (e.key === 'Enter' && !mod && pChart?.IsChart()) { e.preventDefault(); if (bEditable) editChart(c, pChart); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (bEditable) pDrawView.DeleteMarked();
        c.notify();
        return;
      }
      const st = step[e.key];
      if (st && !mod) {
        e.preventDefault();
        // 1 mm, or with Alt one pixel
        const nStep = e.altKey ? Math.max(1, Math.round(2540 / 96 / vd.GetZoomX())) : 100;
        if (bEditable) pDrawView.MoveMarkedObj(st[0] * nStep, st[1] * nStep);
        c.notify();
        return;
      }
      if (e.key === 'Tab' && !mod) {
        e.preventDefault();
        const aObjs = [...(pDrawView.GetPage()?.GetObjects() ?? [])].filter((o) => pDrawView.IsObjectShown(o));
        if (aObjs.length) {
          const i = aObjs.indexOf(pDrawView.GetMarkedObj()!);
          const n = aObjs.length;
          pDrawView.UnmarkAll();
          pDrawView.MarkObj(aObjs[((i < 0 ? 0 : i + (e.shiftKey ? -1 : 1)) + n) % n]!);
        }
        c.notify();
        schedule();
        return;
      }
      // typing goes to the object's text upstream; here it does not reach the cells either
      if (!mod && !e.altKey && e.key.length === 1) { e.preventDefault(); return; }
    }
    if (ed) {
      // function autocompletion
      if (assist.onKeyDown(e)) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        // Ctrl+Shift+Enter: an array formula (ScEnterMode::MATRIX)
        if (mod && e.shiftKey && !e.altKey) { assist.close(); c.commitEdit('none', 'matrix'); return; }
        // Shift+Enter, Alt+Enter and Ctrl+Enter
        if (e.altKey || e.shiftKey || mod) {
          if (e.altKey && e.shiftKey) { c.commitEdit('none', true); return; }
          // a line break in the cell
          assist.close();
          const el = e.currentTarget;
          const a = el.selectionStart, b = el.selectionEnd;
          const s = ed.text.slice(0, a) + '\n' + ed.text.slice(Math.min(b, ed.text.length));
          c.setEditText(s, a + 1);
          return;
        }
        assist.close();
        c.commitEdit('enter');
        return;
      }
      if (e.key === 'Tab') { e.preventDefault(); assist.close(); c.commitEdit(e.shiftKey ? 'shift-tab' : 'tab'); return; }
      if (e.key === 'Escape') { e.preventDefault(); assist.close(); c.cancelEdit(); return; }
      if (e.key === 'F4' || (isMac && mod && e.key === 't')) {
        e.preventDefault();
        dispatch(c, '.uno:ToggleRelative');
        return;
      }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const arrow = arrows[e.key];
      if (arrow && !e.altKey) {
        if (c.isRefInput() && (ed.bByTyping || vd.IsRefMode()) && !mod) {
          // the reference moves with the arrow keys (ScTabView in reference input mode)
          e.preventDefault();
          if (e.shiftKey) c.view.ExpandBlock(arrow[0], arrow[1], ScFollowMode.SC_FOLLOW_LINE);
          else {
            const nX = vd.IsRefMode() ? vd.GetRefEndX() : vd.GetCurX(), nY = vd.IsRefMode() ? vd.GetRefEndY() : vd.GetCurY();
            const rDoc = c.sh.GetDocument();
            const nCol = Math.min(rDoc.MaxCol(), Math.max(0, nX + arrow[0])), nRow = Math.min(rDoc.MaxRow(), Math.max(0, nY + arrow[1]));
            c.view.DoneRefMode();
            c.view.InitRefMode(nCol, nRow, vd.GetTabNo(), ScRefType.SC_REFTYPE_REF);
            c.view.AlignToCursor(nCol, nRow, ScFollowMode.SC_FOLLOW_LINE);
          }
          return;
        }
        if (ed.bByTyping && !e.shiftKey && !mod) {
          e.preventDefault();
          assist.close();
          c.commitEdit(({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const)[e.key as 'ArrowLeft']);
          return;
        }
      }
      if (ed.completion && (e.key === 'Backspace' || e.key === 'Delete')) {
        // the AutoInput completion goes first
        e.preventDefault();
        c.setEditText(ed.text, ed.selStart);
        return;
      }
      // the character formatting of the selected text (ScEditShell's shortcuts)
      if (mod || e.altKey) {
        const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
        if (cmd && EDIT_SHELL_COMMANDS.has(cmd) && c.editAttribs() && dispatch(c, cmd)) { e.preventDefault(); return; }
      }
      return; // the textarea edits the text
    }
    // Not editing: the commands of the keys (navigation, formatting …)
    if (e.key === 'Enter' && !e.altKey) {
      e.preventDefault();
      // Ctrl+Enter (Cmd+Enter) edits the cell, as F2 does; upstream it does nothing
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) { c.startEdit(undefined, 'cell'); return; }
      // with Shift, in the formula bar
      if (e.ctrlKey || e.metaKey) { c.startEdit(undefined, 'bar'); if (c.edit) c.focusInputLine(); return; }
      if (c.inputOptions.GetEnterEdit()) { c.startEdit(undefined, 'cell'); return; }
      c.view.MoveCursorEnter(e.shiftKey);
      return;
    }
    if (e.key === 'F2' && !e.shiftKey && !mod && !e.altKey) { e.preventDefault(); c.startEdit(undefined, 'cell'); return; }
    // Ctrl+F1: the cursor's note shown until the next key (ScGridWindow::KeyInput, ShowNoteMarker by keyboard)
    if (e.key === 'F1' && mod && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      const aPos = new ScAddress(vd.GetCurX(), vd.GetCurY(), vd.CurrentTabForData());
      const pNote = c.sh.GetDocument().GetNote(aPos);
      c.noteOverlay = pNote && !pNote.IsCaptionShown() ? { aPos, bKeyboard: true } : null;
      schedule();
      return;
    }
    if (c.noteOverlay?.bKeyboard) { c.noteOverlay = null; schedule(); }
    // Clipboard shortcuts must stay native: only they carry the permission to touch the clipboard.
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code) && !(e.shiftKey && e.code === 'KeyV')) return;
    const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (cmd && dispatch(c, cmd)) e.preventDefault();
    else if (cmd === '.uno:Save') e.preventDefault();
  };

  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (composing.current) return;
    if (!c.edit) {
      // typing starts the input with what was typed (ScGridWindow::KeyInput → the input handler)
      if (!el.value) return;
      c.startEdit(el.value, 'cell', el.selectionStart);
      if (IsFormulaText(el.value)) assist.update(el.value, el.selectionStart);
      return;
    }
    const native = e.nativeEvent as InputEvent;
    const typed = native.inputType === 'insertText' || native.inputType === 'insertCompositionText';
    // the AutoInput completion was in the editor as selected text: the edit replaced it
    c.setEditText(el.value, el.selectionStart, el.selectionEnd, typed);
    if (IsFormulaText(el.value)) assist.update(el.value, el.selectionStart);
    else assist.close();
  };

  const onSelect = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    const ed = c.edit;
    const el = e.currentTarget;
    if (!ed || composing.current) return;
    const full = ed.text + (ed.completion ?? '');
    if (el.value !== full) return;
    if (ed.completion && el.selectionStart === ed.text.length && el.selectionEnd === full.length) return;
    if (el.selectionStart !== ed.selStart || el.selectionEnd !== ed.selEnd) {
      if (ed.completion) { ed.completion = null; el.value = ed.text; }
      ed.selStart = Math.min(el.selectionStart, ed.text.length);
      ed.selEnd = Math.min(el.selectionEnd, ed.text.length);
      ed.refSel = null;
      synced.current = { edit: ed, nStart: ed.selStart, nEnd: ed.selEnd };
      if (vd().IsRefMode()) c.view.DoneRefMode();
      c.notify();
    }
  };
  const vd = v;
  const panes = scrollPanes();

  return (
    <div className="calc-grid" ref={rootRef} style={{ cursor: cursorStyle }}>
      <canvas ref={canvasRef} className="calc-canvas" data-testid="grid-canvas" onMouseDown={onHeaderMouseDown} onContextMenu={onContextMenu} />
      <div ref={scrollerRef} className="calc-scroller" data-testid="grid-scroller" onScroll={(e) => onScroll(e, panes[panes.length - 1]!)} onMouseDown={onCellMouseDown} onContextMenu={onContextMenu}
        style={{ cursor: cursorStyle }}>
        <div className="calc-spacer" />
      </div>
      {panes.slice(0, -1).map((ePos) => (
        <div key={ePos} className="calc-pane">
          <div ref={(el) => { if (el) extraScrollers.current.set(ePos, el); else extraScrollers.current.delete(ePos); }} className="calc-scroller" data-testid={`grid-scroller-${ePos}`}
            onScroll={(e) => onScroll(e, ePos)} onMouseDown={onCellMouseDown} onContextMenu={onContextMenu} style={{ cursor: cursorStyle }}>
            <div className="calc-spacer" />
          </div>
        </div>
      ))}
      {([true, false] as const).map((bH) => (
        <div key={bH ? 'h' : 'v'} ref={bH ? hSplitRef : vSplitRef} className={`calc-splitter ${bH ? 'hor' : 'ver'}`} data-testid={bH ? 'split-h' : 'split-v'} title={tooltip('.uno:SplitWindow')}
          onMouseDown={(e) => { if (e.button !== 0) return; e.preventDefault(); drag.current = { kind: 'split', bH, pos: -1, moved: false }; }} />
      ))}
      <div ref={editViewRef} className="cell-edit-view" data-testid="cell-edit-view" aria-hidden="true" />
      <textarea
        ref={inputRef}
        className="cell-editor"
        data-testid="cell-input"
        aria-label={t('calc.cellInput')}
        autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
        onKeyDown={onKeyDown}
        onInput={onInput}
        onSelect={onSelect}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; assist.close(); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; onInput(e as unknown as React.FormEvent<HTMLTextAreaElement>); }}
        onCopy={(e) => { if (c.edit) return; e.preventDefault(); copySelection(c, e.clipboardData, false); }}
        onCut={(e) => { if (c.edit) return; e.preventDefault(); copySelection(c, e.clipboardData, true); }}
        onPaste={(e) => { if (c.edit) return; e.preventDefault(); pasteClipboard(c, e.clipboardData); }}
      />
      {assist.popup(inputRef.current)}
      {c.autoFilter && <AutoFilterPopup c={c} />}
      {c.pivotPopup && <PivotFieldPopup c={c} />}
      {valList && (
        <ul className="validity-list" role="listbox" aria-label={t('calc.validityList')} data-testid="validity-list" style={{ left: valList.x, top: valList.y, minWidth: valList.w }}>
          {valList.items.map((s, i) => (
            <li key={i} role="option" aria-selected={i === valList.sel} className={i === valList.sel ? 'on' : undefined}
              onMouseDown={(ev) => { ev.preventDefault(); chooseValList(i); }}>{s || '\u00a0'}</li>
          ))}
        </ul>
      )}
      {(() => {
        // the input help of the cursor's validity (ScTabView's input help window)
        const vd = v();
        const nIdx = c.sh.GetDocument().GetAttr(vd.GetCurX(), vd.GetCurY(), vd.GetTabNo(), 'ATTR_VALIDDATA');
        const pData = nIdx ? c.sh.GetDocument().GetValidationEntry(nIdx) : null;
        const inp = pData?.GetInput();
        if (!inp || !inp.bShow || (!inp.aTitle && !inp.aMsg) || valList || c.autoFilter || !rootRef.current) return null;
        const ePos = vd.GetActivePart();
        const r = paneRect(ePos);
        const q = GetCellPixelRect(vd, vd.GetCurX(), vd.GetCurY(), ePos);
        const p = { X: q.x, Y: q.y };
        const { rSizeXPix, rSizeYPix } = vd.GetMergeSizePixel(vd.GetCurX(), vd.GetCurY());
        return (
          <div className="validity-help" role="tooltip" data-testid="validity-help" style={{ left: r.x + p.X + rSizeXPix + 4, top: r.y + p.Y + rSizeYPix + 4 }}>
            {inp.aTitle && <strong>{inp.aTitle}</strong>}{inp.aMsg}
          </div>
        );
      })()}
      {c.noteEdit && (() => {
        // the note's caption in text edit (FuText on the caption object)
        const vd = v();
        const ne = c.noteEdit;
        if (ne.aPos.Tab() !== vd.CurrentTabForData()) return null;
        const ePos = vd.GetActivePart();
        const r = paneRect(ePos);
        const cap = GetNoteCaption(vd, ePos, ne.aPos, r.w, r.h, c.measurer, false, ne.text);
        if (!cap) return null;
        return (
          <textarea
            className="note-editor" data-testid="note-editor" aria-label={t('calc.noteEditor')} autoFocus spellCheck={false}
            style={{
              left: r.x + cap.x, top: r.y + cap.y, width: cap.w, height: cap.h, padding: cap.nTextDist, background: NOTE_COLORS.fill,
              font: `${cap.nFontPx}px "Liberation Sans", sans-serif`, lineHeight: `${cap.nLineHeight}px`,
            }}
            value={ne.text}
            onChange={(ev) => { ne.text = ev.currentTarget.value; c.notify(); }}
            onBlur={() => c.StopNoteEdit()}
            onKeyDown={(ev) => { if (ev.key === 'Escape') { ev.preventDefault(); c.StopNoteEdit(); c.focusEditor(); } }}
          />
        );
      })()}
      {ctxMenu && <ContextMenu c={c} name={ctxMenu.name} x={ctxMenu.x} y={ctxMenu.y} close={() => { setCtxMenu(null); c.focusEditor(); }} />}
      {spellMenu && (
        <SpellMenu x={spellMenu.x} y={spellMenu.y} sugg={spellMenu.sugg} close={() => { setSpellMenu(null); c.focusEditor(); }}
          replace={(s) => c.replaceMisspelling(spellMenu.w, s)}
          ignoreAll={() => c.ignoreAllSpelling(spellMenu.word)}
          add={() => c.addToDictionary(spellMenu.word)}
          dialog={() => c.startSpelling()} />
      )}
    </div>
  );
}
