// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/core/xmluconv.cxx partial
// SvXMLUnitConverter::convertMeasureToCore and convertMeasureToXML for the drawing layer's unit
// (MapUnit::Map100thMM), and the image types of package pictures by their extension.

/** An ODF measure in 1/100 mm (SvXMLUnitConverter::convertMeasureToCore with MapUnit::Map100thMM); cm without a unit. */
export function convertMeasureToMm100(s: string | undefined): number | undefined {
  const m = /^\s*(-?[\d.]+(?:e-?\d+)?)\s*(mm|cm|in|inch|pt|pc|px|twip)?\s*$/i.exec(s ?? '');
  if (!m) return undefined;
  const v = parseFloat(m[1]!);
  if (!Number.isFinite(v)) return undefined;
  const f: Record<string, number> = { mm: 100, cm: 1000, in: 2540, inch: 2540, pt: 2540 / 72, pc: 2540 / 6, px: 2540 / 96, twip: 2540 / 1440 };
  return Math.round(v * (f[(m[2] ?? 'cm').toLowerCase()] ?? 1000));
}

/** 1/100 mm as an ODF measure (in cm, as LibreOffice writes with a metric unit). */
export const convertMm100ToMeasure = (n: number): string => `${Math.round(n) / 1000}cm`;

/** The MIME types of images by the extension of their package file. */
export const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp',
  tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp', avif: 'image/avif', wmf: 'image/x-wmf', emf: 'image/x-emf',
};
/** The extension a picture of a MIME type is written with. */
export const EXT_BY_MIME: Record<string, string> = Object.fromEntries(Object.entries(MIME_BY_EXT).filter(([k]) => k !== 'jpeg' && k !== 'tiff').map(([k, v]) => [v, k]));

export function Base64ToBytes(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}
export function BytesToBase64(d: Uint8Array): string {
  let s = '';
  for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
  return btoa(s);
}

/** SvXMLUnitConverter::encodeStyleName: a style's name as an XML name, other characters as _hex_. */
export function encodeStyleName(rName: string): string {
  let aBuffer = '';
  for (let i = 0; i < rName.length; i++) {
    const c = rName[i]!, n = rName.charCodeAt(i);
    let bValidChar: boolean;
    if (n < 0xff) bValidChar = /[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]/.test(c) || (i > 0 && /[0-9\u00b7.-]/.test(c));
    else if ((n >= 0xf900 && n <= 0xfffe) || (n >= 0x20dd && n <= 0x20e0)) bValidChar = false;
    else bValidChar = /[\p{L}\p{Nl}]/u.test(c) || (i > 0 && /[\p{M}\p{Nd}]/u.test(c));
    aBuffer += bValidChar ? c : `_${n.toString(16)}_`;
  }
  return aBuffer;
}
