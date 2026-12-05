// Sheet and document protection: ScTableProtection's passwords and options, the protected sheet's
// editing rules (ScEditableTester, ScDocFunc's insert and delete with the protection options, from
// sc/qa/unit/ucalc.cxx's testProtectedSheetEditByRow/Column), protect and unprotect with undo, the
// cursor skipping cells the options do not allow selecting, and the filters: ODS
// (subsequent_export_test3.cxx's testSheetProtectionODS) and XLSX (ProtecteSheet1234Pass,
// enhanced protection, tdfSheetProts).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange, TABLEID_DOC } from '../../src/lo/sc/inc/address.ts';
import { DelCellCmd, InsCellCmd } from '../../src/lo/sc/inc/global.ts';
import { ScMarkData } from '../../src/lo/sc/inc/markdata.ts';
import { ScRangeList } from '../../src/lo/sc/inc/rangelst.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ScPasswordHash, ScDocProtection, ScTableProtection, ScTableProtectionOption } from '../../src/lo/sc/inc/tabprotection.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScEditableTester, STR_PROTECTIONERR } from '../../src/lo/sc/source/ui/docshell/editable.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { ScFollowMode } from '../../src/lo/sc/source/ui/view/viewdata.ts';

const { PASSHASH_SHA1, PASSHASH_SHA256, PASSHASH_XL } = ScPasswordHash;
const DATA = new URL('../../upstream/core/sc/qa/unit/data/', import.meta.url);
const file = (name: string) => new Uint8Array(readFileSync(new URL(name, DATA)));
const part = async (bytes: Uint8Array, name: string) => new TextDecoder().decode((await readZip(bytes)).get(name));
const UNPROTECTED = { ATTR_PROTECTION: { bProtection: false, bHideFormula: false, bHideCell: false, bHidePrint: false } };

function shell(): ScDocShell {
  const sh = new ScDocShell();
  sh.GetDocument().RenameTab(0, 'Protected');
  return sh;
}

describe('ScTableProtection', () => {
  it('verifies a password through each hash', () => {
    const p = new ScTableProtection();
    p.setProtected(true);
    p.setPassword('secret');
    expect(p.isProtectedWithPass()).toBe(true);
    expect(p.verifyPassword('secret')).toBe(true);
    expect(p.verifyPassword('Secret')).toBe(false);
    // hashed in the formats ODF and Excel store
    for (const eHash of [PASSHASH_SHA1, PASSHASH_SHA256, PASSHASH_XL]) {
      const q = new ScTableProtection();
      q.setProtected(true);
      q.setPasswordHash(p.getPasswordHash(eHash), eHash);
      expect(q.hasPasswordHash(eHash)).toBe(true);
      expect(q.verifyPassword('secret')).toBe(true);
      expect(q.verifyPassword('other')).toBe(false);
    }
  });

  it('has the default options and copies them', () => {
    const p = new ScTableProtection();
    expect(p.isOptionEnabled(ScTableProtectionOption.SELECT_LOCKED_CELLS)).toBe(true);
    expect(p.isOptionEnabled(ScTableProtectionOption.SELECT_UNLOCKED_CELLS)).toBe(true);
    expect(p.isOptionEnabled(ScTableProtectionOption.DELETE_ROWS)).toBe(false);
    p.setOption(ScTableProtectionOption.DELETE_ROWS, true);
    expect(new ScTableProtection(p).isOptionEnabled(ScTableProtectionOption.DELETE_ROWS)).toBe(true);
  });

  it('protects the document without a password', () => {
    const p = new ScDocProtection();
    p.setProtected(true);
    expect(p.isProtectedWithPass()).toBe(false);
    expect(p.verifyPassword('')).toBe(true);
    expect(p.isOptionEnabled(ScDocProtection.STRUCTURE)).toBe(true);
  });
});

