// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/style/HatchStyle.cxx faithful
// XMLHatchStyleImport and XMLHatchStyleExport: draw:hatch.
import type { XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100, convertMm100ToMeasure } from '../core/xmluconv.ts';
import type { XHatch } from '../../../svx/source/xoutdev/xattr.ts';

/** XMLHatchStyleImport::importXML (without the name) */
export function ImportHatchStyle(el: XmlElement): XHatch {
  const a = (k: string) => el.attrs.get(k);
  const eStyle = a('draw:style'), nAngle = parseInt(a('draw:rotation') ?? '0', 10);
  return {
    eStyle: eStyle === 'double' || eStyle === 'triple' ? eStyle : 'single',
    aColor: a('draw:color') ?? '#000000',
    nDistance: convertMeasureToMm100(a('draw:distance')) ?? 0,
    nAngle: Number.isFinite(nAngle) ? nAngle : 0,
  };
}

/** XMLHatchStyleExport::exportXML */
export const ExportHatchStyle = (aHatch: XHatch, sName: string): string =>
  `<draw:hatch draw:name="${sName}" draw:style="${aHatch.eStyle}" draw:color="${aHatch.aColor}" draw:distance="${convertMm100ToMeasure(aHatch.nDistance)}" draw:rotation="${Math.round(aHatch.nAngle)}"/>`;
