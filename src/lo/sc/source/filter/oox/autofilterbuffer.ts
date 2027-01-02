// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/autofilterbuffer.cxx reduced
// @upstream sc/source/filter/oox/autofiltercontext.cxx reduced
// @upstream sc/source/ui/unoobj/datauno.cxx partial
// The AutoFilter of a sheet or table (autoFilter with its filterColumn elements): DiscreteFilter
// (filters, filter, dateGroupItem), Top10Filter, ColorFilter, CustomFilter (customFilters, with Excel's
// wildcards turned into 'contains', 'begins with' and regular expressions) and FilterColumn, made
// into the filter fields of the database range (ApiFilterSettings, AutoFilter::finalizeImport) and
// these into its query entries (datauno.cxx's convertUnoToQueryEntry and fillQueryParam, the
// fields offset by the range's first column as ScDatabaseRangeObj::SetQueryParam does).
// ColorFilter takes its colour from the dxf itself, without making a cell style of it.
// Reduced: the sort state (sortState: upstream only keeps a sort by a custom list) is reported as lost; an advanced filter (the 'Criteria' and 'Extract'
// built-in names) is not made; the BIFF12 records are not read.
import { ScRange, type SCTAB } from '../../../inc/address.ts';
import { ScQueryConnect, ScQueryOp } from '../../../inc/global.ts';
import { ScQueryEntry, ScQueryEntryItem } from '../../../inc/queryentry.ts';
import { ScFilterEntries } from '../../../inc/filterentries.ts';
import { ScMF } from '../../../inc/scitems.ts';
import { SearchType } from '../../../../unotools/source/i18n/textsearch.ts';
import { GetInputLineString } from '../../../../svl/source/numbers/zforlist.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDBData } from '../../core/tool/dbdata.ts';
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { attrs, ln, type StylesBuffer } from './stylesbuffer.ts';

/** css::sheet::FilterOperator2 (the operators not in ScQueryOp). */
const EMPTY = 'EMPTY', NOT_EMPTY = 'NOT_EMPTY';
type FilterOperator = ScQueryOp | typeof EMPTY | typeof NOT_EMPTY;

/** css::sheet::FilterFieldValue */
interface FilterFieldValue { FilterType: 'NUMERIC' | 'STRING' | 'DATE' | 'TEXT_COLOR' | 'BACKGROUND_COLOR'; NumericValue: number; StringValue: string; ColorValue?: string }
/** css::sheet::TableFilterField3 */
interface TableFilterField3 { Connection: 'AND' | 'OR'; Field: number; Operator: FilterOperator; Values: FilterFieldValue[] }

/** ApiFilterSettings: the filter fields of a column, and whether they need regular expressions. */
class ApiFilterSettings {
  maFilterFields: TableFilterField3[] = [];
  mobNeedsRegExp: boolean | undefined = undefined;

  appendField(bAnd: boolean, nOperator: FilterOperator, rValue: number | string | [string, boolean][]): void {
    const Values: FilterFieldValue[] = typeof rValue === 'number' ? [{ FilterType: 'NUMERIC', NumericValue: rValue, StringValue: '' }]
      : typeof rValue === 'string' ? [{ FilterType: 'STRING', NumericValue: 0, StringValue: rValue }]
      : rValue.map(([s, bDate]) => ({ FilterType: bDate ? 'DATE' : 'STRING', NumericValue: 0, StringValue: s }));
    this.maFilterFields.push({ Connection: bAnd ? 'AND' : 'OR', Field: 0, Operator: typeof rValue === 'object' ? ScQueryOp.SC_EQUAL : nOperator, Values });
  }

  appendColorField(bAnd: boolean, aColor: string, bIsBackgroundColor: boolean): void {
    this.maFilterFields.push({ Connection: bAnd ? 'AND' : 'OR', Field: 0, Operator: ScQueryOp.SC_EQUAL,
      Values: [{ FilterType: bIsBackgroundColor ? 'BACKGROUND_COLOR' : 'TEXT_COLOR', NumericValue: 0, StringValue: '', ColorValue: aColor }] });
  }
}

function lclGetApiOperatorFromToken(nToken: string): ScQueryOp | null {
  switch (nToken) {
    case 'lessThan': return ScQueryOp.SC_LESS;
    case 'equal': return ScQueryOp.SC_EQUAL;
    case 'lessThanOrEqual': return ScQueryOp.SC_LESS_EQUAL;
    case 'greaterThan': return ScQueryOp.SC_GREATER;
    case 'notEqual': return ScQueryOp.SC_NOT_EQUAL;
    case 'greaterThanOrEqual': return ScQueryOp.SC_GREATER_EQUAL;
  }
  return null;
}

