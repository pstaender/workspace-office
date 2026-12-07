// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/scuiasciiopt.hxx reduced
// @upstream sc/source/ui/dbgui/scuiasciiopt.cxx reduced
// ScImportAsciiDlg, the Text Import dialog (textimportcsv.ui): for opening a text file
// (SC_IMPORTFILE), pasting text with more than one line (SC_PASTETEXT) and Data > Text to
// Columns (SC_TEXTTOCOLUMNS). The controls are weld state (include/vcl/weld.ts) that the web
// shell shows and changes; after a change it calls the handler upstream connects
// (SeparatorClickHdl, CharSetHdl, ...). The preview's data are ScCsvTableBox's (csvgrid.ts).
//
// Reduced: the stream is a string (ScImportStringStream); for a file the dialog keeps its bytes
// and decodes them with the chosen character set (SetStreamCharSet, the stream's charset in
// upstream). The character set list holds the encodings TextDecoder knows, with svx's names
// (SvxTextEncodingTable); "- Automatic -" uses DetectCharSet (objstor.ts). The language list
// holds the languages asciiopt.ts knows. The configuration (ScLinkConfigItem on
// Office.Calc/Dialogs/CSVImport and the others, and the filter's "show" setting) is a store the
// shell sets (SetCsvConfigStore), over the defaults of Calc.xcs. The window state, the wait cursor and LibreOfficeKit are left
// out. Strings are English; the shell translates them (ScResId).
import { CheckButton, ComboBox, Entry, Label, RadioButton, SpinButton, Widget } from '../../../../include/vcl/weld.ts';
import { DetectCharSet, DetectCsvSeparators, SvStreamEndian } from '../../../../sfx2/source/doc/objstor.ts';
import { ReadCsvLine, ScImportExport, ScImportStringStream } from '../docshell/impex.ts';
import { GetLanguageTypes, GetTextEncodings, LANGUAGE_SYSTEM, RTL_TEXTENCODING_DONTKNOW, RTL_TEXTENCODING_UNICODE, RTL_TEXTENCODING_UTF8, ScAsciiOptions, ScImportAsciiCall, TextEncodingToLabel } from './asciiopt.ts';
import { CSV_PREVIEW_LINES, CSV_TYPE_MULTI, ScCsvTableBox } from './csvgrid.ts';

// strings.hrc
export const SCSTR_NONE = '- none -';
export const SCSTR_CHARSET_USER = 'System';
export const SCSTR_COLUMN_USER = 'Standard;Text;Date (DMY);Date (MDY);Date (YMD);US English;Hide';
export const SCSTR_FIELDSEP_TAB = 'Tab';
export const SCSTR_FIELDSEP_SPACE = 'space';
export const SCSTR_DETECTED = 'Detected (%1)';
export const SCSTR_AUTOMATIC = 'Automatic';
// globstr.hrc
export const STR_UNDO_TEXTTOCOLUMNS = 'Text to Columns';
// strings.hxx
const SCSTR_TEXTSEP = '"\t34\t\'\t39';
// textimportcsv.ui
const TextImportCsvDialog = 'Text Import';
const textalttitle = 'Text to Columns';

/** The filter's name (SC_TEXT_CSV_FILTER_NAME), whose "show" setting is "Always show on import". */
export const SC_TEXT_CSV_FILTER_NAME = 'Text - txt - csv (StarCalc)';

export const RTL_TEXTENCODING_USER_DETECTED = 0x8000;

//! TODO make dynamic
const ASCIIDLG_MAXROWS = 1048576; // MAXROWCOUNT

// Maximum number of source lines to concatenate while generating the preview
// for one logical line. This may result in a wrong preview if the actual
// number of embedded line feeds is greater, but a number too high would take
// too much time (loop excessively if unlimited and large data) if none of the
// selected separators are actually used in data but a field at start of line
// is quoted.
const kMaxEmbeddedLinefeeds = 500;

// The values of this enum are stored in config's "SeparatorType" node
const SeparatorType = { FIXED: 0, SEPARATOR: 1, DETECT_SEPARATOR: 2 } as const;
type SeparatorType = (typeof SeparatorType)[keyof typeof SeparatorType];

/** The configuration the dialog's options are kept in (ScLinkConfigItem): a set of values per path. */
export interface ScCsvConfigStore {
  load(rPath: string): Record<string, unknown> | null;
  save(rPath: string, aValues: Record<string, unknown>): void;
}
let pConfigStore: ScCsvConfigStore | null = null;
/** Not upstream: the shell sets where the configuration is kept. */
export function SetCsvConfigStore(p: ScCsvConfigStore | null): void {
  pConfigStore = p;
}

/** The path of the filter's settings (utl::getSettingsForFilterOptions). */
const FILTER_OPTIONS_PATH = `Office.Common/Filter/Options/${SC_TEXT_CSV_FILTER_NAME}`;
/** utl::isShowFilterOptionsDialog: whether a text file opens with the dialog (default true). */
export function isShowFilterOptionsDialog(): boolean {
  const v = pConfigStore?.load(FILTER_OPTIONS_PATH)?.['show'];
  return typeof v === 'boolean' ? v : true;
}

