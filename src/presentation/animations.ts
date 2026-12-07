// Presentation's custom animation in the web shell: what the Animation pane (sd's
// CustomAnimationPane) does to the current slide's main sequence: an effect added to each marked
// object (the first waiting for a click, the others with it), an effect changed to another preset
// or direction, its start (on click, with or after the previous one), duration and delay set, and
// effects removed or moved; each change is one undo step ("Animation parameters"). The presets
// offered are those of Effects.xcu's categories the slide show engine plays (not the media and
// physics ones), their labels translated through Effects.xcu's translations.
import { effectLabel, t } from '@shell/i18n.ts';
import { AnimationNodeType, EffectNodeType, EffectPresetClass } from '@lo/animations/source/animcore/animcore.ts';
import { CustomAnimationPresets, type CustomAnimationPreset } from '@lo/sd/source/core/CustomAnimationPreset.ts';
import type { CustomAnimationEffect } from '@lo/sd/source/core/CustomAnimationEffect.ts';
import { TakeObjNameSingul } from '@lo/svx/source/svdraw/svdedtv.ts';
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import * as S from '@lo/sd/inc/strings.ts';
import * as SVX from '@lo/include/svx/strings.ts';
import type { Controller } from './controller.ts';
import { sdTranslate } from './controller.ts';

/** The categories of the presets (CustomAnimationPresets' Entrance … Misc) and their labels. */
export const CATEGORIES = [
  { id: 'Entrance', label: () => t('presentation.animation.entrance'), get: (p: CustomAnimationPresets) => p.getEntrancePresets() },
  { id: 'Emphasis', label: () => t('presentation.animation.emphasis'), get: (p: CustomAnimationPresets) => p.getEmphasisPresets() },
  { id: 'Exit', label: () => t('presentation.animation.exit'), get: (p: CustomAnimationPresets) => p.getExitPresets() },
  { id: 'MotionPaths', label: () => t('presentation.animation.motionPaths'), get: (p: CustomAnimationPresets) => p.getMotionPathsPresets() },
  { id: 'Misc', label: () => t('presentation.animation.misc'), get: (p: CustomAnimationPresets) => p.getMiscPresets() },
] as const;

const presets = () => CustomAnimationPresets.getCustomAnimationPresets();

/** Whether the slide show engine plays a preset: not media, OLE actions or physics. */
export function isPlayable(p: CustomAnimationPreset): boolean {
  if (p.getPresetClass() === EffectPresetClass.MEDIACALL || p.getPresetClass() === EffectPresetClass.OLEACTION) return false;
  const x = p.create('');
  if (!x) return false;
  for (const n of x.walk()) if (n.getType() === AnimationNodeType.ANIMATEPHYSICS || n.getType() === AnimationNodeType.AUDIO || n.getType() === AnimationNodeType.COMMAND) return false;
  return true;
}

/** The groups of a category's presets the pane offers ([group label, presets]). */
export function categoryGroups(sCategory: string): { label: string; effects: CustomAnimationPreset[] }[] {
  const c = CATEGORIES.find((k) => k.id === sCategory);
  if (!c) return [];
  return c.get(presets()).map((g) => ({ label: effectLabel(`Presets.${sCategory}.${g.maName}`, g.maLabel), effects: g.maEffects.filter(isPlayable) })).filter((g) => g.effects.length);
}

/** The category of a preset class. */
export function categoryOfClass(nClass: number): string {
  return nClass === EffectPresetClass.EMPHASIS ? 'Emphasis' : nClass === EffectPresetClass.EXIT ? 'Exit' : nClass === EffectPresetClass.MOTIONPATH ? 'MotionPaths' : nClass === EffectPresetClass.ENTRANCE ? 'Entrance' : 'Misc';
}

/** A preset's label (getUINameForPresetId, translated). */
export function presetLabel(sPresetId: string): string {
  const s = presets().getUINameForPresetId(sPresetId);
  return s ? effectLabel(`UserInterface.Effects.${sPresetId}`, s) : sPresetId;
}
/** A sub type's label (getUINameForProperty, translated). */
export function subTypeLabel(sSubType: string): string {
  const s = presets().getUINameForProperty(sSubType);
  return s ? effectLabel(`UserInterface.Properties.${sSubType}`, s) : sSubType;
}
export const getPreset = (sPresetId: string): CustomAnimationPreset | null => presets().getEffectDescriptor(sPresetId);

/** The current slide's effects. */
export function slideEffects(c: Controller): readonly CustomAnimationEffect[] {
  const p = c.slide();
  return p.hasAnimationNode() ? p.getMainSequence().getSequence() : [];
}

