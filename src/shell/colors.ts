import { suiteKey } from './settings.ts';

/**
 * The colour window's state for font colour and character highlighting: the colours chosen last
 * (svx PaletteManager's recent colours, shared by both and by the suite's apps, kept in this
 * browser). The colours the document already uses are the app's to find.
 */
export type ColorKind = 'font' | 'highlight';

/** svx xdef.hxx: COL_DEFAULT_FONT (Dark Red 2) and COL_DEFAULT_HIGHLIGHT (Yellow). */
export const DEFAULT_COLOR: Record<ColorKind, string> = { font: '#c9211e', highlight: '#ffff00' };

/**
 * The colour window's default palette: the 300, 500 and 800 shades of Tailwind CSS 4's colours
 * (https://tailwindcss.com/docs/colors), in its order, converted from OKLCH to sRGB.
 */
export const PALETTE_SHADES = [300, 500, 800] as const;
export const DEFAULT_PALETTE: readonly (readonly [name: string, light: string, normal: string, dark: string])[] = [
  ['red', '#ffa2a2', '#fb2c36', '#9f0712'],
  ['orange', '#ffb86a', '#ff6900', '#9f2d00'],
  ['amber', '#ffd230', '#fe9a00', '#973c00'],
  ['yellow', '#ffdf20', '#f0b100', '#894b00'],
  ['lime', '#bbf451', '#7ccf00', '#3c6300'],
  ['green', '#7bf1a8', '#00c950', '#016630'],
  ['emerald', '#5ee9b5', '#00bc7d', '#006045'],
  ['teal', '#46ecd5', '#00bba7', '#005f5a'],
  ['cyan', '#53eafd', '#00b8db', '#005f78'],
  ['sky', '#74d4ff', '#00a6f4', '#00598a'],
  ['blue', '#8ec5ff', '#2b7fff', '#193cb8'],
  ['indigo', '#a3b3ff', '#615fff', '#372aac'],
  ['violet', '#c4b4ff', '#8e51ff', '#5d0ec0'],
  ['purple', '#dab2ff', '#ad46ff', '#6e11b0'],
  ['fuchsia', '#f4a8ff', '#e12afb', '#8a0194'],
  ['pink', '#fda5d5', '#f6339a', '#a3004c'],
  ['rose', '#ffa1ad', '#ff2056', '#a50036'],
  ['slate', '#cad5e2', '#62748e', '#1d293d'],
  ['gray', '#d1d5dc', '#6a7282', '#1e2939'],
  ['zinc', '#d4d4d8', '#71717b', '#27272a'],
  ['neutral', '#d4d4d4', '#737373', '#262626'],
  ['stone', '#d6d3d1', '#79716b', '#292524'],
  ['taupe', '#d8d2d0', '#7c6d67', '#2b2422'],
  ['mauve', '#d7d0d7', '#79697b', '#2a212c'],
  ['mist', '#d0d6d8', '#67787c', '#22292b'],
  ['olive', '#d8d8d0', '#7c7c67', '#2b2b22'],
];

const LS_RECENT = suiteKey('recent-colors');
const LS_LAST = (kind: ColorKind) => suiteKey(`last-color-${kind}`);
const MAX_RECENT = 10;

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