/** SvxTextEncodingTable (svx/inc/txenctab.hrc): the names of the encodings. */
const aTextEncodingNames: Readonly<Record<number, string>> = {
  1: 'Western Europe (Windows-1252/WinLatin 1)', 2: 'Western Europe (Apple Macintosh)', 3: 'Western Europe (DOS/OS2-437/US)',
  4: 'Western Europe (DOS/OS2-850/International)', 11: 'Western Europe (ASCII/US)', 12: 'Western Europe (ISO-8859-1)',
  13: 'Eastern Europe (ISO-8859-2)', 14: 'Latin 3 (ISO-8859-3)', 15: 'Baltic (ISO-8859-4)', 16: 'Cyrillic (ISO-8859-5)',
  17: 'Arabic (ISO-8859-6)', 18: 'Greek (ISO-8859-7)', 19: 'Hebrew (ISO-8859-8)', 20: 'Turkish (ISO-8859-9)',
  21: 'Western Europe (ISO-8859-14)', 22: 'Western Europe (ISO-8859-15/EURO)', 30: 'Cyrillic (DOS/OS2-866/Russian)',
  32: 'Thai (Windows-874)', 33: 'Eastern Europe (Windows-1250/WinLatin 2)', 34: 'Cyrillic (Windows-1251)',
  35: 'Greek (Windows-1253)', 36: 'Turkish (Windows-1254)', 37: 'Hebrew (Windows-1255)', 38: 'Arabic (Windows-1256)',
  39: 'Baltic (Windows-1257)', 40: 'Vietnamese (Windows-1258)', 44: 'Cyrillic (Apple Macintosh)',
  60: 'Japanese (Windows-932)', 61: 'Chinese simplified (Windows-936)', 62: 'Korean (Windows-949)',
  63: 'Chinese traditional (Windows-950)', 64: 'Japanese (Shift-JIS)', 65: 'Chinese simplified (GB-2312)',
  67: 'Chinese simplified (GBK/GB-2312-80)', 68: 'Chinese traditional (Big5)', 69: 'Japanese (EUC-JP)',
  70: 'Chinese simplified (EUC-CN)', 72: 'Japanese (ISO-2022-JP)', 74: 'Cyrillic (KOI8-R)', 76: 'Unicode (UTF-8)',
  77: 'Eastern Europe (ISO-8859-10)', 78: 'Eastern Europe (ISO-8859-13)', 79: 'Korean (EUC-KR)',
  85: 'Chinese simplified (GB-18030)', 86: 'Chinese traditional (BIG5-HKSCS)', 87: 'Thai (ISO-8859-11/TIS-620)',
  88: 'Cyrillic (KOI8-U)', 0xFFFF: 'Unicode (UTF-16)',
};
/** SvxTextEncodingTable::GetTextString */
export function GetTextString(eEnc: number): string {
  return aTextEncodingNames[eEnc] ?? '';
}

/** osl_getThreadTextEncoding(): UTF-8 in the browser. */
const osl_getThreadTextEncoding = (): number => RTL_TEXTENCODING_UTF8;

/** Config items for all three paths are defined in officecfg/registry/schema/org/openoffice/Office/Calc.xcs. */
const CSVIO_MergeDelimiters = 'MergeDelimiters';
const CSVIO_Separators = 'Separators';
const CSVIO_TextSeparators = 'TextSeparators';
const CSVIO_RemoveSpace = 'RemoveSpace';
const CSVIO_EvaluateFormulas = 'EvaluateFormulas';
const CSVIO_SeparatorType = 'SeparatorType';
const CSVIO_FromRow = 'FromRow';
const CSVIO_Encoding = 'Encoding';
const CSVIO_QuotedAsText = 'QuotedFieldAsText';
const CSVIO_DetectSpecialNum = 'DetectSpecialNumbers';
const CSVIO_DetectScientificNum = 'DetectScientificNumbers';
const CSVIO_Language = 'Language';
const CSVIO_SkipEmptyCells = 'SkipEmptyCells';

/** o3tl::getToken over a tab separated list; the tokens in order. */
const tabTokens = (rList: string): string[] => (rList ? rList.split('\t') : []);

function lcl_FillCombo(rCombo: ComboBox, rList: string, cSelect: string): void {
  let aStr = '';
  const aTokens = tabTokens(rList);
  for (let i = 0; i < aTokens.length; i += 2) {
    const sEntry = aTokens[i]!;
    rCombo.append_text(sEntry);
    if (i + 1 < aTokens.length && String.fromCharCode(parseInt(aTokens[i + 1]!, 10) || 0) === cSelect) aStr = sEntry;
  }

  if (cSelect) {
    if (!aStr) aStr = cSelect; // Ascii

    rCombo.set_entry_text(aStr);
  }
}

function lcl_CharFromCombo(rCombo: ComboBox, rList: string): string {
  let c = '';
  const aStr = rCombo.get_active_text();
  if (aStr && rList) {
    const aTokens = tabTokens(rList);
    for (let i = 0; i + 1 < aTokens.length; i += 2) {
      // ScGlobal::GetTransliteration().isEqual: case insensitive
      if (aStr.toLowerCase() === aTokens[i]!.toLowerCase()) c = String.fromCharCode(parseInt(aTokens[i + 1]!, 10) || 0);
    }
    if (!c) {
      const cFirst = aStr[0]!;
      // #i24235# first try the first character of the string directly
      if (aStr.length === 1 || cFirst < '0' || cFirst > '9') c = cFirst;
      // keep old behaviour for compatibility (i.e. "39" -> "'")
      else c = String.fromCharCode(parseInt(aStr, 10) || 0); // Ascii
      if (c === '\0') c = '';
    }
  }
  return c;
}

function lcl_GetConfigPath(eCall: ScImportAsciiCall): string {
  switch (eCall) {
    case ScImportAsciiCall.SC_IMPORTFILE:
      return 'Office.Calc/Dialogs/CSVImport';
    case ScImportAsciiCall.SC_PASTETEXT:
      return 'Office.Calc/Dialogs/ClipboardTextImport';
    case ScImportAsciiCall.SC_TEXTTOCOLUMNS:
    default:
      return 'Office.Calc/Dialogs/TextToColumnsImport';
  }
}

