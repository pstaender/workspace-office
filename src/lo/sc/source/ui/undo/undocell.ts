// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/undocell.hxx partial
// @upstream sc/source/ui/undo/undocell.cxx partial
// @upstream sc/source/ui/undo/undocell2.cxx reduced
// The undo actions of single-cell input: ScUndoEnterData (typed input on the selected sheets),
// ScUndoEnterValue (a value from the API), ScUndoSetCell (any cell content), ScUndoPageBreak
// (a manual page break inserted or deleted), ScUndoPrintZoom (the page style's scale), and of cell notes: ScUndoReplaceNote (a note
// inserted, edited or deleted), ScUndoShowHideNote and ScUndoRangeNames (one list of names replaced). Change tracking, the cursor movement of the
// view, Repeat, the drawing undo actions of note captions (notes have no caption objects here) and
// the LOK notifications are left out; the other actions of undocell.cxx (cursor attributes,
// thesaurus) are not ported. ScUndoDetective keeps the operations and the sheet's circles of invalid
// data instead of drawing undo actions: the arrows follow from them (detfunc.ts).
import { EditTextObject } from '../../../../editeng/source/editeng/editobj.ts';
import { ScAddress, ScRange, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_EDIT, CELLTYPE_FORMULA, CELLTYPE_NONE, CELLTYPE_STRING, CELLTYPE_VALUE, ScCellValue } from '../../../inc/cellvalue.ts';
import { ScSetStringParam, TextFormatPolicy } from '../../../inc/stringutil.ts';
import { ScFormulaCell } from '../../core/data/formulacell.ts';
import { ScPostIt, type ScNoteData } from '../../core/data/postit.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScSimpleUndo } from './undobase.ts';
import { SfxStyleFamily } from '../../../inc/stlsheet.ts';
import { ScPrintFunc } from '../view/printfun.ts';
import type { ScRangeName } from '../../core/tool/rangenam.ts';
import { ScDetOpData, ScDetOpType, type ScDetOpList } from '../../../inc/detdata.ts';
import { STR_UNDO_RANGENAMES } from './undorangename.ts';

/** STR_UNDO_ENTERDATA */
const STR_UNDO_ENTERDATA = 'Input';

/** ScUndoEnterData::Value: a sheet's old cell and number format. */
export class ScUndoEnterDataValue {
  mnTab = -1;
  mbHasFormat = false;
  /** The number format code (sal_uInt32 format index upstream). */
  mnFormat = '';
  maCell = new ScCellValue();
}

/** Put a copy of a cell value into the document (ScCellValue::assign + release). */
function lcl_ReleaseCell(rDoc: ReturnType<ScDocShell['GetDocument']>, rCell: ScCellValue, rPos: ScAddress): void {
  const p = rCell.getData();
  if (p === undefined) rDoc.SetEmptyCell(rPos);
  else if (p instanceof ScFormulaCell) rDoc.SetFormulaCell(rPos, p.Clone(rPos, rDoc));
  else if (p instanceof EditTextObject) rDoc.SetEditText(rPos, p.Clone());
  else rDoc.SetCellData(rPos, p);
}

export class ScUndoEnterData extends ScSimpleUndo {
  private maOldValues: ScUndoEnterDataValue[];
  private maNewString: string;
  private mpNewEditData: EditTextObject | null;
  private maPos: ScAddress;

  constructor(rNewDocShell: ScDocShell, rPos: ScAddress, rOldValues: ScUndoEnterDataValue[], aNewStr: string, pObj: EditTextObject | null) {
    super(rNewDocShell);
    this.maNewString = aNewStr;
    this.mpNewEditData = pObj;
    this.maPos = rPos.clone();
    this.maOldValues = rOldValues.splice(0); // maOldValues.swap(rOldValues)
  }

  override GetComment(): string { return STR_UNDO_ENTERDATA; } // "Input"

  override getAffectedRange(): ScRange | null { return new ScRange(this.maPos); }

