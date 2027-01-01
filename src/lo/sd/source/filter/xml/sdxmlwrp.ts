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
// Charts are embedded objects of the package (draw:object, "Object 1/content.xml"), with their data in
// the chart's own table, read and written by xmloff's chart import and export.
// Tables (table:table in a draw:frame, with the document's table designs) are read and written by
// xmloff's table import and export, groups (draw:g) as SdrObjGroup.
// Not supported and reported in `lost`: other shapes (media, embedded objects other than charts and what the
// shape contexts leave out), graphic bullets, animations of objects not imported, custom slide shows
// and macros.
// The master pages (style:master-page) are read and written with their presentation styles,
// background, notes master, placeholders (title, outline, date/time, footer, slide number: position,
// size, alignment, font size and anchor) and drawing objects, the slides with their master, their
// header and footer declarations (SdXMLExport::ImpPrepDrawPageInfos' hdr, ftr and dtd) and what
// they show of the master, the texts with their fields. The handout master is written, but not read.
import { ExportThemeElement, ImportThemeElement } from '../../../../xmloff/source/style/XMLThemeContext.ts';
import { child, childElements, escapeXml, parseXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { readZip, writeZip, type ZipEntry } from '../../../../package/source/zipapi/zip.ts';
import { SfxDocumentMetaData } from '../../../../sfx2/source/doc/SfxDocumentMetaData.ts';
import { GetGeneratorString } from '../../../../unotools/source/config/docinfohelper.ts';
import { CleanParagraph, EqualItemValue, OutlinerMode, OutlinerParaObject, type EditParaItems, type OutlinerParagraph } from '../../../../editeng/source/outliner/outlobj.ts';
import { ExpandAttribs, InsertField, SetAttribs, type CharAttribList, type EditCharItems } from '../../../../editeng/source/editeng/ContentNode.ts';
import { CH_FEATURE, type SvxDateFormat, type SvxFieldData, type SvxTimeFormat } from '../../../../editeng/source/items/flditem.ts';
import { GetNumberFormat, ImplGetNumbering } from '../../../../editeng/source/outliner/outliner.ts';
import { IsItemize, type SvxNumRule } from '../../../../editeng/source/items/numitem.ts';
import { CH_LINEBR } from '../../../../editeng/source/editeng/impedit3.ts';
import { ExportParagraphProperties, ExportTextProperties, ImportParagraphProperties, ImportTextProperties } from '../../../../xmloff/source/text/txtprmap.ts';
import { ExportListStyle, ImportListStyle } from '../../../../xmloff/source/style/xmlnume.ts';
import { Point, Rectangle, Size } from '../../../../tools/source/generic/gen.ts';
import { FillStyle, SDR_TEXT_DIST_ITEMS, SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust, type SdrGraphic, type SdrPageFillItems, type SdrTextDistItems, type SdrTextHorzAdjust, type SdrTextItems } from '../../../../svx/source/svdraw/svdobj.ts';
import { ExportGradientStyle, ImportGradientStyle } from '../../../../xmloff/source/style/GradientStyle.ts';
import type { BGradient } from '../../../../basegfx/source/tools/gradienttools.ts';
import type { SdrShape } from '../../../../sw/inc/frmfmt.ts';
import { ExportGraphicProperties, ImportGraphicProperties, NamedStyles, type NamedStyleExport } from '../../../../xmloff/source/draw/sdpropls.ts';
import { ApplyTransform, ImportShape as ImportXMLShape } from '../../../../xmloff/source/draw/ximpshap.ts';
import { ExportShape as ExportXMLShape, ExportTransformation, FillImageXml } from '../../../../xmloff/source/draw/shapeexport.ts';
import { ImportChartObject } from '../../../../xmloff/source/chart/SchXMLImport.ts';
import { CHART_MEDIA_TYPE, ExportChartStreams } from '../../../../xmloff/source/chart/SchXMLExport.ts';
import { SdrTableObj } from '../../../../svx/source/table/svdotable.ts';
import type { CellItems, TableDesignStyle } from '../../../../svx/source/table/tabledesign.ts';
import { ImportTable, ImportTableTemplates, type XMLTableImportCxt } from '../../../../xmloff/source/table/XMLTableImport.ts';
import { ExportTable, ExportTableStyles, type XMLTableExportCxt } from '../../../../xmloff/source/table/XMLTableExport.ts';
import { ImportTextField } from '../../../../xmloff/source/text/txtfldi.ts';
import { ExportTextField } from '../../../../xmloff/source/text/txtflde.ts';
import { exportDateStyle, getDateStyleName, importDateStyle } from '../../../../xmloff/source/draw/XMLNumberStyles.ts';
import { encodeStyleName, EXT_BY_MIME, MIME_BY_EXT } from '../../../../xmloff/source/core/xmluconv.ts';
import { ImportAnimationNode, ImportTransitionNode, type AnimationTarget } from '../../../../xmloff/source/draw/animationimport.ts';
import { CollectAnimationTargets, ExportAnimationNode, ExportTransitionNode } from '../../../../xmloff/source/draw/animationexport.ts';
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { PageKind, PresObjKind } from '../../../inc/pres.ts';
import { PresChange } from '../../../inc/diadef.ts';
import { SdDrawDocument } from '../../core/drawdoc.ts';
import { GetBaseLayoutName, KeepMasterObjects } from '../../core/drawdoc3.ts';
import { RenameLayoutTemplate } from '../../core/drawdoc4.ts';
import { SdCustomShow } from '../../core/cusshow.ts';
import { DefaultHeaderFooterSettings, type HeaderFooterSettings, type SdPage } from '../../core/sdpage.ts';
import { SdMasterPagesAccess_insertNew } from '../../ui/unoidl/unomodel.ts';
import { SD_STANDARD_STYLESHEET_NAME, SdStyleSheetPool, SfxStyleFamily, type SdStyleItems, type SdStyleSheet } from '../../core/stlpool.ts';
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
/** The file's name of a pool style ("<layout>-title"), not encoded: its display name. */
const fileStyleName = (rPoolName: string | null | undefined): string | undefined => {
  const n = rPoolName?.indexOf(S.SD_LT_SEPARATOR) ?? -1;
  if (n < 0) return undefined;
  const e = STYLE_SUFFIX.find(([k]) => k === rPoolName!.slice(n + S.SD_LT_SEPARATOR.length));
  return e ? `${rPoolName!.slice(0, n)}-${e[1]}` : undefined;
};
const poolStyleName = (rLayout: string, rFileName: string): string | undefined => {
  const e = STYLE_SUFFIX.find(([, f]) => `${rLayout}-${f}` === rFileName);
  return e ? rLayout + S.SD_LT_SEPARATOR + e[0] : undefined;
};

const ADJUST_TO_XML: Record<number, string> = { [SvxAdjust.Left]: 'start', [SvxAdjust.Right]: 'end', [SvxAdjust.Center]: 'center', [SvxAdjust.Block]: 'justify' };
const XML_TO_ADJUST: Record<string, SvxAdjust> = { start: SvxAdjust.Left, left: SvxAdjust.Left, end: SvxAdjust.Right, right: SvxAdjust.Right, center: SvxAdjust.Center, justify: SvxAdjust.Block };

const XML_TO_VERTADJUST: Record<string, SdrTextVertAdjust> = { top: SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP, middle: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER, bottom: SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM };
const vertAdjustXml = (e: SdrTextVertAdjust): string => Object.entries(XML_TO_VERTADJUST).find(([, v]) => v === e)?.[0] ?? 'top';

/** fo:padding-left and so on (XMLSDPropertiesMap's SDRATTR_TEXT_LEFTDIST …), or fo:padding for all. */
const PADDING: [keyof SdrTextDistItems, string][] = [['SDRATTR_TEXT_UPPERDIST', 'fo:padding-top'], ['SDRATTR_TEXT_LOWERDIST', 'fo:padding-bottom'], ['SDRATTR_TEXT_LEFTDIST', 'fo:padding-left'], ['SDRATTR_TEXT_RIGHTDIST', 'fo:padding-right']];
function ImportPadding(fnProp: (sKey: string) => string | undefined): SdrTextDistItems {
  const r: SdrTextDistItems = {}, nAll = convertMeasureToMm100(fnProp('fo:padding'));
  for (const [k, sKey] of PADDING) { const n = convertMeasureToMm100(fnProp(sKey)) ?? nAll; if (n !== undefined) r[k] = n; }
  return r;
}
/** The text attributes of an object: word wrap, automatic fit and the horizontal anchor. */
const HORZADJUST: Record<string, SdrTextHorzAdjust> = { left: 'left', center: 'center', right: 'right', justify: 'block' };
function ImportTextFrameItems(gp: (sKey: string) => string | undefined): SdrTextItems {
  const r: SdrTextItems = {};
  if (gp('fo:wrap-option') === 'no-wrap') r.SDRATTR_TEXT_WORDWRAP = false;
  const eH = HORZADJUST[gp('draw:textarea-horizontal-align') ?? ''];
  if (eH && eH !== 'block') r.SDRATTR_TEXT_HORZADJUST = eH;
  if (gp('style:shrink-to-fit') === 'true' || gp('draw:fit-to-size') === 'shrink-to-fit') r.SDRATTR_TEXT_FITTOSIZE_AUTOFIT = true;
  return r;
}
function ExportTextFrameItems(r: Readonly<SdrTextItems>): string[] {
  const out: string[] = [];
  if (r.SDRATTR_TEXT_WORDWRAP !== undefined) out.push(`fo:wrap-option="${r.SDRATTR_TEXT_WORDWRAP ? 'wrap' : 'no-wrap'}"`);
  if (r.SDRATTR_TEXT_HORZADJUST) out.push(`draw:textarea-horizontal-align="${r.SDRATTR_TEXT_HORZADJUST === 'block' ? 'justify' : r.SDRATTR_TEXT_HORZADJUST}"`);
  if (r.SDRATTR_TEXT_FITTOSIZE_AUTOFIT !== undefined) out.push(`draw:fit-to-size="${r.SDRATTR_TEXT_FITTOSIZE_AUTOFIT ? 'shrink-to-fit' : 'false'}" style:shrink-to-fit="${r.SDRATTR_TEXT_FITTOSIZE_AUTOFIT}"`);
  return out;
}
const ExportPadding = (r: SdrTextDistItems): string[] => PADDING.filter(([k]) => r[k] !== undefined).map(([k, sKey]) => `${sKey}="${mm100ToXml(r[k]!)}"`);

/** The items of a style:style's properties the pool keeps. */
function ImportStyleItems(e: XmlElement, lost?: Set<string>): SdStyleItems {
  const r: SdStyleItems = { ...ImportTextProperties(child(e, 'style:text-properties')), ...ImportParagraphProperties(child(e, 'style:paragraph-properties')) };
  const list = child(child(e, 'style:graphic-properties'), 'text:list-style');
  if (list && childElements(list).length) r.EE_PARA_NUMBULLET = ImportListStyle(list, SdStyleSheetPool.GetStandardNumRule(), lost);
  const v = attr(child(e, 'style:graphic-properties'), 'draw:textarea-vertical-align');
  if (v && XML_TO_VERTADJUST[v] !== undefined) r.SDRATTR_TEXT_VERTADJUST = XML_TO_VERTADJUST[v];
  Object.assign(r, ImportPadding((k) => attr(child(e, 'style:graphic-properties'), k)));
  return r;
}

/** A pool style as a style:style of the presentation family (its own items). */
function ExportStyle(rName: string, rParent: string | undefined, r: Readonly<SdStyleItems>, bPresentation = true, fnAttr?: (sh: SdrShape) => string[]): string {
  const t = ExportTextProperties(r);
  // presentation objects without a line, fill or shadow of their own have none, as LibreOffice's styles say
  const g: string[] = r.XATTR_RECT && fnAttr ? fnAttr(r.XATTR_RECT) : bPresentation ? ['draw:stroke="none"'] : [];
  if (r.XATTR_RECT && fnAttr) { /* written */ } else if (r.XATTR_FILLCOLOR === null) g.push('draw:fill="none"');
  else if (r.XATTR_FILLCOLOR) g.push(`draw:fill="solid" draw:fill-color="${r.XATTR_FILLCOLOR}"`);
  if (r.SDRATTR_TEXT_VERTADJUST !== undefined) g.push(`draw:textarea-vertical-align="${vertAdjustXml(r.SDRATTR_TEXT_VERTADJUST)}"`);
  if (r.SDRATTR_TEXT_AUTOGROWHEIGHT !== undefined) g.push(`draw:auto-grow-height="${r.SDRATTR_TEXT_AUTOGROWHEIGHT}"`);
  if (r.SDRATTR_TEXT_FITTOSIZE_AUTOFIT) g.push('style:shrink-to-fit="true"');
  g.push(...ExportPadding(r));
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

/** Field elements that are read as their text. */
const FIELD_ELEMENTS: ReadonlySet<string> = new Set(['text:creation-date', 'text:creation-time', 'text:modification-date', 'text:modification-time', 'text:title', 'text:subject', 'text:variable-get', 'text:variable-set', 'text:user-field-get', 'text:expression', 'text:database-display', 'text:measure']);

/** The automatic styles a text's paragraphs, spans and lists name (family paragraph, text or list), and the data styles of its fields (family data). */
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
        const field = (pField: SvxFieldData, r: EditCharItems): void => {
          runs = InsertField(runs, s.length, s.length, pField, r);
          s += CH_FEATURE;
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
              text(k, { ...r, ...StyleChain(fnStyle, 'text', attr(k, 'text:style-name'), textItems), ...(sHRef ? { EE_FEATURE_URLFIELD: sHRef } : {}) });
            } else {
              const pField = ImportTextField(k, (sName) => fnStyle?.('data', sName));
              if (pField) field(pField, r);
              // (a field of another kind stays as the text it shows)
              else { if (FIELD_ELEMENTS.has(k.name)) lost.add('Fields'); text(k, r); }
            }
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
  /** The data style of a date and time format (D1 …, T1 …). */
  data: (nFormat: number) => string;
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
      const sText = ExportTextProperties(a.aItems), aURL = a.aItems.EE_FEATURE_URLFIELD, pField = a.aItems.EE_FEATURE_FIELD;
      let y = pField ? ExportTextField(pField, rStyles.data) : chars(p.aText.slice(a.nStart, a.nEnd));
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
/** The header and footer objects of a master page (a slide's of these classes are plain text boxes). */
const MASTER_CLASS_KIND: Record<string, PresObjKind> = {
  ...CLASS_KIND,
  header: PresObjKind.Header,
  footer: PresObjKind.Footer,
  'date-time': PresObjKind.DateTime,
  'page-number': PresObjKind.SlideNumber,
};
/** The other kinds of placeholders, which are presentation objects of their own kind only while they are empty. */
const OBJECT_CLASS_KIND: Record<string, PresObjKind> = {
  graphic: PresObjKind.Graphic,
  object: PresObjKind.Object,
  chart: PresObjKind.Chart,
  table: PresObjKind.Table,
};
const IsHeaderFooterKind = (e: PresObjKind): boolean => e === PresObjKind.Header || e === PresObjKind.Footer || e === PresObjKind.DateTime || e === PresObjKind.SlideNumber;
const KIND_CLASS: Partial<Record<PresObjKind, string>> = {
  [PresObjKind.Title]: 'title',
  [PresObjKind.Text]: 'subtitle',
  [PresObjKind.Outline]: 'outline',
  [PresObjKind.Notes]: 'notes',
  [PresObjKind.Header]: 'header',
  [PresObjKind.Footer]: 'footer',
  [PresObjKind.DateTime]: 'date-time',
  [PresObjKind.SlideNumber]: 'page-number',
  ...Object.fromEntries(Object.entries(OBJECT_CLASS_KIND).map(([s, e]) => [e, s])),
};
/** Whether a page's object is written as a presentation text object (ExportFrame): the text objects, and every empty placeholder. */
const IsPresFrame = (p: SdPage, o: SdrObject): boolean => { const e = p.GetPresObjKind(o); return e !== PresObjKind.NONE && (o.IsEmptyPresObj() || !Object.values(OBJECT_CLASS_KIND).includes(e)); };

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
  frameItems: (sFamily: string, sName: string | undefined) => Pick<TextDefaults, 'aParaItems' | 'aCharItems'> & { /** its graphic properties */ aGraphicProps: ReadonlyMap<string, string>; /** the document's style it derives from */ sParent?: string };
  /** A gradient, dash … of office:styles. */
  named: (sElement: string, sName: string | undefined) => XmlElement | undefined;
  /** reading the tables */
  table?: XMLTableImportCxt;
}

/** The line, fill and shadow of a presentation style, or undefined when it shows none. */
function PresentationAttr(rCxt: ShapeImportContext, sName: string | undefined): SdrShape | undefined {
  const r = ImportGraphicProperties({ gp: (k) => styleProp(rCxt, 'presentation', sName, 'style:graphic-properties', k), named: rCxt.named, picture: rCxt.picture, lost: rCxt.lost }, 'none');
  return r.m_aFill || r.m_aLine || r.m_aShadow ? { m_sType: 'rectangle', ...r } : undefined;
}
/** The properties of a line, fill and shadow. */
const isAttrKey = (k: string): boolean => /^(draw:(fill|stroke|marker|shadow|opacity|tile|gradient)|svg:stroke|loext:shadow|style:repeat)/.test(k);
/** The line, fill and shadow a presentation object has in place of its style's. */
function ImportPresObjAttr(rCxt: ShapeImportContext, sStyle: string | undefined, r: ReturnType<ShapeImportContext['frameItems']>, pObj: SdrObject): void {
  if (![...r.aGraphicProps.keys()].some(isAttrKey)) return;
  const aOwn = PresentationAttr(rCxt, sStyle), aBase = PresentationAttr(rCxt, r.sParent);
  if (!EqualItemValue(aOwn, aBase)) pObj.SetMergedItemSet({ XATTR_RECT: aOwn ?? { m_sType: 'rectangle', m_aFill: null, m_aLine: null } });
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

/** The text distances of the default drawing style (SdDrawDocument::CreateLayoutTemplates), 1/100 mm. */
const STANDARD_DIST: Required<SdrTextDistItems> = { SDRATTR_TEXT_LEFTDIST: 250, SDRATTR_TEXT_UPPERDIST: 125, SDRATTR_TEXT_RIGHTDIST: 250, SDRATTR_TEXT_LOWERDIST: 125 };
/**
 * A drawing object's text distances where they are not the default drawing style's: a style that
 * says none has none (the pool's default), but a file without the style "standard" leaves the
 * document's own as it is.
 */
function ImportFramePadding(rCxt: ShapeImportContext, sFamily: string, sStyle: string | undefined): SdrTextDistItems {
  const r = ImportPadding((k) => styleProp(rCxt, sFamily, sStyle, 'style:graphic-properties', k));
  const bStandard = sFamily === 'graphic' && !rCxt.style('graphic', 'standard');
  const out: SdrTextDistItems = {};
  for (const k of SDR_TEXT_DIST_ITEMS) { const n = r[k] ?? (bStandard ? STANDARD_DIST[k] : 0); if (n !== STANDARD_DIST[k]) out[k] = n; }
  return out;
}

/**
 * A drawing object of a slide through xmloff's shape contexts: its text as the object's
 * paragraphs, with the alignment of its paragraph style or graphic style and its vertical anchor;
 * a text box grows with its text unless its style says not.
 */
function ImportDrawShape(rCxt: ShapeImportContext, f: XmlElement): SdrObject | null {
  // a master page's objects have a style of the presentation family (presentation:style-name)
  const sFamily = attr(f, 'draw:style-name') === undefined && attr(f, 'presentation:style-name') !== undefined ? 'presentation' : 'graphic';
  if (sFamily === 'presentation') f = { ...f, attrs: new Map(f.attrs).set('draw:style-name', attr(f, 'presentation:style-name')!) };
  const sStyle = attr(f, 'draw:style-name');
  const pObj = ImportXMLShape({ graphicProp: (st, k) => styleProp(rCxt, sFamily, st, 'style:graphic-properties', k), picture: rCxt.picture, lost: rCxt.lost, named: rCxt.named, bTextFrames: true, bObjectAttributes: true,
    table: (pTable, pFrame, aRect) => (rCxt.table ? ImportTable(rCxt.table, null, pFrame, pTable, aRect) : null),
    object: (pObject, aRect) => {
      const r = ImportChartObject(pObject, rCxt.picture, null);
      if (!r) return null;
      for (const s of r.aLost) rCxt.lost.add(s);
      const p = new SdrObject(SdrObjKind.OLE2, aRect);
      p.mpChart = r.pModel;
      p.maPersistName = attr(pObject, 'xlink:href')?.replace(/^\.\//, '').replace(/\/$/, '') ?? '';
      return p;
    },
    // (the ids of a group's shapes are no targets of the animations)
    groupChild: (k) => ImportDrawShape({ ...rCxt, ids: undefined, paraIds: undefined }, k),
  }, f);
  if (!pObj || pObj.mpGraphic || pObj.mpChart || pObj instanceof SdrTableObj || pObj.IsGroupObject() || pObj.GetObjIdentifier() === SdrObjKind.Line) return pObj;
  const box = child(f, 'draw:text-box');
  const { aParaItems, aCharItems } = rCxt.frameItems(sFamily, sStyle);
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
  pObj.SetMergedItemSet(ImportFramePadding(rCxt, sFamily, sStyle));
  pObj.SetMergedItemSet(ImportTextFrameItems((k) => styleProp(rCxt, sFamily, sStyle, 'style:graphic-properties', k)));
  // (a text frame does not wrap when it grows in width)
  if (!pObj.mpShape) pObj.SetMergedItemSet({ SDRATTR_TEXT_WORDWRAP: styleProp(rCxt, sFamily, sStyle, 'style:graphic-properties', 'draw:auto-grow-width') === 'true' ? false : undefined });
  if (HasFontIndependentLineSpacing(rCxt, box ?? f, sFamily, sStyle)) pObj.SetMergedItemSet({ SDRATTR_TEXT_USEFIXEDCELLHEIGHT: true });
  const sVert = styleProp(rCxt, sFamily, sStyle, 'style:graphic-properties', 'draw:textarea-vertical-align');
  if (pObj.mpShape) {
    pObj.SetMergedItemSet({ SDRATTR_TEXT_VERTADJUST: sVert === 'top' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP : sVert === 'bottom' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM : SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER, SDRATTR_TEXT_AUTOGROWHEIGHT: false });
  } else {
    if (sVert === 'middle' || sVert === 'bottom') pObj.SetMergedItemSet({ SDRATTR_TEXT_VERTADJUST: sVert === 'middle' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER : SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM });
    const bGrow = styleProp(rCxt, sFamily, sStyle, 'style:graphic-properties', 'draw:auto-grow-height') !== 'false';
    pObj.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: bGrow, ...(bGrow ? { SDRATTR_TEXT_MINFRAMEHEIGHT: convertMeasureToMm100(attr(box, 'fo:min-height')) ?? 0 } : {}) });
  }
  return pObj;
}

/** The alignment, font size and vertical anchor of a master's header, footer, date/time or slide number object. */
function ImportHeaderFooterItems(rCxt: ShapeImportContext, f: XmlElement, box: XmlElement, pObj: SdrObject): void {
  const sFamily = attr(f, 'presentation:style-name') !== undefined ? 'presentation' : 'graphic';
  const sStyle = attr(f, 'presentation:style-name') ?? attr(f, 'draw:style-name');
  const pPara = childElements(box).find((k) => k.name === 'text:p');
  const pSpan = pPara && childElements(pPara).find((k) => k.name === 'text:span');
  const prop = (sProps: string, sKey: string): string | undefined => (sProps === 'style:text-properties' ? styleProp(rCxt, 'text', attr(pSpan, 'text:style-name'), sProps, sKey) : undefined)
    ?? styleProp(rCxt, 'paragraph', attr(pPara, 'text:style-name'), sProps, sKey) ?? styleProp(rCxt, sFamily, sStyle, sProps, sKey);
  pObj.SetMergedItemSet({
    EE_CHAR_FONTHEIGHT: ptToMm100(prop('style:text-properties', 'fo:font-size')) ?? 635,
    EE_PARA_JUST: XML_TO_ADJUST[prop('style:paragraph-properties', 'fo:text-align') ?? 'start'] ?? SvxAdjust.Left,
    SDRATTR_TEXT_VERTADJUST: XML_TO_VERTADJUST[styleProp(rCxt, sFamily, sStyle, 'style:graphic-properties', 'draw:textarea-vertical-align') ?? 'top'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP,
  });
}

/** The shapes of a page: presentation objects are placed into the page's, the drawing objects added in their order. */
function ImportShapes(rPage: SdPage, e: XmlElement, rCxt: ShapeImportContext): void {
  const { lost } = rCxt;
  const bMaster = rPage.IsMasterPage();
  const aClassKind = bMaster ? MASTER_CLASS_KIND : CLASS_KIND;
  const aIndex = new Map<PresObjKind, number>();
  // the objects in the file's order
  const aOrder: SdrObject[] = [];
  const aTiming: XmlElement[] = [];
  rCxt = { ...rCxt, ids: new Map(), paraIds: new Map() };
  for (const f of childElements(e)) {
    if (f.name === 'presentation:notes' || f.name === 'office:forms' || f.name === 'draw:layer-set' || f.name === 'loext:theme') continue;
    if (f.name === 'anim:par' || f.name === 'anim:seq') { aTiming.push(f); continue; }
    if (f.name === 'draw:page-thumbnail') {
      const r = frameRect(f);
      if (r && bMaster) rPage.GetPresObj(PresObjKind.Page)?.SetLogicRect(r);
      continue;
    }
    // a click on an object (its interaction) does nothing here
    if (child(f, 'office:event-listeners') || f.name === 'draw:a') lost.add('Hyperlinks on objects');
    const sClass = attr(f, 'presentation:class');
    const bEmptyObject = sClass !== undefined && !bMaster && OBJECT_CLASS_KIND[sClass] !== undefined && attr(f, 'presentation:placeholder') === 'true';
    const eKind = sClass !== undefined ? aClassKind[sClass] ?? (bEmptyObject ? OBJECT_CLASS_KIND[sClass] : undefined) : undefined;
    const box = child(f, 'draw:text-box') ?? (bEmptyObject ? f : undefined);
    if (f.name !== 'draw:frame' || eKind === undefined || !box) {
      // an empty placeholder of another kind (a picture's, a table's …) shows nothing here
      if (sClass && attr(f, 'presentation:placeholder') === 'true') continue;
      rCxt.paraIds!.clear();
      const pObj = ImportDrawShape(rCxt, f);
      if (pObj && bMaster) pObj.SetLayer(rPage.getSdrModelFromSdrPage().GetLayerIDBackgroundObjects());
      if (pObj) { rPage.InsertObject(pObj); aOrder.push(pObj); RegisterIds(rCxt, f, pObj); }
      if (pObj?.mpChart && sClass === 'chart' && !bMaster) rPage.InsertPresObj(pObj, PresObjKind.Chart);
      if (pObj instanceof SdrTableObj) {
        pObj.SetSdrModel(rPage.getSdrModelFromSdrPage());
        if (sClass === 'table' && !bMaster) rPage.InsertPresObj(pObj, PresObjKind.Table);
      }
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
    const aFrameItems = rCxt.frameItems('presentation', attr(f, 'presentation:style-name'));
    if (IsHeaderFooterKind(eKind)) {
      // (the object keeps its alignment and font size)
      const { EE_PARA_JUST: _j, ...aParaItems } = aFrameItems.aParaItems ?? {}, { EE_CHAR_FONTHEIGHT: _h, ...aCharItems } = aFrameItems.aCharItems ?? {};
      Object.assign(aFrameItems, { aParaItems, aCharItems });
    }
    const { nRotate } = ApplyTransform(f, { x: 0, y: 0, w: 1, h: 1 });
    if (nRotate) {
      const r = { x: convertMeasureToMm100(attr(f, 'svg:x')) ?? 0, y: convertMeasureToMm100(attr(f, 'svg:y')) ?? 0, w: convertMeasureToMm100(attr(f, 'svg:width')) ?? 1, h: convertMeasureToMm100(attr(f, 'svg:height')) ?? 1 };
      ApplyTransform(f, r);
      pObj.SetLogicRect(new Rectangle(r.x, r.y, r.x + r.w - 1, r.y + r.h - 1));
      pObj.SetRotateAngle(nRotate);
    }
    pObj.SetMergedItemSet(ImportPadding((k) => aFrameItems.aGraphicProps.get(k)));
    pObj.SetMergedItemSet(ImportTextFrameItems((k) => aFrameItems.aGraphicProps.get(k)));
    if (!IsHeaderFooterKind(eKind) && !bMaster) {
      const sVert = aFrameItems.aGraphicProps.get('draw:textarea-vertical-align'), sFit = aFrameItems.aGraphicProps.get('style:shrink-to-fit');
      const pSheet = pObj.GetStyleSheetName() ? rPage.getSdrModelFromSdrPage().GetStyleSheetPool().Find(pObj.GetStyleSheetName()!, SfxStyleFamily.Page) : null;
      const style = <K extends keyof SdStyleItems>(k: K) => rPage.getSdrModelFromSdrPage().GetStyleSheetPool().GetItem(pSheet, k);
      if (sVert && XML_TO_VERTADJUST[sVert] !== undefined && XML_TO_VERTADJUST[sVert] !== (style('SDRATTR_TEXT_VERTADJUST') ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP)) pObj.SetMergedItemSet({ SDRATTR_TEXT_VERTADJUST: XML_TO_VERTADJUST[sVert] });
      pObj.SetMergedItemSet({ SDRATTR_TEXT_FITTOSIZE_AUTOFIT: sFit !== undefined && (sFit === 'true') !== !!style('SDRATTR_TEXT_FITTOSIZE_AUTOFIT') ? sFit === 'true' : undefined });
    }
    ImportPresObjAttr(rCxt, attr(f, 'presentation:style-name'), aFrameItems, pObj);
    const aParas = ImportParagraphs(box, eKind === PresObjKind.Outline, lost, rCxt.paraIds, rCxt.style, { aRule: rCxt.rule(rPage, eKind), ...aFrameItems });
    if (!bPlaceholder && HasFontIndependentLineSpacing(rCxt, box, 'presentation', attr(f, 'presentation:style-name'))) pObj.SetMergedItemSet({ SDRATTR_TEXT_USEFIXEDCELLHEIGHT: true });
    aOrder.push(pObj);
    if (IsHeaderFooterKind(eKind)) {
      if (aParas.some((p) => p.aText)) pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, OutlinerMode.TextObject));
      ImportHeaderFooterItems(rCxt, f, box, pObj);
    } else if (bMaster || bPlaceholder || aParas.every((p) => !p.aText)) {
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
    if (!Object.values(aClassKind).includes(eKind) && !(pObj.IsEmptyPresObj() && Object.values(OBJECT_CLASS_KIND).includes(eKind))) continue;
    let n = 0;
    for (const o of rPage.GetPresentationShapeList()) { if (rPage.GetPresObjKind(o) === eKind) n++; if (o === pObj) break; }
    if (n > (aIndex.get(eKind) ?? 0) && (bMaster || pObj.IsEmptyPresObj())) rPage.RemoveObject(rPage.GetOrdNum(pObj));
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

/**
 * SdXMLShowsContext: the slide show's settings and the custom slide shows. Slides are named as in
 * the file (rNames, their draw:name), the settings name them as the application does.
 */
function ImportPresentationSettings(pDoc: SdDrawDocument, e: XmlElement | undefined, rNames: readonly string[]): void {
  const s = pDoc.getPresentationSettings();
  const slide = (sName: string) => { const n = rNames.indexOf(sName); return n < 0 ? null : pDoc.GetSdPage(n, PageKind.Standard); };
  if (!e) return;
  const flag = (k: string, sTrue = 'true') => { const v = attr(e, `presentation:${k}`); return v === undefined ? undefined : v === sTrue; };
  const sFirst = attr(e, 'presentation:start-page'), sShow = attr(e, 'presentation:show');
  s.mbAll = sFirst === undefined && sShow === undefined;
  if (sFirst !== undefined) s.maPresPage = slide(sFirst)?.GetName() ?? sFirst;
  s.mnPauseTimeout = Math.trunc(convertDuration(attr(e, 'presentation:pause')) ?? s.mnPauseTimeout);
  s.mbAnimationAllowed = flag('animations', 'enabled') ?? s.mbAnimationAllowed;
  s.mbAlwaysOnTop = flag('stay-on-top') ?? s.mbAlwaysOnTop;
  s.mbManual = flag('force-manual') ?? s.mbManual;
  s.mbEndless = flag('endless') ?? s.mbEndless;
  s.mbFullScreen = flag('full-screen') ?? s.mbFullScreen;
  // Per ODF this is default, but we did it wrong before LO 6.0 (tdf#108824)
  s.mbMouseVisible = flag('mouse-visible') ?? true;
  s.mbMouseAsPen = flag('mouse-as-pen') ?? s.mbMouseAsPen;
  s.mbLockedPages = !(flag('transition-on-click', 'enabled') ?? !s.mbLockedPages);
  s.mbShowPauseLogo = flag('show-logo') ?? s.mbShowPauseLogo;
  const aShows: SdCustomShow[] = [];
  for (const c of childElements(e)) {
    const aName = attr(c, 'presentation:name'), aPages = attr(c, 'presentation:pages');
    if (c.name !== 'presentation:show' || !aName || !aPages) continue;
    const pShow = new SdCustomShow(aName, aPages.split(',').flatMap((n) => slide(n) ?? []));
    const n = aShows.findIndex((x) => x.GetName() === aName);
    if (n >= 0) aShows[n] = pShow; else aShows.push(pShow);
  }
  const nShow = aShows.findIndex((x) => x.GetName() === sShow);
  s.mbCustomShow = nShow >= 0;
  pDoc.SetCustomShowList(aShows, nShow);
}

/** SdXMLExport::exportPresentationSettings */
function ExportPresentationSettings(pDoc: SdDrawDocument, fnName: (p: SdPage) => string): string {
  const s = pDoc.getPresentationSettings();
  let a = '';
  const add = (k: string, v: string) => { a += ` presentation:${k}="${escapeXml(v)}"`; };
  // export range
  if (s.mbCustomShow || !s.mbAll) {
    if (s.mbCustomShow) { const p = pDoc.GetCurCustomShow(); if (p) add('show', p.GetName()); } else if (s.maPresPage) {
      const n = Array.from({ length: pDoc.GetSdPageCount(PageKind.Standard) }, (_, i) => pDoc.GetSdPage(i, PageKind.Standard)!).find((p) => p.GetName() === s.maPresPage);
      add('start-page', n ? fnName(n) : s.maPresPage);
    }
  }
  if (s.mbEndless) { add('endless', 'true'); add('pause', DurationToString(s.mnPauseTimeout)); }
  if (!s.mbAnimationAllowed) add('animations', 'disabled');
  if (s.mbAlwaysOnTop) add('stay-on-top', 'true');
  if (s.mbManual) add('force-manual', 'true');
  if (!s.mbFullScreen) add('full-screen', 'false');
  // We need to always export this attribute, because the import had the wrong default (tdf#108824)
  add('mouse-visible', String(s.mbMouseVisible));
  if (s.mbMouseAsPen) add('mouse-as-pen', 'true');
  if (s.mbLockedPages) add('transition-on-click', 'disabled');
  if (s.mbShowPauseLogo) add('show-logo', 'true');
  const sShows = pDoc.GetCustomShowList().map((p) => {
    const aPages = p.PagesVector(pDoc);
    return `<presentation:show presentation:name="${escapeXml(p.GetName())}"${aPages.length ? ` presentation:pages="${escapeXml(aPages.map(fnName).join(','))}"` : ''}/>`;
  }).join('');
  return `<presentation:settings${a}${sShows ? `>${sShows}</presentation:settings>` : '/>'}`;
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
    for (const st of el ? childElements(el) : []) {
      if (st.name === 'style:style') m.set(`${attr(st, 'style:family')}/${attr(st, 'style:name')}`, st);
      else if (st.name === 'text:list-style') m.set(`list/${attr(st, 'style:name')}`, st);
      else if (st.name === 'number:date-style' || st.name === 'number:time-style') m.set(`data/${attr(st, 'style:name')}`, st);
    }
    return m;
  });
  /** The styles by their maps, the document's last. */
  const styleLookup = (aMaps: readonly Map<string, XmlElement>[]) => (sFamily: string, sName: string | undefined): XmlElement | undefined => {
    if (!sName) return undefined;
    for (const m of aMaps) { const st = m.get(`${sFamily}/${sName}`); if (st) return st; }
    return undefined;
  };
  const shapeContext = (aMaps: readonly Map<string, XmlElement>[]): ShapeImportContext => {
    const style = styleLookup(aMaps);
    return {
      style, picture: (sHref) => files.get(sHref) ?? null, lost, named: (sElement, sName) => fnNamed(sElement, sName),
      rule: (rPage, eKind) => {
        const sLayout = rPage.GetLayoutName();
        const sPrefix = sLayout.slice(0, sLayout.indexOf(S.SD_LT_SEPARATOR) + S.SD_LT_SEPARATOR.length);
        const sName = eKind === PresObjKind.Title ? S.STR_LAYOUT_TITLE : eKind === PresObjKind.Text ? S.STR_LAYOUT_SUBTITLE : eKind === PresObjKind.Notes ? S.STR_LAYOUT_NOTES : `${S.STR_LAYOUT_OUTLINE} 1`;
        return pDoc.GetStyleSheetPool().GetItem(pDoc.GetStyleSheetPool().Find(sPrefix + sName, SfxStyleFamily.Page), 'EE_PARA_NUMBULLET') ?? SdStyleSheetPool.GetStandardNumRule();
      },
      frameItems: (sFamily, sName) => {
        // a presentation object's document styles are the pool's; of the graphic styles only the default one is
        let aParaItems: EditParaItems = {}, aCharItems: EditCharItems = {}, aGraphicProps = new Map<string, string>(), s = sName;
        for (let n = 0; s && n < 20; n++) {
          const sKey = `${sFamily}/${s}`;
          const st = sFamily === 'presentation' ? aMaps.slice(0, -1).map((m) => m.get(sKey)).find((e) => e) : s === 'standard' ? undefined : style(sFamily, s);
          if (!st) break;
          aParaItems = { ...paragraphItems(st), ...aParaItems };
          aCharItems = { ...textItems(st), ...aCharItems };
          aGraphicProps = new Map([...child(st, 'style:graphic-properties')?.attrs ?? [], ...aGraphicProps]);
          s = attr(st, 'style:parent-style-name');
        }
        return { aParaItems, aCharItems, aGraphicProps, ...(s ? { sParent: s } : {}) };
      },
    };
  };
  /** The context of reading tables with a style lookup (XMLTableImport). */
  const tableContext = (style: ShapeImportContext['style']): XMLTableImportCxt => ({
    style, lost, designs: pDoc.GetTableDesignFamily(),
    textItems: (e) => {
      const { EE_FEATURE_FIELD: _f, EE_FEATURE_URLFIELD: _u, ...r } = textItems(e);
      return { ...r, ...paragraphItems(e) };
    },
    text: (c) => {
      const aParas = ImportParagraphs(c, false, lost, undefined, style);
      return aParas.length > 1 || aParas[0]?.aText ? new OutlinerParaObject(aParas, OutlinerMode.TextObject) : null;
    },
  });
  const rShapes: ShapeImportContext = { ...shapeContext(aStyleMaps), table: tableContext(styleLookup(aStyleMaps)) };
  // (the master pages' automatic styles are those of styles.xml, content.xml may have others of their names)
  const rMasterShapes: ShapeImportContext = { ...shapeContext(aStyleMaps.slice(1)), table: tableContext(styleLookup(aStyleMaps.slice(1))) };
  ImportTableTemplates(rMasterShapes.table!, officeStyles);
  // drawing page styles: the hidden slides, the transitions, the backgrounds
  const pageProperties = (rCxt: ShapeImportContext, sName: string | undefined) => child(rCxt.style('drawing-page', sName), 'style:drawing-page-properties');
  // the gradients and fill images of office:styles, by name
  const fnNamed = (sElement: string, sName: string | undefined) => (sName && officeStyles ? childElements(officeStyles).find((e) => e.name === sElement && attr(e, 'draw:name') === sName) : undefined);

  const pPool = pDoc.GetStyleSheetPool();
  const presentationStyles = (officeStyles ? childElements(officeStyles) : []).filter((s) => s.name === 'style:style' && attr(s, 'style:family') === 'presentation');
  const importMasterStyles = (sDisplay: string, sFile: string, sLayout: string): void => {
    for (const s of presentationStyles) {
      const sStyle = attr(s, 'style:name') ?? '';
      const sSuffix = poolStyleName(sDisplay, attr(s, 'style:display-name') ?? sStyle) ?? poolStyleName(sFile, sStyle);
      const pSheet = sSuffix ? pPool.Find(sLayout + sSuffix.slice(sSuffix.indexOf(S.SD_LT_SEPARATOR)), SfxStyleFamily.Page) : null;
      if (!pSheet) continue;
      // the items of parents that are not the layout's own chain (a style of another master)
      const aChain = [s];
      const sOwn = sStyle.replace(/[a-z]+\d*$/, '');
      for (let p = rMasterShapes.style('presentation', attr(s, 'style:parent-style-name')); p && !attr(p, 'style:name')!.startsWith(sOwn) && aChain.length < 20; p = rMasterShapes.style('presentation', attr(p, 'style:parent-style-name'))) aChain.unshift(p);
      for (const e of aChain) pSheet.PutItems(ImportStyleItems(e, lost));
      const aAttr = PresentationAttr(rMasterShapes, sStyle);
      if (aAttr) pSheet.PutItems({ XATTR_RECT: aAttr });
    }
  };

  // the master pages
  const masters = masterStyles ? childElements(masterStyles).filter((m) => m.name === 'style:master-page') : [];
  const pMaster = pDoc.GetMasterSdPage(0, PageKind.Standard)!;
  const pSlide = pDoc.GetSdPage(0, PageKind.Standard)!;
  const layoutSize = (e: XmlElement | undefined): Size | undefined => {
    const pl = child(pageLayouts.get(attr(e, 'style:page-layout-name') ?? ''), 'style:page-layout-properties');
    const w = convertMeasureToMm100(attr(pl, 'fo:page-width')), h = convertMeasureToMm100(attr(pl, 'fo:page-height'));
    return w && h ? new Size(w, h) : undefined;
  };
  const aSize = layoutSize(masters[0]);
  if (aSize && (aSize.Width() !== pSlide.GetWidth() || aSize.Height() !== pSlide.GetHeight())) {
    // a slide size of its own: the master's presentation objects are made again for it
    for (const p of [pMaster, pSlide]) p.SetSize(aSize);
    for (let i = pMaster.GetObjCount() - 1; i >= 0; i--) pMaster.RemoveObject(i);
    pSlide.SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE, true, true);
  }
  // the layout names of the masters, by their names in the file
  const aLayoutOf = new Map<string, string>();
  masters.forEach((master, i) => {
    const sFile = attr(master, 'style:name') ?? '';
    const sDisplay = attr(master, 'style:display-name') ?? (sFile || S.STR_LAYOUT_DEFAULT_NAME);
    // the pool's styles are the layout's: two masters of a name get one each
    let sLayout = sDisplay;
    for (let n = 1; [...aLayoutOf.values()].includes(sLayout); n++) sLayout = `${sDisplay} ${n}`;
    aLayoutOf.set(sFile, sLayout);
    let pPage = pMaster;
    if (i === 0) RenameLayoutTemplate(pDoc, pMaster.GetLayoutName(), sLayout);
    else {
      pPage = SdMasterPagesAccess_insertNew(pDoc, i, sLayout);
      pPage.CreateTitleAndLayout(true, true);
      pPage.SetName(sLayout);
    }
    // the master's background (its drawing page style's fill)
    const aFill = ImportPageFill(pageProperties(rMasterShapes, attr(master, 'draw:style-name')), fnNamed, files, lost);
    if (aFill) pPage.getSdrPageProperties().PutItemSet(aFill);
    pPage.getSdrPageProperties().setTheme(ImportThemeElement(master));
    // the presentation styles of the master's layout (SdXMLStylesContext::SetMasterPageStyles)
    importMasterStyles(sDisplay, sFile, sLayout);
    ImportShapes(pPage, master, rMasterShapes);
    const notes = child(master, 'presentation:notes');
    const pNotesMaster = pDoc.GetMasterSdPage(i, PageKind.Notes);
    if (notes && pNotesMaster) ImportShapes(pNotesMaster, notes, rMasterShapes);
  });

  // the slides
  const presentation = child(child(content, 'office:body'), 'office:presentation');
  const pages = presentation ? childElements(presentation).filter((p) => p.name === 'draw:page') : [];
  // the header, footer and date/time declarations the pages use (SdXMLBodyContext, SdXMLGenericPageContext::endFastElement)
  const decl = (sElement: string, sName: string | undefined) => (sName && presentation ? childElements(presentation).find((d) => d.name === sElement && attr(d, 'presentation:name') === sName) : undefined);
  const declText = (d: XmlElement | undefined): string => d?.children.filter((c) => typeof c === 'string').join('') ?? '';
  const ImportHeaderFooter = (pPage: SdPage, page: XmlElement, dp: XmlElement | undefined): void => {
    const D = DefaultHeaderFooterSettings;
    const flag = (sKey: string, bDefault: boolean): boolean => { const v = attr(dp, sKey); return v === undefined ? bDefault : v === 'true'; };
    const pDate = decl('presentation:date-time-decl', attr(page, 'presentation:use-date-time-name'));
    const nFormat = pDate && attr(pDate, 'presentation:source') === 'current-date' ? importDateStyle(rShapes.style('data', attr(pDate, 'style:data-style-name'))) ?? D.meDateFormat : undefined;
    pPage.setHeaderFooterSettings({
      mbHeaderVisible: flag('presentation:display-header', D.mbHeaderVisible), maHeaderText: declText(decl('presentation:header-decl', attr(page, 'presentation:use-header-name'))),
      mbFooterVisible: flag('presentation:display-footer', D.mbFooterVisible), maFooterText: declText(decl('presentation:footer-decl', attr(page, 'presentation:use-footer-name'))),
      mbSlideNumberVisible: flag('presentation:display-page-number', D.mbSlideNumberVisible),
      mbDateTimeVisible: flag('presentation:display-date-time', D.mbDateTimeVisible),
      mbDateTimeIsFixed: nFormat === undefined, maDateTimeText: nFormat === undefined ? declText(pDate) : '',
      meDateFormat: (nFormat === undefined ? D.meDateFormat : nFormat & 0x0f) as SvxDateFormat, meTimeFormat: (nFormat === undefined ? D.meTimeFormat : nFormat >> 4) as SvxTimeFormat,
    });
  };
  let pPrev: SdPage | null = null;
  pages.forEach((page, i) => {
    const eLayout = presLayouts.get(attr(page, 'presentation:presentation-page-layout-name') ?? '') ?? AutoLayout.AUTOLAYOUT_NONE;
    const sLayout = aLayoutOf.get(attr(page, 'draw:master-page-name') ?? '');
    const pPage = KeepMasterObjects(pDoc, () => {
      if (i === 0) {
        if (sLayout !== undefined) pSlide.SetPresentationLayout(sLayout);
        pSlide.SetAutoLayout(eLayout, true);
        return pSlide;
      }
      const n = pDoc.CreatePage(pPrev!, PageKind.Standard, '', '', eLayout, AutoLayout.AUTOLAYOUT_NOTES, true, true);
      const p = pDoc.GetSdPage(n, PageKind.Standard)!;
      if (sLayout !== undefined && sLayout !== GetBaseLayoutName(p.GetLayoutName())) {
        p.SetPresentationLayout(sLayout);
        // (the empty placeholders stand where this master has them)
        p.SetAutoLayout(eLayout, true);
      }
      return p;
    });
    if (sLayout !== undefined) pDoc.GetSdPage(i, PageKind.Notes)?.SetPresentationLayout(sLayout);
    const sName = attr(page, 'draw:name') ?? '';
    // xmloff writes "page<n>" for a slide without a name of its own
    if (sName && !/^page\d+$/.test(sName)) {
      pPage.SetName(sName);
      pDoc.GetSdPage(i, PageKind.Notes)?.SetName(sName);
    }
    const dp = pageProperties(rShapes, attr(page, 'draw:style-name'));
    if (attr(dp, 'presentation:visibility') === 'hidden') pPage.SetExcluded(true);
    ImportPageTransition(pPage, dp, lost);
    const aFill = ImportPageFill(dp, fnNamed, files, lost);
    if (aFill) pPage.getSdrPageProperties().PutItemSet(aFill);
    if (attr(dp, 'presentation:background-visible') === 'false') pPage.SetMasterBackgroundVisible(false);
    if (attr(dp, 'presentation:background-objects-visible') === 'false') pPage.SetMasterObjectsVisible(false);
    ImportHeaderFooter(pPage, page, dp);
    ImportShapes(pPage, page, rShapes);
    const notes = child(page, 'presentation:notes');
    const pNotes = pDoc.GetSdPage(i, PageKind.Notes);
    if (notes && pNotes) {
      ImportHeaderFooter(pNotes, notes, pageProperties(rShapes, attr(notes, 'draw:style-name')));
      ImportShapes(pNotes, notes, rShapes);
    }
    pPrev = pPage;
  });
  ImportPresentationSettings(pDoc, child(presentation, 'presentation:settings'), pages.map((p) => attr(p, 'draw:name') ?? ''));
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

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:ooo="http://openoffice.org/2004/office" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" xmlns:anim="urn:oasis:names:tc:opendocument:xmlns:animation:1.0" office:version="1.3"';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>';

/** A presentation object as a draw:frame (SdXMLShapeExport for a presentation text object). */
function ExportFrame(rCxt: ShapeExportContext, pPage: SdPage, pObj: SdrObject): string {
  const eKind = pPage.GetPresObjKind(pObj);
  const sClass = KIND_CLASS[eKind];
  if (!sClass) return '';
  const r = pObj.GetLogicRect(), aOwn = pObj.GetMergedItemSet();
  const aAttr = aOwn.XATTR_RECT ? rCxt.attr(aOwn.XATTR_RECT) : [];
  let sStyle = encodeStyleName(fileStyleName(pObj.GetStyleSheetName()) ?? '');
  const bHeaderFooter = IsHeaderFooterKind(eKind);
  if (bHeaderFooter) {
    // its alignment, font size and anchor as an automatic style of the presentation family
    const it = pObj.GetMergedItemSet();
    sStyle = rCxt.presentationStyle(sStyle, `<style:graphic-properties ${ExportPadding(it).map((x) => `${x} `).join('')}${aAttr.length ? aAttr.join(' ') : 'draw:stroke="none" draw:fill="none"'} draw:textarea-vertical-align="${vertAdjustXml(it.SDRATTR_TEXT_VERTADJUST ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP)}" draw:auto-grow-height="false"/><style:paragraph-properties fo:text-align="${ADJUST_TO_XML[it.EE_PARA_JUST ?? SvxAdjust.Left] ?? 'start'}"/>${it.EE_CHAR_FONTHEIGHT !== undefined ? `<style:text-properties fo:font-size="${mm100ToPt(it.EE_CHAR_FONTHEIGHT)}"/>` : ''}`);
  } else {
    // its own graphic properties as an automatic style
    const g = [...aAttr, ...ExportPadding(aOwn), ...ExportTextFrameItems(aOwn), ...(aOwn.SDRATTR_TEXT_VERTADJUST !== undefined ? [`draw:textarea-vertical-align="${vertAdjustXml(aOwn.SDRATTR_TEXT_VERTADJUST)}"`] : [])];
    if (g.length) sStyle = rCxt.presentationStyle(sStyle, `<style:graphic-properties ${g.join(' ')}/>`);
  }
  const bEmpty = pObj.IsEmptyPresObj();
  const sText = bEmpty ? '' : ExportParagraphs(pObj.GetOutlinerParaObject(), eKind === PresObjKind.Outline, rCxt.textStyles, bHeaderFooter ? {} : pObj.GetMergedItemSet(), rCxt.rule(pPage, pObj));
  return `<draw:frame${sStyle ? ` presentation:style-name="${sStyle}"` : ''} draw:layer="${pPage.IsMasterPage() ? 'backgroundobjects' : 'layout'}"${pObj.GetRotateAngle() ? ExportTransformation(r, 0, pObj.GetRotateAngle()) : ` svg:width="${mm100ToXml(r.GetWidth())}" svg:height="${mm100ToXml(r.GetHeight())}" svg:x="${mm100ToXml(r.Left())}" svg:y="${mm100ToXml(r.Top())}"`} presentation:class="${sClass}"${bEmpty && !bHeaderFooter ? ' presentation:placeholder="true"' : ''}>`
    // (an empty placeholder of another kind has no content: its class tells what it is)
    + (sText ? `<draw:text-box>${sText}</draw:text-box>` : bEmpty && Object.values(OBJECT_CLASS_KIND).includes(eKind) ? '' : '<draw:text-box/>') + '</draw:frame>';
}

/** What writing the drawing objects needs: their automatic styles and pictures. */
interface ShapeExportContext {
  /** The automatic graphic style of these properties (gr1, gr2 …). */
  graphicStyle: (sProps: string) => string;
  /** The automatic presentation style of a parent and property elements (pr1 …). */
  presentationStyle: (sParent: string, sElements: string) => string;
  /** The automatic paragraph and text styles of the text (P1 …, T1 …). */
  textStyles: TextStyleContext;
  /** The package path a graphic is written to. */
  picture: (pObj: SdrObject) => string;
  /** The numbering rule of a presentation object's style. */
  rule: (rPage: SdPage, pObj: SdrObject) => SvxNumRule | undefined;
  /** The properties of a line, fill and shadow, their named styles written. */
  attr: (sh: SdrShape) => string[];
  named: NamedStyleExport;
  fillImage: (g: SdrGraphic) => string;
  /** The package directory a chart is written to ("Object 1"). */
  chart: (pObj: SdrObject) => string;
  /** Writing the tables (their designs are noted as in use). */
  table: XMLTableExportCxt;
  designs: Set<TableDesignStyle>;
}

/** The attributes of a cell's paragraph and text properties. */
const CellTextItemsXml = (r: Readonly<CellItems>): ReturnType<XMLTableExportCxt['textItems']> => {
  const m = /^<style:paragraph-properties ?([^>]*?)(?:\/>|>(.*)<\/style:paragraph-properties>)$/s.exec(ExportParagraphProperties(r));
  return { sPara: m?.[1] ?? '', sTabStops: m?.[2] ?? '', sText: ExportTextProperties(r) };
};

/** A drawing object of a slide through xmloff's ExportShape: its text with its alignment and its text anchor. */
function ExportDrawShape(rCxt: ShapeExportContext, pObj: SdrObject, bMasterPage = false, sAttrs = ''): string {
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
    named: rCxt.named, fillImage: rCxt.fillImage,
    object: (o) => (o.mpChart ? `<draw:object xlink:href="./${escapeXml(rCxt.chart(o))}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>` : ''),
    table: (o) => {
      if (!(o instanceof SdrTableObj)) return '';
      const pDesign = o.getTableStyle();
      if (pDesign) rCxt.designs.add(pDesign);
      return ExportTable(rCxt.table, o);
    },
    groupChild: (o) => ExportDrawShape(rCxt, o, bMasterPage),
    graphicProps: (o) => ((o.mpGraphic || o.IsGroupObject()) && !o.mpShape ? [] : o.mpChart ? ['draw:stroke="none" draw:fill="none"'] : o instanceof SdrTableObj ? [] : [...ExportPadding(it), ...(o.mpShape ? ExportTextFrameItems(o.GetObjIdentifier() === SdrObjKind.Line ? it : { ...it, SDRATTR_TEXT_WORDWRAP: it.SDRATTR_TEXT_WORDWRAP ?? true }) : ExportTextFrameItems({ ...it, SDRATTR_TEXT_WORDWRAP: undefined })), ...(!o.mpShape && it.SDRATTR_TEXT_WORDWRAP === false ? ['draw:auto-grow-width="true"'] : []), 
      // (a shape without these shrinks to its text in LibreOffice)
      ...(o.mpShape && o.GetObjIdentifier() !== SdrObjKind.Line ? ['draw:auto-grow-height="false"'] : []),
      ...(o.GetObjIdentifier() === SdrObjKind.Text && !o.mpShape ? [`draw:textarea-vertical-align="${sV}"`] : [])]),
  }, pOut, r, ` draw:layer="${bMasterPage ? 'backgroundobjects' : 'layout'}"${sAttrs}`);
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
function ExportDocument(sh: DrawDocShell, bTemplate: boolean): { content: string; styles: string; meta: string; settings: string; mime: string; pictures: ZipEntry[]; objects: string[] } {
  const pDoc = sh.GetDoc();
  const pPool = pDoc.GetStyleSheetPool();
  const pMaster = pDoc.GetMasterSdPage(0, PageKind.Standard)!;
  /** A page's master as the file names it (the encoded layout name). */
  const masterName = (p: SdPage): string => encodeStyleName(GetBaseLayoutName(p.GetLayoutName()));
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

  // the list styles' first is the outline's bullets (as LibreOffice writes them)
  const aOutlineRule = pPool.GetItem(pPool.Find(GetBaseLayoutName(pMaster.GetLayoutName()) + S.SD_LT_SEPARATOR + S.STR_LAYOUT_OUTLINE + ' 1', SfxStyleFamily.Page), 'EE_PARA_NUMBULLET');
  /** The numbering rule of a presentation object's style. */
  const fnRule = (p: SdPage, o: SdrObject): SvxNumRule | undefined => {
    const pSheet = o.GetStyleSheetName() ? pPool.Find(o.GetStyleSheetName()!, SfxStyleFamily.Page) : null;
    return pPool.GetItem(pSheet, 'EE_PARA_NUMBULLET') ?? (p.GetPresObjKind(o) === PresObjKind.Outline ? aOutlineRule ?? undefined : undefined);
  };
  // the drawing objects' pictures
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
  // the charts: objects of the package, laid out for their size on the slide
  const objects: string[] = [];
  const chartPath = (pObj: SdrObject): string => {
    let sName = pObj.maPersistName;
    for (let n = objects.length + 1; !/^[^/\\:*?"<>|.][^/\\:*?"<>|]*$/.test(sName) || objects.includes(sName); n++) sName = `Object ${n}`;
    objects.push(sName);
    const m = pObj.mpChart!.Clone(), r = pObj.GetLogicRect();
    m.maVisualAreaSize = { Width: r.GetWidth(), Height: r.GetHeight() };
    const { content, styles } = ExportChartStreams(m, null);
    const enc = new TextEncoder();
    pictures.push({ name: `${sName}/content.xml`, data: enc.encode(content) }, { name: `${sName}/styles.xml`, data: enc.encode(styles) });
    return sName;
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
  // the shapes' gradients, dashes … (office:styles too)
  const aDrawStyles = NamedStyles();
  const fnAttr = (sh: SdrShape): string[] => ExportGraphicProperties(sh, aDrawStyles.add, (g) => FillImageXml(picturePath(g), g));
  // the table designs in use
  const aDesigns = new Set<TableDesignStyle>();
  /** The automatic styles of the objects of content.xml's slides, or (named M…) of styles.xml's master pages. */
  const automaticStyles = (sPrefix: string): { rCxt: ShapeExportContext; Xml: () => string } => {
    const aGraphicStyles = new Map<string, string>(), aPresStyles = new Map<string, string>(), aParaStyles = new Map<string, string>(), aTextStyles = new Map<string, string>();
    const aDataStyles = new Set<number>();
    const aListStyles: SvxNumRule[] = aOutlineRule && !sPrefix ? [aOutlineRule] : [];
    const aTableStyles = { 'table-column': new Map<string, string>(), 'table-row': new Map<string, string>(), 'table-cell': new Map<string, string>() };
    const add = (m: Map<string, string>, sName: string) => (sProps: string): string => { let n = m.get(sProps); if (!n) { n = `${sPrefix}${sName}${m.size + 1}`; m.set(sProps, n); } return n; };
    const pres = add(aPresStyles, 'pr');
    const style = (m: Map<string, string>, fn: (sProps: string, n: string) => string): string => [...m].map(([sProps, n]) => fn(sProps, n)).join('');
    const textStyles: TextStyleContext = { paragraph: add(aParaStyles, 'P'), text: add(aTextStyles, 'T'), data: (nFormat) => { aDataStyles.add(nFormat); return getDateStyleName(nFormat); },
      list: (aRule) => { let n = aListStyles.findIndex((l) => EqualItemValue(l, aRule)); if (n < 0) n = aListStyles.push(aRule) - 1; return `${sPrefix}L${n + 1}`; } };
    return {
      rCxt: {
        graphicStyle: add(aGraphicStyles, 'gr'),
        presentationStyle: (sParent, sElements) => pres(`${sParent}\n${sElements}`),
        rule: fnRule, attr: fnAttr, named: aDrawStyles.add, fillImage: picturePath,
        textStyles,
        designs: aDesigns,
        table: {
          style: (sFamily, sElements) => add(aTableStyles[sFamily], sFamily === 'table-column' ? 'co' : sFamily === 'table-row' ? 'ro' : 'ce')(sElements),
          textItems: CellTextItemsXml,
          text: (p) => ExportParagraphs(p, false, textStyles),
        },
        picture: (pObj) => picturePath(pObj.mpGraphic!),
        chart: chartPath,
      },
      Xml: () => [...aDataStyles].map(exportDateStyle).join('')
        + style(aGraphicStyles, (sProps, n) => `<style:style style:name="${n}" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties ${sProps}/></style:style>`)
        + style(aPresStyles, (s, n) => `<style:style style:name="${n}" style:family="presentation"${s.startsWith('\n') ? '' : ` style:parent-style-name="${s.slice(0, s.indexOf('\n'))}"`}>${s.slice(s.indexOf('\n') + 1)}</style:style>`)
        + Object.entries(aTableStyles).map(([sFamily, m]) => style(m, (sElements, n) => `<style:style style:name="${n}" style:family="${sFamily}">${sElements}</style:style>`)).join('')
        + style(aParaStyles, (sProps, n) => `<style:style style:name="${n}" style:family="paragraph">${sProps}</style:style>`)
        + style(aTextStyles, (sProps, n) => `<style:style style:name="${n}" style:family="text"><style:text-properties ${sProps}/></style:style>`)
        + aListStyles.map((aRule, i) => ExportListStyle(`${sPrefix}L${i + 1}`, aRule)).join(''),
    };
  };
  const { rCxt: rShapes, Xml: shapeStylesXml } = automaticStyles('');
  const { rCxt: rMasterShapes, Xml: masterShapeStylesXml } = automaticStyles('M');
  /** A slide's object: a presentation object, or a drawing object; with the ids its animations need. */
  let aIds = new Map<SdrObject, Map<number, string>>();
  let nIds = 0;
  const exportObject = (p: SdPage, o: SdrObject): string => {
    let x = IsPresFrame(p, o) ? ExportFrame(rShapes, p, o) : ExportDrawShape(rShapes, o, false, p.GetPresObjKind(o) === PresObjKind.Table ? ' presentation:class="table"' : o.mpChart && p.GetPresObjKind(o) === PresObjKind.Chart ? ' presentation:class="chart"' : '');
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
  /** What a page shows of its master's header and footer objects, where it is not the default. */
  const displayFlags = (p: SdPage): string => {
    const r = p.getHeaderFooterSettings();
    return (p.GetPageKind() !== PageKind.Standard && !r.mbHeaderVisible ? 'presentation:display-header="false" ' : '') + (r.mbFooterVisible ? '' : 'presentation:display-footer="false" ')
      + (r.mbSlideNumberVisible ? 'presentation:display-page-number="true" ' : '') + (r.mbDateTimeVisible ? '' : 'presentation:display-date-time="false" ');
  };
  // the header, footer and date/time declarations (SdXMLExport::ImpPrepDrawPageInfos), one for each different text
  const aDecls: Record<'hdr' | 'ftr' | 'dtd', Map<string, string>> = { hdr: new Map(), ftr: new Map(), dtd: new Map() };
  const declName = (k: 'hdr' | 'ftr' | 'dtd', sXml: string): string => { let n = aDecls[k].get(sXml); if (!n) { n = `${k}${aDecls[k].size + 1}`; aDecls[k].set(sXml, n); } return n; };
  /** The attributes a page names its declarations with. */
  const useDecls = (p: SdPage): string => {
    const r: HeaderFooterSettings = p.getHeaderFooterSettings();
    let x = '';
    if (r.maHeaderText && p.GetPageKind() !== PageKind.Standard) x += ` presentation:use-header-name="${declName('hdr', `>${escapeXml(r.maHeaderText)}</presentation:header-decl>`)}"`;
    if (r.maFooterText) x += ` presentation:use-footer-name="${declName('ftr', `>${escapeXml(r.maFooterText)}</presentation:footer-decl>`)}"`;
    if (!r.mbDateTimeIsFixed) x += ` presentation:use-date-time-name="${declName('dtd', ` presentation:source="current-date" style:data-style-name="${rShapes.textStyles.data(r.meDateFormat | (r.meTimeFormat << 4))}"/>`)}"`;
    else if (r.maDateTimeText) x += ` presentation:use-date-time-name="${declName('dtd', ` presentation:source="fixed">${escapeXml(r.maDateTimeText)}</presentation:date-time-decl>`)}"`;
    return x;
  };
  const declsXml = (): string => [...aDecls.hdr].map(([x, n]) => `<presentation:header-decl presentation:name="${n}"${x}`).join('')
    + [...aDecls.ftr].map(([x, n]) => `<presentation:footer-decl presentation:name="${n}"${x}`).join('')
    + [...aDecls.dtd].map(([x, n]) => `<presentation:date-time-decl presentation:name="${n}"${x}`).join('');
  /**
   * The automatic drawing page style of a slide (XMLPageExportPropertyMapper::ContextFilter): its
   * change (the time only for an automatic one), speed (not medium), transition (fade colour only
   * for a fade) and visibility; dp1 for none of them, dp3 for a hidden slide only.
   */
  const aPageStyles = new Map<string, string>([['', 'dp1'], ['presentation:visibility="hidden" ', 'dp3']]);
  /** The notes pages' drawing page styles, by what they show of the header and footer. */
  const aNotesStyles = new Map<string, string>([['', 'dp2']]);
  const notesStyle = (p: SdPage): string => { const x = displayFlags(p); let n = aNotesStyles.get(x); if (!n) { n = `dpn${aNotesStyles.size}`; aNotesStyles.set(x, n); } return n; };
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
    if (!p.IsMasterObjectsVisible()) x += 'presentation:background-objects-visible="false" ';
    x += displayFlags(p);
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
      notes = `<presentation:notes draw:style-name="${notesStyle(pNotes)}"${useDecls(pNotes)}>${ExportPageThumbnail(pNotes, i + 1, '')}${[...pNotes].map((o) => (IsPresFrame(pNotes, o) ? ExportFrame(rShapes, pNotes, o) : ExportDrawShape(rShapes, o))).join('')}</presentation:notes>`;
    }
    // a slide with a transition has an id its transition node begins with
    const sPageId = p.getTransitionType() ? `id${++nIds}` : '';
    const timing = exportTiming(p, sPageId);
    body.push(`<draw:page draw:name="${escapeXml(sName)}" draw:style-name="${pageStyle(p)}" draw:master-page-name="${masterName(p)}"${sLayout ? ` presentation:presentation-page-layout-name="${sLayout}"` : ''}${useDecls(p)}${sPageId ? ` xml:id="${sPageId}" draw:id="${sPageId}"` : ''}>${[...p].map((o) => exportObject(p, o)).join('')}${timing}${notes}</draw:page>`);
  }
  /** The page's properties with the defaults of those it does not have. */
  const withDefaults = (sExtra: string, aDefaults: readonly [string, boolean][]): string => sExtra + aDefaults.filter(([k]) => !sExtra.includes(`${k}=`)).map(([k, v]) => `${k}="${v}"`).join(' ');
  const aDisplay: readonly [string, boolean][] = [['presentation:display-footer', true], ['presentation:display-page-number', false], ['presentation:display-date-time', true]];
  const dp = (sName: string, sExtra: string): string => `<style:style style:name="${sName}" style:family="drawing-page"><style:drawing-page-properties ${withDefaults(sExtra, [['presentation:background-visible', true], ['presentation:background-objects-visible', true], ...aDisplay])}/></style:style>`;
  const contentAuto = dp('dp1', '') + [...aNotesStyles].map(([x, n]) => `<style:style style:name="${n}" style:family="drawing-page"><style:drawing-page-properties ${withDefaults(x, [['presentation:display-header', true], ...aDisplay])}/></style:style>`).join('')
    + [...aPageStyles].filter(([, n]) => n !== 'dp1').map(([x, n]) => dp(n, x)).join('');
  const content = `${HEAD}<office:document-content ${NS}><office:automatic-styles>${contentAuto}${shapeStylesXml()}</office:automatic-styles><office:body><office:presentation>${declsXml()}${body.join('')}${ExportPresentationSettings(pDoc, (p) => p.GetRealName() || `page${Math.trunc((p.GetPageNum() + 1) / 2)}`)}</office:presentation></office:body></office:document-content>`;

  // styles.xml: the presentation styles, page layouts and the master pages
  const aStyles: string[] = [];
  const std = pPool.Find(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Para);
  if (std) aStyles.push(ExportStyle('standard', undefined, std.GetItemSet(), false).replace('style:family="presentation"', 'style:family="graphic"'));
  const aMasters = Array.from({ length: pDoc.GetMasterSdPageCount(PageKind.Standard) }, (_, i) => pDoc.GetMasterSdPage(i, PageKind.Standard)!);
  const layoutStyles: SdStyleSheet[] = aMasters.flatMap((p) => pPool.GetLayoutStyles(GetBaseLayoutName(p.GetLayoutName())));
  for (const pSheet of layoutStyles) {
    const sDisplay = fileStyleName(pSheet.GetName());
    if (!sDisplay) continue;
    const sName = encodeStyleName(sDisplay), sParent = fileStyleName(pSheet.GetParent());
    const x = ExportStyle(sName, sParent ? encodeStyleName(sParent) : undefined, pSheet.GetItemSet(), true, fnAttr);
    aStyles.push(sName === sDisplay ? x : x.replace(' style:family=', ` style:display-name="${escapeXml(sDisplay)}" style:family=`));
  }
  const pHandout = pDoc.GetSdPage(0, PageKind.Handout);
  const pHandoutMaster = pDoc.GetMasterSdPage(0, PageKind.Handout);
  const pNotesPage = pDoc.GetSdPage(0, PageKind.Notes);
  const handoutLayout = pHandoutMaster && pHandout ? LayoutName(AutoLayout.AUTOLAYOUT_NONE, pHandout.GetSize()) : undefined;
  /** A master page's objects in their order. */
  const masterObjects = (p: SdPage): string => [...p].map((o) => (IsPresFrame(p, o) ? ExportFrame(rMasterShapes, p, o) : ExportDrawShape(rMasterShapes, o, true))).join('');
  const handoutMaster = pHandoutMaster
    ? `<style:handout-master${handoutLayout ? ` presentation:presentation-page-layout-name="${handoutLayout}"` : ''} style:page-layout-name="PM0">${masterObjects(pHandoutMaster)}</style:handout-master>`
    : '';
  const masterPages = aMasters.map((p, i) => {
    const sName = masterName(p), sDisplay = GetBaseLayoutName(p.GetLayoutName());
    const pNotesMaster = pDoc.GetMasterSdPage(i, PageKind.Notes);
    const masterNotes = pNotesMaster
      ? `<presentation:notes style:page-layout-name="PM0">${ExportPageThumbnail(pNotesMaster, undefined, ` presentation:style-name="${sName}-title"`)}${masterObjects(pNotesMaster)}</presentation:notes>`
      : '';
    return `<style:master-page style:name="${sName}"${sName === sDisplay ? '' : ` style:display-name="${escapeXml(sDisplay)}"`} style:page-layout-name="PM1" draw:style-name="Mdp${i + 1}">${ExportThemeElement(p.getSdrPageProperties().getTheme())}${masterObjects(p)}${masterNotes}</style:master-page>`;
  }).join('');
  const stylesAuto = (pNotesPage ? pageLayoutXml('PM0', pNotesPage) : '') + pageLayoutXml('PM1', pMaster)
    + aMasters.map((p, i) => `<style:style style:name="Mdp${i + 1}" style:family="drawing-page"><style:drawing-page-properties draw:background-size="border" ${p.getSdrPageProperties().HasFill() ? ExportPageFill(p.getSdrPageProperties().GetItemSet(), fnGradient, fnImage) : 'draw:fill="none" '}/></style:style>`).join('')
    + masterShapeStylesXml();
  const layers = '<draw:layer-set><draw:layer draw:name="layout"/><draw:layer draw:name="background"/><draw:layer draw:name="backgroundobjects"/><draw:layer draw:name="controls"/><draw:layer draw:name="measurelines"/></draw:layer-set>';
  const styles = `${HEAD}<office:document-styles ${NS}><office:styles>${aFillStyles.join('')}${aDrawStyles.Xml()}${aStyles.join('')}${ExportTableStyles({ textItems: CellTextItemsXml }, aDesigns)}${aLayoutXml.join('')}</office:styles><office:automatic-styles>${stylesAuto}</office:automatic-styles><office:master-styles>${layers}${handoutMaster}${masterPages}</office:master-styles></office:document-styles>`;

  sh.m_xDocProps.setGenerator(GetGeneratorString());
  const meta = `${HEAD}<office:document-meta ${NS}>${sh.m_xDocProps.Write()}</office:document-meta>`;
  const settings = `${HEAD}<office:document-settings ${NS}><office:settings><config:config-item-set config:name="ooo:configuration-settings">${configItem('ApplyUserData', sh.m_bUseUserData)}${configItem('SaveVersionOnClose', sh.m_bSaveVersionOnClose)}${configItem('ParagraphSummation', pDoc.IsSummationOfParagraphs())}<config:config-item config:name="DefaultTabStop" config:type="int">${pDoc.GetDefaultTabulator()}</config:config-item></config:config-item-set></office:settings></office:document-settings>`;
  return { content, styles, meta, settings, mime: bTemplate ? MIME_OTP : MIME_ODP, pictures, objects };
}

/** A picture's media type by its extension. */
const MimeOfPicture = (sName: string): string => (sName.endsWith('.xml') ? 'text/xml' : undefined) ?? Object.entries(EXT_BY_MIME).find(([, e]) => sName.endsWith(`.${e}`))?.[0] ?? '';

/**
 * SdXMLFilter::Export: the document as an ODF package. `extra` are further streams of the
 * package the filter does not write (the versions of SfxMedium).
 */
export async function ExportODP(sh: DrawDocShell, extra: readonly ZipEntry[] = [], bTemplate = false): Promise<Uint8Array> {
  const p = ExportDocument(sh, bTemplate);
  const enc = new TextEncoder();
  const manifest = `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${p.mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="settings.xml" manifest:media-type="text/xml"/>${p.objects.map((o) => `<manifest:file-entry manifest:full-path="${escapeXml(o)}/" manifest:version="1.3" manifest:media-type="${CHART_MEDIA_TYPE}"/>`).join('')}${p.pictures.map((e) => `<manifest:file-entry manifest:full-path="${escapeXml(e.name)}" manifest:media-type="${MimeOfPicture(e.name)}"/>`).join('')}${extra.map((e) => `<manifest:file-entry manifest:full-path="${escapeXml(e.name)}" manifest:media-type="${e.name.endsWith('.xml') ? 'text/xml' : ''}"/>`).join('')}</manifest:manifest>`;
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
