// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/document.hxx reduced
// @upstream sc/source/core/data/document.cxx reduced
// @upstream sc/source/core/data/documen2.cxx reduced
// @upstream sc/source/core/data/documen3.cxx reduced
// @upstream sc/source/core/data/documen4.cxx reduced
// @upstream sc/source/core/data/documen7.cxx reduced
// @upstream sc/source/core/data/documen8.cxx reduced
// @upstream sc/source/core/data/documen9.cxx partial
// @upstream sc/source/core/data/document10.cxx partial
// ScDocument: a spreadsheet: sheets (ScTable), named expressions, cell styles, options, and the
// recalculation machinery (the formula track, listeners and broadcasts, AutoCalc, hard recalc).
// A document can be a clipboard or undo document (SCDOCMODE_CLIP / SCDOCMODE_UNDO) holding
// copies of cells. Kept: cells and attributes, sheets (insert, delete, rename, move, copy),
// inserting and deleting rows, columns and cells with reference updates, merges, widths and
// heights, copying to and from clip and undo documents, array formulas, page breaks and the
// print area (IsPrintEmpty from documen9.cxx), the drawing layer (documen9.cxx: InitDrawLayer, its pages
// following the sheets, its objects in the print area, DeleteObjectsInArea; GetRange and GetMMRect
// from documen3.cxx). Left out: charts, pivot tables, database ranges, conditional formats, validation, change
// tracking, scenarios, external links, DDE, sheet protection passwords, the
// edit engine and the threaded/grouped calculation.
import type { Theme } from '../../../../docmodel/source/theme/Theme.ts';
import { EditTextObject } from '../../../../editeng/source/editeng/editobj.ts';
import { ScChart2DataSequence } from '../../ui/unoobj/chart2uno.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { FormulaCompiler } from '../../../../formula/source/core/api/FormulaCompiler.ts';
import { ocBad, ocClose, ocColRowName, ocMatRef, ocName, ocOpen, ocSep, ocTableOp } from '../../../../include/formula/opcode.ts';
import { GetStandardFormat as NFGetStandardFormat, IsNumberFormat, type SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import { approxFloor } from '../../../../sal/rtl/math.ts';
import { MAXTAB, SC_TABSTART_NONE, ScAddress, ScRange, ScRefAddress, ValidTab, type SCCOL, type SCROW, type SCSIZE, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_EDIT, CELLTYPE_FORMULA, CELLTYPE_NONE, CELLTYPE_STRING, CELLTYPE_VALUE, ScCellValue, ScRefCellValue, type CellType, type ScCellData } from '../../../inc/cellvalue.ts';
import { ScCellIterator } from './dociter.ts';
import { TransliterateText } from '../../../../editeng/source/editeng/impedit4.ts';
import { transliterate, type TransliterationFlags } from '../../../../i18npool/source/transliteration/transliteration_body.ts';
import { TableValues } from '../../../inc/cellvalues.ts';
import { ScTabOpMode, type ScConsolidateParam, type ScGoalSeekSettings, type ScTabOpParam } from '../../../inc/paramisc.ts';
import type { ScInterpreterTableOpParams } from '../../../inc/tabopparams.ts';
import { ScDocOptions } from '../../../inc/docoptio.ts';
import { EditAction, FillCmd, FillDateCmd, FillDir, HasAttrFlags, InsertDeleteFlags, ScBreakType, ScGlobal, ScPasteFunc, ScQueryConnect, type ScDirection } from '../../../inc/global.ts';
import type { TextMeasurer } from '../../../../vcl/source/outdev/text.ts';
import { ScPrintRangeSaver } from '../../../inc/prnsave.ts';
import { ScDBCollection, ScDBData, ScDBDataPortion, STR_DB_LOCAL_NONAME } from '../tool/dbdata.ts';
import { ScDetOpList, type ScDetOpData } from '../../../inc/detdata.ts';
import { ScTypedStrData, type ScFilterEntries } from '../../../inc/filterentries.ts';
import { ScValidationDataList, type ScValidationData } from './validat.ts';
import type { ScConditionalFormat, ScConditionalFormatList } from './conditio.ts';
import type { ScQueryParam } from '../../../inc/queryparam.ts';
import type { ScSubTotalParam } from '../../../inc/subtotalparam.ts';
import type { ReorderParam, ScSortParam } from '../../../inc/sortparam.ts';
import type { ScMarkData } from '../../../inc/markdata.ts';
import { CellAttributeHelper, ScPatternAttr, type ScStyleUse } from '../../../inc/patattr.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { ScDocProtection, type ScTableProtection } from '../../../inc/tabprotection.ts';
import { RefUpdateContext, RefUpdateDeleteTabContext, RefUpdateInsertTabContext, RefUpdateMoveTabContext, UpdateRefMode } from '../../../inc/refupdatecontext.ts';
import { ScMF, type ScItemId, type ScItems, type ScItemSet, type SvxBoxInfoItem, type SvxBoxItem } from '../../../inc/scitems.ts';
import { ScSheetLimits } from '../../../inc/sheetlimits.ts';
import { ScStyleSheetPool, STR_STYLENAME_STANDARD } from '../../../inc/stlpool.ts';
import { SfxStyleFamily, type ScStyleSheet } from '../../../inc/stlsheet.ts';
import { ScSetStringParam, TextFormatPolicy } from '../../../inc/stringutil.ts';
import { ScSingleRefData } from '../../../inc/refdata.ts';
import { ScRangeName } from '../tool/rangenam.ts';
import { ScTokenArray } from '../tool/token.ts';
import { ScBroadcastAreaSlotMachine, type ScListener } from './bcaslot.ts';
import { CommentCaptionState, ScPostIt, type NoteEntry } from './postit.ts';
import { ScFormulaCell, ScMatrixMode, ScRecursionHelper } from './formulacell.ts';
import { ScDPCollection, type ScDPObject } from './dpobject.ts';
import type { ScOutlineTable } from './olinetab.ts';
import type { ScEditDataArray } from '../../../inc/editdataarray.ts';
import { ScTable } from './table.ts';
import { ScDrawLayer, convertMm100ToTwip, convertTwipToMm100 } from './drwlayer.ts';
import { Rectangle } from '../../../../tools/source/generic/gen.ts';
import './table3.ts';
import './table4.ts';
import './table5.ts';

export const ScDocumentMode = { SCDOCMODE_DOCUMENT: 0, SCDOCMODE_CLIP: 1, SCDOCMODE_UNDO: 2, SCDOCMODE_FUNCTIONACCESS: 3 } as const;
export type ScDocumentMode = (typeof ScDocumentMode)[keyof typeof ScDocumentMode];

/** ScHardRecalcState */
export const HardRecalcState = { OFF: 0, TEMPORARY: 1, ETERNAL: 2 } as const;

/** ScClipParam: what a clipboard document holds. */
export class ScClipParam {
  maRanges = new ScRangeList();
  mbCutMode = false;
  /** The direction of a multi-range clip (none, row or column). */
  meDirection: 'Unspecified' | 'Column' | 'Row' = 'Unspecified';
  constructor(rRange?: ScRange, bCutMode = false) {
    if (rRange) this.maRanges.push_back(rRange.clone());
    this.mbCutMode = bCutMode;
  }
  isMultiRange(): boolean { return this.maRanges.size() > 1; }
  /** The bounding range of the copied ranges. */
  getWholeRange(): ScRange { return this.maRanges.Combine(); }
}

/** Sort the entries and remove duplicates (sortAndRemoveDuplicates, documen3.cxx). */
function sortAndRemoveDuplicates(rStrings: ScTypedStrData[], bCaseSens: boolean): void {
  // (Array.prototype.sort is stable)
  rStrings.sort((a, b) => ScTypedStrData.Compare(a, b, bCaseSens));
  let w = 0;
  for (let i = 0; i < rStrings.length; i++) {
    if (w > 0 && ScTypedStrData.Equal(rStrings[w - 1]!, rStrings[i]!, bCaseSens)) continue;
    rStrings[w++] = rStrings[i]!;
  }
  rStrings.length = w;
  if (rStrings.some((rString) => rString.IsHiddenByFilter())) rStrings.sort(ScTypedStrData.CompareHidden);
}

/** STR_GLOBAL_RANGE_NAME: the key of the global names in a range name map. */
export const STR_GLOBAL_RANGE_NAME = '__Global_Range_Name__';

export class ScDocument {
  private mxSheetLimits: ScSheetLimits;
  maTabs: (ScTable | null)[] = [];
  private pRangeName: ScRangeName | null = null;
  private pDBCollection: ScDBCollection | null = null;
  private pDPCollection: ScDPCollection | null = null;
  private pDetOpList: ScDetOpList | null = null;
  private mpDrawLayer: ScDrawLayer | null = null;
  /** SdrModel::getTheme of the draw layer, also without one: the document's theme, null when it has none of its own. */
  private mpTheme: Theme | null = null;
  private pValidationList: ScValidationDataList | null = null;
  /** The document global temporary anonymous database range (mpAnonymousDBData). */
  private mpAnonymousDBData: ScDBData | null = null;
  private mpDocOptions = new ScDocOptions();
  private mxStylePool = new ScStyleSheetPool();
  private mpCellAttributeHelper: CellAttributeHelper;
  private pBASM = new ScBroadcastAreaSlotMachine();
  private maRecursionHelper = new ScRecursionHelper();
  /** The MULTIPLE.OPERATIONS being calculated, the innermost last. */
  m_TableOpList: ScInterpreterTableOpParams[] = [];
  private nInterpreterTableOpLevel = 0; // >0 if in interpreter TableOp
  private readonly bIsClip: boolean;
  private readonly bIsUndo: boolean;
  private bAutoCalc = true;
  private bCalcingAfterLoad = false;
  private bImportingXML = false;
  private pDocProtection: ScDocProtection | null = null;
  private bExpandRefs = false;
  private nNoListening = 0;
  private nInterpretLevel = 0;
  private eHardRecalcState: number = HardRecalcState.OFF;
  private mnRecursionIteration = 0;
  private eGrammar: FormulaGrammar.Grammar = FormulaGrammar.GRAM_NATIVE;
  /** Formula cells whose dirty state still has to be broadcast (the formula track). */
  private maFormulaTrack = new Set<ScFormulaCell>();
  private bInTrackFormulas = false;
  private aClipParam = new ScClipParam();
  /** Volatile cells (RAND, NOW, OFFSET) that recalculate on every change. */
  private maVolatile = new Set<ScFormulaCell>();
  /** The modification counter, for views to repaint. */
  private mnModifyCount = 0;
  /** The calculation date (for TODAY() and NOW()), null for the system time. */
  private maCalcNow: Date | null = null;
  private mbUndoEnabled = true;

  constructor(eMode: ScDocumentMode = ScDocumentMode.SCDOCMODE_DOCUMENT, pSheetLimits?: ScSheetLimits) {
    this.mxSheetLimits = pSheetLimits ?? ScSheetLimits.CreateDefault();
    this.bIsClip = eMode === ScDocumentMode.SCDOCMODE_CLIP;
    this.bIsUndo = eMode === ScDocumentMode.SCDOCMODE_UNDO;
    this.mxStylePool.CreateStandardStyles();
    this.mpCellAttributeHelper = new CellAttributeHelper(this.mxStylePool.GetStandardStyle());
    if (this.bIsClip || this.bIsUndo) this.bAutoCalc = false;
  }

  // --- limits -------------------------------------------------------------------------------------

  setTheme(pTheme: Theme | null): void { this.mpTheme = pTheme; }
  getTheme(): Theme | null { return this.mpTheme; }

  GetSheetLimits(): ScSheetLimits { return this.mxSheetLimits; }
  MaxCol(): SCCOL { return this.mxSheetLimits.mnMaxCol; }
  MaxRow(): SCROW { return this.mxSheetLimits.mnMaxRow; }
  ValidCol(nCol: SCCOL): boolean { return this.mxSheetLimits.ValidCol(nCol); }
  ValidRow(nRow: SCROW): boolean { return this.mxSheetLimits.ValidRow(nRow); }
  ValidColRow(nCol: SCCOL, nRow: SCROW): boolean { return this.mxSheetLimits.ValidColRow(nCol, nRow); }
  ValidColRowTab(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean { return this.mxSheetLimits.ValidColRowTab(nCol, nRow, nTab); }
  ValidAddress(rAddr: ScAddress): boolean { return this.mxSheetLimits.ValidAddress(rAddr); }
  ValidRange(rRange: ScRange): boolean { return this.mxSheetLimits.ValidRange(rRange); }

  getCellAttributeHelper(): CellAttributeHelper { return this.mpCellAttributeHelper; }
  GetStyleSheetPool(): ScStyleSheetPool { return this.mxStylePool; }
  GetDefPattern(): ScPatternAttr { return this.mpCellAttributeHelper.getDefaultCellAttribute(); }

  IsClipboard(): boolean { return this.bIsClip; }
  IsUndo(): boolean { return this.bIsUndo; }
  IsClipOrUndo(): boolean { return this.bIsClip || this.bIsUndo; }
  IsImportingXML(): boolean { return this.bImportingXML; }
  SetImportingXML(b: boolean): void { this.bImportingXML = b; }
  IsCalcingAfterLoad(): boolean { return this.bCalcingAfterLoad; }
  GetNoListening(): boolean { return this.nNoListening > 0; }
  SetNoListening(b: boolean): void { this.nNoListening += b ? 1 : -1; }
  IsExpandRefs(): boolean { return this.bExpandRefs; }
  SetExpandRefs(bVal: boolean): void { this.bExpandRefs = bVal; }
  GetGrammar(): FormulaGrammar.Grammar { return this.eGrammar; }
  SetGrammar(eGram: FormulaGrammar.Grammar): void { this.eGrammar = eGram; }
  GetAddressConvention(): FormulaGrammar.AddressConvention { return FormulaGrammar.CONV_OOO; }
  GetDocOptions(): ScDocOptions { return this.mpDocOptions; }
  SetDocOptions(rOpt: ScDocOptions): void { this.mpDocOptions = rOpt.clone(); }
  /** The modification counter: increases with every change of cells or attributes. */
  GetModifyCount(): number { return this.mnModifyCount; }
  SetModified(): void { this.mnModifyCount++; }
  SetStreamValid(_nTab: SCTAB, _bSet: boolean): void { this.mnModifyCount++; }

  /** The standard number format code of a type (in the document's language). */
  GetStandardFormat(eType: SvNumFormatType): string { return NFGetStandardFormat(eType, 'en-US'); }

  /** The current date and time for TODAY() and NOW() (a fixed one for tests). */
  GetCalcNow(): Date { return this.maCalcNow ?? new Date(); }
  SetCalcNow(d: Date | null): void { this.maCalcNow = d; }

  // --- sheets -------------------------------------------------------------------------------------

  GetTableCount(): SCTAB { return this.maTabs.length; }
  HasTable(nTab: SCTAB): boolean { return nTab >= 0 && nTab < this.maTabs.length && !!this.maTabs[nTab]; }
  FetchTable(nTab: SCTAB): ScTable | null { return this.HasTable(nTab) ? this.maTabs[nTab]! : null; }

  GetName(nTab: SCTAB): string | undefined { return this.FetchTable(nTab)?.GetName(); }

  /** The index of a sheet by name (case-insensitive), -1 if there is none. */
  GetTable(rName: string): SCTAB {
    const aUpperName = rName.toUpperCase();
    for (let i = 0; i < this.maTabs.length; i++) if (this.maTabs[i] && this.maTabs[i]!.GetName().toUpperCase() === aUpperName) return i;
    return -1;
  }

  GetAllTableNames(): string[] { return this.maTabs.map((t) => (t ? t.GetName() : '')); }

  static ValidTabName(rName: string): boolean {
    if (!rName) return false;
    const nLen = rName.length;
    // Restrict sheet names to what Excel accepts.
    for (let i = 0; i < nLen; ++i) {
      const c = rName[i];
      switch (c) {
        case ':':
        case '\\':
        case '/':
        case '?':
        case '*':
        case '[':
        case ']':
          // these characters are not allowed to match XL's convention.
          return false;
        case '\'':
          if (i === 0 || i === nLen - 1) return false; // single quote is not allowed at the first or last character position.
          break;
      }
    }
    return true;
  }

  ValidNewTabName(rName: string): boolean {
    if (!ScDocument.ValidTabName(rName)) return false;
    return this.GetTable(rName) < 0;
  }

  /** A valid and unused sheet name based on rName ("Sheet4" or "Name_2"). */
  CreateValidTabName(rName: string): string {
    if (!ScDocument.ValidTabName(rName)) {
      // Find new one
      const aStrTable = ScGlobal.GetStandardTabName();
      for (let i = this.GetTableCount() + 1; ; i++) {
        const s = aStrTable + String(i);
        if (this.ValidNewTabName(s)) return s;
      }
    }
    // testing the supplied Name
    if (!this.ValidNewTabName(rName)) {
      let i = 1;
      let aName: string;
      do {
        i++;
        aName = `${rName}_${i}`;
      } while (!this.ValidNewTabName(aName) && i < MAXTAB + 1);
      return aName;
    }
    return rName;
  }

  /** Make a sheet (for new and undo/clip documents). */
  MakeTable(nTab: SCTAB, _bNeedsNameCheck = true): void {
    if (nTab < 0 || nTab > MAXTAB || this.HasTable(nTab)) return;
    // Get Custom prefix (ScDefaultsOptions: "Sheet")
    let aString = ScGlobal.GetStandardTabName() + String(nTab + 1);
    if (_bNeedsNameCheck) aString = this.CreateValidTabName(aString); // no doubles
    while (this.maTabs.length <= nTab) this.maTabs.push(null);
    this.maTabs[nTab] = new ScTable(this, nTab, aString);
  }

  /** Insert a sheet at nPos (SC_TAB_APPEND = after the last). */
  InsertTab(nPos: SCTAB, rName: string, bExternalDocument = false, bUndoDeleteTab = false): boolean {
    void bUndoDeleteTab;
    const nTabCount = this.GetTableCount();
    if (nPos === 0x7fff /* SC_TAB_APPEND */ || nPos > nTabCount) nPos = nTabCount;
    let bValid = ValidTab(nTabCount);
    if (!bExternalDocument) bValid = bValid && this.ValidNewTabName(rName);
    if (!bValid) return false;
    if (nPos >= nTabCount) {
      this.maTabs.push(new ScTable(this, nTabCount, rName));
      if (this.mpDrawLayer) this.mpDrawLayer.ScAddPage(nTabCount);
      return true;
    }
    // insert in between: update references first
    const aRange = new ScRange(0, 0, nPos, this.MaxCol(), this.MaxRow(), MAXTAB);
    this.ClearListeners();
    const aCxt = new RefUpdateInsertTabContext(this, nPos, 1);
    if (this.pRangeName) this.pRangeName.UpdateInsertTab(aCxt);
    this.pDBCollection?.UpdateReference(UpdateRefMode.URM_INSDEL, 0, 0, nPos, this.MaxCol(), this.MaxRow(), MAXTAB, 0, 0, 1);
    this.pDPCollection?.UpdateReference(UpdateRefMode.URM_INSDEL, aRange, 0, 0, 1);
    this.pDetOpList?.UpdateReference(this, UpdateRefMode.URM_INSDEL, aRange, 0, 0, 1);
    for (const t of this.maTabs) t?.UpdateInsertTab(aCxt);
    this.maTabs.splice(nPos, 0, new ScTable(this, nPos, rName));
    for (let i = 0; i < this.maTabs.length; i++) this.maTabs[i]?.SetTab(i);
    if (this.mpDrawLayer) this.mpDrawLayer.ScAddPage(nPos);
    this.UpdateAnonymousDBTabs();
    this.StartAllListeners();
    this.SetAllFormulasDirty();
    return true;
  }

  /** Insert several sheets (InsertTabs). */
  InsertTabs(nPos: SCTAB, rNames: readonly string[]): boolean {
    let nP = nPos;
    for (const n of rNames) {
      if (!this.InsertTab(nP, n)) return false;
      if (nP !== 0x7fff) nP++;
    }
    return true;
  }

  DeleteTab(nTab: SCTAB): boolean {
    if (!this.HasTable(nTab) || this.GetTableCount() <= 1) return false;
    this.ClearListeners();
    const aCxt = new RefUpdateDeleteTabContext(this, nTab, 1);
    // a formula on the deleted sheet goes away with it
    for (const f of this.maTabs[nTab]!.FormulaCells()) this.RemoveFromFormulaTree(f);
    if (this.pRangeName) this.pRangeName.UpdateDeleteTab(aCxt);
    if (this.pDBCollection) {
      this.pDBCollection.DeleteOnTab(nTab);
      this.pDBCollection.UpdateReference(UpdateRefMode.URM_INSDEL, 0, 0, nTab + 1, this.MaxCol(), this.MaxRow(), MAXTAB, 0, 0, -1);
    }
    if (this.pDPCollection) {
      this.pDPCollection.DeleteOnTab(nTab);
      this.pDPCollection.UpdateReference(UpdateRefMode.URM_INSDEL, new ScRange(0, 0, nTab + 1, this.MaxCol(), this.MaxRow(), MAXTAB), 0, 0, -1);
    }
    if (this.pDetOpList) {
      this.pDetOpList.DeleteOnTab(nTab);
      this.pDetOpList.UpdateReference(this, UpdateRefMode.URM_INSDEL, new ScRange(0, 0, nTab + 1, this.MaxCol(), this.MaxRow(), MAXTAB), 0, 0, -1);
    }
    for (let i = 0; i < this.maTabs.length; i++) if (i !== nTab) this.maTabs[i]?.UpdateDeleteTab(aCxt);
    this.maTabs.splice(nTab, 1);
    for (let i = 0; i < this.maTabs.length; i++) this.maTabs[i]?.SetTab(i);
    if (this.mpDrawLayer) this.mpDrawLayer.ScRemovePage(nTab);
    this.UpdateAnonymousDBTabs();
    this.StartAllListeners();
    this.SetAllFormulasDirty();
    return true;
  }

  DeleteTabs(nTab: SCTAB, nSheets: SCTAB): boolean {
    let b = true;
    for (let i = 0; i < nSheets; i++) b = this.DeleteTab(nTab) && b;
    return b;
  }

  RenameTab(nTab: SCTAB, rName: string, bExternalDocument = false): boolean {
    let bValid = false;
    if (this.HasTable(nTab)) {
      if (bExternalDocument) bValid = true; // composed name
      else bValid = ScDocument.ValidTabName(rName);
      for (let i = 0; i < this.maTabs.length && bValid; i++) {
        if (this.maTabs[i] && i !== nTab && this.maTabs[i]!.GetName().toUpperCase() === rName.toUpperCase()) bValid = false;
      }
      if (bValid) {
        this.maTabs[nTab]!.SetName(rName);
        this.SetModified();
      }
    }
    return bValid;
  }

  /** Move a sheet from nOldPos to nNewPos (MoveTab). */
  MoveTab(nOldPos: SCTAB, nNewPos: SCTAB): boolean {
    if (nOldPos === nNewPos) return false;
    const nTabCount = this.GetTableCount();
    if (nTabCount < 2) return false;
    if (nNewPos === 0x7fff || nNewPos >= nTabCount) nNewPos = nTabCount - 1;
    if (!this.HasTable(nOldPos) || nOldPos === nNewPos) return false;
    this.ClearListeners();
    const aCxt = new RefUpdateMoveTabContext(this, nOldPos, nNewPos);
    if (this.pRangeName) this.pRangeName.UpdateMoveTab(aCxt);
    this.pDBCollection?.UpdateMoveTab(nOldPos, nNewPos);
    this.pDPCollection?.UpdateReference(UpdateRefMode.URM_REORDER, new ScRange(0, 0, nOldPos, this.MaxCol(), this.MaxRow(), nOldPos), 0, 0, nNewPos - nOldPos);
    this.pDetOpList?.UpdateReference(this, UpdateRefMode.URM_REORDER, new ScRange(0, 0, nOldPos, this.MaxCol(), this.MaxRow(), nOldPos), 0, 0, nNewPos - nOldPos);
    const aMoved = this.maTabs.splice(nOldPos, 1)[0]!;
    this.maTabs.splice(nNewPos, 0, aMoved);
    for (let i = 0; i < this.maTabs.length; i++) this.maTabs[i]?.UpdateMoveTab(aCxt, i);
    if (this.mpDrawLayer) this.mpDrawLayer.ScMovePage(nOldPos, nNewPos);
    this.UpdateAnonymousDBTabs();
    this.StartAllListeners();
    this.SetAllFormulasDirty();
    return true;
  }

  /** Copy a sheet to nNewPos (CopyTab): cells, attributes, widths and heights; formulas keep
      their references, with relative sheet references to the source sheet pointing to the copy. */
  CopyTab(nOldPos: SCTAB, nNewPos: SCTAB, rNewName?: string): boolean {
    if (!this.HasTable(nOldPos)) return false;
    const nTabCount = this.GetTableCount();
    if (nNewPos === 0x7fff || nNewPos >= nTabCount) nNewPos = nTabCount;
    const aName = rNewName && this.ValidNewTabName(rNewName) ? rNewName : this.CreateValidTabName(`${this.maTabs[nOldPos]!.GetName()}_2`);
    if (!this.InsertTab(nNewPos, aName)) return false;
    if (nNewPos <= nOldPos) nOldPos++;
    const pSrc = this.maTabs[nOldPos]!;
    const pDest = this.maTabs[nNewPos]!;
    pSrc.CopyToTable(0, 0, this.MaxCol(), this.MaxRow(), InsertDeleteFlags.ALL, pDest, true);
    pDest.SetTabBgColor(pSrc.GetTabBgColor());
    pDest.SetVisible(pSrc.IsVisible());
    pDest.SetPageStyle(pSrc.GetPageStyle());
    if (this.mpDrawLayer) this.mpDrawLayer.ScCopyPage(nOldPos, nNewPos);
    this.pDPCollection?.CopyToTab(nOldPos, nNewPos);
    // sheet-local names
    if (pSrc.HasRangeName()) pDest.SetRangeName(pSrc.GetRangeName().clone(this));
    // formulas of the copy: relative sheet references move with the sheet
    for (const f of pDest.FormulaCells()) {
      const aOldPos = new ScAddress(f.aPos.Col(), f.aPos.Row(), nOldPos);
      f.pCode.AdjustReferenceOnMovedOriginIfOtherSheet(aOldPos, f.aPos);
      f.StartListeningTo(this);
      f.SetDirtyVar();
      this.PutInFormulaTree(f);
    }
    if (this.GetAutoCalc()) this.CalcFormulaTree();
    return true;
  }

  /**
   * TransferTab (documen2.cxx): a sheet of another document into this one, inserted (bInsertNew)
   * or replacing the sheet at nDestPos. Reduced: the source's names are not copied (CopyUsedNames),
   * and in place of UpdateReference/TestTabRefAbs the formulas are compiled again from their text
   * in this document, so references to other sheets of the source go to the sheets of the same
   * name here (upstream makes them external references to the source file); drawing objects and
   * scenarios are left out.
   */
  TransferTab(rSrcDoc: ScDocument, nSrcPos: SCTAB, nDestPos: SCTAB, bInsertNew = true, bResultsOnly = false): boolean {
    const bRetVal = true;

    let bValid = true;
    if (bInsertNew) {
      // re-insert
      const aName = this.CreateValidTabName(rSrcDoc.GetName(nSrcPos) ?? '');
      bValid = this.InsertTab(nDestPos, aName);

      // Copy the RTL settings
      if (bValid) this.maTabs[nDestPos]!.SetLayoutRTL(rSrcDoc.maTabs[nSrcPos]!.IsLayoutRTL());
    } else {
      // replace existing tables
      const pTable = this.FetchTable(nDestPos);
      if (pTable) pTable.DeleteArea(0, 0, this.MaxCol(), this.MaxRow(), InsertDeleteFlags.ALL);
      else bValid = false;
    }

    if (bValid) {
      const bOldAutoCalc = this.GetAutoCalc();
      this.SetAutoCalc(false); // avoid repeated calculations
      this.SetNoListening(true);

      nDestPos = Math.min(nDestPos, this.GetTableCount() - 1);
      const pSrcTab = rSrcDoc.maTabs[nSrcPos]!;
      const pDestTab = this.maTabs[nDestPos]!;
      pSrcTab.CopyToTable(0, 0, this.MaxCol(), this.MaxRow(), bResultsOnly ? InsertDeleteFlags.ALL & ~InsertDeleteFlags.FORMULA : InsertDeleteFlags.ALL, pDestTab, /*bColRowFlags*/ true);
      pDestTab.SetTabBgColor(pSrcTab.GetTabBgColor());

      // tdf#66613 - copy existing print ranges and col/row repetitions
      const aRepeatColRange = pSrcTab.GetRepeatColRange();
      if (aRepeatColRange) {
        const r = aRepeatColRange.clone();
        r.aStart.SetTab(nDestPos);
        r.aEnd.SetTab(nDestPos);
        pDestTab.SetRepeatColRange(r);
      }
      const aRepeatRowRange = pSrcTab.GetRepeatRowRange();
      if (aRepeatRowRange) {
        const r = aRepeatRowRange.clone();
        r.aStart.SetTab(nDestPos);
        r.aEnd.SetTab(nDestPos);
        pDestTab.SetRepeatRowRange(r);
      }

      if (pSrcTab.IsPrintEntireSheet()) pDestTab.SetPrintEntireSheet();
      else {
        // tdf#157897 - clear print ranges before adding additional ones
        pDestTab.ClearPrintRanges();
        const nPrintRangeCount = pSrcTab.GetPrintRangeCount();
        for (let nPos = 0; nPos < nPrintRangeCount; nPos++) {
          // Adjust the tab for the print range at the new position
          const aSrcPrintRange = pSrcTab.GetPrintRange(nPos)!.clone();
          aSrcPrintRange.aStart.SetTab(nDestPos);
          aSrcPrintRange.aEnd.SetTab(nDestPos);
          pDestTab.AddPrintRange(aSrcPrintRange);
        }
      }

      if (!bResultsOnly) {
        // (UpdateReference with URM_COPY, TestTabRefAbs and CompileAll): compile the formulas
        // again from the source's text
        for (const f of pDestTab.FormulaCells()) {
          const aText = rSrcDoc.GetFormula(f.aPos.Col(), f.aPos.Row(), nSrcPos);
          f.Compile(aText, true);
        }
      }

      this.SetNoListening(false);
      if (!bResultsOnly) {
        for (const f of pDestTab.FormulaCells()) f.StartListeningTo(this);
      }
      this.SetDirty(new ScRange(0, 0, nDestPos, this.MaxCol(), this.MaxRow(), nDestPos), false);

      this.SetAutoCalc(bOldAutoCalc);
    } else return false;

    return bRetVal;
  }

  IsVisible(nTab: SCTAB): boolean { return this.FetchTable(nTab)?.IsVisible() ?? false; }
  SetVisible(nTab: SCTAB, bVisible: boolean): void { this.FetchTable(nTab)?.SetVisible(bVisible); }
  GetTabBgColor(nTab: SCTAB): string | null { return this.FetchTable(nTab)?.GetTabBgColor() ?? null; }
  SetTabBgColor(nTab: SCTAB, rColor: string | null): void { this.FetchTable(nTab)?.SetTabBgColor(rColor); }
  IsLayoutRTL(nTab: SCTAB): boolean { return this.FetchTable(nTab)?.IsLayoutRTL() ?? false; }
  SetLayoutRTL(nTab: SCTAB, bRTL: boolean): void { this.FetchTable(nTab)?.SetLayoutRTL(bRTL); }
  SetPageStyle(nTab: SCTAB, rName: string): void { this.FetchTable(nTab)?.SetPageStyle(rName); }
  GetPageStyle(nTab: SCTAB): string { return this.FetchTable(nTab)?.GetPageStyle() ?? ''; }
  GetPrintRangeCount(nTab: SCTAB): number { return this.FetchTable(nTab)?.GetPrintRangeCount() ?? 0; }
  GetPrintRange(nTab: SCTAB, nPos: number): ScRange | null { return this.FetchTable(nTab)?.GetPrintRange(nPos) ?? null; }
  GetRepeatColRange(nTab: SCTAB): ScRange | null { return this.FetchTable(nTab)?.GetRepeatColRange() ?? null; }
  GetRepeatRowRange(nTab: SCTAB): ScRange | null { return this.FetchTable(nTab)?.GetRepeatRowRange() ?? null; }
  ClearPrintRanges(nTab: SCTAB): void { this.FetchTable(nTab)?.ClearPrintRanges(); }
  AddPrintRange(nTab: SCTAB, rNew: ScRange): void { this.FetchTable(nTab)?.AddPrintRange(rNew); }
  SetPrintEntireSheet(nTab: SCTAB): void { this.FetchTable(nTab)?.SetPrintEntireSheet(); }
  IsPrintEntireSheet(nTab: SCTAB): boolean { return this.FetchTable(nTab)?.IsPrintEntireSheet() ?? true; }
  SetRepeatColRange(nTab: SCTAB, oNew: ScRange | null): void { this.FetchTable(nTab)?.SetRepeatColRange(oNew); }
  SetRepeatRowRange(nTab: SCTAB, oNew: ScRange | null): void { this.FetchTable(nTab)?.SetRepeatRowRange(oNew); }
  private mpRefDevice: TextMeasurer | null = null;
  /** GetRefDevice / GetPrinter: what texts are measured with for printing (the application sets
      its canvas measurer; null measures roughly). */
  GetRefDevice(): TextMeasurer | null { return this.mpRefDevice; }
  SetRefDevice(p: TextMeasurer | null): void { this.mpRefDevice = p; }

  IsPageStyleInUse(rStrPageStyle: string): boolean { return this.maTabs.some((p) => p?.GetPageStyle() === rStrPageStyle); }

  /** The sheets with the style get the Default one. Returns them (upstream: whether there were any), for undo. */
  RemovePageStyleInUse(rStyle: string): SCTAB[] {
    const aTabs: SCTAB[] = [];
    const nCount = this.GetTableCount();

    for (let i = 0; i < nCount && this.maTabs[i]; i++) {
      if (this.maTabs[i]!.GetPageStyle() === rStyle) {
        aTabs.push(i);
        this.maTabs[i]!.SetPageStyle(STR_STYLENAME_STANDARD);
      }
    }

    return aTabs;
  }

  RenamePageStyleInUse(rOld: string, rNew: string): boolean {
    let bWasInUse = false;
    const nCount = this.GetTableCount();

    for (let i = 0; i < nCount && this.maTabs[i]; i++) {
      if (this.maTabs[i]!.GetPageStyle() === rOld) {
        bWasInUse = true;
        this.maTabs[i]!.SetPageStyle(rNew);
      }
    }

    return bWasInUse;
  }

  /** Whether any sheet prints (HasPrintRange): an entire sheet or one with print ranges. */
  HasPrintRange(): boolean {
    let bResult = false;
    for (const a of this.maTabs) {
      if (!a) continue;
      bResult = a.IsPrintEntireSheet() || a.GetPrintRangeCount() > 0;
      if (bResult) break;
    }
    return bResult;
  }

  CreatePrintRangeSaver(): ScPrintRangeSaver {
    const nCount = this.GetTableCount();
    const pNew = new ScPrintRangeSaver(nCount);
    for (let i = 0; i < nCount; i++) this.maTabs[i]?.FillPrintSaver(pNew.GetTabData(i));
    return pNew;
  }

  RestorePrintRanges(rSaver: ScPrintRangeSaver): void {
    const nCount = rSaver.GetTabCount();
    const maxIndex = Math.min(nCount, this.GetTableCount());
    for (let i = 0; i < maxIndex; i++) this.maTabs[i]?.RestorePrintRanges(rSaver.GetTabData(i));
  }

  // page breaks (document.cxx)
  InvalidatePageBreaks(nTab: SCTAB): void { this.FetchTable(nTab)?.InvalidatePageBreaks(); }
  UpdatePageBreaks(nTab: SCTAB, pUserArea: ScRange | null = null): void { this.FetchTable(nTab)?.UpdatePageBreaks(pUserArea); }
  RemoveManualBreaks(nTab: SCTAB): void { this.FetchTable(nTab)?.RemoveManualBreaks(); }
  HasManualBreaks(nTab: SCTAB): boolean { return this.FetchTable(nTab)?.HasManualBreaks() ?? false; }
  GetAllRowBreaks(nTab: SCTAB, bPage: boolean, bManual: boolean): SCROW[] { return this.FetchTable(nTab)?.GetAllRowBreaks(bPage, bManual) ?? []; }
  GetAllColBreaks(nTab: SCTAB, bPage: boolean, bManual: boolean): SCCOL[] { return this.FetchTable(nTab)?.GetAllColBreaks(bPage, bManual) ?? []; }
  HasRowBreak(nRow: SCROW, nTab: SCTAB): ScBreakType {
    let nType: ScBreakType = ScBreakType.NONE;
    const pTable = this.FetchTable(nTab);
    if (pTable && this.ValidRow(nRow)) {
      if (pTable.HasRowPageBreak(nRow)) nType |= ScBreakType.Page;
      if (pTable.HasRowManualBreak(nRow)) nType |= ScBreakType.Manual;
    }
    return nType;
  }
  HasColBreak(nCol: SCCOL, nTab: SCTAB): ScBreakType {
    let nType: ScBreakType = ScBreakType.NONE;
    const pTable = this.FetchTable(nTab);
    if (pTable && this.ValidCol(nCol)) {
      if (pTable.HasColPageBreak(nCol)) nType |= ScBreakType.Page;
      if (pTable.HasColManualBreak(nCol)) nType |= ScBreakType.Manual;
    }
    return nType;
  }
  SetRowBreak(nRow: SCROW, nTab: SCTAB, bPage: boolean, bManual: boolean): void { this.FetchTable(nTab)?.SetRowBreak(nRow, bPage, bManual); }
  SetColBreak(nCol: SCCOL, nTab: SCTAB, bPage: boolean, bManual: boolean): void { this.FetchTable(nTab)?.SetColBreak(nCol, bPage, bManual); }
  RemoveRowBreak(nRow: SCROW, nTab: SCTAB, bPage: boolean, bManual: boolean): void { this.FetchTable(nTab)?.RemoveRowBreak(nRow, bPage, bManual); }
  RemoveColBreak(nCol: SCCOL, nTab: SCTAB, bPage: boolean, bManual: boolean): void { this.FetchTable(nTab)?.RemoveColBreak(nCol, bPage, bManual); }
  SetRowManualBreaks(nTab: SCTAB, rBreaks: Iterable<SCROW>): void { this.FetchTable(nTab)?.SetRowManualBreaks(rBreaks); }
  SetColManualBreaks(nTab: SCTAB, rBreaks: Iterable<SCCOL>): void { this.FetchTable(nTab)?.SetColManualBreaks(rBreaks); }
  GetRowManualBreaks(nTab: SCTAB): SCROW[] { return this.FetchTable(nTab)?.GetRowManualBreaks() ?? []; }
  GetColManualBreaks(nTab: SCTAB): SCCOL[] { return this.FetchTable(nTab)?.GetColManualBreaks() ?? []; }
  SetPageSize(nTab: SCTAB, rSize: { Width: number; Height: number }): void { this.FetchTable(nTab)?.SetPageSize(rSize); }
  GetPageSize(nTab: SCTAB): { Width: number; Height: number } { return this.FetchTable(nTab)?.GetPageSize() ?? { Width: 0, Height: 0 }; }
  SetRepeatArea(nTab: SCTAB, nStartCol: SCCOL, nEndCol: SCCOL, nStartRow: SCROW, nEndRow: SCROW): void { this.FetchTable(nTab)?.SetRepeatArea(nStartCol, nEndCol, nStartRow, nEndRow); }

  /** The page numbering restarts after a sheet whose next sheet has another page style with a first page number. */
  NeedPageResetAfterTab(nTab: SCTAB): boolean {
    // The page number count restarts at a sheet, if another template is set at
    // the preceding one (only compare names) and if a pagenumber is specified (not 0)

    if (nTab + 1 < this.GetTableCount() && this.maTabs[nTab] && this.maTabs[nTab + 1]) {
      const rNew = this.maTabs[nTab + 1]!.GetPageStyle();
      if (rNew !== this.maTabs[nTab]!.GetPageStyle()) {
        const pStyle = this.GetStyleSheetPool().Find(rNew, SfxStyleFamily.Page);
        if (pStyle) {
          const nFirst = pStyle.GetItem('ATTR_PAGE_FIRSTPAGENO');
          if (nFirst !== 0) return true; // Page number in new template
        }
      }
    }
    return false;
  }

  GetPrintAreaHor(nTab: SCTAB, nStartRow: SCROW, nEndRow: SCROW): { bFound: boolean; rEndCol: SCCOL } {
    const r = this.FetchTable(nTab)?.GetPrintAreaHor(nStartRow, nEndRow) ?? { bFound: false, rEndCol: 0 };
    if (this.mpDrawLayer && this.HasTable(nTab)) {
      const aDrawRange = new ScRange(0, nStartRow, nTab, this.MaxCol(), nEndRow, nTab);
      if (this.DrawGetPrintArea(aDrawRange, true, false)) {
        if (aDrawRange.aEnd.Col() > r.rEndCol) r.rEndCol = aDrawRange.aEnd.Col();
        r.bFound = true;
      }
    }
    return r;
  }
  GetPrintAreaVer(nTab: SCTAB, nStartCol: SCCOL, nEndCol: SCCOL, bNotes: boolean): { bFound: boolean; rEndRow: SCROW } {
    const r = this.FetchTable(nTab)?.GetPrintAreaVer(nStartCol, nEndCol, bNotes) ?? { bFound: false, rEndRow: 0 };
    if (this.mpDrawLayer && this.HasTable(nTab)) {
      const aDrawRange = new ScRange(nStartCol, 0, nTab, nEndCol, this.MaxRow(), nTab);
      if (this.DrawGetPrintArea(aDrawRange, false, true)) {
        if (aDrawRange.aEnd.Row() > r.rEndRow) r.rEndRow = aDrawRange.aEnd.Row();
        r.bFound = true;
      }
    }
    return r;
  }

  // --- the drawing layer (documen9.cxx) ------------------------------------------------------------

  GetDrawLayer(): ScDrawLayer | null { return this.mpDrawLayer; }

  /** Creates the drawing layer with a page for every sheet (once). */
  InitDrawLayer(): ScDrawLayer {
    if (this.mpDrawLayer) return this.mpDrawLayer;
    this.mpDrawLayer = new ScDrawLayer(this);
    for (let nTab = 0; nTab < this.GetTableCount(); nTab++) this.mpDrawLayer.ScAddPage(nTab); // always add page, with or without the table
    return this.mpDrawLayer;
  }

  /** ScDocument::SetDrawPageSize: the cell anchored objects follow the sheet's widths and heights. */
  SetDrawPageSize(nTab: SCTAB): void { this.mpDrawLayer?.SetPageSize(nTab); }

  DrawGetPrintArea(rRange: ScRange, bSetHor: boolean, bSetVer: boolean): boolean {
    if (!this.mpDrawLayer) return false;
    return this.mpDrawLayer.GetPrintArea(rRange, bSetHor, bSetVer);
  }

  /** Whether a sheet has drawing objects (HasTabDrawObjects isn't upstream's name; documen9.cxx's HasAnyDraw on a whole sheet). */
  HasDrawObjects(nTab: SCTAB): boolean { return (this.mpDrawLayer?.GetPage(nTab)?.GetObjCount() ?? 0) > 0; }

  DeleteObjectsInArea(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, rMark: ScMarkData, bAnchored = false): void {
    if (!this.mpDrawLayer) return;
    for (const nTab of rMark.GetSelectedTabs()) if (this.HasTable(nTab)) this.mpDrawLayer.DeleteObjectsInArea(nTab, nCol1, nRow1, nCol2, nRow2, bAnchored);
  }

  BeginDrawUndo(): void { this.mpDrawLayer?.BeginCalcUndo(); }

  EnsureGraphicNames(): void { this.mpDrawLayer?.EnsureGraphicNames(); }

  /** The cells a rectangle (1/100 mm) covers (GetRange, documen3.cxx). */
  GetRange(nTab: SCTAB, rMMRect: Rectangle, bHiddenAsZero = true): ScRange {
    const pTable = this.FetchTable(nTab);
    if (!pTable) return new ScRange();
    const aPosRect = new Rectangle(convertMm100ToTwip(rMMRect.Left()), convertMm100ToTwip(rMMRect.Top()), convertMm100ToTwip(rMMRect.Right()), convertMm100ToTwip(rMMRect.Bottom()));
    const bEmpty = rMMRect.IsEmpty();

    let nSize = 0;
    let nTwips = aPosRect.Left();
    let nX1 = 0;
    for (;;) {
      const nAdd = pTable.GetColWidth(nX1, bHiddenAsZero);
      if (nSize + nAdd <= nTwips + 1 && nX1 < this.MaxCol()) { nSize += nAdd; ++nX1; } else break;
    }
    let nX2 = nX1;
    if (!bEmpty) {
      nTwips = aPosRect.Right();
      for (;;) {
        const nAdd = pTable.GetColWidth(nX2, bHiddenAsZero);
        if (nSize + nAdd < nTwips && nX2 < this.MaxCol()) { nSize += nAdd; ++nX2; } else break;
      }
    }

    // the rows by runs of equal height (lcl_AddTwipsWhile)
    const addWhile = (rTwips: { v: number }, nStopTwips: number, nRow: SCROW, bLessEq: boolean): SCROW => {
      while (nRow < this.MaxRow()) {
        const rRange = { nStartRow: nRow, nEndRow: nRow };
        const nHeight = pTable.GetRowHeight(nRow, bHiddenAsZero, rRange);
        const pLast = { value: nRow };
        this.RowHidden(nRow, nTab, null, pLast);
        const nEnd = Math.min(rRange.nEndRow, pLast.value, this.MaxRow() - 1);
        const nRows = nEnd - nRow + 1;
        if (!nHeight) { nRow += nRows; continue; }
        const fits = (n: number) => (bLessEq ? rTwips.v + n * nHeight <= nStopTwips : rTwips.v + n * nHeight < nStopTwips);
        if (fits(nRows)) { rTwips.v += nRows * nHeight; nRow += nRows; continue; }
        let n = Math.max(0, Math.floor((nStopTwips - rTwips.v) / nHeight) - 1);
        while (n < nRows && fits(n + 1)) n++;
        rTwips.v += n * nHeight;
        return nRow + n;
      }
      return nRow;
    };
    const aSize = { v: 0 };
    const nY1 = addWhile(aSize, aPosRect.Top() + 1, 0, true);
    let nY2 = nY1;
    if (!bEmpty) nY2 = addWhile(aSize, aPosRect.Bottom(), nY1, false);

    return new ScRange(nX1, nY1, nTab, nX2, nY2, nTab);
  }

  /** The rectangle of a block of cells in 1/100 mm (GetMMRect, documen3.cxx). */
  GetMMRect(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB, bHiddenAsZero = true): Rectangle {
    if (!this.HasTable(nTab)) return new Rectangle(0, 0, 0, 0);
    const nLeft = this.GetColOffset(nStartCol, nTab, bHiddenAsZero);
    const nTop = this.GetRowOffset(nStartRow, nTab, bHiddenAsZero);
    let nRight = nLeft;
    for (let i = nStartCol; i <= nEndCol; i++) nRight += this.GetColWidth(i, nTab, bHiddenAsZero);
    const nBottom = this.GetRowOffset(nEndRow + 1, nTab, bHiddenAsZero);
    return new Rectangle(convertTwipToMm100(nLeft), convertTwipToMm100(nTop), convertTwipToMm100(nRight), convertTwipToMm100(nBottom));
  }
  CreateQueryParam(rRange: ScRange, rQueryParam: ScQueryParam): boolean {
    return this.FetchTable(rRange.aStart.Tab())?.CreateQueryParam(rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row(), rQueryParam) ?? false;
  }

  /** ExtendPrintArea: rEndCol extended to the columns overflowing texts reach (measured with pMeasurer). */
  ExtendPrintArea(pMeasurer: TextMeasurer | null, nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, rEndCol: SCCOL, nEndRow: SCROW): SCCOL {
    void nStartCol;
    return this.FetchTable(nTab)?.ExtendPrintArea(pMeasurer, nStartRow, rEndCol, nEndRow) ?? rEndCol;
  }

  /** IsPrintEmpty (documen9.cxx): whether a page shows nothing (no cells, no borders, no text overflowing into it from the left). */
  /** HasAnyDraw: whether any object is (partly) in rMMRect (to detect blank pages when printing). */
  HasAnyDraw(nTab: SCTAB, rMMRect: Rectangle): boolean {
    //  Are there any objects at all who are (partly) affected by rMMRect?
    //  (To detect blank pages when printing)
    if (!this.mpDrawLayer) return false;
    const pPage = this.mpDrawLayer.GetPage(nTab);
    if (!pPage) return false;
    for (const pObject of pPage) {
      const r = pObject.GetSnapRect();
      // tools::Rectangle::Overlaps
      if (r.Left() <= rMMRect.Right() && rMMRect.Left() <= r.Right() && r.Top() <= rMMRect.Bottom() && rMMRect.Top() <= r.Bottom()) return true;
    }
    return false;
  }

  IsPrintEmpty(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB, bLeftIsEmpty = false, pMeasurer: TextMeasurer | null = null): boolean {
    if (!this.IsBlockEmpty(nStartCol, nStartRow, nEndCol, nEndRow, nTab)) return false;

    if (this.HasAttrib(new ScRange(nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab), HasAttrFlags.Lines))
      // We want to print sheets with borders even if there is no cell content.
      return false;

    const aMMRect = this.GetMMRect(nStartCol, nStartRow, nEndCol, nEndRow, nTab);
    if (this.HasAnyDraw(nTab, aMMRect)) return false;

    if (nStartCol > 0 && !bLeftIsEmpty) {
      // similar to in ScPrintFunc::AdjustPrintArea
      // ExtendPrintArea starting only from the start column of the print area

      let nExtendCol = nStartCol - 1;
      nExtendCol = this.ExtendMerge(0, nStartRow, nExtendCol, nEndRow, nTab).nEndCol; // no Refresh, incl. Attrs
      nExtendCol = this.ExtendPrintArea(pMeasurer, nTab, 0, nStartRow, nExtendCol, nEndRow);
      if (nExtendCol >= nStartCol) return false;
    }

    return true;
  }

  // documen3.cxx
  GetDocProtection(): ScDocProtection | null { return this.pDocProtection; }

  SetDocProtection(pProtect: ScDocProtection | null): void {
    if (pProtect) this.pDocProtection = new ScDocProtection(pProtect);
    else this.pDocProtection = null;
  }

  IsDocProtected(): boolean { return !!this.pDocProtection && this.pDocProtection.isProtected(); }

  IsDocEditable(): boolean {
    // Import into read-only document is possible
    return !this.IsDocProtected();
  }

  IsTabProtected(nTab: SCTAB): boolean { return this.FetchTable(nTab)?.IsProtected() ?? false; }

  GetTabProtection(nTab: SCTAB): ScTableProtection | null { return this.FetchTable(nTab)?.GetProtection() ?? null; }

  SetTabProtection(nTab: SCTAB, pProtect: ScTableProtection | null): void { this.FetchTable(nTab)?.SetProtection(pProtect); }

  CopyTabProtection(nTabSrc: SCTAB, nTabDest: SCTAB): void {
    if (!this.HasTable(nTabSrc) || !this.HasTable(nTabDest)) return;

    this.FetchTable(nTabDest)!.SetProtection(this.FetchTable(nTabSrc)!.GetProtection());
  }

  // document.cxx
  GetUnprotectedCells(rRangeList: ScRangeList, nTab: SCTAB): void { this.FetchTable(nTab)?.GetUnprotectedCells(rRangeList); }

  IsBlockEditable(nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, pOnlyNotBecauseOfMatrix?: { v: boolean } | null, bNoMatrixAtAll = false): boolean {
    const pTable = this.FetchTable(nTab);
    if (pTable) return pTable.IsBlockEditable(nStartCol, nStartRow, nEndCol, nEndRow, pOnlyNotBecauseOfMatrix, bNoMatrixAtAll);

    if (pOnlyNotBecauseOfMatrix) pOnlyNotBecauseOfMatrix.v = false;
    return false;
  }

  IsSelectionEditable(rMark: ScMarkData, pOnlyNotBecauseOfMatrix?: { v: boolean } | null): boolean {
    const aRange = rMark.GetMarkArea();

    let bOk = true;
    let bMatrix = !!pOnlyNotBecauseOfMatrix;
    const nMax = this.GetTableCount();
    for (const rTab of rMark) {
      if (rTab >= nMax) break;

      const pTab = this.FetchTable(rTab);
      if (pTab) {
        if (rMark.IsMarked()) {
          if (!pTab.IsBlockEditable(aRange.aStart.Col(), aRange.aStart.Row(), aRange.aEnd.Col(), aRange.aEnd.Row(), pOnlyNotBecauseOfMatrix)) {
            bOk = false;
            if (pOnlyNotBecauseOfMatrix) bMatrix = pOnlyNotBecauseOfMatrix.v;
          }
        }
        if (rMark.IsMultiMarked()) {
          if (!pTab.IsSelectionEditable(rMark, pOnlyNotBecauseOfMatrix)) {
            bOk = false;
            if (pOnlyNotBecauseOfMatrix) bMatrix = pOnlyNotBecauseOfMatrix.v;
          }
        }
      }

      if (!bOk && !bMatrix) break;
    }

    if (pOnlyNotBecauseOfMatrix) pOnlyNotBecauseOfMatrix.v = !bOk && bMatrix;

    return bOk;
  }

  // document10.cxx
  IsEditActionAllowed(eAction: EditAction, nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW): boolean {
    const pTab = this.FetchTable(nTab);
    if (!pTab) return false;

    return pTab.IsEditActionAllowed(eAction, nStartCol, nStartRow, nEndCol, nEndRow);
  }

  // --- named expressions -------------------------------------------------------------------------

  /** The global names (nTab undefined or -1) or the names of a sheet. */
  GetRangeName(nTab?: SCTAB): ScRangeName | null {
    if (nTab === undefined || nTab < 0) {
      if (!this.pRangeName) this.pRangeName = new ScRangeName();
      return this.pRangeName;
    }
    const t = this.FetchTable(nTab);
    return t ? t.GetRangeName() : null;
  }

  SetRangeName(pNew: ScRangeName | null, nTab = -1): void {
    if (nTab < 0) this.pRangeName = pNew;
    else this.FetchTable(nTab)?.SetRangeName(pNew);
  }

  /** SetAllRangeNames: the global names (STR_GLOBAL_RANGE_NAME) and those of each sheet by its name. */
  SetAllRangeNames(rRangeMap: Map<string, ScRangeName>): void {
    for (const [rName, rRangeName] of rRangeMap) {
      if (rName === STR_GLOBAL_RANGE_NAME) {
        this.pRangeName = null;
        if (!rRangeName.empty()) this.pRangeName = rRangeName.clone(this);
      } else {
        const nTab = this.GetTable(rName);
        if (nTab < 0) continue; // fouled up?
        if (rRangeName.empty()) this.SetRangeName(null, nTab);
        else this.SetRangeName(rRangeName.clone(this), nTab);
      }
    }
  }

  /** GetRangeNameMap: the name lists of every sheet and the global one, created when missing. */
  GetRangeNameMap(): Map<string, ScRangeName> {
    const aRangeNameMap = new Map<string, ScRangeName>();
    for (let i = 0; i < this.GetTableCount(); ++i) {
      const t = this.maTabs[i];
      if (!t) continue;
      const p = t.GetRangeName();
      aRangeNameMap.set(t.GetName(), p);
    }
    if (!this.pRangeName) this.pRangeName = new ScRangeName();
    aRangeNameMap.set(STR_GLOBAL_RANGE_NAME, this.pRangeName);
    return aRangeNameMap;
  }

  // document10.cxx

  PreprocessAllRangeNamesUpdate(rRangeMap: Map<string, ScRangeName>): void {
    // Update all existing names with new names.
    // The prerequisites are that the name dialog preserves ScRangeData index
    // for changes and does not reuse free index slots for new names.
    // ScDocument::SetAllRangeNames() hereafter then will replace the
    // ScRangeName containers of ScRangeData instances with empty
    // ScRangeData::maNewName.
    const aRangeNameMap = this.GetRangeNameMap();
    for (const [rTabName, pOldRangeNames] of aRangeNameMap) {
      const rNewRangeNames = rRangeMap.get(rTabName);
      if (!rNewRangeNames) continue;

      for (const pOldData of pOldRangeNames) {
        const pNewData = rNewRangeNames.findByIndex(pOldData.GetIndex());
        if (pNewData) pOldData.SetNewName(pNewData.GetName());
      }
    }

    this.PreprocessRangeNameUpdate();
  }

  /** PreprocessRangeNameUpdate (ScColumn's, column4.cxx): the formulas with names keep their text
      and lose their tokens, to be compiled again by CompileHybridFormula. */
  PreprocessRangeNameUpdate(): void {
    for (const t of this.maTabs) {
      if (!t) continue;
      for (const pTop of t.FormulaCells()) {
        // RecompileByOpcodeHandler
        const pCode = pTop.GetCode();
        const bRecompile = pCode.HasOpCode(ocBad) || pCode.HasOpCode(ocColRowName) || pCode.HasOpCode(ocName);
        if (!bRecompile) continue;

        // Get the formula string.
        let aFormula = pTop.GetFormula(this.GetGrammar());
        const n = aFormula.length;
        if (pTop.GetMatrixFlag() !== ScMatrixMode.NONE && n > 0) {
          if (aFormula[0] === '{' && aFormula[n - 1] === '}') aFormula = aFormula.slice(1, n - 1);
        }

        pTop.EndListeningTo(this);
        this.RemoveFromFormulaTree(pTop);

        pCode.Clear();
        pTop.SetHybridFormula(aFormula);
      }
    }
  }

  /** CompileHybridFormula (CompileHybridFormulaHandler): the formulas kept as text are compiled
      again. The text is cleared afterwards (upstream's hybrid token is replaced by the next result). */
  CompileHybridFormula(): void {
    for (const t of this.maTabs) {
      if (!t) continue;
      for (const pCell of t.FormulaCells()) {
        const aFormula = pCell.GetHybridFormula();
        if (aFormula) {
          pCell.Compile(aFormula, true, this.GetGrammar());
          pCell.SetHybridFormula('');
          pCell.StartListeningTo(this);
          pCell.SetDirty();
        }
      }
    }
  }

  // --- cells --------------------------------------------------------------------------------------

  /** SetString(col, row, tab, string) or SetString(address, string): returns whether the number
      format was set. */
  SetString(nCol: SCCOL | ScAddress, nRow: SCROW | string, nTab?: SCTAB | ScSetStringParam | null, rString?: string, pParam?: ScSetStringParam | null): boolean {
    if (nCol instanceof ScAddress) return this.SetString(nCol.Col(), nCol.Row(), nCol.Tab(), nRow as string, nTab as ScSetStringParam | null);
    const t = this.FetchTable(nTab as SCTAB);
    if (!t) return false;
    const b = t.SetString(nCol, nRow as SCROW, nTab as SCTAB, rString!, pParam);
    this.SetModified();
    return b;
  }

  SetValue(nCol: SCCOL | ScAddress, nRow: SCROW | number, nTab?: SCTAB, rVal?: number): void {
    if (nCol instanceof ScAddress) { this.SetValue(nCol.Col(), nCol.Row(), nCol.Tab(), nRow); return; }
    this.FetchTable(nTab!)?.SetValue(nCol, nRow, rVal!);
    this.SetModified();
  }

  /** Set a string without interpreting it. */
  SetRawString(rPos: ScAddress, rStr: string): void {
    this.FetchTable(rPos.Tab())?.SetRawString(rPos.Col(), rPos.Row(), rStr);
    this.SetModified();
  }

  SetEditText(rPos: ScAddress, pEditText: EditTextObject): boolean {
    const t = this.FetchTable(rPos.Tab());
    if (!t) return false;
    this.SetModified();
    return t.SetEditText(rPos.Col(), rPos.Row(), pEditText);
  }

  /**
   * documen8.cxx's TransliterateText: the texts of the marked cells (formulas and numbers stay).
   * Reduced: every text goes through the edit engine's transliteration, which gives the same text
   * as the wrapper, in English; texts with fields are left as they are.
   */
  TransliterateText(rMultiMark: ScMarkData, nType: TransliterationFlags): void {
    for (const nTab of rMultiMark) {
      for (const rRange of rMultiMark.GetMarkedRangesForTab(nTab)) {
        for (const { aPos } of [...new ScCellIterator(this, rRange).cells()].map((c) => ({ aPos: new ScAddress(c.nCol, c.nRow, c.nTab) }))) {
          const eType = this.GetCellType(aPos);
          if (eType === CELLTYPE_EDIT) {
            const pEdit = this.GetEditText(aPos)!;
            if (pEdit.HasField()) continue;
            let bModified = false;
            const aNew = pEdit.GetParagraphs().map((p) => {
              let aText = p.aText;
              let maCharAttribs = p.maCharAttribs.map((a) => ({ ...a }));
              for (const x of TransliterateText(aText, 0, aText.length, nType)) {
                bModified = true;
                const aOld = aText;
                aText = aText.slice(0, x.nStart) + x.aNewText + aText.slice(x.nStart + x.nLen);
                const nEnd = x.nStart + x.nLen, nDiff = x.aNewText.length - x.nLen;
                if (nDiff) {
                  const map = (n: number) => (n >= nEnd ? n + nDiff : n <= x.nStart ? n : x.nStart + transliterate(nType, aOld.slice(x.nStart, n), 'en').length);
                  maCharAttribs = maCharAttribs.map((a) => ({ ...a, nStart: map(a.nStart), nEnd: map(a.nEnd) })).filter((a) => a.nEnd > a.nStart);
                }
              }
              return { aText, maCharAttribs };
            });
            if (bModified) this.SetEditText(aPos, new EditTextObject(aNew));
          } else if (eType === CELLTYPE_STRING) {
            const aOldStr = this.GetString(aPos.Col(), aPos.Row(), aPos.Tab());
            let aNewStr = aOldStr;
            for (const x of TransliterateText(aOldStr, 0, aOldStr.length, nType)) aNewStr = aNewStr.slice(0, x.nStart) + x.aNewText + aNewStr.slice(x.nStart + x.nLen);
            if (aNewStr !== aOldStr) this.SetRawString(aPos, aNewStr);
          }
        }
      }
    }
  }

  /** Set a text: plain when it has no line break, else an edit text (SetTextCell). */
  SetTextCell(rPos: ScAddress, rStr: string): void {
    if (rStr.includes('\n')) this.SetEditText(rPos, EditTextObject.FromText(rStr));
    else this.SetRawString(rPos, rStr);
  }

  /** Set a formula from a string in a grammar. */
  SetFormula(rPos: ScAddress, rFormula: string, eGram: FormulaGrammar.Grammar = FormulaGrammar.GRAM_DEFAULT): void {
    this.FetchTable(rPos.Tab())?.SetFormula(rPos.Col(), rPos.Row(), rFormula, eGram);
    this.SetModified();
  }

  /** Set an error cell: a formula cell without tokens carrying the error (ScColumn::SetError). */
  SetError(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, nError: FormulaError): void {
    if (!this.ValidRow(nRow)) return;
    const pCell = new ScFormulaCell(this, new ScAddress(nCol, nRow, nTab));
    pCell.SetErrCode(nError);
    this.SetFormulaCell(new ScAddress(nCol, nRow, nTab), pCell);
  }

  /** Set a formula cell (taking ownership). */
  SetFormulaCell(rPos: ScAddress, pCell: ScFormulaCell): ScFormulaCell | null {
    const t = this.FetchTable(rPos.Tab());
    if (!t) return null;
    this.SetModified();
    return t.SetFormulaCell(rPos.Col(), rPos.Row(), pCell);
  }

  /** Set a cell of any kind (a number, string, EditTextObject or ScFormulaCell), undefined deletes. */
  SetCellData(rPos: ScAddress, p: ScCellData | undefined, bBroadcast = true): void {
    this.FetchTable(rPos.Tab())?.SetCell(rPos.Col(), rPos.Row(), p, bBroadcast);
    this.SetModified();
  }

  /** Delete one cell's content (SetEmptyCell). */
  /** The Consolidate dialog's settings (kept in ODF files). */
  private pConsolidateDlgData: ScConsolidateParam | null = null;
  SetConsolidateDlgData(pData: ScConsolidateParam | null): void { this.pConsolidateDlgData = pData; }
  GetConsolidateDlgData(): ScConsolidateParam | null { return this.pConsolidateDlgData; }

  private maGoalSeekSettings: ScGoalSeekSettings = { bDefined: false, aFormulaCell: new ScAddress(), aVariableCell: new ScAddress(), sTargetValue: '' };
  GetGoalSeekSettings(): ScGoalSeekSettings { return this.maGoalSeekSettings; }
  SetGoalSeekSettings(rNewSettings: ScGoalSeekSettings): void { this.maGoalSeekSettings = rNewSettings; }

  /** Goal Seek: the value of the variable cell for which the formula cell gives sValStr
      (documen4.cxx). The variable cell is set through SetValue instead of a pointer to its value. */
  Solver(nFCol: SCCOL, nFRow: SCROW, nFTab: SCTAB, nVCol: SCCOL, nVRow: SCROW, nVTab: SCTAB, sValStr: string): { bRet: boolean; nX: number } {
    let bRet = false;
    let nX = 0.0;
    let pFormula: ScFormulaCell | null = null;
    let fTargetVal = 0.0;
    {
      const eFType = this.GetCellType(nFCol, nFRow, nFTab);
      // #i108005# convert target value to number using default format,
      // as previously done in ScInterpreter::GetDouble
      const aLang = this.GetDefPattern().GetItem('ATTR_LANGUAGE_FORMAT') || 'en-US';
      const aNum = IsNumberFormat(sValStr, aLang);
      if (eFType === CELLTYPE_FORMULA && this.FetchTable(nVTab) && this.ValidColRow(nVCol, nVRow) && aNum) {
        fTargetVal = aNum.value;
        const aFormulaAdr = new ScAddress(nFCol, nFRow, nFTab);
        pFormula = this.GetFormulaCell(aFormulaAdr);
      }
    }
    if (pFormula) {
      let bDoneIteration = false;
      const aValueAdr = new ScAddress(nVCol, nVRow, nVTab);
      const aVRange = new ScRange(aValueAdr, aValueAdr); // for SetDirty

      const nMaxIter = 100;
      const fEps = 1e-10;
      const fDelta = 1e-6;

      let fXPrev = this.GetValue(aValueAdr);
      let fBestX = fXPrev;

      // Original value to be restored later if necessary
      const aSaveVal = new ScCellValue(this.GetRefCellValue(aValueAdr));
      const changeCellType = aSaveVal.getType() !== CELLTYPE_VALUE;
      const setVCell = (f: number): void => { this.SetValue(aValueAdr, f); };
      if (changeCellType) setVCell(fXPrev);
      const interpret = (): void => { pFormula!.Interpret(); };

      interpret();
      let bError = pFormula.GetErrCode() !== FormulaError.NONE;
      // bError always corresponds with fF

      let fFPrev = pFormula.GetValue() - fTargetVal;

      let fBestF = Math.abs(fFPrev);
      if (fBestF < fDelta) bDoneIteration = true;

      let fX = fXPrev + fEps;
      let fF = fFPrev;
      let fSlope: number;

      let nIter = 0;

      let bHorMoveError = false;
      // Conform Regula Falsi Method
      while (!bDoneIteration && nIter++ < nMaxIter) {
        setVCell(fX);
        this.SetDirty(aVRange, false);
        interpret();
        bError = pFormula.GetErrCode() !== FormulaError.NONE;
        fF = pFormula.GetValue() - fTargetVal;

        if (fF === fFPrev && !bError) {
          // HORIZONTAL SEARCH: Keep moving x in both directions until the f(x)
          // becomes different from the previous f(x).  This routine is needed
          // when a given function is discrete, in which case the resulting slope
          // may become zero which ultimately causes the goal seek operation
          // to fail. #i28955#

          let nHorIter = 0;
          const fHorStepAngle = 5.0;
          const fHorMaxAngle = 80.0;
          const nHorMaxIter = Math.trunc(fHorMaxAngle / fHorStepAngle);
          let bDoneHorMove = false;

          while (!bDoneHorMove && !bHorMoveError && nHorIter++ < nHorMaxIter) {
            const fHorAngle = fHorStepAngle * nHorIter;
            const fHorTangent = Math.tan((fHorAngle * Math.PI) / 180);

            let nIdx = 0;
            while (nIdx++ < 2 && !bDoneHorMove) {
              let fHorX: number;
              if (nIdx === 1) fHorX = fX + Math.abs(fF) * fHorTangent;
              else fHorX = fX - Math.abs(fF) * fHorTangent;

              setVCell(fHorX);
              this.SetDirty(aVRange, false);
              interpret();
              bHorMoveError = pFormula.GetErrCode() !== FormulaError.NONE;
              if (bHorMoveError) break;

              fF = pFormula.GetValue() - fTargetVal;
              if (fF !== fFPrev) {
                fX = fHorX;
                bDoneHorMove = true;
              }
            }
          }
          if (!bDoneHorMove) bHorMoveError = true;
        }

        if (bError) {
          // move closer to last valid value (fXPrev), keep fXPrev & fFPrev
          let fDiff = (fXPrev - fX) / 2;
          if (Math.abs(fDiff) < fEps) fDiff = fDiff < 0.0 ? -fEps : fEps;
          fX += fDiff;
        } else if (bHorMoveError) break;
        else if (Math.abs(fF) < fDelta) {
          // converged to root
          fBestX = fX;
          bDoneIteration = true;
        } else {
          if (Math.abs(fF) + fDelta < fBestF) {
            fBestX = fX;
            fBestF = Math.abs(fF);
          }

          if (fXPrev - fX !== 0) {
            fSlope = (fFPrev - fF) / (fXPrev - fX);
            if (Math.abs(fSlope) < fEps) fSlope = fSlope < 0.0 ? -fEps : fEps;
          } else fSlope = fEps;

          fXPrev = fX;
          fFPrev = fF;
          fX = fX - fF / fSlope;
        }
      }

      // Try a nice rounded input value if possible.
      const fNiceDelta = bDoneIteration && Math.abs(fBestX) >= 1e-3 ? 1e-3 : fDelta;
      nX = approxFloor(fBestX / fNiceDelta + 0.5) * fNiceDelta;

      if (bDoneIteration) {
        setVCell(nX);
        this.SetDirty(aVRange, false);
        interpret();
        if (Math.abs(pFormula.GetValue() - fTargetVal) > Math.abs(fF)) nX = fBestX;
        bRet = true;
      } else if (bError || bHorMoveError) {
        nX = fBestX;
      }
      if (changeCellType) this.SetCellValueRaw(aValueAdr, aSaveVal);
      else setVCell(aSaveVal.getDouble());
      this.SetDirty(aVRange, false);
      interpret();
    }
    return { bRet, nX };
  }

  HasFormulaCell(rRange: ScRange): boolean {
    if (!rRange.IsValid()) return false;

    for (let nTab = rRange.aStart.Tab(); nTab <= rRange.aEnd.Tab(); ++nTab) {
      const pTab = this.FetchTable(nTab);
      if (!pTab) continue;

      // ScTable/ScColumn::HasFormulaCell
      for (const f of pTab.FormulaCells()) if (rRange.Contains(f.aPos)) return true;
    }

    return false;
  }

  /** Data > Calculate > Formula to Value: the formulas of a range replaced by their results (an
      error becomes an empty string), the formulas kept in pUndo (document10.cxx; ScColumn's
      ConvertFormulaToValueHandler). */
  ConvertFormulaToValue(rRange: ScRange, pUndo: TableValues | null): void {
    for (let nTab = rRange.aStart.Tab(); nTab <= rRange.aEnd.Tab(); ++nTab) {
      const pTab = this.FetchTable(nTab);
      if (!pTab) continue;

      for (let nCol = rRange.aStart.Col(); nCol <= rRange.aEnd.Col(); ++nCol) {
        // Parse all formulas within the range and store their results into temporary storage.
        const aRes: { aPos: ScAddress; pCell: ScFormulaCell; aVal: number | string }[] = [];
        for (let nRow = rRange.aStart.Row(); nRow <= rRange.aEnd.Row(); ++nRow) {
          const aPos = new ScAddress(nCol, nRow, nTab);
          const pCell = this.GetFormulaCell(aPos);
          if (!pCell) continue;
          const r = pCell.GetResult();
          aRes.push({ aPos, pCell, aVal: r.meType === 'Value' ? r.mfValue : r.meType === 'String' ? r.maString : '' });
        }
        // No formula cells encountered.
        if (!aRes.length) continue;
        for (const { aPos, pCell, aVal } of aRes) {
          if (pUndo) pUndo.set(aPos, new ScCellValue(pCell));
          this.SetCellValueRaw(aPos, typeof aVal === 'number' ? new ScCellValue(aVal) : new ScCellValue(aVal));
        }
      }
    }
  }

  /** Swap the cells kept in rValues with the document's (SwapNonEmpty). */
  SwapNonEmpty(rValues: TableValues): void {
    const rRange = rValues.getRange();
    if (!rRange.IsValid()) return;
    const aOld = new TableValues(rRange);
    for (const { aPos, aVal } of rValues.maCells.values()) {
      aOld.set(aPos, new ScCellValue(this.GetRefCellValue(aPos)));
      this.SetCellValueRaw(aPos, aVal);
    }
    rValues.swap(aOld);
  }

  /** Put a kept cell value into the document (a string as text, a formula as a copy). */
  private SetCellValueRaw(aPos: ScAddress, rVal: ScCellValue): void {
    switch (rVal.getType()) {
      case CELLTYPE_VALUE: this.SetValue(aPos, rVal.getDouble()); break;
      case CELLTYPE_STRING: {
        const aParam = new ScSetStringParam();
        aParam.setTextInput();
        aParam.meSetTextNumFormat = TextFormatPolicy.Keep;
        this.SetString(aPos, rVal.getString(), aParam);
        break;
      }
      case CELLTYPE_EDIT: this.SetEditText(aPos, rVal.getEditText()!.Clone()); break;
      case CELLTYPE_FORMULA: this.SetFormulaCell(aPos, rVal.getFormula()!.Clone(aPos.clone(), this)); break;
      default: this.SetEmptyCell(aPos);
    }
  }

  SetEmptyCell(rPos: ScAddress): void {
    this.FetchTable(rPos.Tab())?.SetCell(rPos.Col(), rPos.Row(), undefined);
    this.SetModified();
  }

  GetValue(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): number {
    if (nCol instanceof ScAddress) return this.GetValue(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.FetchTable(nTab!)?.GetValue(nCol, nRow!) ?? 0.0;
  }

  /** The display string of a cell. */
  GetString(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): string {
    if (nCol instanceof ScAddress) return this.GetString(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.FetchTable(nTab!)?.GetString(nCol, nRow!) ?? '';
  }

  /** The display string and the text colour of the number format (red negatives). */
  GetStringAndColor(rPos: ScAddress): { aString: string; pColor: string | null } {
    const c = this.FetchTable(rPos.Tab())?.FetchColumn(rPos.Col());
    return c ? c.GetStringAndColor(rPos.Row()) : { aString: '', pColor: null };
  }

  /** The string for the input line: the formula of a formula cell, a value in its edit format. */
  GetInputString(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): string {
    if (nCol instanceof ScAddress) return this.GetInputString(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.FetchTable(nTab!)?.GetInputString(nCol, nRow!) ?? '';
  }

  GetFormula(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): string {
    if (nCol instanceof ScAddress) return this.GetFormula(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.FetchTable(nTab!)?.GetFormula(nCol, nRow!) ?? '';
  }

  GetFormulaCell(rPos: ScAddress): ScFormulaCell | null { return this.FetchTable(rPos.Tab())?.GetFormulaCell(rPos.Col(), rPos.Row()) ?? null; }
  GetEditText(rPos: ScAddress): EditTextObject | null { return this.FetchTable(rPos.Tab())?.GetEditText(rPos.Col(), rPos.Row()) ?? null; }

  GetCellType(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): CellType {
    if (nCol instanceof ScAddress) return this.GetCellType(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.FetchTable(nTab!)?.GetCellType(nCol, nRow!) ?? CELLTYPE_NONE;
  }

  /** A view of the cell (ScRefCellValue(rDoc, rPos)). */
  /** GetNextSpellingCell (documen4.cxx): the next cell the spelling dialog checks. */
  GetNextSpellingCell(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, bInSel: boolean, rMark: ScMarkData): { bFound: boolean; rCol: SCCOL; rRow: SCROW } {
    const pTable = this.FetchTable(nTab);
    if (pTable) return pTable.GetNextSpellingCell(nCol, nRow, bInSel, rMark);
    return { bFound: false, rCol: nCol, rRow: nRow };
  }

  GetRefCellValue(rPos: ScAddress): ScRefCellValue { return this.FetchTable(rPos.Tab())?.GetCellValue(rPos.Col(), rPos.Row()) ?? new ScRefCellValue(); }
  GetCellData(rPos: ScAddress): ScCellData | undefined { return this.FetchTable(rPos.Tab())?.GetCellData(rPos.Col(), rPos.Row()); }

  HasData(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean { return this.FetchTable(nTab)?.HasData(nCol, nRow) ?? false; }
  HasStringData(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean { return this.FetchTable(nTab)?.HasStringData(nCol, nRow) ?? false; }
  HasValueData(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): boolean {
    if (nCol instanceof ScAddress) return this.HasValueData(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.FetchTable(nTab!)?.HasValueData(nCol, nRow!) ?? false;
  }

  /** The error of a formula cell (GetErrCode). */
  GetErrCode(rPos: ScAddress): FormulaError {
    const f = this.GetFormulaCell(rPos);
    return f ? f.GetErrCode() : FormulaError.NONE;
  }

  // Notes
  /** GetNote(rPos) or GetNote(nCol, nRow, nTab). */
  GetNote(rPos: ScAddress | SCCOL, nRow?: SCROW, nTab?: SCTAB): ScPostIt | null {
    if (rPos instanceof ScAddress) return this.GetNote(rPos.Col(), rPos.Row(), rPos.Tab());
    return this.FetchTable(nTab!)?.GetNote(rPos, nRow!) ?? null;
  }
  SetNote(rPos: ScAddress, pNote: ScPostIt | null): void { this.FetchTable(rPos.Tab())?.SetNote(rPos.Col(), rPos.Row(), pNote); }
  /** Whether a cell has a note (HasNote(rPos)); the block form is HasNote(nTab, nStartCol, nStartRow, nEndCol, nEndRow) below. */
  HasNoteAt(rPos: ScAddress): boolean { return this.GetNote(rPos) !== null; }
  HasColNotes(nCol: SCCOL, nTab: SCTAB): boolean {
    if (!this.ValidCol(nCol)) return false;
    const pTable = this.FetchTable(nTab);
    if (!pTable || nCol >= pTable.GetAllocatedColumnsCount()) return false;
    return pTable.FetchColumn(nCol)!.HasCellNotes();
  }
  HasTabNotes(nTab: SCTAB): boolean {
    const pTable = this.FetchTable(nTab);
    if (pTable) {
      for (let nCol = 0, nColSize = pTable.GetAllocatedColumnsCount(); nCol < nColSize; ++nCol)
        if (this.HasColNotes(nCol, nTab)) return true;
    }
    return false;
  }
  HasNotes(): boolean {
    for (let i = 0; i < this.GetTableCount(); ++i) if (this.HasTabNotes(i)) return true;
    return false;
  }
  ReleaseNote(rPos: ScAddress): ScPostIt | null {
    return this.FetchTable(rPos.Tab())?.ReleaseNote(rPos.Col(), rPos.Row()) ?? null;
  }
  GetOrCreateNote(rPos: ScAddress): ScPostIt {
    return this.GetNote(rPos) ?? this.CreateNote(rPos);
  }
  CreateNote(rPos: ScAddress): ScPostIt {
    const pPostIt = new ScPostIt(this, rPos);
    this.SetNote(rPos, pPostIt);
    return pPostIt;
  }
  GetAllNoteCaptionsState(rRanges: ScRangeList): CommentCaptionState {
    let aTmpState: CommentCaptionState = CommentCaptionState.ALLHIDDEN;
    let aState: CommentCaptionState = CommentCaptionState.ALLHIDDEN;
    let bFirstControl = true;
    const aNotes: NoteEntry[] = [];

    for (let i = 0, n = rRanges.size(); i < n; ++i) {
      const rRange = rRanges.at(i);

      for (let nTab = rRange.aStart.Tab(); nTab <= rRange.aEnd.Tab(); ++nTab) {
        const pTab = this.FetchTable(nTab);
        if (!pTab) continue;
        aState = pTab.GetAllNoteCaptionsState(rRange, aNotes);

        if (aState === CommentCaptionState.MIXED) return aState;

        if (bFirstControl) { // it is possible that a range is ALLSHOWN, another range is ALLHIDDEN,
          aTmpState = aState; // we have to detect that situation as mixed.
          bFirstControl = false;
        } else if (aTmpState !== aState) {
          aState = CommentCaptionState.MIXED;
          return aState;
        }
      }
    }
    return aState;
  }
  /** GetAllNoteEntries(rNotes) or GetAllNoteEntries(nTab, rNotes). */
  GetAllNoteEntries(nTab: SCTAB | NoteEntry[], rNotes?: NoteEntry[]): void {
    if (Array.isArray(nTab)) {
      for (let i = 0; i < this.GetTableCount(); i++) this.FetchTable(i)?.GetAllNoteEntries(nTab);
      return;
    }
    this.FetchTable(nTab)?.GetAllNoteEntries(rNotes!);
  }
  GetNotesInRange(rRangeList: ScRangeList, rNotes: NoteEntry[]): void {
    for (let i = 0; i < rRangeList.size(); ++i) {
      const rRange = rRangeList.at(i);
      for (let nTab = rRange.aStart.Tab(); nTab <= rRange.aEnd.Tab(); ++nTab) this.FetchTable(nTab)?.GetNotesInRange(rRange, rNotes);
    }
  }
  ContainsNotesInRange(rRangeList: ScRangeList): boolean {
    for (let i = 0; i < rRangeList.size(); ++i) {
      const rRange = rRangeList.at(i);
      for (let nTab = rRange.aStart.Tab(); nTab <= rRange.aEnd.Tab(); ++nTab) {
        const pTab = this.FetchTable(nTab);
        if (!pTab) continue;
        const bContainsNote = pTab.ContainsNotesInRange(rRange);
        if (bContainsNote) return true;
      }
    }
    return false;
  }

  IsBlockEmpty(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): boolean {
    return this.FetchTable(nTab)?.IsBlockEmpty(nStartCol, nStartRow, nEndCol, nEndRow) ?? true;
  }

  /** Delete content in the marked sheets' block by flags (DeleteArea). */
  DeleteArea(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, rMark: ScMarkData, nDelFlag: InsertDeleteFlags): void {
    for (const nTab of rMark) this.DeleteAreaTab(nCol1, nRow1, nCol2, nRow2, nTab, nDelFlag);
  }

  DeleteAreaTab(nCol1: SCCOL | ScRange, nRow1: SCROW | InsertDeleteFlags, nCol2?: SCCOL, nRow2?: SCROW, nTab?: SCTAB, nDelFlag?: InsertDeleteFlags): void {
    if (nCol1 instanceof ScRange) {
      for (let t = nCol1.aStart.Tab(); t <= nCol1.aEnd.Tab(); t++) this.DeleteAreaTab(nCol1.aStart.Col(), nCol1.aStart.Row(), nCol1.aEnd.Col(), nCol1.aEnd.Row(), t, nRow1);
      return;
    }
    this.FetchTable(nTab!)?.DeleteArea(nCol1, nRow1, nCol2!, nRow2!, nDelFlag!);
    this.SetModified();
  }

  // --- attributes ---------------------------------------------------------------------------------

  GetPattern(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): ScPatternAttr {
    if (nCol instanceof ScAddress) return this.GetPattern(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.FetchTable(nTab!)?.GetPattern(nCol, nRow!) ?? this.GetDefPattern();
  }

  GetAttr<K extends ScItemId>(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, nWhich: K): ScItems[K] { return this.GetPattern(nCol, nRow, nTab).GetItem(nWhich); }

  /** The number format code of a cell. */
  GetNumberFormat(nCol: SCCOL | ScAddress, nRow?: SCROW, nTab?: SCTAB): string {
    if (nCol instanceof ScAddress) return this.GetNumberFormat(nCol.Col(), nCol.Row(), nCol.Tab());
    return this.GetPattern(nCol, nRow!, nTab!).GetNumberFormat();
  }

  SetNumberFormat(rPos: ScAddress, nNumberFormat: string): void {
    this.ApplyAttr(rPos.Col(), rPos.Row(), rPos.Tab(), { ATTR_VALUE_FORMAT: nNumberFormat });
  }

  ApplyAttr(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rItems: ScItemSet): void {
    this.FetchTable(nTab)?.ApplyAttr(nCol, nRow, rItems);
    this.SetModified();
  }

  ApplyPatternAreaTab(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB, rItems: ScItemSet): void {
    this.FetchTable(nTab)?.ApplyPatternArea(nStartCol, nStartRow, nEndCol, nEndRow, rItems);
    this.SetModified();
  }

  ApplyPatternArea(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, rMark: ScMarkData, rItems: ScItemSet): void {
    for (const nTab of rMark) this.ApplyPatternAreaTab(nStartCol, nStartRow, nEndCol, nEndRow, nTab, rItems);
  }

  /**
   * Apply items to the marked ranges of the selected sheets (ApplySelectionPattern). With pDataArray
   * (a change by the user, not undo or import) the cells' rich text loses these attributes.
   */
  ApplySelectionPattern(rItems: ScItemSet, rMark: ScMarkData, pDataArray: ScEditDataArray | null = null): void {
    for (const nTab of rMark) {
      for (const r of rMark.GetMarkedRangesForTab(nTab)) {
        this.ApplyPatternAreaTab(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), nTab, rItems);
        if (pDataArray) this.FetchTable(nTab)?.RemoveCellCharAttribs(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), rItems, pDataArray);
      }
    }
  }

  /** Set a whole pattern on a block (SetPatternAreaTab). */
  SetPatternAreaTab(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB, pPattern: ScPatternAttr): void {
    this.FetchTable(nTab)?.SetPatternArea(nStartCol, nStartRow, nEndCol, nEndRow, pPattern);
    this.SetModified();
  }

  ApplyFrameAreaTab(rRange: ScRange, rLineOuter: SvxBoxItem, rLineInner: SvxBoxInfoItem): void {
    const nStartTab = rRange.aStart.Tab();
    const nEndTab = rRange.aStart.Tab();
    for (let nTab = nStartTab; nTab <= nEndTab && nTab < this.GetTableCount(); nTab++)
      this.maTabs[nTab]?.ApplyBlockFrame(rLineOuter, rLineInner, rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row());
    this.SetModified();
  }

  ApplyStyleAreaTab(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB, rStyle: ScStyleSheet): void {
    this.FetchTable(nTab)?.ApplyStyleArea(nStartCol, nStartRow, nEndCol, nEndRow, rStyle);
    this.SetModified();
  }

  ApplySelectionStyle(rStyle: ScStyleSheet, rMark: ScMarkData): void {
    for (const nTab of rMark) for (const r of rMark.GetMarkedRangesForTab(nTab)) this.ApplyStyleAreaTab(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), nTab, rStyle);
  }

  /** The cell style of a cell. */
  GetStyle(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): ScStyleSheet | null { return this.GetPattern(nCol, nRow, nTab).GetStyleSheet(); }

  /** Whether a cell style is used by any cell (IsStyleSheetUsed). */
  IsStyleSheetUsed(rStyle: ScStyleSheet): boolean {
    for (const t of this.maTabs) {
      if (!t) continue;
      for (const c of t.GetColumns()) for (const e of c.pAttrArray.GetEntries()) if (e.pPattern.GetStyleSheet() === rStyle) return true;
    }
    return false;
  }

  /** The cell style of all marked cells, or null if they have several (GetSelectionStyle). */
  GetSelectionStyle(rMark: ScMarkData): ScStyleSheet | null {
    let pStyle: ScStyleSheet | null = null;
    for (const nTab of rMark) {
      for (const r of rMark.GetMarkedRangesForTab(nTab)) {
        for (let nCol = r.aStart.Col(); nCol <= r.aEnd.Col(); nCol++) {
          const c = this.FetchTable(nTab)?.FetchColumn(nCol);
          const aNew = c ? c.pAttrArray.CopyArea(r.aStart.Row(), r.aEnd.Row()).map((e) => e.pPattern.GetStyleSheet()) : [this.GetDefPattern().GetStyleSheet()];
          for (const p of aNew) {
            if (pStyle && p !== pStyle) return null; // different
            pStyle = p;
          }
          if (!c && nCol >= (this.FetchTable(nTab)?.GetAllocatedColumnsCount() ?? 0)) break; // the rest is unformatted, too
        }
      }
    }
    return pStyle;
  }

  /** After a cell style changed: patterns re-key, the cells show the new attributes, and the
      rows get their optimal height. bRemoved: the style is removed from the pool (upstream's
      callers do that afterwards), its cells get the Default style; returns them, for undo. */
  StyleSheetChanged(pStyleSheet: ScStyleSheet | null = null, bRemoved = false): ScStyleUse[] {
    const aUses: ScStyleUse[] = [];
    if (bRemoved && pStyleSheet) this.mpCellAttributeHelper.CellStyleDeleted(pStyleSheet);
    this.mpCellAttributeHelper.CellStyleChanged();
    if (pStyleSheet) {
      for (const t of this.maTabs) {
        if (t) aUses.push(...t.StyleSheetChanged(pStyleSheet, bRemoved));
      }
      if (bRemoved) this.mxStylePool.Remove(pStyleSheet);
      for (const t of this.maTabs) t?.AdjustStyleRows();
    }
    this.SetModified();
    return aUses;
  }

  /** The cells of a removed style have it again. */
  RestoreStyleUse(rStyle: ScStyleSheet, aUses: readonly ScStyleUse[]): void {
    for (const u of aUses) this.FetchTable(u.nTab)?.CreateColumnIfNotExists(u.nCol).pAttrArray.SetPatternArea(u.nStartRow, u.nEndRow, new ScPatternAttr(rStyle, u.aItems));
  }

  /** ScStyleSheetPool::Rename for a cell style, and its name in the conditional formats (docsh4.cxx). */
  RenameCellStyle(rStyle: ScStyleSheet, rNewName: string): void {
    const aOldName = rStyle.GetName();
    if (aOldName === rNewName) return;
    this.mxStylePool.Rename(rStyle, rNewName);
    this.mpCellAttributeHelper.CellStyleChanged();
    for (const t of this.maTabs) t?.GetCondFormList()?.RenameCellStyle(aOldName, rNewName);
  }

  /** Register a pattern of another document (clip, undo) with this document's styles. */
  ImportPattern(pPattern: ScPatternAttr): ScPatternAttr {
    const pStyle = pPattern.GetStyleSheet();
    const pMyStyle = pStyle ? (this.mxStylePool.Find(pStyle.GetName(), SfxStyleFamily.Para) ?? this.mxStylePool.Make(pStyle.GetName(), SfxStyleFamily.Para, pStyle.GetItemSet(), pStyle.GetParent())) : this.mxStylePool.GetStandardStyle();
    const p = new ScPatternAttr(pMyStyle, pPattern.GetItemSet());
    return this.mpCellAttributeHelper.registerAndCheck(p);
  }

  ClearSelectionItems(aWhich: readonly ScItemId[], rMark: ScMarkData): void {
    for (const nTab of rMark) for (const r of rMark.GetMarkedRangesForTab(nTab)) this.FetchTable(nTab)?.ClearItems(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), aWhich);
    this.SetModified();
  }

  HasAttrib(nCol1: SCCOL | ScRange, nRow1: SCROW | HasAttrFlags, nTab1?: SCTAB, nCol2?: SCCOL, nRow2?: SCROW, nTab2?: SCTAB, nMask?: HasAttrFlags): boolean {
    if (nCol1 instanceof ScRange) return this.HasAttrib(nCol1.aStart.Col(), nCol1.aStart.Row(), nCol1.aStart.Tab(), nCol1.aEnd.Col(), nCol1.aEnd.Row(), nCol1.aEnd.Tab(), nRow1);
    for (let t = nTab1!; t <= nTab2!; t++) if (this.FetchTable(t)?.HasAttrib(nCol1, nRow1, nCol2!, nRow2!, nMask!)) return true;
    return false;
  }

  ApplyFlagsTab(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB, nFlags: number): boolean {
    return this.FetchTable(nTab)?.ApplyFlags(nStartCol, nStartRow, nEndCol, nEndRow, nFlags) ?? false;
  }
  RemoveFlagsTab(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB, nFlags: number): boolean {
    return this.FetchTable(nTab)?.RemoveFlags(nStartCol, nStartRow, nEndCol, nEndRow, nFlags) ?? false;
  }

  // --- merged cells -------------------------------------------------------------------------------

  /** Merge a block (DoMerge); the contents of the cells other than the origin stay (the caller
      moves or deletes them). */
  DoMerge(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): void {
    this.FetchTable(nTab)?.DoMerge(nStartCol, nStartRow, nEndCol, nEndRow);
    this.SetModified();
  }

  RemoveMerge(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): void {
    this.FetchTable(nTab)?.RemoveMerge(nCol, nRow);
    this.SetModified();
  }

  /** Extend a range to include the merged cells starting in it (ExtendMerge). */
  ExtendMerge(nStartCol: SCCOL | ScRange, nStartRow?: SCROW, nEndCol?: SCCOL, nEndRow?: SCROW, nTab?: SCTAB): { nEndCol: SCCOL; nEndRow: SCROW; bFound: boolean } {
    if (nStartCol instanceof ScRange) {
      const r = nStartCol;
      const res = this.ExtendMerge(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), r.aStart.Tab());
      r.aEnd.SetCol(res.nEndCol);
      r.aEnd.SetRow(res.nEndRow);
      return res;
    }
    const t = this.FetchTable(nTab!);
    if (!t) return { nEndCol: nEndCol!, nEndRow: nEndRow!, bFound: false };
    return t.ExtendMerge(nStartCol, nStartRow!, nEndCol!, nEndRow!);
  }

  /** Whether a cell is the origin of a merged block. */
  IsMerged(rPos: ScAddress): boolean { return this.GetPattern(rPos).IsMerged(); }
  /** Whether a cell is overlapped by a merged cell. */
  IsOverlapped(rPos: ScAddress): boolean { return this.GetPattern(rPos).IsOverlapped(); }
  /** The origin of the merged cell covering a position. */
  GetMergeOrigin(rPos: ScAddress): ScAddress {
    const t = this.FetchTable(rPos.Tab());
    if (!t) return rPos.clone();
    const o = t.GetMergeOrigin(rPos.Col(), rPos.Row());
    return new ScAddress(o.nCol, o.nRow, rPos.Tab());
  }

  // --- widths and heights -------------------------------------------------------------------------

  SetColWidth(nCol: SCCOL, nTab: SCTAB, nNewWidth: number): void { this.FetchTable(nTab)?.SetColWidth(nCol, nNewWidth); this.SetModified(); }
  GetColWidth(nCol: SCCOL, nTab: SCTAB, bHiddenAsZero = true): number { return this.FetchTable(nTab)?.GetColWidth(nCol, bHiddenAsZero) ?? 0; }
  GetOriginalWidth(nCol: SCCOL, nTab: SCTAB): number { return this.FetchTable(nTab)?.GetOriginalWidth(nCol) ?? 0; }
  SetRowHeight(nRow: SCROW, nTab: SCTAB, nNewHeight: number): void { this.FetchTable(nTab)?.SetRowHeight(nRow, nNewHeight); this.SetModified(); }
  SetRowHeightRange(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, nNewHeight: number): void { this.FetchTable(nTab)?.SetRowHeightRange(nStartRow, nEndRow, nNewHeight); this.SetModified(); }
  SetRowHeightOnly(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, nNewHeight: number): void { this.FetchTable(nTab)?.SetRowHeightOnly(nStartRow, nEndRow, nNewHeight); }
  GetRowHeight(nRow: SCROW, nTab: SCTAB, bHiddenAsZero = true): number { return this.FetchTable(nTab)?.GetRowHeight(nRow, bHiddenAsZero) ?? 0; }
  /** The sum of the heights of rows nStartRow..nEndRow. */
  GetRowHeightRange(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, bHiddenAsZero = true): number { return this.FetchTable(nTab)?.GetRowHeightRange(nStartRow, nEndRow, bHiddenAsZero) ?? 0; }
  /** The sum of the widths of columns nStartCol..nEndCol. */
  GetColWidthRange(nStartCol: SCCOL, nEndCol: SCCOL, nTab: SCTAB, bHiddenAsZero = true): number { return this.FetchTable(nTab)?.GetColWidthRange(nStartCol, nEndCol, bHiddenAsZero) ?? 0; }
  GetColOffset(nCol: SCCOL, nTab: SCTAB, bHiddenAsZero = true): number { return this.FetchTable(nTab)?.GetColOffset(nCol, bHiddenAsZero) ?? 0; }
  GetRowOffset(nRow: SCROW, nTab: SCTAB, bHiddenAsZero = true): number { return this.FetchTable(nTab)?.GetRowOffset(nRow, bHiddenAsZero) ?? 0; }
  GetRowForHeight(nTab: SCTAB, nHeight: number): SCROW { return this.FetchTable(nTab)?.GetRowForHeight(nHeight) ?? 0; }
  GetColForWidth(nTab: SCTAB, nWidth: number): SCCOL { return this.FetchTable(nTab)?.GetColForWidth(nWidth) ?? 0; }
  SetManualHeight(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, bManual: boolean): void { this.FetchTable(nTab)?.SetManualHeight(nStartRow, nEndRow, bManual); }
  IsManualRowHeight(nRow: SCROW, nTab: SCTAB): boolean { return this.FetchTable(nTab)?.IsManualRowHeight(nRow) ?? false; }
  SetOptimalHeight(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, bApi = false): boolean { return this.FetchTable(nTab)?.SetOptimalHeight(nStartRow, nEndRow, bApi) ?? false; }
  GetOptimalColWidth(nCol: SCCOL, nTab: SCTAB, bFormula = false): number { return this.FetchTable(nTab)?.GetOptimalColWidth(nCol, bFormula) ?? 0; }
  // --- outlines (documen3.cxx) ---------------------------------------------------------------------

  GetOutlineTable(nTab: SCTAB, bCreate = false): ScOutlineTable | null {
    let pVal: ScOutlineTable | null = null;

    const pTable = this.FetchTable(nTab);
    if (pTable) {
      pVal = pTable.GetOutlineTable();
      if (!pVal && bCreate) {
        pTable.StartOutlineTable();
        pVal = pTable.GetOutlineTable();
      }
    }

    return pVal;
  }

  SetOutlineTable(nTab: SCTAB, pNewOutline: ScOutlineTable | null): boolean {
    const pTable = this.FetchTable(nTab);
    return !!pTable && pTable.SetOutlineTable(pNewOutline);
  }

  DoAutoOutline(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): void {
    const pTable = this.FetchTable(nTab);
    if (pTable) pTable.DoAutoOutline(nStartCol, nStartRow, nEndCol, nEndRow);
  }

  /**
   * Adapt Outline
   */
  UpdateOutlineCol(nStartCol: SCCOL, nEndCol: SCCOL, nTab: SCTAB, bShow: boolean): boolean {
    const pTable = this.FetchTable(nTab);
    if (pTable) return pTable.UpdateOutlineCol(nStartCol, nEndCol, bShow);
    return false;
  }

  UpdateOutlineRow(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, bShow: boolean): boolean {
    const pTable = this.FetchTable(nTab);
    if (pTable) return pTable.UpdateOutlineRow(nStartRow, nEndRow, bShow);
    return false;
  }

  ShowCol(nCol: SCCOL, nTab: SCTAB, bShow: boolean): void { this.FetchTable(nTab)?.ShowCol(nCol, bShow); this.SetModified(); }
  ShowRow(nRow: SCROW, nTab: SCTAB, bShow: boolean): void { this.FetchTable(nTab)?.ShowRow(nRow, bShow); this.SetModified(); }
  ShowRows(nRow1: SCROW, nRow2: SCROW, nTab: SCTAB, bShow: boolean): void { this.FetchTable(nTab)?.ShowRows(nRow1, nRow2, bShow); this.SetModified(); }
  RowHidden(nRow: SCROW, nTab: SCTAB, pFirstRow?: { value: SCROW } | null, pLastRow?: { value: SCROW } | null): boolean {
    const pTab = this.FetchTable(nTab);
    if (!pTab) {
      if (pFirstRow) pFirstRow.value = nRow;
      if (pLastRow) pLastRow.value = nRow;
      return false;
    }
    if (!pFirstRow && !pLastRow) return pTab.RowHidden(nRow);
    const r = pTab.RowHiddenRange(nRow);
    if (pFirstRow) pFirstRow.value = r.nFirstRow;
    if (pLastRow) pLastRow.value = r.nLastRow;
    return r.bHidden;
  }
  ColHidden(nCol: SCCOL, nTab: SCTAB, pFirstCol?: { value: SCCOL } | null, pLastCol?: { value: SCCOL } | null): boolean {
    const pTab = this.FetchTable(nTab);
    if (!pTab) {
      if (pFirstCol) pFirstCol.value = nCol;
      if (pLastCol) pLastCol.value = nCol;
      return false;
    }
    if (!pFirstCol && !pLastCol) return pTab.ColHidden(nCol);
    const r = pTab.ColHiddenRange(nCol);
    if (pFirstCol) pFirstCol.value = r.nFirstCol;
    if (pLastCol) pLastCol.value = r.nLastCol;
    return r.bHidden;
  }
  SetRowHidden(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, bHidden: boolean): void { this.FetchTable(nTab)?.SetRowHidden(nStartRow, nEndRow, bHidden); this.SetModified(); }
  SetColHidden(nStartCol: SCCOL, nEndCol: SCCOL, nTab: SCTAB, bHidden: boolean): void { this.FetchTable(nTab)?.SetColHidden(nStartCol, nEndCol, bHidden); this.SetModified(); }
  /** RowFiltered(nRow, nTab, pFirstRow, pLastRow): whether filtered, with the rows of the same state. */
  RowFilteredRange(nRow: SCROW, nTab: SCTAB): { bFiltered: boolean; nFirstRow: SCROW; nLastRow: SCROW } {
    return this.FetchTable(nTab)?.RowFilteredRange(nRow) ?? { bFiltered: false, nFirstRow: nRow, nLastRow: nRow };
  }
  RowFiltered(nRow: SCROW, nTab: SCTAB): boolean { return this.FetchTable(nTab)?.RowFiltered(nRow) ?? false; }
  SetRowFiltered(nStartRow: SCROW, nEndRow: SCROW, nTab: SCTAB, bFiltered: boolean): void { this.FetchTable(nTab)?.SetRowFiltered(nStartRow, nEndRow, bFiltered); }

  /** GetRowHeight(nRow, nTab, pStartRow, pEndRow, bHiddenAsZero): the height and its run of rows. */
  GetRowHeightRun(nRow: SCROW, nTab: SCTAB, bHiddenAsZero = true): { nHeight: number; nStartRow: SCROW; nEndRow: SCROW } {
    return this.FetchTable(nTab)?.GetRowHeightRun(nRow, bHiddenAsZero) ?? { nHeight: 0, nStartRow: 0, nEndRow: this.MaxRow() };
  }

  // --- cursor movement ----------------------------------------------------------------------------

  /** FindAreaPos: Ctrl+arrow's target from a cell. */
  FindAreaPos(rCol: SCCOL, rRow: SCROW, nTab: SCTAB, eDirection: number): { rCol: SCCOL; rRow: SCROW } {
    const pTable = this.FetchTable(nTab);
    return pTable ? pTable.FindAreaPos(rCol, rRow, eDirection) : { rCol, rRow };
  }

  /** GetNextPos: the next cell for Enter and Tab. */
  GetNextPos(rCol: SCCOL, rRow: SCROW, nTab: SCTAB, nMovX: SCCOL, nMovY: SCROW, bMarked: boolean, bUnprotected: boolean, rMark: ScMarkData, nTabStartCol: SCCOL = SC_TABSTART_NONE): { rCol: SCCOL; rRow: SCROW } {
    const aCopyMark = rMark.clone();
    aCopyMark.SetMarking(false);
    aCopyMark.MarkToMulti();
    const pTable = this.FetchTable(nTab);
    return pTable ? pTable.GetNextPos(rCol, rRow, nMovX, nMovY, bMarked, bUnprotected, aCopyMark, nTabStartCol) : { rCol, rRow };
  }

  /** SkipOverlapped: moves a position to the origin of the merged cell that covers it. */
  SkipOverlapped(rCol: SCCOL, rRow: SCROW, nTab: SCTAB): { rCol: SCCOL; rRow: SCROW } {
    while (this.IsHorOverlapped(rCol, rRow, nTab)) --rCol;
    while (this.IsVerOverlapped(rCol, rRow, nTab)) --rRow;
    return { rCol, rRow };
  }

  IsHorOverlapped(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean {
    if (!this.ValidColRow(nCol, nRow) || !this.HasTable(nTab)) return false;
    return (this.GetPattern(nCol, nRow, nTab).GetItem('ATTR_MERGE_FLAG') & ScMF.Hor) !== 0;
  }
  IsVerOverlapped(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean {
    if (!this.ValidColRow(nCol, nRow) || !this.HasTable(nTab)) return false;
    return (this.GetPattern(nCol, nRow, nTab).GetItem('ATTR_MERGE_FLAG') & ScMF.Ver) !== 0;
  }

  /** The number of columns allocated in a sheet (GetAllocatedColumnsCount). */
  GetAllocatedColumnsCount(nTab: SCTAB): SCCOL { return this.FetchTable(nTab)?.GetAllocatedColumnsCount() ?? 0; }

  // --- used area ----------------------------------------------------------------------------------

  /** Shrink a range to the sheet's data area (it only shrinks); false if nothing is left. */
  ShrinkToDataArea(nTab: SCTAB, r: { rStartCol: SCCOL; rStartRow: SCROW; rEndCol: SCCOL; rEndRow: SCROW }): boolean {
    const t = this.FetchTable(nTab);
    if (!t) return false;
    const { rCol: nCol1, rRow: nRow1 } = t.GetFirstDataPos();
    const { rCol: nCol2, rRow: nRow2 } = t.GetLastDataPos();
    if (nCol1 > nCol2 || nRow1 > nRow2)
      // invalid range.
      return false;
    // Make sure the area only shrinks, and doesn't grow.
    if (r.rStartCol < nCol1) r.rStartCol = nCol1;
    if (nCol2 < r.rEndCol) r.rEndCol = nCol2;
    if (r.rStartRow < nRow1) r.rStartRow = nRow1;
    if (nRow2 < r.rEndRow) r.rEndRow = nRow2;
    if (r.rStartCol > r.rEndCol || r.rStartRow > r.rEndRow)
      // invalid range.
      return false;
    return true; // success!
  }

  GetCellArea(nTab: SCTAB): { nEndCol: SCCOL; nEndRow: SCROW; bFound: boolean } { return this.FetchTable(nTab)?.GetCellArea() ?? { nEndCol: 0, nEndRow: 0, bFound: false }; }
  GetDataStart(nTab: SCTAB): { nStartCol: SCCOL; nStartRow: SCROW; bFound: boolean } { return this.FetchTable(nTab)?.GetDataStart() ?? { nStartCol: 0, nStartRow: 0, bFound: false }; }
  GetPrintArea(nTab: SCTAB, bNotes = true): { nEndCol: SCCOL; nEndRow: SCROW; bFound: boolean } {
    const r = this.FetchTable(nTab)?.GetPrintArea(bNotes) ?? { nEndCol: 0, nEndRow: 0, bFound: false };
    if (this.mpDrawLayer && this.HasTable(nTab)) {
      const aDrawRange = new ScRange(0, 0, nTab, this.MaxCol(), this.MaxRow(), nTab);
      if (this.DrawGetPrintArea(aDrawRange, true, true)) {
        if (aDrawRange.aEnd.Col() > r.nEndCol) r.nEndCol = aDrawRange.aEnd.Col();
        if (aDrawRange.aEnd.Row() > r.nEndRow) r.nEndRow = aDrawRange.aEnd.Row();
        r.bFound = true;
      }
    }
    return r;
  }
  GetLastDataRow(nTab: SCTAB, nCol1: SCCOL, nCol2: SCCOL, nLastRow: SCROW): SCROW { return this.FetchTable(nTab)?.GetLastDataRow(nCol1, nCol2, nLastRow) ?? -1; }
  /** The contiguous data area around a block (for sort and autofill). */
  GetDataArea(nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, bIncludeOld: boolean, bOnlyDown: boolean): { nStartCol: SCCOL; nStartRow: SCROW; nEndCol: SCCOL; nEndRow: SCROW } {
    const t = this.FetchTable(nTab);
    if (!t) return { nStartCol, nStartRow, nEndCol, nEndRow };
    return t.GetDataArea(nStartCol, nStartRow, nEndCol, nEndRow, bIncludeOld, bOnlyDown);
  }

  // --- inserting and deleting cells ---------------------------------------------------------------

  CanInsertRow(rRange: ScRange): boolean {
    const nSize = rRange.aEnd.Row() - rRange.aStart.Row() + 1;
    for (let t = rRange.aStart.Tab(); t <= rRange.aEnd.Tab(); t++) if (this.HasTable(t) && !this.maTabs[t]!.TestInsertRow(rRange.aStart.Col(), rRange.aEnd.Col(), rRange.aStart.Row(), nSize)) return false;
    return true;
  }

  CanInsertCol(rRange: ScRange): boolean {
    const nSize = rRange.aEnd.Col() - rRange.aStart.Col() + 1;
    for (let t = rRange.aStart.Tab(); t <= rRange.aEnd.Tab(); t++) if (this.HasTable(t) && !this.maTabs[t]!.TestInsertCol(rRange.aStart.Row(), rRange.aEnd.Row(), nSize)) return false;
    return true;
  }

  /**
   * Insert nSize rows at nStartRow in columns nStartCol..nEndCol of sheets nStartTab..nEndTab (or
   * the marked sheets): references to cells below are updated (InsertRow).
   */
  InsertRow(nStartCol: SCCOL, nStartTab: SCTAB, nEndCol: SCCOL, nEndTab: SCTAB, nStartRow: SCROW, nSize: number, pRefUndoDoc?: ScDocument | null, pTabMark?: ScMarkData | null): boolean {
    if (nStartRow + nSize > this.MaxRow()) return false;
    const aTabs = this.TabsOf(nStartTab, nEndTab, pTabMark);
    for (const t of aTabs) if (!this.maTabs[t]!.TestInsertRow(nStartCol, nEndCol, nStartRow, nSize)) return false;
    this.ClearListeners();
    for (const t of aTabs) {
      const aCxt = new RefUpdateContext(this);
      aCxt.meMode = UpdateRefMode.URM_INSDEL;
      aCxt.maRange = new ScRange(nStartCol, nStartRow, t, nEndCol, this.MaxRow(), t);
      aCxt.mnRowDelta = nSize;
      this.UpdateReference(aCxt, pRefUndoDoc);
      this.maTabs[t]!.InsertRow(nStartCol, nEndCol, nStartRow, nSize);
    }
    this.StartAllListeners();
    this.SetDirtyAfterStructureChange();
    this.SetModified();
    return true;
  }

  DeleteRow(nStartCol: SCCOL, nStartTab: SCTAB, nEndCol: SCCOL, nEndTab: SCTAB, nStartRow: SCROW, nSize: number, pRefUndoDoc?: ScDocument | null, pTabMark?: ScMarkData | null): void {
    const aTabs = this.TabsOf(nStartTab, nEndTab, pTabMark);
    this.ClearListeners();
    for (const t of aTabs) {
      // Formulas in the deleted block go away; dependents of them get #REF!.
      this.maTabs[t]!.DeleteArea(nStartCol, nStartRow, nEndCol, nStartRow + nSize - 1, InsertDeleteFlags.FORMULA, false);
      if (nStartRow + nSize <= this.MaxRow()) {
        const aCxt = new RefUpdateContext(this);
        aCxt.meMode = UpdateRefMode.URM_INSDEL;
        aCxt.maRange = new ScRange(nStartCol, nStartRow + nSize, t, nEndCol, this.MaxRow(), t);
        aCxt.mnRowDelta = -nSize;
        this.UpdateReference(aCxt, pRefUndoDoc);
      } else {
        // deleting up to the last row: references into the block become #REF!
        const aCxt = new RefUpdateContext(this);
        aCxt.meMode = UpdateRefMode.URM_INSDEL;
        aCxt.maRange = new ScRange(nStartCol, this.MaxRow() + 1 - 0, t, nEndCol, this.MaxRow(), t);
        aCxt.maRange.aStart.SetRow(nStartRow + nSize);
        aCxt.mnRowDelta = -nSize;
        this.UpdateReference(aCxt, pRefUndoDoc);
      }
      this.maTabs[t]!.DeleteRow(nStartCol, nEndCol, nStartRow, nSize);
    }
    this.StartAllListeners();
    this.SetDirtyAfterStructureChange();
    this.SetModified();
  }

  InsertCol(nStartRow: SCROW, nStartTab: SCTAB, nEndRow: SCROW, nEndTab: SCTAB, nStartCol: SCCOL, nSize: number, pRefUndoDoc?: ScDocument | null, pTabMark?: ScMarkData | null): boolean {
    if (nStartCol + nSize > this.MaxCol()) return false;
    const aTabs = this.TabsOf(nStartTab, nEndTab, pTabMark);
    for (const t of aTabs) if (!this.maTabs[t]!.TestInsertCol(nStartRow, nEndRow, nSize)) return false;
    this.ClearListeners();
    for (const t of aTabs) {
      const aCxt = new RefUpdateContext(this);
      aCxt.meMode = UpdateRefMode.URM_INSDEL;
      aCxt.maRange = new ScRange(nStartCol, nStartRow, t, this.MaxCol(), nEndRow, t);
      aCxt.mnColDelta = nSize;
      this.UpdateReference(aCxt, pRefUndoDoc);
      this.maTabs[t]!.InsertCol(nStartRow, nEndRow, nStartCol, nSize);
    }
    this.StartAllListeners();
    this.SetDirtyAfterStructureChange();
    this.SetModified();
    return true;
  }

  DeleteCol(nStartRow: SCROW, nStartTab: SCTAB, nEndRow: SCROW, nEndTab: SCTAB, nStartCol: SCCOL, nSize: number, pRefUndoDoc?: ScDocument | null, pTabMark?: ScMarkData | null): void {
    const aTabs = this.TabsOf(nStartTab, nEndTab, pTabMark);
    this.ClearListeners();
    for (const t of aTabs) {
      this.maTabs[t]!.DeleteArea(nStartCol, nStartRow, nStartCol + nSize - 1, nEndRow, InsertDeleteFlags.FORMULA, false);
      const aCxt = new RefUpdateContext(this);
      aCxt.meMode = UpdateRefMode.URM_INSDEL;
      aCxt.maRange = new ScRange(nStartCol + nSize, nStartRow, t, this.MaxCol(), nEndRow, t);
      aCxt.mnColDelta = -nSize;
      this.UpdateReference(aCxt, pRefUndoDoc);
      this.maTabs[t]!.DeleteCol(nStartRow, nEndRow, nStartCol, nSize);
    }
    this.StartAllListeners();
    this.SetDirtyAfterStructureChange();
    this.SetModified();
  }

  private TabsOf(nStartTab: SCTAB, nEndTab: SCTAB, pTabMark?: ScMarkData | null): SCTAB[] {
    const a: SCTAB[] = [];
    for (let t = nStartTab; t <= nEndTab; t++) if (this.HasTable(t) && (!pTabMark || pTabMark.GetTableSelect(t))) a.push(t);
    return a;
  }

  /** Update the references of all formula cells and names (UpdateReference). */
  UpdateReference(rCxt: RefUpdateContext, pUndoDoc?: ScDocument | null): void {
    if (this.pRangeName) this.pRangeName.UpdateReference(rCxt, -1);
    if (rCxt.meMode !== UpdateRefMode.URM_REORDER) {
      this.pValidationList?.UpdateReference(rCxt);
      for (let t = rCxt.maRange.aStart.Tab(); t <= rCxt.maRange.aEnd.Tab(); t++) this.maTabs[t]?.GetCondFormList().UpdateReference(rCxt);
    }
    if (this.pDBCollection && rCxt.meMode !== UpdateRefMode.URM_REORDER) {
      const r = rCxt.maRange;
      this.pDBCollection.UpdateReference(rCxt.meMode, r.aStart.Col(), r.aStart.Row(), r.aStart.Tab(), r.aEnd.Col(), r.aEnd.Row(), r.aEnd.Tab(), rCxt.mnColDelta, rCxt.mnRowDelta, rCxt.mnTabDelta);
    }
    if (this.pDPCollection && rCxt.meMode !== UpdateRefMode.URM_REORDER) this.pDPCollection.UpdateReference(rCxt.meMode, rCxt.maRange, rCxt.mnColDelta, rCxt.mnRowDelta, rCxt.mnTabDelta);
    this.pDetOpList?.UpdateReference(this, rCxt.meMode, rCxt.maRange, rCxt.mnColDelta, rCxt.mnRowDelta, rCxt.mnTabDelta);
    for (const t of this.maTabs) t?.UpdateReference(rCxt, pUndoDoc);
    // ScTable::UpdateDrawRef: the drawing objects' anchors in the moved block
    if (this.mpDrawLayer && rCxt.meMode === UpdateRefMode.URM_INSDEL) {
      const r = rCxt.maRange;
      for (let t = r.aStart.Tab(); t <= r.aEnd.Tab(); t++) this.mpDrawLayer.MoveArea(t, r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), rCxt.mnColDelta, rCxt.mnRowDelta);
    } else if (this.mpDrawLayer && rCxt.meMode === UpdateRefMode.URM_MOVE) {
      const r = rCxt.maRange;
      for (let t = r.aStart.Tab(); t <= r.aEnd.Tab(); t++) this.mpDrawLayer.MoveArea(t, r.aStart.Col() - rCxt.mnColDelta, r.aStart.Row() - rCxt.mnRowDelta, r.aEnd.Col() - rCxt.mnColDelta, r.aEnd.Row() - rCxt.mnRowDelta, rCxt.mnColDelta, rCxt.mnRowDelta);
    }
    // the charts' data sequences (ScChart2DataSequence::Notify with ScUpdateRefHint): a chart whose
    // ranges change gets a new model, so that undo's snapshot keeps the old one
    if (this.mpDrawLayer && rCxt.meMode !== UpdateRefMode.URM_REORDER) {
      for (const { pObj } of this.mpDrawLayer.GetCharts()) {
        pObj.mpChart = pObj.mpChart!.MapDataSequences((q) => (q instanceof ScChart2DataSequence ? q.UpdateReference(rCxt.meMode, rCxt.maRange, rCxt.mnColDelta, rCxt.mnRowDelta, rCxt.mnTabDelta) : q));
      }
    }
  }

  /** LimitChartArea (ScTable::LimitChartArea): a chart's range shrunk to the cells with data. */
  LimitChartArea(nTab: SCTAB, r: { nStartCol: SCCOL; nStartRow: SCROW; nEndCol: SCCOL; nEndRow: SCROW }): void {
    if (!this.FetchTable(nTab)) return;
    while (r.nStartCol < r.nEndCol && this.IsBlockEmpty(r.nStartCol, r.nStartRow, r.nStartCol, r.nEndRow, nTab)) ++r.nStartCol;
    while (r.nStartCol < r.nEndCol && this.IsBlockEmpty(r.nEndCol, r.nStartRow, r.nEndCol, r.nEndRow, nTab)) --r.nEndCol;
    while (r.nStartRow < r.nEndRow && this.IsBlockEmpty(r.nStartCol, r.nStartRow, r.nEndCol, r.nStartRow, nTab)) ++r.nStartRow;
    // reduce EndRow to the last row with data, but make sure EndRow is >= StartRow
    while (r.nEndRow > r.nStartRow && this.IsBlockEmpty(r.nStartCol, r.nEndRow, r.nEndCol, r.nEndRow, nTab)) --r.nEndRow;
  }

  /**
   * Move a block of cells by an offset (cut and paste, drag and drop): the cells are moved and
   * references to them follow (UpdateReference with URM_MOVE). rSource is the original block.
   */
  MoveBlock(rSource: ScRange, nDx: SCCOL, nDy: SCROW, nDz: SCTAB): void {
    const aDest = rSource.clone();
    aDest.Move(nDx, nDy, nDz, ScRange.Invalid(), this);
    this.ClearListeners();
    // take the cells out
    const aCells: { pos: ScAddress; p: ScCellData }[] = [];
    const aAttrs: { nCol: number; nRow1: number; nRow2: number; p: ScPatternAttr; nTab: number }[] = [];
    for (let t = rSource.aStart.Tab(); t <= rSource.aEnd.Tab(); t++) {
      const pTab = this.FetchTable(t);
      if (!pTab) continue;
      for (let c = rSource.aStart.Col(); c <= rSource.aEnd.Col(); c++) {
        const pCol = pTab.FetchColumn(c);
        if (!pCol) continue;
        const { aRows, aCells: a } = pCol.GetCellsInRange(rSource.aStart.Row(), rSource.aEnd.Row());
        for (let i = 0; i < aRows.length; i++) {
          aCells.push({ pos: new ScAddress(c, aRows[i]!, t), p: a[i]! });
          pCol.RemoveCellRaw(aRows[i]!);
        }
        for (const e of pCol.pAttrArray.CopyArea(rSource.aStart.Row(), rSource.aEnd.Row())) aAttrs.push({ nCol: c, nRow1: rSource.aStart.Row() + e.nStart, nRow2: rSource.aStart.Row() + e.nEnd, p: e.pPattern, nTab: t });
        pCol.pAttrArray.DeleteArea(rSource.aStart.Row(), rSource.aEnd.Row());
      }
    }
    // update the references of all formulas, including the moved ones
    const aCxt = new RefUpdateContext(this);
    aCxt.meMode = UpdateRefMode.URM_MOVE;
    aCxt.maRange = aDest;
    aCxt.mnColDelta = nDx;
    aCxt.mnRowDelta = nDy;
    aCxt.mnTabDelta = nDz;
    const aMoved = new Set<ScFormulaCell>();
    for (const { pos, p } of aCells) {
      if (p instanceof ScFormulaCell) {
        p.UpdateReferenceOnMove(aCxt, pos);
        aMoved.add(p);
      }
    }
    for (const t of this.maTabs) {
      if (!t) continue;
      for (const f of t.FormulaCells()) {
        if (aMoved.has(f)) continue;
        if (f.UpdateReferenceOnMove(aCxt)) f.SetDirtyVar();
      }
    }
    // overwrite the destination
    for (let t = aDest.aStart.Tab(); t <= aDest.aEnd.Tab(); t++) this.FetchTable(t)?.DeleteArea(aDest.aStart.Col(), aDest.aStart.Row(), aDest.aEnd.Col(), aDest.aEnd.Row(), InsertDeleteFlags.ALL, false);
    for (const { pos, p } of aCells) {
      const d = pos.clone();
      d.Move(nDx, nDy, nDz, ScAddress.Invalid(), this);
      const pTab = this.FetchTable(d.Tab());
      if (!pTab) continue;
      pTab.CreateColumnIfNotExists(d.Col()).SetCellRaw(d.Row(), p);
      if (p instanceof ScFormulaCell) p.SetDirtyVar();
    }
    for (const a of aAttrs) this.FetchTable(a.nTab + nDz)?.SetPatternArea(a.nCol + nDx, a.nRow1 + nDy, a.nCol + nDx, a.nRow2 + nDy, a.p);
    this.StartAllListeners();
    this.SetDirtyAfterStructureChange();
    this.SetModified();
  }

  // --- formula calculation ------------------------------------------------------------------------

  GetAutoCalc(): boolean { return this.bAutoCalc; }
  SetAutoCalc(bNewAutoCalc: boolean): void {
    const bOld = this.bAutoCalc;
    this.bAutoCalc = bNewAutoCalc;
    if (!bOld && bNewAutoCalc && !this.IsClipOrUndo()) this.CalcFormulaTree();
  }

  GetHardRecalcState(): number { return this.eHardRecalcState; }
  SetHardRecalcState(e: number): void { this.eHardRecalcState = e; }
  GetRecursionHelper(): ScRecursionHelper { return this.maRecursionHelper; }
  /** Calculate f with a recursion of its own: when it returns nothing of it is postponed. */
  WithOwnRecursion(f: () => void): void {
    const aOld = this.maRecursionHelper;
    this.maRecursionHelper = new ScRecursionHelper();
    try { f(); } finally { this.maRecursionHelper = aOld; }
  }
  IsInInterpreterTableOp(): boolean { return this.nInterpreterTableOpLevel !== 0; }
  IncInterpreterTableOpLevel(): void { this.nInterpreterTableOpLevel++; }
  DecInterpreterTableOpLevel(): void { this.nInterpreterTableOpLevel--; }
  GetRecursionIteration(): number { return this.mnRecursionIteration; }
  SetRecursionIteration(n: number): void { this.mnRecursionIteration = n; }
  IncInterpretLevel(): void { this.nInterpretLevel++; }
  DecInterpretLevel(): void { this.nInterpretLevel--; }
  IsInInterpreter(): boolean { return this.nInterpretLevel > 0; }

  /** Formula cells are not kept in a tree; dirty cells are found by their flag. */
  IsInFormulaTree(_pCell: ScFormulaCell): boolean { return false; }
  PutInFormulaTree(_pCell: ScFormulaCell): void {}
  RemoveFromFormulaTree(pCell: ScFormulaCell): void {
    this.maFormulaTrack.delete(pCell);
    this.maVolatile.delete(pCell);
  }

  AppendToFormulaTrack(pCell: ScFormulaCell): void { this.maFormulaTrack.add(pCell); }

  /** Broadcast the dirty state of the tracked formula cells to their dependents, which become
      dirty and are tracked in turn (TrackFormulas). */
  TrackFormulas(): void {
    if (this.bInTrackFormulas) return;
    this.bInTrackFormulas = true;
    try {
      while (this.maFormulaTrack.size) {
        const it = this.maFormulaTrack.values().next();
        const pCell = it.value as ScFormulaCell;
        this.maFormulaTrack.delete(pCell);
        this.pBASM.CollectListeners(pCell.aPos.Tab(), pCell.aPos.Col(), pCell.aPos.Row(), (p) => {
          const f = p as ScFormulaCell;
          if (f === pCell || f.GetDirty()) return;
          f.SetDirtyVar();
          this.maFormulaTrack.add(f);
        });
      }
    } finally {
      this.bInTrackFormulas = false;
    }
  }

  /** A cell changed: its dependents become dirty (Broadcast with ScHint DataChanged). */
  Broadcast(rAddr: ScAddress): void {
    if (this.IsClipOrUndo()) return;
    this.mnModifyCount++;
    this.pBASM.CollectListeners(rAddr.Tab(), rAddr.Col(), rAddr.Row(), (p) => {
      const f = p as ScFormulaCell;
      if (f.GetDirty()) return;
      f.SetDirtyVar();
      this.maFormulaTrack.add(f);
    });
    this.TrackFormulas();
  }

  /** The formula cells depending on a cell MULTIPLE.OPERATIONS replaces are to be recalculated, and
      are collected (ScDocument::SetTableOpDirty, ScFormulaCell::SetTableOpDirty and its tracking
      with SfxHintId::ScTableOpDirty). Cells that only recalculate always do not depend on it. */
  SetTableOpDirty(rAddr: ScAddress): void {
    const aTrack: ScAddress[] = [rAddr];
    const pCell = this.GetFormulaCell(rAddr);
    if (pCell) this.AddTableOpFormulaCell(pCell);
    for (let a = aTrack.pop(); a; a = aTrack.pop())
      this.pBASM.CollectListeners(a.Tab(), a.Col(), a.Row(), (p) => {
        const f = p as ScFormulaCell;
        if (this.AddTableOpFormulaCell(f)) aTrack.push(f.aPos);
      }, false);
  }

  /** Collect a notified cell; false if it is known already. (Upstream asks the cell's flag, which an
      enclosing MULTIPLE.OPERATIONS may have set.) */
  private AddTableOpFormulaCell(pCell: ScFormulaCell): boolean {
    const p = this.m_TableOpList[this.m_TableOpList.length - 1];
    if (!p?.bCollectNotifications || p.aNotifiedFormulaCells.has(pCell)) return false;
    p.aNotifiedFormulaCells.set(pCell, { bDirty: pCell.GetDirty(), bTableOpDirty: pCell.bTableOpDirty });
    pCell.bTableOpDirty = true;
    return true;
  }

  /** A block changed (BroadcastCells). */
  BroadcastRange(nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW): void {
    if (this.IsClipOrUndo()) return;
    this.mnModifyCount++;
    this.pBASM.CollectRangeListeners(new ScRange(nCol1, nRow1, nTab, nCol2, nRow2, nTab), (p) => {
      const f = p as ScFormulaCell;
      if (f.GetDirty()) return;
      f.SetDirtyVar();
      this.maFormulaTrack.add(f);
    });
    this.TrackFormulas();
  }

  StartListeningCell(rAddress: ScAddress, pListener: ScListener): void { this.pBASM.StartListeningCell(rAddress, pListener); }
  EndListeningCell(rAddress: ScAddress, pListener: ScListener): void { this.pBASM.EndListeningCell(rAddress, pListener); }
  StartListeningArea(rRange: ScRange, pListener: ScListener): void {
    this.pBASM.StartListeningArea(rRange, pListener);
    if (rRange.aStart.Row() === 0x7fffffff) this.maVolatile.add(pListener as ScFormulaCell);
  }
  EndListeningArea(rRange: ScRange, pListener: ScListener): void {
    this.pBASM.EndListeningArea(rRange, pListener);
    if (rRange.aStart.Row() === 0x7fffffff) this.maVolatile.delete(pListener as ScFormulaCell);
  }
  GetBASM(): ScBroadcastAreaSlotMachine { return this.pBASM; }

  /** Drop all listeners (before a structural change). */
  ClearListeners(): void {
    this.pBASM.Clear();
    this.maVolatile.clear();
    for (const t of this.maTabs) if (t) for (const f of t.FormulaCells()) { f.mvListened = []; f.mbListensAlways = false; }
  }

  /** Let all formula cells listen to their references (StartAllListeners). */
  StartAllListeners(): void {
    if (this.IsClipOrUndo()) return;
    for (const t of this.maTabs) if (t) for (const f of t.FormulaCells()) f.StartListeningTo(this);
  }

  /** Mark all formula cells dirty (SetAllFormulasDirty), calculating them if AutoCalc is on. */
  SetAllFormulasDirty(): void {
    for (const t of this.maTabs) if (t) for (const f of t.FormulaCells()) f.SetDirtyVar();
  }

  private SetDirtyAfterStructureChange(): void {
    // Structural changes may change any result (positions, deleted references).
    this.SetAllFormulasDirty();
  }

  /** Interpret all dirty formula cells (CalcFormulaTree; "Recalculate" when AutoCalc is off). */
  CalcFormulaTree(bOnlyForced = false, bProgressBar = false, bSetAllDirty = true): void {
    void bOnlyForced; void bProgressBar; void bSetAllDirty;
    const bOldAutoCalc = this.bAutoCalc;
    this.bAutoCalc = true;
    try {
      for (const t of this.maTabs) if (t) for (const f of t.FormulaCells()) if (f.GetDirty()) f.Interpret();
    } finally {
      this.bAutoCalc = bOldAutoCalc;
    }
  }

  /** Recalculate everything (CalcAll, "Hard Recalc"): all formulas dirty and interpreted. */
  CalcAll(): void {
    this.SetAllFormulasDirty();
    this.CalcFormulaTree();
  }

  /** Recalculate volatile cells (RAND, NOW): they are dirty after every change. */
  CalcVolatile(): void {
    for (const f of this.maVolatile) f.SetDirtyVar();
  }

  /**
   * After loading (CalcAfterLoad with ScFormulaCell::CalcAfterLoad and SetDirtyAfterLoad): the
   * formula cells listen to their references; those whose results were loaded stay clean, cells
   * without a result, with a non-finite result and volatile ones (recalc mode always or on load)
   * are dirty and calculated. bHardRecalc (the "always recalculate" load setting) makes all dirty.
   */
  CalcAfterLoad(bStartListening = true, bHardRecalc = false): void {
    if (this.bIsClip) return; // Excel data is loaded from the Clipboard to a Clip-Doc
    this.bCalcingAfterLoad = true;
    try {
      this.ClearListeners();
      for (const t of this.maTabs) {
        if (!t) continue;
        for (const f of t.FormulaCells()) {
          if (!f.GetDirty() && !Number.isFinite(f.GetRawValue())) f.SetDirtyVar();
          if (bStartListening) f.StartListeningTo(this);
          if (!f.GetCode().IsRecalcModeNormal()) f.SetDirtyVar();
          if (f.GetCode().IsRecalcModeAlways()) f.SetDirtyVar();
          if (bHardRecalc) f.SetDirtyVar();
        }
      }
    } finally {
      this.bCalcingAfterLoad = false;
    }
    if (this.bAutoCalc) this.CalcFormulaTree();
  }

  /** Insert an array formula over a block (InsertMatrixFormula): the origin holds the formula,
      the other cells refer to it (ocMatRef). */
  InsertMatrixFormula(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, rMark: ScMarkData, rFormula: string, pArr: ScTokenArray | null = null, eGram: FormulaGrammar.Grammar = FormulaGrammar.GRAM_DEFAULT): void {
    const nTab1 = rMark.GetFirstSelected();
    const aPos = new ScAddress(nCol1, nRow1, nTab1);
    const pCell = pArr ? new ScFormulaCell(this, aPos, pArr, eGram, ScMatrixMode.Formula) : new ScFormulaCell(this, aPos, rFormula, eGram, ScMatrixMode.Formula);
    pCell.SetMatColsRows(nCol2 - nCol1 + 1, nRow2 - nRow1 + 1);
    for (const nTab of rMark) {
      const p = nTab === nTab1 ? pCell : pCell.Clone(new ScAddress(nCol1, nRow1, nTab));
      this.FetchTable(nTab)?.SetFormulaCell(nCol1, nRow1, p);
    }
    const aRefData = new ScSingleRefData();
    aRefData.InitFlags();
    aRefData.SetRelCol(0);
    aRefData.SetRelRow(0);
    aRefData.SetRelTab(0); // 2D matrix, always same sheet
    for (const nTab of rMark) {
      for (let j = nCol1; j <= nCol2; j++) {
        for (let k = nRow1; k <= nRow2; k++) {
          if (j === nCol1 && k === nRow1) continue;
          const aPosK = new ScAddress(j, k, nTab);
          const r = aRefData.clone();
          r.SetAddress(this.GetSheetLimits(), new ScAddress(nCol1, nRow1, nTab), aPosK);
          const aArr = new ScTokenArray(this);
          aArr.AddMatrixSingleReference(r);
          const pRef = new ScFormulaCell(this, aPosK, aArr, eGram, ScMatrixMode.Reference);
          this.FetchTable(nTab)?.SetFormulaCell(j, k, pRef);
        }
      }
    }
    void ocMatRef;
    this.SetModified();
  }

  /** Data > Multiple Operations (documen4.cxx): fill a block, whose first column or row (or both) holds
      the values, with MULTIPLE.OPERATIONS formulas. */
  InsertTableOp(rParam: ScTabOpParam, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, rMark: ScMarkData): void {
    if (nCol2 < nCol1) [nCol1, nCol2] = [nCol2, nCol1];
    if (nRow2 < nRow1) [nRow1, nRow2] = [nRow2, nRow1];
    const nMax = this.GetTableCount();
    const nTab1 = [...rMark].find((rTab) => rTab < nMax && this.HasTable(rTab));
    if (nTab1 === undefined) return; // No table marked

    const aRef = new ScRefAddress();
    let aForString = '=' + FormulaCompiler.GetNativeSymbol(ocTableOp) + FormulaCompiler.GetNativeSymbol(ocOpen);

    const sSep = FormulaCompiler.GetNativeSymbol(ocSep);
    if (rParam.meMode === ScTabOpMode.Column) { // column only
      aRef.Set(rParam.aRefFormulaCell.GetAddress(), true, false, false);
      aForString += aRef.GetRefString(this, nTab1) + sSep + rParam.aRefColCell.GetRefString(this, nTab1) + sSep;
      aRef.Set(nCol1, nRow1, nTab1, false, true, true);
      aForString += aRef.GetRefString(this, nTab1);
      nCol1++;
      nCol2 = Math.min(nCol2, rParam.aRefFormulaEnd.Col() - rParam.aRefFormulaCell.Col() + nCol1 + 1);
    } else if (rParam.meMode === ScTabOpMode.Row) { // row only
      aRef.Set(rParam.aRefFormulaCell.GetAddress(), false, true, false);
      aForString += aRef.GetRefString(this, nTab1) + sSep + rParam.aRefRowCell.GetRefString(this, nTab1) + sSep;
      aRef.Set(nCol1, nRow1, nTab1, true, false, true);
      aForString += aRef.GetRefString(this, nTab1);
      nRow1++;
      nRow2 = Math.min(nRow2, rParam.aRefFormulaEnd.Row() - rParam.aRefFormulaCell.Row() + nRow1 + 1);
    } else { // both
      aForString += rParam.aRefFormulaCell.GetRefString(this, nTab1) + sSep + rParam.aRefColCell.GetRefString(this, nTab1) + sSep;
      aRef.Set(nCol1, nRow1 + 1, nTab1, false, true, true);
      aForString += aRef.GetRefString(this, nTab1) + sSep + rParam.aRefRowCell.GetRefString(this, nTab1) + sSep;
      aRef.Set(nCol1 + 1, nRow1, nTab1, true, false, true);
      aForString += aRef.GetRefString(this, nTab1);
      nCol1++; nRow1++;
    }
    aForString += FormulaCompiler.GetNativeSymbol(ocClose);

    const aRefCell = new ScFormulaCell(this, new ScAddress(nCol1, nRow1, nTab1), aForString, FormulaGrammar.GRAM_NATIVE, ScMatrixMode.NONE);
    for (let j = nCol1; j <= nCol2; j++)
      for (let k = nRow1; k <= nRow2; k++)
        for (const rTab of rMark) {
          if (rTab >= nMax) break;
          this.FetchTable(rTab)?.SetFormulaCell(j, k, aRefCell.Clone(new ScAddress(j, k, rTab)));
        }
    this.SetModified();
  }

  // --- document functions (documen3.cxx, document.cxx): fill, sort, selection, merge contents ----

  /** Whether undo actions are recorded for this document (IsUndoEnabled). */
  IsUndoEnabled(): boolean { return this.mbUndoEnabled; }
  EnableUndo(bVal: boolean): void { this.mbUndoEnabled = bVal; }

  /** Fill the marked sheets from a source block (ScDocument::Fill). */
  Fill(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, rMark: ScMarkData, nFillCount: number, eFillDir: FillDir = FillDir.FILL_TO_BOTTOM, eFillCmd: FillCmd = FillCmd.FILL_LINEAR, eFillDateCmd: FillDateCmd = FillDateCmd.FILL_DAY, nStepValue = 1.0, nMaxValue = 1e307): void {
    if (nCol2 < nCol1) [nCol1, nCol2] = [nCol2, nCol1];
    if (nRow2 < nRow1) [nRow1, nRow2] = [nRow2, nRow1];
    for (const nTab of rMark) {
      if (nTab >= this.maTabs.length) break;
      this.maTabs[nTab]?.Fill(nCol1, nRow1, nCol2, nRow2, nFillCount, eFillDir, eFillCmd, eFillDateCmd, nStepValue, 0, nMaxValue);
    }
    this.SetModified();
  }

  /** The count of empty rows or columns at an edge of a block (GetEmptyLinesInBlock). */
  GetEmptyLinesInBlock(nStartCol: SCCOL, nStartRow: SCROW, nStartTab: SCTAB, nEndCol: SCCOL, nEndRow: SCROW, nEndTab: SCTAB, eDir: ScDirection): number {
    if (nEndCol < nStartCol) [nStartCol, nEndCol] = [nEndCol, nStartCol];
    if (nEndRow < nStartRow) [nStartRow, nEndRow] = [nEndRow, nStartRow];
    void nEndTab;
    return this.FetchTable(nStartTab)?.GetEmptyLinesInBlock(nStartCol, nStartRow, nEndCol, nEndRow, eDir) ?? 0;
  }

  Sort(nTab: SCTAB, rSortParam: ScSortParam, bKeepQuery: boolean, bUpdateRefs: boolean, pUndo?: ReorderParam | null): void {
    this.FetchTable(nTab)?.Sort(rSortParam, bKeepQuery, bUpdateRefs, pUndo);
    this.SetModified();
  }

  Reorder(rParam: ReorderParam): void {
    this.FetchTable(rParam.maSortRange.aStart.Tab())?.Reorder(rParam);
    this.SetModified();
  }

  /** Delete content of the marked cells by flags (DeleteSelection). */
  DeleteSelection(nDelFlag: InsertDeleteFlags, rMark: ScMarkData, bBroadcast = true): void {
    for (const nTab of rMark) this.DeleteSelectionTab(nTab, nDelFlag, rMark, bBroadcast);
  }

  DeleteSelectionTab(nTab: SCTAB, nDelFlag: InsertDeleteFlags, rMark: ScMarkData, bBroadcast = true): void {
    const t = this.FetchTable(nTab);
    if (!t) return;
    for (const r of rMark.GetMarkedRangesForTab(nTab)) t.DeleteArea(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), nDelFlag, bBroadcast);
    this.SetModified();
  }

  /** Join the strings of a block into its first cell, emptying the others (DoMergeContents). */
  DoMergeContents(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): void {
    let aTotal = '';
    let aCell: ScCellData | undefined;
    for (let nRow = nStartRow; nRow <= nEndRow; nRow++)
      for (let nCol = nStartCol; nCol <= nEndCol; nCol++) {
        const aCellStr = this.GetString(nCol, nRow, nTab);
        if (aCellStr) {
          if (aTotal) aTotal += ' ';
          aTotal += aCellStr;
          const aPos = new ScAddress(nCol, nRow, nTab);
          if (this.GetCellType(aPos) === 4 /* CELLTYPE_EDIT */ && aCell === undefined) aCell = this.GetEditText(aPos)!.Clone();
        }
        if (nCol !== nStartCol || nRow !== nStartRow) this.SetString(nCol, nRow, nTab, '');
      }
    if (aCell === undefined || this.GetString(nStartCol, nStartRow, nTab)) this.SetString(nStartCol, nStartRow, nTab, aTotal);
    else this.SetCellData(new ScAddress(nStartCol, nStartRow, nTab), aCell);
  }

  /** Empty a block except its first cell (DoEmptyBlock). */
  DoEmptyBlock(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): void {
    for (let nRow = nStartRow; nRow <= nEndRow; nRow++)
      for (let nCol = nStartCol; nCol <= nEndCol; nCol++) if (nCol !== nStartCol || nRow !== nStartRow) this.SetString(nCol, nRow, nTab, '');
  }

  /** Extend the start of a range to the origins of the merged cells overlapping it
      (ExtendOverlapped). */
  ExtendOverlapped(rRange: ScRange): void {
    for (let nTab = rRange.aStart.Tab(); nTab <= rRange.aEnd.Tab(); nTab++) {
      const t = this.FetchTable(nTab);
      if (!t) continue;
      for (let nCol = rRange.aStart.Col(); nCol <= Math.min(rRange.aEnd.Col(), t.GetAllocatedColumnsCount() - 1); nCol++) {
        for (const e of t.FetchColumn(nCol)!.pAttrArray.CopyArea(rRange.aStart.Row(), rRange.aEnd.Row())) {
          if (!e.pPattern.IsOverlapped()) continue;
          const o = t.GetMergeOrigin(nCol, rRange.aStart.Row() + e.nStart);
          if (o.nCol < rRange.aStart.Col()) rRange.aStart.SetCol(o.nCol);
          if (o.nRow < rRange.aStart.Row()) rRange.aStart.SetRow(o.nRow);
        }
      }
    }
  }

  /** Mark the formula cells of a range dirty and broadcast the change (SetDirty). */
  SetDirty(rRange: ScRange, bIncludeEmptyCells = true): void {
    for (let nTab = rRange.aStart.Tab(); nTab <= rRange.aEnd.Tab(); nTab++) {
      const t = this.FetchTable(nTab);
      if (!t) continue;
      for (let nCol = rRange.aStart.Col(); nCol <= Math.min(rRange.aEnd.Col(), t.GetAllocatedColumnsCount() - 1); nCol++)
        t.FetchColumn(nCol)!.ForEachCell(rRange.aStart.Row(), rRange.aEnd.Row(), (_r, p) => { if (p instanceof ScFormulaCell) p.SetDirtyVar(); });
      if (bIncludeEmptyCells) this.BroadcastRange(nTab, rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row());
    }
  }

  /** Whether a block has no cells (IsEmptyData). */
  IsEmptyData(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): boolean { return this.IsBlockEmpty(nStartCol, nStartRow, nEndCol, nEndRow, nTab); }

  /** Whether a block has cell notes (HasNote). */
  HasNote(nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW): boolean {
    const t = this.FetchTable(nTab);
    if (!t) return false;
    for (let nCol = nStartCol; nCol <= Math.min(nEndCol, t.GetAllocatedColumnsCount() - 1); nCol++)
      if (t.FetchColumn(nCol)!.GetNoteRows().some((r) => r >= nStartRow && r <= nEndRow)) return true;
    return false;
  }

  /**
   * Shrink a range to the part with data (ShrinkToUsedDataArea, reduced: the data area extras
   * are not considered): empty trailing rows and columns go, leading ones too unless sticky.
   */
  ShrinkToUsedDataArea(nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, bColumnsOnly: boolean, bStickyTopRow = false, bStickyLeftCol = false): { bShrunk: boolean; nStartCol: SCCOL; nStartRow: SCROW; nEndCol: SCCOL; nEndRow: SCROW; bFound: boolean } {
    const t = this.FetchTable(nTab);
    const r = { bShrunk: false, nStartCol, nStartRow, nEndCol, nEndRow, bFound: false };
    if (!t) return r;
    if (t.IsBlockEmpty(nStartCol, nStartRow, nEndCol, nEndRow)) return r;
    r.bFound = true;
    while (r.nEndCol > r.nStartCol && t.IsBlockEmpty(r.nEndCol, r.nStartRow, r.nEndCol, r.nEndRow)) { r.nEndCol--; r.bShrunk = true; }
    if (!bStickyLeftCol) while (r.nStartCol < r.nEndCol && t.IsBlockEmpty(r.nStartCol, r.nStartRow, r.nStartCol, r.nEndRow)) { r.nStartCol++; r.bShrunk = true; }
    if (!bColumnsOnly) {
      const nLast = t.GetLastDataRow(r.nStartCol, r.nEndCol, r.nEndRow);
      if (nLast >= r.nStartRow && nLast < r.nEndRow) { r.nEndRow = nLast; r.bShrunk = true; }
      if (!bStickyTopRow) while (r.nStartRow < r.nEndRow && t.IsBlockEmpty(r.nStartCol, r.nStartRow, r.nEndCol, r.nStartRow)) { r.nStartRow++; r.bShrunk = true; }
    }
    return r;
  }

  // --- clip and undo documents ---------------------------------------------------------------------

  // --- database ranges (documen3.cxx, documen2.cxx) -------------------------------------------------

  GetDBCollection(): ScDBCollection {
    // (upstream creates it with the document; created on demand here)
    return (this.pDBCollection ??= new ScDBCollection(this));
  }
  // --- the Detective's operations (documen3.cxx) ---

  GetDetOpList(): ScDetOpList | null { return this.pDetOpList; }
  SetDetOpList(pNew: ScDetOpList | null): void { this.pDetOpList = pNew; this.SetModified(); }
  HasDetectiveOperations(): boolean { return !!this.pDetOpList && this.pDetOpList.Count() > 0; }
  AddDetectiveOperation(rData: ScDetOpData): void {
    (this.pDetOpList ??= new ScDetOpList()).Append(rData);
    this.SetModified();
  }
  ClearDetectiveOperations(): void { this.SetDetOpList(null); } // deletes also the entries

  HasPivotTable(): boolean { return !!this.pDPCollection && this.pDPCollection.GetCount() > 0; }

  GetDPCollection(): ScDPCollection { return (this.pDPCollection ??= new ScDPCollection(this)); }

  GetExistingDPCollection(): ScDPCollection | null { return this.pDPCollection; }

  HasSubTotalCells(rRange: ScRange): boolean {
    for (const aIter of new ScCellIterator(this, rRange).cells()) {
      if (aIter.aCell.getType() !== CELLTYPE_FORMULA) continue;

      if (aIter.aCell.getFormula()!.IsSubTotal()) return true;
    }
    return false; // none found
  }

  /** The pivot table whose output range contains the cell. */
  GetDPAtCursor(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): ScDPObject | null {
    if (!this.pDPCollection) return null;

    const aPos = new ScAddress(nCol, nRow, nTab);
    const nCount = this.pDPCollection.GetCount();
    for (let i = 0; i < nCount; i++) if (this.pDPCollection.at(i).GetOutRange().Contains(aPos)) return this.pDPCollection.at(i);

    return null;
  }

  GetDPAtBlock(rBlock: ScRange): ScDPObject | null {
    if (!this.pDPCollection) return null;

    //  Take the last one, like in ScDocument::GetDPAtCursor
    for (let i = this.pDPCollection.GetCount(); i-- > 0;) if (this.pDPCollection.at(i).GetOutRange().Contains(rBlock)) return this.pDPCollection.at(i);

    return null;
  }

  SetDBCollection(pNewDBCollection: ScDBCollection | null, bRemoveAutoFilter = false): void {
    if (pNewDBCollection && bRemoveAutoFilter) {
      //  remove AutoFilter flags of database ranges that are no longer in the new collection
      for (const pOldData of this.pDBCollection?.getNamedDBs() ?? []) {
        if (!pOldData.HasAutoFilter()) continue;
        const aOldRange = pOldData.GetArea();
        let bFound = false;
        const pNewData = pNewDBCollection.getNamedDBs().findByUpperName(pOldData.GetUpperName());
        if (pNewData && pNewData.HasAutoFilter()) bFound = pNewData.GetArea().aStart.equals(aOldRange.aStart);
        if (!bFound) {
          aOldRange.aEnd.SetRow(aOldRange.aStart.Row());
          this.RemoveFlagsTab(aOldRange.aStart.Col(), aOldRange.aStart.Row(), aOldRange.aEnd.Col(), aOldRange.aEnd.Row(), aOldRange.aStart.Tab(), ScMF.Auto);
        }
      }
    }
    this.pDBCollection = pNewDBCollection;
  }

  /** The sheet-local anonymous database range of nTab, or the document global temporary one
      without a sheet. */
  GetAnonymousDBData(nTab?: SCTAB): ScDBData | null {
    if (nTab === undefined) return this.mpAnonymousDBData;
    if (this.HasTable(nTab)) return this.maTabs[nTab]!.GetAnonymousDBData();
    return null;
  }

  SetAnonymousDBData(nTab: SCTAB | ScDBData | null, pDBData?: ScDBData | null): void {
    if (typeof nTab === 'number') {
      if (this.HasTable(nTab)) this.maTabs[nTab]!.SetAnonymousDBData(pDBData ?? null);
    } else this.mpAnonymousDBData = nTab;
  }

  /** The sheet-local anonymous ranges follow their sheet's new index. */
  private UpdateAnonymousDBTabs(): void {
    for (let i = 0; i < this.maTabs.length; i++) {
      const p = this.maTabs[i]?.GetAnonymousDBData();
      if (p && p.GetTab() !== i) {
        const a = p.GetAreaVars();
        p.SetArea(i, a.nCol1, a.nRow1, a.nCol2, a.nRow2);
      }
    }
  }

  GetDBAtCursor(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, ePortion: ScDBDataPortion): ScDBData | null {
    return this.pDBCollection ? this.pDBCollection.GetDBAtCursor(nCol, nRow, nTab, ePortion) : (this.GetAnonymousDBData(nTab)?.IsDBAtCursor(nCol, nRow, nTab, ePortion) ? this.GetAnonymousDBData(nTab) : null);
  }

  GetDBAtArea(nTab: SCTAB, nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW): ScDBData | null {
    return this.GetDBCollection().GetDBAtArea(nTab, nCol1, nRow1, nCol2, nRow2);
  }

  /** Filter the rows of a database range (Query). @returns the count of rows shown. */
  Query(nTab: SCTAB, rQueryParam: ScQueryParam, bKeepSub: boolean): SCSIZE {
    if (this.HasTable(nTab)) {
      const n = this.maTabs[nTab]!.Query(rQueryParam, bKeepSub);
      this.SetModified();
      return n;
    }
    return 0;
  }

  /** The hidden and filtered rows of a sheet (for the undo of an in-place filter). */
  GetRowFilterState(nTab: SCTAB): { hidden: unknown; filtered: unknown } | null {
    const t = this.FetchTable(nTab);
    return t ? { hidden: t.GetRowHeightsState(), filtered: t.GetFilteredRowsState() } : null;
  }
  SetRowFilterState(nTab: SCTAB, s: { hidden: unknown; filtered: unknown }): void {
    const t = this.FetchTable(nTab);
    if (!t) return;
    t.SetRowHeightsState(s.hidden as ReturnType<ScTable['GetRowHeightsState']>);
    t.SetFilteredRowsState(s.filtered as ReturnType<ScTable['GetFilteredRowsState']>);
  }

  /** Mark the SUBTOTAL and AGGREGATE formulas dirty, their results depend on the filtered rows
      (SetSubTotalCellsDirty; reduced: all of them, not only those referring to the range). */
  SetSubTotalCellsDirty(rDirtyRange: ScRange): void {
    void rDirtyRange;
    for (const t of this.maTabs) {
      if (!t) continue;
      for (const f of t.FormulaCells()) if (f.IsSubTotal()) f.SetDirty();
    }
  }

  /** Whether the first row of the range is a header (all texts above a row with something else). */
  HasColHeader(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): boolean {
    return this.HasTable(nTab) ? this.maTabs[nTab]!.HasColHeader(nStartCol, nStartRow, nEndCol, nEndRow) : false;
  }
  HasRowHeader(nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, nTab: SCTAB): boolean {
    return this.HasTable(nTab) ? this.maTabs[nTab]!.HasRowHeader(nStartCol, nStartRow, nEndCol, nEndRow) : false;
  }

  /** Whether the area has AutoFilter buttons (HasAutoFilter): the database range at the cursor
      has an AutoFilter, or all header cells have the button flag. */
  HasAutoFilter(nCurCol: SCCOL, nCurRow: SCROW, nCurTab: SCTAB): boolean {
    const pDBData = this.GetDBAtCursor(nCurCol, nCurRow, nCurTab, ScDBDataPortion.AREA);
    let bHasAutoFilter = pDBData !== null;
    if (pDBData) {
      if (pDBData.HasHeader()) {
        const aParam = pDBData.GetQueryParam();
        const nRow = aParam.nRow1;
        for (let nCol = aParam.nCol1; nCol <= aParam.nCol2 && bHasAutoFilter; nCol++) {
          const nFlag = this.GetAttr(nCol, nRow, nCurTab, 'ATTR_MERGE_FLAG');
          if (!(nFlag & ScMF.Auto)) bHasAutoFilter = false;
        }
      } else bHasAutoFilter = false;
    }
    return bHasAutoFilter;
  }

  // --- validity (documen4.cxx) and conditional formats (documen4.cxx, table1.cxx) ---

  /** Insert a validation, or find an equal one; @returns its key, 0 for an empty one
      (AddValidationEntry). */
  AddValidationEntry(rNew: ScValidationData): number {
    if (rNew.IsEmpty()) return 0; // empty is always 0

    if (!this.pValidationList) this.pValidationList = new ScValidationDataList();

    let nMax = 0;
    for (const pData of this.pValidationList) {
      const nKey = pData.GetKey();
      if (pData.EqualEntries(rNew)) return nKey;
      if (nKey > nMax) nMax = nKey;
    }

    // might be called from ScPatternAttr::MigrateToDocument; thus clone (real copy)
    const nNewKey = nMax + 1;
    const pInsert = rNew.Clone(this);
    pInsert.SetKey(nNewKey);
    this.pValidationList.InsertNew(pInsert);
    return nNewKey;
  }

  GetValidationEntry(nIndex: number): ScValidationData | null {
    if (this.pValidationList) return this.pValidationList.GetData(nIndex);
    return null;
  }

  GetValidationList(): ScValidationDataList | null { return this.pValidationList; }
  SetValidationList(p: ScValidationDataList | null): void { this.pValidationList = p; }

  /** The conditional formats of a sheet (GetCondFormList). */
  GetCondFormList(nTab: SCTAB): ScConditionalFormatList | null {
    return this.HasTable(nTab) ? this.maTabs[nTab]!.GetCondFormList() : null;
  }
  SetCondFormList(pList: ScConditionalFormatList, nTab: SCTAB): void {
    if (this.HasTable(nTab)) this.maTabs[nTab]!.SetCondFormList(pList);
  }

  /** Add a conditional format to its sheet; @returns its key (AddCondFormat). */
  AddCondFormat(pNew: ScConditionalFormat, nTab: SCTAB): number {
    if (!this.HasTable(nTab)) return 0;
    const pList = this.maTabs[nTab]!.GetCondFormList();
    const nKey = pList.getMaxKey() + 1;
    pNew.SetKey(nKey);
    pList.InsertNew(pNew);
    return nKey;
  }

  /** Add a conditional format's key to the cells of the ranges (AddCondFormatData). */
  AddCondFormatData(rRanges: Iterable<ScRange>, nTab: SCTAB, nIndex: number): void {
    for (const r of rRanges) this.ForEachPatternRun(r, nTab, (c, r1, r2, p) => {
      const a = p.GetItem('ATTR_CONDITIONAL');
      if (!a.includes(nIndex)) this.ApplyPatternAreaTab(c, r1, c, r2, nTab, { ATTR_CONDITIONAL: [...a, nIndex] });
    });
  }

  /** Remove a conditional format's key from the cells of the ranges (RemoveCondFormatData). */
  RemoveCondFormatData(rRanges: Iterable<ScRange>, nTab: SCTAB, nIndex: number): void {
    for (const r of rRanges) this.ForEachPatternRun(r, nTab, (c, r1, r2, p) => {
      const a = p.GetItem('ATTR_CONDITIONAL');
      if (a.includes(nIndex)) this.ApplyPatternAreaTab(c, r1, c, r2, nTab, { ATTR_CONDITIONAL: a.filter((k) => k !== nIndex) });
    });
  }

  /** The runs of equal patterns of a range, per column. */
  private ForEachPatternRun(r: ScRange, nTab: SCTAB, f: (nCol: SCCOL, nRow1: SCROW, nRow2: SCROW, p: ScPatternAttr) => void): void {
    for (let c = r.aStart.Col(); c <= r.aEnd.Col(); c++) {
      for (let nRow = r.aStart.Row(); nRow <= r.aEnd.Row();) {
        const p = this.GetPattern(c, nRow, nTab);
        let nEnd = nRow;
        while (nEnd < r.aEnd.Row() && this.GetPattern(c, nEnd + 1, nTab) === p) nEnd++;
        f(c, nRow, nEnd, p);
        nRow = nEnd + 1;
      }
    }
  }

  /** GetCondFormat: the first conditional format of a cell. */
  GetCondFormat(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): ScConditionalFormat | null {
    let nIndex = 0;
    const rCondFormats = this.GetAttr(nCol, nRow, nTab, 'ATTR_CONDITIONAL');

    if (rCondFormats.length) nIndex = rCondFormats[0]!;

    if (nIndex) {
      const pCondFormList = this.GetCondFormList(nTab);
      if (pCondFormList) return pCondFormList.GetFormat(nIndex);
    }

    return null;
  }

  /** The cell style of the conditional formats that hold for a cell ('' for none; the formats
      are tried in the order of ATTR_CONDITIONAL, GetCondResult). */
  GetCondResult(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): string {
    const rKeys = this.GetAttr(nCol, nRow, nTab, 'ATTR_CONDITIONAL');
    if (!rKeys.length) return '';
    const pList = this.GetCondFormList(nTab);
    if (!pList) return '';
    const aPos = new ScAddress(nCol, nRow, nTab);
    const aCell = this.GetRefCellValue(aPos);
    for (const nKey of rKeys) {
      const pForm = pList.GetFormat(nKey);
      if (!pForm) continue;
      const aStyle = pForm.GetCellStyle(aCell, aPos);
      if (aStyle) return aStyle;
    }
    return '';
  }

  /** The attributes of a conditional format's cell style: its own and those of its parents below
      Default (the item set upstream's GetCondResult returns). */
  GetCondStyleItems(rStyleName: string): ScItemSet {
    const aItems: ScItemSet = {};
    const rPool = this.GetStyleSheetPool();
    const chain: ScItemSet[] = [];
    for (let p = rStyleName ? rPool.Find(rStyleName) : null, n = 0; p && p.GetName() !== 'Default' && n < 20; p = p.GetParent() ? rPool.Find(p.GetParent()) : null, n++) chain.unshift(p.GetItemSet());
    for (const set of chain) Object.assign(aItems, set);
    return aItems;
  }

  TestRemoveSubTotals(nTab: SCTAB, rParam: ScSubTotalParam): boolean { return this.HasTable(nTab) ? this.maTabs[nTab]!.TestRemoveSubTotals(rParam) : false; }
  RemoveSubTotals(nTab: SCTAB, rParam: ScSubTotalParam): void { if (this.HasTable(nTab)) this.maTabs[nTab]!.RemoveSubTotals(rParam); }
  DoSubTotals(nTab: SCTAB, rParam: ScSubTotalParam): boolean { return this.HasTable(nTab) ? this.maTabs[nTab]!.DoSubTotals(rParam) : false; }

  /** The records shown and the records of the AutoFilter range at the position (GetFilterSelCount). */
  GetFilterSelCount(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): { nSelected: SCSIZE; nTotal: SCSIZE } {
    if (this.HasTable(nTab)) {
      const pDBData = this.GetDBAtCursor(nCol, nRow, nTab, ScDBDataPortion.AREA);
      if (pDBData && pDBData.HasAutoFilter()) return pDBData.GetFilterSelCount();
    }
    return { nSelected: 0, nTotal: 0 };
  }

  /** The entries of a column of the database range at the position, for the AutoFilter
      (GetFilterEntries): with bFiltering, entries in rows another column's filter hides are
      marked hidden. */
  GetFilterEntries(nCol: SCCOL, nRow: SCROW, nTab: SCTAB, rFilterEntries: ScFilterEntries): void {
    // (upstream's collection always exists; the sheet's anonymous range is found without named ones)
    if (!this.HasTable(nTab)) return;
    const pDBData = this.GetDBCollection().GetDBAtCursor(nCol, nRow, nTab, ScDBDataPortion.AREA); //!??
    if (!pDBData) return;
    // Do not extend DBArea automatically in case of Table Styles with Total row
    if (!pDBData.HasTotals() && pDBData.GetName() === STR_DB_LOCAL_NONAME) pDBData.ExtendDataArea(this);

    const { nRow1: nAreaRow1, nRow2: nAreaRow2 } = pDBData.GetAreaVars();
    let nStartRow = nAreaRow1;
    if (pDBData.HasHeader()) ++nStartRow;

    const aParam = pDBData.GetQueryParam();
    // Return all filter entries, if a filter condition is connected with a boolean OR
    let bFilter = true;
    const nEntryCount = aParam.GetEntryCount();
    for (let i = 0; i < nEntryCount && aParam.GetEntry(i).bDoQuery; ++i) {
      const rEntry = aParam.GetEntry(i);
      if (rEntry.eConnect !== ScQueryConnect.SC_AND) {
        bFilter = false;
        break;
      }
    }

    if (bFilter) this.maTabs[nTab]!.GetFilteredFilterEntries(nCol, nStartRow, nAreaRow2, aParam, rFilterEntries, bFilter);
    else this.maTabs[nTab]!.GetFilterEntries(nCol, nStartRow, nAreaRow2, rFilterEntries, bFilter);

    sortAndRemoveDuplicates(rFilterEntries.maStrData, aParam.bCaseSens);
  }

  /** Make this (undo) document hold sheets nTab1..nTab2 of rSrcDoc with its styles (InitUndo). */
  InitUndo(rSrcDoc: ScDocument, nTab1: SCTAB, nTab2: SCTAB, bColInfo = false, bRowInfo = false): void {
    void bColInfo; void bRowInfo;
    this.mxStylePool.CopyStylesFrom(rSrcDoc.mxStylePool);
    this.mpCellAttributeHelper = new CellAttributeHelper(this.mxStylePool.GetStandardStyle());
    this.maTabs = [];
    for (let i = 0; i <= nTab2; i++) this.maTabs.push(null);
    for (let n = nTab1; n <= nTab2; n++) {
      const t = new ScTable(this, n, rSrcDoc.GetName(n) ?? '');
      this.maTabs[n] = t;
    }
  }

  /** Add sheets to an undo document (AddUndoTab). */
  AddUndoTab(nTab1: SCTAB, nTab2: SCTAB, bColInfo = false, bRowInfo = false): void {
    void bColInfo; void bRowInfo;
    while (this.maTabs.length <= nTab2) this.maTabs.push(null);
    for (let n = nTab1; n <= nTab2; n++) if (!this.maTabs[n]) this.maTabs[n] = new ScTable(this, n, `temp${n}`);
  }

  /** Copy a block by flags into another document at the same position (CopyToDocument). */
  /** Sheet > Fill Cells > Fill Sheets: the source area into the other selected sheets. Reduced:
      the operations and Skip empty cells (the mix document) are left out, as is linking. */
  FillTab(rSrcArea: ScRange, rMark: ScMarkData, nFlags: InsertDeleteFlags, nFunction: ScPasteFunc = ScPasteFunc.NONE, bSkipEmpty = false, bAsLink = false): void {
    void nFunction; void bSkipEmpty; void bAsLink;
    let nDelFlags = nFlags;
    if (nDelFlags & InsertDeleteFlags.CONTENTS) nDelFlags |= InsertDeleteFlags.CONTENTS; // Either all contents or delete nothing!

    const nSrcTab = rSrcArea.aStart.Tab();

    const pSourceTable = this.FetchTable(nSrcTab);
    if (pSourceTable) {
      const nStartCol = rSrcArea.aStart.Col();
      const nStartRow = rSrcArea.aStart.Row();
      const nEndCol = rSrcArea.aEnd.Col();
      const nEndRow = rSrcArea.aEnd.Row();

      const bOldAutoCalc = this.GetAutoCalc();
      this.SetAutoCalc(false); // avoid multiple calculations

      const nCount = this.GetTableCount();
      for (const i of rMark.GetSelectedTabs()) {
        if (i >= nCount) break;
        const pTab = this.maTabs[i];
        if (i !== nSrcTab && pTab) {
          pTab.DeleteArea(nStartCol, nStartRow, nEndCol, nEndRow, nDelFlags);
          pSourceTable.CopyToTable(nStartCol, nStartRow, nEndCol, nEndRow, nFlags, pTab, /*bColRowFlags*/ true);
        }
      }

      this.SetAutoCalc(bOldAutoCalc);
    }
  }

  CopyToDocument(rRange: ScRange, nFlags: InsertDeleteFlags, bOnlyMarked: boolean, rDestDoc: ScDocument, pMarks?: ScMarkData | null, bColRowFlags = true): void {
    void bOnlyMarked;
    for (let t = rRange.aStart.Tab(); t <= rRange.aEnd.Tab(); t++) {
      if (pMarks && !pMarks.GetTableSelect(t)) continue;
      const pSrc = this.FetchTable(t);
      if (!pSrc) continue;
      if (rDestDoc.IsUndo()) {
        rDestDoc.AddUndoTab(t, t);
        rDestDoc.maTabs[t]!.SetName(pSrc.GetName());
      }
      const pDest = rDestDoc.FetchTable(t);
      if (!pDest) continue;
      pSrc.CopyToTable(rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row(), nFlags, pDest, bColRowFlags);
    }
  }

  /** Copy a block back from an undo document (UndoToDocument): the destination block is deleted
      by the flags first. */
  UndoToDocument(rRange: ScRange, nFlags: InsertDeleteFlags, bOnlyMarked: boolean, rDestDoc: ScDocument): void {
    void bOnlyMarked;
    for (let t = rRange.aStart.Tab(); t <= rRange.aEnd.Tab(); t++) {
      const pSrc = this.FetchTable(t);
      const pDest = rDestDoc.FetchTable(t);
      if (!pSrc || !pDest) continue;
      pDest.DeleteArea(rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row(), nFlags, false);
      pSrc.CopyToTable(rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row(), nFlags, pDest);
    }
    rDestDoc.ClearListeners();
    rDestDoc.StartAllListeners();
    rDestDoc.BroadcastRange(rRange.aStart.Tab(), rRange.aStart.Col(), rRange.aStart.Row(), rRange.aEnd.Col(), rRange.aEnd.Row());
    for (let t = rRange.aStart.Tab(); t <= rRange.aEnd.Tab(); t++) {
      const pDest = rDestDoc.FetchTable(t);
      if (!pDest) continue;
      for (let c = rRange.aStart.Col(); c <= rRange.aEnd.Col(); c++) pDest.FetchColumn(c)?.ForEachCell(rRange.aStart.Row(), rRange.aEnd.Row(), (_r, p) => { if (p instanceof ScFormulaCell) p.SetDirty(); });
    }
    rDestDoc.SetModified();
  }

  GetClipParam(): ScClipParam { return this.aClipParam; }
  SetClipParam(r: ScClipParam): void { this.aClipParam = r; }

  /**
   * Copy the marked block into a clipboard document (CopyToClip): the cells with all attributes,
   * the column widths and row heights, the styles and the named expressions.
   */
  CopyToClip(rClipParam: ScClipParam, pClipDoc: ScDocument, pMarks: ScMarkData, bKeepScenarioFlags = false, bIncludeObjects = false): void {
    void bKeepScenarioFlags; void bIncludeObjects;
    if (!pClipDoc.bIsClip) return;
    pClipDoc.aClipParam = rClipParam;
    pClipDoc.mxStylePool.CopyStylesFrom(this.mxStylePool);
    pClipDoc.mpCellAttributeHelper = new CellAttributeHelper(pClipDoc.mxStylePool.GetStandardStyle());
    pClipDoc.pRangeName = this.pRangeName ? this.pRangeName.clone(pClipDoc) : null;
    pClipDoc.maTabs = [];
    const aClipRange = rClipParam.getWholeRange();
    for (let i = 0; i < this.maTabs.length; i++) {
      pClipDoc.maTabs.push(null);
      if (!this.maTabs[i] || !pMarks.GetTableSelect(i)) continue;
      const pDest = new ScTable(pClipDoc, i, this.maTabs[i]!.GetName());
      pClipDoc.maTabs[i] = pDest;
      for (const r of rClipParam.maRanges) this.maTabs[i]!.CopyToTable(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), InsertDeleteFlags.ALL, pDest, false);
      // widths and heights of the clip range
      for (let c = aClipRange.aStart.Col(); c <= aClipRange.aEnd.Col(); c++) {
        pDest.SetColWidth(c, this.maTabs[i]!.GetOriginalWidth(c));
        pDest.SetColHidden(c, c, this.maTabs[i]!.ColHidden(c));
      }
      for (let r = aClipRange.aStart.Row(); r <= aClipRange.aEnd.Row(); r++) {
        pDest.SetRowHeight(r, this.maTabs[i]!.GetRowHeight(r, false));
        if (this.maTabs[i]!.RowHidden(r)) pDest.SetRowHidden(r, r, true);
      }
    }
  }

  /** The first sheet of a clip document and its used block. */
  GetClipStart(): { nClipX: SCCOL; nClipY: SCROW } {
    const r = this.aClipParam.getWholeRange();
    return { nClipX: r.aStart.Col(), nClipY: r.aStart.Row() };
  }

  /** The size of the clip's content (GetClipArea): columns and rows - 1. */
  GetClipArea(bIncludeFiltered = true): { nClipX: SCCOL; nClipY: SCROW } {
    void bIncludeFiltered;
    const r = this.aClipParam.getWholeRange();
    return { nClipX: r.aEnd.Col() - r.aStart.Col(), nClipY: r.aEnd.Row() - r.aStart.Row() };
  }

  /**
   * Paste a clipboard document into the marked block (CopyFromClip): the clip is repeated over
   * the destination; formulas are copied with their relative references moved, absolute ones
   * kept. Content is deleted first by nInsFlag (unless bSkipEmptyCells).
   */
  CopyFromClip(rDestRange: ScRange, rMark: ScMarkData, nInsFlag: InsertDeleteFlags, pRefUndoDoc: ScDocument | null, pClipDoc: ScDocument, bResetCut = true, bAsLink = false, bIncludeFiltered = true, bSkipEmptyCells = false): void {
    void pRefUndoDoc; void bResetCut; void bAsLink; void bIncludeFiltered;
    if (!pClipDoc.bIsClip) return;
    const aClipRange = pClipDoc.aClipParam.getWholeRange();
    const nClipTab = pClipDoc.maTabs.findIndex((t) => !!t);
    if (nClipTab < 0) return;
    const pClipTab = pClipDoc.maTabs[nClipTab]!;
    const nClipCols = aClipRange.aEnd.Col() - aClipRange.aStart.Col() + 1;
    const nClipRows = aClipRange.aEnd.Row() - aClipRange.aStart.Row() + 1;
    // the destination block: a single cell takes the clip's size
    let nDestEndCol = rDestRange.aEnd.Col(), nDestEndRow = rDestRange.aEnd.Row();
    if (rDestRange.aStart.equals(rDestRange.aEnd)) {
      nDestEndCol = Math.min(this.MaxCol(), rDestRange.aStart.Col() + nClipCols - 1);
      nDestEndRow = Math.min(this.MaxRow(), rDestRange.aStart.Row() + nClipRows - 1);
    }
    const bCut = pClipDoc.aClipParam.mbCutMode;
    for (const nTab of rMark) {
      const pDest = this.FetchTable(nTab);
      if (!pDest) continue;
      if (!bSkipEmptyCells) pDest.DeleteArea(rDestRange.aStart.Col(), rDestRange.aStart.Row(), nDestEndCol, nDestEndRow, nInsFlag & InsertDeleteFlags.CONTENTS, false);
      for (let nCol = rDestRange.aStart.Col(); nCol <= nDestEndCol; nCol += nClipCols) {
        for (let nRow = rDestRange.aStart.Row(); nRow <= nDestEndRow; nRow += nClipRows) {
          const nDx = nCol - aClipRange.aStart.Col();
          const nDy = nRow - aClipRange.aStart.Row();
          for (let c = 0; c < nClipCols && nCol + c <= nDestEndCol; c++) {
            const pSrcCol = pClipTab.FetchColumn(aClipRange.aStart.Col() + c);
            const pDestCol = pDest.CreateColumnIfNotExists(nCol + c);
            const nRowEnd = Math.min(nClipRows - 1, nDestEndRow - nRow);
            if (nInsFlag & InsertDeleteFlags.ATTRIB) {
              if (pSrcCol) {
                for (const e of pSrcCol.pAttrArray.CopyArea(aClipRange.aStart.Row(), aClipRange.aStart.Row() + nRowEnd)) {
                  const p = this.ImportPattern(e.pPattern);
                  if ((nInsFlag & InsertDeleteFlags.ATTRIB) === InsertDeleteFlags.ATTRIB) pDestCol.SetPatternArea(nRow + e.nStart, nRow + e.nEnd, p);
                  else if (p.GetStyleSheet()) pDestCol.ApplyStyleArea(nRow + e.nStart, nRow + e.nEnd, p.GetStyleSheet()!);
                }
              } else pDestCol.SetPatternArea(nRow, nRow + nRowEnd, this.GetDefPattern());
            }
            if (!pSrcCol) continue;
            pSrcCol.ForEachCell(aClipRange.aStart.Row(), aClipRange.aStart.Row() + nRowEnd, (nSrcRow, p) => {
              const nDestRow = nSrcRow + nDy;
              const aDestPos = new ScAddress(nCol + c, nDestRow, nTab);
              let pNew: ScCellData | undefined;
              if (p instanceof ScFormulaCell) {
                if (nInsFlag & InsertDeleteFlags.FORMULA) {
                  pNew = p.Clone(aDestPos, this);
                  if (bCut) {
                    // cut and paste: the references are absolute targets (moved block)
                    const aSrcPos = new ScAddress(aClipRange.aStart.Col() + c, nSrcRow, nClipTab);
                    (pNew as ScFormulaCell).pCode.AdjustReferenceOnMovedOrigin(aSrcPos, aDestPos);
                  }
                } else if (nInsFlag & (InsertDeleteFlags.VALUE | InsertDeleteFlags.STRING)) {
                  if (p.IsValue()) pNew = nInsFlag & InsertDeleteFlags.VALUE ? p.GetValue() : undefined;
                  else pNew = nInsFlag & InsertDeleteFlags.STRING ? p.GetString() : undefined;
                }
              } else if (typeof p === 'number') {
                if (nInsFlag & (InsertDeleteFlags.VALUE | InsertDeleteFlags.DATETIME)) pNew = p;
              } else if (nInsFlag & InsertDeleteFlags.STRING) pNew = p instanceof EditTextObject ? p.Clone() : p;
              if (pNew === undefined) return;
              pDestCol.SetCellRaw(nDestRow, pNew);
            });
            if (nInsFlag & InsertDeleteFlags.NOTE) {
              for (const r of pSrcCol.GetNoteRows()) if (r >= aClipRange.aStart.Row() && r <= aClipRange.aStart.Row() + nRowEnd) pDestCol.SetCellNote(r + nDy, pSrcCol.GetCellNote(r)!.Clone(null, this, null, true));
            }
          }
          void nDx;
        }
      }
    }
    // listening and recalculation
    this.ClearListeners();
    this.StartAllListeners();
    for (const nTab of rMark) {
      const pDest = this.FetchTable(nTab);
      if (!pDest) continue;
      for (let c = rDestRange.aStart.Col(); c <= nDestEndCol; c++) pDest.FetchColumn(c)?.ForEachCell(rDestRange.aStart.Row(), nDestEndRow, (_r, p) => { if (p instanceof ScFormulaCell) p.SetDirtyVar(); });
      this.BroadcastRange(nTab, rDestRange.aStart.Col(), rDestRange.aStart.Row(), nDestEndCol, nDestEndRow);
    }
    this.SetModified();
  }

  /**
   * Transpose the content of a clip document into another clip document (TransposeClip): rows
   * become columns; formulas keep their references relative to the transposed positions.
   */
  TransposeClip(pTransClip: ScDocument, nFlags: InsertDeleteFlags, bAsLink = false): void {
    void bAsLink;
    const aClipRange = this.aClipParam.getWholeRange();
    pTransClip.mxStylePool.CopyStylesFrom(this.mxStylePool);
    pTransClip.mpCellAttributeHelper = new CellAttributeHelper(pTransClip.mxStylePool.GetStandardStyle());
    pTransClip.maTabs = [];
    const nCols = aClipRange.aEnd.Col() - aClipRange.aStart.Col() + 1;
    const nRows = aClipRange.aEnd.Row() - aClipRange.aStart.Row() + 1;
    for (let i = 0; i < this.maTabs.length; i++) {
      pTransClip.maTabs.push(null);
      const pSrc = this.maTabs[i];
      if (!pSrc) continue;
      const pDest = new ScTable(pTransClip, i, pSrc.GetName());
      pTransClip.maTabs[i] = pDest;
      for (let c = 0; c < nCols; c++) {
        for (let r = 0; r < nRows; r++) {
          const nSrcCol = aClipRange.aStart.Col() + c, nSrcRow = aClipRange.aStart.Row() + r;
          const nDestCol = aClipRange.aStart.Col() + r, nDestRow = aClipRange.aStart.Row() + c;
          if (nFlags & InsertDeleteFlags.ATTRIB) pDest.CreateColumnIfNotExists(nDestCol).SetPatternArea(nDestRow, nDestRow, pTransClip.ImportPattern(pSrc.GetPattern(nSrcCol, nSrcRow)));
          const p = pSrc.GetCellData(nSrcCol, nSrcRow);
          if (p === undefined) continue;
          let pNew: ScCellData = p;
          if (p instanceof ScFormulaCell) {
            const f = p.Clone(new ScAddress(nDestCol, nDestRow, i), pTransClip);
            // transposed references (UpdateTranspose, reduced): relative offsets swap
            for (const t of f.pCode.GetArray()) {
              const swap = (rr: ScSingleRefData) => {
                const aAbs = rr.toAbs(this.GetSheetLimits(), new ScAddress(nSrcCol, nSrcRow, i));
                if (aClipRange.Contains(aAbs)) {
                  const aNew = new ScAddress(aClipRange.aStart.Col() + aAbs.Row() - aClipRange.aStart.Row(), aClipRange.aStart.Row() + aAbs.Col() - aClipRange.aStart.Col(), aAbs.Tab());
                  rr.SetAddress(this.GetSheetLimits(), aNew, f.aPos);
                } else rr.SetAddress(this.GetSheetLimits(), aAbs, f.aPos);
              };
              if (t.GetType() === 4 /* svSingleRef */) swap(t.GetSingleRef());
              else if (t.GetType() === 5 /* svDoubleRef */) { swap(t.GetDoubleRef().Ref1); swap(t.GetDoubleRef().Ref2); }
            }
            pNew = f;
          } else if (p instanceof EditTextObject) pNew = p.Clone();
          pDest.CreateColumnIfNotExists(nDestCol).SetCellRaw(nDestRow, pNew);
        }
      }
    }
    const aTransRange = new ScRange(aClipRange.aStart.Col(), aClipRange.aStart.Row(), aClipRange.aStart.Tab(), aClipRange.aStart.Col() + nRows - 1, aClipRange.aStart.Row() + nCols - 1, aClipRange.aEnd.Tab());
    pTransClip.aClipParam = new ScClipParam(aTransRange, this.aClipParam.mbCutMode);
  }
}
