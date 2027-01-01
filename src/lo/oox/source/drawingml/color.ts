// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/color.cxx reduced
// oox::drawingml::Color::getColor for the colour elements Word writes (a:srgbClr, a:schemeClr,
// a:sysClr, a:prstClr, a:scrgbClr) and the lumMod, lumOff, shade and tint transformations, with
// upstream's integer RGB, CRGB (gamma 2.3) and HSL conversions (toRgb, toCrgb, toHsl). Other
// transformations are ignored; the alpha is GetTransparency's.
import { ColorSet, convertToThemeColorType } from '../../../docmodel/source/theme/ColorSet.ts';
import { Theme } from '../../../docmodel/source/theme/Theme.ts';
import { child, childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';

const MAX_PERCENT = 100000;
const DEC_GAMMA = 2.3;
const INC_GAMMA = 1 / DEC_GAMMA;

/** The theme's colour scheme (a:clrScheme), by scheme name (dk1, lt1, accent1, ...). */
export type ThemeColors = Record<string, string>;

const PRESET: Record<string, string> = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00',
  cyan: '00ffff', magenta: 'ff00ff', gray: '808080', grey: '808080', darkGray: 'a9a9a9', lightGray: 'd3d3d3',
  orange: 'ffa500', purple: '800080', navy: '000080', maroon: '800000', olive: '808000', teal: '008080', silver: 'c0c0c0',
};
/** ClrScheme: the names a:schemeClr may use for the four basic colours. */
const SCHEME_ALIAS: Record<string, string> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };

const PER_DEGREE = 60000;
const MAX_DEGREE = 360 * PER_DEGREE;
const PER_PERCENT = 1000;

/** The colour being transformed (Color's meMode and mnC1..mnC3): RGB (0..255), CRGB and HSL
    (hue in 1/60000 degrees, saturation and luminance in 1/1000 percent). */
interface ColorState { meMode: 'RGB' | 'CRGB' | 'HSL'; mnC1: number; mnC2: number; mnC3: number }

const trunc = Math.trunc;
const lclRgbCompToCrgbComp = (nRgbComp: number) => trunc((nRgbComp * MAX_PERCENT) / 255);
const lclCrgbCompToRgbComp = (nCrgbComp: number) => trunc((nCrgbComp * 255) / MAX_PERCENT);
const lclGamma = (nComp: number, fGamma: number) => trunc(Math.pow(nComp / MAX_PERCENT, fGamma) * MAX_PERCENT + 0.5);
/** getLimitedValue<sal_Int32, double>(value, 0, nMax) */
const lclModValue = (nValue: number, nMod: number, nMax = MAX_PERCENT) => trunc(Math.min(nMax, Math.max(0, (nValue * nMod) / MAX_PERCENT)));
const lclOffValue = (nValue: number, nOff: number, nMax = MAX_PERCENT) => Math.min(nMax, Math.max(0, nValue + nOff));
/** rtl::math::approxEqual(a, b, 64) */
const approxEqual = (a: number, b: number) => a === b || Math.abs(a - b) <= Math.abs(a) * Math.pow(2, -48 + 6);

/** Color::toRgb */
function toRgb(c: ColorState): void {
  switch (c.meMode) {
    case 'RGB':
      // nothing to do
      break;
    case 'CRGB':
      c.meMode = 'RGB';
      c.mnC1 = lclCrgbCompToRgbComp(lclGamma(c.mnC1, INC_GAMMA));
      c.mnC2 = lclCrgbCompToRgbComp(lclGamma(c.mnC2, INC_GAMMA));
      c.mnC3 = lclCrgbCompToRgbComp(lclGamma(c.mnC3, INC_GAMMA));
      break;
    case 'HSL': {
      c.meMode = 'RGB';
      let fR = 0.0, fG = 0.0, fB = 0.0;
      if (c.mnC2 === 0 || c.mnC3 === MAX_PERCENT) {
        fR = fG = fB = c.mnC3 / MAX_PERCENT;
      } else if (c.mnC3 > 0) {
        // base color from hue
        const fHue = (c.mnC1 / MAX_DEGREE) * 6.0; // interval [0.0, 6.0)
        if (fHue <= 1.0) { fR = 1.0; fG = fHue; } // red...yellow
        else if (fHue <= 2.0) { fR = 2.0 - fHue; fG = 1.0; } // yellow...green
        else if (fHue <= 3.0) { fG = 1.0; fB = fHue - 2.0; } // green...cyan
        else if (fHue <= 4.0) { fG = 4.0 - fHue; fB = 1.0; } // cyan...blue
        else if (fHue <= 5.0) { fR = fHue - 4.0; fB = 1.0; } // blue...magenta
        else { fR = 1.0; fB = 6.0 - fHue; } // magenta...red

        // apply saturation
        const fSat = c.mnC2 / MAX_PERCENT;
        fR = (fR - 0.5) * fSat + 0.5;
        fG = (fG - 0.5) * fSat + 0.5;
        fB = (fB - 0.5) * fSat + 0.5;

        // apply luminance
        const fLum = (2.0 * c.mnC3) / MAX_PERCENT - 1.0; // interval [-1.0, 1.0]
        if (fLum < 0.0) {
          const fShade = fLum + 1.0; // interval [0.0, 1.0] (black...full color)
          fR *= fShade;
          fG *= fShade;
          fB *= fShade;
        } else if (fLum > 0.0) {
          const fTint = 1.0 - fLum; // interval [0.0, 1.0] (white...full color)
          fR = 1.0 - (1.0 - fR) * fTint;
          fG = 1.0 - (1.0 - fG) * fTint;
          fB = 1.0 - (1.0 - fB) * fTint;
        }
      }
      c.mnC1 = trunc(fR * 255.0 + 0.5);
      c.mnC2 = trunc(fG * 255.0 + 0.5);
      c.mnC3 = trunc(fB * 255.0 + 0.5);
      break;
    }
  }
}