/** Converts wildcard characters '*' and '?' to regular expressions and quotes RE meta characters;
    null when the string has no wildcards. */
function lclConvertWildcardsToRegExp(rValue: string): string | null {
  if (!rValue || (!rValue.includes('*') && !rValue.includes('?'))) return null;
  let aBuffer = '';
  for (const c of rValue) {
    switch (c) {
      case '?': aBuffer += '.'; break;
      case '*': aBuffer += '.*'; break;
      case '\\': case '.': case '|': case '(': case ')': case '^': case '$':
        // quote RE meta characters
        aBuffer += '\\' + c;
        break;
      default: aBuffer += c;
    }
  }
  return aBuffer;
}

const pad2 = (s: string) => (s.length === 1 ? '0' + s : s);

/** The filter settings of a filterColumn's child (DiscreteFilter, Top10Filter, CustomFilter, ColorFilter). */
function importFilterSettings(e: XmlElement, rStyles: StylesBuffer, lost: Set<string>): ApiFilterSettings | null {
  const a = attrs(e);
  const aSettings = new ApiFilterSettings();
  switch (ln(e)) {
    case 'filters': {
      // DiscreteFilter
      const mbShowBlank = a.getBool('blank', false);
      const maValues: [string, boolean][] = [];
      for (const c of childElements(e)) {
        const ca = attrs(c);
        if (ln(c) === 'filter') {
          const aValue = ca.getXString('val', '')!;
          if (aValue) maValues.push([aValue, false]);
        } else if (ln(c) === 'dateGroupItem') {
          // it is just a fallback, we do not need the XML_day as default value,
          // because if the dateGroupItem exists also XML_dateTimeGrouping exists!
          const nToken = ca.getToken('dateTimeGrouping', 'day');
          const order = ['year', 'month', 'day', 'hour', 'minute', 'second'];
          const n = order.indexOf(nToken);
          let aDateValue = '';
          if (n >= 0) {
            aDateValue = ca.getString('year', '')!;
            if (n >= 1) aDateValue += '-' + pad2(ca.getString('month', '')!);
            if (n >= 2) aDateValue += '-' + pad2(ca.getString('day', '')!);
            if (n >= 3) aDateValue += ' ' + pad2(ca.getString('hour', '')!);
            if (n >= 4) aDateValue += ':' + pad2(ca.getString('minute', '')!);
            if (n >= 5) aDateValue += ':' + pad2(ca.getString('second', '')!);
          }
          if (aDateValue) maValues.push([aDateValue, true]);
        }
      }
      // insert all filter values
      aSettings.appendField(true, ScQueryOp.SC_EQUAL, maValues);
      // extra field for 'show empty'
      if (mbShowBlank) aSettings.appendField(false, EMPTY, '');
      /*  Require disabled regular expressions, filter entries may contain
          any RE meta characters. */
      if (maValues.length) aSettings.mobNeedsRegExp = false;
      return aSettings;
    }
    case 'top10': {
      const mfValue = a.getDouble('val', 0.0);
      const mbTop = a.getBool('top', true);
      const mbPercent = a.getBool('percent', false);
      const nOperator = mbTop ? (mbPercent ? ScQueryOp.SC_TOPPERC : ScQueryOp.SC_TOPVAL) : (mbPercent ? ScQueryOp.SC_BOTPERC : ScQueryOp.SC_BOTVAL);
      aSettings.appendField(true, nOperator, mfValue);
      return aSettings;
    }
    case 'customFilters': {
      const mbAnd = a.getBool('and', false);
      for (const c of childElements(e)) {
        if (ln(c) !== 'customFilter') continue;
        const ca = attrs(c);
        const nToken = ca.getToken('operator', 'equal');
        let aValue = ca.getXString('val', '')!.trim();
        // appendCriterion: only a criterion with a value
        if (!(nToken === 'equal' || nToken === 'notEqual' || aValue)) continue;
        // first extract the filter operator
        const nApi = lclGetApiOperatorFromToken(nToken);
        if (nApi === null) continue;
        let nOperator: FilterOperator = nApi;
        let bValidOperator = true;
        // check for 'empty', 'contains', 'begins with', or 'ends with' text filters
        const bEqual = nOperator === ScQueryOp.SC_EQUAL, bNotEqual = nOperator === ScQueryOp.SC_NOT_EQUAL;
        if (bEqual || bNotEqual) {
          if (!aValue) {
            // empty comparison string: create empty/not empty filters
            nOperator = bNotEqual ? NOT_EMPTY : EMPTY;
          } else {
            // compare to something: try to find begins/ends/contains
            const bHasLeadingAsterisk = aValue.startsWith('*');
            aValue = aValue.replace(/^\*+/, '');
            const bHasTrailingAsterisk = aValue.endsWith('*');
            aValue = aValue.replace(/\*+$/, '');
            // just '***' matches everything, do not create a filter field
            bValidOperator = !!aValue;
            if (bValidOperator) {
              if (bHasLeadingAsterisk && bHasTrailingAsterisk) nOperator = bNotEqual ? ScQueryOp.SC_DOES_NOT_CONTAIN : ScQueryOp.SC_CONTAINS;
              else if (bHasLeadingAsterisk) nOperator = bNotEqual ? ScQueryOp.SC_DOES_NOT_END_WITH : ScQueryOp.SC_ENDS_WITH;
              else if (bHasTrailingAsterisk) nOperator = bNotEqual ? ScQueryOp.SC_DOES_NOT_BEGIN_WITH : ScQueryOp.SC_BEGINS_WITH;
              // else: no asterisks, stick to equal/not equal
            }
          }
        }
        if (bValidOperator) {
          // if wildcards are present, require RE mode, otherwise keep don't care state
          const aRegExp = lclConvertWildcardsToRegExp(aValue);
          if (aRegExp !== null) { aValue = aRegExp; aSettings.mobNeedsRegExp = true; }
          // create a new UNO API filter field
          aSettings.appendField(mbAnd, nOperator, aValue);
        }
      }
      return aSettings;
    }
    case 'colorFilter': {
      // When cellColor attribute not found, it means cellColor = true
      // cellColor = 0 (false) -> TextColor
      // cellColor = 1 (true)  -> BackgroundColor
      const mbIsBackgroundColor = a.getBool('cellColor', true);
      const aColor = rStyles.getDxfFilterColor(a.getInteger('dxfId', -1), mbIsBackgroundColor);
      if (aColor === null) { lost.add('Filtering by colour'); return null; }
      aSettings.appendColorField(true, aColor, mbIsBackgroundColor);
      return aSettings;
    }
    case 'dynamicFilter': case 'iconFilter': lost.add('AutoFilter conditions'); return null;
  }
  return null;
}

