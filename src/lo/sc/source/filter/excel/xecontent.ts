// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/xecontent.cxx reduced
// @upstream sc/source/filter/excel/xestring.cxx reduced
// XclExpSst (the shared string table, sharedStrings.xml, with rich text runs of edit cells as
// XclExpString's formatting runs) and XclExpHyperlink (the hyperlinks of a sheet, external targets
// as relations, document-internal ones as locations) and XclExpDval (the data validations of a
// sheet with their ranges) and XclExpCondFormatBuffer (the conditional formats of a sheet,
// XclExpCondfmt with its XclExpCF rules). Reduced: the web queries of xecontent.cxx are not
// exported; ScRangeList::Join (and so the order of a validation's ranges) is simplified; colour
// scales, data bars, icon sets and date conditions are not in the model, and every entry is a
// plain condition (no Excel 2010 extension list entries); the BIFF records are not written.
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { GetInputLineString } from '../../../../svl/source/numbers/zforlist.ts';
import { encodeXString } from '../../../../oox/source/helper/attributelist.ts';
import type { EditCharAttribs, EditTextObject } from '../../../../editeng/source/editeng/editobj.ts';
import type { ScPatternAttr } from '../../../inc/patattr.ts';
import { ToARGB } from './xestyle.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ocPush, ocSep, ocSpaces, ocWhitespace } from '../../../../include/formula/opcode.ts';
import { svDouble, svString } from '../../../../formula/source/core/api/token.ts';
import { ScAddress, ScColToAlpha, ScRefFlags, type ScRange } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { ScConditionMode, type ScCondFormatEntry } from '../../core/data/conditio.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScValidationMode, ScValidErrorStyle, TableValidationVisibility } from '../../core/data/validat.ts';
import type { ScTokenArray } from '../../core/tool/token.ts';

const ToPsz = (b: boolean) => (b ? 'true' : 'false');

/** The t element of a text, with xml:space="preserve" where whitespace matters. */
export function WriteText(s: string): string {
  const e = escapeXml(encodeXString(s));
  return /^\s|\s$|\n/.test(s) ? `<t xml:space="preserve">${e}</t>` : `<t>${e}</t>`;
}

/** XclXmlUtils::WriteFontData for a run: the cell font with the run's attributes (rPr). */
function RunProperties(a: EditCharAttribs, p: ScPatternAttr): string {
  const font = a.ATTR_FONT ?? p.GetItem('ATTR_FONT');
  const height = a.ATTR_FONT_HEIGHT ?? p.GetItem('ATTR_FONT_HEIGHT');
  const bold = a.ATTR_FONT_WEIGHT ?? p.GetItem('ATTR_FONT_WEIGHT');
  const italic = a.ATTR_FONT_POSTURE ?? p.GetItem('ATTR_FONT_POSTURE');
  const strike = a.ATTR_FONT_CROSSEDOUT ?? p.GetItem('ATTR_FONT_CROSSEDOUT');
  const u = a.ATTR_FONT_UNDERLINE ?? p.GetItem('ATTR_FONT_UNDERLINE');
  const color = a.ATTR_FONT_COLOR !== undefined ? a.ATTR_FONT_COLOR : p.GetItem('ATTR_FONT_COLOR');
  let s = '<rPr>';
  if (bold) s += '<b val="true"/>';
  if (italic) s += '<i val="true"/>';
  if (strike) s += '<strike val="true"/>';
  if (u && u !== 'none') s += `<u val="${u === 'double' ? 'double' : 'single'}"/>`;
  if (a.ESCAPEMENT) s += `<vertAlign val="${a.ESCAPEMENT > 0 ? 'superscript' : 'subscript'}"/>`;
  s += `<sz val="${height / 20}"/>`;
  if (color) s += `<color rgb="${ToARGB(color)}"/>`;
  s += `<rFont val="${escapeXml(font)}"/><family val="2"/></rPr>`;
  return s;
}

/** Whether an edit text needs rich text runs (character attributes other than fields). */
export function IsRichText(p: EditTextObject): boolean {
  return p.GetParagraphs().some((para) => para.maCharAttribs.some((r) => Object.keys(r.aAttribs).some((k) => k !== 'URL' && k !== 'FIELD')));
}

export class XclExpSst {
  private maStrings: string[] = [];
  private maIndex = new Map<string, number>();
  private mnTotal = 0;

