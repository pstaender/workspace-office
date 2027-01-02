// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/xepivotxml.cxx reduced
// The pivot tables of the XLSX export (XclExpXmlPivotTableManager, XclExpXmlPivotCaches,
// XclExpXmlPivotTables): a pivot cache per sheet source range with its definition (the source,
// the cache fields with their shared items) and records, and per sheet the pivot table
// definitions (location, the fields with their items, subtotals and layout, the row and column
// fields with their items from the results (RowColumnItemsDataVisitor), page and data fields).
// Reduced: the parts are returned as strings for xestream.ts instead of being written through
// XclExpXmlStream; group fields (WriteFieldGroup, SortGroupItems) are not written, as the model
// has no field groups; the pivot table formats (savePivotTableFormats) are not written, as the
// model has none, and the table style is always Excel's default (PivotStyleLight16), as the
// model keeps no style info. Added: the sort order, AutoShow, empty lines, subtotals below the
// items and repeated labels of the fields, which upstream only imports. Name and database sources are not exported (a TODO upstream too).
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { encodeXString } from '../../../../oox/source/helper/attributelist.ts';
import { ScRefFlags, type ScRange, type SCTAB } from '../../../inc/address.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import {
  DataPilotFieldLayoutMode, DataPilotFieldOrientation, DataPilotFieldShowItemsMode, DataPilotFieldSortMode, DataPilotOutputRangeType, MemberResultFlags, SC_UNO_DP_NUMBERFO, type MemberResult,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDPCache } from '../../core/data/dpcache.ts';
import { ScDPItemData } from '../../core/data/dpitemdata.ts';
import type { ScDPObject } from '../../core/data/dpobject.ts';
import type { ScDPSaveDimension } from '../../core/data/dpsave.ts';
import { ScDPUtil } from '../../core/data/dputil.ts';
import { PivotTableResultTraverser, PivotTableResultVisitor } from '../../core/data/pivot/PivotTableResultTraverser.ts';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_XLS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const ToPsz10 = (b: boolean) => (b ? '1' : '0');
const attr = (name: string, value: string | number) => ` ${name}="${escapeXml(encodeXString(String(value)))}"`;
/** OString::number(double): the shortest representation. */
const num = (f: number) => String(f);
/** XclXmlUtils::ToOString of a range. */
function rangeStr(rDoc: ScDocument, rRange: ScRange): string {
  const aRef = new ScRangeList();
  aRef.push_back(rRange);
  return aRef.Format(rDoc, ScRefFlags.VALID, FormulaGrammar.CONV_XL_OOX);
}

function savePivotCacheRecordsXml(rCache: ScDPCache): string {
  const nCount = rCache.GetDataSize();
  const nFieldCount = rCache.GetFieldCount();

  let s = `${HEAD}<pivotCacheRecords xmlns="${NS_XLS}" xmlns:r="${NS_REL}" count="${nCount}">`;

  for (let i = 0; i < nCount; ++i) {
    s += '<r>';
    for (let nField = 0; nField < nFieldCount; ++nField) {
      const pArray = rCache.GetFieldIndexArray(nField)!;

      // We are using XML_x reference (like: <x v="0"/>), instead of values here (eg: <s v="No Discount"/>).
      // That's why in SavePivotCacheXml method, we need to list all items.
      s += `<x v="${pArray[i]}"/>`;
    }
    s += '</r>';
  }

  return s + '</pivotCacheRecords>';
}

function toOOXMLAxisType(eOrient: DataPilotFieldOrientation): string {
  switch (eOrient) {
    case DataPilotFieldOrientation.COLUMN: return 'axisCol';
    case DataPilotFieldOrientation.ROW: return 'axisRow';
    case DataPilotFieldOrientation.PAGE: return 'axisPage';
    case DataPilotFieldOrientation.DATA: return 'axisValues';
  }
  return '';
}

function toOOXMLSubtotalType(eFunc: ScGeneralFunction): string | null {
  switch (eFunc) {
    case ScGeneralFunction.SUM: return 'sum';
    case ScGeneralFunction.COUNT: return 'count';
    case ScGeneralFunction.AVERAGE: return 'average';
    case ScGeneralFunction.MAX: return 'max';
    case ScGeneralFunction.MIN: return 'min';
    case ScGeneralFunction.PRODUCT: return 'product';
    case ScGeneralFunction.COUNTNUMS: return 'countNums';
    case ScGeneralFunction.STDEV: return 'stdDev';
    case ScGeneralFunction.STDEVP: return 'stdDevp';
    case ScGeneralFunction.VAR: return 'var';
    case ScGeneralFunction.VARP: return 'varp';
  }
  return null;
}

/** Create combined date and time string according the requirements of Excel ("2007-04-05T14:30:00").

    fSerialDateTime - a number representing the number of days since the null date (integer
    portion of the number), plus a fractional portion of a 24 hour day. */
function GetExcelFormattedDate(fSerialDateTime: number, rDoc: ScDocument): string {
  // tdf#125055: properly round the value to seconds when truncating nanoseconds below
  const fHalfSecond = (1 / 86400.0) * 0.5;
  const d = rDoc.GetDocOptions().GetDate();
  const nNull = Date.UTC(d.nYear, d.nMonth - 1, d.nDay);
  const aDate = new Date(nNull + Math.floor((fSerialDateTime + fHalfSecond) * 86400) * 1000);
  // We need to reset nanoseconds, to avoid string like: "1982-02-18T16:04:47.999999849"
  return aDate.toISOString().slice(0, 19);
}

/** One cache: its source range and the cache (XclExpXmlPivotCaches::Entry). */
interface PivotCacheEntry { mpCache: ScDPCache; maSrcRange: ScRange }

