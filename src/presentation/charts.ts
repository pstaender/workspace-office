// Charts on slides in the web shell: Insert > Chart (sd's FuInsertOLE for SID_INSERT_DIAGRAM: a chart
// with default data of its own in the place of an empty placeholder, else in the middle of the
// visible part of the slide, without a background: ChartHelper::AdaptDefaultsForChart) and editing
// one (a double click), both in the suite's chart dialog.
import type { CommandTable } from '@shell/commands.ts';
import { OwnDataChartSettingsOf, type ChartEdit, type OwnDataChartSettings } from '@shell/chart.ts';
import { t } from '@shell/i18n.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '@lo/svx/source/svdraw/svdobj.ts';
import type { ChartModel } from '@lo/chart2/source/model/main/ChartModel.ts';
import { insertDefaultChart } from '@lo/chart2/source/model/main/ChartModel_Persistence.ts';
import { GetEmptyPresentationObject, InsertOrReplace } from '@lo/sd/source/ui/table/tablefunction.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import { TakeObjNameSingul } from '@lo/svx/source/svdraw/svdedtv.ts';
import type { Controller } from './controller.ts';
import { visibleRect } from './tables.ts';

/** The chart in the dialog; a new one with the placeholder it takes the place of. */
export type SlideChartEdit = ChartEdit<OwnDataChartSettings> & { pPickObj: SdrObject | null };

/** Insert > Chart. The chart is on the slide without undo until the dialog's OK (Cancel removes it again). */
export function insertChart(c: Controller): void {
  c.endTextEdit();
  const pPage = c.slide();
  const pPickObj = GetEmptyPresentationObject(pPage, c.view.GetMarkedObj(), PresObjKind.Chart);
  const pModel = insertDefaultChart({ sRow: t('chart.defaultRow'), sColumn: t('chart.defaultColumn') });
  pModel.maPageFill = null;
  let aRect: Rectangle;
  if (pPickObj) aRect = pPickObj.GetLogicRect().clone();
  else {
    const { Width, Height } = pModel.maVisualAreaSize, p = visibleRect(c).Center();
    const x = Math.round(p.X() - Width / 2), y = Math.round(p.Y() - Height / 2);
    aRect = new Rectangle(x, y, x + Width - 1, y + Height - 1);
  }
  const pObj = new SdrObject(SdrObjKind.OLE2, aRect);
  pObj.mpChart = pModel;
  c.drawTool = null;
  pPickObj?.SetVisible(false);
  c.view.LeaveAllGroup();
  pPage.InsertObject(pObj);
  c.view.UnmarkAll();
  c.view.MarkObj(pObj);
  c.chartEdit = { pObj, pOriginal: pModel, bNew: true, aInitial: OwnDataChartSettingsOf(pModel), pPickObj };
  c.setDialog('chart');
  c.notify();
}

/** Editing a chart in the chart dialog. */
export function editChart(c: Controller, pObj: SdrObject): void {
  if (!pObj.mpChart) return;
  c.endTextEdit();
  c.chartEdit = { pObj, pOriginal: pObj.mpChart, bNew: false, aInitial: OwnDataChartSettingsOf(pObj.mpChart), pPickObj: null };
  c.setDialog('chart');
  c.notify();
}

/** Shows the dialog's chart in the object while the dialog is open. */
export function previewChart(c: Controller, m: ChartModel): void {
  if (!c.chartEdit) return;
  c.chartEdit.pObj.mpChart = m;
  c.notify();
}

/** Ends the dialog: the slide as it was before it. */
function endChartEdit(c: Controller): SlideChartEdit | null {
  const e = c.chartEdit;
  if (!e) return null;
  c.chartEdit = null;
  e.pObj.mpChart = e.pOriginal;
  if (e.bNew) {
    const pPage = c.slide(), n = pPage.GetOrdNum(e.pObj);
    c.view.UnmarkAll();
    if (n >= 0) pPage.RemoveObject(n);
    e.pPickObj?.SetVisible(true);
  }
  return e;
}

/** The dialog's OK: a new chart is inserted, an edited one changed, as one undo step. */
export function finishChart(c: Controller, m: ChartModel): void {
  const e = endChartEdit(c);
  if (!e) return;
  if (e.bNew) {
    e.pObj.mpChart = m;
    InsertOrReplace(c.view, c.slide(), e.pPickObj, e.pObj, PresObjKind.Chart, TakeObjNameSingul(e.pObj));
  } else if (m !== e.pOriginal) {
    c.doc.BegUndo(t('calc.chart.undo'));
    e.pObj.mpChart = m;
    c.doc.SetChanged();
    c.doc.EndUndo();
  }
  c.notify();
}

/** The dialog's Cancel: a new chart is removed, an edited one gets its model back. */
export function cancelChart(c: Controller): void { if (endChartEdit(c)) c.notify(); }

export const CHART_COMMANDS: CommandTable<Controller> = {
  '.uno:InsertObjectChart': { exec: (c) => insertChart(c), enabled: (c) => c.showsPage() },
};
