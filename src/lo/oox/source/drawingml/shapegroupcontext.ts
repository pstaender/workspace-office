// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/shapegroupcontext.cxx reduced
// @upstream oox/source/ppt/pptshapegroupcontext.cxx reduced
// @upstream oox/source/drawingml/transform2dcontext.cxx reduced
// @upstream oox/source/drawingml/shape.cxx reduced
// A group (grpSp): an SdrObjGroup of its objects. The a:xfrm of an object in a group is in the
// group's own coordinates (chOff, chExt), and the group's flip and rotation are the object's too:
// each object is given its a:xfrm on the page first (what Shape::createAndInsert does with
// aParentTransformation) and read as any other shape then, groups in groups the same way. The
// group object itself has no rotation or flip. A shape with the group's fill (a:grpFill) gets a copy
// of it: a gradient or picture runs through each shape instead of through the whole group
// (reported). Left out: group effects (reported).
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import type { SdrObject } from '../../../svx/source/svdraw/svdobj.ts';
import { SdrObjGroup } from '../../../svx/source/svdraw/svdogrp.ts';

const ln = (e: XmlElement): string => e.name.replace(/^.*:/, '');
const kid = (e: XmlElement | undefined, name: string): XmlElement | undefined => (e ? childElements(e).find((c) => ln(c) === name) : undefined);
const num = (e: XmlElement | undefined, k: string): number => { const n = Number(e?.attrs.get(k)); return Number.isFinite(n) ? n : 0; };
const bool = (e: XmlElement | undefined, k: string): boolean => e?.attrs.get(k) === '1' || e?.attrs.get(k) === 'true';

/** The properties element of a shape an a:xfrm is in: spPr, a group's grpSpPr, or a graphic frame itself. */
const xfrmParent = (e: XmlElement): XmlElement | undefined => (ln(e) === 'graphicFrame' ? e : kid(e, ln(e) === 'grpSp' ? 'grpSpPr' : 'spPr'));

/** The object with its a:xfrm taken from the coordinates of its group to those the group is in; null without a position. */
function transformChild(e: XmlElement, rGroup: XmlElement): XmlElement | null {
  const g = kid(xfrmParent(rGroup), 'xfrm'), pr = xfrmParent(e), x = kid(pr, 'xfrm');
  if (!g || !pr || !x) return null;
  const off = kid(x, 'off'), ext = kid(x, 'ext');
  const gx = num(kid(g, 'off'), 'x'), gy = num(kid(g, 'off'), 'y'), gw = num(kid(g, 'ext'), 'cx'), gh = num(kid(g, 'ext'), 'cy');
  // oox allows zero or missing attribute chExt. In that case the scaling factor is 1.
  const fFactorX = gw / (num(kid(g, 'chExt'), 'cx') || gw || 1) || 1, fFactorY = gh / (num(kid(g, 'chExt'), 'cy') || gh || 1) || 1;
  let nRotation = num(x, 'rot');
  // It depends on the object rotation angle whether scaling is applied to switched width and height.
  const nDeg = ((nRotation / 60000) % 360 + 360) % 360;
  const bNeedsMSOWidthHeightToggle = (nDeg >= 45 && nDeg < 135) || (nDeg >= 225 && nDeg < 315);
  const w = num(ext, 'cx') * (bNeedsMSOWidthHeightToggle ? fFactorY : fFactorX), h = num(ext, 'cy') * (bNeedsMSOWidthHeightToggle ? fFactorX : fFactorY);
  // the centre, from the left and top edges of the group
  let cx = gx + (num(off, 'x') + num(ext, 'cx') / 2 - num(kid(g, 'chOff'), 'x')) * fFactorX;
  let cy = gy + (num(off, 'y') + num(ext, 'cy') / 2 - num(kid(g, 'chOff'), 'y')) * fFactorY;
  const mx = gx + gw / 2, my = gy + gh / 2;
  // the group's flip, which turns the sense of the object's rotation, then its rotation
  const bFlipH = bool(g, 'flipH'), bFlipV = bool(g, 'flipV');
  if (bFlipH) cx = 2 * mx - cx;
  if (bFlipV) cy = 2 * my - cy;
  if (bFlipH !== bFlipV) nRotation = -nRotation;
  const nParentRotation = num(g, 'rot');
  if (nParentRotation) {
    const a = (nParentRotation / 60000) * (Math.PI / 180), dx = cx - mx, dy = cy - my;
    cx = mx + dx * Math.cos(a) - dy * Math.sin(a);
    cy = my + dx * Math.sin(a) + dy * Math.cos(a);
    nRotation += nParentRotation;
  }
  nRotation = ((Math.round(nRotation) % 21600000) + 21600000) % 21600000;
  const el = (r: XmlElement | undefined, name: string, a: [string, string][]): XmlElement => ({ name: r?.name ?? `a:${name}`, attrs: new Map(a), children: [] });
  const aAttrs = new Map(x.attrs);
  aAttrs.set('rot', String(nRotation));
  aAttrs.set('flipH', bool(x, 'flipH') !== bFlipH ? '1' : '0');
  aAttrs.set('flipV', bool(x, 'flipV') !== bFlipV ? '1' : '0');
  // (chOff and chExt stay, chExt with the size it stands for when it is not given)
  const chExt = kid(x, 'chExt');
  const aChildren = [
    el(off, 'off', [['x', String(Math.round(cx - w / 2))], ['y', String(Math.round(cy - h / 2))]]),
    el(ext, 'ext', [['cx', String(Math.round(w))], ['cy', String(Math.round(h))]]),
    ...(kid(x, 'chOff') ? [kid(x, 'chOff')!] : []),
    ...(chExt || ln(e) === 'grpSp' ? [el(chExt, 'chExt', [['cx', String(num(chExt, 'cx') || num(ext, 'cx'))], ['cy', String(num(chExt, 'cy') || num(ext, 'cy'))]])] : []),
  ];
  const xNew: XmlElement = { name: x.name, attrs: aAttrs, children: aChildren };
  const prNew = replaceChild(pr, x, xNew);
  return pr === e ? prNew : replaceChild(e, pr, prNew);
}

