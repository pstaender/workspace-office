// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/export/shapes.cxx reduced
// ShapeExport for the drawing layer's objects, shared by the spreadsheet drawing part (xdr:) and the
// presentation slides (p:): a picture (WriteGraphicObjectShape: pic with its blip, the media
// written by the caller), a shape (WriteCustomShape: sp with its preset geometry, or its own
// outline as a custom geometry, solid fill, outline, flips, rotation and its text as plain
// paragraphs, or the text the caller writes) and a line (cxnSp). Line ends, gradients and text
// formatting are not written.
import { escapeXml } from '../../../xmloff/source/core/xmlparse.ts';
import { SdrObjKind, SdrTextVertAdjust, type SdrObject } from '../../../svx/source/svdraw/svdobj.ts';
import { GetCustomShapeContent, GetOOXMLPresetGeometry } from '../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { WriteCustGeom } from '../drawingml/customshapegeometry.ts';
import { ShapePaths } from '../../../svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';
import { BodyPrInsets, type TextInsets } from './drawingml.ts';
import { EXT_BY_MIME } from '../../../xmloff/source/core/xmluconv.ts';

const emu = (nHmm: number) => Math.round(nHmm * 360);
const color = (c: string) => c.replace(/^#/, '').toUpperCase();

/** A picture's media for the package: its bytes, extension and type. */
export interface ShapeExportMedia { aData: Uint8Array; aExt: string; aMime: string }

/** What writing a shape needs from the export. */
export interface ShapeExportContext {
  /** The namespace prefix of the shape elements ("xdr", "p"). */
  ns: string;
  /** Writes a picture's media and gives its relation id. */
  media: (m: ShapeExportMedia) => string;
  /** The text body of a shape (txBody's content after bodyPr); the plain paragraphs of maText by default. */
  text?: (pObj: SdrObject) => string;
  /** The attributes of sp, pic and cxnSp (Calc's macro=""). */
  attrs?: (kind: 'sp' | 'pic' | 'cxnSp') => string;
  /** The insets of an object's text; none written by default. */
  insets?: (pObj: SdrObject) => TextInsets;
}

/** A text frame's anchor (its SDRATTR_TEXT_VERTADJUST) as bodyPr's attribute; top is the default. */
const anchorOf = (pObj: SdrObject): string => {
  const e = pObj.GetMergedItemSet().SDRATTR_TEXT_VERTADJUST;
  return e === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? ' anchor="ctr"' : e === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? ' anchor="b"' : '';
};

/** The cNvPr of an object: its id, name, description, title and hidden state. */
export function WriteNonVisualDrawingProperties(ns: string, pObj: SdrObject, nId: number, sDefaultName: string): string {
  return `<${ns}:cNvPr id="${nId}" name="${escapeXml(pObj.GetName() || sDefaultName)}"${pObj.GetDescription() ? ` descr="${escapeXml(pObj.GetDescription())}"` : ''}${pObj.GetTitle() ? ` title="${escapeXml(pObj.GetTitle())}"` : ''}${pObj.IsVisible() ? '' : ' hidden="1"'}/>`;
}

/** ShapeExport::WriteShape for a picture, shape or line; '' for other objects. */
export function WriteShape(rCxt: ShapeExportContext, pObj: SdrObject, nId: number, nIndex: number): string {
  const { ns } = rCxt;
  const at = (k: 'sp' | 'pic' | 'cxnSp') => rCxt.attrs?.(k) ?? '';
  const aSnap = pObj.GetSnapRect();
  const g = pObj.mpGraphic;
  if (g) {
    const cNvPr = WriteNonVisualDrawingProperties(ns, pObj, nId, `Image ${nIndex}`);
    const aExt = EXT_BY_MIME[g.maMimeType] ?? 'png';
    const rid = rCxt.media({ aData: g.maData, aExt, aMime: g.maMimeType });
    return `<${ns}:pic${at('pic')}><${ns}:nvPicPr>${cNvPr}<${ns}:cNvPicPr><a:picLocks noChangeAspect="1"/></${ns}:cNvPicPr>${ns === 'p' ? '<p:nvPr/>' : ''}</${ns}:nvPicPr>`
      + `<${ns}:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></${ns}:blipFill>`
      + `<${ns}:spPr><a:xfrm><a:off x="${emu(aSnap.Left())}" y="${emu(aSnap.Top())}"/><a:ext cx="${emu(aSnap.GetWidth())}" cy="${emu(aSnap.GetHeight())}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></${ns}:spPr></${ns}:pic>`;
  }
  const sh = pObj.mpShape;
  const bTextFrame = !sh && pObj.GetObjIdentifier() === SdrObjKind.Text;
  if (!sh && !bTextFrame) return '';
  const cNvPr = WriteNonVisualDrawingProperties(ns, pObj, nId, bTextFrame ? `TextBox ${nIndex}` : `Shape ${nIndex}`);
  const nvNv = ns === 'p' ? '<p:nvPr/>' : '';
  const r = pObj.GetLogicRect();
  const w = r.GetWidth(), h = r.GetHeight();
  const body = (rCxt.text ?? ((p: SdrObject) => (p.maText ? p.maText.split('\n').map((l) => `<a:p><a:pPr algn="ctr"/>${l ? `<a:r><a:t>${escapeXml(l)}</a:t></a:r>` : ''}</a:p>`).join('') : '')))(pObj);
  const sInsets = rCxt.insets ? BodyPrInsets(rCxt.insets(pObj)) : '';
  if (bTextFrame) {
    // WriteTextShape: a text box growing with its text
    return `<${ns}:sp${at('sp')}><${ns}:nvSpPr>${cNvPr}<${ns}:cNvSpPr txBox="1"/>${nvNv}</${ns}:nvSpPr><${ns}:spPr><a:xfrm><a:off x="${emu(r.Left())}" y="${emu(r.Top())}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></${ns}:spPr>`
      + `<${ns}:txBody><a:bodyPr wrap="square"${sInsets} rtlCol="0"${anchorOf(pObj)}>${pObj.GetMergedItemSet().SDRATTR_TEXT_AUTOGROWHEIGHT === false ? '<a:noAutofit/>' : '<a:spAutoFit/>'}</a:bodyPr><a:lstStyle/>${body || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</${ns}:txBody></${ns}:sp>`;
  }
  const bLine = sh!.m_sType === 'line';
  const prst = bLine ? 'line' : GetOOXMLPresetGeometry(sh!.m_sType);
  const names = GetCustomShapeContent(sh!.m_sType)?.adjustNames ?? [];
  const av = sh!.m_sType.startsWith('ooxml-') && sh!.m_aAdjust ? sh!.m_aAdjust.map((v, k) => (v === undefined || !names[k] ? '' : `<a:gd name="${names[k]}" fmla="val ${Math.round(v)}"/>`)).join('') : '';
  const xf = `${sh!.m_nRotate ? ` rot="${Math.round(sh!.m_nRotate * 60000)}"` : ''}${sh!.m_bFlipH ? ' flipH="1"' : ''}${sh!.m_bFlipV ? ' flipV="1"' : ''}`;
  const fill = !bLine && sh!.m_aFill ? `<a:solidFill><a:srgbClr val="${color(sh!.m_aFill)}"/></a:solidFill>` : '<a:noFill/>';
  const lnXml = sh!.m_aLine ? `<a:ln w="${Math.round(sh!.m_aLine.width * 635)}"><a:solidFill><a:srgbClr val="${color(sh!.m_aLine.color)}"/></a:solidFill></a:ln>` : '<a:ln><a:noFill/></a:ln>';
  // a shape without an OOXML preset is written as its outline (ShapeExport::WriteCustomPolygon)
  const own = !bLine && (!!sh!.m_aGeometry || (prst === 'rect' && !['rectangle', 'ooxml-rect', 'rect'].includes(sh!.m_sType)));
  const geomXml = own ? WriteCustGeom(ShapePaths(sh!, emu(w), emu(h)), emu(w), emu(h)) : `<a:prstGeom prst="${prst}"><a:avLst>${av}</a:avLst></a:prstGeom>`;
  const anchor = sh!.m_eTextVertAdjust === 'top' ? 't' : sh!.m_eTextVertAdjust === 'bottom' ? 'b' : 'ctr';
  const text = body ? `<${ns}:txBody><a:bodyPr vertOverflow="clip" wrap="square"${sInsets} anchor="${anchor}"/><a:lstStyle/>${body}</${ns}:txBody>` : '';
  const xfrm = `<a:xfrm${xf}><a:off x="${emu(r.Left())}" y="${emu(r.Top())}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`;
  return bLine
    ? `<${ns}:cxnSp${at('cxnSp')}><${ns}:nvCxnSpPr>${cNvPr}<${ns}:cNvCxnSpPr/>${nvNv}</${ns}:nvCxnSpPr><${ns}:spPr>${xfrm}${geomXml}${lnXml}</${ns}:spPr></${ns}:cxnSp>`
    : `<${ns}:sp${at('sp')}><${ns}:nvSpPr>${cNvPr}<${ns}:cNvSpPr/>${nvNv}</${ns}:nvSpPr><${ns}:spPr>${xfrm}${geomXml}${fill}${lnXml}</${ns}:spPr>${text}</${ns}:sp>`;
}
