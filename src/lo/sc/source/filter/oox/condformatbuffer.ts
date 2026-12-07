// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/condformatbuffer.cxx reduced
// @upstream sc/source/filter/oox/condformatcontext.cxx reduced
// @upstream sc/source/filter/oox/extlstcontext.cxx partial
// Conditional formatting of a worksheet (conditionalFormatting with its cfRule elements):
// CondFormatRule (importCfRule, appendFormula, finalizeImport), CondFormat (the rules of a range
// list by priority) and CondFormatBuffer (deduplicateCondFormats, the formats sorted by their first
// priority, finalizeImport). A rule applies the cell style of its dxf (StylesBuffer::createDxfStyle).
// Colour scales, data bars and icon sets (ColorScaleRule, DataBarRule, IconSetRule with
// importOOXColor) and time period rules; in the x14 extension list (ExtConditionalFormattingContext,
// ExtCfRuleContext, ExtCfDataBarRule, ExtLstLocalContext) the data bar extensions, icon sets and
// cellIs, text and expression rules.
// Reduced: the formulas are kept as strings in the OOXML grammar; the BIFF12 records are not read.
// An extension rule's x14:dxf is its own (upstream counts them per sheet in gnStyleIdx but keeps
// them per workbook, so a second sheet's rules would take the first's).
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ScAddress, type ScRange } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { ScCondDateFormatEntry, ScCondFormatDateType, ScCondFormatEntry, ScConditionMode, ScConditionalFormat, type ScFormatEntry } from '../../core/data/conditio.ts';
import {
  ScAxisPosition, ScColorScaleEntry, ScColorScaleEntryType, ScColorScaleFormat, ScDataBarFormat, ScDataBarFormatData, ScIconSetFormat, ScIconSetFormatData,
  ScIconSetType,
} from '../../core/data/colorscale.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScTokenArray } from '../../core/tool/token.ts';
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import type { AttributeList } from '../../../../oox/source/helper/attributelist.ts';
import { ScColToAlpha } from '../../../inc/address.ts';
import { applyTint, attrs, hex6, kids, ln, spnDefColors8, XlsColor, type StylesBuffer } from './stylesbuffer.ts';

/** CondFormatRuleModel */
interface CondFormatRuleModel {
  maFormulas: string[];
  maText: string;
  mnPriority: number;
  mnType: string;
  mnOperator: string;
  mnTimePeriod: string;
  mnRank: number;
  mnStdDev: number;
  mnDxfId: number;
  mbStopIfTrue: boolean;
  mbBottom: boolean;
  mbPercent: boolean;
  mbAboveAverage: boolean;
  mbEqualAverage: boolean;
}

/** CondFormatBuffer::convertToInternalOperator */
export function convertToInternalOperator(nToken: string): ScConditionMode {
  switch (nToken) {
    case 'between': return ScConditionMode.Between;
    case 'equal': return ScConditionMode.Equal;
    case 'greaterThan': return ScConditionMode.Greater;
    case 'greaterThanOrEqual': return ScConditionMode.EqGreater;
    case 'lessThan': return ScConditionMode.Less;
    case 'lessThanOrEqual': return ScConditionMode.EqLess;
    case 'notBetween': return ScConditionMode.NotBetween;
    case 'notEqual': return ScConditionMode.NotEqual;
    case 'duplicateValues': return ScConditionMode.Duplicate;
    case 'uniqueValues': return ScConditionMode.NotDuplicate;
  }
  return ScConditionMode.NONE;
}

/** isValue: the whole (untrimmed) string is a number. */
function isValue(rStr: string): number | null {
  const t = rStr.trim();
  if (t.length !== rStr.length) return null;
  if (t === '') return 0;
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : null;
}

/** ColorScaleRuleModelEntry */
interface ColorScaleRuleModelEntry {
  maColor: string; mnVal: number; maFormula: string;
  mbMin: boolean; mbMax: boolean; mbPercent: boolean; mbPercentile: boolean; mbNum: boolean; meMode: ScConditionMode;
}
const newColorScaleRuleModelEntry = (): ColorScaleRuleModelEntry => ({
  maColor: '#000000', mnVal: 0, maFormula: '', mbMin: false, mbMax: false, mbPercent: false, mbPercentile: false, mbNum: false, meMode: ScConditionMode.EqGreater,
});

function SetCfvoData(pEntry: ColorScaleRuleModelEntry, rAttribs: AttributeList): void {
  const aType = rAttribs.getString('type', '')!;
  const aVal = rAttribs.getString('val', '')!;
  const aGreaterThanOrEqual = rAttribs.getString('gte', '')!;

  if (aGreaterThanOrEqual) {
    if (aGreaterThanOrEqual !== 'true' && aGreaterThanOrEqual !== '1') pEntry.meMode = ScConditionMode.Greater;
  }

  if (aVal !== '""') {
    const nVal = isValue(aVal);
    if (nVal === null || aType === 'formula') pEntry.maFormula = aVal;
    else pEntry.mnVal = nVal;
  }

  if (aType === 'num') pEntry.mbNum = true;
  else if (aType === 'min') pEntry.mbMin = true;
  else if (aType === 'max') pEntry.mbMax = true;
  else if (aType === 'percent') pEntry.mbPercent = true;
  else if (aType === 'percentile') pEntry.mbPercentile = true;
}

