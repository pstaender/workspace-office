// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/xestream.cxx reduced
// @upstream sc/source/filter/excel/excdoc.cxx reduced
// XclExpXmlStream::exportDocument: the XLSX package. ExcDocument::WriteXml writes the workbook
// (workbookPr, bookViews, sheets, definedNames, calcPr), the styles and shared strings, and for
// every sheet ExcTable::WriteXml's worksheet part with its relations (hyperlinks, comments and
// their VML drawing, the drawing part of its objects with their media); the document properties go
// through oox's XmlFilterBase; the pivot tables and their caches (XclExpXmlPivotTableManager).
// Reduced: no theme, charts, external links, autofilters, conditional formatting or data
// validation (none of them is in the model); the template and macro-enabled variants are not
// written.
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { encodeXString } from '../../../../oox/source/helper/attributelist.ts';
import { writeZip, type ZipEntry } from '../../../../package/source/zipapi/zip.ts';
import { writeAppProperties, writeCoreProperties, writeCustomProperties } from '../../../../oox/source/core/xmlfilterbase.ts';
import { GetGeneratorString } from '../../../../unotools/source/config/docinfohelper.ts';
import type { ScDocShell } from '../../ui/docshell/docsh.ts';
import type { ScViewSettings } from '../xml/ods.ts';
import { SaveDefinedNamesXml } from './xename.ts';
import { SaveTableXml, XclExpTablesManager } from './xedbdata.ts';
import { XclExpXmlPivotTableManager, type PivotPart } from './xepivotxml.ts';
import { ExcAutoFilterRecs, SaveSheetProtectionXml, SaveWorkbookProtectionXml } from './excrecds.ts';
import { SaveCommentsVml, SaveCommentsXml, SaveDrawingXml, XclChartReference } from './xeescher.ts';
import { ExportChartSpace, CHART_CONTENT_TYPE } from '../../../../oox/source/export/chartexport.ts';
import { XclExpSst } from './xecontent.ts';
import { SavePageSettingsXml } from './xepage.ts';
import { XclExpXFBuffer } from './xestyle.ts';
import { SaveCellTableXml, SaveSheetPrXml } from './xetable.ts';
import { SaveBookViewsXml, SaveSheetViewXml } from './xeview.ts';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT_SHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';

