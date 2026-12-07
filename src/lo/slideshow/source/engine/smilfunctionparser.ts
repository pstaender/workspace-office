// SPDX-License-Identifier: MPL-2.0
// @upstream slideshow/source/engine/smilfunctionparser.cxx reduced
// SmilFunctionParser: the expressions of animation values ("1+width/2", "x", "0-height/2",
// "sin(pi*$)"), with the shape's bounds relative to the slide (x and y its centre, width, height),
// "$" the animation's progress, pi and e, + - * / and unary minus, and the functions abs, sqrt,
// sin, cos, tan, atan, acos, asin, exp, log, min and max.
// Reduced: a recursive descent parser instead of boost::spirit, evaluating to a function of the
// shape's bounds and the time.

/** ParserContext's shape bounds, relative to the slide. */
export interface ShapeBounds { x: number; y: number; width: number; height: number }
export type ExpressionNode = (b: ShapeBounds, t: number) => number;

const FUNC1: Record<string, (v: number) => number> = { abs: Math.abs, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan, acos: Math.acos, asin: Math.asin, exp: Math.exp, log: Math.log };
const FUNC2: Record<string, (a: number, b: number) => number> = { min: Math.min, max: Math.max };

/** parseSmilValue / parseSmilFunction: the expression as a function; throws on a syntax error. */
export function parseSmilFunction(rSmilFunction: string): ExpressionNode {
  const s = rSmilFunction.replace(/\s+/g, '');
  let i = 0;
  const fail = (): never => { throw new Error(`SmilFunctionParser: cannot parse "${rSmilFunction}"`); };
  const peek = () => s[i];
  const additive = (): ExpressionNode => {
    let l = multiplicative();
    for (;;) {
      const c = peek();
      if (c !== '+' && c !== '-') return l;
      i++;
      const a = l, r = multiplicative();
      l = c === '+' ? (b, t) => a(b, t) + r(b, t) : (b, t) => a(b, t) - r(b, t);
    }
  };
  const multiplicative = (): ExpressionNode => {
    let l = unary();
    for (;;) {
      const c = peek();
      if (c !== '*' && c !== '/') return l;
      i++;
      const a = l, r = unary();
      l = c === '*' ? (b, t) => a(b, t) * r(b, t) : (b, t) => a(b, t) / r(b, t);
    }
  };
  const unary = (): ExpressionNode => {
    if (peek() === '-') { i++; const v = unary(); return (b, t) => -v(b, t); }
    if (peek() === '+') { i++; return unary(); }
    return basic();
  };
  const basic = (): ExpressionNode => {
    if (peek() === '(') {
      i++;
      const v = additive();
      if (peek() !== ')') fail();
      i++;
      return v;
    }
    const num = /^(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?)/.exec(s.slice(i));
    if (num) { i += num[1]!.length; const v = Number(num[1]); return () => v; }
    if (peek() === '$') { i++; return (_b, t) => t; }
    const id = /^[a-z]+/.exec(s.slice(i))?.[0];
    if (!id) fail();
    i += id!.length;
    if (FUNC1[id!] || FUNC2[id!]) {
      if (peek() !== '(') fail();
      i++;
      const a = additive();
      if (FUNC2[id!]) {
        if (peek() !== ',') fail();
        i++;
        const c = additive();
        if (peek() !== ')') fail();
        i++;
        const f = FUNC2[id!]!;
        return (b, t) => f(a(b, t), c(b, t));
      }
      if (peek() !== ')') fail();
      i++;
      const f = FUNC1[id!]!;
      return (b, t) => f(a(b, t));
    }
    switch (id) {
      case 'pi': return () => Math.PI;
      case 'e': return () => Math.E;
      case 'x': return (b) => b.x;
      case 'y': return (b) => b.y;
      case 'width': return (b) => b.width;
      case 'height': return (b) => b.height;
      default: return fail();
    }
  };
  const v = additive();
  if (i !== s.length) fail();
  return v;
}
