// Presentation's slide transitions in the web shell: what the Slide Transition pane (sd's
// SlideTransitionPane in Impress's sidebar) does to the selected slides (or the current one):
// a transition preset (or none), its variant, duration and the slide's advance (on a click, or
// automatically after a time) applied to them (TransitionEffect::applyTo), to all slides with
// "Apply Transition to All Slides"; each change is one undo step ("Slide parameter"). The
// presets offered are TransitionPreset's, grouped in their sets; the labels are translated
// through Effects.xcu's translations.
import { effectLabel, t } from '@shell/i18n.ts';
import { TransitionPreset } from '@lo/sd/source/core/TransitionPreset.ts';
import { PresChange } from '@lo/sd/inc/diadef.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import * as S from '@lo/sd/inc/strings.ts';
import type { Controller } from './controller.ts';
import { sdTranslate } from './controller.ts';

/** A set of presets (SlideTransitionPane's transition list): its id, label, and presets (its variants). */
export interface TransitionSet { id: string; label: string; presets: TransitionPreset[] }

/** The sets of the presets, in the order of their first preset. */
export function transitionSets(): TransitionSet[] {
  const out: TransitionSet[] = [];
  for (const p of TransitionPreset.getTransitionPresetList()) {
    let set = out.find((x) => x.id === p.getSetId());
    if (!set) {
      set = { id: p.getSetId(), label: effectLabel(`UserInterface.TransitionSets.${p.getSetId()}`, p.getSetLabel()), presets: [] };
      out.push(set);
    }
    set.presets.push(p);
  }
  return out;
}

/** A preset's variant label (translated); its set's label for a set of one. */
export function variantLabel(p: TransitionPreset): string {
  return p.maVariantId ? effectLabel(`UserInterface.TransitionVariants.${p.maVariantId}`, p.getVariantLabel()) : effectLabel(`UserInterface.TransitionSets.${p.getSetId()}`, p.getSetLabel());
}

/** TransitionEffect == TransitionPreset: the preset a slide's transition is (null for none or another). */
export function presetOfPage(p: SdPage): TransitionPreset | null {
  if (!p.getTransitionType()) return null;
  return TransitionPreset.getTransitionPresetList().find((x) => x.getTransition() === p.getTransitionType() && x.getSubtype() === p.getTransitionSubtype()
    && x.getDirection() === p.getTransitionDirection() && x.getFadeColor() === p.getTransitionFadeColor()) ?? null;
}

/** The slides the pane changes: the selected slides, else the current one. */
export function transitionPages(c: Controller): number[] {
  const sel = c.selectedSlides();
  return sel.length ? sel : [c.curPage];
}

/** The settings of a change (TransitionEffect): each only changes the slides when given. */
export interface TransitionChange {
  preset?: TransitionPreset | null;
  fDuration?: number;
  ePresChange?: PresChange;
  fTime?: number;
}

/** TransitionEffect::applyTo: the given settings put on a slide. */
function applyTo(r: TransitionChange, rOutPage: SdPage): void {
  if (r.preset !== undefined) {
    const p = r.preset;
    rOutPage.setTransitionType(p ? p.getTransition() : '');
    rOutPage.setTransitionSubtype(p ? p.getSubtype() : '');
    rOutPage.setTransitionDirection(p ? p.getDirection() : true);
    rOutPage.setTransitionFadeColor(p ? p.getFadeColor() : 0);
  }
  if (r.fDuration !== undefined) rOutPage.setTransitionDuration(r.fDuration);
  if (r.fTime !== undefined) rOutPage.SetTime(r.fTime);
  if (r.ePresChange !== undefined) rOutPage.SetPresChange(r.ePresChange);
}

/** applyToSelectedPages (lcl_CreateUndoForPages, lcl_ApplyToPages): a change of slides as one undo step. */
export function applyTransition(c: Controller, r: TransitionChange, aPages: readonly number[] = transitionPages(c)): void {
  c.endTextEdit();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_SLIDE_PARAMS));
  for (const n of aPages) applyTo(r, c.slide(n));
  c.doc.EndUndo();
  c.notify();
}

/** "Apply Transition to All Slides" (applyToAllButtonClicked): the current slide's transition and advance on every slide. */
export function applyTransitionToAll(c: Controller): void {
  const p = c.slide(c.curPage);
  const aAll = Array.from({ length: c.slideCount() }, (_, i) => i);
  c.endTextEdit();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_SLIDE_PARAMS));
  for (const n of aAll) {
    const q = c.slide(n);
    if (q === p) continue;
    q.setTransitionType(p.getTransitionType());
    q.setTransitionSubtype(p.getTransitionSubtype());
    q.setTransitionDirection(p.getTransitionDirection());
    q.setTransitionFadeColor(p.getTransitionFadeColor());
    q.setTransitionDuration(p.getTransitionDuration());
    q.SetPresChange(p.GetPresChange());
    q.SetTime(p.GetTime());
  }
  c.doc.EndUndo();
  c.notify();
}

/** The label of "None" in the transition list. */
export const noneLabel = (): string => t('presentation.transition.none');
