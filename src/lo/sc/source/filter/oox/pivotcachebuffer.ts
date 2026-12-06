// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/pivotcachebuffer.cxx reduced
// @upstream sc/source/filter/oox/pivotcachefragment.cxx reduced
// The pivot caches of an OOXML workbook (PivotCacheBuffer, PivotCache, PivotCacheField,
// PivotCacheItemList, PivotCacheItem), read from their pivotCacheDefinition parts
// (PivotCacheDefinitionFragment, PivotCacheFieldContext): the definition, the worksheet source
// (a cell range on a sheet, a defined name or a table) and the cache fields with their shared
// items. Reduced: the fragments read parsed XML trees; BIFF12 (XLSB) records are not read; field
// groups (fieldGroup: numeric, date and parent grouping) are not converted, and calculated fields
// are not imported (both reported as lost by the caller through hasGroupItems/hasFieldGroup);
// the source data of an external source or a deleted sheet is restored from the cache records on
// a new sheet "DPCache_<sheet>" (prepareSourceDataSheet, PivotCacheRecordsFragment), where dates
// are written as numbers without a date format, booleans as numbers and errors as text (upstream
// writes them as formulas).
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import type { AttributeList } from '../../../../oox/source/helper/attributelist.ts';
import { SC_TAB_APPEND, type ScRange, type SCTAB } from '../../../inc/address.ts';
import { ScSetStringParam } from '../../../inc/stringutil.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDPObject } from '../../core/data/dpobject.ts';
import type { ScDPSaveDimension } from '../../core/data/dpsave.ts';
import type { AddressConverter } from './addressconverter.ts';
import type { TableBuffer } from './tablebuffer.ts';
import type { UnitConverter, UtilDateTime } from './unitconverter.ts';
import { attrs, kids, ln } from './stylesbuffer.ts';

/** The workbook the caches need (WorkbookHelper). */
export interface PivotCacheContext {
  doc: ScDocument;
  addressConverter: AddressConverter;
  unitConverter: UnitConverter;
  tables: TableBuffer;
  /** Relations::getFragmentPathFromRelId and the external targets of a part. */
  rels(part: string): Map<string, { type: string; target: string; external: boolean }>;
  xml(path: string): XmlElement | undefined;
}

/** SheetDataBuffer::setStringCell: a text cell. */
function setStringCell(rDoc: ScDocument, nCol: number, nRow: number, nTab: SCTAB, rText: string): void {
  const aParam = new ScSetStringParam();
  aParam.setTextInput();
  rDoc.SetString(nCol, nRow, nTab, rText, aParam);
}

/** AttributeList::getDateTime: "YYYY-MM-DDThh:mm:ss". */
function getDateTime(rAttribs: AttributeList, nAttrToken: string): UtilDateTime {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?/.exec(rAttribs.getString(nAttrToken, '')!);
  if (!m) return { Year: 0, Month: 0, Day: 0, Hours: 0, Minutes: 0, Seconds: 0, NanoSeconds: 0 };
  return { Year: +m[1]!, Month: +m[2]!, Day: +m[3]!, Hours: +(m[4] ?? 0), Minutes: +(m[5] ?? 0), Seconds: +(m[6] ?? 0), NanoSeconds: 0 };
}

export class PivotCacheItem {
  maValue: string | number | boolean | UtilDateTime = '';
  mnType = 'm';
  mbUnused = false;

  readString(rAttribs: AttributeList): void {
    this.maValue = rAttribs.getXString('v', '')!;
    this.mnType = 's';
  }

  readNumeric(rAttribs: AttributeList): void {
    this.maValue = rAttribs.getDouble('v', 0.0);
    this.mnType = 'n';
    this.mbUnused = rAttribs.getBool('u', false);
  }

  readDate(rAttribs: AttributeList): void {
    this.maValue = getDateTime(rAttribs, 'v');
    this.mnType = 'd';
  }

  readBool(rAttribs: AttributeList): void {
    this.maValue = rAttribs.getBool('v', false);
    this.mnType = 'b';
  }

  readError(rAttribs: AttributeList): void {
    this.maValue = rAttribs.getXString('v', '')!;
    this.mnType = 'e';
  }

  readIndex(rAttribs: AttributeList): void {
    this.maValue = rAttribs.getInteger('v', -1);
    this.mnType = 'x';
  }

  setStringValue(sString: string): void {
    this.mnType = 's';
    this.maValue = sString;
  }

