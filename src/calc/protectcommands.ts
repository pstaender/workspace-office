// Tools > Protect Sheet (FID_PROTECT_TABLE, ScTabViewShell::ExecProtectTable in tabvwsh3.cxx),
// Tools > Protect Spreadsheet Structure (FID_PROTECT_DOC, ScTabViewShell::Execute), Edit > Select >
// Select Unprotected Cells (SID_SELECT_UNPROTECTED_CELLS, cellsh1.cxx) and the Cell Protection
// toggle (SID_SCATTR_CELLPROTECTION, ScFormatShell in formatsh.cxx), with their states
// (tabvwsha.cxx, formatsh.cxx).
import type { CommandTable } from '@shell/commands.ts';
import { t } from '@shell/i18n.ts';
import { TABLEID_DOC } from '@lo/sc/inc/address.ts';
import { ScRangeList } from '@lo/sc/inc/rangelst.ts';
import type { Controller } from './controller.ts';

const curTab = (c: Controller) => c.view.GetViewData().CurrentTabForData();

/** ExecProtectTable: unprotects a protected sheet (asking for its password), or opens Protect Sheet. */
async function ProtectTable(c: Controller): Promise<void> {
  const rDoc = c.sh.GetDocument();
  const nTab = curTab(c);
  if (c.edit) c.commitEdit('none');
  if (rDoc.IsTabProtected(nTab)) {
    // Unprotect a protected sheet.
    const pProtect = rDoc.GetTabProtection(nTab);
    if (pProtect && pProtect.isProtectedWithPass()) {
      const aPassword = await c.queryProtectPassword(t('calc.protect.unprotectSheet'), t('calc.protect.passwordOptional'), false);
      if (aPassword !== null) c.view.Unprotect(nTab, aPassword);
    } else
      // this sheet is not password-protected.
      c.view.Unprotect(nTab, '');
    c.notify();
  } else {
    // Protect a current sheet.
    c.setDialog('protectsheet');
  }
}

/** FID_PROTECT_DOC: unprotects the document's structure (asking for its password) or protects it. */
async function ProtectDoc(c: Controller): Promise<void> {
  const rDoc = c.sh.GetDocument();
  if (c.edit) c.commitEdit('none');
  const pProtect = rDoc.GetDocProtection();
  if (pProtect && pProtect.isProtected()) {
    let aPassword: string | null = '';
    if (pProtect.isProtectedWithPass()) aPassword = await c.queryProtectPassword(t('calc.protect.unprotectDoc'), t('calc.protect.password'), false);
    if (aPassword !== null) c.view.Unprotect(TABLEID_DOC, aPassword);
  } else {
    const aPassword = await c.queryProtectPassword(t('calc.protect.protectDoc'), t('calc.protect.passwordOptional'), true);
    if (aPassword !== null) c.view.ProtectDoc(aPassword);
  }
  c.notify();
}

export const PROTECT_COMMANDS: CommandTable<Controller> = {
  '.uno:Protect': {
    exec: (c) => ProtectTable(c),
    checked: (c) => c.sh.GetDocument().IsTabProtected(curTab(c)),
  },
  '.uno:ToolProtectionDocument': {
    exec: (c) => ProtectDoc(c),
    checked: (c) => c.sh.GetDocument().IsDocProtected(),
  },
  '.uno:SelectUnprotectedCells': {
    exec: (c) => {
      const rData = c.view.GetViewData();
      const aTab = rData.CurrentTabForData();
      const rMark = rData.GetMarkData();
      const rDoc = rData.GetDocument();
      const rRangeList = new ScRangeList();

      rDoc.GetUnprotectedCells(rRangeList, aTab);
      rMark.MarkFromRangeList(rRangeList, true);
      c.view.SetMarkData(rMark);
      c.notify();
    },
    enabled: (c) => !c.edit,
  },
  // without parameter as toggle
  '.uno:CellProtection': {
    exec: (c) => {
      const rProt = c.view.GetSelectionPattern().GetItem('ATTR_PROTECTION');
      c.view.ApplyAttributes({ ATTR_PROTECTION: { ...rProt, bProtection: !rProt.bProtection } });
      c.notify();
    },
    enabled: (c) => !c.edit,
    checked: (c) => c.view.GetSelectionPattern().GetItem('ATTR_PROTECTION').bProtection,
  },
};
