// Where an object is on its page, as undo replaces the objects: its place on the page, its places
// in the groups around it, and for a table's cell the cell's position.
import type { SdrObjList, SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import type { CellPos } from '@lo/svx/source/table/tablemodel.ts';
import { IterNoGroups } from '@lo/svx/source/svdraw/svdogrp.ts';

export interface ObjectPath { nObj: number; aPath?: number[]; aCell?: CellPos }

function pathIn(rList: SdrObjList, pObj: SdrObject): number[] | null {
  const n = rList.GetOrdNum(pObj);
  if (n >= 0) return [n];
  for (let i = 0; i < rList.GetObjCount(); i++) {
    const pSub = rList.GetObj(i)!.GetSubList();
    const p = pSub && pathIn(pSub, pObj);
    if (p) return [i, ...p];
  }
  return null;
}

export function objectPath(rPage: SdrObjList, pObj: SdrObject): ObjectPath | null {
  if (pObj instanceof Cell) {
    const aCell = pObj.GetObject().getTable().findCell(pObj), p = objectPath(rPage, pObj.GetObject());
    return aCell && p ? { ...p, aCell } : null;
  }
  const p = pathIn(rPage, pObj);
  return p && { nObj: p[0]!, ...(p.length > 1 ? { aPath: p.slice(1) } : {}) };
}

export function objectAt(rPage: SdrObjList | null, r: ObjectPath): SdrObject | null {
  let p = rPage?.GetObj(r.nObj) ?? null;
  for (const n of r.aPath ?? []) p = p?.GetSubList()?.GetObj(n) ?? null;
  if (r.aCell) return p instanceof SdrTableObj ? p.getCell(r.aCell) : null;
  return p;
}

/** The objects, those of groups and the cells of tables (without the covered ones) in their place: what can have a text. */
export function* IterTextObjects(rList: Iterable<SdrObject>): Generator<SdrObject> {
  for (const o of IterNoGroups(rList)) {
    if (o instanceof SdrTableObj) yield* o.getTable().getRows().flatMap((r) => r.maCells.filter((x) => !x.isMerged()));
    else yield o;
  }
}