// https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.indexedcolors?view=openxml-2.8.1
const IndexedColors: readonly number[] = [...spnDefColors8, 0x000000 /* System Foreground ? */, 0x000000 /* System Background ? */];

function importOOXColor(rAttribs: AttributeList, rStyles: StylesBuffer): string {
  let nColor = '#000000';
  if (rAttribs.hasAttribute('rgb')) nColor = hex6(rAttribs.getIntegerHex('rgb', 0xffffffff));
  else if (rAttribs.hasAttribute('theme')) {
    let nThemeIndex = rAttribs.getInteger('theme', 0);

    // Excel has a bug in the mapping of index 0, 1, 2 and 3.
    if (nThemeIndex === 0) nThemeIndex = 1;
    else if (nThemeIndex === 1) nThemeIndex = 0;
    else if (nThemeIndex === 2) nThemeIndex = 3;
    else if (nThemeIndex === 3) nThemeIndex = 2;

    // ThemeBuffer::getColorByIndex (the scheme in document order: dk1, lt1, dk2, lt2, ...)
    const aTheme = new XlsColor();
    aTheme.setTheme([1, 0, 3, 2][nThemeIndex] ?? nThemeIndex);
    nColor = rStyles.getColor(aTheme, '#ffffff') ?? '#ffffff';
  } else if (rAttribs.hasAttribute('indexed')) {
    const nIndexed = rAttribs.getInteger('indexed', 0);
    if (nIndexed >= 0 && nIndexed < IndexedColors.length) nColor = hex6(IndexedColors[nIndexed]!);
  }

  const nTint = rAttribs.getDouble('tint', 0.0);
  return nTint !== 0.0 ? applyTint(nColor, nTint) : nColor;
}

function ConvertToModel(rEntry: ColorScaleRuleModelEntry, rDoc: ScDocument, rAddr: ScAddress): ScColorScaleEntry {
  const pEntry = new ScColorScaleEntry(rEntry.mnVal, rEntry.maColor);

  if (rEntry.mbMin) pEntry.SetType(ScColorScaleEntryType.COLORSCALE_MIN);
  if (rEntry.mbMax) pEntry.SetType(ScColorScaleEntryType.COLORSCALE_MAX);
  if (rEntry.mbPercent) pEntry.SetType(ScColorScaleEntryType.COLORSCALE_PERCENT);
  if (rEntry.mbPercentile) pEntry.SetType(ScColorScaleEntryType.COLORSCALE_PERCENTILE);
  if (rEntry.mbNum) pEntry.SetType(ScColorScaleEntryType.COLORSCALE_VALUE);

  if (rEntry.maFormula) {
    pEntry.SetType(ScColorScaleEntryType.COLORSCALE_FORMULA);
    pEntry.SetFormula(rEntry.maFormula, rDoc, rAddr, FormulaGrammar.GRAM_ENGLISH_XL_A1);
  }

  pEntry.SetMode(rEntry.meMode);

  return pEntry;
}

/** ColorScaleRule */
class ColorScaleRule {
  readonly maColorScaleRuleEntries: ColorScaleRuleModelEntry[] = [];
  mnCfvo = 0;
  mnCol = 0;
  private readonly mrStyles: StylesBuffer;
  constructor(rStyles: StylesBuffer) { this.mrStyles = rStyles; }

  importCfvo(rAttribs: AttributeList): void {
    if (this.mnCfvo >= this.maColorScaleRuleEntries.length) this.maColorScaleRuleEntries.push(newColorScaleRuleModelEntry());
    SetCfvoData(this.maColorScaleRuleEntries[this.mnCfvo]!, rAttribs);
    ++this.mnCfvo;
  }

  importColor(rAttribs: AttributeList): void {
    const aColor = importOOXColor(rAttribs, this.mrStyles);
    if (this.mnCol >= this.maColorScaleRuleEntries.length) this.maColorScaleRuleEntries.push(newColorScaleRuleModelEntry());
    this.maColorScaleRuleEntries[this.mnCol]!.maColor = aColor;
    ++this.mnCol;
  }

  AddEntries(pFormat: ScColorScaleFormat, rDoc: ScDocument, rAddr: ScAddress): void {
    for (const rEntry of this.maColorScaleRuleEntries) pFormat.AddEntry(ConvertToModel(rEntry, rDoc, rAddr));
  }
}

/** DataBarRule */
class DataBarRule {
  readonly mxFormat = new ScDataBarFormatData();
  mpLowerLimit: ColorScaleRuleModelEntry | null = null;
  mpUpperLimit: ColorScaleRuleModelEntry | null = null;
  private readonly mrStyles: StylesBuffer;
  constructor(rStyles: StylesBuffer) {
    this.mrStyles = rStyles;
    this.mxFormat.meAxisPosition = ScAxisPosition.NONE;
  }

  importColor(rAttribs: AttributeList): void {
    this.mxFormat.maPositiveColor = importOOXColor(rAttribs, this.mrStyles);
  }

  importCfvo(rAttribs: AttributeList): void {
    let pEntry: ColorScaleRuleModelEntry;
    if (!this.mpLowerLimit) pEntry = this.mpLowerLimit = newColorScaleRuleModelEntry();
    else pEntry = this.mpUpperLimit = newColorScaleRuleModelEntry();
    SetCfvoData(pEntry, rAttribs);
  }

