// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/style/MarkerStyle.cxx partial
// XMLMarkerStyleImport::importXML and XMLMarkerStyleExport::exportXML: draw:marker, a line end's polygon.
import type { XmlElement } from '../core/xmlparse.ts';
import { exportToSvgD, importFromSvgD } from '../../../basegfx/source/polygon/b2dsvgpolypolygon.ts';
import type { B2DPolygon } from '../../../svx/source/customshapes/EnhancedCustomShape2d.ts';

/** XMLMarkerStyleImport::importXML (without the name); null for a broken path. */
export function ImportMarkerStyle(el: XmlElement): B2DPolygon[] | null {
  try {
    const p = importFromSvgD(el.attrs.get('svg:d') ?? '');
    return p.some((q) => q.pts.length > 1) ? p : null;
  } catch { return null; }
}

/** XMLMarkerStyleExport::exportXML */
export function ExportMarkerStyle(aPolyPolygon: B2DPolygon[], sName: string): string {
  const pts = aPolyPolygon.flatMap((p) => p.pts);
  const minX = Math.min(...pts.map((p) => p.x)), minY = Math.min(...pts.map((p) => p.y));
  const w = Math.max(1, Math.max(...pts.map((p) => p.x)) - minX), h = Math.max(1, Math.max(...pts.map((p) => p.y)) - minY);
  return `<draw:marker draw:name="${sName}" svg:viewBox="${Math.round(minX)} ${Math.round(minY)} ${Math.round(w)} ${Math.round(h)}" svg:d="${exportToSvgD(aPolyPolygon)}"/>`;
}
