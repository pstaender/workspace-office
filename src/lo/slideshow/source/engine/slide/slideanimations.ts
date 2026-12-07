// SPDX-License-Identifier: MPL-2.0
// @upstream slideshow/source/engine/slide/slideanimations.cxx reduced
// @upstream slideshow/source/engine/slide/targetpropertiescreator.cxx reduced
// @upstream slideshow/source/engine/animationnodes/basenode.cxx reduced
// @upstream slideshow/source/engine/animationnodes/animationbasenode.cxx reduced
// @upstream slideshow/source/engine/activities/activitybase.cxx reduced
// @upstream slideshow/source/engine/activities/activitiesfactory.cxx reduced
// @upstream slideshow/source/engine/animationfactory.cxx reduced
// @upstream slideshow/source/engine/shapeattributelayer.cxx reduced
// SlideAnimations: a slide's main sequence played as the slide show engine plays it. The main
// sequence's click containers are the steps of the slide (the first one starts with the slide when
// it does not wait for a click); within a step, the SMIL timing of the nodes (begin, duration,
// repeat count, auto reverse, acceleration and deceleration, fill) gives each animation's progress
// at a time, and the animations change the attributes of their shapes in document order, as the
// ShapeAttributeLayer stack does: visibility, opacity, position (x, y, animateMotion's path),
// size (width, height, scale), rotation, skew, fill, line and character colour, font size, weight,
// posture and underline, and the clip of a transition filter (ClippingFunctor). A shape whose first
// animation makes it visible is hidden before it (TargetPropertiesCreator).
// Reduced: the slide is evaluated at a time instead of by an event queue: a step's state is
// computed from its start, the steps before it at their end. Values are interpolated linearly (or
// discretely, or along the path's length for paced motion), colours in RGB or HSL; anim:formula,
// iteration by word or letter (an iterate container animates its target as a whole), interactive
// sequences, audio, commands and physics animations are not played.
import { AnimationNodeType, EFFECT_NODE_TYPE_NAMES, EffectNodeType, type AnimationNode } from '../../../../animations/source/animcore/animcore.ts';
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { parseSmilFunction, type ShapeBounds } from '../smilfunctionparser.ts';
import { TransitionClipAt, type TransitionClip } from '../transitions/clippingfunctor.ts';

/** ShapeAttributeLayer: the animated attributes of a shape (or of one of its paragraphs). */
export interface AnimatedShapeState {
  bVisible: boolean;
  fOpacity: number;
  /** the centre and size, relative to the slide's size */
  fX: number; fY: number; fWidth: number; fHeight: number;
  /** rotation and skew in degrees */
  fRotate: number; fSkewX: number; fSkewY: number;
  aClip: TransitionClip | null;
  sFillColor?: string; sLineColor?: string; sCharColor?: string;
  /** fill and line style: false for none */
  bFill?: boolean; bLine?: boolean;
  /** the font size as a factor of the shape's own */
  fCharScale?: number;
  bCharBold?: boolean; bCharItalic?: boolean; bCharUnderline?: boolean;
}

/** A shape's animated state, and those of its paragraphs that are animated on their own. */
export interface AnimatedShape { maShape: AnimatedShapeState; maParagraphs: Map<number, AnimatedShapeState> }

