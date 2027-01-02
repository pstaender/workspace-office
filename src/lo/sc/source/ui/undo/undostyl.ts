// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/undostyl.hxx partial
// @upstream sc/source/ui/undo/undostyl.cxx partial
// ScUndoModifyStyle for cell and page styles: a style before and after it was created, modified,
// renamed or deleted (ScStyleSaveData, without a name where the style did not exist). Graphic
// styles are not ported. ScUndoApplyPageStyle: the page styles of sheets. Unlike upstream (its
// "undo/redo document modifications for deleted styles" is open), undoing the deletion of a style
// gives it back to its cells and the styles based on it, or to its sheets: ScStyleSaveData keeps them.
import type { SCTAB } from '../../../inc/address.ts';
import type { ScItemSet } from '../../../inc/scitems.ts';
import { STR_STYLENAME_STANDARD } from '../../../inc/stlpool.ts';
import type { ScStyleUse } from '../../../inc/patattr.ts';
import { SfxStyleFamily, type ScStyleSheet } from '../../../inc/stlsheet.ts';
import { PaintPartFlags, type ScDocShell } from '../docshell/docsh.ts';
import { ScPrintFunc } from '../view/printfun.ts';
import { ScSimpleUndo } from './undobase.ts';

const STR_UNDO_EDITPAGESTYLE = 'Edit Page Style';
const STR_UNDO_APPLYPAGESTYLE = 'Apply Page Style';
export const STR_UNDO_EDITCELLSTYLE = 'Edit Cell Style';

export class ScStyleSaveData {
  private aName = '';
  private aParent = '';
  private moItems: ScItemSet | null = null;
  /** Of a deleted cell style: the cells that had it and the styles based on it. */
  private aUses: ScStyleUse[] = [];
  private aChildren: string[] = [];
  /** Of a deleted page style: the sheets that had it. */
  private aTabs: SCTAB[] = [];

  GetName(): string { return this.aName; }
  GetParent(): string { return this.aParent; }
  GetItems(): ScItemSet | null { return this.moItems; }

  GetUses(): readonly ScStyleUse[] { return this.aUses; }
  GetChildren(): readonly string[] { return this.aChildren; }
  SetUse(rUses: ScStyleUse[], rChildren: string[]): void { this.aUses = rUses; this.aChildren = rChildren; }

  GetTabs(): readonly SCTAB[] { return this.aTabs; }
  SetTabs(rTabs: SCTAB[]): void { this.aTabs = rTabs; }

  InitFromStyle(pSource: ScStyleSheet | null): void {
    if (pSource) {
      this.aName = pSource.GetName();
      this.aParent = pSource.GetParent();
      this.moItems = { ...pSource.GetItemSet() };
    } else {
      this.aName = '';
      this.aParent = '';
      this.moItems = null;
    }
  }
}

export class ScUndoModifyStyle extends ScSimpleUndo {
  private readonly eFamily: SfxStyleFamily;
  private readonly aOldData: ScStyleSaveData;
  private readonly aNewData: ScStyleSaveData;

  constructor(rShell: ScDocShell, eFam: SfxStyleFamily, rOld: ScStyleSaveData, rNew: ScStyleSaveData) {
    super(rShell);
    this.eFamily = eFam;
    this.aOldData = rOld;
    this.aNewData = rNew;
  }

  override GetComment(): string { return this.eFamily === SfxStyleFamily.Page ? STR_UNDO_EDITPAGESTYLE : STR_UNDO_EDITCELLSTYLE; }

