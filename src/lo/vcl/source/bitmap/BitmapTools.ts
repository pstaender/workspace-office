// SPDX-License-Identifier: MPL-2.0
// @upstream vcl/source/bitmap/BitmapTools.cxx partial
// createHistorical8x8FromArray: a pattern's bitmap of its 64 pixels and two colours, made as the
// PNG file the documents keep it as.
import { crc32 } from '../../../package/source/zipapi/zip.ts';

/** The pattern as a PNG with a palette of two colours (its data stored, not compressed). */
export function createHistorical8x8FromArray(pArray: readonly number[], aColorPix: string, aColorBack: string): Uint8Array {
  const rgb = (c: string) => { const n = parseInt(c.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  // each row: no filter, one bit a pixel
  const raw: number[] = [];
  for (let a = 0; a < 8; a++) { let v = 0; for (let b = 0; b < 8; b++) v = (v << 1) | (pArray[a * 8 + b] ? 1 : 0); raw.push(0, v); }
  let s1 = 1, s2 = 0;
  for (const v of raw) { s1 = (s1 + v) % 65521; s2 = (s2 + s1) % 65521; }
  const idat = [0x78, 0x01, 1, raw.length, 0, 255 - raw.length, 255, ...raw, ...u32(((s2 << 16) | s1) >>> 0)];
  const chunk = (type: string, data: number[]) => { const body = [...type].map((c) => c.charCodeAt(0)).concat(data); return [...u32(data.length), ...body, ...u32(crc32(Uint8Array.from(body)))]; };
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...u32(8), ...u32(8), 1, 3, 0, 0, 0]),
    ...chunk('PLTE', [...rgb(aColorBack), ...rgb(aColorPix)]),
    ...chunk('IDAT', idat),
    ...chunk('IEND', []),
  ]);
}
