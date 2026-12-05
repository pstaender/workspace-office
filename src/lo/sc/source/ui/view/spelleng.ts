// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/spelleng.hxx reduced
// @upstream sc/source/ui/view/spelleng.cxx reduced
// ScConversionEngineBase and ScSpellingEngine for Tools > Spelling: from the cursor (or A1 of a
// selection) the text cells of the sheet are visited column by column (GetNextSpellingCell),
// within the selection when there is one, and their misspelled words are offered one after the
// other. Reduced: upstream puts each cell into an edit engine whose spell checker the dialog
// drives (EditView::StartSpeller); here the engine finds the misspelled words itself
// (SpellWords, as the SpellCheckContext does) and replaces a word in the cell's text: a string
// cell gets the new string, an edit text cell the paragraph with the word replaced, its attribute
// runs moved. Each replacement is an undo action of its own (upstream collects the session's
// changes into one ScUndoConversion); the cells of other selected sheets are not changed with
// the shown one's, and the question whether to continue at the beginning of the sheet is not
// asked: the check continues there (until the start cell) as if answered Yes.
import { ScAddress, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_EDIT, CELLTYPE_STRING } from '../../../inc/cellvalue.ts';
import { EditTextObject, type EditParagraph } from '../../../../editeng/source/editeng/editobj.ts';
import { LANGUAGE_NONE, type SpellChecker } from '../../../../lingucomponent/source/spellcheck/spell/sspellimp.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import { CellParagraphs, SpellWords } from './spellcheckcontext.ts';
import { ScFollowMode, type ScViewData } from './viewdata.ts';
import type { ScTabView } from './tabview.ts';

/** A misspelled word the dialog shows: its cell, paragraph, position and language. */
export interface ScSpellingError { nCol: SCCOL; nRow: SCROW; nTab: SCTAB; nPara: number; nStart: number; nEnd: number; word: string; lang: string }

/** ScSelectionState's types: no selection (from the cursor), or the marked cells. */
const SC_SELECTTYPE_NONE = 0;
const SC_SELECTTYPE_SHEET = 1;

/** A paragraph with a range of its text replaced; attribute runs after it move, runs over it shrink or grow. */
function ReplaceInParagraph(p: EditParagraph, nStart: number, nEnd: number, rNew: string): EditParagraph {
  const nDelta = rNew.length - (nEnd - nStart);
  return {
    aText: p.aText.slice(0, nStart) + rNew + p.aText.slice(nEnd),
    maCharAttribs: p.maCharAttribs.map((a) => ({
      nStart: a.nStart >= nEnd ? a.nStart + nDelta : a.nStart,
      nEnd: a.nEnd >= nEnd ? a.nEnd + nDelta : Math.min(a.nEnd, nStart + rNew.length),
      aAttribs: { ...a.aAttribs },
    })),
  };
}

/**
 * Replaces a word of a text cell (the spelling dialog's Correct, the spelling popup's suggestion),
 * with undo: a string cell gets the new string, an edit text cell the paragraph changed.
 */
export function ReplaceSpellingWord(rDocShell: ScDocShell, aPos: ScAddress, nPara: number, nStart: number, nEnd: number, rNew: string): void {
  const aCell = rDocShell.GetDocument().GetRefCellValue(aPos);
  const rFunc = rDocShell.GetDocFunc();
  if (aCell.getType() === CELLTYPE_EDIT) {
    const aParas = aCell.getEditText()!.GetParagraphs().map((para, i) => (i === nPara ? ReplaceInParagraph(para, nStart, nEnd, rNew) : para));
    rFunc.SetEditCell(aPos, new EditTextObject(aParas));
  } else if (aCell.getType() === CELLTYPE_STRING) {
    const aParas = CellParagraphs(aCell);
    aParas[nPara] = aParas[nPara]!.slice(0, nStart) + rNew + aParas[nPara]!.slice(nEnd);
    rFunc.SetStringOrEditCell(aPos, aParas.join('\n'));
  }
}

export class ScSpellingEngine {
  private readonly mrView: ScTabView;
  private readonly mrViewData: ScViewData;
  private readonly mrDocShell: ScDocShell;
  private readonly mpSpeller: SpellChecker;
  /** The language of cells without one (Application's language for LANGUAGE_SYSTEM upstream). */
  private readonly mfnDefaultLanguage: () => string;
  private readonly meSelType: number;
  private readonly mnStartTab: SCTAB;
  private mnStartCol: SCCOL;
  private mnStartRow: SCROW;
  private mnCurrCol: SCCOL;
  private mnCurrRow: SCROW;
  /** The position in the current cell after which the next word is looked for. */
  private mnCurrPara = 0;
  private mnCurrPos = 0;
  private mbInitialState = true;
  private mbWrappedInTable = false;
  private mbFinished = false;
  /** The word the dialog shows. */
  private mpCurrent: ScSpellingError | null = null;

  constructor(rView: ScTabView, rDocShell: ScDocShell, pSpeller: SpellChecker, fnDefaultLanguage: () => string) {
    const rViewData = rView.GetViewData();
    this.mrView = rView;
    this.mrViewData = rViewData;
    this.mrDocShell = rDocShell;
    this.mpSpeller = pSpeller;
    this.mfnDefaultLanguage = fnDefaultLanguage;
    // ScSelectionState
    const rMarkData = rViewData.GetMarkData();
    rMarkData.MarkToMulti();
    this.meSelType = rMarkData.IsMultiMarked() ? SC_SELECTTYPE_SHEET : SC_SELECTTYPE_NONE;
    this.mnStartTab = rViewData.CurrentTabForData();
    this.mnStartCol = rViewData.GetCurX();
    this.mnStartRow = rViewData.GetCurY();
    // start with cell A1 in cell/range/multi-selection, will seek to first selected
    if (this.meSelType === SC_SELECTTYPE_SHEET) {
      this.mnStartCol = 0;
      this.mnStartRow = 0;
    }
    this.mnCurrCol = this.mnStartCol;
    this.mnCurrRow = this.mnStartRow;
  }

