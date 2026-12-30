// SPDX-License-Identifier: MPL-2.0
// @upstream include/editeng/flditem.hxx reduced
// @upstream editeng/source/items/flditem.cxx reduced
// The text fields of Impress's texts (SvxFieldData and its classes) as plain records told apart by
// their kind: the slide number, count and name, the header, footer and date/time of the header and
// footer settings, a date, a time, the author and the file name; and the date and time formats
// (SvxDateField, SvxExtTimeField, SvxDateTimeField and SvxAuthorField::GetFormatted).
// A field is one character of its paragraph (CH_FEATURE) carrying the item EE_FEATURE_FIELD.
// Reduced: URL, measure and custom property fields are left out, and the persistence. The date
// codes are those of the en-US, de-DE, fr-FR and es-ES locale data; other languages take the code
// of the four whose order of day, month and year is theirs.
import { DateToSerial, GetOutputString } from '../../../svl/source/numbers/zforlist.ts';
import { GetLocaleNotation } from '../../../svl/source/numbers/zformat.ts';

/** The character a field stands for in its paragraph's text (editdoc.hxx). */
export const CH_FEATURE = '\u0001';

export const SvxDateFormat = { AppDefault: 0, System: 1, StdSmall: 2, StdBig: 3, A: 4, B: 5, C: 6, D: 7, E: 8, F: 9 } as const;
export type SvxDateFormat = (typeof SvxDateFormat)[keyof typeof SvxDateFormat];
export const SvxTimeFormat = {
  AppDefault: 0, System: 1, Standard: 2, HH24_MM: 3, HH24_MM_SS: 4, HH24_MM_SS_00: 5, HH12_MM: 6, HH12_MM_SS: 7, HH12_MM_SS_00: 8,
} as const;
export type SvxTimeFormat = (typeof SvxTimeFormat)[keyof typeof SvxTimeFormat];

/** SvxFieldData: nFixDate and nFixTime (a fixed field's) are milliseconds since 1970, local time as UTC. */
export type SvxFieldData =
  | { readonly eKind: 'page' } // SvxPageField
  | { readonly eKind: 'pages' } // SvxPagesField
  | { readonly eKind: 'pagetitle' } // SvxPageTitleField
  | { readonly eKind: 'header' } // SvxHeaderField
  | { readonly eKind: 'footer' } // SvxFooterField
  | { readonly eKind: 'datetime' } // SvxDateTimeField
  | { readonly eKind: 'date'; readonly eFormat: SvxDateFormat; readonly nFixDate?: number } // SvxDateField
  | { readonly eKind: 'time'; readonly eFormat: SvxTimeFormat; readonly nFixTime?: number } // SvxExtTimeField
  | { readonly eKind: 'author'; readonly aFix?: string } // SvxAuthorField
  | { readonly eKind: 'file'; readonly aFix?: string }; // SvxExtFileField

/** SvxFieldItem's comparison: the same kind of field with the same attributes. */
export function EqualField(a: SvxFieldData | undefined, b: SvxFieldData | undefined): boolean {
  return a === b || (!!a && !!b && JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort()));
}

