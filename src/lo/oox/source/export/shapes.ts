// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/export/shapes.cxx reduced
// ShapeExport for the drawing layer's objects, shared by the spreadsheet drawing part (xdr:) and the
// presentation slides (p:): a picture (WriteGraphicObjectShape: pic with its blip, the media
// written by the caller), a shape (WriteCustomShape: sp with its preset geometry, or its own
// outline as a custom geometry, the fill, line and shadow of shapepropertiescontext.ts, flips,
// rotation and its text as plain paragraphs, or the text the caller writes) and a line (cxnSp).
// A slanted shape (which DrawingML has not) is written as its slanted outline.
import { escapeXml } from '../../../xmloff/source/core/xmlparse.ts';
import { SdrObjKind, SdrTextVertAdjust, type SdrGraphic, type SdrObject } from '../../../svx/source/svdraw/svdobj.ts';
import { GetCustomShapeContent, GetOOXMLPresetGeometry } from '../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { WriteCustGeom } from '../drawingml/customshapegeometry.ts';
import { ShapePaths } from '../../../svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';
import { BodyPrInsets, type TextInsets } from './drawingml.ts';
import { WriteBlip, WriteFill, WriteShapeEffects, WriteUprightFill, type WriteGraphic } from '../drawingml/shapepropertiescontext.ts';
import { WriteOutline } from '../drawingml/lineproperties.ts';
import { GraphicLogicSize } from '../../../drawinglayer/source/attribute/sdrfillgraphicattribute.ts';
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import type { SdrShape } from '../../../sw/inc/frmfmt.ts';
import type { SdrPathObj } from '../../../svx/source/customshapes/EnhancedCustomShape2d.ts';
import { EXT_BY_MIME } from '../../../xmloff/source/core/xmluconv.ts';

const emu = (nHmm: number) => Math.round(nHmm * 360);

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
  /** The application's shapes do not turn their fills (ShapePropertiesImport's bUprightFill). */
  bUprightFill?: boolean;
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

/** WriteShapeTransformation: the unturned rectangle with the rotation (degrees, clockwise) and flips. */
const xfrmXml = (r: Rectangle, nRotate: number | undefined, bFlipH?: boolean, bFlipV?: boolean): string =>
  `<a:xfrm${nRotate ? ` rot="${Math.round(nRotate * 60000)}"` : ''}${bFlipH ? ' flipH="1"' : ''}${bFlipV ? ' flipV="1"' : ''}><a:off x="${emu(r.Left())}" y="${emu(r.Top())}"/><a:ext cx="${emu(r.GetWidth())}" cy="${emu(r.GetHeight())}"/></a:xfrm>`;

/** A shape's paths slanted (degrees) within a width that holds them; a single flip, which DrawingML applies last, turns the slant round. */
function ShearPaths(objs: SdrPathObj[], w: number, h: number, nShear: number, bMirrored: boolean): SdrPathObj[] {
  const k = Math.tan((nShear * Math.PI) / 180) * (bMirrored ? -1 : 1), nMove = (Math.abs(k) * h) / 2;
  const x = (px: number, py: number) => px - k * (py - h / 2) + nMove;
  const pt = (q: [number, number] | undefined): [number, number] | undefined => q && [x(q[0], q[1]), q[1]];
  return objs.map((o) => ({ ...o, polys: o.polys.map((p) => ({ ...p, pts: p.pts.map((q) => ({ ...q, x: x(q.x, q.y), ...(q.next ? { next: pt(q.next)! } : {}), ...(q.prev ? { prev: pt(q.prev)! } : {}) })) })) }));
}

/** The fill, line and shadow of a text frame or placeholder; none is written as none. */
export const WriteRectAttr = (r: SdrShape | undefined, w: number, h: number, fnGraphic: WriteGraphic): string =>
  (r ? `${WriteUprightFill(r, w, h, fnGraphic)}${r.m_aLine ? WriteOutline(r) : '<a:ln><a:noFill/></a:ln>'}${WriteShapeEffects(r.m_aShadow)}` : '<a:noFill/>');