/** What the engine needs to know of the slide. */
export interface SlideContext {
  nWidth: number; nHeight: number;
  /** a shape's bounds (its snap rectangle), 1/100 mm */
  fnBounds: (pObj: SdrObject) => { x: number; y: number; w: number; h: number };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** ActivityBase::calcAcceleratedTime: the time of an animation with acceleration and deceleration. */
export function calcAcceleratedTime(nT: number, nAccelerationFraction: number, nDecelerationFraction: number): number {
  let a = nAccelerationFraction, d = nDecelerationFraction;
  // clamp nT to permissible [0,1] range
  const t = Math.min(1, Math.max(0, nT));
  if (a + d > 1) { const f = 1 / (a + d); a *= f; d *= f; }
  if (a <= 0 && d <= 0) return t;
  // with the acceleration and deceleration the animation must run at a higher speed in between
  const nC = 1 / (1 - a / 2 - d / 2);
  if (t < a) return (nC * t * t) / (2 * a);
  if (t <= 1 - d) return nC * (t - a / 2);
  const tt = 1 - t;
  return 1 - (nC * tt * tt) / (2 * d);
}

/** The colour of an ODF colour value, as [r, g, b] (0…255). */
const parseColor = (s: string | undefined): [number, number, number] | null => {
  const m = s ? /^#([0-9a-f]{6})$/i.exec(s.trim()) : null;
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (c: [number, number, number]) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const rgbToHsl = ([r, g, b]: [number, number, number]): [number, number, number] => {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};
const hslToRgb = ([h, s, l]: [number, number, number]): [number, number, number] => {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t: number) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
};

/** An SVG path (animateMotion's svg:path, relative to the slide) as a polyline of its points. */
function PathPoints(sPath: string): [number, number][] {
  const toks = sPath.match(/[a-zA-Z]|-?[\d.]+(?:e-?\d+)?/g) ?? [];
  const pts: [number, number][] = [];
  let i = 0, cmd = 'M', x = 0, y = 0, x0 = 0, y0 = 0;
  const n = () => Number(toks[i++]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i]!)) cmd = toks[i++]!;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    // a number after Z or E (the end PowerPoint writes) goes on as a line
    if (C === 'Z' || C === 'E') { if (C === 'Z') { x = x0; y = y0; pts.push([x, y]); } cmd = cmd === 'z' ? 'l' : 'L'; continue; }
    if (C === 'M' || C === 'L') {
      const nx = n() + (rel ? x : 0), ny = n() + (rel ? y : 0);
      x = nx; y = ny;
      if (C === 'M') { x0 = x; y0 = y; cmd = rel ? 'l' : 'L'; }
      pts.push([x, y]);
    } else if (C === 'H') { x = n() + (rel ? x : 0); pts.push([x, y]); }
    else if (C === 'V') { y = n() + (rel ? y : 0); pts.push([x, y]); }
    else if (C === 'C' || C === 'Q') {
      const k = C === 'C' ? 3 : 2, c: [number, number][] = [[x, y]];
      for (let j = 0; j < k; j++) c.push([n() + (rel ? x : 0), n() + (rel ? y : 0)]);
      for (let s = 1; s <= 16; s++) {
        const t = s / 16;
        const b = (ps: [number, number][]): [number, number] => (ps.length === 1 ? ps[0]! : b(ps.slice(1).map((p, j) => [ps[j]![0] + (p[0] - ps[j]![0]) * t, ps[j]![1] + (p[1] - ps[j]![1]) * t] as [number, number])));
        pts.push(b(c));
      }
      [x, y] = c[c.length - 1]!;
    } else { i++; }
  }
  return pts;
}
/** The point at a fraction of a polyline's length. */
function PointAt(pts: [number, number][], f: number): [number, number] {
  if (pts.length === 0) return [0, 0];
  if (pts.length === 1) return pts[0]!;
  const lens: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]); lens.push(d); total += d; }
  let rest = Math.max(0, Math.min(1, f)) * total;
  for (let i = 0; i < lens.length; i++) {
    if (rest <= lens[i]! || i === lens.length - 1) {
      const t = lens[i]! ? Math.min(1, rest / lens[i]!) : 0;
      return [pts[i]![0] + (pts[i + 1]![0] - pts[i]![0]) * t, pts[i]![1] + (pts[i + 1]![1] - pts[i]![1]) * t];
    }
    rest -= lens[i]!;
  }
  return pts[pts.length - 1]!;
}

const aShapeIds = new WeakMap<SdrObject, number>();
let nShapeIds = 0;

export class SlideAnimations {
  private readonly maGroups: AnimationNode[] = [];
  private mbAutoStart = false;
  private readonly maInitialVisible = new Map<string, boolean>();
  private readonly maTargets = new Map<string, { pObj: SdrObject; nPara: number }>();
  private readonly maEnds = new Map<AnimationNode, number>();
  private readonly mrSlide: SlideContext;

  constructor(xTimingRoot: AnimationNode | null, rSlide: SlideContext) {
    this.mrSlide = rSlide;
    if (!xTimingRoot) return;
    const xMain = xTimingRoot.maChildren.find((c) => EFFECT_NODE_TYPE_NAMES[c.getUserData('node-type') ?? ''] === EffectNodeType.MAIN_SEQUENCE);
    if (!xMain) return;
    this.maGroups.push(...xMain.maChildren);
    // a first click container that does not wait for a click starts with the slide
    this.mbAutoStart = isNum(this.maGroups[0]?.getBegin());
    // TargetPropertiesCreator::createInitialTargetProperties
    this.collectInitialVisibility(xMain, null, -1);
  }

