// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/filter/xml/sdxmlwrp.cxx reduced
// @upstream xmloff/source/draw/sdxmlimp.cxx reduced
// @upstream xmloff/source/draw/sdxmlexp.cxx reduced
// @upstream xmloff/source/draw/ximpstyl.cxx partial
// @upstream xmloff/source/draw/ximppage.cxx reduced
// @upstream xmloff/source/draw/ximpshap.cxx reduced
// OpenDocument presentations (ODP, OTP templates): SdXMLFilter's streams (content.xml,
// styles.xml, meta.xml, settings.xml) read into a DrawDocShell and written from one.
// Read and written: the slides (draw:page) with their names, hidden state (the drawing page
// style's presentation:visibility) and AutoLayout (the style:presentation-page-layout, its type
// told from its placeholders as SdXMLPresentationPageLayoutContext does, and written as
// ImpWriteAutoLayoutInfos writes it), their presentation objects (draw:frame with
// presentation:class title, subtitle, outline and notes: position, size, empty placeholder and
// text with the depth of text:list nesting, an outline's paragraph outside a list without its
// bullet), the notes pages' text, the slide
// size (the master page's page layout), the master page's title and outline areas, the
// presentation styles' character and paragraph attributes the style pool keeps, and the
// document properties (meta.xml). The text's paragraph and character properties are automatic
// styles (xmloff's txtprmap.ts), its bullets and numbers list styles (xmlnume.ts), its URL fields
// text:a and its line breaks text:line-break, as XMLTextParagraphExport and XMLParaContext have it.
// The slides' drawing objects (pictures in the package's Pictures, shapes, lines, polygons and
// text boxes with their paragraphs and alignment) are read and written by xmloff's shape contexts
// (ImportShape in ximpshap.ts, ExportShape in shapeexport.ts), in the order of the page.
// The slides' custom animations (the anim: timing tree) are read and written by xmloff's
// animation import and export, their targets the shapes and paragraphs of the ids
// (draw:id/xml:id) the shapes and text:p elements are written with.
// Not supported and reported in `lost`: other shapes (tables, charts, media, groups and what the
// shape contexts leave out), graphic bullets, more than one master page, animations of objects not
// imported, custom slide shows, header and footer settings and macros.
import { child, childElements, escapeXml, parseXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { readZip, writeZip, type ZipEntry } from '../../../../package/source/zipapi/zip.ts';
import { SfxDocumentMetaData } from '../../../../sfx2/source/doc/SfxDocumentMetaData.ts';
import { GetGeneratorString } from '../../../../unotools/source/config/docinfohelper.ts';
import { CleanParagraph, EqualItemValue, OutlinerMode, OutlinerParaObject, type EditParaItems, type OutlinerParagraph } from '../../../../editeng/source/outliner/outlobj.ts';
import { ExpandAttribs, SetAttribs, type CharAttribList, type EditCharItems } from '../../../../editeng/source/editeng/ContentNode.ts';
import { GetNumberFormat, ImplGetNumbering } from '../../../../editeng/source/outliner/outliner.ts';
import { IsItemize, type SvxNumRule } from '../../../../editeng/source/items/numitem.ts';
import { CH_LINEBR } from '../../../../editeng/source/editeng/impedit3.ts';
import { ExportParagraphProperties, ExportTextProperties, ImportParagraphProperties, ImportTextProperties } from '../../../../xmloff/source/text/txtprmap.ts';
import { ExportListStyle, ImportListStyle } from '../../../../xmloff/source/style/xmlnume.ts';
import { Point, Rectangle, Size } from '../../../../tools/source/generic/gen.ts';
import { FillStyle, SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust, type SdrGraphic, type SdrPageFillItems, type SdrTextItems } from '../../../../svx/source/svdraw/svdobj.ts';
import { ExportGradientStyle, ImportGradientStyle } from '../../../../xmloff/source/style/GradientStyle.ts';
import type { BGradient } from '../../../../basegfx/source/tools/gradienttools.ts';
import { ImportShape as ImportXMLShape } from '../../../../xmloff/source/draw/ximpshap.ts';
import { ExportShape as ExportXMLShape } from '../../../../xmloff/source/draw/shapeexport.ts';
import { EXT_BY_MIME, MIME_BY_EXT } from '../../../../xmloff/source/core/xmluconv.ts';
import { ImportAnimationNode, ImportTransitionNode, type AnimationTarget } from '../../../../xmloff/source/draw/animationimport.ts';
import { CollectAnimationTargets, ExportAnimationNode, ExportTransitionNode } from '../../../../xmloff/source/draw/animationexport.ts';
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { PageKind, PresObjKind } from '../../../inc/pres.ts';
import { PresChange } from '../../../inc/diadef.ts';
import { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdStyleSheetPool, SfxStyleFamily, type SdStyleItems, type SdStyleSheet } from '../../core/stlpool.ts';
import { DrawDocShell } from '../../ui/docshell/docshell.ts';
import * as S from '../../../inc/strings.ts';

export const MIME_ODP = 'application/vnd.oasis.opendocument.presentation';
export const MIME_OTP = 'application/vnd.oasis.opendocument.presentation-template';

export interface ImportODPResult { doc: DrawDocShell; lost: string[]; storage?: Map<string, Uint8Array>; template?: boolean }

const decodeXml = (b: Uint8Array): string => new TextDecoder().decode(b);
const attr = (e: XmlElement | undefined, n: string): string | undefined => e?.attrs.get(n);

// --- sax::Converter: measures in 1/100 mm ---

const UNIT_MM100: Record<string, number> = { cm: 1000, mm: 100, in: 2540, inch: 2540, pt: 2540 / 72, pc: 2540 / 6, px: 2540 / 96 };

/** convertMeasure to 1/100 mm; undefined for no or a broken value. */
export function convertMeasureToMm100(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = /^\s*(-?[\d.]+)\s*([a-z]*)\s*$/i.exec(s);
  if (!m) return undefined;
  const f = UNIT_MM100[m[2]!.toLowerCase() || 'cm'];
  return f === undefined ? undefined : Math.round(Number(m[1]) * f);
}
/** convertMeasureToXML from 1/100 mm, in cm as LibreOffice writes them. */
const mm100ToXml = (n: number): string => `${Number((n / 1000).toFixed(3))}cm`;
const ptToMm100 = (s: string | undefined): number | undefined => {
  const m = s ? /^([\d.]+)pt$/.exec(s) : null;
  return m ? Math.round(Number(m[1]) * 2540 / 72) : convertMeasureToMm100(s);
};
const mm100ToPt = (n: number): string => `${Number((n * 72 / 2540).toFixed(1))}pt`;

// --- the presentation styles: "<layout>~LT~<name>" in the pool, "<layout>-<name>" in the file ---

/** The file's suffix of each layout style (SdXMLExport's presentation style names). */
const STYLE_SUFFIX: [string, string][] = [
  [S.STR_LAYOUT_TITLE, 'title'],
  [S.STR_LAYOUT_SUBTITLE, 'subtitle'],
  [S.STR_LAYOUT_NOTES, 'notes'],
  [S.STR_LAYOUT_BACKGROUND, 'background'],
  [S.STR_LAYOUT_BACKGROUNDOBJECTS, 'backgroundobjects'],
  ...Array.from({ length: 9 }, (_, i): [string, string] => [`${S.STR_LAYOUT_OUTLINE} ${i + 1}`, `outline${i + 1}`]),
];
const fileStyleName = (rLayout: string, rPoolName: string): string | undefined => {
  const sSuffix = rPoolName.slice(rLayout.length + S.SD_LT_SEPARATOR.length);
  const e = STYLE_SUFFIX.find(([n]) => n === sSuffix);
  return e ? `${rLayout}-${e[1]}` : undefined;
};
const poolStyleName = (rLayout: string, rFileName: string): string | undefined => {
  const e = STYLE_SUFFIX.find(([, f]) => `${rLayout}-${f}` === rFileName);
  return e ? rLayout + S.SD_LT_SEPARATOR + e[0] : undefined;
};

/** The items of a style:style's properties the pool keeps. */
function ImportStyleItems(e: XmlElement, lost?: Set<string>): SdStyleItems {
  const r: SdStyleItems = { ...ImportTextProperties(child(e, 'style:text-properties')), ...ImportParagraphProperties(child(e, 'style:paragraph-properties')) };
  const list = child(child(e, 'style:graphic-properties'), 'text:list-style');
  if (list && childElements(list).length) r.EE_PARA_NUMBULLET = ImportListStyle(list, SdStyleSheetPool.GetStandardNumRule(), lost);
  return r;
}

/** A pool style as a style:style of the presentation family (its own items). */
function ExportStyle(rName: string, rParent: string | undefined, r: Readonly<SdStyleItems>, bPresentation = true): string {
  const t = ExportTextProperties(r);
  // (the pool keeps no line attributes: presentation objects have no line, as LibreOffice's styles say)
  const g: string[] = bPresentation ? ['draw:stroke="none"'] : [];
  if (r.XATTR_FILLCOLOR === null) g.push('draw:fill="none"');
  else if (r.XATTR_FILLCOLOR) g.push(`draw:fill="solid" draw:fill-color="${r.XATTR_FILLCOLOR}"`);
  if (r.SDRATTR_TEXT_VERTADJUST === 1) g.push('draw:textarea-vertical-align="middle"');
  if (r.SDRATTR_TEXT_AUTOGROWHEIGHT !== undefined) g.push(`draw:auto-grow-height="${r.SDRATTR_TEXT_AUTOGROWHEIGHT}"`);
  if (r.SDRATTR_TEXT_FITTOSIZE_AUTOFIT) g.push('style:shrink-to-fit="true"');
  const list = r.EE_PARA_NUMBULLET ? ExportListStyle(rName, r.EE_PARA_NUMBULLET) : '';
  return `<style:style style:name="${escapeXml(rName)}" style:family="presentation"${rParent ? ` style:parent-style-name="${escapeXml(rParent)}"` : ''}>`
    + (g.length || list ? `<style:graphic-properties ${g.join(' ')}>${list}</style:graphic-properties>` : '')
    + ExportParagraphProperties(r)
    + (t ? `<style:text-properties ${t}/>` : '')
    + '</style:style>';
}

// --- SdXMLPresentationPageLayoutContext: the AutoLayout of a presentation page layout ---

interface Placeholder { name: string; x: number }

/** SdXMLPresentationPageLayoutContext::endFastElement: the layout type told from the placeholders. */
export function PresentationPageLayoutType(maList: readonly Placeholder[]): AutoLayout {
  const A = AutoLayout;
  let mnTypeId: AutoLayout = A.AUTOLAYOUT_NONE;
  if (maList.length === 0) return mnTypeId;
  const pObj0 = maList[0]!;
  if (pObj0.name === 'handout') {
    switch (maList.length) {
      case 1: mnTypeId = A.AUTOLAYOUT_HANDOUT1; break;
      case 2: mnTypeId = A.AUTOLAYOUT_HANDOUT2; break;
      case 3: mnTypeId = A.AUTOLAYOUT_HANDOUT3; break;
      case 4: mnTypeId = A.AUTOLAYOUT_HANDOUT4; break;
      case 9: mnTypeId = A.AUTOLAYOUT_HANDOUT9; break;
      default: mnTypeId = A.AUTOLAYOUT_HANDOUT6;
    }
  } else {
    switch (maList.length) {
      case 1: {
        if (pObj0.name === 'title') mnTypeId = A.AUTOLAYOUT_TITLE_ONLY;
        else mnTypeId = A.AUTOLAYOUT_ONLY_TEXT;
        break;
      }
      case 2: {
        const pObj1 = maList[1]!;
        if (pObj1.name === 'subtitle') mnTypeId = A.AUTOLAYOUT_TITLE;
        else if (pObj1.name === 'outline') mnTypeId = A.AUTOLAYOUT_TITLE_CONTENT;
        else if (pObj1.name === 'chart') mnTypeId = A.AUTOLAYOUT_CHART;
        else if (pObj1.name === 'table') mnTypeId = A.AUTOLAYOUT_TAB;
        else if (pObj1.name === 'object') mnTypeId = A.AUTOLAYOUT_OBJ;
        else if (pObj1.name === 'vertical_outline') {
          if (pObj0.name === 'vertical_title') mnTypeId = A.AUTOLAYOUT_VTITLE_VCONTENT;
          else mnTypeId = A.AUTOLAYOUT_TITLE_VCONTENT;
        } else mnTypeId = A.AUTOLAYOUT_NOTES;
        break;
      }
      case 3: {
        const pObj1 = maList[1]!;
        const pObj2 = maList[2]!;
        if (pObj1.name === 'outline') {
          if (pObj2.name === 'outline') mnTypeId = A.AUTOLAYOUT_TITLE_2CONTENT;
          else if (pObj2.name === 'chart') mnTypeId = A.AUTOLAYOUT_TEXTCHART;
          else if (pObj2.name === 'graphic') mnTypeId = A.AUTOLAYOUT_TEXTCLIP;
          else {
            if (pObj1.x < pObj2.x) mnTypeId = A.AUTOLAYOUT_TEXTOBJ; // outline left, object right
            else mnTypeId = A.AUTOLAYOUT_TEXTOVEROBJ; // outline top, object right
          }
        } else if (pObj1.name === 'chart') {
          mnTypeId = A.AUTOLAYOUT_CHARTTEXT;
        } else if (pObj1.name === 'graphic') {
          if (pObj2.name === 'vertical_outline') mnTypeId = A.AUTOLAYOUT_TITLE_2VTEXT;
          else mnTypeId = A.AUTOLAYOUT_CLIPTEXT;
        } else if (pObj1.name === 'vertical_outline') {
          mnTypeId = A.AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT;
        } else {
          if (pObj1.x < pObj2.x) mnTypeId = A.AUTOLAYOUT_OBJTEXT; // left, right
          else mnTypeId = A.AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT; // top, bottom
        }
        break;
      }
      case 4: {
        const pObj1 = maList[1]!;
        const pObj2 = maList[2]!;
        if (pObj1.name === 'object') {
          if (pObj1.x < pObj2.x) mnTypeId = A.AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT;
          else mnTypeId = A.AUTOLAYOUT_TITLE_2CONTENT_CONTENT;
        } else {
          mnTypeId = A.AUTOLAYOUT_TITLE_CONTENT_2CONTENT;
        }
        break;
      }
      case 5: {
        const pObj1 = maList[1]!;
        if (pObj1.name === 'object') mnTypeId = A.AUTOLAYOUT_TITLE_4CONTENT;
        else mnTypeId = A.AUTOLAYOUT_4CLIPART;
        break;
      }
      case 7: {
        mnTypeId = A.AUTOLAYOUT_TITLE_6CONTENT; // tdf#141978: Apply 6content layout
        break;
      }
      default: {
        mnTypeId = A.AUTOLAYOUT_NONE;
        break;
      }
    }
  }
  return mnTypeId;
}

// --- ImpXMLAutoLayoutInfo and ImpWriteAutoLayoutInfos ---

/** tools::Rectangle's arithmetic as the layout export uses it (inclusive right and bottom). */
class TRect {
  L: number; T: number; R: number; B: number;
  constructor(p: Point, s: Size) { this.L = p.X(); this.T = p.Y(); this.R = p.X() + s.Width() - 1; this.B = p.Y() + s.Height() - 1; }
  clone(): TRect { const r = new TRect(new Point(0, 0), new Size(1, 1)); Object.assign(r, this); return r; }
  GetWidth(): number { const n = this.R - this.L; return n >= 0 ? n + 1 : n - 1; }
  GetHeight(): number { const n = this.B - this.T; return n >= 0 ? n + 1 : n - 1; }
  setWidth(n: number): void { this.R = this.L + n - 1; }
  setHeight(n: number): void { this.B = this.T + n - 1; }
  AdjustLeft(n: number): void { this.L += Math.trunc(n); }
  AdjustTop(n: number): void { this.T += Math.trunc(n); }
}

/** ImpXMLAutoLayoutInfo's title and presentation rectangles for a page size (no borders). */
function AutoLayoutInfoRects(mnType: AutoLayout, aPageSize: Size): { maTitleRect: TRect; maPresRect: TRect } {
  const aPagePos = new Point(0, 0);
  const aPageInnerSize = aPageSize.clone();
  let aTitlePos = aPagePos.clone();
  let aTitleSize = aPageInnerSize.clone();
  const T = Math.trunc;
  if (mnType === AutoLayout.AUTOLAYOUT_NOTES) {
    aTitleSize.setHeight(T(aTitleSize.Height() / 2.5));
    const aPos = aTitlePos.clone();
    aPos.AdjustY(T(aTitleSize.Height() * 0.083));
    const aPartArea = aTitleSize;
    const aSize = new Size(0, 0);
    // scale handout rectangle using actual page size
    let fH = aPartArea.Width() / aPageSize.Width();
    const fV = aPartArea.Height() / aPageSize.Height();
    if (fH > fV) fH = fV;
    aSize.setWidth(T(fH * aPageSize.Width()));
    aSize.setHeight(T(fH * aPageSize.Height()));
    aPos.AdjustX(T((aPartArea.Width() - aSize.Width()) / 2));
    aPos.AdjustY(T((aPartArea.Height() - aSize.Height()) / 2));
    aTitlePos = aPos;
    aTitleSize = aSize;
  } else if (mnType === AutoLayout.AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT || mnType === AutoLayout.AUTOLAYOUT_VTITLE_VCONTENT) {
    const aClassicTPos = new Point(aTitlePos.X() + T(aTitleSize.Width() * 0.0735), aTitlePos.Y() + T(aTitleSize.Height() * 0.083));
    const aClassicTSize = new Size(T(aTitleSize.Width() * 0.854), T(aTitleSize.Height() * 0.167));
    const aLPos = aPagePos.clone();
    const aLSize = aPageInnerSize.clone();
    const aClassicLPos = new Point(aLPos.X() + T(aLSize.Width() * 0.0735), aLPos.Y() + T(aLSize.Height() * 0.472));
    const aClassicLSize = new Size(T(aLSize.Width() * 0.854), T(aLSize.Height() * 0.444));
    aTitlePos.setX((aClassicTPos.X() + aClassicTSize.Width()) - aClassicTSize.Height());
    aTitlePos.setY(aClassicTPos.Y());
    aTitleSize.setWidth(aClassicTSize.Height());
    aTitleSize.setHeight((aClassicLPos.Y() + aClassicLSize.Height()) - aClassicTPos.Y());
  } else {
    aTitlePos.AdjustX(T(aTitleSize.Width() * 0.0735));
    aTitlePos.AdjustY(T(aTitleSize.Height() * 0.083));
    aTitleSize.setWidth(T(aTitleSize.Width() * 0.854));
    aTitleSize.setHeight(T(aTitleSize.Height() * 0.167));
  }
  const maTitleRect = new TRect(aTitlePos, aTitleSize);

  // layout rectangle aligning
  let aLayoutPos = aPagePos.clone();
  const aLayoutSize = aPageInnerSize.clone();
  if (mnType === AutoLayout.AUTOLAYOUT_NOTES) {
    aLayoutPos.AdjustX(T(aLayoutSize.Width() * 0.0735));
    aLayoutPos.AdjustY(T(aLayoutSize.Height() * 0.472));
    aLayoutSize.setWidth(T(aLayoutSize.Width() * 0.854));
    aLayoutSize.setHeight(T(aLayoutSize.Height() * 0.444));
  } else if (mnType === AutoLayout.AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT || mnType === AutoLayout.AUTOLAYOUT_VTITLE_VCONTENT) {
    const aClassicTPos = new Point(aTitlePos.X() + T(aTitleSize.Width() * 0.0735), aTitlePos.Y() + T(aTitleSize.Height() * 0.083));
    const aClassicTSize = new Size(T(aTitleSize.Width() * 0.854), T(aTitleSize.Height() * 0.167));
    const aClassicLPos = new Point(aLayoutPos.X() + T(aLayoutSize.Width() * 0.0735), aLayoutPos.Y() + T(aLayoutSize.Height() * 0.472));
    const aClassicLSize = new Size(T(aLayoutSize.Width() * 0.854), T(aLayoutSize.Height() * 0.444));
    aLayoutPos.setX(aClassicLPos.X());
    aLayoutPos.setY(aClassicTPos.Y());
    aLayoutSize.setWidth((aClassicLPos.X() + aClassicLSize.Width()) - (aClassicTSize.Height() + (aClassicLPos.Y() - (aClassicTPos.Y() + aClassicTSize.Height()))));
    aLayoutSize.setHeight((aClassicLPos.Y() + aClassicLSize.Height()) - aClassicTPos.Y());
  } else if (mnType === AutoLayout.AUTOLAYOUT_ONLY_TEXT) {
    aLayoutPos = aTitlePos.clone();
    aLayoutSize.setWidth(aTitleSize.Width());
    aLayoutSize.setHeight(T(aLayoutSize.Height() * 0.825));
  } else {
    aLayoutPos.AdjustX(T(aLayoutSize.Width() * 0.0735));
    aLayoutPos.AdjustY(T(aLayoutSize.Height() * 0.278));
    aLayoutSize.setWidth(T(aLayoutSize.Width() * 0.854));
    aLayoutSize.setHeight(T(aLayoutSize.Height() * 0.630));
  }
  return { maTitleRect, maPresRect: new TRect(aLayoutPos, aLayoutSize) };
}

/** ImpWriteAutoLayoutInfos for one layout: its placeholders (the handout layouts are not written). */
function AutoLayoutPlaceholders(nType: AutoLayout, aPageSize: Size): string {
  const { maTitleRect, maPresRect } = AutoLayoutInfoRects(nType, aPageSize);
  const out: string[] = [];
  const W = (aStr: string, rRect: TRect): void => {
    out.push(`<presentation:placeholder presentation:object="${aStr}" svg:x="${mm100ToXml(rRect.L)}" svg:y="${mm100ToXml(rRect.T)}" svg:width="${mm100ToXml(rRect.GetWidth())}" svg:height="${mm100ToXml(rRect.GetHeight())}"/>`);
  };
  const L = (r: TRect): TRect => { const a = r.clone(); a.setWidth(Math.trunc(a.GetWidth() * 0.488)); return a; };
  const RightOf = (a: TRect): TRect => { const r = a.clone(); r.AdjustLeft(r.GetWidth() * 1.05); return r; };
  const Top = (r: TRect): TRect => { const a = r.clone(); a.setHeight(Math.trunc(a.GetHeight() * 0.477)); return a; };
  const Below = (a: TRect): TRect => { const r = a.clone(); r.AdjustTop(r.GetHeight() * 1.095); return r; };
  const A = AutoLayout;
  switch (nType) {
    case A.AUTOLAYOUT_TITLE: W('title', maTitleRect); W('subtitle', maPresRect); break;
    case A.AUTOLAYOUT_TITLE_CONTENT: W('title', maTitleRect); W('outline', maPresRect); break;
    case A.AUTOLAYOUT_CHART: W('title', maTitleRect); W('chart', maPresRect); break;
    case A.AUTOLAYOUT_TITLE_2CONTENT: { const l = L(maPresRect); W('title', maTitleRect); W('outline', l); W('outline', RightOf(l)); break; }
    case A.AUTOLAYOUT_TEXTCHART: { const l = L(maPresRect); W('title', maTitleRect); W('outline', l); W('chart', RightOf(l)); break; }
    case A.AUTOLAYOUT_TEXTCLIP: { const l = L(maPresRect); W('title', maTitleRect); W('outline', l); W('graphic', RightOf(l)); break; }
    case A.AUTOLAYOUT_CHARTTEXT: { const l = L(maPresRect); W('title', maTitleRect); W('chart', l); W('outline', RightOf(l)); break; }
    case A.AUTOLAYOUT_TAB: W('title', maTitleRect); W('table', maPresRect); break;
    case A.AUTOLAYOUT_CLIPTEXT: { const l = L(maPresRect); W('title', maTitleRect); W('graphic', l); W('outline', RightOf(l)); break; }
    case A.AUTOLAYOUT_TEXTOBJ: { const l = L(maPresRect); W('title', maTitleRect); W('outline', l); W('object', RightOf(l)); break; }
    case A.AUTOLAYOUT_OBJ: W('title', maTitleRect); W('object', maPresRect); break;
    case A.AUTOLAYOUT_TITLE_CONTENT_2CONTENT: {
      const aLeft = L(maPresRect);
      const aRightTop = RightOf(aLeft);
      aRightTop.setHeight(Math.trunc(aRightTop.GetHeight() * 0.477));
      W('title', maTitleRect); W('outline', aLeft); W('object', aRightTop); W('object', Below(aRightTop));
      break;
    }
    case A.AUTOLAYOUT_OBJTEXT: { const l = L(maPresRect); W('title', maTitleRect); W('object', l); W('outline', RightOf(l)); break; }
    case A.AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT: { const t = Top(maPresRect); W('title', maTitleRect); W('object', t); W('outline', Below(t)); break; }
    case A.AUTOLAYOUT_TITLE_2CONTENT_CONTENT: {
      const aLeftTop = L(maPresRect);
      const aRight = RightOf(aLeftTop);
      aLeftTop.setHeight(Math.trunc(aLeftTop.GetHeight() * 0.477));
      W('title', maTitleRect); W('object', aLeftTop); W('object', Below(aLeftTop)); W('outline', aRight);
      break;
    }
    case A.AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT: {
      const aTopLeft = Top(maPresRect);
      const aBottom = Below(aTopLeft);
      aTopLeft.setWidth(Math.trunc(aTopLeft.GetWidth() * 0.488));
      W('title', maTitleRect); W('object', aTopLeft); W('object', RightOf(aTopLeft)); W('outline', aBottom);
      break;
    }
    case A.AUTOLAYOUT_TEXTOVEROBJ: { const t = Top(maPresRect); W('title', maTitleRect); W('outline', t); W('object', Below(t)); break; }
    case A.AUTOLAYOUT_TITLE_4CONTENT:
    case A.AUTOLAYOUT_4CLIPART: {
      const s = nType === A.AUTOLAYOUT_4CLIPART ? 'graphic' : 'object';
      const aTopLeft = Top(maPresRect);
      aTopLeft.setWidth(Math.trunc(aTopLeft.GetWidth() * 0.488));
      const aTopRight = RightOf(aTopLeft);
      W('title', maTitleRect); W(s, aTopLeft); W(s, aTopRight); W(s, Below(aTopLeft)); W(s, Below(aTopRight));
      break;
    }
    case A.AUTOLAYOUT_TITLE_ONLY: W('title', maTitleRect); break;
    case A.AUTOLAYOUT_NOTES: W('page', maTitleRect); W('notes', maPresRect); break;
    case A.AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT: {
      const aTop = maPresRect.clone();
      aTop.setHeight(Math.trunc(aTop.GetHeight() * 0.488));
      const aBottom = aTop.clone();
      aBottom.AdjustTop(aBottom.GetHeight() * 1.05);
      W('vertical_title', maTitleRect); W('vertical_outline', aTop); W('chart', aBottom);
      break;
    }
    case A.AUTOLAYOUT_VTITLE_VCONTENT: W('vertical_title', maTitleRect); W('vertical_outline', maPresRect); break;
    case A.AUTOLAYOUT_TITLE_VCONTENT: W('title', maTitleRect); W('vertical_outline', maPresRect); break;
    case A.AUTOLAYOUT_TITLE_2VTEXT: { const l = L(maPresRect); W('title', maTitleRect); W('graphic', l); W('vertical_outline', RightOf(l)); break; }
    case A.AUTOLAYOUT_ONLY_TEXT: W('subtitle', maPresRect); break;
    case A.AUTOLAYOUT_TITLE_6CONTENT: {
      const aTopLeft = Top(maPresRect);
      aTopLeft.setWidth(Math.trunc(aTopLeft.GetWidth() * 0.322));
      const aTopCenter = RightOf(aTopLeft);
      const aTopRight = aTopLeft.clone();
      aTopRight.AdjustLeft(aTopRight.GetWidth() * 2 * 1.05);
      W('title', maTitleRect);
      for (const r of [aTopLeft, aTopCenter, aTopRight]) W('graphic', r);
      for (const r of [aTopLeft, aTopCenter, aTopRight]) W('graphic', Below(r));
      break;
    }
    default: break;
  }
  return out.join('');
}

/** ImpXMLAutoLayoutInfo::IsCreateNecessary */
const IsCreateNecessary = (nTyp: AutoLayout): boolean => nTyp !== AutoLayout.AUTOLAYOUT_NONE;

// --- text ---

/** The automatic styles a text's paragraphs, spans and lists name (family paragraph, text or list). */
type TextStyleLookup = (sFamily: string, sName: string | undefined) => XmlElement | undefined;

/** What the paragraphs of a text take where they give nothing: the numbering rule, and the attributes of the frame's own style. */
interface TextDefaults { aRule: SvxNumRule; aParaItems?: EditParaItems; aCharItems?: EditCharItems }

/** A style's items with its parents' (the nearest wins). */
function StyleChain<T extends object>(fnStyle: TextStyleLookup | undefined, sFamily: string, sName: string | undefined, fnItems: (e: XmlElement) => T): T {
  let r = {} as T;
  for (let n = 0, st = fnStyle?.(sFamily, sName); st && n < 20; n++, st = fnStyle?.(sFamily, attr(st, 'style:parent-style-name'))) r = { ...fnItems(st), ...r };
  return r;
}
const textItems = (e: XmlElement): EditCharItems => ImportTextProperties(child(e, 'style:text-properties'));
const paragraphItems = (e: XmlElement): EditParaItems => ImportParagraphProperties(child(e, 'style:paragraph-properties'));

/**
 * The paragraphs of a draw:text-box: text:p and text:h, and those in text:list (depth by nesting,
 * their numbering rule the list's style, XMLTextListBlockContext and XMLTextListItemContext), with
 * their paragraph style's items, and their spans' (and paragraph style's) character properties and
 * links as attribute runs (XMLParaContext, XMLImpSpanContext_Impl, XMLImpHyperlinkContext_Impl).
 */
function ImportParagraphs(box: XmlElement, bOutline: boolean, lost: Set<string>, aIds?: Map<string, number>, fnStyle?: TextStyleLookup, rDefaults?: TextDefaults): OutlinerParagraph[] {
  const out: OutlinerParagraph[] = [];
  const aRule = rDefaults?.aRule ?? SdStyleSheetPool.GetStandardNumRule();
  /** the list styles read, null for one that is the default rule */
  const aRules = new Map<string, SvxNumRule | null>();
  const ruleOf = (sName: string | undefined): SvxNumRule | null => {
    if (!sName) return null;
    let r = aRules.get(sName);
    if (r === undefined) {
      const e = fnStyle?.('list', sName);
      r = e ? ImportListStyle(e, aRule, lost) : null;
      if (r && aRule.every((f, i) => EqualItemValue(f, r![i]))) r = null;
      aRules.set(sName, r);
    }
    return r;
  };
  /** the paragraphs a list begins with that does not continue the one before (mbRestartNumbering) */
  const aRestart = new Set<number>();
  let bRestart = false;
  let nStartValue: number | undefined;
  const walk = (e: XmlElement, nLevel: number, sList: string | undefined, bHeader: boolean): void => {
    for (const c of childElements(e)) {
      if (c.name === 'text:p' || c.name === 'text:h') {
        // the paragraph's id (an animation's target)
        const sId = attr(c, 'xml:id') ?? attr(c, 'text:id');
        if (sId && aIds) aIds.set(sId, out.length);
        const nDepth = bOutline ? Math.max(0, nLevel - 1) : nLevel - 1;
        // an outline paragraph outside a list has no bullet, nor a list's header
        const bNoBullet = (bOutline && nLevel === 0) || (nLevel > 0 && bHeader);
        const sStyle = attr(c, 'text:style-name');
        const aList = nLevel > 0 ? ruleOf(sList) : null;
        const maParaAttribs: EditParaItems = { ...rDefaults?.aParaItems, ...StyleChain(fnStyle, 'paragraph', sStyle, paragraphItems), ...(aList ? { EE_PARA_NUMBULLET: aList } : {}) };
        let s = '';
        let runs: CharAttribList = [];
        const add = (sText: string, r: EditCharItems): void => {
          if (!sText) return;
          s += sText;
          runs = SetAttribs(ExpandAttribs(runs, s.length - sText.length, s.length - sText.length, sText.length, {}), s.length, s.length - sText.length, s.length, r);
        };
        const text = (n: XmlElement, r: EditCharItems): void => {
          for (const k of n.children) {
            if (typeof k === 'string') add(k, r);
            else if (k.name === 'text:s') add(' '.repeat(Number(attr(k, 'text:c') ?? 1) || 1), r);
            else if (k.name === 'text:tab') add('\t', r);
            else if (k.name === 'text:line-break') add(CH_LINEBR, r);
            else if (k.name === 'text:span') text(k, { ...r, ...StyleChain(fnStyle, 'text', attr(k, 'text:style-name'), textItems) });
            else if (k.name === 'text:a') {
              const sHRef = attr(k, 'xlink:href');
              text(k, { ...r, ...StyleChain(fnStyle, 'text', attr(k, 'text:style-name'), textItems), ...(sHRef ? { EE_FEATURE_FIELD: sHRef } : {}) });
            } else if (k.name === 'text:page-number' || k.name === 'presentation:footer' || k.name === 'presentation:date-time' || k.name === 'presentation:header') {
              lost.add('Fields');
            } else text(k, r);
          }
        };
        text(c, { ...rDefaults?.aCharItems, ...StyleChain(fnStyle, 'paragraph', sStyle, textItems) });
        if (nLevel > 0 && bRestart) { aRestart.add(out.length); bRestart = false; }
        out.push(CleanParagraph({ aText: s, nDepth, ...(bNoBullet ? { bBulletState: false } : {}), ...(nStartValue !== undefined ? { nNumberingStartValue: nStartValue } : {}), maCharAttribs: runs, maParaAttribs }));
        nStartValue = undefined;
      } else if (c.name === 'text:list') {
        if (nLevel === 0) bRestart = attr(c, 'text:continue-numbering') !== 'true' && !attr(c, 'text:continue-list');
        walk(c, nLevel + 1, attr(c, 'text:style-name') ?? sList, bHeader);
      } else if (c.name === 'text:list-item' || c.name === 'text:list-header') {
        const sStart = attr(c, 'text:start-value');
        if (sStart !== undefined && Number.isFinite(Number(sStart))) nStartValue = Number(sStart);
        walk(c, nLevel, sList, c.name === 'text:list-header');
      }
    }
  };
  walk(box, 0, undefined, false);
  // a list of its own starts its numbers again where the outliner would go on
  const fnRule = () => aRule;
  for (const n of aRestart) {
    const p = out[n]!, fmt = p.bBulletState === false ? null : GetNumberFormat(p, fnRule);
    if (!fmt || IsItemize(fmt) || p.nNumberingStartValue !== undefined) continue;
    if (ImplGetNumbering(out, n, fmt, fnRule) !== (fmt.nStart ?? 1)) out[n] = { ...p, nNumberingStartValue: 1 }; // counted from the format's start
  }
  return out;
}

/** The automatic styles the paragraphs' attributes are written as (XMLTextParagraphExport's P, T and L styles). */
interface TextStyleContext {
  /** The automatic paragraph style with these properties elements (P1 …). */
  paragraph: (sProps: string) => string;
  /** The automatic text style of these text properties (T1 …). */
  text: (sProps: string) => string;
  /** The automatic list style of a numbering rule (L1 …). */
  list: (aRule: SvxNumRule) => string;
}

/**
 * The text:p and text:list elements of a text object (XMLTextParagraphExport::exportParagraph and
 * exportListChange, each paragraph in a list of its own). rObject are the text attributes the
 * object has itself, aRule the numbering rule its paragraphs take from their style.
 */
function ExportParagraphs(pOPO: OutlinerParaObject | null, bOutline: boolean, rStyles?: TextStyleContext, rObject: Readonly<SdrTextItems> = {}, aRule: SvxNumRule = SdStyleSheetPool.GetStandardNumRule()): string {
  if (!pOPO) return '';
  const chars = (s: string): string => escapeXml(s).replace(/\t/g, '<text:tab/>').replaceAll(CH_LINEBR, '<text:line-break/>').replace(/ {2,}/g, (m) => ` <text:s${m.length > 2 ? ` text:c="${m.length - 1}"` : ''}/>`);
  const para = (p: OutlinerParagraph): string => {
    // the paragraph's attributes as its paragraph style, its runs as spans (without the styles, plain text)
    if (!rStyles) return `<text:p>${chars(p.aText)}</text:p>`;
    const sProps = ExportParagraphProperties({ ...rObject, ...p.maParaAttribs }, rObject.SDRATTR_TEXT_USEFIXEDCELLHEIGHT)
      + (rObject.EE_CHAR_FONTHEIGHT !== undefined ? `<style:text-properties ${ExportTextProperties({ EE_CHAR_FONTHEIGHT: rObject.EE_CHAR_FONTHEIGHT })}/>` : '');
    let x = '', n = 0;
    for (const a of p.maCharAttribs ?? []) {
      if (a.nStart > n) x += chars(p.aText.slice(n, a.nStart));
      const sText = ExportTextProperties(a.aItems), aURL = a.aItems.EE_FEATURE_FIELD;
      let y = chars(p.aText.slice(a.nStart, a.nEnd));
      if (aURL !== undefined) y = `<text:a xlink:href="${escapeXml(aURL)}" xlink:type="simple">${y}</text:a>`;
      x += sText ? `<text:span text:style-name="${rStyles.text(sText)}">${y}</text:span>` : y;
      n = a.nEnd;
    }
    return `<text:p${sProps ? ` text:style-name="${rStyles.paragraph(sProps)}"` : ''}>${x}${chars(p.aText.slice(n))}</text:p>`;
  };
  const aObjectRule = rObject.EE_PARA_NUMBULLET ?? aRule;
  return pOPO.GetParagraphs().map((p) => {
    if (p.nDepth < 0 || (!bOutline && !rStyles)) return para(p);
    // an outline's first level without its bullet is written outside the list
    if (p.nDepth === 0 && p.bBulletState === false && bOutline && !p.maParaAttribs?.EE_PARA_NUMBULLET) return para(p);
    // the depth as nested lists, as LibreOffice writes an outline's deeper levels
    // (depth d is d + 1 lists deep: the first level is the outline's own)
    const fmt = GetNumberFormat(p, () => aObjectRule);
    const bNumber = !!fmt && !IsItemize(fmt);
    // (a number starting again from the format's start is a list that does not continue)
    const nStart = p.nNumberingStartValue === 1 ? undefined : p.nNumberingStartValue;
    const sListStyle = rStyles ? rStyles.list(p.maParaAttribs?.EE_PARA_NUMBULLET ?? aObjectRule) : 'L1';
    const sItem = p.bBulletState === false ? 'text:list-header' : 'text:list-item';
    return `<text:list text:style-name="${sListStyle}"${bNumber && p.nNumberingStartValue === undefined ? ' text:continue-numbering="true"' : ''}>` + '<text:list-item><text:list>'.repeat(p.nDepth) + `<${sItem}${bNumber && nStart !== undefined ? ` text:start-value="${nStart}"` : ''}>` + para(p) + `</${sItem}>` + '</text:list></text:list-item>'.repeat(p.nDepth) + '</text:list>';
  }).join('');
}

// --- import ---

/** presentation:class of the presentation objects ported, and their kind. */
const CLASS_KIND: Record<string, PresObjKind> = {
  title: PresObjKind.Title,
  subtitle: PresObjKind.Text,
  outline: PresObjKind.Outline,
  notes: PresObjKind.Notes,
};
const KIND_CLASS: Partial<Record<PresObjKind, string>> = {
  [PresObjKind.Title]: 'title',
  [PresObjKind.Text]: 'subtitle',
  [PresObjKind.Outline]: 'outline',
  [PresObjKind.Notes]: 'notes',
  [PresObjKind.Header]: 'header',
  [PresObjKind.Footer]: 'footer',
  [PresObjKind.DateTime]: 'date-time',
  [PresObjKind.SlideNumber]: 'page-number',
};

const frameRect = (f: XmlElement): Rectangle | undefined => {
  const x = convertMeasureToMm100(attr(f, 'svg:x')), y = convertMeasureToMm100(attr(f, 'svg:y'));
  const w = convertMeasureToMm100(attr(f, 'svg:width')), h = convertMeasureToMm100(attr(f, 'svg:height'));
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
  return Rectangle.FromPointSize(new Point(x, y), new Size(w, h));
};

/** What reading a page's shapes needs: the graphic and paragraph styles, the package's pictures, the lost content. */
interface ShapeImportContext {
  /** A style's element by family and name (automatic styles first, then the document's styles). */
  style: (sFamily: string, sName: string | undefined) => XmlElement | undefined;
  picture: (sHref: string) => Uint8Array | null;
  lost: Set<string>;
  /** the ids of the page's shapes and paragraphs (animation targets) */
  ids?: Map<string, AnimationTarget>;
  /** the ids of the paragraphs of the shape being read */
  paraIds?: Map<string, number>;
  /** the numbering rule of a presentation object's style */
  rule: (rPage: SdPage, eKind: PresObjKind) => SvxNumRule;
  /** the text attributes of a frame's own (automatic) style, over the document's styles */
  frameItems: (sFamily: string, sName: string | undefined) => Pick<TextDefaults, 'aParaItems' | 'aCharItems'>;
}

/** The ids of a shape (draw:id, xml:id) and of its paragraphs, for the animations. */
function RegisterIds(rCxt: ShapeImportContext, f: XmlElement, pObj: SdrObject): void {
  for (const k of ['draw:id', 'xml:id']) { const id = attr(f, k); if (id) rCxt.ids?.set(id, { pObj, nPara: -1 }); }
  // an empty placeholder shows its prompt, not the file's (empty) paragraphs: its paragraphs' effects target the shape
  for (const [id, n] of rCxt.paraIds ?? []) rCxt.ids?.set(id, { pObj, nPara: pObj.IsEmptyPresObj() ? -1 : n });
  rCxt.paraIds?.clear();
}

/** A style's property of a properties element, through its parents (style:parent-style-name). */
function styleProp(rCxt: ShapeImportContext, sFamily: string, sName: string | undefined, sProps: string, sKey: string): string | undefined {
  for (let n = 0, s = rCxt.style(sFamily, sName); s && n < 20; n++, s = rCxt.style(sFamily, attr(s, 'style:parent-style-name'))) {
    const v = attr(child(s, sProps), sKey);
    if (v !== undefined) return v;
  }
  return undefined;
}

/** style:font-independent-line-spacing of a text's paragraph style or its frame's: it is the object's (SDRATTR_TEXT_USEFIXEDCELLHEIGHT). */
function HasFontIndependentLineSpacing(rCxt: ShapeImportContext, box: XmlElement, sFamily: string, sStyle: string | undefined): boolean {
  let p: XmlElement | undefined = box;
  // (of the first paragraph, which may be in a list)
  while (p && p.name !== 'text:p' && p.name !== 'text:h') p = childElements(p)[0];
  return (styleProp(rCxt, 'paragraph', attr(p, 'text:style-name'), 'style:paragraph-properties', 'style:font-independent-line-spacing') ?? styleProp(rCxt, sFamily, sStyle, 'style:paragraph-properties', 'style:font-independent-line-spacing')) === 'true';
}

/**
 * A drawing object of a slide through xmloff's shape contexts: its text as the object's
 * paragraphs, with the alignment of its paragraph style or graphic style and its vertical anchor;
 * a text box grows with its text unless its style says not.
 */
function ImportDrawShape(rCxt: ShapeImportContext, f: XmlElement): SdrObject | null {
  const sStyle = attr(f, 'draw:style-name');
  const pObj = ImportXMLShape({ graphicProp: (st, k) => styleProp(rCxt, 'graphic', st, 'style:graphic-properties', k), picture: rCxt.picture, lost: rCxt.lost, bTextFrames: true }, f);
  if (!pObj || pObj.mpGraphic || pObj.GetObjIdentifier() === SdrObjKind.Line) return pObj;
  const box = child(f, 'draw:text-box');
  const { aParaItems, aCharItems } = rCxt.frameItems('graphic', sStyle);
  // (its alignment is kept on the object)
  const { EE_PARA_JUST: eFrameAdjust, ...aRest } = aParaItems ?? {};
  const aParas = ImportParagraphs(box ?? f, false, rCxt.lost, rCxt.paraIds, rCxt.style, { aRule: SdStyleSheetPool.GetStandardNumRule(), aParaItems: aRest, ...(aCharItems ? { aCharItems } : {}) });
  pObj.maText = '';
  // the object's alignment: the first paragraph's, else the graphic style's; the paragraphs keep one that differs
  const eAdjust = aParas[0]?.maParaAttribs?.EE_PARA_JUST ?? eFrameAdjust;
  const aText = eAdjust === undefined ? aParas : aParas.map((p) => {
    const e = p.maParaAttribs?.EE_PARA_JUST ?? eFrameAdjust ?? SvxAdjust.Left;
    return CleanParagraph({ ...p, maParaAttribs: { ...p.maParaAttribs, EE_PARA_JUST: e === eAdjust ? undefined : e } });
  });
  if (aText.some((p) => p.aText)) pObj.SetOutlinerParaObject(new OutlinerParaObject(aText, OutlinerMode.TextObject));
  if (eAdjust !== undefined) pObj.SetMergedItemSet({ EE_PARA_JUST: eAdjust });
  if (HasFontIndependentLineSpacing(rCxt, box ?? f, 'graphic', sStyle)) pObj.SetMergedItemSet({ SDRATTR_TEXT_USEFIXEDCELLHEIGHT: true });
  const sVert = styleProp(rCxt, 'graphic', sStyle, 'style:graphic-properties', 'draw:textarea-vertical-align');
  if (pObj.mpShape) {
    pObj.SetMergedItemSet({ SDRATTR_TEXT_VERTADJUST: sVert === 'top' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP : sVert === 'bottom' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM : SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER, SDRATTR_TEXT_AUTOGROWHEIGHT: false });
  } else {
    if (sVert === 'middle' || sVert === 'bottom') pObj.SetMergedItemSet({ SDRATTR_TEXT_VERTADJUST: sVert === 'middle' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER : SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM });
    const bGrow = styleProp(rCxt, 'graphic', sStyle, 'style:graphic-properties', 'draw:auto-grow-height') !== 'false';
    pObj.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: bGrow, ...(bGrow ? { SDRATTR_TEXT_MINFRAMEHEIGHT: convertMeasureToMm100(attr(box, 'fo:min-height')) ?? 0 } : {}) });
  }
  return pObj;
}

