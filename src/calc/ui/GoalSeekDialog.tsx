// goalseekdlg.ui: Tools > Goal Seek. The logic is ScSolverDlg (solvrdlg.cxx); OK runs SID_SOLVE
// (ScViewFunc::Solve) and asks whether to insert the result into the variable cell.
import { useState } from 'react';
import type { Controller } from '../controller.ts';
import { Actions, Field, Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { ScAddress } from '@lo/sc/inc/address.ts';
import { ScSolverDlg, ScSolverErr } from '@lo/sc/source/ui/miscdlgs/solvrdlg.ts';
import { GetOutputString } from '@lo/svl/source/numbers/zforlist.ts';

const ERRORS: Record<ScSolverErr, string> = {
  [ScSolverErr.SOLVERR_NOFORMULA]: 'calc.goalSeek.noFormula',
  [ScSolverErr.SOLVERR_INVALID_FORMULA]: 'calc.goalSeek.invalidFormula',
  [ScSolverErr.SOLVERR_INVALID_VARIABLE]: 'calc.goalSeek.invalidVariable',
  [ScSolverErr.SOLVERR_INVALID_TARGETVALUE]: 'calc.goalSeek.invalidValue',
};

/** SID_SOLVE: the goal seek, then the question whether to insert the result (ScViewFunc::Solve). */
async function solve(c: Controller, aOutParam: Parameters<Controller['view']['Solve']>[0]): Promise<void> {
  const r = c.view.Solve(aOutParam);
  if (!r) { c.setMessage(c.sh.GetLastError() ?? ''); c.sh.ClearLastError(); return; }
  const rDoc = c.sh.GetDocument();
  const v = aOutParam.aRefVariableCell;
  const pPattern = rDoc.GetPattern(v.Col(), v.Row(), v.Tab());
  const aResStr = GetOutputString(r.nSolveResult, pPattern.GetNumberFormat(), pPattern.GetItem('ATTR_LANGUAGE_FORMAT') || 'en-US').text;
  const yes = await c.queryYesNo(t('calc.goalSeek'), t(r.bExact ? 'calc.goalSeek.succeeded' : 'calc.goalSeek.failed', { result: aResStr }));
  if (yes) c.view.EnterValue(v.Col(), v.Row(), v.Tab(), r.nSolveResult);
  c.view.CellContentChanged();
  c.notify();
}

export function GoalSeekDialog({ c }: { c: Controller }) {
  const [dlg] = useState(() => {
    const vd = c.view.GetViewData();
    return new ScSolverDlg(c.sh.GetDocument(), new ScAddress(vd.GetCurX(), vd.GetCurY(), vd.GetTabNo()));
  });
  const [, setTick] = useState(0);
  const set = (f: (d: ScSolverDlg) => void) => { f(dlg); setTick((n) => n + 1); };
  return (
    <Modal c={c} title={t('calc.goalSeek')}>
      <form className="calc-dialog" onSubmit={(e) => {
        e.preventDefault();
        const r = dlg.BtnHdl();
        if ('eError' in r) { c.setMessage(t(ERRORS[r.eError])); return; }
        c.setDialog(null);
        void solve(c, r.aOutParam);
      }}>
        <fieldset><legend>{t('calc.goalSeek.defaults')}</legend>
          <Field label={t('calc.goalSeek.formulaCell')}>
            <input data-testid="goalseek-formula" value={dlg.maFormulaCellText} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => set((d) => { d.maFormulaCellText = e.target.value; })} />
          </Field>
          <Field label={t('calc.goalSeek.targetValue')}>
            <input data-testid="goalseek-target" value={dlg.maTargetValText} onChange={(e) => set((d) => { d.maTargetValText = e.target.value; })} />
          </Field>
          <Field label={t('calc.goalSeek.variableCell')}>
            <input data-testid="goalseek-variable" value={dlg.maVariableCellText} onChange={(e) => set((d) => { d.maVariableCellText = e.target.value; })} />
          </Field>
        </fieldset>
        <Actions c={c} />
      </form>
    </Modal>
  );
}
