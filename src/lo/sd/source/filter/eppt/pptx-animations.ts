// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/filter/eppt/pptx-animations.cxx reduced
// @upstream sd/source/filter/eppt/pptx-animations-cond.cxx reduced
// @upstream sd/source/filter/eppt/pptx-animations-nodectx.cxx reduced
// PPTXAnimationExport: a slide's animation node tree written as its p:timing: containers as p:par
// (an iterate container with p:iterate) and p:seq (with the slide's previous and next conditions),
// the animations as p:set, p:anim (from, to, by and the values with their key times and formula),
// p:animClr, p:animEffect (the filter of the transition that fits best), p:animMotion, p:animRot
// and p:animScale, each with its common time node (id, duration, restart, preset id, class and
// sub type as PowerPoint's, fill, node type, auto reverse, repeat count), its start conditions
// (Cond: delays; a main sequence child waiting for the next click is "indefinite"), its target (a
// shape's id, a paragraph as a text range) and its attribute name.
// Reduced: the attributes and values are ODF's strings (see animcore.ts), translated with
// pptfilterhelpers.ts; a start on an event other than the next click is written as "indefinite";
// audio and commands are not written; accel and decel are written (upstream drops them); a
// scale's by is the factor reached (see timenodelistcontext.ts).
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { AnimationNodeType, EFFECT_NODE_TYPE_NAMES, EFFECT_PRESET_CLASS_NAMES, EffectNodeType, EffectPresetClass, ParseTime, type AnimationNode } from '../../../../animations/source/animcore/animcore.ts';
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { FindTransitionName, GetPresetID, PptAttributeOfOdf, TranslatePresetSubType, translateMeasure } from '../../../../oox/source/ppt/pptfilterhelpers.ts';

const NODE_TYPE: Record<number, string> = {
  [EffectNodeType.TIMING_ROOT]: 'tmRoot', [EffectNodeType.MAIN_SEQUENCE]: 'mainSeq', [EffectNodeType.ON_CLICK]: 'clickEffect',
  [EffectNodeType.AFTER_PREVIOUS]: 'afterEffect', [EffectNodeType.WITH_PREVIOUS]: 'withEffect', [EffectNodeType.INTERACTIVE_SEQUENCE]: 'interactiveSeq',
};
const PRESET_CLASS: Record<number, string> = {
  [EffectPresetClass.ENTRANCE]: 'entr', [EffectPresetClass.EXIT]: 'exit', [EffectPresetClass.EMPHASIS]: 'emph',
  [EffectPresetClass.MOTIONPATH]: 'path', [EffectPresetClass.OLEACTION]: 'verb', [EffectPresetClass.MEDIACALL]: 'mediacall',
};
const NUMBER_ATTRIBUTES = new Set(['x', 'y', 'width', 'height', 'rotate', 'opacity', 'font-size', 'skewX']);
const COLOR_ATTRIBUTES = new Set(['fill-color', 'stroke-color', 'color', 'dim']);

