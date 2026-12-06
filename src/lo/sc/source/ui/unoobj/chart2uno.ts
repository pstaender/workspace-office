// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/unoobj/chart2uno.cxx reduced
// ScChart2DataProvider and ScChart2DataSequence: a chart's data from the cells. A data source
// (createDataSource) splits a cell range into one sequence per column (or row), the first one the
// categories (HasCategories), the first cell of each the series' label (FirstCellAsLabel); a
// sequence reads its cells whenever the chart is painted, skipping hidden rows and columns unless
// the chart includes hidden cells. Range representations are Calc's absolute A1 references with
// the sheet ("$Sheet1.$B$2:$B$5"); the XML representation (convertRangeToXML and
// convertRangeFromXML) is ODF's. A sequence follows inserted, deleted and moved cells
// (UpdateReference, the ScUpdateRefHint upstream sequences listen to) by being replaced.
// Reduced: one range per sequence list without the glue logic of complex selections
// (lcl_createTableFromRangeList), no pivot table data, no data provider properties, no
// listeners (the chart is painted again with the document).
import { ScAddress, ScRange, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_EDIT, CELLTYPE_FORMULA, CELLTYPE_NONE, CELLTYPE_STRING } from '../../../inc/cellvalue.ts';
import type { ChartDataArguments, LabeledDataSequence, XDataSequence } from '../../../../chart2/source/model/main/ChartModel.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScRangeStringConverter } from '../../core/tool/rangeutl.ts';
import { ScRefUpdate, ScRefUpdateRes } from '../../core/tool/refupdat.ts';
import type { UpdateRefMode } from '../../../inc/refupdatecontext.ts';

/** ScChart2DataSequence: the cells of ranges, read in order (columns of a range left to right, rows down). */
export class ScChart2DataSequence implements XDataSequence {
  readonly m_rDocument: ScDocument;
  readonly m_aRanges: readonly ScRange[];
  private readonly m_bIncludeHiddenCells: boolean;

  constructor(rDoc: ScDocument, aRanges: readonly ScRange[], bIncludeHiddenCells = false) {
    this.m_rDocument = rDoc;
    this.m_aRanges = aRanges;
    this.m_bIncludeHiddenCells = bIncludeHiddenCells;
  }

  /** The addresses of the cells of the sequence (BuildDataCache's iteration), hidden ones left out. */
  private Cells(): ScAddress[] {
    const rDoc = this.m_rDocument;
    const out: ScAddress[] = [];
    for (const r of this.m_aRanges) {
      for (let nTab = r.aStart.Tab(); nTab <= r.aEnd.Tab(); nTab++) {
        if (!rDoc.HasTable(nTab)) continue;
        for (let nCol = r.aStart.Col(); nCol <= r.aEnd.Col(); nCol++) {
          if (!this.m_bIncludeHiddenCells && rDoc.ColHidden(nCol, nTab)) continue;
          for (let nRow = r.aStart.Row(); nRow <= r.aEnd.Row(); nRow++) {
            if (!this.m_bIncludeHiddenCells && rDoc.RowHidden(nRow, nTab)) continue;
            out.push(new ScAddress(nCol, nRow, nTab));
          }
        }
      }
    }
    return out;
  }

  getSourceRangeRepresentation(): string {
    return this.m_aRanges.map((r) => FormatRange(this.m_rDocument, r)).join(';');
  }

  getNumericalData(): number[] {
    const rDoc = this.m_rDocument;
    return this.Cells().map((p) => {
      const t = rDoc.GetCellType(p);
      if (t === CELLTYPE_NONE || t === CELLTYPE_STRING || t === CELLTYPE_EDIT) return NaN;
      if (t === CELLTYPE_FORMULA && !rDoc.HasValueData(p)) return NaN;
      return rDoc.GetValue(p);
    });
  }

  getTextualData(): string[] {
    const rDoc = this.m_rDocument;
    return this.Cells().map((p) => rDoc.GetString(p));
  }

  getNumberFormatByIndex(nIndex: number): string {
    const c = this.Cells();
    const p = c[nIndex >= 0 ? nIndex : 0] ?? c[0];
    return p ? this.m_rDocument.GetNumberFormat(p) : 'General';
  }

  /** The ranges after cells were inserted, deleted or moved; this sequence when they did not change. */
  UpdateReference(eMode: UpdateRefMode, rRange: ScRange, nDx: number, nDy: number, nDz: number): ScChart2DataSequence {
    let bChanged = false;
    const aNew: ScRange[] = [];
    for (const r of this.m_aRanges) {
      const c = { theCol1: r.aStart.Col(), theRow1: r.aStart.Row(), theTab1: r.aStart.Tab(), theCol2: r.aEnd.Col(), theRow2: r.aEnd.Row(), theTab2: r.aEnd.Tab() };
      const eRes = ScRefUpdate.Update(this.m_rDocument, eMode, rRange.aStart.Col(), rRange.aStart.Row(), rRange.aStart.Tab(), rRange.aEnd.Col(), rRange.aEnd.Row(), rRange.aEnd.Tab(), nDx, nDy, nDz, c);
      if (eRes === ScRefUpdateRes.UR_NOTHING) { aNew.push(r); continue; }
      bChanged = true;
      // a range whose cells were all deleted is dropped
      if (eRes === ScRefUpdateRes.UR_INVALID && (c.theCol2 < c.theCol1 || c.theRow2 < c.theRow1)) continue;
      aNew.push(new ScRange(c.theCol1, c.theRow1, c.theTab1, c.theCol2, c.theRow2, c.theTab2));
    }
    return bChanged ? new ScChart2DataSequence(this.m_rDocument, aNew, this.m_bIncludeHiddenCells) : this;
  }
}

