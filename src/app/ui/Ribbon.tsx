import type { ReactNode, RefObject } from 'react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Controller } from '../controller.ts';
import { OPTIMIZE_TABLE, dispatch } from '../commands.ts';
import { t } from '../i18n.ts';
import { iconClass, iconUrl } from '../icons.ts';
import {
  AnchorBox, BORDER_PRESETS, DocTitle, FontColorPick, GrafSpin, HighlightPick, LINE_WIDTHS, MenuItems, ParaStyleBox, ToolButton, ToolColor, ToolPopup,
  isImplemented, twipsToPt,
} from './Bars.tsx';
import { FontNameBox, FontSizeBox } from './FontBoxes.tsx';
import { menuLabel, menubar, notebookbar, shortcutText, toolbars, tooltip, type RibbonTab } from './labels.ts';

/**
 * The context of the topmost shell, as sfx2's ContextChangeEventMultiplexer reports it to the
 * notebookbar (vcl::EnumContext): a selected draw object, OLE object, graphic or frame, a shape's
 * text being edited, a table, else text.
 */
function shellContext(c: Controller): string {
  const sh = c.sh;
  if (sh.IsFrameSelected()) {
    const fmt = sh.GetFlyFrameFormat();
    return fmt?.m_pShape ? 'Draw' : fmt?.m_pMath ? 'OLE' : fmt?.graphic !== undefined ? 'Graphic' : 'Frame';
  }
  const cur = sh.GetCurrFlyName();
  if (cur && sh.GetFlyFrameFormat(cur)?.m_pShape) return 'DrawText';
  return sh.IsCursorInTable() ? 'Table' : 'Text';
}

const hasContext = (tab: RibbonTab, ctx: string) => tab.contexts.includes(ctx);

/** The commands of a tab that work, with the controls the shell draws itself. */
const SPECIAL = new Set([
  '.uno:CharFontName', '.uno:FontHeight', '.uno:StylesPreview', '.uno:Color', '.uno:CharBackColor', '.uno:AnchorMenu',
  '.uno:TableCellBackgroundColor', '.uno:FrameLineColor', '.uno:SetBorderStyle', '.uno:LineStyle', '.uno:OptimizeTable',
  '.uno:GrafMode', '.uno:GrafTransparence', '.uno:GrafLuminance', '.uno:GrafContrast', '.uno:GrafGamma',
]);
const shown = (cmd: string) => SPECIAL.has(cmd) || isImplemented(cmd);
const tabGroups = (tab: RibbonTab) => tab.groups.map((g) => g.filter(shown)).filter((g) => g.length);
/**
 * Tabs without any working command (Form, Extension, Tools …) are left out, and so is File: its
 * commands are in the menu and the quick access toolbox (New, Open, Save, Download, Print), so
 * Home is the first tab.
 */
const TABS = notebookbar.filter((tab) => tab.id !== 'File' && tabGroups(tab).length);

