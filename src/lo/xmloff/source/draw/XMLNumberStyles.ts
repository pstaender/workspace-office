// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/XMLNumberStyles.cxx reduced
// The fixed data styles Draw and Impress write for date and time fields (D1 to D8, T1 to T7) and
// the format they are read back as (SdXMLNumberStylesExporter, SdXMLNumberFormatImportContext). A
// format is SvxDateFormat in the lower four bits and SvxTimeFormat in the upper four.
// Different from upstream: a number:time-style read for a date-time declaration is a time format
// (upstream takes it for the date format of its number), and a date style in another order of day,
// month and year than the fixed ones is the format with the same parts.
import { escapeXml, childElements, type XmlElement } from '../core/xmlparse.ts';

/** aSdXMLDataStyleNumbers by a letter: element, long, textual, decimal places 2, text */
const N: Record<string, [string, boolean, boolean, boolean, string]> = {
  d: ['day', false, false, false, ''], D: ['day', true, false, false, ''], M: ['month', true, false, false, ''],
  t: ['month', false, true, false, ''], T: ['month', true, true, false, ''], y: ['year', false, false, false, ''], Y: ['year', true, false, false, ''],
  w: ['day-of-week', false, false, false, ''], W: ['day-of-week', true, false, false, ''],
  '.': ['text', false, false, false, '.'], ' ': ['text', false, false, false, ' '], ',': ['text', false, false, false, ', '], ';': ['text', false, false, false, '. '],
  h: ['hours', false, false, false, ''], m: ['minutes', false, false, false, ''], ':': ['text', false, false, false, ':'],
  a: ['am-pm', false, false, false, ''], s: ['seconds', false, false, false, ''], S: ['seconds', false, false, true, ''],
};

interface SdXMLFixedDataStyle { maName: string; mbAutomatic: boolean; mpFormat: string }
/** aSdXMLFixedDateFormats */
const aSdXMLFixedDateFormats: readonly SdXMLFixedDataStyle[] = [
  { maName: 'D1', mbAutomatic: true, mpFormat: 'D.M.Y' }, { maName: 'D2', mbAutomatic: true, mpFormat: 'W,d;T Y' },
  { maName: 'D3', mbAutomatic: false, mpFormat: 'D.M.y' }, { maName: 'D4', mbAutomatic: false, mpFormat: 'D.M.Y' },
  { maName: 'D5', mbAutomatic: false, mpFormat: 'd;t Y' }, { maName: 'D6', mbAutomatic: false, mpFormat: 'd;T Y' },
  { maName: 'D7', mbAutomatic: false, mpFormat: 'w,d;T Y' }, { maName: 'D8', mbAutomatic: false, mpFormat: 'W,d;T Y' },
];
/** aSdXMLFixedTimeFormats */
const aSdXMLFixedTimeFormats: readonly SdXMLFixedDataStyle[] = [
  { maName: 'T1', mbAutomatic: true, mpFormat: 'h:m:sa' }, { maName: 'T2', mbAutomatic: false, mpFormat: 'h:m' },
  { maName: 'T3', mbAutomatic: false, mpFormat: 'h:m:s' }, { maName: 'T4', mbAutomatic: false, mpFormat: 'h:m:S' },
  { maName: 'T5', mbAutomatic: false, mpFormat: 'h:ma' }, { maName: 'T6', mbAutomatic: false, mpFormat: 'h:m:sa' },
  { maName: 'T7', mbAutomatic: false, mpFormat: 'h:m:Sa' },
];

const index = (n: number): number => (n > 1 ? n - 2 : n);
const dateFormat = (nFormat: number): SdXMLFixedDataStyle | undefined => (nFormat & 0x0f || nFormat === 0 ? aSdXMLFixedDateFormats[index(nFormat & 0x0f)] : undefined);
const timeFormat = (nFormat: number): SdXMLFixedDataStyle | undefined => ((nFormat >> 4) & 0x0f ? aSdXMLFixedTimeFormats[index((nFormat >> 4) & 0x0f)] : undefined);

