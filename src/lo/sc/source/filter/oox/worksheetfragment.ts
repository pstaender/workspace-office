// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/worksheetfragment.cxx reduced
// @upstream sc/source/filter/oox/worksheethelper.cxx reduced
// @upstream sc/source/filter/oox/sheetdatacontext.cxx reduced
// @upstream sc/source/filter/oox/sheetdatabuffer.cxx reduced
// @upstream sc/source/filter/oox/formulabuffer.cxx reduced
// @upstream sc/source/filter/oox/worksheetsettings.cxx reduced
// @upstream sc/source/filter/oox/commentsbuffer.cxx reduced
// WorksheetFragment: one worksheet part. The sheet properties (tab colour, fit to pages), the
// sheet views, the default and the explicit column and row settings (WorksheetGlobals'
// convertColumns/convertRows: widths in digits of the default font, heights in points, hidden,
// custom heights), the cells of sheetData (numbers, shared and inline strings, rich text,
// booleans and errors as formulas as upstream, ISO dates, formulas with their cached results,
// shared formulas, array formulas), the cell, row and column formats (XFs), merged cells,
// hyperlinks, manual page breaks, data validation (DataValidationsContext with the x12ac:list
// choice, ExtDataValidationsContext, finalizeValidationRanges), cell notes (comments part, shown state from the VML drawing), sheet protection
// (with its password hashes, options and protected ranges) and the page settings. Reduced: the formula buffer keeps formula strings
// (compiled in the OOXML grammar) instead of token sequences; cached error results are
// recalculated; boolean cells and boolean formula results without a number format get the
// BOOLEAN format (the port shows a formula's result type through the cell format only); a row
// format is applied to the used columns only (beyond them it is reported); the outline groups of
// rows and columns are made on the outline array directly (groupColumnsOrRows, upstream through
// XSheetOutline); the drawing part is read by DrawingFragment; conditional formatting,
// autofilters, tables, controls,
// sparklines and other unsupported parts are reported through `lost`; the BIFF12 records are not
// read.
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ScAddress, ScRange } from '../../../inc/address.ts';
import { ScTabOpMode, ScTabOpParam } from '../../../inc/paramisc.ts';
import { ScPatternAttr } from '../../../inc/patattr.ts';
import { ScEnhancedProtection, ScPasswordHash, ScTableProtection, ScTableProtectionOption } from '../../../inc/tabprotection.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { CELLTYPE_EDIT, CELLTYPE_STRING } from '../../../inc/cellvalue.ts';
import { EditTextObject } from '../../../../editeng/source/editeng/editobj.ts';
import { ScFormulaCell } from '../../core/data/formulacell.ts';
import type { ScDocumentImport } from '../../core/data/documentimport.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScNoteData, ScPostIt } from '../../core/data/postit.ts';
import { ScConditionMode } from '../../core/data/conditio.ts';
import { ScValidationData, ScValidationMode, ScValidErrorStyle, TableValidationVisibility } from '../../core/data/validat.ts';
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import type { AttributeList } from '../../../../oox/source/helper/attributelist.ts';
import { AddressConverter, parseOoxAddress2d } from './addressconverter.ts';
import { CondFormatBuffer } from './condformatbuffer.ts';
import type { TableBuffer } from './tablebuffer.ts';
import type { PivotTableBuffer } from './pivottablebuffer.ts';
import { AutoFilterBuffer } from './autofilterbuffer.ts';
import { ScDBData, STR_DB_LOCAL_NONAME } from '../../core/tool/dbdata.ts';
import { PageSettings } from './pagesettings.ts';
import { RichString, type SharedStringsBuffer } from './richstring.ts';
import { attrs, kid, kids, ln, XlsColor, type StylesBuffer } from './stylesbuffer.ts';
import { Unit, type UnitConverter } from './unitconverter.ts';
import { SheetViewSettings, type ViewSettings } from './viewsettings.ts';
import { ImportDrawingFragment } from './drawingfragment.ts';
import type { ThemeColors } from '../../../../oox/source/drawingml/color.ts';

/** The services a worksheet import uses (WorkbookHelper's getters). */
/** ValidationModel (worksheethelper.hxx), with the formulas as their strings. */
interface ValidationModel {
  maRanges: ScRange[]; msRef: string; maFormula1: string; maFormula2: string;
  maInputTitle: string; maInputMessage: string; maErrorTitle: string; maErrorMessage: string;
  mnType: string; mnOperator: string; mnErrorStyle: string;
  mbShowInputMsg: boolean; mbShowErrorMsg: boolean; mbNoDropDown: boolean; mbAllowBlank: boolean;
}

/** CondFormatBuffer::convertToInternalOperator */
export function convertToInternalOperator(nToken: string): ScConditionMode {
  switch (nToken) {
    case 'between': return ScConditionMode.Between;
    case 'equal': return ScConditionMode.Equal;
    case 'greaterThan': return ScConditionMode.Greater;
    case 'greaterThanOrEqual': return ScConditionMode.EqGreater;
    case 'lessThan': return ScConditionMode.Less;
    case 'lessThanOrEqual': return ScConditionMode.EqLess;
    case 'notBetween': return ScConditionMode.NotBetween;
    case 'notEqual': return ScConditionMode.NotEqual;
    case 'duplicateValues': return ScConditionMode.Duplicate;
    case 'uniqueValues': return ScConditionMode.NotDuplicate;
  }
  return ScConditionMode.NONE;
}

/** NormalizeOoxList: strings like 1,"2,3",4 to the form "1","2,3","4". */
function NormalizeOoxList(aList: string): string {
  let aResult = '"';
  let bInsideQuotes = false;
  for (const ch of aList) {
    switch (ch) {
      case '"': bInsideQuotes = !bInsideQuotes; break;
      case ',': if (!bInsideQuotes) { aResult += '","'; break; } aResult += ch; break;
      default: aResult += ch;
    }
  }
  return aResult + '"';
}

/** FormulaProcessorBase::convertStringToStringList on a formula string: a formula that is one string
    becomes the list of its entries as strings (separated by the OOXML grammar's separator). */
function convertStringToStringList(sFormula: string, cStringSep: string, bTrimLeadingSpaces: boolean): string {
  const m = /^\s*"((?:[^"]|"")*)"\s*$/.exec(sFormula);
  if (!m || !m[1]) return sFormula;
  const aString = m[1].replace(/""/g, '"');
  return aString.split(cStringSep).map((aEntry) => {
    if (bTrimLeadingSpaces) aEntry = aEntry.replace(/^ +/, '');
    return `"${aEntry.replace(/"/g, '""')}"`;
  }).join(',');
}

export interface WorkbookContext {
  doc: ScDocument;
  docImport: ScDocumentImport;
  styles: StylesBuffer;
  strings: SharedStringsBuffer;
  unitConverter: UnitConverter;
  addressConverter: AddressConverter;
  viewSettings: ViewSettings;
  lost: Set<string>;
  /** isMSODocument: written by Microsoft Excel (row heights are rounded down to 0.75 pt). */
  bMSODocument: boolean;
  /** The package's parts, an XML part parser and the relations of a part. */
  xml(path: string): XmlElement | undefined;
  text(path: string): string | undefined;
  rels(part: string): Map<string, { type: string; target: string; external: boolean }>;
  /** Calc sheet names by the names in the file (for hyperlink locations). */
  sheetNames: string[];
  /** The bytes of a package part (pictures). */
  bytes(path: string): Uint8Array | undefined;
  /** The theme's colours (drawing objects). */
  theme: ThemeColors;
  /** The workbook's tables (TableBuffer), created before the sheets are read. */
  tables?: TableBuffer;
  /** The workbook's pivot tables (PivotTableBuffer), created after all sheets are read. */
  pivotTables?: PivotTableBuffer;
}

interface ColumnModel { mnFirst: number; mnLast: number; mfWidth: number; mnXfId: number; mnLevel: number; mbHidden: boolean; mbCollapsed: boolean }
interface RowModel { mnRow: number; mfHeight: number; mnXfId: number; mnLevel: number; mbCustomHeight: boolean; mbCustomFormat: boolean; mbHidden: boolean; mbCollapsed: boolean }

/** A buffered cell format: rows of a column with one XF. */
interface XfRun { nRow1: number; nRow2: number; nXfId: number }

