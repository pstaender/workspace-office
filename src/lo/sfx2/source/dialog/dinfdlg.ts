// SPDX-License-Identifier: MPL-2.0
// @upstream sfx2/source/dialog/dinfdlg.cxx partial
// @upstream sfx2/inc/dinfdlg.hrc partial
// The Custom Properties page's model (CustomPropertiesWindow, CustomPropertyLine): a line's
// type, how a property's value is shown in its line (ReloadLinesContent), checked
// (IsLineValid) and stored again (StoreCustomProperties), and the duration field's parts
// (CustomPropertiesDurationField, DurationDialog_Impl). The values are those of meta:user-defined
// (UserDefinedProperty): the ODF value type and its text. The number formatter's input formats are
// reduced to numbers with a point or the locale's decimal separator and an optional exponent.
import { parseDateTime, type UserDefinedProperty } from '../doc/SfxDocumentMetaData.ts';

/** CustomProperties: the types of the type list (SFX_LB_PROPERTY_STRINGARRAY). */
export const CustomProperties = {
  Custom_Type_Unknown: 0,
  Custom_Type_Text: 1,
  Custom_Type_Number: 2,
  Custom_Type_Date: 3,
  Custom_Type_Boolean: 4,
  Custom_Type_Duration: 5,
  Custom_Type_Datetime: 6,
} as const;
export type CustomProperties = (typeof CustomProperties)[keyof typeof CustomProperties];

/** SFX_LB_PROPERTY_STRINGARRAY's order: Text, DateTime, Date, Duration, Number, Yes or no. */
export const SFX_LB_PROPERTY_TYPES: readonly CustomProperties[] = [
  CustomProperties.Custom_Type_Text, CustomProperties.Custom_Type_Datetime, CustomProperties.Custom_Type_Date,
  CustomProperties.Custom_Type_Duration, CustomProperties.Custom_Type_Number, CustomProperties.Custom_Type_Boolean,
];

/** SFX_CB_PROPERTY_STRINGARRAY: the names the name box offers (translated by the shell). */
export const SFX_CB_PROPERTY_STRINGARRAY = [
  'Checked by', 'Client', 'Date completed', 'Department', 'Destinations', 'Disposition', 'Division', 'Document number',
  'Editor', 'Email', 'Forward to', 'Group', 'Info', 'Language', 'Mailstop', 'Matter', 'Office', 'Owner', 'Project',
  'Publisher', 'Purpose', 'Received from', 'Recorded by', 'Recorded date', 'Reference', 'Source', 'Status',
  'Telephone number', 'Typist', 'URL',
] as const;

/** util::Duration, as the duration field edits it. */
export interface Duration { Negative: boolean; Years: number; Months: number; Days: number; Hours: number; Minutes: number; Seconds: number; NanoSeconds: number }

export const EmptyDuration = (): Duration => ({ Negative: false, Years: 0, Months: 0, Days: 0, Hours: 0, Minutes: 0, Seconds: 0, NanoSeconds: 0 });

/** Converter::convertDuration (util::Duration): the xsd:duration text. */
export function convertDuration(d: Duration): string {
  let s = `${d.Negative ? '-' : ''}P`;
  if (d.Years) s += `${d.Years}Y`;
  if (d.Months) s += `${d.Months}M`;
  if (d.Days) s += `${d.Days}D`;
  if (d.Hours || d.Minutes || d.Seconds || d.NanoSeconds) {
    s += 'T'; // time separator
    if (d.Hours) s += `${d.Hours}H`;
    if (d.Minutes) s += `${d.Minutes}M`;
    if (d.Seconds || d.NanoSeconds) {
      s += String(d.Seconds);
      if (d.NanoSeconds) s += `.${String(d.NanoSeconds).padStart(9, '0').replace(/0+$/, '')}`;
      s += 'S';
    }
  } else if (!d.Years && !d.Months && !d.Days) s += '0D'; // zero duration: XMLSchema-2 says there must be at least one component
  return s;
}

/** Converter::convertDuration (text to util::Duration); null when it is not a duration. */
export function parseDuration(s: string): Duration | null {
  const m = /^(-)?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:[.,](\d+))?S)?)?$/.exec(s.trim());
  if (!m || s.trim() === 'P' || s.trim().endsWith('T')) return null;
  const n = (i: number) => Number(m[i] ?? 0);
  return { Negative: !!m[1], Years: n(2), Months: n(3), Days: n(4), Hours: n(5), Minutes: n(6), Seconds: n(7), NanoSeconds: m[8] ? Number(m[8].slice(0, 9).padEnd(9, '0')) : 0 };
}

/**
 * A line of the page as it is edited: the name, the type, the text of the value edit (text and
 * number), the yes/no buttons, the date and time fields (`YYYY-MM-DD`, `hh:mm:ss`) and the
 * duration field. A date's time zone is kept as read (m_TZ).
 */
