// The Data menu's dialogs: Standard Filter (sc/uiconfig/scalc/ui/standardfilterdialog.ui,
// ScFilterDlg), Define Database Range (definedatabaserangedialog.ui, ScDbNameDlg) and Select
// Database Range (selectrange.ui, ScSelEntryDlg). Subtotals and Validity follow in this file.
import { useState, type FormEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Actions, Field, Modal, Panel, Tabs } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { filterColorName } from './AutoFilterPopup.tsx';
import { ScColToAlpha, ScRange, ScRefFlags } from '@lo/sc/inc/address.ts';
import { ScGetDBMode, ScGetDBSelection, ScQueryConnect, ScQueryOp, ScSubTotalFunc } from '@lo/sc/inc/global.ts';
import { ScQueryEntry } from '@lo/sc/inc/queryentry.ts';
import type { ScQueryParam } from '@lo/sc/inc/queryparam.ts';
import { ScFilterEntries, type ScTypedStrData } from '@lo/sc/inc/filterentries.ts';
import { SearchType } from '@lo/unotools/source/i18n/textsearch.ts';
import { ScDBData, STR_DB_LOCAL_NONAME } from '@lo/sc/source/core/tool/dbdata.ts';
import { ScRangeDataType } from '@lo/sc/source/core/tool/rangenam.ts';
import { ScDBDocFunc } from '@lo/sc/source/ui/docshell/dbdocfun.ts';
import { ScAddress } from '@lo/sc/inc/address.ts';
import {
  ScCondDateFormatEntry, ScCondFormatDateType, ScCondFormatEntry, ScConditionMode, ScConditionalFormat, ScFormatEntryType, type ScFormatEntry,
} from '@lo/sc/source/core/data/conditio.ts';
import {
  ScAxisPosition, ScColorScaleEntry, ScColorScaleEntryType, ScColorScaleFormat, ScDataBarFormat, ScDataBarFormatData, ScIconSetFormat,
  ScIconSetFormatData, ScIconSetType,
} from '@lo/sc/source/core/data/colorscale.ts';
import { IsNumberFormat } from '@lo/svl/source/numbers/zforlist.ts';
import { FormulaGrammar } from '@lo/include/formula/grammar.ts';
import type { ScDocument } from '@lo/sc/source/core/data/document.ts';
import { IsStyleProtected } from '@lo/sc/source/ui/view/tabvwsha.ts';
import { CellStyleDialog, StylePreview, cellStyles } from './StyleDialogs.tsx';
import { iconSetURL } from '../iconsets.ts';
import { ScRangeList } from '@lo/sc/inc/rangelst.ts';
import { ScDocFunc } from '@lo/sc/source/ui/docshell/docfunc.ts';
import { ScValidationData, ScValidationMode, ScValidErrorStyle, TableValidationVisibility } from '@lo/sc/source/core/data/validat.ts';
import { ocSep } from '@lo/include/formula/opcode.ts';
import { FormulaCompiler } from '@lo/formula/source/core/api/FormulaCompiler.ts';
import { svString } from '@lo/formula/source/core/api/token.ts';

/** A dialog with a form; submit returns false to stay open. */
export function FormDialog({ c, title, children, onSubmit, wide, ok, onCancel }: { c: Controller; title: string; children: ReactNode; onSubmit: (f: FormData) => boolean | void; wide?: boolean; ok?: string; onCancel?: () => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (onSubmit(new FormData(e.currentTarget)) === false) return;
    c.setDialog(null);
    c.notify();
  };
  return (
    <Modal c={c} title={title} wide={wide}>
      <form onSubmit={submit} onReset={() => { onCancel?.(); }} className="calc-dialog">
        {children}
        <Actions c={c} ok={ok} />
      </form>
    </Modal>
  );
}

const Check = ({ name, label, checked, onChange }: { name: string; label: string; checked?: boolean; onChange?: (b: boolean) => void }) => (
  <label className="check"><input type="checkbox" name={name} defaultChecked={checked} onChange={(e) => onChange?.(e.target.checked)} /> {label}</label>
);

/** The conditions of the standard filter in the order of its list (ScFilterDlg's condition box). */
const CONDITIONS: [ScQueryOp, string][] = [
  [ScQueryOp.SC_EQUAL, '='], [ScQueryOp.SC_LESS, '<'], [ScQueryOp.SC_GREATER, '>'], [ScQueryOp.SC_LESS_EQUAL, '<='], [ScQueryOp.SC_GREATER_EQUAL, '>='],
  [ScQueryOp.SC_NOT_EQUAL, '<>'], [ScQueryOp.SC_TOPVAL, 'calc.condLargest'], [ScQueryOp.SC_BOTVAL, 'calc.condSmallest'], [ScQueryOp.SC_TOPPERC, 'calc.condLargestPercent'],
  [ScQueryOp.SC_BOTPERC, 'calc.condSmallestPercent'], [ScQueryOp.SC_CONTAINS, 'calc.condContains'], [ScQueryOp.SC_DOES_NOT_CONTAIN, 'calc.condNotContains'],
  [ScQueryOp.SC_BEGINS_WITH, 'calc.condBeginsWith'], [ScQueryOp.SC_DOES_NOT_BEGIN_WITH, 'calc.condNotBeginsWith'], [ScQueryOp.SC_ENDS_WITH, 'calc.condEndsWith'],
  [ScQueryOp.SC_DOES_NOT_END_WITH, 'calc.condNotEndsWith'],
];
const condLabel = (s: string) => (s.startsWith('calc.') ? t(s) : s);
/** The conditions on a colour (ScFilterDlg's Font color and Background color). */
const COLOR_CONDITIONS = [['text', 'calc.fontColor'], ['background', 'calc.filterBackgroundColor']] as const;
const QUERY_ROWS = 4;

interface FilterRow { field: string; op: ScQueryOp | 'text' | 'background'; value: string; connect: number }

/** The entries of a column for the value boxes (ScFilterDlg::UpdateValueList), each text once. */
export function filterValues(rDoc: ScDocument, nCol: number, nRow1: number, nRow2: number, nTab: number): ScTypedStrData[] {
  const e = new ScFilterEntries();
  rDoc.FetchTable(nTab)?.GetFilterEntries(nCol, nRow1, nRow2, e, true);
  const seen = new Set<string>(['']);
  return e.maStrData.filter((d) => !seen.has(d.GetString()) && !!seen.add(d.GetString()));
}

/** The first conditions of a query as rows of the dialog. fnValue: the text of a number. */
export function filterRowsOf(aParam: ScQueryParam, nRows: number, fnValue: (nField: number, fVal: number) => string = (_, f) => String(f)): FilterRow[] {
  return Array.from({ length: nRows }, (_, i) => {
    const e = aParam.GetEntry(i);
    if (!e.bDoQuery) return { field: '', op: ScQueryOp.SC_EQUAL, value: '', connect: ScQueryConnect.SC_AND };
    if (e.IsQueryByTextColor() || e.IsQueryByBackgroundColor()) return { field: String(e.nField), op: e.IsQueryByTextColor() ? 'text' as const : 'background' as const, value: e.GetQueryItem().maColor, connect: e.eConnect };
    const item = e.GetQueryItem();
    const value = e.IsQueryByEmpty() ? t('calc.filterEmpty') : e.IsQueryByNonEmpty() ? t('calc.filterNotEmpty') : item.meType === ScQueryEntry.ByValue ? fnValue(e.nField, item.mfVal) : item.maString;
    return { field: String(e.nField), op: e.eOp, value, connect: e.eConnect };
  });
}

/** Sets the conditions from the dialog's rows (GetOutputItem); the entries must be cleared. */
export function readFilterRows(f: FormData, p: ScQueryParam, nRows: number): void {
  for (let i = 0; i < nRows; i++) {
    const field = String(f.get(`field${i}`) ?? '');
    if (field === '') break; // the conditions after an empty field are off (ScFilterDlg)
    const rEntry = p.GetEntry(i);
    rEntry.bDoQuery = true;
    rEntry.nField = parseInt(field, 10);
    rEntry.eConnect = i > 0 && f.get(`connect${i}`) === 'or' ? ScQueryConnect.SC_OR : ScQueryConnect.SC_AND;
    const value = String(f.get(`value${i}`) ?? ''), op = String(f.get(`op${i}`));
    if (op === 'text') { rEntry.SetQueryByTextColor(value); continue; }
    if (op === 'background') { rEntry.SetQueryByBackgroundColor(value); continue; }
    rEntry.eOp = Number(op) as ScQueryOp;
    if (value === t('calc.filterEmpty')) rEntry.SetQueryByEmpty();
    else if (value === t('calc.filterNotEmpty')) rEntry.SetQueryByNonEmpty();
    else {
      const rItem = rEntry.GetQueryItem();
      rItem.maString = value;
      rItem.meType = ScQueryEntry.ByString;
      rItem.mfVal = 0;
    }
  }
}

/** The rows of conditions of the filter dialogs: operator, field name, condition and value.
    colors: also offer the conditions on a colour; nConditions: only the first of the list. */