const FILL = /^(noFill|solidFill|gradFill|pattFill|blipFill|grpFill)$/;
/** An object with the group's fill in place of its a:grpFill (FillProperties::assignUsed of the group's). */
function withGroupFill(e: XmlElement, rGroup: XmlElement, lost: Set<string>): XmlElement {
  const pr = xfrmParent(e), g = kid(pr, 'grpFill');
  if (!pr || pr === e || !g) return e;
  const fill = childElements(kid(rGroup, 'grpSpPr') ?? rGroup).find((c) => FILL.test(ln(c)));
  if (fill && (ln(fill) === 'gradFill' || ln(fill) === 'blipFill')) lost.add('Fills of whole groups (shown in each shape)');
  // (a group without one: its shapes have none)
  const f = fill && ln(fill) !== 'grpFill' ? fill : { name: 'a:noFill', attrs: new Map<string, string>(), children: [] };
  return replaceChild(e, pr, replaceChild(pr, g, f));
}
const replaceChild = (p: XmlElement, a: XmlElement, b: XmlElement): XmlElement => ({ name: p.name, attrs: p.attrs, children: p.children.map((c) => (c === a ? b : c)) });

/** ShapeGroupContext: the group object of a grpSp whose a:xfrm is on the page; null without objects. */
export function ImportGroupShape(rChild: (e: XmlElement) => SdrObject | null, grpSp: XmlElement, lost: Set<string>): SdrObjGroup | null {
  const aObjects: SdrObject[] = [];
  const effects = kid(kid(grpSp, 'grpSpPr'), 'effectLst');
  if (effects && childElements(effects).length) lost.add('Effects of groups');
  for (const c of childElements(grpSp)) {
    // mc:AlternateContent: the choice, else the fallback
    const e = ln(c) === 'AlternateContent' ? childElements(kid(c, 'Choice') ?? kid(c, 'Fallback') ?? c)[0] : c;
    if (!e || !['sp', 'pic', 'cxnSp', 'graphicFrame', 'grpSp'].includes(ln(e))) continue;
    const t = transformChild(e, grpSp);
    const pObj = t && rChild(withGroupFill(t, grpSp, lost));
    if (pObj) aObjects.push(pObj);
  }
  if (!aObjects.length) return null;
  const pGroup = new SdrObjGroup(aObjects);
  const cNvPr = kid(kid(grpSp, 'nvGrpSpPr'), 'cNvPr');
  if (cNvPr?.attrs.get('name')) pGroup.SetName(cNvPr.attrs.get('name')!);
  if (cNvPr?.attrs.get('descr')) pGroup.SetDescription(cNvPr.attrs.get('descr')!);
  if (cNvPr?.attrs.get('title')) pGroup.SetTitle(cNvPr.attrs.get('title')!);
  if (bool(cNvPr, 'hidden')) pGroup.SetVisible(false);
  return pGroup;
}