interface SharedFormula { aBase: ScAddress; aFormula: string }
interface SharedFormulaRef { aPos: ScAddress; nSharedId: number; aValue: string; aType: string }

const textOf = (e: XmlElement | undefined): string => (e ? e.children.map((c) => (typeof c === 'string' ? c : '')).join('') : '');

/** The cached result of a formula cell (setCellFormulaValue): a number or a string; null for an
    error or no result (the cell is calculated after loading). */
function cachedResult(aValue: string | null, aType: string): number | string | null {
  if (aValue === null) return null;
  switch (aType) {
    case 'n': { const f = Number(aValue); return aValue !== '' && Number.isFinite(f) ? f : null; }
    case 'b': { const f = Number(aValue); return (Number.isFinite(f) && f !== 0) || aValue.toLowerCase() === 'true' ? 1 : 0; }
    case 'str': case 'inlineStr': case 's': return aValue;
    default: return null;
  }
}

/** SheetProtectionModel (worksheetsettings.hxx) */
class SheetProtectionModel {
  maAlgorithmName = ''; /// Algorithm name, "SHA-512", "SHA-1", ...
  maHashValue = ''; /// Hash value computed by the algorithm, base-64 encoded
  maSaltValue = ''; /// Salt value to be prepended to the password, base-64 encoded
  mnSpinCount = 0; /// Spin count, iterations to run algorithm
  mnPasswordHash = 0; /// Hash value from sheet protection password. (unrecommended, legacy)
  mbSheet = false; /// True = sheet protection enabled, locked cells are protected.
  mbObjects = false; /// True = objects locked.
  mbScenarios = false; /// True = scenarios locked.
  mbFormatCells = true; /// True = format cells locked.
  mbFormatColumns = true; /// True = format columns locked.
  mbFormatRows = true; /// True = format rows locked.
  mbInsertColumns = true; /// True = insert columns locked.
  mbInsertRows = true; /// True = insert rows locked.
  mbInsertHyperlinks = true; /// True = insert hyperlinks locked.
  mbDeleteColumns = true; /// True = delete columns locked.
  mbDeleteRows = true; /// True = delete rows locked.
  mbSelectLocked = false; /// True = select locked cells locked.
  mbSort = true; /// True = sorting locked.
  mbAutoFilter = true; /// True = autofilters locked.
  mbPivotTables = true; /// True = pivot tables locked.
  mbSelectUnlocked = false; /// True = select unlocked cells locked.
  maEnhancedProtections: ScEnhancedProtection[] = [];
}

export class WorksheetFragment {
  private readonly mrCtx: WorkbookContext;
  private readonly mnTab: number;
  private readonly maPart: string;
  private maDefColModel: ColumnModel = { mnFirst: 0, mnLast: 0, mfWidth: 8.5, mnXfId: -1, mnLevel: 0, mbHidden: false, mbCollapsed: false };
  private mbHasDefWidth = false;
  private maDefRowModel: RowModel = { mnRow: 0, mfHeight: 0, mnXfId: -1, mnLevel: 0, mbCustomHeight: false, mbCustomFormat: false, mbHidden: false, mbCollapsed: false };
  private maColModels: ColumnModel[] = [];
  private maRowModels: RowModel[] = [];
  private maXfRuns = new Map<number, XfRun[]>();
  private maColXfs: { nCol1: number; nCol2: number; nXfId: number }[] = [];
  private maRowXfs: { nRow: number; nXfId: number }[] = [];
  private maMerged: ScRange[] = [];
  private maSharedFormulas = new Map<number, SharedFormula>();
  private maSharedRefs: SharedFormulaRef[] = [];
  private maArrayFormulas: { aRange: ScRange; aFormula: string }[] = [];
  private maTableOperations: { aRange: ScRange; aParam: ScTabOpParam }[] = [];
  private maBoolCells: ScAddress[] = [];
  private maHyperlinks: { aRange: ScRange; aTarget: string; aLocation: string }[] = [];
  private mnMaxUsedCol = -1;
  readonly maPageSett = new PageSettings();
  readonly maSheetViewSett = new SheetViewSettings();
  private mnRow = -1;
  private mnCol = -1;
  private readonly maSheetProt = new SheetProtectionModel();

  constructor(rCtx: WorkbookContext, nTab: number, aPart: string) {
    this.mrCtx = rCtx;
    this.mnTab = nTab;
    this.maPart = aPart;
  }

  private lose(s: string): void { this.mrCtx.lost.add(s); }
  private mxCondFormats: CondFormatBuffer | null = null;
  private readonly maAutoFilters = new AutoFilterBuffer();
  /** The rows of the sheet's AutoFilter ranges: rows hidden in them are filtered (tdf#99913). */
  private maFilterSpans: [number, number][] = [];
  private getCondFormats(): CondFormatBuffer {
    return this.mxCondFormats ??= new CondFormatBuffer({ doc: this.mrCtx.doc, nTab: this.mnTab, styles: this.mrCtx.styles, lost: this.mrCtx.lost,
      ranges: (s) => this.mrCtx.addressConverter.convertToCellRangeList(s, this.mnTab) });
  }

  /** importBrk with WorksheetGlobals::setPageBreak (PageBreakModel; IsStartOfNewPage: a manual break). */
  private importBrk(rAttribs: AttributeList, bRowBreak: boolean): void {
    const mnColRow = rAttribs.getInteger('id', 0);
    const mbManual = rAttribs.getBool('man', false);
    if (mbManual && mnColRow > 0) {
      const rDoc = this.mrCtx.doc;
      if (bRowBreak) { if (mnColRow <= rDoc.MaxRow()) rDoc.SetRowBreak(mnColRow, this.mnTab, false, true); }
      else if (mnColRow <= rDoc.MaxCol()) rDoc.SetColBreak(mnColRow, this.mnTab, false, true);
    }
  }

  /** initializeWorksheetImport: the default cell style for unused cells (created with the
      attributes of Excel's Normal style; Calc's default pattern uses "Default" already). */
  initializeImport(): void {
    this.mrCtx.styles.getDefaultStyleName();
  }

