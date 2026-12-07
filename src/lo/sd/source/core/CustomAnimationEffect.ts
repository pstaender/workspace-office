// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/core/CustomAnimationEffect.cxx reduced
// @upstream sd/inc/CustomAnimationEffect.hxx reduced
// @upstream sd/source/core/sdpage_animations.cxx partial
// CustomAnimationEffect, an effect of a slide's custom animation: the view of an effect node of the
// timing tree (its node type, preset, begin, duration, target, fill, acceleration, auto reverse
// and repeat count), changing the node when it is changed; EffectSequenceHelper, the effects of
// a sequence in their order, rebuilding the sequence's click, with and after containers from them
// (implRebuild); and MainSequence, the main sequence of a timing root.
// Reduced: interactive sequences (effects triggered by a click on a shape) are kept in the timing
// root but not offered as effects; text groups (an effect per paragraph, built by
// updateTextGroups), after effects (dimming, hiding after the animation), audio and iteration
// settings are not ported; an effect's target is a shape or one of its paragraphs.
import {
  AnimationNode, AnimationNodeType, EFFECT_NODE_TYPE_NAMES, EFFECT_PRESET_CLASS_NAMES, EffectNodeType,
  EffectPresetClass, nameOf, ShapeAnimationSubType, type TimeValue,
} from '../../../animations/source/animcore/animcore.ts';
import type { SdrObject } from '../../../svx/source/svdraw/svdobj.ts';
import type { CustomAnimationPreset } from './CustomAnimationPreset.ts';

const num = (v: TimeValue | undefined, fDefault: number): number => (typeof v === 'number' ? v : fDefault);

export class CustomAnimationEffect {
  mnNodeType: EffectNodeType | -1 = -1;
  maPresetId = '';
  maPresetSubType = '';
  maProperty = '';
  mnPresetClass: EffectPresetClass | -1 = -1;
  mfBegin = -1;
  /** the maximum duration of the subeffects */
  mfDuration = -1;
  /** the maximum duration of the subeffects including possible iterations */
  mfAbsoluteDuration = -1;
  mnGroupId = -1;
  mnTargetSubItem: number = ShapeAnimationSubType.AS_WHOLE;
  maTarget: SdrObject | null = null;
  mnTargetParagraph = -1;
  mxNode!: AnimationNode;

  constructor(xNode: AnimationNode) { this.setNode(xNode); }

  getNode(): AnimationNode { return this.mxNode; }

  setNode(xNode: AnimationNode): void {
    this.mxNode = xNode;
    const sType = xNode.getUserData('node-type');
    this.mnNodeType = sType !== undefined ? EFFECT_NODE_TYPE_NAMES[sType] ?? -1 : -1;
    this.maPresetId = xNode.getUserData('preset-id') ?? '';
    this.maPresetSubType = xNode.getUserData('preset-sub-type') ?? '';
    const sClass = xNode.getUserData('preset-class');
    this.mnPresetClass = sClass !== undefined ? EFFECT_PRESET_CLASS_NAMES[sClass] ?? -1 : -1;
    this.maProperty = xNode.getUserData('preset-property') ?? '';
    this.mnGroupId = Number(xNode.getUserData('group-id') ?? -1);

    // get effect start time
    this.mfBegin = num(xNode.getBegin(), 0);
    this.maTarget = null;
    this.mnTargetParagraph = -1;
    // get iteration data
    if (xNode.getType() === AnimationNodeType.ITERATE) {
      this.maTarget = xNode.mxTarget;
      this.mnTargetParagraph = xNode.mnParagraph;
      this.mnTargetSubItem = xNode.getSubItem();
    }
    // calculate effect duration and get target shape
    this.mfDuration = -1;
    for (const xChildNode of xNode.maChildren) {
      if (xChildNode.getType() === AnimationNodeType.AUDIO) continue;
      if (xChildNode.getType() === AnimationNodeType.COMMAND) {
        if (!this.maTarget) { this.maTarget = xChildNode.mxTarget; this.mnTargetParagraph = xChildNode.mnParagraph; }
        continue;
      }
      const fBegin = num(xChildNode.getBegin(), 0);
      const fDuration = num(xChildNode.getDuration(), 0) + fBegin;
      if (fDuration > this.mfDuration) this.mfDuration = fDuration;
      // no target shape yet?
      if (!this.maTarget && xChildNode.mxTarget) {
        this.maTarget = xChildNode.mxTarget;
        this.mnTargetParagraph = xChildNode.mnParagraph;
        this.mnTargetSubItem = xChildNode.getSubItem();
      }
    }
    this.mfAbsoluteDuration = this.mfDuration;
    const nRepeat = xNode.getRepeatCount();
    if (typeof nRepeat === 'number' && nRepeat > 0) this.mfAbsoluteDuration *= nRepeat;
  }