  getType(): string { return this.mnType; }
  getValue(): string | number | boolean | UtilDateTime { return this.maValue; }

  getName(): string {
    switch (this.mnType) {
      case 'm': return '';
      case 's': return this.maValue as string;
      case 'n': return String(this.maValue as number); // !TODO
      case 'i': return String(this.maValue as number);
      case 'd': return ''; // !TODO
      case 'b': return String(this.maValue as boolean); // !TODO
      case 'e': return ''; // !TODO
    }
    return '';
  }

  getFormattedName(rSaveDim: ScDPSaveDimension, pObj: ScDPObject, rUnitConverter: UnitConverter): string {
    switch (this.mnType) {
      case 'm': return '';
      case 's': return this.maValue as string;
      case 'n': return pObj.GetFormattedString(rSaveDim.GetName(), this.maValue as number);
      case 'i': return pObj.GetFormattedString(rSaveDim.GetName(), this.maValue as number);
      case 'b': return pObj.GetFormattedString(rSaveDim.GetName(), (this.maValue as boolean) ? 1 : 0);
      case 'd': {
        const aDateTime = this.maValue as UtilDateTime;
        if (aDateTime.Year === 0) return ''; // invalid date
        return pObj.GetFormattedString(rSaveDim.GetName(), rUnitConverter.calcSerialFromDateTime(aDateTime));
      }
      case 'e': return this.maValue as string;
    }
    return '';
  }
}

export class PivotCacheItemList {
  readonly maItems: PivotCacheItem[] = [];

  /** importItem: one of the elements m, s, n, d, b, e. */
  importItem(nElement: string, rAttribs: AttributeList): void {
    const rItem = this.createItem();
    switch (nElement) {
      case 'm': break;
      case 's': rItem.readString(rAttribs); break;
      case 'n': rItem.readNumeric(rAttribs); break;
      case 'd': rItem.readDate(rAttribs); break;
      case 'b': rItem.readBool(rAttribs); break;
      case 'e': rItem.readError(rAttribs); break;
    }
  }

  empty(): boolean { return this.maItems.length === 0; }
  size(): number { return this.maItems.length; }

  getCacheItem(nItemIdx: number): PivotCacheItem | null { return this.maItems[nItemIdx] ?? null; }

  getCacheItemNames(): string[] { return this.maItems.map((rItem) => rItem.getName()); }

  private createItem(): PivotCacheItem {
    const rItem = new PivotCacheItem();
    this.maItems.push(rItem);
    return rItem;
  }
}

export interface PCFieldModel {
  maName: string; maCaption: string; maPropertyName: string; maFormula: string;
  mnNumFmtId: number; mnSqlType: number; mnHierarchy: number; mnLevel: number; mnMappingCount: number;
  mbDatabaseField: boolean; mbServerField: boolean; mbUniqueList: boolean; mbMemberPropField: boolean;
}

export class PivotCacheField {
  readonly maFieldModel: PCFieldModel;
  readonly maSharedItems = new PivotCacheItemList();
  readonly maGroupItems = new PivotCacheItemList();
  /** Whether the field has a fieldGroup element (grouping, not converted). */
  mbHasFieldGroup = false;
  mnParentField = -1;
  mnBaseField = -1;

  constructor(bIsDatabaseField: boolean) {
    this.maFieldModel = {
      maName: '', maCaption: '', maPropertyName: '', maFormula: '', mnNumFmtId: 0, mnSqlType: 0, mnHierarchy: 0, mnLevel: 0, mnMappingCount: 0,
      mbDatabaseField: bIsDatabaseField, mbServerField: false, mbUniqueList: true, mbMemberPropField: false,
    };
  }

  importCacheField(rAttribs: AttributeList): void {
    const m = this.maFieldModel;
    m.maName = rAttribs.getXString('name', '')!;
    m.maCaption = rAttribs.getXString('caption', '')!;
    m.maPropertyName = rAttribs.getXString('propertyName', '')!;
    m.maFormula = rAttribs.getXString('formula', '')!;
    m.mnNumFmtId = rAttribs.getInteger('numFmtId', 0);
    m.mnSqlType = rAttribs.getInteger('sqlType', 0);
    m.mnHierarchy = rAttribs.getInteger('hierarchy', 0);
    m.mnLevel = rAttribs.getInteger('level', 0);
    m.mnMappingCount = rAttribs.getInteger('mappingCount', 0);
    m.mbDatabaseField = rAttribs.getBool('databaseField', true);
    m.mbServerField = rAttribs.getBool('serverField', false);
    m.mbUniqueList = rAttribs.getBool('uniqueList', true);
    m.mbMemberPropField = rAttribs.getBool('memberPropertyField', false);
  }