interface CsvSettings {
  sFieldSeparators: string;
  sTextSeparators: string;
  bMergeDelimiters: boolean;
  bQuotedAsText: boolean;
  bDetectSpecialNum: boolean;
  bDetectScientificNum: boolean;
  eSepType: SeparatorType;
  nFromRow: number;
  eEncoding: number;
  nLanguage: number;
  bSkipEmptyCells: boolean;
  bRemoveSpace: boolean;
  bEvaluateFormulas: boolean;
}

/** The defaults of the three paths in officecfg/registry/schema/org/openoffice/Office/Calc.xcs. */
const aSchemaDefaults: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'Office.Calc/Dialogs/CSVImport': {
    [CSVIO_MergeDelimiters]: false, [CSVIO_RemoveSpace]: false, [CSVIO_EvaluateFormulas]: false, [CSVIO_SeparatorType]: 2,
    [CSVIO_QuotedAsText]: false, [CSVIO_DetectSpecialNum]: false, [CSVIO_DetectScientificNum]: true, [CSVIO_Language]: 0,
    [CSVIO_Separators]: ',;\t', [CSVIO_TextSeparators]: '"', [CSVIO_FromRow]: 1, [CSVIO_Encoding]: 0,
  },
  'Office.Calc/Dialogs/ClipboardTextImport': {
    [CSVIO_MergeDelimiters]: false, [CSVIO_RemoveSpace]: false, [CSVIO_EvaluateFormulas]: true, [CSVIO_SeparatorType]: 2,
    [CSVIO_QuotedAsText]: false, [CSVIO_DetectSpecialNum]: true, [CSVIO_DetectScientificNum]: true, [CSVIO_SkipEmptyCells]: true,
    [CSVIO_Language]: 0, [CSVIO_Separators]: '\t', [CSVIO_TextSeparators]: '"', [CSVIO_FromRow]: 1, [CSVIO_Encoding]: 0,
  },
  'Office.Calc/Dialogs/TextToColumnsImport': {
    [CSVIO_MergeDelimiters]: false, [CSVIO_RemoveSpace]: false, [CSVIO_EvaluateFormulas]: true, [CSVIO_SeparatorType]: 2,
    [CSVIO_Separators]: '\t', [CSVIO_SkipEmptyCells]: false, [CSVIO_TextSeparators]: '"',
  },
};

function lcl_LoadSeparators(eCall: ScImportAsciiCall, r: CsvSettings): void {
  const aPath = lcl_GetConfigPath(eCall);
  const aValues = { ...aSchemaDefaults[aPath], ...pConfigStore?.load(aPath) };

  r.eEncoding = RTL_TEXTENCODING_DONTKNOW;

  const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
  const num = (v: unknown, d: number): number => (typeof v === 'number' ? v : d);
  const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
  r.bMergeDelimiters = bool(aValues[CSVIO_MergeDelimiters], r.bMergeDelimiters);
  r.bRemoveSpace = bool(aValues[CSVIO_RemoveSpace], r.bRemoveSpace);
  r.sFieldSeparators = str(aValues[CSVIO_Separators], r.sFieldSeparators);
  r.sTextSeparators = str(aValues[CSVIO_TextSeparators], r.sTextSeparators);
  r.eSepType = num(aValues[CSVIO_SeparatorType], r.eSepType) as SeparatorType;
  r.bEvaluateFormulas = bool(aValues[CSVIO_EvaluateFormulas], r.bEvaluateFormulas);
  r.nFromRow = num(aValues[CSVIO_FromRow], r.nFromRow);
  r.eEncoding = num(aValues[CSVIO_Encoding], r.eEncoding);
  r.bQuotedAsText = bool(aValues[CSVIO_QuotedAsText], r.bQuotedAsText);
  r.bDetectSpecialNum = bool(aValues[CSVIO_DetectSpecialNum], r.bDetectSpecialNum);
  r.bDetectScientificNum = bool(aValues[CSVIO_DetectScientificNum], r.bDetectScientificNum);
  r.nLanguage = num(aValues[CSVIO_Language], r.nLanguage);
  r.bSkipEmptyCells = bool(aValues[CSVIO_SkipEmptyCells], r.bSkipEmptyCells);
}

function lcl_SaveSeparators(eCall: ScImportAsciiCall, r: CsvSettings): void {
  // only the properties the path has (GetNodeNames)
  const aPath = lcl_GetConfigPath(eCall);
  const aNames = aSchemaDefaults[aPath]!;
  const aAll: Record<string, unknown> = {
    [CSVIO_MergeDelimiters]: r.bMergeDelimiters,
    [CSVIO_RemoveSpace]: r.bRemoveSpace,
    [CSVIO_Separators]: r.sFieldSeparators,
    [CSVIO_TextSeparators]: r.sTextSeparators,
    [CSVIO_EvaluateFormulas]: r.bEvaluateFormulas,
    [CSVIO_SeparatorType]: r.eSepType,
    [CSVIO_FromRow]: r.nFromRow,
    [CSVIO_Encoding]: r.eEncoding,
    [CSVIO_QuotedAsText]: r.bQuotedAsText,
    [CSVIO_DetectSpecialNum]: r.bDetectSpecialNum,
    [CSVIO_DetectScientificNum]: r.bDetectScientificNum,
    [CSVIO_Language]: r.nLanguage,
    [CSVIO_SkipEmptyCells]: r.bSkipEmptyCells,
  };
  pConfigStore?.save(aPath, Object.fromEntries(Object.entries(aAll).filter(([k]) => k in aNames)));
}

export class ScImportAsciiDlg {
  /** Not upstream: translates the dialog's strings (the shell's catalogue); English by default. */
  static ScResId: (s: string) => string = (s) => s;