export function FilterRows({ cols, entries, values, colors, nConditions }: {
  cols: { n: number; label: string }[]; entries: FilterRow[]; values: (nCol: number) => string[]; colors?: (nCol: number, bText: boolean) => string[]; nConditions?: number;
}) {
  const [fields, setFields] = useState(entries.map((e) => e.field));
  const [ops, setOps] = useState(entries.map((e) => String(e.op)));
  return (
    <div className="filter-rows" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto 1fr', gap: '4px 8px', alignItems: 'center' }}>
      <span>{t('calc.operator')}</span><span>{t('calc.fieldName')}</span><span>{t('calc.condition')}</span><span>{t('calc.value')}</span>
      {entries.map((e, i) => {
        const enabled = i === 0 || fields[i - 1] !== '';
        const field = fields[i] ?? '';
        return [
          i === 0 ? <span key={`c${i}`} /> : (
            <select key={`c${i}`} name={`connect${i}`} defaultValue={e.connect === ScQueryConnect.SC_OR ? 'or' : 'and'} disabled={!enabled} aria-label={t('calc.operator')}>
              <option value="and">{t('calc.and')}</option><option value="or">{t('calc.or')}</option>
            </select>
          ),
          <select key={`f${i}`} name={`field${i}`} value={field} disabled={!enabled} aria-label={t('calc.fieldName')} data-testid={`filter-field${i}`}
            onChange={(ev) => setFields((fs) => fs.map((x, j) => (j === i ? ev.target.value : x)))}>
            <option value="">{t('calc.none')}</option>
            {cols.map((col) => <option key={col.n} value={col.n}>{col.label}</option>)}
          </select>,
          <select key={`o${i}`} name={`op${i}`} value={ops[i]} disabled={!enabled || field === ''} aria-label={t('calc.condition')} data-testid={`filter-op${i}`}
            onChange={(ev) => setOps((os) => os.map((x, j) => (j === i ? ev.target.value : x)))}>
            {(nConditions ? CONDITIONS.slice(0, nConditions) : CONDITIONS).map(([op, s]) => <option key={op} value={op}>{condLabel(s)}</option>)}
            {colors && COLOR_CONDITIONS.map(([op, s]) => <option key={op} value={op}>{t(s)}</option>)}
          </select>,
          colors && field !== '' && (ops[i] === 'text' || ops[i] === 'background') ? (
            <select key={`vc${i}${ops[i]}${field}`} name={`value${i}`} defaultValue={e.field === field && e.op === ops[i] ? e.value : undefined} disabled={!enabled} aria-label={t('calc.value')} data-testid={`filter-value${i}`}>
              {[...new Set([...(e.field === field && e.op === ops[i] ? [e.value] : []), ...colors(parseInt(field, 10), ops[i] === 'text')])].map((x) => <option key={x} value={x}>{filterColorName(x, ops[i] === 'text')}</option>)}
            </select>
          ) : <span key={`v${i}`}>
            <input name={`value${i}`} defaultValue={typeof e.op === 'string' ? '' : e.value} list={`filter-values${i}`} disabled={!enabled || field === ''} aria-label={t('calc.value')} data-testid={`filter-value${i}`} />
            <datalist id={`filter-values${i}`}>
              <option value={t('calc.filterEmpty')} /><option value={t('calc.filterNotEmpty')} />
              {field !== '' && values(parseInt(field, 10)).map((s) => <option key={s} value={s} />)}
            </datalist>
          </span>,
        ];
      })}
    </div>
  );
}

/** Data > More Filters > Advanced Filter (ScSpecialFilterDlg): the criteria read from a range of cells. */
function AdvancedFilter({ c }: { c: Controller }) {
  const view = c.view;
  const rDoc = c.sh.GetDocument();
  const nTab = view.GetViewData().GetTabNo();
  const [pDBData] = useState(() => view.GetDBData(false, ScGetDBMode.SC_DB_MAKE, ScGetDBSelection.RowDown));
  const [aParam] = useState(() => pDBData!.GetQueryParam());
  const [copy, setCopy] = useState(!aParam.bInplace);
  const [area, setArea] = useState(() => pDBData?.GetAdvancedQuerySource()?.Format(rDoc, ScRefFlags.RANGE_ABS_3D) ?? '');
  // the named ranges marked as filters (ScRangeData::Type::Criteria)
  const names = [...(rDoc.GetRangeName() ?? [])].filter((d) => d.HasType(ScRangeDataType.Criteria)).map((d) => ({ name: d.GetName(), symbol: d.GetSymbol() }));
  if (!pDBData) return null;
  return (
    <FormDialog c={c} title={t('calc.advancedFilter')} onCancel={() => c.sh.CancelAutoDBRange(nTab)} onSubmit={(f) => {
      const invalid = (s: string) => { c.setMessage(t('calc.invalidReference', { name: s })); return false as const; };
      const p = pDBData.GetQueryParam();
      p.bInplace = !copy;
      p.nDestTab = p.nDestCol = p.nDestRow = 0;
      if (copy) {
        const sDest = String(f.get('dest') ?? ''), aDest = new ScRange(0, 0, nTab);
        if (!(aDest.ParseAny(sDest, rDoc) & ScRefFlags.VALID)) return invalid(sDest);
        p.nDestTab = aDest.aStart.Tab();
        p.nDestCol = aDest.aStart.Col();
        p.nDestRow = aDest.aStart.Row();
      }
      const theFilterArea = new ScRange(0, 0, nTab);
      if (!(theFilterArea.Parse(area, rDoc) & ScRefFlags.VALID)) return invalid(area);
      p.bHasHeader = true; //  special filter always needs column headers
      p.bByRow = true;
      p.bCaseSens = f.get('case') === 'on';
      p.eSearchType = f.get('regex') === 'on' ? SearchType.Regexp : SearchType.Normal;
      p.bDuplicate = f.get('unique') !== 'on';
      p.bDestPers = f.get('persistent') === 'on';
      p.nTab = nTab;
      if (!rDoc.CreateQueryParam(theFilterArea, p)) { c.setMessage(t('calc.invalidQueryArea')); return false; }
      view.Query(p, theFilterArea, true);
    }}>
      <Field label={t('calc.readCriteriaFrom')}><input name="area" value={area} onChange={(e) => setArea(e.target.value)} data-testid="filter-area" list="filter-areas" /></Field>
      <datalist id="filter-areas">{names.map((n) => <option key={n.name} value={n.symbol}>{n.name}</option>)}</datalist>
      <fieldset><legend>{t('calc.options')}</legend>
        <div className="grid2">
          <Check name="case" label={t('calc.caseSensitive')} checked={aParam.bCaseSens} />
          <Check name="regex" label={t('calc.regularExpressions')} checked={aParam.eSearchType === SearchType.Regexp} />
          <Check name="unique" label={t('calc.noDuplications')} checked={!aParam.bDuplicate} />
          <label className="check"><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> {t('calc.copyResultsTo')}</label>
          <Check name="persistent" label={t('calc.keepFilterCriteria')} checked={aParam.bDestPers} />
        </div>
        {copy && <Field label={t('calc.copyResultsTo')}><input name="dest" defaultValue={aParam.bInplace ? '' : new ScRange(aParam.nDestCol, aParam.nDestRow, aParam.nDestTab).Format(rDoc, ScRefFlags.RANGE_ABS_3D)} /></Field>}
      </fieldset>
    </FormDialog>
  );
}

/** Data > More Filters > Standard Filter (ScFilterDlg): up to four conditions on the database
    range of the selection, with the options. */
function StandardFilter({ c }: { c: Controller }) {
  const view = c.view;
  const rDoc = c.sh.GetDocument();
  const nTab = view.GetViewData().GetTabNo();
  const [pDBData] = useState(() => view.GetDBData(false, ScGetDBMode.SC_DB_MAKE, ScGetDBSelection.RowDown));
  const [aParam] = useState(() => pDBData!.GetQueryParam());
  const [header, setHeader] = useState(aParam.bHasHeader);
  const [copy, setCopy] = useState(!aParam.bInplace);

  const cols: { n: number; label: string }[] = [];
  for (let nCol = aParam.nCol1; nCol <= aParam.nCol2; nCol++) {
    const h = header ? rDoc.GetString(nCol, aParam.nRow1, nTab) : '';
    cols.push({ n: nCol, label: h || `${t('calc.column')} ${ScColToAlpha(nCol)}` });
  }
  const values = (nCol: number) => filterValues(rDoc, nCol, aParam.nRow1 + (header ? 1 : 0), aParam.nRow2, nTab);
  /** The colours of a column, as the value boxes offer them. */
  const colors = (nCol: number, bText: boolean): string[] => {
    const e = new ScFilterEntries();
    rDoc.FetchTable(nTab)?.GetFilterEntries(nCol, aParam.nRow1 + (header ? 1 : 0), aParam.nRow2, e, true);
    return bText ? e.getTextColors() : e.getBackgroundColors();
  };
  const entries = filterRowsOf(aParam, QUERY_ROWS);
  if (!pDBData) return null;

  return (
    <FormDialog c={c} title={t('calc.standardFilter')} wide onCancel={() => c.sh.CancelAutoDBRange(nTab)} onSubmit={(f) => {
      const p = pDBData.GetQueryParam();
      for (let i = 0; i < p.GetEntryCount(); i++) p.GetEntry(i).Clear();
      readFilterRows(f, p, QUERY_ROWS);
      p.bHasHeader = header;
      p.bCaseSens = f.get('case') === 'on';
      p.eSearchType = f.get('regex') === 'on' ? SearchType.Regexp : SearchType.Normal;
      p.bDuplicate = f.get('unique') !== 'on';
      p.bInplace = !copy;
      p.bDestPers = f.get('persistent') === 'on';
      if (copy) {
        const aDest = new ScRange(0, 0, nTab);
        if (!(aDest.ParseAny(String(f.get('dest') ?? ''), rDoc) & ScRefFlags.VALID)) {
          c.setMessage(t('calc.invalidReference', { name: String(f.get('dest') ?? '') }));
          return false;
        }
        p.nDestTab = aDest.aStart.Tab();
        p.nDestCol = aDest.aStart.Col();
        p.nDestRow = aDest.aStart.Row();
      }
      pDBData.SetHeader(header);
      view.Query(p, null, true);
    }}>
      <fieldset><legend>{t('calc.filterCriteria')}</legend>
        <FilterRows cols={cols} entries={entries} values={(n) => values(n).map((d) => d.GetString())} colors={colors} />
      </fieldset>
      <fieldset><legend>{t('calc.options')}</legend>
        <div className="grid2">
          <Check name="case" label={t('calc.caseSensitive')} checked={aParam.bCaseSens} />
          <label className="check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> {t('calc.rangeHasHeaders')}</label>
          <Check name="regex" label={t('calc.regularExpressions')} checked={aParam.eSearchType === SearchType.Regexp} />
          <Check name="unique" label={t('calc.noDuplications')} checked={!aParam.bDuplicate} />
          <label className="check"><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> {t('calc.copyResultsTo')}</label>
          <Check name="persistent" label={t('calc.keepFilterCriteria')} checked={aParam.bDestPers} />
        </div>
        {copy && <Field label={t('calc.copyResultsTo')}><input name="dest" defaultValue={aParam.bInplace ? '' : new ScRange(aParam.nDestCol, aParam.nDestRow, aParam.nDestTab).Format(rDoc, ScRefFlags.RANGE_ABS_3D)} /></Field>}
      </fieldset>
    </FormDialog>
  );
}

