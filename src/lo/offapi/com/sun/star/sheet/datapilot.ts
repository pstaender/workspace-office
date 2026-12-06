// SPDX-License-Identifier: MPL-2.0
// @upstream offapi/com/sun/star/sheet/DataPilotFieldOrientation.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldReference.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldReferenceType.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldReferenceItemType.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldSortInfo.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldSortMode.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldAutoShowInfo.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldShowItemsMode.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldLayoutInfo.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldLayoutMode.idl faithful
// @upstream offapi/com/sun/star/sheet/MemberResult.idl faithful
// @upstream offapi/com/sun/star/sheet/MemberResultFlags.idl faithful
// @upstream offapi/com/sun/star/sheet/DataResult.idl faithful
// @upstream offapi/com/sun/star/sheet/DataResultFlags.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotFieldFilter.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotTablePositionType.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotOutputRangeType.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotTableHeaderData.idl faithful
// @upstream offapi/com/sun/star/sheet/DataPilotTablePositionData.idl faithful
// @upstream offapi/com/sun/star/sheet/TableFilterField.idl faithful
// @upstream offapi/com/sun/star/sheet/FilterOperator.idl faithful
// @upstream offapi/com/sun/star/sheet/FilterConnection.idl faithful
// The DataPilot (pivot table) API structs and constants the pivot table core passes around.

export const DataPilotFieldOrientation = { HIDDEN: 0, COLUMN: 1, ROW: 2, PAGE: 3, DATA: 4 } as const;
export type DataPilotFieldOrientation = (typeof DataPilotFieldOrientation)[keyof typeof DataPilotFieldOrientation];

export const DataPilotFieldReferenceType = {
  NONE: 0, ITEM_DIFFERENCE: 1, ITEM_PERCENTAGE: 2, ITEM_PERCENTAGE_DIFFERENCE: 3, RUNNING_TOTAL: 4,
  ROW_PERCENTAGE: 5, COLUMN_PERCENTAGE: 6, TOTAL_PERCENTAGE: 7, INDEX: 8,
} as const;
export const DataPilotFieldReferenceItemType = { NAMED: 0, PREVIOUS: 1, NEXT: 2 } as const;

export interface DataPilotFieldReference {
  ReferenceType: number;
  ReferenceField: string;
  ReferenceItemType: number;
  ReferenceItemName: string;
}
export const newDataPilotFieldReference = (): DataPilotFieldReference => ({ ReferenceType: 0, ReferenceField: '', ReferenceItemType: 0, ReferenceItemName: '' });

export const DataPilotFieldSortMode = { NONE: 0, MANUAL: 1, NAME: 2, DATA: 3 } as const;
export interface DataPilotFieldSortInfo { Field: string; IsAscending: boolean; Mode: number }

export const DataPilotFieldShowItemsMode = { FROM_TOP: 0, FROM_BOTTOM: 1 } as const;
export interface DataPilotFieldAutoShowInfo { IsEnabled: boolean; ShowItemsMode: number; ItemCount: number; DataField: string }
export const newDataPilotFieldAutoShowInfo = (): DataPilotFieldAutoShowInfo => ({ IsEnabled: false, ShowItemsMode: 0, ItemCount: 0, DataField: '' });

export const DataPilotFieldLayoutMode = { TABULAR_LAYOUT: 0, OUTLINE_SUBTOTALS_TOP: 1, OUTLINE_SUBTOTALS_BOTTOM: 2, COMPACT_LAYOUT: 3 } as const;
export interface DataPilotFieldLayoutInfo { LayoutMode: number; AddEmptyLines: boolean }

export const MemberResultFlags = { HASMEMBER: 1, SUBTOTAL: 2, CONTINUE: 4, GRANDTOTAL: 8, NUMERIC: 16 } as const;
export interface MemberResult { Name: string; Caption: string; Flags: number; Value: number }
export const newMemberResult = (): MemberResult => ({ Name: '', Caption: '', Flags: 0, Value: NaN });

export const DataResultFlags = { HASDATA: 1, SUBTOTAL: 2, ERROR: 4 } as const;
export interface DataResult { Flags: number; Value: number }