  importAttribs(rAttribs: AttributeList): void {
    this.mxFormat.mbOnlyBar = !rAttribs.getBool('showValue', true);
    this.mxFormat.mnMinLength = rAttribs.getInteger('minLength', 10);
    this.mxFormat.mnMaxLength = rAttribs.getInteger('maxLength', 90);
  }

  SetData(pFormat: ScDataBarFormat, rDoc: ScDocument, rAddr: ScAddress): void {
    this.mxFormat.mpUpperLimit = ConvertToModel(this.mpUpperLimit ?? newColorScaleRuleModelEntry(), rDoc, rAddr);
    this.mxFormat.mpLowerLimit = ConvertToModel(this.mpLowerLimit ?? newColorScaleRuleModelEntry(), rDoc, rAddr);
    pFormat.SetDataBarData(this.mxFormat);
  }

  getDataBarFormatData(): ScDataBarFormatData { return this.mxFormat; }
}

/** getType: an icon set's type by its name. */
function getType(rName: string): ScIconSetType {
  let eIconSetType: ScIconSetType = ScIconSetType.IconSet_3TrafficLights1;
  for (const pMap of ScIconSetFormat.g_IconSetMap) {
    if (pMap.aName === rName) {
      eIconSetType = pMap.eType;
      break;
    }
  }
  return eIconSetType;
}

/** IconSetRule */
class IconSetRule {
  readonly maEntries: ColorScaleRuleModelEntry[] = [];
  readonly mxFormatData = new ScIconSetFormatData();
  maIconSetType = '';
  mbCustom = false;

  importCfvo(rAttribs: AttributeList): void {
    const aNewEntry = newColorScaleRuleModelEntry();
    SetCfvoData(aNewEntry, rAttribs);
    this.maEntries.push(aNewEntry);
  }

  importAttribs(rAttribs: AttributeList): void {
    this.maIconSetType = rAttribs.getString('iconSet', '3TrafficLights1')!;
    this.mxFormatData.mbShowValue = rAttribs.getBool('showValue', true);
    this.mxFormatData.mbReverse = rAttribs.getBool('reverse', false);
    this.mbCustom = rAttribs.getBool('custom', false);
  }

  importFormula(rFormula: string): void {
    const rEntry = this.maEntries[this.maEntries.length - 1];
    if (!rEntry) return;
    const nVal = isValue(rFormula);
    if ((rEntry.mbNum || rEntry.mbPercent || rEntry.mbPercentile) && nVal !== null) rEntry.mnVal = nVal;
    else if (rFormula) rEntry.maFormula = rFormula;
  }

  importIcon(rAttribs: AttributeList): void {
    const aIconSet = rAttribs.getString('iconSet', '')!;
    let nIndex = rAttribs.getInteger('iconId', -1);
    if (aIconSet === 'NoIcons') nIndex = -1;
    this.mxFormatData.maCustomVector.push([getType(aIconSet), nIndex]);
  }

  SetData(pFormat: ScIconSetFormat, rDoc: ScDocument, rPos: ScAddress): void {
    for (const rEntry of this.maEntries) this.mxFormatData.m_Entries.push(ConvertToModel(rEntry, rDoc, rPos));
    this.mxFormatData.eIconSetType = getType(this.maIconSetType);
    this.mxFormatData.mbCustom = this.mbCustom;
    pFormat.SetIconSetData(this.mxFormatData);
  }

  /** IconSetContext: an iconSet element (or x14:iconSet) with its cfvo (with xm:f) and x14:cfIcon. */
  importIconSet(e: XmlElement): void {
    this.importAttribs(attrs(e));
    for (const c of childElements(e)) {
      const n = localName(c);
      if (n === 'cfvo') {
        this.importCfvo(attrs(c));
        for (const f of childElements(c)) if (localName(f) === 'f') this.importFormula(textOf(f));
      } else if (n === 'cfIcon') this.importIcon(attrs(c));
    }
  }
}

/** ExtCfDataBarRule: an x14 extension of a data bar, applied to its data (mpTarget) in finalizeImport. */
class ExtCfDataBarRule {
  readonly mpTarget: ScDataBarFormatData;
  private readonly mfnFinalize: (pDataBar: ScDataBarFormatData) => void;
  constructor(pTarget: ScDataBarFormatData, fnFinalize: (pDataBar: ScDataBarFormatData) => void) { this.mpTarget = pTarget; this.mfnFinalize = fnFinalize; }
  finalizeImport(): void { this.mfnFinalize(this.mpTarget); }
}

export interface CondFormatContext {
  doc: ScDocument;
  nTab: number;
  styles: StylesBuffer;
  ranges: (s: string) => ScRange[];
  lost: Set<string>;
}

const localName = (e: XmlElement) => e.name.replace(/^.*:/, '');
const textOf = (e: XmlElement) => e.children.filter((x): x is string => typeof x === 'string').join('');

