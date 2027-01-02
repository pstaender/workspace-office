// The AutoFilter popup (ScCheckListMenuControl, sc/uiconfig/scalc/ui/filterdropdown.ui): sorting,
// the conditions (empty, not empty, top and bottom 10, standard filter), clearing the column's
// filter, sorting and filtering by a cell or text colour, and the check list of the column's
// entries (dates as a tree of years and months) with a search field and "All". The data
// and what the choices do are ScGridWindow's (src/lo/sc/source/ui/view/gridwin.ts). The pivot
// table's field popup (PivotFieldPopup) is the same control with the sort entries (also by the
// sort lists: Custom Sort) and the field's members.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Controller } from '../controller.ts';
import { t, uiLanguage } from '@shell/i18n.ts';
import { DEFAULT_COLORS, GRAY_PALETTE } from '@shell/colors.ts';
import { AutoFilterMode, FilterByColor, SortByColor, UpdateAutoFilterFromMenu, UpdateDPFromFieldPopupMenu, type ScCheckListMember } from '@lo/sc/source/ui/view/gridwin.ts';
import { GetUserList } from '@lo/sc/source/core/tool/userlist.ts';
import './data.css';

type ColorMode = typeof AutoFilterMode.TextColor | typeof AutoFilterMode.BackgroundColor;

const COLOR_NAMES = new Map([...GRAY_PALETTE, ...DEFAULT_COLORS].map(([name, color]) => [color, name]));
/** A colour's name in the default colours, else its value; '' is no fill or the automatic colour. */
export function filterColorName(color: string, bText: boolean): string {
  if (!color) return t(bText ? 'calc.automatic' : 'calc.noFill');
  const name = COLOR_NAMES.get(color);
  return name ? t(`color.name.${name}`) : color.toUpperCase();
}

/** The cells' colours and, below a line, the texts' (AutoFilterColorPopupStartAction). */
function ColorItems({ background, text, active, onPick, testid }: {
  background: string[]; text: string[]; active?: { eMode: AutoFilterMode; aColor: string } | null; onPick: (eMode: ColorMode, color: string) => void; testid: string;
}) {
  const list = (eMode: ColorMode, colors: string[]) => {
    const bText = eMode === AutoFilterMode.TextColor;
    return (
      <ul className="af-menu" role="group" aria-label={t(bText ? 'calc.fontColor' : 'calc.filterBackgroundColor')}>
        <li className="af-heading" aria-hidden="true">{t(bText ? 'calc.fontColor' : 'calc.filterBackgroundColor')}</li>
        {colors.map((color) => {
          const on = active?.eMode === eMode && active.aColor === color;
          return (
            <li key={color}>
              <button type="button" className="af-color" role="menuitemradio" aria-checked={on} data-testid={`${testid}-${bText ? 'text' : 'cell'}-${color.slice(1) || 'auto'}`} onClick={() => onPick(eMode, color)}>
                <span className={`af-swatch${color ? '' : ' none'}`} style={color ? { background: color } : undefined} />{filterColorName(color, bText)}
              </button>
            </li>
          );
        })}
      </ul>
    );
  };
  return <div className="af-submenu af-colors" role="menu">{list(AutoFilterMode.BackgroundColor, background)}<hr />{list(AutoFilterMode.TextColor, text)}</div>;
}

interface ShownMember { m: ScCheckListMember; i: number }

/** The check list with its dates as a tree of years, months and days (ScCheckListMenuControl::
    addDateMember); the years are closed at first, and everything is open while searching. */
