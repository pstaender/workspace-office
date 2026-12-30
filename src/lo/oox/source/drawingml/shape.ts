// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/shapecontext.cxx reduced
// @upstream oox/source/drawingml/graphicshapecontext.cxx reduced
// @upstream oox/source/drawingml/shape.cxx reduced
// The DrawingML shape contexts (ShapeContext, GraphicShapeContext, ConnectorShapeContext) shared by
// the spreadsheet drawing part (xdr:) and the presentation slides (p:): pictures (pic with their
// a:blip), shapes (sp with a preset or custom geometry, the fill, line and shadow of
// shapepropertiescontext.ts, flips, rotation and the text as plain paragraphs) and connectors (cxnSp, as lines),
// with their name, description and hidden state, made into the port's SdrObject directly
// (Shape::createAndInsert without the oox shape model). A graphic frame is the application's
// (charts in Calc), as are the objects of a group (without them a group is reported). Linked pictures,
// picture effects and text formatting are left out and reported; a picture's crop, rotation and
// frame too, for an application that does not show them.
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { BlipTransparency, HasShapeAttr, ImportBlip, ImportShapeProperties, RectOf, type ShapePropertiesImport } from './shapepropertiescontext.ts';
import { GraphicLogicSize } from '../../../drawinglayer/source/attribute/sdrfillgraphicattribute.ts';
import { ImportCustGeom } from './customshapegeometry.ts';
import { ImportGroupShape } from './shapegroupcontext.ts';
import { GetCustomShapeContent } from '../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind, type SdrTextItems } from '../../../svx/source/svdraw/svdobj.ts';
import type { SdrShape } from '../../../sw/inc/frmfmt.ts';

/** EMU (English Metric Units, 360 per 1/100 mm). */
export const lclEmuToHmm = (n: number): number => Math.round(n / 360);

/** What reading a shape needs from the import (the theme's format scheme gives its styles' fills, lines and effects). */
export interface ShapeImportContext extends ShapePropertiesImport {
  /** Whether the application shows the rotation, crop, transparency and the line, fill and shadow of pictures; otherwise they are lost. */
  bObjectAttributes?: boolean;
  /** A graphic frame (graphicFrame) made into an object, or null when it is not supported (then lost). */
  graphicFrame?: (e: XmlElement, aRect: Rectangle) => SdrObject | null;
  /** An object of a group, its a:xfrm on the page (shapegroupcontext.ts); without it groups are lost. */
  groupChild?: (e: XmlElement) => SdrObject | null;
}

const ln = (e: XmlElement) => e.name.replace(/^.*:/, '');
const kid = (e: XmlElement | undefined, name: string) => (e ? childElements(e).find((c) => ln(c) === name) : undefined);
const num = (s: string | undefined) => { const n = Number(s); return Number.isFinite(n) ? n : 0; };
const textOf = (e: XmlElement | undefined): string => (e ? e.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('') : '');

export function findDeep(e: XmlElement | undefined, name: string): XmlElement | undefined {
  if (!e) return undefined;
  for (const c of childElements(e)) {
    if (ln(c) === name) return c;
    const f = findDeep(c, name);
    if (f) return f;
  }
  return undefined;
}

/** a:avLst: each guide sets the adjustment value of its name. */
function readAdjustments(shape: SdrShape, spPr: XmlElement | undefined): void {
  const names = GetCustomShapeContent(shape.m_sType)?.adjustNames ?? [];
  for (const gd of childElements(kid(kid(spPr, 'prstGeom'), 'avLst') ?? { name: '', attrs: new Map(), children: [] })) {
    const k = names.indexOf(gd.attrs.get('name') ?? ''), v = /^val\s+(-?\d+)/.exec(gd.attrs.get('fmla') ?? '');
    if (k >= 0 && v) (shape.m_aAdjust ??= [])[k] = parseInt(v[1]!, 10);
  }
}

/** The shape's rectangle from its a:xfrm (the unrotated rectangle), 1/100 mm; null without one. */
export function XfrmRect(el: XmlElement): Rectangle | null {
  const xfrm = kid(kid(el, 'spPr'), 'xfrm') ?? kid(el, 'xfrm') ?? findDeep(el, 'xfrm');
  const off = kid(xfrm, 'off'), ext = kid(xfrm, 'ext');
  if (!off || !ext) return null;
  const x = lclEmuToHmm(num(off.attrs.get('x'))), y = lclEmuToHmm(num(off.attrs.get('y')));
  return new Rectangle(x, y, x + Math.max(1, lclEmuToHmm(num(ext.attrs.get('cx')))) - 1, y + Math.max(1, lclEmuToHmm(num(ext.attrs.get('cy')))) - 1);
}

