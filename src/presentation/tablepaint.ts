// Paints a table (svx's ViewContactOfTableObj and cellprimitive2d): the cells' fills with their
// texts, then the borders the table's layout chose at each edge, runs of the same line in one stroke.
import type { Cell } from '@lo/svx/source/table/cell.ts';
import type { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import type { SvxBorderLine, SvxBorderLineStyle } from '@lo/svx/source/table/tabledesign.ts';

/** The dashes of a line style (svtools' GetDashing), scaled by the pattern's 10 twips whatever the line's width (sdrframeborderprimitive2d). */
const PATTERN_SCALE = 10 * (127 / 72);
const DASHES: Partial<Record<SvxBorderLineStyle, number[]>> = { dotted: [1, 2], dashed: [16, 5], 'dash-dot': [16, 5, 5, 5], 'dash-dot-dot': [16, 5, 5, 5, 5, 5] };

const sameLine = (a: SvxBorderLine | null, b: SvxBorderLine | null): boolean => a === b || (!!a && !!b && a.nWidth === b.nWidth && a.aColor === b.aColor && a.eStyle === b.eStyle);

function strokeLine(ctx: CanvasRenderingContext2D, l: SvxBorderLine, x1: number, y1: number, x2: number, y2: number): void {
  // a hairline is a device pixel wide
  const px = 1 / (Math.abs(ctx.getTransform().a) || 1);
  const w = Math.max(l.nWidth, px);
  ctx.strokeStyle = l.aColor;
  ctx.setLineDash((DASHES[l.eStyle] ?? []).map((n) => n * PATTERN_SCALE));
  ctx.lineCap = l.eStyle === 'solid' || l.eStyle === 'double' ? 'square' : 'butt';
  const line = (d: number, lw: number): void => {
    const dx = x1 === x2 ? d : 0, dy = y1 === y2 ? d : 0;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x1 + dx, y1 + dy);
    ctx.lineTo(x2 + dx, y2 + dy);
    ctx.stroke();
  };
  if (l.eStyle === 'double' && w >= 3 * px) { line(-w / 3, w / 3); line(w / 3, w / 3); } else line(0, w);
}

export function paintTable(ctx: CanvasRenderingContext2D, pTable: SdrTableObj, fnText: (pCell: Cell) => void): void {
  const lay = pTable.getTableLayouter();
  const r = pTable.GetSnapRect();
  const rows = pTable.getTable().getRows();
  const cells = rows.flatMap((x) => x.maCells).filter((c) => !c.isMerged());
  // an opaque cell reaches a pixel under its opaque neighbours, so that no seam shows between them
  const px = 1 / (Math.abs(ctx.getTransform().a) || 1);
  const opaque = (c: Cell | undefined): boolean => { const s = c?.GetItemSet(); return !!s?.XATTR_FILLCOLOR && !s.XATTR_FILLTRANSPARENCE && !c!.isMerged(); };
  for (const [nRow, nCol, c] of rows.flatMap((x, y) => x.maCells.map((c, i) => [y, i, c] as const))) {
    if (c.isMerged()) continue;
    const s = c.GetItemSet();
    const nRight = opaque(c) && opaque(rows[nRow]!.maCells[nCol + c.getColumnSpan()]) ? px : 0, nBottom = opaque(c) && opaque(rows[nRow + c.getRowSpan()]?.maCells[nCol]) ? px : 0;
    if (s.XATTR_FILLCOLOR) {
      const q = c.GetLogicRect();
      ctx.save();
      ctx.globalAlpha *= 1 - (s.XATTR_FILLTRANSPARENCE ?? 0) / 100;
      ctx.fillStyle = s.XATTR_FILLCOLOR;
      ctx.fillRect(q.Left(), q.Top(), q.Right() - q.Left() + nRight, q.Bottom() - q.Top() + nBottom);
      ctx.restore();
    }
  }
  for (const c of cells) fnText(c);
  const nCols = pTable.getColumnCount(), nRows = pTable.getRowCount();
  const xs = [r.Left()], ys = [r.Top()];
  for (let i = 0; i < nCols; i++) xs.push(xs[i]! + lay.getColumnWidth(i));
  for (let i = 0; i < nRows; i++) ys.push(ys[i]! + lay.getRowHeight(i));
  ctx.save();
  for (let y = 0; y <= nRows; y++) {
    for (let x = 0; x < nCols;) {
      const l = lay.getBorderLine(x, y, true);
      let e = x + 1;
      while (e < nCols && sameLine(lay.getBorderLine(e, y, true), l)) e++;
      if (l) strokeLine(ctx, l, xs[x]!, ys[y]!, xs[e]!, ys[y]!);
      x = e;
    }
  }
  for (let x = 0; x <= nCols; x++) {
    for (let y = 0; y < nRows;) {
      const l = lay.getBorderLine(x, y, false);
      let e = y + 1;
      while (e < nRows && sameLine(lay.getBorderLine(x, e, false), l)) e++;
      if (l) strokeLine(ctx, l, xs[x]!, ys[y]!, xs[x]!, ys[e]!);
      y = e;
    }
  }
  ctx.restore();
}