function CheckList({ shown, label, searching, toggle, setChecked }: {
  shown: ShownMember[]; label: (m: ScCheckListMember) => string; searching: boolean; toggle: (i: number) => void; setChecked: (ids: number[], on: boolean) => void;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const years = new Map<string, Map<string, ShownMember[]>>();
  const rows: ({ kind: 'member'; s: ShownMember } | { kind: 'year'; year: string })[] = [];
  for (const s of shown) {
    const d = s.m.mbDate ? /^(-?\d+)-(\d\d)-(\d\d)$/.exec(s.m.maName) : null;
    if (!d) { rows.push({ kind: 'member', s }); continue; }
    let months = years.get(d[1]!);
    if (!months) { years.set(d[1]!, months = new Map()); rows.push({ kind: 'year', year: d[1]! }); }
    const days = months.get(d[2]!);
    if (days) days.push(s); else months.set(d[2]!, [s]);
  }
  const leaf = ({ m, i }: ShownMember, text: string, level = 0) => (
    <label key={i} className={m.mbHiddenByOtherFilter ? 'hidden' : undefined} style={level ? { paddingInlineStart: level * 18 + 20 } : undefined}>
      <input type="checkbox" checked={m.mbVisible} onChange={() => toggle(i)} /> {text}
    </label>
  );
  const branch = (key: string, text: string, members: ShownMember[], level: number, children: () => React.ReactNode) => {
    const isOpen = searching || open.has(key);
    const n = members.filter(({ m }) => m.mbVisible).length;
    return (
      <div key={key} role="group" aria-label={text}>
        <div className="af-branch" style={{ paddingInlineStart: level * 18 }}>
          <button type="button" aria-expanded={isOpen} aria-label={text} onClick={() => setOpen((o) => { const s = new Set(o); if (!s.delete(key)) s.add(key); return s; })}>{isOpen ? '▾' : '▸'}</button>
          <label className={members.every(({ m }) => m.mbHiddenByOtherFilter) ? 'hidden' : undefined}>
            <input type="checkbox" checked={n === members.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < members.length; }} onChange={() => setChecked(members.map(({ i }) => i), n < members.length)} /> {text}
          </label>
        </div>
        {isOpen && children()}
      </div>
    );
  };
  return (
    <>
      {rows.map((r) => {
        if (r.kind === 'member') return leaf(r.s, label(r.s.m));
        const months = years.get(r.year)!;
        return branch(r.year, r.year, [...months.values()].flat(), 0, () => [...months].map(([month, days]) =>
          branch(`${r.year}-${month}`, monthName(month), days, 1, () => days.map((s) => leaf(s, s.m.maName.slice(-2), 2)))));
      })}
    </>
  );
}
const monthName = (month: string) => new Intl.DateTimeFormat(uiLanguage(), { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2000, Number(month) - 1, 1));