  private DoChange(): void {
    // only when needed (old or new Edit cell, or Attribute)?
    for (const i of this.maOldValues) this.rDocShell.AdjustRowHeight(this.maPos.Row(), this.maPos.Row(), i.mnTab);

    this.rDocShell.PostDataChanged();
  }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    for (const rVal of this.maOldValues) {
      const aPos = this.maPos.clone();
      aPos.SetTab(rVal.mnTab);
      lcl_ReleaseCell(rDoc, rVal.maCell, aPos);

      if (rVal.mbHasFormat) rDoc.ApplyAttr(this.maPos.Col(), this.maPos.Row(), rVal.mnTab, { ATTR_VALUE_FORMAT: rVal.mnFormat });
      else {
        const pPattern = rDoc.GetPattern(this.maPos.Col(), this.maPos.Row(), rVal.mnTab).ClearItems(['ATTR_VALUE_FORMAT']);
        rDoc.SetPatternAreaTab(this.maPos.Col(), this.maPos.Row(), this.maPos.Col(), this.maPos.Row(), rVal.mnTab, rDoc.getCellAttributeHelper().registerAndCheck(pPattern));
      }
      this.rDocShell.PostPaintCell(this.maPos.Col(), this.maPos.Row(), rVal.mnTab);
    }

    this.DoChange();
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    const rDoc = this.rDocShell.GetDocument();
    for (const rOldValue of this.maOldValues) {
      const nTab = rOldValue.mnTab;
      if (this.mpNewEditData) {
        const aPos = this.maPos.clone();
        aPos.SetTab(nTab);
        // edit text will be cloned.
        rDoc.SetEditText(aPos, this.mpNewEditData.Clone());
      } else rDoc.SetString(this.maPos.Col(), this.maPos.Row(), nTab, this.maNewString);

      this.rDocShell.PostPaintCell(this.maPos.Col(), this.maPos.Row(), nTab);
    }

    this.DoChange();
    this.EndRedo();
  }
}

export class ScUndoEnterValue extends ScSimpleUndo {
  private aPos: ScAddress;
  private maOldCell: ScCellValue;
  private nValue: number;

  constructor(rNewDocShell: ScDocShell, rNewPos: ScAddress, aUndoCell: ScCellValue, nVal: number) {
    super(rNewDocShell);
    this.aPos = rNewPos.clone();
    this.maOldCell = aUndoCell;
    this.nValue = nVal;
  }

  override GetComment(): string { return STR_UNDO_ENTERDATA; } // "Input"

  override getAffectedRange(): ScRange | null { return new ScRange(this.aPos); }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    lcl_ReleaseCell(rDoc, this.maOldCell, this.aPos);

    this.rDocShell.PostPaintCell(this.aPos);

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    const rDoc = this.rDocShell.GetDocument();
    rDoc.SetValue(this.aPos.Col(), this.aPos.Row(), this.aPos.Tab(), this.nValue);
    this.rDocShell.PostPaintCell(this.aPos);

    this.EndRedo();
  }
}

export class ScUndoSetCell extends ScSimpleUndo {
  private maPos: ScAddress;
  private maOldValue: ScCellValue;
  private maNewValue: ScCellValue;

  constructor(rDocSh: ScDocShell, rPos: ScAddress, aOldVal: ScCellValue, aNewVal: ScCellValue) {
    super(rDocSh);
    this.maPos = rPos.clone();
    this.maOldValue = aOldVal;
    this.maNewValue = aNewVal;
  }

  override GetComment(): string { return STR_UNDO_ENTERDATA; } // "Input"

  override getAffectedRange(): ScRange | null { return new ScRange(this.maPos); }

  override Undo(): void {
    this.BeginUndo();
    this.SetValue(this.maOldValue);
    this.rDocShell.PostPaintCell(this.maPos);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.SetValue(this.maNewValue);
    this.rDocShell.PostPaintCell(this.maPos);
    this.EndRedo();
  }

