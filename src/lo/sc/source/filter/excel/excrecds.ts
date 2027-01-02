// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/excrecds.cxx partial
// The protection records' OOXML: XclExpSheetProtection::SaveXml (sheetProtection with its
// password hashes, options and protectedRanges) and excdoc.cxx's lcl_AddWorkbookProtection
// (workbookProtection, written by XclExpWindowProtection and XclExpProtection; XclExpPassHash
// writes nothing in OOXML), and the AutoFilter of a sheet: ExcAutoFilterRecs with its
// XclExpAutofilter columns (ExcFilterCondition, top 10, value lists, dates) written as autoFilter
// (SaveXml), HasFilterMode for sheetPr. Reduced: the sort by a custom list (sortState) is not written; an advanced
// filter writes no Criteria and Extract names; the BIFF records are not written.
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDBData } from '../../core/tool/dbdata.ts';
import { ScQueryConnect, ScQueryOp } from '../../../inc/global.ts';
import { ScQueryEntry, type ScQueryEntryItem } from '../../../inc/queryentry.ts';
import type { XclExpXFBuffer } from './xestyle.ts';
import { ScMF } from '../../../inc/scitems.ts';
import { ScRange } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { IsNumberFormat } from '../../../../svl/source/numbers/zforlist.ts';
import { ScRefFlags, type SCTAB } from '../../../inc/address.ts';
import { ScDocProtection, ScOoxPasswordHash, ScPasswordHash, ScTableProtectionOption } from '../../../inc/tabprotection.ts';
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';

const ToPsz = (b: boolean) => (b ? 'true' : 'false');

/** XclExpSheetProtection::SaveXml */
export function SaveSheetProtectionXml(rDoc: ScDocument, nTab: SCTAB): string {
  if (!rDoc.IsTabProtected(nTab)) return '';
  const pTabProtect = rDoc.GetTabProtection(nTab);
  if (!pTabProtect) return '';

  const rPH = pTabProtect.getOoxPasswordHash();
  // Do not write any hash attributes if there is no password.
  const aPH = rPH.hasPassword() ? rPH : new ScOoxPasswordHash();

  const aHash = pTabProtect.getPasswordHash(ScPasswordHash.PASSHASH_XL);
  const sHash = aHash.length >= 2 ? ((aHash[0]! << 8) | aHash[1]!).toString(16) : null;
  const O = ScTableProtectionOption;
  const opt = (o: ScTableProtectionOption) => pTabProtect.isOptionEnabled(o);
  const attrs: [string, string | null][] = [
    ['algorithmName', aPH.maAlgorithmName || null],
    ['hashValue', aPH.maHashValue || null],
    ['saltValue', aPH.maSaltValue || null],
    ['spinCount', aPH.mnSpinCount ? String(aPH.mnSpinCount) : null],
    ['sheet', ToPsz(true)],
    ['password', sHash],
    ['objects', opt(O.OBJECTS) ? null : ToPsz(true)],
    ['scenarios', opt(O.SCENARIOS) ? null : ToPsz(true)],
    ['formatCells', opt(O.FORMAT_CELLS) ? ToPsz(false) : null],
    ['formatColumns', opt(O.FORMAT_COLUMNS) ? ToPsz(false) : null],
    ['formatRows', opt(O.FORMAT_ROWS) ? ToPsz(false) : null],
    ['insertColumns', opt(O.INSERT_COLUMNS) ? ToPsz(false) : null],
    ['insertRows', opt(O.INSERT_ROWS) ? ToPsz(false) : null],
    ['insertHyperlinks', opt(O.INSERT_HYPERLINKS) ? ToPsz(false) : null],
    ['deleteColumns', opt(O.DELETE_COLUMNS) ? ToPsz(false) : null],
    ['deleteRows', opt(O.DELETE_ROWS) ? ToPsz(false) : null],
    ['selectLockedCells', opt(O.SELECT_LOCKED_CELLS) ? null : ToPsz(true)],
    ['sort', opt(O.SORT) ? ToPsz(false) : null],
    ['autoFilter', opt(O.AUTOFILTER) ? ToPsz(false) : null],
    ['pivotTables', opt(O.PIVOT_TABLES) ? ToPsz(false) : null],
    ['selectUnlockedCells', opt(O.SELECT_UNLOCKED_CELLS) ? null : ToPsz(true)],
  ];
  let s = `<sheetProtection${attrs.filter(([, v]) => v !== null).map(([k, v]) => ` ${k}="${escapeXml(v!)}"`).join('')}/>`;

  const rProts = pTabProtect.getEnhancedProtection();
  if (!rProts.length) return s;

  s += '<protectedRanges>';
  for (const rProt of rProts) {
    if (!rProt.maRangeList) continue; // Excel refuses to open if sqref is missing from a protectedRange

    const sqref = rProt.maRangeList.Format(rDoc, ScRefFlags.VALID, FormulaGrammar.CONV_XL_OOX, ' '); // XclXmlUtils::ToOString
    const a: [string, string | null][] = [
      ['name', rProt.maTitle || null],
      ['securityDescriptor', rProt.maSecurityDescriptorXML || null],
      /* XXX 'password' is not part of OOXML, but Excel2013
       * writes it if loaded from BIFF, in which case
       * 'algorithmName', 'hashValue', 'saltValue' and
       * 'spinCount' are absent; so do we if it was present. */
      ['password', rProt.mnPasswordVerifier ? rProt.mnPasswordVerifier.toString(16) : null],
      ['algorithmName', rProt.maPasswordHash.maAlgorithmName || null],
      ['hashValue', rProt.maPasswordHash.maHashValue || null],
      ['saltValue', rProt.maPasswordHash.maSaltValue || null],
      ['spinCount', rProt.maPasswordHash.mnSpinCount ? String(rProt.maPasswordHash.mnSpinCount) : null],
      ['sqref', sqref],
    ];
    s += `<protectedRange${a.filter(([, v]) => v !== null).map(([k, v]) => ` ${k}="${escapeXml(v!)}"`).join('')}/>`;
  }
  s += '</protectedRanges>';
  return s;
}