  /** Insert a plain string; the index of its si. */
  Insert(rString: string): number {
    return this.InsertXml(WriteText(rString));
  }

  /** Insert an edit text with its formatting runs (relative to the cell's pattern). */
  InsertRich(pText: EditTextObject, pPattern: ScPatternAttr): number {
    if (!IsRichText(pText)) return this.Insert(pText.GetString());
    let s = '';
    pText.GetParagraphs().forEach((para, nPara) => {
      // the run boundaries of the paragraph
      const cuts = new Set([0, para.aText.length]);
      for (const r of para.maCharAttribs) { cuts.add(Math.max(0, Math.min(para.aText.length, r.nStart))); cuts.add(Math.max(0, Math.min(para.aText.length, r.nEnd))); }
      const pos = [...cuts].sort((a, b) => a - b);
      for (let i = 0; i + 1 < pos.length; i++) {
        const a = pos[i]!, b = pos[i + 1]!;
        if (a === b) continue;
        const attribs: EditCharAttribs = {};
        for (const r of para.maCharAttribs) if (r.nStart <= a && r.nEnd >= b) Object.assign(attribs, r.aAttribs);
        delete attribs.URL; delete attribs.FIELD;
        let t = para.aText.slice(a, b);
        if (nPara > 0 && i === 0) t = `\n${t}`;
        s += `<r>${Object.keys(attribs).length ? RunProperties(attribs, pPattern) : ''}${WriteText(t)}</r>`;
      }
      if (nPara > 0 && !para.aText.length) s += `<r>${WriteText('\n')}</r>`;
    });
    return this.InsertXml(s);
  }

  private InsertXml(s: string): number {
    ++this.mnTotal;
    let n = this.maIndex.get(s);
    if (n === undefined) { n = this.maStrings.length; this.maStrings.push(s); this.maIndex.set(s, n); }
    return n;
  }

  IsEmpty(): boolean { return this.maStrings.length === 0; }

  SaveXml(): string {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.mnTotal}" uniqueCount="${this.maStrings.length}">`
      + this.maStrings.map((s) => `<si>${s}</si>`).join('') + '</sst>';
  }
}

/** XclExpHyperlink: a hyperlink of a cell; a "#Sheet.A1" URL is a location in the document. */
export interface XclExpHyperlink { ref: string; url: string }

/** The hyperlinks element of a sheet and the relations of its external targets. */
export function SaveHyperlinksXml(aLinks: XclExpHyperlink[], addRel: (target: string) => string): string {
  if (!aLinks.length) return '';
  let s = '<hyperlinks>';
  for (const l of aLinks) {
    if (l.url.startsWith('#')) {
      // a reference into the document: '#Sheet.A1' is 'Sheet!A1' in Excel
      let aLoc = l.url.slice(1);
      const nSep = aLoc.lastIndexOf('.');
      if (nSep > 0 && /^\$?[A-Za-z]{1,3}\$?\d+(:\$?[A-Za-z]{1,3}\$?\d+)?$/.test(aLoc.slice(nSep + 1))) aLoc = `${aLoc.slice(0, nSep)}!${aLoc.slice(nSep + 1)}`;
      s += `<hyperlink ref="${l.ref}" location="${escapeXml(aLoc)}" display="${escapeXml(aLoc)}"/>`;
    } else {
      const nHash = l.url.indexOf('#');
      const aTarget = nHash >= 0 ? l.url.slice(0, nHash) : l.url;
      const aLoc = nHash >= 0 ? l.url.slice(nHash + 1) : '';
      s += `<hyperlink ref="${l.ref}" r:id="${addRel(aTarget)}"${aLoc ? ` location="${escapeXml(aLoc)}"` : ''}/>`;
    }
  }
  return `${s}</hyperlinks>`;
}

// Data validation ============================================================

/** lcl_GetValidationType */
function lcl_GetValidationType(eMode: ScValidationMode): string {
  switch (eMode) {
    case ScValidationMode.SC_VALID_ANY: return 'none';
    case ScValidationMode.SC_VALID_WHOLE: return 'whole';
    case ScValidationMode.SC_VALID_DECIMAL: return 'decimal';
    case ScValidationMode.SC_VALID_LIST: return 'list';
    case ScValidationMode.SC_VALID_DATE: return 'date';
    case ScValidationMode.SC_VALID_TIME: return 'time';
    case ScValidationMode.SC_VALID_TEXTLEN: return 'textLength';
    case ScValidationMode.SC_VALID_CUSTOM: return 'custom';
  }
  return 'none';
}

