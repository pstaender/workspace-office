// View > Navigator (F5): sc's ScNavigatorDlg with its content tree (navigatorpanel.ui), beside the
// sheet. Column and Row go to a cell; Data Range selects the data around the cursor, Start and End
// go to its corners. The tree lists the sheets, range names, database ranges, images, OLE objects,
// comments and drawing objects: a click goes to an entry, a double-click or Enter goes there with
// the sheet focused, and opens a comment for editing; a right-click on a comment edits or deletes it.
import { useMemo, useRef, useState } from 'react';
import { ScColToAlpha } from '@lo/sc/inc/address.ts';
import { GetContent, GotoContent, pTypeList, ScContentId, type ScContentEntry } from '@lo/sc/source/ui/navipi/content.ts';
import { EndOfDataArea, ParseColumnInput, SetCurrentCell, StartOfDataArea } from '@lo/sc/source/ui/navipi/navipi.ts';
import { ContextMenu } from '@shell/ui/Bars.tsx';
import { NavButton, NavigatorPanel, NavRootButton, NavTree, loadNavigatorSetting, navSvg, storeNavigatorSetting, useContentTick, type NavRow } from '@shell/ui/Navigator.tsx';
import { t } from '@shell/i18n.ts';
import type { Controller } from '../controller.ts';

const LS_EXPANDED = 'calc:navigator-expanded';
/** SCSTR_CONTENT_* */
const TYPE_NAMES: Partial<Record<ScContentId, string>> = {
  [ScContentId.TABLE]: 'navigator.sheets', [ScContentId.RANGENAME]: 'navigator.rangeNames', [ScContentId.DBAREA]: 'navigator.dbAreas',
  [ScContentId.GRAPHIC]: 'navigator.type.3', [ScContentId.OLEOBJECT]: 'navigator.type.4', [ScContentId.NOTE]: 'navigator.type.10', [ScContentId.DRAWING]: 'navigator.type.11',
};

interface Row extends NavRow { type: ScContentId; entry?: ScContentEntry }

const ICONS = {
  datarange: navSvg(<><path d="M4 4h12v12H4z" strokeDasharray="2.6 2" /><path d="M8 8h4v4H8z" fill="currentColor" stroke="none" /></>),
  start: navSvg(<><path d="M4 4h12v12H4z" opacity="0.45" /><path d="M11 11 4.5 4.5M4.5 9V4.5H9" /></>),
  end: navSvg(<><path d="M4 4h12v12H4z" opacity="0.45" /><path d="m9 9 6.5 6.5M15.5 11v4.5H11" /></>),
};

