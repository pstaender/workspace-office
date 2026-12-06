// SPDX-License-Identifier: MPL-2.0
// @upstream formula/source/ui/dlg/funcpage.hxx reduced
// @upstream formula/source/ui/dlg/funcpage.cxx reduced
// FuncPage: the Functions tab of the Function Wizard: the search, the category list (Last Used,
// Favorites, All, the categories) and the function list. The web shell renders the rows and
// calls the handlers. Reduced: the list is a tree of rows (a weld::TreeView upstream), there is no
// similarity search (utl::TextSearch::SimilaritySearch; the search finds substrings) and no help
// button; the links are callbacks.
import type { IFunctionCategory, IFunctionDescription, IFunctionManager } from './FormulaHelper.ts';

// include/formula/IFunctionDescription.hxx
export const LRU_CATEGORY = 0;
export const FAVOURITES_CATEGORY = 1;
export const ALL_CATEGORY = 2;

/** The function manager with the parts the Functions tab adds (IFunctionManager). */
export interface IFunctionManagerFull extends IFunctionManager {
  Get(nFIndex: number): IFunctionDescription | null;
  fillLastRecentlyUsedFunctions(rLastRUFunctions: (IFunctionDescription | null)[]): void;
  fillFavouriteFunctions(rFavouriteFunctions: Set<number>): void;
  getFunctionIndex(pDesc: IFunctionDescription | null): number;
}

/** A row of the function list: a category (with its functions, when the list is a tree) or a function. */
export interface FuncPageRow {
  aText: string;
  pDesc: IFunctionDescription | null;
  aChildren: FuncPageRow[] | null;
  bExpanded: boolean;
}

/** The category list's own entries; the categories follow. */
export const STR_CATEGORIES = ['Last Used', 'Favorites', 'All'] as const;

export class FuncPage {
  private readonly m_pFunctionManager: IFunctionManagerFull;
  private readonly aLRUList: (IFunctionDescription | null)[] = [];
  private aFavouritesList = new Set<number>();
  // tdf#104487 - remember last used function category - set default to All category
  static m_nRememberedFunctionCategory = ALL_CATEGORY;

  /** The category list (m_xLbCategory): its entries and the active one. */
  readonly maCategoryNames: string[] = [];
  private readonly maCategories: (IFunctionCategory | null)[] = [null, null, null];
  mnCategory = ALL_CATEGORY;
  /** The search (m_xLbFunctionSearchString). */
  maSearch = '';
  /** The function list (m_xLbFunction): its rows and the selected one. */
  maRows: FuncPageRow[] = [];
  mpSelected: FuncPageRow | null = null;
  /** The rows of the categories in the list (mCategories). */
  private mCategories = new Map<string, FuncPageRow>();

  aDoubleClickLink: () => void = () => {};
  aSelectionLink: () => void = () => {};
  /** Whether the page is shown (IsVisible). */
  mbVisible = true;

  constructor(_pFunctionManager: IFunctionManagerFull) {
    this.m_pFunctionManager = _pFunctionManager;
    this.maCategoryNames.push(...STR_CATEGORIES);

    this.m_pFunctionManager.fillLastRecentlyUsedFunctions(this.aLRUList);
    this.m_pFunctionManager.fillFavouriteFunctions(this.aFavouritesList);

    const nCategoryCount = this.m_pFunctionManager.getCount();
    for (let j = 0; j < nCategoryCount; ++j) {
      const pCategory = this.m_pFunctionManager.getCategory(j)!;
      this.maCategories.push(pCategory);
      this.maCategoryNames.push(pCategory.getName());
    }

    // tdf#104487 - remember last used function category
    this.mnCategory = FuncPage.m_nRememberedFunctionCategory;

    this.UpdateFunctionList(this.maSearch);
  }

  private FillCategoriesMap(aCategory: string, bFill: boolean): FuncPageRow | null {
    if (!bFill) return null;

    if (!this.mCategories.has(aCategory)) {
      const aRow: FuncPageRow = { aText: aCategory, pDesc: null, aChildren: [], bExpanded: false };
      this.mCategories.set(aCategory, aRow);
      this.maRows.push(aRow);
    }
    return this.mCategories.get(aCategory)!;
  }