  /** replaceNode: another node (another preset) for the effect, keeping its timing and target. */
  replaceNode(xNode: AnimationNode): void {
    const nNodeType = this.mnNodeType, aTarget = this.maTarget, nPara = this.mnTargetParagraph;
    const sFill = this.mxNode.get('smil:fill');
    const fBegin = this.mfBegin, fDuration = this.mfDuration;
    const fAcceleration = this.getAcceleration(), fDecelerate = this.getDecelerate(), bAutoReverse = this.getAutoReverse();
    const nSubItem = this.mnTargetSubItem;
    this.setNode(xNode);
    if (nNodeType !== -1) this.setNodeType(nNodeType);
    this.setTarget(aTarget, nPara);
    this.setTargetSubItem(nSubItem);
    this.setDuration(fDuration);
    this.setBegin(fBegin);
    this.mxNode.set('smil:fill', sFill);
    this.setAcceleration(fAcceleration);
    this.setDecelerate(fDecelerate);
    this.setAutoReverse(bAutoReverse);
  }

  clone(): CustomAnimationEffect { return new CustomAnimationEffect(this.mxNode.createClone()); }

  getPresetId(): string { return this.maPresetId; }
  getPresetSubType(): string { return this.maPresetSubType; }
  getProperty(): string { return this.maProperty; }
  getPresetClass(): EffectPresetClass | -1 { return this.mnPresetClass; }
  setPresetClassAndId(nPresetClass: EffectPresetClass, rPresetId: string): void {
    this.mnPresetClass = nPresetClass;
    this.maPresetId = rPresetId;
    this.mxNode.setUserData('preset-class', nameOf(EFFECT_PRESET_CLASS_NAMES, nPresetClass));
    this.mxNode.setUserData('preset-id', rPresetId);
  }

  getNodeType(): EffectNodeType | -1 { return this.mnNodeType; }
  setNodeType(nNodeType: EffectNodeType): void {
    if (this.mnNodeType === nNodeType) return;
    this.mnNodeType = nNodeType;
    this.mxNode.setUserData('node-type', nameOf(EFFECT_NODE_TYPE_NAMES, nNodeType));
  }

  getBegin(): number { return this.mfBegin; }
  setBegin(fBegin: number): void { this.mfBegin = fBegin; this.mxNode.setBegin(fBegin); }

  getDuration(): number { return this.mfDuration; }
  getAbsoluteDuration(): number { return this.mfAbsoluteDuration; }
  /** setDuration: the children's begins and durations scaled to the new duration. */
  setDuration(fDuration: number): void {
    if (this.mfDuration === -1 || this.mfDuration === fDuration || this.mfDuration === 0) return;
    const fScale = fDuration / this.mfDuration;
    this.mfDuration = fDuration;
    const nRepeat = this.mxNode.getRepeatCount();
    this.mfAbsoluteDuration = this.mfDuration * (typeof nRepeat === 'number' && nRepeat > 0 ? nRepeat : 1);
    for (const xChildNode of this.mxNode.maChildren) {
      const fChildBegin = num(xChildNode.getBegin(), 0);
      if (fChildBegin !== 0) xChildNode.setBegin(fChildBegin * fScale);
      const fChildDuration = num(xChildNode.getDuration(), 0);
      if (fChildDuration !== 0) xChildNode.setDuration(fChildDuration * fScale);
    }
  }

  getTarget(): SdrObject | null { return this.maTarget; }
  getTargetParagraph(): number { return this.mnTargetParagraph; }
  /** setTarget: the shape (and paragraph) of every animation of the effect. */
  setTarget(rTarget: SdrObject | null, nParagraph = -1): void {
    this.maTarget = rTarget;
    this.mnTargetParagraph = nParagraph;
    if (this.mxNode.getType() === AnimationNodeType.ITERATE) {
      this.mxNode.mxTarget = rTarget;
      this.mxNode.mnParagraph = nParagraph;
      return;
    }
    for (const x of this.mxNode.maChildren) {
      if (x.getType() === AnimationNodeType.AUDIO) continue;
      x.mxTarget = rTarget;
      x.mnParagraph = nParagraph;
    }
  }
  getTargetSubItem(): number { return this.mnTargetSubItem; }
  setTargetSubItem(nSubItem: number): void {
    this.mnTargetSubItem = nSubItem;
    if (this.mxNode.getType() === AnimationNodeType.ITERATE) { this.mxNode.setSubItem(nSubItem); return; }
    for (const x of this.mxNode.maChildren) if (x.getType() !== AnimationNodeType.AUDIO && x.getType() !== AnimationNodeType.COMMAND) x.setSubItem(nSubItem);
  }

