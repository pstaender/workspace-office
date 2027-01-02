// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/navipi/content.cxx reduced
// @upstream sc/source/ui/inc/content.hxx reduced
//
// The Navigator's content (ScContentTree): the document's sheets, range names, database ranges,
// images, OLE objects, comments and drawing objects, and going to one of them
// (ContentDoubleClickHdl). Entries carry what they stand for (a range, a position, an object)
// instead of being looked up by their text or index again. Left out: linked areas (area links are
// not ported), the tree view itself (src/shell/ui/Navigator.tsx), other open documents, dragging
// entries into the sheet, the scenarios.
import type { ScAddress, ScRange, SCTAB } from '../../../inc/address.ts';
import { ScRange as Range } from '../../../inc/address.ts';
import { ScDrawLayer } from '../../core/data/drwlayer.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { NoteEntry, ScPostIt } from '../../core/data/postit.ts';
import { SdrObjKind, type SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { ScFollowMode } from '../view/viewdata.ts';
import type { ScTabView } from '../view/tabview.ts';

export const ScContentId = { ROOT: 0, TABLE: 1, RANGENAME: 2, DBAREA: 3, GRAPHIC: 4, OLEOBJECT: 5, NOTE: 6, AREALINK: 7, DRAWING: 8 } as const;
export type ScContentId = (typeof ScContentId)[keyof typeof ScContentId];

/** order of the categories in navigator (without ROOT, and AREALINK, which is not ported) */
export const pTypeList: readonly ScContentId[] = [
  ScContentId.TABLE, ScContentId.RANGENAME, ScContentId.DBAREA, ScContentId.GRAPHIC, ScContentId.OLEOBJECT, ScContentId.NOTE, ScContentId.DRAWING,
];

const MAX_TREE_NODES = 1000;

/** An entry of the tree: its text and what it goes to. */
export interface ScContentEntry {
  aText: string;
  nTab: SCTAB;
  aRange?: ScRange;
  /** A comment's cell. */
  aPos?: ScAddress;
  pObject?: SdrObject;
  /** On a hidden sheet, which cannot be shown. */
  bHidden: boolean;
}

const createLocalRangeName = (rName: string, rTableName: string): string => `${rName} (${rTableName})`;

function GetTableNames(rDoc: ScDocument): ScContentEntry[] {
  return rDoc.GetAllTableNames().map((aText, nTab) => ({ aText, nTab, bHidden: !rDoc.IsVisible(nTab) }));
}

function GetAreaNames(rDoc: ScDocument): ScContentEntry[] {
  const aSet = new Map<string, ScContentEntry>();
  const Insert = (aText: string, aRange: ScRange | null): void => {
    if (aRange) aSet.set(aText, { aText, nTab: aRange.aStart.Tab(), aRange, bHidden: !rDoc.IsVisible(aRange.aStart.Tab()) });
  };
  for (const rEntry of rDoc.GetRangeName() ?? []) Insert(rEntry.GetName(), rEntry.IsValidReference());
  const aTableNames = rDoc.GetAllTableNames();
  for (let i = 0; i < aTableNames.length; ++i) {
    for (const rEntry of rDoc.GetRangeName(i) ?? []) Insert(createLocalRangeName(rEntry.GetName(), aTableNames[i]!), rEntry.IsValidReference());
  }
  return [...aSet.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((k) => aSet.get(k)!);
}

function GetDbNames(rDoc: ScDocument): ScContentEntry[] {
  return [...rDoc.GetDBCollection().getNamedDBs()].map((pDB) => {
    const aRange = pDB.GetArea();
    return { aText: pDB.GetName(), nTab: aRange.aStart.Tab(), aRange, bHidden: !rDoc.IsVisible(aRange.aStart.Tab()) };
  });
}

function IsPartOfType(nContentType: ScContentId, nObjIdentifier: SdrObjKind): boolean {
  switch (nContentType) {
    case ScContentId.GRAPHIC: return nObjIdentifier === SdrObjKind.Graphic;
    case ScContentId.OLEOBJECT: return nObjIdentifier === SdrObjKind.OLE2;
    case ScContentId.DRAWING: return nObjIdentifier !== SdrObjKind.Graphic && nObjIdentifier !== SdrObjKind.OLE2; // everything else
    default: return false;
  }
}

/** SdrObjListIter in the modes Flat and DeepNoGroups. */
function* ObjListIter(aList: Iterable<SdrObject>, bDeepNoGroups: boolean): Generator<SdrObject> {
  for (const o of aList) {
    const pSub = bDeepNoGroups ? o.GetSubList() : null;
    if (pSub) yield* ObjListIter(pSub, true);
    else yield o;
  }
}

function GetDrawNames(rDoc: ScDocument, nType: ScContentId): ScContentEntry[] {
  const aNames: ScContentEntry[] = [];
  const pDrawLayer = rDoc.GetDrawLayer();
  if (!pDrawLayer) return aNames;
  // iterate in flat mode for groups
  const bDeepNoGroups = nType !== ScContentId.DRAWING;
  const nTabCount = rDoc.GetTableCount();
  for (let nTab = 0; nTab < nTabCount; nTab++) {
    const bHidden = !rDoc.IsVisible(nTab);
    for (const pObject of ObjListIter(pDrawLayer.GetPage(nTab) ?? [], bDeepNoGroups)) {
      if (!IsPartOfType(nType, pObject.GetObjIdentifier())) continue;
      const aText = ScDrawLayer.GetVisibleName(pObject);
      if (aText) aNames.push({ aText, nTab, pObject, bHidden });
      if (aNames.length > MAX_TREE_NODES) return aNames; // too many tree nodes, ignoring the rest
    }
  }
  return aNames;
}

const lcl_NoteString = (rNote: ScPostIt): string => rNote.GetText().replace(/\n/g, ' ');

function GetNoteStrings(rDoc: ScDocument): ScContentEntry[] {
  // loop over cell notes
  const aEntries: NoteEntry[] = [];
  rDoc.GetAllNoteEntries(aEntries);
  return aEntries.map((rEntry) => ({ aText: lcl_NoteString(rEntry.mpNote), nTab: rEntry.maPos.Tab(), aPos: rEntry.maPos, bHidden: !rDoc.IsVisible(rEntry.maPos.Tab()) }));
}

/** ScContentTree::Refresh: a content type's entries. */
export function GetContent(rDoc: ScDocument, nType: ScContentId): ScContentEntry[] {
  switch (nType) {
    case ScContentId.TABLE: return GetTableNames(rDoc);
    case ScContentId.RANGENAME: return GetAreaNames(rDoc);
    case ScContentId.DBAREA: return GetDbNames(rDoc);
    case ScContentId.GRAPHIC: case ScContentId.OLEOBJECT: case ScContentId.DRAWING: return GetDrawNames(rDoc, nType);
    case ScContentId.NOTE: return GetNoteStrings(rDoc);
    default: return [];
  }
}

/**
 * ContentDoubleClickHdl: goes to an entry; false when it is not there any more or its sheet is
 * hidden. Opening a comment for editing is left to the caller (EditNote).
 */
export function GotoContent(rView: ScTabView, rEntry: ScContentEntry): boolean {
  const rDoc = rView.GetViewData().GetDocument();
  const pDrawView = rView.GetScDrawView();
  if (rEntry.pObject) return pDrawView.SelectCurrentViewObject(rView, rEntry.aText, rEntry.pObject);
  if (!rDoc.IsVisible(rEntry.nTab)) return false;
  // the cells are selected, the drawing object is not any more (SetDrawShell(false))
  pDrawView.UnmarkAll();
  const aRange = rEntry.aRange ?? (rEntry.aPos ? new Range(rEntry.aPos) : null);
  if (!aRange) rView.SetTabNo(rEntry.nTab);
  else if (aRange.aStart.equals(aRange.aEnd)) {
    rView.SetTabNo(rEntry.nTab);
    rView.MoveCursorAbs(aRange.aStart.Col(), aRange.aStart.Row(), ScFollowMode.SC_FOLLOW_JUMP, false, false);
  } else rView.MarkRange(aRange);
  return true;
}
