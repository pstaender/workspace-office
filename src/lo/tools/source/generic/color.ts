// SPDX-License-Identifier: MPL-2.0
// @upstream tools/source/generic/color.cxx partial
// Colors are '#rrggbb' strings, as the rest of the port paints with.
import { hsl2rgb, rgb2hsl, type BColor } from '../../../basegfx/source/color/bcolortools.ts';

const u8 = (v: number): number => Math.trunc(v) & 0xff;
const hex = (r: number, g: number, b: number): string => '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('');
/** The channels, GetRed(), GetGreen() and GetBlue(). */
const rgb8 = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
const getBColor = (c: string): BColor => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as BColor;

function NormalizeRGB(nValue: number): number {
  if (nValue < 0.04045) return nValue / 12.92;
  else return Math.pow((nValue + 0.055) / 1.055, 2.4);
}

/** Color::GetLuminance (tools/color.hxx) */
export function GetLuminance(c: string): number {
  const [R, G, B] = rgb8(c);
  return (B * 29 + G * 151 + R * 76) >> 8;
}

/** Color::GetWCAGLuminance */
export function GetWCAGLuminance(c: string): number {
  // https://www.w3.org/TR/WCAG21/#dfn-relative-luminance
  const [R, G, B] = rgb8(c);
  const nRed = NormalizeRGB(R / 255.0);
  const nGreen = NormalizeRGB(G / 255.0);
  const nBlue = NormalizeRGB(B / 255.0);
  return u8((nRed * 0.2126 + nGreen * 0.7152 + nBlue * 0.0722) * 255);
}

/** Color::IsDark: whether white text is easier to read on the colour than black. */
export function IsDark(c: string): boolean {
  if (c.toLowerCase() === '#729fcf') // COL_DEFAULT_SHAPE_FILLING
    return GetLuminance(c) <= 62;
  else
    return GetWCAGLuminance(c) <= 87;
}

/** Color::HSBtoRGB: hue in degrees, saturation and brightness in percent (sal_uInt16 each). */
export function HSBtoRGB(nHue: number, nSat: number, nBri: number): string {
  nHue = Math.trunc(nHue); nSat = Math.trunc(nSat); nBri = Math.trunc(nBri);
  let cR = 0, cG = 0, cB = 0;
  const nB = u8(nBri * 255 / 100);

  if (nSat === 0) {
    cR = nB;
    cG = nB;
    cB = nB;
  } else {
    let dH = nHue;
    if (dH === 360.0) dH = 0.0;

    dH /= 60.0;
    const n = Math.trunc(dH);
    const f = dH - n;

    const a = u8(Math.trunc(nB * (100 - nSat) / 100));
    const b = u8(nB * (100 - nSat * f) / 100);
    const c = u8(nB * (100 - nSat * (1.0 - f)) / 100);

    switch (n) {
      case 0: cR = nB; cG = c; cB = a; break;
      case 1: cR = b; cG = nB; cB = a; break;
      case 2: cR = a; cG = nB; cB = c; break;
      case 3: cR = a; cG = b; cB = nB; break;
      case 4: cR = c; cG = a; cB = nB; break;
      case 5: cR = nB; cG = a; cB = b; break;
    }
  }

  return hex(cR, cG, cB);
}

/** Color::ApplyTintOrShade: positive values tint towards white, negative shade towards black (1/100 %). */
export function ApplyTintOrShade(c: string, n100thPercent: number): string {
  if (n100thPercent === 0) return c;

  const aBColor = rgb2hsl(getBColor(c));
  const fFactor = 1.0 - (Math.abs(n100thPercent) / 10000.0);
  let fResult: number;

  if (n100thPercent > 0) { // tint
    fResult = aBColor[2] * fFactor + (1.0 - fFactor);
  } else { // shade
    fResult = aBColor[2] * fFactor;
  }

  aBColor[2] = fResult;
  const rgb = hsl2rgb(aBColor);

  return hex(...(rgb.map((v) => Math.round(v * 255) & 0xff) as [number, number, number]));
}

/** Color::ApplyLumModOff: modulates and offsets the luminance (1/100 %). */
export function ApplyLumModOff(c: string, nMod: number, nOff: number): string {
  if (nMod === 10000 && nOff === 0) return c;
  const clamp = (v: number) => Math.min(1.0, Math.max(0.0, v));
  // Switch to HSL, where applying these transforms is easier.
  const aBColor = rgb2hsl(getBColor(c));

  // 50% is half luminance, 200% is double luminance. Unit is 100th percent.
  aBColor[2] = clamp(aBColor[2] * nMod / 10000);
  // If color changes to black or white, it will stay gray if luminance changes again.
  if (aBColor[2] === 0.0 || aBColor[2] === 1.0) aBColor[1] = 0.0;

  // Luminance offset means hue and saturation is left unchanged. Unit is 100th percent.
  aBColor[2] = clamp(aBColor[2] + nOff / 10000);
  // If color changes to black or white, it will stay gray if luminance changes again.
  if (aBColor[2] === 0.0 || aBColor[2] === 1.0) aBColor[1] = 0.0;

  // Switch back to RGB.
  const rgb = hsl2rgb(aBColor);
  return hex(...(rgb.map((v) => Math.round(v * 255)) as [number, number, number]));
}
