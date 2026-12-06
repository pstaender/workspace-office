// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpresfilter.hxx faithful
// @upstream sc/source/core/data/dpresfilter.cxx faithful
// The result filters of a pivot table: the dimension/member path of each data cell, kept as a tree
// so GETPIVOTDATA can look up results. The debug dumps are left out; upper-casing uses the
// en-US character class (toUpperCase).
import type { DataPilotFieldFilter } from '../../../../offapi/com/sun/star/sheet/datapilot.ts';

const uppercase = (s: string): string => s.toUpperCase();

/** Field name and member name of one filter. */
export class ScDPResultFilter {
  maDimName: string;
  maValueName = '';
  maValue = '';

  mbHasValue = false;
  mbDataLayout: boolean;

  constructor(aDimName: string, bDataLayout: boolean) {
    this.maDimName = aDimName;
    this.mbDataLayout = bDataLayout;
  }
}

class DimensionNode {
  /** Stores child member values. Members are keyed by the (upper case) display name. */
  readonly maChildMembersValueNames = new Map<string, MemberNode>();
  /** Members keyed by the (upper case) locale independent value string. */
  readonly maChildMembersValues = new Map<string, MemberNode>();
}

class MemberNode {
  readonly maValues: number[] = [];
  readonly maChildDimensions = new Map<string, DimensionNode>();
}

/** This class maintains pivot table calculation result in a tree structure which represents the
    logical structure of pivot table result layout as presented in the sheet. */
export class ScDPResultTree {
  private maLeafValues = new Map<string, number>(); // keyed by the name pair
  private maPrimaryDimName = '';
  private mpRoot = new MemberNode();

  /** Add a single value filter path. The filters are expected to be sorted by row dimension order
      then by column dimension order. */
  add(rFilters: ScDPResultFilter[], fVal: number): void {
    // TODO: I'll work on the col / row to value node mapping later.

    let pDimName: string | null = null;
    let pMemName: string | null = null;
    let pMemNode = this.mpRoot;

    for (const filter of rFilters) {
      if (filter.mbDataLayout) continue;

      if (!this.maPrimaryDimName) this.maPrimaryDimName = filter.maDimName;

      // See if this dimension exists.
      const rDims = pMemNode.maChildDimensions;
      let aUpperName = uppercase(filter.maDimName);
      let rDim = rDims.get(aUpperName);
      if (!rDim) {
        // New dimension.  Insert it.
        rDim = new DimensionNode();
        rDims.set(aUpperName, rDim);
      }

      pDimName = aUpperName;

      // Now, see if this dimension member exists.
      const rMembersValueNames = rDim.maChildMembersValueNames;
      aUpperName = uppercase(filter.maValueName);
      let pNode = rMembersValueNames.get(aUpperName);
      if (!pNode) {
        // New member.  Insert it.
        pNode = new MemberNode();
        rMembersValueNames.set(aUpperName, pNode);

        // If the locale independent value string isn't any different it
        // makes no sense to add it to the separate mapping.
        if (filter.maValue && filter.maValue !== filter.maValueName) {
          const rMembersValues = rDim.maChildMembersValues;
          const aUpperValue = uppercase(filter.maValue);
          if (!rMembersValues.has(aUpperValue)) rMembersValues.set(aUpperValue, pNode);
        }
      }

      pMemName = aUpperName;
      pMemNode = pNode;
    }

    if (pDimName !== null && pMemName !== null) {
      const aNames = ScDPResultTree.NamePair(uppercase(pDimName), uppercase(pMemName));
      if (!this.maLeafValues.has(aNames)) {
        // This name pair doesn't exist.  Associate a new value for it.
        this.maLeafValues.set(aNames, fVal);
      } else {
        // This name pair already exists. Set the value to NaN.
        this.maLeafValues.set(aNames, NaN);
      }
    }

    pMemNode.maValues.push(fVal);
  }

  private static NamePair(a: string, b: string): string { return `${a}\u0000${b}`; }

  swap(rOther: ScDPResultTree): void {
    [this.maPrimaryDimName, rOther.maPrimaryDimName] = [rOther.maPrimaryDimName, this.maPrimaryDimName];
    [this.mpRoot, rOther.mpRoot] = [rOther.mpRoot, this.mpRoot];
    [this.maLeafValues, rOther.maLeafValues] = [rOther.maLeafValues, this.maLeafValues];
  }

  empty(): boolean { return this.mpRoot.maChildDimensions.size === 0; }

  clear(): void {
    this.maPrimaryDimName = '';
    this.mpRoot = new MemberNode();
  }

  getResults(rFilters: DataPilotFieldFilter[]): number[] | null {
    let pMember = this.mpRoot;
    for (const rFilter of rFilters) {
      const rDim = pMember.maChildDimensions.get(uppercase(rFilter.FieldName));
      if (!rDim)
        // Specified dimension not found.
        return null;

      let itMem = rDim.maChildMembersValueNames.get(uppercase(rFilter.MatchValueName));
      if (!itMem) {
        // Specified member name not found, try locale independent value.
        itMem = rDim.maChildMembersValues.get(uppercase(rFilter.MatchValue));
        if (!itMem)
          // Specified member not found.
          return null;
      }
      pMember = itMem;
    }

    if (!pMember.maValues.length) {
      // Descend into dimension member children while there is no result and
      // exactly one dimension field with exactly one member item, for which
      // no further constraint (filter) has to match.
      let pFieldMember = pMember;
      while (pFieldMember.maChildDimensions.size === 1) {
        const rDim = pFieldMember.maChildDimensions.values().next().value!;
        if (rDim.maChildMembersValueNames.size !== 1) break; // while
        pFieldMember = rDim.maChildMembersValueNames.values().next().value!;
        if (pFieldMember.maValues.length) return pFieldMember.maValues;
      }
    }

    return pMember.maValues;
  }

  getLeafResult(rFilter: DataPilotFieldFilter): number {
    const aPair = ScDPResultTree.NamePair(uppercase(rFilter.FieldName), uppercase(rFilter.MatchValueName));
    const it = this.maLeafValues.get(aPair);
    if (it !== undefined)
      // Found!
      return it;

    // Not found.  Return an NaN.
    return NaN;
  }
}

export class ScDPResultFilterContext {
  readonly maFilterSet = new ScDPResultTree();
  readonly maFilters: ScDPResultFilter[] = [];
  mnCol = 0;
  mnRow = 0;
}
