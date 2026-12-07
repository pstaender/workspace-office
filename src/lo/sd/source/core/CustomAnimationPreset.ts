// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/core/CustomAnimationPreset.cxx reduced
// @upstream sd/inc/CustomAnimationPreset.hxx reduced
// CustomAnimationPresets: the custom animation effects offered (sd/xml/effects.xml), each with its
// sub types (directions and the like), default duration and label, in the categories of
// Effects.xcu's Presets (Entrance, Emphasis, Exit, Motion Paths, Misc), with the labels of the
// effects and of their sub types (UserInterface/Effects and Properties).
// Reduced: the presets and labels are read from src/lo/sd/source/core/generated/effects.json
// (tools/upstream/gen-effects.ts) instead of the configuration, in English (the web shell
// translates the labels).
import data from './generated/effects.json';
import { NodeFromJson, type AnimationNode, type AnimationNodeJson } from '../../../animations/source/animcore/animcore.ts';
import { CustomAnimationEffect } from './CustomAnimationEffect.ts';

export class CustomAnimationPreset {
  maPresetId: string;
  maProperty: string;
  maLabel = '';
  maDefaultSubTyp: string;
  mfDuration: number;
  mbIsTextOnly: boolean;
  /** the sub types in the order of effects.xml */
  readonly maSubTypes = new Map<string, CustomAnimationEffect>();
  mnPresetClass: number;

  constructor(pEffect: CustomAnimationEffect) {
    this.maPresetId = pEffect.getPresetId();
    this.maProperty = pEffect.getProperty();
    this.add(pEffect);
    this.mfDuration = pEffect.getDuration();
    this.maDefaultSubTyp = pEffect.getPresetSubType();
    this.mbIsTextOnly = pEffect.getNode().getUserData('text-only') !== undefined;
    this.mnPresetClass = pEffect.getPresetClass();
  }

  add(pEffect: CustomAnimationEffect): void { this.maSubTypes.set(pEffect.getPresetSubType(), pEffect); }

  /** create: a copy of the node of a sub type (the default one for ''). */
  create(rstrSubType: string): AnimationNode | null {
    const pEffect = this.maSubTypes.get(rstrSubType || this.maDefaultSubTyp) ?? this.maSubTypes.get(this.maDefaultSubTyp);
    return pEffect ? pEffect.getNode().createClone() : null;
  }

  getPresetId(): string { return this.maPresetId; }
  getLabel(): string { return this.maLabel; }
  getDuration(): number { return this.mfDuration; }
  getPresetClass(): number { return this.mnPresetClass; }
  isTextOnly(): boolean { return this.mbIsTextOnly; }
  /** getSubTypes: the sub types when there is more than one. */
  getSubTypes(): string[] { return this.maSubTypes.size > 1 ? [...this.maSubTypes.keys()] : []; }
  /** getProperties: the properties the effect's options offer (Direction, Spokes, Color …). */
  getProperties(): string[] { return this.maProperty ? this.maProperty.split(';').filter(Boolean) : []; }
  hasProperty(rProperty: string): boolean { return this.getProperties().includes(rProperty); }
}

export interface PresetCategory { maName: string; maLabel: string; maEffects: CustomAnimationPreset[] }

export class CustomAnimationPresets {
  private static mpCustomAnimationPresets: CustomAnimationPresets | null = null;
  private readonly maEffectDescriptorMap = new Map<string, CustomAnimationPreset>();
  private readonly maEffectNameMap = new Map<string, string>(Object.entries(data.labels));
  private readonly maPropertyNameMap = new Map<string, string>(Object.entries(data.properties));
  readonly maEntrancePresets: PresetCategory[];
  readonly maEmphasisPresets: PresetCategory[];
  readonly maExitPresets: PresetCategory[];
  readonly maMotionPathsPresets: PresetCategory[];
  readonly maMiscPresets: PresetCategory[];

  private constructor() {
    // importEffects
    for (const j of data.presets as unknown as AnimationNodeJson[]) {
      const xNode = NodeFromJson(j);
      if (!xNode) continue;
      const pEffect = new CustomAnimationEffect(xNode);
      const aPresetId = pEffect.getPresetId();
      const pDescriptor = this.maEffectDescriptorMap.get(aPresetId);
      if (pDescriptor) pDescriptor.add(pEffect);
      else {
        const p = new CustomAnimationPreset(pEffect);
        p.maLabel = this.getUINameForPresetId(aPresetId);
        this.maEffectDescriptorMap.set(aPresetId, p);
      }
    }
    const cats = data.categories as unknown as Record<string, [string, string, string[]][]>;
    const importPresets = (sNode: string): PresetCategory[] => (cats[sNode] ?? []).map(([maName, maLabel, ids]) => ({
      maName, maLabel, maEffects: ids.map((id) => this.maEffectDescriptorMap.get(id)).filter((p): p is CustomAnimationPreset => !!p),
    }));
    this.maEntrancePresets = importPresets('Entrance');
    this.maEmphasisPresets = importPresets('Emphasis');
    this.maExitPresets = importPresets('Exit');
    this.maMotionPathsPresets = importPresets('MotionPaths');
    this.maMiscPresets = importPresets('Misc');
  }

  static getCustomAnimationPresets(): CustomAnimationPresets {
    return (CustomAnimationPresets.mpCustomAnimationPresets ??= new CustomAnimationPresets());
  }

  getEffectDescriptor(rPresetId: string): CustomAnimationPreset | null { return this.maEffectDescriptorMap.get(rPresetId) ?? null; }
  getUINameForPresetId(rPresetId: string): string { return this.maEffectNameMap.get(rPresetId) ?? ''; }
  getUINameForProperty(rPresetId: string): string { return this.maPropertyNameMap.get(rPresetId) ?? ''; }
  getEntrancePresets(): PresetCategory[] { return this.maEntrancePresets; }
  getEmphasisPresets(): PresetCategory[] { return this.maEmphasisPresets; }
  getExitPresets(): PresetCategory[] { return this.maExitPresets; }
  getMotionPathsPresets(): PresetCategory[] { return this.maMotionPathsPresets; }
  getMiscPresets(): PresetCategory[] { return this.maMiscPresets; }
}
