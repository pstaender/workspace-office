import { describe, expect, it } from 'vitest';
import { ColorCss, TextParts } from '../../src/calc/inputline.ts';

describe("the input line's formatted text", () => {
  it('splits the text at its attribute runs, over the cell font', () => {
    const parts = TextParts('one two', [{ nStart: 4, nEnd: 7, aAttribs: { ATTR_FONT_WEIGHT: true, ATTR_FONT_HEIGHT: 800, ATTR_FONT_COLOR: '#c00000' } }], { ATTR_FONT: 'Carlito', ATTR_FONT_POSTURE: true });
    expect(parts.map((p) => p.text)).toEqual(['one ', 'two']);
    expect(parts[0]!.css).toMatch(/font:italic 13px .*Carlito/);
    // not the size
    expect(parts[1]!.css).toMatch(/font:italic bold 13px .*Carlito.*color:#c00000/);
  });
  it('joins equal neighbours and keeps an empty text empty', () => {
    expect(TextParts('ab', [{ nStart: 0, nEnd: 1, aAttribs: {} }], {})).toHaveLength(1);
    expect(TextParts('', [], {})).toEqual([]);
  });
  it('keeps colours readable on the bar', () => {
    expect(ColorCss(null, null)).toBe('');
    expect(ColorCss('#ff0000', null)).toBe('color:#ff0000;');
    expect(ColorCss('#ffffff', null)).toBe('color:light-dark(var(--fg), #ffffff);');
    expect(ColorCss('#ffffff', '#000080')).toBe('color:#ffffff;background-color:light-dark(#000080, transparent);');
    expect(ColorCss('#000000', null)).toBe('color:light-dark(#000000, var(--fg));');
  });
});
