// SPDX-License-Identifier: MPL-2.0
// @upstream docmodel/source/theme/ColorSet.cxx partial
// @upstream include/docmodel/theme/ThemeColorType.hxx partial
// Colors are '#rrggbb' strings, as the rest of the port paints with. Left out: resolveColor (the
// port's attributes hold no ComplexColor, colours are resolved when they are read) and dumpAsXml.

/** Offsets into the color list of a theme. */
export const ThemeColorType = {
  Unknown: -1,
  Dark1: 0,
  Light1: 1,
  Dark2: 2,
  Light2: 3,
  Accent1: 4,
  Accent2: 5,
  Accent3: 6,
  Accent4: 7,
  Accent5: 8,
  Accent6: 9,
  Hyperlink: 10,
  FollowedHyperlink: 11,
} as const;
export type ThemeColorType = (typeof ThemeColorType)[keyof typeof ThemeColorType];

export function convertToThemeColorType(nIndex: number): ThemeColorType {
  if (nIndex < 0 || nIndex > 11) return ThemeColorType.Unknown;
  return nIndex as ThemeColorType;
}

export class ColorSet {
  private maName: string;
  private maColors: string[] = new Array<string>(12).fill('#000000');

  constructor(rName: string) { this.maName = rName; }

  add(eType: ThemeColorType, aColorData: string): void {
    if (eType === ThemeColorType.Unknown) return;
    this.maColors[eType] = aColorData;
  }

  getName(): string { return this.maName; }

  getColor(eType: ThemeColorType): string {
    return this.maColors[eType]!;
  }
}