export function AutoFilterPopup({ c }: { c: Controller }) {
  const af = c.autoFilter!;
  const [members, setMembers] = useState<ScCheckListMember[]>(() => af.data.maMembers.map((m) => ({ ...m })));
  const [search, setSearch] = useState('');
  const [sub, setSub] = useState<'condition' | 'sort' | 'filter' | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const close = () => { c.autoFilter = null; c.notify(); c.focusEditor(); };
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    ref.current?.querySelector<HTMLElement>('.af-search')?.focus();
    return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true); };
  }, []);

  const label = (m: ScCheckListMember) => (m.maName === '' ? t('calc.emptyEntry') : m.maName);
  const shown = useMemo(() => {
    const s = search.toLowerCase();
    return members.map((m, i) => ({ m, i })).filter(({ m }) => !s || label(m).toLowerCase().includes(s) || (m.mbDate && monthName(m.maName.slice(-5, -3)).toLowerCase().includes(s)));
  }, [members, search]);
  const allChecked = shown.length > 0 && shown.every(({ m }) => m.mbVisible);
  const anyChecked = members.some((m) => m.mbVisible);

  const run = (eMode: AutoFilterMode) => {
    const r = UpdateAutoFilterFromMenu(c.view, af.data, eMode, members);
    c.autoFilter = null;
    if (r === 'custom') c.setDialog('standardfilter');
    c.notify();
    if (r !== 'custom') c.focusEditor();
  };
  const ok = () => {
    // with a search, only the shown entries stay checked (ScCheckListMenuControl's search)
    if (search) setMembers((ms) => ms);
    run(AutoFilterMode.Normal);
  };
  const toggle = (i: number) => setMembers((ms) => ms.map((m, j) => (j === i ? { ...m, mbVisible: !m.mbVisible } : m)));
  const toggleAll = () => {
    const ids = new Set(shown.map(({ i }) => i));
    setMembers((ms) => ms.map((m, j) => (ids.has(j) ? { ...m, mbVisible: !allChecked } : m)));
  };
  const setChecked = (ids: number[], on: boolean) => { const set = new Set(ids); setMembers((ms) => ms.map((m, j) => (set.has(j) ? { ...m, mbVisible: on } : m))); };
  const subMenu = (id: NonNullable<typeof sub>, text: string, content: () => React.ReactNode) => (
    <li className="af-sub" onMouseEnter={() => setSub(id)} onMouseLeave={() => setSub(null)}>
      <button type="button" aria-haspopup="menu" aria-expanded={sub === id} data-testid={`af-sub-${id}`} onClick={() => setSub((b) => (b === id ? null : id))}>{text} ▸</button>
      {sub === id && content()}
    </li>
  );
  const colors = (id: 'sort' | 'filter', text: string, apply: typeof FilterByColor) => subMenu(id, text, () => (
    <ColorItems background={af.data.maBackgroundColors} text={af.data.maTextColors} active={id === 'filter' ? af.data.mpActiveColor : null} testid={`af-${id}`}
      onPick={(eMode, color) => { apply(c.view, af.data, eMode, color); close(); }} />
  ));
  const item = (text: string, eMode: AutoFilterMode, testid?: string) => (
    <li><button type="button" data-testid={testid} onClick={() => run(eMode)}>{text}</button></li>
  );

  return (
    <div ref={ref} className="autofilter" role="dialog" aria-label={t('calc.autoFilter')} data-testid="autofilter-popup" style={{ left: af.x, top: af.y, minWidth: Math.max(220, af.w) }}>
      <ul className="af-menu" role="menu">
        {item(t('calc.sortAscending'), AutoFilterMode.SortAscending, 'af-sort-asc')}
        {item(t('calc.sortDescending'), AutoFilterMode.SortDescending, 'af-sort-desc')}
        {colors('sort', t('calc.sortByColor'), SortByColor)}
        <hr />
        {colors('filter', t('calc.filterByColor'), FilterByColor)}
        {subMenu('condition', t('calc.filterByCondition'), () => (
          <ul className="af-menu af-submenu" role="menu">
            {item(t('calc.filterEmpty'), AutoFilterMode.Empty, 'af-empty')}
            {item(t('calc.filterNotEmpty'), AutoFilterMode.NonEmpty, 'af-notempty')}
            {item(t('calc.top10'), AutoFilterMode.Top10, 'af-top10')}
            {item(t('calc.bottom10'), AutoFilterMode.Bottom10, 'af-bottom10')}
            <hr />
            {item(t('calc.standardFilterEllipsis'), AutoFilterMode.Custom, 'af-standard')}
          </ul>
        ))}
        {af.data.mbHasFilter && item(t('calc.clearFilter'), AutoFilterMode.Clear, 'af-clear')}
      </ul>
      <input className="af-search" type="search" placeholder={t('calc.search')} aria-label={t('calc.search')} value={search} onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && anyChecked) { e.preventDefault(); ok(); } }} />
      <div className="af-list" role="group" aria-label={t('calc.autoFilterValues')}>
        <label><input type="checkbox" checked={allChecked} onChange={toggleAll} data-testid="af-all" /> {t('calc.all')}</label>
        <CheckList shown={shown} label={label} searching={search !== ''} toggle={toggle} setChecked={setChecked} />
      </div>
      <div className="af-actions">
        <button type="button" className="primary" disabled={!anyChecked} onClick={ok} data-testid="af-ok">{t('common.ok')}</button>
        <button type="button" onClick={close}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}

/** The field popup of a pivot table's field button (DPLaunchFieldPopupMenu): sorting the members
    (not for a filter field) and which members are shown. */
