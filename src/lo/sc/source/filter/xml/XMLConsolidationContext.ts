// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/xml/XMLConsolidationContext.cxx faithful
// @upstream sc/source/filter/xml/xmlexprt.cxx partial
// table:consolidation: the settings of Data > Consolidate (ScXMLConsolidationContext,
// ScXMLExport::WriteConsolidation).
import { escapeXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { ScAddress } from '../../../inc/address.ts';
import { ScSubTotalFunc } from '../../../inc/global.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScRangeStringConverter } from '../../core/tool/rangeutl.ts';

/** ScXMLConverter::GetStringFromFunction, by ScSubTotalFunc (upstream writes CNT2, which counts texts too, as countnums). */
const FUNCTIONS = ['none', 'average', 'count', 'countnums', 'max', 'min', 'product', 'stdev', 'stdevp', 'sum', 'var', 'varp'];
export const GetStringFromFunction = (eFunction: ScSubTotalFunc): string => FUNCTIONS[eFunction] ?? 'none';
export const GetFunctionFromString = (sFunction: string): ScSubTotalFunc => Math.max(0, FUNCTIONS.indexOf(sFunction)) as ScSubTotalFunc;

export function ImportConsolidation(pDoc: ScDocument, el: XmlElement): void {
  const a = (n: string) => el.attrs.get(`table:${n}`) ?? '';
  const aTargetAddr = ScRangeStringConverter.GetAddressFromString(a('target-cell-address'), pDoc);
  if (!aTargetAddr) return;
  const sUseLabel = a('use-label');
  pDoc.SetConsolidateDlgData({
    nCol: aTargetAddr.Col(), nRow: aTargetAddr.Row(), nTab: aTargetAddr.Tab(),
    eFunction: (el.attrs.has('table:function') ? Math.max(0, FUNCTIONS.indexOf(a('function'))) : ScSubTotalFunc.SUBTOTAL_FUNC_SUM) as ScSubTotalFunc,
    pDataAreas: ScRangeStringConverter.GetRangeListFromString(a('source-cell-range-addresses'), pDoc),
    bByCol: sUseLabel === 'column' || sUseLabel === 'both',
    bByRow: sUseLabel === 'row' || sUseLabel === 'both',
    bReferenceData: a('link-to-source-data') === 'true',
  });
}

export function ExportConsolidation(rDoc: ScDocument): string {
  const pCons = rDoc.GetConsolidateDlgData();
  if (!pCons || !rDoc.HasTable(pCons.nTab)) return '';
  const sUseLabel = pCons.bByCol ? (pCons.bByRow ? 'both' : 'column') : pCons.bByRow ? 'row' : '';
  const aAreas = pCons.pDataAreas.filter((r) => rDoc.HasTable(r.aStart.Tab()));
  return `<table:consolidation table:function="${FUNCTIONS[pCons.eFunction] ?? 'sum'}" table:source-cell-range-addresses="${escapeXml(ScRangeStringConverter.GetStringFromRangeList(aAreas, rDoc))}"`
    + ` table:target-cell-address="${escapeXml(ScRangeStringConverter.GetStringFromAddress(new ScAddress(pCons.nCol, pCons.nRow, pCons.nTab), rDoc))}"`
    + `${sUseLabel ? ` table:use-label="${sUseLabel}"` : ''}${pCons.bReferenceData ? ' table:link-to-source-data="true"' : ''}/>`;
}