/** lcl_GetOperatorType (with XclExpDV's mapping of the condition: NONE as equal) */
function lcl_GetOperatorType(eOp: ScConditionMode): string {
  switch (eOp) {
    case ScConditionMode.NONE:
    case ScConditionMode.Equal: return 'equal';
    case ScConditionMode.Less: return 'lessThan';
    case ScConditionMode.Greater: return 'greaterThan';
    case ScConditionMode.EqLess: return 'lessThanOrEqual';
    case ScConditionMode.EqGreater: return 'greaterThanOrEqual';
    case ScConditionMode.NotEqual: return 'notEqual';
    case ScConditionMode.Between: return 'between';
    case ScConditionMode.NotBetween: return 'notBetween';
  }
  // other conditions (a custom formula's Direct) leave the flags 0: EXC_DV_COND_BETWEEN
  return 'between';
}

/** lcl_GetErrorType (a macro is written as information) */
function lcl_GetErrorType(eStyle: ScValidErrorStyle): string {
  switch (eStyle) {
    case ScValidErrorStyle.SC_VALERR_STOP: return 'stop';
    case ScValidErrorStyle.SC_VALERR_WARNING: return 'warning';
    case ScValidErrorStyle.SC_VALERR_INFO:
    case ScValidErrorStyle.SC_VALERR_MACRO: return 'information';
  }
  return 'stop';
}

/** lcl_SetValidationText: maximum length allowed in Excel is 255 characters (an empty text is a
    NUL character, written as an empty attribute). */
const lcl_SetValidationText = (rText: string) => [...rText].slice(0, 255).join('');

/** XclTokenArrayHelper::GetStringList: the strings of a token array that is only strings
    separated by ocSep (spaces skipped), joined with cSep; null otherwise. */
function GetStringList(rScTokArr: ScTokenArray, cSep: string): string | null {
  const aTokens = rScTokArr.GetArray().filter((t) => t.GetOpCode() !== ocSpaces && t.GetOpCode() !== ocWhitespace);
  if (!aTokens.length) return '';
  let rStringList = '';
  for (let i = 0; i < aTokens.length; i++) {
    const t = aTokens[i]!;
    if (i % 2 === 0) {
      if (t.GetOpCode() !== ocPush || t.GetType() !== svString) return null;
      rStringList += t.GetString();
    } else {
      if (t.GetOpCode() !== ocSep) return null;
      rStringList += cSep;
    }
  }
  return aTokens.length % 2 === 1 ? rStringList : null;
}

/** XclExpDV: one validation with the ranges of its cells (SaveXml). */
class XclExpDV {
  readonly maScRanges = new ScRangeList();
  readonly mnScHandle: number;
  constructor(nScHandle: number) { this.mnScHandle = nScHandle; }
  InsertCellRange(rRange: ScRange): void { this.maScRanges.Join(rRange); }