describe('editing a protected sheet (ucalc.cxx)', () => {
  it('refuses locked cells and allows unlocked ones', () => {
    const sh = shell();
    const rDoc = sh.GetDocument();
    rDoc.ApplyPatternAreaTab(1, 1, 1, 1, 0, UNPROTECTED); // B2 unlocked
    const aProtect = new ScTableProtection();
    aProtect.setProtected(true);
    rDoc.SetTabProtection(0, aProtect);

    const aLocked = ScEditableTester.CreateAndTestBlock(rDoc, 0, 0, 0, 0, 0);
    expect(aLocked.IsEditable()).toBe(false);
    expect(aLocked.GetMessageId()).toBe(STR_PROTECTIONERR);
    expect(ScEditableTester.CreateAndTestBlock(rDoc, 0, 1, 1, 1, 1).IsEditable()).toBe(true);

    const rFunc = sh.GetDocFunc();
    expect(rFunc.SetNormalString(new ScAddress(0, 0, 0), 'x', true).bSuccess).toBe(false);
    expect(rFunc.SetNormalString(new ScAddress(1, 1, 0), 'x', true).bSuccess).toBe(true);
    expect(rDoc.GetString(1, 1, 0)).toBe('x');
  });

  it('testProtectedSheetEditByRow', () => {
    const sh = shell();
    const rDoc = sh.GetDocument();
    const rDocFunc = sh.GetDocFunc();
    // Remove protected flags from rows 2-5.
    rDoc.ApplyPatternAreaTab(0, 1, rDoc.MaxCol(), 4, 0, UNPROTECTED);

    // Protect the sheet without any options.
    const aProtect = new ScTableProtection();
    aProtect.setProtected(true);
    rDoc.SetTabProtection(0, aProtect);

    // Try to delete row 3.  It should fail.
    const aRow3 = new ScRange(0, 2, 0, rDoc.MaxCol(), 2, 0);
    const aMark = new ScMarkData(rDoc.GetSheetLimits());
    aMark.SelectOneTable(0);
    expect(rDocFunc.DeleteCells(aRow3, aMark, DelCellCmd.Rows, true)).toBe(false);

    // Protect the sheet but allow row deletion.
    aProtect.setOption(ScTableProtectionOption.DELETE_ROWS, true);
    rDoc.SetTabProtection(0, aProtect);

    // Now we should be able to delete row 3.
    expect(rDocFunc.DeleteCells(aRow3, aMark, DelCellCmd.Rows, true)).toBe(true);

    // But, row deletion should still fail on a protected row.
    const aRow10 = new ScRange(0, 9, 0, rDoc.MaxCol(), 9, 0);
    expect(rDocFunc.DeleteCells(aRow10, aMark, DelCellCmd.Rows, true)).toBe(false);

    // Try inserting a new row.  It should fail.
    expect(rDocFunc.InsertCells(aRow3, aMark, InsCellCmd.INS_INSROWS_AFTER, true, true)).toBe(false);

    // Allow row insertions.
    aProtect.setOption(ScTableProtectionOption.INSERT_ROWS, true);
    rDoc.SetTabProtection(0, aProtect);

    expect(rDocFunc.InsertCells(aRow3, aMark, InsCellCmd.INS_INSROWS_AFTER, true, true)).toBe(true);

    // Row insertion is allowed even when the rows above and below have protected flags set.
    expect(rDocFunc.InsertCells(aRow10, aMark, InsCellCmd.INS_INSROWS_AFTER, true, true)).toBe(true);
  });

  it('testProtectedSheetEditByColumn', () => {
    const sh = shell();
    const rDoc = sh.GetDocument();
    const rDocFunc = sh.GetDocFunc();
    // Remove protected flags from columns B to E.
    rDoc.ApplyPatternAreaTab(1, 0, 4, rDoc.MaxRow(), 0, UNPROTECTED);

    // Protect the sheet without any options.
    const aProtect = new ScTableProtection();
    aProtect.setProtected(true);
    rDoc.SetTabProtection(0, aProtect);

    // Try to delete column C.  It should fail.
    const aCol3 = new ScRange(2, 0, 0, 2, rDoc.MaxRow(), 0);
    const aMark = new ScMarkData(rDoc.GetSheetLimits());
    aMark.SelectOneTable(0);
    expect(rDocFunc.DeleteCells(aCol3, aMark, DelCellCmd.Cols, true)).toBe(false);

    // Protect the sheet but allow column deletion.
    aProtect.setOption(ScTableProtectionOption.DELETE_COLUMNS, true);
    rDoc.SetTabProtection(0, aProtect);

    // Now we should be able to delete column C.
    expect(rDocFunc.DeleteCells(aCol3, aMark, DelCellCmd.Cols, true)).toBe(true);

    // But, column deletion should still fail on a protected column.
    const aCol10 = new ScRange(9, 0, 0, 9, rDoc.MaxRow(), 0);
    expect(rDocFunc.DeleteCells(aCol10, aMark, DelCellCmd.Cols, true)).toBe(false);

    // Try inserting a new column.  It should fail.
    expect(rDocFunc.InsertCells(aCol3, aMark, InsCellCmd.INS_INSCOLS_AFTER, true, true)).toBe(false);

    // Allow column insertions.
    aProtect.setOption(ScTableProtectionOption.INSERT_COLUMNS, true);
    rDoc.SetTabProtection(0, aProtect);

    expect(rDocFunc.InsertCells(aCol3, aMark, InsCellCmd.INS_INSCOLS_AFTER, true, true)).toBe(true);

    // Column insertion is allowed even when the columns above and below have protected flags set.
    expect(rDocFunc.InsertCells(aCol10, aMark, InsCellCmd.INS_INSCOLS_AFTER, true, true)).toBe(true);
  });

  it('lists the unprotected cells', () => {
    const sh = shell();
    const rDoc = sh.GetDocument();
    rDoc.ApplyPatternAreaTab(1, 1, 2, 3, 0, UNPROTECTED);
    const aList = new ScRangeList();
    rDoc.GetUnprotectedCells(aList, 0);
    expect(aList.Combine().Format(rDoc)).toBe(new ScRange(1, 1, 0, 2, 3, 0).Format(rDoc));
  });
});