/** The parts the pivot tables add to the package. */
export interface PivotPart { name: string; data: string; contentType?: string }

const CT = (s: string) => `application/vnd.openxmlformats-officedocument.spreadsheetml.${s}+xml`;
const RELTYPE = (s: string) => `${NS_REL}/${s}`;

function relsXml(rels: { id: string; type: string; target: string }[]): string {
  return `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"/>`).join('')
    + '</Relationships>';
}

export class XclExpXmlPivotCaches {
  private maCaches: PivotCacheEntry[] = [];
  private readonly mrDoc: ScDocument;

  constructor(rDoc: ScDocument) { this.mrDoc = rDoc; }

  /** SaveXml: the pivotCaches element of the workbook, and the cache parts with their workbook
      relations. */
  SaveXml(rParts: PivotPart[], rWorkbookRels: { id: string; type: string; target: string }[]): string {
    if (!this.HasCaches()) return '';
    let s = '<pivotCaches>';

    for (let i = 0, n = this.maCaches.length; i < n; ++i) {
      const rEntry = this.maCaches[i]!;

      const nCacheId = i + 1;
      const aRelId = `rIdPivotCache${nCacheId}`;
      rWorkbookRels.push({ id: aRelId, type: RELTYPE('pivotCacheDefinition'), target: `pivotCache/pivotCacheDefinition${nCacheId}.xml` });

      s += `<pivotCache cacheId="${nCacheId}" r:id="${aRelId}"/>`;

      this.SavePivotCacheXml(rParts, rEntry, nCacheId);
    }

    return s + '</pivotCaches>';
  }

  SetCaches(rCaches: PivotCacheEntry[]): void { this.maCaches = rCaches; }

  HasCaches(): boolean { return this.maCaches.length > 0; }

  GetCache(nCacheId: number): PivotCacheEntry | null {
    if (nCacheId <= 0) return null; // cache ID is 1-based.
    return this.maCaches[nCacheId - 1] ?? null;
  }

  private SavePivotCacheXml(rParts: PivotPart[], rEntry: PivotCacheEntry, nCounter: number): void {
    const rCache = rEntry.mpCache;
    const rDoc = this.mrDoc;

    const aRelId = 'rId1';
    rParts.push({ name: `xl/pivotCache/pivotCacheRecords${nCounter}.xml`, data: savePivotCacheRecordsXml(rCache), contentType: CT('pivotCacheRecords') });
    rParts.push({ name: `xl/pivotCache/_rels/pivotCacheDefinition${nCounter}.xml.rels`, data: relsXml([{ id: aRelId, type: RELTYPE('pivotCacheRecords'), target: `pivotCacheRecords${nCounter}.xml` }]) });

    let s = `${HEAD}<pivotCacheDefinition xmlns="${NS_XLS}" xmlns:r="${NS_REL}" r:id="${aRelId}" recordCount="${rCache.GetDataSize()}" createdVersion="3">`; // MS Excel 2007, tdf#112936: setting version number makes MSO to handle the pivot table differently

    s += '<cacheSource type="worksheet">';

    const aSheetName = rDoc.GetName(rEntry.maSrcRange.aStart.Tab()) ?? '';
    s += `<worksheetSource${attr('ref', rangeStr(rDoc, rEntry.maSrcRange))}${attr('sheet', aSheetName)}/>`;

    s += '</cacheSource>';

    const nCount = rCache.GetFieldCount();
    s += `<cacheFields count="${nCount}">`;

    // In Excel, DATE can't be later than 9999-12-31.
    // Number of days from 1900-01-01 to 9999-12-31 is 2958465.
    const MAX_DATE = 2.958465e6;
    const GetClampedDate = (fVal: number, fSub: number) => (fVal > MAX_DATE ? GetExcelFormattedDate(fSub, rDoc) : GetExcelFormattedDate(fVal, rDoc));

    for (let i = 0; i < nCount; ++i) {
      const aName = rCache.GetDimensionName(i);

      s += `<cacheField${attr('name', aName)} numFmtId="0">`;

      const rFieldItems = rCache.GetDimMemberValues(i);

      const aDPTypes = new Set<number>();
      let fMin = Infinity, fMax = -Infinity;
      let isValueInteger = true;
      const isContainsDate = rCache.IsDateDimension(i);
      let isLongText = false;
      for (const rFieldItem of rFieldItems) {
        let eType = rFieldItem.GetType();
        // tdf#123939 : error and string are same for cache; if both are present, keep only one
        if (eType === ScDPItemData.Error) eType = ScDPItemData.String;
        aDPTypes.add(eType);
        if (eType === ScDPItemData.Value) {
          const fVal = rFieldItem.GetValue();
          fMin = Math.min(fMin, fVal);
          fMax = Math.max(fMax, fVal);

          // Check if all values are integers
          if (isValueInteger && fVal % 1 !== 0) isValueInteger = false;
        } else if (eType === ScDPItemData.String && !isLongText) isLongText = rFieldItem.GetString().length > 255;
      }

      let a = '';
      const aDPTypesWithoutBlank = new Set(aDPTypes);
      aDPTypesWithoutBlank.delete(ScDPItemData.Empty);

      const isContainsString = aDPTypesWithoutBlank.has(ScDPItemData.String);
      const isContainsBlank = aDPTypes.has(ScDPItemData.Empty);
      const isContainsNumber = !isContainsDate && aDPTypesWithoutBlank.has(ScDPItemData.Value);
      const isContainsNonDate = !(isContainsDate && aDPTypesWithoutBlank.size <= 1);

      // XML_containsSemiMixedTypes possible values:
      // 1 - (Default) at least one text value, or can also contain a mix of other data types and blank values,
      //     or blank values only
      // 0 - the field does not have a mix of text and other values
      if (!(isContainsString || aDPTypes.size > 1 || (isContainsBlank && aDPTypesWithoutBlank.size === 0))) a += attr('containsSemiMixedTypes', ToPsz10(false));

      if (!isContainsNonDate) a += attr('containsNonDate', ToPsz10(false));

      if (isContainsDate) a += attr('containsDate', ToPsz10(true));

      // default for containsString field is true, so we are writing only when is false
      if (!isContainsString) a += attr('containsString', ToPsz10(false));

      if (isContainsBlank) a += attr('containsBlank', ToPsz10(true));

      // XML_containsMixedType possible values:
      // 1 - field contains more than one data type
      // 0 - (Default) only one data type. The field can still contain blank values (that's why we are using aDPTypesWithoutBlank)
      if (aDPTypesWithoutBlank.size > 1) a += attr('containsMixedTypes', ToPsz10(true));

      // If field contain mixed types (Date and Numbers), MS Excel is saving only "minDate" and "maxDate" and not "minValue" and "maxValue"
      if (isContainsNumber) a += attr('containsNumber', ToPsz10(true));

      if (isValueInteger && isContainsNumber) a += attr('containsInteger', ToPsz10(true));

      // Number type fields could be mixed with blank types, and it shouldn't be treated as listed items.
      if (isContainsNumber) a += attr('minValue', num(fMin)) + attr('maxValue', num(fMax));

      if (isContainsDate) a += attr('minDate', GetClampedDate(fMin, 0)) + attr('maxDate', GetClampedDate(fMax, MAX_DATE));

      a += attr('count', rFieldItems.length);

      if (isLongText) a += attr('longText', ToPsz10(true));

      s += `<sharedItems${a}>`;

      for (const rItem of rFieldItems) {
        switch (rItem.GetType()) {
          case ScDPItemData.String:
            s += `<s${attr('v', rItem.GetString())}/>`;
            break;
          case ScDPItemData.Value:
            if (isContainsDate) {
              const fDate = rItem.GetValue();
              if (fDate > MAX_DATE) s += `<n v="${num(fDate)}"/>`;
              else s += `<d v="${GetExcelFormattedDate(fDate, rDoc)}"/>`;
            } else s += `<n v="${num(rItem.GetValue())}"/>`;
            break;
          case ScDPItemData.Empty:
            s += '<m/>';
            break;
          case ScDPItemData.Error:
            s += `<e${attr('v', rItem.GetString())}/>`;
            break;
          case ScDPItemData.GroupValue: // Should not happen here!
          case ScDPItemData.RangeStart:
            // TODO : What do we do with these types?
            s += '<m/>';
            break;
        }
      }

      s += '</sharedItems>';

      s += '</cacheField>';
    }

    s += '</cacheFields>';

    s += '</pivotCacheDefinition>';
    rParts.push({ name: `xl/pivotCache/pivotCacheDefinition${nCounter}.xml`, data: s, contentType: CT('pivotCacheDefinition') });
  }
}

