// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/ppt/timenodelistcontext.cxx reduced
// @upstream oox/source/ppt/commontimenodecontext.cxx reduced
// @upstream oox/source/ppt/commonbehaviorcontext.cxx reduced
// @upstream oox/source/ppt/conditioncontext.cxx reduced
// @upstream oox/source/ppt/timetargetelementcontext.cxx reduced
// @upstream oox/source/ppt/timenode.cxx reduced
// @upstream oox/source/ppt/slidetimingcontext.cxx reduced
// SlideTimingContext and the time node contexts: a slide's p:timing (its p:tnLst) read into the
// animation node tree, as TimeNode::addNode and setNode build it: p:par, p:excl (a par), p:seq,
// p:par with p:iterate (an iterate container), p:set, p:anim, p:animClr, p:animEffect (a
// transition filter), p:animMotion, p:animRot and p:animScale (transforms), each with its common
// time node's timing (dur, accel, decel, autoRev, fill, repeatCount), its start conditions
// (delays; the main sequence's click containers start on the next click, the first one with the
// slide when its first effect does not wait for a click: fixMainSequenceTiming), its effect's
// user data (node type, PowerPoint's preset class, id and sub type as LibreOffice's), its target
// (a shape by id, or a range of its paragraphs) and its attribute and values, translated to ODF's
// attribute names and value strings (pptfilterhelpers.ts).
// Reduced: start conditions on events (a shape's click, another node's begin or end) become
// "indefinite" (interactive sequences are kept but not played); commands, audio and video are
// reported as lost and left out; the build list (p:bldLst) is not read; a scale's by is kept as
// the factor PowerPoint means (LibreOffice keeps the difference).
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { localName } from '../core/relations.ts';
import { AnimationNode, AnimationNodeType, EFFECT_NODE_TYPE_NAMES, EFFECT_PRESET_CLASS_NAMES, EffectNodeType, EffectPresetClass, TimeToString, nameOf } from '../../../animations/source/animcore/animcore.ts';
import type { SdrObject } from '../../../svx/source/svdraw/svdobj.ts';
import { convertMeasure, findTransition, getConvertedSubType, getPresetIdOfPpt, OdfAttributeOfPpt } from './pptfilterhelpers.ts';

export interface TimingImportContext {
  /** the shape of a cNvPr id */
  fnShape: (nId: string) => SdrObject | null;
  /** the colour of an element holding one (#rrggbb) */
  fnColor: (el: XmlElement) => string | null;
  lost: Set<string>;
}

const kid = (e: XmlElement | undefined, n: string) => (e ? childElements(e).find((c) => localName(c) === n) : undefined);
const kids = (e: XmlElement | undefined, n?: string) => (e ? childElements(e).filter((c) => !n || localName(c) === n) : []);
const at = (e: XmlElement | undefined, n: string) => e?.attrs.get(n);
const pct = (v: string | undefined) => (v === undefined ? undefined : Number(v) / 100000);

/** GetTime: PowerPoint's time (ms or "indefinite") as ODF's. */
function GetTime(s: string | undefined): string | undefined {
  if (s === undefined) return undefined;
  if (s === 'indefinite') return 'indefinite';
  const n = Number(s);
  return Number.isFinite(n) ? TimeToString(n / 1000) : undefined;
}

/** AnimationCondition::convertList: the start conditions as smil:begin. */
function convertConditions(lst: XmlElement | undefined): string | undefined {
  const out: string[] = [];
  for (const c of kids(lst, 'cond')) {
    const sDelay = at(c, 'delay');
    const sEvt = at(c, 'evt');
    if (sEvt === 'onNext') out.push('next');
    else if (sEvt) out.push('indefinite');
    else if (sDelay === 'indefinite') out.push('indefinite');
    else out.push(TimeToString((Number(sDelay ?? 0) || 0) / 1000));
  }
  // the first condition that starts the node by itself decides (a delay before an event)
  return out.find((s) => s !== 'indefinite') ?? out[0];
}

/** AnimVariantContext: the value of a p:to, p:val … (strVal, fltVal, intVal, boolVal, clrVal). */
function variant(e: XmlElement | undefined, cx: TimingImportContext): string | undefined {
  const v = e && childElements(e)[0];
  if (!v) return undefined;
  switch (localName(v)) {
    case 'strVal': case 'fltVal': case 'intVal': return at(v, 'val');
    case 'boolVal': return at(v, 'val') === '1' || at(v, 'val') === 'true' ? 'true' : 'false';
    case 'clrVal': return cx.fnColor(v) ?? undefined;
    default: return undefined;
  }
}