/** The shapes of a page: presentation objects are placed into the page's, the drawing objects added in their order. */
function ImportShapes(rPage: SdPage, e: XmlElement, rCxt: ShapeImportContext): void {
  const { lost } = rCxt;
  const aIndex = new Map<PresObjKind, number>();
  // the objects in the file's order
  const aOrder: SdrObject[] = [];
  const aTiming: XmlElement[] = [];
  rCxt = { ...rCxt, ids: new Map(), paraIds: new Map() };
  for (const f of childElements(e)) {
    if (f.name === 'presentation:notes' || f.name === 'office:forms' || f.name === 'draw:layer-set') continue;
    if (f.name === 'anim:par' || f.name === 'anim:seq') { aTiming.push(f); continue; }
    if (f.name === 'draw:page-thumbnail') continue;
    // a click on an object (its interaction) does nothing here
    if (child(f, 'office:event-listeners') || f.name === 'draw:a') lost.add('Hyperlinks on objects');
    const sClass = attr(f, 'presentation:class');
    const eKind = sClass !== undefined ? CLASS_KIND[sClass] : undefined;
    const box = child(f, 'draw:text-box');
    if (f.name !== 'draw:frame' || eKind === undefined || !box) {
      if (sClass === 'header' || sClass === 'footer' || sClass === 'date-time' || sClass === 'page-number') continue;
      // an empty placeholder of another kind (a picture's, a table's …) shows nothing here
      if (sClass && attr(f, 'presentation:placeholder') === 'true') continue;
      rCxt.paraIds!.clear();
      const pObj = ImportDrawShape(rCxt, f);
      if (pObj) { rPage.InsertObject(pObj); aOrder.push(pObj); RegisterIds(rCxt, f, pObj); }
      continue;
    }
    const nIndex = (aIndex.get(eKind) ?? 0) + 1;
    aIndex.set(eKind, nIndex);
    const aRect = frameRect(f);
    let pObj: SdrObject | null = rPage.GetPresObj(eKind, nIndex);
    if (!pObj) pObj = rPage.CreatePresObj(eKind, false, aRect ?? rPage.GetLayoutRect());
    if (!pObj) continue;
    if (aRect) pObj.SetLogicRect(aRect);
    const bPlaceholder = attr(f, 'presentation:placeholder') === 'true';
    rCxt.paraIds!.clear();
    const aParas = ImportParagraphs(box, eKind === PresObjKind.Outline, lost, rCxt.paraIds, rCxt.style, { aRule: rCxt.rule(rPage, eKind), ...rCxt.frameItems('presentation', attr(f, 'presentation:style-name')) });
    if (!bPlaceholder && HasFontIndependentLineSpacing(rCxt, box, 'presentation', attr(f, 'presentation:style-name'))) pObj.SetMergedItemSet({ SDRATTR_TEXT_USEFIXEDCELLHEIGHT: true });
    aOrder.push(pObj);
    if (bPlaceholder || aParas.every((p) => !p.aText)) {
      // an empty placeholder shows its prompt
      if (!pObj.IsEmptyPresObj()) rPage.RestoreDefaultText(pObj);
    } else {
      const eMode = eKind === PresObjKind.Outline ? OutlinerMode.OutlineObject : eKind === PresObjKind.Title ? OutlinerMode.TitleObject : OutlinerMode.TextObject;
      pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, eMode));
      pObj.SetEmptyPresObj(false);
    }
    RegisterIds(rCxt, f, pObj);
  }
  // presentation objects of the layout the file does not have are removed (the file's slide has none)
  for (const pObj of [...rPage.GetPresentationShapeList()]) {
    const eKind = rPage.GetPresObjKind(pObj);
    if (!Object.values(CLASS_KIND).includes(eKind)) continue;
    let n = 0;
    for (const o of rPage.GetPresentationShapeList()) { if (rPage.GetPresObjKind(o) === eKind) n++; if (o === pObj) break; }
    if (n > (aIndex.get(eKind) ?? 0) && pObj.IsEmptyPresObj()) rPage.RemoveObject(rPage.GetOrdNum(pObj));
  }
  // the presentation objects go where the file has them among the drawing objects
  aOrder.forEach((o, i) => { const n = rPage.GetOrdNum(o); if (n >= 0 && n !== i) rPage.SetObjectOrdNum(n, i); });
  // the custom animation (the timing root), its targets the shapes read
  for (const t of aTiming) {
    const rMissing = { n: 0 };
    const xRoot = ImportAnimationNode(t, (id) => {
      const r = rCxt.ids!.get(id);
      return r && rPage.GetOrdNum(r.pObj) >= 0 ? r : null;
    }, rMissing);
    if (rMissing.n) lost.add('Animations of objects not imported');
    if (xRoot && xRoot.getUserData('node-type') === 'timing-root') {
      // the slide's transition (the node the timing root begins with) goes to the page's settings
      const xTransition = ImportTransitionNode(xRoot);
      if (xTransition?.nTransition) {
        rPage.setTransitionType(xTransition.nTransition);
        rPage.setTransitionSubtype(xTransition.nSubtype);
        rPage.setTransitionDirection(xTransition.bDirection);
        rPage.setTransitionFadeColor(xTransition.nFadeColor);
        if (xTransition.fDuration !== undefined) rPage.setTransitionDuration(xTransition.fDuration);
      }
      if (xTransition?.bSound) lost.add('Slide transition sounds');
      rPage.setAnimationNode(xRoot);
    }
    else if (xRoot) lost.add('Animations');
  }
}