  private SetValue(rVal: ScCellValue): void {
    ScUndoSetCell.SetValueAt(this.rDocShell.GetDocument(), this.maPos, rVal);
  }

  /** SetValue on any position (also used by sc::UndoSetCells for its column of cells). */
  static SetValueAt(rDoc: ScDocument, maPos: ScAddress, rVal: ScCellValue): void {
    switch (rVal.getType()) {
      case CELLTYPE_NONE:
        // empty cell
        rDoc.SetEmptyCell(maPos);
        break;
      case CELLTYPE_VALUE:
        rDoc.SetValue(maPos, rVal.getDouble());
        break;
      case CELLTYPE_STRING: {
        const aParam = new ScSetStringParam();
        aParam.setTextInput();
        // Undo only cell content, without setting any number format.
        aParam.meSetTextNumFormat = TextFormatPolicy.Keep;
        rDoc.SetString(maPos, rVal.getString(), aParam);
        break;
      }
      case CELLTYPE_EDIT:
        rDoc.SetEditText(maPos, rVal.getEditText()!.Clone());
        break;
      case CELLTYPE_FORMULA:
        rDoc.SetFormulaCell(maPos, rVal.getFormula()!.Clone(maPos.clone(), rDoc));
        break;
      default:
    }
  }
}

/** sc::UndoSetCells (undocell2.cxx): a column of cells set at once (ScDocFunc::SetValueCells).
    Reduced: the old cells are kept as ScCellValue, one per row, in place of sc::CellValues. */
export class UndoSetCells extends ScSimpleUndo {
  private readonly maTopPos: ScAddress;
  readonly maOldValues: ScCellValue[] = [];
  private maNewValues: ScCellValue[] = [];

  constructor(rDocSh: ScDocShell, rTopPos: ScAddress) {
    super(rDocSh);
    this.maTopPos = rTopPos.clone();
  }

  private DoChange(rValues: ScCellValue[]): void {
    const rDoc = this.rDocShell.GetDocument();
    // CopyCellValuesFrom
    rValues.forEach((v, i) => ScUndoSetCell.SetValueAt(rDoc, new ScAddress(this.maTopPos.Col(), this.maTopPos.Row() + i, this.maTopPos.Tab()), v));

    const aRange = new ScRange(this.maTopPos);
    aRange.aEnd.IncRow(rValues.length);
    this.BroadcastChanges(aRange);
    this.rDocShell.PostPaintGridAll();
  }

  override Undo(): void {
    this.BeginUndo();
    this.DoChange(this.maOldValues);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.DoChange(this.maNewValues);
    this.EndRedo();
  }

  override GetComment(): string {
    // "Input"
    return STR_UNDO_ENTERDATA;
  }

  SetNewValues(rVals: number[]): void {
    this.maNewValues = rVals.map((f) => new ScCellValue(f));
  }
}

const STR_UNDO_INSCOLBREAK = 'Insert Column Break';
const STR_UNDO_DELCOLBREAK = 'Delete column break';
const STR_UNDO_INSROWBREAK = 'Insert Row Break';
const STR_UNDO_DELROWBREAK = 'Delete row break';

/** A manual page break inserted or deleted. The view's cursor does not move to it (no active view shell). */
export class ScUndoPageBreak extends ScSimpleUndo {
  private readonly nCol: number;
  private readonly nRow: number;
  private readonly nTab: number;
  private readonly bColumn: boolean; // Column or row break
  private readonly bInsert: boolean; // Insert or Delete

  constructor(rNewDocShell: ScDocShell, nNewCol: number, nNewRow: number, nNewTab: number, bNewColumn: boolean, bNewInsert: boolean) {
    super(rNewDocShell);
    this.nCol = nNewCol;
    this.nRow = nNewRow;
    this.nTab = nNewTab;
    this.bColumn = bNewColumn;
    this.bInsert = bNewInsert;
  }