/** Color::toCrgb */
function toCrgb(c: ColorState): void {
  switch (c.meMode) {
    case 'HSL':
    case 'RGB':
      if (c.meMode === 'HSL') toRgb(c); // and fall through
      c.meMode = 'CRGB';
      c.mnC1 = lclGamma(lclRgbCompToCrgbComp(c.mnC1), DEC_GAMMA);
      c.mnC2 = lclGamma(lclRgbCompToCrgbComp(c.mnC2), DEC_GAMMA);
      c.mnC3 = lclGamma(lclRgbCompToCrgbComp(c.mnC3), DEC_GAMMA);
      break;
    case 'CRGB':
      // nothing to do
      break;
  }
}

/** Color::toHsl */
function toHsl(c: ColorState): void {
  switch (c.meMode) {
    case 'CRGB':
    case 'RGB': {
      if (c.meMode === 'CRGB') toRgb(c); // and fall through
      c.meMode = 'HSL';
      const fR = c.mnC1 / 255.0; // red [0.0, 1.0]
      const fG = c.mnC2 / 255.0; // green [0.0, 1.0]
      const fB = c.mnC3 / 255.0; // blue [0.0, 1.0]
      const fMin = Math.min(Math.min(fR, fG), fB);
      const fMax = Math.max(Math.max(fR, fG), fB);
      const fD = fMax - fMin;

      // hue: 0deg = red, 120deg = green, 240deg = blue
      if (fD === 0.0) c.mnC1 = 0; // black/gray/white
      else if (approxEqual(fMax, fR)) c.mnC1 = trunc(((fG - fB) / fD * 60.0 + 360.0) * PER_DEGREE + 0.5) % MAX_DEGREE; // magenta...red...yellow
      else if (approxEqual(fMax, fG)) c.mnC1 = trunc(((fB - fR) / fD * 60.0 + 120.0) * PER_DEGREE + 0.5); // yellow...green...cyan
      else c.mnC1 = trunc(((fR - fG) / fD * 60.0 + 240.0) * PER_DEGREE + 0.5); // cyan...blue...magenta

      // luminance: 0% = black, 50% = full color, 100% = white
      c.mnC3 = trunc((fMin + fMax) / 2.0 * MAX_PERCENT + 0.5);

      // saturation: 0% = gray, 100% = full color
      if (c.mnC3 === 0 || c.mnC3 === MAX_PERCENT) c.mnC2 = 0; // black/white
      else if (c.mnC3 <= 50 * PER_PERCENT) c.mnC2 = trunc(fD / (fMin + fMax) * MAX_PERCENT + 0.5); // dark...full color
      else c.mnC2 = trunc(fD / (2.0 - fMax - fMin) * MAX_PERCENT + 0.5); // full color...light
      break;
    }
    case 'HSL':
      // nothing to do
      break;
  }
}