export function Navigator({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const v = c.view.GetViewData();
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(loadNavigatorSetting<number[]>(LS_EXPANDED, [ScContentId.TABLE])));
  const [bIsRoot, setRoot] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const focused = useRef(false);

  // The content is gathered again a moment after the document changed, at once for another document.
  const { tick } = useContentTick(c);
  const types = useMemo(() => pTypeList.map((nType) => ({ nType, aEntries: GetContent(rDoc, nType) })), [rDoc, tick]);

  // UpdateSelection: the marked drawing object is selected in the tree, unless the tree is in use.
  const pMarked = c.view.GetScDrawView().GetMarkedObj();
  const markedKey = (() => {
    if (pMarked) for (const { nType, aEntries } of types) { const i = aEntries.findIndex((e) => e.pObject === pMarked); if (i >= 0) return `${nType}:${i}`; }
    return null;
  })();
  const current = focused.current || !markedKey ? sel : markedKey;
  // SetRootType: the type of the selected entry.
  const nRootType = current ? Number(current.replace('t', '').split(':')[0]) : ScContentId.TABLE;

  const rows: Row[] = [];
  for (const { nType, aEntries } of types) {
    if (bIsRoot && nType !== nRootType) continue;
    const label = t(TYPE_NAMES[nType]!);
    const bOpen = aEntries.length > 0 && (bIsRoot || expanded.has(nType));
    // QueryTooltipHdl: the number of entries
    rows.push({ key: `t${nType}`, type: nType, isType: true, level: 0, label, title: `${aEntries.length} ${label}`, hasChildren: aEntries.length > 0, expanded: bOpen, invisible: !aEntries.length });
    if (bOpen) aEntries.forEach((entry, i) => rows.push({ key: `${nType}:${i}`, type: nType, entry, isType: false, level: 1, label: entry.aText || ' ', hasChildren: false, expanded: false, invisible: entry.bHidden }));
  }

  const toggle = (r: Row, open: boolean) => {
    if (bIsRoot) return;
    const next = new Set(expanded);
    if (open) next.add(r.type); else next.delete(r.type);
    setExpanded(next);
    storeNavigatorSetting(LS_EXPANDED, [...next]);
  };
  const goto = (r: Row): boolean => {
    if (!r.entry || r.invisible) return false;
    if (c.edit) c.commitEdit('none');
    if (c.noteEdit) c.StopNoteEdit();
    const ok = GotoContent(c.view, r.entry);
    c.notify();
    return ok;
  };
  const select = (r: Row) => { setSel(r.key); goto(r); };
  const go = (r: Row) => {
    if (!goto(r)) return;
    c.focusEditor();
    if (r.type === ScContentId.NOTE && !rDoc.IsTabProtected(r.entry!.nTab)) c.EditNote();
  };

  /** The controls above the tree: the sheet has the focus after them (ReleaseFocus). */
  const run = (fn: () => void) => {
    if (c.edit) c.commitEdit('none');
    c.view.GetScDrawView().UnmarkAll();
    fn();
    c.notify();
    c.focusEditor();
  };
  const colRef = useRef<HTMLInputElement>(null);
  const rowRef = useRef<HTMLInputElement>(null);
  const gotoCell = () => {
    const nCol = ParseColumnInput(rDoc, colRef.current!.value.trim());
    const nRow = Math.min(parseInt(rowRef.current!.value, 10) || 0, rDoc.MaxRow() + 1);
    if (nCol > 0 && nRow > 0) run(() => SetCurrentCell(c.view, nCol - 1, nRow - 1));
  };
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); gotoCell(); } };
  const nCurX = v.GetCurX(), nCurY = v.GetCurY();

  return (
    <NavigatorPanel c={c}>
      <div className="nav-row">
        <input ref={colRef} key={`c${nCurX},${nCurY}`} type="text" className="nav-page nav-column" defaultValue={ScColToAlpha(nCurX)} aria-label={t('navigator.column')} title={t('navigator.column')} spellCheck={false} autoComplete="off" onFocus={(e) => e.currentTarget.select()} onKeyDown={onEnter} />
        <input ref={rowRef} key={`r${nCurX},${nCurY}`} type="number" className="nav-page nav-cell" min={1} max={rDoc.MaxRow() + 1} defaultValue={nCurY + 1} aria-label={t('navigator.row')} title={t('navigator.row')} onFocus={(e) => e.currentTarget.select()} onKeyDown={onEnter} />
        <span className="nav-sep" />
        <NavButton label={t('navigator.dataRange')} onClick={() => run(() => c.view.MarkDataArea())}>{ICONS.datarange}</NavButton>
        <NavButton label={t('navigator.start')} onClick={() => run(() => StartOfDataArea(c.view))}>{ICONS.start}</NavButton>
        <NavButton label={t('navigator.end')} onClick={() => run(() => EndOfDataArea(c.view))}>{ICONS.end}</NavButton>
        <span className="nav-sep" />
        <NavRootButton pressed={bIsRoot} toggle={() => setRoot(!bIsRoot)} />
      </div>
      <NavTree rows={rows} current={current} focused={focused} onFocus={() => { if (current !== sel) setSel(current); }}
        select={select} go={go} toggle={toggle}
        onKey={(e) => {
          // KeyInputHdl: Ctrl+Enter switches Content Navigation View (as in Writer).
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return false;
          setRoot(!bIsRoot);
          return true;
        }}
        contextMenu={(r, x, y) => { if (r.type === ScContentId.NOTE && r.entry && !r.invisible) setMenu({ x, y }); }} />
      {menu && <ContextMenu key={`${menu.x},${menu.y}`} c={c} name="navigator" x={menu.x} y={menu.y} close={() => { setMenu(null); c.focusEditor(); }} />}
    </NavigatorPanel>
  );
}
