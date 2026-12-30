// The slide view's rotation mode (SdrDragMode::Rotate: SdrDragRotate and SdrDragShear): the marked
// objects' corner handles turn them about the pivot, which can be dragged, the handles between them
// slant shapes; Shift turns and slants in steps of 15 degrees.
import type { SdrHdl, SdrHdlKind } from '@lo/svx/source/svdraw/svdedtv.ts';
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { DragRotateAngle, DragShearAngle, IsShearAllowed, RotateMarkedObj, ShearMarkedObj } from '@lo/svx/source/svdraw/svddrgmt.ts';
import { NbcRotate, NbcShear } from '@lo/svx/source/svdraw/svdtrans.ts';
import { Point } from '@lo/tools/source/generic/gen.ts';
import type { Controller } from '../controller.ts';

/** The marked objects being turned: how they would be, the pivot while it is moved, and the angle (clockwise, or a slant to the left). */
export interface TurnDrag { kind: 'turn'; preview: SdrObject[]; pivot: Point; nAngle: number | null }

const isSide = (e: SdrHdlKind) => e === 'Upper' || e === 'Lower' || e === 'Left' || e === 'Right';
const OPPOSITE: Partial<Record<SdrHdlKind, SdrHdlKind>> = { Upper: 'Lower', Lower: 'Upper', Left: 'Right', Right: 'Left' };

/** The pivot (SdrHdlKind::Ref1): the marked objects' centre until it is moved. */
export const pivotOf = (c: Controller): Point => c.pivot ?? c.view.GetMarkedObjRect()!.Center();
/** The handles of the mode: the corners, and between them only for shapes that can be slanted, unturned. */
const handles = (c: Controller): SdrHdl[] => {
  const bShear = IsShearAllowed(c.view) && c.view.GetMarkedObjectList().every((o) => !o.GetRotateAngle() && !o.GetShearAngle());
  return c.view.GetHdlList().filter((h) => !isSide(h.eKind) || bShear);
};
const near = (p: Point, q: Point, nTol: number) => Math.abs(p.X() - q.X()) <= nTol && Math.abs(p.Y() - q.Y()) <= nTol;
const pick = (c: Controller, pt: Point, nTol: number): SdrHdl | 'pivot' | null => handles(c).reverse().find((h) => near(h.aPos, pt, nTol)) ?? (near(pivotOf(c), pt, nTol) ? 'pivot' : null);

export const isTurnHandle = (c: Controller, pt: Point, nTol: number): boolean => !!pick(c, pt, nTol);
export function turnCursor(c: Controller, pt: Point, nTol: number): string {
  const h = pick(c, pt, nTol);
  return !h || h === 'pivot' ? 'move' : !isSide(h.eKind) ? 'grab' : h.eKind === 'Left' || h.eKind === 'Right' ? 'ns-resize' : 'ew-resize';
}
/** A resize cursor for a turned object: the nearest of the four directions. */
export function turnedCursor(sCursor: string, nAngle: number): string {
  const l = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'], i = l.indexOf(sCursor);
  return i < 0 ? sCursor : l[(i + Math.round(nAngle / 45)) % 4]!;
}

/** Starts dragging the handle at a point: the drag for the view to show, what the mouse does with it, and its end. */
export function beginTurn(c: Controller, pt: Point, nTol: number): { drag: TurnDrag; move: (p: Point, ev: MouseEvent) => void; end: () => void } | null {
  const h = pick(c, pt, nTol);
  if (!h) return null;
  const pivot = pivotOf(c), objs = [...c.view.GetMarkedObjectList()];
  const drag: TurnDrag = { kind: 'turn', preview: [], pivot, nAngle: null };
  // (a click on it is one on the objects: back to their size handles)
  if (h === 'pivot') return { drag, move: (p) => { drag.pivot = p; }, end: () => { if (drag.pivot === pivot) c.setHandleMode(null); else c.pivot = drag.pivot; } };
  const show = (fn: (o: SdrObject) => void) => { drag.preview = objs.map((o) => { const n = o.CloneSdrObject(); fn(n); return n; }); };
  let nAngle = 0;
  if (isSide(h.eKind)) {
    const ref = c.view.GetHdlList().find((x) => x.eKind === OPPOSITE[h.eKind])!.aPos, bVShear = h.eKind === 'Left' || h.eKind === 'Right';
    return {
      drag,
      move: (p, ev) => { nAngle = DragShearAngle(h.eKind, ref, h.aPos, p, ev.shiftKey); drag.nAngle = -nAngle; show((o) => NbcShear(o, ref, nAngle, bVShear)); },
      end: () => ShearMarkedObj(c.view, ref, nAngle, bVShear),
    };
  }
  return {
    drag,
    move: (p, ev) => { nAngle = Math.round(DragRotateAngle(pivot, pt, p, ev.shiftKey) * 100) / 100; drag.nAngle = nAngle; show((o) => NbcRotate(o, pivot, nAngle)); },
    end: () => RotateMarkedObj(c.view, pivot, nAngle),
  };
}

/** Paints the mode's handles: circles at the corners, bars between them, the pivot as a crossed circle, and the angle while turning. */
export function paintTurnHandles(ctx: CanvasRenderingContext2D, c: Controller, nHalf: number, px: number, d: TurnDrag | null): void {
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5 * px;
  ctx.strokeStyle = '#1e6fd9';
  ctx.fillStyle = '#ffffff';
  for (const h of handles(c)) {
    const x = h.aPos.X(), y = h.aPos.Y();
    ctx.beginPath();
    if (!isSide(h.eKind)) ctx.arc(x, y, nHalf * 1.2, 0, 2 * Math.PI);
    else if (h.eKind === 'Left' || h.eKind === 'Right') ctx.rect(x - nHalf * 0.6, y - nHalf * 1.4, nHalf * 1.2, nHalf * 2.8);
    else ctx.rect(x - nHalf * 1.4, y - nHalf * 0.6, nHalf * 2.8, nHalf * 1.2);
    ctx.fill();
    ctx.stroke();
  }
  const p = d?.pivot ?? pivotOf(c), x = p.X(), y = p.Y(), r = nHalf * 1.4;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.fill();
  ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
  ctx.stroke();
  if (d?.nAngle != null) {
    // the angle, counterclockwise as in Position and Size
    const text = `${Math.round(-d.nAngle * 10) / 10 || 0}°`;
    ctx.font = `${12 * px}px sans-serif`;
    const w = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.fillRect(x + 12 * px, y + 8 * px, w + 10 * px, 18 * px);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 17 * px, y + 17 * px);
  }
}
