import { ColorSet, convertToThemeColorType } from '@lo/docmodel/source/theme/ColorSet.ts';
import { LIBREOFFICE_COLOR_SET } from '@lo/oox/source/export/ThemeExport.ts';
import { ThemeColorPaletteManager, type ThemePaletteCollection } from '@lo/svx/source/theme/ThemeColorPaletteManager.ts';
import { suiteKey } from './settings.ts';

/**
 * The colour window's state for font colour and character highlighting: the colours chosen last
 * (svx PaletteManager's recent colours, shared by both and by the suite's apps, kept in this
 * browser). The colours the document already uses are the app's to find.
 */
export type ColorKind = 'font' | 'highlight';

/** svx xdef.hxx: COL_DEFAULT_FONT (Dark Red 2) and COL_DEFAULT_HIGHLIGHT (Yellow). */
export const DEFAULT_COLOR: Record<ColorKind, string> = { font: '#c9211e', highlight: '#ffff00' };

/** The palettes of the colour window have this many colours in a row. */
export const PALETTE_COLUMNS = 12;

/**
 * The default colours, from red to purple and fuchsia: red, orange, lime and green are base hues of LibreOffice's
 * standard palette (extras/source/palettes/standard.soc); light red, yellow, teal, cyan, blue, dark blue, purple and fuchsia are
 * Tailwind CSS 4's rose-200, yellow-300, teal-500, cyan-300, blue-500, blue-700, purple-600 and fuchsia-500. The names are the shell's texts `color.name.<name>`.
 */
export const DEFAULT_COLORS: readonly (readonly [name: string, color: string])[] = [
  ['light-red', '#ffccd3'], ['red', '#ff0000'], ['orange', '#ff8000'], ['yellow', '#ffdf20'], ['lime', '#81d41a'], ['green', '#00a933'],
  ['teal', '#00bba7'], ['cyan', '#53eafd'], ['blue', '#2b7fff'], ['dark-blue', '#1447e6'], ['purple', '#9810fa'], ['fuchsia', '#e12afb'],
];

/** The greys: white, Tailwind CSS 4's neutral-100 to neutral-950, and black. */
export const GRAY_PALETTE: readonly (readonly [name: string, color: string])[] = [
  ['white', '#ffffff'], ['neutral-100', '#f5f5f5'], ['neutral-200', '#e5e5e5'], ['neutral-300', '#d4d4d4'], ['neutral-400', '#a1a1a1'], ['neutral-500', '#737373'],
  ['neutral-600', '#525252'], ['neutral-700', '#404040'], ['neutral-800', '#262626'], ['neutral-900', '#171717'], ['neutral-950', '#0a0a0a'], ['black', '#000000'],
];

/** The theme colours' palette: the document's theme's, or LibreOffice's for a document without one. */
export function themePalette(pColorSet: ColorSet | null): ThemePaletteCollection {
  if (!pColorSet) {
    pColorSet = new ColorSet('LibreOffice');
    for (const [n, c] of LIBREOFFICE_COLOR_SET.entries()) pColorSet.add(convertToThemeColorType(n), c);
  }
  return new ThemeColorPaletteManager(pColorSet).generate();
}

/**
 * The design colours: the 100, 300, 500 and 800 shades of Tailwind CSS 4's colours
 * (https://tailwindcss.com/docs/colors), in its order, converted from OKLCH to sRGB. Two blocks of
 * PALETTE_COLUMNS colours each: without olive and mist, which would start a third.
 */