/** lcl_AddWorkbookProtection (excdoc.cxx): lockWindows and lockStructure of a protected document. */
export function SaveWorkbookProtectionXml(rDoc: ScDocument): string {
  const pProtect = rDoc.GetDocProtection();
  if (pProtect && pProtect.isProtected())
    return `<workbookProtection lockWindows="${ToPsz(pProtect.isOptionEnabled(ScDocProtection.WINDOWS))}" lockStructure="${ToPsz(pProtect.isOptionEnabled(ScDocProtection.STRUCTURE))}"/>`;
  return '<workbookProtection/>';
}

// AutoFilter -----------------------------------------------------------------

const EXC_AFTYPE_NOTUSED = 0x00, EXC_AFTYPE_STRING = 0x06, EXC_AFTYPE_EMPTY = 0x0C, EXC_AFTYPE_NOTEMPTY = 0x0E;
const EXC_AFOPER_NONE = 0x00, EXC_AFOPER_LESS = 0x01, EXC_AFOPER_EQUAL = 0x02, EXC_AFOPER_LESSEQUAL = 0x03,
  EXC_AFOPER_GREATER = 0x04, EXC_AFOPER_NOTEQUAL = 0x05, EXC_AFOPER_GREATEREQUAL = 0x06;
const EXC_AFFLAG_AND = 0x0000, EXC_AFFLAG_OR = 0x0001, EXC_AFFLAG_ANDORMASK = 0x0003, EXC_AFFLAG_SIMPLE1 = 0x0004,
  EXC_AFFLAG_SIMPLE2 = 0x0008, EXC_AFFLAG_TOP10 = 0x0010, EXC_AFFLAG_TOP10TOP = 0x0020, EXC_AFFLAG_TOP10PERC = 0x0040;

/** ExcFilterCondition */
class ExcFilterCondition {
  nType: number = EXC_AFTYPE_NOTUSED;
  nOper: number = EXC_AFOPER_EQUAL;
  pText: string | null = null;
  IsEmpty(): boolean { return this.nType === EXC_AFTYPE_NOTUSED; }
  SetCondition(nTp: number, nOp: number, pT: string | null): void { this.nType = nTp; this.nOper = nOp; this.pText = pT; }
  SaveXml(): string {
    if (this.IsEmpty()) return '';
    const lcl_GetOperator = (nOper: number) => ({ [EXC_AFOPER_EQUAL]: 'equal', [EXC_AFOPER_GREATER]: 'greaterThan', [EXC_AFOPER_GREATEREQUAL]: 'greaterThanOrEqual',
      [EXC_AFOPER_LESS]: 'lessThan', [EXC_AFOPER_LESSEQUAL]: 'lessThanOrEqual', [EXC_AFOPER_NOTEQUAL]: 'notEqual' } as Record<number, string>)[nOper] ?? '**none**';
    const aVal = this.nType === EXC_AFTYPE_STRING ? this.pText ?? '' : '';
    return `<customFilter operator="${lcl_GetOperator(this.nOper)}" val="${escapeXml(aVal)}"/>`;
  }
}

