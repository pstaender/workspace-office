// The space around the cells in the grid window: the outline bars and the column and row headers.
import { ScOutlineMode, ScOutlineWindow } from '../lo/sc/source/ui/view/olinewin.ts';
import { ViewOption } from '../lo/sc/inc/viewopti.ts';
import { SC_SPLIT_BOTTOM, SC_SPLIT_BOTTOMLEFT, type ScViewData } from '../lo/sc/source/ui/view/viewdata.ts';

export const HEADER_HEIGHT = 20;

/** The breadth of the outline bars and headers of the shown sheet; the cells start at olW + hdrW, olH + hdrH. */
export function gridBorders(vd: ScViewData): { olW: number; olH: number; hdrW: number; hdrH: number } {
  const zoom = vd.GetZoomY();
  const hdrH = vd.GetOptions().GetOption(ViewOption.HEADER) ? Math.round(HEADER_HEIGHT * Math.min(1.6, Math.max(0.75, zoom))) : 0;
  // the row header fits the largest row number shown
  const lastRow = vd.GetPosY(SC_SPLIT_BOTTOM) + 200;
  const digits = String(lastRow + 1).length;
  const hdrW = hdrH ? Math.max(Math.round(36 * Math.min(1.6, Math.max(0.75, zoom))), digits * 8 + 12) : 0;
  // the outline bars (ScTabView::UpdateShow: the outline symbols option and groups in the direction)
  const bOutl = vd.GetOptions().GetOption(ViewOption.OUTLINER);
  const olH = bOutl ? new ScOutlineWindow(vd, ScOutlineMode.SC_OUTLINE_HOR, SC_SPLIT_BOTTOMLEFT, 0, 0).GetDepthSize() : 0;
  const olW = bOutl ? new ScOutlineWindow(vd, ScOutlineMode.SC_OUTLINE_VER, SC_SPLIT_BOTTOMLEFT, 0, 0).GetDepthSize() : 0;
  return { olW, olH, hdrW, hdrH };
}