  importSharedItem(nElement: string, rAttribs: AttributeList): void {
    this.maSharedItems.importItem(nElement, rAttribs);
  }

  importFieldGroup(rAttribs: AttributeList): void {
    this.mbHasFieldGroup = true;
    this.mnParentField = rAttribs.getInteger('par', -1);
    this.mnBaseField = rAttribs.getInteger('base', -1);
  }

  importGroupItem(nElement: string, rAttribs: AttributeList): void {
    this.maGroupItems.importItem(nElement, rAttribs);
  }

  /** PivotCacheFieldContext: cacheField with its sharedItems and fieldGroup. */
  importContext(e: XmlElement): void {
    this.importCacheField(attrs(e));
    for (const k of kids(e)) {
      switch (ln(k)) {
        case 'sharedItems':
          for (const i of kids(k)) this.importSharedItem(ln(i), attrs(i));
          break;
        case 'fieldGroup':
          this.importFieldGroup(attrs(k));
          for (const g of kids(k, 'groupItems')) for (const i of kids(g)) this.importGroupItem(ln(i), attrs(i));
          break;
      }
    }
  }

  hasSharedItems(): boolean { return !this.maSharedItems.empty(); }
  hasGroupItems(): boolean { return !this.maGroupItems.empty(); }
  hasFieldGroup(): boolean { return this.mbHasFieldGroup; }
  getGroupBaseField(): number { return this.mnBaseField; }

  getName(): string { return this.maFieldModel.maName; }
  isDatabaseField(): boolean { return this.maFieldModel.mbDatabaseField; }

  getCacheItem(nItemIdx: number): PivotCacheItem | null {
    if (this.hasGroupItems()) return this.maGroupItems.getCacheItem(nItemIdx);
    if (this.hasSharedItems()) return this.maSharedItems.getCacheItem(nItemIdx);
    return null;
  }

  writeSourceHeaderCell(rDoc: ScDocument, nTab: SCTAB, nCol: number, nRow: number): void {
    setStringCell(rDoc, nCol, nRow, nTab, this.maFieldModel.maName);
  }

  writeSourceDataCell(rDoc: ScDocument, nTab: SCTAB, nCol: number, nRow: number, rItem: PivotCacheItem, rUnitConverter: UnitConverter): void {
    const bHasIndex = rItem.getType() === 'x';
    if (bHasIndex) this.writeSharedItemToSourceDataCell(rDoc, nTab, nCol, nRow, rItem.getValue() as number, rUnitConverter);
    else this.writeItemToSourceDataCell(rDoc, nTab, nCol, nRow, rItem, rUnitConverter);
  }

  private writeItemToSourceDataCell(rDoc: ScDocument, nTab: SCTAB, nCol: number, nRow: number, rItem: PivotCacheItem, rUnitConverter: UnitConverter): void {
    if (rItem.getType() === 'm') return;

    const v = rItem.getValue();
    switch (rItem.getType()) {
      case 's': setStringCell(rDoc, nCol, nRow, nTab, v as string); break;
      case 'n': rDoc.SetValue(nCol, nRow, nTab, v as number); break;
      case 'i': rDoc.SetValue(nCol, nRow, nTab, v as number); break;
      case 'd': rDoc.SetValue(nCol, nRow, nTab, rUnitConverter.calcSerialFromDateTime(v as UtilDateTime)); break;
      case 'b': rDoc.SetValue(nCol, nRow, nTab, (v as boolean) ? 1 : 0); break;
      case 'e': setStringCell(rDoc, nCol, nRow, nTab, v as string); break;
    }
  }

  private writeSharedItemToSourceDataCell(rDoc: ScDocument, nTab: SCTAB, nCol: number, nRow: number, nItemIdx: number, rUnitConverter: UnitConverter): void {
    const pCacheItem = this.maSharedItems.getCacheItem(nItemIdx);
    if (pCacheItem) this.writeItemToSourceDataCell(rDoc, nTab, nCol, nRow, pCacheItem, rUnitConverter);
  }

