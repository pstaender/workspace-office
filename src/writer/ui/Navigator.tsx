// View > Navigator (F5): sw's SwNavigationPI with its content tree (navigatorpanel.ui), beside the
// document. Navigate By chooses a content type (or Page), whose previous and next members the
// arrows go to; the tree lists every content type with its members, headings nested by level.
// Double-click or Enter goes to an entry; the heading the cursor is under is selected (outline
// tracking). For a selected heading, the buttons below promote, demote or move it with its
// sub-headings (Shift: without them).
import { useMemo, useRef, useState } from 'react';
import { CONTENT_TYPES, ContentTypeId, ExecCommand, GotoContent, MoveNavigation, SwContentType, type SwContent } from '@lo/sw/source/uibase/utlui/content.ts';
import type { SwWrtShell } from '@lo/sw/source/uibase/wrtsh/wrtsh.ts';
import type { Controller } from '../controller.ts';
import { t } from '@shell/i18n.ts';
import { NavButton, NavigatorPanel, NavRootButton, NavTree, loadNavigatorSetting, navSvg as svg, storeNavigatorSetting, useContentTick, type NavRow } from '@shell/ui/Navigator.tsx';

const MAXLEVEL = 10;
const LS_LEVEL = 'writer:navigator-level';
const LS_EXPANDED = 'writer:navigator-expanded';
/**
 * SwNavigationConfig's NavigateOnSelect: choosing an entry (a click, or the arrow keys) goes to
 * it. Upstream's default is off, where only a double-click or Enter goes there.
 */
const NAVIGATE_ON_SELECT = true;
/** Navigate By's Page (NID_PGE), beside the content types. */
const PAGE = -1;

const typeName = (n: number) => t(`navigator.type.${n}`);
/** A row of the tree: a content type, or one of its members. */
interface Row extends NavRow { type: ContentTypeId; index: number; content?: SwContent }

/** Every content type with its members (SwContentTree::Display's m_aActiveContentArr). */
function gather(sh: SwWrtShell, nOutlineLevel: number): SwContentType[] {
  return CONTENT_TYPES.map((nType) => new SwContentType(sh, nType, nType === ContentTypeId.OUTLINE ? nOutlineLevel : MAXLEVEL));
}

const ICONS = {
  prev: svg(<path d="M5 12.5 10 7.5l5 5" />),
  next: svg(<path d="M5 7.5 10 12.5l5-5" />),
  promote: svg(<path d="M12 5 7 10l5 5" />),
  demote: svg(<path d="M8 5l5 5-5 5" />),
  chapterup: svg(<><path d="M10 16V4M5.5 8.5 10 4l4.5 4.5" /></>),
  chapterdown: svg(<><path d="M10 4v12M5.5 11.5 10 16l4.5-4.5" /></>),
};

