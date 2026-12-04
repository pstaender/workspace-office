// SPDX-License-Identifier: MPL-2.0
// @upstream sw/source/core/tox/txmsrt.cxx reduced
// @upstream sw/source/core/inc/txmsrt.hxx reduced
// The sort elements of an index (SwTOXSortTabBase and its kinds) and SwTOXInternational, which
// compares and capitalises their texts. Reduced: the comparison is the browser's collator for
// the index's language (Intl.Collator, case-insensitive unless the index is case sensitive)
// instead of i18npool's index entry supplier; the index key is the first letter without its
// accents, capitalised. Positions are node indices: an entry in a header, footer or footnote is
// not moved to its anchor in the body (GetBodyTextNode).
import { CH_TXTATR_BREAKWORD, type SwField } from '../../../inc/hintids.ts';
import type { SwTextNode } from '../../../inc/ndtxt.ts';
import { ConditionalExpandAuthIdentifier, SwAuthorityFieldType } from '../../../inc/authfld.ts';
import { FORM_ENTRY, FORM_PRIMARY_KEY, FORM_SECONDARY_KEY, SwTOIOptions } from '../../../inc/tox.ts';
import { ToxAuthorityField, ToxAuthorityType } from '../../../inc/toxe.ts';
import type { SwTextTOXMark } from '../doc/doctxm.ts';

export interface TextAndReading { sText: string; sReading: string }

export const TOXSortType = {
  TOX_SORT_INDEX: 0,
  TOX_SORT_CUSTOM: 1,
  TOX_SORT_CONTENT: 2,
  TOX_SORT_PARA: 3,
  TOX_SORT_TABLE: 4,
  TOX_SORT_AUTHORITY: 5,
} as const;
export type TOXSortType = (typeof TOXSortType)[keyof typeof TOXSortType];

/** SwTOXSource: where an entry comes from, and whether it is a main entry there. */
export interface SwTOXSource { pNd: SwTextNode; nPos: number; bMainEntry: boolean }

/** The paragraph's text without the placeholder characters of fields and anchors. */
export const ExpandText = (pNd: SwTextNode, nStart = 0, nEnd = pNd.Len()): string => pNd.GetText().slice(nStart, nEnd).split(CH_TXTATR_BREAKWORD).join('');

/** SwTOXInternational: comparing, capitalising and grouping index texts in the index's language. */
export class SwTOXInternational {
  m_eLang: string;
  m_nOptions: number;
  private m_aCollator: Intl.Collator;

  constructor(nLang: string, nOpt: number) {
    this.m_eLang = nLang;
    this.m_nOptions = nOpt;
    // SW_COLLATOR_IGNORES (case, kana and width) unless the index is case sensitive.
    this.m_aCollator = new Intl.Collator(nLang || undefined, { sensitivity: nOpt & SwTOIOptions.CaseSensitive ? 'variant' : 'accent', numeric: false });
  }

  ToUpper(rStr: string, nPos: number): string { return rStr.slice(nPos, nPos + 1).toLocaleUpperCase(this.m_eLang || undefined); }
  IsNumeric(rStr: string): boolean { return /^\d+$/.test(rStr); }

  Compare(rTaR1: TextAndReading, rTaR2: TextAndReading): number {
    // IndexEntrySupplier::compareIndexEntry: the readings when there are, else the texts.
    const a = rTaR1.sReading || rTaR1.sText, b = rTaR2.sReading || rTaR2.sText;
    const n = this.m_aCollator.compare(a, b);
    return n < 0 ? -1 : n > 0 ? 1 : 0;
  }
  IsEqual(rTaR1: TextAndReading, rTaR2: TextAndReading): boolean { return this.Compare(rTaR1, rTaR2) === 0; }
  IsLess(rTaR1: TextAndReading, rTaR2: TextAndReading): boolean { return this.Compare(rTaR1, rTaR2) === -1; }

  /** IndexEntrySupplier::getIndexKey: the letter the entry is listed under. */
  GetIndexKey(rTaR: TextAndReading): string {
    const c = [...(rTaR.sReading || rTaR.sText)][0] ?? '';
    return c.normalize('NFD').replace(/\p{M}/gu, '').toLocaleUpperCase(this.m_eLang || undefined);
  }

  /** LocaleData's FollowPageWord: " f." or " ff." (English), "f." or "ff." (German). */
  GetFollowingText(bMorePages: boolean): string {
    const space = this.m_eLang.startsWith('de') ? '' : ' ';
    return space + (bMorePages ? 'ff.' : 'f.');
  }
}