  importFragment(rRoot: XmlElement): void {
    const rRels = this.mrCtx.rels(this.maPart);
    for (const e of childElements(rRoot)) {
      const a = attrs(e);
      switch (ln(e)) {
        case 'sheetPr': this.importSheetPr(e); break;
        case 'dimension': break;
        case 'sheetViews':
          for (const v of kids(e, 'sheetView')) {
            this.maSheetViewSett.importSheetView(attrs(v));
            for (const c of kids(v)) {
              if (ln(c) === 'pane') this.maSheetViewSett.importPane(attrs(c));
              else if (ln(c) === 'selection') this.maSheetViewSett.importSelection(attrs(c));
            }
          }
          break;
        case 'sheetFormatPr': this.importSheetFormatPr(a); break;
        case 'cols': for (const c of kids(e, 'col')) this.importCol(attrs(c)); break;
        case 'sheetData': this.importSheetData(e); break;
        case 'sheetCalcPr': break;
        case 'sheetProtection': this.importSheetProtection(a); break;
        case 'protectedRanges': for (const c of kids(e, 'protectedRange')) this.importProtectedRange(attrs(c)); break;
        case 'scenarios': this.lose('Scenarios'); break;
        case 'autoFilter': this.maAutoFilters.createAutoFilter(e, (s) => this.mrCtx.addressConverter.convertToCellRange(s, this.mnTab), this.mrCtx.lost); break;
        case 'sortState': break;
        case 'dataConsolidate': this.lose('Data consolidation settings'); break;
        case 'customSheetViews': this.lose('Custom views'); break;
        case 'mergeCells':
          for (const c of kids(e, 'mergeCell')) {
            const r = this.mrCtx.addressConverter.convertToCellRange(attrs(c).getString('ref', '')!, this.mnTab);
            if (r) this.maMerged.push(r);
          }
          break;
        case 'phoneticPr': break;
        case 'conditionalFormatting': this.getCondFormats().importConditionalFormatting(e); break;
        case 'dataValidations': for (const v of kids(e, 'dataValidation')) this.importDataValidation(v, false); break;
        case 'hyperlinks':
          for (const h of kids(e, 'hyperlink')) {
            const ha = attrs(h);
            const r = this.mrCtx.addressConverter.convertToCellRange(ha.getString('ref', '')!, this.mnTab);
            if (!r) continue;
            const rel = rRels.get(h.attrs.get('r:id') ?? '');
            this.maHyperlinks.push({ aRange: r, aTarget: rel ? rel.target : '', aLocation: ha.getXString('location', '')! });
          }
          break;
        case 'printOptions': this.maPageSett.importPrintOptions(a); break;
        case 'pageMargins': this.maPageSett.importPageMargins(a); break;
        case 'pageSetup': this.maPageSett.importPageSetup(a); break;
        case 'headerFooter':
          this.maPageSett.importHeaderFooter(a);
          for (const c of kids(e)) this.maPageSett.importHeaderFooterCharacters(textOf(c), ln(c));
          break;
        case 'rowBreaks': case 'colBreaks': for (const b of kids(e, 'brk')) this.importBrk(attrs(b), ln(e) === 'rowBreaks'); break;
        case 'ignoredErrors': break;
        case 'cellWatches': this.lose('Cell watches'); break;
        case 'smartTags': break;
        case 'drawing': this.importDrawing(rRels.get(e.attrs.get('r:id') ?? '')?.target); break;
        case 'legacyDrawing': break; // the comments' VML drawing (form controls are reported below)
        case 'legacyDrawingHF': this.lose('Header and footer pictures'); break;
        case 'drawingHF': this.lose('Header and footer pictures'); break;
        case 'picture': this.lose('Sheet background pictures'); break;
        case 'oleObjects': this.lose('OLE objects'); break;
        case 'controls': this.lose('Form controls'); break;
        case 'webPublishItems': break;
        case 'tableParts': break; // read before the sheets (TableBuffer)
        case 'extLst': this.importExtLst(e); break;
        case 'AlternateContent': case 'mc:AlternateContent': {
          const c = kid(e, 'mc:Choice') ?? childElements(e)[0];
          const t = c && childElements(c)[0];
          if (t && ln(t) === 'controls') this.lose('Form controls');
          else if (t && ln(t) === 'oleObjects') this.lose('OLE objects');
          break;
        }
      }
    }
    // import pivot table fragments related to this worksheet (in the order of their relation
    // identifiers, as Relations is a map)
    for (const [, rel] of [...rRels].filter(([, r]) => /\/pivotTable$/.test(r.type)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const root = this.mrCtx.xml(rel.target);
      const rRoot = root && childElements(root)[0];
      if (!this.mrCtx.pivotTables) this.lose('Pivot tables');
      else if (rRoot) this.mrCtx.pivotTables.createPivotTable().importFragment(rRoot, this.mnTab);
    }
    // comments and pivot tables are related parts
    for (const [, rel] of rRels) {
      if (/\/comments$/.test(rel.type)) this.importComments(rel.target);
      else if (/\/pivotTable$/.test(rel.type)) { /* below */ }
      else if (/\/(ctrlProp|control)$/.test(rel.type)) this.lose('Form controls');
      else if (/\/threadedComment$/.test(rel.type)) { /* threaded comments have their plain comments too */ }
    }
  }

  private importSheetPr(e: XmlElement): void {
    for (const c of kids(e)) {
      switch (ln(c)) {
        case 'tabColor': {
          // worksheetsettings.cxx: importTabColor
          const col = new XlsColor();
          col.importColor(attrs(c));
          const s = this.mrCtx.styles.getColor(col, null);
          if (s) this.mrCtx.doc.SetTabBgColor(this.mnTab, s);
          break;
        }
        case 'pageSetUpPr':
          this.maPageSett.setFitToPagesMode(attrs(c).getBool('fitToPage', false));
          break;
        case 'outlinePr': break;
      }
    }
  }

  private importExtLst(e: XmlElement): void {
    for (const ext of kids(e)) {
      for (const c of childElements(ext)) {
        const n = c.name.replace(/^.*:/, '');
        if (n === 'conditionalFormattings') {
          // ExtConditionalFormattingContext: Excel 2010's rules (data bars, icon sets, formulas referring to other sheets)
          for (const f of childElements(c)) if (f.name.replace(/^.*:/, '') === 'conditionalFormatting') this.getCondFormats().importExtConditionalFormatting(f);
        }
        else if (n === 'dataValidations') { for (const v of childElements(c)) if (v.name.replace(/^.*:/, '') === 'dataValidation') this.importDataValidation(v, true); }
        else if (n === 'sparklineGroups') this.lose('Sparklines');
        else if (n === 'slicerList') this.lose('Slicers');
        else if (n === 'protectedRanges') for (const r of childElements(c)) if (r.name.replace(/^.*:/, '') === 'protectedRange') this.importProtectedRange(attrs(r));
      }
    }
  }

  /** DataValidationsContext (and ExtDataValidationsContext for the x14 element of the extLst):
      the model of a dataValidation with its sqref and formulas (SetValidation). */
  private importDataValidation(e: XmlElement, bExt: boolean): void {
    const rAttribs = attrs(e);
    // the local name (the x14, xm, mc and x12ac namespaces too)
    const lname = (x: XmlElement) => x.name.replace(/^.*:/, '');
    const lkid = (x: XmlElement, sName: string) => childElements(x).find((c) => lname(c) === sName);
    const text = (x: XmlElement | undefined) => (x ? x.children.filter((c): c is string => typeof c === 'string').join('') : '');
    let maSqref = rAttribs.getString('sqref', '')!;
    let maFormula1 = '', maFormula2 = '';
    let bFormula1Set = false, bFormula2Set = false;
    for (const k of childElements(e)) {
      switch (lname(k)) {
        case 'formula1': maFormula1 = bExt ? text(lkid(k, 'f')) : text(k); bFormula1Set = true; break;
        case 'formula2': maFormula2 = bExt ? text(lkid(k, 'f')) : text(k); bFormula2Set = true; break;
        case 'sqref': if (bExt) maSqref = text(k); break;
        case 'AlternateContent':
          // the Choice's x12ac:list, else the Fallback's formulas
          for (const alt of childElements(k)) {
            for (const f of childElements(alt)) {
              if (lname(alt) === 'Choice' && lname(f) === 'list') { maFormula1 = NormalizeOoxList(text(f)); bFormula1Set = true; }
              else if (lname(alt) === 'Fallback' && lname(f) === 'formula1' && !bFormula1Set) { maFormula1 = text(f); bFormula1Set = true; }
              else if (lname(alt) === 'Fallback' && lname(f) === 'formula2' && !bFormula2Set) { maFormula2 = text(f); bFormula2Set = true; }
            }
          }
          break;
      }
    }
    const maRanges = this.mrCtx.addressConverter.convertToCellRangeList(maSqref, this.mnTab);
    if (!maRanges.length) return;
    this.maValidations.push({
      maRanges, msRef: maSqref, maFormula1, maFormula2,
      maInputTitle: rAttribs.getXString('promptTitle', '')!,
      maInputMessage: rAttribs.getXString('prompt', '')!,
      maErrorTitle: rAttribs.getXString('errorTitle', '')!,
      maErrorMessage: rAttribs.getXString('error', '')!,
      mnType: rAttribs.getToken('type', 'none'),
      mnOperator: rAttribs.getToken('operator', 'between'),
      mnErrorStyle: rAttribs.getToken('errorStyle', 'stop'),
      mbShowInputMsg: rAttribs.getBool('showInputMessage', false),
      mbShowErrorMsg: rAttribs.getBool('showErrorMessage', false),
      /*  The attribute showDropDown@dataValidation is in fact a "suppress
      dropdown" flag, as it was in the BIFF format! ECMA specification
      and attribute name are plain wrong! */
      mbNoDropDown: rAttribs.getBool('showDropDown', false),
      mbAllowBlank: rAttribs.getBool('allowBlank', false),
    });
  }

  private readonly maValidations: ValidationModel[] = [];

  /** WorksheetGlobals::finalizeValidationRanges with ScTableValidationObj::CreateValidationData:
      each validation in the document's list, its key on its ranges. */
  private finalizeValidationRanges(): void {
    const rDoc = this.mrCtx.doc;
    for (const validation of this.maValidations) {
      // the source position: the first cell of the first range of the sqref
      const aFirst = validation.maRanges[0]!.aStart;
      const aSrcPos = new ScAddress(aFirst.Col(), aFirst.Row(), this.mnTab);
      // convert validation type to API enum
      let eType: ScValidationMode = ScValidationMode.SC_VALID_ANY;
      switch (validation.mnType) {
        case 'custom': eType = ScValidationMode.SC_VALID_CUSTOM; break;
        case 'date': eType = ScValidationMode.SC_VALID_DATE; break;
        case 'decimal': eType = ScValidationMode.SC_VALID_DECIMAL; break;
        case 'list': eType = ScValidationMode.SC_VALID_LIST; break;
        case 'none': eType = ScValidationMode.SC_VALID_ANY; break;
        case 'textLength': eType = ScValidationMode.SC_VALID_TEXTLEN; break;
        case 'time': eType = ScValidationMode.SC_VALID_TIME; break;
        case 'whole': eType = ScValidationMode.SC_VALID_WHOLE; break;
      }
      // convert error alert style to API enum
      let eAlertStyle: ScValidErrorStyle = ScValidErrorStyle.SC_VALERR_STOP;
      switch (validation.mnErrorStyle) {
        case 'information': eAlertStyle = ScValidErrorStyle.SC_VALERR_INFO; break;
        case 'stop': eAlertStyle = ScValidErrorStyle.SC_VALERR_STOP; break;
        case 'warning': eAlertStyle = ScValidErrorStyle.SC_VALERR_WARNING; break;
      }
      // condition operator
      const eOperator = eType === ScValidationMode.SC_VALID_CUSTOM ? ScConditionMode.Direct : convertToInternalOperator(validation.mnOperator);
      // condition formulas; process string list of a list validation (convert to list of string tokens)
      let sFormula1 = validation.maFormula1;
      if (eType === ScValidationMode.SC_VALID_LIST) sFormula1 = convertStringToStringList(sFormula1, ',', true);
      const pData = new ScValidationData(eType, eOperator, sFormula1, validation.maFormula2, rDoc, aSrcPos, FormulaGrammar.GRAM_OOXML, FormulaGrammar.GRAM_OOXML);
      pData.SetIgnoreBlank(validation.mbAllowBlank);
      // convert dropdown style to API visibility constants
      pData.SetListType(validation.mbNoDropDown ? TableValidationVisibility.INVISIBLE : TableValidationVisibility.UNSORTED);
      // set strings for error / input even if disabled (and disable afterwards)
      pData.SetInput(validation.maInputTitle, validation.maInputMessage);
      if (!validation.mbShowInputMsg) pData.ResetInput();
      pData.SetError(validation.maErrorTitle, validation.maErrorMessage, eAlertStyle);
      if (!validation.mbShowErrorMsg) pData.ResetError();
      // write back validation settings to cell range(s)
      const nKey = rDoc.AddValidationEntry(pData);
      for (const r of validation.maRanges) rDoc.ApplyPatternAreaTab(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), this.mnTab, { ATTR_VALIDDATA: nKey });
    }
  }

