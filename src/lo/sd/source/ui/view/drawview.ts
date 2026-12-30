// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/drawview.cxx reduced
// DrawView::SetAttributes on a master page: attributes set on its title or outline go into the
// presentation styles (the outline's by level) instead of the text. Reduced to the choice of the
// styles and putting the items: bullets, tabs and the scaling of indents to the font are left out;
// other objects and slides take attributes through the web shell's text formatting.
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { PresObjKind } from '../../../inc/pres.ts';
import * as S from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SfxStyleFamily, type SdStyleItems, type SdStyleSheet } from '../../core/stlpool.ts';
import { SdResId } from '../app/sdmod.ts';

/** Whether an object is a master page's placeholder whose text shows presentation styles (IsPresObjSelected's kinds). */
export function IsStylePlaceholder(rPage: SdPage, pObj: SdrObject | null): boolean {
  if (!pObj || !rPage.IsMasterPage()) return false;
  const eKind = rPage.GetPresObjKind(pObj);
  return eKind === PresObjKind.Title || eKind === PresObjKind.Outline || eKind === PresObjKind.Text || eKind === PresObjKind.Notes;
}

/**
 * Puts items into the styles of a master page's placeholder: for a text edit those of the
 * paragraph levels aLevels (0 the first), for a marked object all: an outline's first level takes
 * the items, the levels below take them from it again. fnItems gives a style's items from those that apply.
 */
export function SetMasterAttributes(rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, aLevels: readonly number[] | null, fnItems: (rMerged: Readonly<SdStyleItems>, nLevel: number) => SdStyleItems, bRelative = false): void {
  const rPool = rDoc.GetStyleSheetPool();
  const eKind = rPage.GetPresObjKind(pObj);
  const bOutline = eKind === PresObjKind.Outline;
  const put = (pSheet: SdStyleSheet, nLevel: number): SdStyleItems => {
    const r = fnItems(rPool.GetResolvedItems(pSheet), nLevel);
    pSheet.PutItems(r);
    return r;
  };
  const aName = SdResId(bOutline ? S.STR_PSEUDOSHEET_OUTLINE : eKind === PresObjKind.Notes ? S.STR_PSEUDOSHEET_NOTES : S.STR_PSEUDOSHEET_TITLE);
  rDoc.BegUndo(SdResId(S.STR_UNDO_CHANGE_PRES_OBJECT).replace('$', aName));
  if (!bOutline) {
    const pSheet = rPage.GetStyleSheetForPresObj(eKind);
    if (pSheet) put(pSheet, 0);
  } else {
    const aLayout = rPage.GetLayoutName();
    const sheet = (n: number): SdStyleSheet | null => rPool.Find(`${aLayout} ${n + 1}`, SfxStyleFamily.Page);
    // (a relative change, as a larger font, applies to each level's own value)
    const aList = aLevels ?? (bRelative ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [0]);
    // the levels' values before any changes, as each takes its items from the level above
    const aItems = [...new Set(aList)].map((n) => { const p = sheet(n); return p ? { p, r: fnItems(rPool.GetResolvedItems(p), n) } : null; });
    for (const x of aItems) x?.p.PutItems(x.r);
    // Now iterate over all outline-StyleSheets: the following levels use the first's attributes
    if (!aLevels && !bRelative) {
      const aWhich = Object.keys(aItems[0]?.r ?? {}) as (keyof SdStyleItems)[];
      for (let n = 1; n < 9; n++) sheet(n)?.ClearItems(aWhich);
    }
  }
  rDoc.SetChanged();
  rDoc.EndUndo();
}