/** SwTOXSortTabBase: an entry of an index, before it is a paragraph. */
export abstract class SwTOXSortTabBase {
  aTOXSources: SwTOXSource[] = [];
  pTOXNd: SwTextNode | null = null;
  pTextMark: SwTextTOXMark | null;
  pTOXIntl: SwTOXInternational;
  nPos = 0;
  nCntPos = 0;
  nType: TOXSortType;
  static nOpt = 0;
  private m_aSort: TextAndReading | null = null;

  constructor(nTyp: TOXSortType, pNd: SwTextNode | null, pMark: SwTextTOXMark | null, pInter: SwTOXInternational) {
    this.nType = nTyp;
    this.pTextMark = pMark;
    this.pTOXIntl = pInter;
    if (!pNd) return;
    const n = pMark ? pMark.nStart : 0;
    this.aTOXSources.push({ pNd, nPos: n, bMainEntry: !!pMark?.pMark.IsMainEntry() });
    this.nPos = pNd.GetIndex();
    if (nTyp === TOXSortType.TOX_SORT_CONTENT || nTyp === TOXSortType.TOX_SORT_PARA || nTyp === TOXSortType.TOX_SORT_TABLE) this.nCntPos = n;
  }

  abstract GetLevel(): number;
  protected abstract GetText_Impl(): TextAndReading;

  GetText(): TextAndReading {
    if (!this.m_aSort) this.m_aSort = this.GetText_Impl();
    return this.m_aSort;
  }

  static GetOptions(): number { return SwTOXSortTabBase.nOpt; }

  /** SwTOXSortTabBase::FillText: the text the entry shows for a field of the form. */
  FillText(_nAuthField?: number): string { return this.GetText().sText; }

  equivalent(rCmp: SwTOXSortTabBase): boolean {
    let bRet = this.nPos === rCmp.nPos && this.nCntPos === rCmp.nCntPos
      && (!this.aTOXSources[0] || !rCmp.aTOXSources[0] || this.aTOXSources[0].pNd === rCmp.aTOXSources[0].pNd);
    if (TOXSortType.TOX_SORT_CONTENT === this.nType) {
      bRet = bRet && !!this.pTextMark && !!rCmp.pTextMark && this.pTextMark.nStart === rCmp.pTextMark.nStart;
      if (bRet) {
        // Both pointers exist -> compare text
        // else -> compare AlternativeText
        bRet = this.pTextMark!.pMark.IsAlternativeText() === rCmp.pTextMark!.pMark.IsAlternativeText() && this.pTOXIntl.IsEqual(this.GetText(), rCmp.GetText());
      }
    }
    return bRet;
  }

  sort_lt(rCmp: SwTOXSortTabBase): boolean {
    if (this.nPos < rCmp.nPos) return true;
    if (this.nPos === rCmp.nPos) {
      if (this.nCntPos < rCmp.nCntPos) return true;
      if (this.nCntPos === rCmp.nCntPos) {
        const pFirst = this.aTOXSources[0]?.pNd, pNext = rCmp.aTOXSources[0]?.pNd;
        if (pFirst && pFirst === pNext && TOXSortType.TOX_SORT_CONTENT === this.nType && this.pTextMark && rCmp.pTextMark) {
          if (this.pTextMark.nStart < rCmp.pTextMark.nStart) return true;
          if (this.pTextMark.nStart === rCmp.pTextMark.nStart) {
            const bEnd = !this.pTextMark.pMark.IsAlternativeText(), bEndCmp = !rCmp.pTextMark.pMark.IsAlternativeText();
            if (bEnd === bEndCmp) return this.pTOXIntl.IsLess(this.GetText(), rCmp.GetText());
            if (bEnd && !bEndCmp) return true;
          }
        }
      }
    }
    return false;
  }
}

/** SwTOXIndex: an entry, or with keys as separate entries one of its keys, of an alphabetical index. */
export class SwTOXIndex extends SwTOXSortTabBase {
  nKeyLevel: number;
  constructor(rNd: SwTextNode, pMark: SwTextTOXMark, nOptions: number, nKyLevel: number, rIntl: SwTOXInternational) {
    super(TOXSortType.TOX_SORT_INDEX, rNd, pMark, rIntl);
    this.nKeyLevel = nKyLevel;
    this.nPos = rNd.GetIndex();
    SwTOXSortTabBase.nOpt = nOptions;
  }

  // Compare keywords. Only relates to the text.
  override equivalent(rCmp: SwTOXSortTabBase): boolean {
    // Respect case taking dependencies into account
    if (this.GetLevel() !== rCmp.GetLevel() || this.nKeyLevel !== (rCmp as SwTOXIndex).nKeyLevel) return false;
    let bRet = this.pTOXIntl.IsEqual(this.GetText(), rCmp.GetText());
    // If we don't summarize we need to evaluate the Pos
    if (bRet && !(SwTOXSortTabBase.GetOptions() & SwTOIOptions.SameEntry)) bRet = this.nPos === rCmp.nPos;
    return bRet;
  }