/** What an effect animates: its object's name (or kind), and its paragraph's beginning. */
export function targetLabel(c: Controller, e: CustomAnimationEffect): string {
  const o = e.getTarget();
  if (!o) return '';
  const sName = objectLabel(c, o);
  const n = e.getTargetParagraph();
  if (n < 0) return sName;
  const sText = o.GetOutlinerParaObject()?.GetParagraphs()[n]?.aText ?? '';
  return `${sName}: ${sText.length > 24 ? `${sText.slice(0, 24)}…` : sText}`;
}
/** An object's name, else its kind (TakeObjNameSingul) and the beginning of its text. */
function objectLabel(c: Controller, o: SdrObject): string {
  if (o.GetName()) return o.GetName();
  const sText = o.GetOutlinerParaObject()?.GetParagraphs().map((x) => x.aText).join(' ').trim() ?? '';
  const sKind = c.slide().GetPresObjKind(o) ? t('presentation.editText') : t(KIND_LABEL[TakeObjNameSingul(o)] ?? 'presentation.editText');
  return sText ? `${sKind} “${sText.length > 24 ? `${sText.slice(0, 24)}…` : sText}”` : sKind;
}
const KIND_LABEL: Record<string, string> = {
  [SVX.STR_ObjNameSingulGRAF]: 'presentation.animation.image', [SVX.STR_ObjNameSingulLINE]: 'presentation.animation.line',
  [SVX.STR_ObjNameSingulCUSTOMSHAPE]: 'presentation.animation.shape',
};

/** A change of the current slide's main sequence as one undo step; the selected effect afterwards. */
function change(c: Controller, fn: () => number | void): void {
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_ANIMATION));
  const n = fn();
  c.doc.EndUndo();
  if (typeof n === 'number') c.animEffect = n;
  c.notify();
}

/** Adds an effect of a preset to each marked object (CustomAnimationPane::onAdd): the first waits for a click, the others start with it. */
export function addEffect(c: Controller, sPresetId: string, sSubType = ''): boolean {
  const pPreset = getPreset(sPresetId);
  const targets = [...c.view.GetMarkedObjectList()];
  if (!pPreset || !targets.length) return false;
  change(c, () => {
    const seq = c.slide().getMainSequence();
    let nFirst = -1;
    targets.forEach((o, i) => {
      const e = seq.append(pPreset, o, pPreset.getDuration(), sSubType);
      if (!e) return;
      if (i > 0) { e.setNodeType(EffectNodeType.WITH_PREVIOUS); seq.rebuild(); }
      if (nFirst < 0) nFirst = seq.getSequence().indexOf(e);
    });
    return nFirst;
  });
  return true;
}

/** The effect at an index of the current slide (looked up again after each change: undo replaces the slide). */
const effectAt = (c: Controller, n: number): CustomAnimationEffect | undefined => slideEffects(c)[n];

/** Changes an effect to another preset or direction (EffectSequenceHelper::replace); a new preset brings its own duration. */
export function changeEffect(c: Controller, n: number, sPresetId: string, sSubType: string): void {
  const pPreset = getPreset(sPresetId);
  if (!pPreset || !effectAt(c, n)) return;
  change(c, () => {
    const e = effectAt(c, n)!;
    const bSame = e.getPresetId() === sPresetId;
    c.slide().getMainSequence().replace(e, pPreset, sSubType, bSame ? e.getDuration() : -1);
    return n;
  });
}

/** Sets an effect's start (on click, with previous, after previous). */
export function setEffectStart(c: Controller, n: number, nNodeType: EffectNodeType): void {
  if (!effectAt(c, n)) return;
  change(c, () => { effectAt(c, n)!.setNodeType(nNodeType); c.slide().getMainSequence().rebuild(); return n; });
}
/** Sets an effect's duration (seconds). */
export function setEffectDuration(c: Controller, n: number, fDuration: number): void {
  if (!effectAt(c, n) || !(fDuration > 0)) return;
  change(c, () => { effectAt(c, n)!.setDuration(fDuration); c.slide().getMainSequence().rebuild(); return n; });
}
/** Sets an effect's delay (seconds). */
export function setEffectDelay(c: Controller, n: number, fDelay: number): void {
  if (!effectAt(c, n) || !(fDelay >= 0)) return;
  change(c, () => { effectAt(c, n)!.setBegin(fDelay); c.slide().getMainSequence().rebuild(); return n; });
}
/** Removes an effect. */
export function removeEffect(c: Controller, n: number): void {
  if (!effectAt(c, n)) return;
  change(c, () => { c.slide().getMainSequence().remove(effectAt(c, n)!); return Math.min(n, slideEffects(c).length - 1); });
}
/** Moves an effect one place up or down. */
export function moveEffect(c: Controller, n: number, nDir: -1 | 1): void {
  const list = slideEffects(c);
  const to = n + nDir;
  if (!list[n] || to < 0 || to >= list.length) return;
  change(c, () => {
    const seq = c.slide().getMainSequence();
    const l = seq.getSequence();
    // before the effect after the place it goes to (null: to the end)
    seq.moveToBeforeEffect(l[n]!, nDir < 0 ? l[to]! : l[to + 1] ?? null);
    return to;
  });
}