  getAcceleration(): number { return this.mxNode.getAcceleration(); }
  setAcceleration(f: number): void { this.mxNode.set('smil:accelerate', f ? String(f) : undefined); }
  getDecelerate(): number { return this.mxNode.getDecelerate(); }
  setDecelerate(f: number): void { this.mxNode.set('smil:decelerate', f ? String(f) : undefined); }
  getAutoReverse(): boolean { return this.mxNode.getAutoReverse(); }
  setAutoReverse(b: boolean): void { this.mxNode.set('smil:autoReverse', b ? 'true' : undefined); }
  /** The repeat count (a number, or 'indefinite'), undefined for none. */
  getRepeatCount(): TimeValue | undefined { return this.mxNode.getRepeatCount(); }
  setRepeatCount(v: number | 'indefinite' | undefined): void {
    this.mxNode.set('smil:repeatCount', v === undefined || v === 1 ? undefined : String(v));
    this.setNode(this.mxNode);
  }
}

/** EffectSequenceHelper: the effects of a sequence, in their order. */
export class EffectSequenceHelper {
  protected mxSequenceRoot: AnimationNode | null = null;
  protected maEffects: CustomAnimationEffect[] = [];

  getSequence(): readonly CustomAnimationEffect[] { return this.maEffects; }
  getRootNode(): AnimationNode | null { return this.mxSequenceRoot; }
  isEmpty(): boolean { return this.maEffects.length === 0; }

  /** create: the effects of a sequence node (its click containers' with containers' effects). */
  create(xNode: AnimationNode): void {
    this.mxSequenceRoot = xNode;
    this.maEffects = [];
    for (const xChildNode of xNode.maChildren) this.createEffectsequence(xChildNode);
  }
  private createEffectsequence(xNode: AnimationNode): void {
    for (const xChildNode of xNode.maChildren) this.createEffects(xChildNode);
  }
  private createEffects(xNode: AnimationNode): void {
    for (const xChildNode of xNode.maChildren) {
      switch (xChildNode.getType()) {
        // found an effect
        case AnimationNodeType.PAR:
        case AnimationNodeType.ITERATE: {
          const pEffect = new CustomAnimationEffect(xChildNode);
          if (pEffect.mnNodeType !== -1) this.maEffects.push(pEffect);
          break;
        }
        // found an after effect (not ported: kept in the tree until the next rebuild)
        default: break;
      }
    }
  }

  /** append: a new effect of a preset (its sub type) for a target, at the end. */
  append(pPreset: CustomAnimationPreset, rTarget: SdrObject, fDuration = -1, rSubType = '', nParagraph = -1): CustomAnimationEffect | null {
    const xNode = pPreset.create(rSubType);
    if (!xNode) return null;
    // first, filter all only ui relevant user data
    xNode.setUserData('text-only', undefined);
    xNode.setUserData('preset-property', undefined);
    // check target, maybe we need to force it to text
    const nSubItem = nParagraph >= 0 || pPreset.isTextOnly() ? ShapeAnimationSubType.ONLY_TEXT : ShapeAnimationSubType.AS_WHOLE;
    // now create effect from preset
    const pEffect = new CustomAnimationEffect(xNode);
    pEffect.setTarget(rTarget, nParagraph);
    pEffect.setTargetSubItem(nSubItem);
    if (fDuration !== -1) pEffect.setDuration(fDuration);
    this.maEffects.push(pEffect);
    this.rebuild();
    return pEffect;
  }

  /** replace: the effect's animation by another preset's, keeping its timing and target. */
  replace(pEffect: CustomAnimationEffect, pPreset: CustomAnimationPreset, rPresetSubType: string, fDuration = -1): void {
    const xNewNode = pPreset.create(rPresetSubType);
    if (xNewNode) {
      xNewNode.setUserData('preset-property', undefined);
      pEffect.replaceNode(xNewNode);
      if (fDuration !== -1) pEffect.setDuration(fDuration);
    }
    this.rebuild();
  }

  remove(pEffect: CustomAnimationEffect): void {
    const i = this.maEffects.indexOf(pEffect);
    if (i >= 0) this.maEffects.splice(i, 1);
    this.rebuild();
  }

  /** moveToBeforeEffect: the effect at another place of the sequence (before pInsertBefore, or at the end). */
  moveToBeforeEffect(pEffect: CustomAnimationEffect, pInsertBefore: CustomAnimationEffect | null): void {
    const i = this.maEffects.indexOf(pEffect);
    if (i < 0) return;
    this.maEffects.splice(i, 1);
    const j = pInsertBefore ? this.maEffects.indexOf(pInsertBefore) : -1;
    this.maEffects.splice(j < 0 ? this.maEffects.length : j, 0, pEffect);
    this.rebuild();
  }

