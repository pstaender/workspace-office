// Helpers of the pivot table tests (ucalc_pivottable.cxx's insertDPSourceData, createDPFromRange, ...).
import { expect } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScGeneralFunction } from '../../src/lo/sc/inc/generalfunction.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { ScSetStringParam, TextFormatPolicy } from '../../src/lo/sc/inc/stringutil.ts';
import { ScDPObject } from '../../src/lo/sc/source/core/data/dpobject.ts';
import { ScDPSaveData } from '../../src/lo/sc/source/core/data/dpsave.ts';
import { ScSheetSourceDesc } from '../../src/lo/sc/source/core/data/dpshttab.ts';
import { DataPilotFieldOrientation } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';

export interface DPFieldDef { aName: string; eOrient: DataPilotFieldOrientation; eFunc?: ScGeneralFunction; bRepeatItemLabels?: boolean }

export function insertDPSourceData(pDoc: ScDocument, aFields: DPFieldDef[], aData: string[][]): ScRange {
  aFields.forEach((f, i) => pDoc.SetString(i, 0, 0, f.aName));
  aData.forEach((row, i) => row.forEach((v, j) => pDoc.SetString(j, i + 1, 0, v)));
  return new ScRange(0, 0, 0, aFields.length - 1, aData.length, 0);
}

/** insertRangeData: the rows of strings at rPos; returns their range. */
export function insertRangeData(pDoc: ScDocument, rPos: ScAddress, rData: string[][]): ScRange {
  rData.forEach((row, i) => row.forEach((v, j) => { if (v) pDoc.SetString(rPos.Col() + j, rPos.Row() + i, rPos.Tab(), v); }));
  return new ScRange(rPos.Col(), rPos.Row(), rPos.Tab(), rPos.Col() + Math.max(...rData.map((r) => r.length)) - 1, rPos.Row() + rData.length - 1, rPos.Tab());
}

export function createDPFromSourceDesc(pDoc: ScDocument, rDesc: ScSheetSourceDesc, aFields: DPFieldDef[], bFilterButton: boolean): ScDPObject {
  const pDPObj = new ScDPObject(pDoc);
  pDPObj.SetSheetDesc(rDesc);
  pDPObj.SetOutRange(new ScRange(new ScAddress(0, 0, 1)));

  const aSaveData = new ScDPSaveData();
  aSaveData.SetIgnoreEmptyRows(false);
  aSaveData.SetRepeatIfEmpty(false);
  aSaveData.SetColumnGrand(true);
  aSaveData.SetRowGrand(true);
  aSaveData.SetFilterButton(bFilterButton);
  aSaveData.SetDrillDown(true);

  for (const rField of aFields) {
    const pDim = aSaveData.GetNewDimensionByName(rField.aName)!;
    pDim.SetOrientation(rField.eOrient);
    pDim.SetUsedHierarchy(0);
    if (rField.eOrient === DataPilotFieldOrientation.DATA) {
      pDim.SetFunction(rField.eFunc ?? ScGeneralFunction.SUM);
      pDim.SetReferenceValue(null);
    } else {
      pDim.SetSortInfo({ Field: '', IsAscending: true, Mode: 2 });
      pDim.SetLayoutInfo({ LayoutMode: 0, AddEmptyLines: false });
      pDim.SetAutoShowInfo({ IsEnabled: false, ShowItemsMode: 0, ItemCount: 0, DataField: '' });
      pDim.SetRepeatItemLabels(!!rField.bRepeatItemLabels);
    }
  }

  // Don't forget the data layout dimension.
  const pDim = aSaveData.GetDataLayoutDimension();
  pDim.SetOrientation(DataPilotFieldOrientation.ROW);
  pDim.SetShowEmpty(true);

  pDPObj.SetSaveData(aSaveData);
  pDPObj.InvalidateData();
  return pDPObj;
}

export function createDPFromRange(pDoc: ScDocument, rRange: ScRange, aFields: DPFieldDef[], bFilterButton = false): ScDPObject {
  const aSheetDesc = new ScSheetSourceDesc(pDoc);
  aSheetDesc.SetSourceRange(rRange);
  return createDPFromSourceDesc(pDoc, aSheetDesc, aFields, bFilterButton);
}

export function refresh(pDPObj: ScDPObject): ScRange {
  const { range, rOverflow } = pDPObj.GetNewOutputRange();
  expect(rOverflow).toBe(false);
  pDPObj.Output(range.aStart);
  return pDPObj.GetOutRange();
}

/** checkOutput: the output as strings, null for empty cells. */
export function output(pDoc: ScDocument, r: ScRange): (string | null)[][] {
  const out: (string | null)[][] = [];
  for (let row = r.aStart.Row(); row <= r.aEnd.Row(); row++) {
    const line: (string | null)[] = [];
    for (let col = r.aStart.Col(); col <= r.aEnd.Col(); col++) line.push(pDoc.GetString(col, row, r.aStart.Tab()) || null);
    out.push(line);
  }
  return out;
}