export class XclExpXmlPivotTableManager {
  private readonly mrDoc: ScDocument;
  private readonly maCaches: XclExpXmlPivotCaches;
  private readonly m_Tables = new Map<SCTAB, XclExpXmlPivotTables>();
  private readonly maCacheIdMap = new Map<ScDPObject, number>();

  constructor(rDoc: ScDocument) {
    this.mrDoc = rDoc;
    this.maCaches = new XclExpXmlPivotCaches(rDoc);
  }

  Initialize(): void {
    const rDoc = this.mrDoc;
    if (!rDoc.HasPivotTable()) return; // No pivot table to export.

    const pDPColl = rDoc.GetDPCollection();

    // Update caches from DPObject
    for (let i = 0; i < pDPColl.GetCount(); ++i) {
      const rDPObj = pDPColl.at(i);
      rDPObj.SyncAllDimensionMembers();
      rDPObj.GetOutputRangeByType(DataPilotOutputRangeType.TABLE);
    }

    // Go through the caches first.

    const aCaches: PivotCacheEntry[] = [];
    const rSheetCaches = pDPColl.GetSheetCaches();
    const rRanges = rSheetCaches.getAllRanges();
    for (const rRange of rRanges) {
      const pCache = rSheetCaches.getExistingCache(rRange);
      if (!pCache) continue;

      // Get all pivot objects that reference this cache, and set up an
      // object to cache ID mapping.
      for (const rRef of pCache.GetAllReferences()) this.maCacheIdMap.set(rRef as ScDPObject, aCaches.length + 1);

      aCaches.push({ mpCache: pCache, maSrcRange: rRange }); // Cache ID equals position + 1.
    }

    // TODO : Handle name and database caches as well.

    for (let i = 0, n = pDPColl.GetCount(); i < n; ++i) {
      const rDPObj = pDPColl.at(i);

      // Get the cache ID for this pivot table.
      const nCacheId = this.maCacheIdMap.get(rDPObj);
      if (nCacheId === undefined) continue; // No cache ID found.  Something is wrong here...

      const nTab = rDPObj.GetOutRange().aStart.Tab();

      let p = this.m_Tables.get(nTab);
      // Insert a new instance for this sheet index.
      if (!p) this.m_Tables.set(nTab, p = new XclExpXmlPivotTables(rDoc, this.maCaches));

      p.AppendTable(rDPObj, nCacheId, i + 1);
    }

    this.maCaches.SetCaches(aCaches);
  }

