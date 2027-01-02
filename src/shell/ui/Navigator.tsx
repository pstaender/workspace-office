// View > Navigator (F5), the parts every app shares: the panel beside the document (sfx2's
// SfxNavigator) with its heading and close button, and the content tree (weld::TreeView): rows of
// content types and their entries, opened and closed with the arrow in front of them, moved through
// with the keyboard. What the tree lists, and what going to an entry does, is the app's.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import type { AppController } from '../appcontroller.ts';
import { readSetting } from '../settings.ts';
import { t } from '../i18n.ts';

/** TimerUpdate: the content is gathered again this long after the last change. */
const UPDATE_MS = 400;

/** A setting of the Navigator kept for later sessions, as JSON. */
export const loadNavigatorSetting = <T,>(key: string, fallback: T): T => { try { const v = readSetting(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; } };
export const storeNavigatorSetting = (key: string, v: unknown): void => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage may be unavailable */ } };

export const navSvg = (d: ReactNode) => <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const CLOSE = navSvg(<path d="M6 6l8 8M14 6l-8 8" />);
const ROOT = navSvg(<><path d="M4 5h12M4 10h12M4 15h12" /><path d="M2 5h.01M2 10h.01M2 15h.01" strokeWidth="2.4" /></>);

/** A button of the Navigator's toolbars. */
export function NavButton({ label, pressed, disabled, onClick, children }: { label: string; pressed?: boolean; disabled?: boolean; onClick: (e: MouseEvent) => void; children: ReactNode }) {
  return <button type="button" className="nav-icon" aria-pressed={pressed} disabled={disabled} title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>{children}</button>;
}

/** Content Navigation View (ToggleRoot): only the selected entry's content type. */
export function NavRootButton({ pressed, toggle }: { pressed: boolean; toggle: () => void }) {
  return <NavButton label={t('navigator.root')} pressed={pressed} onClick={toggle}>{ROOT}</NavButton>;
}

export function NavigatorPanel({ c, children }: { c: Pick<AppController, 'toggleNavigator'>; children: ReactNode }) {
  return (
    <aside className="navigator" aria-label={t('navigator.title')}>
      <header>
        <h2>{t('navigator.title')}</h2>
        <NavButton label={t('navigator.close')} onClick={() => c.toggleNavigator(false)}>{CLOSE}</NavButton>
      </header>
      {children}
    </aside>
  );
}

/**
 * Counts up a moment after the document changed, when the content is to be gathered again;
 * `refresh` counts up at once.
 */
export function useContentTick(c: Pick<AppController, 'editCount'>): { tick: number; refresh: () => void } {
  const [tick, setTick] = useState(0);
  const edits = c.editCount;
  const shown = useRef(edits);
  useEffect(() => {
    if (shown.current === edits) return;
    const id = setTimeout(() => { shown.current = edits; setTick((n) => n + 1); }, UPDATE_MS);
    return () => clearTimeout(id);
  }, [edits]);
  const refresh = useCallback(() => { shown.current = c.editCount; setTick((n) => n + 1); }, [c]);
  return { tick, refresh };
}

/** A row of the tree: a content type, or one of its entries. */
export interface NavRow {
  key: string;
  /** A content type's row, not an entry's. */
  isType: boolean;
  level: number;
  label: string;
  /** Shown while the pointer rests on the row; the label if left out. */
  title?: string;
  hasChildren: boolean;
  expanded: boolean;
  /** Greyed: an empty type, or an entry that cannot be gone to. */
  invisible: boolean;
  /** Greyed, but gone to as any other (a hidden slide). */
  dimmed?: boolean;
}

interface NavTreeProps<R extends NavRow> {
  rows: R[];
  /** The selected row's key. */
  current: string | null;
  /** Whether the tree has the focus, which the app may read to leave its selection alone. */
  focused: RefObject<boolean>;
  onFocus?: () => void;
  /** A row chosen with a click or the arrow keys. */
  select: (r: R) => void;
  /** A double-click or Enter: to the entry, the document focused. */
  go: (r: R) => void;
  toggle: (r: R, open: boolean) => void;
  /** The app's own keys, asked first; true when it used the key. */
  onKey?: (e: KeyboardEvent<HTMLUListElement>) => boolean;
  /** The context menu of a row, which is selected by then. */
  contextMenu?: (r: R, x: number, y: number) => void;
}

export function NavTree<R extends NavRow>({ rows, current, focused, onFocus, select, go, toggle, onKey, contextMenu }: NavTreeProps<R>) {
  const treeRef = useRef<HTMLUListElement>(null);
  const activate = (r: R) => { if (r.isType || r.invisible) { if (r.hasChildren) toggle(r, !r.expanded); } else go(r); };

  useEffect(() => {
    if (!current) return;
    treeRef.current?.querySelector(`[data-key="${CSS.escape(current)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (onKey?.(e)) { e.preventDefault(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const i = rows.findIndex((r) => r.key === current);
    const r = rows[i];
    const move = (j: number) => { const to = rows[Math.max(0, Math.min(rows.length - 1, j))]; if (to) select(to); };
    switch (e.key) {
      case 'ArrowDown': move(i + 1); break;
      case 'ArrowUp': move(i < 0 ? 0 : i - 1); break;
      case 'Home': move(0); break;
      case 'End': move(rows.length - 1); break;
      case 'ArrowRight': if (r?.hasChildren && !r.expanded) toggle(r, true); else move(i + 1); break;
      case 'ArrowLeft': {
        if (r?.hasChildren && r.expanded) { toggle(r, false); break; }
        // To the parent.
        for (let j = i - 1; j >= 0; j--) if (rows[j]!.level < (r?.level ?? 0)) { select(rows[j]!); break; }
        break;
      }
      case 'Enter': case ' ': if (r) activate(r); break;
      default: return;
    }
    e.preventDefault();
  };
  const press = (r: R) => { treeRef.current?.focus(); focused.current = true; select(r); };

  return (
    <ul ref={treeRef} className="nav-tree" role="tree" aria-label={t('navigator.content')} tabIndex={0}
      aria-activedescendant={rows.some((r) => r.key === current) ? `nav-${current}` : undefined}
      onFocus={() => { focused.current = true; onFocus?.(); }}
      onBlur={() => { focused.current = false; }}
      onKeyDown={onKeyDown}>
      {rows.map((r) => (
        <li key={r.key} id={`nav-${r.key}`} data-key={r.key} role="treeitem" aria-level={r.level + 1} aria-selected={r.key === current}
          aria-expanded={r.hasChildren ? r.expanded : undefined} aria-disabled={r.invisible || undefined}
          className={`${r.isType ? 'nav-type' : 'nav-entry'}${r.invisible || r.dimmed ? ' invisible' : ''}`} style={{ paddingInlineStart: `${4 + r.level * 14}px` }}
          title={r.title ?? r.label}
          onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) press(r); }}
          onDoubleClick={() => activate(r)}
          onContextMenu={contextMenu && ((e) => { e.preventDefault(); press(r); contextMenu(r, e.clientX, e.clientY); })}>
          <span className="nav-twisty" aria-hidden="true" onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); if (r.hasChildren) toggle(r, !r.expanded); }} onDoubleClick={(e) => e.stopPropagation()}>
            {r.hasChildren ? (r.expanded ? '▾' : '▸') : ''}
          </span>
          <span className="nav-label">{r.label}</span>
        </li>
      ))}
    </ul>
  );
}
