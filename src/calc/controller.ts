// Owns the open spreadsheet (ScDocShell) and its view (ScTabViewShell), and everything the React
// tree renders from them: the cell being edited, the view options, the dialogs.
import type { ColorSet } from '@lo/docmodel/source/theme/ColorSet.ts';
import type { ShapeDialogId } from '@shell/drawcommands.ts';
import { STR_DATAPILOT_SUBTOTAL, STR_ERR_DATAPILOTSOURCE, STR_PIVOT_ERROR, STR_PIVOT_NODATA, STR_PIVOT_NOTEMPTY, STR_PIVOT_NOTFOUND } from '@lo/sc/source/core/data/dpstrings.ts';
import type { PivotLayout } from './pivotlayout.ts';
import {
  AppController, newId, type AppDescription, type AppFileType, type FileHandle, type PackageImport, type ShellDialogId,
} from '@shell/appcontroller.ts';
import { appKey, readSetting } from '@shell/settings.ts';
import { t } from '@shell/i18n.ts';
import { INPUT_LINE_HEIGHT, INPUT_LINE_SIZE } from './inputline.ts';
import { ApplyRunAttribs, AttribsAt, EditTextOf, RemapRuns, RunsOf, type TextRun } from './richtext.ts';
import type { EditCharAttribs } from '@lo/editeng/source/editeng/editobj.ts';
import { userLanguage } from '@shell/spell.ts';
import { SpellCheckContext, type ShownMisspelling } from '@lo/sc/source/ui/view/spellcheckcontext.ts';
import { ReplaceSpellingWord, ScSpellingEngine } from '@lo/sc/source/ui/view/spelleng.ts';
import type { ZipEntry } from '@lo/package/source/zipapi/zip.ts';
import { DateTimeNow } from '@lo/sfx2/source/doc/SfxDocumentMetaData.ts';
import { CanvasTextMeasurer, GetFontStacksGeneration, cssFont } from '@lo/vcl/source/outdev/text.ts';
import { PaintPartFlags, ScDocShell } from '@lo/sc/source/ui/docshell/docsh.ts';
import { ScDocument, ScDocumentMode } from '@lo/sc/source/core/data/document.ts';
import type { ScMarkData } from '@lo/sc/inc/markdata.ts';
import { SfxStyleFamily } from '@lo/sc/inc/stlsheet.ts';
import { ScAddress, ScRange, ScRefFlags, type SCCOL, type SCROW, type SCTAB } from '@lo/sc/inc/address.ts';
import { ScInputOptions } from '@lo/sc/inc/inputopt.ts';
import { ScAppOptions } from '@lo/sc/inc/appoptio.ts';
import { ScViewOptions, ViewOption } from '@lo/sc/inc/viewopti.ts';
import { InsertDeleteFlags, ScDirection } from '@lo/sc/inc/global.ts';
import { gridBorders } from './gridlayout.ts';
import { ScTabViewShell } from '@lo/sc/source/ui/view/tabvwsh.ts';
import { ScFollowMode, ScRefType, SC_SPLIT_BOTTOM, SC_SPLIT_LEFT, SC_SPLIT_RIGHT, SC_SPLIT_TOP, ScSplitMode, type ScSplitPos } from '@lo/sc/source/ui/view/viewdata.ts';
import { GetAutoInputCompletion, GetRefString, GetReferenceAt, InitRangeFinder, IsFormulaText, IsRefInputPosition, type ScRangeFindList } from '@lo/sc/source/ui/app/inputhdl.ts';
import { CELLTYPE_EDIT, CELLTYPE_FORMULA } from '@lo/sc/inc/cellvalue.ts';
import { ScEditableTester, STR_MATRIXFRAGMENTERR, STR_PROTECTIONERR } from '@lo/sc/source/ui/docshell/editable.ts';
import { SCSTR_WRONGPASSWORD, STR_DETINVALID_OVERFLOW } from '@lo/sc/source/ui/docshell/docfunc.ts';
import { DefaultViewSettings, DefaultViewSettingsTable, ExportFODS, ExportODS, ImportFODS, ImportODS, type ScViewSettings } from '@lo/sc/source/filter/xml/ods.ts';
import { ExportCSV, ImportCSV } from '@lo/sc/source/ui/docshell/impex.ts';
import { RTL_TEXTENCODING_UNICODE, ScAsciiOptions, ScImportAsciiCall, TextEncodingToLabel } from '@lo/sc/source/ui/dbgui/asciiopt.ts';
import { DetectCharSet, SvStreamEndian } from '@lo/sfx2/source/doc/objstor.ts';
import { isShowFilterOptionsDialog, ScImportAsciiDlg, SetCsvConfigStore } from '@lo/sc/source/ui/dbgui/scuiasciiopt.ts';
import { ExportXLSX, ImportXLSX } from '@lo/sc/source/filter/oox/xlsx.ts';
import { ResetFromTemplate } from '@lo/sfx2/source/doc/objcont.ts';
import type { AutoFilterData, DPFieldPopupData } from '@lo/sc/source/ui/view/gridwin.ts';
import type { ScValidationError } from '@lo/sc/source/core/data/validat.ts';
import { SetUserFullName } from '@lo/sc/source/core/data/postit.ts';
import { CheckValidity } from './datacommands.ts';
import { PreparePrint } from './print.ts';
import { ScPreviewShell } from '@lo/sc/source/ui/view/prevwsh.ts';
import { STR_CONSOLIDATE_ERR1 } from '@lo/sc/source/ui/docshell/docsh.ts';

/** The translations of ScDocShell::ErrorMessage's upstream messages. */
const ERROR_KEYS: Record<string, string> = {
  [STR_PROTECTIONERR]: 'calc.error.protection',
  [STR_MATRIXFRAGMENTERR]: 'calc.error.matrixFragment',
  [SCSTR_WRONGPASSWORD]: 'calc.error.wrongPassword',
  [STR_CONSOLIDATE_ERR1]: 'calc.consolidate.aboveSource',
  [STR_DETINVALID_OVERFLOW]: 'calc.error.detectiveOverflow',
  [STR_PIVOT_NODATA]: 'calc.error.pivotNoData',
  [STR_PIVOT_NOTFOUND]: 'calc.error.pivotNotFound',
  [STR_PIVOT_ERROR]: 'calc.error.pivotError',
  [STR_PIVOT_NOTEMPTY]: 'calc.pivotNotEmpty',
  [STR_ERR_DATAPILOTSOURCE]: 'calc.error.pivotSource',
  [STR_DATAPILOT_SUBTOTAL]: 'calc.pivotSubtotalQuery',
};

/** A message of the port (ErrorMessage's English text) in the user interface's language. */
export const errorText = (e: string): string => (ERROR_KEYS[e] ? t(ERROR_KEYS[e]) : e);

export type DialogId = ShellDialogId | 'formatcells' | 'managestyles' | 'editstyle' | 'newstyle' | 'insertcells' | 'deletecells' | 'deletecontents' | 'rowheight' | 'colwidth'
  | 'optimalrowheight' | 'optimalcolwidth' | 'insertsheet' | 'renamesheet' | 'movesheet' | 'tabcolor' | 'sort' | 'find' | 'pastespecial' | 'textimport'
  | 'fillseries' | 'definename' | 'managenames' | 'insertname' | 'createnames' | 'gotocell' | 'print' | 'exportpdf' | 'pagestyle' | 'headerfooter' | 'printranges'
  | 'standardfilter' | 'advancedfilter' | 'definedb' | 'selectdb' | 'subtotals' | 'validation' | 'condformat' | 'condformatmanager' | 'validityerror'
  | 'chart' | 'group' | 'ungroup' | 'appendsheet' | 'gototab' | 'filltable' | 'randomnumber' | 'insertsheetfile' | 'goalseek' | 'consolidate' | 'tableoperation' | 'duplicaterecords'
  | 'protectsheet' | 'protectpassword' | 'spelling' | 'hyperlink' | 'specialchar' | 'pivotsource' | 'pivotlayout' | 'pivotfilter' | 'functionwizard' | 'objname' | 'alttext' | ShapeDialogId;

/** Where a spreadsheet was left: the shown sheet, and per sheet the cursor, scroll position, zoom and frozen panes. */
export interface ViewPosition {
  tab: SCTAB;
  sheets: { curX: SCCOL; curY: SCROW; posX: SCCOL; posY: SCROW; zoom: number; fixX?: SCCOL; fixY?: SCROW; posX0?: SCCOL; posY0?: SCROW; grid?: boolean;
    /** a movable split's position in the frame window (as files have it) and the active pane */
    splitX?: number; splitY?: number; active?: ScSplitPos }[];
}

