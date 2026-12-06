// The chart wizard (chart2's wizarddialog: chart type, data range, chart elements; Insert > Chart)
// as one dialog with pages, also used to edit a chart (double-click). Each change is shown in the
// chart behind the dialog; OK keeps it as one undo step, Cancel restores the chart (or removes a
// new one).
import { useEffect, useId, useMemo, useState } from 'react';
import type { Controller } from '../controller.ts';
import { Field, Modal, Panel, Tabs } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import type { LegendPosition } from '@lo/chart2/source/model/main/ChartModel.ts';
import { BuildChart, cancelChart, finishChart, previewChart, type ChartSettings } from '../chart.ts';

const T = 'com.sun.star.chart2.template.';

/** The chart types of the wizard's list and their variants (ChartTypeDialogController's sub types). */
const TYPES: { id: string; label: string; variants: { template: string; label: string }[] }[] = [
  { id: 'column', label: 'calc.chart.column', variants: [{ template: 'Column', label: 'calc.chart.normal' }, { template: 'StackedColumn', label: 'calc.chart.stacked' }, { template: 'PercentStackedColumn', label: 'calc.chart.percentStacked' }] },
  { id: 'bar', label: 'calc.chart.bar', variants: [{ template: 'Bar', label: 'calc.chart.normal' }, { template: 'StackedBar', label: 'calc.chart.stacked' }, { template: 'PercentStackedBar', label: 'calc.chart.percentStacked' }] },
  { id: 'pie', label: 'calc.chart.pie', variants: [{ template: 'Pie', label: 'calc.chart.normal' }, { template: 'Donut', label: 'calc.chart.donut' }] },
  { id: 'area', label: 'calc.chart.area', variants: [{ template: 'Area', label: 'calc.chart.normal' }, { template: 'StackedArea', label: 'calc.chart.stacked' }, { template: 'PercentStackedArea', label: 'calc.chart.percentStacked' }] },
  { id: 'line', label: 'calc.chart.line', variants: [{ template: 'Symbol', label: 'calc.chart.pointsOnly' }, { template: 'LineSymbol', label: 'calc.chart.pointsAndLines' }, { template: 'Line', label: 'calc.chart.linesOnly' }, { template: 'StackedLineSymbol', label: 'calc.chart.stacked' }, { template: 'PercentStackedLineSymbol', label: 'calc.chart.percentStacked' }] },
  { id: 'xy', label: 'calc.chart.xy', variants: [{ template: 'ScatterSymbol', label: 'calc.chart.pointsOnly' }, { template: 'ScatterLineSymbol', label: 'calc.chart.pointsAndLines' }, { template: 'ScatterLine', label: 'calc.chart.linesOnly' }] },
];
const typeOf = (sTemplate: string) => TYPES.find((ty) => ty.variants.some((v) => T + v.template === sTemplate)) ?? TYPES[0]!;