describe('protect and unprotect (ScDocFunc)', () => {
  it('protects a sheet with a password, refuses a wrong one, and undoes', () => {
    const sh = shell();
    const rDoc = sh.GetDocument();
    const rFunc = sh.GetDocFunc();
    rFunc.Protect(0, 'pw');
    expect(rDoc.IsTabProtected(0)).toBe(true);
    expect(rFunc.Unprotect(0, 'wrong', false)).toBe(false);
    expect(sh.GetLastError()).toBe('Incorrect Password');
    expect(rDoc.IsTabProtected(0)).toBe(true);
    expect(rFunc.Unprotect(0, 'pw', false)).toBe(true);
    expect(rDoc.IsTabProtected(0)).toBe(false);
    sh.GetUndoManager().Undo();
    expect(rDoc.IsTabProtected(0)).toBe(true);
    sh.GetUndoManager().Undo();
    expect(rDoc.IsTabProtected(0)).toBe(false);
  });

  it('protects the document structure: no renaming or moving sheets', () => {
    const sh = shell();
    const rDoc = sh.GetDocument();
    const rFunc = sh.GetDocFunc();
    rFunc.Protect(TABLEID_DOC, '');
    expect(rDoc.IsDocProtected()).toBe(true);
    expect(rDoc.IsDocEditable()).toBe(false);
    expect(rFunc.RenameTable(0, 'Other', true, true)).toBe(false);
    expect(rDoc.GetName(0)).toBe('Protected');
    expect(rFunc.Unprotect(TABLEID_DOC, '', false)).toBe(true);
    expect(rDoc.IsDocEditable()).toBe(true);
  });
});

describe('the cursor on a protected sheet (tabview2.cxx, tabview3.cxx)', () => {
  it('skips locked cells when they may not be selected', () => {
    const sh = shell();
    const rDoc = sh.GetDocument();
    // B1 and D1 unlocked
    rDoc.ApplyPatternAreaTab(1, 0, 1, 0, 0, UNPROTECTED);
    rDoc.ApplyPatternAreaTab(3, 0, 3, 0, 0, UNPROTECTED);
    const v = new ScTabViewShell(sh, () => new ScInputOptions());
    v.MoveCursorAbs(1, 0, ScFollowMode.SC_FOLLOW_NONE, false, false);
    const aProtect = new ScTableProtection();
    aProtect.setProtected(true);
    aProtect.setOption(ScTableProtectionOption.SELECT_LOCKED_CELLS, false);
    rDoc.SetTabProtection(0, aProtect);

    v.MoveCursorRel(1, 0, ScFollowMode.SC_FOLLOW_LINE, false);
    expect(v.GetViewData().GetCurX()).toBe(3);
    expect(v.CanSetCursorAtCell(2, 0)).toBe(false);
    expect(v.CanSetCursorAtCell(3, 0)).toBe(true);

    // neither locked nor unlocked cells: the cursor stays
    aProtect.setOption(ScTableProtectionOption.SELECT_UNLOCKED_CELLS, false);
    rDoc.SetTabProtection(0, aProtect);
    v.MoveCursorRel(-1, 0, ScFollowMode.SC_FOLLOW_LINE, false);
    expect(v.GetViewData().GetCurX()).toBe(3);
  });
});

