// Named ranges: ScDocFunc::ModifyAllRangeNames with ScUndoAllRangeNames (renaming keeps formulas,
// deleting makes #NAME?), the Manage and Define Names dialogs' logic, Create Names from labels,
// Insert Names (the list), and the round trips through ODS and XLSX.
import { describe, expect, test } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { IsNameValidType, ScRangeData, ScRangeDataType } from '../../src/lo/sc/source/core/tool/rangenam.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { CreateNameFlags } from '../../src/lo/sc/source/ui/inc/scui_def.ts';
import { ScNameDlg, STR_ERR_NAME_EXISTS, STR_ERR_NAME_INVALID } from '../../src/lo/sc/source/ui/namedlg/namedlg.ts';
import { ScNameDefDlg } from '../../src/lo/sc/source/ui/namedlg/namedefdlg.ts';
import { ScNamePasteDlg } from '../../src/lo/sc/source/ui/namedlg/namepast.ts';
import { STR_GLOBAL_SCOPE } from '../../src/lo/sc/source/ui/namedlg/namemgrtable.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { putAll } from './calchelper.ts';

function shell() {
  const sh = new ScDocShell();
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  return { sh, v, doc: sh.GetDocument() };
}


describe('the model', () => {
  test('name validation and MakeValidName', () => {
    const { doc } = shell();
    expect(ScRangeData.IsNameValid('Total', doc)).toBe(IsNameValidType.NAME_VALID);
    expect(ScRangeData.IsNameValid('A1', doc)).toBe(IsNameValidType.NAME_INVALID_CELL_REF);
    expect(ScRangeData.IsNameValid('a.b', doc)).toBe(IsNameValidType.NAME_INVALID_BAD_STRING);
    expect(ScRangeData.IsNameValid('1x', doc)).toBe(IsNameValidType.NAME_INVALID_BAD_STRING);
    expect(ScRangeData.MakeValidName(doc, 'Sales 2024')).toBe('Sales_2024');
    expect(ScRangeData.MakeValidName(doc, '2024')).toBe('_2024');
    expect(ScRangeData.MakeValidName(doc, 'B2')).toBe('_B2');
  });

  test('Manage Names: renaming keeps the formulas, deleting makes #NAME?, undo and redo', () => {
    const { sh, v, doc } = shell();
    putAll(doc, { A1: 1, A2: 2, B1: '=SUM(data)' });
    expect(v.InsertName('data', '$Sheet1.$A$1:$A$2', '')).toBe(true);
    doc.CalcAll();
    expect(doc.GetString(1, 0, 0)).toBe('3');

    const vd = v.GetViewData();
    const dlg = new ScNameDlg(vd, new ScAddress(0, 0, 0));
    expect(dlg.m_xRangeManagerTable.GetLines().map((l) => [l.aName, l.aExpression, l.aScope])).toEqual([['data', '$Sheet1.$A$1:$A$2', STR_GLOBAL_SCOPE]]);
    dlg.maName = 'values';
    dlg.NameModified();
    expect(dlg.mbOkEnabled).toBe(true);
    dlg.Close();
    expect(doc.GetFormula(1, 0, 0)).toBe('=SUM(values)');
    doc.CalcAll();
    expect(doc.GetString(1, 0, 0)).toBe('3');

    sh.GetUndoManager().Undo();
    expect(doc.GetFormula(1, 0, 0)).toBe('=SUM(data)');
    sh.GetUndoManager().Redo();
    expect(doc.GetFormula(1, 0, 0)).toBe('=SUM(values)');

    const dlg2 = new ScNameDlg(vd, new ScAddress(0, 0, 0));
    dlg2.RemovePushed();
    dlg2.Close();
    doc.CalcAll();
    expect(doc.GetString(1, 0, 0)).toBe('#NAME?');
    sh.GetUndoManager().Undo();
    doc.CalcAll();
    expect(doc.GetString(1, 0, 0)).toBe('3');
  });

  test('Manage Names: invalid and duplicate names, scope change, options', () => {
    const { v, doc } = shell();
    doc.InsertTab(1, 'Second');
    v.InsertName('one', '$Sheet1.$A$1', '');
    v.InsertName('two', '$Sheet1.$A$2', '');
    const dlg = new ScNameDlg(v.GetViewData(), new ScAddress(0, 0, 0));
    dlg.maName = 'two';
    dlg.NameModified();
    expect(dlg.mbOkEnabled).toBe(false);
    expect(dlg.maInfo).toBe(STR_ERR_NAME_EXISTS);
    dlg.maName = 'a b';
    dlg.NameModified();
    expect(dlg.maInfo).toBe(STR_ERR_NAME_INVALID);
    dlg.maName = 'one';
    dlg.maScope = 'Second';
    dlg.maOptions = { ...dlg.maOptions, bPrintArea: true };
    dlg.NameModified();
    expect(dlg.mbOkEnabled).toBe(true);
    dlg.Close();
    expect(doc.GetRangeName()!.findByUpperName('ONE')).toBeNull();
    const p = doc.GetRangeName(1)!.findByUpperName('ONE')!;
    expect(p.HasType(ScRangeDataType.PrintArea)).toBe(true);
  });

  test('Define Name: from the menu with undo, and into the Manage dialog\'s copy', () => {
    const { sh, v, doc } = shell();
    v.MarkRange(new ScRange(0, 0, 0, 1, 2, 0));
    const vd = v.GetViewData();
    const def = new ScNameDefDlg(vd, new ScAddress(0, 0, 0), doc.GetRangeNameMap(), true);
    expect(def.maRange).toBe('$Sheet1.$A$1:$B$3');
    def.maName = 'A1';
    expect(def.IsNameValid()).toBe(false);
    def.maName = 'block';
    expect(def.IsNameValid()).toBe(true);
    expect(def.AddPushed()).toBe(true);
    expect(doc.GetRangeName()!.findByUpperName('BLOCK')!.GetSymbol()).toBe('$Sheet1.$A$1:$B$3');
    sh.GetUndoManager().Undo();
    expect(doc.GetRangeName()!.findByUpperName('BLOCK')).toBeNull();
    sh.GetUndoManager().Redo();
    expect(doc.GetRangeName()!.findByUpperName('BLOCK')).not.toBeNull();

    const dlg = new ScNameDlg(vd, new ScAddress(0, 0, 0));
    const def2 = new ScNameDefDlg(vd, new ScAddress(0, 0, 0), dlg.GetRangeMap(), false);
    def2.maName = 'other';
    def2.maScope = 'Sheet1';
    expect(def2.AddPushed()).toBe(true);
    const { rName, rScope } = def2.GetNewData();
    dlg.SetEntry(rName, rScope);
    expect(dlg.m_xRangeManagerTable.GetLines().map((l) => l.aName)).toEqual(['block', 'other']);
    expect(doc.GetRangeName(0)!.findByUpperName('OTHER')).toBeNull(); // not before OK
    dlg.Close();
    expect(doc.GetRangeName(0)!.findByUpperName('OTHER')).not.toBeNull();
  });

  test('Create Names from the labels of the top row and the left column', async () => {
    const { sh, v, doc } = shell();
    putAll(doc, { B1: 'Jan', C1: 'Feb', A2: 'North', A3: 'South', B2: 1, C2: 2, B3: 3, C3: 4 });
    v.MarkRange(new ScRange(0, 0, 0, 2, 2, 0));
    const nFlags = v.GetCreateNameFlags();
    expect(nFlags).toBe(CreateNameFlags.Top | CreateNameFlags.Left);
    await v.CreateNames(nFlags);
    const pNames = doc.GetRangeName()!;
    expect(pNames.findByUpperName('JAN')!.GetSymbol()).toBe('$Sheet1.$B$2:$B$3');
    expect(pNames.findByUpperName('SOUTH')!.GetSymbol()).toBe('$Sheet1.$B$3:$C$3');
    sh.GetUndoManager().Undo();
    expect(doc.GetRangeName()!.findByUpperName('JAN')).toBeNull();

    // an existing name with another range is replaced only when the question says yes
    sh.GetUndoManager().Redo();
    doc.SetString(1, 0, 0, 'Jan');
    v.InsertName('Feb', '$Sheet1.$Z$1', '');
    const asked: string[] = [];
    await v.CreateNames(CreateNameFlags.Top, async (m) => { asked.push(m); return false; });
    expect(asked).toEqual(['Replace existing definition of Feb?']);
    expect(doc.GetRangeName()!.findByUpperName('FEB')!.GetSymbol()).toBe('$Sheet1.$Z$1');
  });

  test('Insert Names: Paste All lists the names and their expressions, with undo; Paste Names', () => {
    const { sh, v, doc } = shell();
    v.InsertName('zeta', '$Sheet1.$A$1', '');
    v.InsertName('alpha', '1+2', '');
    doc.GetRangeName(0)!.insert(new ScRangeData(doc, 'local', '$Sheet1.$B$1', new ScAddress(0, 0, 0)));
    v.SetCursor(3, 4);
    v.InsertNameList();
    // the expressions are text (setTextInput), as upstream's testInsertNameList expects
    expect([4, 5, 6].map((r) => [doc.GetString(3, r, 0), doc.GetString(4, r, 0)])).toEqual([['alpha', '=1+2'], ['local', '=$Sheet1.$B$1'], ['zeta', '=$Sheet1.$A$1']]);
    sh.GetUndoManager().Undo();
    expect(doc.GetString(3, 4, 0)).toBe('');

    const dlg = new ScNamePasteDlg(sh, v.GetViewData());
    expect(dlg.HasNames()).toBe(true);
    const lines = dlg.m_xTable.GetLines();
    dlg.m_xTable.Select(lines.findIndex((l) => l.aName === 'local'));
    dlg.m_xTable.Select(lines.findIndex((l) => l.aName === 'alpha'), true);
    dlg.PasteSelected();
    expect(dlg.GetSelectedNames().sort()).toEqual(['Sheet1.local', 'alpha']);
    // a sheet-local name with its sheet compiles
    putAll(doc, { B1: 5, H1: '=Sheet1.local*2' });
    doc.CalcAll();
    expect(doc.GetString(7, 0, 0)).toBe('10');
  });
});