  /** The drawing part, read when the columns and rows have their sizes (finalizeDrawingImport). */
  private maDrawingPath: string | undefined;
  private importDrawing(aTarget: string | undefined): void {
    this.maDrawingPath = aTarget;
  }

  /** WorksheetHelper::finalizeDrawingImport: the drawing part's shapes (DrawingFragment). */
  private finalizeDrawingImport(): void {
    const aTarget = this.maDrawingPath;
    if (!aTarget) return;
    const root = this.mrCtx.xml(aTarget);
    const wsDr = root ? childElements(root)[0] : undefined;
    if (!wsDr) return;
    ImportDrawingFragment({
      doc: this.mrCtx.doc, nTab: this.mnTab, theme: this.mrCtx.theme, bytes: (p) => this.mrCtx.bytes(p), rels: this.mrCtx.rels(aTarget), lost: this.mrCtx.lost,
    }, wsDr);
  }

  private importSheetFormatPr(rAttribs: AttributeList): void {
    // default column settings
    this.setBaseColumnWidth(rAttribs.getInteger('baseColWidth', 8));
    this.setDefaultColumnWidth(rAttribs.getDouble('defaultColWidth', 0.0));
    // default row settings
    let fDefaultRowHeight = rAttribs.getDouble('defaultRowHeight', 0.0);
    if (this.mrCtx.bMSODocument) fDefaultRowHeight -= fDefaultRowHeight % 0.75; //round down to 0.75pt
    this.maDefRowModel.mfHeight = fDefaultRowHeight;
    this.maDefRowModel.mbCustomHeight = rAttribs.getBool('customHeight', false);
    this.maDefRowModel.mbHidden = rAttribs.getBool('zeroHeight', false);
  }

  private setBaseColumnWidth(nWidth: number): void {
    // do not modify width, if setDefaultColumnWidth() has been used
    if (!this.mbHasDefWidth && (nWidth > 0)) {
      // #i3006# add 5 pixels padding to the width
      this.maDefColModel.mfWidth = nWidth + this.mrCtx.unitConverter.scaleValue(5, Unit.ScreenX, Unit.Digit);
    }
  }

  private setDefaultColumnWidth(fWidth: number): void {
    // overrides a width set with setBaseColumnWidth()
    if (fWidth > 0.0) {
      this.maDefColModel.mfWidth = fWidth;
      this.mbHasDefWidth = true;
    }
  }

  private importCol(rAttribs: AttributeList): void {
    const aModel: ColumnModel = {
      mnFirst: rAttribs.getInteger('min', -1), mnLast: rAttribs.getInteger('max', -1), mfWidth: rAttribs.getDouble('width', 0.0),
      mnXfId: rAttribs.getInteger('style', -1), mnLevel: rAttribs.getInteger('outlineLevel', 0), mbHidden: rAttribs.getBool('hidden', false),
      mbCollapsed: rAttribs.getBool('collapsed', false),
    };
    // setColumnModel: convert 1-based OOXML column indexes to 0-based API column indexes
    const nFirstCol = aModel.mnFirst - 1;
    let nLastCol = aModel.mnLast - 1;
    const nMaxCol = this.mrCtx.doc.MaxCol();
    if (!(nFirstCol >= 0 && nFirstCol <= nMaxCol && nFirstCol <= nLastCol)) return;
    // Validate last column index.
    // If last column is equal to last possible column, Excel adds one
    // more. We do that also in XclExpColinfo::SaveXml() and for 1024 end
    // up with 1025 instead, which would lead to excess columns in
    // checkCol(). Cater for this oddity.
    if (nLastCol === nMaxCol + 1) --nLastCol;
    nLastCol = Math.min(nLastCol, nMaxCol);
    this.maColModels.push({ ...aModel, mnFirst: nFirstCol, mnLast: nLastCol });
    // set column formatting
    if (aModel.mnXfId >= 0) this.maColXfs.push({ nCol1: nFirstCol, nCol2: nLastCol, nXfId: aModel.mnXfId });
  }

  // --- sheetData ---------------------------------------------------------------------------

  private importSheetData(rSheetData: XmlElement): void {
    const rDoc = this.mrCtx.doc;
    for (const row of kids(rSheetData, 'row')) {
      const a = attrs(row);
      const nRow = a.getInteger('r', -1); // 1-based row index
      if (nRow !== -1) this.mnRow = nRow - 1; // to 0-based row index.
      else ++this.mnRow; // increment 0-based row index
      if (this.mnRow > rDoc.MaxRow()) continue;
      this.mnCol = -1;
      const aModel: RowModel = {
        mnRow: this.mnRow, mfHeight: a.getDouble('ht', -1.0), mnXfId: a.getInteger('s', 0), mnLevel: a.getInteger('outlineLevel', 0),
        mbCustomHeight: a.getBool('customHeight', false), mbCustomFormat: a.getBool('customFormat', false), mbHidden: a.getBool('hidden', false),
        mbCollapsed: a.getBool('collapsed', false),
      };
      if (aModel.mfHeight > 0 && this.mrCtx.bMSODocument) aModel.mfHeight -= aModel.mfHeight % 0.75; //round down to 0.75pt
      this.maRowModels.push(aModel);
      // set row formatting
      if (aModel.mbCustomFormat) this.maRowXfs.push({ nRow: this.mnRow, nXfId: aModel.mnXfId });
      for (const c of kids(row, 'c')) this.importCell(c);
    }
  }