/** CondFormatRule: one cfRule. */
class CondFormatRule {
  readonly maModel: CondFormatRuleModel;
  private readonly mrCondFormat: CondFormat;
  mpColor: ColorScaleRule | null = null;
  mpDataBar: DataBarRule | null = null;
  mpIconSet: IconSetRule | null = null;
  constructor(rCondFormat: CondFormat, rAttribs: AttributeList) {
    this.mrCondFormat = rCondFormat;
    // importCfRule
    this.maModel = {
      maFormulas: [],
      maText: rAttribs.getString('text', '')!,
      mnPriority: rAttribs.getInteger('priority', -1),
      mnType: rAttribs.getToken('type', ''),
      mnOperator: rAttribs.getToken('operator', ''),
      mnTimePeriod: rAttribs.getToken('timePeriod', ''),
      mnRank: rAttribs.getInteger('rank', 0),
      mnStdDev: rAttribs.getInteger('stdDev', 0),
      mnDxfId: rAttribs.getInteger('dxfId', -1),
      mbStopIfTrue: rAttribs.getBool('stopIfTrue', false),
      mbBottom: rAttribs.getBool('bottom', false),
      mbPercent: rAttribs.getBool('percent', false),
      mbAboveAverage: rAttribs.getBool('aboveAverage', true),
      mbEqualAverage: rAttribs.getBool('equalAverage', false),
    };
  }

  getPriority(): number { return this.maModel.mnPriority; }

  appendFormula(rFormula: string): void { this.maModel.maFormulas.push(rFormula); }

  getColorScale(rStyles: StylesBuffer): ColorScaleRule { return this.mpColor ??= new ColorScaleRule(rStyles); }
  getDataBar(rStyles: StylesBuffer): DataBarRule { return this.mpDataBar ??= new DataBarRule(rStyles); }
  getIconSet(): IconSetRule { return this.mpIconSet ??= new IconSetRule(); }