function relsXml(rels: { id: string; type: string; target: string; external?: boolean }[]): string {
  return `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')
    + '</Relationships>';
}

/** Export a Calc document as an XLSX package. */
export async function ExportXLSX(sh: ScDocShell, viewSettings?: ScViewSettings): Promise<Uint8Array> {
  const rDoc = sh.GetDocument();
  const enc = new TextEncoder();
  const files: ZipEntry[] = [];
  const overrides: [string, string][] = [];
  const add = (name: string, data: string, contentType?: string) => {
    files.push({ name, data: enc.encode(data) });
    if (contentType) overrides.push([`/${name}`, contentType]);
  };

  const rXF = new XclExpXFBuffer(rDoc);
  const rSst = new XclExpSst();
  const nTabs = rDoc.GetTableCount();
  const aNames = rDoc.GetAllTableNames();
  let nActive = viewSettings ? Math.max(0, aNames.indexOf(viewSettings.ActiveTable)) : 0;
  // the active sheet must be visible
  if (!rDoc.IsVisible(nActive)) { const v = aNames.findIndex((_, i) => rDoc.IsVisible(i)); nActive = v >= 0 ? v : 0; }

  const wbRels: { id: string; type: string; target: string }[] = [];
  let sheetsXml = '';
  let nDrawing = 0;
  // the media of the drawing parts (XclExpImgData): one part per picture, shared by equal graphics
  const aMedia = new Map<Uint8Array, string>();
  const aMediaExts = new Map<string, string>();
  let nDrawingPart = 0;
  let nChartPart = 0;
  const aTables = new XclExpTablesManager(rDoc);
  // XclExpXmlPivotTableManager: the pivot caches and the pivot tables of each sheet
  const aPivotTables = new XclExpXmlPivotTableManager(rDoc);
  aPivotTables.Initialize();
  const aPivotParts: PivotPart[] = [];
  for (let nTab = 0; nTab < nTabs; nTab++) {
    const aName = aNames[nTab]!;
    const sheetRels: { id: string; type: string; target: string; external?: boolean }[] = [];
    const page = SavePageSettingsXml(rDoc, nTab, rXF.maDefFontName, rXF.mnDefFontHeight);
    // the drawing part of the sheet's objects
    const drawingRels: { id: string; type: string; target: string }[] = [];
    const drawingXml = SaveDrawingXml(rDoc, nTab, (m) => {
      let path = aMedia.get(m.aData);
      if (!path) {
        path = `xl/media/image${aMedia.size + 1}.${m.aExt}`;
        aMedia.set(m.aData, path);
        aMediaExts.set(m.aExt, m.aMime);
        files.push({ name: path, data: m.aData });
      }
      const id = `rId${drawingRels.length + 1}`;
      drawingRels.push({ id, type: `${NS_REL}/image`, target: `../media/${path.slice('xl/media/'.length)}` });
      return id;
    }, (m) => {
      // XclExpChartObj: xl/charts/chartN.xml
      const n = ++nChartPart;
      add(`xl/charts/chart${n}.xml`, ExportChartSpace(m, (q) => XclChartReference(rDoc, q)), CHART_CONTENT_TYPE);
      const id = `rId${drawingRels.length + 1}`;
      drawingRels.push({ id, type: `${NS_REL}/chart`, target: `../charts/chart${n}.xml` });
      return id;
    });
    if (drawingXml) {
      const n = ++nDrawingPart;
      add(`xl/drawings/drawing${n}.xml`, drawingXml, 'application/vnd.openxmlformats-officedocument.drawing+xml');
      if (drawingRels.length) add(`xl/drawings/_rels/drawing${n}.xml.rels`, relsXml(drawingRels));
      sheetRels.push({ id: 'rIdDrawing', type: `${NS_REL}/drawing`, target: `../drawings/drawing${n}.xml` });
    }
    // XclExpFilterManager::InitTabFilter: the sheet's AutoFilter
    const aFilter = new ExcAutoFilterRecs(rDoc, nTab);
    const head = {
      sheetPr: SaveSheetPrXml(rDoc.GetTabBgColor(nTab), page.bFitToPages, aFilter.HasFilterMode()),
      sheetViews: SaveSheetViewXml(viewSettings, aName, nTab === nActive, rDoc.IsLayoutRTL(nTab)),
      afterData: SaveSheetProtectionXml(rDoc, nTab) + aFilter.SaveXml(rDoc, rXF),
      page: page.xml,
      drawingRel: drawingXml ? 'rIdDrawing' : undefined,
      tableParts: '',
    };
    // XclExpTablesImpl8::SaveXml: xl/tables/tableN.xml
    const aSheetTables = aTables.GetTablesBySheet(nTab);
    if (aSheetTables.length) {
      head.tableParts = '<tableParts>';
      for (const it of aSheetTables) {
        add(`xl/tables/table${it.mnTableId}.xml`, SaveTableXml(rDoc, it, rXF), 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml');
        const id = `rIdTable${it.mnTableId}`;
        sheetRels.push({ id, type: `${NS_REL}/table`, target: `../tables/table${it.mnTableId}.xml` });
        head.tableParts += `<tablePart r:id="${id}"/>`;
      }
      head.tableParts += '</tableParts>';
    }
    const res = SaveCellTableXml(rDoc, nTab, rXF, rSst, head, 'rIdVml');
    res.hyperlinkRels.forEach((t, i) => sheetRels.push({ id: `rIdLink${i + 1}`, type: `${NS_REL}/hyperlink`, target: t, external: true }));
    if (res.notes.length) {
      ++nDrawing;
      add(`xl/comments${nTab + 1}.xml`, SaveCommentsXml(res.notes), 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml');
      add(`xl/drawings/vmlDrawing${nTab + 1}.vml`, SaveCommentsVml(res.notes, nDrawing));
      sheetRels.push({ id: 'rIdComments', type: `${NS_REL}/comments`, target: `../comments${nTab + 1}.xml` });
      sheetRels.push({ id: 'rIdVml', type: `${NS_REL}/vmlDrawing`, target: `../drawings/vmlDrawing${nTab + 1}.vml` });
    }
    add(`xl/worksheets/sheet${nTab + 1}.xml`, res.xml, CT_SHEET);
    // XclExpXmlPivotTables::SaveXml: xl/pivotTables/pivotTableN.xml
    const pPivotTables = aPivotTables.GetTablesBySheet(nTab);
    if (pPivotTables) sheetRels.push(...pPivotTables.SaveXml(aPivotParts, (c) => rXF.InsertNumFmt(c)));
    if (sheetRels.length) add(`xl/worksheets/_rels/sheet${nTab + 1}.xml.rels`, relsXml(sheetRels));
    wbRels.push({ id: `rId${nTab + 1}`, type: `${NS_REL}/worksheet`, target: `worksheets/sheet${nTab + 1}.xml` });
    const state = rDoc.IsVisible(nTab) ? '' : ' state="hidden"';
    sheetsXml += `<sheet name="${escapeXml(encodeXString(aName))}" sheetId="${nTab + 1}"${state} r:id="rId${nTab + 1}"/>`;
  }

  // XclExpXmlPivotCaches::SaveXml: xl/pivotCache/pivotCacheDefinitionN.xml
  const pivotCachesXml = aPivotTables.GetCaches().SaveXml(aPivotParts, wbRels);
  for (const p of aPivotParts) add(p.name, p.data, p.contentType);

  // workbook settings
  const rOpt = rDoc.GetDocOptions();
  const d = rOpt.GetDate();
  const b1904 = d.nYear === 1904 && d.nMonth === 1 && d.nDay === 1;
  const workbook = `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_REL}">`
    + '<fileVersion appName="Calc"/>'
    + `<workbookPr backupFile="false" showObjects="all"${b1904 ? ' date1904="true"' : ''}/>`
    + SaveWorkbookProtectionXml(rDoc)
    + SaveBookViewsXml(viewSettings, nActive)
    + `<sheets>${sheetsXml}</sheets>`
    + SaveDefinedNamesXml(rDoc)
    + `<calcPr iterateCount="${rOpt.GetIterCount()}" refMode="A1" iterate="${rOpt.IsIter() ? 'true' : 'false'}" iterateDelta="${rOpt.GetIterEps()}"${rOpt.IsCalcAsShown() ? ' fullPrecision="false"' : ''}/>`
    + pivotCachesXml
    + '</workbook>';
  add('xl/workbook.xml', workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml');
  add('xl/styles.xml', rXF.SaveXml(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml');
  wbRels.push({ id: 'rIdStyles', type: `${NS_REL}/styles`, target: 'styles.xml' });
  if (!rSst.IsEmpty()) {
    add('xl/sharedStrings.xml', rSst.SaveXml(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml');
    wbRels.push({ id: 'rIdSst', type: `${NS_REL}/sharedStrings`, target: 'sharedStrings.xml' });
  }
  add('xl/_rels/workbook.xml.rels', relsXml(wbRels));

  // document properties
  const pkgRels: { id: string; type: string; target: string }[] = [{ id: 'rId1', type: `${NS_REL}/officeDocument`, target: 'xl/workbook.xml' }];
  let n = 1;
  for (const part of [writeCoreProperties(sh.m_xDocProps), writeAppProperties(sh.m_xDocProps, GetGeneratorString()), writeCustomProperties(sh.m_xDocProps)]) {
    if (!part) continue;
    add(part.name, part.data, part.contentType);
    pkgRels.push({ id: `rId${++n}`, type: part.relType, target: part.name });
  }
  add('_rels/.rels', relsXml(pkgRels));

  const contentTypes = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>'
    + [...aMediaExts].map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`).join('')
    + overrides.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('')
    + '</Types>';
  return writeZip([{ name: '[Content_Types].xml', data: enc.encode(contentTypes) }, ...files]);
}