  // operator, only depends on the text
  override sort_lt(rCmpBase: SwTOXSortTabBase): boolean {
    const aMyTaR = this.GetText(), aOtherTaR = rCmpBase.GetText();
    let bRet = this.GetLevel() === rCmpBase.GetLevel() && this.pTOXIntl.IsLess(aMyTaR, aOtherTaR);
    // If we don't summarize we need to evaluate the Pos
    if (!bRet && !(SwTOXSortTabBase.GetOptions() & SwTOIOptions.SameEntry)) bRet = this.pTOXIntl.IsEqual(aMyTaR, aOtherTaR) && this.nPos < rCmpBase.nPos;
    return bRet;
  }

  // The keyword itself
  protected GetText_Impl(): TextAndReading {
    const rTOXMark = this.pTextMark!.pMark;
    const aRet: TextAndReading = { sText: '', sReading: '' };
    switch (this.nKeyLevel) {
      case FORM_PRIMARY_KEY: aRet.sText = rTOXMark.GetPrimaryKey(); aRet.sReading = rTOXMark.GetPrimaryKeyReading(); break;
      case FORM_SECONDARY_KEY: aRet.sText = rTOXMark.GetSecondaryKey(); aRet.sReading = rTOXMark.GetSecondaryKeyReading(); break;
      case FORM_ENTRY: aRet.sText = rTOXMark.GetText(this.pTextMark!.pTextNd.GetText(), this.pTextMark!.nStart, this.pTextMark!.nEnd); aRet.sReading = rTOXMark.GetTextReading(); break;
    }
    // if SwTOIOptions::InitialCaps is set, first character is to be capitalized
    if (SwTOIOptions.InitialCaps & SwTOXSortTabBase.nOpt && aRet.sText) aRet.sText = this.pTOXIntl.ToUpper(aRet.sText, 0) + aRet.sText.slice(1);
    return aRet;
  }

  GetLevel(): number {
    let nForm = FORM_PRIMARY_KEY;
    const m = this.pTextMark!.pMark;
    if (!(SwTOXSortTabBase.GetOptions() & SwTOIOptions.KeyAsEntry) && m.GetPrimaryKey()) {
      nForm = FORM_SECONDARY_KEY;
      if (m.GetSecondaryKey()) nForm = FORM_ENTRY;
    }
    return nForm;
  }
}

/** SwTOXCustom: a key or an alphabetical delimiter, which has no source. */
export class SwTOXCustom extends SwTOXSortTabBase {
  m_aKey: TextAndReading;
  nLev: number;
  constructor(aKey: TextAndReading, nLevel: number, rIntl: SwTOXInternational) {
    super(TOXSortType.TOX_SORT_CUSTOM, null, null, rIntl);
    this.m_aKey = aKey;
    this.nLev = nLevel;
  }
  override equivalent(rCmpBase: SwTOXSortTabBase): boolean {
    return this.GetLevel() === rCmpBase.GetLevel() && this.pTOXIntl.IsEqual(this.GetText(), rCmpBase.GetText());
  }
  override sort_lt(rCmpBase: SwTOXSortTabBase): boolean {
    return this.GetLevel() <= rCmpBase.GetLevel() && this.pTOXIntl.IsLess(this.GetText(), rCmpBase.GetText());
  }
  GetLevel(): number { return this.nLev; }
  protected GetText_Impl(): TextAndReading { return this.m_aKey; }
}

/** SwTOXContent: an entry of a table of contents or user-defined index from an index mark. */
export class SwTOXContent extends SwTOXSortTabBase {
  constructor(rNd: SwTextNode, pMark: SwTextTOXMark, rIntl: SwTOXInternational) {
    super(TOXSortType.TOX_SORT_CONTENT, rNd, pMark, rIntl);
  }
  protected GetText_Impl(): TextAndReading {
    const m = this.pTextMark!;
    if (!m.pMark.IsAlternativeText()) return { sText: ExpandText(m.pTextNd, m.nStart, m.nEnd), sReading: m.pMark.GetTextReading() };
    return { sText: m.pMark.GetAlternativeText(), sReading: '' };
  }
  // The level for displaying it
  GetLevel(): number { return this.pTextMark!.pMark.GetLevel(); }
}

/** SwTOXPara: an entry from a paragraph (its outline level). */
export class SwTOXPara extends SwTOXSortTabBase {
  m_nLevel: number;
  constructor(rNd: SwTextNode, nLevel: number, rIntl: SwTOXInternational) {
    super(TOXSortType.TOX_SORT_PARA, rNd, null, rIntl);
    this.m_nLevel = nLevel;
  }
  protected GetText_Impl(): TextAndReading { return { sText: ExpandText(this.aTOXSources[0]!.pNd).trim(), sReading: '' }; }
  GetLevel(): number { return this.m_nLevel; }
}

