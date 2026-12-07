// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/view/cellsh2.cxx partial
// ScCellShell::ExecuteDB's SID_TEXT_TO_COLUMNS (Data > Text to Columns) with
// lcl_GetTextToColumnsRange, and GetDBState's check for it. The dialog runs asynchronously: the
// caller shows it (pDlg->Execute()) and answers whether it was closed with OK. The other database
// commands are the web shell's (src/calc/datacommands.ts).
import { ScRange } from '../../../inc/address.ts';
import type { ScViewData } from './viewdata.ts';
import { NewlineConversion, ScExportTextOptions, ScImportExport, SotClipboardFormatId } from '../docshell/impex.ts';
import { ScAsciiOptions, ScImportAsciiCall } from '../dbgui/asciiopt.ts';
import { ScImportAsciiDlg, STR_UNDO_TEXTTOCOLUMNS } from '../dbgui/scuiasciiopt.ts';

/** lcl_GetTextToColumnsRange: the range of one column (the selection, or the cursor's cell); null if none. */
export function lcl_GetTextToColumnsRange(rData: ScViewData, bDoEmptyCheckOnly: boolean): ScRange | null {
  let bRet = false;
  const rMark = rData.GetMarkData();
  let rRange = new ScRange();

  if (rMark.IsMarked()) {
    if (!rMark.IsMultiMarked()) {
      rRange = rMark.GetMarkArea().clone();
      if (rRange.aStart.Col() === rRange.aEnd.Col()) {
        bRet = true;
      }
    }
  } else {
    const nCol = rData.GetCurX();
    const nRow = rData.GetCurY();
    const nTab = rData.CurrentTabForData();
    rRange = new ScRange(nCol, nRow, nTab, nCol, nRow, nTab);
    bRet = true;
  }

  const rDoc = rData.GetDocument();

  if (bDoEmptyCheckOnly) {
    if (bRet && rDoc.IsBlockEmpty(rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row(), rRange.aStart.Tab())) {
      bRet = false;
    }
  } else if (bRet) {
    rRange.PutInOrder();
    const r = rDoc.ShrinkToUsedDataArea(rRange.aStart.Tab(), rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row(), false, false, true);
    if (r.bShrunk) {
      rRange.aStart.SetRow(r.nStartRow);
      rRange.aEnd.SetRow(r.nEndRow);
    }
  }

  return bRet ? rRange : null;
}

/** GetDBState's SID_TEXT_TO_COLUMNS: disabled without a single column with data. */
export function IsTextToColumnsEnabled(rData: ScViewData): boolean {
  return lcl_GetTextToColumnsRange(rData, true) !== null;
}

/**
 * ExecuteDB's SID_TEXT_TO_COLUMNS. Execute shows the dialog and resolves with whether it was
 * closed with OK (RET_OK); aUndo is the undo action's comment (STR_UNDO_TEXTTOCOLUMNS, translated).
 */
export async function ExecuteTextToColumns(rData: ScViewData, Execute: (pDlg: ScImportAsciiDlg) => Promise<boolean>, aUndo: string = STR_UNDO_TEXTTOCOLUMNS): Promise<boolean> {
  const aRange = lcl_GetTextToColumnsRange(rData, false);
  if (!aRange) return false;

  const rDoc = rData.GetDocument();

  const aExport = new ScImportExport(rDoc, aRange);
  aExport.SetExportTextOptions(new ScExportTextOptions(NewlineConversion.None, '', false));

  // #i87703# text to columns fails with tab separator
  aExport.SetDelimiter('');

  const aStream = aExport.ExportString(SotClipboardFormatId.STRING) ?? '';

  const pDlg = new ScImportAsciiDlg('', aStream, ScImportAsciiCall.SC_TEXTTOCOLUMNS);

  if (!(await Execute(pDlg))) return false;

  const pDocSh = rData.GetDocShell();

  pDocSh.GetUndoManager().EnterListAction(aUndo, aUndo, 0);

  const aImport = new ScImportExport(rDoc, aRange.aStart, pDocSh);
  const aOptions = new ScAsciiOptions();
  pDlg.GetOptions(aOptions);
  pDlg.SaveParameters();
  aImport.SetExtOptions(aOptions);
  aImport.SetApi(false);
  aImport.SetImportBroadcast(true);
  aImport.SetOverwriting(true);
  aImport.ImportString(aStream, SotClipboardFormatId.STRING);

  pDocSh.GetUndoManager().LeaveListAction();
  return true;
}
