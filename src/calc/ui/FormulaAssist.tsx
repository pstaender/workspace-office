// The help while a formula is typed, in the cell and in the formula bar alike (ScInputHandler's
// UseFormulaData, ShowFuncList and ShowArgumentsTip): the functions whose names start with the
// word before the caret, the selected one's syntax and description beside them (as LibreOffice
// Online's list shows them), and, inside a function's parentheses, its arguments with the current
// one in bold.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Controller } from '../controller.ts';
import { t } from '@shell/i18n.ts';
import { GetArgumentsTip, GetFunctionAtCaret, UseFormulaData } from '@lo/sc/source/ui/app/inputhdl.ts';
import { ScFunctionMgr } from '@lo/sc/source/core/data/funcdesc.ts';

interface FuncList { names: string[]; sel: number; nStart: number; aStart: string }

export interface FormulaAssist {
  /** After the text or caret changed: the functions the word before the caret may start. */
  update(text: string, caret: number): void;
  close(): void;
  /** The list's keys (arrows, Enter or Tab to insert, Escape); true when the key was the list's. */
  onKeyDown(e: ReactKeyboardEvent<HTMLElement>): boolean;
  /** The list or the argument tip, below the editor. */
  popup(anchor: HTMLElement | null): React.ReactNode;
}

/** The formula help of one editor: `where` is the edit's place it serves (the cell or the bar). */
export function useFormulaAssist(c: Controller, where: 'cell' | 'bar'): FormulaAssist {
  const [list, setList] = useState<FuncList | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const mine = !!c.edit && c.edit.where === where;

  // An edit ended or moved to the other editor: no list here.
  useEffect(() => { if (!mine && list) setList(null); }, [mine, list]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [list?.sel]);

  const accept = (name: string) => {
    const e = c.edit;
    if (!e || !list) return;
    const s = e.text.slice(0, list.nStart) + name + '(' + e.text.slice(e.selStart);
    setList(null);
    c.setEditText(s, list.nStart + name.length + 1);
  };

  return {
    update(text, caret) {
      const f = UseFormulaData(text, caret);
      setList(f ? { names: f.aNames, sel: 0, nStart: f.nStart, aStart: f.aStart } : null);
    },
    close() { setList(null); },
    onKeyDown(e) {
      if (!list || !mine) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = list.names.length;
        setList({ ...list, sel: (list.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
        return true;
      }
      // Shift+Enter is a line break
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); accept(list.names[list.sel]!); return true; }
      if (e.key === 'Escape') { e.preventDefault(); setList(null); return true; }
      return false;
    },
    popup(anchor) {
      const ed = c.edit;
      if (!mine || !ed || !anchor) return null;
      const box = anchor.getBoundingClientRect();
      // on screen: the formula bar's field is as wide as the window
      const style = { left: Math.max(8, Math.min(box.left, window.innerWidth - 568)), top: box.bottom + 2 };
      if (list) {
        const pDesc = ScFunctionMgr.Get(true).GetByName(list.names[list.sel]!);
        return (
          <div className="func-assist" style={style}>
            <ul ref={listRef} className="func-list" role="listbox" aria-label={t('calc.functions')}>
              {list.names.map((n, i) => (
                <li key={n} role="option" aria-selected={i === list.sel} className={i === list.sel ? 'on' : undefined}
                  onMouseDown={(ev) => { ev.preventDefault(); accept(n); }}>{n}</li>
              ))}
            </ul>
            {pDesc && (
              <div className="func-desc" role="status">
                <div className="func-sig">{pDesc.getSignature()}</div>
                <div>{pDesc.getDescription()}</div>
              </div>
            )}
          </div>
        );
      }
      const f = GetFunctionAtCaret(ed.text, ed.selStart);
      if (!f) return null;
      const tip = GetArgumentsTip(f.pDesc, f.nArg);
      return (
        <div className="func-tip" role="tooltip" style={style}>
          {tip.aSig.slice(0, tip.nStart)}<strong>{tip.aSig.slice(tip.nStart, tip.nEnd)}</strong>{tip.aSig.slice(tip.nEnd)}
          {tip.aDesc && <span className="func-tip-desc"> : {tip.aDesc}</span>}
        </div>
      );
    },
  };
}
