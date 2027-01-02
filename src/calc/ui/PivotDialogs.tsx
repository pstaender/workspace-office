// The pivot table dialogs: Select Source (sc/uiconfig/scalc/ui/selectsource.ui,
// ScDataPilotSourceTypeDlg, without the database and external sources), Pivot Table Layout
// (pivottablelayoutdialog.ui, ScPivotLayoutDialog, its state in ../pivotlayout.ts) and the field
// dialogs it opens: Data Field (datafielddialog.ui, ScDPFunctionDlg) and the row, column and filter
// field's Subtotals (pivotfielddialog.ui, ScDPSubtotalDlg) with its Options
// (datafieldoptionsdialog.ui, ScDPSubtotalOptDlg, without the hierarchy of external sources). Also
// the pivot table's Filter (pivotfilterdialog.ui, ScPivotFilterDlg, without "No duplications", which
// has no effect upstream).
import { useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { PivotFunc } from '@lo/sc/source/core/data/dpglobal.ts';
import { DataPilotFieldLayoutMode, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType, DataPilotFieldShowItemsMode, type DataPilotFieldReference } from '@lo/offapi/com/sun/star/sheet/datapilot.ts';
import { ScMarkType } from '@lo/sc/source/ui/view/viewdata.ts';
import { ScColToAlpha, ScRefFlags } from '@lo/sc/inc/address.ts';
import type { ScDPLabelData } from '@lo/sc/inc/pivot.ts';
import { ScQueryEntry } from '@lo/sc/inc/queryentry.ts';
import { SearchType } from '@lo/unotools/source/i18n/textsearch.ts';
import { ScTypedStrDataType } from '@lo/sc/inc/filterentries.ts';
import { FillLabelData, InitFieldOptions, namedRanges, type DataFieldName, type FieldOptions, type PivotItem, type PivotLayout, type PivotListType } from '../pivotlayout.ts';
import { applyPivotFilter, applyPivotLayout, dpAtCursor, runPivotForSelection, runPivotLayoutForRange } from '../datacommands.ts';
import { FilterRows, FormDialog, filterRowsOf, filterValues, readFilterRows } from './DataDialogs.tsx';

/** The function names of the data field list (lclGetFunctionMaskName's STR_FUN_TEXT_*). */
const FUN_TEXT_KEYS: Record<string, string> = {
  Sum: 'calc.func.sum', Count: 'calc.func.count', Average: 'calc.func.average', Median: 'calc.rng.median', Max: 'calc.func.max', Min: 'calc.func.min',
  Product: 'calc.subProduct', StDev: 'calc.pivotStDev', Var: 'calc.pivotVar',
};
const funText = (s: string) => (FUN_TEXT_KEYS[s] ? t(FUN_TEXT_KEYS[s]) : s);

/** SCSTR_DPFUNCLISTBOX: the functions of the field dialogs, in their order. */
const FUNCTIONS: [number, string][] = [
  [PivotFunc.Sum, 'calc.func.sum'], [PivotFunc.Count, 'calc.func.count'], [PivotFunc.Average, 'calc.func.average'], [PivotFunc.Median, 'calc.rng.median'],
  [PivotFunc.Max, 'calc.func.max'], [PivotFunc.Min, 'calc.func.min'], [PivotFunc.Product, 'calc.subProduct'], [PivotFunc.CountNum, 'calc.pivotCountNums'],
  [PivotFunc.StdDev, 'calc.subStdev'], [PivotFunc.StdDevP, 'calc.subStdevp'], [PivotFunc.StdVar, 'calc.subVar'], [PivotFunc.StdVarP, 'calc.subVarp'],
];

/** The Displayed Value types (datafielddialog.ui's type list). */
const REF_TYPES: [number, string][] = [
  [DataPilotFieldReferenceType.NONE, 'calc.pivotRefNormal'], [DataPilotFieldReferenceType.ITEM_DIFFERENCE, 'calc.pivotRefDifference'],
  [DataPilotFieldReferenceType.ITEM_PERCENTAGE, 'calc.pivotRefPercent'], [DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE, 'calc.pivotRefPercentDifference'],
  [DataPilotFieldReferenceType.RUNNING_TOTAL, 'calc.pivotRefRunningTotal'], [DataPilotFieldReferenceType.ROW_PERCENTAGE, 'calc.pivotRefRowPercent'],
  [DataPilotFieldReferenceType.COLUMN_PERCENTAGE, 'calc.pivotRefColumnPercent'], [DataPilotFieldReferenceType.TOTAL_PERCENTAGE, 'calc.pivotRefTotalPercent'],
  [DataPilotFieldReferenceType.INDEX, 'calc.pivotRefIndex'],
];

/** Data > Pivot Table > Insert or Edit on a new table: where its data comes from. */
export function PivotSourceDialog({ c }: { c: Controller }) {
  const names = namedRanges(c.sh.GetDocument());
  const [named, setNamed] = useState(false);
  const [name, setName] = useState(names[0]?.name ?? '');
  const ok = () => {
    c.setDialog(null);
    if (named) runPivotLayoutForRange(c, null, name);
    else void runPivotForSelection(c);
    c.notify();
  };
  const bSimple = (c.view.GetViewData().GetSimpleArea().eMarkType & ScMarkType.SC_MARK_SIMPLE) === ScMarkType.SC_MARK_SIMPLE;
  return (
    <Modal c={c} title={t('calc.pivotSelectSource')}>
      <form className="calc-dialog" onSubmit={(e) => { e.preventDefault(); ok(); }}>
        <fieldset>
          <legend>{t('calc.selection')}</legend>
          <label className="check"><input type="radio" name="src" checked={!named} disabled={!bSimple} onChange={() => setNamed(false)} /> {t('calc.pivotCurrentSelection')}</label>
          <label className="check"><input type="radio" name="src" checked={named} disabled={!names.length} onChange={() => setNamed(true)} /> {t('calc.pivotNamedRange')}</label>
          <select aria-label={t('calc.pivotNamedRange')} value={name} disabled={!named} onChange={(e) => setName(e.target.value)}>
            {names.map((n) => <option key={n.name} value={n.name}>{n.name}</option>)}
          </select>
        </fieldset>
        <footer><button type="button" onClick={() => c.setDialog(null)}>{t('common.cancel')}</button><button type="submit" className="primary" disabled={!named && !bSimple}>{t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}

const LISTS: { id: PivotListType; key: string }[] = [
  { id: 'page', key: 'calc.pivotFilters' }, { id: 'column', key: 'calc.pivotColumnFields' },
  { id: 'row', key: 'calc.pivotRowFields' }, { id: 'data', key: 'calc.pivotDataFields' },
];

/** The Pivot Table Layout dialog: drag the fields into the areas (or move the selected one with the
    buttons below the lists), double-click a field for its options. */
export function PivotLayoutDialog({ c }: { c: Controller }) {
  const l = c.pivotLayout;
  const [, setRev] = useState(0);
  const [sel, setSel] = useState<{ list: PivotListType; n: number } | null>(null);
  const [fieldDlg, setFieldDlg] = useState<{ list: PivotListType; n: number } | null>(null);
  const [drag, setDrag] = useState<{ list: PivotListType; n: number } | null>(null);
  const [srcInvalid, setSrcInvalid] = useState(false);
  const [destInvalid, setDestInvalid] = useState(false);
  const [more, setMore] = useState(false);
  if (!l) return null;
  const changed = () => setRev((r) => r + 1);
  /** ~ScPivotLayoutDialog: its copy of the table lets go of the cache. */
  const release = () => { l.maPivotTableObject.ClearTableData(); c.pivotLayout = null; };
  const close = () => { release(); c.setDialog(null); c.focusEditor(); };

  const move = (to: PivotListType, nTarget = -1) => {
    if (!sel) return;
    l.InsertEntryForSourceTarget(sel.list, sel.n, to, nTarget);
    setSel(null);
    changed();
  };
  const remove = () => { if (sel && sel.list !== 'label') { l.remove(sel.list, sel.n); setSel(null); changed(); } };

  const onDrop = (e: DragEvent, to: PivotListType, nTarget: number) => {
    e.preventDefault();
    e.stopPropagation();
    if (!drag) return;
    l.InsertEntryForSourceTarget(drag.list, drag.n, to, nTarget);
    setDrag(null);
    setSel(null);
    changed();
  };
  const onKey = (e: KeyboardEvent, list: PivotListType, n: number) => {
    if (e.key === 'Delete' && list !== 'label') { e.preventDefault(); l.remove(list, n); setSel(null); changed(); }
    else if (e.key === 'Enter' && list !== 'label') { e.preventDefault(); openField(list, n); }
  };
  const openField = (list: PivotListType, n: number) => {
    const p = l.lists[list][n];
    if (!p || list === 'label' || l.IsDataElement(p.maFunctionData.mnCol)) return;
    setFieldDlg({ list, n });
  };

  const listBox = (list: PivotListType, label: string, cls: string) => (
    <div className={`pivot-list pivot-list-${cls}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, list, -1)}>
      <span id={`pivot-${list}`}>{label}</span>
      <ul role="listbox" aria-labelledby={`pivot-${list}`} data-testid={`pivot-${list}`}>
        {l.lists[list].map((p, n) => {
          const bData = l.IsDataElement(p.maFunctionData.mnCol);
          return (
            <li key={`${n}-${p.maName}`} role="option" tabIndex={0} draggable aria-selected={sel?.list === list && sel.n === n}
              className={bData ? 'data-layout' : undefined}
              onClick={() => setSel({ list, n })} onFocus={() => setSel({ list, n })} onDoubleClick={() => openField(list, n)} onKeyDown={(e) => onKey(e, list, n)}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.maName); setDrag({ list, n }); }}
              onDragEnd={() => setDrag(null)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, list, n)}>
              {bData ? t('calc.pivotDataLayout') : l.entryText(list, p, funText)}
            </li>
          );
        })}
      </ul>
    </div>
  );

  const ok = async () => {
    if (!l.GetDestination()) { setDestInvalid(true); return; }
    c.setDialog(null);
    if (await applyPivotLayout(c, l)) { release(); c.focusEditor(); }
    else if (!c.dialog) c.setDialog('pivotlayout'); // stay in the dialog, as upstream's
    c.notify();
  };

  const names = l.maNamedRanges;
  return (
    <Modal c={c} title={t('calc.pivotLayout')} wide onClose={close}>
      <form className="calc-dialog pivot-layout" onSubmit={(e) => { e.preventDefault(); void ok(); }}>
        <div className="pivot-areas">
          {listBox('label', t('calc.pivotAvailable'), 'available')}
          {LISTS.map(({ id, key }) => <div key={id} className={`area-${id}`}>{listBox(id, t(key), id)}</div>)}
        </div>
        <div className="pivot-move" role="group" aria-label={t('calc.pivotMoveTo')}>
          <span>{t('calc.pivotMoveTo')}</span>
          {LISTS.map(({ id, key }) => <button key={id} type="button" disabled={!sel} onClick={() => move(id)}>{t(key).replace(/:$/, '')}</button>)}
          <button type="button" disabled={!sel || sel.list === 'label'} onClick={remove}>{t('calc.remove')}</button>
          <button type="button" disabled={!sel || sel.list === 'label'} onClick={() => sel && openField(sel.list, sel.n)}>{t('calc.pivotFieldOptions')}</button>
        </div>
        <fieldset>
          <legend>{t('calc.options')}</legend>
          <div className="pivot-options">
            <Toggle label={t('calc.pivotIgnoreEmpty')} value={l.bIgnoreEmptyRows} set={(b) => { l.bIgnoreEmptyRows = b; changed(); }} />
            <Toggle label={t('calc.pivotIdentifyCategories')} value={l.bIdentifyCategories} set={(b) => { l.bIdentifyCategories = b; changed(); }} />
            <Toggle label={t('calc.pivotTotalRows')} value={l.bTotalRows} set={(b) => { l.bTotalRows = b; changed(); }} />
            <Toggle label={t('calc.pivotTotalColumns')} value={l.bTotalColumns} set={(b) => { l.bTotalColumns = b; changed(); }} />
            <Toggle label={t('calc.pivotAddFilter')} value={l.bAddFilter} set={(b) => { l.bAddFilter = b; changed(); }} />
            <Toggle label={t('calc.pivotDrillDown')} value={l.bDrillToDetail} set={(b) => { l.bDrillToDetail = b; changed(); }} />
            <Toggle label={t('calc.pivotExpandCollapse')} value={l.bExpandCollapse} set={(b) => { l.bExpandCollapse = b; changed(); }} />
          </div>
        </fieldset>
        <details open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)}>
          <summary>{t('calc.pivotSourceDestination')}</summary>
          <fieldset>
            <legend>{t('calc.source')}</legend>
            <Radio name="psrc" label={t('calc.pivotNamedRange')} checked={l.sourceMode === 'named'} disabled={!l.sourceEnabled || !names.length}
              set={() => { l.sourceMode = 'named'; setSrcInvalid(!l.UpdateSourceRange()); changed(); }}>
              <select aria-label={t('calc.pivotNamedRange')} value={l.sourceName} disabled={l.sourceMode !== 'named'} onChange={(e) => { l.sourceName = e.target.value; setSrcInvalid(!l.UpdateSourceRange()); changed(); }}>
                {names.map((n) => <option key={n.name}>{n.name}</option>)}
              </select>
            </Radio>
            <Radio name="psrc" label={t('calc.selection')} checked={l.sourceMode === 'selection'} disabled={!l.sourceEnabled}
              set={() => { l.sourceMode = 'selection'; setSrcInvalid(!l.UpdateSourceRange()); changed(); }}>
              <input aria-label={t('calc.pivotSourceRange')} value={l.sourceText} disabled={l.sourceMode !== 'selection'} aria-invalid={srcInvalid}
                onChange={(e) => { l.sourceText = e.target.value; setSrcInvalid(!l.UpdateSourceRange()); changed(); }} />
            </Radio>
          </fieldset>
          <fieldset>
            <legend>{t('calc.pivotDestination')}</legend>
            <Radio name="pdest" label={t('calc.newSheet')} checked={l.destMode === 'newsheet'} set={() => { l.destMode = 'newsheet'; setDestInvalid(false); changed(); }} />
            <Radio name="pdest" label={t('calc.pivotNamedRange')} checked={l.destMode === 'named'} disabled={!names.length} set={() => { l.destMode = 'named'; setDestInvalid(false); changed(); }}>
              <select aria-label={t('calc.pivotDestinationName')} value={l.destName} disabled={l.destMode !== 'named'} onChange={(e) => { l.destName = e.target.value; changed(); }}>
                {names.map((n) => <option key={n.name}>{n.name}</option>)}
              </select>
            </Radio>
            <Radio name="pdest" label={t('calc.selection')} checked={l.destMode === 'selection'} set={() => { l.destMode = 'selection'; changed(); }}>
              <input aria-label={t('calc.pivotDestinationRange')} value={l.destText} disabled={l.destMode !== 'selection'} aria-invalid={destInvalid}
                onChange={(e) => { l.destText = e.target.value; setDestInvalid(false); changed(); }} />
            </Radio>
          </fieldset>
        </details>
        <footer><button type="button" onClick={close}>{t('common.cancel')}</button><button type="submit" className="primary" disabled={srcInvalid}>{t('common.ok')}</button></footer>
      </form>
      {fieldDlg && (fieldDlg.list === 'data'
        ? <DataFieldDialog c={c} l={l} n={fieldDlg.n} close={() => { setFieldDlg(null); changed(); }} />
        : <SubtotalDialog c={c} l={l} list={fieldDlg.list} n={fieldDlg.n} close={() => { setFieldDlg(null); changed(); }} />)}
    </Modal>
  );
}

const Toggle = ({ label, value, set }: { label: string; value: boolean; set: (b: boolean) => void }) => (
  <label className="check"><input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} /> {label}</label>
);

const Radio = ({ name, label, checked, disabled, set, children }: { name: string; label: string; checked: boolean; disabled?: boolean; set: () => void; children?: ReactNode }) => (
  <div className="pivot-radio"><label className="check"><input type="radio" name={name} checked={checked} disabled={disabled} onChange={set} /> {label}</label>{children}</div>
);

/** ScDPFunctionDlg: the function and the displayed value of a data field. */
function DataFieldDialog({ c, l, n, close }: { c: Controller; l: PivotLayout; n: number; close: () => void }) {
  const p: PivotItem = l.lists.data[n]!;
  const rFuncData = p.maFunctionData;
  const rLabels = l.maPivotParameters.maLabelArray;
  const [func, setFunc] = useState(FUNCTIONS.find(([f]) => rFuncData.mnFuncMask & f)?.[0] ?? PivotFunc.Sum);
  const [ref, setRef] = useState<DataPilotFieldReference>({ ...rFuncData.maFieldRef });
  // the base fields: all other fields (not the data layout and not duplicates)
  const baseFields = rLabels.filter((r) => !r.mbDataLayout && r.mnOriginalDim < 0);
  if (!ref.ReferenceField && baseFields[0]) ref.ReferenceField = baseFields[0].maName;
  const bBaseField = ref.ReferenceType !== DataPilotFieldReferenceType.NONE && ref.ReferenceType !== DataPilotFieldReferenceType.ROW_PERCENTAGE
    && ref.ReferenceType !== DataPilotFieldReferenceType.COLUMN_PERCENTAGE && ref.ReferenceType !== DataPilotFieldReferenceType.TOTAL_PERCENTAGE
    && ref.ReferenceType !== DataPilotFieldReferenceType.INDEX;
  const bBaseItem = ref.ReferenceType === DataPilotFieldReferenceType.ITEM_DIFFERENCE || ref.ReferenceType === DataPilotFieldReferenceType.ITEM_PERCENTAGE
    || ref.ReferenceType === DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE;
  const members = rLabels.find((r) => r.maName === ref.ReferenceField)?.maMembers ?? [];
  const itemValue = ref.ReferenceItemType === DataPilotFieldReferenceItemType.PREVIOUS ? '\u0001prev' : ref.ReferenceItemType === DataPilotFieldReferenceItemType.NEXT ? '\u0001next' : ref.ReferenceItemName;
  const setItem = (v: string) => setRef({ ...ref,
    ReferenceItemType: v === '\u0001prev' ? DataPilotFieldReferenceItemType.PREVIOUS : v === '\u0001next' ? DataPilotFieldReferenceItemType.NEXT : DataPilotFieldReferenceItemType.NAMED,
    ReferenceItemName: v.startsWith('\u0001') ? '' : v });
  const ok = () => {
    // GetFieldRef: no base field or item where the type has none
    const aRef = { ...ref };
    if (!bBaseField) aRef.ReferenceField = '';
    if (!bBaseItem) { aRef.ReferenceItemType = DataPilotFieldReferenceItemType.NAMED; aRef.ReferenceItemName = ''; }
    else if (aRef.ReferenceItemType === DataPilotFieldReferenceItemType.NAMED && !aRef.ReferenceItemName) aRef.ReferenceItemType = DataPilotFieldReferenceItemType.PREVIOUS;
    l.SetDataFunction(n, func, aRef);
    close();
  };
  return (
    <Modal c={c} title={t('calc.pivotDataField')} onClose={close}>
      <form className="calc-dialog" onSubmit={(e) => { e.preventDefault(); ok(); }}>
        <p>{t('calc.names.nameLabel')} {p.maName}</p>
        <fieldset>
          <legend>{t('calc.pivotFunction')}</legend>
          <select size={8} aria-label={t('calc.pivotFunction')} value={func} onChange={(e) => setFunc(Number(e.target.value))} onDoubleClick={ok} data-testid="pivot-function">
            {FUNCTIONS.map(([f, k]) => <option key={f} value={f}>{t(k)}</option>)}
          </select>
        </fieldset>
        <fieldset>
          <legend>{t('calc.pivotDisplayedValue')}</legend>
          <label className="field"><span>{t('calc.pivotType')}</span>
            <select value={ref.ReferenceType} onChange={(e) => setRef({ ...ref, ReferenceType: Number(e.target.value) })}>
              {REF_TYPES.map(([v, k]) => <option key={v} value={v}>{t(k)}</option>)}
            </select>
          </label>
          <label className="field"><span>{t('calc.pivotBaseField')}</span>
            <select value={ref.ReferenceField} disabled={!bBaseField} onChange={(e) => setRef({ ...ref, ReferenceField: e.target.value, ReferenceItemType: DataPilotFieldReferenceItemType.PREVIOUS, ReferenceItemName: '' })}>
              {baseFields.map((r) => <option key={r.maName} value={r.maName}>{r.getDisplayName()}</option>)}
            </select>
          </label>
          <label className="field"><span>{t('calc.pivotBaseItem')}</span>
            <select value={itemValue || '\u0001prev'} disabled={!bBaseItem} onChange={(e) => setItem(e.target.value)}>
              <option value={'\u0001prev'}>{t('calc.pivotPreviousItem')}</option>
              <option value={'\u0001next'}>{t('calc.pivotNextItem')}</option>
              {members.map((m) => <option key={m.maName} value={m.maName}>{m.getDisplayName()}</option>)}
            </select>
          </label>
        </fieldset>
        <footer><button type="button" onClick={close}>{t('common.cancel')}</button><button type="submit" className="primary">{t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}

/** ScDPSubtotalDlg: the subtotals of a row, column or filter field and whether it shows items
    without data. */
function SubtotalDialog({ c, l, list, n, close }: { c: Controller; l: PivotLayout; list: PivotListType; n: number; close: () => void }) {
  const p: PivotItem = l.lists[list][n]!;
  const rLabelData = l.GetLabelData(p.maFunctionData.mnCol);
  const nMask = p.maFunctionData.mnFuncMask;
  const [mode, setMode] = useState<'none' | 'auto' | 'user'>(nMask === PivotFunc.NONE ? 'none' : nMask === PivotFunc.Auto ? 'auto' : 'user');
  const [funcs, setFuncs] = useState<number[]>(FUNCTIONS.filter(([f]) => nMask & f && nMask !== PivotFunc.Auto).map(([f]) => f));
  const [showAll, setShowAll] = useState(rLabelData.mbShowAll);
  const [dataFields] = useState(() => l.PushDataFieldNames(funText));
  const [options, setOptions] = useState<FieldOptions | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const ok = () => {
    // GetFuncMask
    const nFuncMask = mode === 'none' ? PivotFunc.NONE : mode === 'auto' ? PivotFunc.Auto : funcs.reduce((a, f) => a | f, 0);
    l.SetFieldSubtotals(list, n, nFuncMask, (rLabel) => {
      // FillLabelData
      rLabel.mnFuncMask = nFuncMask;
      rLabel.mbShowAll = showAll;
      if (options) FillLabelData(rLabel, options, dataFields);
    });
    close();
  };
  return (
    <Modal c={c} title={t('calc.pivotDataField')} onClose={close}>
      <form className="calc-dialog" onSubmit={(e) => { e.preventDefault(); ok(); }}>
        <p>{t('calc.names.nameLabel')} {rLabelData.getDisplayName()}</p>
        <fieldset>
          <legend>{t('calc.subtotals')}</legend>
          <label className="check"><input type="radio" name="sub" checked={mode === 'none'} onChange={() => setMode('none')} /> {t('calc.func.none')}</label>
          <label className="check"><input type="radio" name="sub" checked={mode === 'auto'} onChange={() => setMode('auto')} /> {t('calc.automatic')}</label>
          <label className="check"><input type="radio" name="sub" checked={mode === 'user'} onChange={() => setMode('user')} /> {t('calc.pivotUserDefined')}</label>
          <select multiple size={8} aria-label={t('calc.pivotFunction')} disabled={mode !== 'user'} value={funcs.map(String)}
            onChange={(e) => setFuncs([...e.target.selectedOptions].map((o) => Number(o.value)))}>
            {FUNCTIONS.map(([f, k]) => <option key={f} value={f}>{t(k)}</option>)}
          </select>
        </fieldset>
        <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {t('calc.pivotShowAll')}</label>
        <footer><button type="button" onClick={() => setOptionsOpen(true)}>{t('calc.pivotOptions')}</button><button type="button" onClick={close}>{t('common.cancel')}</button><button type="submit" className="primary">{t('common.ok')}</button></footer>
      </form>
      {optionsOpen && <FieldOptionsDialog c={c} rLabelData={rLabelData} dataFields={dataFields} init={options ?? InitFieldOptions(rLabelData, dataFields)}
        close={(o) => { if (o) setOptions(o); setOptionsOpen(false); }} />}
    </Modal>
  );
}

/** The Layout list (datafieldoptionsdialog.ui). */
const LAYOUTS: [number, string][] = [
  [DataPilotFieldLayoutMode.TABULAR_LAYOUT, 'calc.pivotLayoutTabular'], [DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_TOP, 'calc.pivotLayoutOutlineTop'],
  [DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_BOTTOM, 'calc.pivotLayoutOutlineBottom'], [DataPilotFieldLayoutMode.COMPACT_LAYOUT, 'calc.pivotLayoutCompact'],
];

/** ScDPSubtotalOptDlg: how a field's items are sorted and laid out, which are shown and hidden. */
function FieldOptionsDialog({ c, rLabelData, dataFields, init, close }: { c: Controller; rLabelData: ScDPLabelData; dataFields: DataFieldName[]; init: FieldOptions; close: (o?: FieldOptions) => void }) {
  const [o, setO] = useState(init);
  const set = (p: Partial<FieldOptions>) => setO((x) => ({ ...x, ...p }));
  const noData = !dataFields.length;
  return (
    <Modal c={c} title={t('calc.pivotFieldOptionsTitle')} onClose={() => close()}>
      <form className="calc-dialog pivot-field-options" onSubmit={(e) => { e.preventDefault(); close(o); }}>
        <fieldset>
          <legend>{t('calc.pivotSortBy')}</legend>
          <select aria-label={t('calc.pivotSortBy')} value={o.nSortBy} onChange={(e) => set({ nSortBy: Number(e.target.value) })} data-testid="pivot-sortby">
            <option value={-1}>{rLabelData.getDisplayName()}</option>
            {dataFields.map((d, i) => <option key={i} value={i}>{d.maLayoutName}</option>)}
          </select>
          <div className="pivot-sort">
            {(['ascending', 'descending', 'manual'] as const).map((e) => (
              <label key={e} className="check"><input type="radio" name="sort" checked={o.eSort === e} onChange={() => set({ eSort: e })} /> {t(e === 'manual' ? 'calc.pivotSortManual' : `calc.${e}`)}</label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>{t('calc.pivotDisplayOptions')}</legend>
          <label className="field"><span>{t('calc.pivotLayoutMode')}</span>
            <select value={o.nLayoutMode} onChange={(e) => set({ nLayoutMode: Number(e.target.value) })} data-testid="pivot-layoutmode">
              {LAYOUTS.map(([v, k]) => <option key={v} value={v}>{t(k)}</option>)}
            </select>
          </label>
          <Toggle label={t('calc.pivotEmptyLine')} value={o.bEmptyLine} set={(b) => set({ bEmptyLine: b })} />
          <Toggle label={t('calc.pivotRepeatLabels')} value={o.bRepeatItemLabels} set={(b) => set({ bRepeatItemLabels: b })} />
        </fieldset>
        <fieldset disabled={noData}>
          <legend>{t('calc.pivotShowAutomatically')}</legend>
          <div className="pivot-autoshow">
            <label className="check"><input type="checkbox" checked={o.bShow} onChange={(e) => set({ bShow: e.target.checked })} /> {t('calc.pivotShow')}</label>
            <input type="number" min={1} required disabled={!o.bShow} aria-label={t('calc.pivotShowItems')} value={o.nShow || ''} onChange={(e) => set({ nShow: Math.trunc(Number(e.target.value)) })} />
            <span>{t('calc.pivotShowItems')}</span>
          </div>
          <label className="field"><span>{t('calc.pivotShowFrom')}</span>
            <select value={o.nShowFrom} disabled={!o.bShow} onChange={(e) => set({ nShowFrom: Number(e.target.value) })}>
              <option value={DataPilotFieldShowItemsMode.FROM_TOP}>{t('calc.chart.top')}</option>
              <option value={DataPilotFieldShowItemsMode.FROM_BOTTOM}>{t('calc.chart.bottom')}</option>
            </select>
          </label>
          <label className="field"><span>{t('calc.pivotShowUsing')}</span>
            <select value={o.nShowUsing} disabled={!o.bShow} onChange={(e) => set({ nShowUsing: Number(e.target.value) })}>
              {dataFields.map((d, i) => <option key={i} value={i}>{d.maLayoutName}</option>)}
            </select>
          </label>
        </fieldset>
        {rLabelData.maMembers.length > 0 && (
          <fieldset>
            <legend>{t('calc.pivotHideItems')}</legend>
            <div className="pivot-hide" data-testid="pivot-hide">
              {rLabelData.maMembers.map((m, n) => (
                <Toggle key={n} label={m.getDisplayName() || t('calc.emptyEntry')} value={o.aHidden[n]!} set={(b) => set({ aHidden: o.aHidden.map((x, i) => (i === n ? b : x)) })} />
              ))}
            </div>
          </fieldset>
        )}
        <footer><button type="button" onClick={() => close()}>{t('common.cancel')}</button><button type="submit" className="primary">{t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}

/** The number of conditions of ScPivotFilterDlg, and of its comparisons (= to <>). */
const PIVOT_QUERY_ROWS = 3, PIVOT_CONDITIONS = 6;

/** SID_DP_FILTER (ScPivotFilterDlg): conditions on the source data of the table at the cursor. */
export function PivotFilterDialog({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const [pDPObj] = useState(() => dpAtCursor(c));
  const pDesc = pDPObj?.GetSheetDesc();
  if (!pDPObj || !pDesc) return null;
  const aRange = pDesc.GetSourceRange();
  const nSrcTab = aRange.aStart.Tab();
  const aParam = pDesc.GetQueryParam();
  const cols: { n: number; label: string }[] = [];
  for (let nCol = aRange.aStart.Col(); nCol <= aRange.aEnd.Col(); nCol++) cols.push({ n: nCol, label: rDoc.GetString(nCol, aRange.aStart.Row(), nSrcTab) || `${t('calc.column')} ${ScColToAlpha(nCol)}` });
  const values = (nCol: number) => filterValues(rDoc, nCol, aRange.aStart.Row() + 1, aRange.aEnd.Row(), nSrcTab);
  const isValue = (d: ReturnType<typeof values>[number]) => d.GetStringType() === ScTypedStrDataType.Value;
  const sDbArea = pDesc.GetRangeName() || aRange.Format(rDoc, ScRefFlags.RANGE_ABS_3D);
  return (
    <FormDialog c={c} title={t('calc.names.filter')} wide onSubmit={(f) => {
      const p = aParam.clone();
      for (let i = 0; i < PIVOT_QUERY_ROWS; i++) p.GetEntry(i).Clear();
      readFilterRows(f, p, PIVOT_QUERY_ROWS);
      // a number or date of the column by its value, however the cell shows it
      for (let i = 0; i < PIVOT_QUERY_ROWS; i++) {
        const e = p.GetEntry(i), rItem = e.GetQueryItem();
        if (!e.bDoQuery || rItem.meType !== ScQueryEntry.ByString) continue;
        const pValue = values(e.nField).find((d) => isValue(d) && d.GetString() === rItem.maString);
        if (pValue) { rItem.meType = ScQueryEntry.ByValue; rItem.mfVal = pValue.GetValue(); if (!pValue.IsDate()) rItem.maString = String(rItem.mfVal); }
      }
      p.bInplace = false;
      p.nDestTab = p.nDestCol = p.nDestRow = 0;
      p.bCaseSens = f.get('case') === 'on';
      p.eSearchType = f.get('regex') === 'on' ? SearchType.Regexp : SearchType.Normal;
      applyPivotFilter(c, pDPObj, p);
    }}>
      <p>{t('calc.pivotDataRange')} {sDbArea}</p>
      <fieldset><legend>{t('calc.filterCriteria')}</legend>
        <FilterRows cols={cols} values={(n) => values(n).map((d) => d.GetString())} nConditions={PIVOT_CONDITIONS}
          entries={filterRowsOf(aParam, PIVOT_QUERY_ROWS, (n, v) => values(n).find((d) => isValue(d) && d.GetValue() === v)?.GetString() ?? String(v))} />
      </fieldset>
      <fieldset><legend>{t('calc.options')}</legend>
        <div className="grid2">
          <label className="check"><input type="checkbox" name="case" defaultChecked={aParam.bCaseSens} /> {t('calc.caseSensitive')}</label>
          <label className="check"><input type="checkbox" name="regex" defaultChecked={aParam.eSearchType === SearchType.Regexp} /> {t('calc.regularExpressions')}</label>
        </div>
      </fieldset>
    </FormDialog>
  );
}