  getCacheItemNames(): string[] {
    if (this.hasGroupItems()) return this.maGroupItems.getCacheItemNames();
    if (this.hasSharedItems()) return this.maSharedItems.getCacheItemNames();
    return [];
  }
}

export class PivotCache {
  maDefModel = { maRelId: '', mnRecords: 0, mbInvalid: false, mbSaveData: true, mbRefreshOnLoad: false, mbEnableRefresh: true };
  maSourceModel = { mnSourceType: '', mnConnectionId: 0 };
  maSheetSrcModel = { maRelId: '', maSheet: '', maDefName: '', maRange: null as ScRange | null };
  readonly maFields: PivotCacheField[] = [];
  readonly maDatabaseFields: PivotCacheField[] = [];
  readonly maDatabaseIndexes: number[] = [];
  maTargetUrl = '';
  mbValidSource = false;
  mbDummySheet = false;
  private readonly mrCtx: PivotCacheContext;

  constructor(rCtx: PivotCacheContext) { this.mrCtx = rCtx; }

  importPivotCacheDefinition(rAttribs: AttributeList): void {
    const m = this.maDefModel;
    m.maRelId = rAttribs.getString('r:id', '')!;
    m.mnRecords = rAttribs.getInteger('recordCount', 0);
    m.mbInvalid = rAttribs.getBool('invalid', false);
    m.mbSaveData = rAttribs.getBool('saveData', true);
    m.mbRefreshOnLoad = rAttribs.getBool('refreshOnLoad', false);
    m.mbEnableRefresh = rAttribs.getBool('enableRefresh', true);
  }

  importCacheSource(rAttribs: AttributeList): void {
    this.maSourceModel.mnSourceType = rAttribs.getToken('type', '');
    this.maSourceModel.mnConnectionId = rAttribs.getInteger('connectionId', 0);
  }

  importWorksheetSource(rAttribs: AttributeList, rRelations: Map<string, { target: string; external: boolean }>): void {
    this.maSheetSrcModel.maRelId = rAttribs.getString('r:id', '')!;
    this.maSheetSrcModel.maSheet = rAttribs.getXString('sheet', '')!;
    this.maSheetSrcModel.maDefName = rAttribs.getXString('name', '')!;

    // resolve URL of external document
    const rel = rRelations.get(this.maSheetSrcModel.maRelId);
    this.maTargetUrl = rel?.external ? rel.target : '';
    // store range address unchecked with sheet index 0, will be resolved/checked later
    this.maSheetSrcModel.maRange = this.mrCtx.addressConverter.convertToCellRange(rAttribs.getString('ref', '')!, 0, true);
  }

  /** PivotCacheDefinitionFragment: the pivotCacheDefinition element. */
  importFragment(rRoot: XmlElement, aFragmentPath: string): void {
    if (ln(rRoot) !== 'pivotCacheDefinition') return;
    this.importPivotCacheDefinition(attrs(rRoot));
    for (const e of kids(rRoot)) {
      switch (ln(e)) {
        case 'cacheSource':
          this.importCacheSource(attrs(e));
          for (const k of kids(e, 'worksheetSource')) this.importWorksheetSource(attrs(k), this.mrCtx.rels(aFragmentPath));
          break;
        case 'cacheFields':
          for (const k of kids(e, 'cacheField')) this.createCacheField().importContext(k);
          break;
      }
    }
    // PivotCacheDefinitionFragment::finalizeImport: finalize the cache (check source range etc.)
    this.finalizeImport();

    // load the cache records, if the cache is based on a deleted or an external worksheet
    if (this.isValidDataSource() && this.isBasedOnDummySheet()) {
      const rel = this.mrCtx.rels(aFragmentPath).get(this.maDefModel.maRelId);
      const root = rel && !rel.external ? this.mrCtx.xml(rel.target) : undefined;
      const rRoot = root && childElements(root)[0];
      if (rRoot) this.importRecordsFragment(rRoot);
    }
  }