/** FilterColumn: a filterColumn element. */
interface FilterColumn { mnColId: number; mbHiddenButton: boolean; mbShowButton: boolean; mxSettings: XmlElement | null }
const isButtonHidden = (c: FilterColumn) => !c.mbShowButton || c.mbHiddenButton;

/** AutoFilter: an autoFilter element (AutoFilterContext). */
export class AutoFilter {
  readonly maRange: ScRange | null;
  private readonly maFilterColumns: FilterColumn[] = [];
  constructor(e: XmlElement, convert: (s: string) => ScRange | null, lost: Set<string>) {
    // importAutoFilter
    this.maRange = convert(attrs(e).getString('ref', '')!);
    for (const c of childElements(e)) {
      if (ln(c) === 'filterColumn') {
        const a = attrs(c);
        const mxSettings = childElements(c)[0] ?? null;
        this.maFilterColumns.push({ mnColId: a.getInteger('colId', -1), mbHiddenButton: a.getBool('hiddenButton', false), mbShowButton: a.getBool('showButton', true), mxSettings });
      } else if (ln(c) === 'sortState') {
        // importSortState: upstream keeps only a sort by a custom list
        if (childElements(c).some((s) => attrs(s).getString('customList', ''))) lost.add('Sort settings of database ranges');
      }
    }
  }