  private readonly mpDatBytes: Uint8Array | null; /// Not upstream: the file's bytes, decoded with meCharSet.
  private readonly maDatText: string; /// Not upstream: the text when there are no bytes.
  private mpDatStream: ScImportStringStream;
  private mnStreamPos: number;
  private mpRowPosArray: number[] | null = null;
  private mnRowPosCount = 0;
  private readonly mnStreamInitPos: number;
  private mbBigEndian = false; /// Not upstream: the byte order of UTF-16 (SvStream::SetEndian).

  private readonly maPreviewLine: string[] = new Array<string>(CSV_PREVIEW_LINES).fill('');

  private maFieldSeparators: string; // selected field separators
  private maDetectedFieldSeps = '';
  private mcTextSep: string;

  private meCharSet = RTL_TEXTENCODING_DONTKNOW; /// Selected char set.
  private meDetectedCharSet: number; /// Detected char set.
  private mbCharSetDetect: boolean; /// Is detect char set selected.
  private mbCharSetSystem = false; /// Is System char set selected?
  private readonly meCall: ScImportAsciiCall; /// How the dialog is called (see asciiopt.hxx)

  /** The dialog's title. */
  readonly maTitle: string;

  readonly mxFtCharSet = new Label('Character set:');
  readonly mxLbCharSet = new ComboBox();
  readonly mxFtDetectedCharSet = new Label();
  readonly mxFtCustomLang = new Label('Locale:');
  readonly mxLbCustomLang = new ComboBox();
  readonly mxFtRow = new Label('From row:');
  readonly mxNfRow = new SpinButton();

  readonly mxRbDetectSep = new RadioButton();
  readonly mxRbFixed = new RadioButton();
  readonly mxRbSeparated = new RadioButton();

  readonly mxCkbTab = new CheckButton();
  readonly mxCkbSemicolon = new CheckButton();
  readonly mxCkbComma = new CheckButton();
  readonly mxCkbRemoveSpace = new CheckButton();
  readonly mxCkbSpace = new CheckButton();
  readonly mxCkbOther = new CheckButton();
  readonly mxEdOther = new Entry();
  readonly mxCkbMergeDelimiters = new CheckButton();

  readonly mxFtTextSep = new Label('String delimiter:');
  readonly mxCbTextSep = new ComboBox(true);

  readonly mxCkbQuotedAsText = new CheckButton();
  readonly mxCkbDetectNumber = new CheckButton();
  readonly mxCkbDetectScientificNumber = new CheckButton();
  readonly mxCkbEvaluateFormulas = new CheckButton();
  readonly mxCkbSkipEmptyCells = new CheckButton();

  readonly mxLbType = new ComboBox();
  readonly mxAltTitle = new Label(textalttitle);

  readonly mxTableBox = new ScCsvTableBox();

  readonly mxCkbAlwaysShowOnImport = new CheckButton();
  /** frame1, the "Import" section. */
  readonly mxFrameImport = new Widget();

