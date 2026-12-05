// Tools > Protect Sheet (protectsheetdlg.ui, ScTableProtectionDlg in protectiondlg.cxx) and the
// password dialogs of Protect Sheet and Protect Spreadsheet Structure (SfxPasswordDialog as
// ScTabViewShell::ExecProtectTable and FID_PROTECT_DOC use it).
import { useState } from 'react';
import type { Controller } from '../controller.ts';
import { Field, Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { ScTableProtection, ScTableProtectionOption } from '@lo/sc/inc/tabprotection.ts';

// The order must match that of the list box.
const aOptions = [
  [ScTableProtectionOption.SELECT_LOCKED_CELLS, 'calc.protect.selectLocked'],
  [ScTableProtectionOption.SELECT_UNLOCKED_CELLS, 'calc.protect.selectUnlocked'],
  [ScTableProtectionOption.INSERT_COLUMNS, 'calc.protect.insertColumns'],
  [ScTableProtectionOption.INSERT_ROWS, 'calc.protect.insertRows'],
  [ScTableProtectionOption.DELETE_COLUMNS, 'calc.protect.deleteColumns'],
  [ScTableProtectionOption.DELETE_ROWS, 'calc.protect.deleteRows'],
  [ScTableProtectionOption.AUTOFILTER, 'calc.protect.autoFilter'],
  [ScTableProtectionOption.PIVOT_TABLES, 'calc.protect.pivot'],
] as const;

/** ScTableProtectionDlg: OK protects the selected sheets (ScViewFunc::ProtectSheet). */
export function ProtectSheetDialog({ c }: { c: Controller }) {
  const [state] = useState(() => {
    const rDoc = c.sh.GetDocument();
    const pProtect = rDoc.GetTabProtection(c.view.GetViewData().CurrentTabForData());
    // Init: the first two options; SetDialogData: an existing protection's
    return aOptions.map(([eOpt], i) => (pProtect ? pProtect.isOptionEnabled(eOpt) : i < 2));
  });
  const [options, setOptions] = useState(state);
  const [bProtect, setProtect] = useState(true);
  const [aPass1, setPass1] = useState('');
  const [aPass2, setPass2] = useState('');
  // CheckBoxHdl and PasswordModifyHdl
  const bOk = bProtect && aPass1 === aPass2;
  return (
    <Modal c={c} title={t('calc.protect.sheetTitle')}>
      <form className="calc-dialog" data-testid="protect-sheet-dialog" onSubmit={(e) => {
        e.preventDefault();
        if (!bOk) return;
        c.setDialog(null);
        if (c.edit) c.commitEdit('none');
        // WriteData
        const aNewProtect = new ScTableProtection();
        aNewProtect.setProtected(bProtect);
        // We assume that the two password texts match.
        aNewProtect.setPassword(aPass1);
        aOptions.forEach(([eOpt], i) => aNewProtect.setOption(eOpt, options[i]!));
        c.view.ProtectSheet(c.view.GetViewData().CurrentTabForData(), aNewProtect);
        c.notify();
      }}>
        <label><input type="checkbox" checked={bProtect} onChange={(e) => setProtect(e.target.checked)} /> {t('calc.protect.protectSheet')}</label>
        <fieldset disabled={!bProtect}>
          <Field label={t('calc.protect.password')}><input data-testid="protect-password1" type="password" autoComplete="new-password" autoFocus value={aPass1} onChange={(e) => setPass1(e.target.value)} /></Field>
          <Field label={t('calc.protect.confirm')}><input data-testid="protect-password2" type="password" autoComplete="new-password" value={aPass2} onChange={(e) => setPass2(e.target.value)} /></Field>
        </fieldset>
        <fieldset disabled={!bProtect}><legend>{t('calc.protect.allow')}</legend>
          {aOptions.map(([, key], i) => (
            <label key={key}><input type="checkbox" checked={options[i]} onChange={(e) => setOptions(options.map((b, j) => (j === i ? e.target.checked : b)))} /> {t(key)}</label>
          ))}
        </fieldset>
        <footer><button type="button" onClick={() => c.setDialog(null)}>{t('common.cancel')}</button><button type="submit" className="primary" disabled={!bOk}>{t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}

/** SfxPasswordDialog: a password, with ShowExtras(CONFIRM) also its confirmation (OK only when they match). */
export function ProtectPasswordDialog({ c }: { c: Controller }) {
  const q = c.protectPasswordQuery;
  const [aPass1, setPass1] = useState('');
  const [aPass2, setPass2] = useState('');
  if (!q) return null;
  const bOk = !q.confirm || aPass1 === aPass2;
  return (
    <Modal c={c} title={q.title} onClose={() => c.answerProtectPassword(null)}>
      <form className="calc-dialog" data-testid="protect-password-dialog" onSubmit={(e) => { e.preventDefault(); if (bOk) c.answerProtectPassword(aPass1); }}>
        <Field label={q.label}><input data-testid="protect-password" type="password" autoComplete={q.confirm ? 'new-password' : 'off'} autoFocus value={aPass1} onChange={(e) => setPass1(e.target.value)} /></Field>
        {q.confirm && <Field label={t('calc.protect.confirm')}><input data-testid="protect-password-confirm" type="password" autoComplete="new-password" value={aPass2} onChange={(e) => setPass2(e.target.value)} /></Field>}
        <footer><button type="button" onClick={() => c.answerProtectPassword(null)}>{t('common.cancel')}</button><button type="submit" className="primary" disabled={!bOk}>{t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}
