// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/core/TransitionPreset.cxx reduced
// @upstream sd/inc/TransitionPreset.hxx reduced
// TransitionPreset: the slide transitions offered (sd/xml/transitions.xml), each a transition
// type, sub type, direction and fade colour, with the set it belongs to (Effects.xcu's
// TransitionSets: "Wipe", "Cover" …, each in a group) and its variant there ("Left to Right" …),
// in the order of transitions.xml.
// Reduced: the presets and labels are read from src/lo/sd/source/core/generated/transitions.json
// (tools/upstream/gen-effects.ts) instead of the configuration, in English (the web shell
// translates the labels); the OpenGL transitions (transitions-ogl.xml) are not offered.
import data from './generated/transitions.json';

export class TransitionPreset {
  private readonly mnTransition: string;
  private readonly mnSubtype: string;
  private readonly mbDirection: boolean;
  private readonly mnFadeColor: number;
  private readonly maPresetId: string;
  maSetId = '';
  maSetLabel = '';
  maVariantLabel = '';
  /** the variant's id (Effects.xcu's TransitionVariants), to translate its label */
  maVariantId = '';

  private constructor(sPresetId: string, nTransition: string, nSubtype: string, bDirection: boolean, nFadeColor: number) {
    this.maPresetId = sPresetId;
    this.mnTransition = nTransition;
    this.mnSubtype = nSubtype;
    this.mbDirection = bDirection;
    this.mnFadeColor = nFadeColor;
  }

  getTransition(): string { return this.mnTransition; }
  getSubtype(): string { return this.mnSubtype; }
  getDirection(): boolean { return this.mbDirection; }
  getFadeColor(): number { return this.mnFadeColor; }
  getPresetId(): string { return this.maPresetId; }
  getSetId(): string { return this.maSetId; }
  getSetLabel(): string { return this.maSetLabel; }
  getVariantLabel(): string { return this.maVariantLabel; }

  private static maPresetList: TransitionPreset[] | null = null;

  /** importTransitionsFile: the presets with a set (and its group) in Effects.xcu, their labels from there. */
  private static importTransitionPresetList(rList: TransitionPreset[]): void {
    const sets = new Map(data.sets.map(([sId, sLabel, sGroup]) => [sId, { sLabel, sGroup }]));
    const groups = data.groups as Record<string, string>;
    const variants = data.variants as Record<string, string>;
    for (const p of data.presets as [string, string, string, boolean, number, string, string][]) {
      const [sPresetId, nType, nSubtype, bDirection, nFadeColor, sSet, sVariant] = p;
      const pSet = sets.get(sSet);
      if (!pSet || groups[pSet.sGroup] === undefined) continue;
      const pPreset = new TransitionPreset(sPresetId, nType, nSubtype, bDirection, nFadeColor);
      pPreset.maSetId = sSet;
      pPreset.maSetLabel = pSet.sLabel;
      if (sVariant) {
        pPreset.maVariantId = sVariant;
        pPreset.maVariantLabel = variants[sVariant] ?? '';
      }
      rList.push(pPreset);
    }
  }

  /** getTransitionPresetList */
  static getTransitionPresetList(): readonly TransitionPreset[] {
    if (!TransitionPreset.maPresetList) {
      TransitionPreset.maPresetList = [];
      TransitionPreset.importTransitionPresetList(TransitionPreset.maPresetList);
    }
    return TransitionPreset.maPresetList;
  }
}
