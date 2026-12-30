// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/textfield.cxx partial
// The fields of a DrawingML text field's type (a:fld's type): lclCreateTextFields,
// TextField::getLODateFormat and getLOTimeFormat. A file field is one kind here: the path and the
// name without its extension are shown as the file name.
import { SvxDateFormat, SvxTimeFormat, type SvxFieldData } from '../../../editeng/source/items/flditem.ts';

const dateTimeNum = (s: string): number => parseInt(s.slice(8), 10) || 0;

export function getLODateFormat(rDateTimeType: string): SvxDateFormat {
  if (rDateTimeType.length === 8) return SvxDateFormat.StdSmall; // "datetime"
  switch (dateTimeNum(rDateTimeType)) {
    case 1: // Date dd/mm/yyyy
    case 8: // DateTime dd/mm/yyyy H:MM PM
    case 9: // DateTime dd/mm/yyyy H:MM:SS PM
      return SvxDateFormat.B;
    case 2: // Date Day, Month dd, yyyy
      return SvxDateFormat.StdBig;
    case 3: // Date dd Month yyyy
    case 4: // Date Month dd, yyyy - no exact map
    case 6: // Date Month yy - no exact map
      return SvxDateFormat.D;
    case 5: // Date dd-Mon-yy - no exact map
    case 7: // Date Mon-yy - no exact map
      return SvxDateFormat.C;
    default: // 10 to 13 are times
      return SvxDateFormat.AppDefault;
  }
}

export function getLOTimeFormat(rDateTimeType: string): SvxTimeFormat {
  switch (dateTimeNum(rDateTimeType)) {
    case 8: // DateTime dd/mm/yyyy H:MM PM
    case 12: // Time H:MM PM
      return SvxTimeFormat.HH12_MM;
    case 9: // DateTime dd/mm/yyyy H:MM:SS PM
    case 13: // Time H:MM:SS PM
      return SvxTimeFormat.HH12_MM_SS;
    case 10: // Time H:MM
      return SvxTimeFormat.HH24_MM;
    case 11: // Time H:MM:SS
      return SvxTimeFormat.Standard;
    default:
      return SvxTimeFormat.AppDefault;
  }
}

/** lclCreateTextFields: the fields of an OpenXML field type (some make two); none for an unknown one, whose text is kept. */
export function CreateTextFields(sType: string): SvxFieldData[] {
  if (sType.startsWith('datetime')) {
    if (sType.slice(8).startsWith("'")) return [];
    const aFields: SvxFieldData[] = [];
    const eDateFormat = getLODateFormat(sType), eTimeFormat = getLOTimeFormat(sType);
    if (eDateFormat !== SvxDateFormat.AppDefault) aFields.push({ eKind: 'date', eFormat: eDateFormat });
    if (eTimeFormat !== SvxTimeFormat.AppDefault) aFields.push({ eKind: 'time', eFormat: eTimeFormat });
    return aFields;
  }
  if (sType === 'slidenum') return [{ eKind: 'page' }];
  if (sType === 'slidecount') return [{ eKind: 'pages' }];
  if (sType === 'slidename') return [{ eKind: 'pagetitle' }];
  if (/^file\d*$/.test(sType)) return [{ eKind: 'file' }];
  if (sType === 'author') return [{ eKind: 'author' }];
  return [];
}
