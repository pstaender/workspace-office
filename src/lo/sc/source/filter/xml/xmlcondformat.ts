// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/xml/xmlcondformat.cxx reduced
// @upstream sc/source/filter/xml/xmlexprt.cxx partial
// Conditional formats in ODF (calcext:conditional-formats, a child of table:table): the
// calcext:condition entries read into ScCondFormatEntry (ScXMLConditionalFormatContext,
// ScXMLCondContext, GetConditionData), colour scales, data bars, icon sets and date conditions
// (ScXMLColorScaleFormatContext, ScXMLDataBarFormatContext, ScXMLIconSetFormatContext,
// ScXMLDateContext), and written from them (ScXMLExport::ExportConditionalFormat). As upstream,
// an icon set's show-value is read inverted and written on its first entry, so it is not kept.
// Reduced: the base cell address is resolved at once (not through SetSrcString); the cached
// formats and the merging of equal formats into one (ScXMLConditionalFormatsContext's cache) are
// left out.
import { childElements, escapeXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ScAddress, type SCTAB } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { ScCondDateFormatEntry, ScCondFormatDateType, ScCondFormatEntry, ScConditionMode, ScConditionalFormat, ScFormatEntryType } from '../../core/data/conditio.ts';
import {
  COL_LIGHTRED, ScAxisPosition, ScColorScaleEntry, ScColorScaleEntryType, ScColorScaleFormat, ScDataBarFormat, ScDataBarFormatData, ScIconSetFormat,
  ScIconSetFormatData, ScIconSetType,
} from '../../core/data/colorscale.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScRangeStringConverter } from '../../core/tool/rangeutl.ts';

/** The expression up to cEndChar outside quotes and parentheses (ScXMLConditionHelper::getExpression). */
function getExpression(s: string, nStart: number, cEndChar: string): { aExp: string; nEnd: number } {
  let nDepth = 0;
  let i = nStart;
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '"' || ch === '\'') {
      const q = ch;
      i++;
      while (i < s.length && !(s[i] === q && s[i + 1] !== q)) i += s[i] === q ? 2 : 1;
    } else if (ch === '(' || ch === '[') nDepth++;
    else if (ch === ')' || ch === ']') {
      if (nDepth === 0 && ch === cEndChar) break;
      nDepth--;
    } else if (nDepth === 0 && ch === cEndChar) break;
    i++;
  }
  if (i >= s.length) return { aExp: '', nEnd: i };
  return { aExp: s.slice(nStart, i).trim(), nEnd: i + 1 };
}

/** The condition of a calcext:value (GetConditionData). */
export function GetConditionData(rValue: string): { eMode: ScConditionMode; rExpr1: string; rExpr2: string } {
  let eMode: ScConditionMode = ScConditionMode.NONE;
  let rExpr1 = '';
  let rExpr2 = '';
  const two = (n: number) => {
    const a = getExpression(rValue, n, ',');
    rExpr1 = a.aExp;
    rExpr2 = getExpression(rValue, a.nEnd, ')').aExp;
  };
  const one = (n: number) => { rExpr1 = getExpression(rValue, n, ')').aExp; };
  if (rValue.startsWith('unique')) eMode = ScConditionMode.NotDuplicate;
  else if (rValue.startsWith('duplicate')) eMode = ScConditionMode.Duplicate;
  else if (rValue.startsWith('between')) { two(8); eMode = ScConditionMode.Between; }
  else if (rValue.startsWith('not-between')) { two(12); eMode = ScConditionMode.NotBetween; }
  else if (rValue.startsWith('<=')) { rExpr1 = rValue.slice(2); eMode = ScConditionMode.EqLess; }
  else if (rValue.startsWith('>=')) { rExpr1 = rValue.slice(2); eMode = ScConditionMode.EqGreater; }
  else if (rValue.startsWith('!=')) { rExpr1 = rValue.slice(2); eMode = ScConditionMode.NotEqual; }
  else if (rValue.startsWith('<')) { rExpr1 = rValue.slice(1); eMode = ScConditionMode.Less; }
  else if (rValue.startsWith('=')) { rExpr1 = rValue.slice(1); eMode = ScConditionMode.Equal; }
  else if (rValue.startsWith('>')) { rExpr1 = rValue.slice(1); eMode = ScConditionMode.Greater; }
  else if (rValue.startsWith('formula-is')) { one(11); eMode = ScConditionMode.Direct; }
  else if (rValue.startsWith('top-elements')) { one(13); eMode = ScConditionMode.Top10; }
  else if (rValue.startsWith('bottom-elements')) { one(16); eMode = ScConditionMode.Bottom10; }
  else if (rValue.startsWith('top-percent')) { one(12); eMode = ScConditionMode.TopPercent; }
  else if (rValue.startsWith('bottom-percent')) { one(15); eMode = ScConditionMode.BottomPercent; }
  else if (rValue.startsWith('above-average')) eMode = ScConditionMode.AboveAverage;
  else if (rValue.startsWith('below-average')) eMode = ScConditionMode.BelowAverage;
  else if (rValue.startsWith('above-equal-average')) eMode = ScConditionMode.AboveEqualAverage;
  else if (rValue.startsWith('below-equal-average')) eMode = ScConditionMode.BelowEqualAverage;
  else if (rValue.startsWith('is-error')) eMode = ScConditionMode.Error;
  else if (rValue.startsWith('is-no-error')) eMode = ScConditionMode.NoError;
  else if (rValue.startsWith('begins-with')) { eMode = ScConditionMode.BeginsWith; one(12); }
  else if (rValue.startsWith('ends-with')) { eMode = ScConditionMode.EndsWith; one(10); }
  else if (rValue.startsWith('contains-text')) { eMode = ScConditionMode.ContainsText; one(14); }
  else if (rValue.startsWith('not-contains-text')) { eMode = ScConditionMode.NotContainsText; one(18); }
  else eMode = ScConditionMode.NONE;
  return { eMode, rExpr1, rExpr2 };
}