describe('protection in the filters', () => {
  it('testSheetProtectionODS: imports and round-trips the options', async () => {
    const check = (sh: ScDocShell) => {
      const rDoc = sh.GetDocument();
      expect(rDoc.IsTabProtected(0)).toBe(true);
      const pTabProtection = rDoc.GetTabProtection(0)!;
      expect(pTabProtection.isOptionEnabled(ScTableProtectionOption.SELECT_UNLOCKED_CELLS)).toBe(true);
      expect(pTabProtection.isOptionEnabled(ScTableProtectionOption.SELECT_LOCKED_CELLS)).toBe(false);
    };
    const r = await ImportODS(file('ods/sheet-protection.ods'));
    check(r.doc);
    check((await ImportODS(await ExportODS(r.doc))).doc);
  });

  it('round-trips a password and the document protection through ODS', async () => {
    const sh = shell();
    sh.GetDocFunc().Protect(0, 'pw');
    sh.GetDocFunc().Protect(TABLEID_DOC, 'doc');
    const r = await ImportODS(await ExportODS(sh));
    const rDoc = r.doc.GetDocument();
    expect(rDoc.GetTabProtection(0)!.verifyPassword('pw')).toBe(true);
    expect(rDoc.GetTabProtection(0)!.verifyPassword('px')).toBe(false);
    expect(rDoc.IsDocProtected()).toBe(true);
    expect(rDoc.GetDocProtection()!.verifyPassword('doc')).toBe(true);
    expect(r.lost ?? []).not.toContain('Document protection');
  });

  it('testSheetProtectionXLSX: keeps the Excel hash of ProtecteSheet1234Pass', async () => {
    const r = await ImportXLSX(await ExportXLSX((await ImportXLSX(file('xlsx/ProtecteSheet1234Pass.xlsx'))).doc));
    const pTabProtect = r.doc.GetDocument().GetTabProtection(0)!;
    expect(pTabProtect).toBeTruthy();
    const aHash = pTabProtect.getPasswordHash(PASSHASH_XL);
    expect([aHash[0], aHash[1]]).toEqual([204, 61]);
    expect(pTabProtect.verifyPassword('1234')).toBe(true);
    expect(pTabProtect.isOptionEnabled(ScTableProtectionOption.OBJECTS)).toBe(false);
    expect(pTabProtect.isOptionEnabled(ScTableProtectionOption.SCENARIOS)).toBe(false);
  });

  it('testEnhancedProtectionXLSX', async () => {
    const r = await ImportXLSX(file('xlsx/enhanced-protection.xlsx'));
    const pProt = r.doc.GetDocument().GetTabProtection(0)!;
    expect(pProt.isBlockEditable(new ScRange(0, 0, 0, 0, 0, 0))).toBe(false); // locked
    expect(pProt.isBlockEditable(new ScRange(0, 1, 0, 0, 1, 0))).toBe(true); // editable without password
    expect(pProt.isBlockEditable(new ScRange(0, 2, 0, 0, 2, 0))).toBe(true); // editable without password
    expect(pProt.isBlockEditable(new ScRange(0, 3, 0, 0, 3, 0))).toBe(false); // editable with password "foo"
    expect(pProt.isBlockEditable(new ScRange(0, 4, 0, 0, 4, 0))).toBe(false); // editable with descriptor
    expect(pProt.isBlockEditable(new ScRange(0, 5, 0, 0, 5, 0))).toBe(false); // editable with descriptor and password "foo"
    expect(pProt.isBlockEditable(new ScRange(0, 1, 0, 0, 2, 0))).toBe(true); // union of two different editables
    expect(pProt.isBlockEditable(new ScRange(0, 0, 0, 0, 1, 0))).toBe(false); // union of locked and editable
    expect(pProt.isBlockEditable(new ScRange(0, 2, 0, 0, 3, 0))).toBe(false); // union of editable and password editable
  });

  it('testEnhancedProtectionRangeShorthand', async () => {
    const r = await ImportXLSX(file('xlsx/enhancedProtectionRangeShorthand.xlsx'));
    const sheet = await part(await ExportXLSX(r.doc), 'xl/worksheets/sheet1.xml');
    // the shorthand version was not recognized as a valid range on import
    expect(sheet).toMatch(/<protectedRanges><protectedRange[^>]*sqref="C:C"/);
  });

  it('testTdfSheetProts: the AutoFilter option through XLSX and ODS', { timeout: 60000 }, async () => {
    const verify = (sh: ScDocShell) => {
      const rDoc = sh.GetDocument();
      expect(rDoc.GetTabProtection(0)!.isOptionEnabled(ScTableProtectionOption.AUTOFILTER)).toBe(true);
      expect(rDoc.GetTabProtection(0)!.isOptionEnabled(ScTableProtectionOption.PIVOT_TABLES)).toBe(false);
      expect(rDoc.GetTabProtection(1)!.isOptionEnabled(ScTableProtectionOption.AUTOFILTER)).toBe(false);
      expect(rDoc.GetTabProtection(1)!.isOptionEnabled(ScTableProtectionOption.PIVOT_TABLES)).toBe(true);
      expect(rDoc.GetTabProtection(2)!.isOptionEnabled(ScTableProtectionOption.AUTOFILTER)).toBe(false);
      expect(rDoc.GetTabProtection(3)!.isOptionEnabled(ScTableProtectionOption.AUTOFILTER)).toBe(true);
    };
    const r = await ImportXLSX(file('xlsx/tdfSheetProts.xlsx'));
    verify(r.doc);
    const r2 = await ImportXLSX(await ExportXLSX(r.doc));
    verify(r2.doc);
    verify((await ImportODS(await ExportODS(r2.doc))).doc);
  });
});