/** Data > Define Range (ScDbNameDlg): named database ranges, added, modified and deleted. */
function DefineDB({ c }: { c: Controller }) {
  const view = c.view;
  const rDoc = c.sh.GetDocument();
  const rDBs = rDoc.GetDBCollection().getNamedDBs();
  const [, force] = useState(0);
  const [aSel] = useState(() => view.GetViewData().GetSimpleArea().rRange);
  const names = [...rDBs].map((p) => p.GetName());
  const [name, setName] = useState('');
  const existing = rDBs.findByUpperName(name.toUpperCase());
  const [range, setRange] = useState(() => aSel.Format(rDoc, ScRefFlags.RANGE_ABS_3D));
  const [header, setHeader] = useState(true);
  const pick = (n: string) => {
    setName(n);
    const p = rDBs.findByUpperName(n.toUpperCase());
    if (p) { setRange(p.GetArea().Format(rDoc, ScRefFlags.RANGE_ABS_3D)); setHeader(p.HasHeader()); }
  };
  const parse = (): ScRange | null => {
    const r = new ScRange();
    return r.Parse(range, rDoc) & ScRefFlags.VALID ? r : null;
  };
  const addModify = () => {
    const r = parse();
    if (!name || !/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) || name === STR_DB_LOCAL_NONAME) { c.setMessage(t('calc.invalidName')); return; }
    if (!r) { c.setMessage(t('calc.invalidReference')); return; }
    const aFunc = new ScDBDocFunc(c.sh);
    if (existing) {
      const pNew = new ScDBData(existing.GetName(), existing);
      pNew.MoveTo(r.aStart.Tab(), r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row());
      pNew.SetHeader(header);
      aFunc.ModifyDBData(pNew);
    } else if (aFunc.AddDBRange(name, r)) {
      const p = rDBs.findByUpperName(name.toUpperCase());
      p?.SetHeader(header);
    }
    force((n) => n + 1);
    c.notify();
  };
  return (
    <FormDialog c={c} title={t('calc.defineDBRange')} onSubmit={() => { if (name && !existing) addModify(); }}>
      <Field label={t('calc.name')}><input value={name} list="db-names" onChange={(e) => pick(e.target.value)} data-testid="db-name" /></Field>
      <datalist id="db-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
      <select size={6} value={existing ? existing.GetName() : ''} onChange={(e) => pick(e.target.value)} aria-label={t('calc.name')}>
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      <Field label={t('calc.range')}><input value={range} onChange={(e) => setRange(e.target.value)} data-testid="db-range" /></Field>
      <label className="check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> {t('calc.rangeHasHeaders')}</label>
      <div className="row">
        <button type="button" onClick={addModify}>{existing ? t('calc.modify') : t('calc.add')}</button>
        <button type="button" disabled={!existing} onClick={() => { new ScDBDocFunc(c.sh).DeleteDBRange(name); setName(''); force((n) => n + 1); c.notify(); }}>{t('calc.delete')}</button>
      </div>
    </FormDialog>
  );
}

/** Data > Select Range (ScSelEntryDlg): selects a named database range (GotoDBArea). */
function SelectDB({ c }: { c: Controller }) {
  const rDBs = c.sh.GetDocument().GetDBCollection().getNamedDBs();
  const names = [...rDBs].map((p) => p.GetName());
  return (
    <FormDialog c={c} title={t('calc.selectDBRange')} onSubmit={(f) => {
      const p = rDBs.findByName(String(f.get('db') ?? ''));
      if (!p) return false;
      const r = p.GetArea();
      if (r.aStart.Tab() !== c.view.GetViewData().GetTabNo()) c.view.SetTabNo(r.aStart.Tab());
      c.view.MarkRange(r, false);
      c.view.SetCursor(r.aStart.Col(), r.aStart.Row());
    }}>
      <select name="db" size={8} defaultValue={names[0]} aria-label={t('calc.selectDBRange')}>
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </FormDialog>
  );
}

/** The Allow list of the Criteria page (ScTPValidationValue): the mode, and for List whether the
    source is a cell range (Cell range) or entries (List). */
const ALLOW: [string, ScValidationMode, 'range' | 'list' | null][] = [
  ['calc.validAny', ScValidationMode.SC_VALID_ANY, null], ['calc.validWhole', ScValidationMode.SC_VALID_WHOLE, null], ['calc.validDecimal', ScValidationMode.SC_VALID_DECIMAL, null],
  ['calc.validDate', ScValidationMode.SC_VALID_DATE, null], ['calc.validTime', ScValidationMode.SC_VALID_TIME, null], ['calc.validRange', ScValidationMode.SC_VALID_LIST, 'range'],
  ['calc.validList', ScValidationMode.SC_VALID_LIST, 'list'], ['calc.validTextLen', ScValidationMode.SC_VALID_TEXTLEN, null], ['calc.validCustom', ScValidationMode.SC_VALID_CUSTOM, null],
];
/** The Data list (the condition) of the Criteria page. */
const VALID_CONDITIONS: [ScConditionMode, string][] = [
  [ScConditionMode.Equal, 'calc.condEqual'], [ScConditionMode.Less, 'calc.condLess'], [ScConditionMode.Greater, 'calc.condGreater'], [ScConditionMode.EqLess, 'calc.condEqLess'],
  [ScConditionMode.EqGreater, 'calc.condEqGreater'], [ScConditionMode.NotEqual, 'calc.condNotEqual'], [ScConditionMode.Between, 'calc.condBetween'], [ScConditionMode.NotBetween, 'calc.condNotBetween'],
];

/** The entries of a list formula, one per line ("a";"b" -> a, b), or null if it is no list of strings (ScTPValidationValue::lclGetStringListFromFormula). */
function listEntries(pData: ScValidationData): string[] | null {
  const pArr = pData.GetFormula1();
  if (!pArr) return null;
  const out: string[] = [];
  for (const t of pArr.GetArray()) {
    if (t.GetOpCode() === ocSep) continue;
    if (t.GetType() !== svString) return null;
    out.push(t.GetString());
  }
  return out;
}