describe('files', () => {
  const build = () => {
    const s = shell();
    putAll(s.doc, { A1: 1, A2: 2, B1: '=SUM(data)+tax' });
    s.v.InsertName('data', '$Sheet1.$A$1:$A$2', '');
    s.v.InsertName('tax', '0.5', '');
    s.doc.GetRangeName(0)!.insert(new ScRangeData(s.doc, 'local', '$Sheet1.$A$2', new ScAddress(0, 0, 0)));
    return s;
  };
  const check = (d: ReturnType<typeof shell>['doc']) => {
    expect(d.GetRangeName()!.findByUpperName('DATA')!.GetSymbol()).toBe('$Sheet1.$A$1:$A$2');
    expect(d.GetRangeName()!.findByUpperName('TAX')!.GetSymbol()).toBe('0.5');
    expect(d.GetRangeName(0)!.findByUpperName('LOCAL')!.GetSymbol()).toBe('$Sheet1.$A$2');
    d.CalcAll();
    expect(d.GetString(1, 0, 0)).toBe('3.5');
  };
  test('ODS round trip of global and sheet-local names', async () => {
    const { sh } = build();
    check((await ImportODS(await ExportODS(sh))).doc.GetDocument());
  });
  test('XLSX round trip of global and sheet-local names', async () => {
    const { sh } = build();
    check((await ImportXLSX(await ExportXLSX(sh))).doc.GetDocument());
  });
});
