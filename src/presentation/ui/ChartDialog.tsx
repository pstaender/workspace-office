// Presentation's chart dialog: the suite's (@shell/ui/ChartDialog.tsx) with the data table of the
// chart's own data.
import type { Controller } from '../controller.ts';
import { ChartDialog as SharedChartDialog } from '@shell/ui/ChartDialog.tsx';
import { ChartData } from '@shell/ui/ChartData.tsx';
import { BuildOwnDataChart, type OwnDataChartSettings } from '@shell/chart.ts';
import { t } from '@shell/i18n.ts';
import { cancelChart, finishChart, previewChart } from '../charts.ts';

export function ChartDialog({ c }: { c: Controller }) {
  return (
    <SharedChartDialog<OwnDataChartSettings> c={c} edit={c.chartEdit}
      build={(_, s) => BuildOwnDataChart(s)}
      preview={(m) => previewChart(c, m)} finish={(m) => finishChart(c, m)} cancel={() => cancelChart(c)}
      dataLabel={t('chart.data')}
      dataPage={(_, set, m) => m && typeof m !== 'string' && <ChartData m={m} onChange={(pData) => set({ pData })} />} />
  );
}