  GetCaches(): XclExpXmlPivotCaches { return this.maCaches; }

  GetTablesBySheet(nTab: SCTAB): XclExpXmlPivotTables | null { return this.m_Tables.get(nTab) ?? null; }
}

interface DataField { mnPos: number; mpDim: ScDPSaveDimension } // mnPos: field index in pivot cache.

/** Returns an OOXML subtotal function name string. See ECMA-376-1:2016 18.18.43 */
function GetSubtotalFuncName(eFunc: ScGeneralFunction): string {
  switch (eFunc) {
    case ScGeneralFunction.SUM: return 'sum';
    case ScGeneralFunction.COUNT: return 'count';
    case ScGeneralFunction.AVERAGE: return 'avg';
    case ScGeneralFunction.MAX: return 'max';
    case ScGeneralFunction.MIN: return 'min';
    case ScGeneralFunction.PRODUCT: return 'product';
    case ScGeneralFunction.COUNTNUMS: return 'countA';
    case ScGeneralFunction.STDEV: return 'stdDev';
    case ScGeneralFunction.STDEVP: return 'stdDevP';
    case ScGeneralFunction.VAR: return 'var';
    case ScGeneralFunction.VARP: return 'varP';
  }
  return 'default';
}

function GetSubtotalAttrToken(eFunc: ScGeneralFunction): string {
  switch (eFunc) {
    case ScGeneralFunction.SUM: return 'sumSubtotal';
    case ScGeneralFunction.COUNT: return 'countSubtotal';
    case ScGeneralFunction.AVERAGE: return 'avgSubtotal';
    case ScGeneralFunction.MAX: return 'maxSubtotal';
    case ScGeneralFunction.MIN: return 'minSubtotal';
    case ScGeneralFunction.PRODUCT: return 'productSubtotal';
    case ScGeneralFunction.COUNTNUMS: return 'countASubtotal';
    case ScGeneralFunction.STDEV: return 'stdDevSubtotal';
    case ScGeneralFunction.STDEVP: return 'stdDevPSubtotal';
    case ScGeneralFunction.VAR: return 'varSubtotal';
    case ScGeneralFunction.VARP: return 'varPSubtotal';
  }
  return 'defaultSubtotal';
}

/** Data for one row/column item entry that will be written to OOXML file */
class RowOrColumnItemsData {
  mbSet = false;
  mbContinue = false;
  mbSubtotal = false;
  mbGrandTotal = false;
  msName = '';
}

/** Contains all the data necessary for writing the row/column items as required by OOXML */
class RowOrColumnMemberResultData {
  // Order of fields as written to the file
  readonly maFieldOrder: string[] = [];
  // Collected data from PT results
  readonly maItemsData: Map<string, RowOrColumnItemsData>[] = [];
  // Lookup that translates from item name (string value) to an index of the fields values
  readonly maLookUpIndexForMemberName = new Map<string, Map<string, number>>();

  ensureItemData(nSize: number): void {
    while (this.maItemsData.length < nSize) this.maItemsData.push(new Map());
  }

  addItemsData(sName: string, nIndex: number): RowOrColumnItemsData {
    const rItemsMap = this.maItemsData[nIndex]!;

    if (!rItemsMap.has(sName)) rItemsMap.set(sName, new RowOrColumnItemsData());

    return rItemsMap.get(sName)!;
  }

  initLookupFor(sDimensionName: string): void {
    if (!this.maLookUpIndexForMemberName.has(sDimensionName)) this.maLookUpIndexForMemberName.set(sDimensionName, new Map());
  }

  addLookupEntryFor(sDimensionName: string, sMemberName: string, nIndex: number): void {
    const m = this.maLookUpIndexForMemberName.get(sDimensionName)!;
    if (!m.has(sMemberName)) m.set(sMemberName, nIndex);
  }

  lookup(sDimensionName: string, sMemberName: string): number {
    return this.maLookUpIndexForMemberName.get(sDimensionName)?.get(sMemberName) ?? 0;
  }
}

/** Implementation of a results visitor, to gather information used fro rowItems and columnItems*/
class RowColumnItemsDataVisitor extends PivotTableResultVisitor {
  private readonly mrRowMemberResultData: RowOrColumnMemberResultData;
  private readonly mrColumnMemberResultData: RowOrColumnMemberResultData;

  meCurrentOrientation: DataPilotFieldOrientation = DataPilotFieldOrientation.HIDDEN;
  maLevelName = '';

  constructor(rRowMemberResultData: RowOrColumnMemberResultData, rColumnMemberResultData: RowOrColumnMemberResultData) {
    super();
    this.mrRowMemberResultData = rRowMemberResultData;
    this.mrColumnMemberResultData = rColumnMemberResultData;
  }

  override filterOrientation(eOrientation: DataPilotFieldOrientation): boolean {
    return eOrientation === DataPilotFieldOrientation.HIDDEN;
  }

  override startDimension(_nDimensionIndex: number, _xDimension: unknown, eOrientation: DataPilotFieldOrientation): void {
    this.meCurrentOrientation = eOrientation;
  }

  override endDimension(): void {
    this.meCurrentOrientation = DataPilotFieldOrientation.HIDDEN;
  }

  override startLevel(_nLevelIndex: number, _xLevel: unknown, rLevelName: string): void {
    this.maLevelName = rLevelName;
  }

  override endLevel(): void {
    this.maLevelName = '';
  }

