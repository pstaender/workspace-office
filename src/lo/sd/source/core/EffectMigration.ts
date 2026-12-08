// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/core/EffectMigration.cxx partial
// EffectMigration's slide transition part: the OpenOffice.org 1.x transitions (FadeEffect) of the
// transition presets (deprecated_FadeEffect_conversion_table), GetFadeEffect (a page's transition
// as one of them, through the preset it matches) and SetFadeEffect. The FadeEffect values are the
// names of css::presentation::FadeEffect.
import { TransitionPreset } from './TransitionPreset.ts';
import type { SdPage } from './sdpage.ts';

export type FadeEffect = string;
export const FadeEffect_NONE = 'NONE';

/** deprecated_FadeEffect_conversion_table: a FadeEffect and its preset. */
const deprecated_FadeEffect_conversion_table: [FadeEffect, string][] = [
  // OOo 1.x transitions
  ['FADE_FROM_LEFT', 'wipe-right'],
  ['FADE_FROM_TOP', 'wipe-down'],
  ['FADE_FROM_RIGHT', 'wipe-left'],
  ['FADE_FROM_BOTTOM', 'wipe-up'],

  ['CLOCKWISE', 'wheel-clockwise-1-spoke'],

  ['UNCOVER_TO_LEFT', 'uncover-left'],
  ['UNCOVER_TO_UPPERLEFT', 'uncover-left-up'],
  ['UNCOVER_TO_TOP', 'uncover-up'],
  ['UNCOVER_TO_UPPERRIGHT', 'uncover-right-up'],
  ['UNCOVER_TO_RIGHT', 'uncover-right'],
  ['UNCOVER_TO_LOWERRIGHT', 'uncover-right-down'],
  ['UNCOVER_TO_BOTTOM', 'uncover-down'],
  ['UNCOVER_TO_LOWERLEFT', 'uncover-left-down'],

  ['VERTICAL_LINES', 'random-bars-vertical'],
  ['HORIZONTAL_LINES', 'random-bars-horizontal'],

  ['VERTICAL_CHECKERBOARD', 'checkerboard-down'],
  ['HORIZONTAL_CHECKERBOARD', 'checkerboard-across'],

  ['FADE_TO_CENTER', 'box-in'],
  ['FADE_FROM_CENTER', 'box-out'],

  ['VERTICAL_STRIPES', 'venetian-blinds-vertical'],
  ['HORIZONTAL_STRIPES', 'venetian-blinds-horizontal'],

  ['MOVE_FROM_LEFT', 'cover-right'],
  ['MOVE_FROM_TOP', 'cover-down'],
  ['MOVE_FROM_RIGHT', 'cover-left'],
  ['MOVE_FROM_BOTTOM', 'cover-up'],
  ['MOVE_FROM_UPPERLEFT', 'cover-right-down'],
  ['MOVE_FROM_UPPERRIGHT', 'cover-left-down'],
  ['MOVE_FROM_LOWERRIGHT', 'cover-left-up'],
  ['MOVE_FROM_LOWERLEFT', 'cover-right-up'],

  ['DISSOLVE', 'dissolve'],

  ['RANDOM', 'random-transition'],

  ['ROLL_FROM_LEFT', 'push-right'],
  ['ROLL_FROM_TOP', 'push-down'],
  ['ROLL_FROM_RIGHT', 'push-left'],
  ['ROLL_FROM_BOTTOM', 'push-up'],

  ['CLOSE_VERTICAL', 'split-horizontal-in'],
  ['CLOSE_HORIZONTAL', 'split-vertical-in'],
  ['OPEN_VERTICAL', 'split-horizontal-out'],
  ['OPEN_HORIZONTAL', 'split-vertical-out'],

  ['FADE_FROM_UPPERLEFT', 'diagonal-squares-right-down'],
  ['FADE_FROM_UPPERRIGHT', 'diagonal-squares-left-down'],
  ['FADE_FROM_LOWERLEFT', 'diagonal-squares-right-up'],
  ['FADE_FROM_LOWERRIGHT', 'diagonal-squares-left-up'],

  // OOo 1.x transitions not in OOo 2.x
  ['CLOCKWISE', 'clock-wipe-twelve'],
  ['COUNTERCLOCKWISE', 'reverse-clock-wipe-twelve'],
  ['SPIRALIN_LEFT', 'spiral-wipe-top-left-clockwise'],
  ['SPIRALIN_RIGHT', 'spiral-wipe-top-right-counter-clockwise'],
  ['SPIRALOUT_LEFT', 'spiral-wipe-out-to-bottom-right-clockwise'],
  ['SPIRALOUT_RIGHT', 'spiral-wipe-out-to-bottom-left-counter-clockwise'],
  ['WAVYLINE_FROM_LEFT', 'snake-wipe-top-left-vertical'],
  ['WAVYLINE_FROM_TOP', 'snake-wipe-top-left-horizontal'],
  ['WAVYLINE_FROM_RIGHT', 'snake-wipe-bottom-right-vertical'],
  ['WAVYLINE_FROM_BOTTOM', 'snake-wipe-bottom-right-horizontal'],
  ['STRETCH_FROM_LEFT', 'wipe-right'], // todo
  ['STRETCH_FROM_TOP', 'wipe-down'], // todo
  ['STRETCH_FROM_RIGHT', 'wipe-left'], // todo
  ['STRETCH_FROM_BOTTOM', 'wipe-up'], // todo

  // OOo 1.x not available transitions
  ['CLOCKWISE', 'wheel-clockwise-2-spokes'],
  ['CLOCKWISE', 'wheel-clockwise-3-spokes'],
  ['CLOCKWISE', 'wheel-clockwise-4-spokes'],
  ['CLOCKWISE', 'wheel-clockwise-8-spokes'],

  ['FADE_FROM_CENTER', 'shape-circle'],
  ['FADE_FROM_CENTER', 'shape-diamond'],
  ['FADE_FROM_CENTER', 'shape-plus'],

  ['CLOCKWISE', 'wedge'],

  ['DISSOLVE', 'fade-through-black'],

  ['CLOCKWISE', 'zoom-rotate-in'],

  ['HORIZONTAL_LINES', 'comb-horizontal'],
  ['VERTICAL_LINES', 'comb-vertical'],

  ['DISSOLVE', 'fade-smoothly'],
];