  /**
   * pInStream: the text (pasted, or the cells for Text to Columns), or a file's bytes
   * (SC_IMPORTFILE); aDatName the file's name.
   */
  constructor(aDatName: string, pInStream: string | Uint8Array, eCall: ScImportAsciiCall) {
    this.mpDatBytes = typeof pInStream === 'string' ? null : pInStream;
    this.maDatText = typeof pInStream === 'string' ? pInStream : '';
    this.mpDatStream = new ScImportStringStream(typeof pInStream === 'string' ? pInStream : '');
    this.mnStreamPos = this.mpDatStream.Tell();
    this.mnStreamInitPos = this.mnStreamPos;
    this.mcTextSep = ScAsciiOptions.cDefaultTextSep;
    this.meDetectedCharSet = RTL_TEXTENCODING_DONTKNOW;
    this.mbCharSetDetect = true;
    this.meCall = eCall;

    this.mxRbFixed.set_group(this.mxRbDetectSep);
    this.mxRbSeparated.set_group(this.mxRbDetectSep);
    this.mxCkbAlwaysShowOnImport.hide();

    let aName = ScImportAsciiDlg.ScResId(TextImportCsvDialog);
    switch (this.meCall) {
      case ScImportAsciiCall.SC_TEXTTOCOLUMNS:
        aName = ScImportAsciiDlg.ScResId(this.mxAltTitle.get_label());
        break;
      case ScImportAsciiCall.SC_IMPORTFILE:
        aName += ' - [' + aDatName + ']';
        this.mxCkbAlwaysShowOnImport.show();
        this.mxCkbAlwaysShowOnImport.set_active(isShowFilterOptionsDialog());
        break;
      default:
        break;
    }
    this.maTitle = aName;

    // To be able to prefill the correct values based on the file extension
    const bIsTSV = /\.(tsv|tab)$/i.test(aDatName);

    // Default options are set in officecfg/registry/schema/org/openoffice/Office/Calc.xcs
    const r: CsvSettings = {
      sFieldSeparators: ',;\t',
      sTextSeparators: this.mcTextSep,
      bMergeDelimiters: false,
      eSepType: SeparatorType.DETECT_SEPARATOR,
      bQuotedAsText: false,
      bDetectSpecialNum: true,
      bDetectScientificNum: true,
      bEvaluateFormulas: this.meCall !== ScImportAsciiCall.SC_IMPORTFILE,
      bSkipEmptyCells: true,
      bRemoveSpace: false,
      nFromRow: 1,
      eEncoding: RTL_TEXTENCODING_DONTKNOW,
      nLanguage: 0,
    };

    lcl_LoadSeparators(this.meCall, r);

    this.maFieldSeparators = r.sFieldSeparators;

    if (r.bMergeDelimiters && !bIsTSV) this.mxCkbMergeDelimiters.set_active(true);
    if (r.bQuotedAsText) this.mxCkbQuotedAsText.set_active(true);
    if (r.bRemoveSpace) this.mxCkbRemoveSpace.set_active(true);
    if (r.bDetectSpecialNum) {
      this.mxCkbDetectNumber.set_active(true);
      r.bDetectScientificNum = true;
      this.mxCkbDetectScientificNumber.set_sensitive(false);
    }
    if (r.bDetectScientificNum) this.mxCkbDetectScientificNumber.set_active(true);
    if (r.bEvaluateFormulas) this.mxCkbEvaluateFormulas.set_active(true);
    if (r.bSkipEmptyCells) this.mxCkbSkipEmptyCells.set_active(true);
    if (r.eSepType === SeparatorType.FIXED) {
      if (bIsTSV) {
        r.eSepType = SeparatorType.SEPARATOR;
        this.mxRbSeparated.set_active(true);
      } else this.mxRbFixed.set_active(true);
    } else if (r.eSepType === SeparatorType.SEPARATOR) this.mxRbSeparated.set_active(true);
    else this.mxRbDetectSep.set_active(true);

    // Detect character set only once and then use it for "Detect" option.
    if (this.mpDatBytes) {
      const { eCharSet, endian } = DetectCharSet(this.mpDatBytes);
      this.meDetectedCharSet = eCharSet;
      if (this.meDetectedCharSet === RTL_TEXTENCODING_UNICODE) this.mbBigEndian = endian === SvStreamEndian.BIG;
    }
    if (this.meDetectedCharSet === RTL_TEXTENCODING_DONTKNOW) {
      this.meDetectedCharSet = osl_getThreadTextEncoding();
      // Prefer UTF-8, as UTF-16 would have already been detected from the stream.
      // This gives a better chance that the file is going to be opened correctly.
      if (this.meDetectedCharSet === RTL_TEXTENCODING_UNICODE && this.mpDatBytes) this.meDetectedCharSet = RTL_TEXTENCODING_UTF8;
    }

    if (bIsTSV) this.SetSeparators('\t');
    else this.SetSeparators('');

    // Get Separators from the dialog (empty are set from default)
    this.maFieldSeparators = this.GetActiveSeparators();

    // *** Separator characters ***
    lcl_FillCombo(this.mxCbTextSep, SCSTR_TEXTSEP, this.mcTextSep);
    this.mxCbTextSep.set_entry_text(r.sTextSeparators);
    // tdf#69207 - use selected text delimiter to parse the provided data
    this.mcTextSep = lcl_CharFromCombo(this.mxCbTextSep, SCSTR_TEXTSEP);

    // *** text encoding ListBox ***
    // all encodings allowed, including Unicode, but subsets are excluded
    for (const eEnc of GetTextEncodings()) this.mxLbCharSet.append(String(eEnc), GetTextString(eEnc));
    // Insert one "SYSTEM" entry for compatibility in AsciiOptions and system
    // independent document linkage.
    this.mxLbCharSet.insert(0, ScImportAsciiDlg.ScResId(SCSTR_CHARSET_USER), String(RTL_TEXTENCODING_DONTKNOW));
    // Insert one for detecting charset.
    this.mxLbCharSet.insert(0, '- ' + ScImportAsciiDlg.ScResId(SCSTR_AUTOMATIC) + ' -', String(RTL_TEXTENCODING_USER_DETECTED));

    // Clipboard is always Unicode, and TextToColumns doesn't use encoding.
    if (this.meCall !== ScImportAsciiCall.SC_IMPORTFILE) r.eEncoding = RTL_TEXTENCODING_UNICODE;
    else if (r.eEncoding === RTL_TEXTENCODING_DONTKNOW) r.eEncoding = RTL_TEXTENCODING_USER_DETECTED;

    this.mxLbCharSet.set_active_id(String(r.eEncoding));

    this.SetSelectedCharSet();

    this.mxLbCustomLang.append(String(LANGUAGE_SYSTEM), '');
    for (const eLang of GetLanguageTypes()) this.mxLbCustomLang.append(String(eLang), '');
    this.mxLbCustomLang.set_active_id(String(r.nLanguage));

    // *** column type ListBox ***
    const aColumnUser = ScImportAsciiDlg.ScResId(SCSTR_COLUMN_USER);
    for (const s of aColumnUser.split(';')) this.mxLbType.append_text(s);

    this.mxLbType.set_sensitive(false);

    // *** table box preview ***
    this.mxTableBox.Init();
    this.mxTableBox.SetUpdateTextHdl(() => this.UpdateTextHdl());
    this.mxTableBox.InitTypes(this.mxLbType.get_entries().map((e) => e.text));
    this.mxTableBox.SetColTypeHdl(() => this.ColTypeHdl());

    this.RbSepFix();

    this.UpdateVertical();

    this.mxTableBox.NewCellTexts();

    this.mxNfRow.set_range(1, ASCIIDLG_MAXROWS);
    this.mxNfRow.set_value(1);
    if (r.nFromRow !== 1) {
      this.mxNfRow.set_value(r.nFromRow);
      // tdf#163638 - show visual indicator for from rows
      this.mxTableBox.SetFirstImportedLine(r.nFromRow - 1);
    }

    if (this.meCall === ScImportAsciiCall.SC_TEXTTOCOLUMNS) {
      this.mxFrameImport.hide(); // the whole "Import" section

      this.mxFtCharSet.set_sensitive(false);
      this.mxLbCharSet.set_sensitive(false);
      this.mxFtCustomLang.set_sensitive(false);
      this.mxLbCustomLang.set_active_id(String(LANGUAGE_SYSTEM));
      this.mxLbCustomLang.set_sensitive(false);
      this.mxFtRow.set_sensitive(false);
      this.mxNfRow.set_sensitive(false);

      // Quoted field as text option is not used for text-to-columns mode.
      this.mxCkbQuotedAsText.set_active(false);
      this.mxCkbQuotedAsText.set_sensitive(false);

      // Always detect special numbers for text-to-columns mode.
      this.mxCkbDetectNumber.set_active(true);
      this.mxCkbDetectNumber.set_sensitive(false);
      this.mxCkbDetectScientificNumber.set_active(true);
      this.mxCkbDetectScientificNumber.set_sensitive(false);
    }
    if (this.meCall === ScImportAsciiCall.SC_IMPORTFILE) {
      //Empty cells in imported file are empty
      this.mxCkbSkipEmptyCells.set_active(false);
      this.mxCkbSkipEmptyCells.hide();
    }
  }

