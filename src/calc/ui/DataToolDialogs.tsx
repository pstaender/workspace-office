// Data > Consolidate (consolidatedialog.ui, ScConsolidateDlg), Data > Multiple Operations
// (multipleoperationsdialog.ui, ScTabOpDlg) and Data > Handle Duplicate Records
// (duplicaterecordsdlg.ui, ScDuplicateRecordsDlg).
import { useState } from 'react';
import type { Controller } from '../controller.ts';
import { errorText } from '../controller.ts';
import { duplicateRecordsRange } from '../duplicates.ts';
import { namedRanges } from '../pivotlayout.ts';
import { Field } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { ScAddress, ScColToAlpha, ScRange, ScRefFlags } from '@lo/sc/inc/address.ts';
import { ScSubTotalFunc } from '@lo/sc/inc/global.ts';
import { DefaultConsolidateParam } from '@lo/sc/inc/paramisc.ts';
import { ScTabOpDlg, ScTabOpErr } from '@lo/sc/source/ui/miscdlgs/tabopdlg.ts';
import { FormDialog } from './DataDialogs.tsx';

/** The functions in the order of the list (ScConsolidateDlg::LbPosToFunc). */
const FUNCTIONS: [ScSubTotalFunc, string][] = [
  [ScSubTotalFunc.SUBTOTAL_FUNC_SUM, 'sum'], [ScSubTotalFunc.SUBTOTAL_FUNC_CNT2, 'count'], [ScSubTotalFunc.SUBTOTAL_FUNC_AVE, 'average'],
  [ScSubTotalFunc.SUBTOTAL_FUNC_MAX, 'max'], [ScSubTotalFunc.SUBTOTAL_FUNC_MIN, 'min'], [ScSubTotalFunc.SUBTOTAL_FUNC_PROD, 'product'],
  [ScSubTotalFunc.SUBTOTAL_FUNC_CNT, 'countNumbers'], [ScSubTotalFunc.SUBTOTAL_FUNC_STD, 'stdev'], [ScSubTotalFunc.SUBTOTAL_FUNC_STDP, 'stdevp'],
  [ScSubTotalFunc.SUBTOTAL_FUNC_VAR, 'var'], [ScSubTotalFunc.SUBTOTAL_FUNC_VARP, 'varp'],
];

