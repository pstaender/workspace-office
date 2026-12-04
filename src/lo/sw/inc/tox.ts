// SPDX-License-Identifier: MPL-2.0
// @upstream sw/inc/tox.hxx partial
// @upstream sw/source/core/tox/tox.cxx partial
// @upstream sw/source/core/txtnode/atrtox.cxx reduced
// SwTOXMark and SwTOXType: the entries of a table of contents, alphabetical index or user-defined
// index, and the index types they belong to. Reduced: a mark is not an SfxPoolItem listening to
// its type; it is an immutable value on the text it marks (RES_TXTATR_TOXMARK), so undo snapshots
// can share it, and changing a mark replaces it. A mark with an alternative text sits on a
// placeholder character (SwTextTOXMark::HasDummyChar; CH_TXTATR_BREAKWORD here, CH_TXTATR_INWORD
// upstream); a mark without one covers the runs of its text, within one paragraph.
// SwTOXBase, reduced: an index's settings, kept by the document per index id (the index is the
// paragraphs carrying RES_PARATR_TOX_ID); its form is SwForm's default, not editable.
import { TOXTypes } from './toxe.ts';

/** Where a table of contents or user-defined index takes its entries from (SwTOXElement, flags). */
export const SwTOXElement = {
  NONE: 0x0000,
  Mark: 0x0001,
  OutlineLevel: 0x0002,
  Template: 0x0004,
  Ole: 0x0008,
  Table: 0x0010,
  Graphic: 0x0020,
  Frame: 0x0040,
  Sequence: 0x0080,
  TableLeader: 0x0100,
  TableInToc: 0x0200,
  Bookmark: 0x0400,
  Newline: 0x0800,
  ParagraphOutlineLevel: 0x1000,
} as const;

/** The options of an alphabetical index (SwTOIOptions, flags). */
export const SwTOIOptions = {
  NONE: 0x00,
  SameEntry: 0x01,
  FF: 0x02,
  CaseSensitive: 0x04,
  KeyAsEntry: 0x08,
  AlphaDelimiter: 0x10,
  Dash: 0x20,
  InitialCaps: 0x40,
} as const;

/** SwForm's levels: the title, and for an alphabetical index the delimiter, the keys and the entry. */
export const FORM_TITLE = 0;
export const FORM_ALPHA_DELIMITER = 1;
export const FORM_PRIMARY_KEY = 2;
export const FORM_SECONDARY_KEY = 3;
export const FORM_ENTRY = 4;

/** SwTOXBase, reduced: the settings of an index. */
export interface SwTOXBase {
  /** The index type; a table of contents when not given (documents from before the other types). */
  eType?: TOXTypes;
  /** The SwTOXType's name of a user-defined index ("User-Defined" unless another type was made). */
  sTypeName?: string;
  title: string;
  /** m_nLevel: the outline levels evaluated (table of contents, user-defined index). */
  levels: number;
  /** m_nCreateType: what the entries come from (SwTOXElement). */
  nCreateType?: number;
  /** m_nOptions: alphabetical index options (SwTOIOptions). */
  nOptions?: number;
  /** SwForm::IsCommaSeparated: an alphabetical index's entries of a key in one paragraph. */
  bCommaSeparated?: boolean;
  /** m_sMainEntryCharStyle: the character style of the page numbers of main entries. */
  sMainEntryCharStyle?: string;
  /** m_bFromChapter: only entries of the index's own chapter. */
  bFromChapter?: boolean;
}

/** SwTOXBase's defaults for a new index of the type (SwTOXMgr::UpdateOrInsertTOX, SwForm). */
export function DefaultTOXBase(eType: TOXTypes): SwTOXBase {
  switch (eType) {
    case TOXTypes.TOX_INDEX:
      return { eType, title: 'Alphabetical Index', levels: 3, nCreateType: SwTOXElement.Mark, nOptions: SwTOIOptions.SameEntry | SwTOIOptions.FF | SwTOIOptions.CaseSensitive, sMainEntryCharStyle: 'Main Index Entry' };
    case TOXTypes.TOX_USER:
      return { eType, sTypeName: 'User-Defined', title: 'User-Defined Index', levels: 10, nCreateType: SwTOXElement.Mark };
    case TOXTypes.TOX_AUTHORITIES:
      return { eType, title: 'Bibliography', levels: 1, nCreateType: SwTOXElement.NONE };
    default:
      return { eType: TOXTypes.TOX_CONTENT, title: 'Table of Contents', levels: 10, nCreateType: SwTOXElement.OutlineLevel | SwTOXElement.Mark };
  }
}

/** The type of an index's settings, a table of contents when unset. */
export const GetTOXBaseType = (b: SwTOXBase | undefined): TOXTypes => b?.eType ?? TOXTypes.TOX_CONTENT;

