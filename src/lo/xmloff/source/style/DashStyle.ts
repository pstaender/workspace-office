// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/style/DashStyle.cxx faithful
// XMLDashStyleImport and XMLDashStyleExport: draw:stroke-dash.
import type { XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100, convertMm100ToMeasure } from '../core/xmluconv.ts';
import type { XDash } from '../../../svx/source/xoutdev/xattr.ts';

/** XMLDashStyleImport::importXML (without the name) */
export function ImportDashStyle(el: XmlElement): XDash {
  const a = (k: string) => el.attrs.get(k);
  let bIsRel = false;
  const nCount = (k: string) => { const n = parseInt(a(k) ?? '', 10); return Number.isFinite(n) ? Math.max(0, n) : 0; };
  const nLen = (k: string, d: number): number => {
    const v = a(k);
    if (v === undefined) return d;
    if (v.includes('%')) { bIsRel = true; const n = Math.round(parseFloat(v)); return Number.isFinite(n) ? n : d; }
    return convertMeasureToMm100(v) ?? d;
  };
  const r = { nDots: nCount('draw:dots1'), nDotLen: nLen('draw:dots1-length', 0), nDashes: nCount('draw:dots2'), nDashLen: nLen('draw:dots2-length', 0), nDistance: nLen('draw:distance', 20) };
  const bRound = a('draw:style') === 'round';
  return { eDash: bIsRel ? (bRound ? 'roundrelative' : 'rectrelative') : bRound ? 'round' : 'rect', ...r };
}

/** XMLDashStyleExport::exportXML */
export function ExportDashStyle(aLineDash: XDash, sName: string): string {
  const bIsRel = aLineDash.eDash === 'rectrelative' || aLineDash.eDash === 'roundrelative';
  const m = (n: number) => (bIsRel ? `${n}%` : convertMm100ToMeasure(n));
  const s = [`draw:name="${sName}"`, `draw:style="${aLineDash.eDash.startsWith('round') ? 'round' : 'rect'}"`];
  if (aLineDash.nDots) { s.push(`draw:dots1="${aLineDash.nDots}"`); if (aLineDash.nDotLen) s.push(`draw:dots1-length="${m(aLineDash.nDotLen)}"`); }
  if (aLineDash.nDashes) { s.push(`draw:dots2="${aLineDash.nDashes}"`); if (aLineDash.nDashLen) s.push(`draw:dots2-length="${m(aLineDash.nDashLen)}"`); }
  s.push(`draw:distance="${m(aLineDash.nDistance)}"`);
  return `<draw:stroke-dash ${s.join(' ')}/>`;
}
