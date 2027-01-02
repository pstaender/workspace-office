// The live preview of the cell style dialogs (not upstream): a strip of a sheet of its own, painted
// as the sheet is, whose cells have the dialog's attributes.
import { useEffect, useRef, useState } from 'react';
import type { Controller } from '../controller.ts';
import { useDark } from './GridWin.tsx';
import { t } from '@shell/i18n.ts';
import { ScAddress } from '@lo/sc/inc/address.ts';
import { SC_ITEM_IDS, type ScItemSet } from '@lo/sc/inc/scitems.ts';
import { ScDocShell } from '@lo/sc/source/ui/docshell/docsh.ts';
import { DrawPane } from '@lo/sc/source/ui/view/gridwin4.ts';
import { SC_SPLIT_BOTTOMLEFT, ScViewData } from '@lo/sc/source/ui/view/viewdata.ts';
import { DARK_GRID_COLORS } from './gridcolors.ts';
import type { CellAttrSource } from './FormatCells.tsx';

const TWIPS = 15; // per pixel, at 100%
/** The strip: a narrow column and a low row before the cells show their borders. */
const PAD_X = 12, PAD_Y = 10, CELL_H = 56, HEIGHT = CELL_H + 2 * PAD_Y;
const CELLS = 4;

/** A new document with the samples: a text, a number, a negative one and a text longer than its cell. */
function sampleSheet(c: Controller): ScViewData {
  const sh = new ScDocShell(), rDoc = sh.GetDocument();
  rDoc.SetRefDevice(c.measurer);
  rDoc.SetString(new ScAddress(1, 1, 0), 'AaBbCcYyZz');
  rDoc.SetValue(new ScAddress(2, 1, 0), 1234.5678);
  rDoc.SetValue(new ScAddress(3, 1, 0), -1234.5678);
  rDoc.SetString(new ScAddress(4, 1, 0), t('calc.style.sampleText'));
  rDoc.SetColWidth(0, 0, PAD_X * TWIPS);
  rDoc.SetRowHeight(0, 0, PAD_Y * TWIPS);
  rDoc.SetRowHeight(1, 0, CELL_H * TWIPS);
  const vd = new ScViewData(sh);
  vd.SetCurX(CELLS + 20); // the cursor is out of sight
  return vd;
}

/** `look` reads the dialog's attributes; the strip is painted after every change of the dialog. */
export function SamplePreview({ c, look }: { c: Controller; look: () => CellAttrSource | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dark = useDark();
  const [vd] = useState(() => sampleSheet(c));
  const paint = () => {
    const canvas = ref.current, p = look();
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !p) return;
    const W = canvas.clientWidth, dpr = window.devicePixelRatio || 1;
    if (!W) return;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(HEIGHT * dpr);
    const rDoc = vd.GetDocument(), nCell = Math.floor((W - 2 * PAD_X) / CELLS);
    for (let i = 1; i <= CELLS; i++) rDoc.SetColWidth(i, 0, nCell * TWIPS);
    rDoc.ApplyPatternAreaTab(1, 1, CELLS, 1, 0, Object.fromEntries(SC_ITEM_IDS.map((k) => [k, p.GetItem(k)])) as ScItemSet);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textBaseline = 'alphabetic';
    DrawPane(ctx, vd, SC_SPLIT_BOTTOMLEFT, 0, 0, W, HEIGHT, c.measurer, { colors: dark ? DARK_GRID_COLORS : {} });
  };
  const latest = useRef(paint);
  useEffect(() => { latest.current = paint; paint(); });
  useEffect(() => {
    const again = () => latest.current();
    // (also the first painting: the dialog is not open yet when its content is rendered)
    const size = new ResizeObserver(again);
    size.observe(ref.current!);
    document.fonts.addEventListener('loadingdone', again);
    return () => { size.disconnect(); document.fonts.removeEventListener('loadingdone', again); };
  }, []);
  return <canvas ref={ref} className="calc-sample-preview" role="img" aria-label={t('calc.preview')} data-testid="sample-preview" style={{ height: HEIGHT }} />;
}