export interface DataPilotFieldFilter { FieldName: string; MatchValueName: string; MatchValue: string }

export const FilterOperator = { EMPTY: 0, NOT_EMPTY: 1, EQUAL: 2, NOT_EQUAL: 3, GREATER: 4, GREATER_EQUAL: 5, LESS: 6, LESS_EQUAL: 7, TOP_VALUES: 8, TOP_PERCENT: 9, BOTTOM_VALUES: 10, BOTTOM_PERCENT: 11 } as const;
export const FilterConnection = { AND: 0, OR: 1 } as const;
export interface TableFilterField { Connection: number; Field: number; Operator: number; IsNumeric: boolean; NumericValue: number; StringValue: string }

export const DataPilotTablePositionType = { NOT_IN_TABLE: 0, RESULT: 1, ROW_HEADER: 2, COLUMN_HEADER: 3, OTHER: 4 } as const;
export const DataPilotOutputRangeType = { WHOLE: 0, TABLE: 1, RESULT: 2 } as const;

export interface DataPilotTableHeaderData { Dimension: number; Hierarchy: number; Level: number; Flags: number; MemberName: string }
export interface DataPilotTableResultData { FieldFilters: DataPilotFieldFilter[]; DataFieldIndex: number; Result: DataResult }
export interface DataPilotTablePositionData { PositionType: number; PositionData: DataPilotTableHeaderData | DataPilotTableResultData | null }

/** The DataPilot property names (sc/inc/unonames.hxx). */
export const SC_UNO_DP_COLGRAND = 'ColumnGrand';
export const SC_UNO_DP_ROWGRAND = 'RowGrand';
export const SC_UNO_DP_ORIGINAL = 'Original';
export const SC_UNO_DP_ORIGINAL_POS = 'OriginalPosition';
export const SC_UNO_DP_ISDATALAYOUT = 'IsDataLayoutDimension';
export const SC_UNO_DP_ORIENTATION = 'Orientation';
export const SC_UNO_DP_POSITION = 'Position';
export const SC_UNO_DP_FUNCTION = 'Function';
export const SC_UNO_DP_FUNCTION2 = 'Function2';
export const SC_UNO_DP_USEDHIERARCHY = 'UsedHierarchy';
export const SC_UNO_DP_FILTER = 'Filter';
export const SC_UNO_DP_SUBTOTAL = 'SubTotals';
export const SC_UNO_DP_SUBTOTAL2 = 'SubTotals2';
export const SC_UNO_DP_SHOWEMPTY = 'ShowEmpty';
export const SC_UNO_DP_REPEATITEMLABELS = 'RepeatItemLabels';
export const SC_UNO_DP_ISVISIBLE = 'IsVisible';
export const SC_UNO_DP_SHOWDETAILS = 'ShowDetails';
export const SC_UNO_DP_IGNOREEMPTY = 'IgnoreEmptyRows';
export const SC_UNO_DP_REPEATEMPTY = 'RepeatIfEmpty';
export const SC_UNO_DP_DATADESC = 'DataDescription';
export const SC_UNO_DP_NUMBERFO = 'NumberFormat';
export const SC_UNO_DP_ROWFIELDCOUNT = 'RowFieldCount';
export const SC_UNO_DP_COLUMNFIELDCOUNT = 'ColumnFieldCount';
export const SC_UNO_DP_DATAFIELDCOUNT = 'DataFieldCount';
export const SC_UNO_DP_LAYOUTNAME = 'LayoutName';
export const SC_UNO_DP_FIELD_SUBTOTALNAME = 'FieldSubtotalName';
export const SC_UNO_DP_GRANDTOTAL_NAME = 'GrandTotalName';
export const SC_UNO_DP_HAS_HIDDEN_MEMBER = 'HasHiddenMember';
export const SC_UNO_DP_FLAGS = 'Flags';
export const SC_UNO_DP_REFVALUE = 'ReferenceValue';
export const SC_UNO_DP_SORTING = 'Sorting';
export const SC_UNO_DP_AUTOSHOW = 'AutoShow';
export const SC_UNO_DP_LAYOUT = 'Layout';