/** XclExpAutofilter: the filter of one column. */
class XclExpAutofilter {
  meType: 'FilterCondition' | 'MultiValue' | 'BlankValue' | 'ColorValue' | 'Empty';
  readonly nCol: number;
  bIsButtonHidden = false;
  nFlags = 0;
  bHasBlankValue = false;
  readonly aCond = [new ExcFilterCondition(), new ExcFilterCondition()];
  readonly maMultiValues: string[] = [];
  readonly maDateValues: string[] = [];
  /** maColorValues: the colour and whether it is the background's */
  mpColorItem: ScQueryEntryItem | null = null;
  constructor(nC: number, bIsEmpty = false) { this.nCol = nC; this.meType = bIsEmpty ? 'Empty' : 'FilterCondition'; }

  GetCol(): number { return this.nCol; }
  HasTop10(): boolean { return (this.nFlags & EXC_AFFLAG_TOP10) !== 0; }
  HasCondition(): boolean { return !this.aCond[0]!.IsEmpty(); }
  SetButtonHidden(bValue: boolean): void { this.bIsButtonHidden = bValue; }

  private AddCondition(eConn: number, nType: number, nOp: number, pText: string | null, bSimple = false): boolean {
    if (!this.aCond[1]!.IsEmpty()) return false;
    const nInd = this.aCond[0]!.IsEmpty() ? 0 : 1;
    if (nInd === 1) this.nFlags |= (eConn === ScQueryConnect.SC_OR) ? EXC_AFFLAG_OR : EXC_AFFLAG_AND;
    if (bSimple) this.nFlags |= (nInd === 0) ? EXC_AFFLAG_SIMPLE1 : EXC_AFFLAG_SIMPLE2;
    this.aCond[nInd]!.SetCondition(nType, nOp, pText);
    return true;
  }

  /** AddEntry (EXC_OUTPUT_XML_2007): returns whether the entry conflicts. */
  AddEntry(rEntry: ScQueryEntry): boolean {
    const rItems = rEntry.GetQueryItems();
    if (!rItems.length) { this.meType = 'BlankValue'; return false; }
    if (rItems.length > 1) { this.AddMultiValueEntry(rEntry); return false; }
    let bConflict = false;
    let sText = '';
    const rItem = rItems[0]!;
    if (rItem.maString) {
      sText = rItem.maString;
      switch (rEntry.eOp) {
        case ScQueryOp.SC_CONTAINS: case ScQueryOp.SC_DOES_NOT_CONTAIN: sText = '*' + sText + '*'; break;
        case ScQueryOp.SC_BEGINS_WITH: case ScQueryOp.SC_DOES_NOT_BEGIN_WITH: sText += '*'; break;
        case ScQueryOp.SC_ENDS_WITH: case ScQueryOp.SC_DOES_NOT_END_WITH: sText = '*' + sText; break;
      }
    }
    if (rEntry.IsQueryByEmpty()) {
      bConflict = !this.AddCondition(rEntry.eConnect, EXC_AFTYPE_EMPTY, EXC_AFOPER_NONE, null, true);
      this.bHasBlankValue = true;
    } else if (rEntry.IsQueryByNonEmpty()) {
      bConflict = !this.AddCondition(rEntry.eConnect, EXC_AFTYPE_NOTEMPTY, EXC_AFOPER_NONE, null, true);
    } else if (rEntry.IsQueryByTextColor() || rEntry.IsQueryByBackgroundColor()) {
      // AddColorEntry
      this.meType = 'ColorValue';
      this.mpColorItem = rItem;
    } else {
      let nNewFlags = 0x0000;
      switch (rEntry.eOp) {
        case ScQueryOp.SC_TOPVAL: nNewFlags = EXC_AFFLAG_TOP10 | EXC_AFFLAG_TOP10TOP; break;
        case ScQueryOp.SC_BOTVAL: nNewFlags = EXC_AFFLAG_TOP10; break;
        case ScQueryOp.SC_TOPPERC: nNewFlags = EXC_AFFLAG_TOP10 | EXC_AFFLAG_TOP10TOP | EXC_AFFLAG_TOP10PERC; break;
        case ScQueryOp.SC_BOTPERC: nNewFlags = EXC_AFFLAG_TOP10 | EXC_AFFLAG_TOP10PERC; break;
      }
      const bNewTop10 = (nNewFlags & EXC_AFFLAG_TOP10) !== 0;
      bConflict = this.HasTop10() && bNewTop10;
      if (!bConflict) {
        if (bNewTop10) {
          let fVal = 0.0;
          const r = IsNumberFormat(sText, 'en-US');
          if (r) {
            fVal = r.value;
            if (fVal < 0) fVal = 0;
            if (fVal >= 501) fVal = 500;
          }
          this.nFlags |= nNewFlags | (Math.trunc(fVal) << 7);
        } else {
          if (rEntry.eOp === ScQueryOp.SC_EQUAL) { this.AddMultiValueEntry(rEntry); return false; }
          let nOper = EXC_AFOPER_NONE;
          switch (rEntry.eOp as number) {
            case ScQueryOp.SC_EQUAL: nOper = EXC_AFOPER_EQUAL; break;
            case ScQueryOp.SC_LESS: nOper = EXC_AFOPER_LESS; break;
            case ScQueryOp.SC_GREATER: nOper = EXC_AFOPER_GREATER; break;
            case ScQueryOp.SC_LESS_EQUAL: nOper = EXC_AFOPER_LESSEQUAL; break;
            case ScQueryOp.SC_GREATER_EQUAL: nOper = EXC_AFOPER_GREATEREQUAL; break;
            case ScQueryOp.SC_NOT_EQUAL: nOper = EXC_AFOPER_NOTEQUAL; break;
            case ScQueryOp.SC_CONTAINS: case ScQueryOp.SC_BEGINS_WITH: case ScQueryOp.SC_ENDS_WITH: nOper = EXC_AFOPER_EQUAL; break;
            case ScQueryOp.SC_DOES_NOT_CONTAIN: case ScQueryOp.SC_DOES_NOT_BEGIN_WITH: case ScQueryOp.SC_DOES_NOT_END_WITH: nOper = EXC_AFOPER_NOTEQUAL; break;
          }
          bConflict = !this.AddCondition(rEntry.eConnect, EXC_AFTYPE_STRING, nOper, sText);
        }
      }
    }
    return bConflict;
  }