export function PivotFieldPopup({ c }: { c: Controller }) {
  const pp = c.pivotPopup!;
  const [members, setMembers] = useState<ScCheckListMember[]>(() => pp.data.maMembers.map((m) => ({ ...m })));
  const [search, setSearch] = useState('');
  const [sub, setSub] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const close = () => { c.pivotPopup = null; c.notify(); c.focusEditor(); };
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    ref.current?.querySelector<HTMLElement>('.af-search')?.focus();
    return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true); };
  }, []);

  const label = (m: ScCheckListMember) => (m.maName === '' ? t('calc.emptyEntry') : m.maName);
  const shown = useMemo(() => {
    const s = search.toLowerCase();
    return members.map((m, i) => ({ m, i })).filter(({ m }) => !s || label(m).toLowerCase().includes(s));
  }, [members, search]);
  const allChecked = shown.length > 0 && shown.every(({ m }) => m.mbVisible);
  // mbAllowEmptySet = false (DPConfigFieldPopup)
  const anyChecked = members.some((m) => m.mbVisible);
  const toggle = (i: number) => setMembers((ms) => ms.map((m, j) => (j === i ? { ...m, mbVisible: !m.mbVisible } : m)));
  const toggleAll = () => {
    const ids = new Set(shown.map(({ i }) => i));
    setMembers((ms) => ms.map((m, j) => (ids.has(j) ? { ...m, mbVisible: !allChecked } : m)));
  };
  const done = () => { c.pivotPopup = null; c.view.CursorPosChanged(); c.notify(); c.focusEditor(); };
  // PopupSortAction
  const sort = (bAscending: boolean, nUserListId?: number) => { c.view.DataPilotSort(pp.data.mpDPObj, pp.data.mnDim, bAscending, nUserListId); done(); };
  const ok = () => { UpdateDPFromFieldPopupMenu(c.view.GetViewData(), pp.data, members); done(); };
  const rUserList = GetUserList();
  const userLists = Array.from({ length: rUserList.size() }, (_, i) => rUserList.at(i).GetString());

  return (
    <div ref={ref} className="autofilter" role="dialog" aria-label={pp.data.maLabels.getDisplayName()} data-testid="pivot-field-popup" style={{ left: pp.x, top: pp.y, minWidth: Math.max(220, pp.w) }}>
      {pp.data.bDimOrientNotPage && (
        <ul className="af-menu" role="menu">
          <li><button type="button" data-testid="dp-sort-asc" onClick={() => sort(true)}>{t('calc.sortAscending')}</button></li>
          <li><button type="button" data-testid="dp-sort-desc" onClick={() => sort(false)}>{t('calc.sortDescending')}</button></li>
          <li className="af-sub" onMouseEnter={() => setSub(true)} onMouseLeave={() => setSub(false)}>
            <button type="button" aria-haspopup="menu" aria-expanded={sub} disabled={!userLists.length} onClick={() => setSub((b) => !b)}>{t('calc.pivotCustomSort')} ▸</button>
            {sub && (
              <ul className="af-menu af-submenu" role="menu">
                {userLists.map((s, i) => <li key={i}><button type="button" onClick={() => sort(true, i)}>{s}</button></li>)}
              </ul>
            )}
          </li>
        </ul>
      )}
      <input className="af-search" type="search" placeholder={t('calc.search')} aria-label={t('calc.search')} value={search} onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && anyChecked) { e.preventDefault(); ok(); } }} />
      <div className="af-list" role="group" aria-label={t('calc.autoFilterValues')}>
        <label><input type="checkbox" checked={allChecked} onChange={toggleAll} /> {t('calc.all')}</label>
        {shown.map(({ m, i }) => (
          <label key={i}><input type="checkbox" checked={m.mbVisible} onChange={() => toggle(i)} /> {label(m)}</label>
        ))}
      </div>
      <div className="af-actions">
        <button type="button" className="primary" disabled={!anyChecked} onClick={ok} data-testid="dp-ok">{t('common.ok')}</button>
        <button type="button" onClick={close}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}