  GetCall(): ScImportAsciiCall { return this.meCall; }

  /** Seek, synced to and from mnStreamPos. */
  private Seek(nPos: number): boolean {
    let bSuccess = true;
    if (nPos !== this.mnStreamPos) {
      if (this.mpDatStream.Seek(nPos) !== nPos) bSuccess = false;
      else this.mnStreamPos = nPos;
    }
    return bSuccess;
  }

  private GetLine(nLine: number, rText: { v: string }, rcDetectSep: { v: string }): boolean {
    if (nLine >= ASCIIDLG_MAXROWS) return false;

    let bRet = true;
    const bFixed = this.mxRbFixed.get_active();

    if (!this.mpRowPosArray) this.mpRowPosArray = [];

    if (!this.mnRowPosCount) {
      // complete re-fresh
      this.mpRowPosArray.length = 0;

      this.Seek(0);
      this.mpDatStream.Seek(0);
      this.mpDatStream.StartReadingUnicodeText();

      this.mnStreamPos = this.mpDatStream.Tell();
      this.mpRowPosArray[this.mnRowPosCount] = this.mnStreamPos;
    }

    const aSeps = { v: this.maFieldSeparators };
    if (nLine >= this.mnRowPosCount) {
      // need to work out some more line information
      do {
        if (!this.Seek(this.mpRowPosArray[this.mnRowPosCount]!) || this.mpDatStream.eof()) {
          bRet = false;
          break;
        }
        rText.v = ReadCsvLine(this.mpDatStream, !bFixed, aSeps, this.mcTextSep, rcDetectSep, kMaxEmbeddedLinefeeds);
        this.mnStreamPos = this.mpDatStream.Tell();
        this.mpRowPosArray[++this.mnRowPosCount] = this.mnStreamPos;
      } while (nLine >= this.mnRowPosCount && !this.mpDatStream.eof());
      if (this.mpDatStream.eof() && this.mnRowPosCount && this.mnStreamPos === this.mpRowPosArray[this.mnRowPosCount - 1]) {
        // the very end, not even an empty line read
        bRet = false;
        --this.mnRowPosCount;
      }
    } else {
      this.Seek(this.mpRowPosArray[nLine]!);
      rText.v = ReadCsvLine(this.mpDatStream, !bFixed, aSeps, this.mcTextSep, rcDetectSep, kMaxEmbeddedLinefeeds);
      this.mnStreamPos = this.mpDatStream.Tell();
    }

    rText.v = ScImportExport.EmbeddedNullTreatment(rText.v);

    return bRet;
  }

  GetOptions(rOpt: ScAsciiOptions): void {
    rOpt.SetCharSet(TextEncodingToLabel(this.meCharSet));
    rOpt.SetCharSetSystem(this.mbCharSetSystem);
    rOpt.SetLanguage(Number(this.mxLbCustomLang.get_active_id()));
    rOpt.SetFixedLen(this.mxRbFixed.get_active());
    rOpt.SetStartRow(this.mxNfRow.get_value());
    this.mxTableBox.FillColumnData(rOpt);
    if (this.mxRbSeparated.get_active() || this.mxRbDetectSep.get_active()) {
      rOpt.SetFieldSeps(this.GetActiveSeparators());
      rOpt.SetMergeSeps(this.mxCkbMergeDelimiters.get_active());
      rOpt.SetRemoveSpace(this.mxCkbRemoveSpace.get_active());
      rOpt.SetTextSep(lcl_CharFromCombo(this.mxCbTextSep, SCSTR_TEXTSEP));
    }

    rOpt.SetQuotedAsText(this.mxCkbQuotedAsText.get_active());
    rOpt.SetDetectSpecialNumber(this.mxCkbDetectNumber.get_active());
    rOpt.SetDetectScientificNumber(this.mxCkbDetectScientificNumber.get_active());
    rOpt.SetEvaluateFormulas(this.mxCkbEvaluateFormulas.get_active());
    rOpt.SetSkipEmptyCells(this.mxCkbSkipEmptyCells.get_active());
  }

  /** Not upstream: the text to import, decoded with the chosen character set (the stream). */
  GetText(): string {
    return this.mpDatBytes ? this.Decode(this.meCharSet) : this.maDatText;
  }

  SaveParameters(): void {
    if (this.mxCkbAlwaysShowOnImport.get_visible()) {
      const value = this.mxCkbAlwaysShowOnImport.get_active();
      if (value !== isShowFilterOptionsDialog()) pConfigStore?.save(FILTER_OPTIONS_PATH, { show: value });
    }
    lcl_SaveSeparators(this.meCall, {
      sFieldSeparators: this.GetSeparators(),
      sTextSeparators: this.mxCbTextSep.get_active_text(),
      bMergeDelimiters: this.mxCkbMergeDelimiters.get_active(),
      bQuotedAsText: this.mxCkbQuotedAsText.get_active(),
      bDetectSpecialNum: this.mxCkbDetectNumber.get_active(),
      bDetectScientificNum: this.mxCkbDetectScientificNumber.get_active(),
      eSepType: this.mxRbFixed.get_active() ? SeparatorType.FIXED : this.mxRbDetectSep.get_active() ? SeparatorType.DETECT_SEPARATOR : SeparatorType.SEPARATOR,
      nFromRow: this.mxNfRow.get_value(),
      eEncoding: Number(this.mxLbCharSet.get_active_id()),
      nLanguage: Number(this.mxLbCustomLang.get_active_id()),
      bSkipEmptyCells: this.mxCkbSkipEmptyCells.get_active(),
      bRemoveSpace: this.mxCkbRemoveSpace.get_active(),
      bEvaluateFormulas: this.mxCkbEvaluateFormulas.get_active(),
    });
  }