  finalizeImport(rCxt: CondFormatContext, mpFormat: ScConditionalFormat): void {
    const rDoc = rCxt.doc;
    let eOperator: ScConditionMode = ScConditionMode.NONE;

    /*  Replacement formula for unsupported rule types (text comparison rules,
        time period rules, cell type rules). '#B' will be replaced by the
        current relative base address (may occur several times). */
    let aReplaceFormula = '';

    switch (this.maModel.mnType) {
      case 'cellIs': eOperator = convertToInternalOperator(this.maModel.mnOperator); break;
      case 'duplicateValues': eOperator = ScConditionMode.Duplicate; break;
      case 'uniqueValues': eOperator = ScConditionMode.NotDuplicate; break;
      case 'expression': eOperator = ScConditionMode.Direct; break;
      case 'containsText': eOperator = ScConditionMode.ContainsText; break;
      // note: type XML_notContainsText vs. operator XML_notContains
      case 'notContainsText': eOperator = ScConditionMode.NotContainsText; break;
      case 'beginsWith': eOperator = ScConditionMode.BeginsWith; break;
      case 'endsWith': eOperator = ScConditionMode.EndsWith; break;
      case 'containsBlanks': aReplaceFormula = 'LEN(TRIM(#B))=0'; break;
      case 'notContainsBlanks': aReplaceFormula = 'LEN(TRIM(#B))>0'; break;
      case 'containsErrors': eOperator = ScConditionMode.Error; break;
      case 'notContainsErrors': eOperator = ScConditionMode.NoError; break;
      case 'top10':
        if (this.maModel.mbPercent) eOperator = this.maModel.mbBottom ? ScConditionMode.BottomPercent : ScConditionMode.TopPercent;
        else eOperator = this.maModel.mbBottom ? ScConditionMode.Bottom10 : ScConditionMode.Top10;
        break;
      case 'aboveAverage':
        if (this.maModel.mbAboveAverage) eOperator = this.maModel.mbEqualAverage ? ScConditionMode.AboveEqualAverage : ScConditionMode.AboveAverage;
        else eOperator = this.maModel.mbEqualAverage ? ScConditionMode.BelowEqualAverage : ScConditionMode.BelowAverage;
        break;
    }

    const aTopLeft = this.mrCondFormat.getRanges().Combine().aStart;
    if (aReplaceFormula) {
      // current base address (FormulaProcessorBase::generateAddress2dString, relative)
      const aAddress = `${ScColToAlpha(aTopLeft.Col())}${aTopLeft.Row() + 1}`;
      aReplaceFormula = aReplaceFormula.replace(/#B/g, aAddress);
      // set the replacement formula
      this.maModel.maFormulas = [aReplaceFormula];
      eOperator = ScConditionMode.Direct;
    }

    const aPos = this.mrCondFormat.getTopLeftCorner();
    const g = FormulaGrammar.GRAM_OOXML;
    const style = () => rCxt.styles.createDxfStyle(this.maModel.mnDxfId);

    if (eOperator === ScConditionMode.Error || eOperator === ScConditionMode.NoError) {
      mpFormat.AddEntry(new ScCondFormatEntry(eOperator, null, null, rDoc, aPos, style()));
    } else if (eOperator === ScConditionMode.BeginsWith || eOperator === ScConditionMode.EndsWith
      || eOperator === ScConditionMode.ContainsText || eOperator === ScConditionMode.NotContainsText) {
      const aTokenArray = new ScTokenArray(rDoc);
      aTokenArray.AddString(this.maModel.maText);
      mpFormat.AddEntry(new ScCondFormatEntry(eOperator, aTokenArray, null, rDoc, aPos, style()));
    } else if (eOperator !== ScConditionMode.NONE && this.maModel.maFormulas.length) {
      const sFormula2 = this.maModel.maFormulas.length >= 2 ? this.maModel.maFormulas[1]! : null;
      mpFormat.AddEntry(new ScCondFormatEntry(eOperator, this.maModel.maFormulas[0]!, sFormula2, rDoc, aPos, style(), g, g));
    } else if (eOperator === ScConditionMode.Top10 || eOperator === ScConditionMode.Bottom10
      || eOperator === ScConditionMode.TopPercent || eOperator === ScConditionMode.BottomPercent) {
      const aTokenArray = new ScTokenArray(rDoc);
      aTokenArray.AddDouble(this.maModel.mnRank);
      mpFormat.AddEntry(new ScCondFormatEntry(eOperator, aTokenArray, null, rDoc, aPos, style()));
    } else if (eOperator === ScConditionMode.AboveAverage || eOperator === ScConditionMode.BelowAverage
      || eOperator === ScConditionMode.AboveEqualAverage || eOperator === ScConditionMode.BelowEqualAverage) {
      // actually that is still unsupported
      const aTokenArrayDev = new ScTokenArray(rDoc);
      aTokenArrayDev.AddDouble(this.maModel.mnStdDev);
      mpFormat.AddEntry(new ScCondFormatEntry(eOperator, aTokenArrayDev, null, rDoc, aPos, style()));
    } else if (eOperator === ScConditionMode.Duplicate || eOperator === ScConditionMode.NotDuplicate) {
      mpFormat.AddEntry(new ScCondFormatEntry(eOperator, null, null, rDoc, aPos, style()));
    } else if (this.maModel.mnType === 'timePeriod') {
      let eDateType: ScCondFormatDateType = ScCondFormatDateType.TODAY;
      switch (this.maModel.mnTimePeriod) {
        case 'yesterday': eDateType = ScCondFormatDateType.YESTERDAY; break;
        case 'today': eDateType = ScCondFormatDateType.TODAY; break;
        case 'tomorrow': eDateType = ScCondFormatDateType.TOMORROW; break;
        case 'last7Days': eDateType = ScCondFormatDateType.LAST7DAYS; break;
        case 'lastWeek': eDateType = ScCondFormatDateType.LASTWEEK; break;
        case 'thisWeek': eDateType = ScCondFormatDateType.THISWEEK; break;
        case 'nextWeek': eDateType = ScCondFormatDateType.NEXTWEEK; break;
        case 'lastMonth': eDateType = ScCondFormatDateType.LASTMONTH; break;
        case 'thisMonth': eDateType = ScCondFormatDateType.THISMONTH; break;
        case 'nextMonth': eDateType = ScCondFormatDateType.NEXTMONTH; break;
      }
      const pFormatEntry = new ScCondDateFormatEntry(rDoc);
      pFormatEntry.SetDateType(eDateType);
      pFormatEntry.SetStyleName(style());
      mpFormat.AddEntry(pFormatEntry);
    } else if (this.mpColor) {
      const pFormatEntry = new ScColorScaleFormat(rDoc);
      mpFormat.AddEntry(pFormatEntry);
      this.mpColor.AddEntries(pFormatEntry, rDoc, aPos);
    } else if (this.mpDataBar) {
      const pFormatEntry = new ScDataBarFormat(rDoc);
      mpFormat.AddEntry(pFormatEntry);
      this.mpDataBar.SetData(pFormatEntry, rDoc, aPos);
    } else if (this.mpIconSet) {
      const pFormatEntry = new ScIconSetFormat(rDoc);
      mpFormat.AddEntry(pFormatEntry);
      this.mpIconSet.SetData(pFormatEntry, rDoc, aPos);
    }
  }
}

/** CondFormat: the rules of one conditionalFormatting element (by priority). */
class CondFormat {
  readonly maRanges: ScRange[];
  readonly mbPivot: boolean;
  readonly maRules = new Map<number, CondFormatRule | ScFormatEntry>();
  constructor(rCxt: CondFormatContext, rAttribs: AttributeList) {
    // importConditionalFormatting
    this.maRanges = rCxt.ranges(rAttribs.getString('sqref', '')!);
    this.mbPivot = rAttribs.getBool('pivot', false);
  }
  getRanges(): ScRangeList {
    const l = new ScRangeList();
    for (const r of this.maRanges) l.push_back(r);
    return l;
  }
  /** ScRangeList::GetTopLeftCorner: the top left corner of the first range… of all ranges. */
  getTopLeftCorner(): ScAddress {
    let aAddr = this.maRanges[0]!.aStart;
    for (const r of this.maRanges) if (r.aStart.Row() < aAddr.Row() || (r.aStart.Row() === aAddr.Row() && r.aStart.Col() < aAddr.Col())) aAddr = r.aStart;
    return new ScAddress(aAddr.Col(), aAddr.Row(), aAddr.Tab());
  }
  /** insertRule: only rules with a priority. */
  insertRule(xRule: CondFormatRule): void {
    if (xRule.getPriority() > 0) this.maRules.set(xRule.getPriority(), xRule);
  }
  /** setFormatEntry and insertRule: an extension entry with its priority. */
  insertExtEntry(nPriority: number, pEntry: ScFormatEntry): void {
    if (nPriority > 0) this.maRules.set(nPriority, pEntry);
  }
  sortedRules(): (CondFormatRule | ScFormatEntry)[] { return [...this.maRules.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]); }

  finalizeImport(rCxt: CondFormatContext): void {
    if (!this.maRanges.length) return;
    const rDoc = rCxt.doc;
    const mpFormat = new ScConditionalFormat(0, rDoc);
    mpFormat.SetRange(this.getRanges());
    // CondFormatRule::finalizeImport: an extension rule adds its entry (mpFormatEntry)
    for (const r of this.sortedRules()) {
      if (r instanceof CondFormatRule) r.finalizeImport(rCxt, mpFormat);
      else mpFormat.AddEntry(r);
    }
    if (mpFormat.size() > 0) {
      const nTab = this.getTopLeftCorner().Tab();
      const nIndex = rDoc.AddCondFormat(mpFormat, nTab);
      rDoc.AddCondFormatData(this.maRanges, nTab, nIndex);
    }
  }
}