  /** ShapeHashKey: a target shape and paragraph (-1 for the whole shape). */
  private key(pObj: SdrObject, nPara: number): string {
    let id = aShapeIds.get(pObj);
    if (id === undefined) { id = ++nShapeIds; aShapeIds.set(pObj, id); }
    const k = `${id}/${nPara}`;
    if (!this.maTargets.has(k)) this.maTargets.set(k, { pObj, nPara });
    return k;
  }

  /** NodeFunctor: the first animation of each target says whether it starts hidden. */
  private collectInitialVisibility(xNode: AnimationNode, pTarget: SdrObject | null, nPara: number): void {
    if (xNode.isContainer()) {
      if (xNode.getType() === AnimationNodeType.ITERATE && xNode.mxTarget) { pTarget = xNode.mxTarget; nPara = xNode.mnParagraph; }
      for (const c of xNode.maChildren) this.collectInitialVisibility(c, pTarget, nPara);
      return;
    }
    const pObj = pTarget ?? xNode.mxTarget;
    if (!pObj) return;
    const k = this.key(pObj, pTarget ? nPara : xNode.mnParagraph);
    if (this.maInitialVisible.has(k)) return;
    // if this is an appear effect, hide shape initially
    const bVisible = xNode.getAttributeName() === 'visibility' && (xNode.get('smil:to') ?? xNode.get('smil:values')?.split(';').pop()) === 'visible';
    this.maInitialVisible.set(k, !bVisible);
  }

  /** The number of clicks the slide's effects wait for. */
  getClickCount(): number { return this.mbAutoStart ? this.maGroups.length - 1 : this.maGroups.length; }
  /** The group that plays after a number of clicks (-1: none yet). */
  getGroupAfterClicks(nClicks: number): number { return this.mbAutoStart ? nClicks : nClicks - 1; }
  getGroupCount(): number { return this.maGroups.length; }
  hasEffects(): boolean { return this.maGroups.length > 0; }

  /** The duration of a click container (Infinity when an animation repeats endlessly). */
  getGroupDuration(nGroup: number): number {
    const g = this.maGroups[nGroup];
    return g ? this.activeDuration(g) : 0;
  }

  // --- timing (BaseNode) ---

  /** The simple duration of a node: its own, or its children's end for a container (endsync). */
  private simpleDuration(x: AnimationNode): number {
    const d = x.getDuration();
    if (isNum(d)) return d;
    if (d === 'indefinite') return Infinity;
    if (!x.isContainer()) return 0;
    let fEnd = 0;
    if (x.getType() === AnimationNodeType.SEQ) {
      for (const c of x.maChildren) fEnd += this.childBegin(c) + this.activeDuration(c);
    } else {
      for (const c of x.maChildren) fEnd = Math.max(fEnd, this.childBegin(c) + this.activeDuration(c));
    }
    return fEnd;
  }
  private childBegin(x: AnimationNode): number { const b = x.getBegin(); return isNum(b) ? b : 0; }
  /** The active duration: the simple duration repeated and reversed. */
  private activeDuration(x: AnimationNode): number {
    let v = this.maEnds.get(x);
    if (v !== undefined) return v;
    const d = this.simpleDuration(x);
    const r = x.getRepeatCount();
    const nRepeat = r === 'indefinite' ? Infinity : isNum(r) && r > 0 ? r : 1;
    v = d * (nRepeat === Infinity && d === 0 ? 1 : nRepeat) * (x.getAutoReverse() ? 2 : 1);
    if (Number.isNaN(v)) v = 0;
    this.maEnds.set(x, v);
    return v;
  }
  /** The fill of a node: its own, its ancestors' fillDefault, else auto (freeze without a duration, remove with one). */
  private resolveFill(x: AnimationNode): string {
    let f = x.getFill();
    for (let p = x.mxParent; f === 'default' && p; p = p.mxParent) { const d = p.get('smil:fillDefault'); if (d && d !== 'inherit') f = d; }
    if (f === 'default' || f === 'auto') f = x.get('smil:dur') !== undefined || x.get('smil:end') !== undefined || x.get('smil:repeatCount') !== undefined ? 'remove' : 'freeze';
    return f;
  }

  // --- states ---

