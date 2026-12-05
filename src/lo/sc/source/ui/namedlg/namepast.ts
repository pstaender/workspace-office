// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/namepast.hxx reduced
// @upstream sc/source/ui/namedlg/namepast.cxx reduced
// ScNamePasteDlg: Sheet > Named Ranges and Expressions > Insert: the names of the document and its
// sheets in a list; Paste Names answers BTN_PASTE_NAME with the selected names (a sheet's name
// before a sheet-local one), Paste All answers BTN_PASTE_LIST. The buttons are the web shell's.
import { ScAddress } from '../../../inc/address.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { CheckTabQuotes } from '../../core/tool/compiler.ts';
import type { ScRangeName } from '../../core/tool/rangenam.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import type { ScViewData } from '../view/viewdata.ts';
import { ScRangeManagerTable, STR_GLOBAL_SCOPE } from './namemgrtable.ts';

export class ScNamePasteDlg {
  private readonly m_aSheetSep: string;
  private readonly m_RangeMap = new Map<string, ScRangeName>();
  private maSelectedNames: string[] = [];
  readonly m_xTable: ScRangeManagerTable;

  constructor(pShell: ScDocShell, pViewData: ScViewData | null) {
    const rDoc = pShell.GetDocument();
    this.m_aSheetSep = '.'; // ScDocument::GetSheetSeparator: '.' in Calc A1
    for (const [aTemp, pName] of rDoc.GetRangeNameMap()) this.m_RangeMap.set(aTemp, pName.clone(rDoc));

    let aPos = new ScAddress();
    if (pViewData) aPos = new ScAddress(pViewData.GetCurX(), pViewData.GetCurY(), pViewData.CurrentTabForData());

    this.m_xTable = new ScRangeManagerTable(this.m_RangeMap, aPos);
  }

  /** Whether Paste Names and Paste All are enabled. */
  HasNames(): boolean { return this.m_xTable.n_children() > 0; }

  /** ButtonHdl of Paste Names: the selected names. */
  PasteSelected(): void {
    const aGlobalScope = STR_GLOBAL_SCOPE;
    const aSelectedLines = this.m_xTable.GetSelectedEntries();
    for (const rLine of aSelectedLines) {
      if (rLine.aScope === aGlobalScope) this.maSelectedNames.push(rLine.aName);
      else {
        const aSheet = CheckTabQuotes(rLine.aScope, FormulaGrammar.CONV_OOO);
        this.maSelectedNames.push(aSheet + this.m_aSheetSep + rLine.aName);
      }
    }
  }

  GetSelectedNames(): string[] { return this.maSelectedNames; }
}
