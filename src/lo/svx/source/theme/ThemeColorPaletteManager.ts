// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/theme/ThemeColorPaletteManager.cxx partial
// @upstream include/svx/theme/ThemeColorPaletteManager.hxx partial
// generate(). The colours' names (RID_SVXSTR_THEME_COLOR1 …) are the user interface's, made from
// meThemeColorType and getPercentage(). Left out: generateJSON (LibreOfficeKit).
import { rgb2hsl, type BColor } from '../../../basegfx/source/color/bcolortools.ts';
import { ThemeColorType, convertToThemeColorType, type ColorSet } from '../../../docmodel/source/theme/ColorSet.ts';
import { ApplyLumModOff } from '../../../tools/source/generic/color.ts';

const g_aLumMods = [
  [10000, 5000, 6500, 7500, 8500, 9500],
  [10000, 1000, 2500, 5000, 7500, 9000],
  [10000, 2000, 4000, 6000, 7500, 5000],
  [10000, 9000, 7500, 5000, 2500, 1000],
  [10000, 9500, 8500, 7500, 6500, 5000],
] as const;

const g_aLumOffs = [
  [0, 5000, 3500, 2500, 1500, 500],
  [0, 9000, 7500, 5000, 2500, 1000],
  [0, 8000, 6000, 4000, 0, 0],
  [0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0],
] as const;

export class ThemePaletteEffect {
  maColor = '#000000';
  mnLumOff = 0;
  mnLumMod = 10000;

  /** Percent lighter (> 0) or darker (< 0). */
  getPercentage(): number {
    if (this.mnLumOff > 0) return Math.trunc(this.mnLumOff / 100);
    else return Math.trunc((-10000 + this.mnLumMod) / 100);
  }
}

export interface ThemePaletteColorData {
  maBaseColor: string;
  meThemeColorType: ThemeColorType;
  maEffects: ThemePaletteEffect[];
}

export interface ThemePaletteCollection { maColors: ThemePaletteColorData[] }

export class ThemeColorPaletteManager {
  private m_pColorSet: ColorSet;
  constructor(pColorSet: ColorSet) { this.m_pColorSet = pColorSet; }

  generate(): ThemePaletteCollection {
    const aThemePaletteCollection: ThemePaletteCollection = { maColors: [] };

    for (let nColor = 0; nColor < 12; ++nColor) {
      const eThemeType = convertToThemeColorType(nColor);
      if (eThemeType === ThemeColorType.Unknown) continue;

      const aThemeColor = this.m_pColorSet.getColor(eThemeType);
      const aThemeColorData: ThemePaletteColorData = { maBaseColor: aThemeColor, meThemeColorType: eThemeType, maEffects: [] };
      aThemePaletteCollection.maColors[nColor] = aThemeColorData;

      const aHSLColor = rgb2hsl([1, 3, 5].map((i) => parseInt(aThemeColor.slice(i, i + 2), 16) / 255) as BColor);
      const aLuminanceValue = aHSLColor[2] * 255.0;

      for (const nEffect of [0, 1, 2, 3, 4, 5]) {
        const rEffect = aThemeColorData.maEffects[nEffect] = new ThemePaletteEffect();
        let nIndex = 0;

        if (aLuminanceValue < 0.5) nIndex = 0; // Black
        else if (aLuminanceValue > 254.5) nIndex = 4; // White
        else if (aLuminanceValue < 50.5) nIndex = 1; // Low
        else if (aLuminanceValue > 203.5) nIndex = 3; // High
        else nIndex = 2; // Middle

        rEffect.mnLumOff = g_aLumOffs[nIndex]![nEffect]!;
        rEffect.mnLumMod = g_aLumMods[nIndex]![nEffect]!;

        rEffect.maColor = ApplyLumModOff(aThemeColor, rEffect.mnLumMod, rEffect.mnLumOff);
      }
    }
    return aThemePaletteCollection;
  }
}