/** The paragraphs of a text body (a:p), their runs, breaks and fields as plain text, and each paragraph's level (a:pPr lvl). */
export function TextBodyParagraphs(txBody: XmlElement | undefined): { aText: string; nDepth: number }[] {
  if (!txBody) return [];
  return childElements(txBody).filter((p) => ln(p) === 'p').map((p) => ({
    aText: childElements(p).filter((r) => ln(r) === 'r' || ln(r) === 'br' || ln(r) === 'fld').map((r) => (ln(r) === 'br' ? '\n' : textOf(kid(r, 't')))).join(''),
    nDepth: num(kid(p, 'pPr')?.attrs.get('lvl')),
  }));
}

/**
 * The shape contexts for one shape element (sp, pic, cxnSp, graphicFrame, mc:AlternateContent)
 * at a rectangle (the anchor's; its a:xfrm without one); null when it is not read.
 */
export function ImportShape(rCxt: ShapeImportContext, el: XmlElement, aAnchorRect?: Rectangle): SdrObject | null {
  const { lost } = rCxt;
  let e = el;
  if (ln(e) === 'AlternateContent') {
    // mc:AlternateContent: the choice (shapes of newer versions), else the fallback
    const c = kid(e, 'Choice') ?? kid(e, 'Fallback');
    const inner = c && childElements(c)[0];
    if (!inner) return null;
    e = inner;
  }
  const kind = ln(e);
  if (kind === 'grpSp' && rCxt.groupChild) return ImportGroupShape(rCxt.groupChild, e, lost);
  if (kind === 'grpSp') { lost.add('Grouped shapes'); return null; }
  const aRect = aAnchorRect ?? XfrmRect(e);
  if (!aRect) return null;
  if (kind === 'graphicFrame') {
    const gd = findDeep(e, 'graphicData');
    const uri = gd?.attrs.get('uri') ?? '';
    const pObj = rCxt.graphicFrame?.(e, aRect) ?? null;
    if (!pObj) { lost.add(/chartex/.test(uri) ? 'Charts of the types new in Excel 2016 (box and whisker, funnel, treemap, waterfall …)' : /chart/.test(uri) ? 'Charts' : /diagram/.test(uri) ? 'SmartArt' : /table/.test(uri) ? 'Tables' : 'OLE objects'); return null; }
    const cNvPr = findDeep(kid(e, 'nvGraphicFramePr'), 'cNvPr');
    if (cNvPr?.attrs.get('name')) pObj.SetName(cNvPr.attrs.get('name')!);
    if (cNvPr?.attrs.get('descr')) pObj.SetDescription(cNvPr.attrs.get('descr')!);
    if (cNvPr?.attrs.get('title')) pObj.SetTitle(cNvPr.attrs.get('title')!);
    if (cNvPr?.attrs.get('hidden') === '1' || cNvPr?.attrs.get('hidden') === 'true') pObj.SetVisible(false);
    return pObj;
  }
  // nvSpPr / nvPicPr / nvCxnSpPr: the name, description and hidden state
  const cNvPr = findDeep(childElements(e).find((c) => /^nv/.test(ln(c))), 'cNvPr');
  const spPr = kid(e, 'spPr');
  const xfrm = kid(spPr, 'xfrm');
  const bFlipH = xfrm?.attrs.get('flipH') === '1' || xfrm?.attrs.get('flipH') === 'true';
  const bFlipV = xfrm?.attrs.get('flipV') === '1' || xfrm?.attrs.get('flipV') === 'true';
  const nRot = num(xfrm?.attrs.get('rot')) / 60000;
  let pObj: SdrObject;
  if (kind === 'pic') {
    const blip = findDeep(kid(e, 'blipFill'), 'blip');
    const g = ImportBlip(rCxt, blip);
    if (!g) { lost.add(blip?.attrs.get('r:link') || rCxt.rels.get(blip?.attrs.get('r:embed') ?? '')?.external ? 'Linked images' : 'Images'); return null; }
    const src = kid(kid(e, 'blipFill'), 'srcRect');
    const cut = (k: string) => { const v = src?.attrs.get(k) ?? '0'; return parseFloat(v) / (v.endsWith('%') ? 100 : 100000) || 0; };
    const [l, t, r, b] = [cut('l'), cut('t'), cut('r'), cut('b')], bCrop = !!(l || t || r || b);
    const prst = kid(spPr, 'prstGeom')?.attrs.get('prst') ?? 'rect';
    if (blip && childElements(blip).some((c) => ['grayscl', 'lum', 'duotone', 'biLevel', 'clrChange', 'alphaBiLevel', 'clrRepl', 'hsl', 'tint', 'fillOverlay'].includes(ln(c)))) lost.add('Picture effects');
    pObj = new SdrObject(SdrObjKind.Graphic, aRect);
    pObj.mpGraphic = g;
    if (!rCxt.bObjectAttributes) {
      if (bCrop) lost.add('Image cropping');
      if (nRot || bFlipH || bFlipV) lost.add('Rotated and flipped images (shown unrotated)');
    } else {
      const aAttr = ImportShapeProperties(rCxt, [spPr], kid(e, 'style'));
      if (!kid(spPr, 'ln')) aAttr.m_aLine = null;
      if ((prst !== 'rect' || kid(spPr, 'custGeom')) && !bCrop && GetCustomShapeContent(`ooxml-${prst}`)) {
        // GraphicShapeContext: a picture cut to a shape is that shape with a bitmap fill
        const nTrans = BlipTransparency(blip);
        const { m_nFillTransparence: _n, m_aGradient: _g, m_aHatch: _h, ...aLine } = aAttr;
        const pShape = new SdrObject(SdrObjKind.CustomShape, aRect);
        pShape.mpShape = { ...aLine, m_sType: `ooxml-${prst}`, m_aFill: '#ffffff', m_aFillBitmap: { aGraphic: g, eMode: 'stretch' }, ...(nTrans ? { m_nFillTransparence: nTrans } : {}), ...(bFlipH ? { m_bFlipH: true } : {}), ...(bFlipV ? { m_bFlipV: true } : {}), ...(nRot ? { m_nRotate: nRot } : {}) };
        readAdjustments(pShape.mpShape, spPr);
        pObj = pShape;
      } else {
        if (prst !== 'rect') lost.add('Pictures cut to a shape');
        const size = GraphicLogicSize(g);
        const aItems: SdrTextItems = {};
        if (HasShapeAttr(aAttr)) aItems.XATTR_RECT = RectOf(aAttr);
        if (nRot) aItems.SDRATTR_ROTATEANGLE = ((nRot % 360) + 360) % 360;
        if (bFlipH || bFlipV) aItems.SDRATTR_GRAFMIRROR = { bHori: bFlipH, bVert: bFlipV };
        if (BlipTransparency(blip)) aItems.SDRATTR_GRAFTRANSPARENCE = BlipTransparency(blip);
        if (bCrop && size) aItems.SDRATTR_GRAFCROP = { nLeft: Math.round(l * size.width), nTop: Math.round(t * size.height), nRight: Math.round(r * size.width), nBottom: Math.round(b * size.height) };
        else if (bCrop) lost.add('Image cropping');
        pObj.SetMergedItemSet(aItems);
      }
    }
  } else if (kind === 'sp' || kind === 'cxnSp') {
    const style = kid(e, 'style');
    const prst = kid(spPr, 'prstGeom')?.attrs.get('prst') ?? (kind === 'cxnSp' ? 'line' : 'rect');
    let type = `ooxml-${prst}`;
    const custGeom = kid(spPr, 'custGeom');
    const ext = kid(xfrm, 'ext');
    const aGeometry = custGeom ? ImportCustGeom(custGeom, num(ext?.attrs.get('cx')), num(ext?.attrs.get('cy'))) : null;
    if (custGeom) type = aGeometry ? 'ooxml-non-primitive' : 'ooxml-rect';
    else if (prst === 'line' || prst === 'straightConnector1') type = 'line';
    else if (!GetCustomShapeContent(type)) { lost.add(`Shapes of the type "${prst}" (shown as rectangles)`); type = 'ooxml-rect'; }
    const shape: SdrShape = { m_sType: type, m_aFill: null, m_aLine: null };
    if (aGeometry) shape.m_aGeometry = aGeometry;
    readAdjustments(shape, spPr);
    Object.assign(shape, ImportShapeProperties(rCxt, [spPr], style, type === 'line'));
    if (bFlipH) shape.m_bFlipH = true;
    if (bFlipV) shape.m_bFlipV = true;
    if (nRot) shape.m_nRotate = nRot;
    const bodyPr = findDeep(kid(e, 'txBody'), 'bodyPr');
    const anchor = bodyPr?.attrs.get('anchor');
    if (anchor === 't') shape.m_eTextVertAdjust = 'top';
    else if (anchor === 'b') shape.m_eTextVertAdjust = 'bottom';
    pObj = new SdrObject(type === 'line' ? SdrObjKind.Line : SdrObjKind.CustomShape, aRect);
    pObj.mpShape = shape;
    const txBody = kid(e, 'txBody');
    if (txBody) pObj.maText = TextBodyParagraphs(txBody).map((p) => p.aText).join('\n');
  } else return null;
  if (cNvPr) {
    const sName = cNvPr.attrs.get('name');
    if (sName) pObj.SetName(sName);
    const sDescr = cNvPr.attrs.get('descr');
    if (sDescr) pObj.SetDescription(sDescr);
    const sTitle = cNvPr.attrs.get('title');
    if (sTitle) pObj.SetTitle(sTitle);
    if (cNvPr.attrs.get('hidden') === '1' || cNvPr.attrs.get('hidden') === 'true') pObj.SetVisible(false);
  }
  return pObj;
}