  /** PivotCacheRecordsFragment: the records, written to the dummy sheet below the headers. */
  private importRecordsFragment(rRoot: XmlElement): void {
    if (ln(rRoot) !== 'pivotCacheRecords') return;
    // prepare sheet: insert column header names into top row
    this.writeSourceHeaderCells();
    let nRowIdx = 0;
    for (const r of kids(rRoot, 'r')) {
      // startCacheRecord
      let nColIdx = 0;
      ++nRowIdx;
      for (const e of kids(r)) {
        const aItem = new PivotCacheItem();
        const a = attrs(e);
        switch (ln(e)) {
          case 'm': break;
          case 's': aItem.readString(a); break;
          case 'n': aItem.readNumeric(a); break;
          case 'd': aItem.readDate(a); break;
          case 'b': aItem.readBool(a); break;
          case 'e': aItem.readError(a); break;
          case 'x': aItem.readIndex(a); break;
        }
        this.writeSourceDataCell(nColIdx, nRowIdx, aItem);
        ++nColIdx;
      }
    }
  }

  isBasedOnDummySheet(): boolean { return this.mbDummySheet; }

  writeSourceHeaderCells(): void {
    const rRange = this.maSheetSrcModel.maRange!;
    let nCol = rRange.aStart.Col();
    const nMaxCol = this.mrCtx.doc.MaxCol();
    const nRow = rRange.aStart.Row();
    for (const rxDatabaseField of this.maDatabaseFields) {
      if (nCol > nMaxCol) break;
      rxDatabaseField.writeSourceHeaderCell(this.mrCtx.doc, rRange.aStart.Tab(), nCol, nRow);
      ++nCol;
    }
  }

  writeSourceDataCell(nColIdx: number, nRowIdx: number, rItem: PivotCacheItem): void {
    const rRange = this.maSheetSrcModel.maRange!;
    const nCol = rRange.aStart.Col() + nColIdx;
    const nRow = rRange.aStart.Row() + nRowIdx;
    if (nCol > rRange.aEnd.Col() || nRow > rRange.aEnd.Row()) return;
    this.maDatabaseFields[nColIdx]?.writeSourceDataCell(this.mrCtx.doc, rRange.aStart.Tab(), nCol, nRow, rItem, this.mrCtx.unitConverter);
  }

  createCacheField(): PivotCacheField {
    const xCacheField = new PivotCacheField(true /*bIsDatabaseField*/);
    this.maFields.push(xCacheField);
    return xCacheField;
  }

  finalizeImport(): void {
    // collect all fields that are based on source data (needed to finalize source data below)
    for (const rField of this.maFields) {
      if (rField.isDatabaseField()) {
        this.maDatabaseIndexes.push(this.maDatabaseFields.length);
        this.maDatabaseFields.push(rField);
      } else this.maDatabaseIndexes.push(-1);
    }

    // finalize source data depending on source type
    switch (this.maSourceModel.mnSourceType) {
      case 'worksheet': {
        // decide whether an external document is used
        const bInternal = !this.maTargetUrl && !this.maSheetSrcModel.maRelId;
        const bExternal = !!this.maTargetUrl; // relation ID may be empty, e.g. BIFF import
        if (bInternal) this.finalizeInternalSheetSource();
        else if (bExternal) this.finalizeExternalSheetSource();
        break;
      }
      // currently, we only support worksheet data sources
    }
  }

  isValidDataSource(): boolean { return this.mbValidSource; }
  getSourceRange(): ScRange { return this.maSheetSrcModel.maRange!; }

  getCacheField(nFieldIdx: number): PivotCacheField | null { return this.maFields[nFieldIdx] ?? null; }
  getCacheDatabaseIndex(nFieldIdx: number): number { return this.maDatabaseIndexes[nFieldIdx] ?? -1; }

  private finalizeInternalSheetSource(): void {
    const rDoc = this.mrCtx.doc;
    const m = this.maSheetSrcModel;
    // resolve sheet name to sheet index
    const nSheet: SCTAB = m.maSheet ? rDoc.GetTable(m.maSheet) : -1;

    // if cache is based on a defined name or table, try to resolve to cell range
    if (m.maDefName) {
      // local or global defined name
      const aUpper = m.maDefName.toUpperCase();
      const pName = (nSheet >= 0 ? rDoc.GetRangeName(nSheet)?.findByUpperName(aUpper) : null) ?? rDoc.GetRangeName()?.findByUpperName(aUpper) ?? null;
      const pTable = this.mrCtx.tables.getTable(m.maDefName);
      if (pName) {
        m.maRange = pName.IsReference();
        this.mbValidSource = !!m.maRange;
      }
      // table
      else if (pTable && pTable.maModel.maRange) {
        // get original range from table, but exclude the totals row(s)
        const nTotalsRows = pTable.maModel.mnTotalsRows;
        m.maRange = pTable.maModel.maRange.clone();
        this.mbValidSource = m.maRange.aEnd.Row() - m.maRange.aStart.Row() + 1 - nTotalsRows > 1;
        if (this.mbValidSource) m.maRange.aEnd.SetRow(m.maRange.aEnd.Row() - nTotalsRows);
      }
    }
    // else try the cell range (if the sheet exists)
    else if (nSheet >= 0 && m.maRange) {
      // insert sheet index into the range, range address will be checked below
      m.maRange.aStart.SetTab(nSheet);
      m.maRange.aEnd.SetTab(nSheet);
      this.mbValidSource = true;
    }
    // else sheet has been deleted, generate the source data from cache
    else if (m.maSheet) {
      this.prepareSourceDataSheet();
      // return here to skip the source range check below
      return;
    }

    // check range location, do not allow ranges that overflow the sheet partly
    this.mbValidSource = this.mbValidSource && !!m.maRange && m.maRange.aStart.Row() < m.maRange.aEnd.Row();
  }