  override GetComment(): string {
    //"Column break" | "Row break"  "insert" | "delete"
    return this.bColumn ? (this.bInsert ? STR_UNDO_INSCOLBREAK : STR_UNDO_DELCOLBREAK) : (this.bInsert ? STR_UNDO_INSROWBREAK : STR_UNDO_DELROWBREAK);
  }

  private DoChange(bInsertP: boolean): void {
    const aPos = new ScAddress(this.nCol, this.nRow, this.nTab);
    if (bInsertP) this.rDocShell.GetDocFunc().InsertPageBreak(this.bColumn, aPos, false, true);
    else this.rDocShell.GetDocFunc().RemovePageBreak(this.bColumn, aPos, false, true);

    this.rDocShell.GetDocument().InvalidatePageBreaks(this.nTab);
  }

  override Undo(): void {
    this.BeginUndo();
    this.DoChange(!this.bInsert);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.DoChange(this.bInsert);
    this.EndRedo();
  }
}

const STR_UNDO_PRINTSCALE = 'Change Scale';

export class ScUndoPrintZoom extends ScSimpleUndo {
  private readonly nTab: SCTAB;
  private readonly nOldScale: number;
  private readonly nOldPages: number;
  private readonly nNewScale: number;
  private readonly nNewPages: number;

  constructor(rNewDocShell: ScDocShell, nT: SCTAB, nOS: number, nOP: number, nNS: number, nNP: number) {
    super(rNewDocShell);
    this.nTab = nT;
    this.nOldScale = nOS;
    this.nOldPages = nOP;
    this.nNewScale = nNS;
    this.nNewPages = nNP;
  }

  override GetComment(): string { return STR_UNDO_PRINTSCALE; }

  private DoChange(bUndo: boolean): void {
    const nScale = bUndo ? this.nOldScale : this.nNewScale;
    const nPages = bUndo ? this.nOldPages : this.nNewPages;

    const rDoc = this.rDocShell.GetDocument();
    const pStyleSheet = rDoc.GetStyleSheetPool().Find(rDoc.GetPageStyle(this.nTab), SfxStyleFamily.Page);
    if (pStyleSheet) {
      pStyleSheet.SetItemSet({ ...pStyleSheet.GetItemSet(), ATTR_PAGE_SCALE: nScale, ATTR_PAGE_SCALETOPAGES: nPages });

      new ScPrintFunc(null, this.rDocShell, this.nTab).UpdatePages();
      this.rDocShell.PostPaintGridAll(); // (upstream in UpdatePages)
    }
  }

  override Undo(): void {
    this.BeginUndo();
    this.DoChange(true);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.DoChange(false);
    this.EndRedo();
  }
}

const STR_UNDO_INSERTNOTE = 'Insert Comment';
const STR_UNDO_DELETENOTE = 'Delete Comment';
const STR_UNDO_SHOWNOTE = 'Show Comment';
const STR_UNDO_HIDENOTE = 'Hide Comment';
const STR_UNDO_EDITNOTE = 'Edit Comment';

/**
 * Undo action for inserting, removing, and replacing a cell note. A note's data is null where
 * upstream's ScNoteData has no caption (no note).
 */
export class ScUndoReplaceNote extends ScSimpleUndo {
  private readonly maPos: ScAddress;
  private readonly maOldData: ScNoteData | null = null;
  private readonly maNewData: ScNoteData | null = null;

  /**
   * ScUndoReplaceNote( rDocSh, rPos, rNoteData, bInsert ): a note inserted or removed;
   * ScUndoReplaceNote( rDocSh, rPos, aOldData, aNewData ): a note replaced.
   */
  constructor(rDocSh: ScDocShell, rPos: ScAddress, rNoteData: ScNoteData | null, bInsert: boolean | ScNoteData | null) {
    super(rDocSh);
    this.maPos = rPos;
    if (typeof bInsert === 'boolean') {
      if (bInsert) this.maNewData = rNoteData;
      else this.maOldData = rNoteData;
    } else {
      this.maOldData = rNoteData;
      this.maNewData = bInsert;
    }
  }