/** convertAnimationValue for an attribute: PowerPoint's value as ODF's. */
function convertValue(sAttr: string, s: string): string {
  switch (sAttr) {
    case 'x': case 'y': case 'width': case 'height': return convertMeasure(s);
    case 'fill': return s === 'solid' ? 'solid' : 'none';
    case 'stroke': return s === 'true' ? 'solid' : 'none';
    case 'fill-color': case 'stroke-color': case 'color': {
      const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(s.replace(/\s+/g, ''));
      return m ? `#${m.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : s;
    }
    default: return s;
  }
}

/** TimeTargetElementContext and TimeNode's target: the shape and paragraph of a p:tgtEl. */
function readTarget(tgtEl: XmlElement | undefined, cx: TimingImportContext): { pObj: SdrObject; nPara: number; nSubItem?: string } | null {
  const sp = kid(tgtEl, 'spTgt');
  if (!sp) return null;
  const pObj = cx.fnShape(at(sp, 'spid') ?? '');
  if (!pObj) return null;
  const pRg = kid(kid(sp, 'txEl'), 'pRg');
  if (pRg) return { pObj, nPara: Number(at(pRg, 'st') ?? 0) || 0 };
  if (kid(sp, 'bg')) return { pObj, nPara: -1, nSubItem: 'background' };
  return { pObj, nPara: -1 };
}

/** CommonTimeNodeContext: a p:cTn's timing and user data on the node. */
function readCommonTimeNode(x: AnimationNode, cTn: XmlElement | undefined): void {
  if (!cTn) return;
  const accel = pct(at(cTn, 'accel'));
  if (accel) x.set('smil:accelerate', String(accel));
  const decel = pct(at(cTn, 'decel'));
  if (decel) x.set('smil:decelerate', String(decel));
  if (at(cTn, 'autoRev') === '1' || at(cTn, 'autoRev') === 'true') x.set('smil:autoReverse', 'true');
  const dur = GetTime(at(cTn, 'dur'));
  if (dur) x.set('smil:dur', dur);
  // ST_TLTimeNodeFillType
  const fill = at(cTn, 'fill');
  if (fill) x.set('smil:fill', ['remove', 'freeze', 'hold', 'transition'].includes(fill) ? fill : 'default');
  // ST_TLTimeNodeType
  const nodeType = at(cTn, 'nodeType');
  if (nodeType) {
    const e = { clickEffect: EffectNodeType.ON_CLICK, clickPar: EffectNodeType.ON_CLICK, withEffect: EffectNodeType.WITH_PREVIOUS, withGroup: EffectNodeType.WITH_PREVIOUS, mainSeq: EffectNodeType.MAIN_SEQUENCE, interactiveSeq: EffectNodeType.INTERACTIVE_SEQUENCE, afterGroup: EffectNodeType.AFTER_PREVIOUS, afterEffect: EffectNodeType.AFTER_PREVIOUS, tmRoot: EffectNodeType.TIMING_ROOT }[nodeType] ?? EffectNodeType.DEFAULT;
    x.setUserData('node-type', nameOf(EFFECT_NODE_TYPE_NAMES, e));
  }
  // ST_TLTimeNodePresetClassType
  const presetClass = at(cTn, 'presetClass');
  if (presetClass) {
    const nEffectPresetClass = { entr: EffectPresetClass.ENTRANCE, exit: EffectPresetClass.EXIT, emph: EffectPresetClass.EMPHASIS, path: EffectPresetClass.MOTIONPATH, verb: EffectPresetClass.OLEACTION, mediacall: EffectPresetClass.MEDIACALL }[presetClass] ?? EffectPresetClass.CUSTOM;
    x.setUserData('preset-class', nameOf(EFFECT_PRESET_CLASS_NAMES, nEffectPresetClass));
    const sId = at(cTn, 'presetID');
    if (sId !== undefined) {
      const nPresetId = Number(sId) || 0;
      // a preset LibreOffice has no equivalent of keeps PowerPoint's id
      x.setUserData('preset-id', getPresetIdOfPpt(nEffectPresetClass, nPresetId) ?? `ppt_${nEffectPresetClass}_${nPresetId}`);
      const nPresetSubType = Number(at(cTn, 'presetSubtype') ?? 0) || 0;
      if (nPresetSubType) x.setUserData('preset-sub-type', getConvertedSubType(nEffectPresetClass, nPresetId, nPresetSubType));
    }
  }
  const repeat = at(cTn, 'repeatCount');
  if (repeat) x.set('smil:repeatCount', repeat === 'indefinite' ? 'indefinite' : String(Number(repeat) / 1000));
  const begin = convertConditions(kid(cTn, 'stCondLst'));
  if (begin !== undefined) x.set('smil:begin', begin);
  // p:iterate
  const iterate = kid(cTn, 'iterate');
  if (iterate && x.getType() === AnimationNodeType.ITERATE) {
    x.set('anim:iterate-type', { el: 'by-paragraph', lt: 'by-letter', wd: 'by-word' }[at(iterate, 'type') ?? 'el'] ?? 'by-word');
    const tmAbs = kid(iterate, 'tmAbs'), tmPct = kid(iterate, 'tmPct');
    if (tmAbs) x.set('anim:iterate-interval', TimeToString((Number(at(tmAbs, 'val')) || 0) / 1000));
    else if (tmPct) x.set('anim:iterate-interval', TimeToString((Number(at(tmPct, 'val')) || 0) / 100000));
  }
}

const NODE_TYPES: Record<string, AnimationNodeType> = {
  seq: AnimationNodeType.SEQ, par: AnimationNodeType.PAR, excl: AnimationNodeType.PAR, anim: AnimationNodeType.ANIMATE,
  animClr: AnimationNodeType.ANIMATECOLOR, animEffect: AnimationNodeType.TRANSITIONFILTER, animMotion: AnimationNodeType.ANIMATEMOTION,
  animRot: AnimationNodeType.ANIMATETRANSFORM, animScale: AnimationNodeType.ANIMATETRANSFORM, set: AnimationNodeType.SET,
};

/** TimeNodeListContext::onCreateContext and the node's context: the node of an element of a time node list. */
function readTimeNode(e: XmlElement, cx: TimingImportContext, xParent: AnimationNode | null): AnimationNode | null {
  const sName = localName(e);
  let eType = NODE_TYPES[sName];
  if (eType === undefined) {
    if (sName === 'cmd' || sName === 'audio' || sName === 'video') cx.lost.add('Sounds and media in animations');
    return null;
  }
  // TimeNode::addNode: a par with an iterate type is an iterate container
  if (eType === AnimationNodeType.PAR && kid(kid(e, 'cTn'), 'iterate')) eType = AnimationNodeType.ITERATE;
  const x = new AnimationNode(eType);
  // the behaviour's common time node, or the container's
  const cBhvr = kid(e, 'cBhvr');
  readCommonTimeNode(x, kid(cBhvr ?? e, 'cTn'));
  // its children (TimeNode::setNode adds them after the node's properties)
  for (const lst of [kid(kid(e, 'cTn'), 'childTnLst'), kid(kid(e, 'cTn'), 'subTnLst')]) {
    for (const c of kids(lst)) { const n = readTimeNode(c, cx, x); if (n) x.appendChild(n); }
  }
  if (cBhvr) {
    // CommonBehaviorContext: the target and the attribute names
    const t = readTarget(kid(cBhvr, 'tgtEl'), cx);
    if (t) {
      // the target of an iterate container's child is the container's
      if (xParent?.getType() === AnimationNodeType.ITERATE) { xParent.mxTarget = t.pObj; xParent.mnParagraph = t.nPara; }
      else { x.mxTarget = t.pObj; x.mnParagraph = t.nPara; }
      if (t.nSubItem) x.set('anim:sub-item', t.nSubItem);
    }
    const names = kids(kid(cBhvr, 'attrNameLst'), 'attrName').map((n) => n.children.filter((c): c is string => typeof c === 'string').join('').trim());
    const sAttr = names.map(OdfAttributeOfPpt).find((s) => s !== undefined);
    if (sAttr) x.set('smil:attributeName', sAttr);
    const additive = at(cBhvr, 'additive');
    if (additive) x.set('smil:additive', { base: 'base', sum: 'sum', repl: 'replace', mult: 'multiply', none: 'none' }[additive] ?? additive);
  }
  const sAttr = x.getAttributeName();
  switch (sName) {
    case 'set': {
      const v = variant(kid(e, 'to'), cx);
      if (v !== undefined) x.set('smil:to', convertValue(sAttr, v));
      break;
    }
    case 'anim': {
      const calcmode = at(e, 'calcmode');
      if (calcmode) x.set('smil:calcMode', calcmode === 'lin' ? 'linear' : 'discrete');
      for (const k of ['from', 'to', 'by'] as const) { const v = at(e, k); if (v) x.set(`smil:${k}`, convertValue(sAttr, v)); }
      const tavs = kids(kid(e, 'tavLst'), 'tav');
      if (tavs.length) {
        // keyTimes in 1/1000 %, the values and a formula
        x.set('smil:keyTimes', tavs.map((t) => String((Number(at(t, 'tm') ?? 0) || 0) / 100000)).join(';'));
        x.set('smil:values', tavs.map((t) => convertValue(sAttr, variant(kid(t, 'val'), cx) ?? '')).join(';'));
        const fmla = tavs.map((t) => at(t, 'fmla')).find((f) => f);
        if (fmla) x.set('anim:formula', convertMeasure(fmla));
      }
      break;
    }
    case 'animClr': {
      x.set('smil:attributeName', sAttr || 'fill-color');
      if (at(e, 'clrSpc') === 'hsl') x.set('anim:color-interpolation', 'hsl');
      if (at(e, 'dir')) x.set('anim:color-interpolation-direction', at(e, 'dir') === 'ccw' ? 'counter-clockwise' : 'clockwise');
      const to = kid(e, 'to'), from = kid(e, 'from'), by = kid(e, 'by');
      if (to) { const c = cx.fnColor(to); if (c) x.set('smil:to', c); }
      if (from) { const c = cx.fnColor(from); if (c) x.set('smil:from', c); }
      const hsl = kid(by, 'hsl'), rgb = kid(by, 'rgb');
      // hue in 60000ths of a degree, saturation and lightness in 1/1000 %
      if (hsl) x.set('smil:by', `hsl(${(Number(at(hsl, 'h')) || 0) / 60000},${(Number(at(hsl, 's')) || 0) / 1000}%,${(Number(at(hsl, 'l')) || 0) / 1000}%)`);
      else if (rgb) x.set('smil:by', `#${['r', 'g', 'b'].map((k) => Math.round(((Number(at(rgb, k)) || 0) * 255) / 100000).toString(16).padStart(2, '0')).join('')}`);
      break;
    }
    case 'animEffect': {
      // the filter's transition, in or out
      const sFilter = at(e, 'filter');
      const t = sFilter ? findTransition(sFilter) : undefined;
      x.set('smil:type', t?.mnType ?? 'fade');
      x.set('smil:subtype', t?.mnSubType ?? 'crossfade');
      if (t && !t.mbDirection) x.set('smil:direction', 'reverse');
      x.set('smil:mode', at(e, 'transition') === 'out' ? 'out' : 'in');
      break;
    }
    case 'animMotion': {
      x.set('smil:attributeName', 'transform');
      let sPath = (at(e, 'path') ?? '').trim();
      if (sPath.endsWith('E')) sPath = sPath.slice(0, -1).trim();
      x.set('svg:path', sPath);
      break;
    }
    case 'animRot': {
      // 1 PowerPoint-angle-unit = 1/60000 degree
      x.set('smil:attributeName', 'transform');
      x.set('svg:type', 'rotate');
      for (const k of ['by', 'from', 'to'] as const) { const v = at(e, k); if (v !== undefined) x.set(`smil:${k}`, String((Number(v) || 0) / 60000)); }
      break;
    }
    case 'animScale': {
      x.set('smil:attributeName', 'transform');
      x.set('svg:type', 'scale');
      for (const k of ['by', 'from', 'to'] as const) {
        const p = kid(e, k);
        if (p) x.set(`smil:${k}`, `${(Number(at(p, 'x')) || 0) / 100000},${(Number(at(p, 'y')) || 0) / 100000}`);
      }
      break;
    }
    default: break;
  }
  if (eType === AnimationNodeType.SEQ) {
    const t = x.getUserData('node-type');
    if (t === 'main-sequence') fixMainSequenceTiming(x);
    else if (t === 'interactive-sequence') fixInteractiveSequenceTiming(x);
  }
  return x;
}