/** ExtCondFormatRuleModel */
interface ExtCondFormatRuleModel { aFormula: string; aStyle: string; nPriority: number; eOperator: ScConditionMode }

const IsSpecificTextCondMode = (eMode: ScConditionMode) => eMode === ScConditionMode.BeginsWith || eMode === ScConditionMode.EndsWith
  || eMode === ScConditionMode.ContainsText || eMode === ScConditionMode.NotContainsText;

/** ExtCfCondFormat: the entries of one x14:conditionalFormatting with their priorities. */
interface ExtCfCondFormat { maRange: ScRange[]; maEntries: ScFormatEntry[]; maPriorities: number[] }

/** CondFormatBuffer: the conditional formats of a sheet. */
export class CondFormatBuffer {
  private readonly maCondFormats: CondFormat[] = [];
  private readonly maExtCondFormats: ExtCfCondFormat[] = [];
  private readonly maCfRules: ExtCfDataBarRule[] = [];
  /** WorksheetHelper::getExtLst: the data bars of the sheet part by their x14:id. */
  private readonly maExtLst = new Map<string, ScDataBarFormatData>();
  /** importExtFormatEntries: the extension data bars without a data bar of the sheet part. */
  private readonly maExtFormatEntries: ScFormatEntry[] = [];
  private mnNonPrioritizedRuleNextPriority = 1048576;
  private readonly mrCxt: CondFormatContext;
  constructor(rCxt: CondFormatContext) { this.mrCxt = rCxt; }

  /** CondFormatContext: a conditionalFormatting element with its cfRule and formula children. */
  importConditionalFormatting(e: XmlElement): void {
    const xCondFmt = new CondFormat(this.mrCxt, attrs(e));
    this.maCondFormats.push(xCondFmt);
    for (const r of kids(e, 'cfRule')) {
      const xRule = new CondFormatRule(xCondFmt, attrs(r));
      const rStyles = this.mrCxt.styles;
      for (const c of childElements(r)) {
        const n = ln(c);
        if (n === 'formula') xRule.appendFormula(textOf(c));
        else if (n === 'colorScale') {
          // ColorScaleContext
          for (const k of childElements(c)) {
            if (ln(k) === 'cfvo') xRule.getColorScale(rStyles).importCfvo(attrs(k));
            else if (ln(k) === 'color') xRule.getColorScale(rStyles).importColor(attrs(k));
          }
        } else if (n === 'dataBar') {
          // DataBarContext
          xRule.getDataBar(rStyles).importAttribs(attrs(c));
          for (const k of childElements(c)) {
            if (ln(k) === 'cfvo') xRule.getDataBar(rStyles).importCfvo(attrs(k));
            else if (ln(k) === 'color') xRule.getDataBar(rStyles).importColor(attrs(k));
          }
        } else if (n === 'iconSet') xRule.getIconSet().importIconSet(c);
        else if (n === 'extLst') {
          // ExtLstLocalContext
          const pTarget = xRule.getDataBar(rStyles).getDataBarFormatData();
          for (const x of childElements(c)) {
            if (ln(x) !== 'ext') continue;
            for (const id of childElements(x)) if (localName(id) === 'id') this.maExtLst.set(textOf(id), pTarget);
          }
        }
      }
      xCondFmt.insertRule(xRule);
    }
  }

