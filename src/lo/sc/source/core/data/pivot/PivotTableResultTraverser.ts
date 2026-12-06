// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/pivot/PivotTableResultTraverser.hxx faithful
// @upstream sc/source/core/data/pivot/PivotTableResultTraverser.cxx partial
// Traverses the member results of a pivot table's levels (PivotTableResultTraverser) and passes
// them to a visitor (PivotTableResultVisitor). Left out: pivot::getMemberForLevel (unused here).
// The dimensions and levels are the source's objects (ScDPDimension, ScDPLevel) instead of UNO
// interfaces.
import { DataPilotFieldOrientation, SC_UNO_DP_ORIENTATION, SC_UNO_DP_USEDHIERARCHY, type MemberResult } from '../../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { ScDPObject } from '../dpobject.ts';
import type { ScDPDimension, ScDPLevel } from '../dptabsrc.ts';

/** Visitor interface for traversing the pivot table result tree structure.

    Defines the functions that are triggered with data, when the tree is traversed. */
export abstract class PivotTableResultVisitor {
  filterOrientation(eOrientation: DataPilotFieldOrientation): boolean {
    return eOrientation === DataPilotFieldOrientation.HIDDEN;
  }

  startDimension(_nDimensionIndex: number, _xDimension: ScDPDimension, _eOrientation: DataPilotFieldOrientation): void {}

  endDimension(): void {}

  startLevel(_nLevelIndex: number, _xLevel: ScDPLevel, _rLevelName: string): void {}

  endLevel(): void {}

  abstract memberResult(rResult: MemberResult, nIndex: number, nSize: number): void;
}

/** Traverses the pivot table result tree and triggers visitiors functions with data */
export class PivotTableResultTraverser {
  private readonly mrDPObject: ScDPObject;
  private readonly mrVisitor: PivotTableResultVisitor;

  constructor(rDPObject: ScDPObject, rVisitor: PivotTableResultVisitor) {
    this.mrDPObject = rDPObject;
    this.mrVisitor = rVisitor;
  }

  traverse(): void {
    const xDimensionsSupplier = this.mrDPObject.GetSource();
    if (!xDimensionsSupplier) return;
    const xDimensions = xDimensionsSupplier.getDimensions();

    for (let nDimension = 0; nDimension < xDimensions.getCount(); nDimension++) {
      const xDimension = xDimensions.getByIndex(nDimension);

      if (xDimension) {
        const eDimensionOrientation = (xDimension.getPropertyValue(SC_UNO_DP_ORIENTATION) as DataPilotFieldOrientation | undefined) ?? DataPilotFieldOrientation.HIDDEN;
        this.mrVisitor.startDimension(nDimension, xDimension, eDimensionOrientation);

        if (!this.mrVisitor.filterOrientation(eDimensionOrientation)) {
          const xHierarchies = xDimension.GetHierarchiesObject();
          let nHierarchy = (xDimension.getPropertyValue(SC_UNO_DP_USEDHIERARCHY) as number | undefined) ?? 0;
          if (nHierarchy >= xHierarchies.getElementNames().length) nHierarchy = 0;

          const xLevelsSupplier = xHierarchies.getByIndex(nHierarchy);
          if (xLevelsSupplier) {
            const xLevels = xLevelsSupplier.GetLevelsObject();
            for (let nLevel = 0; nLevel < xLevels.getCount(); nLevel++) {
              const xLevel = xLevels.getByIndex(nLevel);

              if (xLevel) {
                this.mrVisitor.startLevel(nLevel, xLevel, xLevel.getName());

                const aSequence = xLevel.getResults();
                let nCurrent = 0;
                const nSize = aSequence.length;
                for (const rMemberResult of aSequence) {
                  this.mrVisitor.memberResult(rMemberResult, nCurrent, nSize);
                  nCurrent++;
                }
                this.mrVisitor.endLevel();
              }
            }
          }
        }
        this.mrVisitor.endDimension();
      }
    }
  }
}