/** The date codes A to F and StdSmall, StdBig (formatindex 20, 21, 23, 25, 18 and 19 of the locale data). */
const DATE_CODES: Record<string, Record<'A' | 'B' | 'C' | 'D' | 'S' | 'L', string>> = {
  en: { A: 'MM/DD/YY', B: 'MM/DD/YYYY', C: 'MMM D, YYYY', D: 'MMMM D, YYYY', S: 'M/D/YY', L: 'NNNNMMMM D, YYYY' },
  de: { A: 'DD.MM.YY', B: 'DD.MM.YYYY', C: 'D. MMM YYYY', D: 'D. MMMM YYYY', S: 'DD.MM.YY', L: 'NNNND. MMMM YYYY' },
  fr: { A: 'DD/MM/YY', B: 'DD/MM/YYYY', C: 'D MMM YYYY', D: 'D MMMM YYYY', S: 'DD/MM/YYYY', L: 'NNNND MMMM YYYY' },
  es: { A: 'DD/MM/YY', B: 'DD/MM/YYYY', C: 'D "de" MMM "de" YYYY', D: 'D "de" MMMM "de" YYYY', S: 'D/MM/YY', L: 'NNNND "de" MMMM "de" YYYY' },
};
function dateCodes(eLang: string): Record<'A' | 'B' | 'C' | 'D' | 'S' | 'L', string> {
  const own = DATE_CODES[eLang.split('-')[0]!.toLowerCase()];
  if (own && !/^en-(?!US)/i.test(eLang)) return own;
  const n = GetLocaleNotation(eLang);
  if (n.dateOrder === 'MDY') return DATE_CODES['en']!;
  if (n.dateOrder === 'YMD') return { A: 'YY-MM-DD', B: 'YYYY-MM-DD', C: 'YYYY MMM D', D: 'YYYY MMMM D', S: 'YYYY-MM-DD', L: 'NNNNYYYY MMMM D' };
  return n.dateSep === '.' ? DATE_CODES['de']! : DATE_CODES['fr']!;
}

/** The local time of a date as the milliseconds the fields keep. */
export const ToFieldTime = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());

/** SvxDateField::GetFormatted( aDate, eFormat, … ) */
export function SvxDateField_GetFormatted(nDate: number, eFormat: SvxDateFormat, eLang: string): string {
  if (eFormat === SvxDateFormat.System) eFormat = SvxDateFormat.StdSmall;
  else if (eFormat === SvxDateFormat.AppDefault) eFormat = SvxDateFormat.StdSmall;
  const c = dateCodes(eLang);
  let sCode: string;
  switch (eFormat) {
    case SvxDateFormat.StdBig: sCode = c.L; break; // long
    case SvxDateFormat.A: sCode = c.A; break; // 13.02.96
    case SvxDateFormat.B: sCode = c.B; break; // 13.02.1996
    case SvxDateFormat.C: sCode = c.C; break; // 13. Feb 1996
    case SvxDateFormat.D: sCode = c.D; break; // 13. February 1996
    case SvxDateFormat.E: sCode = /^(fr|es)\b/i.test(eLang) ? `NN ${c.D}` : `NN, ${c.D}`; break; // The, 13. February 1996
    case SvxDateFormat.F: sCode = `NNNN${c.D}`; break; // Tuesday, 13. February 1996
    default: sCode = c.S; // short
  }
  const d = new Date(nDate);
  return GetOutputString(DateToSerial(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), sCode, eLang).text;
}

/** SvxExtTimeField::GetFormatted( aTime, eFormat, … ) */
export function SvxExtTimeField_GetFormatted(nTime: number, eFormat: SvxTimeFormat, eLang: string): string {
  let sCode: string;
  switch (eFormat) {
    case SvxTimeFormat.HH12_MM: sCode = 'HH:MM AM/PM'; break;
    case SvxTimeFormat.HH12_MM_SS_00: sCode = 'HH:MM:SS.00 AM/PM'; break;
    case SvxTimeFormat.HH24_MM: sCode = 'HH:MM'; break;
    case SvxTimeFormat.HH24_MM_SS_00: sCode = 'HH:MM:SS.00'; break;
    case SvxTimeFormat.HH12_MM_SS: sCode = 'HH:MM:SS AM/PM'; break;
    default: sCode = 'HH:MM:SS';
  }
  const d = new Date(nTime);
  return GetOutputString((d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds()) / 86400, sCode, eLang).text;
}

/** SvxDateTimeField::GetFormatted */
export function SvxDateTimeField_GetFormatted(nDateTime: number, eDateFormat: SvxDateFormat, eTimeFormat: SvxTimeFormat, eLanguage: string): string {
  let aRet = '';
  if (eDateFormat !== SvxDateFormat.AppDefault) aRet = SvxDateField_GetFormatted(nDateTime, eDateFormat, eLanguage);
  if (eTimeFormat !== SvxTimeFormat.AppDefault) {
    if (aRet) aRet += ' ';
    aRet += SvxExtTimeField_GetFormatted(nDateTime, eTimeFormat, eLanguage);
  }
  return aRet;
}