const ODS_MIME = 'application/vnd.oasis.opendocument.spreadsheet';
const OTS_MIME = 'application/vnd.oasis.opendocument.spreadsheet-template';
const FODS_MIME = 'application/vnd.oasis.opendocument.spreadsheet-flat-xml';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** The translations of the Text Import dialog's strings (ScResId). */
const TEXT_IMPORT_KEYS: Record<string, string> = {
  'Text Import': 'calc.ti.title', 'Text to Columns': 'calc.ti.textToColumns', '- none -': 'calc.ti.none', System: 'calc.ti.system',
  'Standard;Text;Date (DMY);Date (MDY);Date (YMD);US English;Hide': 'calc.ti.columnTypes', Tab: 'calc.ti.sepTab', space: 'calc.ti.sepSpace',
  'Detected (%1)': 'calc.ti.detected', Automatic: 'calc.ti.automatic',
};

/** A text file's bytes decoded with the detected character set (SfxObjectShell::DetectCharSet). */
function decodeText(bytes: Uint8Array): string {
  const { eCharSet, endian } = DetectCharSet(bytes);
  const aLabel = eCharSet === RTL_TEXTENCODING_UNICODE ? (endian === SvStreamEndian.BIG ? 'utf-16be' : 'utf-16le') : TextEncodingToLabel(eCharSet) || 'utf-8';
  return new TextDecoder(aLabel, { ignoreBOM: true }).decode(bytes);
}