/** Data > Validity (ScValidationDlg): Criteria, Input Help and Error Alert of the selection. */
function Validation({ c }: { c: Controller }) {
  const v = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const aCursorPos = new ScAddress(v.GetCurX(), v.GetCurY(), v.GetTabNo());
  const [pOld] = useState(() => rDoc.GetValidationEntry(rDoc.GetAttr(aCursorPos.Col(), aCursorPos.Row(), aCursorPos.Tab(), 'ATTR_VALIDDATA')));
  const [tab, setTab] = useState('criteria');
  const initAllow = (() => {
    if (!pOld) return 0;
    const m = pOld.GetDataMode();
    if (m === ScValidationMode.SC_VALID_LIST) return listEntries(pOld) ? 6 : 5;
    return ALLOW.findIndex((a) => a[1] === m);
  })();
  const [allow, setAllow] = useState(initAllow);
  const [op, setOp] = useState<ScConditionMode>(pOld ? pOld.GetOperation() : ScConditionMode.Between);
  const expr = (n: 0 | 1) => (pOld && (n === 0 || pOld.HasSecondExpression()) ? pOld.GetExpression(aCursorPos, n) : '');
  const [input] = useState(() => pOld?.GetInput() ?? { bShow: true, aTitle: '', aMsg: '' });
  const [err] = useState(() => pOld?.GetErrMsg() ?? { bShow: true, aTitle: '', aMsg: '', eStyle: ScValidErrorStyle.SC_VALERR_STOP });
  const eMode = ALLOW[allow]![1];
  const source = ALLOW[allow]![2];
  const hasOp = eMode !== ScValidationMode.SC_VALID_ANY && eMode !== ScValidationMode.SC_VALID_LIST && eMode !== ScValidationMode.SC_VALID_CUSTOM;
  const two = hasOp && (op === ScConditionMode.Between || op === ScConditionMode.NotBetween);
  const sep = FormulaCompiler.GetNativeSymbol(ocSep);
  const labels = { criteria: t('calc.criteria'), input: t('calc.inputHelp'), error: t('calc.errorAlert') };
  return (
    <FormDialog c={c} title={t('calc.validity')} wide onSubmit={(f) => {
      let e1 = '', e2 = '';
      let eOp = op;
      if (source === 'list') {
        // one entry per line as a list of strings (lclGetFormulaFromStringList)
        const lines = String(f.get('entries') ?? '').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l !== '');
        e1 = lines.map((l) => `"${l.replace(/"/g, '""')}"`).join(sep);
        eOp = ScConditionMode.Equal;
      } else if (source === 'range' || eMode === ScValidationMode.SC_VALID_CUSTOM) {
        e1 = String(f.get('source') ?? '');
        eOp = eMode === ScValidationMode.SC_VALID_CUSTOM ? ScConditionMode.Direct : ScConditionMode.Equal;
      } else if (hasOp) {
        e1 = String(f.get('min') ?? '');
        if (two) e2 = String(f.get('max') ?? '');
      }
      const aData = new ScValidationData(eMode, eOp, e1, e2, rDoc, aCursorPos);
      aData.SetIgnoreBlank(f.get('blank') === 'on');
      aData.SetListType(f.get('showlist') !== 'on' ? TableValidationVisibility.INVISIBLE : f.get('sortlist') === 'on' ? TableValidationVisibility.SORTEDASCENDING : TableValidationVisibility.UNSORTED);
      aData.SetCaseSensitive(f.get('case') === 'on');
      if (f.get('showinput') === 'on') aData.SetInput(String(f.get('inputtitle') ?? ''), String(f.get('inputmsg') ?? ''));
      else aData.ResetInput();
      if (f.get('showerror') === 'on') aData.SetError(String(f.get('errtitle') ?? ''), String(f.get('errmsg') ?? ''), Number(f.get('action')) as ScValidErrorStyle);
      else aData.ResetError();
      c.view.SetValidation(aData);
    }}>
      <Tabs ids={['criteria', 'input', 'error']} labels={labels} current={tab} onChange={setTab} label={t('calc.validity')} />
      <div className="tab-pages">
        <Panel id="criteria" current={tab}>
          <Field label={t('calc.allow')}>
            <select value={allow} onChange={(e) => setAllow(Number(e.target.value))} data-testid="valid-allow">
              {ALLOW.map((a, i) => <option key={a[0]} value={i}>{t(a[0])}</option>)}
            </select>
          </Field>
          <Check name="blank" label={t('calc.allowEmpty')} checked={pOld ? pOld.IsIgnoreBlank() : true} />
          {eMode === ScValidationMode.SC_VALID_LIST && <>
            <Check name="showlist" label={t('calc.showSelectionList')} checked={pOld ? pOld.GetListType() !== TableValidationVisibility.INVISIBLE : true} />
            <Check name="sortlist" label={t('calc.sortEntries')} checked={pOld?.GetListType() === TableValidationVisibility.SORTEDASCENDING} />
            <Check name="case" label={t('calc.caseSensitive')} checked={pOld?.IsCaseSensitive()} />
          </>}
          {hasOp && <Field label={t('calc.data')}>
            <select value={op} onChange={(e) => setOp(Number(e.target.value) as ScConditionMode)} data-testid="valid-op">
              {VALID_CONDITIONS.map(([o, k]) => <option key={o} value={o}>{t(k)}</option>)}
            </select>
          </Field>}
          {hasOp && <Field label={two ? t('calc.minimum') : t('calc.value')}><input name="min" defaultValue={expr(0)} data-testid="valid-min" /></Field>}
          {two && <Field label={t('calc.maximum')}><input name="max" defaultValue={expr(1)} data-testid="valid-max" /></Field>}
          {(source === 'range' || eMode === ScValidationMode.SC_VALID_CUSTOM) && <Field label={eMode === ScValidationMode.SC_VALID_CUSTOM ? t('calc.formula') : t('calc.source')}><input name="source" defaultValue={pOld && !listEntries(pOld) ? expr(0) : ''} data-testid="valid-source" /></Field>}
          {source === 'list' && <Field label={t('calc.entries')}><textarea name="entries" rows={6} defaultValue={pOld ? (listEntries(pOld) ?? []).join('\n') : ''} data-testid="valid-entries" /></Field>}
        </Panel>
        <Panel id="input" current={tab}>
          <Check name="showinput" label={t('calc.showInputHelp')} checked={input.bShow} />
          <Field label={t('calc.title')}><input name="inputtitle" defaultValue={input.aTitle} /></Field>
          <Field label={t('calc.inputHelp')}><textarea name="inputmsg" rows={4} defaultValue={input.aMsg} /></Field>
        </Panel>
        <Panel id="error" current={tab}>
          <Check name="showerror" label={t('calc.showErrorMessage')} checked={err.bShow} />
          <Field label={t('calc.action')}>
            <select name="action" defaultValue={err.eStyle}>
              <option value={ScValidErrorStyle.SC_VALERR_STOP}>{t('calc.actionStop')}</option>
              <option value={ScValidErrorStyle.SC_VALERR_WARNING}>{t('calc.actionWarning')}</option>
              <option value={ScValidErrorStyle.SC_VALERR_INFO}>{t('calc.actionInfo')}</option>
            </select>
          </Field>
          <Field label={t('calc.title')}><input name="errtitle" defaultValue={err.aTitle} /></Field>
          <Field label={t('calc.errorMessage')}><textarea name="errmsg" rows={4} defaultValue={err.aMsg} /></Field>
        </Panel>
      </div>
    </FormDialog>
  );
}

/** The error alert of invalid input (ScValidationData::DoError's message box): Stop with OK,
    Warning and Information with OK and Cancel. */
function ValidityError({ c }: { c: Controller }) {
  const v = c.validityError;
  if (!v) return null;
  const bStop = v.err.eStyle === ScValidErrorStyle.SC_VALERR_STOP;
  return (
    <Modal c={c} title={v.err.aTitle}>
      <p role="alert" style={{ whiteSpace: 'pre-wrap' }}>{v.err.aMessage}</p>
      <footer>
        {!bStop && <button type="button" onClick={() => v.resolve(false)}>{t('common.cancel')}</button>}
        <button type="button" className="primary" autoFocus onClick={() => v.resolve(!bStop)}>{t('common.ok')}</button>
      </footer>
    </Modal>
  );
}

/** The function list of the Subtotals dialog (ScTpSubTotalGroup's function box). */
const SUBTOTAL_FUNCS: [ScSubTotalFunc, string][] = [
  [ScSubTotalFunc.SUBTOTAL_FUNC_SUM, 'calc.func.sum'], [ScSubTotalFunc.SUBTOTAL_FUNC_CNT2, 'calc.func.counta'], [ScSubTotalFunc.SUBTOTAL_FUNC_AVE, 'calc.func.average'],
  [ScSubTotalFunc.SUBTOTAL_FUNC_MAX, 'calc.func.max'], [ScSubTotalFunc.SUBTOTAL_FUNC_MIN, 'calc.func.min'], [ScSubTotalFunc.SUBTOTAL_FUNC_PROD, 'calc.subProduct'],
  [ScSubTotalFunc.SUBTOTAL_FUNC_CNT, 'calc.func.count'], [ScSubTotalFunc.SUBTOTAL_FUNC_STD, 'calc.subStdev'], [ScSubTotalFunc.SUBTOTAL_FUNC_STDP, 'calc.subStdevp'],
  [ScSubTotalFunc.SUBTOTAL_FUNC_VAR, 'calc.subVar'], [ScSubTotalFunc.SUBTOTAL_FUNC_VARP, 'calc.subVarp'],
];

/** Data > Subtotals (ScSubTotalDlg): up to three groups, each with the columns to total and a
    function, and the options. */