export const DESIGN_SHADES = [100, 300, 500, 800] as const;
export const DESIGN_PALETTE: readonly (readonly [name: string, lightest: string, light: string, normal: string, dark: string])[] = [
  ['red', '#ffe2e2', '#ffa2a2', '#fb2c36', '#9f0712'],
  ['orange', '#ffedd4', '#ffb86a', '#ff6900', '#9f2d00'],
  ['amber', '#fef3c6', '#ffd230', '#fe9a00', '#973c00'],
  ['yellow', '#fef9c2', '#ffdf20', '#f0b100', '#894b00'],
  ['lime', '#ecfcca', '#bbf451', '#7ccf00', '#3c6300'],
  ['green', '#dcfce7', '#7bf1a8', '#00c950', '#016630'],
  ['emerald', '#d0fae5', '#5ee9b5', '#00bc7d', '#006045'],
  ['teal', '#cbfbf1', '#46ecd5', '#00bba7', '#005f5a'],
  ['cyan', '#cefafe', '#53eafd', '#00b8db', '#005f78'],
  ['sky', '#dff2fe', '#74d4ff', '#00a6f4', '#00598a'],
  ['blue', '#dbeafe', '#8ec5ff', '#2b7fff', '#193cb8'],
  ['indigo', '#e0e7ff', '#a3b3ff', '#615fff', '#372aac'],
  ['violet', '#ede9fe', '#c4b4ff', '#8e51ff', '#5d0ec0'],
  ['purple', '#f3e8ff', '#dab2ff', '#ad46ff', '#6e11b0'],
  ['fuchsia', '#fae8ff', '#f4a8ff', '#e12afb', '#8a0194'],
  ['pink', '#fce7f3', '#fda5d5', '#f6339a', '#a3004c'],
  ['rose', '#ffe4e6', '#ffa1ad', '#ff2056', '#a50036'],
  ['slate', '#f1f5f9', '#cad5e2', '#62748e', '#1d293d'],
  ['gray', '#f3f4f6', '#d1d5dc', '#6a7282', '#1e2939'],
  ['zinc', '#f4f4f5', '#d4d4d8', '#71717b', '#27272a'],
  ['neutral', '#f5f5f5', '#d4d4d4', '#737373', '#262626'],
  ['stone', '#f5f5f4', '#d6d3d1', '#79716b', '#292524'],
  ['taupe', '#f3f1f1', '#d8d2d0', '#7c6d67', '#2b2422'],
  ['mauve', '#f3f1f3', '#d7d0d7', '#79697b', '#2a212c'],
];

/** The palettes the colour window's list offers, one shown at a time. */
export const LISTED_PALETTES = ['theme', 'design'] as const;
export type ListedPalette = (typeof LISTED_PALETTES)[number];

const LS_PALETTE = suiteKey('color-palette');
/** The palette chosen last in the colour window's list, in any app. */
export function listedPalette(): ListedPalette {
  try { return LISTED_PALETTES.find((p) => p === localStorage.getItem(LS_PALETTE)) ?? 'theme'; } catch { return 'theme'; }
}
export function rememberListedPalette(p: ListedPalette): void {
  try { localStorage.setItem(LS_PALETTE, p); } catch { /* storage may be unavailable */ }
}

const LS_RECENT = suiteKey('recent-colors');
const LS_LAST = (kind: ColorKind) => suiteKey(`last-color-${kind}`);
const MAX_RECENT = PALETTE_COLUMNS;

export const norm = (c: string) => c.toLowerCase();

export function recentColors(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS_RECENT) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)) : [];
  } catch { return []; }
}

/** The colour a toolbar button applies without choosing: the last one chosen for its kind. */
export function lastColor(kind: ColorKind): string {
  try { return localStorage.getItem(LS_LAST(kind)) ?? DEFAULT_COLOR[kind]; } catch { return DEFAULT_COLOR[kind]; }
}

/** Remembers a chosen colour: first among the recent ones, and the kind's last colour. */
export function rememberColor(kind: ColorKind, color: string): void {
  const c = norm(color);
  try {
    localStorage.setItem(LS_RECENT, JSON.stringify([c, ...recentColors().filter((x) => norm(x) !== c)].slice(0, MAX_RECENT)));
    localStorage.setItem(LS_LAST(kind), c);
  } catch { /* storage may be unavailable */ }
}

export const toColorInt = (hex: string) => parseInt(hex.slice(1), 16);
export const fromColorInt = (v: number) => `#${v.toString(16).padStart(6, '0')}`;
