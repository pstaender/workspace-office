// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/oox/tablebuffer.cxx reduced
// @upstream sc/source/filter/oox/tablefragment.cxx reduced
// @upstream sc/source/filter/oox/tablecolumnsbuffer.cxx reduced
// The tables of an XLSX document (Excel's "Format as Table"): each becomes a named database
// range with its header and totals rows, column names and attributes, and its AutoFilter.
// Reduced: the XML fragment only (no BIFF12 records); the tables are kept in a list, not in the
// maps by identifier and name (nothing looks them up: structured references are compiled from the
// formula text through the database ranges, and pivot caches are not ported); table styles (tableStyleInfo) are not read, as upstream, and reported as lost.
import { ScRange, type SCTAB } from '../../../inc/address.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScDBData, type TableColumnAttributes, type TableColumnModel } from '../../core/tool/dbdata.ts';
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { attrs, ln, type StylesBuffer } from './stylesbuffer.ts';
import { AutoFilterBuffer } from './autofilterbuffer.ts';

interface TableModel {
  maRange: ScRange | null; ///< Original (unchecked) range of the table.
  maProgName: string; ///< Programmatical name.
  maDisplayName: string; ///< Display name.
  mnId: number; ///< Unique table identifier.
  mnType: string; ///< Table type (worksheet, query, etc.).
  mnHeaderRows: number; ///< Number of header rows.
  mnTotalsRows: number; ///< Number of totals rows.
}

/** TableColumn: a tableColumn element. */
class TableColumn {
  mnId = -1;
  maName = '';
  mnDataDxfId = -1;
  readonly maModel: TableColumnModel = { maUniqueName: '' };
  readonly maColumnAttributes: TableColumnAttributes = {};
  importTableColumn(e: XmlElement): void {
    const a = attrs(e);
    this.mnId = a.getInteger('id', -1);
    this.maName = a.getString('name', '')!;
    this.maModel.maUniqueName = a.getString('uniqueName', '')!;
    this.mnDataDxfId = a.getInteger('dataDxfId', -1);
    if (a.hasAttribute('totalsRowFunction')) this.maColumnAttributes.maTotalsFunction = a.getString('totalsRowFunction', '')!;
    for (const c of childElements(e)) if (ln(c) === 'xmlColumnPr') this.importXmlColumnPr(c);
  }
  getName(): string { return this.maName; }
  getColumnAttributes(): TableColumnAttributes { return this.maColumnAttributes; }
  getModel(): TableColumnModel { return this.maModel; }
  private importXmlColumnPr(e: XmlElement): void {
    const a = attrs(e);
    this.maModel.mxXmlColumnPr = {
      mnMapId: a.getInteger('mapId', 0),
      msXpath: a.getString('xpath', '')!,
      msXmlDataType: a.getString('xmlDataType', '')!,
      mbDenormalized: a.getBool('denormalized', false),
    };
  }
}

/** TableColumns: a tableColumns element. */
class TableColumns {
  mnCount = 0;
  private readonly maTableColumnVector: TableColumn[] = [];
  importTableColumns(e: XmlElement): void {
    this.mnCount = attrs(e).getInteger('count', 0);
    for (const c of childElements(e)) if (ln(c) === 'tableColumn') this.createTableColumn().importTableColumn(c);
  }
  createTableColumn(): TableColumn {
    const xTableColumn = new TableColumn();
    this.maTableColumnVector.push(xTableColumn);
    return xTableColumn;
  }
  finalizeImport(pDBData: ScDBData | null): boolean {
    if (pDBData) {
      const aNames: string[] = [];
      const aAttributesVector: TableColumnAttributes[] = [];
      for (const rxTableColumn of this.maTableColumnVector) {
        aNames.push(rxTableColumn.getName());
        aAttributesVector.push(rxTableColumn.getColumnAttributes());
        pDBData.SetTableColumnModel(rxTableColumn.getModel());
      }
      pDBData.SetTableColumnNames(aNames);
      pDBData.SetTableColumnAttributes(aAttributesVector);
      return true;
    }
    return false;
  }
}

/** Table: a table part. */
export class Table {
  readonly maModel: TableModel = { maRange: null, maProgName: '', maDisplayName: '', mnId: -1, mnType: 'worksheet', mnHeaderRows: 1, mnTotalsRows: 0 };
  private readonly maAutoFilters = new AutoFilterBuffer();
  private readonly maTableColumns: TableColumns[] = []; // TableColumnsBuffer
  private maDBRangeName = '';
  private mpDBData: ScDBData | null = null; // mnTokenIndex
  private maDestRange: ScRange | null = null;

  /** TableFragment: the table element with its autoFilter and tableColumns. */
  importFragment(rRoot: XmlElement, convert: (s: string) => ScRange | null, lost: Set<string>): void {
    if (ln(rRoot) !== 'table') return;
    this.importTable(rRoot, convert);
    for (const e of childElements(rRoot)) {
      switch (ln(e)) {
        case 'autoFilter': this.maAutoFilters.createAutoFilter(e, convert, lost); break;
        case 'tableColumns': { const x = new TableColumns(); this.maTableColumns.push(x); x.importTableColumns(e); break; }
        case 'tableStyleInfo': if (attrs(e).getString('name', '')) lost.add('Table styles'); break;
      }
    }
  }