  /** AutoFilter::finalizeImport: the filter fields of the columns into the database range. */
  finalizeImport(rDoc: ScDocument, pDBData: ScDBData, rStyles: StylesBuffer, lost: Set<string>): void {
    const aRange = this.maRange!;
    // resulting list of all UNO API filter fields
    const aFilterFields: TableFilterField3[] = [];
    // track if columns require to enable or disable regular expressions
    let obNeedsRegExp: boolean | undefined;
    /*  Track whether the filter fields of the first filter column are
        connected with 'or'. In this case, other filter fields cannot be
        inserted without altering the result of the entire filter, due to
        Calc's precedence for the 'and' connection operator. */
    let bHasOrConnection = false;
    const nStartCol = aRange.aStart.Col(), nRow = aRange.aStart.Row(), nTab = aRange.aStart.Tab();
    const aHiddenButtonIds = new Set(this.maFilterColumns.filter(isButtonHidden).map((c) => c.mnColId));

    // process all filter column objects, exit when 'or' connection exists
    for (const rxFilterColumn of this.maFilterColumns) {
      // FilterColumn::finalizeImport: the filter settings object creates a list of filter fields
      let aSettings = new ApiFilterSettings();
      if (rxFilterColumn.mnColId >= 0 && rxFilterColumn.mxSettings) {
        aSettings = importFilterSettings(rxFilterColumn.mxSettings, rStyles, lost) ?? aSettings;
        // add column index to all filter fields
        for (const f of aSettings.maFilterFields) f.Field = rxFilterColumn.mnColId;
      }
      const rColumnFields = aSettings.maFilterFields;
      if (isButtonHidden(rxFilterColumn)) {
        // In OOXML `colId` attribute is 0-based offset of autofilter range
        const nCol = nStartCol + rxFilterColumn.mnColId;
        /* Autofilter dropdown button can only be drawn on non-overlapped cells: if a column
           belongs to a merged cell and it's the merge master, we skip hiding the button. */
        const nColSpan = rDoc.GetAttr(nCol, nRow, nTab, 'ATTR_MERGE').nColMerge;
        let bSkip = false;
        if (nColSpan > 1) {
          const nLastColId = rxFilterColumn.mnColId + nColSpan - 1;
          if (!aHiddenButtonIds.has(nLastColId)) bSkip = true;
        }
        if (!bSkip) rDoc.RemoveFlagsTab(nCol, nRow, nCol, nRow, nTab, ScMF.Auto);
        else continue;
      }
      /*  Check whether mode for regular expressions is compatible with
          the global mode in obNeedsRegExp. If either one is still in
          don't-care state, all is fine. If both are set, they must be
          equal. */
      const bRegExpCompatible = obNeedsRegExp === undefined || aSettings.mobNeedsRegExp === undefined || obNeedsRegExp === aSettings.mobNeedsRegExp;
      // check whether fields are connected by 'or' (see comments above).
      if (rColumnFields.length >= 2) bHasOrConnection = rColumnFields.slice(1).some((f) => f.Connection === 'OR');
      /*  Skip the column filter, if no filter fields have been created,
          and if the mode for regular expressions of the
          filter column does not fit. */
      if (rColumnFields.length && bRegExpCompatible) {
        /*  Add 'and' connection to the first filter field to connect
            it to the existing filter fields of other columns. */
        rColumnFields[0]!.Connection = 'AND';
        // insert the new filter fields
        aFilterFields.push(...rColumnFields);
        // update the regular expressions mode
        if (aSettings.mobNeedsRegExp !== undefined) obNeedsRegExp = aSettings.mobNeedsRegExp;
      }
      if (bHasOrConnection) break;
    }

    // the filter descriptor: some common properties for the auto filter range
    const aParam = pDBData.GetQueryParam();
    aParam.bCaseSens = false;
    aParam.bDuplicate = true;
    aParam.bByRow = true;
    aParam.bHasHeader = true;
    aParam.bInplace = true;
    // insert all filter fields to the filter descriptor (setFilterFields3, fillQueryParam)
    if (aFilterFields.length) fillQueryParam(aParam, rDoc, aFilterFields, nStartCol);
    // regular expressions
    aParam.eSearchType = obNeedsRegExp ? SearchType.Regexp : SearchType.Normal;
    pDBData.SetQueryParam(aParam);
  }
}

/** datauno.cxx fillQueryParam with convertUnoToQueryEntry, the fields offset by the range's first
    column (ScDatabaseRangeObj::SetQueryParam). */