  private AddMultiValueEntry(rEntry: ScQueryEntry): void {
    this.meType = 'MultiValue';
    for (const rItem of rEntry.GetQueryItems()) {
      if (!rItem.maString) this.bHasBlankValue = true;
      else if (rItem.meType === ScQueryEntry.ByDate) this.maDateValues.push(rItem.maString);
      else this.maMultiValues.push(rItem.maString);
    }
  }

  SaveXml(rDxfs: XclExpXFBuffer): string {
    if (this.meType === 'FilterCondition' && !this.HasCondition() && !this.HasTop10()) return '';
    let xml = `<filterColumn colId="${this.nCol}"${this.bIsButtonHidden ? ' hiddenButton="1"' : ''}>`;
    switch (this.meType) {
      case 'FilterCondition':
        if (this.HasTop10()) {
          xml += `<top10 top="${ToPsz(!!(this.nFlags & EXC_AFFLAG_TOP10TOP))}" percent="${ToPsz(!!(this.nFlags & EXC_AFFLAG_TOP10PERC))}" val="${this.nFlags >> 7}"/>`;
        } else {
          xml += `<customFilters and="${ToPsz((this.nFlags & EXC_AFFLAG_ANDORMASK) === EXC_AFFLAG_AND)}">${this.aCond[0]!.SaveXml()}${this.aCond[1]!.SaveXml()}</customFilters>`;
        }
        break;
      case 'BlankValue': xml += '<filters blank="1"/>'; break;
      case 'MultiValue':
        xml += this.bHasBlankValue ? '<filters blank="1">' : '<filters>';
        for (const v of this.maMultiValues) xml += `<filter val="${escapeXml(v)}"/>`;
        for (const rDateValue of this.maDateValues) {
          const aDateGroup = ['year', 'month', 'day'];
          let a = '';
          rDateValue.split('-').slice(0, 3).forEach((kw, i) => { kw = kw.trim(); if (kw) a += ` ${aDateGroup[i]}="${escapeXml(kw)}"`; });
          xml += `<dateGroupItem${a} dateTimeGrouping="day"/>`;
        }
        xml += '</filters>';
        break;
      case 'ColorValue': {
        const bBackground = this.mpColorItem!.meType === ScQueryEntry.ByBackgroundColor;
        xml += `<colorFilter cellColor="${bBackground ? 1 : 0}" dxfId="${rDxfs.GetDxfByColor(this.mpColorItem!.maColor, bBackground)}"/>`;
        break;
      }
      case 'Empty': break;
    }
    return xml + '</filterColumn>';
  }
}