  private insert(pParent: FuncPageRow | null, aText: string, pDesc: IFunctionDescription): void {
    const aRow: FuncPageRow = { aText, pDesc, aChildren: null, bExpanded: false };
    if (pParent) pParent.aChildren!.push(aRow);
    else this.maRows.push(aRow);
  }

  IsFavourite(nFIndex: number): boolean { return this.aFavouritesList.has(nFIndex); }

  UpdateFavouritesList(): boolean {
    const nFIndex = this.GetFuncIndex();
    if (nFIndex === 0) return false;

    if (this.IsFavourite(nFIndex)) this.aFavouritesList.delete(nFIndex);
    else this.aFavouritesList.add(nFIndex);

    return true;
  }

  private impl_addFunctions(_pCategory: IFunctionCategory, bFillCategories: boolean): void {
    const pCategoryIter = this.FillCategoriesMap(_pCategory.getName(), bFillCategories);

    const nCount = _pCategory.getCount();
    for (let i = 0; i < nCount; ++i) {
      const pDesc = _pCategory.getFunction(i)!;
      if (!pDesc.isHidden()) this.insert(pCategoryIter, pDesc.getFunctionName(), pDesc);
    }
  }

  /** The search's matches, in the order of their (here always equal) scores (sFuncScores). */
  private sFuncScores: [string, IFunctionDescription][] = [];

  private SearchFunction(rFuncName: string, rSearchString: string, pDesc: IFunctionDescription): void {
    if (!rFuncName.includes(rSearchString) && !rSearchString.includes(rFuncName)) return;

    this.sFuncScores.push([rFuncName, pDesc]);
  }

  //aStr is non-empty when user types in the search box to search some function
  UpdateFunctionList(aStr: string): void {
    this.maRows = [];
    this.mpSelected = null;
    this.mCategories.clear();
    this.sFuncScores = [];

    const nSelPos = this.mnCategory;
    const bCollapse = nSelPos === ALL_CATEGORY;
    const bFilter = aStr !== '';

    // tdf#104487 - remember last used function category
    FuncPage.m_nRememberedFunctionCategory = nSelPos;

    if (!bFilter || nSelPos === LRU_CATEGORY || nSelPos === FAVOURITES_CATEGORY) {
      const pCategory = this.maCategories[nSelPos] ?? null;

      if (nSelPos >= ALL_CATEGORY) {
        if (pCategory === null) {
          const nCount = this.m_pFunctionManager.getCount();
          for (let i = 0; i < nCount; ++i) this.impl_addFunctions(this.m_pFunctionManager.getCategory(i)!, bCollapse);
        } else this.impl_addFunctions(pCategory, false);
      } else if (nSelPos === LRU_CATEGORY) { // LRU-List
        for (const elem of this.aLRUList) {
          if (elem) // may be null if a function is no longer available
            this.insert(null, elem.getFunctionName(), elem);
        }
      } else { // Favourites-List
        for (const elem of this.aFavouritesList) {
          const pDesc = this.m_pFunctionManager.Get(elem);
          if (pDesc && !pDesc.isHidden()) this.insert(null, pDesc.getFunctionName(), pDesc);
        }
      }
    } else {
      const aSearchStr = aStr.toUpperCase();

      const nCategoryCount = this.m_pFunctionManager.getCount();
      // Category listbox holds additional entries for Last Used and All, so
      // the offset should be two but hard coded numbers are ugly...
      const nCategoryOffset = this.maCategoryNames.length - nCategoryCount;
      // If a real category (not Last Used or All) is selected, list only
      // functions of that category. Else list all, LRU is handled above.
      let nCatBeg = nSelPos === -1 ? -1 : nSelPos - nCategoryOffset;
      let nCatEnd: number;
      if (nCatBeg < 0) {
        nCatBeg = 0;
        nCatEnd = nCategoryCount;
      } else nCatEnd = nCatBeg + 1;
      for (let i = nCatBeg; i < nCatEnd; ++i) {
        const pCategory = this.m_pFunctionManager.getCategory(i)!;
        const nFunctionCount = pCategory.getCount();
        for (let j = 0; j < nFunctionCount; ++j) {
          const pDesc = pCategory.getFunction(j)!;
          const aFunction = pDesc.getFunctionName().toUpperCase();
          this.SearchFunction(aFunction, aSearchStr, pDesc);
        }
      }

      for (const [aFunction, pDesc] of this.sFuncScores) {
        if (!pDesc.isHidden()) {
          const aCategory = pDesc.getCategory()!.getName();
          const pCategory = this.FillCategoriesMap(aCategory, bCollapse);
          this.insert(pCategory, aFunction, pDesc);
        }
      }
    }

    // Ensure no function is selected so the Next button doesn't overwrite a
    // function that is not in the list with an arbitrary selected one.
    this.mpSelected = null;

    if (bCollapse && bFilter) {
      for (const category of this.mCategories.values()) category.bExpanded = true;
    }

    if (this.mbVisible) this.SelTreeViewHdl();
  }

