// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/docprop/docprophandler.cxx reduced
// OOXMLDocPropHandler for docProps/core.xml, docProps/app.xml's TotalTime, Application and
// statistics, and docProps/custom.xml's custom properties (kept as their ODF value type and
// text). The other app.xml elements are not read.
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { convertDateTime, type DateTime, type DocumentStatistic, type SfxDocumentMetaData } from '../../../sfx2/source/doc/SfxDocumentMetaData.ts';

/** GetDateTimeFromW3CDTF: a W3CDTF date, in UTC. */
export function GetDateTimeFromW3CDTF(aChars: string): DateTime {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?)?)?/.exec(aChars);
  if (!m) return { NanoSeconds: 0, Seconds: 0, Minutes: 0, Hours: 0, Day: 0, Month: 0, Year: 0 };
  const n = (i: number) => Number(m[i] ?? 0);
  const dt = { Year: n(1), Month: n(2), Day: n(3), Hours: n(4), Minutes: n(5), Seconds: n(6), NanoSeconds: m[7] ? Number(m[7].slice(0, 9).padEnd(9, '0')) : 0 };
  const tz = m[8];
  if (tz && tz !== 'Z') {
    // convert to UTC time
    const nModif = (Number(tz.slice(1, 3)) * 3600 + Number(tz.slice(4, 6)) * 60) * (tz[0] === '-' ? -1 : 1);
    if (nModif) {
      const d = new Date(Date.UTC(dt.Year, dt.Month - 1, dt.Day, dt.Hours, dt.Minutes, dt.Seconds) - nModif * 1000);
      return { ...dt, Year: d.getUTCFullYear(), Month: d.getUTCMonth() + 1, Day: d.getUTCDate(), Hours: d.getUTCHours(), Minutes: d.getUTCMinutes(), Seconds: d.getUTCSeconds() };
    }
  }
  return dt;
}

/** GetKeywordsSet */
export const GetKeywordsSet = (aChars: string): string[] => (aChars ? aChars.split(/[ ,;:\t]+/) : []);

const textOf = (e: XmlElement): string => e.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');

/** characters() of the core properties' elements. */
export function ReadCoreProperties(m_xDocProp: SfxDocumentMetaData, root: XmlElement): void {
  for (const e of childElements(root)) {
    const aChars = textOf(e), local = e.name.replace(/^.*:/, '');
    switch (local) {
      case 'created': if (aChars) m_xDocProp.setCreationDate(GetDateTimeFromW3CDTF(aChars)); break;
      case 'creator': m_xDocProp.setAuthor(aChars); break;
      case 'description': m_xDocProp.setDescription(aChars); break;
      case 'keywords': m_xDocProp.setKeywords(GetKeywordsSet(aChars)); break;
      case 'language': if (aChars) m_xDocProp.setLanguage(aChars); break;
      case 'lastModifiedBy': m_xDocProp.setModifiedBy(aChars); break;
      case 'lastPrinted': if (aChars) m_xDocProp.setPrintDate(GetDateTimeFromW3CDTF(aChars)); break;
      case 'modified': if (aChars) m_xDocProp.setModificationDate(GetDateTimeFromW3CDTF(aChars)); break;
      case 'revision': { const n = parseInt(aChars, 10); if (n >= 0 && n < 0x8000) m_xDocProp.setEditingCycles(n); break; }
      case 'subject': m_xDocProp.setSubject(m_xDocProp.getSubject() + aChars); break;
      case 'title': m_xDocProp.setTitle(m_xDocProp.getTitle() + aChars); break;
    }
  }
}

export function ReadAppProperties(m_xDocProp: SfxDocumentMetaData, root: XmlElement): void {
  for (const e of childElements(root)) {
    const aChars = textOf(e), local = e.name.replace(/^.*:/, '');
    if (local === 'Application') m_xDocProp.setGenerator(aChars);
    else if (local === 'TotalTime') {
      // The TotalTime is in mins as per ECMA specification.
      const n = parseInt(aChars, 10);
      if (n >= 0 && n * 60 <= 0x7fffffff) m_xDocProp.setEditingDuration(n * 60);
    } else if (local in STATISTICS) UpdateDocStatistic(m_xDocProp, STATISTICS[local as keyof typeof STATISTICS], aChars);
  }
}

/** The extended properties that are statistics, and their names (UpdateDocStatistic's switch). */
const STATISTICS = { Characters: 'NonWhitespaceCharacterCount', CharactersWithSpaces: 'CharacterCount', Pages: 'PageCount', Words: 'WordCount', Paragraphs: 'ParagraphCount' } as const;

/** OOXMLDocPropHandler::UpdateDocStatistic: sets one statistic, keeping the others. */
function UpdateDocStatistic(m_xDocProp: SfxDocumentMetaData, aName: DocumentStatistic, aChars: string): void {
  const aSet = m_xDocProp.getDocumentStatistics();
  aSet.set(aName, parseInt(aChars, 10) || 0);
  m_xDocProp.setDocumentStatistics(aSet);
}

/**
 * OOXMLDocPropHandler for CUSTPR_TOKEN(Properties): each property by its value's type (vt:*),
 * AddCustomProperty unless a property of that name exists; other types are ignored.
 */
export function ReadCustomProperties(m_xDocProp: SfxDocumentMetaData, root: XmlElement): void {
  for (const e of childElements(root)) {
    if (e.name.replace(/^.*:/, '') !== 'property') continue;
    const m_aCustomPropertyName = e.attrs.get('name') ?? '';
    const v = childElements(e)[0];
    if (!m_aCustomPropertyName || !v) continue;
    const aChars = textOf(v);
    let p: { type: string; value: string } | null = null;
    switch (v.name.replace(/^.*:/, '')) {
      case 'bool': p = { type: 'boolean', value: String(aChars === 'true' || aChars === '1') }; break;
      case 'bstr': case 'lpstr': case 'lpwstr':
        // the property has string type
        p = { type: 'string', value: aChars }; break;
      case 'date': case 'filetime': p = { type: 'date', value: convertDateTime(GetDateTimeFromW3CDTF(aChars)) }; break;
      case 'i1': case 'i2': case 'i4': case 'int': case 'i8': p = { type: 'float', value: String(parseInt(aChars, 10) || 0) }; break;
      case 'r4': case 'r8': p = { type: 'float', value: String(parseFloat(aChars) || 0) }; break;
      default:
        // all the other types are ignored;
        break;
    }
    // AddCustomProperty: a property's first value wins.
    if (p && !m_xDocProp.m_aUserDefined.some((u) => u.name === m_aCustomPropertyName)) m_xDocProp.m_aUserDefined.push({ name: m_aCustomPropertyName, ...p });
  }
}