  /** ExtCfRuleContext: the x14:dataBar of an extension rule, its parts each an ExtCfDataBarRule. */
  private importExtCfRule(e: XmlElement, pTarget: ScDataBarFormatData): void {
    const rStyles = this.mrCxt.styles;
    const createExtCfDataBarRule = (fn: (pDataBar: ScDataBarFormatData) => void) => this.maCfRules.push(new ExtCfDataBarRule(pTarget, fn));
    let mbFirstEntry = true;
    const visit = (k: XmlElement) => {
      const a = attrs(k);
      switch (localName(k)) {
        case 'dataBar': {
          // importDataBar
          const mbGradient = a.getBool('gradient', true);
          const maAxisPosition = a.getString('axisPosition', 'automatic');
          createExtCfDataBarRule((pDataBar) => {
            if (maAxisPosition === 'none') pDataBar.meAxisPosition = ScAxisPosition.NONE;
            else if (maAxisPosition === 'middle') pDataBar.meAxisPosition = ScAxisPosition.MIDDLE;
            else pDataBar.meAxisPosition = ScAxisPosition.AUTOMATIC;
            pDataBar.mbGradient = mbGradient;
          });
          break;
        }
        case 'fillColor': {
          const mnPositiveColor = importOOXColor(a, rStyles);
          createExtCfDataBarRule((pDataBar) => { pDataBar.maPositiveColor = mnPositiveColor; });
          break;
        }
        case 'negativeFillColor': {
          const mnNegativeColor = importOOXColor(a, rStyles);
          createExtCfDataBarRule((pDataBar) => { pDataBar.mxNegativeColor = mnNegativeColor; pDataBar.mbNeg = true; });
          break;
        }
        case 'axisColor': {
          const mnAxisColor = importOOXColor(a, rStyles);
          createExtCfDataBarRule((pDataBar) => { pDataBar.maAxisColor = mnAxisColor; });
          break;
        }
        case 'cfvo': {
          const maColorScaleType = a.getString('type', '')!;
          const mbIsLower = mbFirstEntry;
          mbFirstEntry = false;
          const f = childElements(k).find((c) => localName(c) === 'f');
          const msScaleTypeValue = f ? textOf(f) : '';
          createExtCfDataBarRule((pDataBar) => {
            const pEntry = mbIsLower ? pDataBar.mpLowerLimit : pDataBar.mpUpperLimit;
            const E = ScColorScaleEntryType;
            if (maColorScaleType === 'min') pEntry.SetType(E.COLORSCALE_MIN);
            else if (maColorScaleType === 'max') pEntry.SetType(E.COLORSCALE_MAX);
            else if (maColorScaleType === 'autoMin') pEntry.SetType(E.COLORSCALE_AUTO);
            else if (maColorScaleType === 'autoMax') pEntry.SetType(E.COLORSCALE_AUTO);
            else if (maColorScaleType === 'percentile') pEntry.SetType(E.COLORSCALE_PERCENTILE);
            else if (maColorScaleType === 'percent') pEntry.SetType(E.COLORSCALE_PERCENT);
            else if (maColorScaleType === 'formula') pEntry.SetType(E.COLORSCALE_FORMULA);
            else if (maColorScaleType === 'num') {
              pEntry.SetType(E.COLORSCALE_VALUE);
              if (msScaleTypeValue) {
                const fValue = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(msScaleTypeValue) ? Number(msScaleTypeValue) : null;
                if (fValue !== null) pEntry.SetValue(fValue);
              }
            }
          });
          return;
        }
      }
      for (const c of childElements(k)) visit(c);
    };
    for (const c of childElements(e)) visit(c);
  }

  /** ExtConditionalFormattingContext: an x14:conditionalFormatting element (cfRule with xm:f
      formulas and an x14:dxf, then xm:sqref). */
  importExtConditionalFormatting(e: XmlElement): void {
    const rDoc = this.mrCxt.doc;
    const maModels: ExtCondFormatRuleModel[] = [];
    const maEntries: ScFormatEntry[] = [];
    const maPriorities: number[] = [];
    let isPreviousElementF = false;
    for (const r of childElements(e)) {
      if (localName(r) === 'sqref') {
        const aRange = this.mrCxt.ranges(textOf(r));
        if (!aRange.length) continue;
        maModels.sort((l, rr) => l.nPriority - rr.nPriority);
        if (isPreviousElementF) { // sqref can be alone in some cases.
          let rPos = aRange[0]!.aStart;
          for (const x of aRange) if (x.aStart.Row() < rPos.Row() || (x.aStart.Row() === rPos.Row() && x.aStart.Col() < rPos.Col())) rPos = x.aStart;
          const g = FormulaGrammar.GRAM_OOXML;
          for (const m of maModels) {
            maEntries.push(new ScCondFormatEntry(m.eOperator, m.aFormula, '', rDoc, new ScAddress(rPos.Col(), rPos.Row(), rPos.Tab()), m.aStyle, g, g));
          }
          maModels.length = 0;
        }
        this.maExtCondFormats.push({ maRange: aRange, maEntries: [...maEntries], maPriorities: [...maPriorities] });
        maEntries.length = 0;
        maPriorities.length = 0;
        isPreviousElementF = false;
        continue;
      }
      if (localName(r) !== 'cfRule') continue;
      const a = attrs(r);
      const aType = a.getString('type', '')!;
      const aId = a.getString('id', '')!;
      const nPriority = a.getInteger('priority', -1);
      maPriorities.push(nPriority);
      let eOperator: ScConditionMode;
      if (aType === 'dataBar') {
        // an ext entry does not need to have an existing corresponding entry
        let pInfo = this.maExtLst.get(aId);
        if (!pInfo) {
          pInfo = new ScDataBarFormatData();
          const pFormat = new ScDataBarFormat(rDoc);
          pFormat.SetDataBarData(pInfo);
          this.maExtFormatEntries.push(pFormat);
        }
        this.importExtCfRule(r, pInfo);
        continue;
      } else if (aType === 'iconSet') {
        const mpCurrentRule = new IconSetRule();
        const rIconSet = new ScIconSetFormat(rDoc);
        maEntries.push(rIconSet);
        const i = childElements(r).find((c) => localName(c) === 'iconSet');
        if (i) mpCurrentRule.importIconSet(i);
        mpCurrentRule.SetData(rIconSet, rDoc, new ScAddress(0, 0, this.mrCxt.nTab));
        continue;
      }
      switch (aType) {
        case 'cellIs': eOperator = convertToInternalOperator(a.getToken('operator', '')); break;
        case 'containsText': eOperator = ScConditionMode.ContainsText; break;
        case 'notContainsText': eOperator = ScConditionMode.NotContainsText; break;
        case 'beginsWith': eOperator = ScConditionMode.BeginsWith; break;
        case 'endsWith': eOperator = ScConditionMode.EndsWith; break;
        case 'expression': eOperator = ScConditionMode.Direct; break;
        default: continue; // unhandled XLS14_TOKEN(cfRule)
      }
      const aFormulas = childElements(r).filter((c) => localName(c) === 'f').map(textOf);
      if (aFormulas.length) isPreviousElementF = true;
      const maModel: ExtCondFormatRuleModel = { aFormula: '', aStyle: '', nPriority, eOperator };
      // the text of a text rule is its second formula; with one, the formula is the condition
      if (!IsSpecificTextCondMode(eOperator) || aFormulas.length === 2) maModel.aFormula = aFormulas[aFormulas.length - 1] ?? '';
      if (IsSpecificTextCondMode(maModel.eOperator) && aFormulas.length === 1) {
        maModel.aFormula = aFormulas[0]!;
        maModel.eOperator = ScConditionMode.Direct;
      }
      const d = childElements(r).find((c) => localName(c) === 'dxf');
      maModel.aStyle = d ? this.mrCxt.styles.createExtDxfStyle(this.mrCxt.styles.createExtDxf(d)) : this.mrCxt.styles.getDefaultStyleName();
      maModels.push(maModel);
    }
  }

