// SPDX-License-Identifier: MPL-2.0
// @upstream animations/source/animcore/animcore.cxx reduced
// @upstream offapi/com/sun/star/animations/AnimationNodeType.idl faithful
// @upstream offapi/com/sun/star/presentation/EffectNodeType.idl faithful
// @upstream offapi/com/sun/star/presentation/EffectPresetClass.idl faithful
// @upstream offapi/com/sun/star/presentation/ShapeAnimationSubType.idl faithful
// AnimationNode: a node of a slide's SMIL timing tree (time containers par, seq and iterate, and the
// animations set, animate, animateMotion, animateColor, animateTransform, transitionFilter, audio,
// command and animatePhysics), with its target shape and its children.
// Reduced: a node keeps its properties as the attributes of its ODF element (smil:begin="0s",
// smil:dur, smil:attributeName, presentation:preset-id …, the user data of the presentation:
// namespace), which is the form the filters and the presets (effects.xml) give them; the getters
// of XAnimationNode parse them. The target is the shape itself (an SdrObject) with the paragraph
// it names, if any, instead of a UNO reference.
import type { SdrObject } from '../../../svx/source/svdraw/svdobj.ts';

/** com::sun::star::animations::AnimationNodeType */
export const AnimationNodeType = {
  CUSTOM: 0, PAR: 1, SEQ: 2, ITERATE: 3, ANIMATE: 4, SET: 5, ANIMATEMOTION: 6, ANIMATECOLOR: 7,
  ANIMATETRANSFORM: 8, TRANSITIONFILTER: 9, AUDIO: 10, COMMAND: 11, ANIMATEPHYSICS: 12,
} as const;
export type AnimationNodeType = (typeof AnimationNodeType)[keyof typeof AnimationNodeType];

/** com::sun::star::presentation::EffectNodeType */
export const EffectNodeType = { DEFAULT: 0, ON_CLICK: 1, WITH_PREVIOUS: 2, AFTER_PREVIOUS: 3, MAIN_SEQUENCE: 4, TIMING_ROOT: 5, INTERACTIVE_SEQUENCE: 6 } as const;
export type EffectNodeType = (typeof EffectNodeType)[keyof typeof EffectNodeType];

/** com::sun::star::presentation::EffectPresetClass */
export const EffectPresetClass = { CUSTOM: 0, ENTRANCE: 1, EXIT: 2, EMPHASIS: 3, MOTIONPATH: 4, OLEACTION: 5, MEDIACALL: 6 } as const;
export type EffectPresetClass = (typeof EffectPresetClass)[keyof typeof EffectPresetClass];

/** com::sun::star::presentation::ShapeAnimationSubType */
export const ShapeAnimationSubType = { AS_WHOLE: 0, ONLY_BACKGROUND: 1, ONLY_TEXT: 2 } as const;

/** The ODF elements of the node types (xmloff's animation token map). */
export const NODE_ELEMENT: Record<AnimationNodeType, string> = {
  [AnimationNodeType.CUSTOM]: 'anim:custom', [AnimationNodeType.PAR]: 'anim:par', [AnimationNodeType.SEQ]: 'anim:seq',
  [AnimationNodeType.ITERATE]: 'anim:iterate', [AnimationNodeType.ANIMATE]: 'anim:animate', [AnimationNodeType.SET]: 'anim:set',
  [AnimationNodeType.ANIMATEMOTION]: 'anim:animateMotion', [AnimationNodeType.ANIMATECOLOR]: 'anim:animateColor',
  [AnimationNodeType.ANIMATETRANSFORM]: 'anim:animateTransform', [AnimationNodeType.TRANSITIONFILTER]: 'anim:transitionFilter',
  [AnimationNodeType.AUDIO]: 'anim:audio', [AnimationNodeType.COMMAND]: 'anim:command', [AnimationNodeType.ANIMATEPHYSICS]: 'loext:animatePhysics',
};
const ELEMENT_NODE = new Map<string, AnimationNodeType>(Object.entries(NODE_ELEMENT).map(([k, v]) => [v, Number(k) as AnimationNodeType]));
ELEMENT_NODE.set('anim:animatePhysics', AnimationNodeType.ANIMATEPHYSICS);
/** The node type of an ODF element; undefined for another element. */
export const NodeTypeOfElement = (sName: string): AnimationNodeType | undefined => ELEMENT_NODE.get(sName);