  memberResult(rResult: MemberResult, nIndex: number, nSize: number): void {
    if (this.meCurrentOrientation === DataPilotFieldOrientation.ROW) {
      this.mrRowMemberResultData.ensureItemData(nSize);
      this.gatherFieldsData(this.mrRowMemberResultData, rResult, nIndex);
    } else if (this.meCurrentOrientation === DataPilotFieldOrientation.COLUMN) {
      this.mrColumnMemberResultData.ensureItemData(nSize);
      this.gatherFieldsData(this.mrColumnMemberResultData, rResult, nIndex);
    }
  }

  gatherFieldsData(rMemberResultData: RowOrColumnMemberResultData, rResult: MemberResult, nIndex: number): void {
    const rItemsData = rMemberResultData.addItemsData(this.maLevelName, nIndex);

    rItemsData.mbSet = true;

    const bHasContinueFlag = !!(rResult.Flags & MemberResultFlags.CONTINUE);
    const bIsGrandTotal = !!(rResult.Flags & MemberResultFlags.GRANDTOTAL);
    const bIsSubtotal = !!(rResult.Flags & MemberResultFlags.SUBTOTAL);

    if (bIsGrandTotal) rItemsData.mbGrandTotal = true;
    else if (bIsSubtotal) {
      rItemsData.mbSubtotal = true;
      rItemsData.msName = rResult.Name;
    } else if (bHasContinueFlag) rItemsData.mbContinue = true;
    else rItemsData.msName = rResult.Name;
  }
}

/** Combines all the data in RowOrColumnMemberResultData and writes the row/column items */
function writeRowColumnItems(nItemElement: string, rMemberResultData: RowOrColumnMemberResultData): string {
  if (rMemberResultData.maItemsData.length === 0 || rMemberResultData.maFieldOrder.length === 0) return `<${nItemElement} count="1"><i/></${nItemElement}>`;

  let s = `<${nItemElement} count="${rMemberResultData.maItemsData.length}">`;
  const get = (rItemMap: Map<string, RowOrColumnItemsData>, rFieldName: string) => {
    if (!rItemMap.has(rFieldName)) rItemMap.set(rFieldName, new RowOrColumnItemsData());
    return rItemMap.get(rFieldName)!;
  };
  const x = (nIndex: number) => (nIndex === 0 ? '<x/>' : `<x v="${nIndex}"/>`); // 0 is the default
  for (const rItemMap of rMemberResultData.maItemsData) {
    let bIsGrandTotal = false;
    let bIsSubtotal = false;

    for (const rFieldName of rMemberResultData.maFieldOrder) {
      const rData = get(rItemMap, rFieldName);
      if (rData.mbSubtotal) bIsSubtotal = true;
      if (rData.mbGrandTotal) bIsGrandTotal = true;
    }

    {
      const rFieldName = rMemberResultData.maFieldOrder[0]!;
      const rData = get(rItemMap, rFieldName);
      let nIndex = -1;
      if (rData.msName) nIndex = rMemberResultData.lookup(rFieldName, rData.msName);
      if (bIsGrandTotal) s += '<i t="grand"><x/>';
      else if (bIsSubtotal) s += `<i t="default">${x(Math.max(nIndex, 0))}`;
      else if (rData.mbContinue) s += '<i r="1">';
      else if (nIndex >= 0) s += `<i>${x(nIndex)}`;
      else s += '<i>';
    }

    for (let i = 1; i < rMemberResultData.maFieldOrder.length; i++) {
      const rItemName = rMemberResultData.maFieldOrder[i]!;
      const rData = get(rItemMap, rItemName);

      let nIndex = -1;
      if (rData.msName) nIndex = rMemberResultData.lookup(rItemName, rData.msName);

      if (nIndex >= 0) s += x(nIndex);
    }

    s += '</i>';
  }
  return s + `</${nItemElement}>`;
}

export class XclExpXmlPivotTables {
  private readonly mrDoc: ScDocument;
  private readonly mrCaches: XclExpXmlPivotCaches;
  private readonly maTables: { mpTable: ScDPObject; mnCacheId: number; mnPivotId: number }[] = [];
  constructor(rDoc: ScDocument, rCaches: XclExpXmlPivotCaches) {
    this.mrDoc = rDoc;
    this.mrCaches = rCaches;
  }

  /** SaveXml: the pivot table parts of a sheet; returns the sheet's relations to them.
      fnInsertNumFmt: XclExpNumFmtBuffer::Insert, for the data fields' number formats. */
  SaveXml(rParts: PivotPart[], fnInsertNumFmt: (rCode: string) => number): { id: string; type: string; target: string }[] {
    const aRels: { id: string; type: string; target: string }[] = [];
    for (const rTable of this.maTables) {
      const rObj = rTable.mpTable;
      const nCacheId = rTable.mnCacheId;
      const nPivotId = rTable.mnPivotId;

      const aXml = this.SavePivotTableXml(rObj, nCacheId, fnInsertNumFmt);
      if (!aXml) continue;
      rParts.push({ name: `xl/pivotTables/pivotTable${nPivotId}.xml`, data: aXml, contentType: CT('pivotTable') });
      rParts.push({ name: `xl/pivotTables/_rels/pivotTable${nPivotId}.xml.rels`, data: relsXml([{ id: 'rId1', type: RELTYPE('pivotCacheDefinition'), target: `../pivotCache/pivotCacheDefinition${nCacheId}.xml` }]) });
      aRels.push({ id: `rIdPivot${nPivotId}`, type: RELTYPE('pivotTable'), target: `../pivotTables/pivotTable${nPivotId}.xml` });
    }
    return aRels;
  }