  SaveXml(rDoc: ScDocument): string {
    const pValData = rDoc.GetValidationEntry(this.mnScHandle);
    if (!pValData) return '';
    // prompt box and error box
    const aInput = pValData.GetInput();
    const aErr = pValData.GetErrMsg();
    const eMode = pValData.GetDataMode();
    let maErrorTitle = lcl_SetValidationText(aErr.aTitle);
    // set INFO for validity with macro call, delete title (contains macro name)
    if (aErr.eStyle === ScValidErrorStyle.SC_VALERR_MACRO) maErrorTitle = '';
    const aSrcPos = pValData.GetSrcPos();

    // formulas
    let msFormula1 = '', msList = '';
    const xScTokArr = pValData.CreateFlatCopiedTokenArray(0);
    if (eMode === ScValidationMode.SC_VALID_LIST) {
      const aString = GetStringList(xScTokArr, '\n');
      if (aString !== null) {
        let bList = false;
        let sListBuf = '';
        let sFormulaBuf = '"';
        if (aString) {
          const aTokens = aString.split('\n');
          aTokens.forEach((aToken, i) => {
            if (aToken.includes(',')) { sListBuf += `"${aToken}"`; bList = true; } else sListBuf += aToken;
            sFormulaBuf += aToken.replace(/"/g, '""');
            if (i < aTokens.length - 1) { sFormulaBuf += ','; sListBuf += ','; }
          });
        }
        // maximum length allowed in Excel is 255 characters, and don't end with an empty token
        let nLen = sFormulaBuf.length;
        if (nLen > 256) { // 255 + beginning quote mark
          nLen = 256;
          if (sFormulaBuf[nLen - 1] === ',') --nLen;
          sFormulaBuf = sFormulaBuf.slice(0, nLen);
        }
        msFormula1 = sFormulaBuf + '"';
        if (bList) msList = sListBuf;
      }
    }

    // XESTRING_TO_PSZ: an empty text (the NUL character) leaves its attribute out
    const attr = (sName: string, sText: string) => (sText ? ` ${sName}="${escapeXml(sText).replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;')}"` : '');
    let xml = `<dataValidation allowBlank="${ToPsz(pValData.IsIgnoreBlank())}"${attr('error', lcl_SetValidationText(aErr.aMsg))} errorStyle="${lcl_GetErrorType(aErr.eStyle)}"${attr('errorTitle', maErrorTitle)}`
      + ` operator="${lcl_GetOperatorType(pValData.GetOperation())}"${attr('prompt', lcl_SetValidationText(aInput.aMsg))}${attr('promptTitle', lcl_SetValidationText(aInput.aTitle))}`
      // showDropDown should have been showNoDropDown - check oox/xlsx import for details
      + ` showDropDown="${ToPsz(pValData.GetListType() === TableValidationVisibility.INVISIBLE)}" showErrorMessage="${ToPsz(aErr.bShow)}" showInputMessage="${ToPsz(aInput.bShow)}"`
      + ` sqref="${this.maScRanges.Format(rDoc, ScRefFlags.VALID, FormulaGrammar.CONV_XL_OOX, ' ')}" type="${lcl_GetValidationType(eMode)}">`;
    if (msList) {
      xml += '<mc:AlternateContent xmlns:x12ac="http://schemas.microsoft.com/office/spreadsheetml/2011/1/ac" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">'
        + `<mc:Choice Requires="x12ac"><x12ac:list>${escapeXml(msList)}</x12ac:list></mc:Choice>`
        + `<mc:Fallback><formula1>${escapeXml(msFormula1)}</formula1></mc:Fallback></mc:AlternateContent>`;
    } else {
      if (!msFormula1 && xScTokArr.GetLen()) msFormula1 = pValData.GetExpression(aSrcPos, 0, FormulaGrammar.GRAM_OOXML);
      if (msFormula1) xml += `<formula1>${escapeXml(msFormula1)}</formula1>`;
    }
    if (pValData.CreateFlatCopiedTokenArray(1).GetLen()) {
      const msFormula2 = pValData.GetExpression(aSrcPos, 1, FormulaGrammar.GRAM_OOXML);
      if (msFormula2) xml += `<formula2>${escapeXml(msFormula2)}</formula2>`;
    }
    return xml + '</dataValidation>';
  }
}

/** XclExpDval: the data validations of a sheet, by their handle (SearchOrCreateDv keeps them sorted). */
export class XclExpDval {
  private readonly maDVList: XclExpDV[] = [];
  InsertCellRange(rRange: ScRange, nScHandle: number): void {
    let i = this.maDVList.findIndex((d) => d.mnScHandle >= nScHandle);
    if (i < 0) i = this.maDVList.length;
    if (this.maDVList[i]?.mnScHandle !== nScHandle) this.maDVList.splice(i, 0, new XclExpDV(nScHandle));
    this.maDVList[i]!.InsertCellRange(rRange);
  }
  SaveXml(rDoc: ScDocument): string {
    // XclExpDV::Finalize: only validations that exist
    const aList = this.maDVList.filter((d) => rDoc.GetValidationEntry(d.mnScHandle));
    if (!aList.length) return '';
    return `<dataValidations count="${aList.length}">${aList.map((d) => d.SaveXml(rDoc)).join('')}</dataValidations>`;
  }
}

// Conditional formatting ----------------------------------------------------

function GetOperatorString(eMode: ScConditionMode): { pRet: string | null; bFrmla2: boolean } {
  switch (eMode) {
    case ScConditionMode.Equal: return { pRet: 'equal', bFrmla2: false };
    case ScConditionMode.Less: return { pRet: 'lessThan', bFrmla2: false };
    case ScConditionMode.Greater: return { pRet: 'greaterThan', bFrmla2: false };
    case ScConditionMode.EqLess: return { pRet: 'lessThanOrEqual', bFrmla2: false };
    case ScConditionMode.EqGreater: return { pRet: 'greaterThanOrEqual', bFrmla2: false };
    case ScConditionMode.NotEqual: return { pRet: 'notEqual', bFrmla2: false };
    case ScConditionMode.Between: return { pRet: 'between', bFrmla2: true };
    case ScConditionMode.NotBetween: return { pRet: 'notBetween', bFrmla2: true };
    case ScConditionMode.BeginsWith: return { pRet: 'beginsWith', bFrmla2: false };
    case ScConditionMode.EndsWith: return { pRet: 'endsWith', bFrmla2: false };
    case ScConditionMode.ContainsText: return { pRet: 'containsText', bFrmla2: false };
    case ScConditionMode.NotContainsText: return { pRet: 'notContains', bFrmla2: false };
  }
  return { pRet: null, bFrmla2: false };
}

function GetTypeString(eMode: ScConditionMode): string {
  switch (eMode) {
    case ScConditionMode.Direct: return 'expression';
    case ScConditionMode.Top10: case ScConditionMode.TopPercent: case ScConditionMode.Bottom10: case ScConditionMode.BottomPercent: return 'top10';
    case ScConditionMode.AboveAverage: case ScConditionMode.BelowAverage: case ScConditionMode.AboveEqualAverage: case ScConditionMode.BelowEqualAverage: return 'aboveAverage';
    case ScConditionMode.NotDuplicate: return 'uniqueValues';
    case ScConditionMode.Duplicate: return 'duplicateValues';
    case ScConditionMode.Error: return 'containsErrors';
    case ScConditionMode.NoError: return 'notContainsErrors';
    case ScConditionMode.BeginsWith: return 'beginsWith';
    case ScConditionMode.EndsWith: return 'endsWith';
    case ScConditionMode.ContainsText: return 'containsText';
    case ScConditionMode.NotContainsText: return 'notContainsText';
  }
  return 'cellIs';
}

const IsTopBottomRule = (eMode: ScConditionMode) => eMode === ScConditionMode.Top10 || eMode === ScConditionMode.Bottom10
  || eMode === ScConditionMode.TopPercent || eMode === ScConditionMode.BottomPercent;

const IsTextRule = (eMode: ScConditionMode) => eMode === ScConditionMode.BeginsWith || eMode === ScConditionMode.EndsWith
  || eMode === ScConditionMode.ContainsText || eMode === ScConditionMode.NotContainsText;

function RequiresFormula(eMode: ScConditionMode): boolean {
  if (IsTopBottomRule(eMode)) return false;
  else if (IsTextRule(eMode)) return false;
  switch (eMode) {
    case ScConditionMode.NoError: case ScConditionMode.Error: case ScConditionMode.Duplicate: case ScConditionMode.NotDuplicate: return false;
  }
  return true;
}

const RequiresFixedFormula = (eMode: ScConditionMode) => eMode === ScConditionMode.NoError || eMode === ScConditionMode.Error || IsTextRule(eMode);

function GetFixedFormula(eMode: ScConditionMode, rAddress: ScAddress, rText: string): string {
  const aPos = `${ScColToAlpha(rAddress.Col())}${rAddress.Row() + 1}`;
  // double quotes in rText need to be escaped
  const aText = rText.replace(/"/g, '""');
  switch (eMode) {
    case ScConditionMode.Error: return `ISERROR(${aPos})`;
    case ScConditionMode.NoError: return `NOT(ISERROR(${aPos}))`;
    case ScConditionMode.BeginsWith: return `LEFT(${aPos},LEN("${aText}"))="${aText}"`;
    case ScConditionMode.EndsWith: return `RIGHT(${aPos},LEN("${aText}"))="${aText}"`;
    case ScConditionMode.ContainsText: return `NOT(ISERROR(SEARCH("${aText}",${aPos})))`;
    case ScConditionMode.NotContainsText: return `ISERROR(SEARCH("${aText}",${aPos}))`;
  }
  return '';
}

/** XclExpCFImpl::SaveXml: one cfRule. */
function SaveCFXml(rDoc: ScDocument, rFormatEntry: ScCondFormatEntry, nPriority: number, aOrigin: ScAddress, nDxfId: number): string {
  const eOperation = rFormatEntry.GetOperation();
  const bAboveAverage = eOperation === ScConditionMode.AboveAverage || eOperation === ScConditionMode.AboveEqualAverage;
  const bEqualAverage = eOperation === ScConditionMode.AboveEqualAverage || eOperation === ScConditionMode.BelowEqualAverage;
  const bBottom = eOperation === ScConditionMode.Bottom10 || eOperation === ScConditionMode.BottomPercent;
  const bPercent = eOperation === ScConditionMode.TopPercent || eOperation === ScConditionMode.BottomPercent;
  let aRank = '0';
  // position and formula grammar are not important, we only store a number there
  if (IsTopBottomRule(eOperation)) aRank = rFormatEntry.GetExpression(new ScAddress(0, 0, 0), 0);
  let aText = '';
  if (IsTextRule(eOperation)) {
    // we need to write the text without quotes: the string from the token array
    const pTokenArray = rFormatEntry.CreateFlatCopiedTokenArray(0);
    const t = pTokenArray.GetArray()[0];
    if (t) aText = t.GetType() === svDouble ? GetInputLineString(t.GetDouble(), 'General', 'en-US') : t.GetString();
  }
  const { pRet, bFrmla2 } = GetOperatorString(eOperation);
  const ToPsz10 = (b: boolean) => (b ? '1' : '0');
  let xml = `<cfRule type="${GetTypeString(eOperation)}" priority="${nPriority + 1}"${pRet ? ` operator="${pRet}"` : ''}`
    + ` aboveAverage="${ToPsz10(bAboveAverage)}" equalAverage="${ToPsz10(bEqualAverage)}" bottom="${ToPsz10(bBottom)}" percent="${ToPsz10(bPercent)}"`
    + ` rank="${escapeXml(aRank)}" text="${escapeXml(aText)}" dxfId="${nDxfId}">`;
  // Set correct tab for maOrigin from GetValidSrcPos() of the format-entry.
  const aSrcPos = rFormatEntry.GetSrcPos();
  if (RequiresFixedFormula(eOperation)) {
    xml += `<formula>${escapeXml(GetFixedFormula(eOperation, aOrigin, aText))}</formula>`;
  } else if (RequiresFormula(eOperation)) {
    xml += `<formula>${escapeXml(rFormatEntry.GetExpression(aSrcPos, 0, FormulaGrammar.GRAM_OOXML))}</formula>`;
    if (bFrmla2) xml += `<formula>${escapeXml(rFormatEntry.GetExpression(aSrcPos, 1, FormulaGrammar.GRAM_OOXML))}</formula>`;
  }
  return xml + '</cfRule>';
}

/** XclExpCondFormatBuffer::SaveXml: the conditionalFormatting elements of a sheet (XclExpCondfmt). */
export function SaveCondFormatsXml(rDoc: ScDocument, nTab: number, GetDxfId: (rStyleName: string) => number): string {
  const pCondFmtList = rDoc.GetCondFormList(nTab);
  if (!pCondFmtList) return '';
  let xml = '';
  let rIndex = 0;
  for (const rCondFormat of pCondFmtList) {
    const aScRanges = rCondFormat.GetRange();
    if (!aScRanges.size()) continue;
    const aOrigin = aScRanges.Combine().aStart;
    let aCFList = '';
    for (let nIndex = 0; nIndex < rCondFormat.size(); ++nIndex) {
      const pFormatEntry = rCondFormat.GetEntry(nIndex);
      if (pFormatEntry) aCFList += SaveCFXml(rDoc, pFormatEntry, ++rIndex, aOrigin, GetDxfId(pFormatEntry.GetStyle()));
    }
    // IsValidForXml
    if (!aCFList) continue;
    const msSeqRef = aScRanges.Format(rDoc, ScRefFlags.VALID, FormulaGrammar.CONV_XL_OOX, ' ', true);
    xml += `<conditionalFormatting sqref="${msSeqRef}">${aCFList}</conditionalFormatting>`;
  }
  return xml;
}