/** Index types (SwTOXType): the type of index and its name; user-defined indexes are told apart by name. */
export class SwTOXType {
  m_aName: string;
  m_eType: TOXTypes;
  constructor(eTyp: TOXTypes, aName: string) {
    this.m_aName = aName;
    this.m_eType = eTyp;
  }
  GetTypeName(): string { return this.m_aName; }
  GetType(): TOXTypes { return this.m_eType; }
}

/** SwDoc::SwDoc (docnew.cxx): the index types every document has, with their ShellResource names. */
export function DefaultTOXTypes(): SwTOXType[] {
  return [
    new SwTOXType(TOXTypes.TOX_CONTENT, 'Table of Contents'),
    new SwTOXType(TOXTypes.TOX_INDEX, 'Alphabetical Index'),
    new SwTOXType(TOXTypes.TOX_USER, 'User-Defined'),
  ];
}

/** Entry of content index, alphabetical index or user defined index */
export class SwTOXMark {
  m_pType: SwTOXType;
  m_aAltText = ''; // Text of caption is different.
  m_aPrimaryKey = '';
  m_aSecondaryKey = '';
  // three more strings for phonetic sorting
  m_aTextReading = '';
  m_aPrimaryKeyReading = '';
  m_aSecondaryKeyReading = '';
  m_nLevel = 0;
  m_bAutoGenerated = false; // generated using a concordance file
  m_bMainEntry = false; // main entry emphasized by character style

  constructor(pTyp: SwTOXType, rCopy?: SwTOXMark) {
    this.m_pType = pTyp;
    if (rCopy) {
      this.m_aPrimaryKey = rCopy.m_aPrimaryKey;
      this.m_aSecondaryKey = rCopy.m_aSecondaryKey;
      this.m_aTextReading = rCopy.m_aTextReading;
      this.m_aPrimaryKeyReading = rCopy.m_aPrimaryKeyReading;
      this.m_aSecondaryKeyReading = rCopy.m_aSecondaryKeyReading;
      this.m_nLevel = rCopy.m_nLevel;
      this.m_bAutoGenerated = rCopy.m_bAutoGenerated;
      this.m_bMainEntry = rCopy.m_bMainEntry;
      // Copy AlternativString
      this.m_aAltText = rCopy.m_aAltText;
    }
  }

  /** SwTOXMark( const SwTOXMark& rCopy ): changing a mark replaces it with a changed copy. */
  Clone(): SwTOXMark { return new SwTOXMark(this.m_pType, this); }

  /**
   * The alternative text, or the text the mark covers: [nStart, nEnd) of its paragraph's text
   * (SwTextNode::GetExpandText, here without the placeholder characters of fields).
   */
  GetText(rText?: string, nStart = 0, nEnd = 0): string {
    if (this.m_aAltText) return this.m_aAltText;
    if (rText !== undefined) return rText.slice(nStart, nEnd).replace(/\u0001/g, '');
    return '';
  }

  IsAlternativeText(): boolean { return this.m_aAltText.length > 0; }
  GetAlternativeText(): string { return this.m_aAltText; }
  SetAlternativeText(rAlt: string): void { this.m_aAltText = rAlt; }
  // content or user defined index
  SetLevel(nLevel: number): void { this.m_nLevel = nLevel; }
  GetLevel(): number { return this.m_nLevel; }
  // for alphabetical index only
  SetPrimaryKey(rStr: string): void { this.m_aPrimaryKey = rStr; }
  SetSecondaryKey(rStr: string): void { this.m_aSecondaryKey = rStr; }
  SetTextReading(rStr: string): void { this.m_aTextReading = rStr; }
  SetPrimaryKeyReading(rStr: string): void { this.m_aPrimaryKeyReading = rStr; }
  SetSecondaryKeyReading(rStr: string): void { this.m_aSecondaryKeyReading = rStr; }
  GetPrimaryKey(): string { return this.m_aPrimaryKey; }
  GetSecondaryKey(): string { return this.m_aSecondaryKey; }
  GetTextReading(): string { return this.m_aTextReading; }
  GetPrimaryKeyReading(): string { return this.m_aPrimaryKeyReading; }
  GetSecondaryKeyReading(): string { return this.m_aSecondaryKeyReading; }
  IsAutoGenerated(): boolean { return this.m_bAutoGenerated; }
  SetAutoGenerated(bSet: boolean): void { this.m_bAutoGenerated = bSet; }
  IsMainEntry(): boolean { return this.m_bMainEntry; }
  SetMainEntry(bSet: boolean): void { this.m_bMainEntry = bSet; }
  GetTOXType(): SwTOXType { return this.m_pType; }
}
