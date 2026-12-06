// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/pivot.hxx faithful
// @upstream sc/source/core/data/pivot2.cxx faithful
// The parameters of the pivot table layout dialog: the fields of each area (ScPivotField), the
// label data of every dimension (ScDPLabelData) and the options (ScPivotParam).
import type { SCCOL, SCROW, SCTAB } from './address.ts';
import { PivotFunc } from '../source/core/data/dpglobal.ts';
import {
  DataPilotFieldLayoutMode, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType, DataPilotFieldShowItemsMode, DataPilotFieldSortMode,
  type DataPilotFieldAutoShowInfo, type DataPilotFieldLayoutInfo, type DataPilotFieldReference, type DataPilotFieldSortInfo,
} from '../../offapi/com/sun/star/sheet/datapilot.ts';

export const PIVOT_DATA_FIELD: SCCOL = -1;

const emptyFieldRef = (): DataPilotFieldReference => ({ ReferenceType: DataPilotFieldReferenceType.NONE, ReferenceField: '', ReferenceItemType: DataPilotFieldReferenceItemType.NAMED, ReferenceItemName: '' });

export class ScDPName {
  maName: string; ///< Original name of the dimension.
  maLayoutName: string; ///< Layout name (display name)
  mnDupCount: number;

  constructor(aName = '', aLayoutName = '', nDupCount = 0) {
    this.maName = aName;
    this.maLayoutName = aLayoutName;
    this.mnDupCount = nDupCount;
  }
}

export class ScDPLabelDataMember {
  maName = '';
  maLayoutName = '';
  mbVisible = true;
  mbShowDetails = true;

  /** @return the name that should be displayed in the dp dialogs i.e. when the layout name is
      present, use it, or else use the original name. */
  getDisplayName(): string {
    if (this.maLayoutName) return this.maLayoutName;
    return this.maName;
  }
}

export class ScDPLabelData {
  static readonly Member = ScDPLabelDataMember;

  maName = ''; ///< Original name of the dimension.
  maLayoutName = ''; ///< Layout name (display name)
  maSubtotalName = '';
  mnCol: SCCOL = -1; ///< 0-based field index (not the source column index)
  mnOriginalDim = -1; ///< original dimension index (>= 0 for duplicated dimension)
  mnFuncMask: PivotFunc = PivotFunc.NONE; ///< Page/Column/Row subtotal function.
  mnUsedHier = 0; ///< Used hierarchy.
  mnFlags = 0; ///< Flags from the DataPilotSource dimension
  mnDupCount = 0;
  mbShowAll = false; ///< true = Show all (also empty) results.
  mbIsValue = false; ///< true = Sum or count in data field.
  mbDataLayout = false;
  mbRepeatItemLabels = false;

  maMembers: ScDPLabelDataMember[] = [];
  maHiers: string[] = []; ///< Hierarchies.
  maSortInfo: DataPilotFieldSortInfo = { Field: '', IsAscending: false, Mode: DataPilotFieldSortMode.NONE }; ///< Sorting info.
  maLayoutInfo: DataPilotFieldLayoutInfo = { LayoutMode: DataPilotFieldLayoutMode.TABULAR_LAYOUT, AddEmptyLines: false }; ///< Layout info.
  maShowInfo: DataPilotFieldAutoShowInfo = { IsEnabled: false, ShowItemsMode: DataPilotFieldShowItemsMode.FROM_TOP, ItemCount: 0, DataField: '' }; ///< AutoShow info.

  /** @return the name that should be displayed in the dp dialogs i.e. when the layout name is
      present, use it, or else use the original name. */
  getDisplayName(): string {
    if (this.maLayoutName) return this.maLayoutName;
    return this.maName;
  }

  clone(): ScDPLabelData {
    const r = Object.assign(new ScDPLabelData(), this);
    r.maMembers = this.maMembers.map((m) => Object.assign(new ScDPLabelDataMember(), m));
    r.maHiers = [...this.maHiers];
    r.maSortInfo = { ...this.maSortInfo };
    r.maLayoutInfo = { ...this.maLayoutInfo };
    r.maShowInfo = { ...this.maShowInfo };
    return r;
  }
}

export type ScDPLabelDataVector = ScDPLabelData[];

export class ScPivotField {
  maFieldRef: DataPilotFieldReference = emptyFieldRef();

  mnOriginalDim = -1; ///< >= 0 for duplicated field.
  nFuncMask: PivotFunc = PivotFunc.NONE;
  nCol: SCCOL; ///< 0-based dimension index (not source column index)
  mnDupCount = 0;

  constructor(nNewCol: SCCOL = 0) {
    this.nCol = nNewCol;
  }

  getOriginalDim(): number {
    return this.mnOriginalDim >= 0 ? this.mnOriginalDim : this.nCol;
  }

  clone(): ScPivotField {
    const r = Object.assign(new ScPivotField(), this);
    r.maFieldRef = { ...this.maFieldRef };
    return r;
  }
}

export type ScPivotFieldVector = ScPivotField[];

export class ScPivotParam {
  nCol: SCCOL = 0; ///< Cursor Position /
  nRow: SCROW = 0; ///< or start of destination area
  nTab: SCTAB = 0;
  maLabelArray: ScDPLabelDataVector = [];
  maPageFields: ScPivotFieldVector = [];
  maColFields: ScPivotFieldVector = [];
  maRowFields: ScPivotFieldVector = [];
  maDataFields: ScPivotFieldVector = [];
  bIgnoreEmptyRows = false;
  bDetectCategories = false;
  bMakeTotalCol = true;
  bMakeTotalRow = true;

  constructor(r?: ScPivotParam) {
    if (r) this.assign(r);
  }

  assign(rPivotParam: ScPivotParam): this {
    this.nCol = rPivotParam.nCol;
    this.nRow = rPivotParam.nRow;
    this.nTab = rPivotParam.nTab;
    this.bIgnoreEmptyRows = rPivotParam.bIgnoreEmptyRows;
    this.bDetectCategories = rPivotParam.bDetectCategories;
    this.bMakeTotalCol = rPivotParam.bMakeTotalCol;
    this.bMakeTotalRow = rPivotParam.bMakeTotalRow;

    this.maPageFields = rPivotParam.maPageFields.map((f) => f.clone());
    this.maColFields = rPivotParam.maColFields.map((f) => f.clone());
    this.maRowFields = rPivotParam.maRowFields.map((f) => f.clone());
    this.maDataFields = rPivotParam.maDataFields.map((f) => f.clone());
    this.SetLabelData(rPivotParam.maLabelArray);
    return this;
  }

  SetLabelData(rVector: ScDPLabelDataVector): void {
    this.maLabelArray = rVector.map((rxData) => rxData.clone());
  }
}

export class ScPivotFuncData {
  maFieldRef: DataPilotFieldReference = emptyFieldRef();

  mnOriginalDim = -1;
  mnFuncMask: PivotFunc;
  mnCol: SCCOL;
  mnDupCount = 0;

  constructor(nCol: SCCOL, nFuncMask: PivotFunc) {
    this.mnFuncMask = nFuncMask;
    this.mnCol = nCol;
  }
}

export type ScDPNameVec = ScDPName[];
