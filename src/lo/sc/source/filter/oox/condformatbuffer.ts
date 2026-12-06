// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/condformatbuffer.cxx reduced
// @upstream sc/source/filter/oox/condformatcontext.cxx reduced
// @upstream sc/source/filter/oox/extlstcontext.cxx partial
// Conditional formatting of a worksheet (conditionalFormatting with its cfRule elements):
// CondFormatRule (importCfRule, appendFormula, finalizeImport), CondFormat (the rules of a range
// list by priority) and CondFormatBuffer (deduplicateCondFormats, the formats sorted by their first
// priority, finalizeImport). A rule applies the cell style of its dxf (StylesBuffer::createDxfStyle).
// Reduced: colour scales, data bars, icon sets and time period rules (ScColorScaleFormat,
// ScDataBarFormat, ScIconSetFormat, ScCondDateFormatEntry are not in the model) are reported as
// lost, also in the x14 extension list (ExtConditionalFormattingContext), whose cellIs, text and
// expression rules are read; the formulas are kept as strings in the OOXML grammar; the BIFF12
// records are not read. An extension rule's x14:dxf is its own (upstream counts them per sheet in
// gnStyleIdx but keeps them per workbook, so a second sheet's rules would take the first's).
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ScAddress, type ScRange } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { ScCondFormatEntry, ScConditionMode, ScConditionalFormat } from '../../core/data/conditio.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScTokenArray } from '../../core/tool/token.ts';
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import type { AttributeList } from '../../../../oox/source/helper/attributelist.ts';
import { ScColToAlpha } from '../../../inc/address.ts';
import { attrs, kids, ln, type StylesBuffer } from './stylesbuffer.ts';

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

/** The rule types the model has no format entry for (reported as lost). */
const UNSUPPORTED: Record<string, string> = {
  colorScale: 'Conditional formatting: colour scales',
  dataBar: 'Conditional formatting: data bars',
  iconSet: 'Conditional formatting: icon sets',
  timePeriod: 'Conditional formatting: date conditions',
};

export interface CondFormatContext {
  doc: ScDocument;
  nTab: number;
  styles: StylesBuffer;
  ranges: (s: string) => ScRange[];
  lost: Set<string>;
}

/** CondFormatRule: one cfRule. */
class CondFormatRule {
  readonly maModel: CondFormatRuleModel;
  private readonly mrCondFormat: CondFormat;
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
    } else if (UNSUPPORTED[this.maModel.mnType]) {
      rCxt.lost.add(UNSUPPORTED[this.maModel.mnType]!);
    }
  }
}

