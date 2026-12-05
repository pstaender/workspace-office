// The Sheet menu's dialogs: Append Sheet (ScStringInputDlg for FID_TAB_APPEND), Go to Sheet
// (gotosheetdialog.ui, ScGoToTabDlg), Fill Sheets (pastespecial.ui in fill mode), Fill Series
// (filldlg.ui, ScFillSeriesDlg) and Random Number Generator (randomnumbergenerator.ui). The
// logic of the last two is src/lo's; these components show its fields.
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Field, Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { FillCmd, FillDateCmd, FillDir, InsertDeleteFlags } from '@lo/sc/inc/global.ts';
import { CreateFillSeriesDlg, ExecuteFillSeries } from '@lo/sc/source/ui/view/cellsh1.ts';
import type { ScFillSeriesDlg } from '@lo/sc/source/ui/miscdlgs/filldlg.ts';
import type { ScDocShell } from '@lo/sc/source/ui/docshell/docsh.ts';
import { ImportFODS, ImportODS } from '@lo/sc/source/filter/xml/ods.ts';
import { ImportXLSX } from '@lo/sc/source/filter/oox/xlsx.ts';
import { ImportCSV } from '@lo/sc/source/ui/docshell/impex.ts';
import {
  DIST_BERNOULLI, DIST_BINOMIAL, DIST_CAUCHY, DIST_CHI_SQUARED, DIST_GEOMETRIC, DIST_NEGATIVE_BINOMIAL, DIST_NORMAL, DIST_POISSON,
  DIST_UNIFORM, DIST_UNIFORM_INTEGER, ScRandomNumberGeneratorDialog, type ScRngSpin,
} from '@lo/sc/source/ui/StatisticsDialogs/RandomNumberGeneratorDialog.ts';