  /** The states of the animated shapes with group nGroup at a time (seconds; Infinity: its end), the groups before it at their end. */
  getStates(nGroup: number, fTime: number): Map<SdrObject, AnimatedShape> {
    const states = new Map<string, AnimatedShapeState>();
    for (const [k, b] of this.maInitialVisible) states.set(k, this.baseState(k, b));
    for (let g = 0; g <= nGroup && g < this.maGroups.length; g++) this.evalNode(this.maGroups[g]!, g < nGroup ? Infinity : fTime, null, -1, states, true);
    const out = new Map<SdrObject, AnimatedShape>();
    for (const [k, s] of states) {
      const t = this.maTargets.get(k)!;
      let e = out.get(t.pObj);
      if (!e) { e = { maShape: this.baseState(this.key(t.pObj, -1), true), maParagraphs: new Map() }; out.set(t.pObj, e); }
      if (t.nPara < 0) e.maShape = s;
      else e.maParagraphs.set(t.nPara, s);
    }
    return out;
  }

  private baseState(k: string, bVisible: boolean): AnimatedShapeState {
    const t = this.maTargets.get(k)!;
    const b = this.mrSlide.fnBounds(t.pObj);
    const W = this.mrSlide.nWidth, H = this.mrSlide.nHeight;
    return { bVisible, fOpacity: 1, fX: (b.x + b.w / 2) / W, fY: (b.y + b.h / 2) / H, fWidth: b.w / W, fHeight: b.h / H, fRotate: 0, fSkewX: 0, fSkewY: 0, aClip: null };
  }

  /** The node at a time of its parent (seconds since the parent began). */
  private evalNode(x: AnimationNode, fParentTime: number, pTarget: SdrObject | null, nPara: number, states: Map<string, AnimatedShapeState>, bGroup = false): void {
    // a click container starts at the step's time; within it, a node waiting for an event (an
    // interactive one) does not start
    const b = bGroup ? 0 : x.getBegin() ?? 0;
    if (!isNum(b)) return;
    let t = fParentTime - b;
    if (t < 0) return;
    const fActive = this.activeDuration(x);
    if (t >= fActive) {
      if (this.resolveFill(x) === 'remove' && fActive > 0) return;
      t = fActive;
    }
    const d = this.simpleDuration(x);
    // the simple time's progress, repeated, reversed and accelerated
    let p: number;
    if (d === 0 || d === Infinity) p = 1;
    else {
      const fCycle = d * (x.getAutoReverse() ? 2 : 1);
      let tc = t === fActive && fActive !== Infinity ? fCycle : t % fCycle;
      if (tc === 0 && t > 0) tc = fCycle;
      p = tc / d;
      if (p > 1) p = 2 - p;
      p = calcAcceleratedTime(p, x.getAcceleration(), x.getDecelerate());
    }
    if (x.isContainer()) {
      if (x.getType() === AnimationNodeType.ITERATE && x.mxTarget) { pTarget = x.mxTarget; nPara = x.mnParagraph; }
      const tc = d === Infinity ? t : p * d;
      if (x.getType() === AnimationNodeType.SEQ) {
        let fStart = 0;
        for (const c of x.maChildren) {
          this.evalNode(c, tc - fStart, pTarget, nPara, states);
          fStart += this.childBegin(c) + this.activeDuration(c);
        }
      } else for (const c of x.maChildren) this.evalNode(c, tc, pTarget, nPara, states);
      return;
    }
    const pObj = pTarget ?? x.mxTarget;
    if (!pObj) return;
    const k = this.key(pObj, pTarget ? nPara : x.mnParagraph);
    let s = states.get(k);
    if (!s) { s = this.baseState(k, true); states.set(k, s); }
    this.apply(x, p, s, pObj);
  }