  private importTable(e: XmlElement, convert: (s: string) => ScRange | null): void {
    const a = attrs(e);
    this.maModel.maRange = convert(a.getString('ref', '')!);
    this.maModel.maProgName = a.getString('name', '')!;
    this.maModel.maDisplayName = a.getString('displayName', '')!;
    this.maModel.mnId = a.getInteger('id', -1);
    this.maModel.mnType = a.getString('tableType', 'worksheet')!;
    this.maModel.mnHeaderRows = a.getInteger('headerRowCount', 1);
    this.maModel.mnTotalsRows = a.getInteger('totalsRowCount', 0);
  }

  getTableId(): number { return this.maModel.mnId; }
  getDisplayName(): string { return this.maModel.maDisplayName; }
  getSheet(): SCTAB { return this.maModel.maRange?.aStart.Tab() ?? -1; }

  finalizeImport(rDoc: ScDocument): void {
    // Create database range.  Note that Excel 2007 and later names database ranges (or tables in
    // their terminology) as Table1, Table2 etc.  We need to import them as named db ranges because
    // they may be referenced by name in formula expressions.
    if (this.maModel.mnId <= 0 || !this.maModel.maDisplayName || !this.maModel.maRange) return;

    this.maDBRangeName = this.maModel.maDisplayName;
    // createDatabaseRangeObject: find an unused name, ScDBDocFunc::AddDBRange
    const pNames = rDoc.GetDBCollection();
    let aNewName = this.maDBRangeName;
    let nIndex = -1;
    while (pNames.getNamedDBs().findByUpperName(aNewName.toUpperCase()) !== null) aNewName = this.maDBRangeName + '_' + String(nIndex++);
    this.maDBRangeName = aNewName;
    const r = this.maModel.maRange;
    const pData = new ScDBData(this.maDBRangeName, r.aStart.Tab(), r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), true, true);
    if (!pNames.getNamedDBs().insert(pData)) { this.maDBRangeName = ''; return; }
    this.mpDBData = pData;
    this.maDestRange = pData.GetArea();

    // Default HasHeader is true at ScDBData.
    if (this.maModel.mnHeaderRows !== 1) {
      if (this.maModel.mnHeaderRows === 0) pData.SetHeader(false);
    }
    if (this.maModel.mnTotalsRows > 0) pData.SetTotals(true);

    // import tableType attribute of <table> node
    // TODO: activate the queryTable case when we support query tables.
    // use="optional" default="worksheet": no need to export, set empty to prevent export.
    pData.SetTableType(this.maModel.mnType === 'xml' ? 'xml' : '');
  }

  applyAutoFilters(rDoc: ScDocument, rStyles: StylesBuffer, lost: Set<string>): void {
    if (!this.maDBRangeName || !this.mpDBData) return;
    this.maAutoFilters.finalizeDBImport(rDoc, this.mpDBData, rStyles, lost);
  }

  applyTableColumns(): void {
    // TableColumnsBuffer::getActiveTableColumns: stick to the last imported table columns
    this.maTableColumns[this.maTableColumns.length - 1]?.finalizeImport(this.mpDBData);
  }

  getDestRange(): ScRange | null { return this.maDestRange; }
}

/** TableBuffer: the tables of the workbook. */
export class TableBuffer {
  private readonly maTables: Table[] = [];
  private readonly maIdTables: Table[] = [];

  createTable(): Table {
    const xTable = new Table();
    this.maTables.push(xTable);
    return xTable;
  }

  finalizeImport(rDoc: ScDocument): void {
    // map all tables by identifier and display name (insertTableToMaps)
    const aIds = new Set<number>();
    for (const rxTable of this.maTables) {
      const nTableId = rxTable.getTableId();
      if (nTableId > 0 && rxTable.getDisplayName() && !aIds.has(nTableId)) { aIds.add(nTableId); this.maIdTables.push(rxTable); }
    }
    // finalize all valid tables, in the order of their identifiers (the map)
    this.maIdTables.sort((a, b) => a.getTableId() - b.getTableId());
    for (const t of this.maIdTables) t.finalizeImport(rDoc);
  }

  applyTableColumns(): void { for (const t of this.maIdTables) t.applyTableColumns(); }

  /** getTable: the table with the passed display name. */
  getTable(rDispName: string): Table | null {
    const aUpper = rDispName.toUpperCase();
    return this.maIdTables.find((t) => t.getDisplayName().toUpperCase() === aUpper) ?? null;
  }

  /** applyAutoFilters, here for the tables of one sheet (before its rows are converted, so rows
      hidden by a table's filter are flagged as filtered). */
  applyAutoFilters(rDoc: ScDocument, nSheet: SCTAB, rStyles: StylesBuffer, lost: Set<string>): void {
    for (const t of this.maIdTables) if (t.getSheet() === nSheet) t.applyAutoFilters(rDoc, rStyles, lost);
  }
}