/** SwTOXAuthority: an entry of a bibliography, from a citation. */
export class SwTOXAuthority extends SwTOXSortTabBase {
  m_rField: SwField;
  m_pType: SwAuthorityFieldType;
  constructor(rNd: SwTextNode, nCntPos: number, rField: SwField, pType: SwAuthorityFieldType, rIntl: SwTOXInternational) {
    super(TOXSortType.TOX_SORT_AUTHORITY, rNd, null, rIntl);
    this.m_rField = rField;
    this.m_pType = pType;
    this.nCntPos = nCntPos;
  }

  private FieldText(e: ToxAuthorityField): string { return this.m_rField.m_xAuthEntry?.GetAuthorField(e) ?? ''; }

  GetLevel(): number {
    const sText = this.FieldText(ToxAuthorityField.AUTH_FIELD_AUTHORITY_TYPE);
    //#i18655# the level '0' is the heading level therefore the values are incremented here
    let nRet = 1;
    if (this.pTOXIntl.IsNumeric(sText)) nRet = parseInt(sText, 10) + 1;
    //illegal values are also set to 'ARTICLE' as non-numeric values are
    if (nRet > ToxAuthorityType.AUTH_TYPE_END) nRet = 1;
    return nRet;
  }

  protected GetText_Impl(): TextAndReading { return { sText: ConditionalExpandAuthIdentifier(this.m_rField, this.m_pType), sReading: '' }; }

  /** SwTOXAuthority::GetText: one field of the entry; the identifier without the brackets. */
  GetFieldText(nAuthField: number): string {
    if (ToxAuthorityField.AUTH_FIELD_IDENTIFIER === nAuthField) {
      let sText = this.GetText().sText;
      let cChar = this.m_pType.GetPrefix();
      if (cChar && cChar !== ' ') sText = sText.slice(1);
      cChar = this.m_pType.GetSuffix();
      if (cChar && cChar !== ' ') sText = sText.slice(0, -1);
      return sText;
    }
    if (ToxAuthorityField.AUTH_FIELD_AUTHORITY_TYPE === nAuthField) {
      const nLevel = this.GetLevel();
      return nLevel > 0 ? SwAuthorityFieldType.GetAuthTypeName((nLevel - 1) as ToxAuthorityType) : '';
    }
    return this.FieldText(nAuthField as ToxAuthorityField);
  }

  override FillText(nAuthField: number = ToxAuthorityField.AUTH_FIELD_IDENTIFIER): string {
    const aText = this.GetFieldText(nAuthField);
    return nAuthField === ToxAuthorityField.AUTH_FIELD_URL ? GetSourceURL(aText) : aText;
  }

  override equivalent(rCmp: SwTOXSortTabBase): boolean {
    if (this.nType !== rCmp.nType) return false;
    // Compare our SwAuthEntry and rCmp's SwAuthEntry, but the URL is considered equivalent, as long
    // as it only differs in a page number, as that's still the same source.
    const pThis = this.m_rField.m_xAuthEntry, pOther = (rCmp as SwTOXAuthority).m_rField.m_xAuthEntry;
    if (pThis === pOther) return true;
    if (!pThis || !pOther) return false;
    for (let i = 0; i < ToxAuthorityField.AUTH_FIELD_END; ++i) {
      const eField = i as ToxAuthorityField;
      if (eField === ToxAuthorityField.AUTH_FIELD_URL) {
        if (GetSourceURL(pThis.GetAuthorField(eField)) !== GetSourceURL(pOther.GetAuthorField(eField))) return false;
        continue;
      }
      if (pThis.GetAuthorField(eField) !== pOther.GetAuthorField(eField)) return false;
    }
    return true;
  }

  override sort_lt(rBase: SwTOXSortTabBase): boolean {
    let bRet = false;
    if (this.m_pType.IsSortByDocument()) bRet = super.sort_lt(rBase);
    else {
      const pCmp = rBase as SwTOXAuthority;
      for (let i = 0; i < this.m_pType.GetSortKeyCount(); i++) {
        const pKey = this.m_pType.GetSortKey(i)!;
        const nComp = this.pTOXIntl.Compare({ sText: this.FieldText(pKey.eField), sReading: '' }, { sText: pCmp.FieldText(pKey.eField), sReading: '' });
        if (nComp) { bRet = (-1 === nComp) === pKey.bSortAscending; break; }
      }
    }
    return bRet;
  }
}

/** SwTOXAuthority::GetSourceURL: the URL without its page fragment. */
export function GetSourceURL(rText: string): string {
  const i = rText.indexOf('#page=');
  return i < 0 ? rText : rText.slice(0, i);
}