  override Undo(): void {
    this.BeginUndo();
    /*  Undo insert -> remove new note.
        Undo remove -> insert old note.
        Undo replace -> remove new note, insert old note. */
    this.DoRemoveNote(this.maNewData);
    this.DoInsertNote(this.maOldData);
    this.rDocShell.PostPaintCell(this.maPos);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    /*  Redo insert -> insert new note.
        Redo remove -> remove old note.
        Redo replace -> remove old note, insert new note. */
    this.DoRemoveNote(this.maOldData);
    this.DoInsertNote(this.maNewData);
    this.rDocShell.PostPaintCell(this.maPos);
    this.EndRedo();
  }

  override GetComment(): string {
    return this.maNewData ? (this.maOldData ? STR_UNDO_EDITNOTE : STR_UNDO_INSERTNOTE) : STR_UNDO_DELETENOTE;
  }

  private DoInsertNote(rNoteData: ScNoteData | null): void {
    if (rNoteData) {
      const rDoc = this.rDocShell.GetDocument();
      const pNote = new ScPostIt(rDoc, this.maPos, rNoteData.Clone(), false);
      rDoc.SetNote(this.maPos, pNote);
    }
  }

  private DoRemoveNote(rNoteData: ScNoteData | null): void {
    if (!rNoteData) return;
    const rDoc = this.rDocShell.GetDocument();
    rDoc.ReleaseNote(this.maPos);
  }
}

/** Undo action for showing or hiding a cell note caption. */
export class ScUndoShowHideNote extends ScSimpleUndo {
  private readonly maPos: ScAddress;
  private readonly mbShown: boolean;

  constructor(rDocSh: ScDocShell, rPos: ScAddress, bShow: boolean) {
    super(rDocSh);
    this.maPos = rPos;
    this.mbShown = bShow;
  }

  override Undo(): void {
    this.BeginUndo();
    const pNote = this.rDocShell.GetDocument().GetNote(this.maPos);
    if (pNote) pNote.ShowCaption(this.maPos, !this.mbShown);
    this.rDocShell.PostPaintCell(this.maPos);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    const pNote = this.rDocShell.GetDocument().GetNote(this.maPos);
    if (pNote) pNote.ShowCaption(this.maPos, this.mbShown);
    this.rDocShell.PostPaintCell(this.maPos);
    this.EndRedo();
  }

  override GetComment(): string {
    return this.mbShown ? STR_UNDO_SHOWNOTE : STR_UNDO_HIDENOTE;
  }
}

export class ScUndoRangeNames extends ScSimpleUndo {
  private pOldRanges: ScRangeName;
  private pNewRanges: ScRangeName;
  private mnTab: SCTAB;

  //use nTab = -1 for global range names
  constructor(rNewDocShell: ScDocShell, pOld: ScRangeName, pNew: ScRangeName, nTab: SCTAB) {
    super(rNewDocShell);
    this.pOldRanges = pOld;
    this.pNewRanges = pNew;
    this.mnTab = nTab;
  }

  override GetComment(): string { return STR_UNDO_RANGENAMES; }

  private DoChange(bUndo: boolean): void {
    const rDoc = this.rDocShell.GetDocument();
    rDoc.PreprocessRangeNameUpdate();

    if (bUndo) {
      const p = this.pOldRanges.clone(rDoc);
      if (this.mnTab >= 0) rDoc.SetRangeName(p, this.mnTab);
      else rDoc.SetRangeName(p);
    } else {
      const p = this.pNewRanges.clone(rDoc);
      if (this.mnTab >= 0) rDoc.SetRangeName(p, this.mnTab);
      else rDoc.SetRangeName(p);
    }

    rDoc.CompileHybridFormula();

    this.rDocShell.PostDataChanged();
  }