export const EffectMigration = {
  /** SetFadeEffect: the page's transition from the preset of a FadeEffect (none for FadeEffect_NONE). */
  SetFadeEffect(pPage: SdPage, eNewEffect: FadeEffect): void {
    const pEntry = deprecated_FadeEffect_conversion_table.find(([e]) => e === eNewEffect);
    const pPreset = pEntry && TransitionPreset.getTransitionPresetList().find((p) => p.getPresetId() === pEntry[1]);
    if (pEntry) {
      if (pPreset) {
        pPage.setTransitionType(pPreset.getTransition());
        pPage.setTransitionSubtype(pPreset.getSubtype());
        pPage.setTransitionDirection(pPreset.getDirection());
        pPage.setTransitionFadeColor(pPreset.getFadeColor());
      }
    } else {
      pPage.setTransitionType('');
      pPage.setTransitionSubtype('');
      pPage.setTransitionDirection(false);
      pPage.setTransitionFadeColor(0);
    }
  },

  /** GetFadeEffect: the FadeEffect of the preset the page's transition is (FadeEffect_NONE for none). */
  GetFadeEffect(pPage: SdPage): FadeEffect {
    const pPreset = TransitionPreset.getTransitionPresetList().find((p) => p.getTransition() === pPage.getTransitionType()
      && p.getSubtype() === pPage.getTransitionSubtype() && p.getDirection() === pPage.getTransitionDirection()
      && p.getFadeColor() === pPage.getTransitionFadeColor());
    if (!pPreset) return FadeEffect_NONE;
    return deprecated_FadeEffect_conversion_table.find(([, id]) => id === pPreset.getPresetId())?.[0] ?? FadeEffect_NONE;
  },
};