  private importCell(rCell: XmlElement): void {
    const a = attrs(rCell);
    const r = a.getString('r');
    const p = r ? parseOoxAddress2d(r) : null;
    // an invalid address continues after the previous cell of the row
    if (p) this.mnCol = p.nCol;
    else ++this.mnCol;
    const rDoc = this.mrCtx.doc;
    if (this.mnCol > rDoc.MaxCol() || this.mnRow > rDoc.MaxRow() || this.mnCol < 0) return;
    const aPos = new ScAddress(this.mnCol, this.mnRow, this.mnTab);
    const nXfId = a.getInteger('s', -1);
    const aType = a.getToken('t', 'n');
    this.mnMaxUsedCol = Math.max(this.mnMaxUsedCol, this.mnCol);

    const vEl = kid(rCell, 'v');
    const aValue = vEl ? textOf(vEl) : null;
    const fEl = kid(rCell, 'f');
    const rImp = this.mrCtx.docImport;
    let bHasFormula = false;

    if (fEl) {
      const fa = attrs(fEl);
      const nType = fa.getToken('t', 'normal');
      const aFormula = textOf(fEl);
      bHasFormula = true;
      switch (nType) {
        case 'normal': {
          // setCellFormula, with the preloaded value
          rImp.setFormulaCell(aPos, aFormula, FormulaGrammar.GRAM_OOXML, cachedResult(aValue, aType));
          // a boolean result gets the boolean format if the cell has none (applyCellFormulaValues)
          if (aType === 'b' && aValue !== null) this.maBoolCells.push(aPos);
          break;
        }
        case 'shared': {
          const nSharedId = fa.getInteger('si', -1);
          if (nSharedId >= 0) {
            const aRef = fa.getString('ref');
            if (aRef && aFormula) this.maSharedFormulas.set(nSharedId, { aBase: aPos.clone(), aFormula });
            this.maSharedRefs.push({ aPos, nSharedId, aValue: aValue ?? '', aType: aValue === null ? '' : aType });
            if (aType === 'b' && aValue !== null) this.maBoolCells.push(aPos);
          } else bHasFormula = false;
          break;
        }
        case 'array': {
          const aRange = this.mrCtx.addressConverter.convertToCellRange(fa.getString('ref', '')!, this.mnTab);
          if (aRange && aRange.aStart.equals(aPos)) this.maArrayFormulas.push({ aRange, aFormula });
          // set cell formatting, but do not set result as cell value
          break;
        }
        case 'dataTable':
          // set cell formatting, but do not set result as cell value
          if (!this.createTableOperation(fa)) {
            // (upstream drops the result of a table whose input cell was deleted)
            this.lose('Data tables without their input cells (their results are kept as values)');
            bHasFormula = false;
          }
          break;
        default:
          bHasFormula = false;
      }
    }

    if (!bHasFormula) {
      // no formula created: try to set the cell value
      if (aValue !== null && aValue !== '') {
        switch (aType) {
          case 'n': { const f = Number(aValue); if (Number.isFinite(f)) rImp.setNumericCell(aPos, f); break; }
          case 'b': {
            // Some generators may write true or false instead of 1 or 0.
            const fValue = Number(aValue);
            let bValue = Number.isFinite(fValue) && fValue !== 0;
            if (!bValue && aValue.toLowerCase() === 'true') bValue = true;
            // setBooleanCell: a formula (calculated after loading), with the 'Standard' number format
            rImp.setFormulaCell(aPos, bValue ? 'TRUE()' : 'FALSE()', FormulaGrammar.GRAM_OOXML);
            // the port's formula cells show a boolean result by the cell's format only
            this.maBoolCells.push(aPos);
            break;
          }
          case 'e': rImp.setFormulaCell(aPos, aValue, FormulaGrammar.GRAM_OOXML); break;
          case 'str': this.setStringCell(aPos, aValue); break;
          case 's': {
            const xString = this.mrCtx.strings.getString(parseInt(aValue, 10));
            if (xString) this.setRichStringCell(aPos, xString, nXfId);
            break;
          }
          case 'd': this.setDateCell(aPos, aValue); break;
        }
      } else if (aType === 'inlineStr') {
        const isEl = kid(rCell, 'is');
        if (isEl) {
          const xInlineStr = new RichString();
          xInlineStr.importString(isEl, this.mrCtx.styles);
          xInlineStr.finalizeImport();
          if (xInlineStr.mbHasPhonetic) this.lose('Phonetic guides (furigana)');
          this.setRichStringCell(aPos, xInlineStr, nXfId);
        }
      }
    }
    // setCellFormat
    if (nXfId >= 0) this.setCellFormat(this.mnCol, this.mnRow, nXfId);
  }

  private setStringCell(aPos: ScAddress, rText: string): void {
    if (!rText) return;
    if (rText.includes('\n')) this.mrCtx.docImport.setEditCell(aPos, EditTextObject.FromText(rText));
    else this.mrCtx.docImport.setStringCell(aPos, rText);
  }

  private setRichStringCell(aPos: ScAddress, rxString: RichString, nXfId: number): void {
    const pFirstPortionFont = this.mrCtx.styles.getFontFromCellXf(nXfId);
    const aText = rxString.extractPlainString(pFirstPortionFont);
    if (aText !== null) this.setStringCell(aPos, aText);
    else this.mrCtx.docImport.setEditCell(aPos, rxString.convert(pFirstPortionFont));
  }

