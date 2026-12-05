// Sheet > Named Ranges and Expressions: Manage (managenamesdialog.ui, ScNameDlg), Define
// (definename.ui, ScNameDefDlg), Insert (insertname.ui, ScNamePasteDlg) and Create
// (createnamesdialog.ui, ScNameCreateDlg). The dialogs' logic is src/lo's; these components show
// its fields and call its handlers after each edit, as the weld controls' handlers do.
import { useRef, useState, type MouseEvent } from 'react';
import type { Controller } from '../controller.ts';
import { Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { ScAddress } from '@lo/sc/inc/address.ts';
import { ScNameDlg, STR_ERR_NAME_EXISTS, STR_ERR_NAME_INVALID, STR_ERR_NAME_INVALID_CELL_REF, STR_INVALID_TABREF_PRINT_AREA, STR_MULTI_SELECT, type ScNameOptions } from '@lo/sc/source/ui/namedlg/namedlg.ts';
import { ScNameDefDlg } from '@lo/sc/source/ui/namedlg/namedefdlg.ts';
import { ScNamePasteDlg } from '@lo/sc/source/ui/namedlg/namepast.ts';
import { STR_GLOBAL_SCOPE, type ScRangeManagerTable } from '@lo/sc/source/ui/namedlg/namemgrtable.ts';
import { CreateNameFlags } from '@lo/sc/source/ui/inc/scui_def.ts';
import { pasteNames } from '../namecommands.ts';

/** The upstream messages of the name dialogs, translated. */
const MESSAGES: Record<string, string> = {
  [STR_ERR_NAME_INVALID]: 'calc.names.errInvalid',
  [STR_ERR_NAME_INVALID_CELL_REF]: 'calc.names.errCellRef',
  [STR_ERR_NAME_EXISTS]: 'calc.names.errExists',
  [STR_INVALID_TABREF_PRINT_AREA]: 'calc.names.errPrintRange',
};
const scopeLabel = (s: string) => (s === STR_GLOBAL_SCOPE ? t('calc.names.global') : s);
const cursorPos = (c: Controller) => { const v = c.view.GetViewData(); return new ScAddress(v.GetCurX(), v.GetCurY(), v.GetTabNo()); };

/** The list of names (ScRangeManagerTable). */
function NameTable({ table, onSelect, onActivate }: { table: ScRangeManagerTable; onSelect: () => void; onActivate?: () => void }) {
  const lines = table.GetLines();
  const click = (i: number, e: MouseEvent) => { table.Select(i, e.ctrlKey || e.metaKey || e.shiftKey); onSelect(); };
  return (
    <div className="calc-names-list">
      <table className="calc-cond-list" aria-label={t('calc.names.list')}>
        <thead><tr><th>{t('calc.names.name')}</th><th>{t('calc.names.expression')}</th><th>{t('calc.names.scope')}</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={`${l.aScope}/${l.aName}`} aria-selected={l.bSelected} onClick={(e) => click(i, e)} onDoubleClick={onActivate}>
              <td>{l.aName}</td><td>{l.aExpression}</td><td>{scopeLabel(l.aScope)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The name, expression, scope and the Range Options of both name dialogs. */
function NameFields({ name, expr, scope, scopes, options, disabled, error, onChange }: {
  name: string; expr: string; scope: string; scopes: string[]; options: ScNameOptions; disabled?: boolean; error?: boolean;
  onChange: (p: { name?: string; expr?: string; scope?: string; options?: ScNameOptions }) => void;
}) {
  const opt = (k: keyof ScNameOptions, label: string) => (
    <label className="check"><input type="checkbox" checked={options[k]} disabled={disabled} onChange={(e) => onChange({ options: { ...options, [k]: e.target.checked } })} /> {label}</label>
  );
  return <>
    <label className="field"><span>{t('calc.names.nameLabel')}</span>
      <input data-testid="name-name" value={name} disabled={disabled} aria-invalid={error || undefined} onChange={(e) => onChange({ name: e.target.value })} autoFocus /></label>
    <label className="field"><span>{t('calc.names.expressionLabel')}</span>
      <input data-testid="name-expr" value={expr} disabled={disabled} onChange={(e) => onChange({ expr: e.target.value })} /></label>
    <label className="field"><span>{t('calc.names.scopeLabel')}</span>
      <select data-testid="name-scope" value={scope} disabled={disabled} onChange={(e) => onChange({ scope: e.target.value })}>
        {scopes.map((s) => <option key={s} value={s}>{scopeLabel(s)}</option>)}
      </select></label>
    <details><summary>{t('calc.names.rangeOptions')}</summary>
      {opt('bPrintArea', t('calc.names.printRange'))}
      {opt('bCriteria', t('calc.names.filter'))}
      {opt('bColHeader', t('calc.names.repeatColumn'))}
      {opt('bRowHeader', t('calc.names.repeatRow'))}
    </details>
  </>;
}

/** Define Name on a name map: from the menu with undo, or on the Manage Names dialog's copy. */
function DefineForm({ c, def, onDone, onCancel }: { c: Controller; def: ScNameDefDlg; onDone: () => void; onCancel: () => void }) {
  const [, setTick] = useState(0);
  const change = (p: { name?: string; expr?: string; scope?: string; options?: ScNameOptions }) => {
    if (p.name !== undefined) def.maName = p.name;
    if (p.expr !== undefined) def.maRange = p.expr;
    if (p.scope !== undefined) def.maScope = p.scope;
    if (p.options) def.maOptions = p.options;
    def.IsNameValid();
    setTick((n) => n + 1);
  };
  return (
    <form className="calc-dialog" onSubmit={(e) => { e.preventDefault(); if (def.AddPushed()) onDone(); else setTick((n) => n + 1); }}>
      <p className={def.mbNameError ? 'calc-names-info error' : 'calc-names-info'} role="status">{def.maHelpText ? t(MESSAGES[def.maHelpText] ?? 'calc.names.defineInfo') : t('calc.names.defineInfo')}</p>
      <NameFields name={def.maName} expr={def.maRange} scope={def.maScope} scopes={def.GetScopes()} options={def.maOptions} error={def.mbNameError} onChange={change} />
      <footer>
        <button type="button" onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="primary" disabled={!def.mbAddEnabled}>{t('calc.names.add')}</button>
      </footer>
    </form>
  );
}

/** Sheet > Named Ranges and Expressions > Define (FID_ADD_NAME). */
function DefineName({ c }: { c: Controller }) {
  const ref = useRef<ScNameDefDlg | null>(null);
  if (!ref.current) ref.current = new ScNameDefDlg(c.view.GetViewData(), cursorPos(c), c.sh.GetDocument().GetRangeNameMap(), true);
  return (
    <Modal c={c} title={t('calc.names.defineTitle')}>
      <DefineForm c={c} def={ref.current} onDone={() => { c.setDialog(null); c.notify(); }} onCancel={() => c.setDialog(null)} />
    </Modal>
  );
}

/** Sheet > Named Ranges and Expressions > Manage (FID_DEFINE_NAME). */
function ManageNames({ c }: { c: Controller }) {
  const ref = useRef<ScNameDlg | null>(null);
  if (!ref.current) ref.current = new ScNameDlg(c.view.GetViewData(), cursorPos(c));
  const dlg = ref.current;
  const [, setTick] = useState(0);
  const [def, setDef] = useState<ScNameDefDlg | null>(null);
  const rerender = () => setTick((n) => n + 1);
  const change = (p: { name?: string; expr?: string; scope?: string; options?: ScNameOptions }) => {
    if (p.name !== undefined) dlg.maName = p.name;
    if (p.expr !== undefined) dlg.maExpr = p.expr;
    if (p.scope !== undefined) dlg.maScope = p.scope;
    if (p.options) dlg.maOptions = p.options;
    dlg.NameModified();
    rerender();
  };
  const close = (bOk: boolean) => {
    if (bOk) dlg.Close(); else dlg.Cancel();
    c.setDialog(null);
    c.notify();
  };
  if (def) {
    // Add: the Define Name dialog on the dialog's copy (SwitchBetweenRefDialogs)
    return (
      <Modal c={c} title={t('calc.names.defineTitle')} onClose={() => close(false)}>
        <DefineForm c={c} def={def} onDone={() => { const { rName, rScope } = def.GetNewData(); dlg.SetEntry(rName, rScope); setDef(null); }} onCancel={() => setDef(null)} />
      </Modal>
    );
  }
  const bMulti = dlg.maName === STR_MULTI_SELECT;
  return (
    <Modal c={c} title={t('calc.names.manageTitle')} wide onClose={() => close(false)}>
      <form className="calc-dialog" onSubmit={(e) => { e.preventDefault(); close(true); }}>
        <NameTable table={dlg.m_xRangeManagerTable} onSelect={() => { dlg.SelectionChanged(); rerender(); }} />
        <p className={dlg.maInfo ? 'calc-names-info error' : 'calc-names-info'} role="status">{dlg.maInfo ? t(MESSAGES[dlg.maInfo] ?? 'calc.names.manageInfo') : t('calc.names.manageInfo')}</p>
        <NameFields name={bMulti ? t('calc.names.multiple') : dlg.maName} expr={bMulti ? t('calc.names.multiple') : dlg.maExpr} scope={dlg.maScope} scopes={dlg.GetScopes()}
          options={dlg.maOptions} disabled={!dlg.mbEditEnabled} error={!!dlg.maInfo} onChange={change} />
        <footer>
          <button type="button" onClick={() => setDef(new ScNameDefDlg(c.view.GetViewData(), cursorPos(c), dlg.GetRangeMap(), false))}>{t('calc.names.add')}</button>
          <button type="button" disabled={!dlg.mbDeleteEnabled} onClick={() => { dlg.RemovePushed(); rerender(); }}>{t('calc.delete')}</button>
          <span className="spacer" />
          <button type="button" onClick={() => close(false)}>{t('common.cancel')}</button>
          <button type="submit" className="primary" disabled={!dlg.mbOkEnabled}>{t('common.ok')}</button>
        </footer>
      </form>
    </Modal>
  );
}

/** Sheet > Named Ranges and Expressions > Insert (FID_INSERT_NAME). */
function InsertName({ c }: { c: Controller }) {
  const ref = useRef<ScNamePasteDlg | null>(null);
  if (!ref.current) ref.current = new ScNamePasteDlg(c.sh, c.view.GetViewData());
  const dlg = ref.current;
  const [, setTick] = useState(0);
  const paste = () => {
    dlg.PasteSelected();
    c.setDialog(null);
    pasteNames(c, dlg.GetSelectedNames());
  };
  return (
    <Modal c={c} title={t('calc.names.pasteTitle')} wide>
      <div className="calc-dialog">
        <NameTable table={dlg.m_xTable} onSelect={() => setTick((n) => n + 1)} onActivate={paste} />
        <footer>
          <button type="button" disabled={!dlg.HasNames()} onClick={() => { c.setDialog(null); c.view.InsertNameList(); c.notify(); }}>{t('calc.names.pasteAll')}</button>
          <button type="button" disabled={!dlg.HasNames() || !dlg.m_xTable.GetSelectedEntries().length} onClick={paste}>{t('calc.names.paste')}</button>
          <span className="spacer" />
          <button type="button" className="primary" onClick={() => c.setDialog(null)}>{t('common.close')}</button>
        </footer>
      </div>
    </Modal>
  );
}

/** Sheet > Named Ranges and Expressions > Create (FID_USE_NAME): the labels to take the names from. */
function CreateNames({ c }: { c: Controller }) {
  const nFlags = useRef(c.view.GetCreateNameFlags()).current;
  const box = (name: string, f: number, label: string) => (
    <label className="check"><input type="checkbox" name={name} defaultChecked={(nFlags & f) !== 0} /> {label}</label>
  );
  return (
    <Modal c={c} title={t('calc.names.createTitle')}>
      <form className="calc-dialog" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        let n: number = CreateNameFlags.NONE;
        if (f.get('top')) n |= CreateNameFlags.Top;
        if (f.get('left')) n |= CreateNameFlags.Left;
        if (f.get('bottom')) n |= CreateNameFlags.Bottom;
        if (f.get('right')) n |= CreateNameFlags.Right;
        c.setDialog(null);
        // the question whether to replace a name: Yes or No (closing answers No)
        void c.view.CreateNames(n, (m) => c.queryYesNo(t('calc.names.createTitle'), t('calc.names.replace', { name: m.replace(/^Replace existing definition of /, '').replace(/\?$/, '') }))).then(() => {
          const e2 = c.sh.GetLastError();
          if (e2) { c.setMessage(t('calc.names.createError')); c.sh.ClearLastError(); }
          c.notify();
        });
      }}>
        <fieldset><legend>{t('calc.names.createFrom')}</legend>
          {box('top', CreateNameFlags.Top, t('calc.names.top'))}
          {box('left', CreateNameFlags.Left, t('calc.names.left'))}
          {box('bottom', CreateNameFlags.Bottom, t('calc.names.bottom'))}
          {box('right', CreateNameFlags.Right, t('calc.names.right'))}
        </fieldset>
        <footer><button type="button" onClick={() => c.setDialog(null)}>{t('common.cancel')}</button><button type="submit" className="primary">{t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}

export function NameDialogs({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'managenames': return <ManageNames c={c} />;
    case 'definename': return <DefineName c={c} />;
    case 'insertname': return <InsertName c={c} />;
    case 'createnames': return <CreateNames c={c} />;
    default: return null;
  }
}