const { COLORSCALE_AUTO, COLORSCALE_MIN, COLORSCALE_MAX, COLORSCALE_PERCENTILE, COLORSCALE_VALUE, COLORSCALE_PERCENT, COLORSCALE_FORMULA } = ScColorScaleEntryType;

/** sax::Converter::convertColor: '#rrggbb' (black for anything else). */
const convertColor = (s: string): string => (/^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : '#000000');
/** sax::Converter::convertBool */
const convertBool = (s: string, bDefault: boolean): boolean => (s === 'true' ? true : s === 'false' ? false : bDefault);
/** sax::Converter::convertDouble */
const convertDouble = (s: string): number => { const n = Number(s); return Number.isFinite(n) ? n : 0; };
/** OUString::number(double) */
const OUStringNumber = (n: number): string => String(n).replace(/e\+?/, 'E');

function setColorEntryType(rType: string, pEntry: ScColorScaleEntry, rFormula: string, rDoc: ScDocument, nTab: SCTAB): void {
  if (rType === 'minimum') pEntry.SetType(COLORSCALE_MIN);
  else if (rType === 'maximum') pEntry.SetType(COLORSCALE_MAX);
  else if (rType === 'percentile') pEntry.SetType(COLORSCALE_PERCENTILE);
  else if (rType === 'percent') pEntry.SetType(COLORSCALE_PERCENT);
  else if (rType === 'formula') {
    pEntry.SetType(COLORSCALE_FORMULA);
    //position does not matter, only table is important
    pEntry.SetFormula(rFormula, rDoc, new ScAddress(0, 0, nTab), FormulaGrammar.GRAM_ODFF);
  } else if (rType === 'auto-minimum') pEntry.SetType(COLORSCALE_AUTO);
  else if (rType === 'auto-maximum') pEntry.SetType(COLORSCALE_AUTO);
}

/** ScXMLColorScaleFormatEntryContext */
function ColorScaleFormatEntry(k: XmlElement, rDoc: ScDocument, nTab: SCTAB): ScColorScaleEntry {
  const sType = k.attrs.get('calcext:type') ?? '';
  const sVal = k.attrs.get('calcext:value') ?? '';
  const aColor = convertColor(k.attrs.get('calcext:color') ?? '');
  const nVal = sVal ? convertDouble(sVal) : 0;
  const pFormatEntry = new ScColorScaleEntry(nVal, aColor);
  setColorEntryType(sType, pFormatEntry, sVal, rDoc, nTab);
  return pFormatEntry;
}