/** CondFormat: the rules of one conditionalFormatting element (by priority). */
class CondFormat {
  readonly maRanges: ScRange[];
  readonly mbPivot: boolean;
  readonly maRules = new Map<number, CondFormatRule | ScCondFormatEntry>();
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
  insertExtEntry(nPriority: number, pEntry: ScCondFormatEntry): void {
    if (nPriority > 0) this.maRules.set(nPriority, pEntry);
  }
  sortedRules(): (CondFormatRule | ScCondFormatEntry)[] { return [...this.maRules.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]); }

  finalizeImport(rCxt: CondFormatContext): void {
    if (!this.maRanges.length) return;
    const rDoc = rCxt.doc;
    const mpFormat = new ScConditionalFormat(0, rDoc);
    mpFormat.SetRange(this.getRanges());
    // CondFormatRule::finalizeImport: an extension rule adds its entry (mpFormatEntry)
    for (const r of this.sortedRules()) {
      if (r instanceof ScCondFormatEntry) mpFormat.AddEntry(r);
      else r.finalizeImport(rCxt, mpFormat);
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

/** ExtCfCondFormat: the rules of one x14:conditionalFormatting with their priorities. */
interface ExtCfCondFormat { maRange: ScRange[]; maModels: ExtCondFormatRuleModel[] }

const localName = (e: XmlElement) => e.name.replace(/^.*:/, '');
const textOf = (e: XmlElement) => e.children.filter((x): x is string => typeof x === 'string').join('');

/** CondFormatBuffer: the conditional formats of a sheet. */
export class CondFormatBuffer {
  private readonly maCondFormats: CondFormat[] = [];
  private readonly maExtCondFormats: ExtCfCondFormat[] = [];
  private mnNonPrioritizedRuleNextPriority = 1048576;
  private readonly mrCxt: CondFormatContext;
  constructor(rCxt: CondFormatContext) { this.mrCxt = rCxt; }

  /** CondFormatContext: a conditionalFormatting element with its cfRule and formula children. */
  importConditionalFormatting(e: XmlElement): void {
    const xCondFmt = new CondFormat(this.mrCxt, attrs(e));
    this.maCondFormats.push(xCondFmt);
    for (const r of kids(e, 'cfRule')) {
      const xRule = new CondFormatRule(xCondFmt, attrs(r));
      for (const c of childElements(r)) {
        if (ln(c) === 'formula') xRule.appendFormula(c.children.filter((x): x is string => typeof x === 'string').join(''));
        else if (UNSUPPORTED[ln(c)]) this.mrCxt.lost.add(UNSUPPORTED[ln(c)]!);
      }
      xCondFmt.insertRule(xRule);
    }
  }

  /** ExtConditionalFormattingContext: an x14:conditionalFormatting element (cfRule with xm:f
      formulas and an x14:dxf, then xm:sqref). */
  importExtConditionalFormatting(e: XmlElement): void {
    const maModels: ExtCondFormatRuleModel[] = [];
    for (const r of childElements(e)) {
      if (localName(r) !== 'cfRule') continue;
      const a = attrs(r);
      const aType = a.getString('type', '')!;
      const nPriority = a.getInteger('priority', -1);
      let eOperator: ScConditionMode;
      switch (aType) {
        case 'cellIs': eOperator = convertToInternalOperator(a.getToken('operator', '')); break;
        case 'containsText': eOperator = ScConditionMode.ContainsText; break;
        case 'notContainsText': eOperator = ScConditionMode.NotContainsText; break;
        case 'beginsWith': eOperator = ScConditionMode.BeginsWith; break;
        case 'endsWith': eOperator = ScConditionMode.EndsWith; break;
        case 'expression': eOperator = ScConditionMode.Direct; break;
        default:
          // dataBar, iconSet: no format entry in the model
          this.mrCxt.lost.add(UNSUPPORTED[aType] ?? 'Conditional formatting: Excel 2010 rules');
          continue;
      }
      const aFormulas = childElements(r).filter((c) => localName(c) === 'f').map(textOf);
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
    const s = childElements(e).find((c) => localName(c) === 'sqref');
    const aRange = s ? this.mrCxt.ranges(textOf(s)) : [];
    if (!aRange.length) return;
    maModels.sort((l, r) => l.nPriority - r.nPriority);
    if (maModels.length) this.maExtCondFormats.push({ maRange: aRange, maModels });
  }

  private createExtEntry(m: ExtCondFormatRuleModel, aRange: ScRange[]): ScCondFormatEntry {
    let aPos = aRange[0]!.aStart;
    for (const r of aRange) if (r.aStart.Row() < aPos.Row() || (r.aStart.Row() === aPos.Row() && r.aStart.Col() < aPos.Col())) aPos = r.aStart;
    const g = FormulaGrammar.GRAM_OOXML;
    return new ScCondFormatEntry(m.eOperator, m.aFormula, '', this.mrCxt.doc, new ScAddress(aPos.Col(), aPos.Row(), aPos.Tab()), m.aStyle, g, g);
  }

  /** deduplicateCondFormats: equal formats (ranges, pivot flag, rules but their priorities) are one. */
  private deduplicateCondFormats(): void {
    const key = (f: CondFormat) => JSON.stringify([f.maRanges.map((r) => [r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row()]), f.mbPivot,
      f.sortedRules().map((r) => (r instanceof CondFormatRule ? { ...r.maModel, mnPriority: 0 } : null))]);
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
      for (const m of x.maModels) {
        let nPriority = m.nPriority;
        if (nPriority === -1) nPriority = this.mnNonPrioritizedRuleNextPriority++;
        rCondFormat.insertExtEntry(nPriority, this.createExtEntry(m, x.maRange));
      }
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
      for (const m of x.maModels) pFormat.AddEntry(this.createExtEntry(m, x.maRange));
    }
  }
}