function Form({ c, title, children, onSubmit, ok, wide }: { c: Controller; title: string; children: ReactNode; onSubmit: (f: FormData) => boolean | void; ok?: string; wide?: boolean }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (onSubmit(new FormData(e.currentTarget)) === false) return;
    c.setDialog(null);
    c.notify();
  };
  return (
    <Modal c={c} title={title} wide={wide}>
      <form onSubmit={submit} className="calc-dialog">
        {children}
        <footer><button type="button" onClick={() => c.setDialog(null)}>{t('common.cancel')}</button><button type="submit" className="primary">{ok ?? t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}

/** A spreadsheet file read for Insert Sheet from File (ScDocumentLoader); null when it cannot be read. */
async function loadSheetsFile(file: File): Promise<ScDocShell | null> {
  try {
    if (/\.(ods|ots)$/i.test(file.name)) return (await ImportODS(new Uint8Array(await file.arrayBuffer()))).doc;
    if (/\.fods$/i.test(file.name)) return ImportFODS(await file.text()).doc;
    if (/\.xl[st][xm]$/i.test(file.name)) return (await ImportXLSX(new Uint8Array(await file.arrayBuffer()))).doc;
    if (/\.(csv|tsv|txt)$/i.test(file.name)) return ImportCSV(await file.text());
  } catch { /* an encrypted or broken file */ }
  return null;
}

/** insertsheet.ui (ScInsertTableDlg): before or after the current sheet, new sheets or the sheets of a file. */
function InsertSheet({ c, bFromFile }: { c: Controller; bFromFile: boolean }) {
  const rDoc = c.sh.GetDocument();
  const nTab = c.view.GetViewData().GetTabNo();
  const [fromFile, setFromFile] = useState(bFromFile);
  const [src, setSrc] = useState<{ name: string; sh: ScDocShell; sel: number[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const browse = async (file: File | undefined) => {
    if (!file) return;
    const sh = await loadSheetsFile(file);
    if (!sh) { c.setMessage(t('calc.cantOpen', { name: file.name })); return; }
    setSrc({ name: file.name, sh, sel: [0] });
  };
  const srcNames = src ? src.sh.GetDocument().GetAllTableNames() : [];
  return (
    <Form c={c} title={t('calc.insertSheet')} onSubmit={(f) => {
      const bBefore = f.get('pos') !== 'after';
      if (fromFile) {
        // DoInsertTableFromDialog: ImportTables before the current sheet or after it
        if (!src || !src.sel.length) return false;
        c.view.ImportTables(src.sh, src.sel, false, bBefore ? nTab : nTab + 1);
        return;
      }
      const n = Math.max(1, Math.min(256, parseInt(String(f.get('count')), 10) || 1));
      let pos = bBefore ? nTab : nTab + 1;
      const name = String(f.get('name') ?? '').trim();
      if (n === 1 && name && !rDoc.ValidNewTabName(name)) { c.setMessage(t('calc.invalidSheetName')); return false; }
      for (let i = 0; i < n; i++) {
        const nm = n === 1 && name ? name : rDoc.CreateValidTabName(`Sheet${rDoc.GetTableCount() + 1}`);
        c.view.InsertTable(nm, pos++);
      }
    }}>
      <fieldset><legend>{t('calc.position')}</legend>
        <label className="check"><input type="radio" name="pos" value="before" defaultChecked /> {t('calc.beforeCurrent')}</label>
        <label className="check"><input type="radio" name="pos" value="after" /> {t('calc.afterCurrent')}</label>
      </fieldset>
      <fieldset><legend>{t('calc.sheet')}</legend>
        <label className="check"><input type="radio" name="kind" checked={!fromFile} onChange={() => setFromFile(false)} /> {t('calc.newSheet')}</label>
        <fieldset disabled={fromFile} className="calc-indent">
          <Field label={t('calc.noOfSheets')}><input type="number" name="count" min={1} max={256} defaultValue={1} /></Field>
          <Field label={t('calc.name')}><input name="name" defaultValue={rDoc.CreateValidTabName(`Sheet${rDoc.GetTableCount() + 1}`)} autoFocus={!bFromFile} onFocus={(e) => e.currentTarget.select()} /></Field>
        </fieldset>
        <label className="check"><input type="radio" name="kind" data-testid="insert-from-file" checked={fromFile} onChange={() => setFromFile(true)} /> {t('calc.fromFile')}</label>
        <fieldset disabled={!fromFile} className="calc-indent">
          <select multiple aria-label={t('calc.tablesInFile')} data-testid="insert-file-sheets" size={Math.min(8, Math.max(3, srcNames.length))} value={(src?.sel ?? []).map(String)}
            onChange={(e) => src && setSrc({ ...src, sel: [...e.currentTarget.selectedOptions].map((o) => Number(o.value)) })}>
            {srcNames.map((n, i) => <option key={i} value={i}>{n}</option>)}
          </select>
          <p>
            <button type="button" onClick={() => fileRef.current?.click()} autoFocus={bFromFile}>{t('calc.browse')}</button> <span className="muted">{src?.name ?? ''}</span>
            <input ref={fileRef} type="file" hidden data-testid="insert-file-input" accept=".ods,.ots,.fods,.xlsx,.xlsm,.xltx,.csv,.tsv,.txt" onChange={(e) => void browse(e.target.files?.[0])} />
          </p>
        </fieldset>
      </fieldset>
    </Form>
  );
}

/** FID_TAB_APPEND: the name of the sheet appended after the last one. */
function AppendSheet({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  return (
    <Form c={c} title={t('calc.appendSheet')} onSubmit={(f) => {
      const name = String(f.get('name') ?? '');
      // STR_INVALIDTABNAME: the dialog stays open
      if (!c.view.AppendTable(name)) { c.setMessage(t('calc.invalidSheetName')); return false; }
    }}>
      <Field label={t('calc.name')}><input name="name" data-testid="append-sheet" defaultValue={rDoc.CreateValidTabName(`Sheet${rDoc.GetTableCount() + 1}`)} autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
    </Form>
  );
}

/** SID_CURRENTTAB: the visible sheets, filtered by the typed text. */
function GoToSheet({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const nCur = c.view.GetViewData().GetTabNo();
  const names: string[] = [];
  for (let i = 0; i < rDoc.GetTableCount(); i++) if (rDoc.IsVisible(i)) names.push(rDoc.GetName(i) ?? '');
  const [mask, setMask] = useState('');
  const [sel, setSel] = useState(rDoc.GetName(nCur) ?? '');
  const shown = mask ? names.filter((s) => s.includes(mask)) : names;
  const go = (name: string) => {
    const nTab = rDoc.GetTable(name);
    c.setDialog(null);
    if (nTab >= 0) c.view.SetTabNo(nTab);
    c.notify();
  };
  return (
    <Form c={c} title={t('calc.goToSheet')} onSubmit={() => { const n = shown.includes(sel) ? sel : shown[0]; if (n) go(n); return false; }}>
      <Field label={t('calc.typeSheetName')}><input data-testid="goto-sheet-mask" value={mask} onChange={(e) => setMask(e.target.value)} autoFocus /></Field>
      <Field label={t('calc.sheets')}>
        <select data-testid="goto-sheet-list" size={Math.min(10, Math.max(2, shown.length))} value={sel} onChange={(e) => setSel(e.target.value)} onDoubleClick={() => go(sel)}>
          {shown.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </Field>
    </Form>
  );
}

const Check = ({ name, label, checked = true }: { name: string; label: string; checked?: boolean }) => (
  <label className="check"><input type="checkbox" name={name} defaultChecked={checked} /> {label}</label>
);

/** FID_FILL_TAB: pastespecial.ui in fill mode, reduced to the contents to fill. */
function FillSheets({ c }: { c: Controller }) {
  return (
    <Form c={c} title={t('calc.fillSheets')} onSubmit={(f) => {
      let nFlags = 0;
      if (f.get('all') === 'on') nFlags = InsertDeleteFlags.ALL;
      else {
        if (f.get('text') === 'on') nFlags |= InsertDeleteFlags.STRING;
        if (f.get('numbers') === 'on') nFlags |= InsertDeleteFlags.VALUE;
        if (f.get('datetime') === 'on') nFlags |= InsertDeleteFlags.DATETIME;
        if (f.get('formulas') === 'on') nFlags |= InsertDeleteFlags.FORMULA;
        if (f.get('comments') === 'on') nFlags |= InsertDeleteFlags.NOTE;
        if (f.get('formats') === 'on') nFlags |= InsertDeleteFlags.ATTRIB;
      }
      if (nFlags) c.view.FillTab(nFlags as InsertDeleteFlags);
    }}>
      <fieldset><legend>{t('calc.selection')}</legend>
        <Check name="all" label={t('calc.pasteAll')} />
        <Check name="text" label={t('calc.text')} />
        <Check name="numbers" label={t('calc.numbers')} />
        <Check name="datetime" label={t('calc.dateTime')} />
        <Check name="formulas" label={t('calc.formulas')} />
        <Check name="comments" label={t('calc.comments')} />
        <Check name="formats" label={t('calc.formats')} />
      </fieldset>
    </Form>
  );
}

/** FID_FILL_SERIES: ScFillSeriesDlg's fields. */
function FillSeries({ c }: { c: Controller }) {
  const ref = useRef<ScFillSeriesDlg | null | undefined>(undefined);
  if (ref.current === undefined) ref.current = CreateFillSeriesDlg(c.view);
  const dlg = ref.current;
  const [, setTick] = useState(0);
  const [wrong, setWrong] = useState<string | null>(null);
  if (!dlg) return null;
  const rerender = () => setTick((n) => n + 1);
  const radio = <T extends number>(group: string, value: T, cur: T, label: string, set: (v: T) => void, disabled = false) => (
    <label className="check"><input type="radio" name={group} checked={cur === value} disabled={disabled} onChange={() => { set(value); rerender(); }} /> {label}</label>
  );
  return (
    <Form c={c} title={t('calc.fillSeries')} onSubmit={() => {
      const w = dlg.OKHdl();
      if (w) { setWrong(w); c.setMessage(t('calc.invalidValue')); return false; }
      ExecuteFillSeries(c.view, dlg);
    }}>
      <div className="calc-fill-series">
        <fieldset><legend>{t('calc.direction')}</legend>
          {radio('dir', FillDir.FILL_TO_BOTTOM, dlg.theFillDir, t('calc.down'), (v) => { dlg.theFillDir = v; }, !dlg.IsDirEnabled(FillDir.FILL_TO_BOTTOM))}
          {radio('dir', FillDir.FILL_TO_RIGHT, dlg.theFillDir, t('calc.right'), (v) => { dlg.theFillDir = v; }, !dlg.IsDirEnabled(FillDir.FILL_TO_RIGHT))}
          {radio('dir', FillDir.FILL_TO_TOP, dlg.theFillDir, t('calc.up'), (v) => { dlg.theFillDir = v; }, !dlg.IsDirEnabled(FillDir.FILL_TO_TOP))}
          {radio('dir', FillDir.FILL_TO_LEFT, dlg.theFillDir, t('calc.left'), (v) => { dlg.theFillDir = v; }, !dlg.IsDirEnabled(FillDir.FILL_TO_LEFT))}
        </fieldset>
        <fieldset><legend>{t('calc.seriesType')}</legend>
          {radio('cmd', FillCmd.FILL_LINEAR, dlg.theFillCmd, t('calc.linear'), (v) => { dlg.theFillCmd = v; })}
          {radio('cmd', FillCmd.FILL_GROWTH, dlg.theFillCmd, t('calc.growth'), (v) => { dlg.theFillCmd = v; })}
          {radio('cmd', FillCmd.FILL_DATE, dlg.theFillCmd, t('calc.dateSeries'), (v) => { dlg.theFillCmd = v; })}
          {radio('cmd', FillCmd.FILL_AUTO, dlg.theFillCmd, t('calc.autoFill'), (v) => { dlg.theFillCmd = v; })}
        </fieldset>
        <fieldset disabled={!dlg.IsTimeUnitEnabled()}><legend>{t('calc.timeUnit')}</legend>
          {radio('unit', FillDateCmd.FILL_DAY, dlg.theFillDateCmd, t('calc.day'), (v) => { dlg.theFillDateCmd = v; })}
          {radio('unit', FillDateCmd.FILL_WEEKDAY, dlg.theFillDateCmd, t('calc.weekday'), (v) => { dlg.theFillDateCmd = v; })}
          {radio('unit', FillDateCmd.FILL_MONTH, dlg.theFillDateCmd, t('calc.month'), (v) => { dlg.theFillDateCmd = v; })}
          {radio('unit', FillDateCmd.FILL_YEAR, dlg.theFillDateCmd, t('calc.year'), (v) => { dlg.theFillDateCmd = v; })}
        </fieldset>
      </div>
      <Field label={t('calc.startValue')}><input data-testid="fill-start" value={dlg.maStartVal} disabled={!dlg.mbStartEnabled} aria-invalid={wrong === 'start' || undefined} onChange={(e) => { dlg.maStartVal = e.target.value; rerender(); }} autoFocus /></Field>
      <Field label={t('calc.endValue')}><input data-testid="fill-end" value={dlg.maEndVal} disabled={!dlg.IsIncrementEnabled()} aria-invalid={wrong === 'end' || undefined} onChange={(e) => { dlg.maEndVal = e.target.value; rerender(); }} /></Field>
      <Field label={t('calc.increment')}><input data-testid="fill-increment" value={dlg.maIncrement} disabled={!dlg.IsIncrementEnabled()} aria-invalid={wrong === 'increment' || undefined} onChange={(e) => { dlg.maIncrement = e.target.value; rerender(); }} /></Field>
    </Form>
  );
}

/** The distributions in the order of randomnumbergenerator.ui's list. */
const DISTRIBUTIONS: [number, string][] = [
  [DIST_UNIFORM, 'calc.rng.uniform'], [DIST_UNIFORM_INTEGER, 'calc.rng.uniformInteger'], [DIST_NORMAL, 'calc.rng.normal'], [DIST_CAUCHY, 'calc.rng.cauchy'],
  [DIST_BERNOULLI, 'calc.rng.bernoulli'], [DIST_BINOMIAL, 'calc.rng.binomial'], [DIST_CHI_SQUARED, 'calc.rng.chiSquared'], [DIST_GEOMETRIC, 'calc.rng.geometric'],
  [DIST_NEGATIVE_BINOMIAL, 'calc.rng.negativeBinomial'], [DIST_POISSON, 'calc.rng.poisson'],
];
const PARAMETER_LABELS: Record<string, string> = {
  'Minimum': 'calc.rng.minimum', 'Maximum': 'calc.rng.maximum', 'Mean': 'calc.rng.mean', 'Standard Deviation': 'calc.rng.standardDeviation',
  'Median': 'calc.rng.median', 'Sigma': 'calc.rng.sigma', 'p Value': 'calc.rng.pValue', 'Number of Trials': 'calc.rng.trials', 'nu Value': 'calc.rng.nu',
};

/** A spin button showing value / 10^digits. */
function Spin({ s, testid, onChange }: { s: ScRngSpin; testid: string; onChange: () => void }) {
  const scale = 10 ** s.digits;
  return (
    <input type="number" data-testid={testid} step={1 / scale} min={s.min / scale} max={s.max / scale} value={s.value / scale}
      onChange={(e) => { const v = Math.round(Number(e.target.value) * scale); if (Number.isFinite(v)) { s.value = Math.min(s.max, Math.max(s.min, v)); onChange(); } }} />
  );
}

/** SID_RANDOM_NUMBER_GENERATOR_DIALOG */
function RandomNumbers({ c }: { c: Controller }) {
  const ref = useRef<ScRandomNumberGeneratorDialog | null>(null);
  if (!ref.current) ref.current = new ScRandomNumberGeneratorDialog(c.view.GetViewData());
  const dlg = ref.current;
  const [, setTick] = useState(0);
  const rerender = () => setTick((n) => n + 1);
  const apply = () => { dlg.ApplyClicked(); c.notify(); };
  return (
    <Modal c={c} title={t('calc.rng.title')}>
      <form className="calc-dialog" onSubmit={(e) => { e.preventDefault(); dlg.OkClicked(); c.setDialog(null); c.notify(); }}>
        <Field label={t('calc.rng.cellRange')}><input data-testid="rng-range" value={dlg.maInputRangeText} aria-invalid={!dlg.mbInputValid || undefined} onChange={(e) => { dlg.maInputRangeText = e.target.value; dlg.InputRangeModified(); rerender(); }} /></Field>
        <Field label={t('calc.rng.distribution')}>
          <select data-testid="rng-distribution" value={dlg.mnDistribution} onChange={(e) => { dlg.mnDistribution = Number(e.target.value); dlg.DistributionChanged(); rerender(); }}>
            {DISTRIBUTIONS.map(([id, key]) => <option key={id} value={id}>{t(key)}</option>)}
          </select>
        </Field>
        <Field label={t(PARAMETER_LABELS[dlg.mxParameter1Value.label] ?? 'calc.rng.minimum')}><Spin s={dlg.mxParameter1Value} testid="rng-p1" onChange={() => { dlg.Parameter1ValueModified(); rerender(); }} /></Field>
        {dlg.mxParameter2Value.visible && <Field label={t(PARAMETER_LABELS[dlg.mxParameter2Value.label] ?? 'calc.rng.maximum')}><Spin s={dlg.mxParameter2Value} testid="rng-p2" onChange={() => { dlg.Parameter2ValueModified(); rerender(); }} /></Field>}
        <fieldset><legend>{t('calc.options')}</legend>
          <label className="check"><input type="checkbox" checked={dlg.mbEnableSeed} onChange={(e) => { dlg.mbEnableSeed = e.target.checked; rerender(); }} /> {t('calc.rng.enableSeed')}</label>
          <Field label={t('calc.rng.seed')}><input type="number" data-testid="rng-seed" min={0} max={4294967295} disabled={!dlg.mbEnableSeed} value={dlg.mnSeed} onChange={(e) => { dlg.mnSeed = Math.max(0, Math.trunc(Number(e.target.value) || 0)); rerender(); }} /></Field>
          <label className="check"><input type="checkbox" checked={dlg.mbEnableRounding} onChange={(e) => { dlg.mbEnableRounding = e.target.checked; rerender(); }} /> {t('calc.rng.enableRounding')}</label>
          <Field label={t('calc.rng.decimalPlaces')}><input type="number" data-testid="rng-decimals" min={1} max={255} disabled={!dlg.mbEnableRounding} value={dlg.mnDecimalPlaces} onChange={(e) => { dlg.mnDecimalPlaces = Math.min(255, Math.max(1, Math.trunc(Number(e.target.value) || 1))); rerender(); }} /></Field>
        </fieldset>
        <footer>
          <button type="button" disabled={!dlg.mbInputValid} onClick={apply}>{t('calc.rng.apply')}</button>
          <span className="spacer" />
          <button type="button" onClick={() => c.setDialog(null)}>{t('common.close')}</button>
          <button type="submit" className="primary" disabled={!dlg.mbInputValid}>{t('common.ok')}</button>
        </footer>
      </form>
    </Modal>
  );
}

export function SheetDialogs({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'insertsheet': return <InsertSheet c={c} bFromFile={false} />;
    case 'insertsheetfile': return <InsertSheet c={c} bFromFile />;
    case 'appendsheet': return <AppendSheet c={c} />;
    case 'gototab': return <GoToSheet c={c} />;
    case 'filltable': return <FillSheets c={c} />;
    case 'fillseries': return <FillSeries c={c} />;
    case 'randomnumber': return <RandomNumbers c={c} />;
    default: return null;
  }
}