function SubTotals({ c }: { c: Controller }) {
  const view = c.view;
  const rDoc = c.sh.GetDocument();
  const nTab = view.GetViewData().GetTabNo();
  const [pDBData] = useState(() => view.GetDBData(true, ScGetDBMode.SC_DB_MAKE, ScGetDBSelection.RowDown));
  const [aParam] = useState(() => pDBData!.GetSubTotalParam());
  const [tab, setTab] = useState('g0');
  if (!pDBData) return null;
  const cols: { n: number; label: string }[] = [];
  for (let nCol = aParam.nCol1; nCol <= aParam.nCol2; nCol++) cols.push({ n: nCol, label: rDoc.GetString(nCol, aParam.nRow1, nTab) || `${t('calc.column')} ${ScColToAlpha(nCol)}` });
  const labels = { g0: t('calc.groupN', { n: 1 }), g1: t('calc.groupN', { n: 2 }), g2: t('calc.groupN', { n: 3 }), options: t('calc.options') };
  const apply = (f: FormData, bRemoveOnly: boolean) => {
    const p = pDBData.GetSubTotalParam();
    for (let g = 0; g < 3; g++) {
      const field = String(f.get(`group${g}`) ?? '');
      const grp = p.aGroups[g]!;
      grp.bActive = field !== '' && !bRemoveOnly;
      if (!grp.bActive) { grp.AllocSubTotals(0); continue; }
      grp.nField = parseInt(field, 10);
      const sel = cols.filter((col) => f.get(`g${g}c${col.n}`) === 'on').map((col) => col.n);
      const fn = Number(f.get(`func${g}`)) as ScSubTotalFunc;
      p.SetSubTotals(g + 1, sel, sel.map(() => fn), sel.length);
      if (!sel.length) grp.AllocSubTotals(0);
    }
    // the groups after an empty one are off (ScSubTotalDlg)
    for (let g = 0; g < 3; g++) if (!p.aGroups[g]!.bActive) for (let h = g + 1; h < 3; h++) p.aGroups[h]!.bActive = false;
    p.bRemoveOnly = bRemoveOnly;
    p.bReplace = f.get('replace') === 'on' || bRemoveOnly;
    p.bPagebreak = f.get('pagebreak') === 'on';
    p.bCaseSens = f.get('case') === 'on';
    p.bDoSort = f.get('sort') === 'on';
    p.bAscending = f.get('desc') !== 'on';
    p.bIncludePattern = f.get('formats') === 'on';
    p.bSummaryBelow = f.get('above') !== 'on';
    new ScDBDocFunc(c.sh).DoSubTotals(nTab, p, true, false);
    const r = pDBData.GetArea();
    view.MarkRange(r, false);
    const e = c.sh.GetLastError();
    if (e) { c.setMessage(e); c.sh.ClearLastError(); }
  };
  const group = (g: number) => {
    const grp = aParam.aGroups[g]!;
    const active = grp.bActive && (g === 0 || aParam.aGroups[g - 1]!.bActive);
    const checked = new Set(active ? grp.subtotals().map(([col]) => col) : []);
    return (
      <Panel id={`g${g}`} current={tab} key={g}>
        <Field label={t('calc.groupBy')}>
          <select name={`group${g}`} defaultValue={active ? String(grp.nField) : ''} data-testid={`sub-group${g}`}>
            <option value="">{t('calc.none')}</option>
            {cols.map((col) => <option key={col.n} value={col.n}>{col.label}</option>)}
          </select>
        </Field>
        <fieldset><legend>{t('calc.calculateSubtotalsFor')}</legend>
          {cols.map((col) => <Check key={col.n} name={`g${g}c${col.n}`} label={col.label} checked={checked.has(col.n)} />)}
        </fieldset>
        <Field label={t('calc.useFunction')}>
          <select name={`func${g}`} defaultValue={active && grp.nSubTotals ? grp.func(0) : ScSubTotalFunc.SUBTOTAL_FUNC_SUM} data-testid={`sub-func${g}`}>
            {SUBTOTAL_FUNCS.map(([fn, k]) => <option key={fn} value={fn}>{t(k)}</option>)}
          </select>
        </Field>
      </Panel>
    );
  };
  return (
    <Modal c={c} title={t('calc.subtotals')} wide>
      <form className="calc-dialog" onSubmit={(e) => {
        e.preventDefault();
        const bRemove = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'remove';
        apply(new FormData(e.currentTarget), bRemove);
        c.setDialog(null);
        c.notify();
      }}>
        <Tabs ids={['g0', 'g1', 'g2', 'options']} labels={labels} current={tab} onChange={setTab} label={t('calc.subtotals')} />
        <div className="tab-pages">
          {group(0)}{group(1)}{group(2)}
          <Panel id="options" current={tab}>
            <Check name="replace" label={t('calc.replaceSubtotals')} checked={aParam.bReplace} />
            <Check name="pagebreak" label={t('calc.pageBreakGroups')} checked={aParam.bPagebreak} />
            <Check name="case" label={t('calc.caseSensitive')} checked={aParam.bCaseSens} />
            <Check name="sort" label={t('calc.preSortGroups')} checked={aParam.bDoSort} />
            <Check name="desc" label={t('calc.descending')} checked={!aParam.bAscending} />
            <Check name="formats" label={t('calc.includeFormats')} checked={aParam.bIncludePattern} />
            <Check name="above" label={t('calc.summaryAbove')} checked={!aParam.bSummaryBelow} />
          </Panel>
        </div>
        <footer>
          <button type="submit" value="remove">{t('calc.removeAll')}</button>
          <button type="button" onClick={() => { c.sh.CancelAutoDBRange(nTab); c.setDialog(null); }}>{t('common.cancel')}</button>
          <button type="submit" className="primary" value="ok">{t('common.ok')}</button>
        </footer>
      </form>
    </Modal>
  );
}

/** The conditions of "Cell value is" (ScConditionFrmtEntry's operator list, in its order). */
const COND_OPS: [ScConditionMode, string][] = [
  [ScConditionMode.Equal, 'calc.cfEqual'], [ScConditionMode.Less, 'calc.cfLess'], [ScConditionMode.Greater, 'calc.cfGreater'], [ScConditionMode.EqLess, 'calc.cfEqLess'],
  [ScConditionMode.EqGreater, 'calc.cfEqGreater'], [ScConditionMode.NotEqual, 'calc.cfNotEqual'], [ScConditionMode.Between, 'calc.cfBetween'], [ScConditionMode.NotBetween, 'calc.cfNotBetween'],
  [ScConditionMode.Duplicate, 'calc.cfDuplicate'], [ScConditionMode.NotDuplicate, 'calc.cfNotDuplicate'], [ScConditionMode.Top10, 'calc.cfTop10'], [ScConditionMode.Bottom10, 'calc.cfBottom10'],
  [ScConditionMode.TopPercent, 'calc.cfTopPercent'], [ScConditionMode.BottomPercent, 'calc.cfBottomPercent'], [ScConditionMode.AboveAverage, 'calc.cfAboveAverage'],
  [ScConditionMode.BelowAverage, 'calc.cfBelowAverage'], [ScConditionMode.AboveEqualAverage, 'calc.cfAboveEqualAverage'], [ScConditionMode.BelowEqualAverage, 'calc.cfBelowEqualAverage'],
  [ScConditionMode.Error, 'calc.cfError'], [ScConditionMode.NoError, 'calc.cfNoError'], [ScConditionMode.BeginsWith, 'calc.cfBeginsWith'], [ScConditionMode.EndsWith, 'calc.cfEndsWith'],
  [ScConditionMode.ContainsText, 'calc.cfContains'], [ScConditionMode.NotContainsText, 'calc.cfNotContains'],
];
/** How many values a condition takes (ScConditionFrmtEntry::OnConditionTypeChanged). */
const condArgs = (op: ScConditionMode): number => {
  if (op === ScConditionMode.Between || op === ScConditionMode.NotBetween) return 2;
  if (op === ScConditionMode.Duplicate || op === ScConditionMode.NotDuplicate || op === ScConditionMode.AboveAverage || op === ScConditionMode.BelowAverage
    || op === ScConditionMode.AboveEqualAverage || op === ScConditionMode.BelowEqualAverage || op === ScConditionMode.Error || op === ScConditionMode.NoError) return 0;
  return 1;
};

/** The kinds of entries (the type box: All Cells with its colour formats, Cell value is,
    Formula is, Date is). */
type CondKind = 'value' | 'formula' | 'date' | 'scale2' | 'scale3' | 'databar' | 'iconset';
/** A limit of a colour scale or data bar: its type, its value or formula and its colour. */
interface ScaleRow { type: ScColorScaleEntryType; value: string; color: string }
/** A threshold of an icon set (ScIconSetFrmtDataEntry): its comparison, type (Value, Percent,
    Percentile, Formula) and value. */
interface IconRow { mode: ScConditionMode; type: number; value: string }
interface CondRow {
  id: number; kind: CondKind; op: ScConditionMode; e1: string; e2: string; style: string;
  date: ScCondFormatDateType; scale: ScaleRow[]; bar: ScDataBarFormatData; iconType: ScIconSetType; icons: IconRow[];
}

const { COLORSCALE_AUTO, COLORSCALE_MIN, COLORSCALE_MAX, COLORSCALE_PERCENTILE, COLORSCALE_VALUE, COLORSCALE_PERCENT, COLORSCALE_FORMULA } = ScColorScaleEntryType;
/** The entry types of the colscalemin/-middle/-max boxes (TypeIdMap). */
const SCALE_TYPES: [ScColorScaleEntryType, string][] = [
  [COLORSCALE_AUTO, 'calc.cfsAutomatic'], [COLORSCALE_MIN, 'calc.cfsMin'], [COLORSCALE_MAX, 'calc.cfsMax'], [COLORSCALE_PERCENTILE, 'calc.cfsPercentile'],
  [COLORSCALE_VALUE, 'calc.cfsValue'], [COLORSCALE_PERCENT, 'calc.cfsPercent'], [COLORSCALE_FORMULA, 'calc.cfsFormula'],
];
const DATE_TYPES = ['Today', 'Yesterday', 'Tomorrow', 'Last7Days', 'ThisWeek', 'LastWeek', 'NextWeek', 'ThisMonth', 'LastMonth', 'NextMonth', 'ThisYear', 'LastYear', 'NextYear'];
const ICON_SET_TYPES = ['3Arrows', '3ArrowsGray', '3Flags', '3TrafficLights1', '3TrafficLights2', '3Signs', '3Symbols', '3Symbols2', '3Smilies', '3Stars', '3Triangles',
  '3ColorSmilies', '4Arrows', '4ArrowsGray', '4RedToBlack', '4Rating', '4TrafficLights', '5Arrows', '5ArrowsGray', '5Rating', '5Quarters', '5Boxes'];