/** SdXMLNumberStylesExporter::getDateStyleName (a time format is one in the upper bits). */
export function getDateStyleName(nFormat: number): string {
  return (dateFormat(nFormat)?.maName ?? '') + (timeFormat(nFormat)?.maName ?? '');
}

/** SdXMLNumberStylesExporter::exportDateStyle: the number:date-style (or time-style) of a format. */
export function exportDateStyle(nFormat: number): string {
  const pDate = dateFormat(nFormat), pTime = timeFormat(nFormat);
  const pStyle = pDate ?? pTime;
  if (!pStyle) return '';
  const members = [pDate?.mpFormat, pTime?.mpFormat].filter((s) => s !== undefined).join(' ');
  const body = [...members].map((k) => {
    const [sElement, bLong, bTextual, bDecimal02, sText] = N[k]!;
    const a = (bDecimal02 ? ' number:decimal-places="2"' : '') + (bLong ? ' number:style="long"' : '') + (bTextual ? ' number:textual="true"' : '');
    return sText ? `<number:${sElement}${a}>${escapeXml(sText)}</number:${sElement}>` : `<number:${sElement}${a}/>`;
  }).join('');
  const sTag = pDate ? 'number:date-style' : 'number:time-style';
  return `<${sTag} style:name="${getDateStyleName(nFormat)}"${pStyle.mbAutomatic ? ' number:automatic-order="true"' : ''}>${body}</${sTag}>`;
}

/** SdXMLNumberFormatImportContext: the format a data style is, or undefined. */
export function importDateStyle(e: XmlElement | undefined): number | undefined {
  if (!e) return undefined;
  const mbAutomatic = e.attrs.get('number:automatic-order') === 'true';
  let mnElements = '';
  for (const c of childElements(e)) {
    const sText = c.children.filter((k) => typeof k === 'string').join('');
    const sName = c.name.replace(/^number:/, '');
    const bLong = c.attrs.get('number:style') === 'long', bTextual = c.attrs.get('number:textual') === 'true', bDecimal02 = c.attrs.get('number:decimal-places') === '2';
    const k = Object.keys(N).find((x) => { const n = N[x]!; return n[0] === sName && n[1] === bLong && n[2] === bTextual && n[3] === bDecimal02 && n[4] === sText; });
    // (a text the fixed styles do not have, as the "/" of an English date)
    mnElements += k ?? (sName === 'text' ? '?' : '');
  }
  const time = (s: string, bAutomatic: boolean): number | undefined => {
    const n = aSdXMLFixedTimeFormats.findIndex((f) => f.mpFormat === s && f.mbAutomatic === bAutomatic);
    const m = n >= 0 ? n : aSdXMLFixedTimeFormats.findIndex((f) => f.mpFormat === s);
    return m >= 0 ? (m + 2) << 4 : undefined;
  };
  if (e.name === 'number:time-style') return time(mnElements, mbAutomatic);
  for (let nFormat = 0; nFormat < aSdXMLFixedDateFormats.length; nFormat++) {
    const f = aSdXMLFixedDateFormats[nFormat]!;
    if (f.mbAutomatic !== mbAutomatic || !mnElements.startsWith(f.mpFormat)) continue;
    const rest = mnElements.slice(f.mpFormat.length);
    if (!rest) return nFormat + 2;
    // if it's a valid date ending with a space, see if a time style follows
    const t = rest.startsWith(' ') ? time(rest.slice(1), false) : undefined;
    if (t !== undefined) return (nFormat + 2) | t;
  }
  // no date style found? maybe it's an extended time style
  const t = time(mnElements, mbAutomatic);
  if (t !== undefined) return t;
  // the format with the same parts
  const parts = (s: string): string => [...s].filter((k) => /[a-z]/i.test(k) && !/[hmsSa]/.test(k)).map((k) => (k === 'd' ? 'D' : k)).sort().join('');
  const n = aSdXMLFixedDateFormats.findIndex((f, i) => i >= 2 && parts(f.mpFormat) === parts(mnElements));
  return n >= 0 ? n + 2 : undefined;
}