const attrs = (a: Record<string, string | number | undefined>): string => Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`).join('');

export class PPTXAnimationExport {
  private mnAnimationNodeIdMax = 1;
  private readonly mfnShapeId: (pObj: SdrObject) => number | undefined;

  constructor(fnShapeId: (pObj: SdrObject) => number | undefined) { this.mfnShapeId = fnShapeId; }

  /** WriteAnimations: the slide's p:timing ('' without effects). */
  WriteAnimations(xRoot: AnimationNode | null): string {
    if (!xRoot || !xRoot.maChildren.some((c) => c.maChildren.length)) return '';
    this.mnAnimationNodeIdMax = 1;
    return `<p:timing><p:tnLst>${this.WriteAnimationNode(xRoot, false)}</p:tnLst></p:timing>`;
  }

  /** WriteAnimationNode: the element of a node. */
  private WriteAnimationNode(x: AnimationNode, bMainSeqChild: boolean): string {
    switch (x.getType()) {
      case AnimationNodeType.PAR:
      case AnimationNodeType.ITERATE:
        return `<p:par>${this.WriteAnimationNodeCommonPropsStart(x, bMainSeqChild)}</p:par>`;
      case AnimationNodeType.SEQ:
        return `<p:seq concurrent="1" nextAc="seek">${this.WriteAnimationNodeCommonPropsStart(x, bMainSeqChild)}${this.WriteAnimationCondListForSeq('prevCondLst')}${this.WriteAnimationCondListForSeq('nextCondLst')}</p:seq>`;
      case AnimationNodeType.SET: return this.WriteAnimationNodeAnimate(x, 'set');
      case AnimationNodeType.ANIMATE: return this.WriteAnimationNodeAnimate(x, 'anim');
      case AnimationNodeType.ANIMATECOLOR: return this.WriteAnimationNodeAnimate(x, 'animClr');
      case AnimationNodeType.ANIMATEMOTION: return this.WriteAnimationNodeAnimate(x, 'animMotion');
      case AnimationNodeType.ANIMATETRANSFORM: return this.WriteAnimationNodeAnimate(x, x.get('svg:type') === 'rotate' ? 'animRot' : x.get('svg:type') === 'scale' ? 'animScale' : 'anim');
      case AnimationNodeType.TRANSITIONFILTER: return this.WriteAnimationNodeEffect(x);
      default: return '';
    }
  }

  /** WriteAnimationCondListForSeq: the slide's previous or next event. */
  private WriteAnimationCondListForSeq(sToken: 'prevCondLst' | 'nextCondLst'): string {
    const pEvent = sToken === 'prevCondLst' ? 'onPrev' : 'onNext';
    return `<p:${sToken}><p:cond evt="${pEvent}"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${sToken}>`;
  }

  /** Cond: a start condition of smil:begin. */
  private WriteAnimationCond(sBegin: string | undefined, bMainSeqChild: boolean): string {
    if (sBegin === undefined) return '';
    const v = ParseTime(sBegin);
    let sDelay: string;
    if (typeof v === 'number') sDelay = String(Math.round(v * 1000));
    else if (v === 'next' && bMainSeqChild) sDelay = 'indefinite';
    else if (v === 'next') return '<p:stCondLst><p:cond evt="onNext" delay="0"/></p:stCondLst>';
    else sDelay = 'indefinite';
    return `<p:stCondLst><p:cond delay="${sDelay}"/></p:stCondLst>`;
  }

  /** GetFillMode: the node's fill, as PowerPoint knows it. */
  private GetFillMode(x: AnimationNode): string | undefined {
    let f = x.getFill();
    for (let p = x.mxParent; f === 'default' && p; p = p.mxParent) { const d = p.get('smil:fillDefault'); if (d && d !== 'inherit') f = d; }
    if (f === 'default' || f === 'auto') f = x.get('smil:dur') !== undefined || x.get('smil:end') !== undefined || x.get('smil:repeatCount') !== undefined ? 'remove' : 'freeze';
    return { freeze: 'hold', hold: 'hold', remove: 'remove', transition: 'transition' }[f];
  }

  /** WriteAnimationNodeCommonPropsStart: the p:cTn of a node, with its conditions and children. */
  private WriteAnimationNodeCommonPropsStart(x: AnimationNode, bMainSeqChild: boolean): string {
    const nType = EFFECT_NODE_TYPE_NAMES[x.getUserData('node-type') ?? ''] ?? -1;
    const dur = x.getDuration();
    let sDuration: string | undefined = dur === 'indefinite' ? 'indefinite' : undefined;
    let pRestart: string | undefined = x.get('smil:restart') === 'never' ? 'never' : x.get('smil:restart') === 'always' ? 'always' : x.get('smil:restart') === 'whenNotActive' ? 'whenNotActive' : undefined;
    if (nType === EffectNodeType.TIMING_ROOT) { sDuration ??= 'indefinite'; pRestart ??= 'never'; }
    else if (nType === EffectNodeType.MAIN_SEQUENCE) sDuration = 'indefinite';
    if (typeof dur === 'number' && dur !== 0) sDuration = String(Math.round(dur * 1000));
    const nPresetClass = EFFECT_PRESET_CLASS_NAMES[x.getUserData('preset-class') ?? ''] ?? EffectPresetClass.CUSTOM;
    const sPresetId = x.getUserData('preset-id');
    const nPresetId = sPresetId ? GetPresetID(sPresetId, nPresetClass) : undefined;
    const sSubType = x.getUserData('preset-sub-type');
    const nPresetSubType = sSubType && nPresetId !== undefined ? TranslatePresetSubType(nPresetClass, nPresetId, sSubType) : undefined;
    // it doesn't seem to work right on root and mainseq nodes
    const pFill = nType !== EffectNodeType.TIMING_ROOT && nType !== EffectNodeType.MAIN_SEQUENCE ? this.GetFillMode(x) : undefined;
    const r = x.getRepeatCount();
    const sRepeatCount = r === 'indefinite' ? 'indefinite' : typeof r === 'number' && r !== 0 ? String(Math.round(r * 1000)) : undefined;
    const fAccel = x.getAcceleration(), fDecel = x.getDecelerate();
    let s = `<p:cTn${attrs({
      id: this.mnAnimationNodeIdMax++, dur: sDuration, restart: pRestart,
      accel: fAccel ? Math.round(fAccel * 100000) : undefined, decel: fDecel ? Math.round(fDecel * 100000) : undefined,
      presetID: nPresetId, presetClass: nPresetClass !== EffectPresetClass.CUSTOM ? PRESET_CLASS[nPresetClass] : undefined,
      fill: pFill, nodeType: nType >= 0 ? NODE_TYPE[nType] : undefined, autoRev: x.getAutoReverse() ? 1 : undefined,
      presetSubtype: nPresetSubType, repeatCount: sRepeatCount,
    })}>`;
    s += this.WriteAnimationCond(x.get('smil:begin'), bMainSeqChild);
    if (x.getType() === AnimationNodeType.ITERATE) {
      const sType = { 'by-paragraph': 'el', 'by-word': 'wd', 'by-letter': 'lt' }[x.get('anim:iterate-type') ?? ''] ?? 'el';
      const fInterval = ParseTime(x.get('anim:iterate-interval'));
      s += `<p:iterate type="${sType}"><p:tmAbs val="${Math.round((typeof fInterval === 'number' ? fInterval : 0) * 1000)}"/></p:iterate>`;
    }
    const children = x.maChildren.map((c) => this.WriteAnimationNode(c, nType === EffectNodeType.MAIN_SEQUENCE)).join('');
    if (children) s += `<p:childTnLst>${children}</p:childTnLst>`;
    return `${s}</p:cTn>`;
  }

  /** WriteAnimationTarget: the shape (or its paragraph) of a node, of its iterate container for its child. */
  private WriteAnimationTarget(x: AnimationNode): string {
    const t = x.mxParent?.getType() === AnimationNodeType.ITERATE && x.mxParent.mxTarget ? x.mxParent : x;
    if (!t.mxTarget) return '';
    const nShapeID = this.mfnShapeId(t.mxTarget);
    if (nShapeID === undefined) return '';
    let s = `<p:tgtEl><p:spTgt spid="${nShapeID}">`;
    if (t.mnParagraph >= 0) s += `<p:txEl><p:pRg st="${t.mnParagraph}" end="${t.mnParagraph}"/></p:txEl>`;
    else if (x.get('anim:sub-item') === 'background') s += '<p:bg/>';
    return `${s}</p:spTgt></p:tgtEl>`;
  }

  /** convertAnimateValue: an ODF value of an attribute as PowerPoint's. */
  private convertAnimateValue(s: string, sAttr: string): string {
    if (sAttr === 'x' || sAttr === 'y' || sAttr === 'width' || sAttr === 'height') return translateMeasure(s);
    if (sAttr === 'stroke') return s === 'none' ? 'false' : 'true';
    return s;
  }

  /** WriteAnimationProperty: a value as p:strVal, p:fltVal or p:clrVal. */
  private WriteAnimationProperty(s: string, sAttr: string): string {
    if (COLOR_ATTRIBUTES.has(sAttr) && /^#[0-9a-f]{6}$/i.test(s)) return `<p:clrVal><a:srgbClr val="${s.slice(1).toUpperCase()}"/></p:clrVal>`;
    const v = this.convertAnimateValue(s, sAttr);
    if (NUMBER_ATTRIBUTES.has(sAttr) && v.trim() !== '' && Number.isFinite(Number(v))) return `<p:fltVal val="${v}"/>`;
    return `<p:strVal val="${escapeXml(v)}"/>`;
  }

  /** WriteAnimationNodeAnimate and WriteAnimationNodeAnimateInside: an animation element. */
  private WriteAnimationNodeAnimate(x: AnimationNode, sXmlNodeType: string, sExtra = ''): string {
    const sAttr = x.getAttributeName();
    let sOpen = '';
    let sInside = '';
    const bSimple = sXmlNodeType !== 'anim';
    let bTo = true;
    if (sXmlNodeType === 'animMotion') {
      sOpen = attrs({ origin: 'layout', path: x.get('svg:path') ?? '', pathEditMode: 'relative' });
    } else if (sXmlNodeType === 'animRot') {
      // 1 PowerPoint-angle-unit = 1/60000 degree
      const deg = (k: string) => { const v = x.get(`smil:${k}`); return v === undefined ? undefined : Math.round((Number(v) || 0) * 60000); };
      sOpen = attrs({ by: deg('by'), from: deg('from'), to: deg('to') });
    } else if (sXmlNodeType === 'animClr') {
      const bHsl = x.get('anim:color-interpolation') === 'hsl';
      sOpen = attrs({ clrSpc: bHsl ? 'hsl' : 'rgb', dir: bHsl ? (x.get('anim:color-interpolation-direction') === 'counter-clockwise' ? 'ccw' : 'cw') : undefined });
    } else if (sXmlNodeType === 'anim') {
      const conv = (k: string) => { const v = x.get(`smil:${k}`); return v === undefined ? undefined : this.convertAnimateValue(v, sAttr); };
      const sFrom = conv('from'), sTo = conv('to'), sBy = conv('by');
      const calc = x.get('smil:calcMode');
      sOpen = attrs({
        calcmode: calc === 'discrete' ? 'discrete' : calc === 'linear' || calc === 'paced' || calc === 'spline' ? 'lin' : undefined,
        valueType: NUMBER_ATTRIBUTES.has(sAttr) ? 'num' : COLOR_ATTRIBUTES.has(sAttr) ? 'clr' : 'str',
        from: sFrom, to: sTo, by: sBy,
      });
      bTo = sTo === undefined && sFrom === undefined && sBy === undefined;
    } else if (sXmlNodeType === 'set') {
      sOpen = '';
    }
    sOpen += sExtra;
    // the behaviour: additive, the common time node, the target, the attribute name
    const additive = x.get('smil:additive');
    const pAdditive = !bSimple && additive ? ({ base: 'base', sum: 'sum', replace: 'repl', multiply: 'mult', none: 'none' } as Record<string, string>)[additive] : undefined;
    sInside += `<p:cBhvr${attrs({ additive: pAdditive })}>${this.WriteAnimationNodeCommonPropsStart(x, false)}${this.WriteAnimationTarget(x)}`;
    // The attribute name of AnimateTransform is "Transform", we have to fix it.
    const sPptAttr = x.getType() === AnimationNodeType.ANIMATETRANSFORM ? (x.get('svg:type') === 'rotate' ? 'r' : undefined) : PptAttributeOfOdf(sAttr);
    if (sPptAttr) sInside += `<p:attrNameLst><p:attrName>${sPptAttr}</p:attrName></p:attrNameLst>`;
    sInside += '</p:cBhvr>';
    // WriteAnimateValues
    const sKeyTimes = x.get('smil:keyTimes'), sValues = x.get('smil:values');
    if (sKeyTimes && sValues && x.getType() !== AnimationNodeType.ANIMATETRANSFORM) {
      const keys = sKeyTimes.split(';'), values = sValues.split(';');
      const sFormula = x.get('anim:formula');
      sInside += `<p:tavLst>${values.map((v, i) => {
        // ST_TLTimeAnimateValueTime can't be negative ([ISO/IEC 29500-1] 19.7.39)
        const nTime = Math.max(0, Math.round((Number(keys[i]) || 0) * 100000));
        return `<p:tav${attrs({ fmla: sFormula ? translateMeasure(sFormula) : undefined, tm: nTime !== 0 ? nTime : undefined })}><p:val>${this.WriteAnimationProperty(v, sAttr)}</p:val></p:tav>`;
      }).join('')}</p:tavLst>`;
    }
    if (sXmlNodeType === 'animClr') {
      const by = x.get('smil:by'), from = x.get('smil:from'), to = x.get('smil:to');
      const hsl = by ? /^hsl\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)%?\s*,\s*(-?[\d.]+)%?\s*\)$/.exec(by) : null;
      if (hsl) sInside += `<p:by><p:hsl h="${Math.round(Number(hsl[1]) * 60000)}" s="${Math.round(Number(hsl[2]) * 1000)}" l="${Math.round(Number(hsl[3]) * 1000)}"/></p:by>`;
      if (from && /^#[0-9a-f]{6}$/i.test(from)) sInside += `<p:from><a:srgbClr val="${from.slice(1).toUpperCase()}"/></p:from>`;
      if (to && /^#[0-9a-f]{6}$/i.test(to)) sInside += `<p:to><a:srgbClr val="${to.slice(1).toUpperCase()}"/></p:to>`;
    } else if (sXmlNodeType === 'animScale') {
      const pt = (k: string) => { const v = x.get(`smil:${k}`); if (!v) return ''; const [a, b] = v.split(/[ ,]+/).map(Number); return `<p:${k} x="${Math.round((a ?? 0) * 100000)}" y="${Math.round((b ?? a ?? 0) * 100000)}"/>`; };
      sInside += pt('by') + pt('from') + pt('to');
    } else if (bTo && sXmlNodeType !== 'animMotion' && sXmlNodeType !== 'animRot') {
      const to = x.get('smil:to');
      if (to !== undefined) sInside += `<p:to>${this.WriteAnimationProperty(to, sAttr)}</p:to>`;
    }
    return `<p:${sXmlNodeType}${sOpen}>${sInside}</p:${sXmlNodeType}>`;
  }

  /** WriteAnimationNodeEffect: a transition filter as p:animEffect. */
  private WriteAnimationNodeEffect(x: AnimationNode): string {
    const pFilter = FindTransitionName(x.get('smil:type') ?? 'fade', x.get('smil:subtype') ?? 'crossfade', x.get('smil:direction') !== 'reverse');
    const pMode = x.get('smil:mode') === 'out' ? 'out' : 'in';
    return this.WriteAnimationNodeAnimate(x, 'animEffect', attrs({ transition: pMode, filter: pFilter }));
  }
}
