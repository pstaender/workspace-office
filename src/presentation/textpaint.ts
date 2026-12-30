// Paints a portion of a laid out line on a canvas: its background, its glyphs with the character
// effects (shadow, contour, letter spacing, case map) and its over-, under- and strikethrough
// lines, as drawinglayer's text decoration does (textdecoratedprimitive2d.cxx,
// textlineprimitive2d.cxx).
import { cssFont, type CanvasTextMeasurer } from '@lo/vcl/source/outdev/text.ts';
import { GetPortionWidth, PortionText, type TextLine, type TextPortion } from '@lo/editeng/source/editeng/impedit3.ts';
import type { EditLineStyle } from '@lo/editeng/source/editeng/ContentNode.ts';

/** A line along the text (TextLinePrimitive2D): yy is its middle, th its thickness. */
function textLine(ctx: CanvasRenderingContext2D, eStyle: EditLineStyle, x: number, yy: number, w: number, th: number, color: string): void {
  if (!eStyle || w <= 0) return;
  ctx.fillStyle = color;
  const dash = (on: number, off: number): void => { for (let a = 0; a < w; a += on + off) ctx.fillRect(x + a, yy - th / 2, Math.min(on, w - a), th); };
  switch (eStyle) {
    case 'double': ctx.fillRect(x, yy - th, w, th * 0.6); ctx.fillRect(x, yy + th * 0.4, w, th * 0.6); break;
    case 'dotted': dash(th, th * 2); break;
    case 'dash': dash(th * 4, th * 3); break;
    case 'bold': ctx.fillRect(x, yy - th, w, th * 2); break;
    case 'wave': {
      const n = th * 3;
      ctx.strokeStyle = color;
      ctx.lineWidth = th * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, yy);
      for (let a = 0; a < w; a += n) {
        const d = Math.min(n, w - a) / 2;
        ctx.bezierCurveTo(x + a + d / 2, yy - th * 1.5, x + a + d / 2, yy - th * 1.5, x + a + d, yy);
        ctx.bezierCurveTo(x + a + d * 1.5, yy + th * 1.5, x + a + d * 1.5, yy + th * 1.5, x + a + d * 2, yy);
      }
      ctx.stroke();
      break;
    }
    default: ctx.fillRect(x, yy - th / 2, w, th);
  }
}

/** Paints the portion q of a line at x and the baseline y; its characters from nEnd on (the line's trailing blanks) are not shown. */
export function paintPortion(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, l: TextLine, q: TextPortion, rText: string, nEnd: number, x: number, y: number): void {
  const bCut = nEnd < q.nEnd;
  const w = q.bTab || !bCut ? q.width : GetPortionWidth(m, rText, q, q.nStart, nEnd);
  if (w <= 0) return;
  if (q.aBackground) {
    ctx.fillStyle = q.aBackground;
    ctx.fillRect(x, y - l.ascent, w, l.ascent + l.descent);
  }
  y -= q.nEscape;
  const size = q.font.size;
  if (q.bTab) {
    if (q.cFill && q.cFill !== ' ') {
      // the tab's fill character, as often as it fits
      const n = Math.floor(w / Math.max(1, m.GetTextWidth(q.font, q.cFill)));
      ctx.font = cssFont(q.font);
      ctx.fillStyle = q.color;
      if (n > 0) ctx.fillText(q.cFill.repeat(n), x, y);
    }
  } else {
    const s = PortionText(rText, q, q.nStart, nEnd);
    if (s) {
      ctx.font = cssFont(q.font);
      if (q.nKerning) ctx.letterSpacing = `${q.nKerning}px`;
      const text = (dx: number, dy: number, color: string): void => { ctx.fillStyle = color; ctx.fillText(s, x + dx, y + dy); };
      // shadow parameter values: constant, relative to the font size; black, a black text's light grey
      if (q.bShadow) text(size / 24, size / 24, q.color === '#000000' ? '#c0c0c0' : '#000000');
      if (q.bOutline) {
        // the outline: the text in eight directions, and white in it
        const d = size / 50;
        for (const [dx, dy] of [[-1, -1], [1, 1], [-1, 0], [-1, 1], [0, 1], [0, -1], [1, -1], [1, 0]] as const) text(dx * d, dy * d, q.color);
        text(0, 0, '#ffffff');
      } else text(0, 0, q.color);
      if (q.nKerning) ctx.letterSpacing = '0px';
    }
  }
  // the lines' places and thickness as a fraction of the font's size (vcl's ImplFontMetric defaults)
  const th = Math.max(size / 18, 1);
  textLine(ctx, q.eUnderline, x, y + size * 0.1 + th / 2, w, th, q.color);
  textLine(ctx, q.eOverline, x, y - size * 0.83, w, th, q.color);
  textLine(ctx, q.bStrikeout, x, y - size * 0.26 + th / 2, w, th, q.color);
}
