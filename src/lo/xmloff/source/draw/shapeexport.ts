// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/shapeexport.cxx reduced
// XMLShapeExport::exportShape for the drawing layer's objects, shared by Calc's sheets and
// Impress's slides: a graphic (ImpExportGraphicObjectShape: draw:frame with draw:image, in the
// package or embedded as office:binary-data), a text frame (ImpExportTextBoxShape: draw:frame with
// draw:text-box), a line (ImpExportLineShape) and every other shape as draw:custom-shape with its
// enhanced geometry (ImpExportCustomShape), with the automatic graphic style of its fill, line,
// text anchor, transparency and protection, its name, title and description. An embedded object
// (draw:object) and a table (table:table) are written by the application, a group (ImpExportGroupShape)
// for one that has groups. Reduced as the import (ximpshap.ts) is.
import { escapeXml } from '../core/xmlparse.ts';
import { BytesToBase64, convertMm100ToMeasure } from '../core/xmluconv.ts';
import { ExportEnhancedGeometry } from './ximpcustomshape.ts';
import { GetCustomShapeContent } from '../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import { SdrObjKind, type SdrGraphic, type SdrObject } from '../../../svx/source/svdraw/svdobj.ts';
import { TRGetBaseGeometry } from '../../../svx/source/svdraw/svdtrans.ts';
import { ExportGraphicProperties, type NamedStyleExport, type ShapeAttr } from './sdpropls.ts';

/** What writing a shape needs from the export. */
export interface XMLShapeExportContext {
  /** The name of an automatic graphic style with these graphic properties. */
  graphicStyle: (sProps: string) => string;
  /** The package path a graphic is written to, or null to embed it (flat XML). */
  picture: (pObj: SdrObject) => string | null;
  /** An embedded object's draw:object element (with its attributes); '' when there is none. */
  object?: (pObj: SdrObject) => string;
  /** The text of a shape or text frame (text:p elements); the plain paragraphs of maText by default. */
  text?: (pObj: SdrObject) => string;
  /** More graphic properties of an object (written into its automatic style). */
  graphicProps?: (pObj: SdrObject) => string[];
  /** Writes a named style of office:styles, see NamedStyles. */
  named: NamedStyleExport;
  /** The package path a fill image is written to, or null to embed it (flat XML). */
  fillImage: (g: SdrGraphic) => string | null;
  /** A table object's table:table element; '' for another object. */
  table?: (pObj: SdrObject) => string;
  /** The shapes of a group, written. */
  groupChild?: (pObj: SdrObject) => string;
}

/** ImpExportNewTrans: the size with the position, or for a turned or slanted object its draw:transform. */
export function ExportTransformation(aRect: Rectangle, nShear: number, nRotate: number): string {
  const len = convertMm100ToMeasure, sSize = ` svg:width="${len(aRect.GetWidth())}" svg:height="${len(aRect.GetHeight())}"`;
  if (!nShear && !nRotate) return ` svg:x="${len(aRect.Left())}" svg:y="${len(aRect.Top())}"${sSize}`;
  const m = TRGetBaseGeometry(aRect, nShear, nRotate), rad = (n: number) => Math.round(((n * Math.PI) / 180) * 1e6) / 1e6;
  return `${sSize} draw:transform="${nShear ? `skewX (${rad(nShear)}) ` : ''}${nRotate ? `rotate (${rad(-nRotate)}) ` : ''}translate (${len(m.e)} ${len(m.f)})"`;
}

/** A fill image's data for draw:fill-image. */
export const FillImageXml = (sPath: string | null, g: SdrGraphic): string => (sPath
  ? `xlink:href="${escapeXml(sPath)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>`
  : `><office:binary-data>${BytesToBase64(g.maData)}</office:binary-data></draw:fill-image>`);

/** The text of a shape as paragraphs (its maText, one paragraph per line). */
export const PlainText = (pObj: SdrObject): string => (pObj.maText ? pObj.maText.split('\n').map((l) => `<text:p>${escapeXml(l)}</text:p>`).join('') : '');

