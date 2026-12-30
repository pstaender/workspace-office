// The formula bar's text with its formatting (the input line's rich text mode): the edited or
// shown text split where its character attributes change, over the cell's own font, and the CSS of
// each part. The size is the bar's; escapement and the cell's number format are left out. No DOM,
// so that it runs in Node's tests.
import type { EditCharAttribs } from '@lo/editeng/source/editeng/editobj.ts';
import { cssFont } from '@lo/vcl/source/outdev/text.ts';
import { AttribsAt, type TextRun } from './richtext.ts';

/** The input line's font size and line height in CSS pixels. */
export const INPUT_LINE_SIZE = 13, INPUT_LINE_HEIGHT = 18;

/** A part of the text with one formatting: `css` is its style attribute. */
export interface TextPart { text: string; css: string }

/** The formula bar's background (--bg) in light and dark mode, as relative luminance. */
const LIGHT_BAR = 0.95, DARK_BAR = 0.015;
/** Below this contrast ratio, text cannot be told from its background. */
const MIN_CONTRAST = 1.6;

function luminance(rColor: string): number | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(rColor);
  if (!m) return null;
  const [r, g, b] = m.slice(1).map((h) => { const v = parseInt(h, 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * The colour of a text as CSS, readable on the formula bar in light and dark mode: where the text's
 * own colour would vanish there (white text of a dark cell), the bar shows the cell's background
 * behind it, or without one that helps, the text in the bar's colour.
 */
export function ColorCss(rColor: string | null | undefined, rBackground: string | null | undefined): string {
  const nText = rColor ? luminance(rColor) : null;
  if (!rColor || nText === null) return '';
  const nBack = rBackground ? luminance(rBackground) : null;
  const on = (nBar: number): [string, string] => {
    if (contrast(nText, nBar) >= MIN_CONTRAST) return [rColor, 'transparent'];
    if (nBack !== null && contrast(nText, nBack) >= MIN_CONTRAST) return [rColor, rBackground!];
    return ['var(--fg)', 'transparent'];
  };
  const [l, lb] = on(LIGHT_BAR), [d, db] = on(DARK_BAR);
  const pair = (a: string, b: string) => (a === b ? a : `light-dark(${a}, ${b})`);
  return `color:${pair(l, d)};${lb === 'transparent' && db === 'transparent' ? '' : `background-color:${pair(lb, db)};`}`;
}

/** The style of a text with these attributes: on the bar, or with nPPT (pixels per twip) in the cell, at its size and in its own colour. */
function PartCss(a: EditCharAttribs, rBackground: string | null | undefined, nPPT?: number): string {
  const nEsc = nPPT ? Math.sign(a.ESCAPEMENT ?? 0) : 0;
  const size = nPPT ? (a.ATTR_FONT_HEIGHT ?? 200) * nPPT * (nEsc ? 0.58 : 1) : INPUT_LINE_SIZE;
  const font = cssFont({ family: a.ATTR_FONT ?? 'Liberation Sans', size, bold: !!a.ATTR_FONT_WEIGHT, italic: !!a.ATTR_FONT_POSTURE });
  const bUnder = a.URL !== undefined || (a.ATTR_FONT_UNDERLINE && a.ATTR_FONT_UNDERLINE !== 'none');
  const deco = [bUnder && 'underline', a.ATTR_FONT_OVERLINE && a.ATTR_FONT_OVERLINE !== 'none' && 'overline', a.ATTR_FONT_CROSSEDOUT && 'line-through'].filter(Boolean).join(' ');
  const line = a.URL === undefined && bUnder ? a.ATTR_FONT_UNDERLINE! : 'single';
  const style = { single: '', none: '', double: ' double', dotted: ' dotted', dash: ' dashed', wave: ' wavy' }[line];
  const place = nPPT ? `line-height:1.25;${nEsc ? `vertical-align:${nEsc > 0 ? 'super' : 'sub'};` : ''}` : `line-height:${INPUT_LINE_HEIGHT}px;`;
  const color = a.URL !== undefined ? 'color:LinkText;' : nPPT ? (a.ATTR_FONT_COLOR ? `color:${a.ATTR_FONT_COLOR};` : '') : ColorCss(a.ATTR_FONT_COLOR, rBackground);
  return `font:${font};${place}${deco ? `text-decoration:${deco}${style};` : ''}${color}`;
}

/** The text's parts: `aCell` are the cell's attributes, which the runs override; with nPPT as the cell shows them. */
export function TextParts(rText: string, aRuns: readonly TextRun[], aCell: EditCharAttribs, rBackground?: string | null, nPPT?: number): TextPart[] {
  const cuts = new Set([0, rText.length]);
  for (const r of aRuns) for (const n of [r.nStart, r.nEnd]) if (n > 0 && n < rText.length) cuts.add(n);
  const at = [...cuts].sort((x, y) => x - y);
  const out: TextPart[] = [];
  for (let i = 0; i + 1 < at.length; i++) {
    const nStart = at[i]!, nEnd = at[i + 1]!;
    const css = PartCss({ ...aCell, ...AttribsAt(aRuns.filter((r) => r.nStart <= nStart && r.nEnd >= nEnd), nStart) }, rBackground, nPPT);
    const last = out[out.length - 1];
    if (last?.css === css) last.text += rText.slice(nStart, nEnd);
    else out.push({ text: rText.slice(nStart, nEnd), css });
  }
  return out;
}

/** The input's selection a text field was last given. */
export interface SyncedSelection { edit: object; nStart: number; nEnd: number }

/**
 * Gives a text field the input's text and selection. The selection only when the input's changed: the
 * field's own is newer when the user has just moved the caret (Home), which the browser reports later.
 */
export function SyncField(el: HTMLTextAreaElement, rText: string, aSel: SyncedSelection, pLast: SyncedSelection | null): SyncedSelection | null {
  const bText = el.value !== rText;
  if (bText) el.value = rText;
  if (el.ownerDocument.activeElement !== el) return null;
  const bNew = bText || pLast?.edit !== aSel.edit || pLast.nStart !== aSel.nStart || pLast.nEnd !== aSel.nEnd;
  if (bNew && (el.selectionStart !== aSel.nStart || el.selectionEnd !== aSel.nEnd)) el.setSelectionRange(aSel.nStart, aSel.nEnd);
  return aSel;
}