function Control({ c, cmd, labeled }: { c: Controller; cmd: string; labeled: boolean }): ReactNode {
  const sh = c.sh;
  const a = () => sh.GetGrfAttr();
  switch (cmd) {
    case '.uno:CharFontName': {
      const font = sh.GetAttr('RES_CHRATR_FONT');
      return <FontNameBox c={c} font={font} families={c.fonts.listFonts([font, ...c.documentFonts()])} />;
    }
    case '.uno:FontHeight': return <FontSizeBox c={c} size={twipsToPt(sh.GetAttr('RES_CHRATR_FONTSIZE'))} />;
    // The web shell's addition: Clear Direct Formatting beside the styles, which it undoes the effect of.
    case '.uno:StylesPreview': return <><ParaStyleBox c={c} /><ToolButton c={c} cmd=".uno:ResetAttributes" /></>;
    case '.uno:Color': return <FontColorPick c={c} />;
    case '.uno:CharBackColor': return <HighlightPick c={c} />;
    case '.uno:AnchorMenu': return sh.IsFrameSelected() ? <AnchorBox c={c} /> : null;
    case '.uno:TableCellBackgroundColor': return <ToolColor c={c} cmd={cmd} value={sh.GetBoxBackground() ?? '#ffffff'} />;
    case '.uno:FrameLineColor': return <ToolColor c={c} cmd={cmd} value="#000000" />;
    case '.uno:SetBorderStyle': return <ToolPopup c={c} cmd={cmd} options={BORDER_PRESETS} />;
    case '.uno:LineStyle': return <ToolPopup c={c} cmd={cmd} options={LINE_WIDTHS} />;
    case '.uno:OptimizeTable': return <ToolPopup c={c} cmd={cmd} options={OPTIMIZE_TABLE.map((k, i) => [i, menuLabel(k)])} />;
    case '.uno:GrafMode':
      return (
        <select aria-label={tooltip(cmd)} title={tooltip(cmd)} value={a().m_eDrawMode ?? 0} onChange={(e) => { dispatch(c, cmd, { GrafMode: Number(e.target.value) }); c.focusEditor(); }}>
          {(['standard', 'greys', 'mono', 'watermark'] as const).map((m, i) => <option key={m} value={i}>{t(`grafmode.${m}`)}</option>)}
        </select>
      );
    case '.uno:GrafTransparence': return <GrafSpin c={c} cmd={cmd} value={a().m_nTransparency ?? 0} min={0} max={100} />;
    case '.uno:GrafLuminance': return <GrafSpin c={c} cmd={cmd} value={a().m_nLuminance ?? 0} min={-100} max={100} />;
    case '.uno:GrafContrast': return <GrafSpin c={c} cmd={cmd} value={a().m_nContrast ?? 0} min={-100} max={100} />;
    case '.uno:GrafGamma': return <GrafSpin c={c} cmd={cmd} value={a().m_fGamma ?? 1} min={0.1} max={10} step={0.01} unit="" />;
    case '.uno:ColorSettings':
      // The colorbar's red, green and blue fields while it is on.
      return <>
        <ToolButton c={c} cmd={cmd} labeled={labeled} />
        {c.showColorBar && <>
          <GrafSpin c={c} cmd=".uno:GrafRed" value={a().m_nChannelR ?? 0} min={-100} max={100} />
          <GrafSpin c={c} cmd=".uno:GrafGreen" value={a().m_nChannelG ?? 0} min={-100} max={100} />
          <GrafSpin c={c} cmd=".uno:GrafBlue" value={a().m_nChannelB ?? 0} min={-100} max={100} />
        </>}
      </>;
    default: return <ToolButton c={c} cmd={cmd} labeled={labeled} />;
  }
}

/** The search button's magnifier, drawn as the menu button's lines are. */
const SEARCH_ICON = <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M12.3 12.3 17 17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const MENU_ICON = <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;