  static DoChange(rDocSh: ScDocShell, rName: string, eStyleFamily: SfxStyleFamily, rData: ScStyleSaveData): void {
    const rDoc = rDocSh.GetDocument();
    const pStlPool = rDoc.GetStyleSheetPool();
    const aNewName = rData.GetName();

    const bDelete = !aNewName; // no new name -> delete style

    let pStyle: ScStyleSheet | null = null;
    if (rName) {
      // find old style to modify
      pStyle = pStlPool.Find(rName, eStyleFamily);

      if (pStyle && !bDelete) {
        // set new name
        if (eStyleFamily === SfxStyleFamily.Para) rDoc.RenameCellStyle(pStyle, aNewName);
        else pStlPool.Rename(pStyle, aNewName);
      }
    } else if (!bDelete) {
      // create style (with new name)
      pStyle = pStlPool.Make(aNewName, eStyleFamily);
    }

    if (pStyle) {
      if (bDelete) {
        // remove usage of style, delete style
        if (eStyleFamily === SfxStyleFamily.Para) rDoc.StyleSheetChanged(pStyle, true);
        else if (eStyleFamily === SfxStyleFamily.Page) {
          const bUsed = rDoc.RemovePageStyleInUse(rName).length > 0;
          pStlPool.Remove(pStyle);
          if (bUsed) rDocSh.PageStyleModified(STR_STYLENAME_STANDARD, true);
        }
      } else {
        // modify style

        const aNewParent = rData.GetParent();
        if (aNewParent !== pStyle.GetParent()) pStyle.SetParent(aNewParent);

        const pNewSet = rData.GetItems();
        if (pNewSet) pStyle.SetItemSet(pNewSet);

        if (eStyleFamily === SfxStyleFamily.Para) {
          rDoc.RestoreStyleUse(pStyle, rData.GetUses());
          for (const aChild of rData.GetChildren()) pStlPool.Find(aChild, eStyleFamily)?.SetParent(aNewName);
          rDoc.StyleSheetChanged(pStyle); // cell styles: row heights
        } else if (eStyleFamily === SfxStyleFamily.Page) {
          // page styles

          if (rName && aNewName !== rName) rDoc.RenamePageStyleInUse(rName, aNewName);
          for (const nTab of rData.GetTabs()) rDoc.SetPageStyle(nTab, aNewName);

          rDocSh.PageStyleModified(aNewName, true);
        }
      }
    }

    rDocSh.PostPaint(0, 0, 0, rDoc.MaxCol(), rDoc.MaxRow(), Math.max(0, rDoc.GetTableCount() - 1), PaintPartFlags.Grid | PaintPartFlags.Left);
  }

  override Undo(): void {
    this.BeginUndo();
    ScUndoModifyStyle.DoChange(this.rDocShell, this.aNewData.GetName(), this.eFamily, this.aOldData);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    ScUndoModifyStyle.DoChange(this.rDocShell, this.aOldData.GetName(), this.eFamily, this.aNewData);
    this.EndRedo();
  }
}

export class ScUndoApplyPageStyle extends ScSimpleUndo {
  private readonly maEntries: { mnTab: SCTAB; maOldStyle: string }[] = [];
  private readonly maNewStyle: string;

  constructor(rDocSh: ScDocShell, aNewStyle: string) {
    super(rDocSh);
    this.maNewStyle = aNewStyle;
  }

  AddSheetAction(nTab: SCTAB, rOldStyle: string): void { this.maEntries.push({ mnTab: nTab, maOldStyle: rOldStyle }); }

  override GetComment(): string { return STR_UNDO_APPLYPAGESTYLE; }

  override Undo(): void {
    this.BeginUndo();
    for (const rEntry of this.maEntries) {
      this.rDocShell.GetDocument().SetPageStyle(rEntry.mnTab, rEntry.maOldStyle);
      new ScPrintFunc(null, this.rDocShell, rEntry.mnTab).UpdatePages();
    }
    this.rDocShell.PostPaintGridAll(); // (upstream in UpdatePages)
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    for (const rEntry of this.maEntries) {
      this.rDocShell.GetDocument().SetPageStyle(rEntry.mnTab, this.maNewStyle);
      new ScPrintFunc(null, this.rDocShell, rEntry.mnTab).UpdatePages();
    }
    this.rDocShell.PostPaintGridAll();
    this.EndRedo();
  }
}