  private setDateCell(aPos: ScAddress, rDateString: string): void {
    const m = /^(-?\d{4,})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?/.exec(rDateString.trim());
    const m2 = !m && /^T?(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?/.exec(rDateString.trim());
    if (!m && !m2) {
      // At least don't lose data.
      this.setStringCell(aPos, rDateString);
      return;
    }
    const n = (s: string | undefined) => Number(s ?? 0);
    const fSerial = m
      ? this.mrCtx.unitConverter.calcSerialFromDateTime({ Year: n(m[1]), Month: n(m[2]), Day: n(m[3]), Hours: n(m[4]), Minutes: n(m[5]), Seconds: n(m[6]), NanoSeconds: 0 })
      : n(m2 ? m2[1] : '0') / 24 + n(m2 ? m2[2] : '0') / 1440 + n(m2 ? m2[3] : '0') / 86400;
    this.mrCtx.docImport.setNumericCell(aPos, fSerial);
  }

  private setCellFormat(nCol: number, nRow: number, nXfId: number): void {
    let v = this.maXfRuns.get(nCol);
    if (!v) this.maXfRuns.set(nCol, v = []);
    const last = v[v.length - 1];
    if (last && last.nXfId === nXfId && last.nRow2 + 1 === nRow) last.nRow2 = nRow;
    else v.push({ nRow1: nRow, nRow2: nRow, nXfId });
  }

  // --- comments ----------------------------------------------------------------------------

  /** CommentsFragment and CommentsBuffer: the notes of the sheet, with the shown state of the
      VML shapes (x:Visible). */
  private importComments(aTarget: string): void {
    const root = this.mrCtx.xml(aTarget);
    const comments = root && childElements(root).find((e) => ln(e) === 'comments');
    if (!comments) return;
    const aAuthors = kids(kid(comments, 'authors'), 'author').map((e) => textOf(e));
    const aVisible = new Set<string>();
    for (const [, rel] of this.mrCtx.rels(this.maPart)) {
      if (!/\/vmlDrawing$/.test(rel.type)) continue;
      const vml = this.mrCtx.text(rel.target) ?? '';
      for (const shape of vml.match(/<x:ClientData\b[\s\S]*?<\/x:ClientData>/g) ?? []) {
        if (!/<x:Visible\s*\/?>/.test(shape)) continue;
        const r = /<x:Row>\s*(\d+)\s*<\/x:Row>/.exec(shape), c = /<x:Column>\s*(\d+)\s*<\/x:Column>/.exec(shape);
        if (r && c) aVisible.add(`${c[1]}:${r[1]}`);
      }
    }
    for (const c of kids(kid(comments, 'commentList'), 'comment')) {
      const a = attrs(c);
      const p = parseOoxAddress2d(a.getString('ref', '')!);
      if (!p) continue;
      const t = kid(c, 'text');
      const s = new RichString();
      if (t) { s.importString(t, this.mrCtx.styles); s.finalizeImport(); }
      if (s.maTextPortions.some((x) => x.hasFont())) this.lose('Formatting of note text');
      const aNoteData = new ScNoteData(aVisible.has(`${p.nCol}:${p.nRow}`));
      aNoteData.maText = s.getStringContent();
      aNoteData.maAuthor = aAuthors[a.getInteger('authorId', -1)] ?? '';
      const aPos = new ScAddress(p.nCol, p.nRow, this.mnTab);
      this.mrCtx.doc.SetNote(aPos, new ScPostIt(this.mrCtx.doc, aPos, aNoteData, false));
    }
  }

  // --- finalize ----------------------------------------------------------------------------

  /** finalizeWorksheetImport: formulas, formats, merges, hyperlinks, columns and rows, page and
      view settings. */
  finalizeImport(bActiveSheet: boolean): void {
    const rDoc = this.mrCtx.doc;
    const nTab = this.mnTab;
    this.finalizeFormulas();

    // formats: columns, then rows, then cells
    const nMaxCol = rDoc.MaxCol(), nMaxRow = rDoc.MaxRow();
    for (const m of this.maColModels) if (m.mfWidth > 0 || m.mbHidden) this.mnMaxUsedCol = Math.max(this.mnMaxUsedCol, Math.min(m.mnLast, nMaxCol));
    for (const r of this.maMerged) this.mnMaxUsedCol = Math.max(this.mnMaxUsedCol, r.aEnd.Col());
    for (const { nCol1, nCol2, nXfId } of this.maColXfs) {
      const p = this.getPattern(nXfId);
      if (p) rDoc.SetPatternAreaTab(nCol1, 0, nCol2, nMaxRow, nTab, p);
    }
    for (const { nRow, nXfId } of this.maRowXfs) {
      const p = this.getPattern(nXfId);
      if (!p) continue;
      const nLastCol = Math.max(0, this.mnMaxUsedCol);
      rDoc.SetPatternAreaTab(0, nRow, nLastCol, nRow, nTab, p);
      if (nLastCol < nMaxCol && !p.equals(rDoc.GetDefPattern()) && nXfId !== 0) this.lose('Row formatting beyond the last used column');
    }
    for (const [nCol, v] of this.maXfRuns) {
      for (const run of v) {
        const p = this.getPattern(run.nXfId);
        if (p) rDoc.SetPatternAreaTab(nCol, run.nRow1, nCol, run.nRow2, nTab, p);
      }
    }
    // boolean formula results in cells without a number format show as booleans
    for (const aPos of this.maBoolCells) if (rDoc.GetNumberFormat(aPos) === 'General') rDoc.SetNumberFormat(aPos, 'BOOLEAN');
    // merged ranges
    for (const r of this.maMerged) if (r.aStart.Col() !== r.aEnd.Col() || r.aStart.Row() !== r.aEnd.Row()) rDoc.DoMerge(r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), nTab);
    this.mxCondFormats?.finalizeImport();
    this.finalizeHyperlinkRanges();
    this.finalizeValidationRanges();
    this.maAutoFilters.finalizeImport(rDoc, nTab, this.mrCtx.styles, this.mrCtx.lost, (aDestRange) => {
      // WorkbookGlobals::createUnnamedDatabaseRangeObject
      const pNewDBData = new ScDBData(STR_DB_LOCAL_NONAME, aDestRange.aStart.Tab(), aDestRange.aStart.Col(), aDestRange.aStart.Row(), aDestRange.aEnd.Col(), aDestRange.aEnd.Row());
      rDoc.SetAnonymousDBData(aDestRange.aStart.Tab(), pNewDBData);
      return pNewDBData;
    });

    // page settings, view settings
    this.maPageSett.finalizeImport(rDoc, nTab, this.mrCtx.styles);
    const { aTable, xModel, bSelected } = this.maSheetViewSett.finalizeImport(bActiveSheet, nMaxCol, nMaxRow);
    // active tab/sheet cannot be hidden: always force it to be displayed
    if (bSelected && bActiveSheet) rDoc.SetVisible(nTab, true);
    if (this.maSheetViewSett.isSheetRightToLeft()) rDoc.SetLayoutRTL(nTab, true);
    this.mrCtx.viewSettings.setSheetViewSettings(nTab, aTable, xModel);

    this.convertColumns();
    // TableBuffer::applyAutoFilters for the tables of this sheet
    this.mrCtx.tables?.applyAutoFilters(rDoc, nTab, this.mrCtx.styles, this.mrCtx.lost);
    // tdf#99913 rows hidden by filter need extra flag
    const pDBData = rDoc.GetAnonymousDBData(nTab);
    if (pDBData && pDBData.HasAutoFilter()) { const r = pDBData.GetArea(); this.maFilterSpans.push([r.aStart.Row(), r.aEnd.Row()]); }
    for (const rxDB of rDoc.GetDBCollection().getNamedDBs()) {
      if (rxDB.GetTab() === nTab && rxDB.HasAutoFilter()) { const r = rxDB.GetArea(); this.maFilterSpans.push([r.aStart.Row(), r.aEnd.Row()]); }
    }
    this.convertRows();
    this.finalizeSheetProtection();
    this.finalizeDrawingImport();
  }

  // worksheetsettings.cxx

  private importSheetProtection(rAttribs: AttributeList): void {
    const m = this.maSheetProt;
    m.maAlgorithmName = rAttribs.getString('algorithmName', '')!;
    m.maHashValue = rAttribs.getString('hashValue', '')!;
    m.maSaltValue = rAttribs.getString('saltValue', '')!;
    m.mnSpinCount = Math.max(0, rAttribs.getInteger('spinCount', 0));
    // CodecHelper::getPasswordHash
    const nPasswordHash = rAttribs.getIntegerHex('password', 0);
    m.mnPasswordHash = nPasswordHash >= 0 && nPasswordHash <= 0xffff ? nPasswordHash : 0;
    m.mbSheet = rAttribs.getBool('sheet', false);
    m.mbObjects = rAttribs.getBool('objects', false);
    m.mbScenarios = rAttribs.getBool('scenarios', false);
    m.mbFormatCells = rAttribs.getBool('formatCells', true);
    m.mbFormatColumns = rAttribs.getBool('formatColumns', true);
    m.mbFormatRows = rAttribs.getBool('formatRows', true);
    m.mbInsertColumns = rAttribs.getBool('insertColumns', true);
    m.mbInsertRows = rAttribs.getBool('insertRows', true);
    m.mbInsertHyperlinks = rAttribs.getBool('insertHyperlinks', true);
    m.mbDeleteColumns = rAttribs.getBool('deleteColumns', true);
    m.mbDeleteRows = rAttribs.getBool('deleteRows', true);
    m.mbSelectLocked = rAttribs.getBool('selectLockedCells', false);
    m.mbSort = rAttribs.getBool('sort', true);
    m.mbAutoFilter = rAttribs.getBool('autoFilter', true);
    m.mbPivotTables = rAttribs.getBool('pivotTables', true);
    m.mbSelectUnlocked = rAttribs.getBool('selectUnlockedCells', false);
  }

  private importProtectedRange(rAttribs: AttributeList): void {
    const aProt = new ScEnhancedProtection();
    aProt.maTitle = rAttribs.getString('name', '')!;
    /* XXX ECMA-376/OOXML XMLSchema and ISO/IEC 29500 say 'securityDescriptor'
     * would be an element, but Excel2013 stores it as attribute. */
    aProt.maSecurityDescriptorXML = rAttribs.getString('securityDescriptor', '')!;
    /* XXX ECMA-376/OOXML or ISO/IEC 29500 do not even mention a 'password'
     * attribute here (or anywhere else), but this is what Excel2013 writes,
     * similar to BIFF, if the original file was a BIFF file. OOXML XMLschema
     * and ISO/IEC 29500 instead define 'algorithmName', 'hashValue',
     * 'saltValue' and 'spinCount' that are written if the protection was newly
     * created. */
    aProt.mnPasswordVerifier = rAttribs.getIntegerHex('password', 0);
    aProt.maPasswordHash.maAlgorithmName = rAttribs.getString('algorithmName', '')!;
    aProt.maPasswordHash.maHashValue = rAttribs.getString('hashValue', '')!;
    aProt.maPasswordHash.maSaltValue = rAttribs.getString('saltValue', '')!;
    aProt.maPasswordHash.mnSpinCount = Math.max(0, rAttribs.getInteger('spinCount', 0));
    const aRefs = rAttribs.getString('sqref', '')!;
    if (aRefs) {
      const xRangeList = new ScRangeList();
      for (const r of this.mrCtx.addressConverter.convertToCellRangeList(aRefs, this.mnTab)) xRangeList.push_back(r);
      if (!xRangeList.empty()) aProt.maRangeList = xRangeList;
    }
    this.maSheetProt.maEnhancedProtections.push(aProt);
  }