/** The colour of a colour element (or of an element holding one, such as a:solidFill), as #rrggbb. */
export function GetColor(el: XmlElement | undefined, theme: ThemeColors): string | null {
  if (!el) return null;
  const c = ['a:srgbClr', 'a:schemeClr', 'a:sysClr', 'a:prstClr', 'a:scrgbClr'].includes(el.name) ? el : childElements(el).find((e) => e.name.endsWith('Clr'));
  if (!c) return null;
  const val = c.attrs.get('val') ?? '';
  let hex: string | undefined;
  let aCrgb: ColorState | null = null;
  switch (c.name) {
    case 'a:srgbClr': hex = val; break;
    case 'a:sysClr': hex = c.attrs.get('lastClr') ?? (val === 'window' ? 'ffffff' : '000000'); break;
    case 'a:prstClr': hex = PRESET[val]; break;
    case 'a:schemeClr': hex = (theme[val] ?? theme[SCHEME_ALIAS[val] ?? val])?.replace('#', ''); break;
    case 'a:scrgbClr': {
      // setScrgbClr: the colour in CRGB
      const p = (k: string) => parseInt(c.attrs.get(k) ?? '0', 10);
      aCrgb = { meMode: 'CRGB', mnC1: p('r'), mnC2: p('g'), mnC3: p('b') };
      break;
    }
  }
  if (!aCrgb && (!hex || !/^[0-9a-f]{6}$/i.test(hex))) return null;
  const comp = (k: number) => parseInt(hex!.slice(k, k + 2), 16);
  const aColor: ColorState = aCrgb ?? { meMode: 'RGB', mnC1: comp(0), mnC2: comp(2), mnC3: comp(4) };
  // Color::getColor: the transformations
  for (const t of childElements(c)) {
    const v = parseInt(t.attrs.get('val') ?? '0', 10);
    switch (t.name) {
      case 'a:lumMod':
        toHsl(aColor);
        aColor.mnC3 = lclModValue(aColor.mnC3, v);
        // if color changes to black or white, it will stay gray if luminance changes again
        if (aColor.mnC3 === 0 || aColor.mnC3 === MAX_PERCENT) aColor.mnC2 = 0;
        break;
      case 'a:lumOff':
        toHsl(aColor);
        aColor.mnC3 = lclOffValue(aColor.mnC3, v);
        // if color changes to black or white, it will stay gray if luminance changes again
        if (aColor.mnC3 === 0 || aColor.mnC3 === MAX_PERCENT) aColor.mnC2 = 0;
        break;
      case 'a:shade':
        // shade: 0% = black, 100% = original color
        toCrgb(aColor);
        if (0 <= v && v <= MAX_PERCENT) {
          const fFactor = v / MAX_PERCENT;
          aColor.mnC1 = trunc(aColor.mnC1 * fFactor);
          aColor.mnC2 = trunc(aColor.mnC2 * fFactor);
          aColor.mnC3 = trunc(aColor.mnC3 * fFactor);
        }
        break;
      case 'a:tint':
        // tint: 0% = white, 100% = original color
        toCrgb(aColor);
        if (0 <= v && v <= MAX_PERCENT) {
          const fFactor = v / MAX_PERCENT;
          aColor.mnC1 = trunc(MAX_PERCENT - (MAX_PERCENT - aColor.mnC1) * fFactor);
          aColor.mnC2 = trunc(MAX_PERCENT - (MAX_PERCENT - aColor.mnC2) * fFactor);
          aColor.mnC3 = trunc(MAX_PERCENT - (MAX_PERCENT - aColor.mnC3) * fFactor);
        }
        break;
    }
  }
  // store resulting RGB value
  toRgb(aColor);
  return `#${[aColor.mnC1, aColor.mnC2, aColor.mnC3].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/** ThemeImport: the colour scheme of word/theme/theme1.xml (a:theme/a:themeElements/a:clrScheme), given the document or its a:theme. */
export function ReadThemeColors(theme: XmlElement | undefined): ThemeColors {
  const scheme = child(child(theme?.name === 'a:theme' ? theme : child(theme, 'a:theme'), 'a:themeElements'), 'a:clrScheme');
  const out: ThemeColors = {};
  for (const e of scheme ? childElements(scheme) : []) {
    const c = GetColor(e, {});
    if (c) out[e.name.replace(/^a:/, '')] = c;
  }
  return out;
}

/** ThemeFragmentHandler, reduced: the theme's name and its colour scheme; null without colours. */
export function ReadTheme(theme: XmlElement | undefined): Theme | null {
  const aColors = ReadThemeColors(theme);
  if (!Object.keys(aColors).length) return null;
  const root = theme?.name === 'a:theme' ? theme : child(theme, 'a:theme');
  const pTheme = new Theme(root?.attrs.get('name') ?? '');
  const pColorSet = new ColorSet(child(child(root, 'a:themeElements'), 'a:clrScheme')?.attrs.get('name') ?? '');
  // (in the order of ThemeColorType)
  ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].forEach((k, n) => {
    if (aColors[k]) pColorSet.add(convertToThemeColorType(n), aColors[k].toLowerCase());
  });
  pTheme.setColorSet(pColorSet);
  return pTheme;
}

/** Color::getTransparency of a colour element (or of an element holding one): percent, from its a:alpha, a:alphaMod and a:alphaOff. */
export function GetTransparency(el: XmlElement | undefined): number {
  if (!el) return 0;
  const c = el.name.endsWith('Clr') ? el : childElements(el).find((e) => e.name.endsWith('Clr'));
  let nAlpha = MAX_PERCENT;
  for (const t of c ? childElements(c) : []) {
    const v = parseInt(t.attrs.get('val') ?? '0', 10);
    if (t.name === 'a:alpha') { if (0 <= v && v <= MAX_PERCENT) nAlpha = v; }
    else if (t.name === 'a:alphaMod') nAlpha = lclModValue(nAlpha, v);
    else if (t.name === 'a:alphaOff') nAlpha = lclOffValue(nAlpha, v);
  }
  return Math.round((MAX_PERCENT - nAlpha) / PER_PERCENT);
}
