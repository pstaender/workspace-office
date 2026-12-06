// GETPIVOTDATA (ScInterpreter::ScGetPivotData, ScDPObject::GetPivotData and ParseFilters), from
// ucalc_pivottable.cxx's testFuncGETPIVOTDATA and testFuncGETPIVOTDATALeafAccess.
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRefFlags } from '../../src/lo/sc/inc/address.ts';
import { ScGeneralFunction } from '../../src/lo/sc/inc/generalfunction.ts';
import { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { FormulaError } from '../../src/lo/include/formula/errorcodes.ts';
import { DataPilotFieldOrientation } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';
import { type DPFieldDef, createDPFromRange, insertRangeData, output, refresh } from './calcpivot.ts';

const { ROW, DATA } = DataPilotFieldOrientation;

function newDoc() {
  const m_pDoc = new ScDocument();
  m_pDoc.InsertTab(0, 'Data');
  m_pDoc.InsertTab(1, 'Table');
  return m_pDoc;
}

describe('GETPIVOTDATA', () => {
  it('testFuncGETPIVOTDATA', () => {
    const m_pDoc = newDoc();
    const aDataRange = insertRangeData(m_pDoc, new ScAddress(1, 1, 0), [['Name', 'Value'], ['A', '1'], ['A', '2'], ['A', '3'], ['B', '4'], ['B', '5'], ['B', '6']]);
    let aFields: DPFieldDef[] = [{ aName: 'Name', eOrient: ROW, eFunc: ScGeneralFunction.NONE }, { aName: 'Value', eOrient: DATA, eFunc: ScGeneralFunction.SUM }];
    let pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields, false);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    pDPObj.SetName(pDPs.CreateNewName());
    let aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([['Name', 'Sum - Value'], ['A', '6'], ['B', '15'], ['Total Result', '21']]);

    let aPos = aOutRange.aEnd.clone();
    aPos.IncRow(2); // Move 2 rows down from the table output.
    let aPivotPosStr = aOutRange.aStart.Format(ScRefFlags.ADDR_ABS);
    m_pDoc.SetAutoCalc(true);
    const value = (aFormula: string) => { m_pDoc.SetString(aPos.Col(), aPos.Row(), aPos.Tab(), aFormula); return m_pDoc.GetValue(aPos); };

    // First, get the grand total.
    expect(value(`=GETPIVOTDATA("Value";${aPivotPosStr})`)).toBe(21);
    // Get the subtotal for 'A'.
    expect(value(`=GETPIVOTDATA("Value";${aPivotPosStr};"Name";"A")`)).toBe(6);
    // Get the subtotal for 'B'.
    expect(value(`=GETPIVOTDATA("Value";${aPivotPosStr};"Name";"B")`)).toBe(15);
    m_pDoc.SetString(aPos.Col(), aPos.Row(), aPos.Tab(), ''); // Delete the formula.

    pDPs.FreeTable(pDPObj);

    aFields = [
      { aName: 'Name', eOrient: ROW, eFunc: ScGeneralFunction.NONE }, { aName: 'Value', eOrient: DATA, eFunc: ScGeneralFunction.SUM },
      { aName: 'Value', eOrient: DATA, eFunc: ScGeneralFunction.COUNT },
    ];
    pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields, false);
    pDPs.InsertNewTable(pDPObj);
    aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([
      ['Name', 'Data', null], ['A', 'Sum - Value', '6'], [null, 'Count - Value', '3'], ['B', 'Sum - Value', '15'], [null, 'Count - Value', '3'],
      ['Total Sum - Value', null, '21'], ['Total Count - Value', null, '6'],
    ]);

    aPos = aOutRange.aEnd.clone();
    aPos.IncRow(2); // move 2 rows down from the output.
    aPivotPosStr = aOutRange.aStart.Format(ScRefFlags.ADDR_ABS);

    // First, get the grand totals.
    expect(value(`=GETPIVOTDATA("Sum - Value";${aPivotPosStr})`)).toBe(21);
    expect(value(`=GETPIVOTDATA("Count - Value";${aPivotPosStr})`)).toBe(6);
    // Get the subtotals for 'A'.
    expect(value(`=GETPIVOTDATA("Sum - Value";${aPivotPosStr};"Name";"A")`)).toBe(6);
    expect(value(`=GETPIVOTDATA("Count - Value";${aPivotPosStr};"Name";"A")`)).toBe(3);
    // Get the subtotals for 'B'.
    expect(value(`=GETPIVOTDATA("Sum - Value";${aPivotPosStr};"Name";"B")`)).toBe(15);
    expect(value(`=GETPIVOTDATA("Count - Value";${aPivotPosStr};"Name";"B")`)).toBe(3);

    // not a pivot table, an unknown field: #REF!
    m_pDoc.SetString(aPos.Col(), aPos.Row(), aPos.Tab(), `=GETPIVOTDATA("Sum - Value";$Data.$Z$99)`);
    expect(m_pDoc.GetErrCode(aPos)).toBe(FormulaError.NoRef);
    m_pDoc.SetString(aPos.Col(), aPos.Row(), aPos.Tab(), `=GETPIVOTDATA("Nothing";${aPivotPosStr})`);
    expect(m_pDoc.GetErrCode(aPos)).toBe(FormulaError.NoRef);

    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetCount()).toBe(0);
    expect(pDPs.GetSheetCaches().size()).toBe(0);
  });

  it('testFuncGETPIVOTDATALeafAccess', () => {
    const m_pDoc = newDoc();
    const aDataRange = insertRangeData(m_pDoc, new ScAddress(1, 1, 0), [['Type', 'Member', 'Value'], ['A', 'Anna', '1'], ['B', 'Brittany', '2'], ['A', 'Cecilia', '3'], ['B', 'Donna', '4']]);
    const aFields: DPFieldDef[] = [
      { aName: 'Type', eOrient: ROW, eFunc: ScGeneralFunction.NONE }, { aName: 'Member', eOrient: ROW, eFunc: ScGeneralFunction.NONE },
      { aName: 'Value', eOrient: DATA, eFunc: ScGeneralFunction.SUM },
    ];
    // Create pivot table at A1 on 2nd sheet.
    const pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields, false);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    pDPObj.SetName(pDPs.CreateNewName());
    const aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([
      ['Type', 'Member', 'Sum - Value'], ['A', 'Anna', '1'], [null, 'Cecilia', '3'], ['B', 'Brittany', '2'], [null, 'Donna', '4'], ['Total Result', null, '10'],
    ]);

    // Insert formulas with GETPIVOTDATA in column E, and check their results.
    const aChecks: [string, number][] = [
      ['=GETPIVOTDATA($A$1;"Member[Anna]")', 1], ['=GETPIVOTDATA($A$1;"Member[Brittany]")', 2],
      ['=GETPIVOTDATA($A$1;"Member[Cecilia]")', 3], ['=GETPIVOTDATA($A$1;"Member[Donna]")', 4],
      // more of the old syntax: the data field, quoted items, several filters
      ["=GETPIVOTDATA($A$1;\"'Value' Type[A] Member[Cecilia]\")", 3], ["=GETPIVOTDATA($A$1;\"Value 'B' Donna\")", 4],
      ['=GETPIVOTDATA($A$1;"Type[ B ] [\'Brittany\']")', 2],
    ];
    aChecks.forEach(([f], i) => m_pDoc.SetString(4, i, 1, f));
    m_pDoc.CalcAll();
    aChecks.forEach(([, fResult], i) => {
      expect(m_pDoc.GetErrCode(new ScAddress(4, i, 1)), aChecks[i]![0]).toBe(FormulaError.NONE);
      expect(m_pDoc.GetValue(new ScAddress(4, i, 1))).toBe(fResult);
    });
    // an unknown item; a subtotal the table does not show (ScDPResultTree has no value for it)
    m_pDoc.SetString(4, 8, 1, '=GETPIVOTDATA($A$1;"Type[A]")');
    m_pDoc.SetString(4, 9, 1, '=GETPIVOTDATA($A$1;"Member[Zoe]")');
    m_pDoc.CalcAll();
    expect(m_pDoc.GetErrCode(new ScAddress(4, 9, 1))).toBe(FormulaError.NoRef);
    expect(m_pDoc.GetErrCode(new ScAddress(4, 8, 1))).toBe(FormulaError.NoRef);

    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetCount()).toBe(0);
  });
});