  /** updateImport: the extensions of one data bar. */
  private updateImport(pTarget: ScDataBarFormatData): void {
    for (const rRule of this.maCfRules) if (rRule.mpTarget === pTarget) rRule.finalizeImport();
  }

  /** deduplicateCondFormats: equal formats (ranges, pivot flag, rules but their priorities) are one. */
  private deduplicateCondFormats(): void {
    const key = (f: CondFormat) => JSON.stringify([f.maRanges.map((r) => [r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row()]), f.mbPivot,
      f.sortedRules().map((r) => (r instanceof CondFormatRule ? {
        ...r.maModel, mnPriority: 0,
        // not bothering with data bars and icon sets (upstream compares their pointers)
        c: r.mpColor && [r.mpColor.maColorScaleRuleEntries, r.mpColor.mnCfvo, r.mpColor.mnCol], d: r.mpDataBar || r.mpIconSet ? Math.random() : 0,
      } : null))]);
    const aSeen = new Set<string>();
    for (let i = 0; i < this.maCondFormats.length;) {
      const k = key(this.maCondFormats[i]!);
      if (aSeen.has(k)) this.maCondFormats.splice(i, 1);
      else { aSeen.add(k); i++; }
    }
  }

  finalizeImport(): void {
    this.deduplicateCondFormats();

    // the extension rules of a range with a format of the sheet part become its rules (by priority)
    const rangeKey = (r: ScRange[]) => r.map((x) => `${x.aStart.Col()},${x.aStart.Row()},${x.aEnd.Col()},${x.aEnd.Row()}`).join(' ');
    const aRangeMap = new Map<string, CondFormat>();
    for (const f of this.maCondFormats) if (!aRangeMap.has(rangeKey(f.maRanges))) aRangeMap.set(rangeKey(f.maRanges), f);
    const aDoneExtCFs = new Set<ExtCfCondFormat>();
    for (const x of this.maExtCondFormats) {
      const rCondFormat = aRangeMap.get(rangeKey(x.maRange));
      if (!rCondFormat) continue;
      x.maEntries.forEach((rxEntry, nEntryIdx) => {
        if (rxEntry instanceof ScDataBarFormat) this.updateImport(rxEntry.GetDataBarData());
        const pNewEntry = rxEntry.Clone(this.mrCxt.doc);
        let nPriority = x.maPriorities[nEntryIdx] ?? -1;
        if (nPriority === -1) nPriority = this.mnNonPrioritizedRuleNextPriority++;
        rCondFormat.insertExtEntry(nPriority, pNewEntry);
      });
      aDoneExtCFs.add(x);
    }
    // tdf#138601 sort conditional formatting rules by their priority
    const first = (f: CondFormat) => (f.maRules.size ? Math.min(...f.maRules.keys()) : null);
    if (this.maCondFormats.length > 1) {
      for (let i = 0; i < this.maCondFormats.length - 1; ++i) {
        let minIndex = i;
        for (let j = i + 1; j < this.maCondFormats.length; ++j) {
          const n = first(this.maCondFormats[j]!), m = first(this.maCondFormats[minIndex]!);
          if (n === null || m === null) continue;
          if (n < m) minIndex = j;
        }
        if (i !== minIndex) [this.maCondFormats[i], this.maCondFormats[minIndex]] = [this.maCondFormats[minIndex]!, this.maCondFormats[i]!];
      }
    }
    for (const f of this.maCondFormats) f.finalizeImport(this.mrCxt);

    for (const rxCfRule of this.maCfRules) rxCfRule.finalizeImport();

    const rDoc = this.mrCxt.doc;
    for (const x of this.maExtCondFormats) {
      if (aDoneExtCFs.has(x)) continue;
      const nTab = x.maRange[0]!.aStart.Tab();
      // findFormatByRange
      let pFormat: ScConditionalFormat | null = null;
      for (const f of rDoc.GetCondFormList(nTab) ?? []) if (rangeKey([...f.GetRange()]) === rangeKey(x.maRange)) { pFormat = f; break; }
      if (!pFormat) {
        // create new conditional format and insert it
        pFormat = new ScConditionalFormat(0, rDoc);
        const l = new ScRangeList();
        for (const r of x.maRange) l.push_back(r);
        pFormat.SetRange(l);
        const nKey = rDoc.AddCondFormat(pFormat, nTab);
        rDoc.AddCondFormatData(x.maRange, nTab, nKey);
      }
      for (const rxEntry of x.maEntries) pFormat.AddEntry(rxEntry.Clone(rDoc));
    }
  }
}