  override Undo(): void {
    this.BeginUndo();
    this.DoChange(true);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.DoChange(false);
    this.EndRedo();
  }
}

export class ScUndoDetective extends ScSimpleUndo {
  private readonly bIsDelete: boolean;
  private readonly pOldList: ScDetOpList | null;
  private readonly nAction: ScDetOpType = ScDetOpType.SCDETOP_ADDSUCC;
  private readonly aPos: ScAddress;
  private readonly bOldInvalid: boolean;

  /** Without an operation: all traces of the sheet of rPos deleted, pUndoList and bOldInvalid as they were. */
  constructor(rNewDocShell: ScDocShell, pOperation: ScDetOpData | null, rPos: ScAddress, pUndoList: ScDetOpList | null = null, bOldInvalid = false) {
    super(rNewDocShell);
    this.pOldList = pUndoList;
    this.bOldInvalid = bOldInvalid;
    this.bIsDelete = pOperation === null;
    this.aPos = (pOperation?.GetPos() ?? rPos).clone();
    if (pOperation) this.nAction = pOperation.GetOperation();
  }

  override GetComment(): string {
    if (this.bIsDelete) return 'Remove all Traces'; // STR_UNDO_DETDELALL
    switch (this.nAction) {
      case ScDetOpType.SCDETOP_ADDSUCC: return 'Trace Dependents'; // STR_UNDO_DETADDSUCC
      case ScDetOpType.SCDETOP_DELSUCC: return 'Remove Dependent'; // STR_UNDO_DETDELSUCC
      case ScDetOpType.SCDETOP_ADDPRED: return 'Trace Precedents'; // STR_UNDO_DETADDPRED
      case ScDetOpType.SCDETOP_DELPRED: return 'Remove Precedent'; // STR_UNDO_DETDELPRED
      default: return 'Trace Error'; // STR_UNDO_DETADDERROR
    }
  }

  override Undo(): void {
    this.BeginUndo();
    const rDoc = this.rDocShell.GetDocument();
    if (this.bIsDelete) {
      rDoc.SetDetOpList(this.pOldList?.clone() ?? null);
      rDoc.FetchTable(this.aPos.Tab())!.m_bMarkInvalid = this.bOldInvalid;
    } else {
      // Remove entry from list
      const rVec = rDoc.GetDetOpList()?.GetDataVector();
      if (rVec?.length && rVec[rVec.length - 1]!.equals(new ScDetOpData(this.aPos, this.nAction))) rVec.pop();
    }
    this.EndUndo();
    this.rDocShell.PostPaintGridAll();
  }

  override Redo(): void {
    this.BeginRedo();
    const rDoc = this.rDocShell.GetDocument();
    if (this.bIsDelete) {
      rDoc.GetDetOpList()?.DeleteOnTab(this.aPos.Tab());
      rDoc.FetchTable(this.aPos.Tab())!.m_bMarkInvalid = false;
    } else rDoc.AddDetectiveOperation(new ScDetOpData(this.aPos, this.nAction));
    this.EndRedo();
    this.rDocShell.PostPaintGridAll();
  }
}

/** The circles around invalid data shown (upstream: the drawing layer's undo group, STR_UNDO_DETINVALID). */
export class ScUndoDetectiveMarkInvalid extends ScSimpleUndo {
  private readonly nTab: SCTAB;
  constructor(rNewDocShell: ScDocShell, nT: SCTAB) { super(rNewDocShell); this.nTab = nT; }
  override GetComment(): string { return 'Mark invalid data'; }
  private DoChange(bShow: boolean): void {
    this.rDocShell.GetDocument().FetchTable(this.nTab)!.m_bMarkInvalid = bShow;
    this.EndUndo();
    this.rDocShell.PostPaintGridAll();
  }
  override Undo(): void { this.BeginUndo(); this.DoChange(false); }
  override Redo(): void { this.BeginUndo(); this.DoChange(true); }
}