  /** WorksheetSettings::finalizeImport: the sheet protection. */
  private finalizeSheetProtection(): void {
    const m = this.maSheetProt;
    if (!m.mbSheet) return;
    const aProtect = new ScTableProtection();
    aProtect.setProtected(true);
    aProtect.setOoxPasswordHash(m.maAlgorithmName, m.maHashValue, m.maSaltValue, m.mnSpinCount);
    // Set the simple hash after the proper hash because setting the proper
    // hash resets the simple hash, yet if the simple hash is present we
    // may as well use it and more important want to keep it for saving the
    // document again.
    if (m.mnPasswordHash) aProtect.setPasswordHash(Uint8Array.of(m.mnPasswordHash >> 8, m.mnPasswordHash & 0xff), ScPasswordHash.PASSHASH_XL);
    const O = ScTableProtectionOption;
    aProtect.setOption(O.OBJECTS, !m.mbObjects);
    aProtect.setOption(O.SCENARIOS, !m.mbScenarios);
    aProtect.setOption(O.FORMAT_CELLS, !m.mbFormatCells);
    aProtect.setOption(O.FORMAT_COLUMNS, !m.mbFormatColumns);
    aProtect.setOption(O.FORMAT_ROWS, !m.mbFormatRows);
    aProtect.setOption(O.INSERT_COLUMNS, !m.mbInsertColumns);
    aProtect.setOption(O.INSERT_ROWS, !m.mbInsertRows);
    aProtect.setOption(O.INSERT_HYPERLINKS, !m.mbInsertHyperlinks);
    aProtect.setOption(O.DELETE_COLUMNS, !m.mbDeleteColumns);
    aProtect.setOption(O.DELETE_ROWS, !m.mbDeleteRows);
    aProtect.setOption(O.SELECT_LOCKED_CELLS, !m.mbSelectLocked);
    aProtect.setOption(O.SORT, !m.mbSort);
    aProtect.setOption(O.AUTOFILTER, !m.mbAutoFilter);
    aProtect.setOption(O.PIVOT_TABLES, !m.mbPivotTables);
    aProtect.setOption(O.SELECT_UNLOCKED_CELLS, !m.mbSelectUnlocked);

    aProtect.setEnhancedProtection(m.maEnhancedProtections.slice());

    this.mrCtx.doc.SetTabProtection(this.mnTab, aProtect);
  }

  private getPattern(nXfId: number): ScPatternAttr | null {
    const pXf = this.mrCtx.styles.getCellXf(nXfId);
    if (!pXf) return null;
    return this.mrCtx.styles.getCellPattern(nXfId, () => {
      const p = new ScPatternAttr(pXf.getStyleSheet(), pXf.createPattern());
      return this.mrCtx.doc.getCellAttributeHelper().registerAndCheck(p);
    });
  }

  /** FormulaBuffer::finalizeImport for this sheet: shared and array formulas. */
  private finalizeFormulas(): void {
    const rDoc = this.mrCtx.doc;
    const aMasters = new Map<number, ScFormulaCell>();
    for (const ref of this.maSharedRefs) {
      const sf = this.maSharedFormulas.get(ref.nSharedId);
      if (!sf) continue;
      let pMaster = aMasters.get(ref.nSharedId);
      if (!pMaster) aMasters.set(ref.nSharedId, pMaster = new ScFormulaCell(rDoc, sf.aBase, sf.aFormula, FormulaGrammar.GRAM_OOXML));
      const pCell = ref.aPos.equals(sf.aBase) ? new ScFormulaCell(rDoc, sf.aBase, sf.aFormula, FormulaGrammar.GRAM_OOXML) : pMaster.Clone(ref.aPos);
      const res = cachedResult(ref.aType ? ref.aValue : null, ref.aType);
      if (typeof res === 'number') { pCell.SetHybridDouble(res); pCell.ResetDirty(); } else if (typeof res === 'string') { pCell.SetHybridString(res); pCell.ResetDirty(); } else pCell.SetDirtyVar();
      rDoc.FetchTable(this.mnTab)?.CreateColumnIfNotExists(ref.aPos.Col()).SetCellRaw(ref.aPos.Row(), pCell);
    }
    for (const { aRange, aFormula } of this.maArrayFormulas) this.mrCtx.docImport.setMatrixCells(aRange, aFormula, FormulaGrammar.GRAM_OOXML);
    for (const { aRange, aParam } of this.maTableOperations) this.mrCtx.docImport.setTableOpCells(aRange, aParam);
  }

  /** A data table (importFormula, SheetDataBuffer::finalizeTableOperation) as Multiple Operations. A
      table with one variable takes all its formulas; upstream takes the first and the next one. */
  private createTableOperation(rAttribs: AttributeList): boolean {
    const aRange = this.mrCtx.addressConverter.convertToCellRange(rAttribs.getString('ref', '')!, this.mnTab);
    const cell = (sRef: string, sDeleted: string) => {
      const p = rAttribs.getBool(sDeleted, false) ? null : parseOoxAddress2d(rAttribs.getString(sRef, '')!);
      return p && this.mrCtx.doc.ValidColRow(p.nCol, p.nRow) ? p : null;
    };
    const aRef1 = cell('r1', 'del1');
    if (!aRange || !aRef1 || aRange.aStart.Col() <= 0 || aRange.aStart.Row() <= 0) return false;
    const nCol = aRange.aStart.Col(), nRow = aRange.aStart.Row(), nTab = this.mnTab;
    const aParam = new ScTabOpParam();
    if (rAttribs.getBool('dt2D', false)) {
      // Two-variable data table.
      const aRef2 = cell('r2', 'del2');
      if (!aRef2) return false;
      aParam.meMode = ScTabOpMode.Both;
      aParam.aRefFormulaCell.Set(nCol - 1, nRow - 1, nTab, false, false, false);
      aParam.aRefFormulaEnd = aParam.aRefFormulaCell;
      // Ref1 is row input cell and Ref2 is column input cell.
      aParam.aRefRowCell.Set(aRef1.nCol, aRef1.nRow, nTab, false, false, false);
      aParam.aRefColCell.Set(aRef2.nCol, aRef2.nRow, nTab, false, false, false);
      aRange.aStart.Set(nCol - 1, nRow - 1, nTab);
    } else if (rAttribs.getBool('dtr', false)) {
      // One-variable row input cell (horizontal).
      aParam.meMode = ScTabOpMode.Row;
      aParam.aRefRowCell.Set(aRef1.nCol, aRef1.nRow, nTab, false, false, false);
      aParam.aRefFormulaCell.Set(nCol - 1, nRow, nTab, false, true, false);
      aParam.aRefFormulaEnd.Set(nCol - 1, aRange.aEnd.Row(), nTab, false, true, false);
      aRange.aStart.Set(nCol, nRow - 1, nTab);
    } else {
      // One-variable column input cell (vertical).
      aParam.meMode = ScTabOpMode.Column;
      aParam.aRefColCell.Set(aRef1.nCol, aRef1.nRow, nTab, false, false, false);
      aParam.aRefFormulaCell.Set(nCol, nRow - 1, nTab, true, false, false);
      aParam.aRefFormulaEnd.Set(aRange.aEnd.Col(), nRow - 1, nTab, true, false, false);
      aRange.aStart.Set(nCol - 1, nRow, nTab);
    }
    this.maTableOperations.push({ aRange, aParam });
    return true;
  }

