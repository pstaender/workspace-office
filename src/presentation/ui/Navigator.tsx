// View > Navigator (Ctrl+Shift+F5): sd's SdNavigatorWin with its tree of pages and objects
// (navigatorpanel.ui), beside the slide. A click goes to a slide or selects an object on its slide
// (an object in a group: the group is entered), a double-click or Enter goes there with the slide
// focused, Delete deletes the object, a right-click renames.
import { useMemo, useRef, useState } from 'react';
import { Fill, type SdObjectEntry } from '@lo/sd/source/ui/dlg/sdtreelb.ts';
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { loadNavigatorSetting, NavButton, NavigatorPanel, navSvg, NavTree, storeNavigatorSetting, useContentTick, type NavRow } from '@shell/ui/Navigator.tsx';
import { t, uiLanguage } from '@shell/i18n.ts';
import type { Controller } from '../controller.ts';
import { objectAt, objectPath } from '../objectpath.ts';

const LS_ALL_SHAPES = 'presentation:navigator-all-shapes';
const LS_FRONT_TO_BACK = 'presentation:navigator-front-to-back';

/** A page's row, or with aPath an object's (its place on the page and in the groups around it). */
interface Row extends NavRow { nPage: number; aPath: number[] }

const key = (nPage: number, aPath: readonly number[]): string => [nPage, ...aPath].join('.');

const ICONS = {
  first: navSvg(<path d="M5 5h10M5 14.5 10 9.5l5 5" />),
  previous: navSvg(<path d="M5 12.5 10 7.5l5 5" />),
  next: navSvg(<path d="M5 7.5 10 12.5l5-5" />),
  last: navSvg(<path d="M5 15h10M5 5.5l5 5 5-5" />),
};

/** SID_NAVIGATOR_OBJECT (SdrView's marks after GotoBookmark): the object's slide is shown and the object marked; false when it is gone. */
export function gotoObject(c: Controller, nPage: number, aPath: readonly number[]): boolean {
  if (!c.showsPage()) c.setMainView('normal', undefined, false);
  c.setCurrentSlide(nPage);
  c.drawTool = null;
  c.view.UnmarkAll();
  c.view.LeaveAllGroup();
  const pPage = c.slide();
  for (let i = 1; i <= aPath.length; i++) {
    const pObj: SdrObject | null = objectAt(pPage, { nObj: aPath[0]!, aPath: aPath.slice(1, i) });
    if (!pObj) return false;
    c.view.MarkObj(pObj);
    // an object in a group can only be marked in it
    if (i < aPath.length && !c.view.EnterMarkedGroup()) return false;
  }
  // the keys and the clipboard are about the object, not its slide
  c.setSlidesFocused(false);
  c.notify();
  return true;
}