/** The ribbon's scroll arrows: a chevron to the left or right. */
const ARROW_ICON = (dir: 1 | -1) => <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d={dir > 0 ? 'M8 4l6 6-6 6' : 'M12 4l-6 6 6 6'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** Below this many commands, a tab names them beside their icons. */
const LABELED_MAX = 20;

/** sfx2 NotebookBar's quick access toolbox (notebookbarshortcuts.xml); the menu button stands for .uno:Menubar. */
const SHORTCUTS = toolbars.notebookbarshortcuts!.flatMap((i) => (i.cmd && i.visible && i.cmd !== '.uno:Menubar' && isImplemented(i.cmd) ? [i.cmd] : []));
// The web shell's addition: File > Download (.uno:SaveACopy) after Save.
SHORTCUTS.splice(SHORTCUTS.indexOf('.uno:Save') + 1, 0, '.uno:SaveACopy');

/**
 * The web shell's New button before Open in the quick access toolbox (the File tab's New, which
 * the ribbon leaves out): it offers a new document (.uno:AddDirect) or a new template.
 */
function NewButton({ c }: { c: Controller }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(() => setOpen(false)).current;
  useDismiss(open, ref, close, c);
  // A plain document: New Document's icon has a plus, which would make the button look like it alone.
  const url = iconUrl('app:New');
  const item = (cmd: string, label: string) => (
    <li role="menuitem" tabIndex={-1} className="menu-item" onClick={() => { close(); dispatch(c, cmd); c.focusEditor(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
      <span className="menu-check" />
      <span className="menu-label">{label}</span>
    </li>
  );
  return (
    <div className="ribbon-new" ref={ref}>
      <button className={`tool${open ? ' on' : ''}`} aria-label={t('ribbon.new')} title={t('ribbon.new')} aria-haspopup="menu" aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}>
        {url ? <img src={url} className={iconClass('app:New')} alt="" draggable={false} /> : <span>{t('ribbon.new')}</span>}
      </button>
      {open && (
        <ul className="menu-popup" role="menu" aria-label={t('ribbon.new')}>
          {item('.uno:AddDirect', t('ribbon.newDocument'))}
          {item('app:NewTemplate', t('ribbon.newTemplate'))}
        </ul>
      )}
    </div>
  );
}

/** Closes a popup on a click outside `ref` or Escape. */
function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void, c: Controller) {
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); c.focusEditor(); } };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [open, ref, close, c]);
}

/**
 * Menu > Ribbon: Writer's tabbed notebookbar (sfx2 NotebookBar with notebookbar.ui) as a single
 * row of commands per tab, as browser office suites show it. The menu button opens the classic
 * menus. The contextual tabs (Table, Image, Draw, Object) appear with their context, and
 * NotebookbarTabControlBase::SetContext chooses the tab. A tab with fewer than LABELED_MAX
 * commands shows their labels beside the icons (the notebookbar's "both-horiz" toolbar style).
 */
