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
 * The colour window's default palette: the 500 shades of Tailwind CSS 4's colours
 * (https://tailwindcss.com/docs/colors), in its order, converted from OKLCH to sRGB.
 */
export const DEFAULT_PALETTE: readonly (readonly [name: string, color: string])[] = [
  ['red', '#fb2c36'], ['orange', '#ff6900'], ['amber', '#fe9a00'], ['yellow', '#f0b100'], ['lime', '#7ccf00'], ['green', '#00c950'],
  ['emerald', '#00bc7d'], ['teal', '#00bba7'], ['cyan', '#00b8db'], ['sky', '#00a6f4'], ['blue', '#2b7fff'], ['indigo', '#615fff'],
  ['violet', '#8e51ff'], ['purple', '#ad46ff'], ['fuchsia', '#e12afb'], ['pink', '#f6339a'], ['rose', '#ff2056'],
  ['slate', '#62748e'], ['gray', '#6a7282'], ['zinc', '#71717b'], ['neutral', '#737373'], ['stone', '#79716b'],
  ['taupe', '#7c6d67'], ['mauve', '#79697b'], ['mist', '#67787c'], ['olive', '#7c7c67'],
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
