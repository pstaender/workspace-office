// SPDX-License-Identifier: MPL-2.0
// @upstream unotools/source/misc/fontcvt.cxx reduced
// ConvertChar::RecodeChar for bullets of symbol fonts (Symbol, Wingdings): Word and ODF store them
// as private use characters U+F020..U+F0FF. Upstream recodes them to OpenSymbol's code points,
// which only that font shows; here the common bullets become ordinary Unicode characters instead,
// and other symbol characters are kept as they are.
// StarSymbolToMSMultiFont::ConvertChar the other way, for the bullets the presentation styles use:
// reduced to those characters (from aAdobeSymbolTab, aWingDingsTab and the extra tables), not the
// whole of OpenSymbol.

const BULLET_GLYPHS: Record<string, string> = {
  '': '•', '': '▪', '': '➢', '': '❖', '': '✓', '': '■',
  '': '□', '': '❑', '': '○', '': '➔', '': '–', '': '●',
};

/** The Unicode character for a bullet given in a symbol font, or the text unchanged. */
export function RecodeBullet(c: string): string {
  return BULLET_GLYPHS[c] ?? (c === 'o' ? '◦' : c);
}

/** The bullets' places in the Microsoft symbol fonts. */
const MS_SYMBOL: Record<string, readonly [string, number]> = {
  '●': ['Wingdings', 0x6c], '•': ['Symbol', 0xb7], '–': ['Symbol', 0x2d], '▪': ['Wingdings', 0xa7],
  '➢': ['Wingdings', 0xd8], '❖': ['Wingdings', 0x76], '✓': ['Wingdings', 0xfc], '✔': ['Wingdings', 0xfc],
  '■': ['Wingdings', 0x6e], '□': ['Wingdings', 0x6f], '❑': ['Wingdings', 0x71], '➔': ['Wingdings', 0xe8],
};

/**
 * StarSymbolToMSMultiFont::ConvertChar: the Microsoft symbol font that has a character, and the
 * character's index in it; null when none has it.
 */
export function StarSymbolToMSMultiFont_ConvertChar(cChar: string): { sFont: string; cIndex: number } | null {
  const e = MS_SYMBOL[cChar];
  return e ? { sFont: e[0], cIndex: e[1] } : null;
}