  /** The animation's value at a progress, applied to the state (the AnimationFactory's property animations). */
  private apply(x: AnimationNode, p: number, s: AnimatedShapeState, pObj: SdrObject): void {
    const eType = x.getType();
    const sAttr = x.getAttributeName().toLowerCase();
    const bounds: ShapeBounds = { x: s.fX, y: s.fY, width: s.fWidth, height: s.fHeight };
    switch (eType) {
      case AnimationNodeType.TRANSITIONFILTER: {
        const r = this.mrSlide.fnBounds(pObj);
        const bIn = x.get('smil:mode') !== 'out';
        s.aClip = p >= 1 && bIn ? null : TransitionClipAt(x.get('smil:type') ?? 'fade', x.get('smil:subtype') ?? '', x.get('smil:direction') !== 'reverse', bIn, p, r.w || 1, r.h || 1);
        return;
      }
      case AnimationNodeType.ANIMATEMOTION: {
        const pts = PathPoints(x.get('svg:path') ?? '');
        // the path is relative to the shape's position (its start at the shape)
        const [dx, dy] = PointAt(pts, p);
        s.fX += dx; s.fY += dy;
        return;
      }
      case AnimationNodeType.ANIMATETRANSFORM: {
        const sType = x.get('svg:type') ?? '';
        if (sType === 'rotate') { s.fRotate = this.numberValue(x, p, s.fRotate, bounds); return; }
        if (sType === 'skewX') { s.fSkewX = this.numberValue(x, p, s.fSkewX, bounds); return; }
        if (sType === 'skewY') { s.fSkewY = this.numberValue(x, p, s.fSkewY, bounds); return; }
        if (sType === 'scale' || sType === 'translate') {
          const bScale = sType === 'scale';
          const base: [number, number] = bScale ? [1, 1] : [0, 0];
          const pair = (v: string | undefined): [number, number] | null => { if (!v) return null; const a = v.split(/[ ,]+/).map(Number); return [a[0] ?? 0, a[1] ?? a[0] ?? 0]; };
          let from = pair(x.get('smil:from')) ?? base, to = pair(x.get('smil:to'));
          const by = pair(x.get('smil:by'));
          const values = x.get('smil:values')?.split(';').map((v) => pair(v)!);
          let v: [number, number];
          if (values?.length) v = this.interpolateList(values, x, p, (a, c, f) => [a[0] + (c[0] - a[0]) * f, a[1] + (c[1] - a[1]) * f]);
          else {
            // a scale's by is the factor reached (as PowerPoint's and the presets' "150%" mean it)
            if (!to && by) to = bScale ? by : [from[0] + by[0], from[1] + by[1]];
            if (!to) to = from;
            if (!x.get('smil:from') && x.get('smil:to')) from = base;
            v = [from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p];
          }
          if (bScale) { s.fWidth *= v[0]; s.fHeight *= v[1]; }
          else { s.fX += v[0]; s.fY += v[1]; }
        }
        return;
      }
      case AnimationNodeType.ANIMATECOLOR:
      case AnimationNodeType.SET:
      case AnimationNodeType.ANIMATE:
        break;
      default: return;
    }
    switch (sAttr) {
      case 'visibility': { const v = this.discreteValue(x, p); if (v !== undefined) s.bVisible = v === 'visible'; return; }
      case 'opacity': s.fOpacity = this.numberValue(x, p, s.fOpacity, bounds); return;
      case 'x': s.fX = this.numberValue(x, p, s.fX, bounds); return;
      case 'y': s.fY = this.numberValue(x, p, s.fY, bounds); return;
      case 'width': s.fWidth = this.numberValue(x, p, s.fWidth, bounds); return;
      case 'height': s.fHeight = this.numberValue(x, p, s.fHeight, bounds); return;
      case 'rotate': s.fRotate = this.numberValue(x, p, s.fRotate, bounds); return;
      case 'skewx': s.fSkewX = this.numberValue(x, p, s.fSkewX, bounds); return;
      case 'skewy': s.fSkewY = this.numberValue(x, p, s.fSkewY, bounds); return;
      case 'fill-color': case 'fillcolor': s.sFillColor = this.colorValue(x, p, s.sFillColor ?? '#729fcf'); return;
      case 'stroke-color': case 'linecolor': s.sLineColor = this.colorValue(x, p, s.sLineColor ?? '#3465a4'); return;
      case 'color': case 'charcolor': s.sCharColor = this.colorValue(x, p, s.sCharColor ?? '#000000'); return;
      case 'fill': { const v = this.discreteValue(x, p); if (v !== undefined) s.bFill = v !== 'none'; return; }
      case 'stroke': { const v = this.discreteValue(x, p); if (v !== undefined) s.bLine = v !== 'none'; return; }
      case 'font-size': case 'charheight': s.fCharScale = this.numberValue(x, p, s.fCharScale ?? 1, bounds, true); return;
      case 'font-weight': case 'charweight': { const v = this.discreteValue(x, p); if (v !== undefined) s.bCharBold = v === 'bold' || Number(v) >= 600; return; }
      case 'font-style': case 'charposture': { const v = this.discreteValue(x, p); if (v !== undefined) s.bCharItalic = v === 'italic' || v === 'oblique'; return; }
      case 'text-underline': case 'charunderline': { const v = this.discreteValue(x, p); if (v !== undefined) s.bCharUnderline = v !== 'none' && v !== '0'; return; }
      default: return;
    }
  }