/** ScXMLFormattingEntryContext */
function FormattingEntry(k: XmlElement, rDoc: ScDocument, nTab: SCTAB): ScColorScaleEntry {
  const sType = k.attrs.get('calcext:type') ?? '';
  const sVal = k.attrs.get('calcext:value') ?? '';
  let eMode: ScConditionMode = ScConditionMode.EqGreater;
  const sGreaterEqual = k.attrs.get('calcext:greater-equal');
  if (sGreaterEqual !== undefined) eMode = sGreaterEqual === 'true' ? eMode : ScConditionMode.Greater;
  const nVal = sVal ? convertDouble(sVal) : 0;
  const pColorScaleEntry = new ScColorScaleEntry(nVal, '#000000');
  setColorEntryType(sType, pColorScaleEntry, sVal, rDoc, nTab);
  pColorScaleEntry.SetMode(eMode);
  return pColorScaleEntry;
}

/** ScXMLDataBarFormatContext */
function DataBarFormat(e: XmlElement, rDoc: ScDocument, nTab: SCTAB): ScDataBarFormat {
  const a = (n: string) => e.attrs.get(`calcext:${n}`) ?? '';
  const sPositiveColor = a('positive-color'), sNegativeColor = a('negative-color'), sGradient = a('gradient'), sAxisPosition = a('axis-position');
  const sShowValue = a('show-value'), sAxisColor = a('axis-color'), sMinLength = a('min-length'), sMaxLength = a('max-length');

  const pDataBarFormat = new ScDataBarFormat(rDoc);
  const mpFormatData = new ScDataBarFormatData();
  pDataBarFormat.SetDataBarData(mpFormatData);
  if (sGradient) mpFormatData.mbGradient = convertBool(sGradient, true);

  if (sPositiveColor) mpFormatData.maPositiveColor = convertColor(sPositiveColor);

  if (sNegativeColor) {
    // we might check here for 0xff0000 and don't write it
    mpFormatData.mxNegativeColor = convertColor(sNegativeColor);
  } else mpFormatData.mbNeg = false;

  if (sAxisPosition) {
    if (sAxisPosition === 'middle') mpFormatData.meAxisPosition = ScAxisPosition.MIDDLE;
    else if (sAxisPosition === 'none') mpFormatData.meAxisPosition = ScAxisPosition.NONE;
  }

  if (sAxisColor) mpFormatData.maAxisColor = convertColor(sAxisColor);

  if (sShowValue) mpFormatData.mbOnlyBar = !convertBool(sShowValue, true);

  if (sMinLength) mpFormatData.mnMinLength = convertDouble(sMinLength);

  if (sMaxLength) {
    let nVal = convertDouble(sMaxLength);
    if (nVal === 0.0) nVal = 100.0;
    mpFormatData.mnMaxLength = nVal;
  }

  let mnIndex = 0;
  for (const k of childElements(e)) {
    if (k.name !== 'calcext:formatting-entry' && k.name !== 'calcext:data-bar-entry') continue;
    const pEntry = FormattingEntry(k, rDoc, nTab);
    if (mnIndex === 0) mpFormatData.mpLowerLimit = pEntry;
    else if (mnIndex === 1) mpFormatData.mpUpperLimit = pEntry;
    // data bars only support 2 entries
    ++mnIndex;
  }
  return pDataBarFormat;
}

/** ScXMLIconSetFormatContext */
function IconSetFormat(e: XmlElement, rDoc: ScDocument, nTab: SCTAB): ScIconSetFormat {
  const aIconSetType = e.attrs.get('calcext:icon-set-type') ?? '';
  const sShowValue = e.attrs.get('calcext:show-value') ?? '';
  let eType: ScIconSetType = ScIconSetType.IconSet_3Arrows;
  for (const pMap of ScIconSetFormat.g_IconSetMap) {
    if (pMap.aName === aIconSetType) {
      eType = pMap.eType;
      break;
    }
  }
  const pIconSetFormat = new ScIconSetFormat(rDoc);
  const pIconSetFormatData = new ScIconSetFormatData();

  if (sShowValue) pIconSetFormatData.mbShowValue = !convertBool(sShowValue, true);

  pIconSetFormatData.eIconSetType = eType;
  for (const k of childElements(e)) {
    if (k.name === 'calcext:formatting-entry') pIconSetFormatData.m_Entries.push(FormattingEntry(k, rDoc, nTab));
  }
  pIconSetFormat.SetIconSetData(pIconSetFormatData);
  return pIconSetFormat;
}