/** sax::Converter::convertDuration: an ISO 8601 duration ("PT00H00M05S", "PT1.5S") in seconds. */
export function convertDuration(s: string | undefined): number | undefined {
  const m = s ? /^(-)?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(s.trim()) : null;
  if (!m) return undefined;
  const f = Number(m[2] ?? 0) * 86400 + Number(m[3] ?? 0) * 3600 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0);
  return m[1] ? -f : f;
}
/** A duration in seconds as convertDuration writes it ("PT00H00M05S"). */
function DurationToString(f: number): string {
  const h = Math.floor(f / 3600), m = Math.floor((f % 3600) / 60), sec = Math.round((f % 60) * 1e6) / 1e6;
  const two = (n: number) => String(n).padStart(2, '0');
  return `PT${two(h)}H${two(m)}M${sec < 10 ? '0' : ''}${sec}S`;
}

/**
 * The slide's change and transition from its drawing page style (XMLPageExportPropertyMapper's
 * properties: presentation:transition-type, -speed and duration, smil:type, subtype, direction
 * and fadeColor); the transition node of the timing root, read after it, may change them again.
 */
function ImportPageTransition(pPage: SdPage, dp: XmlElement | undefined, lost: Set<string>): void {
  if (!dp) return;
  const sChange = attr(dp, 'presentation:transition-type');
  if (sChange === 'automatic') pPage.SetPresChange(PresChange.Auto);
  else if (sChange === 'semi-automatic') pPage.SetPresChange(PresChange.SemiAuto);
  const fTime = convertDuration(attr(dp, 'presentation:duration'));
  if (fTime !== undefined) pPage.SetTime(fTime);
  // WID_PAGE_SPEED: slow, medium and fast are 3, 2 and 1 seconds
  const sSpeed = attr(dp, 'presentation:transition-speed');
  if (sSpeed) pPage.setTransitionDuration(sSpeed === 'slow' ? 3.0 : sSpeed === 'fast' ? 1.0 : 2.0);
  const sType = attr(dp, 'smil:type');
  if (sType) {
    pPage.setTransitionType(sType);
    pPage.setTransitionSubtype(attr(dp, 'smil:subtype') ?? 'default');
    pPage.setTransitionDirection(attr(dp, 'smil:direction') !== 'reverse');
    const sColor = attr(dp, 'smil:fadeColor');
    if (sColor) pPage.setTransitionFadeColor(parseInt(sColor.slice(1), 16) || 0);
  } else if (attr(dp, 'presentation:transition-style') && attr(dp, 'presentation:transition-style') !== 'none') {
    // OpenOffice.org 1's effects (FadeEffect) without their transition
    lost.add('Slide transitions');
  }
  if (child(dp, 'presentation:sound')) lost.add('Slide transition sounds');
}