  private SetSeparators(cSep: string): void {
    if (cSep) {
      // Exclusively set a separator, maFieldSeparators needs not be
      // modified, it's obtained by GetSeparators() after this call.
      const aSeps = ['\t', ';', ',', ' '];
      for (const c of aSeps) {
        const bSet = c === cSep;
        switch (c) {
          case '\t': this.mxCkbTab.set_active(bSet); break;
          case ';': this.mxCkbSemicolon.set_active(bSet); break;
          case ',': this.mxCkbComma.set_active(bSet); break;
          case ' ': this.mxCkbSpace.set_active(bSet); break;
        }
        if (bSet) cSep = '';
      }
      if (cSep) {
        this.mxCkbOther.set_active(true);
        this.mxEdOther.set_text(cSep);
      }
    } else {
      for (const c of this.maFieldSeparators) {
        switch (c) {
          case '\t': this.mxCkbTab.set_active(true); break;
          case ';': this.mxCkbSemicolon.set_active(true); break;
          case ',': this.mxCkbComma.set_active(true); break;
          case ' ': this.mxCkbSpace.set_active(true); break;
          default:
            this.mxCkbOther.set_active(true);
            this.mxEdOther.set_text(this.mxEdOther.get_text() + c);
        }
      }
    }
  }

  private SetSelectedCharSet(): void {
    const eOldCharSet = this.meCharSet;
    this.meCharSet = Number(this.mxLbCharSet.get_active_id());
    this.mbCharSetDetect = this.meCharSet === RTL_TEXTENCODING_USER_DETECTED;
    this.mbCharSetSystem = this.meCharSet === RTL_TEXTENCODING_DONTKNOW;
    if (this.mbCharSetDetect) {
      this.meCharSet = this.meDetectedCharSet;
      this.mxFtDetectedCharSet.set_label(GetTextString(this.meCharSet));
    } else if (this.mbCharSetSystem) {
      this.meCharSet = osl_getThreadTextEncoding();
      this.mxFtDetectedCharSet.set_label(GetTextString(this.meCharSet));
    } else this.mxFtDetectedCharSet.set_label(GetTextString(this.meCharSet));

    if (eOldCharSet !== this.meCharSet) {
      this.SetStreamCharSet(this.meCharSet);
      this.DetectCsvSeparators();
    }

    this.RbSepFix();
  }

  /** Returns all separator characters in a string. */
  private GetSeparators(): string {
    let aSepChars = '';
    if (this.mxCkbTab.get_active()) aSepChars += '\t';
    if (this.mxCkbSemicolon.get_active()) aSepChars += ';';
    if (this.mxCkbComma.get_active()) aSepChars += ',';
    if (this.mxCkbSpace.get_active()) aSepChars += ' ';
    if (this.mxCkbOther.get_active()) aSepChars += this.mxEdOther.get_text();
    return aSepChars;
  }

  private GetActiveSeparators(): string {
    if (this.mxRbSeparated.get_active()) return this.GetSeparators();

    if (this.mxRbDetectSep.get_active()) return this.maDetectedFieldSeps;

    return '';
  }

  /** Enables or disables all separator checkbox edit fields. */
  private SetupSeparatorCtrls(): void {
    let bEnable = this.mxRbSeparated.get_active();
    this.mxCkbTab.set_sensitive(bEnable);
    this.mxCkbSemicolon.set_sensitive(bEnable);
    this.mxCkbComma.set_sensitive(bEnable);
    this.mxCkbSpace.set_sensitive(bEnable);
    this.mxCkbOther.set_sensitive(bEnable);
    this.mxEdOther.set_sensitive(bEnable);

    bEnable = bEnable || this.mxRbDetectSep.get_active();
    this.mxCkbRemoveSpace.set_sensitive(bEnable);
    this.mxCkbMergeDelimiters.set_sensitive(bEnable);
    this.mxFtTextSep.set_sensitive(bEnable);
    this.mxCbTextSep.set_sensitive(bEnable);

    let aSepName = '';
    if (!this.maDetectedFieldSeps) aSepName += ScImportAsciiDlg.ScResId(SCSTR_NONE);
    else {
      for (let idx = 0; idx < this.maDetectedFieldSeps.length; idx++) {
        if (idx > 0) aSepName += ' ';

        const c = this.maDetectedFieldSeps[idx]!;
        if (c === ' ') aSepName += ScImportAsciiDlg.ScResId(SCSTR_FIELDSEP_SPACE);
        else if (c === '\t') aSepName += ScImportAsciiDlg.ScResId(SCSTR_FIELDSEP_TAB);
        else aSepName += c;
      }
    }
    this.mxRbDetectSep.set_label(ScImportAsciiDlg.ScResId(SCSTR_DETECTED).replace('%1', aSepName));
  }

  private DetectCsvSeparators(): void {
    this.mpDatStream.Seek(this.mnStreamInitPos);
    this.maDetectedFieldSeps = DetectCsvSeparators(this.mpDatStream, this.mcTextSep);
    this.mpDatStream.Seek(this.mnStreamPos);
  }

  /** Clears and refills the preview line cache (the stream is unchanged). */
  private UpdateVertical(): void {
    this.mnRowPosCount = 0;
  }