/** A range as Calc's absolute reference with the sheet ("$Sheet1.$A$1:$B$5"). */
function FormatRange(rDoc: ScDocument, r: ScRange): string {
  const s = ScRangeStringConverter.GetStringFromRange(r, rDoc, true);
  // ODF's "$Sheet1.$A$1:$Sheet1.$B$5": the end's sheet is left out when it is the same
  const sTab = ScRangeStringConverter.GetStringFromAddress(new ScAddress(0, 0, r.aStart.Tab()), rDoc, true).replace(/\.\$A\$1$/, '');
  return s.replace(`:${sTab}.`, ':');
}

export class ScChart2DataProvider {
  private readonly m_rDocument: ScDocument;
  m_bIncludeHiddenCells = false;
  constructor(rDoc: ScDocument) { this.m_rDocument = rDoc; }

  /** The ranges of a representation ("$Sheet1.$A$1:$B$5;$Sheet1.$D$1:$D$5"), or null when one is invalid. */
  ParseRanges(sRangeRepresentation: string): ScRange[] | null {
    const out: ScRange[] = [];
    for (const s of sRangeRepresentation.split(';').map((x) => x.trim()).filter(Boolean)) {
      // the end without a sheet is on the start's sheet
      const nColon = s.lastIndexOf(':');
      const sFull = nColon > 0 && !s.slice(nColon + 1).includes('.') ? `${s.slice(0, nColon + 1)}.${s.slice(nColon + 1)}` : s;
      const r = ScRangeStringConverter.GetRangeFromString(sFull, this.m_rDocument);
      if (!r) return null;
      out.push(r);
    }
    return out.length ? out : null;
  }

  /** createDataSequenceByRangeRepresentation */
  createDataSequenceByRangeRepresentation(sRangeRepresentation: string): ScChart2DataSequence | null {
    const a = this.ParseRanges(sRangeRepresentation);
    return a ? new ScChart2DataSequence(this.m_rDocument, a, this.m_bIncludeHiddenCells) : null;
  }

  /** convertRangeFromXML: an ODF range list ("Sheet1.A1:Sheet1.A5 Sheet1.C1:.C5") as the provider's representation. */
  convertRangeFromXML(sXMLRange: string): string {
    const a = ScRangeStringConverter.GetRangeListFromString(sXMLRange, this.m_rDocument);
    return a.map((r) => FormatRange(this.m_rDocument, r)).join(';');
  }

  /** convertRangeToXML: the provider's representation as an ODF range list. */
  convertRangeToXML(sRangeRepresentation: string): string {
    const a = this.ParseRanges(sRangeRepresentation) ?? [];
    return ScRangeStringConverter.GetStringFromRangeList(a, this.m_rDocument, true);
  }

  /** createDataSource: the labeled sequences of a range with the arguments. */
  createDataSource(rArgs: ChartDataArguments): LabeledDataSequence[] {
    const aRanges = this.ParseRanges(rArgs.CellRangeRepresentation);
    if (!aRanges) throw new Error('IllegalArgumentException');
    const bColumns = rArgs.DataRowSource === 'columns';
    const out: LabeledDataSequence[] = [];
    // the vectors of the ranges (a column each, or a row each), in order
    const aVectors: { aLabel: ScRange | null; aValues: ScRange | null }[] = [];
    aRanges.forEach((r) => {
      const nTab: SCTAB = r.aStart.Tab();
      const n1 = bColumns ? r.aStart.Col() : r.aStart.Row(), n2 = bColumns ? r.aEnd.Col() : r.aEnd.Row();
      const m1 = bColumns ? r.aStart.Row() : r.aStart.Col(), m2 = bColumns ? r.aEnd.Row() : r.aEnd.Col();
      for (let n = n1; n <= n2; n++) {
        const mk = (a: number, b: number) => (a > b ? null : bColumns ? new ScRange(n, a, nTab, n, b, nTab) : new ScRange(a, n, nTab, b, n, nTab));
        aVectors.push(rArgs.FirstCellAsLabel ? { aLabel: mk(m1, m1), aValues: mk(m1 + 1, m2) } : { aLabel: null, aValues: mk(m1, m2) });
      }
    });
    const seq = (r: ScRange | null) => (r ? new ScChart2DataSequence(this.m_rDocument, [r], this.m_bIncludeHiddenCells) : null);
    aVectors.forEach((v, i) => {
      if (i === 0 && rArgs.HasCategories) out.push({ mxLabel: seq(v.aLabel), mxValues: seq(v.aValues), meRole: 'categories' });
      else out.push({ mxLabel: seq(v.aLabel), mxValues: seq(v.aValues), meRole: 'values-y' });
    });
    return out;
  }
}