/** ShapeExport::WriteShape for a picture, shape or line; '' for other objects. */
export function WriteShape(rCxt: ShapeExportContext, pObj: SdrObject, nId: number, nIndex: number): string {
  const { ns } = rCxt;
  const at = (k: 'sp' | 'pic' | 'cxnSp') => rCxt.attrs?.(k) ?? '';
  const fnGraphic = (g: SdrGraphic): string => rCxt.media({ aData: g.maData, aExt: EXT_BY_MIME[g.maMimeType] ?? 'png', aMime: g.maMimeType });
  const g = pObj.mpGraphic;
  if (g) {
    const cNvPr = WriteNonVisualDrawingProperties(ns, pObj, nId, `Image ${nIndex}`);
    const rid = fnGraphic(g);
    const it = pObj.GetMergedItemSet(), r = pObj.GetLogicRect(), crop = it.SDRATTR_GRAFCROP, mir = it.SDRATTR_GRAFMIRROR, size = crop && GraphicLogicSize(g);
    const at1 = (k: string, n: number, d: number) => (Math.round((n / d) * 100000) ? ` ${k}="${Math.round((n / d) * 100000)}"` : '');
    const src = crop && size ? `<a:srcRect${at1('l', crop.nLeft, size.width)}${at1('t', crop.nTop, size.height)}${at1('r', crop.nRight, size.width)}${at1('b', crop.nBottom, size.height)}/>` : '';
    const attr = it.XATTR_RECT ? `${it.XATTR_RECT.m_aFill ? WriteUprightFill({ ...it.XATTR_RECT, m_bFlipH: mir?.bHori, m_bFlipV: mir?.bVert }, r.GetWidth(), r.GetHeight(), fnGraphic) : ''}${it.XATTR_RECT.m_aLine ? WriteOutline(it.XATTR_RECT) : ''}${WriteShapeEffects(it.XATTR_RECT.m_aShadow)}` : '';
    return `<${ns}:pic${at('pic')}><${ns}:nvPicPr>${cNvPr}<${ns}:cNvPicPr><a:picLocks noChangeAspect="1"/></${ns}:cNvPicPr>${ns === 'p' ? '<p:nvPr/>' : ''}</${ns}:nvPicPr>`
      + `<${ns}:blipFill>${WriteBlip(rid, it.SDRATTR_GRAFTRANSPARENCE)}${src}<a:stretch><a:fillRect/></a:stretch></${ns}:blipFill>`
      + `<${ns}:spPr>${xfrmXml(r, pObj.GetRotateAngle(), mir?.bHori, mir?.bVert)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${attr}</${ns}:spPr></${ns}:pic>`;
  }
  const sh = pObj.mpShape;
  const bTextFrame = !sh && pObj.GetObjIdentifier() === SdrObjKind.Text;
  if (!sh && !bTextFrame) return '';
  const cNvPr = WriteNonVisualDrawingProperties(ns, pObj, nId, bTextFrame ? `TextBox ${nIndex}` : `Shape ${nIndex}`);
  const nvNv = ns === 'p' ? '<p:nvPr/>' : '';
  const r = pObj.GetLogicRect();
  const w = r.GetWidth(), h = r.GetHeight();
  const body = (rCxt.text ?? ((p: SdrObject) => (p.maText ? p.maText.split('\n').map((l) => `<a:p><a:pPr algn="ctr"/>${l ? `<a:r><a:t>${escapeXml(l)}</a:t></a:r>` : ''}</a:p>`).join('') : '')))(pObj);
  const it = pObj.GetMergedItemSet();
  const sWrap = it.SDRATTR_TEXT_WORDWRAP === false ? 'none' : 'square', sAnchorCtr = it.SDRATTR_TEXT_HORZADJUST === 'center' ? ' anchorCtr="1"' : '';
  const sInsets = rCxt.insets ? BodyPrInsets(rCxt.insets(pObj)) : '';
  if (bTextFrame) {
    // WriteTextShape: a text box growing with its text
    return `<${ns}:sp${at('sp')}><${ns}:nvSpPr>${cNvPr}<${ns}:cNvSpPr txBox="1"/>${nvNv}</${ns}:nvSpPr><${ns}:spPr>${xfrmXml(r, pObj.GetRotateAngle())}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${WriteRectAttr(it.XATTR_RECT, w, h, fnGraphic)}</${ns}:spPr>`
      + `<${ns}:txBody><a:bodyPr wrap="${sWrap}"${sInsets} rtlCol="0"${anchorOf(pObj)}${sAnchorCtr}>${it.SDRATTR_TEXT_FITTOSIZE_AUTOFIT ? '<a:normAutofit/>' : it.SDRATTR_TEXT_AUTOGROWHEIGHT === false ? '<a:noAutofit/>' : '<a:spAutoFit/>'}</a:bodyPr><a:lstStyle/>${body || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</${ns}:txBody></${ns}:sp>`;
  }
  const bLine = sh!.m_sType === 'line';
  const prst = bLine ? 'line' : GetOOXMLPresetGeometry(sh!.m_sType);
  const names = GetCustomShapeContent(sh!.m_sType)?.adjustNames ?? [];
  const av = sh!.m_sType.startsWith('ooxml-') && sh!.m_aAdjust ? sh!.m_aAdjust.map((v, k) => (v === undefined || !names[k] ? '' : `<a:gd name="${names[k]}" fmla="val ${Math.round(v)}"/>`)).join('') : '';
  const fill = !bLine ? (rCxt.bUprightFill ? WriteUprightFill : WriteFill)(sh!, w, h, fnGraphic) : '<a:noFill/>';
  const lnXml = WriteOutline(sh!) + WriteShapeEffects(sh!.m_aShadow);
  // a shape without an OOXML preset is written as its outline (ShapeExport::WriteCustomPolygon)
  const nShear = pObj.GetShearAngle();
  const own = nShear !== 0 || (!bLine && (!!sh!.m_aGeometry || (prst === 'rect' && !['rectangle', 'ooxml-rect', 'rect'].includes(sh!.m_sType))));
  // (the slanted outline's own rectangle, which the rotation turns about its centre, is as high and wider)
  const nWide = Math.round(Math.abs(Math.tan((nShear * Math.PI) / 180)) * h);
  const paths = !own ? [] : nShear ? ShearPaths(ShapePaths(sh!, emu(w), emu(h)), emu(w), emu(h), nShear, !!sh!.m_bFlipH !== !!sh!.m_bFlipV) : ShapePaths(sh!, emu(w), emu(h));
  const geomXml = own ? WriteCustGeom(paths, emu(w + nWide), emu(h)) : `<a:prstGeom prst="${prst}"><a:avLst>${av}</a:avLst></a:prstGeom>`;
  const anchor = sh!.m_eTextVertAdjust === 'top' ? 't' : sh!.m_eTextVertAdjust === 'bottom' ? 'b' : 'ctr';
  const text = body ? `<${ns}:txBody><a:bodyPr vertOverflow="clip" wrap="${sWrap}"${sInsets} anchor="${anchor}"${sAnchorCtr}${it.SDRATTR_TEXT_FITTOSIZE_AUTOFIT ? '><a:normAutofit/></a:bodyPr>' : '/>'}<a:lstStyle/>${body}</${ns}:txBody>` : '';
  const nL = r.Left() - Math.round(nWide / 2);
  const xfrm = xfrmXml(new Rectangle(nL, r.Top(), nL + w + nWide - 1, r.Bottom()), sh!.m_nRotate, sh!.m_bFlipH, sh!.m_bFlipV);
  return bLine
    ? `<${ns}:cxnSp${at('cxnSp')}><${ns}:nvCxnSpPr>${cNvPr}<${ns}:cNvCxnSpPr/>${nvNv}</${ns}:nvCxnSpPr><${ns}:spPr>${xfrm}${geomXml}${lnXml}</${ns}:spPr></${ns}:cxnSp>`
    : `<${ns}:sp${at('sp')}><${ns}:nvSpPr>${cNvPr}<${ns}:cNvSpPr/>${nvNv}</${ns}:nvSpPr><${ns}:spPr>${xfrm}${geomXml}${fill}${lnXml}</${ns}:spPr>${text}</${ns}:sp>`;
}