/**
 * A drawing page style's fill (XMLShapeImportHelper's page properties, SdXMLDrawPageContext's
 * background): a colour, a gradient or a bitmap (stretched or tiled) of the named styles of
 * office:styles; a hatch is reported lost.
 */
function ImportPageFill(dp: XmlElement | undefined, fnNamed: (sElement: string, sName: string | undefined) => XmlElement | undefined, files: Map<string, Uint8Array>, lost: Set<string>): SdrPageFillItems | null {
  const sFill = attr(dp, 'draw:fill');
  if (!sFill || sFill === 'none') return null;
  switch (sFill) {
    case 'solid':
      return { XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: (attr(dp, 'draw:fill-color') ?? '#729fcf').toLowerCase() };
    case 'gradient': {
      const g = fnNamed('draw:gradient', attr(dp, 'draw:fill-gradient-name'));
      if (g) return { XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: ImportGradientStyle(g) };
      break;
    }
    case 'bitmap': {
      const img = fnNamed('draw:fill-image', attr(dp, 'draw:fill-image-name'));
      const sHref = attr(img, 'xlink:href');
      const data = sHref ? files.get(sHref.replace(/^\.\//, '')) : undefined;
      if (data) {
        const sRepeat = attr(dp, 'style:repeat') ?? 'repeat';
        return { XATTR_FILLSTYLE: FillStyle.BITMAP, XATTR_FILLBITMAP: { maData: data, maMimeType: MIME_BY_EXT[(sHref!.split('.').pop() ?? '').toLowerCase()] ?? 'image/png' }, XATTR_FILLBMP_STRETCH: sRepeat === 'stretch', XATTR_FILLBMP_TILE: sRepeat === 'repeat' };
      }
      break;
    }
  }
  lost.add('Slide backgrounds');
  return null;
}

/** The draw:fill attributes of a page's fill (with the names of the gradient and image it writes to office:styles). */
function ExportPageFill(f: Readonly<SdrPageFillItems>, fnGradient: (g: BGradient) => string, fnImage: (g: SdrGraphic) => string): string {
  switch (f.XATTR_FILLSTYLE) {
    case FillStyle.SOLID: return `draw:fill="solid" draw:fill-color="${f.XATTR_FILLCOLOR ?? '#729fcf'}" `;
    case FillStyle.GRADIENT: return f.XATTR_FILLGRADIENT ? `draw:fill="gradient" draw:fill-gradient-name="${fnGradient(f.XATTR_FILLGRADIENT)}" ` : '';
    case FillStyle.BITMAP: return f.XATTR_FILLBITMAP ? `draw:fill="bitmap" draw:fill-image-name="${fnImage(f.XATTR_FILLBITMAP)}" style:repeat="${f.XATTR_FILLBMP_STRETCH ? 'stretch' : f.XATTR_FILLBMP_TILE === false ? 'no-repeat' : 'repeat'}" ` : '';
    default: return '';
  }
}

function ImportDocument(styles: XmlElement | undefined, content: XmlElement | undefined, meta: XmlElement | undefined, settings: XmlElement | undefined, lost: Set<string>, files: Map<string, Uint8Array> = new Map()): DrawDocShell {
  const pDoc = new SdDrawDocument();
  pDoc.CreateFirstPages();
  pDoc.StopWorkStartupDelay();

  const officeStyles = child(styles, 'office:styles');
  const autoStyles = [child(styles, 'office:automatic-styles'), child(content, 'office:automatic-styles')];
  const masterStyles = child(styles, 'office:master-styles');

  // page layouts (the slide size) and presentation page layouts (the AutoLayouts)
  const pageLayouts = new Map<string, XmlElement>();
  const presLayouts = new Map<string, AutoLayout>();
  for (const el of [officeStyles, ...autoStyles]) {
    for (const s of el ? childElements(el) : []) {
      if (s.name === 'style:page-layout') pageLayouts.set(attr(s, 'style:name') ?? '', s);
      if (s.name === 'style:presentation-page-layout') {
        presLayouts.set(attr(s, 'style:name') ?? '', PresentationPageLayoutType(childElements(s).filter((p) => p.name === 'presentation:placeholder').map((p) => ({ name: attr(p, 'presentation:object') ?? '', x: convertMeasureToMm100(attr(p, 'svg:x')) ?? 0 }))));
      }
    }
  }
  // the graphic and paragraph styles the drawing objects name
  const aStyleMaps = [child(content, 'office:automatic-styles'), child(styles, 'office:automatic-styles'), officeStyles].map((el) => {
    const m = new Map<string, XmlElement>();
    for (const st of el ? childElements(el) : []) if (st.name === 'style:style' || st.name === 'text:list-style') m.set(`${st.name === 'text:list-style' ? 'list' : attr(st, 'style:family')}/${attr(st, 'style:name')}`, st);
    return m;
  });
  const rShapes: ShapeImportContext = {
    style: (sFamily, sName) => { if (!sName) return undefined; for (const m of aStyleMaps) { const st = m.get(`${sFamily}/${sName}`); if (st) return st; } return undefined; },
    picture: (sHref) => files.get(sHref) ?? null,
    lost,
    rule: (rPage, eKind) => {
      const sLayout = rPage.GetLayoutName();
      const sPrefix = sLayout.slice(0, sLayout.indexOf(S.SD_LT_SEPARATOR) + S.SD_LT_SEPARATOR.length);
      const sName = eKind === PresObjKind.Title ? S.STR_LAYOUT_TITLE : eKind === PresObjKind.Text ? S.STR_LAYOUT_SUBTITLE : eKind === PresObjKind.Notes ? S.STR_LAYOUT_NOTES : `${S.STR_LAYOUT_OUTLINE} 1`;
      return pDoc.GetStyleSheetPool().GetItem(pDoc.GetStyleSheetPool().Find(sPrefix + sName, SfxStyleFamily.Page), 'EE_PARA_NUMBULLET') ?? SdStyleSheetPool.GetStandardNumRule();
    },
    frameItems: (sFamily, sName) => {
      // a presentation object's document styles are the pool's; of the graphic styles only the default one is
      let aParaItems: EditParaItems = {}, aCharItems: EditCharItems = {};
      for (let n = 0, s = sName; s && n < 20; n++) {
        const st = sFamily === 'presentation' ? aStyleMaps[0]!.get(`${sFamily}/${s}`) ?? aStyleMaps[1]!.get(`${sFamily}/${s}`) : s === 'standard' ? undefined : rShapes.style(sFamily, s);
        if (!st) break;
        aParaItems = { ...paragraphItems(st), ...aParaItems };
        aCharItems = { ...textItems(st), ...aCharItems };
        s = attr(st, 'style:parent-style-name');
      }
      return { aParaItems, aCharItems };
    },
  };
  // drawing page styles: the hidden slides, the transitions, the backgrounds
  const pageStyles = new Map<string, XmlElement>();
  for (const el of autoStyles) for (const s of el ? childElements(el) : []) if (s.name === 'style:style' && attr(s, 'style:family') === 'drawing-page') pageStyles.set(attr(s, 'style:name') ?? '', s);
  // the gradients and fill images of office:styles, by name
  const fnNamed = (sElement: string, sName: string | undefined) => (sName && officeStyles ? childElements(officeStyles).find((e) => e.name === sElement && attr(e, 'draw:name') === sName) : undefined);

  // the master page
  const masters = masterStyles ? childElements(masterStyles).filter((m) => m.name === 'style:master-page') : [];
  if (masters.length > 1) lost.add('Master slides');
  const master = masters[0];
  const sLayout = S.STR_LAYOUT_DEFAULT_NAME;
  const pMaster = pDoc.GetMasterSdPage(0, PageKind.Standard)!;
  const pSlide = pDoc.GetSdPage(0, PageKind.Standard)!;
  const pl = child(pageLayouts.get(attr(master, 'style:page-layout-name') ?? ''), 'style:page-layout-properties');
  const w = convertMeasureToMm100(attr(pl, 'fo:page-width')), h = convertMeasureToMm100(attr(pl, 'fo:page-height'));
  if (w && h && (w !== pSlide.GetWidth() || h !== pSlide.GetHeight())) {
    // a slide size of its own: the master's presentation objects are made again for it
    for (const p of [pMaster, pSlide]) p.SetSize(new Size(w, h));
    for (let i = pMaster.GetObjCount() - 1; i >= 0; i--) pMaster.RemoveObject(i);
    pSlide.SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE, true, true);
  }
  // the master's background (its drawing page style's fill)
  const aMasterFill = ImportPageFill(child(pageStyles.get(attr(master, 'draw:style-name') ?? ''), 'style:drawing-page-properties'), fnNamed, files, lost);
  if (aMasterFill) pMaster.getSdrPageProperties().PutItemSet(aMasterFill);
  if (master) {
    // the master's title and outline areas
    for (const f of childElements(master)) {
      const eKind = CLASS_KIND[attr(f, 'presentation:class') ?? ''];
      const r = f.name === 'draw:frame' ? frameRect(f) : undefined;
      if ((eKind === PresObjKind.Title || eKind === PresObjKind.Outline) && r) pMaster.GetPresObj(eKind)?.SetLogicRect(r);
    }
  }
  // the presentation styles of the master's layout
  const pPool = pDoc.GetStyleSheetPool();
  for (const s of officeStyles ? childElements(officeStyles) : []) {
    if (s.name !== 'style:style' || attr(s, 'style:family') !== 'presentation') continue;
    const sName = poolStyleName(attr(master, 'style:name') ?? 'Default', attr(s, 'style:name') ?? '');
    const pSheet = sName ? pPool.Find(sName.replace(/^[^~]*/, sLayout), SfxStyleFamily.Page) : null;
    if (pSheet) pSheet.PutItems(ImportStyleItems(s, lost));
  }

  // the slides
  const presentation = child(child(content, 'office:body'), 'office:presentation');
  const pages = presentation ? childElements(presentation).filter((p) => p.name === 'draw:page') : [];
  if (presentation && childElements(presentation).some((c) => c.name === 'presentation:settings' && childElements(c).length)) lost.add('Custom slide shows');
  let pPrev: SdPage | null = null;
  pages.forEach((page, i) => {
    const eLayout = presLayouts.get(attr(page, 'presentation:presentation-page-layout-name') ?? '') ?? AutoLayout.AUTOLAYOUT_NONE;
    let pPage: SdPage;
    if (i === 0) {
      pPage = pSlide;
      pPage.SetAutoLayout(eLayout, true);
    } else {
      const n = pDoc.CreatePage(pPrev!, PageKind.Standard, '', '', eLayout, AutoLayout.AUTOLAYOUT_NOTES, true, true);
      pPage = pDoc.GetSdPage(n, PageKind.Standard)!;
    }
    const sName = attr(page, 'draw:name') ?? '';
    // xmloff writes "page<n>" for a slide without a name of its own
    if (sName && !/^page\d+$/.test(sName)) {
      pPage.SetName(sName);
      pDoc.GetSdPage(i, PageKind.Notes)?.SetName(sName);
    }
    const dp = child(pageStyles.get(attr(page, 'draw:style-name') ?? ''), 'style:drawing-page-properties');
    if (attr(dp, 'presentation:visibility') === 'hidden') pPage.SetExcluded(true);
    ImportPageTransition(pPage, dp, lost);
    const aFill = ImportPageFill(dp, fnNamed, files, lost);
    if (aFill) pPage.getSdrPageProperties().PutItemSet(aFill);
    if (attr(dp, 'presentation:background-visible') === 'false') pPage.SetMasterBackgroundVisible(false);
    if (attr(page, 'draw:master-page-name') && master && attr(page, 'draw:master-page-name') !== attr(master, 'style:name')) lost.add('Master slides');
    ImportShapes(pPage, page, rShapes);
    const notes = child(page, 'presentation:notes');
    const pNotes = pDoc.GetSdPage(i, PageKind.Notes);
    if (notes && pNotes) ImportShapes(pNotes, notes, rShapes);
    pPrev = pPage;
  });
  pDoc.UnselectAllPages();

  const sh = new DrawDocShell(pDoc);
  if (meta) { try { sh.m_xDocProps = SfxDocumentMetaData.Read(meta); } catch { /* a broken meta.xml leaves the properties empty */ } }
  const cfg = settings ? ReadConfigItems(settings) : new Map<string, string>();
  if (cfg.has('ApplyUserData')) sh.m_bUseUserData = cfg.get('ApplyUserData') === 'true';
  if (cfg.has('ParagraphSummation')) pDoc.SetSummationOfParagraphs(cfg.get('ParagraphSummation') === 'true');
  if (Number(cfg.get('DefaultTabStop')) > 0) pDoc.SetDefaultTabulator(Number(cfg.get('DefaultTabStop')));
  if (cfg.has('SaveVersionOnClose')) sh.m_bSaveVersionOnClose = cfg.get('SaveVersionOnClose') === 'true';
  // the undo of building the document is not the user's
  sh.GetUndoManager().Clear();
  return sh;
}

/** The config:config-item values of ooo:configuration-settings. */
function ReadConfigItems(settings: XmlElement): Map<string, string> {
  const m = new Map<string, string>();
  const set = childElements(child(settings, 'office:settings') ?? settings).find((s) => attr(s, 'config:name') === 'ooo:configuration-settings');
  for (const i of set ? childElements(set) : []) if (i.name === 'config:config-item') m.set(attr(i, 'config:name') ?? '', i.children.filter((c) => typeof c === 'string').join(''));
  return m;
}

/** SdXMLFilter::Import of an ODF package (.odp, .otp). */
export async function ImportODP(bytes: Uint8Array, bRepairPackage = false): Promise<ImportODPResult> {
  const files = await readZip(bytes, bRepairPackage);
  if (files.has('META-INF/manifest.xml') && decodeXml(files.get('META-INF/manifest.xml')!).includes('encryption-data')) {
    throw new Error('This document is password-protected. Encrypted documents cannot be opened yet.');
  }
  const contentBytes = files.get('content.xml');
  if (!contentBytes) throw new Error('This file has no content.xml, so it is not an OpenDocument presentation.');
  const content = child(parseXml(decodeXml(contentBytes)), 'office:document-content');
  const styles = files.has('styles.xml') ? child(parseXml(decodeXml(files.get('styles.xml')!)), 'office:document-styles') : undefined;
  let meta: XmlElement | undefined;
  try { meta = files.has('meta.xml') ? child(child(parseXml(decodeXml(files.get('meta.xml')!)), 'office:document-meta'), 'office:meta') : undefined; } catch { meta = undefined; }
  let settings: XmlElement | undefined;
  try { settings = files.has('settings.xml') ? child(parseXml(decodeXml(files.get('settings.xml')!)), 'office:document-settings') : undefined; } catch { settings = undefined; }
  const lost = new Set<string>();
  if ([...files.keys()].some((k) => k.startsWith('Basic/') && k.endsWith('.xml') && !k.endsWith('script-lc.xml') && !k.endsWith('dialog-lc.xml'))) lost.add('Macros');
  const doc = ImportDocument(styles, content, meta, settings, lost, files);
  const template = decodeXml(files.get('mimetype') ?? new Uint8Array()).trim() === MIME_OTP;
  doc.SetUnmodified();
  return { doc, lost: [...lost], storage: files, template };
}

// --- export ---

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:ooo="http://openoffice.org/2004/office" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" xmlns:anim="urn:oasis:names:tc:opendocument:xmlns:animation:1.0" office:version="1.3"';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>';

/** A presentation object as a draw:frame (SdXMLShapeExport for a presentation text object). */
function ExportFrame(pPage: SdPage, pObj: SdrObject, sMaster: string, bMasterPage: boolean, rStyles?: TextStyleContext, fnRule?: (rPage: SdPage, pObj: SdrObject) => SvxNumRule | undefined): string {
  const eKind = pPage.GetPresObjKind(pObj);
  const sClass = KIND_CLASS[eKind];
  if (!sClass) return '';
  const r = pObj.GetLogicRect();
  const pSheet = pObj.GetStyleSheetName();
  const sStyle = pSheet ? fileStyleName(sMaster, pSheet.replace(/^[^~]*/, sMaster)) : undefined;
  const bEmpty = pObj.IsEmptyPresObj();
  let sText = '';
  if (eKind === PresObjKind.Header) sText = '<text:p><presentation:header/></text:p>';
  else if (eKind === PresObjKind.Footer) sText = '<text:p><presentation:footer/></text:p>';
  else if (eKind === PresObjKind.DateTime) sText = '<text:p><presentation:date-time/></text:p>';
  else if (eKind === PresObjKind.SlideNumber) sText = '<text:p><text:page-number>&lt;number&gt;</text:page-number></text:p>';
  else if (!bEmpty) sText = ExportParagraphs(pObj.GetOutlinerParaObject(), eKind === PresObjKind.Outline, rStyles, pObj.GetMergedItemSet(), fnRule?.(pPage, pObj));
  const bPlaceholder = bEmpty && eKind !== PresObjKind.Header && eKind !== PresObjKind.Footer && eKind !== PresObjKind.DateTime && eKind !== PresObjKind.SlideNumber;
  return `<draw:frame${sStyle ? ` presentation:style-name="${escapeXml(sStyle)}"` : ''} draw:layer="${bMasterPage ? 'backgroundobjects' : 'layout'}" svg:width="${mm100ToXml(r.GetWidth())}" svg:height="${mm100ToXml(r.GetHeight())}" svg:x="${mm100ToXml(r.Left())}" svg:y="${mm100ToXml(r.Top())}" presentation:class="${sClass}"${bPlaceholder ? ' presentation:placeholder="true"' : ''}>`
    + (sText ? `<draw:text-box>${sText}</draw:text-box>` : '<draw:text-box/>') + '</draw:frame>';
}

/** What writing the drawing objects needs: their automatic styles and pictures. */
interface ShapeExportContext {
  /** The automatic graphic style of these properties (gr1, gr2 …). */
  graphicStyle: (sProps: string) => string;
  /** The automatic paragraph and text styles of the text (P1 …, T1 …). */
  textStyles: TextStyleContext;
  /** The package path a graphic is written to. */
  picture: (pObj: SdrObject) => string;
}

/** A drawing object of a slide through xmloff's ExportShape: its text with its alignment and its text anchor. */
function ExportDrawShape(rCxt: ShapeExportContext, pObj: SdrObject): string {
  const it = pObj.GetMergedItemSet();
  const text = (o: SdrObject) => ExportParagraphs(o.GetOutlinerParaObject(), false, rCxt.textStyles, o.GetMergedItemSet());
  const eV = it.SDRATTR_TEXT_VERTADJUST;
  const sV = eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? 'middle' : eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? 'bottom' : 'top';
  // a shape's anchor is its SdrShape's (ExportShape writes it); a text frame's its items'
  const eShapeV: 'top' | 'center' | 'bottom' = sV === 'middle' ? 'center' : sV === 'bottom' ? 'bottom' : 'top';
  const pShape = pObj.mpShape && eV !== undefined ? { ...pObj.mpShape, m_eTextVertAdjust: eShapeV } : pObj.mpShape;
  const pOut = pShape !== pObj.mpShape ? pObj.CloneSdrObject() : pObj;
  if (pShape !== pObj.mpShape) pOut.mpShape = pShape;
  const r = pObj.GetSnapRect();
  return ExportXMLShape({
    graphicStyle: rCxt.graphicStyle,
    picture: rCxt.picture,
    text,
    graphicProps: (o) => (o.GetObjIdentifier() === SdrObjKind.Text && !o.mpShape ? [`draw:textarea-vertical-align="${sV}"`] : []),
  }, pOut, r, ' draw:layer="layout"');
}

/** The page thumbnail of a notes page (presentation:class="page"). */
function ExportPageThumbnail(pPage: SdPage, nPageNumber: number | undefined, sStyle: string): string {
  const pObj = pPage.GetPresObj(PresObjKind.Page);
  if (!pObj) return '';
  const r = pObj.GetLogicRect();
  return `<draw:page-thumbnail${sStyle} draw:layer="${nPageNumber === undefined ? 'backgroundobjects' : 'layout'}" svg:width="${mm100ToXml(r.GetWidth())}" svg:height="${mm100ToXml(r.GetHeight())}" svg:x="${mm100ToXml(r.Left())}" svg:y="${mm100ToXml(r.Top())}"${nPageNumber !== undefined ? ` draw:page-number="${nPageNumber}"` : ''} presentation:class="page"/>`;
}

const pageLayoutXml = (sName: string, p: SdPage): string =>
  `<style:page-layout style:name="${sName}"><style:page-layout-properties fo:margin-top="${mm100ToXml(p.GetUpperBorder())}" fo:margin-bottom="${mm100ToXml(p.GetLowerBorder())}" fo:margin-left="${mm100ToXml(p.GetLeftBorder())}" fo:margin-right="${mm100ToXml(p.GetRightBorder())}" fo:page-width="${mm100ToXml(p.GetWidth())}" fo:page-height="${mm100ToXml(p.GetHeight())}" style:print-orientation="${p.GetWidth() > p.GetHeight() ? 'landscape' : 'portrait'}"/></style:page-layout>`;

function configItem(sName: string, b: boolean): string { return `<config:config-item config:name="${sName}" config:type="boolean">${b}</config:config-item>`; }

/** SdXMLExport: the streams of the document. */
function ExportDocument(sh: DrawDocShell, bTemplate: boolean): { content: string; styles: string; meta: string; settings: string; mime: string; pictures: ZipEntry[] } {
  const pDoc = sh.GetDoc();
  const pPool = pDoc.GetStyleSheetPool();
  const pMaster = pDoc.GetMasterSdPage(0, PageKind.Standard)!;
  const pNotesMaster = pDoc.GetMasterSdPage(0, PageKind.Notes);
  const sMaster = pMaster.GetName() || S.STR_LAYOUT_DEFAULT_NAME;
  const nSlides = pDoc.GetSdPageCount(PageKind.Standard);

  // the AutoLayouts used (ImpPrepAutoLayoutInfo): one presentation page layout each
  const aLayoutNames = new Map<AutoLayout, string>();
  const aLayoutXml: string[] = [];
  const LayoutName = (nType: AutoLayout, aSize: Size): string | undefined => {
    if (!IsCreateNecessary(nType)) return undefined;
    let s = aLayoutNames.get(nType);
    if (!s) {
      s = `AL${aLayoutNames.size}T${nType}`;
      aLayoutNames.set(nType, s);
      aLayoutXml.push(`<style:presentation-page-layout style:name="${s}">${AutoLayoutPlaceholders(nType, aSize)}</style:presentation-page-layout>`);
    }
    return s;
  };

  // the drawing objects' automatic styles and pictures
  const aGraphicStyles = new Map<string, string>(), aParaStyles = new Map<string, string>(), aTextStyles = new Map<string, string>();
  // the list styles, L1 being the outline's bullets (as LibreOffice writes them)
  const aOutlineRule = pPool.GetItem(pPool.Find(S.STR_LAYOUT_DEFAULT_NAME + S.SD_LT_SEPARATOR + S.STR_LAYOUT_OUTLINE + ' 1', SfxStyleFamily.Page), 'EE_PARA_NUMBULLET');
  const aListStyles: SvxNumRule[] = aOutlineRule ? [aOutlineRule] : [];
  const aPictures = new Map<Uint8Array, string>();
  const pictures: ZipEntry[] = [];
  /** The package path a graphic is written to (once for equal data). */
  const picturePath = (g: SdrGraphic): string => {
    let sPath = aPictures.get(g.maData);
    if (!sPath) {
      sPath = `Pictures/${String(aPictures.size + 1).padStart(4, '0')}.${EXT_BY_MIME[g.maMimeType] ?? 'png'}`;
      aPictures.set(g.maData, sPath);
      pictures.push({ name: sPath, data: g.maData, store: true });
    }
    return sPath;
  };
  // the backgrounds' gradients and fill images (named styles of office:styles)
  const aFillStyles: string[] = [];
  const aGradientNames = new Map<BGradient, string>(), aImageNames = new Map<SdrGraphic, string>();
  const fnGradient = (g: BGradient): string => {
    let n = aGradientNames.get(g);
    if (!n) { n = `Gradient_${aGradientNames.size + 1}`; aGradientNames.set(g, n); aFillStyles.push(ExportGradientStyle(g, n)); }
    return n;
  };
  const fnImage = (g: SdrGraphic): string => {
    let n = aImageNames.get(g);
    if (!n) { n = `Bitmap_${aImageNames.size + 1}`; aImageNames.set(g, n); aFillStyles.push(`<draw:fill-image draw:name="${n}" xlink:href="${picturePath(g)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>`); }
    return n;
  };
  const rShapes: ShapeExportContext = {
    graphicStyle: (sProps) => { let n = aGraphicStyles.get(sProps); if (!n) { n = `gr${aGraphicStyles.size + 1}`; aGraphicStyles.set(sProps, n); } return n; },
    textStyles: {
      paragraph: (sProps) => { let n = aParaStyles.get(sProps); if (!n) { n = `P${aParaStyles.size + 1}`; aParaStyles.set(sProps, n); } return n; },
      text: (sProps) => { let n = aTextStyles.get(sProps); if (!n) { n = `T${aTextStyles.size + 1}`; aTextStyles.set(sProps, n); } return n; },
      list: (aRule) => { let n = aListStyles.findIndex((l) => EqualItemValue(l, aRule)); if (n < 0) n = aListStyles.push(aRule) - 1; return `L${n + 1}`; },
    },
    picture: (pObj) => picturePath(pObj.mpGraphic!),
  };
  /** The numbering rule of a presentation object's style. */
  const fnRule = (p: SdPage, o: SdrObject): SvxNumRule | undefined => {
    const pSheet = o.GetStyleSheetName() ? pPool.Find(o.GetStyleSheetName()!, SfxStyleFamily.Page) : null;
    return pPool.GetItem(pSheet, 'EE_PARA_NUMBULLET') ?? (p.GetPresObjKind(o) === PresObjKind.Outline ? aOutlineRule ?? undefined : undefined);
  };
  /** A slide's object: a presentation object, or a drawing object; with the ids its animations need. */
  let aIds = new Map<SdrObject, Map<number, string>>();
  let nIds = 0;
  const exportObject = (p: SdPage, o: SdrObject): string => {
    let x = p.GetPresObjKind(o) !== PresObjKind.NONE ? ExportFrame(p, o, sMaster, false, rShapes.textStyles, fnRule) : ExportDrawShape(rShapes, o);
    const ids = aIds.get(o);
    if (!ids || !x) return x;
    const id = ids.get(-1);
    if (id) x = x.replace(/^<([\w:-]+)/, `<$1 draw:id="${id}" xml:id="${id}"`);
    // a paragraph's id on its text:p (the paragraphs are written in order)
    let n = 0;
    x = x.replace(/<text:p(?=[\s>/])/g, (m) => { const pid = ids.get(n++); return pid ? `${m} xml:id="${pid}"` : m; });
    return x;
  };
  /**
   * The slide's timing root: its transition node (the page's id given) and custom animation, the
   * animation's targets' ids made first.
   */
  const exportTiming = (p: SdPage, sPageId: string): string => {
    aIds = new Map();
    const sTransition = ExportTransitionNode(sPageId, {
      nTransition: p.getTransitionType(), nSubtype: p.getTransitionSubtype(), bDirection: p.getTransitionDirection(),
      nFadeColor: p.getTransitionFadeColor(), fDuration: p.getTransitionDuration(),
    });
    const xRoot = p.hasAnimationNode() ? p.getAnimationNode() : null;
    if (!xRoot || (p.getMainSequence().isEmpty() && xRoot.maChildren.every((c) => c.getUserData('node-type') === 'main-sequence'))) {
      return sTransition ? `<anim:par presentation:node-type="timing-root">${sTransition}</anim:par>` : '';
    }
    for (const t of CollectAnimationTargets(xRoot)) {
      if (p.GetOrdNum(t.pObj) < 0) continue;
      let m = aIds.get(t.pObj);
      if (!m) { m = new Map(); aIds.set(t.pObj, m); }
      if (!m.has(t.nPara)) m.set(t.nPara, `id${++nIds}`);
    }
    // exportContainer: the timing root's transition node comes first
    return ExportAnimationNode(xRoot, (o, n) => aIds.get(o)?.get(n) ?? null).replace(/^(<anim:par\b[^>]*?)(\/?)>/, (_, sOpen: string, bEmpty: string) => (bEmpty ? `${sOpen}>${sTransition}</anim:par>` : `${sOpen}>${sTransition}`));
  };
  /**
   * The automatic drawing page style of a slide (XMLPageExportPropertyMapper::ContextFilter): its
   * change (the time only for an automatic one), speed (not medium), transition (fade colour only
   * for a fade) and visibility; dp1 for none of them, dp3 for a hidden slide only.
   */
  const aPageStyles = new Map<string, string>([['', 'dp1'], ['presentation:visibility="hidden" ', 'dp3']]);
  const pageStyle = (p: SdPage): string => {
    let x = '';
    const eChange = p.GetPresChange();
    if (eChange !== PresChange.Manual) x += `presentation:transition-type="${eChange === PresChange.Auto ? 'automatic' : 'semi-automatic'}" `;
    const fDuration = p.getTransitionDuration();
    if (fDuration !== 2.0) x += `presentation:transition-speed="${fDuration < 2.0 ? 'fast' : 'slow'}" `;
    if (eChange === PresChange.Auto) x += `presentation:duration="${DurationToString(p.GetTime())}" `;
    if (p.IsExcluded()) x += 'presentation:visibility="hidden" ';
    // the slide's own background, and whether the master's shows
    if (p.getSdrPageProperties().HasFill()) x += ExportPageFill(p.getSdrPageProperties().GetItemSet(), fnGradient, fnImage);
    if (!p.IsMasterBackgroundVisible()) x += 'presentation:background-visible="false" ';
    const nType = p.getTransitionType();
    if (nType) {
      x += `smil:type="${escapeXml(nType)}" `;
      if (p.getTransitionSubtype() && p.getTransitionSubtype() !== 'default') x += `smil:subtype="${escapeXml(p.getTransitionSubtype())}" `;
      if (!p.getTransitionDirection()) x += 'smil:direction="reverse" ';
      if (nType === 'fade') x += `smil:fadeColor="#${(p.getTransitionFadeColor() & 0xffffff).toString(16).padStart(6, '0')}" `;
    }
    let n = aPageStyles.get(x);
    if (!n) { n = `dp${aPageStyles.size + 2}`; aPageStyles.set(x, n); }
    return n;
  };

  // content.xml: the slides with their notes pages
  const body: string[] = [];
  for (let i = 0; i < nSlides; i++) {
    const p = pDoc.GetSdPage(i, PageKind.Standard)!;
    const pNotes = pDoc.GetSdPage(i, PageKind.Notes);
    const sLayout = LayoutName(p.GetAutoLayout(), p.GetSize());
    const sName = p.GetRealName() || `page${i + 1}`;
    let notes = '';
    if (pNotes) {
      notes = `<presentation:notes draw:style-name="dp2">${ExportPageThumbnail(pNotes, i + 1, '')}${[...pNotes].map((o) => ExportFrame(pNotes, o, sMaster, false, rShapes.textStyles, fnRule)).join('')}</presentation:notes>`;
    }
    // a slide with a transition has an id its transition node begins with
    const sPageId = p.getTransitionType() ? `id${++nIds}` : '';
    const timing = exportTiming(p, sPageId);
    body.push(`<draw:page draw:name="${escapeXml(sName)}" draw:style-name="${pageStyle(p)}" draw:master-page-name="${escapeXml(sMaster)}"${sLayout ? ` presentation:presentation-page-layout-name="${sLayout}"` : ''}${sPageId ? ` xml:id="${sPageId}" draw:id="${sPageId}"` : ''}>${[...p].map((o) => exportObject(p, o)).join('')}${timing}${notes}</draw:page>`);
  }
  const dp = (sName: string, sExtra: string): string => `<style:style style:name="${sName}" style:family="drawing-page"><style:drawing-page-properties ${sExtra}${sExtra.includes('presentation:background-visible') ? '' : 'presentation:background-visible="true" '}presentation:background-objects-visible="true" presentation:display-footer="true" presentation:display-page-number="false" presentation:display-date-time="true"/></style:style>`;
  const contentAuto = dp('dp1', '') + '<style:style style:name="dp2" style:family="drawing-page"><style:drawing-page-properties presentation:display-header="true" presentation:display-footer="true" presentation:display-page-number="false" presentation:display-date-time="true"/></style:style>'
    + [...aPageStyles].filter(([, n]) => n !== 'dp1').map(([x, n]) => dp(n, x)).join('');
  const listAuto = aListStyles.map((aRule, i) => ExportListStyle(`L${i + 1}`, aRule)).join('');
  const shapeAuto = [...aGraphicStyles].map(([sProps, n]) => `<style:style style:name="${n}" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties ${sProps}/></style:style>`).join('')
    + [...aParaStyles].map(([sProps, n]) => `<style:style style:name="${n}" style:family="paragraph">${sProps}</style:style>`).join('')
    + [...aTextStyles].map(([sProps, n]) => `<style:style style:name="${n}" style:family="text"><style:text-properties ${sProps}/></style:style>`).join('');
  const content = `${HEAD}<office:document-content ${NS}><office:automatic-styles>${contentAuto}${shapeAuto}${listAuto}</office:automatic-styles><office:body><office:presentation>${body.join('')}<presentation:settings presentation:mouse-visible="false"/></office:presentation></office:body></office:document-content>`;

  // styles.xml: the presentation styles, page layouts and the master pages
  const aStyles: string[] = [];
  const std = pPool.Find('standard', SfxStyleFamily.Frame);
  if (std) aStyles.push(ExportStyle('standard', undefined, std.GetItemSet(), false).replace('style:family="presentation"', 'style:family="graphic"'));
  const layoutStyles: SdStyleSheet[] = pPool.GetLayoutStyles(S.STR_LAYOUT_DEFAULT_NAME);
  for (const pSheet of layoutStyles) {
    const sName = fileStyleName(sMaster, pSheet.GetName().replace(/^[^~]*/, sMaster));
    if (!sName) continue;
    const pParent = pSheet.GetParent() ? fileStyleName(sMaster, pSheet.GetParent().replace(/^[^~]*/, sMaster)) : undefined;
    aStyles.push(ExportStyle(sName, pParent, pSheet.GetItemSet()));
  }
  const pHandout = pDoc.GetSdPage(0, PageKind.Handout);
  const pHandoutMaster = pDoc.GetMasterSdPage(0, PageKind.Handout);
  const pNotesPage = pDoc.GetSdPage(0, PageKind.Notes);
  const handoutLayout = pHandoutMaster && pHandout ? LayoutName(AutoLayout.AUTOLAYOUT_NONE, pHandout.GetSize()) : undefined;
  const stylesAuto = (pNotesPage ? pageLayoutXml('PM0', pNotesPage) : '') + pageLayoutXml('PM1', pMaster)
    + `<style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:background-size="border" ${pMaster.getSdrPageProperties().HasFill() ? ExportPageFill(pMaster.getSdrPageProperties().GetItemSet(), fnGradient, fnImage) : 'draw:fill="none" '}/></style:style>`;
  const handoutMaster = pHandoutMaster
    ? `<style:handout-master${handoutLayout ? ` presentation:presentation-page-layout-name="${handoutLayout}"` : ''} style:page-layout-name="PM0">${[...pHandoutMaster].map((o) => ExportFrame(pHandoutMaster, o, sMaster, true)).join('')}</style:handout-master>`
    : '';
  const masterNotes = pNotesMaster
    ? `<presentation:notes style:page-layout-name="PM0">${ExportPageThumbnail(pNotesMaster, undefined, ` presentation:style-name="${escapeXml(sMaster)}-title"`)}${[...pNotesMaster].map((o) => ExportFrame(pNotesMaster, o, sMaster, true)).join('')}</presentation:notes>`
    : '';
  const masterPage = `<style:master-page style:name="${escapeXml(sMaster)}" style:page-layout-name="PM1" draw:style-name="Mdp1">${[...pMaster].map((o) => ExportFrame(pMaster, o, sMaster, true)).join('')}${masterNotes}</style:master-page>`;
  const layers = '<draw:layer-set><draw:layer draw:name="layout"/><draw:layer draw:name="background"/><draw:layer draw:name="backgroundobjects"/><draw:layer draw:name="controls"/><draw:layer draw:name="measurelines"/></draw:layer-set>';
  const styles = `${HEAD}<office:document-styles ${NS}><office:styles>${aFillStyles.join('')}${aStyles.join('')}${aLayoutXml.join('')}</office:styles><office:automatic-styles>${stylesAuto}</office:automatic-styles><office:master-styles>${layers}${handoutMaster}${masterPage}</office:master-styles></office:document-styles>`;

  sh.m_xDocProps.setGenerator(GetGeneratorString());
  const meta = `${HEAD}<office:document-meta ${NS}>${sh.m_xDocProps.Write()}</office:document-meta>`;
  const settings = `${HEAD}<office:document-settings ${NS}><office:settings><config:config-item-set config:name="ooo:configuration-settings">${configItem('ApplyUserData', sh.m_bUseUserData)}${configItem('SaveVersionOnClose', sh.m_bSaveVersionOnClose)}${configItem('ParagraphSummation', pDoc.IsSummationOfParagraphs())}<config:config-item config:name="DefaultTabStop" config:type="int">${pDoc.GetDefaultTabulator()}</config:config-item></config:config-item-set></office:settings></office:document-settings>`;
  return { content, styles, meta, settings, mime: bTemplate ? MIME_OTP : MIME_ODP, pictures };
}

/** A picture's media type by its extension. */
const MimeOfPicture = (sName: string): string => Object.entries(EXT_BY_MIME).find(([, e]) => sName.endsWith(`.${e}`))?.[0] ?? '';

/**
 * SdXMLFilter::Export: the document as an ODF package. `extra` are further streams of the
 * package the filter does not write (the versions of SfxMedium).
 */
export async function ExportODP(sh: DrawDocShell, extra: readonly ZipEntry[] = [], bTemplate = false): Promise<Uint8Array> {
  const p = ExportDocument(sh, bTemplate);
  const enc = new TextEncoder();
  const manifest = `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${p.mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="settings.xml" manifest:media-type="text/xml"/>${p.pictures.map((e) => `<manifest:file-entry manifest:full-path="${escapeXml(e.name)}" manifest:media-type="${MimeOfPicture(e.name)}"/>`).join('')}${extra.map((e) => `<manifest:file-entry manifest:full-path="${escapeXml(e.name)}" manifest:media-type="${e.name.endsWith('.xml') ? 'text/xml' : ''}"/>`).join('')}</manifest:manifest>`;
  return writeZip([
    { name: 'mimetype', data: enc.encode(p.mime), store: true }, // ODF requires it first and uncompressed
    { name: 'content.xml', data: enc.encode(p.content) },
    { name: 'styles.xml', data: enc.encode(p.styles) },
    { name: 'meta.xml', data: enc.encode(p.meta) },
    { name: 'settings.xml', data: enc.encode(p.settings) },
    ...p.pictures,
    ...extra,
    { name: 'META-INF/manifest.xml', data: enc.encode(manifest) },
  ]);
}
