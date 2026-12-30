// Calc's chart dialog: the shared one (@shell/ui/ChartDialog.tsx) with the page of the cell range the
// chart's data is taken from.
import type { Controller } from '../controller.ts';
import { ChartDialog as SharedChartDialog } from '@shell/ui/ChartDialog.tsx';
import { Field } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { BuildChart, cancelChart, finishChart, previewChart, type ChartSettings } from '../chart.ts';

export function ChartDialog({ c }: { c: Controller }) {
  return (
    <SharedChartDialog c={c} edit={c.chartEdit} className="calc-dialog"
      build={(e, s) => BuildChart(c, s, e.bNew ? null : e.pOriginal, e.bNew ? null : e.aInitial)}
      preview={(m) => previewChart(c, m)} finish={(m) => finishChart(c, m)} cancel={() => cancelChart(c)}
      dataLabel={t('calc.chart.dataRange')}
      dataPage={(s, set, result) => <RangePage s={s} set={set} sError={typeof result === 'string' ? result : null} />} />
  );
}

function RangePage({ s, set, sError }: { s: ChartSettings; set: (p: Partial<ChartSettings>) => void; sError: string | null }) {
  return (
    <>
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
    </>
  );
}