export function Navigator({ c }: { c: Controller }) {
  const sh = c.sh;
  const [nOutlineLevel, setOutlineLevel] = useState(() => loadNavigatorSetting(LS_LEVEL, MAXLEVEL));
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(loadNavigatorSetting<number[]>(LS_EXPANDED, [ContentTypeId.OUTLINE])));
  /** Collapsed headings, by their paragraph. */
  const [collapsed, setCollapsed] = useState(() => new Set<object>());
  const [bIsRoot, setRoot] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [navType, setNavType] = useState<number>(PAGE);
  const focused = useRef(false);

  // The content is gathered again a moment after the document changed, at once for another document.
  const { tick, refresh } = useContentTick(c);
  const types = useMemo(() => gather(sh, nOutlineLevel), [sh, nOutlineLevel, tick]);

  // SwContentTree::UpdateTracking: the heading the cursor is under, unless the tree is in use.
  const nTrack = sh.GetOutlinePos();
  const outline = types[ContentTypeId.OUTLINE]!;
  const tracked = nTrack >= 0 ? outline.m_aMember.findIndex((m) => m.m_nOutlinePos === nTrack) : -1;
  // The deepest shown heading at or before the tracked one.
  const trackedKey = (() => {
    if (nTrack < 0) return null;
    let k = -1;
    outline.m_aMember.forEach((m, i) => { if (m.m_nOutlinePos! <= nTrack) k = i; });
    return k >= 0 ? `${ContentTypeId.OUTLINE}:${tracked >= 0 ? tracked : k}` : null;
  })();
  const current = focused.current || !trackedKey ? sel : trackedKey;

  const rootType = (() => {
    const k = current ?? sel;
    return k ? Number(k.split(':')[0]) as ContentTypeId : ContentTypeId.OUTLINE;
  })();

  // The rows shown: each content type (or in Content Navigation View only one) and its members.
  const rows: Row[] = [];
  for (const ct of types) {
    const nType = ct.m_nContentType;
    if (bIsRoot && nType !== rootType) continue;
    const isOpen = bIsRoot || expanded.has(nType);
    const base = bIsRoot ? 0 : 1;
    if (!bIsRoot) rows.push({ key: `t${nType}`, isType: true, type: nType, index: -1, level: 0, label: typeName(nType), hasChildren: ct.GetMemberCount() > 0, expanded: isOpen && ct.GetMemberCount() > 0, invisible: ct.GetMemberCount() === 0 });
    if (!isOpen) continue;
    // Headings nest under the heading of a lower level before them; a collapsed one hides its sub-headings.
    const stack: { level: number; hidden: boolean }[] = [];
    ct.m_aMember.forEach((m, i) => {
      const nLevel = nType === ContentTypeId.OUTLINE ? m.m_nOutlineLevel! : nType === ContentTypeId.REGION ? m.m_nRegionLevel! : 0;
      while (stack.length && stack[stack.length - 1]!.level >= nLevel) stack.pop();
      const hidden = stack.some((s) => s.hidden);
      const next = ct.m_aMember[i + 1];
      const nextLevel = next ? (nType === ContentTypeId.OUTLINE ? next.m_nOutlineLevel! : nType === ContentTypeId.REGION ? next.m_nRegionLevel! : 0) : -1;
      const hasChildren = nextLevel > nLevel;
      const isCollapsed = hasChildren && !!m.m_pNode && collapsed.has(m.m_pNode);
      stack.push({ level: nLevel, hidden: hidden || isCollapsed });
      if (hidden) return;
      rows.push({ key: `${nType}:${i}`, isType: false, type: nType, index: i, level: base + stack.length - 1, label: m.m_sContentName || ' ', content: m, title: m.m_sURL, hasChildren, expanded: hasChildren && !isCollapsed, invisible: m.m_bInvisible });
    });
  }

  const selRow = rows.find((r) => r.key === current) ?? null;
  const selHeading = selRow?.content && selRow.type === ContentTypeId.OUTLINE ? selRow.content : null;

  const toggleType = (nType: number, open: boolean) => {
    const next = new Set(expanded);
    if (open) next.add(nType); else next.delete(nType);
    setExpanded(next);
    storeNavigatorSetting(LS_EXPANDED, [...next]);
  };
  const toggleRow = (r: Row, open: boolean) => {
    if (r.index < 0) { toggleType(r.type, open); return; }
    if (!r.hasChildren || !r.content?.m_pNode) return;
    const next = new Set(collapsed);
    if (open) next.delete(r.content.m_pNode); else next.add(r.content.m_pNode);
    setCollapsed(next);
  };
  const select = (r: Row) => {
    setSel(r.key);
    // SelectHdl with NavigateOnSelect: to the entry, the focus staying in the tree.
    if (NAVIGATE_ON_SELECT && r.content && !r.invisible && GotoContent(sh, r.content, r.type)) { c.onEdit(); c.notify(); }
    // SelectHdl: the content type is chosen in Navigate By.
    setNavType(r.type);
  };

  /** ContentDoubleClickHdl: to the entry, the document focused. */
  const go = (r: Row) => {
    if (r.content && GotoContent(sh, r.content, r.type)) {
      c.onEdit();
      c.notify();
      c.focusEditor();
    }
  };

  /** The heading commands, the heading staying selected where it went. */
  const exec = (rCmd: string, bWithChildren: boolean) => {
    if (!selHeading?.m_pNode) return;
    const node = selHeading.m_pNode;
    if (!ExecCommand(sh, rCmd, selHeading.m_nOutlinePos!, bWithChildren)) return;
    const fresh = gather(sh, nOutlineLevel);
    const k = fresh[ContentTypeId.OUTLINE]!.m_aMember.findIndex((m) => m.m_pNode === node);
    refresh();
    if (k >= 0) setSel(`${ContentTypeId.OUTLINE}:${k}`);
  };

  const nav = (bNext: boolean) => {
    if (navType === PAGE) {
      const n = sh.GetPageNumber() + (bNext ? 1 : -1);
      if (n >= 1 && n <= sh.GetPageCnt()) sh.GotoPage(n);
    } else {
      const r = MoveNavigation(sh, navType as ContentTypeId, bNext);
      if (r.wrapped) c.setMessage(t(bNext ? 'navigator.endWrapped' : 'navigator.startWrapped'), [], 3000);
    }
    c.onEdit();
    c.notify();
  };

  const nPages = sh.GetPageCnt();
  return (
    <NavigatorPanel c={c}>
      <div className="nav-row">
        <select aria-label={t('navigator.navigateBy')} title={t('navigator.navigateBy')} value={navType} onChange={(e) => setNavType(Number(e.currentTarget.value))}>
          <option value={PAGE}>{t('navigator.page')}</option>
          {types.filter((ct) => ct.m_nContentType !== ContentTypeId.REFERENCE).map((ct) => <option key={ct.m_nContentType} value={ct.m_nContentType}>{typeName(ct.m_nContentType)}</option>)}
        </select>
        <NavButton label={t('navigator.previous')} onClick={() => nav(false)}>{ICONS.prev}</NavButton>
        <NavButton label={t('navigator.next')} onClick={() => nav(true)}>{ICONS.next}</NavButton>
        {navType === PAGE && (
          // GotoPageSpinButtonValueChangedHdl
          <input type="number" className="nav-page" min={1} max={nPages} aria-label={t('navigator.gotoPage')} title={t('navigator.gotoPage')}
            key={`${sh.GetPageNumber()}/${nPages}`} defaultValue={sh.GetPageNumber()}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const n = Math.max(1, Math.min(nPages, parseInt(e.currentTarget.value, 10) || 1));
              sh.GotoPage(n);
              c.onEdit();
              c.notify();
            }} />
        )}
      </div>
      <div className="nav-row" role="toolbar" aria-label={t('navigator.title')}>
        <NavRootButton pressed={bIsRoot} toggle={() => setRoot(!bIsRoot)} />
        <select className="nav-level" title={t('navigator.levels')} aria-label={t('navigator.levels')} value={nOutlineLevel} onChange={(e) => { const n = Number(e.currentTarget.value); setOutlineLevel(n); storeNavigatorSetting(LS_LEVEL, n); }}>
            {Array.from({ length: MAXLEVEL }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
        </select>
        <span className="nav-sep" />
        {(['promote', 'demote', 'chapterup', 'chapterdown'] as const).map((cmd) => (
          <NavButton key={cmd} label={t(`navigator.${cmd}`)}
            disabled={!selHeading || ((cmd === 'chapterup' || cmd === 'chapterdown') && !selHeading.m_bIsMoveable)}
            onClick={(e) => exec(cmd, !e.shiftKey)}>{ICONS[cmd]}</NavButton>
        ))}
      </div>
      <NavTree rows={rows} current={current} focused={focused} onFocus={() => { if (!sel && current) setSel(current); }}
        select={select} go={go} toggle={toggleRow}
        onKey={(e) => {
          // KeyInputHdl: Ctrl with the arrows promotes, demotes and moves headings (Shift: without their sub-headings).
          const rCmd = { ArrowLeft: 'promote', ArrowRight: 'demote', ArrowUp: 'chapterup', ArrowDown: 'chapterdown' }[e.key];
          if (!rCmd || !(e.ctrlKey || e.metaKey) || !selHeading) return false;
          if (selHeading.m_bIsMoveable || rCmd === 'promote' || rCmd === 'demote') exec(rCmd, !e.shiftKey);
          return true;
        }} />
    </NavigatorPanel>
  );
}