  /** The value of a list of values at a progress (keyTimes, or evenly spread), linear or discrete. */
  private interpolateList<T>(values: T[], x: AnimationNode, p: number, lerp: (a: T, b: T, f: number) => T): T {
    if (values.length === 1) return values[0]!;
    const keys = x.get('smil:keyTimes')?.split(';').map(Number);
    const times = keys && keys.length === values.length ? keys : values.map((_, i) => i / (values.length - 1));
    let i = 0;
    while (i < times.length - 2 && p >= times[i + 1]!) i++;
    if (x.get('smil:calcMode') === 'discrete') {
      let j = 0;
      while (j < times.length - 1 && p >= times[j + 1]!) j++;
      return values[j]!;
    }
    const span = times[i + 1]! - times[i]!;
    return lerp(values[i]!, values[i + 1]!, span > 0 ? Math.min(1, Math.max(0, (p - times[i]!) / span)) : 1);
  }

  /** A string value (set's to, or a discrete animate's values). */
  private discreteValue(x: AnimationNode, p: number): string | undefined {
    const values = x.get('smil:values')?.split(';');
    if (values?.length) return this.interpolateList(values, x, p, (a, b, f) => (f < 1 ? a : b));
    return x.get('smil:to') ?? undefined;
  }

  /** A number value (FromToByActivity, ValuesActivity), expressions evaluated with the shape's bounds. */
  private numberValue(x: AnimationNode, p: number, fUnderlying: number, b: ShapeBounds, bFactor = false): number {
    const ev = (s: string): number => { try { return parseSmilFunction(s)(b, p); } catch { return Number(s) || 0; } };
    const values = x.get('smil:values')?.split(';');
    const bSum = x.get('smil:additive') === 'sum';
    let v: number;
    if (values?.length) v = this.interpolateList(values.map(ev), x, p, (a, c, f) => a + (c - a) * f);
    else {
      const sFrom = x.get('smil:from'), sTo = x.get('smil:to'), sBy = x.get('smil:by');
      if (x.getType() === AnimationNodeType.SET) return sTo !== undefined ? ev(sTo) : fUnderlying;
      const from = sFrom !== undefined ? ev(sFrom) : fUnderlying;
      // by: a font size's is the factor reached
      const to = sTo !== undefined ? ev(sTo) : sBy !== undefined ? (bFactor ? ev(sBy) : from + ev(sBy)) : from;
      v = from + (to - from) * p;
    }
    return bSum ? fUnderlying + v : v;
  }

  /** A colour value (ColorAnimation): RGB, or HSL with a by of hue, saturation and lightness. */
  private colorValue(x: AnimationNode, p: number, sUnderlying: string): string {
    const values = x.get('smil:values')?.split(';').map(parseColor).filter((c): c is [number, number, number] => !!c);
    const base = parseColor(sUnderlying) ?? [0, 0, 0];
    if (x.getType() === AnimationNodeType.SET) return x.get('smil:to') ?? sUnderlying;
    if (values?.length) return toHex(this.interpolateList(values, x, p, (a, c, f) => [a[0] + (c[0] - a[0]) * f, a[1] + (c[1] - a[1]) * f, a[2] + (c[2] - a[2]) * f]));
    const from = parseColor(x.get('smil:from')) ?? base;
    const sBy = x.get('smil:by');
    const hsl = sBy ? /^hsl\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)%?\s*,\s*(-?[\d.]+)%?\s*\)$/.exec(sBy) : null;
    if (hsl) {
      // hue, saturation and lightness changed by the by values
      const h = rgbToHsl(from);
      return toHex(hslToRgb([h[0] + Number(hsl[1]) * p, Math.max(0, Math.min(1, h[1] + (Number(hsl[2]) / 100) * p)), Math.max(0, Math.min(1, h[2] + (Number(hsl[3]) / 100) * p))]));
    }
    const to = parseColor(x.get('smil:to')) ?? from;
    if (x.get('anim:color-interpolation') === 'hsl') {
      const a = rgbToHsl(from), c = rgbToHsl(to);
      let dh = c[0] - a[0];
      if (x.get('anim:color-interpolation-direction') === 'counter-clockwise' ? dh > 0 : dh < 0) dh += dh > 0 ? -360 : 360;
      return toHex(hslToRgb([a[0] + dh * p, a[1] + (c[1] - a[1]) * p, a[2] + (c[2] - a[2]) * p]));
    }
    return toHex([from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p, from[2] + (to[2] - from[2]) * p]);
  }
}