export function ConsolidateDialog({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const vd = c.view.GetViewData();
  const nTab = vd.CurrentTabForData();
  const format = (r: ScRange) => r.Format(rDoc, ScRefFlags.RANGE_ABS_3D);
  const [param] = useState(() => rDoc.GetConsolidateDlgData() ?? DefaultConsolidateParam(vd.GetCurX(), vd.GetCurY(), nTab));
  const [areas, setAreas] = useState(() => param.pDataAreas.filter((r) => rDoc.HasTable(r.aStart.Tab())).map(format));
  const [area, setArea] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [names] = useState(() => namedRanges(rDoc));
  const parse = (s: string): ScRange | null => {
    const named = names.find((n) => n.name.toUpperCase() === s.trim().toUpperCase());
    if (named) return named.range;
    const r = new ScRange(0, 0, nTab);
    return r.ParseAny(s, rDoc) & ScRefFlags.VALID ? r : null;
  };
  const invalid = (s: string) => { c.setMessage(t('calc.invalidReference', { name: s })); return false as const; };
  /** The Add button: the areas with the typed one, or null (with a message) when it is no range. */
  const added = (): string[] | null => {
    const r = parse(area);
    if (!r) { invalid(area); return null; }
    const s = format(r);
    if (areas.includes(s)) { c.setMessage(t('calc.consolidate.alreadyInserted')); return null; }
    return [...areas, s];
  };
  return (
    <FormDialog c={c} title={t('calc.consolidate')} onSubmit={(f) => {
      // (a range typed but not added counts too)
      const all = area.trim() ? added() : areas;
      if (!all) return false;
      if (!all.length) return; // no area defined -> Cancel
      const sDest = String(f.get('dest') ?? ''), aDest = parse(sDest);
      if (!aDest) return invalid(sDest);
      const p = {
        nCol: aDest.aStart.Col(), nRow: aDest.aStart.Row(), nTab: aDest.aStart.Tab(), eFunction: Number(f.get('func')) as ScSubTotalFunc, pDataAreas: all.map((s) => parse(s)!),
        bByCol: f.get('bycol') === 'on', bByRow: f.get('byrow') === 'on', bReferenceData: f.get('refs') === 'on',
      };
      if (!c.view.Consolidate(p)) {
        c.setMessage(errorText(c.sh.GetLastError() ?? ''));
        c.sh.ClearLastError();
        return false;
      }
    }}>
      <Field label={t('calc.consolidate.function')}>
        <select name="func" defaultValue={param.eFunction} data-testid="cons-func">{FUNCTIONS.map(([n, s]) => <option key={n} value={n}>{t(`calc.consolidate.${s}`)}</option>)}</select>
      </Field>
      <Field label={t('calc.consolidate.ranges')}>
        <select multiple size={5} value={selected} onChange={(e) => setSelected([...e.target.selectedOptions].map((o) => o.value))} data-testid="cons-areas">{areas.map((s) => <option key={s}>{s}</option>)}</select>
      </Field>
      <Field label={t('calc.consolidate.source')}>
        <input value={area} autoFocus list="cons-names" data-testid="cons-area" onChange={(e) => setArea(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && area.trim()) { e.preventDefault(); const a = added(); if (a) { setAreas(a); setArea(''); } } }} />
      </Field>
      <datalist id="cons-names">{names.map((n) => <option key={n.name} value={n.name}>{format(n.range)}</option>)}</datalist>
      <div className="cons-actions">
        <button type="button" disabled={!area.trim()} data-testid="cons-add" onClick={() => { const a = added(); if (a) { setAreas(a); setArea(''); } }}>{t('calc.consolidate.add')}</button>
        <button type="button" disabled={!selected.length} data-testid="cons-delete" onClick={() => { setAreas(areas.filter((s) => !selected.includes(s))); setSelected([]); }}>{t('calc.consolidate.delete')}</button>
      </div>
      <Field label={t('calc.consolidate.dest')}>
        <input name="dest" list="cons-names" data-testid="cons-dest" defaultValue={rDoc.HasTable(param.nTab) ? new ScAddress(param.nCol, param.nRow, param.nTab).Format(ScRefFlags.ADDR_ABS_3D, rDoc) : ''} />
      </Field>
      <fieldset><legend>{t('calc.consolidate.by')}</legend>
        <label className="check"><input type="checkbox" name="byrow" defaultChecked={param.bByRow} /> {t('calc.consolidate.rowLabels')}</label>
        <label className="check"><input type="checkbox" name="bycol" defaultChecked={param.bByCol} /> {t('calc.consolidate.columnLabels')}</label>
      </fieldset>
      <fieldset><legend>{t('calc.options')}</legend>
        <label className="check"><input type="checkbox" name="refs" defaultChecked={param.bReferenceData} /> {t('calc.consolidate.link')}</label>
      </fieldset>
    </FormDialog>
  );
}

/** The errors of ScTabOpDlg::RaiseError. */
const TABOP_ERRORS: Record<ScTabOpErr, string> = {
  [ScTabOpErr.TABOPERR_NOFORMULA]: 'calc.multipleOperations.noFormula',
  [ScTabOpErr.TABOPERR_NOCOLROW]: 'calc.multipleOperations.noColRow',
  [ScTabOpErr.TABOPERR_WRONGFORMULA]: 'calc.multipleOperations.wrongFormula',
  [ScTabOpErr.TABOPERR_WRONGROW]: 'calc.multipleOperations.wrongRowCol',
  [ScTabOpErr.TABOPERR_NOCOLFORMULA]: 'calc.multipleOperations.noColFormula',
  [ScTabOpErr.TABOPERR_WRONGCOL]: 'calc.multipleOperations.wrongRowCol',
  [ScTabOpErr.TABOPERR_NOROWFORMULA]: 'calc.multipleOperations.noRowFormula',
};

export function TableOperationDialog({ c }: { c: Controller }) {
  return (
    <FormDialog c={c} title={t('calc.multipleOperations')} onSubmit={(f) => {
      const dlg = new ScTabOpDlg(c.sh.GetDocument(), c.view.GetViewData().CurrentTabForData());
      dlg.maFormulaRangeText = String(f.get('formulas') ?? '');
      dlg.maRowCellText = String(f.get('row') ?? '');
      dlg.maColCellText = String(f.get('col') ?? '');
      const r = dlg.BtnHdl();
      if ('eError' in r) { c.setMessage(t(TABOP_ERRORS[r.eError])); return false; }
      if (!c.view.TabOp(r.aOutParam)) {
        c.setMessage(errorText(c.sh.GetLastError() ?? ''));
        c.sh.ClearLastError();
        return false;
      }
    }}>
      <fieldset><legend>{t('calc.goalSeek.defaults')}</legend>
        <Field label={t('calc.multipleOperations.formulas')}><input name="formulas" autoFocus data-testid="tabop-formulas" /></Field>
        <Field label={t('calc.multipleOperations.row')}><input name="row" data-testid="tabop-row" /></Field>
        <Field label={t('calc.multipleOperations.col')}><input name="col" data-testid="tabop-col" /></Field>
      </fieldset>
    </FormDialog>
  );
}