/** conditionaliconset.ui's conditionMode and listbox. */
const ICON_MODES: [ScConditionMode, string][] = [
  [ScConditionMode.Equal, '='], [ScConditionMode.Less, '<'], [ScConditionMode.Greater, '>'], [ScConditionMode.EqLess, '<='], [ScConditionMode.EqGreater, '>='], [ScConditionMode.NotEqual, '<>'],
];
const ICON_TYPES = ['calc.cfsValue', 'calc.cfsPercent', 'calc.cfsPercentile', 'calc.cfsFormula'];
const ICON_TYPE_OF: ScColorScaleEntryType[] = [COLORSCALE_VALUE, COLORSCALE_PERCENT, COLORSCALE_PERCENTILE, COLORSCALE_FORMULA];

/** convertNumberToString */
const numberText = (n: number) => String(n);
/** SvNumberFormatter::IsNumberFormat: the value of a text (0 if it is none). */
const numberOf = (s: string) => IsNumberFormat(s.trim(), 'en-US')?.value ?? 0;
/** A formula as the dialog shows it (without the formula cell's '='). */
const formulaText = (e: ScColorScaleEntry) => e.GetFormula(FormulaGrammar.GRAM_DEFAULT).replace(/^=/, '');

/** SetColorScaleEntryTypes, SetDataBarEntryTypes: a limit for the dialog. */
const scaleRow = (e: ScColorScaleEntry): ScaleRow => ({
  type: e.GetType(),
  value: e.GetType() === COLORSCALE_FORMULA ? formulaText(e) : e.GetType() >= COLORSCALE_PERCENTILE ? numberText(e.GetValue()) : '',
  color: e.GetColor(),
});
/** SetColorScaleEntry and createColorScaleEntry: a limit from the dialog. */
function scaleEntry(r: ScaleRow, rDoc: ScDocument, rPos: ScAddress): ScColorScaleEntry {
  const pEntry = new ScColorScaleEntry();
  pEntry.SetType(r.type);
  if (r.type === COLORSCALE_PERCENTILE || r.type === COLORSCALE_VALUE || r.type === COLORSCALE_PERCENT) pEntry.SetValue(numberOf(r.value));
  else if (r.type === COLORSCALE_FORMULA) pEntry.SetFormula(r.value, rDoc, rPos);
  pEntry.SetColor(r.color);
  return pEntry;
}

/** The defaults of a new entry of a kind (ScColorScale2FrmtEntry::Init, ScColorScale3FrmtEntry::Init,
    ScDataBarFrmtEntry::Init, ScIconSetFrmtEntry's IconSetTypeHdl, ScDateFrmtEntry). */
function newRow(id: number, kind: CondKind, style: string): CondRow {
  const bar = new ScDataBarFormatData();
  bar.mpLowerLimit = new ScColorScaleEntry(); bar.mpLowerLimit.SetType(COLORSCALE_AUTO);
  bar.mpUpperLimit = new ScColorScaleEntry(); bar.mpUpperLimit.SetType(COLORSCALE_AUTO);
  bar.maPositiveColor = '#2a6099';
  const r: CondRow = { id, kind, op: ScConditionMode.Equal, e1: '', e2: '', style, date: ScCondFormatDateType.TODAY, scale: [], bar, iconType: ScIconSetType.IconSet_3Arrows, icons: iconRows(ScIconSetType.IconSet_3Arrows) };
  if (kind === 'formula') r.op = ScConditionMode.Direct;
  if (kind === 'scale2') r.scale = [{ type: COLORSCALE_MIN, value: '', color: '#ffff6d' }, { type: COLORSCALE_MAX, value: '', color: '#77bc65' }];
  if (kind === 'scale3') r.scale = [{ type: COLORSCALE_MIN, value: '', color: '#ff0000' }, { type: COLORSCALE_PERCENTILE, value: '50', color: '#ffff00' }, { type: COLORSCALE_MAX, value: '', color: '#00a933' }];
  if (kind === 'databar') r.scale = [{ type: COLORSCALE_AUTO, value: '', color: '#000000' }, { type: COLORSCALE_AUTO, value: '', color: '#000000' }];
  return r;
}
/** The thresholds of a new icon set: "greater than or equal" at evenly spaced percents. */
function iconRows(eType: ScIconSetType): IconRow[] {
  const n = ScIconSetFormat.getIconSetElements(eType);
  return Array.from({ length: n }, (_, i) => ({ mode: ScConditionMode.EqGreater, type: 1, value: String(Math.round((100 * i) / n)) }));
}

/** ScCondFormatList::init: an existing entry for the dialog. */
function rowOf(id: number, e: ScFormatEntry, aSrc: ScAddress, style: string): CondRow | null {
  if (e instanceof ScCondFormatEntry) {
    const r = newRow(id, e.GetOperation() === ScConditionMode.Direct ? 'formula' : 'value', e.GetStyle());
    return { ...r, op: e.GetOperation(), e1: e.GetExpression(aSrc, 0), e2: e.HasSecondExpression() ? e.GetExpression(aSrc, 1) : '' };
  }
  if (e instanceof ScCondDateFormatEntry) return { ...newRow(id, 'date', e.GetStyleName() || style), date: e.GetDateType() };
  if (e instanceof ScColorScaleFormat) return { ...newRow(id, e.size() === 2 ? 'scale2' : 'scale3', style), scale: [...e].map(scaleRow) };
  if (e instanceof ScDataBarFormat) {
    const bar = new ScDataBarFormatData(e.GetDataBarData());
    return { ...newRow(id, 'databar', style), bar, scale: [scaleRow(bar.mpLowerLimit), scaleRow(bar.mpUpperLimit)] };
  }
  if (e instanceof ScIconSetFormat) {
    const d = e.GetIconSetData();
    const icons = d.m_Entries.map((x) => ({
      mode: x.GetMode(), type: Math.max(0, ICON_TYPE_OF.indexOf(x.GetType())),
      value: x.GetType() === COLORSCALE_FORMULA ? formulaText(x) : numberText(x.GetValue()),
    }));
    return { ...newRow(id, 'iconset', style), iconType: d.eIconSetType, icons };
  }
  return null;
}

/** The GetEntry of an entry of the dialog. */
function entryOf(r: CondRow, rDoc: ScDocument, aFirst: ScAddress, pOld: ScFormatEntry | null): ScFormatEntry {
  switch (r.kind) {
    case 'date': {
      const pNewEntry = new ScCondDateFormatEntry(rDoc);
      pNewEntry.SetDateType(r.date);
      pNewEntry.SetStyleName(r.style);
      return pNewEntry;
    }
    case 'scale2': case 'scale3': {
      const pColorScale = new ScColorScaleFormat(rDoc);
      for (const x of r.scale) pColorScale.AddEntry(scaleEntry(x, rDoc, aFirst));
      return pColorScale;
    }
    case 'databar': {
      const d = new ScDataBarFormatData(r.bar);
      d.mpLowerLimit = scaleEntry(r.scale[0]!, rDoc, aFirst);
      d.mpUpperLimit = scaleEntry(r.scale[1]!, rDoc, aFirst);
      const pDataBar = new ScDataBarFormat(rDoc);
      pDataBar.SetDataBarData(d);
      return pDataBar;
    }
    case 'iconset': {
      const pFormat = new ScIconSetFormat(rDoc);
      // the options the dialog does not show (reverse, show value, custom icons) stay
      const pData = pOld instanceof ScIconSetFormat && pOld.GetIconSetData().eIconSetType === r.iconType ? new ScIconSetFormatData(pOld.GetIconSetData()) : new ScIconSetFormatData();
      pData.eIconSetType = r.iconType;
      pData.m_Entries = r.icons.map((x) => {
        // ScIconSetFrmtDataEntry::CreateEntry
        const pEntry = new ScColorScaleEntry();
        pEntry.SetValue(numberOf(x.value));
        pEntry.SetType(ICON_TYPE_OF[x.type]!);
        if (x.type === 3) pEntry.SetFormula(x.value, rDoc, aFirst);
        pEntry.SetMode(x.mode);
        return pEntry;
      });
      pFormat.SetIconSetData(pData);
      return pFormat;
    }
    default: {
      const n = r.op === ScConditionMode.Direct ? 1 : condArgs(r.op);
      return new ScCondFormatEntry(r.op, n >= 1 ? r.e1 : '', n >= 2 ? r.e2 : '', rDoc, aFirst, r.style);
    }
  }
}

/** The kind a Format > Conditional command opens the dialog with (condformat::dialog). */
export type CondFormatDialogType = 'condition' | 'colorscale' | 'databar' | 'iconset' | 'date';
const KIND_OF_TYPE: Record<CondFormatDialogType, CondKind> = { condition: 'value', colorscale: 'scale3', databar: 'databar', iconset: 'iconset', date: 'date' };

/** A colour scale's or data bar's limit: type, value and (for colour scales) colour. */
function ScaleLimit({ label, r, set, auto, noMin, noMax, color }: {
  label: string; r: ScaleRow; set: (r: ScaleRow) => void; auto: boolean; noMin?: boolean; noMax?: boolean; color: boolean;
}) {
  // the Automatic type is not available for colour scales; "min" needs no "max" and vice versa
  const types = SCALE_TYPES.filter(([e]) => (auto || e !== COLORSCALE_AUTO) && !(noMax && e === COLORSCALE_MAX) && !(noMin && e === COLORSCALE_MIN));
  return (
    <div className="calc-cond-scale">
      <span>{label}</span>
      <select aria-label={`${label} ${t('calc.cfEntryType')}`} value={r.type} onChange={(e) => set({ ...r, type: Number(e.target.value) as ScColorScaleEntryType })}>
        {types.map(([e, k]) => <option key={e} value={e}>{t(k)}</option>)}
      </select>
      <input aria-label={`${label} ${t('calc.value')}`} value={r.value} disabled={r.type <= COLORSCALE_MAX} onChange={(e) => set({ ...r, value: e.target.value })} />
      {color && <input type="color" aria-label={`${label} ${t('calc.cfEntryColor')}`} value={r.color} onChange={(e) => set({ ...r, color: e.target.value })} />}
    </div>
  );
}