  IsFinished(): boolean { return this.mbFinished; }
  GetCurrent(): ScSpellingError | null { return this.mpCurrent; }

  /** The language a cell is checked in. */
  private CellLanguage(nCol: SCCOL, nRow: SCROW): string {
    const eLang = this.mrViewData.GetDocument().GetPattern(nCol, nRow, this.mnStartTab).GetItem('ATTR_FONT_LANGUAGE');
    return eLang || this.mfnDefaultLanguage(); // never use SYSTEM for spelling
  }

  /** The first misspelled word of a cell after a position (NeedsConversion, per word). */
  private FindInCell(nCol: SCCOL, nRow: SCROW, nFromPara: number, nFromPos: number): ScSpellingError | null {
    const rDoc = this.mrViewData.GetDocument();
    const aCell = rDoc.GetRefCellValue(new ScAddress(nCol, nRow, this.mnStartTab));
    if (aCell.getType() !== CELLTYPE_STRING && aCell.getType() !== CELLTYPE_EDIT) return null;
    const lang = this.CellLanguage(nCol, nRow);
    if (lang === LANGUAGE_NONE) return null;
    const aParas = CellParagraphs(aCell);
    for (let nPara = nFromPara; nPara < aParas.length; nPara++) {
      for (const w of SpellWords(aParas[nPara]!)) {
        if (nPara === nFromPara && w.start < nFromPos) continue;
        if (this.mpSpeller.isValid(w.word, lang) === false) return { nCol, nRow, nTab: this.mnStartTab, nPara, nStart: w.start, nEnd: w.end, word: w.word, lang };
      }
    }
    return null;
  }

  /**
   * The next misspelled word: in the current cell after the last one, else in the next cell
   * (FindNextConversionCell); null when the sheet is done. The cursor moves to its cell.
   */
  FindNext(): ScSpellingError | null {
    if (this.mbFinished) return null;
    if (!this.mbInitialState) {
      const pErr = this.FindInCell(this.mnCurrCol, this.mnCurrRow, this.mnCurrPara, this.mnCurrPos);
      if (pErr) return this.Found(pErr);
    }
    return this.FindNextConversionCell();
  }

  private Found(pErr: ScSpellingError): ScSpellingError {
    this.mpCurrent = pErr;
    this.mnCurrCol = pErr.nCol;
    this.mnCurrRow = pErr.nRow;
    this.mnCurrPara = pErr.nPara;
    this.mnCurrPos = pErr.nEnd;
    return pErr;
  }

  private FindNextConversionCell(): ScSpellingError | null {
    const rDoc = this.mrViewData.GetDocument();
    const rMark = this.mrViewData.GetMarkData();

    let nNewCol = this.mnCurrCol;
    let nNewRow = this.mnCurrRow;

    if (this.mbInitialState) {
      /*  On very first call, decrement row to let GetNextSpellingCell() find
          the first cell of current range. */
      this.mbInitialState = false;
      --nNewRow;
    }

    const bSheetSel = this.meSelType === SC_SELECTTYPE_SHEET;
    let bLoop = true;
    let pFound: ScSpellingError | null = null;
    while (bLoop && !pFound) {
      const r = rDoc.GetNextSpellingCell(nNewCol, nNewRow, this.mnStartTab, bSheetSel, rMark);
      bLoop = r.bFound;
      nNewCol = r.rCol;
      nNewRow = r.rRow;
      if (bLoop) {
        if (this.mbWrappedInTable && (nNewCol > this.mnStartCol || (nNewCol === this.mnStartCol && nNewRow >= this.mnStartRow))) {
          bLoop = false;
          this.mbFinished = true;
        } else if (nNewCol >= rDoc.GetAllocatedColumnsCount(this.mnStartTab)) {
          // no more cells in the sheet - try to restart at top of sheet

          if (bSheetSel || (this.mnStartCol === 0 && this.mnStartRow === 0)) {
            // conversion started at cell A1 or in selection, do not query to restart at top
            bLoop = false;
            this.mbFinished = true;
          } else {
            // conversion started anywhere but in cell A1: restart (ShowTableWrapDialog answered Yes)
            nNewRow = rDoc.MaxRow() + 2;
            this.mbWrappedInTable = true;
          }
        } else {
          pFound = this.FindInCell(nNewCol, nNewRow, 0, 0);
        }
      }
    }

    if (pFound) {
      this.mrView.AlignToCursor(nNewCol, nNewRow, ScFollowMode.SC_FOLLOW_JUMP);
      this.mrView.SetCursor(nNewCol, nNewRow, true);
      return this.Found(pFound);
    }
    this.mpCurrent = null;
    return null;
  }

  /** Replaces the shown word in its cell (with undo); the check goes on after the new word. */
  Replace(rNew: string): void {
    const p = this.mpCurrent;
    if (!p) return;
    ReplaceSpellingWord(this.mrDocShell, new ScAddress(p.nCol, p.nRow, p.nTab), p.nPara, p.nStart, p.nEnd, rNew);
    this.mnCurrPos = p.nStart + rNew.length;
  }
}