export function ChartDialog({ c }: { c: Controller }) {
  const e = c.chartEdit;
  const [s, setS] = useState<ChartSettings | null>(() => e?.aInitial ?? null);
  const [tab, setTab] = useState('type');
  const sTypeId = useId();
  const result = useMemo(() => (e && s ? BuildChart(c, s, e.bNew ? null : e.pOriginal, e.bNew ? null : e.aInitial) : null), [c, e, s]);
  useEffect(() => { if (result && typeof result !== 'string') previewChart(c, result); }, [c, result]);
  // closed in any other way than Finish (Escape, another dialog): as Cancel
  useEffect(() => () => cancelChart(c), [c]);
  if (!e || !s) return null;
  const set = (p: Partial<ChartSettings>) => setS({ ...s, ...p });
  const ty = typeOf(s.sTemplate);
  const bPie = ty.id === 'pie';
  const sError = typeof result === 'string' ? result : null;
  const close = () => { cancelChart(c); c.setDialog(null); c.focusEditor(); };
  const labels = { type: t('calc.chart.type'), range: t('calc.chart.dataRange'), elements: t('calc.chart.elements') };
  return (
    <Modal c={c} title={t(e.bNew ? 'calc.chart.wizard' : 'calc.chart.edit')} wide onClose={close}>
      <form className="calc-dialog" data-testid="chart-dialog" onSubmit={(ev) => {
        ev.preventDefault();
        if (!result || typeof result === 'string') return;
        finishChart(c, result);
        c.setDialog(null);
        c.focusEditor();
      }}>
        <Tabs ids={['type', 'range', 'elements']} labels={labels} current={tab} onChange={setTab} label={t('calc.chart.wizard')} />
        <div className="tab-pages">
          <Panel id="type" current={tab}>
            {/* chartdialog's type page: the label above the list of types, the variants beside it */}
            <div className="chart-type-page">
              <label htmlFor={sTypeId}>{t('calc.chart.chooseType')}</label>
              <select id={sTypeId} size={TYPES.length} value={ty.id} data-testid="chart-type" onChange={(ev) => { const n = TYPES.find((x) => x.id === ev.target.value)!; set({ sTemplate: T + n.variants[0]!.template }); }}>
                {TYPES.map((x) => <option key={x.id} value={x.id}>{t(x.label)}</option>)}
              </select>
              <fieldset><legend>{t(ty.label)}</legend>
                {ty.variants.map((v) => (
                  <label key={v.template} className="check"><input type="radio" name="variant" checked={s.sTemplate === T + v.template} onChange={() => set({ sTemplate: T + v.template })} /> {t(v.label)}</label>
                ))}
              </fieldset>
            </div>
          </Panel>
          <Panel id="range" current={tab}>
            <Field label={t('calc.chart.range')}>
              <input data-testid="chart-range" value={s.sRange} onChange={(ev) => set({ sRange: ev.target.value })} aria-invalid={!!sError} />
            </Field>
            <fieldset><legend>{t('calc.chart.series')}</legend>
              <label className="check"><input type="radio" name="rowsource" checked={s.eRowSource === 'rows'} onChange={() => set({ eRowSource: 'rows' })} /> {t('calc.chart.inRows')}</label>
              <label className="check"><input type="radio" name="rowsource" checked={s.eRowSource === 'columns'} onChange={() => set({ eRowSource: 'columns' })} /> {t('calc.chart.inColumns')}</label>
            </fieldset>
            <label className="check"><input type="checkbox" checked={s.bFirstRowAsLabel} onChange={(ev) => set({ bFirstRowAsLabel: ev.target.checked })} /> {t('calc.chart.firstRowLabel')}</label>
            <label className="check"><input type="checkbox" checked={s.bFirstColumnAsLabel} onChange={(ev) => set({ bFirstColumnAsLabel: ev.target.checked })} /> {t('calc.chart.firstColumnLabel')}</label>
            {sError && <p role="alert" className="error">{sError}</p>}
          </Panel>
          <Panel id="elements" current={tab}>
            <Field label={t('calc.chart.title')}><input data-testid="chart-title" value={s.sTitle} onChange={(ev) => set({ sTitle: ev.target.value })} /></Field>
            <Field label={t('calc.chart.subtitle')}><input value={s.sSubTitle} onChange={(ev) => set({ sSubTitle: ev.target.value })} /></Field>
            {!bPie && <>
              <Field label={t('calc.chart.xAxis')}><input value={s.sXTitle} onChange={(ev) => set({ sXTitle: ev.target.value })} /></Field>
              <Field label={t('calc.chart.yAxis')}><input value={s.sYTitle} onChange={(ev) => set({ sYTitle: ev.target.value })} /></Field>
            </>}
            <div className="row">
              <label className="check"><input type="checkbox" data-testid="chart-legend" checked={s.bLegend} onChange={(ev) => set({ bLegend: ev.target.checked })} /> {t('calc.chart.legend')}</label>
              <select value={s.eLegendPosition} disabled={!s.bLegend} aria-label={t('calc.chart.legendPosition')} onChange={(ev) => set({ eLegendPosition: ev.target.value as LegendPosition })}>
                <option value="start">{t('calc.chart.left')}</option>
                <option value="end">{t('calc.chart.right')}</option>
                <option value="top">{t('calc.chart.top')}</option>
                <option value="bottom">{t('calc.chart.bottom')}</option>
              </select>
            </div>
            {!bPie && <fieldset><legend>{t('calc.chart.grids')}</legend>
              <label className="check"><input type="checkbox" checked={s.bGridX} onChange={(ev) => set({ bGridX: ev.target.checked })} /> {t('calc.chart.xAxis')}</label>
              <label className="check"><input type="checkbox" checked={s.bGridY} onChange={(ev) => set({ bGridY: ev.target.checked })} /> {t('calc.chart.yAxis')}</label>
            </fieldset>}
            <label className="check"><input type="checkbox" data-testid="chart-labels" checked={s.bDataLabels} onChange={(ev) => set({ bDataLabels: ev.target.checked })} /> {t('calc.chart.dataLabels')}</label>
          </Panel>
        </div>
        <footer>
          <button type="button" onClick={close}>{t('common.cancel')}</button>
          <button type="submit" className="primary" disabled={!!sError}>{t('calc.chart.finish')}</button>
        </footer>
      </form>
    </Modal>
  );
}