/** Office.Calc/Misc/HandleDuplicateRecords: the dialog's last choices. */
const KEY = 'calc:duplicate-records';
const stored = (): { rows: boolean; headers: boolean; remove: boolean } => {
  const d = { rows: true, headers: false, remove: true };
  try { return { ...d, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object) }; } catch { return d; }
};

export function DuplicateRecordsDialog({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const [range] = useState(() => duplicateRecordsRange(c));
  const [o, setO] = useState(() => {
    const s = stored();
    const pDBData = range && rDoc.GetDBAtArea(range.aStart.Tab(), range.aStart.Col(), range.aStart.Row(), range.aEnd.Col(), range.aEnd.Row());
    return pDBData ? { ...s, headers: pDBData.HasHeader() } : s;
  });
  const [off, setOff] = useState<ReadonlySet<number>>(new Set());
  if (!range) return null;
  const { aStart, aEnd } = range;
  const nCount = o.rows ? aEnd.Col() - aStart.Col() + 1 : aEnd.Row() - aStart.Row() + 1;
  const entries = Array.from({ length: nCount }, (_, i) => (o.rows
    ? (o.headers ? rDoc.GetString(aStart.Col() + i, aStart.Row(), aStart.Tab()) : ScColToAlpha(aStart.Col() + i))
    : (o.headers ? rDoc.GetString(aStart.Col(), aStart.Row() + i, aStart.Tab()) : String(aStart.Row() + i + 1))));
  const change = (n: Partial<typeof o>) => { setO({ ...o, ...n }); if ('rows' in n || 'headers' in n) setOff(new Set()); };
  const radio = (name: string, label: string, checked: boolean, n: Partial<typeof o>) => (
    <label className="check"><input type="radio" name={name} checked={checked} onChange={() => change(n)} /> {t(label)}</label>
  );
  return (
    <FormDialog c={c} title={t('calc.duplicates')} onSubmit={() => {
      try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* storage may be unavailable */ }
      c.view.HandleDuplicateRecords(range, o.remove, o.headers, o.rows, entries.map((_, i) => i).filter((i) => !off.has(i)));
      const e = c.sh.GetLastError();
      if (e) { c.setMessage(errorText(e)); c.sh.ClearLastError(); }
    }}>
      <fieldset><legend>{t('calc.duplicates.compare')}</legend>
        {radio('compare', 'calc.duplicates.rows', o.rows, { rows: true })}
        {radio('compare', 'calc.duplicates.columns', !o.rows, { rows: false })}
      </fieldset>
      <fieldset><legend>{t('calc.duplicates.header')}</legend>
        <label className="check"><input type="checkbox" checked={o.headers} onChange={(e) => change({ headers: e.target.checked })} data-testid="dup-headers" /> {t(o.rows ? 'calc.duplicates.columnHeaders' : 'calc.duplicates.rowHeaders')}</label>
      </fieldset>
      <fieldset><legend>{t('calc.duplicates.action')}</legend>
        {radio('action', 'calc.duplicates.select', !o.remove, { remove: false })}
        {radio('action', 'calc.duplicates.remove', o.remove, { remove: true })}
      </fieldset>
      <fieldset><legend>{t('calc.duplicates.compareBy')}</legend>
        <label className="check"><input type="checkbox" checked={!off.size} ref={(el) => { if (el) el.indeterminate = off.size > 0 && off.size < nCount; }}
          onChange={(e) => setOff(e.target.checked ? new Set() : new Set(entries.keys()))} data-testid="dup-all" /> {t('calc.duplicates.all')}</label>
        <div className="dup-list" data-testid="dup-list">
          {entries.map((s, i) => (
            <label key={i} className="check"><input type="checkbox" checked={!off.has(i)} onChange={(e) => { const n = new Set(off); if (e.target.checked) n.delete(i); else n.add(i); setOff(n); }} /> {s}</label>
          ))}
        </div>
      </fieldset>
    </FormDialog>
  );
}
