// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/namemgrtable.hxx reduced
// @upstream sc/source/ui/namedlg/namemgrtable.cxx reduced
// ScRangeManagerTable: the list of the Manage Names and Insert Name dialogs, one line per name
// (name, expression, scope) of a range name map. The weld tree view is a list of lines with a
// cursor and a selection that the web shell shows; the expressions are computed for every line
// at once instead of for the visible ones (CheckForFormulaString).
import type { ScAddress } from '../../../inc/address.ts';
import { STR_GLOBAL_RANGE_NAME } from '../../core/data/document.ts';
import { ScRangeDataType, type ScRangeData, type ScRangeName } from '../../core/tool/rangenam.ts';

/** STR_GLOBAL_SCOPE */
export const STR_GLOBAL_SCOPE = 'Document (Global)';

export interface ScRangeNameLine {
  aName: string;
  aExpression: string;
  aScope: string;
}

interface Row extends ScRangeNameLine { id: number }

export class ScRangeManagerTable {
  private maRows: Row[] = [];
  private maSelected = new Set<number>();
  private mnCursor = -1;
  private readonly maGlobalString = STR_GLOBAL_SCOPE;
  private readonly m_RangeMap: Map<string, ScRangeName>;
  private readonly maPos: ScAddress;
  private m_nId = 0;
  private mbNeedUpdate = true;

  constructor(rRangeMap: Map<string, ScRangeName>, rPos: ScAddress) {
    this.m_RangeMap = rRangeMap;
    this.maPos = rPos;
    this.Init();
  }

  /** The lines, in order, with whether each is selected and which has the cursor. */
  GetLines(): (ScRangeNameLine & { bSelected: boolean; bCursor: boolean })[] {
    this.CheckForFormulaString();
    return this.maRows.map((r, i) => ({ aName: r.aName, aExpression: r.aExpression, aScope: r.aScope, bSelected: this.maSelected.has(r.id), bCursor: i === this.mnCursor }));
  }

  n_children(): number { return this.maRows.length; }

  /** The tree view's selection: a click selects one line, with bExtend it adds or removes it. */
  Select(nRow: number, bExtend = false): void {
    const r = this.maRows[nRow];
    if (!r) return;
    if (!bExtend) this.maSelected.clear();
    if (bExtend && this.maSelected.has(r.id) && this.maSelected.size > 1) this.maSelected.delete(r.id);
    else this.maSelected.add(r.id);
    this.mnCursor = nRow;
  }

  set_cursor(nRow: number): void { this.Select(nRow); }

  GetCurrentLine(): ScRangeNameLine {
    const r = this.maRows[this.mnCursor];
    return r ? { aName: r.aName, aExpression: r.aExpression, aScope: r.aScope } : { aName: '', aExpression: '', aScope: '' };
  }

  DeleteSelectedEntries(): void {
    this.maRows = this.maRows.filter((r) => !this.maSelected.has(r.id));
    this.maSelected.clear();
    this.mnCursor = Math.min(this.mnCursor, this.maRows.length - 1);
    if (this.mnCursor >= 0) this.maSelected.add(this.maRows[this.mnCursor]!.id);
  }

  IsMultiSelection(): boolean { return this.maSelected.size > 1; }

  SetEntry(rLine: ScRangeNameLine): void {
    for (let i = 0, nEntryCount = this.maRows.length; i < nEntryCount; ++i) {
      if (rLine.aName === this.maRows[i]!.aName && rLine.aScope === this.maRows[i]!.aScope) this.set_cursor(i);
    }
  }

  private findRangeData(rLine: ScRangeNameLine): ScRangeData | null {
    let pRangeName: ScRangeName | undefined;
    if (rLine.aScope === this.maGlobalString) pRangeName = this.m_RangeMap.get(STR_GLOBAL_RANGE_NAME);
    else pRangeName = this.m_RangeMap.get(rLine.aScope);
    return pRangeName?.findByUpperName(rLine.aName.toUpperCase()) ?? null;
  }

  CheckForFormulaString(): void {
    if (this.UpdatesBlocked()) return;
    for (const r of this.maRows) {
      if (r.aExpression) continue;
      const pData = this.findRangeData(r);
      r.aExpression = pData ? pData.GetSymbol(undefined, this.maPos) : '';
    }
  }

  addEntry(rLine: ScRangeNameLine, bSetCurEntry: boolean): void {
    const nRow = this.maRows.length;
    // just unique to track which one has been cached
    this.maRows.push({ ...rLine, id: this.m_nId++ });
    if (bSetCurEntry) this.set_cursor(nRow);
  }

  private Init(): void {
    this.maRows = [];
    // in the order of std::map: the scopes by their key, the names by their upper case name
    const lt = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    for (const [itrFirst, rLocalRangeName] of [...this.m_RangeMap].sort((a, b) => lt(a[0], b[0]))) {
      const aScope = itrFirst === STR_GLOBAL_RANGE_NAME ? this.maGlobalString : itrFirst;
      for (const rEntry of [...rLocalRangeName].sort((a, b) => lt(a.GetUpperName(), b.GetUpperName()))) {
        // Database and hidden named ranges are not shown in the Manage Names dialog
        if (!rEntry.HasType(ScRangeDataType.Database) && !rEntry.HasType(ScRangeDataType.Hidden)) {
          this.addEntry({ aName: rEntry.GetName(), aExpression: '', aScope }, false);
        }
      }
    }
  }

  GetSelectedEntries(): ScRangeNameLine[] {
    return this.maRows.filter((r) => this.maSelected.has(r.id)).map((r) => ({ aName: r.aName, aExpression: r.aExpression, aScope: r.aScope }));
  }

  BlockUpdate(): void { this.mbNeedUpdate = false; }
  UpdatesBlocked(): boolean { return !this.mbNeedUpdate; }
  UnblockUpdate(): void { this.mbNeedUpdate = true; this.CheckForFormulaString(); }
}