function fillQueryParam(rParam: ReturnType<ScDBData['GetQueryParam']>, rDoc: ScDocument, aFilterFields: TableFilterField3[], nFieldStart: number): void {
  const nCount = aFilterFields.length;
  rParam.Resize(nCount);
  for (let i = 0; i < nCount; ++i) {
    const rField = aFilterFields[i]!;
    const rEntry = rParam.GetEntry(i);
    rEntry.Clear();
    rEntry.bDoQuery = true;
    rEntry.eConnect = rField.Connection === 'AND' ? ScQueryConnect.SC_AND : ScQueryConnect.SC_OR;
    rEntry.nField = rField.Field + nFieldStart;
    if (rField.Operator === EMPTY) { rEntry.SetQueryByEmpty(); continue; }
    if (rField.Operator === NOT_EMPTY) { rEntry.SetQueryByNonEmpty(); continue; }
    rEntry.eOp = rField.Operator;
    const rItems = rEntry.GetQueryItems();
    rItems.length = 0;
    for (const rVal of rField.Values) {
      const aItem = new ScQueryEntryItem();
      if (rVal.ColorValue !== undefined) {
        aItem.meType = rVal.FilterType === 'TEXT_COLOR' ? ScQueryEntry.ByTextColor : ScQueryEntry.ByBackgroundColor;
        aItem.maColor = rVal.ColorValue;
        rItems.push(aItem);
        continue;
      }
      aItem.meType = rVal.FilterType === 'NUMERIC' ? ScQueryEntry.ByValue : rVal.FilterType === 'DATE' ? ScQueryEntry.ByDate : ScQueryEntry.ByString;
      aItem.mfVal = rVal.NumericValue;
      aItem.maString = rVal.StringValue;
      if (aItem.meType === ScQueryEntry.ByValue) aItem.maString = GetInputLineString(aItem.mfVal, 'General', 'en-US');
      // filter all dates starting with the given date filter YYYY or YYYY-MM and filter all datetimes
      // starting with the given datetime filter YYYY-MM-DD, YYYY-MM-DD HH, or YYYY-MM-DD HH:MM
      if (aItem.meType === ScQueryEntry.ByDate && aItem.maString.length < 19) {
        const aFilterEntries = new ScFilterEntries();
        rDoc.GetFilterEntries(rEntry.nField, rParam.nRow1, rParam.nTab, aFilterEntries);
        for (const rFilter of aFilterEntries) {
          if (rFilter.GetString().startsWith(rVal.StringValue)) {
            const x = aItem.clone();
            x.maString = rFilter.GetString();
            rItems.push(x);
          }
        }
      } else rItems.push(aItem);
    }
  }
  const nParamCount = rParam.GetEntryCount(); // if below eight Param isn't resized
  for (let i = nCount; i < nParamCount; ++i) rParam.GetEntry(i).bDoQuery = false; // reset surplus fields
}

/** AutoFilterBuffer: the AutoFilter of a sheet. */
export class AutoFilterBuffer {
  private readonly maAutoFilters: AutoFilter[] = [];
  createAutoFilter(e: XmlElement, convert: (s: string) => ScRange | null, lost: Set<string>): AutoFilter {
    const x = new AutoFilter(e, convert, lost);
    this.maAutoFilters.push(x);
    return x;
  }

  /** AutoFilterBuffer::finalizeImport: an anonymous sheet database range with the filter. */
  finalizeImport(rDoc: ScDocument, nSheet: SCTAB, rStyles: StylesBuffer, lost: Set<string>, createDBData: (r: ScRange) => ScDBData | null): void {
    if (!this.maAutoFilters.length) return;
    const xAutoFilter = this.maAutoFilters[0]!;
    if (!xAutoFilter.maRange) return;
    // createDatabaseObject: createUnnamedDatabaseRangeObject
    const aRange = new ScRange(xAutoFilter.maRange.aStart.Col(), xAutoFilter.maRange.aStart.Row(), nSheet, xAutoFilter.maRange.aEnd.Col(), xAutoFilter.maRange.aEnd.Row(), nSheet);
    const pDBData = createDBData(aRange);
    if (!pDBData) return;
    this.finalizeDBImport(rDoc, pDBData, rStyles, lost);
  }

  /** finalizeImport( rxDatabaseRange ): the AutoFilter property enables the drop-down buttons. */
  finalizeDBImport(rDoc: ScDocument, pDBData: ScDBData, rStyles: StylesBuffer, lost: Set<string>): boolean {
    // Excel expects not more than one auto filter per sheet or table: stick to the last
    const pAutoFilter = this.maAutoFilters[this.maAutoFilters.length - 1];
    if (!pAutoFilter?.maRange) return false;
    pDBData.SetAutoFilter(true);
    const r = pDBData.GetArea();
    rDoc.ApplyFlagsTab(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aStart.Row(), r.aStart.Tab(), ScMF.Auto);
    pAutoFilter.finalizeImport(rDoc, pDBData, rStyles, lost);
    return true;
  }
}