const saveTypes: AppFileType[] = [
  { id: 'ods', label: 'ODF Spreadsheet (.ods)', description: 'OpenDocument Spreadsheet', mime: ODS_MIME, exts: ['ods'] },
  { id: 'ots', label: 'ODF Spreadsheet Template (.ots)', description: 'OpenDocument Spreadsheet Template', mime: OTS_MIME, exts: ['ots'] },
  { id: 'fods', label: 'Flat XML ODF Spreadsheet (.fods)', description: 'Flat XML ODF Spreadsheet', mime: FODS_MIME, exts: ['fods'] },
  { id: 'xlsx', label: 'Excel 2007-365 (.xlsx)', description: 'Excel Workbook', mime: XLSX_MIME, exts: ['xlsx'] },
  { id: 'csv', label: 'Text CSV (.csv)', description: 'Text CSV', mime: 'text/csv', exts: ['csv'] },
];
/** Calc for the shell: its storage and settings, and the file types it reads and writes. */
export const CALC: AppDescription = {
  id: 'calc',
  name: 'Calc',
  docType: saveTypes[0]!,
  templateType: saveTypes[1]!,
  saveTypes,
  openTypes: [{ description: 'Spreadsheets', accept: { [ODS_MIME]: ['.ods'], [OTS_MIME]: ['.ots'], [FODS_MIME]: ['.fods'], [XLSX_MIME]: ['.xlsx'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.template': ['.xltx'], 'application/vnd.ms-excel.sheet.macroEnabled.12': ['.xlsm'], 'text/csv': ['.csv'], 'text/plain': ['.txt', '.tsv'] } }],
  openAccept: '.ods,.ots,.fods,.xlsx,.xltx,.xlsm,.csv,.tsv,.txt',
};

/** The cell input being edited (ScInputHandler's state): where, its text and caret, and how it started. */
export interface EditState {
  nCol: SCCOL;
  nRow: SCROW;
  nTab: SCTAB;
  text: string;
  /** The caret (selection start and end) in the text. */
  selStart: number;
  selEnd: number;
  /** Started by typing (arrow keys end the input) rather than F2 or a click (they move in the text). */
  bByTyping: boolean;
  /** Where the input is: the cell's editor or the formula bar. */
  where: 'cell' | 'bar';
  /** The reference being inserted by pointing (its text's start and end), while a reference is picked. */
  refSel: { nStart: number; nEnd: number } | null;
  /** AutoInput's completion shown after the caret (selected in the editor). */
  completion: string | null;
  /** The character attribute runs of the text (an edit cell's, and the formatting set while editing). */
  runs: TextRun[];
  /** The runs were changed by formatting (the input differs from the cell even with the same text). */
  bRunsChanged: boolean;
}

/** Options kept in this browser: view options (ScViewCfg), input options (ScInputCfg), app options. */
const LS_VIEW = 'viewoptions', LS_INPUT = 'inputoptions', LS_APP = 'appoptions', LS_RICH_INPUT = 'richinputline';

export class Controller extends AppController<ScDocShell, Exclude<DialogId, ShellDialogId>, ViewPosition> {
  readonly measurer = new CanvasTextMeasurer();
  sh: ScDocShell;
  view: ScTabViewShell;
  inputOptions: ScInputOptions;
  appOptions: ScAppOptions;
  viewOptions: ScViewOptions;
  /** The formula bar's input line shows the text's formatting (its Aa button), else plain text in a fixed-width font. */
  richInputLine = true;
  /** The cell input, while a cell is edited. */
  edit: EditState | null = null;
  /** The formula's references in their colours while a formula is edited. */
  rangeFinder: ScRangeFindList | null = null;
  /** The Page Style dialog's tab to open first (Header for the Edit Header and Footer route). */
  pageStyleTab: 'page' | 'header' | 'footer' | 'sheet' = 'page';
  /** File > Print Preview's view shell, while the preview is shown instead of the sheet. */
  previewShell: ScPreviewShell | null = null;
  /** The cells copied or cut (the marching ants), until the next change. */
  copySource: ScRange | null = null;
  /** The error alert of an invalid input while it is shown, and what to do with the answer. */
  /** The conditional format the Condition dialog edits (0 for a new one). */
  condFormatKey = 0;
  /** The kind of entry a new conditional format starts with (the Format > Conditional command). */
  condFormatType: import('./ui/DataDialogs.tsx').CondFormatDialogType = 'condition';
  validityError: { err: ScValidationError; resolve: (bOk: boolean) => void } | null = null;
  /** The open Pivot Table Layout dialog's state (ScTabViewShell's pDialogDPObject and the dialog). */
  pivotLayout: PivotLayout | null = null;
  /** The shape tool being drawn with (FuConstruct's kind: a shape type), null for the selection. */
  drawShape: string | null = null;
  /** The chart the chart dialog inserts or edits. */
  chartEdit: import('./chart.ts').ChartEdit | null = null;
  /** The note shown temporarily (ScGridWindow's note overlay): under the mouse, or by Ctrl+F1. */
  noteOverlay: { aPos: ScAddress; bKeyboard: boolean } | null = null;
  /** The note being edited (ScViewFunc::EditNote, FuText's text edit of the caption) and its text. */
  noteEdit: { aPos: ScAddress; text: string; bNew: boolean } | null = null;
  /** The AutoFilter popup: its data and where it opens (the button's cell, in the grid's pixels). */
  autoFilter: { data: AutoFilterData; x: number; y: number; w: number } | null = null;
  /** The open field popup of a pivot table (ScGridWindow's mpDPFieldPopup). */
  pivotPopup: { data: DPFieldPopupData; x: number; y: number; w: number } | null = null;
  /** Set by the grid window: opens the AutoFilter popup of a cell (Alt+Down on a button cell). */
  openAutoFilterAt: (nCol: SCCOL, nRow: SCROW) => void = () => {};
  /** Set by the grid window: paints again. */
  onRepaint: () => void = () => {};
  /** Set by the grid window: places the cell editor and focuses it. */
  focusCellEditor: () => void = () => {};
  /** Set by the formula bar: focuses its input. */
  focusInputLine: () => void = () => {};
  /** Set by the Name Box: focuses it (Shift+Ctrl+F5, .uno:FocusCellAddress). */
  focusNameBox: () => void = () => {};
  private unsubscribeDoc: () => void = () => {};
  private unsubscribeView: () => void = () => {};

  constructor() {
    super(CALC);
    SetUserFullName(this.userFullName);
    this.viewOptions = ScViewOptions.fromJSON(this.readSetting(LS_VIEW));
    this.inputOptions = Object.assign(new ScInputOptions(), this.readSetting(LS_INPUT) ?? {});
    this.appOptions = Object.assign(new ScAppOptions(), this.readSetting(LS_APP) ?? {});
    this.richInputLine = this.readSetting<boolean>(LS_RICH_INPUT) ?? true;
    // the Text Import dialog's settings (ScLinkConfigItem) and strings
    SetCsvConfigStore({
      load: (rPath) => this.readSetting<Record<string, unknown>>(`config:${rPath}`),
      save: (rPath, aValues) => this.writeSetting(`config:${rPath}`, aValues),
    });
    ScImportAsciiDlg.ScResId = (s) => (TEXT_IMPORT_KEYS[s] ? t(TEXT_IMPORT_KEYS[s]) : s);
    this.sh = this.newDoc();
    this.view = this.createView(this.sh);
    this.attach();
  }

  private readSetting<T>(name: string): T | null {
    try { return JSON.parse(readSetting(appKey('calc', name)) ?? 'null') as T | null; } catch { return null; }
  }
  private writeSetting(name: string, v: unknown): void {
    try { localStorage.setItem(appKey('calc', name), JSON.stringify(v)); } catch { /* storage may be unavailable */ }
  }
  /** Tools > Options and View's toggles changed the options: they are kept and the view repaints. */
  saveOptions(): void {
    this.writeSetting(LS_VIEW, this.viewOptions.toJSON());
    this.writeSetting(LS_INPUT, this.inputOptions);
    this.writeSetting(LS_APP, this.appOptions);
    this.view.GetViewData().SetOptions(this.viewOptions);
    this.notify();
  }

  private createView(sh: ScDocShell): ScTabViewShell {
    // Printing measures the texts as the screen does (the document's reference device).
    sh.GetDocument().SetRefDevice(this.measurer);
    const v = new ScTabViewShell(sh, () => this.inputOptions);
    v.GetViewData().SetOptions(this.viewOptions);
    v.fnIsFormulaMode = () => this.isRefInput();
    return v;
  }

  /** A new spreadsheet with one sheet, by the user. */
  protected newDoc(): ScDocShell {
    const sh = new ScDocShell();
    sh.m_xDocProps.setAuthor(this.userFullName);
    sh.m_xDocProps.setCreationDate(DateTimeNow());
    // A new document's text is in the user's language, so that spelling uses their dictionary.
    const pStandard = sh.GetDocument().GetStyleSheetPool().GetStandardStyle();
    pStandard.SetItemSet({ ...pStandard.GetItemSet(), ATTR_FONT_LANGUAGE: userLanguage() });
    return sh;
  }

  // --- spelling (sc::SpellCheckContext of the grid windows; the dictionaries are the shell's) ---

  /** The misspelled words of the shown sheet's cells, while automatic spell checking is on. */
  private spellCxt: SpellCheckContext | null = null;
  private spellCxtDoc: ScDocShell | null = null;

  /** The language of cells without one (ScGlobal::GetEditDefaultLanguage): the Default style's. */
  defaultLanguage(): string {
    return this.sh.GetDocument().GetStyleSheetPool().GetStandardStyle().GetItemSet().ATTR_FONT_LANGUAGE || userLanguage();
  }

  /** ScGridWindow's mpSpellCheckCxt: the context the grid paints with, null with spell checking off. */
  spellCheckContext(): SpellCheckContext | null {
    if (!this.onlineSpell) return null;
    if (!this.spellCxt || this.spellCxtDoc !== this.sh) {
      this.spellCxt = new SpellCheckContext(this.sh.GetDocument(), this.view.GetViewData().GetTabNo(), this.spell, () => this.defaultLanguage());
      this.spellCxtDoc = this.sh;
    }
    this.spellCxt.setTabNo(this.view.GetViewData().GetTabNo());
    return this.spellCxt;
  }

  /** Tools > Spelling's engine (ScSpellingEngine of the ScSpellDialogChildWindow), while it is open. */
  spellEngine: ScSpellingEngine | null = null;

  /** Tools > Spelling (SID_SPELL_DIALOG): from the cursor, or through the selected cells. */
  startSpelling(): void {
    if (this.edit) this.commitEdit('none');
    void this.loadUsedDictionaries(true).then(() => {
      this.spellEngine = new ScSpellingEngine(this.view, this.sh, this.spell, () => this.defaultLanguage());
      this.setDialog('spelling');
    });
  }

  /**
   * Goes to a reference, a sheet's reference or a named range (ScPosWnd::DoEnter, and a hyperlink
   * into the document); false, with a message, when the name is none of them.
   */
  gotoName(rName: string): boolean {
    const v = this.view.GetViewData();
    const rDoc = this.sh.GetDocument();
    const name = rName.trim();
    const aRange = new ScRange();
    let nFlags = aRange.Parse(name, rDoc);
    if (!(nFlags & ScRefFlags.VALID)) {
      const aAddr = new ScAddress();
      nFlags = aAddr.Parse(name, rDoc);
      if (nFlags & ScRefFlags.VALID) { aRange.aStart.Set(aAddr.Col(), aAddr.Row(), aAddr.Tab()); aRange.aEnd.Set(aAddr.Col(), aAddr.Row(), aAddr.Tab()); }
    }
    if (nFlags & ScRefFlags.VALID) {
      if (!(nFlags & ScRefFlags.TAB_3D)) { aRange.aStart.SetTab(v.GetTabNo()); aRange.aEnd.SetTab(v.GetTabNo()); }
    } else {
      // a named range (the sheet's, then the document's)
      const pData = rDoc.GetRangeName(v.GetTabNo())?.findByUpperName(name.toUpperCase()) ?? rDoc.GetRangeName()?.findByUpperName(name.toUpperCase());
      const r = pData?.IsValidReference();
      if (!r) { this.setMessage(t('calc.invalidReference', { name })); return false; }
      aRange.aStart.Set(r.aStart.Col(), r.aStart.Row(), r.aStart.Tab());
      aRange.aEnd.Set(r.aEnd.Col(), r.aEnd.Row(), r.aEnd.Tab());
    }
    if (this.edit) this.commitEdit('none');
    if (aRange.aStart.equals(aRange.aEnd)) {
      this.view.SetTabNo(aRange.aStart.Tab());
      this.view.MoveCursorAbs(aRange.aStart.Col(), aRange.aStart.Row(), ScFollowMode.SC_FOLLOW_JUMP, false, false);
    } else this.view.MarkRange(aRange);
    return true;
  }

  // --- hyperlinks: URL fields in cells (ScTabViewShell::InsertURL, ScEditShell's SID_HYPERLINK_*) ---

  /**
   * The hyperlink at the cursor: while editing, the URL run at the caret or selection start
   * (offsets in the edited text); else the first one of the cursor's cell.
   */
  linkAtCursor(): { url: string; text: string; nStart: number; nEnd: number } | null {
    const e = this.edit;
    if (e) {
      const r = e.runs.find((r) => r.aAttribs.URL !== undefined && r.nStart <= e.selStart && e.selStart <= r.nEnd && e.selEnd <= r.nEnd);
      return r ? { url: r.aAttribs.URL!, text: e.text.slice(r.nStart, r.nEnd), nStart: r.nStart, nEnd: r.nEnd } : null;
    }
    const v = this.view.GetViewData();
    const pEdit = this.sh.GetDocument().GetEditText(new ScAddress(v.GetCurX(), v.GetCurY(), v.GetTabNo()));
    if (!pEdit) return null;
    const aText = pEdit.GetString();
    const r = RunsOf(pEdit).find((r) => r.aAttribs.URL !== undefined);
    return r ? { url: r.aAttribs.URL!, text: aText.slice(r.nStart, r.nEnd), nStart: r.nStart, nEnd: r.nEnd } : null;
  }

  /** The link Open and Copy Hyperlink take: linkAtCursor, or that of a HYPERLINK formula. */
  urlAtCursor(): string | null {
    const pLink = this.linkAtCursor();
    if (pLink || this.edit) return pLink?.url ?? null;
    const v = this.view.GetViewData();
    const pFCell = this.sh.GetDocument().GetFormulaCell(new ScAddress(v.GetCurX(), v.GetCurY(), v.GetTabNo()));
    return pFCell?.IsHyperLinkCell() ? pFCell.GetURLResult() : null;
  }

  /** The text Insert > Hyperlink proposes: the selected text while editing, else the cell's (or its link's). */
  linkDialogText(): string {
    const e = this.edit;
    if (e) return this.linkAtCursor()?.text ?? e.text.slice(e.selStart, e.selEnd);
    return this.linkAtCursor()?.text ?? this.inputLineText();
  }

  /**
   * InsertURLField: the link replaces the edited text's selection (or the link at the caret);
   * not editing, the cell's content (a cell with text, as tdf#80043) or goes into the empty cell,
   * and the input ends at once (upstream stays in edit mode with the field selected).
   */
  insertURL(rURL: string, rName: string): void {
    let bStarted = false;
    if (!this.edit) {
      if (!this.testEditable()) { this.notify(); return; }
      this.startEdit(undefined, 'cell');
      const e0 = this.edit as EditState | null;
      if (!e0) return;
      bStarted = true;
      e0.selStart = 0;
      e0.selEnd = e0.text.length;
    }
    const e = this.edit as EditState;
    const pLink = this.linkAtCursor();
    const nStart = pLink && e.selStart === e.selEnd ? pLink.nStart : e.selStart;
    const nEnd = pLink && e.selStart === e.selEnd ? pLink.nEnd : e.selEnd;
    const aRepr = rName || rURL;
    const aText = e.text.slice(0, nStart) + aRepr + e.text.slice(nEnd);
    e.runs = ApplyRunAttribs(RemapRuns(e.runs, e.text, aText), nStart, nStart + aRepr.length, { URL: rURL });
    e.text = aText;
    e.selStart = e.selEnd = nStart + aRepr.length;
    e.bRunsChanged = true;
    e.completion = null;
    if (bStarted) this.commitEdit('none');
    else { this.notify(); if (e.where === 'cell') this.focusCellEditor(); }
  }

  /** Remove Hyperlink: the link's text stays, without the URL (the edited text's link, or the cursor cell's links). */
  removeHyperlink(): void {
    const e = this.edit;
    const strip = (aRuns: TextRun[], nStart: number, nEnd: number): TextRun[] => aRuns
      .map((r) => {
        if (r.aAttribs.URL === undefined || r.nEnd <= nStart || r.nStart >= nEnd) return r;
        const aAttribs = { ...r.aAttribs };
        delete aAttribs.URL;
        return { ...r, aAttribs };
      })
      .filter((r) => Object.keys(r.aAttribs).length > 0);
    if (e) {
      const pLink = this.linkAtCursor();
      e.runs = strip(e.runs, pLink?.nStart ?? e.selStart, pLink?.nEnd ?? e.selEnd);
      e.bRunsChanged = true;
      this.notify();
      return;
    }
    const v = this.view.GetViewData();
    const nCol = v.GetCurX(), nRow = v.GetCurY(), nTab = v.GetTabNo();
    const pEdit = this.sh.GetDocument().GetEditText(new ScAddress(nCol, nRow, nTab));
    if (!pEdit || !this.testEditable()) { this.notify(); return; }
    const aText = pEdit.GetString();
    this.view.EnterData(nCol, nRow, nTab, EditTextOf(aText, strip(RunsOf(pEdit), 0, aText.length)), true);
    this.notify();
  }

  /** Opens a link: into the document ("#Sheet1.A1", "#Name") or outside it (ScGlobal::OpenURL). */
  openURL(url: string): void {
    if (url.startsWith('#')) {
      if (this.gotoName(url.slice(1))) this.focusEditor();
      this.notify();
      return;
    }
    this.openExternalURL(url);
  }

  /** The spelling popup's suggestion: the word replaced in its cell. */
  replaceMisspelling(w: ShownMisspelling, rNew: string): void {
    ReplaceSpellingWord(this.sh, new ScAddress(w.nCol, w.nRow, this.view.GetViewData().GetTabNo()), w.nPara, w.nStart, w.nEnd, rNew);
  }

  protected override onlineSpellChanged(): void { this.onRepaint(); }
  protected override spellingChanged(): void { this.onRepaint(); }
  /** The languages of the cell styles (the Default style's is that of cells without their own). */
  protected override *usedLanguages(): Iterable<string> {
    yield this.defaultLanguage();
    for (const st of this.sh.GetDocument().GetStyleSheetPool().GetStyles(SfxStyleFamily.Para)) {
      const l = st.GetItemSet().ATTR_FONT_LANGUAGE;
      if (l) yield l;
    }
  }

  get document(): ScDocShell { return this.sh; }

  protected override authorChanged(): void { SetUserFullName(this.userFullName); }

  // --- notes ---

  /**
   * ScViewFunc::EditNote: the cursor's note (a new one if it has none) opens in its caption for
   * editing; StopNoteEdit ends it.
   */
  EditNote(): void {
    if (this.edit) this.commitEdit('none');
    const vd = this.view.GetViewData();
    const aPos = new ScAddress(vd.GetCurX(), vd.GetCurY(), vd.CurrentTabForData());
    const pNote = this.sh.GetDocument().GetNote(aPos);
    // hide temporary note caption
    this.noteOverlay = null;
    this.noteEdit = { aPos, text: pNote?.GetText() ?? '', bNew: !pNote };
    this.notify();
  }

  /**
   * FuText::StopEditMode for a note: the text replaces the note's (an empty text removes it), with
   * the date stamped anew and the author kept (ScPostIt::AutoStamp); nothing changes if the text
   * did not (bCancel drops the edit).
   */
  StopNoteEdit(bCancel = false): void {
    const e = this.noteEdit;
    if (!e) return;
    this.noteEdit = null;
    const pNote = this.sh.GetDocument().GetNote(e.aPos);
    const aOld = pNote?.GetText() ?? '';
    if (!bCancel && e.text !== aOld) this.view.ReplaceNote(e.aPos, e.text, pNote ? pNote.GetAuthor() : null, null);
    this.notify();
  }

  protected installDocument(doc: ScDocShell): void {
    this.drawShape = null;
    this.noteEdit = null;
    this.noteOverlay = null;
    this.edit = null;
    this.rangeFinder = null;
    this.copySource = null;
    this.previewShell = null;
    this.sh = doc;
    this.view = this.createView(doc);
  }

  protected attach(): void {
    this.unsubscribeDoc();
    this.unsubscribeView();
    const offChange = this.sh.AddChangeListener(() => {
      this.edits++;
      if (this.sessionBase) { this.pendingAutoVersion = this.sessionBase; this.sessionBase = null; }
      this.copySource = null;
      // objects deleted (by undo, or with their cells) are no longer marked
      this.view.GetScDrawView().CheckMarked();
      if (this.view.GetViewData().IsPagebreakMode()) this.view.UpdatePageBreakData();
      this.previewShell?.GetPreview().DataChanged();
      this.scheduleSave();
      this.notify();
    });
    const offPaint = this.sh.AddPaintListener(() => this.onRepaint());
    this.unsubscribeDoc = () => { offChange(); offPaint(); };
    this.unsubscribeView = this.view.AddListener({
      CursorPosChanged: () => this.notify(),
      SelectionChanged: () => this.notify(),
      VisAreaChanged: () => this.notify(),
      RefChanged: () => this.refChanged(),
      TabChanged: () => { if (this.view.GetViewData().IsPagebreakMode()) this.view.UpdatePageBreakData(); this.notify(); },
    });
    this.restoreViewPosition(this.docId);
    this.applyViewPosition();
    void this.loadUsedDictionaries();
  }

  // --- files: ODS (the own format), its template OTS, flat FODS, XLSX and CSV ---

  /** The view settings each document's file came with (settings.xml), until its view takes them. */
  private readonly fileViewSettings = new WeakMap<ScDocShell, ScViewSettings>();

  protected async readPackage(bytes: Uint8Array, bRepairPackage?: boolean): Promise<PackageImport<ScDocShell>> {
    const r = await ImportODS(bytes, bRepairPackage);
    if (r.viewSettings) this.fileViewSettings.set(r.doc, r.viewSettings);
    return r;
  }
  protected exportPackage(doc: ScDocShell, extra: readonly ZipEntry[], template: boolean): Promise<Uint8Array> {
    return ExportODS(doc, extra, template, doc === this.sh ? this.viewSettings() : this.fileViewSettings.get(doc));
  }

  /** Opens a file of any type Calc reads (the shell's openFile); false when it is not opened. */
  protected async importFile(file: File, handle: FileHandle | null): Promise<boolean> {
    const base = file.name.replace(/\.[^.]+$/, '');
    if (/\.ods$/i.test(file.name)) {
      const data = new Uint8Array(await file.arrayBuffer());
      const r = await this.importPackage(file.name, (repair) => this.readOwnPackage(data, file.name, repair));
      if (!r) return false;
      const { doc, lost, storage, template, encryptionData } = r.result;
      // A repaired document is a new one: saving must not overwrite the broken file.
      const keep = !r.repaired && !lost.length;
      this.install(doc, base, newId(), keep ? handle : null, storage ?? null, file.lastModified, template, encryptionData ?? null);
      if (lost.length) this.openedAsCopy(lost);
    } else if (/\.ots$/i.test(file.name)) {
      // A template opens as a new, untitled document made from it (SfxObjectShell's AsTemplate).
      const data = new Uint8Array(await file.arrayBuffer());
      const r = await this.importPackage(file.name, (repair) => this.readOwnPackage(data, file.name, repair));
      if (!r) return false;
      const { doc, lost, encryptionData } = r.result;
      ResetFromTemplate(doc, doc.m_xDocProps.getTitle() || base, file.name);
      this.install(doc, base, newId(), null, null, undefined, false, encryptionData ?? null);
      if (lost.length) this.openedAsCopy(lost);
    } else if (/\.fods$/i.test(file.name)) {
      const r = ImportFODS(await file.text());
      if (r.viewSettings) this.fileViewSettings.set(r.doc, r.viewSettings);
      this.install(r.doc, base, newId(), r.lost.length ? null : handle);
      if (r.lost.length) this.openedAsCopy(r.lost);
    } else if (/\.xl[st][xm]$/i.test(file.name)) {
      // Excel files are never written back (as Writer's Word files): they are kept in the browser
      // as ODS, and Download As writes Excel again. A template (.xltx) opens as a new document.
      // An encrypted workbook is an OLE storage: its password is asked for first.
      const { bytes: data, encryptionData } = await this.decryptOOXML(new Uint8Array(await file.arrayBuffer()), file.name);
      const r = await this.importPackage(file.name, (repair) => ImportXLSX(data, repair));
      if (!r) return false;
      const { doc, lost, viewSettings } = r.result as Awaited<ReturnType<typeof ImportXLSX>>;
      if (viewSettings) this.fileViewSettings.set(doc, viewSettings);
      this.install(doc, base, newId(), null, null, undefined, false, encryptionData);
      this.openedAsCopy(lost);
    } else if (/\.(csv|tsv|tab|txt)$/i.test(file.name) || file.type === 'text/csv') {
      // Text CSV through the Text Import dialog (ScImportAsciiDlg), unless its "Always show on
      // import" is off: then with the character set and separators detected
      // (SfxObjectShell::DetectCharSet and DetectCsvSeparators). Kept in the browser as ODS, with
      // the file attached so Save writes the CSV back with the same options.
      const bytes = new Uint8Array(await file.arrayBuffer());
      let doc: ScDocShell;
      if (isShowFilterOptionsDialog()) {
        const dlg = new ScImportAsciiDlg(file.name, bytes, ScImportAsciiCall.SC_IMPORTFILE);
        if (!(await this.queryTextImport(dlg))) return false;
        const aOptions = new ScAsciiOptions();
        dlg.GetOptions(aOptions);
        dlg.SaveParameters();
        doc = ImportCSV(dlg.GetText(), aOptions);
        this.csvOptions.set(doc, aOptions);
      } else doc = ImportCSV(decodeText(bytes));
      this.install(doc, base, newId(), handle);
    } else {
      this.setMessage(t('calc.cantOpen', { name: file.name }));
      return false;
    }
    return true;
  }

  /** The spreadsheet in Calc's other formats (FODS, XLSX, CSV of the shown sheet); null for ODS and OTS. */
  protected async exportFile(filename: string): Promise<Blob | null> {
    if (/\.fods$/i.test(filename)) return new Blob([ExportFODS(this.sh, this.viewSettings())], { type: FODS_MIME });
    if (/\.xlsx$/i.test(filename)) return new Blob([(await ExportXLSX(this.sh, this.viewSettings())) as BlobPart], { type: XLSX_MIME });
    if (/\.(csv|tsv|tab|txt)$/i.test(filename)) return new Blob([ExportCSV(this.sh, this.view.GetViewData().GetTabNo(), this.csvOptions.get(this.sh))], { type: 'text/csv' });
    return null;
  }

  /** ScViewData::WriteUserDataSequence: the view's settings for settings.xml. */
  viewSettings(): ScViewSettings {
    const v = this.view.GetViewData();
    const rDoc = this.sh.GetDocument();
    const out = DefaultViewSettings();
    out.ActiveTable = rDoc.GetName(v.GetTabNo()) ?? '';
    out.ZoomValue = Math.round(v.GetZoomX() * 100);
    const o = this.viewOptions;
    out.ShowZeroValues = o.GetOption(ViewOption.NULLVALS);
    out.ShowGrid = o.GetOption(ViewOption.GRID);
    out.ShowPageBreaks = o.GetOption(ViewOption.PAGEBREAKS);
    out.HasColumnRowHeaders = o.GetOption(ViewOption.HEADER);
    out.IsOutlineSymbolsSet = o.GetOption(ViewOption.OUTLINER);
    out.IsValueHighlightingEnabled = o.GetOption(ViewOption.SYNTAX);
    out.GridColor = o.GetGridColor();
    for (let i = 0; i < rDoc.GetTableCount(); i++) {
      const d = v.GetTabData(i);
      const aFrameSplit = this.frameSplitPos(i);
      const ts = DefaultViewSettingsTable();
      ts.CursorPositionX = d.nCurX;
      ts.CursorPositionY = d.nCurY;
      ts.HorizontalSplitMode = d.eHSplitMode;
      ts.VerticalSplitMode = d.eVSplitMode;
      // freeze panes are written as the column and row of the split, a movable split in pixels
      ts.HorizontalSplitPosition = d.eHSplitMode === ScSplitMode.SC_SPLIT_FIX ? d.nFixPosX : aFrameSplit.X;
      ts.VerticalSplitPosition = d.eVSplitMode === ScSplitMode.SC_SPLIT_FIX ? d.nFixPosY : aFrameSplit.Y;
      ts.ActiveSplitRange = d.SanitizeWhichActive();
      ts.PositionLeft = d.nPosX[0];
      ts.PositionRight = d.nPosX[1];
      ts.PositionTop = d.nPosY[0];
      ts.PositionBottom = d.nPosY[1];
      ts.ZoomValue = Math.round(d.aZoomX * 100);
      ts.ShowGrid = d.bShowGrid;
      out.Tables[rDoc.GetName(i) ?? ''] = ts;
    }
    return out;
  }

  // --- print preview (SID_PRINTPREVIEW: ScPreviewShell takes the place of the sheet's view) ---

  /** The sheet whose page style the page style commands and dialogs change: the preview's, else the view's. */
  pageStyleSheet(): SCTAB { return this.previewShell ? this.previewShell.GetPreview().GetTab() : this.view.GetViewData().CurrentTabForData(); }

  openPrintPreview(): void {
    if (this.edit) this.commitEdit('none');
    if (this.edit || this.previewShell) return; // an invalid input stays
    PreparePrint(this);
    this.noteOverlay = null;
    this.autoFilter = null;
    this.pivotPopup = null;
    this.drawShape = null;
    if (this.dialog) this.setDialog(null);
    this.previewShell = new ScPreviewShell(this.view, this.sh, () => this.onRepaint());
    this.notify();
  }

  /** ExitPreview: back to the sheet, as it was left. */
  closePrintPreview(): void {
    if (!this.previewShell) return;
    this.previewShell = null;
    this.notify();
  }

  // --- view position ---

  /** A sheet's movable split in the frame window (0 without one): ScViewDataTable's position starts at the cells. */
  private frameSplitPos(nTab: SCTAB): { X: number; Y: number } {
    const v = this.view.GetViewData(), d = v.GetTabData(nTab);
    const bH = d.eHSplitMode === ScSplitMode.SC_SPLIT_NORMAL, bV = d.eVSplitMode === ScSplitMode.SC_SPLIT_NORMAL;
    if (!bH && !bV) return { X: 0, Y: 0 };
    const nOld = v.GetTabNo();
    if (nOld !== nTab) v.SetTabNo(nTab);
    const b = gridBorders(v);
    if (nOld !== nTab) v.SetTabNo(nOld);
    return { X: bH ? d.nHSplitPos + b.olW + b.hdrW : 0, Y: bV ? d.nVSplitPos + b.olH + b.hdrH : 0 };
  }

  protected currentViewPosition(): ViewPosition | null {
    const v = this.view.GetViewData();
    const rDoc = this.sh.GetDocument();
    const sheets: ViewPosition['sheets'] = [];
    for (let i = 0; i < rDoc.GetTableCount(); i++) {
      const d = v.GetTabData(i);
      const aFrameSplit = this.frameSplitPos(i);
      sheets.push({
        curX: d.nCurX, curY: d.nCurY, posX: d.nPosX[d.eHSplitMode === ScSplitMode.SC_SPLIT_NONE ? SC_SPLIT_LEFT : SC_SPLIT_RIGHT], posY: d.nPosY[1], zoom: d.aZoomX,
        ...(d.eHSplitMode === ScSplitMode.SC_SPLIT_FIX ? { fixX: d.nFixPosX, posX0: d.nPosX[0] } : {}),
        ...(d.eVSplitMode === ScSplitMode.SC_SPLIT_FIX ? { fixY: d.nFixPosY, posY0: d.nPosY[0] } : {}),
        ...(aFrameSplit.X ? { splitX: aFrameSplit.X, posX0: d.nPosX[0] } : {}),
        ...(aFrameSplit.Y ? { splitY: aFrameSplit.Y, posY0: d.nPosY[0] } : {}),
        ...(aFrameSplit.X || aFrameSplit.Y ? { active: d.SanitizeWhichActive() } : {}),
      });
    }
    return { tab: v.GetTabNo(), sheets };
  }
  /** ScViewData::ReadUserDataSequence: where the file says the spreadsheet was left (settings.xml). */
  protected documentViewPosition(): ViewPosition | null {
    const vs = this.fileViewSettings.get(this.sh);
    if (!vs) return null;
    const rDoc = this.sh.GetDocument();
    const names = rDoc.GetAllTableNames();
    const sheets = names.map((n) => {
      const ts = vs.Tables[n];
      if (!ts) return { curX: 0, curY: 0, posX: 0, posY: 0, zoom: vs.ZoomValue / 100 };
      const bH = ts.HorizontalSplitMode === ScSplitMode.SC_SPLIT_FIX && ts.HorizontalSplitPosition > 0;
      const bV = ts.VerticalSplitMode === ScSplitMode.SC_SPLIT_FIX && ts.VerticalSplitPosition > 0;
      const bSplitH = ts.HorizontalSplitMode === ScSplitMode.SC_SPLIT_NORMAL && ts.HorizontalSplitPosition > 0;
      const bSplitV = ts.VerticalSplitMode === ScSplitMode.SC_SPLIT_NORMAL && ts.VerticalSplitPosition > 0;
      return {
        curX: ts.CursorPositionX, curY: ts.CursorPositionY, posX: bH || bSplitH ? ts.PositionRight : ts.PositionLeft, posY: ts.PositionBottom, zoom: (ts.ZoomValue || vs.ZoomValue || 100) / 100,
        ...(bH ? { fixX: ts.HorizontalSplitPosition, posX0: ts.PositionLeft } : {}),
        ...(bV ? { fixY: ts.VerticalSplitPosition, posY0: ts.PositionTop } : {}),
        ...(bSplitH ? { splitX: ts.HorizontalSplitPosition, posX0: ts.PositionLeft } : {}),
        ...(bSplitV ? { splitY: ts.VerticalSplitPosition, posY0: ts.PositionTop } : {}),
        ...(bSplitH || bSplitV ? { active: ts.ActiveSplitRange } : {}),
        grid: ts.ShowGrid,
      };
    });
    const tab = Math.max(0, names.indexOf(vs.ActiveTable));
    return { tab, sheets };
  }

  /** The kept view position applied to the new view (ScViewData::ReadUserDataSequence). */
  private applyViewPosition(): void {
    const p = this.restoreView;
    this.restoreView = null;
    if (!p) return;
    const v = this.view.GetViewData();
    const rDoc = this.sh.GetDocument();
    p.sheets.forEach((s, i) => {
      if (i >= rDoc.GetTableCount()) return;
      v.SetTabNo(i);
      v.SetCurX(Math.min(s.curX, rDoc.MaxCol()));
      v.SetCurY(Math.min(s.curY, rDoc.MaxRow()));
      v.SetZoom(s.zoom || 1, s.zoom || 1);
      if (s.grid !== undefined) v.SetShowGrid(s.grid);
      if (s.fixX !== undefined) { v.SetHSplitMode(ScSplitMode.SC_SPLIT_FIX); v.SetFixPosX(s.fixX); v.SetPosX(SC_SPLIT_LEFT, s.posX0 ?? 0); }
      if (s.fixY !== undefined) { v.SetVSplitMode(ScSplitMode.SC_SPLIT_FIX); v.SetFixPosY(s.fixY); v.SetPosY(SC_SPLIT_TOP, s.posY0 ?? 0); }
      if (s.splitX !== undefined) { v.SetHSplitMode(ScSplitMode.SC_SPLIT_NORMAL); v.SetPosX(SC_SPLIT_LEFT, s.posX0 ?? 0); }
      if (s.splitY !== undefined) { v.SetVSplitMode(ScSplitMode.SC_SPLIT_NORMAL); v.SetPosY(SC_SPLIT_TOP, s.posY0 ?? 0); }
      v.SetPosX(s.fixX !== undefined || s.splitX !== undefined ? SC_SPLIT_RIGHT : SC_SPLIT_LEFT, s.posX);
      v.SetPosY(SC_SPLIT_BOTTOM, s.posY);
      if (s.fixX !== undefined) v.SetHSplitPos(v.GetScrPos(s.fixX, 0, 0, true).X);
      if (s.fixY !== undefined) v.SetVSplitPos(v.GetScrPos(0, s.fixY, 0, true).Y);
      if (s.splitX !== undefined || s.splitY !== undefined) {
        const b = gridBorders(v);
        if (s.splitX !== undefined) v.SetHSplitPos(Math.max(1, s.splitX - b.olW - b.hdrW));
        if (s.splitY !== undefined) v.SetVSplitPos(Math.max(1, s.splitY - b.olH - b.hdrH));
        if (s.active !== undefined) v.SetActivePart(s.active);
        v.SetActivePart(v.GetTabData(i).SanitizeWhichActive());
      }
    });
    this.view.SetTabNo(Math.min(p.tab, rDoc.GetTableCount() - 1), true);
  }

  // --- fonts ---

  private laidOutWith = '';
  override fontsChanged(): void {
    let loaded = 0;
    if (typeof document !== 'undefined') document.fonts.forEach((f) => { if (f.status === 'loaded') loaded++; });
    const state = `${loaded}/${GetFontStacksGeneration()}`;
    if (state === this.laidOutWith) return;
    this.laidOutWith = state;
    this.measurer.Invalidate();
    this.previewShell?.GetPreview().DataChanged();
    this.notify();
  }
  /** The font names the document uses (its cell styles and patterns). */
  override GetThemeColors(): ColorSet | null { return this.sh.GetDocument().getTheme()?.getColorSet() ?? null; }

  override documentFonts(): Set<string> {
    const out = new Set<string>();
    const rDoc = this.sh.GetDocument();
    for (const s of rDoc.GetStyleSheetPool().GetStyles()) out.add(s.GetItem('ATTR_FONT'));
    const v = this.view.GetViewData();
    out.add(rDoc.GetPattern(v.GetCurX(), v.GetCurY(), v.GetTabNo()).GetItem('ATTR_FONT'));
    return out;
  }
  /** The CSS font of a cell's pattern at the zoom, for the cell editor. */
  cellFont(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): string {
    const p = this.sh.GetDocument().GetPattern(nCol, nRow, nTab);
    const pptY = this.view.GetViewData().GetPPTY();
    return cssFont({ family: p.GetItem('ATTR_FONT'), size: p.GetItem('ATTR_FONT_HEIGHT') * pptY, bold: p.GetItem('ATTR_FONT_WEIGHT'), italic: p.GetItem('ATTR_FONT_POSTURE') });
  }

  override setZoom(z: number): void {
    if (this.previewShell) { this.previewShell.SetZoom('PERCENT', Math.round(z * 100)); this.notify(); return; }
    const v = this.view.GetViewData();
    v.SetZoom(z, z);
    this.zoom = v.GetZoomX();
    this.view.ZoomChanged();
    this.notify();
  }

  override notify(): void {
    this.zoom = this.previewShell ? this.previewShell.GetPreview().GetZoom() / 100 : this.view?.GetViewData().GetZoomX() ?? this.zoom;
    // ScDocShell::ErrorMessage's message box: an operation the document refused (a protected cell)
    const e = this.sh?.GetLastError();
    if (e) {
      this.sh.ClearLastError();
      this.setMessage(errorText(e));
      return;
    }
    super.notify();
  }

  // --- the Text Import dialog (ScImportAsciiDlg) ---

  /** The open Text Import dialog. */
  textImportQuery: { dlg: ScImportAsciiDlg; resolve: (bOk: boolean) => void } | null = null;
  /** The options a text file was opened with, for saving it again (the medium's filter options). */
  readonly csvOptions = new WeakMap<ScDocShell, ScAsciiOptions>();

  /** Shows the Text Import dialog; whether it was closed with OK. */
  queryTextImport(dlg: ScImportAsciiDlg): Promise<boolean> {
    this.textImportQuery?.resolve(false);
    return new Promise((resolve) => { this.textImportQuery = { dlg, resolve }; this.setDialog('textimport'); });
  }

  /** The Text Import dialog's answer. */
  answerTextImport(bOk: boolean): void {
    const q = this.textImportQuery;
    this.textImportQuery = null;
    if (this.dialog === 'textimport') { this.dialog = null; this.focusAfterDialog(); }
    this.notify();
    q?.resolve(bOk);
  }

  // --- protection's password dialogs (SfxPasswordDialog) ---

  /** The open protection password dialog: its title, label and whether it asks for a confirmation. */
  protectPasswordQuery: { title: string; label: string; confirm: boolean; resolve: (p: string | null) => void } | null = null;

  /** Asks for a password to protect or unprotect a sheet or the document; null when cancelled. */
  queryProtectPassword(title: string, label: string, confirm: boolean): Promise<string | null> {
    this.protectPasswordQuery?.resolve(null);
    return new Promise((resolve) => { this.protectPasswordQuery = { title, label, confirm, resolve }; this.setDialog('protectpassword'); });
  }

  /** The protection password dialog's answer. */
  answerProtectPassword(password: string | null): void {
    const q = this.protectPasswordQuery;
    this.protectPasswordQuery = null;
    if (this.dialog === 'protectpassword') { this.dialog = null; this.focusAfterDialog(); }
    this.notify();
    q?.resolve(password);
  }

  // --- cell input (ScInputHandler) ---

  /** The input line's text of the cursor's cell (ScTabViewShell::UpdateInputHandler). */
  inputLineText(nCol = this.view.GetViewData().GetCurX(), nRow = this.view.GetViewData().GetCurY(), nTab = this.view.GetViewData().GetTabNo()): string {
    const rDoc = this.sh.GetDocument();
    const aPos = new ScAddress(nCol, nRow, nTab);
    // a protected sheet hides the formulas (or all contents) of cells with the attribute
    let bHideFormula = false;
    let bHideAll = false;
    if (rDoc.IsTabProtected(nTab)) {
      const rProt = rDoc.GetPattern(nCol, nRow, nTab).GetItem('ATTR_PROTECTION');
      bHideFormula = rProt.bHideFormula;
      bHideAll = rProt.bHideCell;
    }
    if (bHideAll) return '';
    if (rDoc.GetCellType(aPos) === CELLTYPE_FORMULA) return bHideFormula ? '' : rDoc.GetFormula(aPos);
    return rDoc.GetInputString(aPos);
  }

  /** ScInputHandler::StartTable's editable test: the error message for a cell that may not be edited. */
  private testEditable(): boolean {
    const vd = this.view.GetViewData();
    const rDoc = this.sh.GetDocument();
    const rMark = vd.GetMarkData();
    const aTester = new ScEditableTester();
    if (rMark.IsMarked() || rMark.IsMultiMarked()) aTester.TestSelection(rDoc, rMark);
    else aTester.TestSelectedBlock(rDoc, vd.GetCurX(), vd.GetCurY(), vd.GetCurX(), vd.GetCurY(), rMark);
    if (aTester.IsEditable()) return true;
    this.sh.ErrorMessage(aTester.GetMessageId());
    return false;
  }

  /**
   * Starts editing the cursor's cell (ScInputHandler::ActivateInputWindow / SetMode(SC_INPUT_TABLE)):
   * with the cell's text (F2, a double-click) or a typed text replacing it.
   */
  startEdit(text?: string, where: 'cell' | 'bar' = 'cell', caret?: number): void {
    const v = this.view.GetViewData();
    const nCol = v.GetCurX(), nRow = v.GetCurY(), nTab = v.GetTabNo();
    const bByTyping = text !== undefined;
    if (!this.testEditable()) { this.notify(); return; }
    const s = text ?? this.inputLineText(nCol, nRow, nTab);
    const c = caret ?? s.length;
    // an edit cell's formatting is kept while its text is edited (not when typing replaces it)
    const aPos = new ScAddress(nCol, nRow, nTab);
    const rDoc = this.sh.GetDocument();
    const runs = !bByTyping && rDoc.GetCellType(aPos) === CELLTYPE_EDIT && rDoc.GetEditText(aPos) && rDoc.GetEditText(aPos)!.GetString() === s ? RunsOf(rDoc.GetEditText(aPos)!) : [];
    this.edit = { nCol, nRow, nTab, text: s, selStart: c, selEnd: c, bByTyping, where, refSel: null, completion: null, runs, bRunsChanged: false };
    v.SetEditEngine(nCol, nRow);
    this.updateRangeFinder();
    this.notify();
  }

  toggleRichInputLine(): void {
    this.richInputLine = !this.richInputLine;
    this.writeSetting(LS_RICH_INPUT, this.richInputLine);
    this.notify();
  }

  /** The input line's cell: the one being edited, else the cursor's. */
  private inputLinePos(): ScAddress {
    const v = this.view.GetViewData();
    return this.edit ? new ScAddress(this.edit.nCol, this.edit.nRow, this.edit.nTab) : new ScAddress(v.GetCurX(), v.GetCurY(), v.GetTabNo());
  }

  /** The input line's text with its formatting: the character attribute runs over the cell's. */
  inputLineRich(): { text: string; runs: readonly TextRun[]; aCell: EditCharAttribs; rBackground: string | null } {
    const aPos = this.inputLinePos();
    const rDoc = this.sh.GetDocument();
    const text = this.edit ? this.edit.text : this.inputLineText();
    const pEdit = !this.edit && rDoc.GetCellType(aPos) === CELLTYPE_EDIT ? rDoc.GetEditText(aPos) : null;
    const p = rDoc.GetPattern(aPos.Col(), aPos.Row(), aPos.Tab());
    return {
      text,
      runs: this.edit ? this.edit.runs : pEdit && pEdit.GetString() === text ? RunsOf(pEdit) : [],
      aCell: {
        ATTR_FONT: p.GetItem('ATTR_FONT'), ATTR_FONT_HEIGHT: p.GetItem('ATTR_FONT_HEIGHT'), ATTR_FONT_WEIGHT: p.GetItem('ATTR_FONT_WEIGHT'), ATTR_FONT_POSTURE: p.GetItem('ATTR_FONT_POSTURE'),
        ATTR_FONT_UNDERLINE: p.GetItem('ATTR_FONT_UNDERLINE'), ATTR_FONT_OVERLINE: p.GetItem('ATTR_FONT_OVERLINE'),
        ATTR_FONT_CROSSEDOUT: p.GetItem('ATTR_FONT_CROSSEDOUT'), ATTR_FONT_COLOR: p.GetItem('ATTR_FONT_COLOR'),
      },
      rBackground: p.GetItem('ATTR_BACKGROUND'),
    };
  }

  /** The cell's font at the input line's size, as CSS. */
  inputLineFont(): string {
    const aPos = this.inputLinePos();
    const p = this.sh.GetDocument().GetPattern(aPos.Col(), aPos.Row(), aPos.Tab());
    return cssFont({ family: p.GetItem('ATTR_FONT'), size: INPUT_LINE_SIZE, bold: p.GetItem('ATTR_FONT_WEIGHT'), italic: p.GetItem('ATTR_FONT_POSTURE') })
      .replace('px ', `px/${INPUT_LINE_HEIGHT}px `);
  }

  /** The input as it was: the text and its formatting (the input line's undo). */
  restoreEdit(text: string, runs: TextRun[], selStart: number, selEnd: number): void {
    const e = this.edit;
    if (!e) return;
    this.setEditText(text, selStart, selEnd);
    if (e.runs !== runs) { e.runs = runs; e.bRunsChanged = true; }
    this.notify();
  }

  /** The editor's text or caret changed (ScInputHandler::DataChanged). */
  setEditText(text: string, selStart: number, selEnd = selStart, bTyped = false): void {
    const e = this.edit;
    if (!e) return;
    const changed = e.text !== text;
    if (changed && e.runs.length) e.runs = RemapRuns(e.runs, e.text, text);
    e.text = text;
    e.selStart = selStart;
    e.selEnd = selEnd;
    if (changed) {
      e.refSel = null;
      // a reference typed by hand ends picking with the mouse
      if (this.view.GetViewData().IsRefMode()) this.view.DoneRefMode();
    }
    e.completion = null;
    if (bTyped) this.updateAutoInput();
    if (changed) this.updateRangeFinder();
    this.notify();
  }

  /**
   * ScEditShell's character attributes: while a cell is edited with text selected, they go to the
   * selection's runs (shown when the input ends); false when not editing such a selection.
   */
  applyEditAttribs(aSet: EditCharAttribs): boolean {
    const e = this.edit;
    if (!e || e.selEnd <= e.selStart || IsFormulaText(e.text)) return false;
    e.runs = ApplyRunAttribs(e.runs, e.selStart, e.selEnd, aSet);
    e.bRunsChanged = true;
    this.notify();
    return true;
  }

  /** The character attributes at the editor's selection start (the cell's where no run sets them). */
  editAttribs(): EditCharAttribs | null {
    const e = this.edit;
    if (!e || e.selEnd <= e.selStart || IsFormulaText(e.text)) return null;
    return AttribsAt(e.runs, e.selStart);
  }

  /** UseColData: AutoInput's completion after the caret, from the column's texts. */
  private updateAutoInput(): void {
    const e = this.edit;
    if (!e || !this.appOptions.GetAutoComplete() || e.selStart !== e.text.length) return;
    const full = GetAutoInputCompletion(this.sh.GetDocument(), e.nCol, e.nRow, e.nTab, e.text);
    e.completion = full ? full.slice(e.text.length) : null;
  }

  private updateRangeFinder(): void {
    const e = this.edit;
    this.rangeFinder = e && this.inputOptions.GetRangeFinder() ? InitRangeFinder(e.text, this.sh.GetDocument(), new ScAddress(e.nCol, e.nRow, e.nTab)) : null;
    this.onRepaint();
  }

  /** Whether a formula is edited with the caret where a reference may be pointed at (IsFormulaMode). */
  isRefInput(): boolean {
    const e = this.edit;
    if (!e || !IsFormulaText(e.text)) return false;
    if (e.refSel) return true;
    return IsRefInputPosition(e.text, e.selStart);
  }

  /** Whether a formula is being edited. */
  isFormulaEdit(): boolean { return !!this.edit && IsFormulaText(this.edit.text); }

  /**
   * SetReference: the range picked with the mouse or keyboard replaces the reference being picked
   * (or the one at the caret) in the formula.
   */
  /**
   * The preview of a cell style (Command.preview, the Styles menu's entries): the selected cells
   * (or the cursor's) show the style as ScDocFunc::ApplyStyle would set it, but outside undo and
   * without modifying the document (no change listener runs: nothing is stored, shared or
   * counted). Their attributes are kept, as ScUndoSelectionStyle keeps them, to get back.
   */
  private cellStylePreview: { pUndoDoc: ScDocument; aMark: ScMarkData; aRange: ScRange } | null = null;

  previewCellStyle(rStyleName: string): void {
    this.endCellStylePreview();
    const rDoc = this.sh.GetDocument();
    const pStyleSheet = rDoc.GetStyleSheetPool().Find(rStyleName, SfxStyleFamily.Para);
    if (!pStyleSheet || this.edit) return;
    const v = this.view.GetViewData();
    // ScViewFunc's GetFuncMark: the marks, or the cursor's cell
    const aMark = v.GetMarkData().clone();
    if (!aMark.IsMarked() && !aMark.IsMultiMarked()) aMark.SetMarkArea(v.GetSimpleArea().rRange);
    aMark.SelectOneTable(v.GetTabNo());
    const bMulti = aMark.IsMultiMarked();
    const aRange = (bMulti ? aMark.GetMultiMarkArea() : aMark.GetMarkArea()).clone();
    const nTab = v.GetTabNo();
    const pUndoDoc = new ScDocument(ScDocumentMode.SCDOCMODE_UNDO);
    pUndoDoc.InitUndo(rDoc, nTab, nTab);
    rDoc.CopyToDocument(aRange, InsertDeleteFlags.ATTRIB, bMulti, pUndoDoc, aMark);
    rDoc.ApplySelectionStyle(pStyleSheet, aMark);
    this.cellStylePreview = { pUndoDoc, aMark, aRange };
    this.sh.PostPaint(aRange, PaintPartFlags.Grid);
  }

  /** Ends the cell style preview: the cells have their attributes back. */
  endCellStylePreview(): void {
    const p = this.cellStylePreview;
    if (!p) return;
    this.cellStylePreview = null;
    p.pUndoDoc.CopyToDocument(p.aRange, InsertDeleteFlags.ATTRIB, true, this.sh.GetDocument(), p.aMark);
    this.sh.PostPaint(p.aRange, PaintPartFlags.Grid);
  }

  override endCommandPreview(): void { this.endCellStylePreview(); }

  private refChanged(): void {
    const e = this.edit;
    const v = this.view.GetViewData();
    if (!e || !v.IsRefMode() || v.GetRefType() !== ScRefType.SC_REFTYPE_REF) { this.onRepaint(); return; }
    const r = new ScRange(v.GetRefStartX(), v.GetRefStartY(), v.GetRefStartZ(), v.GetRefEndX(), v.GetRefEndY(), v.GetRefEndZ());
    r.PutInOrder();
    const ref = GetRefString(this.sh.GetDocument(), r, e.nTab);
    let { nStart, nEnd } = e.refSel ?? (() => { const at = GetReferenceAt(e.text, e.selStart); return at ?? { nStart: e.selStart, nEnd: e.selEnd }; })();
    if (!e.refSel && e.selEnd > e.selStart) { nStart = e.selStart; nEnd = e.selEnd; }
    e.text = e.text.slice(0, nStart) + ref + e.text.slice(nEnd);
    e.refSel = { nStart, nEnd: nStart + ref.length };
    e.selStart = e.selEnd = nStart + ref.length;
    e.completion = null;
    this.updateRangeFinder();
    this.notify();
  }

  /**
   * Ends the input (ScInputHandler::EnterHandler): the text goes into the cell (or the selection,
   * with Alt+Enter) through ScDocFunc, and the cursor moves as Enter's options say.
   */
  commitEdit(move: 'enter' | 'tab' | 'shift-tab' | 'none' | 'left' | 'right' | 'up' | 'down' = 'enter', bBlock: boolean | 'matrix' = false, bValidated = false): void {
    const e = this.edit;
    if (!e) return;
    // Validity (ScInputHandler::EnterHandler): invalid input shows the error alert and is
    // dropped, or kept when a warning or information alert is confirmed.
    if (!bValidated && !bBlock) {
      const aPos = new ScAddress(e.nCol, e.nRow, e.nTab);
      const aErr = CheckValidity(this.sh.GetDocument(), aPos, e.text + (e.completion ?? ''));
      if (aErr !== true) {
        if (aErr === null) { this.cancelEdit(); return; }
        this.validityError = { err: aErr, resolve: (bOk) => { this.validityError = null; this.setDialog(null); if (bOk) this.commitEdit(move, bBlock, true); else this.cancelEdit(); } };
        this.setDialog('validityerror');
        return;
      }
    }
    let text = e.text + (e.completion ?? '');
    this.edit = null;
    this.rangeFinder = null;
    const v = this.view.GetViewData();
    v.ResetEditView();
    this.view.DoneRefMode();
    // A formula is completed: missing closing parentheses are added (as ScInputHandler does).
    if (IsFormulaText(text)) {
      const open = (text.match(/\(/g)?.length ?? 0) - (text.match(/\)/g)?.length ?? 0);
      if (open > 0 && !/"[^"]*$/.test(text)) text += ')'.repeat(open);
    }
    // back to the edited cell's sheet
    if (v.GetTabNo() !== e.nTab) this.view.SetTabNo(e.nTab);
    if (bBlock === 'matrix') {
      // ScEnterMode::MATRIX (Ctrl+Shift+Enter): an array formula over the selection or its result's size
      if (IsFormulaText(text)) this.view.EnterMatrix(text);
      else this.view.EnterData(e.nCol, e.nRow, e.nTab, text);
    } else if (bBlock) this.view.EnterBlock(text);
    else if (e.runs.length && !IsFormulaText(text)) this.view.EnterData(e.nCol, e.nRow, e.nTab, EditTextOf(text, e.completion ? RemapRuns(e.runs, e.text, text) : e.runs), true);
    else if (text !== this.inputLineText(e.nCol, e.nRow, e.nTab) || !e.bByTyping || e.bRunsChanged) this.view.EnterData(e.nCol, e.nRow, e.nTab, text);
    switch (move) {
      case 'enter':
        if (!this.view.MoveCursorEnter(false)) this.notify();
        break;
      case 'tab': case 'shift-tab': this.view.MoveCursorTab(move === 'shift-tab'); break;
      case 'left': this.view.MoveCursorRel(-1, 0, ScFollowMode.SC_FOLLOW_LINE, false); break;
      case 'right': this.view.MoveCursorRel(1, 0, ScFollowMode.SC_FOLLOW_LINE, false); break;
      case 'up': this.view.MoveCursorRel(0, -1, ScFollowMode.SC_FOLLOW_LINE, false); break;
      case 'down': this.view.MoveCursorRel(0, 1, ScFollowMode.SC_FOLLOW_LINE, false); break;
      default: break;
    }
    if (move !== 'tab' && move !== 'shift-tab') v.SetTabStartCol(-1);
    this.notify();
    this.focusEditor();
  }

  /** Escape: the input is dropped (ScInputHandler::CancelHandler). */
  cancelEdit(): void {
    if (!this.edit) return;
    const nTab = this.edit.nTab;
    this.edit = null;
    this.rangeFinder = null;
    this.view.GetViewData().ResetEditView();
    this.view.DoneRefMode();
    if (this.view.GetViewData().GetTabNo() !== nTab) this.view.SetTabNo(nTab);
    this.notify();
    this.focusEditor();
  }

  /** Inserts text at the caret of the input (a function name, a reference), starting the input if needed. */
  insertInInput(text: string, caretOffset = text.length): void {
    if (!this.edit) this.startEdit('', 'bar');
    const e = this.edit!;
    const s = e.text.slice(0, e.selStart) + text + e.text.slice(e.selEnd);
    this.setEditText(s, e.selStart + caretOffset);
  }

  /** Enter's direction (Tools > Options > LibreOffice Calc > General), for the editor's keys. */
  get enterDirection(): number { return this.inputOptions.GetMoveDir() as number; }
  /** Whether Enter moves the selection. */
  get enterMoves(): boolean { return this.inputOptions.GetMoveSelection(); }
  /** ScDirection for the options page. */
  static readonly ScDirection = ScDirection;
  static readonly ViewOption = ViewOption;

  /** Undo or Redo, ending an input first, with the view following the document. */
  undo(): void { this.undoRedo(() => this.sh.GetUndoManager().Undo()); }
  redo(): void { this.undoRedo(() => this.sh.GetUndoManager().Redo()); }

  /**
   * Undo or Redo: the view's sheet data follow sheets the action inserted or removed (the undo
   * actions of upstream tell the views through ScTabViewShell; here the sheet names are compared).
   */
  private undoRedo(f: () => boolean): void {
    this.cancelEdit();
    const rDoc = this.sh.GetDocument();
    const before = rDoc.GetAllTableNames();
    if (!f()) { this.notify(); return; }
    const after = rDoc.GetAllTableNames();
    const v = this.view.GetViewData();
    if (after.length < before.length) {
      for (let k = before.length - after.length; k > 0; k--) {
        const cur = rDoc.GetAllTableNames();
        let i = 0;
        while (i < cur.length && before[i] === cur[i]) i++;
        v.DeleteTab(i);
        before.splice(i, 1);
      }
    } else if (after.length > before.length) {
      for (let k = after.length - before.length; k > 0; k--) {
        let i = 0;
        while (i < before.length && before[i] === after[i]) i++;
        v.InsertTab(i);
        before.splice(i, 0, after[i]!);
      }
    }
    this.view.UpdateAfterUndo();
    this.notify();
  }

  /** File > Export as PDF: the PDF in the browser's downloads. */
  savePDF(bytes: Uint8Array): void {
    this.saveBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${this.name}.pdf`);
  }

  override setDialog(d: DialogId | null): void {
    super.setDialog(d as Exclude<DialogId, ShellDialogId> | ShellDialogId | null);
  }

  /** A new spreadsheet replaces the open one (File > New > Spreadsheet). */
  override async newDocument(): Promise<void> {
    if (!(await this.confirmClose())) return;
    this.flush();
    this.install(this.newDoc(), 'Untitled', newId(), null);
  }
}