  hasEffect(xShape: SdrObject): boolean { return this.maEffects.some((e) => e.getTarget() === xShape); }

  /** disposeShape: the shape's effects removed (the shape left the page). */
  disposeShape(xShape: SdrObject): void {
    const n = this.maEffects.length;
    this.maEffects = this.maEffects.filter((e) => e.getTarget() !== xShape);
    if (this.maEffects.length !== n) this.rebuild();
  }

  /** findEffect: the effect of a node. */
  findEffect(xNode: AnimationNode): CustomAnimationEffect | null { return this.maEffects.find((e) => e.getNode() === xNode) ?? null; }

  rebuild(): void { this.implRebuild(); }

  /** implRebuild: the sequence's containers made again from the effects. */
  protected implRebuild(): void {
    const xRoot = this.mxSequenceRoot;
    if (!xRoot) return;
    // first we delete all time containers on the first two levels
    for (const xChildNode of [...xRoot.maChildren]) {
      for (const xNode of [...xChildNode.maChildren]) xChildNode.removeChild(xNode);
      xRoot.removeChild(xChildNode);
    }
    // second, rebuild main sequence
    let i = 0;
    let pEffect: CustomAnimationEffect | undefined = this.maEffects[i++];
    if (pEffect) {
      let bFirst = true;
      do {
        // create a par container for the next click node and all following with and after effects
        const xOnClickContainer = new AnimationNode(AnimationNodeType.PAR);
        let aBegin: TimeValue = 'next';
        if (bFirst) {
          // if the first node is not a click action, this click container
          // must not have INDEFINITE begin but start at 0s
          bFirst = false;
          if (pEffect.getNodeType() !== EffectNodeType.ON_CLICK) aBegin = 0;
        }
        xOnClickContainer.setBegin(aBegin);
        xRoot.appendChild(xOnClickContainer);
        let fBegin = 0.0;
        do {
          // create a par container for the current click or after effect node and all following with effects
          const xWithContainer = new AnimationNode(AnimationNodeType.PAR);
          xWithContainer.setBegin(fBegin);
          xOnClickContainer.appendChild(xWithContainer);
          let fDuration = 0.0;
          do {
            xWithContainer.appendChild(pEffect.getNode());
            const fTemp = pEffect.getBegin() + pEffect.getAbsoluteDuration();
            if (fTemp > fDuration) fDuration = fTemp;
            pEffect = this.maEffects[i++];
          } while (pEffect && pEffect.getNodeType() === EffectNodeType.WITH_PREVIOUS);
          fBegin += fDuration;
        } while (pEffect && pEffect.getNodeType() !== EffectNodeType.ON_CLICK);
      } while (pEffect);
      // reset duration, might have been altered (see below)
      xRoot.setDuration(undefined);
    } else {
      // empty sequence, set duration to 0.0 explicitly
      // (otherwise, this sequence will never end)
      xRoot.setDuration(0);
    }
  }
}

/** MainSequence: the main sequence of a slide's timing root (made when the root has none). */
export class MainSequence extends EffectSequenceHelper {
  private mxTimingRootNode: AnimationNode;

  constructor(xTimingRootNode: AnimationNode) {
    super();
    this.mxTimingRootNode = xTimingRootNode;
    this.createMainSequence();
  }

  getTimingRootNode(): AnimationNode { return this.mxTimingRootNode; }

  reset(xTimingRootNode: AnimationNode): void {
    this.mxTimingRootNode = xTimingRootNode;
    this.mxSequenceRoot = null;
    this.maEffects = [];
    this.createMainSequence();
  }

  private createMainSequence(): void {
    for (const xChildNode of this.mxTimingRootNode.maChildren) {
      if (EFFECT_NODE_TYPE_NAMES[xChildNode.getUserData('node-type') ?? ''] === EffectNodeType.MAIN_SEQUENCE) {
        this.create(xChildNode);
        break;
      }
    }
    // see if we have a mainsequence at all. if not, create one...
    if (!this.mxSequenceRoot) {
      const xSeq = new AnimationNode(AnimationNodeType.SEQ);
      xSeq.setUserData('node-type', 'main-sequence');
      // empty sequence until now, set duration to 0.0 explicitly
      xSeq.setDuration(0);
      this.mxTimingRootNode.appendChild(xSeq);
      this.mxSequenceRoot = xSeq;
    }
  }
}

/** SdPage::getAnimationNode's root: a par with the node type timing-root. */
export function CreateTimingRoot(): AnimationNode {
  const x = new AnimationNode(AnimationNodeType.PAR);
  x.setUserData('node-type', 'timing-root');
  return x;
}