export interface CustomPropertyLine {
  m_sName: string;
  m_nType: CustomProperties;
  m_sValue: string;
  m_bYes: boolean;
  m_sDate: string;
  m_sTime: string;
  m_aDuration: Duration;
  m_sTZ: string;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** A line with nothing in it, of type Text (CustomPropertyLine's initial state). */
export function NewLine(): CustomPropertyLine {
  const now = new Date();
  return {
    m_sName: '', m_nType: CustomProperties.Custom_Type_Text, m_sValue: '', m_bYes: true,
    m_sDate: `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, m_sTime: '00:00:00',
    m_aDuration: EmptyDuration(), m_sTZ: '',
  };
}

/** The locale's decimal separator. */
const decimalSep = (lang: string): string => new Intl.NumberFormat(lang).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';

/** SvNumberFormatter::IsNumberFormat for the number and scientific formats: the value, or null. */
export function ParseNumber(sValue: string, lang: string): number | null {
  const sep = decimalSep(lang);
  let s = sValue.trim();
  if (sep !== '.') s = s.split(sep).join('.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(E[+-]?\d+)?$/i.test(s)) return null;
  return Number(s);
}

/** SvNumberFormatter::GetInputLineString for NF_NUMBER_SYSTEM: the number with the locale's separator. */
export function NumberInputLine(nValue: number, lang: string): string {
  return String(nValue).replace('.', decimalSep(lang));
}

/** CustomPropertiesWindow::ReloadLinesContent for one property: its line. */
export function ReloadLine(rProp: UserDefinedProperty, lang: string): CustomPropertyLine {
  const pLine = NewLine();
  pLine.m_sName = rProp.name;
  switch (rProp.type) {
    case 'float': {
      const n = Number(rProp.value);
      pLine.m_sValue = Number.isFinite(n) ? NumberInputLine(n, lang) : rProp.value;
      pLine.m_nType = CustomProperties.Custom_Type_Number;
      break;
    }
    case 'boolean':
      pLine.m_bYes = rProp.value === 'true';
      pLine.m_nType = CustomProperties.Custom_Type_Boolean;
      break;
    case 'date': {
      const m = /^(-?\d{4,}-\d{2}-\d{2})(?:T(\d{2}:\d{2}:\d{2})(?:[.,]\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(rProp.value.trim());
      if (!m || !parseDateTime(rProp.value.replace(/(Z|[+-]\d{2}:\d{2})$/, ''))) { pLine.m_sValue = rProp.value; break; }
      pLine.m_sDate = m[1]!;
      pLine.m_sTZ = m[3] ?? '';
      if (m[2]) { pLine.m_sTime = m[2]; pLine.m_nType = CustomProperties.Custom_Type_Datetime; } else pLine.m_nType = CustomProperties.Custom_Type_Date;
      break;
    }
    case 'time': {
      const d = parseDuration(rProp.value);
      if (d) { pLine.m_aDuration = d; pLine.m_nType = CustomProperties.Custom_Type_Duration; } else pLine.m_sValue = rProp.value;
      break;
    }
    default:
      pLine.m_sValue = rProp.value;
      pLine.m_nType = CustomProperties.Custom_Type_Text;
  }
  return pLine;
}

/**
 * CustomPropertiesWindow::IsLineValid: an empty value is valid; a number must be a number (the
 * scientific format allows standard numbers too, tdf#116214). The date fields are always valid.
 */
export function IsLineValid(pLine: CustomPropertyLine, lang: string): boolean {
  const sValue = pLine.m_sValue;
  if (!sValue) return true;
  if (pLine.m_nType === CustomProperties.Custom_Type_Number) return ParseNumber(sValue, lang) !== null;
  return true;
}

/**
 * CustomPropertiesWindow::StoreCustomProperties for one line: the property, or null for a line
 * without a name. A number that does not parse keeps the value it had (`rOld`), as upstream's
 * Any is left unchanged.
 */
export function StoreLine(pLine: CustomPropertyLine, lang: string, rOld?: UserDefinedProperty): UserDefinedProperty | null {
  const sPropertyName = pLine.m_sName.trim();
  if (!sPropertyName) return null;
  switch (pLine.m_nType) {
    case CustomProperties.Custom_Type_Number: {
      const nValue = ParseNumber(pLine.m_sValue, lang);
      if (nValue !== null) return { name: sPropertyName, type: 'float', value: String(nValue) };
      return rOld ? { ...rOld, name: sPropertyName } : { name: sPropertyName, type: 'string', value: '' };
    }
    case CustomProperties.Custom_Type_Boolean:
      return { name: sPropertyName, type: 'boolean', value: String(pLine.m_bYes) };
    case CustomProperties.Custom_Type_Datetime: {
      const time = /^\d{2}:\d{2}$/.test(pLine.m_sTime) ? `${pLine.m_sTime}:00` : pLine.m_sTime || '00:00:00';
      return { name: sPropertyName, type: 'date', value: `${pLine.m_sDate}T${time}${pLine.m_sTZ}` };
    }
    case CustomProperties.Custom_Type_Date:
      return { name: sPropertyName, type: 'date', value: `${pLine.m_sDate}${pLine.m_sTZ}` };
    case CustomProperties.Custom_Type_Duration:
      return { name: sPropertyName, type: 'time', value: convertDuration(pLine.m_aDuration) };
    default:
      return { name: sPropertyName, type: 'string', value: pLine.m_sValue };
  }
}

/**
 * SfxCustomPropertiesPage::FillItemSet with SfxDocumentInfoItem::UpdateDocumentInfo: the
 * properties of the lines with a name, the first of equal names kept (addProperty refuses a name
 * that exists).
 */
export function GetCustomProperties(lines: readonly CustomPropertyLine[], lang: string, rOld: readonly (UserDefinedProperty | undefined)[] = []): UserDefinedProperty[] {
  const out: UserDefinedProperty[] = [];
  lines.forEach((pLine, i) => {
    const p = StoreLine(pLine, lang, rOld[i]);
    if (p && !out.some((q) => q.name === p.name)) out.push(p);
  });
  return out;
}
