// SPDX-License-Identifier: MPL-2.0
// @upstream formula/source/ui/dlg/structpg.hxx reduced
// @upstream formula/source/ui/dlg/structpg.cxx reduced
// StructPage: the Structure tab of the Function Wizard, the formula as a tree (a function or an
// operator with its arguments below it). The web shell renders the entries. Reduced: the tree is
// a plain tree of entries (a weld::TreeView upstream) whose rows are always expanded, as
// InsertEntry expands each parent; selecting an entry (SelectHdl, GetFunctionEntry) does nothing,
// as upstream's StructSelHdl only disables the Next button.
import type { FormulaToken } from '../../core/api/token.ts';

export const StructType = { Folder: 0, End: 1, Error: 2 } as const;
export type StructType = (typeof StructType)[keyof typeof StructType];

export interface StructEntry {
  aText: string;
  eStructType: StructType;
  pToken: FormulaToken | null;
  aChildren: StructEntry[];
}

export class StructPage {
  readonly maEntries: StructEntry[] = [];
  private bActiveFlag = false;

  SetActiveFlag(bFlag: boolean): void { this.bActiveFlag = bFlag; }
  GetActiveFlag(): boolean { return this.bActiveFlag; }

  ClearStruct(): void {
    this.SetActiveFlag(false);
    this.maEntries.length = 0;
  }

  InsertEntry(rText: string, pParent: StructEntry | null, eStructType: StructType, nPos: number, pIFormulaToken: FormulaToken | null): StructEntry {
    this.SetActiveFlag(false);
    const rRet: StructEntry = { aText: rText, eStructType, pToken: pIFormulaToken, aChildren: [] };
    const a = pParent ? pParent.aChildren : this.maEntries;
    a.splice(nPos < 0 ? a.length : nPos, 0, rRet);
    return rRet;
  }

  GetEntryText(pEntry: StructEntry | null): string {
    let aString = '';
    if (pEntry) aString = pEntry.aText;
    return aString;
  }

  /** set_text of an entry. */
  SetEntryText(rEntry: StructEntry, rText: string): void { rEntry.aText = rText; }
}