  private finalizeExternalSheetSource(): void {
    /*  If pivot cache is based on external sheet data, try to restore sheet
        data from cache records. No support for external defined names or tables,
        sheet name and path to cache records fragment (OOXML only) are required. */
    const bHasRelation = !!this.maDefModel.maRelId;
    if (bHasRelation && !this.maSheetSrcModel.maDefName && this.maSheetSrcModel.maSheet) this.prepareSourceDataSheet();
  }

  private prepareSourceDataSheet(): void {
    const rRange = this.maSheetSrcModel.maRange;
    if (!rRange) return;
    // data will be inserted in top-left cell, sheet index is still set to 0 (will be set below)
    rRange.aEnd.SetCol(rRange.aEnd.Col() - rRange.aStart.Col());
    rRange.aStart.SetCol(0);
    rRange.aEnd.SetRow(rRange.aEnd.Row() - rRange.aStart.Row());
    rRange.aStart.SetRow(0);
    // check range location, do not allow ranges that overflow the sheet partly
    const rDoc = this.mrCtx.doc;
    if (rRange.aEnd.Col() <= rDoc.MaxCol() && rRange.aEnd.Row() <= rDoc.MaxRow()) {
      // WorksheetBuffer::insertEmptySheet
      const aSheetName = 'DPCache_' + this.maSheetSrcModel.maSheet;
      const nTab = rDoc.GetTableCount();
      const aName = rDoc.ValidNewTabName(aSheetName) ? aSheetName : rDoc.CreateValidTabName(aSheetName);
      const bInserted = rDoc.InsertTab(SC_TAB_APPEND, aName);
      rRange.aStart.SetTab(bInserted ? nTab : -1);
      rRange.aEnd.SetTab(bInserted ? nTab : -1);
      this.mbValidSource = this.mbDummySheet = bInserted;
    }
  }
}

export class PivotCacheBuffer {
  private readonly maFragmentPaths = new Map<number, string>();
  private readonly maCaches = new Map<number, PivotCache>();
  private readonly mrCtx: PivotCacheContext;

  constructor(rCtx: PivotCacheContext) { this.mrCtx = rCtx; }

  registerPivotCacheFragment(nCacheId: number, rFragmentPath: string): void {
    if (nCacheId >= 0 && rFragmentPath) this.maFragmentPaths.set(nCacheId, rFragmentPath);
  }

  importPivotCacheFragment(nCacheId: number): PivotCache | null {
    /*  On first call for the cache ID, the pivot cache object is created and inserted into
        maCaches. Then, the cache definition fragment is read and the cache is returned. On
        subsequent calls, the created cache will be found in maCaches and returned immediately. */
    // try to find an imported pivot cache
    const pCache = this.maCaches.get(nCacheId);
    if (pCache) return pCache;

    // check if a fragment path exists for the passed cache identifier
    const aPath = this.maFragmentPaths.get(nCacheId);
    if (aPath === undefined) return null;

    const rCache = this.createPivotCache(nCacheId);
    const root = this.mrCtx.xml(aPath);
    const rRoot = root && childElements(root)[0];
    if (rRoot) rCache.importFragment(rRoot, aPath);
    return rCache;
  }

  private createPivotCache(nCacheId: number): PivotCache {
    const rxCache = new PivotCache(this.mrCtx);
    this.maCaches.set(nCacheId, rxCache);
    return rxCache;
  }
}