/** ExcAutoFilterRecs: the AutoFilter of a sheet (or a table, with pDefinedData). */
export class ExcAutoFilterRecs {
  private readonly maFilterList: XclExpAutofilter[] = [];
  private mbAutoFilter = false;
  private mbFilterMode = false;
  /** The range of the filter (maRef); null without one. */
  maRef: ScRange | null = null;
  /** The range of the built-in name _FilterDatabase of the sheet (InsertBuiltInName). */
  maFilterDatabase: ScRange | null = null;

  constructor(rDoc: ScDocument, nTab: SCTAB, pDefinedData: ScDBData | null = null) {
    const pData = pDefinedData ?? rDoc.GetAnonymousDBData(nTab);
    let bFound = false, bAdvanced = false;
    if (pData) {
      bAdvanced = pData.GetAdvancedQuerySource() !== null;
      bFound = pData.HasQueryParam() || pData.HasAutoFilter() || bAdvanced;
    }
    if (!bFound || !pData) return;

    const aParam = pData.GetQueryParam();
    const aRange = new ScRange(aParam.nCol1, aParam.nRow1, aParam.nTab, aParam.nCol2, aParam.nRow2, aParam.nTab);
    aRange.PutInOrder();
    this.maRef = aRange;

    // #i2394# built-in defined names must be sorted by containing sheet name
    if (!pDefinedData) this.maFilterDatabase = aRange;

    // advanced filter
    if (bAdvanced) {
      this.mbFilterMode = true;
      return;
    }
    // AutoFilter
    let bConflict = false, bContLoop = true, bHasOr = false;
    const nFirstField = aParam.GetEntry(0).nField;
    const nRow = aRange.aStart.Row();
    // create AUTOFILTER records for filtered columns
    for (let nEntry = 0; !bConflict && bContLoop && nEntry < aParam.GetEntryCount(); nEntry++) {
      const rEntry = aParam.GetEntry(nEntry);
      bContLoop = rEntry.bDoQuery;
      if (bContLoop) {
        const nCol = rEntry.nField;
        const pFilter = this.GetByCol(nCol - aRange.aStart.Col());
        const nFlag = rDoc.GetAttr(nCol, nRow, nTab, 'ATTR_MERGE_FLAG');
        pFilter.SetButtonHidden(!(nFlag & ScMF.Auto));
        if (nEntry > 0) bHasOr ||= (rEntry.eConnect === ScQueryConnect.SC_OR);
        bConflict = (nEntry > 1) && bHasOr;
        if (!bConflict) bConflict = (nEntry === 1) && (rEntry.eConnect === ScQueryConnect.SC_OR) && (nFirstField !== rEntry.nField);
        if (!bConflict) bConflict = pFilter.AddEntry(rEntry);
      }
    }
    let nColId = 0;
    for (let nCol = aRange.aStart.Col(); nCol <= aRange.aEnd.Col(); nCol++, nColId++) {
      const nFlag = rDoc.GetAttr(nCol, nRow, nTab, 'ATTR_MERGE_FLAG');
      const bIsButtonHidden = !(nFlag & ScMF.Auto);
      if (bIsButtonHidden) {
        // Check if the filter for this column already exists
        if (!this.maFilterList.some((x) => x.GetCol() === nCol)) {
          const xFilter = new XclExpAutofilter(nColId, /*bIsEmpty*/ true);
          xFilter.SetButtonHidden(true);
          this.maFilterList.push(xFilter);
        }
      }
    }
    // additional tests for conflicts
    for (let nPos = 0; !bConflict && nPos < this.maFilterList.length; ++nPos) {
      const xFilter = this.maFilterList[nPos]!;
      bConflict = xFilter.HasCondition() && xFilter.HasTop10();
    }
    if (bConflict) this.maFilterList.length = 0;
    if (this.maFilterList.length) this.mbFilterMode = true;
    if (!this.maFilterList.length && !bConflict) this.mbAutoFilter = true;
  }

  private GetByCol(nCol: number): XclExpAutofilter {
    for (const xFilter of this.maFilterList) if (xFilter.GetCol() === nCol) return xFilter;
    const xFilter = new XclExpAutofilter(nCol);
    this.maFilterList.push(xFilter);
    return xFilter;
  }

  HasFilterMode(): boolean { return this.mbFilterMode; }

  SaveXml(rDoc: ScDocument, rDxfs: XclExpXFBuffer): string {
    if (!this.maFilterList.length && !this.mbAutoFilter) return '';
    const aRef = new ScRangeList();
    aRef.push_back(this.maRef!);
    return `<autoFilter ref="${aRef.Format(rDoc, ScRefFlags.VALID, FormulaGrammar.CONV_XL_OOX)}">${this.maFilterList.map((x) => x.SaveXml(rDxfs)).join('')}</autoFilter>`;
  }
}