const DATE_TYPES: [string, ScCondFormatDateType][] = [
  ['today', ScCondFormatDateType.TODAY], ['yesterday', ScCondFormatDateType.YESTERDAY], ['tomorrow', ScCondFormatDateType.TOMORROW],
  ['last-7-days', ScCondFormatDateType.LAST7DAYS], ['this-week', ScCondFormatDateType.THISWEEK], ['last-week', ScCondFormatDateType.LASTWEEK],
  ['next-week', ScCondFormatDateType.NEXTWEEK], ['this-month', ScCondFormatDateType.THISMONTH], ['last-month', ScCondFormatDateType.LASTMONTH],
  ['next-month', ScCondFormatDateType.NEXTMONTH], ['this-year', ScCondFormatDateType.THISYEAR], ['last-year', ScCondFormatDateType.LASTYEAR],
  ['next-year', ScCondFormatDateType.NEXTYEAR],
];
/** getDateFromString */
const getDateFromString = (rString: string): ScCondFormatDateType => DATE_TYPES.find(([s]) => s === rString)?.[1] ?? ScCondFormatDateType.TODAY;
/** getDateStringForType */
const getDateStringForType = (eType: ScCondFormatDateType): string => DATE_TYPES.find(([, t]) => t === eType)?.[0] ?? '';

/** getCondFormatEntryType */
function getCondFormatEntryType(rEntry: ScColorScaleEntry, bFirst = true): string {
  switch (rEntry.GetType()) {
    case COLORSCALE_MIN: return 'minimum';
    case COLORSCALE_MAX: return 'maximum';
    case COLORSCALE_PERCENT: return 'percent';
    case COLORSCALE_PERCENTILE: return 'percentile';
    case COLORSCALE_FORMULA: return 'formula';
    case COLORSCALE_VALUE: return 'number';
    case COLORSCALE_AUTO:
      // only important for data bars
      if (bFirst) return 'auto-minimum';
      else return 'auto-maximum';
  }
  return '';
}

/** An entry's calcext:value: its formula or its value. */
const entryValue = (rEntry: ScColorScaleEntry): string => (rEntry.GetType() === COLORSCALE_FORMULA ? rEntry.GetFormula(FormulaGrammar.GRAM_ODFF) : OUStringNumber(rEntry.GetValue()));

/** Read the calcext:conditional-formats of a sheet into its list, with the keys on the cells
    (ScXMLConditionalFormatsContext). Call once the sheets and the styles exist. */
export function ImportConditionalFormats(rDoc: ScDocument, e: XmlElement, nTab: SCTAB, lost: Set<string>, ProgrammaticToDisplayName: (s: string) => string): void {
  for (const f of childElements(e)) {
    if (f.name !== 'calcext:conditional-format') continue;
    const aRanges = new ScRangeList();
    for (const r of ScRangeStringConverter.GetRangeListFromString(f.attrs.get('calcext:target-range-address') ?? '', rDoc)) aRanges.push_back(r);
    if (aRanges.empty()) continue;
    const pFormat = new ScConditionalFormat(0, rDoc);
    for (const k of childElements(f)) {
      if (k.name === 'calcext:color-scale') {
        const pColorScaleFormat = new ScColorScaleFormat(rDoc);
        for (const c of childElements(k)) if (c.name === 'calcext:color-scale-entry') pColorScaleFormat.AddEntry(ColorScaleFormatEntry(c, rDoc, nTab));
        pFormat.AddEntry(pColorScaleFormat);
        continue;
      }
      if (k.name === 'calcext:data-bar') { pFormat.AddEntry(DataBarFormat(k, rDoc, nTab)); continue; }
      if (k.name === 'calcext:icon-set') { pFormat.AddEntry(IconSetFormat(k, rDoc, nTab)); continue; }
      if (k.name === 'calcext:date-is') {
        const pFormatEntry = new ScCondDateFormatEntry(rDoc);
        pFormatEntry.SetStyleName(ProgrammaticToDisplayName(k.attrs.get('calcext:style') ?? ''));
        pFormatEntry.SetDateType(getDateFromString(k.attrs.get('calcext:date') ?? ''));
        pFormat.AddEntry(pFormatEntry);
        continue;
      }
      if (k.name !== 'calcext:condition') continue;
      const sExpression = k.attrs.get('calcext:value') ?? '';
      const sStyle = ProgrammaticToDisplayName(k.attrs.get('calcext:apply-style-name') ?? '');
      const sAddress = k.attrs.get('calcext:base-cell-address') ?? '';
      const { eMode, rExpr1, rExpr2 } = GetConditionData(sExpression);
      if (eMode === ScConditionMode.NONE) { lost.add('Conditional formatting'); continue; }
      const aSrcPos = ScRangeStringConverter.GetAddressFromString(sAddress, rDoc) ?? aRanges.front().aStart.clone();
      pFormat.AddEntry(new ScCondFormatEntry(eMode, rExpr1, rExpr2, rDoc, aSrcPos, sStyle, FormulaGrammar.GRAM_ODFF, FormulaGrammar.GRAM_ODFF));
    }
    if (pFormat.IsEmpty()) continue;
    pFormat.SetRange(aRanges);
    const nIndex = rDoc.AddCondFormat(pFormat, nTab);
    rDoc.AddCondFormatData(aRanges, nTab, nIndex);
  }
}