export function Ribbon({ c }: { c: Controller }) {
  const ctx = shellContext(c);
  // vcl NotebookbarTabControlBase's state: the current page, the last context, whether it had a tab.
  const st = useRef({ cur: 'Home', last: 'Any', supported: false });
  const [, rerender] = useState(0);
  if (st.current.last !== ctx) {
    const s = st.current;
    const page = TABS.find((p) => p.id === s.cur);
    // Try to stay on the current tab (unless the new context has a special tab).
    let bHandled = !!page && s.last !== 'Any' && hasContext(page, 'any');
    for (const p of TABS) {
      if ((!bHandled || !hasContext(p, 'any')) && hasContext(p, ctx)) { s.cur = p.id; bHandled = true; s.supported = true; }
      if (!bHandled && s.supported && hasContext(p, 'default')) s.cur = p.id;
    }
    s.last = ctx;
  }
  const visible = TABS.filter((p) => hasContext(p, ctx) || hasContext(p, 'any'));
  const tab = visible.find((p) => p.id === st.current.cur) ?? visible[0]!;
  const groups = tabGroups(tab);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useRef(() => setMenuOpen(false)).current;
  useDismiss(menuOpen, menuRef, closeMenu, c);
  // A tab with few commands names them beside their icons.
  const labeled = groups.reduce((n, g) => n + g.length, 0) < LABELED_MAX;

  // A fade at an edge where commands are scrolled out of sight. Written to the DOM through the
  // ref after every render, since the commands change with the tab and the selection.
  const bar = useRef<HTMLDivElement>(null);
  const updateFade = () => {
    const el = bar.current;
    if (!el) return;
    el.classList.toggle('fade-start', el.scrollLeft > 1);
    el.classList.toggle('fade-end', el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  };
  useLayoutEffect(updateFade);
  /**
   * The arrows' scrolling: the group cut off at that edge comes into view, to the edge's fade; a
   * group wider than the bar moves by most of the bar.
   */
  const scrollBy = (dir: 1 | -1) => {
    const el = bar.current;
    if (!el) return;
    const box = el.getBoundingClientRect(), fade = 48, step = el.clientWidth - 2 * fade;
    const groups = [...el.children].map((g) => g.getBoundingClientRect());
    let to: number;
    if (dir > 0) {
      const cut = groups.find((g) => g.right > box.right - fade + 1);
      to = cut && cut.left - box.left > fade ? cut.left - box.left - fade : step;
    } else {
      const cut = groups.findLast((g) => g.left < box.left + fade - 1);
      to = cut && box.right - cut.right > fade ? cut.right - box.right + fade : -step;
    }
    el.scrollBy({ left: to, behavior: 'smooth' });
  };
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(updateFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tab.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="ribbon">
      <div className="ribbon-tabs">
        <div className="ribbon-menu" ref={menuRef}>
          <button className="ribbon-menu-button" aria-label={t('ribbon.menu')} title={t('ribbon.menu')} aria-haspopup="menu" aria-expanded={menuOpen}
            onMouseDown={(e) => e.preventDefault()} onClick={() => setMenuOpen(!menuOpen)}>{MENU_ICON}</button>
          {menuOpen && <MenuItems c={c} items={menubar} close={closeMenu} label={t('ribbon.menu')} />}
        </div>
        <div className="ribbon-shortcuts" role="toolbar" aria-label="Quick access">
          {SHORTCUTS.map((cmd) => cmd === '.uno:OpenFromWriter'
            ? <Fragment key={cmd}><NewButton c={c} /><ToolButton c={c} cmd={cmd} /></Fragment>
            : <ToolButton key={cmd} c={c} cmd={cmd} />)}
        </div>
        <div role="tablist" aria-label={t('ribbon.tabs')} className="ribbon-tablist">
          {visible.map((p) => (
            <button key={p.id} role="tab" aria-selected={p.id === tab.id} className={`ribbon-tab${p.id === tab.id ? ' on' : ''}${hasContext(p, 'any') ? '' : ' contextual'}`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => { st.current.cur = p.id; rerender((n) => n + 1); }}>{p.label}</button>
          ))}
        </div>
        <div className="ribbon-title"><DocTitle c={c} /></div>
        {/* The web shell's search button: Help > Search Commands, the quickest way to a command in the ribbon. */}
        <button className="ribbon-menu-button ribbon-search" aria-label={menuLabel('.uno:CommandPopup')} title={`${menuLabel('.uno:CommandPopup')} (${shortcutText('.uno:CommandPopup')})`}
          onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:CommandPopup')}>{SEARCH_ICON}</button>
      </div>
      {/* Commands that do not fit scroll sideways; so does the mouse wheel over them. */}
      <div className={`ribbon-bar${labeled ? ' labeled' : ''}`} role="toolbar" aria-label={tab.label}>
        {/* A new tab starts scrolled to its beginning. */}
        <div key={tab.id} ref={bar} className="ribbon-scroll" onScroll={updateFade}
          onWheel={(e) => {
            // Only over the commands: a list opened from them (the style or font list) is portalled
            // elsewhere in the DOM, but its wheel events still bubble here through React's tree.
            if (!e.currentTarget.contains(e.target as Node)) return;
            if (!e.deltaX && e.deltaY) e.currentTarget.scrollLeft += e.deltaY;
          }}>
          {groups.map((g, i) => (
            <div key={i} className="ribbon-group" role="group">
              {g.map((cmd) => <Control key={cmd} c={c} cmd={cmd} labeled={labeled} />)}
            </div>
          ))}
        </div>
        {/* Hidden from the keyboard and screen readers: the commands they reach scroll into view themselves. */}
        <button className="ribbon-arrow start" tabIndex={-1} aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={() => scrollBy(-1)}>{ARROW_ICON(-1)}</button>
        <button className="ribbon-arrow end" tabIndex={-1} aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={() => scrollBy(1)}>{ARROW_ICON(1)}</button>
      </div>
    </div>
  );
}
