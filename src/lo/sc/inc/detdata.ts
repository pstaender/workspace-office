// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/detdata.hxx faithful
// @upstream sc/source/core/tool/detdata.cxx faithful
// The Detective's operations, in the order they were made: the arrows follow from them.
import type { ScDocument } from '../source/core/data/document.ts';
import { ScAddress, type ScRange, type SCTAB } from './address.ts';
import { ScRefUpdate, ScRefUpdateRes } from '../source/core/tool/refupdat.ts';
import type { UpdateRefMode } from './refupdatecontext.ts';

export const SC_DET_MAXCIRCLE = 1000;

export const ScDetOpType = { SCDETOP_ADDSUCC: 0, SCDETOP_DELSUCC: 1, SCDETOP_ADDPRED: 2, SCDETOP_DELPRED: 3, SCDETOP_ADDERROR: 4 } as const;
export type ScDetOpType = (typeof ScDetOpType)[keyof typeof ScDetOpType];

export class ScDetOpData {
  private aPos: ScAddress;
  private eOperation: ScDetOpType;
  constructor(rP: ScAddress, eOp: ScDetOpType) { this.aPos = rP.clone(); this.eOperation = eOp; }

  GetPos(): ScAddress { return this.aPos; }
  GetOperation(): ScDetOpType { return this.eOperation; }
  // for UpdateRef:
  SetPos(rNew: ScAddress): void { this.aPos = rNew.clone(); }
  equals(r: ScDetOpData): boolean { return this.eOperation === r.eOperation && this.aPos.equals(r.aPos); }
}

//  list of operators

export class ScDetOpList {
  private bHasAddError = false; // updated in append
  private aDetOpDataVector: ScDetOpData[] = [];

  clone(): ScDetOpList {
    const r = new ScDetOpList();
    for (const d of this.aDetOpDataVector) r.Append(new ScDetOpData(d.GetPos(), d.GetOperation()));
    return r;
  }

  DeleteOnTab(nTab: SCTAB): void {
    this.aDetOpDataVector = this.aDetOpDataVector.filter((d) => d.GetPos().Tab() !== nTab); // look for operations on the deleted sheet
  }

  UpdateReference(rDoc: ScDocument, eUpdateRefMode: UpdateRefMode, rRange: ScRange, nDx: number, nDy: number, nDz: number): void {
    for (const rxDetOpData of this.aDetOpDataVector) {
      const aPos = rxDetOpData.GetPos();
      const r = { theCol1: aPos.Col(), theRow1: aPos.Row(), theTab1: aPos.Tab(), theCol2: aPos.Col(), theRow2: aPos.Row(), theTab2: aPos.Tab() };
      const eRes = ScRefUpdate.Update(rDoc, eUpdateRefMode, rRange.aStart.Col(), rRange.aStart.Row(), rRange.aStart.Tab(),
        rRange.aEnd.Col(), rRange.aEnd.Row(), rRange.aEnd.Tab(), nDx, nDy, nDz, r);
      if (eRes !== ScRefUpdateRes.UR_NOTHING) rxDetOpData.SetPos(new ScAddress(r.theCol1, r.theRow1, r.theTab1));
    }
  }

  Append(rDetOpData: ScDetOpData): void {
    if (rDetOpData.GetOperation() === ScDetOpType.SCDETOP_ADDERROR) this.bHasAddError = true;
    this.aDetOpDataVector.push(rDetOpData);
  }

  equals(r: ScDetOpList): boolean {
    // for Ref-Undo: order has to be the same
    return this.Count() === r.Count() && this.aDetOpDataVector.every((d, i) => d.equals(r.aDetOpDataVector[i]!));
  }

  GetDataVector(): ScDetOpData[] { return this.aDetOpDataVector; }
  GetObject(nPos: number): ScDetOpData { return this.aDetOpDataVector[nPos]!; }
  HasAddError(): boolean { return this.bHasAddError; }
  Count(): number { return this.aDetOpDataVector.length; }
}
