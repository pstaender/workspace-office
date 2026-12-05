// The style box of a formatting toolbar or ribbon (svx's SvxStyleBox_Base: Writer's paragraph
// styles, Calc's cell styles): a select whose list previews the style under the pointer or the
// keyboard in the document (the selected text or cells) until one is chosen or the list closes.
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { opensList } from './FontBoxes.tsx';

export interface StyleBoxProps {
  names: string[];
  current: string;
  /** The box's accessible name, and the list's. */
  label: string;
  listLabel: string;
  className: string;
  testId?: string;
  title?: string;
  /** Applies a style (the preview has ended). */
  apply(name: string): void;
  preview(name: string): void;
  endPreview(): void;
  /** Gives the focus back to the document. */
  focusDocument(): void;
}

export function StyleBox(p: StyleBoxProps) {
  const box = useRef<HTMLSelectElement>(null);
  const [open, setOpen] = useState(false);
  const pick = (name: string) => {
    p.endPreview();
    setOpen(false);
    p.apply(name);
    p.focusDocument();
  };
  return (
    <div className={`style-box ${p.className}`}>
      <select ref={box} aria-label={p.label} title={p.title} data-testid={p.testId} value={p.current} aria-expanded={open}
        onChange={(e) => pick(e.target.value)}
        onMouseDown={(e) => { if (e.button === 0) { e.preventDefault(); box.current?.focus(); setOpen(!open); } }}
        onKeyDown={(e) => { if (opensList(e, true)) { e.preventDefault(); setOpen(true); } }}>
        {!p.names.includes(p.current) && <option value={p.current}>{p.current}</option>}
        {p.names.map((n) => <option key={n}>{n}</option>)}
      </select>
      {open && <StyleList p={p} anchor={box.current!} onPick={pick} onClose={() => { p.endPreview(); setOpen(false); box.current?.focus(); }} />}
    </div>
  );
}

/** StyleBox's list, placed as FontNameBox's: under the box, or above it without room below. */
function StyleList({ p, anchor, onPick, onClose }: { p: StyleBoxProps; anchor: HTMLElement; onPick: (name: string) => void; onClose: () => void }) {
  const { names } = p;
  const list = useRef<HTMLUListElement>(null);
  const [cur, setCur] = useState(() => Math.max(0, names.indexOf(p.current)));
  const typed = useRef({ text: '', at: 0 });
  const [pos] = useState(() => {
    const r = anchor.getBoundingClientRect();
    const below = innerHeight - r.bottom - 8, above = r.top - 8;
    return below >= Math.min(300, above) ? { left: r.left, top: r.bottom + 2, maxHeight: Math.min(480, below), minWidth: r.width } : { left: r.left, bottom: innerHeight - r.top + 2, maxHeight: Math.min(480, above), minWidth: r.width };
  });
  useLayoutEffect(() => {
    const ul = list.current!;
    // The box may be at the window's right edge (the end of the ribbon): the list stays in the window.
    const r = ul.getBoundingClientRect();
    if (r.right > innerWidth - 8) ul.style.left = `${Math.max(8, innerWidth - 8 - r.width)}px`;
    ul.focus();
    const away = (e: MouseEvent) => { if (!ul.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', away, true);
    return () => { document.removeEventListener('mousedown', away, true); p.endPreview(); };
  }, []);
  useLayoutEffect(() => { list.current?.querySelector(`[data-index="${cur}"]`)?.scrollIntoView({ block: 'nearest' }); }, [cur]);
  const show = (i: number) => { setCur(i); p.preview(names[i]!); };
  const onKey = (e: ReactKeyboardEvent) => {
    const n = names.length, page = 10;
    const to = (i: number) => { e.preventDefault(); show(Math.max(0, Math.min(n - 1, i))); };
    if (e.key === 'ArrowDown') to(cur + 1);
    else if (e.key === 'ArrowUp') { if (e.altKey) { e.preventDefault(); onPick(names[cur]!); } else to(cur - 1); }
    else if (e.key === 'PageDown') to(cur + page);
    else if (e.key === 'PageUp') to(cur - page);
    else if (e.key === 'Home') to(0);
    else if (e.key === 'End') to(n - 1);
    // The keys are the list's: Enter must not reach the document, Escape must not close a dialog.
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onPick(names[cur]!); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Type-ahead: the letters typed in a row find the next style starting with them.
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 800 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
      const i = names.findIndex((s) => s.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) to(i);
    } else {
      // Any other key (a shortcut such as Save) sees the document without the preview.
      p.endPreview();
    }
  };
  return createPortal(
    <ul ref={list} className="font-list style-list" role="listbox" aria-label={p.listLabel} tabIndex={-1} style={pos}
      aria-activedescendant={`style-entry-${cur}`} onKeyDown={onKey} onMouseLeave={() => p.endPreview()}>
      {names.map((s, i) => (
        <li key={s} id={`style-entry-${i}`} role="option" data-index={i} aria-selected={i === cur}
          onMouseEnter={() => show(i)}
          onClick={() => onPick(s)}>{s}</li>
      ))}
    </ul>,
    document.body,
  );
}