/** fixMainSequenceTiming: the click containers start on the next click, the first with the slide when its first effect does not wait for one. */
function fixMainSequenceTiming(xNode: AnimationNode): void {
  let bFirst = true;
  for (const xClickNode of xNode.maChildren) {
    xClickNode.set('smil:begin', 'next');
    if (bFirst) {
      bFirst = false;
      const xEffectNode = xClickNode.maChildren[0]?.maChildren[0];
      const sType = xEffectNode?.getUserData('node-type');
      if (sType !== undefined && EFFECT_NODE_TYPE_NAMES[sType] !== EffectNodeType.ON_CLICK) xClickNode.set('smil:begin', '0s');
    }
  }
}

/** fixInteractiveSequenceTiming: the sequence's begin moves to its click containers. */
function fixInteractiveSequenceTiming(xNode: AnimationNode): void {
  const aBegin = xNode.get('smil:begin');
  xNode.set('smil:begin', undefined);
  for (const xClickNode of xNode.maChildren) xClickNode.set('smil:begin', aBegin);
}

/** SlideTimingContext: the timing root of a slide's p:timing (null when it has none). */
export function ImportTiming(timing: XmlElement | undefined, cx: TimingImportContext): AnimationNode | null {
  const tnLst = kid(timing, 'tnLst');
  for (const e of kids(tnLst)) {
    const x = readTimeNode(e, cx, null);
    if (x && x.getUserData('node-type') === 'timing-root') return x;
  }
  return null;
}