/** presentation:node-type's values (xmloff's aAnimations_EnumMap_EffectNodeType). */
export const EFFECT_NODE_TYPE_NAMES: Record<string, EffectNodeType> = {
  'default': EffectNodeType.DEFAULT, 'on-click': EffectNodeType.ON_CLICK, 'with-previous': EffectNodeType.WITH_PREVIOUS,
  'after-previous': EffectNodeType.AFTER_PREVIOUS, 'main-sequence': EffectNodeType.MAIN_SEQUENCE,
  'timing-root': EffectNodeType.TIMING_ROOT, 'interactive-sequence': EffectNodeType.INTERACTIVE_SEQUENCE,
};
/** presentation:preset-class's values (aAnimations_EnumMap_EffectPresetClass). */
export const EFFECT_PRESET_CLASS_NAMES: Record<string, EffectPresetClass> = {
  'custom': EffectPresetClass.CUSTOM, 'entrance': EffectPresetClass.ENTRANCE, 'exit': EffectPresetClass.EXIT,
  'emphasis': EffectPresetClass.EMPHASIS, 'motion-path': EffectPresetClass.MOTIONPATH, 'ole-action': EffectPresetClass.OLEACTION,
  'media-call': EffectPresetClass.MEDIACALL,
};
export const nameOf = <T,>(m: Record<string, T>, v: T): string | undefined => Object.keys(m).find((k) => m[k] === v);

/** A time value: seconds, or a timing that waits (indefinite, the next effect, an event). */
export type TimeValue = number | 'indefinite' | 'next' | 'media' | string;

/** sax::Converter::convertDuration and the SMIL clock values xmloff reads: "2s", "0.5", "1min", "00:00:02". */
export function ParseTime(s: string | undefined): TimeValue | undefined {
  if (s === undefined || s === '') return undefined;
  const t = s.trim();
  if (t === 'indefinite' || t === 'next' || t === 'media') return t;
  let m = /^(-?[\d.]+)(h|min|s|ms)?$/.exec(t);
  if (m) {
    const v = Number(m[1]);
    return m[2] === 'h' ? v * 3600 : m[2] === 'min' ? v * 60 : m[2] === 'ms' ? v / 1000 : v;
  }
  m = /^(?:(\d+):)?(\d+):([\d.]+)$/.exec(t);
  if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  // an event (id.click, id.begin …): kept as written
  return t;
}
/** A time as xmloff writes it ("2s"). */
export const TimeToString = (v: number): string => `${Math.round(v * 1e6) / 1e6}s`;

export class AnimationNode {
  readonly mnNodeType: AnimationNodeType;
  /** The node's properties as the attributes of its ODF element (without the target). */
  readonly maAttributes = new Map<string, string>();
  /** XAnimate::Target (or XIterateContainer's, XCommand's): the shape, or null. */
  mxTarget: SdrObject | null = null;
  /** ParagraphTarget::Paragraph: the paragraph of the target that is animated, or -1 for the whole shape. */
  mnParagraph = -1;
  readonly maChildren: AnimationNode[] = [];
  mxParent: AnimationNode | null = null;

  constructor(nNodeType: AnimationNodeType) { this.mnNodeType = nNodeType; }

  getType(): AnimationNodeType { return this.mnNodeType; }
  isContainer(): boolean { return this.mnNodeType === AnimationNodeType.PAR || this.mnNodeType === AnimationNodeType.SEQ || this.mnNodeType === AnimationNodeType.ITERATE; }

  get(sAttr: string): string | undefined { return this.maAttributes.get(sAttr); }
  set(sAttr: string, sValue: string | undefined): void { if (sValue === undefined) this.maAttributes.delete(sAttr); else this.maAttributes.set(sAttr, sValue); }

