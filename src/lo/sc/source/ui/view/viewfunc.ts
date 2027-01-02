// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/viewfunc.hxx reduced
// @upstream sc/source/ui/view/viewfunc.cxx partial
// @upstream sc/source/ui/view/viewfun2.cxx partial
// @upstream sc/source/ui/view/viewfun3.cxx partial
// @upstream sc/source/ui/view/viewfun6.cxx partial
// ScViewFunc: the view's editing functions on the selection, which hand the work to ScDocFunc
// (with undo): entering data, deleting contents, applying attributes and cell styles, number
// formats, inserting and deleting cells, rows and columns, column widths and row heights, and
// the sheets. The selection is the view's ScMarkData, or the cursor's cell when nothing is
// marked (GetSimpleArea). Left out: the input handler's notifications (the web shell's input line
// follows the view), the auto-format of new rows (ExtendFormat), the "replace cells?" queries,
// change tracking, conditional formats and the LibreOfficeKit invalidations. From viewfun3.cxx:
// copying to and pasting from a clipboard document (CopyToClip, CutToClip, PasteFromClip with
// its undo), without drawing objects, links, transposed or skipped-empty pastes of filtered
// rows, and the paste mode's insert/shift options. From viewfun2.cxx also the manual page breaks
// (InsertPageBreak, DeletePageBreak, RemoveManualBreaks) and the print ranges (SetPrintRanges,
// without the print named ranges and the LibreOfficeKit callback). The notes' functions of
// viewfunc.cxx and viewfun6.cxx (SetNoteText, ReplaceNote, ShowNote); EditNote is the web shell's
// note editor. EnterValue, ConvertFormulaToValue and Solve (Goal Seek; the question whether to
// insert the result is asked by the web shell). The named ranges of viewfunc.cxx: InsertName (the
// DefineName request with arguments), CreateNames, GetCreateNameFlags and InsertNameList.
import type { ScValidationData } from '../../core/data/validat.ts';
import { SC_TAB_APPEND, TABLEID_DOC, ScAddress, ScAddressDetails, ScRange, ScRefFlags, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { ScUndoRemoveBreaks } from '../undo/undoblk.ts';
import { ScUndoImportTab, ScUndoInsertTab, ScUndoPrintRange } from '../undo/undotab.ts';
import { ScPrintFunc } from './printfun.ts';
import { DelCellCmd, InsCellCmd, InsertDeleteFlags, ScPasteFunc, ScSizeMode, type FillCmd, type FillDateCmd, type FillDir } from '../../../inc/global.ts';
import type { TransliterationFlags } from '../../../../i18npool/source/transliteration/transliteration_body.ts';
import type { ScInputOptions } from '../../../inc/inputopt.ts';
import { ScMarkData } from '../../../inc/markdata.ts';
import type { ScItemSet, SvxBorderLine, SvxBoxItem } from '../../../inc/scitems.ts';
import type { ScStyleSheet } from '../../../inc/stlsheet.ts';
import { GenerateFormat, GetFormatSpecialInfo, GetOutputString, GetStandardFormat, GetType, SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import { ScCellMergeOption } from './cellmergeoption.ts';
import type { ScTableProtection } from '../../../inc/tabprotection.ts';
import type { ColRowSpan } from '../docshell/docfunc.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import { ScTabView } from './tabview.ts';
import { ScMarkType, ScFollowMode } from './viewdata.ts';
import { ScClipParam, ScDocument, ScDocumentMode } from '../../core/data/document.ts';
import { ScFormulaCell, ScMatrixMode } from '../../core/data/formulacell.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ScUndoPaste } from '../undo/undoblk.ts';
import { ScUndoFillTable } from '../undo/undoblk3.ts';
import { PaintPartFlags, ScDocShellModificator } from '../docshell/docsh.ts';
import { ScRangeData, ScRangeDataType } from '../../core/tool/rangenam.ts';
import { CreateNameFlags } from '../inc/scui_def.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { ScCellValue } from '../../../inc/cellvalue.ts';
import type { ScSolveParam, ScTabOpParam } from '../../../inc/paramisc.ts';
import { ScUndoEnterData, ScUndoEnterDataValue, ScUndoEnterValue } from '../undo/undocell.ts';
import type { EditTextObject } from '../../../../editeng/source/editeng/editobj.ts';
import { ScEditableTester } from '../docshell/editable.ts';

/** STR_CREATENAME_MARKERR */
const STR_NOMULTISELECT = 'This function cannot be used with multiple selections.';
const STR_CREATENAME_MARKERR = 'Invalid selection for range names';

const STR_MSSG_SOLVE_0 = 'Goal Seek succeeded. Result: ';
const STR_MSSG_SOLVE_1 = '\n\nInsert the result into the variable cell?';
const STR_MSSG_SOLVE_2 = 'Goal Seek failed.\n\n';
const STR_MSSG_SOLVE_3 = 'Insert the closest value (';
const STR_MSSG_SOLVE_4 = ') into the variable cell anyway?';

export class ScViewFunc extends ScTabView {
  constructor(rDocSh: ScDocShell, fnInputOptions: () => ScInputOptions) {
    super(rDocSh, fnInputOptions);
  }

  /** The selection to work on: the view's marks, or the cursor's cell (and its merged area). */
  protected GetFuncMark(): ScMarkData {
    const aFuncMark = this.aViewData.GetMarkData().clone();
    if (!aFuncMark.IsMarked() && !aFuncMark.IsMultiMarked()) {
      aFuncMark.SetMarkArea(this.aViewData.GetSimpleArea().rRange);
    }
    aFuncMark.SelectOneTable(this.aViewData.GetTabNo());
    for (const t of this.aViewData.GetMarkData().GetSelectedTabs()) aFuncMark.SelectTable(t, true);
    return aFuncMark;
  }

  /**
   * EnterData: a cell's input (number, text or formula) through ScDocFunc::EnterData; or rich
   * text (an EditTextObject): set as an edit cell with ScUndoEnterData, unless bTestSimple finds
   * that it needs no object (ScEditAttrTester, reduced: no character attributes or fields; the
   * attributes common to the whole text are not moved to the cell) or it is a formula.
   */
  EnterData(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rString: string | EditTextObject, bTestSimple = false): boolean {
    if (typeof rString !== 'string') return this.EnterEditData(nCol, nRow, nTab, rString, bTestSimple);
    const rDocFunc = this.aViewData.GetDocFunc();
    const rMark = this.aViewData.GetMarkData().clone();
    rMark.SelectOneTable(nTab);
    for (const t of this.aViewData.GetMarkData().GetSelectedTabs()) rMark.SelectTable(t, true);
    const bOk = rDocFunc.EnterData(new ScAddress(nCol, nRow, nTab), rString, null, rMark);
    this.aViewData.GetDocShell().PostPaintCell(nCol, nRow, nTab);
    this.CellContentChanged();
    return bOk;
  }

  private EnterEditData(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rData: EditTextObject, bTestSimple: boolean): boolean {
    const pDocSh = this.aViewData.GetDocShell();
    const rMark = this.aViewData.GetMarkData();
    const rDoc = pDocSh.GetDocument();
    const bRecord = rDoc.IsUndoEnabled();

    const aModificator = new ScDocShellModificator(pDocSh);

    const aTester = ScEditableTester.CreateAndTestBlock(rDoc, nTab, nCol, nRow, nCol, nRow);
    if (!aTester.IsEditable()) {
      pDocSh.ErrorMessage(aTester.GetMessageId());
      return false;
    }

    //      test for attribute

    let bSimple = false;
    if (bTestSimple) {
      // test, if simple string without attribute
      bSimple = !rData.HasCharAttribs() && !rData.HasField();

      // formulas have to be recognized even if they're formatted
      if (!bSimple) {
        const aParStr = rData.GetText(0);
        if (aParStr[0] === '=') bSimple = true;
      }
    }

    // #i97726# always get text for "repeat" of undo action
    const aString = rData.GetString();

    //      undo

    let pUndoData: EditTextObject | null = null;
    const aOldValues: ScUndoEnterDataValue[] = [];

    if (bRecord && !bSimple) {
      for (const rTab of rMark.GetSelectedTabs().length ? rMark.GetSelectedTabs() : [nTab]) {
        const aOldValue = new ScUndoEnterDataValue();
        aOldValue.mnTab = rTab;
        aOldValue.maCell = new ScCellValue(rDoc.GetRefCellValue(new ScAddress(nCol, nRow, rTab)));
        aOldValues.push(aOldValue);
      }

      pUndoData = rData.Clone();
    }

    //      enter data

    if (bSimple) return this.EnterData(nCol, nRow, nTab, aString);

    const aTabs = rMark.GetSelectedTabs().length ? rMark.GetSelectedTabs() : [nTab];
    for (const rTab of aTabs) rDoc.SetEditText(new ScAddress(nCol, nRow, rTab), rData.Clone());

    if (bRecord) {
      //  because of ChangeTrack current first
      pDocSh.GetUndoManager().AddUndoAction(new ScUndoEnterData(pDocSh, new ScAddress(nCol, nRow, nTab), aOldValues, aString, pUndoData));
    }

    for (const rTab of aTabs) pDocSh.AdjustRowHeight(nRow, nRow, rTab);

    for (const rTab of aTabs) pDocSh.PostPaintCell(nCol, nRow, rTab);

    aModificator.SetDocumentModified();
    this.CellContentChanged();
    return true;
  }

  EnterMatrix(rString: string, eGram: FormulaGrammar.Grammar = FormulaGrammar.GRAM_DEFAULT): void {
    const rData = this.GetViewData();
    const nCol = rData.GetCurX();
    const nRow = rData.GetCurY();
    const rMark = rData.GetMarkData();
    if (!rMark.IsMarked() && !rMark.IsMultiMarked()) {
      //  nothing marked -> temporarily calculate block
      //  with size of result formula to get the size

      const rDoc = rData.GetDocument();
      const nTab = rData.GetTabNo();
      const aFormCell = new ScFormulaCell(rDoc, new ScAddress(nCol, nRow, nTab), rString, eGram, ScMatrixMode.Formula);

      const { nCols: nSizeX, nRows: nSizeY } = aFormCell.GetResultDimensions();
      if (nSizeX !== 0 && nSizeY !== 0 && nCol + nSizeX - 1 <= rDoc.MaxCol() && nRow + nSizeY - 1 <= rDoc.MaxRow()) {
        const aResult = new ScRange(nCol, nRow, nTab, nCol + nSizeX - 1, nRow + nSizeY - 1, nTab);
        this.MarkRange(aResult, false);
      }
    }

    const { eMarkType, rRange: aRange } = rData.GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const pDocSh = rData.GetDocShell();
      const bSuccess = pDocSh.GetDocFunc().EnterMatrix(aRange, rMark, null, rString, false, false, '', eGram);
      if (bSuccess) this.CellContentChanged(); // (UpdateOle: the cells changed)
    } else rData.GetDocShell().ErrorMessage(STR_NOMULTISELECT);
  }

  /** EnterBlock's simple case (Alt+Enter in the cell: Enter with the selection filled, Alt+Enter). */
  EnterBlock(rString: string): void {
    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.GetTabNo();
    const rDocFunc = this.aViewData.GetDocFunc();
    const { rRange } = this.aViewData.GetSimpleArea();
    rDocFunc.EnterListAction('Input');
    for (let nRow = rRange.aStart.Row(); nRow <= rRange.aEnd.Row(); nRow++) {
      if (rDoc.RowHidden(nRow, nTab)) continue;
      for (let nCol = rRange.aStart.Col(); nCol <= rRange.aEnd.Col(); nCol++) {
        if (rDoc.ColHidden(nCol, nTab) || rDoc.IsOverlapped(new ScAddress(nCol, nRow, nTab))) continue;
        rDocFunc.EnterData(new ScAddress(nCol, nRow, nTab), rString);
      }
    }
    rDocFunc.EndListAction();
    this.CellContentChanged();
  }

  EnterValue(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rValue: number): void {
    const rDoc = this.aViewData.GetDocument();
    const pDocSh = this.aViewData.GetDocShell();

    const bUndo = rDoc.IsUndoEnabled();
    const aModificator = new ScDocShellModificator(pDocSh);

    if (!rDoc.IsTabProtected(nTab)) {
      const aPos = new ScAddress(nCol, nRow, nTab);
      const aUndoCell = bUndo ? new ScCellValue(rDoc.GetRefCellValue(aPos)) : new ScCellValue();

      rDoc.SetValue(nCol, nRow, nTab, rValue);

      // because of ChangeTrack after change in document
      if (bUndo) pDocSh.GetUndoManager().AddUndoAction(new ScUndoEnterValue(pDocSh, aPos, aUndoCell, rValue));

      pDocSh.PostPaintCell(nCol, nRow, nTab);
      aModificator.SetDocumentModified();
    } else pDocSh.ErrorMessage('Protected cells can not be modified.');
  }

  /** Format > Text's change of case (viewfun2.cxx). */
  TransliterateText(nType: TransliterationFlags): void {
    const aFuncMark = this.aViewData.GetMarkData().clone();
    if (!aFuncMark.IsMarked() && !aFuncMark.IsMultiMarked()) {
      //  no selection -> use cursor position
      aFuncMark.SetMarkArea(new ScRange(this.aViewData.GetCurX(), this.aViewData.GetCurY(), this.aViewData.GetTabNo()));
    }

    const bSuccess = this.aViewData.GetDocShell().GetDocFunc().TransliterateText(aFuncMark, nType, false);
    if (bSuccess) this.CellContentChanged();
  }

  /** Data > Calculate > Formula to Value (viewfun2.cxx). */
  ConvertFormulaToValue(): void {
    const { rRange } = this.aViewData.GetSimpleArea();
    const aRange = rRange.clone();
    aRange.PutInOrder();

    const pDocSh = this.aViewData.GetDocShell();
    pDocSh.GetDocFunc().ConvertFormulaToValue(aRange, true);
    // tdf#131326 - invalidate cell slots and update input line with new content
    this.CellContentChanged();
    pDocSh.PostPaint(aRange, PaintPartFlags.Grid);
  }

  /** Tools > Goal Seek (viewfun2.cxx). Reduced: the question whether to insert the result is asked
      by the caller, which then calls EnterValue; null when the variable cell is protected. */
  Solve(rParam: ScSolveParam): { bExact: boolean; nSolveResult: number; aMsgStr: string } | null {
    const rDoc = this.aViewData.GetDocument();

    const nDestCol = rParam.aRefVariableCell.Col();
    const nDestRow = rParam.aRefVariableCell.Row();
    const nDestTab = rParam.aRefVariableCell.Tab();

    if (rDoc.IsTabProtected(nDestTab)) {
      this.aViewData.GetDocShell().ErrorMessage('Protected cells can not be modified.');
      return null;
    }

    let aTargetValStr = '';
    if (rParam.pStrTargetVal !== null) aTargetValStr = rParam.pStrTargetVal;

    let aMsgStr = '';
    const { bRet: bExact, nX: nSolveResult } = rDoc.Solver(
      rParam.aRefFormulaCell.Col(), rParam.aRefFormulaCell.Row(), rParam.aRefFormulaCell.Tab(),
      nDestCol, nDestRow, nDestTab, aTargetValStr);

    const pPattern = rDoc.GetPattern(nDestCol, nDestRow, nDestTab);
    const aLang = pPattern.GetItem('ATTR_LANGUAGE_FORMAT') || 'en-US';
    const aResStr = GetOutputString(nSolveResult, pPattern.GetNumberFormat(), aLang).text;

    if (bExact) aMsgStr += STR_MSSG_SOLVE_0 + aResStr + STR_MSSG_SOLVE_1;
    else aMsgStr = STR_MSSG_SOLVE_2 + STR_MSSG_SOLVE_3 + aResStr + STR_MSSG_SOLVE_4;

    return { bExact, nSolveResult, aMsgStr };
  }

  /** Data > Multiple Operations on the selection; false with an error when it cannot be filled. */
  TabOp(rParam: ScTabOpParam, bRecord = true): boolean {
    const { eMarkType, rRange } = this.aViewData.GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) return this.aViewData.GetDocFunc().TabOp(rRange, this.aViewData.GetMarkData(), rParam, bRecord, false);
    this.aViewData.GetDocShell().ErrorMessage(STR_NOMULTISELECT);
    return false;
  }

  /** CellContentChanged: the cells changed (the input line, the status bar). */
  CellContentChanged(): void { this.SelectionChanged(); }

  DeleteContents(nFlags: InsertDeleteFlags): void {
    const aFuncMark = this.GetFuncMark();
    aFuncMark.SetMarking(false);
    aFuncMark.MarkToMulti();
    this.aViewData.GetDocFunc().DeleteContents(aFuncMark, nFlags, true, false);
    this.CellContentChanged();
  }

  /** ApplySelectionPattern / ApplyAttributes: items for the selection. */
  /** Give the selection a validity (SetValidation, viewfun2.cxx): the validation is added to the
      document's list (no undo for that) and the cells get its key (with undo). */
  SetValidation(rNew: ScValidationData): void {
    const rDoc = this.aViewData.GetDocument();
    const nIndex = rDoc.AddValidationEntry(rNew); // for it there is no Undo
    this.ApplyAttributes({ ATTR_VALIDDATA: nIndex }); // with Paint and Undo...
  }

  ApplyAttributes(rItems: ScItemSet): void {
    const aFuncMark = this.GetFuncMark();
    this.aViewData.GetDocFunc().ApplyAttributes(aFuncMark, rItems, false);
    this.SelectionChanged();
  }

  /** GetStyleSheetFromMarked: the cell style of the selection, null if it has several. */
  GetStyleSheetFromMarked(): ScStyleSheet | null {
    const rMark = this.aViewData.GetMarkData();
    if (rMark.IsMarked() || rMark.IsMultiMarked()) return this.aViewData.GetDocument().GetSelectionStyle(rMark);
    return this.GetSelectionPattern().GetStyleSheet();
  }

  /** SetStyleSheetToMarked: a cell style for the selection. */
  SetStyleSheetToMarked(rStyleName: string): void {
    const aFuncMark = this.GetFuncMark();
    this.aViewData.GetDocFunc().ApplyStyle(aFuncMark, rStyleName, false);
    this.SelectionChanged();
  }

  /** The pattern at the cursor (GetSelectionPattern, reduced to the cursor's cell). */
  GetSelectionPattern() {
    const v = this.aViewData;
    return v.GetDocument().GetPattern(v.GetCurX(), v.GetCurY(), v.GetTabNo());
  }


  // --- number formats (viewfunc.cxx) ---

  /** SetNumberFormat: the standard format of a type for the selection. */
  SetNoteText(rPos: ScAddress, rNoteText: string): void {
    this.aViewData.GetDocShell().GetDocFunc().SetNoteText(rPos, rNoteText, false);
  }

  ReplaceNote(rPos: ScAddress, rNoteText: string, pAuthor: string | null, pDate: string | null): void {
    this.aViewData.GetDocShell().GetDocFunc().ReplaceNote(rPos, rNoteText, pAuthor, pDate, false);
  }

  /** ScViewFunc::ShowNote (viewfun6.cxx): the cursor's note shown or hidden. */
  ShowNote(bShow: boolean): void {
    const rViewData = this.aViewData;
    const aPos = new ScAddress(rViewData.GetCurX(), rViewData.GetCurY(), rViewData.CurrentTabForData());
    // show note moved to ScDocFunc, to be able to use it in notesuno.cxx
    rViewData.GetDocShell().GetDocFunc().ShowNote(aPos, bShow);
  }

  SetNumberFormat(nFormatType: SvNumFormatType): void {
    this.SetNumFmtByStr(GetStandardFormat(nFormatType, 'en-US'));
  }

  /** SetNumFmtByStr: a format code for the selection. */
  SetNumFmtByStr(rCode: string): void {
    this.ApplyAttributes({ ATTR_VALUE_FORMAT: rCode });
  }

  /** The cursor's number format code and its type. */
  GetCurNumFormat(): { code: string; type: SvNumFormatType } {
    const code = this.GetSelectionPattern().GetNumberFormat();
    return { code, type: GetType(code, 'en-US') };
  }

  /** ChangeNumFmtDecimals: one decimal place more or less in the cursor's format. */
  ChangeNumFmtDecimals(bIncrement: boolean): void {
    const v = this.aViewData;
    const rDoc = v.GetDocument();
    let { code, type } = this.GetCurNumFormat();
    if (type === SvNumFormatType.DATE || type === SvNumFormatType.TIME || type === SvNumFormatType.DATETIME || type === SvNumFormatType.TEXT || type === SvNumFormatType.LOGICAL) return;
    let nPrecision: number;
    let bThousand: boolean, bNegRed: boolean, nLeadingZeros: number;
    if (/^\s*General\s*$/i.test(code)) {
      // General: the decimals the value shows
      const fVal = rDoc.GetValue(v.GetCurX(), v.GetCurY(), v.GetTabNo());
      const s = String(fVal);
      nPrecision = s.includes('.') && !s.includes('e') ? s.length - s.indexOf('.') - 1 : 0;
      code = '0';
      type = SvNumFormatType.NUMBER;
      bThousand = false; bNegRed = false; nLeadingZeros = 1;
    } else ({ bThousand, bNegRed, nPrecision, nLeadingZeros } = GetFormatSpecialInfo(code, 'en-US'));
    if (bIncrement) nPrecision = Math.min(20, nPrecision + 1);
    else if (nPrecision > 0) nPrecision--;
    else return;
    this.SetNumFmtByStr(GenerateFormat(code, 'en-US', bThousand, bNegRed, nPrecision, Math.max(1, nLeadingZeros)));
  }

  /** The thousands separator on or off in the cursor's number format (.uno:NumberFormatThousands). */
  ToggleThousandsSeparator(): void {
    let { code } = this.GetCurNumFormat();
    if (/^\s*General\s*$/i.test(code)) code = '0';
    const { bThousand, bNegRed, nPrecision, nLeadingZeros } = GetFormatSpecialInfo(code, 'en-US');
    this.SetNumFmtByStr(GenerateFormat(code, 'en-US', !bThousand, bNegRed, nPrecision, Math.max(1, nLeadingZeros)));
  }

  // --- borders (ApplyPatternLines, reduced to the toolbar's arrangements) ---

  /**
   * The border arrangements of the toolbar's frame control (SvxFrameWindow_Impl): the outer lines
   * of the selection and, optionally, its inner lines, each cell getting the lines on its edges.
   */
  ApplyFrameLines(rLine: SvxBorderLine | null, bLeft: boolean, bRight: boolean, bTop: boolean, bBottom: boolean, bInnerH: boolean, bInnerV: boolean, bClear = false): void {
    const v = this.aViewData;
    const rDocFunc = v.GetDocFunc();
    const nTab = v.GetTabNo();
    const rDoc = v.GetDocument();
    const { rRange } = v.GetSimpleArea();
    const c1 = rRange.aStart.Col(), r1 = rRange.aStart.Row(), c2 = rRange.aEnd.Col(), r2 = rRange.aEnd.Row();
    rDocFunc.EnterListAction('Borders');
    // Cells are set in blocks of equal lines: the corners, edges and inside.
    const cols = c1 === c2 ? [[c1, c1]] : c2 - c1 === 1 ? [[c1, c1], [c2, c2]] : [[c1, c1], [c1 + 1, c2 - 1], [c2, c2]];
    const rows = r1 === r2 ? [[r1, r1]] : r2 - r1 === 1 ? [[r1, r1], [r2, r2]] : [[r1, r1], [r1 + 1, r2 - 1], [r2, r2]];
    for (const [ca, cb] of cols) {
      for (const [ra, rb] of rows) {
        const old: SvxBoxItem = rDoc.GetPattern(ca!, ra!, nTab).GetItem('ATTR_BORDER');
        const isL = ca === c1, isR = cb === c2, isT = ra === r1, isB = rb === r2;
        const pick = (outer: boolean, inner: boolean, edge: boolean, prev: SvxBorderLine | null) => (bClear ? null : edge ? (outer ? rLine : prev) : inner ? rLine : prev);
        const box: SvxBoxItem = {
          left: pick(bLeft, bInnerV, isL, bClear ? null : old.left),
          right: pick(bRight, bInnerV, isR, bClear ? null : old.right),
          top: pick(bTop, bInnerH, isT, bClear ? null : old.top),
          bottom: pick(bBottom, bInnerH, isB, bClear ? null : old.bottom),
        };
        const aMark = new ScMarkData(rDoc.GetSheetLimits());
        aMark.SelectOneTable(nTab);
        aMark.SetMarkArea(new ScRange(ca!, ra!, nTab, cb!, rb!, nTab));
        rDocFunc.ApplyAttributes(aMark, { ATTR_BORDER: box }, false);
      }
    }
    rDocFunc.EndListAction();
    this.SelectionChanged();
  }

  // --- merging (viewfun2.cxx) ---

  /** Whether the selection can be merged (a simple range of more than one cell). */
  TestMergeCells(): boolean {
    const { eMarkType, rRange } = this.aViewData.GetSimpleArea();
    return eMarkType === ScMarkType.SC_MARK_SIMPLE && !rRange.aStart.equals(rRange.aEnd);
  }

  /** MergeCells: the selection merged; bDoContents moves the hidden cells' contents into the first. */
  MergeCells(bDoContents: boolean, bCenter = false): boolean {
    const v = this.aViewData;
    const { eMarkType, rRange } = v.GetSimpleArea();
    if (eMarkType !== ScMarkType.SC_MARK_SIMPLE) {
      v.GetDocShell().ErrorMessage('This function cannot be used with multiple selections.');
      return false;
    }
    const aMergeOption = new ScCellMergeOption(rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row(), bCenter);
    for (const t of this.GetFuncMark().GetSelectedTabs()) aMergeOption.maTabs.add(t);
    const bOk = v.GetDocFunc().MergeCells(aMergeOption, bDoContents, true, false);
    if (bOk) {
      this.SetCursor(rRange.aStart.Col(), rRange.aStart.Row());
      this.CellContentChanged();
    }
    return bOk;
  }

  /** Whether the selection or the cursor's cell has merged cells (SID_DEL_MERGE's state). */
  IsMerged(): boolean {
    const v = this.aViewData;
    const { rRange } = v.GetSimpleArea();
    return v.GetDocument().HasAttrib(rRange.aStart.Col(), rRange.aStart.Row(), v.GetTabNo(), rRange.aEnd.Col(), rRange.aEnd.Row(), v.GetTabNo(), 0x0002);
  }

  /** RemoveMerge: the merged cells of the selection split again. */
  RemoveMerge(): boolean {
    const v = this.aViewData;
    const { rRange } = v.GetSimpleArea();
    const r = rRange.clone();
    r.aStart.SetTab(v.GetTabNo()); r.aEnd.SetTab(v.GetTabNo());
    const aOption = new ScCellMergeOption(r);
    for (const t of this.GetFuncMark().GetSelectedTabs()) aOption.maTabs.add(t);
    const bOk = v.GetDocFunc().UnmergeCells(aOption, true);
    if (bOk) this.CellContentChanged();
    return bOk;
  }

  // --- inserting and deleting ---

  InsertCells(eCmd: InsCellCmd, bRecord = true): boolean {
    const { eMarkType, rRange: aRange } = this.aViewData.GetSimpleArea();
    if (eMarkType !== ScMarkType.SC_MARK_SIMPLE && eMarkType !== ScMarkType.SC_MARK_SIMPLE_FILTERED) {
      this.aViewData.GetDocShell().ErrorMessage('This function cannot be used with multiple selections.');
      return false;
    }
    const rDoc = this.aViewData.GetDocument();
    const aMark = this.aViewData.GetMarkData().clone();
    aMark.SelectOneTable(this.aViewData.GetTabNo());
    const bSuccess = this.aViewData.GetDocFunc().InsertCells(aRange, aMark, eCmd, bRecord, false);
    if (bSuccess) {
      void rDoc;
      this.CellContentChanged();
    }
    return bSuccess;
  }

  DeleteCells(eCmd: DelCellCmd): boolean {
    const { eMarkType, rRange: aRange } = this.aViewData.GetSimpleArea();
    if (eMarkType !== ScMarkType.SC_MARK_SIMPLE && eMarkType !== ScMarkType.SC_MARK_SIMPLE_FILTERED) {
      this.aViewData.GetDocShell().ErrorMessage('This function cannot be used with multiple selections.');
      return false;
    }
    const aMark = this.aViewData.GetMarkData().clone();
    aMark.SelectOneTable(this.aViewData.GetTabNo());
    const bSuccess = this.aViewData.GetDocFunc().DeleteCells(aRange, aMark, eCmd, false);
    if (bSuccess) {
      // the cursor stays at the range's start
      const nCurX = this.aViewData.GetCurX(), nCurY = this.aViewData.GetCurY();
      if (eCmd === DelCellCmd.Cols || eCmd === DelCellCmd.CellsLeft) {
        if (nCurX > aRange.aStart.Col()) this.SetCursor(aRange.aStart.Col(), nCurY);
      } else if (nCurY > aRange.aStart.Row()) this.SetCursor(nCurX, aRange.aStart.Row());
      this.CellContentChanged();
    }
    return bSuccess;
  }

  /** The columns or rows the selection covers, as spans (for widths and heights). */
  GetMarkedColRowSpans(bColumns: boolean): ColRowSpan[] {
    const aRanges = this.aViewData.GetMultiArea();
    const out: ColRowSpan[] = [];
    for (const r of aRanges) out.push(bColumns ? { mnStart: r.aStart.Col(), mnEnd: r.aEnd.Col() } : { mnStart: r.aStart.Row(), mnEnd: r.aEnd.Row() });
    out.sort((a, b) => a.mnStart - b.mnStart);
    const merged: ColRowSpan[] = [];
    for (const s of out) {
      const last = merged[merged.length - 1];
      if (last && s.mnStart <= last.mnEnd + 1) last.mnEnd = Math.max(last.mnEnd, s.mnEnd);
      else merged.push({ ...s });
    }
    return merged;
  }

  SetWidthOrHeight(bWidth: boolean, rRanges: readonly ColRowSpan[], eMode: ScSizeMode, nSizeTwips: number, bRecord = true): void {
    if (!rRanges.length) return;
    this.aViewData.GetDocFunc().SetWidthOrHeight(bWidth, rRanges, this.aViewData.GetTabNo(), eMode, nSizeTwips, bRecord, false);
    this.aViewData.RecalcPixPos();
    this.VisAreaChanged();
    this.SelectionChanged();
  }

  /** SetMarkedWidthOrHeight: the widths or heights of the selected columns or rows. */
  SetMarkedWidthOrHeight(bWidth: boolean, eMode: ScSizeMode, nSizeTwips: number): void {
    this.SetWidthOrHeight(bWidth, this.GetMarkedColRowSpans(bWidth), eMode, nSizeTwips);
  }

  // --- fill ---

  FillSimple(eDir: FillDir): void {
    const { rRange } = this.aViewData.GetSimpleArea();
    const aMark = this.GetFuncMark();
    if (this.aViewData.GetDocFunc().FillSimple(rRange, aMark, eDir, false)) this.CellContentChanged();
  }

  FillSeries(eDir: FillDir, eCmd: FillCmd, eDateCmd: FillDateCmd, fStart: number, fStep: number, fMax: number): void {
    const { eMarkType, rRange: aRange } = this.aViewData.GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const pDocSh = this.aViewData.GetDocShell();
      const rMark = this.aViewData.GetMarkData();
      const bSuccess = pDocSh.GetDocFunc().FillSeries(aRange, rMark, eDir, eCmd, eDateCmd, fStart, fStep, fMax, false);
      if (bSuccess) {
        this.CellContentChanged();
      }
    } else this.aViewData.GetDocShell().ErrorMessage('This function cannot be used with multiple selections.');
  }

  /** Fill Sheets. Reduced: a multiple selection is refused (FillTabMarked is not ported), and
      the sheets are not checked for protection (ScEditableTester). */
  FillTab(nFlags: InsertDeleteFlags, nFunction: ScPasteFunc = ScPasteFunc.NONE, bSkipEmpty = false, bAsLink = false): void {
    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const rMark = this.aViewData.GetMarkData();
    const nTab = this.aViewData.GetTabNo();
    const bUndo = rDoc.IsUndoEnabled();

    let aMarkRange: ScRange;
    rMark.MarkToSimple();
    const bMulti = rMark.IsMultiMarked();
    if (bMulti) {
      pDocSh.ErrorMessage('This function cannot be used with multiple selections.');
      return;
    } else if (rMark.IsMarked()) aMarkRange = rMark.GetMarkArea().clone();
    else aMarkRange = new ScRange(this.aViewData.GetCurX(), this.aViewData.GetCurY(), nTab);

    let pUndoDoc: ScDocument | null = null;

    if (bUndo) {
      pUndoDoc = new ScDocument(ScDocumentMode.SCDOCMODE_UNDO);
      pUndoDoc.InitUndo(rDoc, nTab, nTab);

      for (const i of rMark)
        if (i !== nTab) {
          pUndoDoc.AddUndoTab(i, i);
          aMarkRange.aStart.SetTab(i);
          aMarkRange.aEnd.SetTab(i);
          rDoc.CopyToDocument(aMarkRange, InsertDeleteFlags.ALL, bMulti, pUndoDoc);
        }
    }

    aMarkRange.aStart.SetTab(nTab);
    aMarkRange.aEnd.SetTab(nTab);
    rDoc.FillTab(aMarkRange, rMark, nFlags, nFunction, bSkipEmpty, bAsLink);

    if (bUndo) {
      //! for ChangeTrack not until the end
      pDocSh.GetUndoManager().AddUndoAction(new ScUndoFillTable(pDocSh, rMark, aMarkRange.aStart.Col(), aMarkRange.aStart.Row(), nTab, aMarkRange.aEnd.Col(), aMarkRange.aEnd.Row(), nTab, pUndoDoc!, bMulti, nTab, nFlags, nFunction, bSkipEmpty, bAsLink));
    }

    pDocSh.PostPaintGridAll();
    pDocSh.PostDataChanged();
  }

  /** FillAuto: the AutoFill handle dragged from the source range by nCount cells. */
  FillAuto(eDir: FillDir, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nCount: number): void {
    const nTab = this.aViewData.GetTabNo();
    const aRange = new ScRange(nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab);
    const aMark = new ScMarkData(this.aViewData.GetDocument().GetSheetLimits());
    aMark.SelectOneTable(nTab);
    if (this.aViewData.GetDocFunc().FillAuto(aRange, aMark, eDir, nCount)) {
      // the selection covers the filled cells
      const aDest = aRange.clone();
      switch (eDir) {
        case 0: aDest.aEnd.SetRow(nEndRow + nCount); break; // FILL_TO_BOTTOM
        case 1: aDest.aEnd.SetCol(nEndCol + nCount); break; // FILL_TO_RIGHT
        case 2: aDest.aStart.SetRow(nStartRow - nCount); break; // FILL_TO_TOP
        case 3: aDest.aStart.SetCol(nStartCol - nCount); break; // FILL_TO_LEFT
      }
      this.MarkRange(aDest, false);
      this.CellContentChanged();
    }
  }

  // --- sheets ---

  InsertTable(rName: string, nTab: SCTAB, bRecord = true): boolean {
    const bSuccess = this.aViewData.GetDocFunc().InsertTable(nTab, rName, bRecord, false);
    if (bSuccess) {
      this.aViewData.InsertTab(nTab);
      this.SetTabNo(nTab, true);
    }
    return bSuccess;
  }

  AppendTable(rName: string, bRecord = true): boolean {
    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;

    if (rDoc.InsertTab(SC_TAB_APPEND, rName)) {
      const nTab = rDoc.GetTableCount() - 1;
      if (bRecord) pDocSh.GetUndoManager().AddUndoAction(new ScUndoInsertTab(pDocSh, nTab, true, rName));
      this.aViewData.InsertTab(nTab);
      this.SetTabNo(nTab, true);
      pDocSh.PostPaintExtras();
      pDocSh.SetDocumentModified();
      return true;
    } else {
      return false;
    }
  }

  /** Insert Sheet from File: the sheets nSrcTabs of another document before nTab. Linking (bLink)
      and the drawing layer are not ported. */
  ImportTables(pSrcShell: ScDocShell, nSrcTabs: SCTAB[], bLink: boolean, nTab: SCTAB): void {
    void bLink;
    const rSrcDoc = pSrcShell.GetDocument();
    const nCount = nSrcTabs.length;

    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const bUndo = rDoc.IsUndoEnabled();

    let bError = false;

    let nInsCount = 0;
    let i: SCTAB;
    for (i = 0; i < nCount; i++) {
      // insert sheets first and update all references
      const aName = rDoc.CreateValidTabName(rSrcDoc.GetName(nSrcTabs[i]!) ?? '');
      if (!rDoc.InsertTab(nTab + i, aName)) {
        bError = true; // total error
        break; // for
      }
      ++nInsCount;
    }
    for (i = 0; i < nCount && !bError; i++) {
      const nSrcTab = nSrcTabs[i]!;
      const nDestTab1 = nTab + i;
      const bValid = rDoc.TransferTab(rSrcDoc, nSrcTab, nDestTab1, false, false); // no insert

      if (!bValid) {
        bError = true;
      }
    }

    if (bUndo) {
      pDocSh.GetUndoManager().AddUndoAction(new ScUndoImportTab(pDocSh, nTab, nCount));
    }

    for (i = 0; i < nInsCount; i++) this.aViewData.InsertTab(nTab);
    this.SetTabNo(nTab, true);
    pDocSh.PostPaintExtras();
    pDocSh.PostPaintGridAll();
    pDocSh.SetDocumentModified();
  }

  DeleteTable(nTab: SCTAB, bRecord = true): boolean {
    const rDoc = this.aViewData.GetDocument();
    if (rDoc.GetTableCount() <= 1) return false;
    const bSuccess = this.aViewData.GetDocFunc().DeleteTable(nTab, bRecord);
    if (bSuccess) {
      this.aViewData.DeleteTab(nTab);
      let nNewTab = nTab;
      if (nNewTab >= rDoc.GetTableCount()) nNewTab = rDoc.GetTableCount() - 1;
      this.SetTabNo(nNewTab, true);
    }
    return bSuccess;
  }

  RenameTable(rName: string, nTabNr: SCTAB): boolean {
    return this.aViewData.GetDocFunc().RenameTable(nTabNr, rName, true, false);
  }

  /** MoveTable within the document: the sheet moved or copied before nDestTab. */
  MoveTable(nDestTab: SCTAB, bCopy: boolean, nSrcTab = this.aViewData.GetTabNo()): boolean {
    const rDocSh = this.aViewData.GetDocShell();
    if (!rDocSh.MoveTable(nSrcTab, nDestTab, bCopy, true)) return false;
    // the sheet's new position
    let nNewTab = nDestTab;
    if (!bCopy && nDestTab > nSrcTab) nNewTab--;
    if (nNewTab >= this.aViewData.GetDocument().GetTableCount()) nNewTab = this.aViewData.GetDocument().GetTableCount() - 1;
    if (bCopy) this.aViewData.CopyTab(nSrcTab, nNewTab);
    else this.aViewData.MoveTab(nSrcTab, nNewTab);
    this.SetTabNo(nNewTab, true);
    return true;
  }

  /** ProtectSheet: protects the selected sheets, one undo list action. */
  ProtectSheet(nTab: SCTAB, rProtect: ScTableProtection): void {
    if (nTab === TABLEID_DOC) return;

    const rMark = this.aViewData.GetMarkData();
    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const rFunc = pDocSh.GetDocFunc();
    const bUndo = rDoc.IsUndoEnabled();

    //  modifying several tabs is handled here

    if (bUndo) {
      const aUndo = 'Protect sheet'; // STR_UNDO_PROTECT_TAB
      pDocSh.GetUndoManager().EnterListAction(aUndo, aUndo, 0);
    }

    for (const rTab of rMark) rFunc.ProtectSheet(rTab, rProtect);

    if (bUndo) pDocSh.GetUndoManager().LeaveListAction();
  }

  /** ProtectDoc: protects the document's structure. */
  ProtectDoc(rPassword: string): void {
    const pDocSh = this.aViewData.GetDocShell();
    const rFunc = pDocSh.GetDocFunc();

    rFunc.Protect(TABLEID_DOC, rPassword);
  }

  /** Unprotect: the document (TABLEID_DOC) or the selected sheets; whether anything changed. */
  Unprotect(nTab: SCTAB, rPassword: string): boolean {
    const rMark = this.aViewData.GetMarkData();
    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const rFunc = pDocSh.GetDocFunc();
    let bChanged = false;
    const bUndo = rDoc.IsUndoEnabled();

    if (nTab === TABLEID_DOC || rMark.GetSelectCount() <= 1) {
      bChanged = rFunc.Unprotect(nTab, rPassword, false);
    } else {
      //  modifying several tabs is handled here

      if (bUndo) {
        const aUndo = 'Unprotect sheet'; // STR_UNDO_UNPROTECT_TAB
        pDocSh.GetUndoManager().EnterListAction(aUndo, aUndo, 0);
      }

      for (const rTab of rMark) {
        if (rFunc.Unprotect(rTab, rPassword, false)) bChanged = true;
      }

      if (bUndo) pDocSh.GetUndoManager().LeaveListAction();
    }

    return bChanged;
  }

  /** SetTabBgColor: the sheet tab's colour (null: automatic). */
  SetTabBgColor(rColor: string | null, nTab: SCTAB): void {
    const rDocSh = this.aViewData.GetDocShell();
    rDocSh.GetDocument().SetTabBgColor(nTab, rColor);
    rDocSh.PostPaintExtras();
    rDocSh.SetDocumentModified();
    this.VisAreaChanged();
  }


  // --- viewfun3.cxx ---

  /** CopyToClip: the selection into a clipboard document (null when the selection cannot be copied). */
  CopyToClip(bCut = false): ScDocument | null {
    const v = this.aViewData;
    const rDoc = v.GetDocument();
    const { eMarkType, rRange } = v.GetSimpleArea();
    if (eMarkType !== ScMarkType.SC_MARK_SIMPLE && eMarkType !== ScMarkType.SC_MARK_SIMPLE_FILTERED) {
      v.GetDocShell().ErrorMessage('This function cannot be used with multiple selections.');
      return null;
    }
    const pClipDoc = new ScDocument(ScDocumentMode.SCDOCMODE_CLIP);
    const aClipParam = new ScClipParam(rRange, bCut);
    const aMark = this.GetFuncMark();
    aMark.SelectOneTable(v.GetTabNo());
    rDoc.CopyToClip(aClipParam, pClipDoc, aMark);
    return pClipDoc;
  }

  /** CutToClip: copied, then deleted (with undo). */
  CutToClip(): ScDocument | null {
    const pClip = this.CopyToClip(true);
    if (!pClip) return null;
    this.DeleteContents(InsertDeleteFlags.ALL & ~InsertDeleteFlags.OBJECTS);
    return pClip;
  }

  /**
   * PasteFromClip: a clipboard document into the selection (or at the cursor, the clip's size),
   * repeated over a larger selection, with undo. nFlags chooses what is pasted (Paste Special).
   */
  PasteFromClip(nFlags: InsertDeleteFlags, pClipDoc: ScDocument, bSkipEmpty = false): boolean {
    const v = this.aViewData;
    const rDoc = v.GetDocument();
    const rDocSh = v.GetDocShell();
    const nTab = v.GetTabNo();
    const { nClipX, nClipY } = pClipDoc.GetClipArea();
    let aDest: ScRange;
    const { eMarkType, rRange } = v.GetSimpleArea();
    const rMark = v.GetMarkData();
    if (eMarkType === ScMarkType.SC_MARK_MULTI) {
      rDocSh.ErrorMessage('This function cannot be used with multiple selections.');
      return false;
    }
    if (rMark.IsMarked() && (rRange.aEnd.Col() - rRange.aStart.Col() + 1) % (nClipX + 1) === 0 && (rRange.aEnd.Row() - rRange.aStart.Row() + 1) % (nClipY + 1) === 0) aDest = rRange.clone();
    else aDest = new ScRange(v.GetCurX(), v.GetCurY(), nTab, Math.min(rDoc.MaxCol(), v.GetCurX() + nClipX), Math.min(rDoc.MaxRow(), v.GetCurY() + nClipY), nTab);

    const aMark = new ScMarkData(rDoc.GetSheetLimits());
    aMark.SelectOneTable(nTab);
    aMark.SetMarkArea(aDest);

    const pUndoDoc = new ScDocument(ScDocumentMode.SCDOCMODE_UNDO);
    pUndoDoc.InitUndo(rDoc, nTab, nTab, true, true);
    rDoc.CopyToDocument(aDest, InsertDeleteFlags.ALL & ~InsertDeleteFlags.OBJECTS, false, pUndoDoc);

    rDoc.CopyFromClip(aDest, aMark, nFlags, null, pClipDoc, true, false, true, bSkipEmpty);

    const pRedoDoc = new ScDocument(ScDocumentMode.SCDOCMODE_UNDO);
    pRedoDoc.InitUndo(rDoc, nTab, nTab, true, true);
    rDoc.CopyToDocument(aDest, InsertDeleteFlags.ALL & ~InsertDeleteFlags.OBJECTS, false, pRedoDoc);
    if (rDoc.IsUndoEnabled()) rDocSh.GetUndoManager().AddUndoAction(new ScUndoPaste(rDocSh, [aDest], aMark, pUndoDoc, pRedoDoc, InsertDeleteFlags.ALL & ~InsertDeleteFlags.OBJECTS));

    if (!rDocSh.AdjustRowHeight(aDest.aStart.Row(), aDest.aEnd.Row(), nTab)) rDocSh.PostPaint(aDest, PaintPartFlags.Grid);
    rDocSh.SetDocumentModified();
    this.MarkRange(aDest, false);
    this.CellContentChanged();
    return true;
  }


  // --- search and replace (viewfun2.cxx) ---

  /**
   * SearchAndReplace: finds the next cell (or all) whose formula or shown value contains the text,
   * from the cursor, by rows, wrapping around the sheet; replaces in the found cell or in all. Returns
   * the number of cells found or replaced (0: nothing).
   */
  SearchAndReplace(rSearch: ScSearchItem): number {
    const v = this.aViewData;
    const rDoc = v.GetDocument();
    const nTab = v.GetTabNo();
    const pTab = rDoc.FetchTable(nTab);
    if (!pTab || !rSearch.aSearch) return 0;
    const norm = (s: string) => (rSearch.bMatchCase ? s : s.toLowerCase());
    const needle = norm(rSearch.aSearch);
    const textOf = (nCol: number, nRow: number) => {
      const aPos = new ScAddress(nCol, nRow, nTab);
      return rSearch.eCellType === 'formulas' ? rDoc.GetInputString(aPos) || (rDoc.GetFormulaCell(aPos)?.GetFormula() ?? '') : rDoc.GetString(aPos);
    };
    const hit = (nCol: number, nRow: number) => {
      const aPos = new ScAddress(nCol, nRow, nTab);
      const text = rSearch.eCellType === 'formulas' && rDoc.GetFormulaCell(aPos) ? rDoc.GetFormula(aPos) : textOf(nCol, nRow);
      return rSearch.bWholeCell ? norm(text) === needle : norm(text).includes(needle);
    };
    // the cells with content, by rows
    const cells: [number, number][] = [];
    for (let nCol = 0; nCol < pTab.GetAllocatedColumnsCount(); nCol++) pTab.FetchColumn(nCol)?.ForEachCell(0, rDoc.MaxRow(), (nRow) => { cells.push([nCol, nRow]); });
    cells.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const found = cells.filter(([c, r]) => hit(c, r));
    if (!found.length) return 0;
    const replaceIn = (nCol: number, nRow: number) => {
      const aPos = new ScAddress(nCol, nRow, nTab);
      const src = rDoc.GetFormulaCell(aPos) ? rDoc.GetFormula(aPos) : rDoc.GetInputString(aPos);
      let out: string;
      if (rSearch.bWholeCell) out = rSearch.aReplace;
      else {
        const re = new RegExp(rSearch.aSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), rSearch.bMatchCase ? 'g' : 'gi');
        out = src.replace(re, () => rSearch.aReplace);
      }
      v.GetDocFunc().EnterData(aPos, out);
    };
    if (rSearch.nCommand === 'FIND_ALL' || rSearch.nCommand === 'REPLACE_ALL') {
      if (rSearch.nCommand === 'REPLACE_ALL') {
        v.GetDocFunc().EnterListAction('Replace');
        for (const [c, r] of found) replaceIn(c, r);
        v.GetDocFunc().EndListAction();
      }
      // the found cells selected
      const aMark = v.GetMarkData();
      this.DoneBlockMode();
      aMark.ResetMark();
      for (const [c, r] of found) aMark.SetMultiMarkArea(new ScRange(c, r, nTab), true);
      aMark.MarkToSimple();
      this.SetCursor(found[0]![0], found[0]![1]);
      this.AlignToCursor(found[0]![0], found[0]![1], ScFollowMode.SC_FOLLOW_JUMP);
      this.SelectionChanged();
      return found.length;
    }
    const nCurX = v.GetCurX(), nCurY = v.GetCurY();
    // REPLACE: the cursor's cell if it is a match, then the next one
    if (rSearch.nCommand === 'REPLACE' && hit(nCurX, nCurY)) replaceIn(nCurX, nCurY);
    const after = (a: [number, number]) => (rSearch.bBackward ? a[1] < nCurY || (a[1] === nCurY && a[0] < nCurX) : a[1] > nCurY || (a[1] === nCurY && a[0] > nCurX));
    const list = rSearch.bBackward ? [...found].reverse() : found;
    const next = list.find(after) ?? list[0]!;
    this.DoneBlockMode();
    v.GetMarkData().ResetMark();
    this.MoveCursorAbs(next[0], next[1], ScFollowMode.SC_FOLLOW_JUMP, false, false);
    this.SelectionChanged();
    return found.length;
  }

  // --- page breaks and print ranges (viewfun2.cxx) ----------------------------------------------

  InsertPageBreak(bColumn: boolean, bRecord = true, pPos: ScAddress | null = null, bSetModified = true): void {
    const nTab = this.aViewData.CurrentTabForData();
    const aCursor = pPos ?? new ScAddress(this.aViewData.GetCurX(), this.aViewData.GetCurY(), nTab);

    const bSuccess = this.aViewData.GetDocShell().GetDocFunc().InsertPageBreak(bColumn, aCursor, bRecord, bSetModified);

    if (bSuccess && bSetModified) this.UpdatePageBreakData(true); // for PageBreak-Mode
  }

  // --- the Detective (viewfun6.cxx) ---

  DetectiveAddPred(): void { this.aViewData.GetDocShell().GetDocFunc().DetectiveAddPred(this.DetectivePos()); }
  DetectiveDelPred(): void { this.aViewData.GetDocShell().GetDocFunc().DetectiveDelPred(this.DetectivePos()); }
  DetectiveAddSucc(): void { this.aViewData.GetDocShell().GetDocFunc().DetectiveAddSucc(this.DetectivePos()); }
  DetectiveDelSucc(): void { this.aViewData.GetDocShell().GetDocFunc().DetectiveDelSucc(this.DetectivePos()); }
  DetectiveAddError(): void { this.aViewData.GetDocShell().GetDocFunc().DetectiveAddError(this.DetectivePos()); }
  DetectiveDelAll(): void { this.aViewData.GetDocShell().GetDocFunc().DetectiveDelAll(this.aViewData.CurrentTabForData()); }
  DetectiveMarkInvalid(): void { this.aViewData.GetDocShell().GetDocFunc().DetectiveMarkInvalid(this.aViewData.CurrentTabForData()); }

  /** lcl_jumpToRange: SID_CURRENTCELL with the existing selection removed. */
  private JumpToRange(rRange: ScRange): void {
    if (rRange.aStart.equals(rRange.aEnd)) {
      this.SetTabNo(rRange.aStart.Tab());
      this.MoveCursorAbs(rRange.aStart.Col(), rRange.aStart.Row(), ScFollowMode.SC_FOLLOW_JUMP, false, false);
    } else this.MarkRange(rRange);
  }

  MarkAndJumpToRanges(rRanges: readonly ScRange[]): void {
    // Collect only those ranges that are on the same sheet as the current
    // cursor.
    const nTab = this.aViewData.CurrentTabForData();
    const aRangesToMark = rRanges.filter((r) => r.aStart.Tab() === nTab);

    if (!aRangesToMark.length) return;

    // Jump to the first range of all precedent ranges.
    this.JumpToRange(aRangesToMark[0]!);

    for (const r of aRangesToMark) this.MarkRange(r, false, true);
  }

  /** The marked ranges, or the cursor's cell. */
  private DetectiveRanges(): ScRangeList {
    const rMarkData = this.aViewData.GetMarkData();
    const aRanges = new ScRangeList();
    if (rMarkData.IsMarked() || rMarkData.IsMultiMarked()) rMarkData.FillRangeListWithMarks(aRanges, false, this.aViewData.CurrentTabForData());
    else aRanges.push_back(new ScRange(this.DetectivePos()));
    return aRanges;
  }

  /** Selects the cells the formulas refer to (a reference to another document is not followed). */
  DetectiveMarkPred(): void {
    const aRefTokens = this.aViewData.GetDocShell().GetDocFunc().DetectiveCollectAllPreds(this.DetectiveRanges());

    if (!aRefTokens.length)
      // No precedents found.  Nothing to do.
      return;

    const aRange = aRefTokens[0]!;
    if (aRange.aStart.Tab() !== this.aViewData.CurrentTabForData()) {
      // The first precedent range is on a different sheet.  Jump to it
      // immediately and forget the rest.
      this.JumpToRange(aRange);
      return;
    }

    this.MarkAndJumpToRanges(aRefTokens);
  }

  /** Selects the formulas that refer to the cells. */
  DetectiveMarkSucc(): void {
    const aRefTokens = this.aViewData.GetDocShell().GetDocFunc().DetectiveCollectAllSuccs(this.DetectiveRanges());

    if (!aRefTokens.length)
      // No dependents found.  Nothing to do.
      return;

    this.MarkAndJumpToRanges(aRefTokens);
  }

  private DetectivePos(): ScAddress { return new ScAddress(this.aViewData.GetCurX(), this.aViewData.GetCurY(), this.aViewData.CurrentTabForData()); }

  DeletePageBreak(bColumn: boolean, bRecord = true, pPos: ScAddress | null = null, bSetModified = true): void {
    const nTab = this.aViewData.CurrentTabForData();
    const aCursor = pPos ?? new ScAddress(this.aViewData.GetCurX(), this.aViewData.GetCurY(), nTab);

    const bSuccess = this.aViewData.GetDocShell().GetDocFunc().RemovePageBreak(bColumn, aCursor, bRecord, bSetModified);

    if (bSuccess && bSetModified) this.UpdatePageBreakData(true); // for PageBreak-Mode
  }

  RemoveManualBreaks(): void {
    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();
    const bUndo = rDoc.IsUndoEnabled();

    if (bUndo) pDocSh.GetUndoManager().AddUndoAction(new ScUndoRemoveBreaks(pDocSh, nTab, rDoc.GetRowManualBreaks(nTab), rDoc.GetColManualBreaks(nTab)));

    rDoc.RemoveManualBreaks(nTab);
    rDoc.UpdatePageBreaks(nTab);

    this.UpdatePageBreakData(true);
    pDocSh.SetDocumentModified();
    pDocSh.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid);
  }

  SetPrintZoom(nScale: number): void {
    const pDocSh = this.aViewData.GetDocShell();
    const nTab = this.aViewData.CurrentTabForData();
    pDocSh.SetPrintZoom(nTab, nScale, 0/*nPages*/);
  }

  /**
   * SetPrintRanges: on all selected sheets, the print ranges (pPrint: ranges separated by ";",
   * null: the selection), or the entire sheet, and the repeated columns and rows (null: unchanged,
   * empty: none), with undo.
   */
  SetPrintRanges(bEntireSheet: boolean, pPrint: string | null, pRepCol: string | null, pRepRow: string | null, bAddPrint: boolean): void {
    //  on all selected tables

    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const rMark = this.aViewData.GetMarkData();
    const bUndo = rDoc.IsUndoEnabled();

    const pOldRanges = rDoc.CreatePrintRangeSaver();

    const aDetails = ScAddressDetails(rDoc.GetAddressConvention(), 0, 0);

    const aTabs = rMark.GetSelectCount() ? [...rMark.GetSelectedTabs()] : [this.aViewData.GetTabNo()];
    for (const nTab of aTabs) {
      const aRange = new ScRange(0, 0, nTab);

      //  print ranges

      if (!bAddPrint) rDoc.ClearPrintRanges(nTab);

      if (bEntireSheet) {
        rDoc.SetPrintEntireSheet(nTab);
      } else if (pPrint !== null) {
        if (pPrint.length) {
          const sep = ';'; // ScCompiler::GetNativeSymbolChar(ocSep)
          for (const aToken of pPrint.split(sep)) {
            const r = new ScRange(0, 0, nTab);
            if (r.ParseAny(aToken.trim(), rDoc, aDetails) & ScRefFlags.VALID) rDoc.AddPrintRange(nTab, r);
          }
        }
      } else { // NULL = use selection (print range is always set), use empty string to delete all ranges
        const { eMarkType, rRange } = this.aViewData.GetSimpleArea();
        if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
          const r = rRange.clone();
          r.aStart.SetTab(nTab); r.aEnd.SetTab(nTab);
          rDoc.AddPrintRange(nTab, r);
        } else if (rMark.IsMultiMarked()) {
          rMark.MarkToMulti();
          const pList = new ScRangeList();
          rMark.FillRangeListWithMarks(pList, false);
          for (let i = 0, n = pList.size(); i < n; ++i) {
            const rR = pList.at(i).clone();
            rR.aStart.SetTab(nTab); rR.aEnd.SetTab(nTab);
            rDoc.AddPrintRange(nTab, rR);
          }
        }
      }

      //  repeat columns

      if (pRepCol !== null) {
        if (!pRepCol.length) rDoc.SetRepeatColRange(nTab, null);
        else if (aRange.ParseAny(pRepCol, rDoc, aDetails) & ScRefFlags.VALID) rDoc.SetRepeatColRange(nTab, aRange.clone());
      }

      //  repeat rows

      if (pRepRow !== null) {
        if (!pRepRow.length) rDoc.SetRepeatRowRange(nTab, null);
        else if (aRange.ParseAny(pRepRow, rDoc, aDetails) & ScRefFlags.VALID) rDoc.SetRepeatRowRange(nTab, aRange.clone());
      }
    }

    //  undo (for all tables)
    if (bUndo) {
      const nCurTab = this.aViewData.CurrentTabForData();
      const pNewRanges = rDoc.CreatePrintRangeSaver();
      pDocSh.GetUndoManager().AddUndoAction(new ScUndoPrintRange(pDocSh, nCurTab, pOldRanges, pNewRanges));
    }

    //  update page breaks

    for (const rTab of aTabs) new ScPrintFunc(null, pDocSh, rTab).UpdatePages();

    this.UpdatePageBreakData(true);
    pDocSh.SetDocumentModified();
    pDocSh.PostPaint(0, 0, 0, rDoc.MaxCol(), rDoc.MaxRow(), Math.max(0, rDoc.GetTableCount() - 1), PaintPartFlags.Grid);
  }

  /** After undo or redo: the view follows the document's sheets and keeps the cursor inside. */
  UpdateAfterUndo(): void {
    const v = this.aViewData;
    const rDoc = v.GetDocument();
    const nCount = rDoc.GetTableCount();
    if (v.GetTabNo() >= nCount) this.SetTabNo(nCount - 1, true);
    v.RecalcPixPos();
    this.AlignToCursor(v.GetCurX(), v.GetCurY(), ScFollowMode.SC_FOLLOW_NONE);
    this.VisAreaChanged();
    this.SelectionChanged();
  }

  // --- named ranges ---------------------------------------------------------------------------

  InsertName(rName: string, rSymbol: string, rType: string): boolean {
    //  Type = P,R,C,F (and combinations)
    //! undo...

    let bOk = false;
    const pDocSh = this.aViewData.GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();
    const pList = rDoc.GetRangeName()!;

    let nType: number = ScRangeDataType.Name;
    const pNewEntry = new ScRangeData(rDoc, rName, rSymbol, new ScAddress(this.aViewData.GetCurX(), this.aViewData.GetCurY(), nTab), nType);
    const aUpType = rType.toUpperCase();
    if (aUpType.indexOf('P') !== -1) nType |= ScRangeDataType.PrintArea;
    if (aUpType.indexOf('R') !== -1) nType |= ScRangeDataType.RowHeader;
    if (aUpType.indexOf('C') !== -1) nType |= ScRangeDataType.ColHeader;
    if (aUpType.indexOf('F') !== -1) nType |= ScRangeDataType.Criteria;
    pNewEntry.AddType(nType);

    if (pNewEntry.GetErrCode() === FormulaError.NONE) { //  text valid?
      const aModificator = new ScDocShellModificator(pDocSh);

      rDoc.PreprocessRangeNameUpdate();

      // input available yet? Then remove beforehand (=change)
      const pData = pList.findByUpperName(rName.toUpperCase());
      if (pData) { // take old Index
        pNewEntry.SetIndex(pData.GetIndex());
        pList.erase(pData);
      }

      // don't delete, insert took ownership, even on failure!
      if (pList.insert(pNewEntry)) bOk = true;

      rDoc.CompileHybridFormula();

      aModificator.SetDocumentModified();
      pDocSh.PostDataChanged();
    }

    return bOk;
  }

  /** CreateNames; fnQueryReplace asks whether to replace an existing name. */
  async CreateNames(nFlags: CreateNameFlags, fnQueryReplace?: (aMessage: string) => Promise<boolean | null>): Promise<void> {
    let bDone = false;
    const { eMarkType, rRange: aRange } = this.aViewData.GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) bDone = await this.aViewData.GetDocFunc().CreateNames(aRange, nFlags, false, -1, fnQueryReplace);

    if (!bDone) this.aViewData.GetDocShell().ErrorMessage(STR_CREATENAME_MARKERR);
  }

  GetCreateNameFlags(): CreateNameFlags {
    let nFlags: number = CreateNameFlags.NONE;

    const { eMarkType, rRange } = this.aViewData.GetSimpleArea();
    const nStartCol = rRange.aStart.Col(), nStartRow = rRange.aStart.Row();
    const nEndCol = rRange.aEnd.Col(), nEndRow = rRange.aEnd.Row();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const rDoc = this.aViewData.GetDocument();
      const nTab = this.aViewData.CurrentTabForData();
      let bOk: boolean;
      let i: SCCOL;
      let j: SCROW;

      bOk = true;
      let nFirstCol = nStartCol;
      let nLastCol = nEndCol;
      if (nStartCol + 1 < nEndCol) { ++nFirstCol; --nLastCol; }
      for (i = nFirstCol; i <= nLastCol && bOk; i++) if (!rDoc.HasStringData(i, nStartRow, nTab)) bOk = false;
      if (bOk) nFlags |= CreateNameFlags.Top;
      else { // Bottom only if not Top
        bOk = true;
        for (i = nFirstCol; i <= nLastCol && bOk; i++) if (!rDoc.HasStringData(i, nEndRow, nTab)) bOk = false;
        if (bOk) nFlags |= CreateNameFlags.Bottom;
      }

      bOk = true;
      let nFirstRow = nStartRow;
      let nLastRow = nEndRow;
      if (nStartRow + 1 < nEndRow) { ++nFirstRow; --nLastRow; }
      for (j = nFirstRow; j <= nLastRow && bOk; j++) if (!rDoc.HasStringData(nStartCol, j, nTab)) bOk = false;
      if (bOk) nFlags |= CreateNameFlags.Left;
      else { // Right only if not Left
        bOk = true;
        for (j = nFirstRow; j <= nLastRow && bOk; j++) if (!rDoc.HasStringData(nEndCol, j, nTab)) bOk = false;
        if (bOk) nFlags |= CreateNameFlags.Right;
      }
    }

    if (nStartCol === nEndCol) nFlags &= ~(CreateNameFlags.Left | CreateNameFlags.Right);
    if (nStartRow === nEndRow) nFlags &= ~(CreateNameFlags.Top | CreateNameFlags.Bottom);

    return nFlags;
  }

  InsertNameList(): void {
    const aPos = new ScAddress(this.aViewData.GetCurX(), this.aViewData.GetCurY(), this.aViewData.CurrentTabForData());
    const pDocSh = this.aViewData.GetDocShell();
    pDocSh.GetDocFunc().InsertNameList(aPos, false);
  }
}

/** SvxSearchItem, reduced: what Find & Replace looks for and does. */
export interface ScSearchItem {
  aSearch: string;
  aReplace: string;
  nCommand: 'FIND' | 'FIND_ALL' | 'REPLACE' | 'REPLACE_ALL';
  bMatchCase: boolean;
  bWholeCell: boolean;
  bBackward: boolean;
  /** SvxSearchCellType: in formulas (the input) or values (the shown text). */
  eCellType: 'formulas' | 'values';
}
