// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/text/txtfldi.cxx reduced
// XMLTextFieldImportContext::CreateTextFieldImportContext for the fields the edit engine keeps
// (flditem.ts): the slide's number, count and name, the header, footer and date-time of the
// header and footer settings, dates, times, the author and the file name.
import type { XmlElement } from '../core/xmlparse.ts';
import { importDateStyle } from '../draw/XMLNumberStyles.ts';
import { SvxDateFormat, SvxTimeFormat, type SvxFieldData } from '../../../editeng/source/items/flditem.ts';

const textOf = (e: XmlElement): string => e.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
/** An ISO 8601 date-time's or duration's local time as the fields keep it. */
const parseTime = (s: string | undefined): number | undefined => {
  const d = /^PT(\d+)H(\d+)M([\d.]+)S$/.exec(s ?? '');
  if (d) return Date.UTC(1970, 0, 1, Number(d[1]), Number(d[2]), Math.floor(Number(d[3])));
  const m = /^(?:(\d{4})-(\d\d)-(\d\d))?T?(?:(\d\d):(\d\d):(\d\d))?/.exec(s ?? '');
  return m && m[0] ? Date.UTC(Number(m[1] ?? 1970), Number(m[2] ?? 1) - 1, Number(m[3] ?? 1), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)) : undefined;
};

/** The field of an element, or null when it is none of them; fnDataStyle gives a data style by its name. */
export function ImportTextField(e: XmlElement, fnDataStyle: (sName: string | undefined) => XmlElement | undefined): SvxFieldData | null {
  const a = (n: string): string | undefined => e.attrs.get(n);
  const bFixed = a('text:fixed') === 'true';
  switch (e.name) {
    case 'text:page-number': return { eKind: 'page' };
    case 'text:page-count': return { eKind: 'pages' };
    case 'text:page-name':
    case 'loext:page-name': return { eKind: 'pagetitle' };
    case 'presentation:header': return { eKind: 'header' };
    case 'presentation:footer': return { eKind: 'footer' };
    case 'presentation:date-time': return { eKind: 'datetime' };
    case 'text:date':
    case 'text:time': {
      const nFormat = importDateStyle(fnDataStyle(a('style:data-style-name')));
      if (e.name === 'text:date' && !(nFormat !== undefined && !(nFormat & 0x0f))) {
        const nFixDate = bFixed ? parseTime(a('text:date-value')) : undefined;
        return { eKind: 'date', eFormat: ((nFormat ?? 0) & 0x0f || SvxDateFormat.StdSmall) as SvxDateFormat, ...(nFixDate !== undefined ? { nFixDate } : {}) };
      }
      const nFixTime = bFixed ? parseTime(a('text:time-value') ?? a('text:date-value')) : undefined;
      return { eKind: 'time', eFormat: ((nFormat ?? 0) >> 4 || SvxTimeFormat.Standard) as SvxTimeFormat, ...(nFixTime !== undefined ? { nFixTime } : {}) };
    }
    // (a variable author is the document's, whose name the file keeps as the field's text)
    case 'text:author-name': return { eKind: 'author', ...(bFixed ? { aFix: textOf(e) } : {}) };
    case 'text:file-name': return { eKind: 'file', ...(bFixed ? { aFix: textOf(e) } : {}) };
    default: return null;
  }
}