  private SavePivotTableXml(rDPObj: ScDPObject, nCacheId: number, fnInsertNumFmt: (rCode: string) => number): string | null {
    const rDPObjectModifiable = rDPObj;

    const pCacheEntry = this.mrCaches.GetCache(nCacheId);
    if (!pCacheEntry) return null; // Something is horribly wrong.  Check your logic.

    const rCache = pCacheEntry.mpCache;

    const rSaveData = rDPObj.GetSaveData()!;

    const nFieldCount = rCache.GetFieldCount() + rCache.GetGroupFieldCount();
    const aCachedDims: (ScDPSaveDimension | null)[] = [];
    const aNameToIdMap = new Map<string, number>();

    for (let i = 0; i < nFieldCount; ++i) {
      const aName = rDPObj.GetDimName(i).name;
      if (!aNameToIdMap.has(aName)) aNameToIdMap.set(aName, aCachedDims.length);
      const pDim = rSaveData.GetExistingDimensionByName(aName);
      aCachedDims.push(pDim);
    }

    const aRowFields: number[] = [];
    const aColFields: number[] = [];
    const aPageFields: number[] = [];
    const aDataFields: DataField[] = [];

    const aRowMemberResultData = new RowOrColumnMemberResultData();
    const aColumnMemberResultData = new RowOrColumnMemberResultData();

    const nDataDimCount = rSaveData.GetDataDimensionCount();
    // Use dimensions in the save data to get their correct ordering.
    // Dimension order here is significant as they specify the order of
    // appearance in each axis.
    const rDims = rSaveData.GetDimensions();
    let bTabularMode = false;
    let bCompactMode = true;
    let bDataOnRows = false;
    for (const rDim of rDims) {
      let nPos = -1; // position in cache
      if (rDim.IsDataLayout()) {
        nPos = -2; // Excel uses an index of -2 to indicate a data layout field.
        bDataOnRows = rDim.GetOrientation() === DataPilotFieldOrientation.ROW;
      } else {
        const aSrcName = ScDPUtil.getSourceDimensionName(rDim.GetName());
        const it = aNameToIdMap.get(aSrcName);
        if (it !== undefined) nPos = it;

        if (nPos === -1) continue;

        if (!aCachedDims[nPos]) continue;
      }

      const eOrient = rDim.GetOrientation();

      switch (eOrient) {
        case DataPilotFieldOrientation.COLUMN:
          if (nPos === -2 && nDataDimCount <= 1) break;
          aColFields.push(nPos);
          aColumnMemberResultData.maFieldOrder.push(rDim.GetName());
          break;
        case DataPilotFieldOrientation.ROW:
          aRowFields.push(nPos);
          aRowMemberResultData.maFieldOrder.push(rDim.GetName());
          break;
        case DataPilotFieldOrientation.PAGE:
          aPageFields.push(nPos);
          break;
        case DataPilotFieldOrientation.DATA:
          aDataFields.push({ mnPos: nPos, mpDim: rDim });
          break;
      }
      const pLayoutInfo = rDim.GetLayoutInfo();
      if (pLayoutInfo) {
        const eLayoutMode = pLayoutInfo.LayoutMode;
        bTabularMode ||= eLayoutMode === DataPilotFieldLayoutMode.TABULAR_LAYOUT;
        bCompactMode &&= eLayoutMode === DataPilotFieldLayoutMode.COMPACT_LAYOUT;
      }
    }

    let s = `${HEAD}<pivotTableDefinition xmlns="${NS_XLS}"${attr('name', rDPObj.GetName())} cacheId="${nCacheId}" dataOnRows="${ToPsz10(bDataOnRows)}"`
      + ` applyNumberFormats="0" applyBorderFormats="0" applyFontFormats="0" applyPatternFormats="0" applyAlignmentFormats="0" applyWidthHeightFormats="0"`
      + ` dataCaption="Values" showDrill="${ToPsz10(rSaveData.GetExpandCollapse())}" useAutoFormatting="0" itemPrintTitles="1" indent="0"`
      + ` outline="${ToPsz10(!bTabularMode)}" outlineData="${ToPsz10(!bTabularMode)}" compact="${ToPsz10(bCompactMode)}" compactData="${ToPsz10(bCompactMode)}">`;

    // NB: Excel's range does not include page field area (if any).
    let aOutRange = rDPObj.GetOutputRangeByType(DataPilotOutputRangeType.TABLE);

    // normalize the order to prevent negative row/col counts - just in case.
    aOutRange.PutInOrder();

    const nFirstHeaderRow = rDPObj.GetHideHeader() ? 0 : rDPObj.GetHeaderLayout() ? 2 : 1;
    let nFirstDataRow = rDPObj.GetHideHeader() ? 1 : 2;
    let nFirstDataCol = 1;
    const aResRange = rDPObj.GetOutputRangeByType(DataPilotOutputRangeType.RESULT);

    if (!aOutRange.IsValid()) aOutRange = rDPObj.GetOutRange();

    if (aOutRange.IsValid() && aResRange.IsValid()) {
      nFirstDataRow = aResRange.aStart.Row() - aOutRange.aStart.Row();
      nFirstDataCol = aResRange.aStart.Col() - aOutRange.aStart.Col();
    }

    s += `<location${attr('ref', rangeStr(this.mrDoc, aOutRange))} firstHeaderRow="${nFirstHeaderRow}" firstDataRow="${nFirstDataRow}" firstDataCol="${nFirstDataCol}"`;

    if (aPageFields.length) s += ` rowPageCount="${aPageFields.length}" colPageCount="1"`;

    s += '/>';

    // <pivotFields> - It must contain all fields in the pivot cache even if
    // only some of them are used in the pivot table.  The order must be as
    // they appear in the cache.

    s += `<pivotFields count="${aCachedDims.length}">`;

    for (let i = 0; i < nFieldCount; ++i) {
      const pDim = aCachedDims[i];
      if (!pDim) {
        s += '<pivotField compact="0" showAll="0"/>';
        continue;
      }

      let bDimInTabularMode = false;
      let bDimInCompactMode = false;
      const pLayoutInfo = pDim.GetLayoutInfo();
      if (pLayoutInfo) {
        const eLayoutMode = pLayoutInfo.LayoutMode;
        bDimInTabularMode = eLayoutMode === DataPilotFieldLayoutMode.TABULAR_LAYOUT;
        bDimInCompactMode = eLayoutMode === DataPilotFieldLayoutMode.COMPACT_LAYOUT;
      }

      const eOrient = pDim.GetOrientation();

      if (eOrient === DataPilotFieldOrientation.HIDDEN) {
        if (bDimInTabularMode) s += '<pivotField compact="0" outline="0" showAll="0"/>';
        else if (bDimInCompactMode) s += '<pivotField showAll="0"/>';
        else s += '<pivotField compact="0" showAll="0"/>';
        continue;
      }

      if (eOrient === DataPilotFieldOrientation.DATA) {
        if (bDimInTabularMode) s += '<pivotField dataField="1" compact="0" outline="0" showAll="0"/>';
        else if (bDimInCompactMode) s += '<pivotField dataField="1" showAll="0"/>';
        else s += '<pivotField dataField="1" compact="0" showAll="0"/>';
        continue;
      }

      // Dump field items.
      // We need to get the members in actual order
      const aMembers = rDPObjectModifiable.GetMembers(i, rDPObjectModifiable.GetUsedHierarchy(i)) ?? [];

      // (no group fields: the items are the cache's)
      const aCacheFieldItems: string[] = [];
      for (const it of rCache.GetDimMemberValues(i)) {
        let sFormattedName: string;
        if (it.HasStringData() || it.IsEmpty()) sFormattedName = it.GetString();
        else sFormattedName = rDPObj.GetFormattedString(pDim.GetName(), it.GetValue());
        aCacheFieldItems.push(sFormattedName);
      }

      if (eOrient === DataPilotFieldOrientation.ROW) aRowMemberResultData.initLookupFor(pDim.GetName());
      else if (eOrient === DataPilotFieldOrientation.COLUMN) aColumnMemberResultData.initLookupFor(pDim.GetName());

      // The pair contains the member index in cache and if it is hidden
      const aMemberSequence: [number, boolean][] = [];
      const aUsedCachePositions = new Set<number>();
      let nIndex = 0;
      for (const rMember of aMembers) {
        const nCachePos = aCacheFieldItems.indexOf(rMember.maName);
        if (nCachePos >= 0) {
          if (!aUsedCachePositions.has(nCachePos)) {
            aUsedCachePositions.add(nCachePos);
            aMemberSequence.push([nCachePos, !rMember.mbVisible]);
            if (eOrient === DataPilotFieldOrientation.ROW) aRowMemberResultData.addLookupEntryFor(pDim.GetName(), rMember.maName, nIndex);
            else if (eOrient === DataPilotFieldOrientation.COLUMN) aColumnMemberResultData.addLookupEntryFor(pDim.GetName(), rMember.maName, nIndex);
            nIndex++;
          }
        }
      }
      // Now add all remaining cache items as hidden
      for (let nItem = 0; nItem < aCacheFieldItems.length; ++nItem) {
        if (!aUsedCachePositions.has(nItem)) aMemberSequence.push([nItem, true]);
      }

      // tdf#125086: check if this field *also* appears in Data region
      const aSrcName = ScDPUtil.getSourceDimensionName(pDim.GetName());
      const bAppearsInData = aDataFields.some((rDataField) => ScDPUtil.getSourceDimensionName(rDataField.mpDim.GetName()) === aSrcName);

      const aAttList = new Map<string, string>();
      aAttList.set('axis', toOOXMLAxisType(eOrient));
      if (bAppearsInData) aAttList.set('dataField', ToPsz10(true));

      if (!bDimInCompactMode) aAttList.set('compact', ToPsz10(false));

      if (bDimInTabularMode) aAttList.set('outline', ToPsz10(false));

      // outline layout with the subtotals below the items, and empty lines (not written upstream)
      if (pLayoutInfo?.LayoutMode === DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_BOTTOM) aAttList.set('subtotalTop', ToPsz10(false));
      if (pLayoutInfo?.AddEmptyLines) aAttList.set('insertBlankRow', ToPsz10(true));

      aAttList.set('showAll', ToPsz10(false));

      // the sort order and AutoShow (not written upstream); data fields by their index, the first
      // for a field that is no data field, as ScDPLevel::EvaluateSortOrder leaves it
      const getDataFieldIndex = (rName: string) => Math.max(0, aDataFields.findIndex((r) => r.mpDim.GetName() === rName));
      const pSortInfo = pDim.GetSortInfo();
      const bSortByData = pSortInfo?.Mode === DataPilotFieldSortMode.DATA && aDataFields.length > 0;
      if (pSortInfo && (bSortByData || pSortInfo.Mode === DataPilotFieldSortMode.NAME)) aAttList.set('sortType', pSortInfo.IsAscending ? 'ascending' : 'descending');
      const pShowInfo = pDim.GetAutoShowInfo();
      if (pShowInfo?.IsEnabled && aDataFields.length) {
        aAttList.set('autoShow', ToPsz10(true));
        if (pShowInfo.ShowItemsMode === DataPilotFieldShowItemsMode.FROM_BOTTOM) aAttList.set('topAutoShow', ToPsz10(false));
        aAttList.set('itemPageCount', String(pShowInfo.ItemCount));
        aAttList.set('rankBy', String(getDataFieldIndex(pShowInfo.DataField)));
      }

      const nSubTotalCount = pDim.GetSubTotalsCount();
      const aSubtotalSequence: string[] = [];
      let bHasDefaultSubtotal = false;
      for (let nSubTotal = 0; nSubTotal < nSubTotalCount; ++nSubTotal) {
        const eFunc = pDim.GetSubTotalFunc(nSubTotal);
        aSubtotalSequence.push(GetSubtotalFuncName(eFunc));
        const nAttToken = GetSubtotalAttrToken(eFunc);
        if (nAttToken === 'defaultSubtotal') bHasDefaultSubtotal = true;
        else if (!aAttList.has(nAttToken)) aAttList.set(nAttToken, ToPsz10(true));
      }
      // XML_defaultSubtotal is true by default; only write it if it's false
      if (!bHasDefaultSubtotal) aAttList.set('defaultSubtotal', ToPsz10(false));

      s += `<pivotField${[...aAttList].map(([k, v]) => attr(k, v)).join('')}>`;

      const nItems = aMemberSequence.length + aSubtotalSequence.length;
      if (nItems > 0) {
        s += `<items count="${nItems}">`;

        for (const [nPos, bHidden] of aMemberSequence) s += `<item${bHidden ? ' h="1"' : ''} x="${nPos}"/>`;

        for (const sSubtotal of aSubtotalSequence) s += `<item t="${sSubtotal}"/>`;

        s += '</items>';
      }
      if (bSortByData)
        s += '<autoSortScope><pivotArea dataOnly="0" outline="0" fieldPosition="0"><references count="1"><reference field="4294967294" count="1" selected="0">'
          + `<x v="${getDataFieldIndex(pSortInfo.Field)}"/></reference></references></pivotArea></autoSortScope>`;
      if (pDim.GetRepeatItemLabels())
        s += '<extLst><ext uri="{2946ED86-A175-432a-8AC1-64E0C546D7DE}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">'
          + '<x14:pivotField fillDownLabels="1"/></ext></extLst>';
      s += '</pivotField>';
    }

    s += '</pivotFields>';

    // <rowFields>

    if (aRowFields.length) s += `<rowFields count="${aRowFields.length}">${aRowFields.map((f) => `<field x="${f}"/>`).join('')}</rowFields>`;

    const aVisitor = new RowColumnItemsDataVisitor(aRowMemberResultData, aColumnMemberResultData);
    const aTraverser = new PivotTableResultTraverser(rDPObjectModifiable, aVisitor);
    aTraverser.traverse();

    // <rowItems>

    s += writeRowColumnItems('rowItems', aRowMemberResultData);

    // <colFields>

    if (aColFields.length) s += `<colFields count="${aColFields.length}">${aColFields.map((f) => `<field x="${f}"/>`).join('')}</colFields>`;

    // <colItems>

    s += writeRowColumnItems('colItems', aColumnMemberResultData);

    // <pageFields>

    if (aPageFields.length) {
      s += `<pageFields count="${aPageFields.length}">`;
      for (const rPageField of aPageFields) s += `<pageField fld="${rPageField}" hier="-1"/>`; // TODO : handle this correctly.
      s += '</pageFields>';
    }

    // <dataFields>

    if (aDataFields.length) {
      const xDimsByName = rDPObj.GetSource()?.getDimensions() ?? null;

      s += `<dataFields count="${aDataFields.length}">`;

      const aUsedNames = new Set<string>();
      for (const rDataField of aDataFields) {
        const nDimIdx = rDataField.mnPos;
        const rDim = rDataField.mpDim;
        let pName = rDim.GetLayoutName();
        // tdf#124651: despite being optional in CT_DataField according to ECMA-376 Part 1,
        // Excel (at least 2016) seems to insist on the presence of "name" attribute in
        // dataField element.
        // tdf#124881: try to create a meaningful name; don't use empty string.
        // (the source's name, where upstream has the asterisks of a field used again, unless the
        // name is taken: Excel needs unique names)
        if (pName === null) {
          const nFunc = ScDPUtil.toSubTotalFunc(rDim.GetFunction());
          pName = ScDPUtil.getDisplayedMeasureName(ScDPUtil.getSourceDimensionName(rDim.GetName()), nFunc);
          if (aUsedNames.has(pName)) pName = ScDPUtil.getDisplayedMeasureName(rDim.GetName(), nFunc);
        }
        aUsedNames.add(pName);
        let a = attr('name', pName) + attr('fld', nDimIdx);
        const pSubtotal = toOOXMLSubtotalType(rDim.GetFunction());
        if (pSubtotal) a += attr('subtotal', pSubtotal);
        if (xDimsByName) {
          const xDimProps = xDimsByName.getByName(rDim.GetName());
          const aVal = xDimProps?.getPropertyValue(SC_UNO_DP_NUMBERFO);
          if (typeof aVal === 'string') a += attr('numFmtId', aVal === 'General' ? 0 : fnInsertNumFmt(aVal));
        }
        s += `<dataField${a}/>`;
      }

      s += '</dataFields>';
    }

    // (<formats>: the model has no pivot table formats)

    // Now add style info (a set which is default on Excel 2007 through 2016)
    s += '<pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1" showRowStripes="0" showColStripes="0" showLastColumn="1"/>';

    s += '</pivotTableDefinition>';
    return s;
  }

  AppendTable(pTable: ScDPObject, nCacheId: number, nPivotId: number): void {
    this.maTables.push({ mpTable: pTable, mnCacheId: nCacheId, mnPivotId: nPivotId });
  }
}
