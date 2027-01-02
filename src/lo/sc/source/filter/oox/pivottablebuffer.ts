// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/pivottablebuffer.cxx reduced
// @upstream sc/source/filter/oox/pivottablefragment.cxx reduced
// @upstream sc/source/ui/unoobj/dapiuno.cxx partial
// The pivot tables of an OOXML workbook (PivotTableBuffer, PivotTable, PivotTableField), read from
// the pivotTableDefinition parts of each sheet (PivotTableFragment, PivotTableFieldContext) and
// created as DataPilot tables after all sheets are loaded: the definition's options, the location,
// the fields with their axis, subtotals, layout, AutoShow, sort and items (hidden members and
// details), the row, column, page and data fields (function, name, "show data as"), and the
// table output, written over the cells Excel saved. The UNO layer upstream goes through
// (ScDataPilotDescriptor, ScDataPilotFieldObj's setters, ScDataPilotTablesObj::insertNewByName)
// is replaced by DataPilotField, which changes the ScDPSaveDimension the same way, and by
// insertNewByName below (ScDBDocFunc::CreatePivotTable without undo and without the editable
// checks, as nothing is recorded while importing). Reduced: BIFF12 (XLSB) records are not read;
// field groups (date, numeric and parent grouping, shared groups of other tables) are not
// converted, of the filters (PivotTableFilter) only the top 10 filter is imported, as upstream, formats
// (PivotTableFormat) are not (the importer reports the other filters and formats as lost), and the
// table style (pivotTableStyleInfo, setStyleInfo) is neither kept nor painted. Added: the repeated
// item labels (x14:pivotField's fillDownLabels), and sorting and AutoShow by the second use of a
// field (finalizeDataFieldNames; upstream takes the first).
import type { XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import type { AttributeList } from '../../../../oox/source/helper/attributelist.ts';
import { ScAddress, ScRange, type SCTAB } from '../../../inc/address.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { InsertDeleteFlags } from '../../../inc/global.ts';
import {
  DataPilotFieldLayoutMode, DataPilotFieldOrientation, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType, DataPilotFieldShowItemsMode,
  DataPilotFieldSortMode, type DataPilotFieldAutoShowInfo, type DataPilotFieldLayoutInfo, type DataPilotFieldReference, type DataPilotFieldSortInfo,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import { ScDPObject } from '../../core/data/dpobject.ts';
import { ScDPSaveData, type ScDPSaveDimension } from '../../core/data/dpsave.ts';
import { ScSheetSourceDesc } from '../../core/data/dpshttab.ts';
import { ScDPUtil } from '../../core/data/dputil.ts';
import type { PivotCache, PivotCacheBuffer, PivotCacheContext, PivotCacheField } from './pivotcachebuffer.ts';
import { attrs, kids, ln } from './stylesbuffer.ts';

const OOX_PT_DATALAYOUTFIELD = -2; /// Placeholder index of data layout field.
const OOX_PT_PREVIOUS_ITEM = 0x001000FC; /// Calculation of data item result is based on previous item.
const OOX_PT_NEXT_ITEM = 0x001000FD; /// Calculation of data item result is based on next item.
const BIFF12_PTPAGEFIELD_MULTIITEMS = 0x001000FE;

// ScDataPilotFieldObj -----------------------------------------------------------------------

/** ScDataPilotFieldObj: a field of a descriptor's DataPilot object, by source name (and index
    among its duplicates) or the data layout field. */
class DataPilotField {
  private readonly mpDPObj: ScDPObject;
  private readonly maFieldName: string;
  private mnFieldIdx = 0;
  private readonly mbDataLayout: boolean;
  private maOrient: DataPilotFieldOrientation | null = null;

  constructor(pDPObj: ScDPObject, rFieldName: string, bDataLayout = false) {
    this.mpDPObj = pDPObj;
    this.maFieldName = rFieldName;
    this.mbDataLayout = bDataLayout;
  }

  /** ScDataPilotChildObjBase::GetDPDimension */
  GetDPDimension(): ScDPSaveDimension | null {
    const pSaveData = this.mpDPObj.GetSaveData();
    if (!pSaveData) return null;
    if (this.mbDataLayout) return pSaveData.GetDataLayoutDimension();

    if (this.mnFieldIdx === 0) return pSaveData.GetDimensionByName(this.maFieldName);

    // find dimension with specified index (search in duplicated dimensions)
    let nFoundIdx = 0;
    for (const it of pSaveData.GetDimensions()) {
      if (it.IsDataLayout()) continue;

      const aSrcName = ScDPUtil.getSourceDimensionName(it.GetName());
      if (aSrcName === this.maFieldName) {
        if (nFoundIdx === this.mnFieldIdx) return it;
        ++nFoundIdx;
      }
    }
    return null;
  }

  setOrientation(eNew: DataPilotFieldOrientation): void {
    if (this.maOrient !== null && eNew === this.maOrient) return;

    let pDim = this.GetDPDimension();
    if (!pDim) return;

    const pSaveData = this.mpDPObj.GetSaveData()!;

    /*  If the field was taken from getDataPilotFields(), don't reset the
        orientation for an existing use, but create a duplicated field
        instead (for "Data" orientation only). */
    if (this.maOrient === null && !this.mbDataLayout && pDim.GetOrientation() !== DataPilotFieldOrientation.HIDDEN && eNew === DataPilotFieldOrientation.DATA) {
      let pNewDim: ScDPSaveDimension | null = null;

      // look for existing duplicate with orientation "hidden"

      let nFound = 0;
      for (const it of pSaveData.GetDimensions()) {
        if (!it.IsDataLayout() && it.GetName() === this.maFieldName) {
          if (it.GetOrientation() === DataPilotFieldOrientation.HIDDEN) {
            pNewDim = it; // use this one
            break;
          } else ++nFound; // count existing non-hidden occurrences
        }
      }

      if (!pNewDim) // if none found, create a new duplicated dimension
        pNewDim = pSaveData.DuplicateDimension(pDim)!;

      this.mnFieldIdx = nFound; // keep accessing the new one
      pDim = pNewDim;
    }

    pDim.SetOrientation(eNew);

    // move changed field behind all other fields (make it the last field in dimension)
    pSaveData.SetPosition(pDim, pSaveData.GetDimensions().length);

    this.maOrient = eNew; // modifying the same object's orientation again doesn't create another duplicate
  }

  setFunction(eNewFunc: ScGeneralFunction): void {
    const pDim = this.GetDPDimension();
    if (!pDim) return;

    if (pDim.GetOrientation() !== DataPilotFieldOrientation.DATA) {
      // for non-data fields, property Function is the subtotals
      pDim.SetSubTotals(eNewFunc !== ScGeneralFunction.NONE ? [eNewFunc] : []);
    } else pDim.SetFunction(eNewFunc);
  }

  setSubtotals(rSubtotals: ScGeneralFunction[]): void {
    const pDim = this.GetDPDimension();
    if (!pDim) return;

    if (pDim.GetOrientation() !== DataPilotFieldOrientation.DATA) {
      const nCount = rSubtotals.length;
      if (nCount === 1) {
        // count 1: all values are allowed (including NONE and AUTO)
        pDim.SetSubTotals(rSubtotals[0] !== ScGeneralFunction.NONE ? [rSubtotals[0]!] : []);
      } else if (nCount > 1) {
        // set multiple functions, ignore NONE and AUTO in this case
        const aSubt: ScGeneralFunction[] = [];
        for (const eFunc of rSubtotals) {
          if (eFunc !== ScGeneralFunction.NONE && eFunc !== ScGeneralFunction.AUTO) {
            // do not insert functions twice
            if (!aSubt.includes(eFunc)) aSubt.push(eFunc);
          }
        }
        // set values from vector to ScDPSaveDimension
        pDim.SetSubTotals(aSubt);
      }
    }
  }

  setName(rName: string): void {
    const pDim = this.GetDPDimension();
    if (pDim && !pDim.IsDataLayout()) pDim.SetLayoutName(rName);
  }

  setCurrentPage(rPage: string): void { this.GetDPDimension()?.SetCurrentPage(rPage); }
  setRepeatItemLabels(bSet: boolean): void { this.GetDPDimension()?.SetRepeatItemLabels(bSet); }
  setAutoShowInfo(pInfo: DataPilotFieldAutoShowInfo | null): void { this.GetDPDimension()?.SetAutoShowInfo(pInfo); }
  setLayoutInfo(pInfo: DataPilotFieldLayoutInfo | null): void { this.GetDPDimension()?.SetLayoutInfo(pInfo); }
  setReference(pInfo: DataPilotFieldReference | null): void { this.GetDPDimension()?.SetReferenceValue(pInfo); }
  setSortInfo(pInfo: DataPilotFieldSortInfo | null): void { this.GetDPDimension()?.SetSortInfo(pInfo); }
  setShowEmpty(bShow: boolean): void { this.GetDPDimension()?.SetShowEmpty(bShow); }
}

// models --------------------------------------------------------------------------------------

interface PTFieldItemModel { mnCacheItem: number; mnType: string; mbShowDetails: boolean; mbHidden: boolean; msCaption: string }

interface PTFieldModel {
  mnAxis: string; mnNumFmtId: number; mnAutoShowItems: number; mnAutoShowRankBy: number; mnSortType: string; mnSortRefField: number; mnSortRefItem: number;
  mbDataField: boolean; mbDefaultSubtotal: boolean; mbSumSubtotal: boolean; mbCountASubtotal: boolean; mbAverageSubtotal: boolean; mbMaxSubtotal: boolean;
  mbMinSubtotal: boolean; mbProductSubtotal: boolean; mbCountSubtotal: boolean; mbStdDevSubtotal: boolean; mbStdDevPSubtotal: boolean; mbVarSubtotal: boolean;
  mbVarPSubtotal: boolean; mbShowAll: boolean; mbOutline: boolean; mbSubtotalTop: boolean; mbCompact: boolean; mbInsertBlankRow: boolean;
  mbInsertPageBreak: boolean; mbAutoShow: boolean; mbTopAutoShow: boolean; mbMultiPageItems: boolean; mbFillDownLabels: boolean;
}

interface PTPageFieldModel { maName: string; mnField: number; mnItem: number }

interface PTDataFieldModel { maName: string; mnField: number; mnSubtotal: string; mnShowDataAs: string; mnBaseField: number; mnBaseItem: number; mnNumFmtId: number; msDimName: string }

// PivotTableField -----------------------------------------------------------------------------

export class PivotTableField {
  private readonly mrPivotTable: PivotTable;
  private readonly maItems: PTFieldItemModel[] = [];
  readonly maModel: PTFieldModel = {
    mnAxis: '', mnNumFmtId: 0, mnAutoShowItems: 10, mnAutoShowRankBy: -1, mnSortType: 'manual', mnSortRefField: -1, mnSortRefItem: -1,
    mbDataField: false, mbDefaultSubtotal: true, mbSumSubtotal: false, mbCountASubtotal: false, mbAverageSubtotal: false, mbMaxSubtotal: false,
    mbMinSubtotal: false, mbProductSubtotal: false, mbCountSubtotal: false, mbStdDevSubtotal: false, mbStdDevPSubtotal: false, mbVarSubtotal: false,
    mbVarPSubtotal: false, mbShowAll: true, mbOutline: true, mbSubtotalTop: true, mbCompact: false, mbInsertBlankRow: false,
    mbInsertPageBreak: false, mbAutoShow: false, mbTopAutoShow: true, mbMultiPageItems: false, mbFillDownLabels: false,
  };
  private maDPFieldName = '';
  private readonly mnFieldIndex: number;

  constructor(rPivotTable: PivotTable, nFieldIndex: number) {
    this.mrPivotTable = rPivotTable;
    this.mnFieldIndex = nFieldIndex;
  }

  importPivotField(rAttribs: AttributeList): void {
    /*  The documentation mentions a value 'axisValues' for the attribute
        'pivotField@axis'. But this value is not used to mark a data field, as
        data fields may be inserted in one of the row/column/page dimensions at
        the same time. Therefore, the boolean attribute 'pivotField@dataField'
        is really used to mark data fields. */
    const m = this.maModel;
    m.mnAxis = rAttribs.getToken('axis', '');
    m.mnNumFmtId = rAttribs.getInteger('numFmtId', 0);
    m.mnAutoShowItems = rAttribs.getInteger('itemPageCount', 10);
    m.mnAutoShowRankBy = rAttribs.getInteger('rankBy', -1);
    m.mnSortType = rAttribs.getToken('sortType', 'manual');
    m.mbDataField = rAttribs.getBool('dataField', false);
    m.mbDefaultSubtotal = rAttribs.getBool('defaultSubtotal', true);
    m.mbSumSubtotal = rAttribs.getBool('sumSubtotal', false);
    m.mbCountASubtotal = rAttribs.getBool('countASubtotal', false);
    m.mbAverageSubtotal = rAttribs.getBool('avgSubtotal', false);
    m.mbMaxSubtotal = rAttribs.getBool('maxSubtotal', false);
    m.mbMinSubtotal = rAttribs.getBool('minSubtotal', false);
    m.mbProductSubtotal = rAttribs.getBool('productSubtotal', false);
    m.mbCountSubtotal = rAttribs.getBool('countSubtotal', false);
    m.mbStdDevSubtotal = rAttribs.getBool('stdDevSubtotal', false);
    m.mbStdDevPSubtotal = rAttribs.getBool('stdDevPSubtotal', false);
    m.mbVarSubtotal = rAttribs.getBool('varSubtotal', false);
    m.mbVarPSubtotal = rAttribs.getBool('varPSubtotal', false);
    m.mbShowAll = rAttribs.getBool('showAll', true);
    m.mbOutline = rAttribs.getBool('outline', true);
    m.mbSubtotalTop = rAttribs.getBool('subtotalTop', true);
    m.mbCompact = m.mbSubtotalTop && m.mbOutline && rAttribs.getBool('compact', true);
    m.mbInsertBlankRow = rAttribs.getBool('insertBlankRow', false);
    m.mbInsertPageBreak = rAttribs.getBool('insertPageBreak', false);
    m.mbAutoShow = rAttribs.getBool('autoShow', false);
    m.mbTopAutoShow = rAttribs.getBool('topAutoShow', true);
    m.mbMultiPageItems = rAttribs.getBool('multipleItemSelectionAllowed', false);
  }

  importItem(rAttribs: AttributeList): void {
    this.maItems.push({
      mnCacheItem: rAttribs.getInteger('x', -1), mnType: rAttribs.getToken('t', 'data'), mbShowDetails: rAttribs.getBool('sd', true),
      mbHidden: rAttribs.getBool('h', false), msCaption: rAttribs.getXString('n', '')!,
    });
  }

  importReference(rAttribs: AttributeList): void {
    // field index is stored as unsigned integer
    this.maModel.mnSortRefField = rAttribs.getDouble('field', 0xFFFFFFFF) | 0;
  }

  importReferenceItem(rAttribs: AttributeList): void {
    this.maModel.mnSortRefItem = rAttribs.getInteger('v', -1);
  }

  /** PivotTableFieldContext: pivotField with its items and autoSortScope. */
  importContext(e: XmlElement): void {
    this.importPivotField(attrs(e));
    for (const k of kids(e)) {
      switch (ln(k)) {
        case 'items':
          for (const i of kids(k, 'item')) this.importItem(attrs(i));
          break;
        case 'extLst':
          for (const x of kids(k, 'ext')) for (const f of kids(x, 'x14:pivotField')) this.maModel.mbFillDownLabels = attrs(f).getBool('fillDownLabels', false);
          break;
        case 'autoSortScope':
          for (const a of kids(k, 'pivotArea')) {
            for (const r of kids(kid0(a, 'references'), 'reference')) {
              this.importReference(attrs(r));
              for (const x of kids(r, 'x')) this.importReferenceItem(attrs(x));
            }
          }
          break;
      }
    }
  }

  finalizeImport(pDPObj: ScDPObject): void {
    /*  Process all fields based on source data, other fields (e.g. group
        fields) are processed from here. PivotCache::getCacheDatabaseIndex()
        returns -1 for all fields not based on source data. */
    const nDatabaseIdx = this.mrPivotTable.getCacheDatabaseIndex(this.mnFieldIndex);
    if (!(nDatabaseIdx >= 0)) return;

    // try to convert grouping settings
    const pCacheField = this.mrPivotTable.getCacheField(this.mnFieldIndex);
    if (pCacheField) {
      this.maDPFieldName = pCacheField.getName();
      // (numeric, date and parent grouping are not converted)
    } else {
      // No choice - check the sheet for field name
      this.maDPFieldName = pDPObj.GetDimName(nDatabaseIdx).name;
    }
  }

  getDPFieldName(): string { return this.maDPFieldName; }

  convertRowField(): void { this.convertRowColPageField('axisRow'); }

  convertColField(): void { this.convertRowColPageField('axisCol'); }

  convertHiddenField(): void { this.convertRowColPageField(''); }

  convertPageField(rPageField: PTPageFieldModel): void {
    // convert all settings common for row/column/page fields
    const xDPField = this.convertRowColPageField('axisPage');
    if (!xDPField) return;

    // find cache item used as 'selected page'
    let nCacheItem = -1;
    if (this.maModel.mbMultiPageItems) {
      // multiple items may be selected
      // try to find a single visible item
      let bHasMultiItems = false;
      for (const rItem of this.maItems) {
        if (rItem.mnType === 'data' && !rItem.mbHidden) {
          bHasMultiItems = nCacheItem >= 0;
          nCacheItem = bHasMultiItems ? -1 : rItem.mnCacheItem;
        }

        if (bHasMultiItems) break;
      }
    } else {
      // single item may be selected
      if (0 <= rPageField.mnItem && rPageField.mnItem < this.maItems.length) nCacheItem = this.maItems[rPageField.mnItem]!.mnCacheItem;
    }

    if (nCacheItem < 0) return;

    const pCacheField = this.mrPivotTable.getCacheField(this.mnFieldIndex);
    if (pCacheField) {
      const pSharedItem = pCacheField.getCacheItem(nCacheItem);
      if (pSharedItem) {
        const pDPObj = this.mrPivotTable.getDPObject()!;
        const pSaveData = pDPObj.GetSaveData()!;
        const pDim = pSaveData.GetDimensionByName(pCacheField.getName());
        const aSelectedPage = pSharedItem.getFormattedName(pDim, pDPObj, this.mrPivotTable.getUnitConverter());
        xDPField.setCurrentPage(aSelectedPage);
      }
    }
  }

  convertDataField(rDataField: PTDataFieldModel): void {
    const xDPField = this.mrPivotTable.getDataPilotField(this.maDPFieldName);
    if (!xDPField) return;

    // field orientation
    xDPField.setOrientation(DataPilotFieldOrientation.DATA);
    rDataField.msDimName = xDPField.GetDPDimension()?.GetName() ?? '';

    if (rDataField.maName) xDPField.setName(rDataField.maName);

    /*  Field aggregation function. Documentation is a little bit confused
        about which names to use for the count functions. The name 'count'
        means 'count all', and 'countNum' means 'count numbers'. On the
        other hand, for subtotals, 'countA' means 'count all', and 'count'
        means 'count numbers' (see above). */
    let eAggFunc: ScGeneralFunction;
    switch (rDataField.mnSubtotal) {
      case 'sum': eAggFunc = ScGeneralFunction.SUM; break;
      case 'count': eAggFunc = ScGeneralFunction.COUNT; break;
      case 'average': eAggFunc = ScGeneralFunction.AVERAGE; break;
      case 'max': eAggFunc = ScGeneralFunction.MAX; break;
      case 'min': eAggFunc = ScGeneralFunction.MIN; break;
      case 'product': eAggFunc = ScGeneralFunction.PRODUCT; break;
      case 'countNums': eAggFunc = ScGeneralFunction.COUNTNUMS; break;
      case 'stdDev': eAggFunc = ScGeneralFunction.STDEV; break;
      case 'stdDevp': eAggFunc = ScGeneralFunction.STDEVP; break;
      case 'var': eAggFunc = ScGeneralFunction.VAR; break;
      case 'varp': eAggFunc = ScGeneralFunction.VARP; break;
      default: eAggFunc = ScGeneralFunction.SUM; break; // unknown aggregation function
    }
    xDPField.setFunction(eAggFunc);

    // field reference ('show data as')
    const aReference: DataPilotFieldReference = { ReferenceType: DataPilotFieldReferenceType.NONE, ReferenceField: '', ReferenceItemType: DataPilotFieldReferenceItemType.NAMED, ReferenceItemName: '' };
    switch (rDataField.mnShowDataAs) {
      case 'difference': aReference.ReferenceType = DataPilotFieldReferenceType.ITEM_DIFFERENCE; break;
      case 'percent': aReference.ReferenceType = DataPilotFieldReferenceType.ITEM_PERCENTAGE; break;
      case 'percentDiff': aReference.ReferenceType = DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE; break;
      case 'runTotal': aReference.ReferenceType = DataPilotFieldReferenceType.RUNNING_TOTAL; break;
      case 'percentOfRow': aReference.ReferenceType = DataPilotFieldReferenceType.ROW_PERCENTAGE; break;
      case 'percentOfCol': aReference.ReferenceType = DataPilotFieldReferenceType.COLUMN_PERCENTAGE; break;
      case 'percentOfTotal': aReference.ReferenceType = DataPilotFieldReferenceType.TOTAL_PERCENTAGE; break;
      case 'index': aReference.ReferenceType = DataPilotFieldReferenceType.INDEX; break;
    }
    if (aReference.ReferenceType === DataPilotFieldReferenceType.NONE) return;

    const pCacheField = this.mrPivotTable.getCacheField(rDataField.mnBaseField);
    if (!pCacheField) return;

    aReference.ReferenceField = pCacheField.getName();
    switch (rDataField.mnBaseItem) {
      case OOX_PT_PREVIOUS_ITEM:
        aReference.ReferenceItemType = DataPilotFieldReferenceItemType.PREVIOUS;
        break;
      case OOX_PT_NEXT_ITEM:
        aReference.ReferenceItemType = DataPilotFieldReferenceItemType.NEXT;
        break;
      default: {
        aReference.ReferenceItemType = DataPilotFieldReferenceItemType.NAMED;
        const pCacheItem = pCacheField.getCacheItem(rDataField.mnBaseItem);
        if (pCacheItem) aReference.ReferenceItemName = pCacheItem.getName();
      }
    }
    xDPField.setReference(aReference);
  }

  /** The data fields the sort order and AutoShow use, by the names they have after all data fields
      are converted (a field used again has a name of its own). */
  finalizeDataFieldNames(): void {
    const m = this.maModel;
    const pDim = this.mrPivotTable.getDataPilotField(this.maDPFieldName)?.GetDPDimension();
    if (!pDim) return;
    const pSort = pDim.GetSortInfo(), aSortName = this.mrPivotTable.getDimNameOfDataField(m.mnSortRefItem);
    if (pSort?.Mode === DataPilotFieldSortMode.DATA && aSortName) pDim.SetSortInfo({ ...pSort, Field: aSortName });
    const pShow = pDim.GetAutoShowInfo(), aShowName = this.mrPivotTable.getDimNameOfDataField(m.mnAutoShowRankBy);
    if (pShow?.IsEnabled && aShowName) pDim.SetAutoShowInfo({ ...pShow, DataField: aShowName });
  }

  private convertRowColPageField(nAxis: string): DataPilotField | null {
    const bDataLayout = this.mnFieldIndex === OOX_PT_DATALAYOUTFIELD;
    const xDPField = bDataLayout ? this.mrPivotTable.getDataLayoutField() : this.mrPivotTable.getDataPilotField(this.maDPFieldName);

    if (xDPField) {
      const pDPObj = this.mrPivotTable.getDPObject()!;

      // field orientation
      let eFieldOrient: DataPilotFieldOrientation = DataPilotFieldOrientation.HIDDEN;
      switch (nAxis) {
        case 'axisRow': eFieldOrient = DataPilotFieldOrientation.ROW; break;
        case 'axisCol': eFieldOrient = DataPilotFieldOrientation.COLUMN; break;
        case 'axisPage': eFieldOrient = DataPilotFieldOrientation.PAGE; break;
      }
      if (eFieldOrient !== DataPilotFieldOrientation.HIDDEN) xDPField.setOrientation(eFieldOrient);

      // all other settings not for the data layout field
      if (!bDataLayout) {
        const m = this.maModel;
        /*  Field subtotal functions. Ignore the 'defaultSubtotal' flag, if
            explicit functions are set. This is different behaviour between
            XML (where 'defaultSubtotal' is set regardless of other
            functions) and binary formats (where 'defaultSubtotal' is not
            set if other functions are set). */
        const aSubtotals: ScGeneralFunction[] = [];
        /*  Order of subtotals is fixed in Excel. Documentation is a little
            bit confused about which names to use for the count functions.
            For subtotals, 'countA' means 'count all', and 'count' means
            'count numbers'. On the other hand, for the data field
            aggregation function, 'count' means 'count all', and 'countNum'
            means 'count numbers' (see below). */
        if (m.mbSumSubtotal) aSubtotals.push(ScGeneralFunction.SUM);
        if (m.mbCountASubtotal) aSubtotals.push(ScGeneralFunction.COUNT);
        if (m.mbAverageSubtotal) aSubtotals.push(ScGeneralFunction.AVERAGE);
        if (m.mbMaxSubtotal) aSubtotals.push(ScGeneralFunction.MAX);
        if (m.mbMinSubtotal) aSubtotals.push(ScGeneralFunction.MIN);
        if (m.mbProductSubtotal) aSubtotals.push(ScGeneralFunction.PRODUCT);
        if (m.mbCountSubtotal) aSubtotals.push(ScGeneralFunction.COUNTNUMS);
        if (m.mbStdDevSubtotal) aSubtotals.push(ScGeneralFunction.STDEV);
        if (m.mbStdDevPSubtotal) aSubtotals.push(ScGeneralFunction.STDEVP);
        if (m.mbVarSubtotal) aSubtotals.push(ScGeneralFunction.VAR);
        if (m.mbVarPSubtotal) aSubtotals.push(ScGeneralFunction.VARP);
        // if no function is set manually, check the 'defaultSubtotal' flag
        if (aSubtotals.length === 0 && m.mbDefaultSubtotal) aSubtotals.push(ScGeneralFunction.AUTO);
        xDPField.setSubtotals(aSubtotals);

        // layout settings
        const aLayoutInfo: DataPilotFieldLayoutInfo = { LayoutMode: DataPilotFieldLayoutMode.TABULAR_LAYOUT, AddEmptyLines: false };
        if (m.mbCompact) aLayoutInfo.LayoutMode = DataPilotFieldLayoutMode.COMPACT_LAYOUT;
        else if (m.mbOutline) {
          if (m.mbSubtotalTop) aLayoutInfo.LayoutMode = DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_TOP;
          else aLayoutInfo.LayoutMode = DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_BOTTOM;
        } else aLayoutInfo.LayoutMode = DataPilotFieldLayoutMode.TABULAR_LAYOUT;

        aLayoutInfo.AddEmptyLines = m.mbInsertBlankRow;
        xDPField.setLayoutInfo(aLayoutInfo);
        xDPField.setShowEmpty(m.mbShowAll);
        if (m.mbFillDownLabels) xDPField.setRepeatItemLabels(true);

        // auto show (OOXML/BIFF12 only)
        if (m.mbAutoShow) {
          const aAutoShowInfo: DataPilotFieldAutoShowInfo = {
            IsEnabled: true, ShowItemsMode: m.mbTopAutoShow ? DataPilotFieldShowItemsMode.FROM_TOP : DataPilotFieldShowItemsMode.FROM_BOTTOM,
            ItemCount: m.mnAutoShowItems, DataField: '',
          };
          const pCacheField = this.mrPivotTable.getCacheFieldOfDataField(m.mnAutoShowRankBy);
          if (pCacheField) aAutoShowInfo.DataField = pCacheField.getName();
          xDPField.setAutoShowInfo(aAutoShowInfo);
        }

        // auto sort
        const aSortInfo: DataPilotFieldSortInfo = { Field: '', IsAscending: m.mnSortType === 'ascending', Mode: DataPilotFieldSortMode.NONE };
        if (m.mnSortType !== 'ascending' && m.mnSortType !== 'descending') aSortInfo.Mode = DataPilotFieldSortMode.MANUAL;
        else {
          const pCacheField = m.mnSortRefField === OOX_PT_DATALAYOUTFIELD ? this.mrPivotTable.getCacheFieldOfDataField(m.mnSortRefItem) : null;
          if (pCacheField) {
            aSortInfo.Mode = DataPilotFieldSortMode.DATA;
            aSortInfo.Field = pCacheField.getName();
          } else aSortInfo.Mode = DataPilotFieldSortMode.NAME;
        }
        xDPField.setSortInfo(aSortInfo);

        // item settings
        const pCacheField = this.mrPivotTable.getCacheField(this.mnFieldIndex);
        if (pCacheField) {
          const pSaveData = pDPObj.GetSaveData()!;
          const pDim = pSaveData.GetDimensionByName(pCacheField.getName());
          for (const rItem of this.maItems) {
            if (rItem.mnType !== 'data') continue;

            const pSharedItem = pCacheField.getCacheItem(rItem.mnCacheItem);
            if (!pSharedItem) continue;

            const pMem = pDim.GetMemberByName(pSharedItem.getFormattedName(pDim, pDPObj, this.mrPivotTable.getUnitConverter()));
            pMem.SetShowDetails(rItem.mbShowDetails);
            pMem.SetIsVisible(!rItem.mbHidden);
          }
        }
      }
    }
    return xDPField;
  }
}

// PivotTableFilter ----------------------------------------------------------------------------

export class PivotTableFilter {
  private readonly mrPivotTable: PivotTable;
  private readonly maModel = { mnField: -1, mnType: '', mnMeasureField: -1, mfValue: 0, mbTopFilter: true };

  constructor(rPivotTable: PivotTable) { this.mrPivotTable = rPivotTable; }

  importFilter(rAttribs: AttributeList): void {
    this.maModel.mnField = rAttribs.getInteger('fld', -1);
    this.maModel.mnType = rAttribs.getToken('type', '');
    this.maModel.mnMeasureField = rAttribs.getInteger('iMeasureFld', -1);
  }

  importTop10(rAttribs: AttributeList): void {
    this.maModel.mfValue = rAttribs.getDouble('val', 0.0);
    this.maModel.mbTopFilter = rAttribs.getBool('top', true);
  }

  /** PivotTableFilterContext: filter with its autoFilter's top10. */
  importContext(e: XmlElement): void {
    this.importFilter(attrs(e));
    for (const a of kids(e, 'autoFilter')) for (const f of kids(a, 'filterColumn')) for (const k of kids(f, 'top10')) this.importTop10(attrs(k));
  }

  // only simple top10 filter supported
  isSupported(): boolean { return this.maModel.mnType === 'count'; }

  finalizeImport(): void {
    if (!this.isSupported()) return;

    const aName = this.mrPivotTable.getCacheField(this.maModel.mnField)?.getName() ?? '';
    this.mrPivotTable.getDataPilotField(aName)?.setAutoShowInfo({
      IsEnabled: true,
      ShowItemsMode: this.maModel.mbTopFilter ? DataPilotFieldShowItemsMode.FROM_TOP : DataPilotFieldShowItemsMode.FROM_BOTTOM,
      ItemCount: Math.trunc(Math.min(Math.max(this.maModel.mfValue, 0), 0x7FFFFFFF)),
      DataField: this.mrPivotTable.getDimNameOfDataField(this.maModel.mnMeasureField),
    });
  }
}

const kid0 = (e: XmlElement, name: string): XmlElement | undefined => kids(e, name)[0];

// PivotTable ----------------------------------------------------------------------------------

/** What PivotTable needs of the workbook (WorkbookHelper). */
export interface PivotTableContext extends PivotCacheContext {
  pivotCaches: PivotCacheBuffer;
  lost: Set<string>;
}

export class PivotTable {
  private readonly mrCtx: PivotTableContext;
  private readonly maFields: PivotTableField[] = [];
  private readonly maDataField: PivotTableField;
  private readonly maRowFields: number[] = [];
  private readonly maColFields: number[] = [];
  private readonly maPageFields: PTPageFieldModel[] = [];
  private readonly maDataFields: PTDataFieldModel[] = [];
  private readonly maFilters: PivotTableFilter[] = [];
  private mnFormats = 0;
  readonly maDefModel = {
    maName: '', maTag: '', mnCacheId: -1, mbDataOnRows: false, mbShowDrill: true, mbEnableDrill: true, mbRowGrandTotals: true, mbColGrandTotals: true,
  };
  readonly maLocationModel = { maRange: null as ScRange | null, mnFirstHeaderRow: 0, mnFirstDataRow: 0, mnFirstDataCol: 0, mnRowPageCount: 0, mnColPageCount: 0 };
  private mpPivotCache: PivotCache | null = null;
  private mpDPObject: ScDPObject | null = null;

  constructor(rCtx: PivotTableContext) {
    this.mrCtx = rCtx;
    this.maDataField = new PivotTableField(this, OOX_PT_DATALAYOUTFIELD);
  }

  importPivotTableDefinition(rAttribs: AttributeList): void {
    const m = this.maDefModel;
    m.maName = rAttribs.getXString('name', '')!;
    m.maTag = rAttribs.getXString('tag', '')!;
    m.mnCacheId = rAttribs.getInteger('cacheId', -1);
    m.mbDataOnRows = rAttribs.getBool('dataOnRows', false);
    m.mbShowDrill = rAttribs.getBool('showDrill', true);
    m.mbEnableDrill = rAttribs.getBool('enableDrill', true);
    m.mbRowGrandTotals = rAttribs.getBool('rowGrandTotals', true);
    m.mbColGrandTotals = rAttribs.getBool('colGrandTotals', true);
  }

  importLocation(rAttribs: AttributeList, nSheet: SCTAB): void {
    const m = this.maLocationModel;
    m.maRange = this.mrCtx.addressConverter.convertToCellRange(rAttribs.getString('ref', '')!, nSheet, false);
    m.mnFirstHeaderRow = rAttribs.getInteger('firstHeaderRow', 0);
    m.mnFirstDataRow = rAttribs.getInteger('firstDataRow', 0);
    m.mnFirstDataCol = rAttribs.getInteger('firstDataCol', 0);
    m.mnRowPageCount = rAttribs.getInteger('rowPageCount', 0);
    m.mnColPageCount = rAttribs.getInteger('colPageCount', 0);
  }

  importRowField(rAttribs: AttributeList): void { this.importField(this.maRowFields, rAttribs); }

  importColField(rAttribs: AttributeList): void { this.importField(this.maColFields, rAttribs); }

  importPageField(rAttribs: AttributeList): void {
    this.maPageFields.push({
      maName: rAttribs.getXString('name', '')!, mnField: rAttribs.getInteger('fld', -1),
      // specification is wrong, XML_item is not the cache item, but the field item
      mnItem: rAttribs.getInteger('item', BIFF12_PTPAGEFIELD_MULTIITEMS),
    });
  }

  importDataField(rAttribs: AttributeList): void {
    this.maDataFields.push({
      maName: rAttribs.getXString('name', '')!, mnField: rAttribs.getInteger('fld', -1), mnSubtotal: rAttribs.getToken('subtotal', 'sum'),
      mnShowDataAs: rAttribs.getToken('showDataAs', 'normal'), mnBaseField: rAttribs.getInteger('baseField', -1), mnBaseItem: rAttribs.getInteger('baseItem', -1),
      mnNumFmtId: rAttribs.getInteger('numFmtId', 0), msDimName: '',
    });
  }

  /** PivotTableFragment: the pivotTableDefinition element of a sheet. */
  importFragment(rRoot: XmlElement, nSheet: SCTAB): void {
    if (ln(rRoot) !== 'pivotTableDefinition') return;
    this.importPivotTableDefinition(attrs(rRoot));
    for (const e of kids(rRoot)) {
      switch (ln(e)) {
        case 'location': this.importLocation(attrs(e), nSheet); break;
        case 'pivotFields': for (const k of kids(e, 'pivotField')) this.createTableField().importContext(k); break;
        case 'rowFields': for (const k of kids(e, 'field')) this.importRowField(attrs(k)); break;
        case 'colFields': for (const k of kids(e, 'field')) this.importColField(attrs(k)); break;
        case 'pageFields': for (const k of kids(e, 'pageField')) this.importPageField(attrs(k)); break;
        case 'dataFields': for (const k of kids(e, 'dataField')) this.importDataField(attrs(k)); break;
        case 'filters': for (const k of kids(e, 'filter')) { const f = new PivotTableFilter(this); f.importContext(k); this.maFilters.push(f); } break;
        case 'formats': this.mnFormats += kids(e, 'format').length; break;
      }
    }
  }

  createTableField(): PivotTableField {
    const nFieldIndex = this.maFields.length;
    const xTableField = new PivotTableField(this, nFieldIndex);
    this.maFields.push(xTableField);
    return xTableField;
  }

  finalizeImport(): void {
    const rLoc = this.maLocationModel.maRange;
    if (!rLoc) return;

    this.mpPivotCache = this.mrCtx.pivotCaches.importPivotCacheFragment(this.maDefModel.mnCacheId);
    if (!this.mpPivotCache || !this.mpPivotCache.isValidDataSource() || !this.maDefModel.maName) {
      this.mrCtx.lost.add('Pivot tables without source data');
      return;
    }
    // what is not imported
    if (this.mpPivotCache.maFields.some((f) => f.hasFieldGroup() || !f.isDatabaseField())) this.mrCtx.lost.add('Pivot table field groups and calculated fields');
    if (this.maFilters.some((f) => !f.isSupported())) this.mrCtx.lost.add('Pivot table label and value filters');
    if (this.mnFormats) this.mrCtx.lost.add('Pivot table formatting');

    const rDoc = this.mrCtx.doc;
    // clear destination area of the original pivot table
    rDoc.DeleteAreaTab(rLoc, InsertDeleteFlags.VALUE | InsertDeleteFlags.DATETIME | InsertDeleteFlags.STRING | InsertDeleteFlags.FORMULA
      | InsertDeleteFlags.HARDATTR | InsertDeleteFlags.STYLES | InsertDeleteFlags.EDITATTR);

    // create a new data pilot descriptor based on the source data (ScDataPilotDescriptor)
    const pDPObj = new ScDPObject(rDoc);
    const aSaveData = new ScDPSaveData();
    // set defaults like in ScPivotParam constructor
    aSaveData.SetColumnGrand(true);
    aSaveData.SetRowGrand(true);
    aSaveData.SetIgnoreEmptyRows(false);
    aSaveData.SetRepeatIfEmpty(false);
    pDPObj.SetSaveData(aSaveData);
    const aSheetDesc = new ScSheetSourceDesc(rDoc);
    aSheetDesc.SetSourceRange(this.mpPivotCache.getSourceRange());
    pDPObj.SetSheetDesc(aSheetDesc);
    pDPObj.SetTag(this.maDefModel.maTag);
    this.mpDPObject = pDPObj;

    // global data pilot properties
    const pSaveData = pDPObj.GetSaveData();
    if (pSaveData) {
      pSaveData.SetColumnGrand(this.maDefModel.mbColGrandTotals);
      pSaveData.SetRowGrand(this.maDefModel.mbRowGrandTotals);
      pSaveData.SetDrillDown(this.maDefModel.mbEnableDrill);
      pSaveData.SetFilterButton(false);
      pSaveData.SetExpandCollapse(this.maDefModel.mbShowDrill);
    }
    pDPObj.SetHideHeader(this.maLocationModel.mnFirstHeaderRow === 0);
    // finalize all fields, this finds field names (field groups are not created)
    this.finalizeFieldsImport();

    // all row fields
    for (const rRowField of this.maRowFields) this.getTableField(rRowField)?.convertRowField();

    // all column fields
    for (const rColField of this.maColFields) this.getTableField(rColField)?.convertColField();

    // all page fields
    for (const rPageField of this.maPageFields) this.getTableField(rPageField.mnField)?.convertPageField(rPageField);

    // all hidden fields
    const aVisFields = new Set<number>([...this.maRowFields, ...this.maColFields, ...this.maPageFields.map((p) => p.mnField)]);
    this.maFields.forEach((rxField, nIndex) => {
      if (!aVisFields.has(nIndex)) rxField.convertHiddenField();
    });

    // all data fields
    for (const rDataField of this.maDataFields) {
      const pCacheField = this.getCacheField(rDataField.mnField);
      if (pCacheField && pCacheField.getGroupBaseField() !== -1) rDataField.mnField = pCacheField.getGroupBaseField();
      this.getTableField(rDataField.mnField)?.convertDataField(rDataField);
    }
    for (const rxField of this.maFields) rxField.finalizeDataFieldNames();

    // filters
    for (const rxFilter of this.maFilters) rxFilter.finalizeImport();

    // calculate base position of table
    const aPos = new ScAddress(rLoc.aStart.Col(), rLoc.aStart.Row(), rLoc.aStart.Tab());
    /*  If page fields exist, include them into the destination
        area (they are excluded in Excel). Add an extra blank row. */
    if (this.maPageFields.length) aPos.SetRow(Math.max(aPos.Row() - this.maPageFields.length - 1, 0));

    // insert the DataPilot table into the sheet
    rDoc.SetImportingXML(true);
    this.insertNewByName(this.maDefModel.maName, aPos);
    rDoc.SetImportingXML(false);
  }

  /** ScDataPilotTablesObj::insertNewByName and ScDBDocFunc::CreatePivotTable (without undo). */
  private insertNewByName(aNewName: string, aOutputAddress: ScAddress): void {
    const rDoc = this.mrCtx.doc;
    const pNewObj = this.mpDPObject!;
    pNewObj.SetOutRange(new ScRange(aOutputAddress));
    pNewObj.SetName(aNewName);

    const pDPCollection = rDoc.GetDPCollection();
    // #i94570# check for duplicate names
    if (pDPCollection.GetByName(pNewObj.GetName())) pNewObj.SetName('');
    pDPCollection.InsertNewTable(pNewObj);

    pNewObj.SyncAllDimensionMembers();
    pNewObj.InvalidateData(); // before getting the new output area

    //  make sure the table has a name (not set by dialog)
    if (!pNewObj.GetName()) pNewObj.SetName(pDPCollection.CreateNewName());

    const { range: aNewOut, rOverflow: bOverflow } = pNewObj.GetNewOutputRange();
    if (bOverflow) {
      pDPCollection.FreeTable(pNewObj);
      return;
    }
    pNewObj.Output(aNewOut.aStart);
  }

  finalizeFieldsImport(): void {
    // (group fields shared with another table are not applied: field groups are not imported)
    for (const f of this.maFields) f.finalizeImport(this.mpDPObject!);
  }

  getDPObject(): ScDPObject | null { return this.mpDPObject; }
  getUnitConverter() { return this.mrCtx.unitConverter; }

  /** getDataPilotField: by the source field's name. */
  getDataPilotField(rFieldName: string): DataPilotField | null {
    if (!rFieldName || !this.mpDPObject) return null;
    // getDataPilotFields()->getByName: a field of the source
    const pTableData = this.mpDPObject.GetTableData();
    if (!pTableData) return null;
    let bFound = false;
    for (let n = 0; n < pTableData.GetColumnCount(); ++n) if (pTableData.getDimensionName(n) === rFieldName) bFound = true;
    return bFound ? new DataPilotField(this.mpDPObject, rFieldName) : null;
  }

  getDataLayoutField(): DataPilotField | null {
    return this.mpDPObject ? new DataPilotField(this.mpDPObject, '', true) : null;
  }

  getCacheField(nFieldIdx: number): PivotCacheField | null {
    return this.mpPivotCache ? this.mpPivotCache.getCacheField(nFieldIdx) : null;
  }

  getCacheFieldOfDataField(nDataItemIdx: number): PivotCacheField | null {
    const pDataField = this.maDataFields[nDataItemIdx];
    return pDataField ? this.getCacheField(pDataField.mnField) : null;
  }

  /** The name of the dimension a data field became ('' for none). */
  getDimNameOfDataField(nDataItemIdx: number): string { return this.maDataFields[nDataItemIdx]?.msDimName ?? ''; }

  getCacheDatabaseIndex(nFieldIdx: number): number {
    return this.mpPivotCache ? this.mpPivotCache.getCacheDatabaseIndex(nFieldIdx) : -1;
  }

  private getTableField(nFieldIdx: number): PivotTableField | null {
    return nFieldIdx === OOX_PT_DATALAYOUTFIELD ? this.maDataField : this.maFields[nFieldIdx] ?? null;
  }

  private importField(orFields: number[], rAttribs: AttributeList): void {
    orFields.push(rAttribs.getInteger('x', -1));
  }
}

export class PivotTableBuffer {
  private readonly maTables: PivotTable[] = [];
  private readonly mrCtx: PivotTableContext;

  constructor(rCtx: PivotTableContext) { this.mrCtx = rCtx; }

  createPivotTable(): PivotTable {
    const xTable = new PivotTable(this.mrCtx);
    this.maTables.push(xTable);
    return xTable;
  }

  finalizeImport(): void {
    for (const t of this.maTables) t.finalizeImport();
  }
}