/** XMLShapeExport::exportShape for one object at a snap rectangle; sAttrs are the application's attributes (draw:z-index, anchors, layer). */
export function ExportShape(rCxt: XMLShapeExportContext, pObj: SdrObject, aSnap: Rectangle, sAttrs: string): string {
  const props: string[] = [...(rCxt.graphicProps?.(pObj) ?? [])];
  if (pObj.IsMoveProtect() || pObj.IsResizeProtect()) props.push(`style:protect="${[pObj.IsMoveProtect() ? 'position' : '', pObj.IsResizeProtect() ? 'size' : ''].filter(Boolean).join(' ')}"`);
  if (pObj.GetName()) sAttrs += ` draw:name="${escapeXml(pObj.GetName())}"`;
  if (!pObj.IsVisible()) sAttrs += ' draw:display="none"';
  const titleDesc = (pObj.GetTitle() ? `<svg:title>${escapeXml(pObj.GetTitle())}</svg:title>` : '') + (pObj.GetDescription() ? `<svg:desc>${escapeXml(pObj.GetDescription())}</svg:desc>` : '');
  const pSubList = pObj.GetSubList();
  if (pSubList && rCxt.groupChild) {
    // ImpExportGroupShape (a group has no layer attribute)
    const style = rCxt.graphicStyle(props.join(' '));
    return `<draw:g draw:style-name="${style}"${sAttrs.replace(/ draw:layer="[^"]*"/, '')}>${titleDesc}${[...pSubList].map(rCxt.groupChild).join('')}</draw:g>`;
  }
  const text = (rCxt.text ?? PlainText)(pObj);
  const nRotate = pObj.GetRotateAngle(), nShear = pObj.GetShearAngle();
  // the unturned rectangle around the snap rectangle's centre
  const r = pObj.GetLogicRect(), c = r.Center(), cs = aSnap.Center();
  const sFramePos = ExportTransformation(nRotate || nShear ? new Rectangle(r.Left() + cs.X() - c.X(), r.Top() + cs.Y() - c.Y(), r.Right() + cs.X() - c.X(), r.Bottom() + cs.Y() - c.Y()) : aSnap, nShear, nRotate);
  const attrProps = (sh: ShapeAttr) => ExportGraphicProperties(sh, rCxt.named, (g) => FillImageXml(rCxt.fillImage(g), g));
  const it = pObj.GetMergedItemSet();
  const sObject = rCxt.object?.(pObj) || rCxt.table?.(pObj) || '';
  if (sObject) {
    const style = rCxt.graphicStyle(props.join(' '));
    return `<draw:frame draw:style-name="${style}"${sAttrs}${sFramePos}>${sObject}${titleDesc}</draw:frame>`;
  }
  const g = pObj.mpGraphic;
  if (g) {
    if (it.XATTR_RECT) props.push(...attrProps(it.XATTR_RECT)); else props.push('draw:stroke="none" draw:fill="none"');
    const crop = it.SDRATTR_GRAFCROP, mir = it.SDRATTR_GRAFMIRROR;
    if (crop) props.push(`fo:clip="rect(${[crop.nTop, crop.nRight, crop.nBottom, crop.nLeft].map(convertMm100ToMeasure).join(', ')})"`);
    if (it.SDRATTR_GRAFTRANSPARENCE) props.push(`draw:image-opacity="${100 - it.SDRATTR_GRAFTRANSPARENCE}%"`);
    if (mir) props.push(`style:mirror="${[mir.bVert ? 'vertical' : '', mir.bHori ? 'horizontal' : ''].filter(Boolean).join(' ') || 'none'}"`);
    const style = rCxt.graphicStyle(props.join(' '));
    const href = rCxt.picture(pObj);
    const image = href
      ? `<draw:image xlink:href="${escapeXml(href)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="${g.maMimeType}"><text:p/></draw:image>`
      : `<draw:image draw:mime-type="${g.maMimeType}"><office:binary-data>${BytesToBase64(g.maData)}</office:binary-data><text:p/></draw:image>`;
    return `<draw:frame draw:style-name="${style}"${sAttrs}${sFramePos}>${image}${titleDesc}</draw:frame>`;
  }
  const sh = pObj.mpShape;
  if (pObj.GetObjIdentifier() === SdrObjKind.Text && !sh) {
    // ImpExportTextBoxShape: a frame growing with its text
    props.push(...(it.XATTR_RECT ? attrProps(it.XATTR_RECT) : ['draw:stroke="none" draw:fill="none"']), `draw:auto-grow-height="${it.SDRATTR_TEXT_AUTOGROWHEIGHT !== false}"`);
    const style = rCxt.graphicStyle(props.join(' '));
    return `<draw:frame draw:style-name="${style}"${sAttrs}${sFramePos}><draw:text-box>${text || '<text:p/>'}</draw:text-box>${titleDesc}</draw:frame>`;
  }
  if (!sh) return '';
  props.push(...attrProps(sh));
  props.push(`draw:textarea-vertical-align="${sh.m_eTextVertAdjust === 'top' ? 'top' : sh.m_eTextVertAdjust === 'bottom' ? 'bottom' : 'middle'}"`);
  const style = rCxt.graphicStyle(props.join(' '));
  if (sh.m_sType === 'line' && !nRotate && !nShear) {
    // SdXMLLineShapeContext: from the first point to the second, the flips telling which diagonal
    const l = aSnap.Left(), t = aSnap.Top(), rr = aSnap.Left() + aSnap.GetWidth() - 1, b = aSnap.Top() + aSnap.GetHeight() - 1;
    const [x1, x2] = sh.m_bFlipH ? [rr, l] : [l, rr], [y1, y2] = sh.m_bFlipV ? [b, t] : [t, b];
    return `<draw:line draw:style-name="${style}"${sAttrs} svg:x1="${convertMm100ToMeasure(x1)}" svg:y1="${convertMm100ToMeasure(y1)}" svg:x2="${convertMm100ToMeasure(x2)}" svg:y2="${convertMm100ToMeasure(y2)}">${titleDesc}${text}</draw:line>`;
  }
  const type = sh.m_sType === 'line' ? 'ooxml-line' : sh.m_sType;
  const geom = sh.m_aGeometry ?? GetCustomShapeContent(type) ?? GetCustomShapeContent('rectangle')!;
  return `<draw:custom-shape draw:style-name="${style}"${sAttrs}${sFramePos}>${titleDesc}${text}${ExportEnhancedGeometry(type, geom, sh.m_aAdjust, !!sh.m_bFlipH, !!sh.m_bFlipV, false)}</draw:custom-shape>`;
}
