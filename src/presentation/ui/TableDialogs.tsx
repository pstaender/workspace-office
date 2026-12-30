// The dialogs of tables on slides: Insert Table (cui's newtabledialog.ui), Insert Rows and Insert
// Columns (insertrowcolumn.ui), Split Cells (splitcellsdialog.ui), Table Properties (the cells'
// borders, background and spacing: formatcellsdialog.ui) and Table Design (the sidebar's panel
// tabledesignpanel.ui as a dialog).
import { useState, type FormEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { tableStyleName } from '../tables.ts';
import { Actions, Field, Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { menuLabel } from './labels.ts';
import type { SvxBorderLine, SvxBorderLineStyle } from '@lo/svx/source/table/tabledesign.ts';
import type { TableBorders } from '@lo/svx/source/table/tablecontroller.ts';
import type { TableStyleSettings } from '@lo/svx/source/table/svdotable.ts';

const title = (cmd: string): string => menuLabel(cmd).replace(/~|\.\.\.$|…$/g, '');

function TableForm({ c, name, children, onSubmit }: { c: Controller; name: string; children: ReactNode; onSubmit: (f: FormData) => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    c.setDialog(null);
    onSubmit(f);
    c.notify();
    c.focusEditor();
  };
  return <Modal c={c} title={name}><form onSubmit={submit}>{children}<Actions c={c} /></form></Modal>;
}

const num = (f: FormData, k: string, nMin: number, nMax: number): number => Math.max(nMin, Math.min(nMax, Math.round(Number(f.get(k))) || nMin));

function InsertTable({ c }: { c: Controller }) {
  return (
    <TableForm c={c} name={t('presentation.table.insert')} onSubmit={(f) => c.tables.insert(num(f, 'columns', 1, 75), num(f, 'rows', 1, 75))}>
      <Field label={t('presentation.table.columns')}><input name="columns" type="number" min={1} max={75} defaultValue={5} data-testid="table-columns" autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
      <Field label={t('presentation.table.rows')}><input name="rows" type="number" min={1} max={75} defaultValue={2} data-testid="table-rows" /></Field>
    </TableForm>
  );
}

function InsertRowsColumns({ c, bRows }: { c: Controller; bRows: boolean }) {
  return (
    <TableForm c={c} name={t(bRows ? 'table.insertRows' : 'table.insertCols')} onSubmit={(f) => c.tables.controller.onInsert(bRows ? 'row' : 'column', num(f, 'count', 1, 99), f.get('where') === 'after')}>
      <Field label={t('table.number')}><input name="count" type="number" min={1} max={99} defaultValue={1} data-testid="table-insert-count" autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
      <fieldset>
        <legend>{t('table.position')}</legend>
        <label><input type="radio" name="where" value="before" />{t('table.before')}</label>
        <label><input type="radio" name="where" value="after" defaultChecked />{t('table.after')}</label>
      </fieldset>
    </TableForm>
  );
}

function SplitCells({ c }: { c: Controller }) {
  return (
    <TableForm c={c} name={t('table.splitCells')} onSubmit={(f) => c.tables.controller.SplitMarkedCells(num(f, 'count', 2, 99), f.get('direction') === 'horizontal')}>
      <Field label={t('table.splitInto')}><input name="count" type="number" min={2} max={99} defaultValue={2} data-testid="table-split-count" autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
      <fieldset>
        <legend>{t('table.direction')}</legend>
        <label><input type="radio" name="direction" value="horizontal" data-testid="table-split-horizontal" defaultChecked />{t('table.horizontally')}</label>
        <label><input type="radio" name="direction" value="vertical" data-testid="table-split-vertical" />{t('table.vertically')}</label>
      </fieldset>
    </TableForm>
  );
}

type Preset = 'keep' | 'none' | 'outer' | 'all' | 'horizontal' | 'vertical';
const PRESETS: Preset[] = ['keep', 'none', 'outer', 'all', 'horizontal', 'vertical'];
const LINE_STYLES: SvxBorderLineStyle[] = ['solid', 'dotted', 'dashed', 'dash-dot', 'double'];

/** The borders tab's presets: the outer border alone, with all inner lines, or with the horizontal or vertical ones. */
function presetBorders(p: Preset, l: SvxBorderLine): TableBorders | null {
  if (p === 'keep') return null;
  const o = p === 'none' ? null : l;
  return { pLeft: o, pRight: o, pTop: o, pBottom: o, pHori: p === 'all' || p === 'horizontal' ? l : null, pVert: p === 'all' || p === 'vertical' ? l : null };
}

function TableProperties({ c }: { c: Controller }) {
  const cells = c.tables.controller.selectedCells();
  const first = cells[0];
  const s = first?.GetItemSet() ?? {};
  const [ePreset, setPreset] = useState<Preset>('keep');
  const [eFill, setFill] = useState<'keep' | 'none' | 'color'>('keep');
  const cm = (n: number) => (n / 1000).toFixed(2);
  const box = first?.GetBox();
  const line = box?.pTop ?? box?.pLeft ?? null;
  return (
    <TableForm c={c} name={title('.uno:TableDialog')} onSubmit={(f) => {
      const ctl = c.tables.controller;
      c.doc.BegUndo(title('.uno:TableDialog'));
      const b = presetBorders(ePreset, { nWidth: Math.max(0, Math.round(Number(f.get('width')) * 2540 / 72)), aColor: String(f.get('linecolor') ?? '#000000'), eStyle: String(f.get('linestyle') ?? 'solid') as SvxBorderLineStyle });
      if (b) ctl.ApplyBorderAttr(b);
      if (eFill !== 'keep') ctl.SetAttrToSelectedCells({ XATTR_FILLCOLOR: eFill === 'none' ? null : String(f.get('fillcolor')), XATTR_FILLTRANSPARENCE: 0 });
      const d: Record<string, number> = {};
      for (const [k, item, old] of [['left', 'SDRATTR_TEXT_LEFTDIST', first?.GetTextLeftDistance()], ['right', 'SDRATTR_TEXT_RIGHTDIST', first?.GetTextRightDistance()], ['top', 'SDRATTR_TEXT_UPPERDIST', first?.GetTextUpperDistance()], ['bottom', 'SDRATTR_TEXT_LOWERDIST', first?.GetTextLowerDistance()]] as const) {
        if (String(f.get(k)) !== cm(old ?? 0)) d[item] = Math.max(0, Math.round(Number(f.get(k)) * 1000) || 0);
      }
      if (Object.keys(d).length) ctl.SetAttrToSelectedCells(d);
      c.doc.EndUndo();
    }}>
      <fieldset>
        <legend>{t('presentation.table.borders')}</legend>
        <Field label={t('presentation.table.arrangement')}>
          <select data-testid="table-borders" value={ePreset} onChange={(e) => setPreset(e.currentTarget.value as Preset)}>{PRESETS.map((p) => <option key={p} value={p}>{t(`presentation.table.borders.${p}`)}</option>)}</select>
        </Field>
        {ePreset !== 'keep' && ePreset !== 'none' && (<>
          <Field label={t('presentation.table.lineStyle')}><select name="linestyle" defaultValue={line?.eStyle ?? 'solid'}>{LINE_STYLES.map((l) => <option key={l} value={l}>{t(`presentation.table.line.${l}`)}</option>)}</select></Field>
          <Field label={t('presentation.table.lineWidth')}><input name="width" type="number" min={0} max={18} step={0.05} defaultValue={line ? Math.round(line.nWidth * 72 / 2540 * 20) / 20 : 0.75} data-testid="table-line-width" /></Field>
          <Field label={t('presentation.table.lineColor')}><input name="linecolor" type="color" defaultValue={line?.aColor ?? '#000000'} data-testid="table-line-color" /></Field>
        </>)}
      </fieldset>
      <fieldset>
        <legend>{t('presentation.table.background')}</legend>
        <Field label={t('presentation.table.fill')}>
          <select data-testid="table-fill" value={eFill} onChange={(e) => setFill(e.currentTarget.value as typeof eFill)}>{(['keep', 'none', 'color'] as const).map((p) => <option key={p} value={p}>{t(`presentation.table.fill.${p}`)}</option>)}</select>
        </Field>
        {eFill === 'color' && <Field label={t('presentation.background.color')}><input name="fillcolor" type="color" defaultValue={s.XATTR_FILLCOLOR ?? '#b4c7dc'} data-testid="table-fill-color" /></Field>}
      </fieldset>
      <fieldset>
        <legend>{t('presentation.table.padding')}</legend>
        {([['left', first?.GetTextLeftDistance()], ['right', first?.GetTextRightDistance()], ['top', first?.GetTextUpperDistance()], ['bottom', first?.GetTextLowerDistance()]] as const).map(([k, v]) => (
          <Field key={k} label={t(`presentation.table.padding.${k}`)}><input name={k} type="number" min={0} max={10} step={0.01} defaultValue={cm(v ?? 0)} data-testid={`table-padding-${k}`} /></Field>
        ))}
      </fieldset>
    </TableForm>
  );
}

const SETTINGS: [keyof TableStyleSettings, string][] = [
  ['mbUseFirstRow', 'headerRow'], ['mbUseLastRow', 'totalRow'], ['mbUseRowBanding', 'bandedRows'], ['mbUseFirstColumn', 'firstColumn'], ['mbUseLastColumn', 'lastColumn'], ['mbUseColumnBanding', 'bandedColumns'],
];

/** Table Design: the table style and which of its parts apply. */
function TableDesign({ c }: { c: Controller }) {
  const p = c.tables.GetTable();
  if (!p) return null;
  const settings = p.getTableStyleSettings(), sOld = p.getTableStyle()?.getName() ?? '';
  const designs = c.doc.GetTableDesignFamily().getDesigns();
  const own = (n: string) => ['default', 'black-dark', 'black-gray', 'blue-dark', 'blue-gray', 'orange-dark', 'orange-gray', 'teal-dark', 'teal-gray', 'magenta-dark', 'magenta-gray'].includes(n);
  return (
    <TableForm c={c} name={title('.uno:TableDesign')} onSubmit={(f) => {
      const ctl = c.tables.controller;
      const sNew = String(f.get('style') ?? ''), pStyle = c.doc.GetTableDesignFamily().getByName(sNew);
      const r = Object.fromEntries(SETTINGS.map(([k]) => [k, f.get(k) !== null])) as unknown as TableStyleSettings;
      c.doc.BegUndo(title('.uno:TableDesign'));
      if (pStyle && sNew !== sOld) ctl.SetTableStyle(pStyle);
      if (SETTINGS.some(([k]) => r[k] !== settings[k])) ctl.SetTableStyleSettings(r);
      c.doc.EndUndo();
    }}>
      <Field label={t('presentation.table.style')}>
        <select name="style" defaultValue={sOld} data-testid="table-style" autoFocus>
          {!sOld && <option value="">{t('presentation.table.noStyle')}</option>}
          {designs.map((d) => <option key={d.getName()} value={d.getName()}>{own(d.getName()) ? tableStyleName(d.getName()) : d.getName()}</option>)}
        </select>
      </Field>
      <fieldset>
        <legend>{t('presentation.table.styleOptions')}</legend>
        {SETTINGS.map(([k, s]) => <label key={k}><input type="checkbox" name={k} defaultChecked={settings[k]} data-testid={`table-${s}`} />{t(`presentation.table.${s}`)}</label>)}
      </fieldset>
    </TableForm>
  );
}

export function TableDialog({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'inserttable': return <InsertTable c={c} />;
    case 'insertrows': case 'insertcolumns': return <InsertRowsColumns c={c} bRows={c.dialog === 'insertrows'} />;
    case 'splitcell': return <SplitCells c={c} />;
    case 'tableproperties': return <TableProperties c={c} />;
    case 'tabledesign': return <TableDesign c={c} />;
    default: return null;
  }
}