/** Format > Conditional > Condition, Color Scale, Data Bar, Icon Set, Date (ScCondFormatDlg): the
    entries of a range, new for the selection, or the format at the cursor (c.condFormatKey). */
function CondFormat({ c }: { c: Controller }) {
  const v = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const nTab = v.GetTabNo();
  const aPos = new ScAddress(v.GetCurX(), v.GetCurY(), nTab);
  const [nKey] = useState(() => c.condFormatKey);
  const [pOld] = useState(() => (nKey ? rDoc.GetCondFormList(nTab)?.GetFormat(nKey) ?? null : null));
  const [aRange] = useState(() => {
    if (pOld) return pOld.GetRange().Format(rDoc, ScRefFlags.VALID | ScRefFlags.TAB_3D);
    const l = new ScRangeList();
    const aMark = v.GetMarkData().clone();
    aMark.MarkToMulti();
    aMark.FillRangeListWithMarks(l, false, nTab);
    if (!l.size()) l.push_back(new ScRange(aPos));
    return l.Format(rDoc, ScRefFlags.VALID);
  });
  const styles = cellStyles(c).map((st) => st.GetName());
  // the style dialog over this one: for an entry's new style, or its style edited
  const [styleDlg, setStyleDlg] = useState<{ row: number; name: string | null } | null>(null);
  const locked = IsStyleProtected(c.sh);
  const defStyle = styles.includes('Accent') ? 'Accent' : styles[0]!;
  const aSrc = pOld?.GetRange().front()?.aStart ?? aPos;
  const [olds] = useState<(ScFormatEntry | null)[]>(() => (pOld ? Array.from({ length: pOld.size() }, (_, i) => pOld.GetEntry(i)) : []));
  const [rows, setRows] = useState<CondRow[]>(() => {
    const out: CondRow[] = [];
    olds.forEach((e, i) => { const r = e && rowOf(i + 1, e, aSrc, defStyle); if (r) out.push(r); });
    if (!out.length) out.push(newRow(1, KIND_OF_TYPE[c.condFormatType], defStyle));
    return out;
  });
  const [err, setErr] = useState('');
  const set = (i: number, r: Partial<CondRow>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const setScale = (i: number, k: number, x: ScaleRow) => set(i, { scale: rows[i]!.scale.map((y, j) => (j === k ? x : y)) });
  const setBar = (i: number, f: (d: ScDataBarFormatData) => void) => { const d = new ScDataBarFormatData(rows[i]!.bar); f(d); set(i, { bar: d }); };
  const setIcon = (i: number, k: number, x: Partial<IconRow>) => set(i, { icons: rows[i]!.icons.map((y, j) => (j === k ? { ...y, ...x } : y)) });
  const kindOfType = (k: CondKind) => (k === 'value' ? 'value' : k === 'formula' ? 'formula' : k === 'date' ? 'date' : 'all');
  return (<>
    <FormDialog c={c} title={t('calc.conditionalFormatting')} wide onSubmit={(f) => {
      const aRanges = new ScRangeList();
      const nFlags = aRanges.Parse(String(f.get('range') ?? ''), rDoc, undefined, nTab);
      if (!(nFlags & ScRefFlags.VALID) || !aRanges.size()) { setErr(t('calc.invalidRange')); return false; }
      const aFirst = aRanges.front()!.aStart;
      // ScDataBarSettingsDlg's check
      for (const r of rows) {
        if (r.kind !== 'databar') continue;
        const [lo, hi] = r.scale;
        if (lo!.type === hi!.type && (lo!.type === COLORSCALE_VALUE || lo!.type === COLORSCALE_PERCENT || lo!.type === COLORSCALE_PERCENTILE) && numberOf(lo!.value) >= numberOf(hi!.value)) {
          setErr(t('calc.dbMinMax'));
          return false;
        }
      }
      const pFormat = new ScConditionalFormat(0, rDoc);
      rows.forEach((r) => pFormat.AddEntry(entryOf(r, rDoc, aFirst, olds[r.id - 1] ?? null)));
      new ScDocFunc(c.sh).ReplaceConditionalFormat(nKey, pFormat, nTab, aRanges);
      c.notify();
    }}>
      <div className="calc-cond-rows">
        {rows.map((r, i) => {
          const n = r.op === ScConditionMode.Direct ? 1 : condArgs(r.op);
          const nType = kindOfType(r.kind);
          const replace = (kind: CondKind) => set(i, { ...newRow(r.id, kind, r.style), id: r.id });
          return (
            <fieldset key={r.id} data-testid={`cond-${i}`}>
              <legend>{t('calc.conditionN', { n: i + 1 })}</legend>
              <div className="calc-cond-line">
                <select aria-label={t('calc.conditionType')} value={nType}
                  onChange={(e) => replace(e.target.value === 'all' ? 'scale3' : e.target.value as CondKind)}>
                  <option value="all">{t('calc.cfAllCells')}</option>
                  <option value="value">{t('calc.cfCellValue')}</option>
                  <option value="formula">{t('calc.cfFormula')}</option>
                  <option value="date">{t('calc.cfDateIs')}</option>
                </select>
                {nType === 'all' && (
                  <select aria-label={t('calc.cfColorFormat')} value={r.kind} onChange={(e) => replace(e.target.value as CondKind)}>
                    <option value="scale2">{t('calc.cfColorScale2')}</option>
                    <option value="scale3">{t('calc.cfColorScale3')}</option>
                    <option value="databar">{t('calc.cfDataBar')}</option>
                    <option value="iconset">{t('calc.cfIconSet')}</option>
                  </select>
                )}
                {r.kind === 'value' && (
                  <select aria-label={t('calc.condition')} value={r.op} onChange={(e) => set(i, { op: Number(e.target.value) as ScConditionMode })}>
                    {COND_OPS.map(([op, k]) => <option key={op} value={op}>{t(k)}</option>)}
                  </select>
                )}
                {(r.kind === 'value' || r.kind === 'formula') && n >= 1 && <input aria-label={t('calc.value')} value={r.e1} onChange={(e) => set(i, { e1: e.target.value })} />}
                {r.kind === 'value' && n >= 2 && <input aria-label={t('calc.value2')} value={r.e2} onChange={(e) => set(i, { e2: e.target.value })} />}
                {r.kind === 'date' && (
                  <select aria-label={t('calc.cfDateIs')} value={r.date} onChange={(e) => set(i, { date: Number(e.target.value) as ScCondFormatDateType })}>
                    {DATE_TYPES.map((d, k) => <option key={d} value={k}>{t(`calc.cfd${d}`)}</option>)}
                  </select>
                )}
                {r.kind === 'iconset' && (
                  <select aria-label={t('calc.cfIconSet')} value={r.iconType} onChange={(e) => { const eType = Number(e.target.value) as ScIconSetType; set(i, { iconType: eType, icons: iconRows(eType) }); }}>
                    {ICON_SET_TYPES.map((d, k) => <option key={d} value={k}>{t(`calc.is${d}`)}</option>)}
                  </select>
                )}
              </div>
              {(r.kind === 'value' || r.kind === 'formula' || r.kind === 'date') && (
                <div className="calc-cond-style">
                  <Field label={t('calc.applyStyle')}>
                    <select value={r.style} onChange={(e) => set(i, { style: e.target.value })}>
                      {!styles.includes(r.style) && <option value={r.style}>{r.style}</option>}
                      {styles.map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </Field>
                  <button type="button" disabled={locked} onClick={() => setStyleDlg({ row: r.id, name: null })}>{t('calc.style.new')}</button>
                  <button type="button" disabled={locked || !styles.includes(r.style)} onClick={() => setStyleDlg({ row: r.id, name: r.style })}>{t('calc.style.edit')}</button>
                  <StylePreview c={c} name={r.style} testId={`cond-preview-${i}`} />
                </div>
              )}
              {(r.kind === 'scale2' || r.kind === 'scale3' || r.kind === 'databar') && (
                <div className="calc-cond-scales">
                  <ScaleLimit label={t('calc.cfMinimum')} r={r.scale[0]!} set={(x) => setScale(i, 0, x)} auto={r.kind === 'databar'} noMax color={r.kind !== 'databar'} />
                  {r.kind === 'scale3' && <ScaleLimit label={t('calc.cfMiddle')} r={r.scale[1]!} set={(x) => setScale(i, 1, x)} auto={false} color />}
                  <ScaleLimit label={t('calc.cfMaximum')} r={r.scale[r.scale.length - 1]!} set={(x) => setScale(i, r.scale.length - 1, x)} auto={r.kind === 'databar'} noMin color={r.kind !== 'databar'} />
                </div>
              )}
              {r.kind === 'databar' && (
                // ScDataBarSettingsDlg (databaroptions.ui), the entry values aside
                <details className="calc-cond-bar">
                  <summary>{t('calc.cfMoreOptions').replace(/\.\.\.$|…$/, '')}</summary>
                  <Field label={t('calc.dbPositive')}><input type="color" value={r.bar.maPositiveColor} onChange={(e) => setBar(i, (d) => { d.maPositiveColor = e.target.value; })} /></Field>
                  <Field label={t('calc.dbNegative')}><input type="color" value={r.bar.mxNegativeColor ?? '#ff0000'} onChange={(e) => setBar(i, (d) => { d.mxNegativeColor = e.target.value; })} /></Field>
                  <Field label={t('calc.dbFill')}>
                    <select value={r.bar.mbGradient ? 'g' : 'c'} onChange={(e) => setBar(i, (d) => { d.mbGradient = e.target.value === 'g'; })}>
                      <option value="c">{t('calc.dbFillColor')}</option>
                      <option value="g">{t('calc.dbFillGradient')}</option>
                    </select>
                  </Field>
                  <Field label={t('calc.dbAxisPosition')}>
                    <select value={r.bar.meAxisPosition} onChange={(e) => setBar(i, (d) => { d.meAxisPosition = Number(e.target.value) as ScAxisPosition; })}>
                      <option value={ScAxisPosition.AUTOMATIC}>{t('calc.cfsAutomatic')}</option>
                      <option value={ScAxisPosition.MIDDLE}>{t('calc.dbAxisMiddle')}</option>
                      <option value={ScAxisPosition.NONE}>{t('calc.dbAxisNone')}</option>
                    </select>
                  </Field>
                  <Field label={t('calc.dbAxisColor')}><input type="color" value={r.bar.maAxisColor} onChange={(e) => setBar(i, (d) => { d.maAxisColor = e.target.value; })} /></Field>
                  <Field label={t('calc.dbMinLength')}><input type="number" min={0} max={100} value={r.bar.mnMinLength} onChange={(e) => setBar(i, (d) => { d.mnMinLength = Number(e.target.value) || 0; })} /></Field>
                  <Field label={t('calc.dbMaxLength')}><input type="number" min={0} max={100} value={r.bar.mnMaxLength} onChange={(e) => setBar(i, (d) => { d.mnMaxLength = Number(e.target.value) || 0; })} /></Field>
                  <Check name={`onlybar${i}`} label={t('calc.dbOnlyBar')} checked={r.bar.mbOnlyBar} onChange={(b) => setBar(i, (d) => { d.mbOnlyBar = b; })} />
                </details>
              )}
              {r.kind === 'iconset' && (
                <div className="calc-cond-icons">
                  {r.icons.map((x, k) => (
                    <div key={k} className="calc-cond-icon" data-testid={`icon-${i}-${k}`}>
                      <img alt="" src={iconSetURL(ScIconSetFormat.getIconName(r.iconType, k))} width={16} height={16} />
                      <select aria-label={`${t('calc.condition')} ${k + 1}`} value={x.mode} onChange={(e) => setIcon(i, k, { mode: Number(e.target.value) as ScConditionMode })}>
                        {ICON_MODES.map(([m, s]) => <option key={m} value={m}>{s}</option>)}
                      </select>
                      <input aria-label={`${t('calc.value')} ${k + 1}`} value={x.value} onChange={(e) => setIcon(i, k, { value: e.target.value })} />
                      <select aria-label={`${t('calc.cfEntryType')} ${k + 1}`} value={x.type} onChange={(e) => setIcon(i, k, { type: Number(e.target.value) })}>
                        {ICON_TYPES.map((s, j) => <option key={s} value={j}>{t(s)}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              )}
              <button type="button" disabled={rows.length < 2} onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t('calc.remove')}</button>
            </fieldset>
          );
        })}
        <button type="button" onClick={() => setRows([...rows, newRow(Math.max(...rows.map((x) => x.id), olds.length) + 1, 'value', rows[rows.length - 1]!.style)])}>{t('calc.add')}</button>
      </div>
      <Field label={t('calc.cellRange')}><input name="range" defaultValue={aRange} /></Field>
      {err && <p role="alert">{err}</p>}
    </FormDialog>
    {styleDlg && <CellStyleDialog c={c} name={styleDlg.name} done={(name) => {
      // a renamed style is renamed in the other entries, too
      if (name) setRows(rows.map((x) => (x.id === styleDlg.row || (styleDlg.name !== null && x.style === styleDlg.name) ? { ...x, style: name } : x)));
      setStyleDlg(null);
    }} />}
  </>);
}

/** Format > Conditional > Manage (ScCondFormatManagerDlg): the formats of the sheet, to edit or
    remove. */
function CondFormatManager({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const nTab = c.view.GetViewData().GetTabNo();
  const [, setTick] = useState(0);
  const pList = rDoc.GetCondFormList(nTab);
  const formats = pList ? [...pList] : [];
  const [sel, setSel] = useState(formats[0]?.GetKey() ?? 0);
  // ScCondFormatHelper::GetExpression
  const describe = (f: ScConditionalFormat) => {
    const e = f.GetEntry(0);
    switch (e?.GetType()) {
      case ScFormatEntryType.Databar: return t('calc.cfDataBarDesc');
      case ScFormatEntryType.Colorscale: return t('calc.cfColorScaleDesc');
      case ScFormatEntryType.Iconset: return t('calc.cfIconSetDesc');
      case ScFormatEntryType.Date: return `${t('calc.cfDateIs')} ${t(`calc.cond${DATE_TYPES[(e as ScCondDateFormatEntry).GetDateType()]}`)}`;
    }
    if (!(e instanceof ScCondFormatEntry)) return '';
    const aSrc = f.GetRange().front()?.aStart ?? new ScAddress(0, 0, nTab);
    if (e.GetOperation() === ScConditionMode.Direct) return `${t('calc.cfFormula')} ${e.GetExpression(aSrc, 0)}`;
    const op = COND_OPS.find(([o]) => o === e.GetOperation());
    const n = condArgs(e.GetOperation());
    return `${t('calc.cfCellValue')} ${op ? t(op[1]) : ''}${n >= 1 ? ' ' + e.GetExpression(aSrc, 0) : ''}${n >= 2 ? ` ${t('calc.and')} ` + e.GetExpression(aSrc, 1) : ''}`;
  };
  return (
    <Modal c={c} title={t('calc.manageConditionalFormatting')} wide>
      <div className="calc-dialog">
        <table className="calc-cond-list">
          <thead><tr><th>{t('calc.range')}</th><th>{t('calc.firstCondition')}</th></tr></thead>
          <tbody>
            {formats.map((f) => (
              <tr key={f.GetKey()} aria-selected={f.GetKey() === sel} onClick={() => setSel(f.GetKey())} onDoubleClick={() => { c.condFormatKey = f.GetKey(); c.setDialog('condformat'); }}>
                <td>{f.GetRange().Format(rDoc, ScRefFlags.VALID)}</td><td>{describe(f)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <footer>
          <button type="button" onClick={() => { c.condFormatKey = 0; c.condFormatType = 'condition'; c.setDialog('condformat'); }}>{t('calc.add')}</button>
          <button type="button" disabled={!sel} onClick={() => { c.condFormatKey = sel; c.setDialog('condformat'); }}>{t('calc.edit')}</button>
          <button type="button" disabled={!sel} onClick={() => {
            new ScDocFunc(c.sh).ReplaceConditionalFormat(sel, null, nTab, new ScRangeList());
            setSel([...(rDoc.GetCondFormList(nTab) ?? [])][0]?.GetKey() ?? 0);
            setTick((n) => n + 1);
            c.notify();
          }}>{t('calc.remove')}</button>
          <button type="button" className="primary" onClick={() => c.setDialog(null)}>{t('common.close')}</button>
        </footer>
      </div>
    </Modal>
  );
}

/** Group and Ungroup (groupdialog.ui and ungroupdialog.ui, ScGroupDlg): rows or columns, rows preselected. */
function GroupDlg({ c, bUnGroup }: { c: Controller; bUnGroup: boolean }) {
  return (
    <FormDialog c={c} title={t(bUnGroup ? 'calc.ungroup' : 'calc.group')} onSubmit={(f) => {
      const bColumn = f.get('include') === 'cols';
      if (bUnGroup) c.view.RemoveOutline(bColumn);
      else c.view.MakeOutline(bColumn);
      const e = c.sh.GetLastError();
      if (e) { c.setMessage(e); c.sh.ClearLastError(); }
    }}>
      <fieldset><legend>{t(bUnGroup ? 'calc.groupDeactivate' : 'calc.groupInclude')}</legend>
        <label><input type="radio" name="include" value="rows" defaultChecked autoFocus /> {t('calc.groupRows')}</label>
        <label><input type="radio" name="include" value="cols" /> {t('calc.groupColumns')}</label>
      </fieldset>
    </FormDialog>
  );
}

export function DataDialogs({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'condformat': return <CondFormat c={c} />;
    case 'condformatmanager': return <CondFormatManager c={c} />;
    case 'subtotals': return <SubTotals c={c} />;
    case 'validation': return <Validation c={c} />;
    case 'validityerror': return <ValidityError c={c} />;
    case 'standardfilter': return <StandardFilter c={c} />;
    case 'advancedfilter': return <AdvancedFilter c={c} />;
    case 'definedb': return <DefineDB c={c} />;
    case 'selectdb': return <SelectDB c={c} />;
    case 'group': return <GroupDlg c={c} bUnGroup={false} />;
    case 'ungroup': return <GroupDlg c={c} bUnGroup />;
    default: return null;
  }
}