  /** Not upstream: SvStream::SetStreamCharSet for the file's bytes, which are decoded again. */
  private SetStreamCharSet(eCharSet: number): void {
    if (!this.mpDatBytes) return;
    this.mpDatStream = new ScImportStringStream(this.Decode(eCharSet));
    this.mnStreamPos = 0;
    this.mnRowPosCount = 0;
  }

  /** The file's bytes in a character set (with a byte order mark kept, as the stream reads it). */
  private Decode(eCharSet: number): string {
    if (!this.mpDatBytes) return '';
    let aLabel = TextEncodingToLabel(eCharSet) || 'utf-8';
    if (eCharSet === RTL_TEXTENCODING_UNICODE) aLabel = this.mbBigEndian ? 'utf-16be' : 'utf-16le';
    try {
      return new TextDecoder(aLabel, { ignoreBOM: true }).decode(this.mpDatBytes);
    } catch {
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(this.mpDatBytes);
    }
  }

  /** Sets the preview to separators or fixed width mode. */
  private RbSepFix(): void {
    if (this.mxRbSeparated.get_active() || this.mxRbDetectSep.get_active()) {
      this.maFieldSeparators = this.GetActiveSeparators();
      if (this.mxTableBox.IsFixedWidthMode()) this.mxTableBox.SetSeparatorsMode();
      else this.mxTableBox.Refresh();
    } else this.mxTableBox.SetFixedWidthMode();

    this.SetupSeparatorCtrls();
  }

  // the handlers: the shell calls them after the user changed the control

  /** Radio buttons. */
  RbSepFixHdl(rButton: RadioButton): void {
    if (!rButton.get_active()) return;
    this.RbSepFix();
  }

  /** Separator check boxes, the "Other" entry and the string delimiter combo box. */
  SeparatorHdl(pCtrl: Widget): void {
    /*  #i41550# First update state of the controls. The GetSeparators()
        function needs final state of the check boxes. */
    if (pCtrl === this.mxEdOther) this.mxCkbOther.set_active(!!this.mxEdOther.get_text());

    const aOldFldSeps = this.maFieldSeparators;
    const cOldSep = this.mcTextSep;
    this.mcTextSep = lcl_CharFromCombo(this.mxCbTextSep, SCSTR_TEXTSEP);
    // Any separator changed may result in completely different lines due to
    // embedded line breaks.
    if (cOldSep !== this.mcTextSep) {
      this.DetectCsvSeparators();

      this.SetupSeparatorCtrls();

      this.maFieldSeparators = this.GetActiveSeparators();
      if (aOldFldSeps !== this.maFieldSeparators) {
        this.UpdateVertical();
        this.mxTableBox.Refresh();
        return;
      }
    } else this.maFieldSeparators = this.GetActiveSeparators();

    this.mxTableBox.NewCellTexts();
  }

  /** The other options' check boxes. */
  OtherOptionsClickHdl(rCtrl: CheckButton): void {
    if (rCtrl === this.mxCkbDetectNumber) {
      if (this.mxCkbDetectNumber.get_active()) {
        this.mxCkbDetectScientificNumber.set_active(true);
        this.mxCkbDetectScientificNumber.set_sensitive(false);
      } else this.mxCkbDetectScientificNumber.set_sensitive(true);
      return;
    }
  }

  CharSetHdl(): void {
    if (this.mxLbCharSet.get_active() !== -1) {
      const eOldCharSet = this.meCharSet;
      this.SetSelectedCharSet();
      // switching char-set invalidates 8bit -> String conversions
      if (eOldCharSet !== this.meCharSet) this.UpdateVertical();

      this.mxTableBox.NewCellTexts();
    }
  }

  FirstRowHdl(): void {
    this.mxTableBox.SetFirstImportedLine(this.mxNfRow.get_value() - 1);
  }

  LbColTypeHdl(): void {
    this.mxTableBox.SetColumnType(this.mxLbType.get_active());
  }

  private UpdateTextHdl(): void {
    const cDetectSep = { v: '￿' };

    const nBaseLine = this.mxTableBox.GetGrid().GetFirstVisLine();
    let nRead = this.mxTableBox.GetGrid().GetVisLineCount();
    // If mnRowPosCount==0, this is an initializing call, read ahead for row
    // count and resulting scroll bar size and position to be able to scroll at
    // all. When adding lines, read only the amount of next lines to be
    // displayed.
    if (!this.mnRowPosCount || nRead > CSV_PREVIEW_LINES) nRead = CSV_PREVIEW_LINES;

    let i: number;
    for (i = 0; i < nRead; i++) {
      const aLine = { v: '' };
      if (!this.GetLine(nBaseLine + i, aLine, cDetectSep)) break;
      this.maPreviewLine[i] = aLine.v;
    }
    for (; i < CSV_PREVIEW_LINES; i++) this.maPreviewLine[i] = '';

    this.mxTableBox.SetLineCount(this.mnRowPosCount);
    const bMergeSep = this.mxCkbMergeDelimiters.get_active();
    const bRemoveSpace = this.mxCkbRemoveSpace.get_active();
    this.mxTableBox.SetUniStrings(this.maPreviewLine, this.maFieldSeparators, this.mcTextSep, bMergeSep, bRemoveSpace);
  }

  private ColTypeHdl(): void {
    const nType = this.mxTableBox.GetSelColumnType();
    const nTypeCount = this.mxLbType.get_count();
    const bEmpty = nType === CSV_TYPE_MULTI;
    const bEnable = (0 <= nType && nType < nTypeCount) || bEmpty;

    this.mxLbType.set_sensitive(bEnable);

    if (bEmpty) this.mxLbType.set_active(-1);
    else if (bEnable) this.mxLbType.set_active(nType);
  }
}