  /** SelComboBoxHdl: another category. */
  SetCategoryByUser(nCategory: number): void {
    this.mnCategory = nCategory;
    if (this.mnCategory === LRU_CATEGORY || this.mnCategory === FAVOURITES_CATEGORY) this.maSearch = '';
    this.UpdateFunctionList(this.maSearch);
  }

  /** ModifyHdl: the search changed. */
  SetSearchByUser(aStr: string): void {
    this.maSearch = aStr;
    if (this.mnCategory === LRU_CATEGORY || this.mnCategory === FAVOURITES_CATEGORY) this.mnCategory = ALL_CATEGORY;
    this.UpdateFunctionList(this.maSearch);
  }

  /** SelTreeViewHdl: a row was selected. */
  SelectRow(pRow: FuncPageRow | null): void {
    this.mpSelected = pRow;
    this.SelTreeViewHdl();
  }

  private SelTreeViewHdl(): void {
    this.aSelectionLink();
  }

  /** DblClkHdl: a category row opens or closes, a function is inserted. */
  DblClkHdl(): void {
    const pRow = this.mpSelected;
    if (pRow && pRow.aChildren) {
      pRow.bExpanded = !pRow.bExpanded;
      return;
    }

    this.maSearch = '';
    this.aDoubleClickLink();
  }

  SetCategory(nCat: number): void {
    // tdf#104487 - remember last used function category
    FuncPage.m_nRememberedFunctionCategory = nCat;
    this.mnCategory = nCat;
    this.UpdateFunctionList('');
  }

  /** The rows of the list as shown: the functions of open categories follow their category. */
  VisibleRows(): FuncPageRow[] {
    const a: FuncPageRow[] = [];
    for (const r of this.maRows) {
      a.push(r);
      if (r.aChildren && r.bExpanded) a.push(...r.aChildren);
    }
    return a;
  }

  GetFuncPos(_pFunc: IFunctionDescription | null): number {
    return this.VisibleRows().findIndex((r) => r.pDesc === _pFunc);
  }

  SetFunction(nFunc: number): void {
    if (nFunc === -1) this.mpSelected = null;
    else this.mpSelected = this.VisibleRows()[nFunc] ?? null;
  }

  GetFunction(): number {
    return this.mpSelected ? this.VisibleRows().indexOf(this.mpSelected) : -1;
  }

  GetFuncIndex(): number {
    return this.m_pFunctionManager.getFunctionIndex(this.GetFuncDesc());
  }

  GetFuncDesc(): IFunctionDescription | null {
    if (!this.mpSelected) return null;

    // not pretty, but hopefully rare
    return this.mpSelected.pDesc;
  }

  GetSelFunctionName(): string { return this.mpSelected?.aText ?? ''; }

  GetCategory(): number { return this.mnCategory; }

  GetCategoryEntryCount(): number { return this.maCategoryNames.length; }

  static GetRememeberdFunctionCategory(): number { return FuncPage.m_nRememberedFunctionCategory; }
}
