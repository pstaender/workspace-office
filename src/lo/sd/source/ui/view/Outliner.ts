// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/Outliner.cxx reduced
// @upstream sd/source/ui/view/OutlinerIterator.cxx reduced
// SdOutliner's search through the text objects of a presentation: the iterator's order (all
// slides, then all notes pages), the search on from a position, and the wrap around at the end of
// the document. Reduced: a search is a function of the document and the position it starts from
// instead of an outliner that is moved from object to object, and the application shows the match
// and replaces it. Left out: master pages and handouts, vector graphics (PDF images), the search
// in the marked objects only, find all, and the spelling and conversion modes.
import { ImpSearch, type FoundSelection, type SearchItem } from '../../../../editeng/source/editeng/impedit4.ts';
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { SdrTableObj } from '../../../../svx/source/table/svdotable.ts';
import type { CellPos } from '../../../../svx/source/table/tablemodel.ts';
import { PageKind } from '../../../inc/pres.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';

/** The iterator's position (sd::outliner::IteratorPosition). */
export interface IteratorPosition { ePageKind: PageKind; nPageIndex: number; nObj: number; /** The object's places in the groups around it, and a table's cell (upstream: the object and mnText). */ aPath?: number[]; aCell?: CellPos; pObj: SdrObject }

/** Whether the object at a position has a text to search (lclIsValidTextObject). */
const lclIsValidTextObject = (pObj: SdrObject): boolean => pObj.IsTextObj() && pObj.HasText() && !pObj.IsEmptyPresObj();

/** The text objects of the document in the order the iterator goes through them. */
export function CreateDocumentIterator(pDocument: SdDrawDocument, bValid: (pObj: SdrObject) => boolean = lclIsValidTextObject): IteratorPosition[] {
  const out: IteratorPosition[] = [];
  for (const ePageKind of [PageKind.Standard, PageKind.Notes]) {
    for (let nPageIndex = 0; nPageIndex < pDocument.GetSdPageCount(ePageKind); nPageIndex++) {
      const pPage = pDocument.GetSdPage(nPageIndex, ePageKind)!;
      let nObj = 0;
      // (SdrIterMode::DeepNoGroups; a table's texts are its cells')
      const walk = (pObj: SdrObject, aPath: number[]): void => {
        const pSub = pObj.GetSubList(), aPos = { ePageKind, nPageIndex, nObj, ...(aPath.length ? { aPath } : {}) };
        if (pSub) [...pSub].forEach((o, i) => walk(o, [...aPath, i]));
        else if (pObj instanceof SdrTableObj) pObj.getTable().getRows().forEach((r, mnRow) => r.maCells.forEach((x, mnCol) => { if (!x.isMerged() && bValid(x)) out.push({ ...aPos, aCell: { mnCol, mnRow }, pObj: x }); }));
        else if (bValid(pObj)) out.push({ ...aPos, pObj });
      };
      for (const pObj of pPage) { walk(pObj, []); nObj++; }
    }
  }
  return out;
}

type ObjectPlace = Pick<IteratorPosition, 'ePageKind' | 'nPageIndex' | 'aPath' | 'aCell'> & { nObj?: number };
/** Whether two positions are the same text's. */
export const IsSameObject = (a: ObjectPlace, b: ObjectPlace): boolean => a.ePageKind === b.ePageKind && a.nPageIndex === b.nPageIndex && a.nObj === b.nObj
  && (a.aPath ?? []).join() === (b.aPath ?? []).join() && a.aCell?.mnCol === b.aCell?.mnCol && a.aCell?.mnRow === b.aCell?.mnRow;

/** Where a search starts: in an object's text behind (or before) a selection, or at a slide. */
export interface SearchStart { ePageKind: PageKind; nPageIndex: number; nObj?: number; aPath?: number[]; aCell?: CellPos; aSelection?: FoundSelection }
export interface SearchResult { aPosition: IteratorPosition; aSelection: FoundSelection; /** The search went on at the document's other end (SearchLabel::End, SearchLabel::Start). */ bWrapped: boolean }

/** SearchAndReplaceOnce's search for the next match; fnText gives an object's paragraphs (an edited text is not in its object yet). */
export function SearchOnce(pDocument: SdDrawDocument, pSearchItem: SearchItem, rStart: SearchStart, fnText: (rPos: IteratorPosition) => readonly string[]): SearchResult | null {
  // the object searched from is there even when its text is still empty in the model
  const aObjects = CreateDocumentIterator(pDocument, (o) => o.IsTextObj()).filter((p) => IsSameObject(p, rStart) || lclIsValidTextObject(p.pObj));
  if (!aObjects.length) return null;
  const bBack = !!pSearchItem.bBackward;
  const order = (p: { ePageKind: PageKind; nPageIndex: number }): number => (p.ePageKind === PageKind.Notes ? 1e6 : 0) + p.nPageIndex;
  const nAt = rStart.nObj === undefined ? -1 : aObjects.findIndex((p) => IsSameObject(p, rStart));
  const search = (p: IteratorPosition, bFrom: boolean): SearchResult | null => {
    const aParas = fnText(p);
    const s = bFrom ? rStart.aSelection : undefined;
    const aPam = s ? { nPara: s.nPara, nIndex: bBack ? s.nStart : s.nEnd } : bBack ? { nPara: aParas.length - 1, nIndex: aParas.at(-1)?.length ?? 0 } : { nPara: 0, nIndex: 0 };
    const aSelection = aParas.length ? ImpSearch(pSearchItem, aParas, aPam) : null;
    return aSelection && { aPosition: p, aSelection, bWrapped: false };
  };
  if (nAt >= 0) { const r = search(aObjects[nAt]!, true); if (r) return r; }
  // the first object to look at, then all of them, wrapping around to the object the search began in
  let nFirst = nAt >= 0 ? nAt + (bBack ? -1 : 1) : bBack ? aObjects.findLastIndex((p) => order(p) <= order(rStart)) : aObjects.findIndex((p) => order(p) >= order(rStart));
  if (nFirst < 0 && nAt < 0) nFirst = bBack ? -1 : aObjects.length;
  for (let k = 0; k < aObjects.length; k++) {
    const n = nFirst + (bBack ? -k : k);
    const r = search(aObjects[((n % aObjects.length) + aObjects.length) % aObjects.length]!, false);
    if (r) return { ...r, bWrapped: n < 0 || n >= aObjects.length };
  }
  return null;
}