export function Navigator({ c }: { c: Controller }) {
  const bMaster = c.isMasterView();
  const ePageKind = c.pageKind();
  const doc = c.doc;
  const [bAllShapes, setAllShapes] = useState(() => loadNavigatorSetting(LS_ALL_SHAPES, true));
  const [bFrontToBack, setFrontToBack] = useState(() => loadNavigatorSetting(LS_FRONT_TO_BACK, false));
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const focused = useRef(false);

  const { tick, refresh } = useContentTick(c);
  const lang = uiLanguage();
  // tdf#139944 disable navigator in master mode
  const pages = useMemo(() => (bMaster ? [] : Fill(doc, ePageKind, bAllShapes, bFrontToBack)), [doc, bMaster, ePageKind, bAllShapes, bFrontToBack, tick, lang]);

  const rows: Row[] = [];
  const add = (r: { aName: string; aChildren: SdObjectEntry[] }, nPage: number, aPath: number[], bExcluded: boolean): void => {
    const k = key(nPage, aPath), hasChildren = r.aChildren.length > 0, expanded = hasChildren && !collapsed.has(k);
    rows.push({ key: k, nPage, aPath, isType: false, level: aPath.length, label: r.aName, hasChildren, expanded, invisible: false, dimmed: bExcluded });
    if (expanded) for (const e of r.aChildren) add(e, nPage, [...aPath, e.nOrdNum], bExcluded);
  };
  for (const p of pages) add(p, p.nPage, [], p.bExcluded);

  // lcl_select_marked_objects: the marked object, else the current slide, unless the tree is in use;
  // the nearest shown row around it, when it is not listed or in a collapsed one.
  const tracked = (() => {
    if (bMaster) return null;
    const pMarked = c.showsPage() ? c.view.GetMarkedObj() : null;
    const p = pMarked && objectPath(c.slide(), pMarked);
    const aPath = p ? [p.nObj, ...(p.aPath ?? [])] : [];
    while (aPath.length && !rows.some((r) => r.key === key(c.curPage, aPath))) aPath.pop();
    return key(c.curPage, aPath);
  })();
  const current = focused.current && rows.some((r) => r.key === sel) ? sel : tracked;

  const toggle = (r: Row, open: boolean) => {
    const next = new Set(collapsed);
    if (open) next.delete(r.key); else next.add(r.key);
    setCollapsed(next);
  };
  const goto = (r: Row): boolean => {
    if (r.aPath.length) return gotoObject(c, r.nPage, r.aPath);
    c.view.UnmarkAll();
    c.view.LeaveAllGroup();
    c.setCurrentSlide(r.nPage);
    return true;
  };
  const select = (r: Row) => { setSel(r.key); goto(r); };
  const go = (r: Row) => { if (goto(r)) c.focusEditor(); };
  const jump = (n: number) => { focused.current = false; c.view.UnmarkAll(); c.view.LeaveAllGroup(); c.setCurrentSlide(n); };
  const nLast = c.slideCount() - 1;

  return (
    <NavigatorPanel c={c}>
      <div className="nav-row">
        <NavButton label={t('navigator.firstSlide')} disabled={bMaster || c.curPage === 0} onClick={() => jump(0)}>{ICONS.first}</NavButton>
        <NavButton label={t('navigator.previousSlide')} disabled={bMaster || c.curPage === 0} onClick={() => jump(c.curPage - 1)}>{ICONS.previous}</NavButton>
        <NavButton label={t('navigator.nextSlide')} disabled={bMaster || c.curPage >= nLast} onClick={() => jump(c.curPage + 1)}>{ICONS.next}</NavButton>
        <NavButton label={t('navigator.lastSlide')} disabled={bMaster || c.curPage >= nLast} onClick={() => jump(nLast)}>{ICONS.last}</NavButton>
      </div>
      <div className="nav-row">
        <select aria-label={t('navigator.showShapes')} title={t('navigator.showShapes')} disabled={bMaster} value={bAllShapes ? 'all' : 'named'}
          onChange={(e) => { const b = e.currentTarget.value === 'all'; setAllShapes(b); storeNavigatorSetting(LS_ALL_SHAPES, b); }}>
          <option value="named">{t('navigator.namedShapes')}</option>
          <option value="all">{t('navigator.allShapes')}</option>
        </select>
        <select aria-label={t('navigator.order')} title={t('navigator.order')} disabled={bMaster} value={bFrontToBack ? 'front' : 'back'}
          onChange={(e) => { const b = e.currentTarget.value === 'front'; setFrontToBack(b); storeNavigatorSetting(LS_FRONT_TO_BACK, b); }}>
          <option value="front">{t('navigator.frontToBack')}</option>
          <option value="back">{t('navigator.backToFront')}</option>
        </select>
      </div>
      <NavTree rows={rows} current={current} focused={focused} onFocus={() => setSel(current)}
        select={select} go={go} toggle={toggle}
        onKey={(e) => {
          // KeyInputHdl: Delete is about the selected object, never the whole slide (tdf#167573).
          if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
          const r = rows.find((x) => x.key === current);
          if (r?.aPath.length && c.showsPage() && c.view.AreObjectsMarked()) { c.view.DeleteMarked(); setSel(key(r.nPage, [])); refresh(); c.notify(); }
          return true;
        }}
        contextMenu={(r, x, y) => setMenu({ name: r.aPath.length ? 'navigatorobject' : 'navigatorslide', x, y })} />
      {menu && <ContextMenu key={`${menu.x},${menu.y}`} c={c} name={menu.name} x={menu.x} y={menu.y} close={() => { setMenu(null); c.focusEditor(); }} />}
    </NavigatorPanel>
  );
}