  private finalizeHyperlinkRanges(): void {
    const rDoc = this.mrCtx.doc;
    for (const link of this.maHyperlinks) {
      let aUrl = link.aTarget + (link.aLocation ? `#${link.aLocation}` : '');
      if (!aUrl) continue;
      if (aUrl.startsWith('#')) {
        const nSepPos = aUrl.lastIndexOf('!');
        // prefer '#SheetName.A1' (an A1 reference after the separator)
        if (nSepPos > 0 && nSepPos < aUrl.length - 1 && /^\$?[A-Za-z]{1,3}\$?\d+(:\$?[A-Za-z]{1,3}\$?\d+)?$/.test(aUrl.slice(nSepPos + 1))) aUrl = `${aUrl.slice(0, nSepPos)}.${aUrl.slice(nSepPos + 1)}`;
      }
      const r = link.aRange;
      for (let nRow = r.aStart.Row(); nRow <= r.aEnd.Row(); nRow++) {
        for (let nCol = r.aStart.Col(); nCol <= r.aEnd.Col(); nCol++) {
          const aAddress = new ScAddress(nCol, nRow, this.mnTab);
          const t = rDoc.GetCellType(aAddress);
          if (t === CELLTYPE_STRING || t === CELLTYPE_EDIT) {
            const aStr = rDoc.GetString(aAddress).replace(/\n/g, ' ');
            this.mrCtx.docImport.setEditCell(aAddress, new EditTextObject([{ aText: aStr, maCharAttribs: [{ nStart: 0, nEnd: aStr.length, aAttribs: { URL: aUrl } }] }]));
          } else rDoc.ApplyAttr(nCol, nRow, this.mnTab, { ATTR_HYPERLINK: aUrl });
        }
      }
    }
  }

  private convertColumns(): void {
    const nMaxCol = this.mrCtx.doc.MaxCol();
    const sorted = [...this.maColModels].sort((a, b) => a.mnFirst - b.mnFirst);
    let nNextCol = 0;
    // stores first grouped column index for each level
    const aColLevels: number[] = [];
    for (const colModel of sorted) {
      // column indexes are stored 0-based in maColModels
      const nFirst = Math.max(colModel.mnFirst, nNextCol), nLast = Math.min(colModel.mnLast, nMaxCol);
      if (nFirst > nLast) continue;
      // process gap between two column models, use default column model
      if (nNextCol < nFirst) this.convertColumnRange(aColLevels, nNextCol, nFirst - 1, this.maDefColModel);
      // process the column model
      this.convertColumnRange(aColLevels, nFirst, nLast, colModel);
      // cache next column to be processed
      nNextCol = nLast + 1;
    }
    // remaining default columns to end of sheet
    if (nNextCol <= nMaxCol) this.convertColumnRange(aColLevels, nNextCol, nMaxCol, this.maDefColModel);
    // close remaining column outlines spanning to end of sheet
    this.convertOutlines(aColLevels, nMaxCol + 1, 0, false, false);
  }

  private convertColumnRange(orColLevels: number[], nStartCol: number, nEndCol: number, rModel: ColumnModel): void {
    // column width: convert 'number of characters' to column width in twips
    const nWidth = Math.round(this.mrCtx.unitConverter.scaleValue(rModel.mfWidth, Unit.Digit, Unit.Twip));
    const rDoc = this.mrCtx.doc;
    const pTab = rDoc.FetchTable(this.mnTab);
    if (nWidth > 0 && pTab) for (let nCol = nStartCol; nCol <= nEndCol; ++nCol) pTab.SetColWidthOnly(nCol, nWidth);
    // hidden columns: TODO: #108683# hide columns later?
    if (rModel.mbHidden) rDoc.SetColHidden(nStartCol, nEndCol, this.mnTab, true);

    // outline settings for this column range
    this.convertOutlines(orColLevels, nStartCol, rModel.mnLevel, rModel.mbCollapsed, false);
  }

  private convertRows(): void {
    const nMaxRow = this.mrCtx.doc.MaxRow();
    let nNextRow = 0;
    // stores first grouped row index for each level
    const aRowLevels: number[] = [];
    for (const rowModel of this.maRowModels.sort((a, b) => a.mnRow - b.mnRow)) {
      const nRow = rowModel.mnRow;
      if (nRow < nNextRow) continue;
      // process gap between two row models, use default row model
      if (nNextRow < nRow) this.convertRowRange(aRowLevels, nNextRow, nRow - 1, this.maDefRowModel, -1);
      // process the row model
      this.convertRowRange(aRowLevels, nRow, nRow, rowModel, this.maDefRowModel.mfHeight);
      nNextRow = nRow + 1;
    }
    // remaining default rows to end of sheet
    if (nNextRow <= nMaxRow) this.convertRowRange(aRowLevels, nNextRow, nMaxRow, this.maDefRowModel, -1);
    // close remaining row outlines spanning to end of sheet
    this.convertOutlines(aRowLevels, nMaxRow + 1, 0, false, true);
  }

  private convertRowRange(orRowLevels: number[], nStartRow: number, nEndRow: number, rModel: RowModel, fDefHeight: number): void {
    // row height: convert points to row height in twips
    const fHeight = (rModel.mfHeight >= 0.0) ? rModel.mfHeight : fDefHeight;
    const nHeight = Math.round(fHeight * 20);
    const rDoc = this.mrCtx.doc;
    if (nHeight > 0) {
      /* always import the row height, ensures better layout */
      rDoc.SetRowHeightOnly(nStartRow, nEndRow, this.mnTab, nHeight);
      if (rModel.mbCustomHeight) rDoc.SetManualHeight(nStartRow, nEndRow, this.mnTab, true);
    }
    // hidden rows: TODO: #108683# hide rows later?
    if (rModel.mbHidden) {
      rDoc.SetRowHidden(nStartRow, nEndRow, this.mnTab, true);
      for (const [nSpanStart, nSpanEnd] of this.maFilterSpans) {
        // tdf#99913 rows hidden by filter need extra flag
        if (nSpanStart <= nStartRow && nStartRow <= nSpanEnd) {
          rDoc.SetRowFiltered(nStartRow, Math.min(nEndRow, nSpanEnd), this.mnTab, true);
          break;
        }
      }
    }

    // outline settings for this row range
    this.convertOutlines(orRowLevels, nStartRow, rModel.mnLevel, rModel.mbCollapsed, true);
  }

  private convertOutlines(orLevels: number[], nColRow: number, nLevel: number, bCollapsed: boolean, bRows: boolean): void {
    /*  It is ensured from caller functions, that this function is called
        without any gaps between the processed column or row ranges. */

    nLevel = Math.max(nLevel, 0);

    const nSize = orLevels.length;
    if (nSize < nLevel) {
      // Outline level increased. Push the begin column position.
      for (let i = nSize; i < nLevel; i++) orLevels.push(nColRow);
    } else if (nLevel < nSize) {
      // Outline level decreased. Pop them all out.
      for (let nIndex = nLevel; nIndex < nSize; ++nIndex) {
        const nFirstInLevel = orLevels.pop()!;
        this.groupColumnsOrRows(nFirstInLevel, nColRow - 1, bCollapsed, bRows);
        bCollapsed = false; // collapse only once
      }
    }
  }

  /** XSheetOutline's group (ScOutlineDocFunc::MakeOutline) and hideDetail (HideMarkedOutlines,
      reduced to the flags of the touched level's groups: the rows or columns are hidden already). */
  private groupColumnsOrRows(nFirstColRow: number, nLastColRow: number, bCollapse: boolean, bRows: boolean): void {
    const rDoc = this.mrCtx.doc;
    const pTable = rDoc.GetOutlineTable(this.mnTab, true)!;
    const rArray = bRows ? pTable.GetRowArray() : pTable.GetColArray();
    if (!rArray.Insert(nFirstColRow, nLastColRow).bRet || !bCollapse) return;
    const { rFindLevel: nLevel } = rArray.FindTouchedLevel(nFirstColRow, nLastColRow);
    for (let i = 0; i < rArray.GetCount(nLevel); i++) {
      const pEntry = rArray.GetEntry(nLevel, i)!;
      if (nFirstColRow <= pEntry.GetEnd() && nLastColRow >= pEntry.GetStart()) {
        pEntry.SetHidden(true);
        if (bRows) rDoc.ShowRows(pEntry.GetStart(), pEntry.GetEnd(), this.mnTab, false);
        else for (let c = pEntry.GetStart(); c <= pEntry.GetEnd(); c++) rDoc.ShowCol(c, this.mnTab, false);
        rArray.SetVisibleBelow(nLevel, i, false);
      }
    }
  }
}