  getBegin(): TimeValue | undefined { return ParseTime(this.get('smil:begin')); }
  setBegin(v: TimeValue | undefined): void { this.set('smil:begin', v === undefined ? undefined : typeof v === 'number' ? TimeToString(v) : v); }
  getDuration(): TimeValue | undefined { return ParseTime(this.get('smil:dur')); }
  setDuration(v: TimeValue | undefined): void { this.set('smil:dur', v === undefined ? undefined : typeof v === 'number' ? TimeToString(v) : v); }
  getEnd(): TimeValue | undefined { return ParseTime(this.get('smil:end')); }
  /** AnimationFill: "remove", "freeze", "hold", "transition", "auto" (default) */
  getFill(): string { return this.get('smil:fill') ?? 'default'; }
  getAcceleration(): number { return Number(this.get('smil:accelerate') ?? 0) || 0; }
  getDecelerate(): number { return Number(this.get('smil:decelerate') ?? 0) || 0; }
  getAutoReverse(): boolean { return this.get('smil:autoReverse') === 'true'; }
  getRepeatCount(): TimeValue | undefined { const s = this.get('smil:repeatCount'); return s === undefined ? undefined : s === 'indefinite' ? 'indefinite' : Number(s); }
  getAttributeName(): string { return this.get('smil:attributeName') ?? ''; }
  /** XAnimate::SubItem (anim:sub-item: whole, background, text). */
  getSubItem(): number { const s = this.get('anim:sub-item'); return s === 'text' ? ShapeAnimationSubType.ONLY_TEXT : s === 'background' ? ShapeAnimationSubType.ONLY_BACKGROUND : ShapeAnimationSubType.AS_WHOLE; }
  setSubItem(n: number): void { this.set('anim:sub-item', n === ShapeAnimationSubType.ONLY_TEXT ? 'text' : n === ShapeAnimationSubType.ONLY_BACKGROUND ? 'background' : undefined); }

  /** The user data's value of a name (node-type, preset-id, preset-sub-type, preset-class, preset-property, group-id …). */
  getUserData(sName: string): string | undefined { return this.get(`presentation:${sName}`); }
  setUserData(sName: string, sValue: string | undefined): void { this.set(`presentation:${sName}`, sValue); }

  appendChild(xNode: AnimationNode): void { xNode.mxParent?.removeChild(xNode); xNode.mxParent = this; this.maChildren.push(xNode); }
  insertBefore(xNode: AnimationNode, xRef: AnimationNode): void {
    xNode.mxParent?.removeChild(xNode);
    const i = this.maChildren.indexOf(xRef);
    xNode.mxParent = this;
    this.maChildren.splice(i < 0 ? this.maChildren.length : i, 0, xNode);
  }
  removeChild(xNode: AnimationNode): void {
    const i = this.maChildren.indexOf(xNode);
    if (i >= 0) this.maChildren.splice(i, 1);
    if (xNode.mxParent === this) xNode.mxParent = null;
  }

  /** XCloneable::createClone: the node and its children; targets mapped through aTargets (kept when not in it). */
  createClone(aTargets?: ReadonlyMap<SdrObject, SdrObject>): AnimationNode {
    const x = new AnimationNode(this.mnNodeType);
    for (const [k, v] of this.maAttributes) x.maAttributes.set(k, v);
    x.mxTarget = this.mxTarget ? aTargets?.get(this.mxTarget) ?? this.mxTarget : null;
    x.mnParagraph = this.mnParagraph;
    for (const c of this.maChildren) x.appendChild(c.createClone(aTargets));
    return x;
  }

  /** Every node of the tree below and including this one. */
  *walk(): Generator<AnimationNode> {
    yield this;
    for (const c of this.maChildren) yield* c.walk();
  }
}

/** A node from its JSON form (the generated presets: [element, attributes, children]); null for an unknown element. */
export type AnimationNodeJson = [string, Record<string, string>, AnimationNodeJson[]];
export function NodeFromJson(j: AnimationNodeJson): AnimationNode | null {
  const eType = NodeTypeOfElement(j[0]);
  if (eType === undefined) return null;
  const x = new AnimationNode(eType);
  for (const [k, v] of Object.entries(j[1])) x.maAttributes.set(k, v);
  for (const c of j[2]) { const n = NodeFromJson(c); if (n) x.appendChild(n); }
  return x;
}