/** The calcext:conditional-formats of a sheet (ScXMLExport::ExportConditionalFormat), '' without. */
export function ExportConditionalFormat(rDoc: ScDocument, nTab: SCTAB, EncodeStyleName: (s: string) => string): string {
  const attr = (n: string, v: string) => ` calcext:${n}="${escapeXml(v)}"`;
  const pCondFormatList = rDoc.GetCondFormList(nTab);
  if (!pCondFormatList || !pCondFormatList.size()) return '';
  let s = '<calcext:conditional-formats>';
  for (const rxCondFormat of pCondFormatList) {
    const sRanges = ScRangeStringConverter.GetStringFromRangeList([...rxCondFormat.GetRange()], rDoc);
    s += `<calcext:conditional-format calcext:target-range-address="${escapeXml(sRanges)}">`;
    for (let i = 0; i < rxCondFormat.size(); ++i) {
      const pFormatEntry = rxCondFormat.GetEntry(i)!;
      if (pFormatEntry.GetType() === ScFormatEntryType.Colorscale) {
        s += '<calcext:color-scale>';
        for (const rxItem of pFormatEntry as ScColorScaleFormat) {
          s += `<calcext:color-scale-entry${attr('value', entryValue(rxItem))}${attr('type', getCondFormatEntryType(rxItem))}${attr('color', rxItem.GetColor())}/>`;
        }
        s += '</calcext:color-scale>';
        continue;
      }
      if (pFormatEntry.GetType() === ScFormatEntryType.Databar) {
        const pFormatData = (pFormatEntry as ScDataBarFormat).GetDataBarData();
        let a = '';
        if (!pFormatData.mbGradient) a += attr('gradient', 'false');
        if (pFormatData.mbOnlyBar) a += attr('show-value', 'false');
        if (pFormatData.mnMinLength !== 0.0) a += attr('min-length', OUStringNumber(pFormatData.mnMinLength));
        if (pFormatData.mnMaxLength !== 0.0) a += attr('max-length', OUStringNumber(pFormatData.mnMaxLength));
        if (pFormatData.mbNeg) a += attr('negative-color', pFormatData.mxNegativeColor ?? COL_LIGHTRED);
        if (pFormatData.meAxisPosition !== ScAxisPosition.AUTOMATIC) a += attr('axis-position', pFormatData.meAxisPosition === ScAxisPosition.NONE ? 'none' : 'middle');
        a += attr('positive-color', pFormatData.maPositiveColor);
        a += attr('axis-color', pFormatData.maAxisColor);
        s += `<calcext:data-bar${a}>`;
        s += `<calcext:formatting-entry${attr('value', entryValue(pFormatData.mpLowerLimit))}${attr('type', getCondFormatEntryType(pFormatData.mpLowerLimit))}/>`;
        s += `<calcext:formatting-entry${attr('value', entryValue(pFormatData.mpUpperLimit))}${attr('type', getCondFormatEntryType(pFormatData.mpUpperLimit, false))}/>`;
        s += '</calcext:data-bar>';
        continue;
      }
      if (pFormatEntry.GetType() === ScFormatEntryType.Iconset) {
        const rIconSet = pFormatEntry as ScIconSetFormat;
        const pData = rIconSet.GetIconSetData();
        let a = attr('icon-set-type', ScIconSetFormat.getIconSetName(pData.eIconSetType));
        if (pData.mbCustom) a += attr('custom', 'true');
        s += `<calcext:icon-set${a}>`;
        if (pData.mbCustom) {
          for (const [rType, rIndex] of pData.maCustomVector) s += `<calcext:custom-iconset${attr('custom-iconset-name', ScIconSetFormat.getIconSetName(rType))}${attr('custom-iconset-index', String(rIndex))}/>`;
        }
        // upstream adds show-value after opening the icon set: it goes on the first entry
        let aPending = pData.mbShowValue ? '' : attr('show-value', 'false');
        for (const it of rIconSet) {
          let e = aPending + attr('value', entryValue(it));
          aPending = '';
          if (it.GetMode() !== ScConditionMode.EqGreater) e += attr('greater-equal', 'false');
          e += attr('type', getCondFormatEntryType(it));
          s += `<calcext:formatting-entry${e}/>`;
        }
        s += '</calcext:icon-set>';
        continue;
      }
      if (pFormatEntry.GetType() === ScFormatEntryType.Date) {
        const rDateFormat = pFormatEntry as ScCondDateFormatEntry;
        s += `<calcext:date-is${attr('style', EncodeStyleName(rDateFormat.GetStyleName()))}${attr('date', getDateStringForType(rDateFormat.GetDateType()))}/>`;
        continue;
      }
      if (!(pFormatEntry instanceof ScCondFormatEntry)) continue;
      const pEntry = pFormatEntry;
      const aPos = pEntry.GetSrcPos();
      const x = (n: 0 | 1) => pEntry.GetExpression(aPos, n, FormulaGrammar.GRAM_ODFF);
      let aCond = '';
      switch (pEntry.GetOperation()) {
        case ScConditionMode.Equal: aCond = '=' + x(0); break;
        case ScConditionMode.Less: aCond = '<' + x(0); break;
        case ScConditionMode.Greater: aCond = '>' + x(0); break;
        case ScConditionMode.EqLess: aCond = '<=' + x(0); break;
        case ScConditionMode.EqGreater: aCond = '>=' + x(0); break;
        case ScConditionMode.NotEqual: aCond = '!=' + x(0); break;
        case ScConditionMode.Between: aCond = `between(${x(0)},${x(1)})`; break;
        case ScConditionMode.NotBetween: aCond = `not-between(${x(0)},${x(1)})`; break;
        case ScConditionMode.Duplicate: aCond = 'duplicate'; break;
        case ScConditionMode.NotDuplicate: aCond = 'unique'; break;
        case ScConditionMode.Direct: aCond = `formula-is(${x(0)})`; break;
        case ScConditionMode.Top10: aCond = `top-elements(${x(0)})`; break;
        case ScConditionMode.Bottom10: aCond = `bottom-elements(${x(0)})`; break;
        case ScConditionMode.TopPercent: aCond = `top-percent(${x(0)})`; break;
        case ScConditionMode.BottomPercent: aCond = `bottom-percent(${x(0)})`; break;
        case ScConditionMode.AboveAverage: aCond = 'above-average'; break;
        case ScConditionMode.BelowAverage: aCond = 'below-average'; break;
        case ScConditionMode.AboveEqualAverage: aCond = 'above-equal-average'; break;
        case ScConditionMode.BelowEqualAverage: aCond = 'below-equal-average'; break;
        case ScConditionMode.Error: aCond = 'is-error'; break;
        case ScConditionMode.NoError: aCond = 'is-no-error'; break;
        case ScConditionMode.BeginsWith: aCond = `begins-with(${x(0)})`; break;
        case ScConditionMode.EndsWith: aCond = `ends-with(${x(0)})`; break;
        case ScConditionMode.ContainsText: aCond = `contains-text(${x(0)})`; break;
        case ScConditionMode.NotContainsText: aCond = `not-contains-text(${x(0)})`; break;
        default: continue; // unimplemented conditional format export
      }
      s += `<calcext:condition calcext:apply-style-name="${escapeXml(EncodeStyleName(pEntry.GetStyle()))}" calcext:value="${escapeXml(aCond)}" calcext:base-cell-address="${escapeXml(ScRangeStringConverter.GetStringFromAddress(aPos, rDoc))}"/>`;
    }
    s += '</calcext:conditional-format>';
  }
  return s + '</calcext:conditional-formats>';
}
