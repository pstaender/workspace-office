// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/filter/eppt/pptx-epptooxml.cxx reduced
// @upstream sd/source/filter/eppt/pptx-epptbase.cxx partial
// PowerPointExport::exportDocument: a presentation as an OOXML package (PPTX, or its template
// POTX). As PPTWriterBase::exportPPT orders it: the document properties, presentation.xml (the
// slide master, notes master and slide lists, the slide and notes sizes), the slide master
// (ImplWriteSlideMaster: its theme, its placeholders with the presentation styles written as
// their list styles, the colour map, one slide layout per AutoLayout the slides use, written by
// ImplWritePPTXLayout from a slide made with that layout, with the footer, slide number and date
// placeholders referenced), the notes master (WriteNotesMaster, when a notes page has text), the
// slides (ImplWriteSlide: hidden slides, their placeholders through WritePlaceholderShape with
// the text, its outline levels and bullets and the presentation styles' formatting written on
// every paragraph and run) and the notes slides (ImplWriteNotes), and presProps.xml.
// The slides' drawing objects (pictures with their media in ppt/media, shapes, lines and text
// boxes with their paragraphs' items, lists and links, and their anchor, tables (tableexport.ts), charts
// (chartexport.ts, in ppt/charts), groups) go through oox's ShapeExport (shapes.ts), their
// custom animations through PPTXAnimationExport (pptx-animations.ts), their transitions through
// WriteTransition (with PPTWriterBase::GetTransition and EffectMigration's FadeEffects), the master's
// and slides' backgrounds through ImplWriteBackground (solid, gradient and picture fills).
// Every master page is a slide master with its drawing objects, its own theme and the layouts of the
// slides that use it; a slide's footer, slide number and date are the placeholders referring to its
// master's (WritePlaceholderReferenceShapes), its hidden master objects showMasterSp. An empty image,
// chart or table placeholder, and a table or chart in the place of one, keep their p:ph (upstream drops it).
// Reduced: there are no equivalent masters (the master pages made of one master's layouts are
// written as a master each), embedded workbooks of the charts, transition sounds, comments, custom shows,
// embedded fonts, VBA or modify verifier to write; the theme is the "LibreOffice" colour set with
// the title's and outline's fonts; a placeholder's fill and line are none; notes pages' headers and footers are not written.
import { convertToThemeColorType } from '../../../../docmodel/source/theme/ColorSet.ts';
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { EXT_BY_MIME, MIME_BY_EXT } from '../../../../xmloff/source/core/xmluconv.ts';
import { ExportGradFill } from '../../../../oox/source/drawingml/fillproperties.ts';
import { writeZip, type ZipEntry } from '../../../../package/source/zipapi/zip.ts';
import { writeAppProperties, writeCoreProperties, writeCustomProperties } from '../../../../oox/source/core/xmlfilterbase.ts';
import {
  GetDatetimeTypeFromDateTime, GetFieldValue, WriteParagraph, WritePresetShape, WriteRunProperties, WriteShapeTransformation, WriteText,
  type DrawingMLParagraph, type DrawingMLRunProps, type DrawingMLTextBody, type TextInsets,
} from '../../../../oox/source/export/drawingml.ts';
import { LIBREOFFICE_COLOR_SET, THEME_CONTENT_TYPE, ThemeExport_write } from '../../../../oox/source/export/ThemeExport.ts';
import { GetGeneratorString } from '../../../../unotools/source/config/docinfohelper.ts';
import { FillStyle, SDR_TEXT_DIST_ITEMS, SdrTextVertAdjust, SvxAdjust, type SdrObject, type SdrPageFillItems } from '../../../../svx/source/svdraw/svdobj.ts';
import { HasShapeAttr } from '../../../../oox/source/drawingml/shapepropertiescontext.ts';
import { WriteNonVisualDrawingProperties, WriteRectAttr, WriteShape as WriteDrawingShape, type ShapeExportContext, type ShapeExportMedia } from '../../../../oox/source/export/shapes.ts';
import { EDIT_PARA_ITEMS, type EditParaItems, type OutlinerParagraph } from '../../../../editeng/source/outliner/outlobj.ts';
import { GetNumberFormat } from '../../../../editeng/source/outliner/outliner.ts';
import { IsItemize, type SvxNumberFormat, type SvxNumRule } from '../../../../editeng/source/items/numitem.ts';
import { EDIT_CHAR_ITEMS, type EditCharItems } from '../../../../editeng/source/editeng/ContentNode.ts';
import { CHART_CONTENT_TYPE, ExportChartSpace } from '../../../../oox/source/export/chartexport.ts';
import { WriteTableShape } from '../../../../oox/source/export/tableexport.ts';
import { SdrTableObj } from '../../../../svx/source/table/svdotable.ts';
import type { Cell } from '../../../../svx/source/table/cell.ts';
import { SvxDateTimeField_GetFormatted, ToFieldTime, type SvxFieldData } from '../../../../editeng/source/items/flditem.ts';
import { CalcFieldValue } from '../../ui/app/sdmod2.ts';
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { PageKind, PresObjKind } from '../../../inc/pres.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SD_STANDARD_STYLESHEET_NAME, SdStyleSheetPool, SfxStyleFamily, type SdStyleItems } from '../../core/stlpool.ts';
import type { DrawDocShell } from '../../ui/docshell/docshell.ts';
import * as S from '../../../inc/strings.ts';
import { PPTXAnimationExport } from './pptx-animations.ts';
import { EffectMigration, FadeEffect_NONE, type FadeEffect } from '../../core/EffectMigration.ts';
import { PresChange } from '../../../inc/diadef.ts';

export const MIME_PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const MIME_POTX = 'application/vnd.openxmlformats-officedocument.presentationml.template';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml.';

/** presentationNamespaces */
const presentationNamespaces = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" xmlns:p15="http://schemas.microsoft.com/office/powerpoint/2012/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

/** The main group every shape tree starts with (MAIN_GROUP). */
const MAIN_GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

/** PlaceholderType (sd/source/filter/eppt/epptooxml.hxx) */
const PlaceholderType = { None: 0, SlideImage: 1, Notes: 2, Header: 3, Footer: 4, SlideNumber: 5, DateAndTime: 6, Outliner: 7, Title: 8, Subtitle: 9 } as const;
type PlaceholderType = (typeof PlaceholderType)[keyof typeof PlaceholderType];

/** PageType (sd/source/filter/eppt/epptbase.hxx) */
const PageType = { NORMAL: 0, MASTER: 1, NOTICE: 2, UNDEFINED: 3, LAYOUT: 4 } as const;
type PageType = (typeof PageType)[keyof typeof PageType];

function getPlaceholderTypeName(ePlaceholder: PlaceholderType): string {
  switch (ePlaceholder) {
    case PlaceholderType.SlideImage: return 'sldImg';
    case PlaceholderType.Notes: return 'body';
    case PlaceholderType.Header: return 'hdr';
    case PlaceholderType.Footer: return 'ftr';
    case PlaceholderType.SlideNumber: return 'sldNum';
    case PlaceholderType.DateAndTime: return 'dt';
    case PlaceholderType.Outliner: return 'body';
    case PlaceholderType.Title: return 'title';
    case PlaceholderType.Subtitle: return 'subTitle';
    default: return '';
  }
}

interface PPTXLayoutInfo { nType: number; sName: string; sType: string }

// the function 'SlidePersist::getLayoutFromValueToken()'
// likely needs to be updated after any changes here
// unsupported PPTX layouts: txAndMedia, twoColTx, twoTxTwoObj,
//  twoObjAndObj, objTx, picTx, secHead, objOnly, objAndTwoObj,
//  mediaAndTx, dgm, cust
const aLayoutInfo: readonly PPTXLayoutInfo[] = [
  { nType: 0, sName: 'Title Slide', sType: 'title' },
  { nType: 1, sName: 'Title and text', sType: 'tx' },
  { nType: 2, sName: 'Title and chart', sType: 'chart' },
  { nType: 3, sName: 'Title, text on left, text on right', sType: 'twoObj' },
  { nType: 4, sName: 'Title, text on left and chart on right', sType: 'txAndChart' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 6, sName: 'Title, text on left, clip art on right', sType: 'txAndClipArt' },
  { nType: 7, sName: 'Title, chart on left and text on right', sType: 'chartAndTx' },
  { nType: 8, sName: 'Title and table', sType: 'tbl' },
  { nType: 9, sName: 'Title, clipart on left, text on right', sType: 'clipArtAndTx' },
  { nType: 10, sName: 'Title, text on left, object on right', sType: 'txAndObj' },
  { nType: 1, sName: 'Title and object', sType: 'obj' },
  { nType: 12, sName: 'Title, text on left, two objects on right', sType: 'txAndTwoObj' },
  { nType: 13, sName: 'Title, object on left, text on right', sType: 'objAndTx' },
  { nType: 14, sName: 'Title, object on top, text on bottom', sType: 'objOverTx' },
  { nType: 15, sName: 'Title, two objects on left, text on right', sType: 'twoObjAndTx' },
  { nType: 16, sName: 'Title, two objects on top, text on bottom', sType: 'twoObjOverTx' },
  { nType: 17, sName: 'Title, text on top, object on bottom', sType: 'txOverObj' },
  { nType: 18, sName: 'Title and four objects', sType: 'fourObj' },
  { nType: 19, sName: 'Title Only', sType: 'titleOnly' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 27, sName: 'Vertical title on right, vertical text on top, chart on bottom', sType: 'vertTitleAndTxOverChart' },
  { nType: 28, sName: 'Vertical title on right, vertical text on left', sType: 'vertTitleAndTx' },
  { nType: 29, sName: 'Title and vertical text body', sType: 'vertTx' },
  { nType: 30, sName: 'Title, clip art on left, vertical text on right', sType: 'clipArtAndVertTx' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 32, sName: 'Object only', sType: 'objOnly' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
  { nType: 20, sName: 'Blank Slide', sType: 'blank' },
];

/** A part of the package being written, with its relations (openFragmentStreamWithSerializer, addRelation). */
class Fragment {
  readonly maRels: { id: string; type: string; target: string; external?: boolean }[] = [];
  data = '';
  readonly maPath: string;
  readonly maContentType: string;
  constructor(sPath: string, sContentType: string) {
    this.maPath = sPath;
    this.maContentType = sContentType;
  }
  /** addRelation: the new relation's id. */
  addRelation(sType: string, sTarget: string, bExternal = false): string {
    const id = `rId${this.maRels.length + 1}`;
    this.maRels.push({ id, type: sType, target: sTarget, ...(bExternal ? { external: true } : {}) });
    return id;
  }
}

function relsXml(rels: readonly { id: string; type: string; target: string; external?: boolean }[]): string {
  return `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')
    + '</Relationships>';
}

/** defTabSz's default (914400 EMU) in 1/100 mm */
const DEFAULT_TAB_SIZE: number = 2540;

/** comphelper::xml::generateGUIDString */
function generateGUIDString(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return `{${c.randomUUID().toUpperCase()}}`;
  const h = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0').toUpperCase();
  return `{${h()}${h()}-${h()}-${h()}-${h()}-${h()}${h()}${h()}}`;
}

/** What the placeholders of a page are, by their presentation object kind. */
function placeholderOf(eKind: PresObjKind): PlaceholderType {
  switch (eKind) {
    case PresObjKind.Title: return PlaceholderType.Title;
    case PresObjKind.Text: return PlaceholderType.Subtitle;
    case PresObjKind.Outline: return PlaceholderType.Outliner;
    case PresObjKind.Notes: return PlaceholderType.Notes;
    case PresObjKind.Page: return PlaceholderType.SlideImage;
    case PresObjKind.Header: return PlaceholderType.Header;
    case PresObjKind.Footer: return PlaceholderType.Footer;
    case PresObjKind.DateTime: return PlaceholderType.DateAndTime;
    case PresObjKind.SlideNumber: return PlaceholderType.SlideNumber;
    default: return PlaceholderType.None;
  }
}

class PowerPointExport {
  private readonly mpParts: Fragment[] = [];
  private readonly mpDoc;
  private readonly mpPool;
  private mnSlideIdMax = 1 << 8;
  private mnSlideMasterIdMax = 2 ** 31;
  private mnLayoutFileIdMax = 1;
  private mnShapeIdMax = 1;
  /** the ids of the shapes of the page written last */
  private readonly maShapeIds = new Map<SdrObject, number>();
  /** maPlaceholderShapeToIndexMap: the master's footer, date and slide number placeholders' indices. */
  private readonly maPlaceholderShapeToIndexMap = new Map<SdrObject, number>();
  private mnPlaceholderIndexMax = 1;
  /** mLayoutInfo's file ids, by the master's number and the AutoLayout. */
  private readonly mLayoutInfo = new Map<string, number>();
  private mnChartIdMax = 0;
  private mbCreateNotes = false;
  /** The part whose shape tree is written (the relations of its pictures go there). */
  private mpCurFS: Fragment | null = null;
  /** The pictures written to ppt/media (by their bytes, shared between slides), and their extensions. */
  private readonly maMedia = new Map<Uint8Array, { sPath: string; aExt: string }>();

  private readonly mpDocShell: DrawDocShell;
  private readonly mbExportTemplate: boolean;

  constructor(pDocShell: DrawDocShell, bExportTemplate: boolean) {
    this.mpDocShell = pDocShell;
    this.mbExportTemplate = bExportTemplate;
    this.mpDoc = pDocShell.GetDoc();
    this.mpPool = this.mpDoc.GetStyleSheetPool();
  }

  private openFragment(sPath: string, sContentType: string): Fragment {
    const f = new Fragment(sPath, sContentType);
    this.mpParts.push(f);
    return f;
  }

  GetNewSlideId(): number { return this.mnSlideIdMax++; }
  GetNewSlideMasterId(): number { return this.mnSlideMasterIdMax++; }
  CreateNewPlaceholderIndex(pObj: SdrObject): number {
    const n = this.mnPlaceholderIndexMax++;
    this.maPlaceholderShapeToIndexMap.set(pObj, n);
    return n;
  }

  // --- the model's text as DrawingML's paragraphs ---

  /** The presentation style of a kind of object on a page, by outline level (SdPage::GetStyleSheetForPresObj). */
  private styleItems(rPage: SdPage, eKind: PresObjKind, nDepth: number): SdStyleItems {
    const sLayout = rPage.GetLayoutName();
    const sPrefix = sLayout.slice(0, sLayout.indexOf(S.SD_LT_SEPARATOR) + S.SD_LT_SEPARATOR.length);
    let sName: string;
    switch (eKind) {
      case PresObjKind.Title: sName = sPrefix + S.STR_LAYOUT_TITLE; break;
      case PresObjKind.Text: sName = sPrefix + S.STR_LAYOUT_SUBTITLE; break;
      case PresObjKind.Outline: sName = `${sPrefix}${S.STR_LAYOUT_OUTLINE} ${Math.min(9, Math.max(1, nDepth + 1))}`; break;
      case PresObjKind.Notes: sName = sPrefix + S.STR_LAYOUT_NOTES; break;
      default: sName = sPrefix + S.STR_LAYOUT_BACKGROUNDOBJECTS;
    }
    return this.mpPool.GetResolvedItems(this.mpPool.Find(sName, SfxStyleFamily.Page));
  }

  /** A field's text and type (DrawingML::GetFieldValue); on a master its placeholder's name, as the ODF export writes it. */
  private fieldOf(rPage: SdPage, pField: SvxFieldData): { sText: string; aField?: { sType: string; sId: string } } {
    const sType = GetFieldValue(pField);
    if (sType) return { sText: pField.eKind === 'page' && rPage.IsMasterPage() ? '<number>' : CalcFieldValue(this.mpDoc, pField, rPage), aField: { sType, sId: generateGUIDString() } };
    if (rPage.IsMasterPage()) {
      if (pField.eKind === 'datetime') return { sText: '<date/time>' };
      if (pField.eKind === 'footer' || pField.eKind === 'header') return { sText: `<${pField.eKind}>` };
    }
    return { sText: CalcFieldValue(this.mpDoc, pField, rPage) };
  }

  /**
   * The a:hlinkClick of a URL field (the end of DrawingML::WriteRunProperties): a slide of the
   * presentation, a jump in the slide show or an external address, related to the part written.
   */
  private HlinkClick(aURL: string | undefined): DrawingMLRunProps['aHlinkClick'] {
    const pFS = this.mpCurFS;
    if (!aURL || !pFS) return undefined;
    if (aURL.startsWith('#action?jump=')) return { sRelId: '', sAction: `ppaction://hlinkshowjump?jump=${aURL.slice('#action?jump='.length)}` };
    if (aURL.startsWith('#')) {
      const nSlide = this.SlideOfBookmark(aURL.slice(1));
      if (nSlide !== null) return { sRelId: pFS.addRelation(`${NS_REL}/slide`, `../slides/slide${nSlide + 1}.xml`), sAction: 'ppaction://hlinksldjump' };
    }
    return { sRelId: pFS.addRelation(`${NS_REL}/hyperlink`, aURL, true) };
  }

  /** PowerPointExport::GetRelationIdFromSlideName's slide: by its name, else "Slide n". */
  private SlideOfBookmark(sName: string): number | null {
    let sDecoded = sName;
    try { sDecoded = decodeURIComponent(sName); } catch { /* kept as it is */ }
    const nCount = this.mpDoc.GetSdPageCount(PageKind.Standard);
    for (let i = 0; i < nCount; i++) if (this.mpDoc.GetSdPage(i, PageKind.Standard)!.GetName() === sDecoded) return i;
    const m = /^(.+?) ?(\d+)$/.exec(sDecoded);
    if (!m || !['slide', 'page', S.STR_PAGE.toLowerCase()].includes(m[1]!.toLowerCase())) return null;
    const n = Number(m[2]) - 1;
    return n >= 0 && n < nCount ? n : null;
  }

  /** A text portion's character properties, over its paragraph's style's. */
  private runOf(st: Readonly<EditCharItems>, r: Readonly<EditCharItems>): DrawingMLRunProps {
    const get = <K extends keyof EditCharItems>(k: K): EditCharItems[K] => (r[k] !== undefined ? r[k] : st[k]);
    const aHlinkClick = this.HlinkClick(r.EE_FEATURE_URLFIELD);
    return {
      sFontName: get('EE_CHAR_FONTINFO'), nHeight: get('EE_CHAR_FONTHEIGHT'), bBold: get('EE_CHAR_WEIGHT'), bItalic: get('EE_CHAR_ITALIC'),
      eUnderline: get('EE_CHAR_UNDERLINE'), bStrikeout: get('EE_CHAR_STRIKEOUT'), sColor: get('EE_CHAR_COLOR'), sHighlight: get('EE_CHAR_BKGCOLOR'),
      nCharKerning: get('EE_CHAR_KERNING'), nCharEscapement: get('EE_CHAR_ESCAPEMENT'), nCharEscapementHeight: get('EE_CHAR_ESCAPEMENT_PROP'),
      eCaseMap: get('EE_CHAR_CASEMAP'), bContoured: get('EE_CHAR_OUTLINE'), ...(aHlinkClick ? { aHlinkClick } : {}),
    };
  }

  /** The paragraph items of DrawingMLParagraph, from the items as they apply and those the paragraph sets itself. */
  private paraItemsOf(it: EditParaItems, own: EditParaItems | undefined, sText: string) {
    const ls = it.EE_PARA_SBL;
    return {
      eAdjust: it.EE_PARA_JUST ?? SvxAdjust.Left,
      nParaLeftMargin: it.EE_PARA_LRSPACE_LEFT ?? 0, nParaRightMargin: it.EE_PARA_LRSPACE_RIGHT ?? 0, nParaFirstLineIndent: it.EE_PARA_LRSPACE_FIRST ?? 0,
      nParaTopMargin: it.EE_PARA_ULSPACE_UPPER ?? 0, nParaBottomMargin: it.EE_PARA_ULSPACE_LOWER ?? 0,
      ...(ls && (own?.EE_PARA_SBL || ls.rule !== 'proportional' || ls.value !== 100) ? { aLineSpacing: ls } : {}),
      ...(it.EE_PARA_TABS?.length ? { aTabStops: it.EE_PARA_TABS } : {}),
      ...(sText.includes('	') && this.mpDoc.GetDefaultTabulator() !== DEFAULT_TAB_SIZE ? { nParaDefaultTabSize: this.mpDoc.GetDefaultTabulator() } : {}),
      ...(own?.EE_PARA_LRSPACE_LEFT !== undefined || own?.EE_PARA_LRSPACE_FIRST !== undefined ? { bOwnMargin: true } : {}),
    };
  }

  /** The number format of a paragraph as DrawingML starts it: a number restarted before it at its level is its start. */
  private numberingOf(aParas: readonly OutlinerParagraph[], nPara: number, aRule: SvxNumRule | null | undefined): SvxNumberFormat | null {
    const p = aParas[nPara]!;
    const fmt = GetNumberFormat(p, () => aRule);
    if (!fmt || (IsItemize(fmt) && !fmt.cBullet)) return null;
    if (IsItemize(fmt)) return fmt;
    for (let i = nPara; i >= 0; i--) {
      const q = aParas[i]!;
      if (q.nDepth === -1 || q.nDepth > p.nDepth) continue;
      if (q.nDepth < p.nDepth) break;
      if (q.nNumberingStartValue !== undefined && q.nNumberingStartValue >= 0) return { ...fmt, nStart: (fmt.nStart ?? 1) + q.nNumberingStartValue - 1 };
    }
    return fmt;
  }

  /** A paragraph's properties: the presentation style of its level, with the object's own items. */
  private paragraphOf(rPage: SdPage, pObj: SdrObject | null, eKind: PresObjKind, p: OutlinerParagraph, aParas: readonly OutlinerParagraph[] = [p]): DrawingMLParagraph {
    const bOutline = eKind === PresObjKind.Outline;
    const nDepth = Math.min(8, Math.max(0, p.nDepth));
    // a first level paragraph without its bullet is outside the outline's list: it has no numbering level
    const nLevel = p.nDepth >= 0 && !(p.bBulletState === false && p.nDepth <= 0) ? nDepth : -1;
    const st = this.styleItems(rPage, eKind, nDepth);
    const own = pObj?.GetMergedItemSet() ?? {};
    const aRule = own.EE_PARA_NUMBULLET ?? this.styleItems(rPage, eKind, 0).EE_PARA_NUMBULLET ?? (bOutline ? null : SdStyleSheetPool.GetStandardNumRule());
    const aNumbering = this.numberingOf(aParas, Math.max(0, aParas.indexOf(p)), aRule);
    const aStyle: EditCharItems = own.EE_CHAR_FONTHEIGHT !== undefined ? { ...st, EE_CHAR_FONTHEIGHT: own.EE_CHAR_FONTHEIGHT } : st;
    // the text portions with their character attributes over the style's (the edit engine's portions)
    const aPortions = p.maCharAttribs?.length ? TextPortions(p).map(([s, e, r]) => ({ sText: p.aText.slice(s, e), ...(r.EE_FEATURE_FIELD ? this.fieldOf(rPage, r.EE_FEATURE_FIELD) : {}), aRun: this.runOf(aStyle, r) })) : undefined;
    const items: Record<string, unknown> = {};
    for (const k of EDIT_PARA_ITEMS) items[k] = p.maParaAttribs?.[k] ?? own[k] ?? st[k];
    return {
      aText: p.aText, nLevel, bNumberingIsNumber: p.nDepth >= 0 && p.bBulletState !== false, aNumbering, ...(aPortions ? { aPortions } : {}),
      ...this.paraItemsOf(items as EditParaItems, p.maParaAttribs, p.aText), aRun: this.runOf(aStyle, {}),
      // outside the list it does not have its level's indent, which the master's list style gives
      ...(bOutline && nLevel === -1 ? { bOwnMargin: true } : {}),
    };
  }

  /** The text body's properties of a presentation object. */
  private textBodyOf(rPage: SdPage, pObj: SdrObject, eKind: PresObjKind): DrawingMLTextBody {
    const st = this.styleItems(rPage, eKind, 0);
    const own = pObj.GetMergedItemSet();
    return {
      eVertAdjust: own.SDRATTR_TEXT_VERTADJUST ?? st.SDRATTR_TEXT_VERTADJUST ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP,
      bAutoFit: !!(own.SDRATTR_TEXT_FITTOSIZE_AUTOFIT ?? st.SDRATTR_TEXT_FITTOSIZE_AUTOFIT),
      bAutoGrowHeight: (own.SDRATTR_TEXT_AUTOGROWHEIGHT ?? st.SDRATTR_TEXT_AUTOGROWHEIGHT) !== false,
      bRequireInset: true,
      aInsets: SDR_TEXT_DIST_ITEMS.map((k) => own[k] ?? st[k] ?? 0) as unknown as TextInsets,
    };
  }

  // --- shapes ---

  /** WriteShapeTransformation with the object's rotation. */
  private WriteTransformation(pObj: SdrObject): string {
    const n = pObj.GetRotateAngle();
    return WriteShapeTransformation(pObj.GetLogicRect()).replace('<a:xfrm>', n ? `<a:xfrm rot="${Math.round(n * 60000)}">` : '<a:xfrm>');
  }
  private WritePlaceholderAttr(pObj: SdrObject, st: SdStyleItems): string {
    const r = pObj.GetMergedItemSet().XATTR_RECT ?? st.XATTR_RECT, a = pObj.GetLogicRect();
    return r && HasShapeAttr(r) ? WriteRectAttr(r, a.GetWidth(), a.GetHeight(), (g) => this.mpCurFS!.addRelation(`${NS_REL}/image`, `../${this.MediaOf(g.maData, EXT_BY_MIME[g.maMimeType] ?? 'png')}`)) : '<a:noFill/><a:ln w="0"><a:noFill/></a:ln>';
  }
  /** The part a picture is written to (once for equal data). */
  private MediaOf(aData: Uint8Array, aExt: string): string {
    let r = this.maMedia.get(aData);
    if (!r) { r = { sPath: `media/image${this.maMedia.size + 1}.${aExt}`, aExt }; this.maMedia.set(aData, r); }
    return r.sPath;
  }

  /**
   * PowerPointShapeExport::WritePlaceholderShape: a placeholder (p:sp with p:ph), its position,
   * the fill, line and shadow it or its style has, and its text (on a master, the styles as its list style).
   */
  private WritePlaceholderShape(rPage: SdPage, pObj: SdrObject, ePlaceholder: PlaceholderType, mePageType: PageType): string {
    const eKind = rPage.GetPresObjKind(pObj);
    // non visual shape properties
    const aPlaceholderID = `PlaceHolder ${this.mnShapeIdMax++}`;
    let s = `<p:sp><p:nvSpPr><p:cNvPr id="${this.mnShapeIdMax}" name="${aPlaceholderID}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>`;
    const bUsePlaceholderIndex = ePlaceholder === PlaceholderType.Footer || ePlaceholder === PlaceholderType.DateAndTime || ePlaceholder === PlaceholderType.SlideNumber;
    const pType = getPlaceholderTypeName(ePlaceholder);
    if (bUsePlaceholderIndex) s += `<p:ph type="${pType}" idx="${this.CreateNewPlaceholderIndex(pObj)}"/>`;
    else if ((mePageType === PageType.LAYOUT || mePageType === PageType.NORMAL) && ePlaceholder === PlaceholderType.Outliner) s += '<p:ph/>';
    else s += `<p:ph type="${pType}"/>`;
    s += '</p:nvPr></p:nvSpPr>';

    // visual shape properties
    s += `<p:spPr>${this.WriteTransformation(pObj)}${WritePresetShape('rect')}${this.WritePlaceholderAttr(pObj, this.styleItems(rPage, eKind, 0))}</p:spPr>`;

    // the slide image has no text
    if (ePlaceholder === PlaceholderType.SlideImage) return `${s}</p:sp>`;

    const bWritePropertiesAsLstStyles = mePageType === PageType.MASTER
      && (ePlaceholder === PlaceholderType.Title || ePlaceholder === PlaceholderType.Subtitle || ePlaceholder === PlaceholderType.Outliner)
      // (a layout's subtitle keeps its style, which no master placeholder has: upstream loses it)
      || (mePageType === PageType.LAYOUT && ePlaceholder === PlaceholderType.Subtitle);
    const bLstStyle = bUsePlaceholderIndex || bWritePropertiesAsLstStyles;
    const opo = pObj.GetOutlinerParaObject();
    // an empty presentation object's text is its prompt, which is not the object's text
    const aParas: readonly OutlinerParagraph[] = pObj.IsEmptyPresObj() && mePageType !== PageType.MASTER ? [{ aText: '', nDepth: eKind === PresObjKind.Outline ? 0 : -1 }] : opo?.GetParagraphs() ?? [{ aText: '', nDepth: -1 }];
    const aLevels = !bLstStyle ? [] : eKind === PresObjKind.Outline
      ? Array.from({ length: 9 }, (_, i) => this.paragraphOf(rPage, pObj, eKind, { aText: 'x', nDepth: i }))
      : [this.paragraphOf(rPage, pObj, eKind, { aText: 'x', nDepth: -1 })];
    const aParagraphs = aParas.map((p) => this.paragraphOf(rPage, pObj, eKind, p, aParas));
    s += WriteText(this.textBodyOf(rPage, pObj, eKind), aParagraphs, 'p', aLevels);
    return `${s}</p:sp>`;
  }

  /**
   * PowerPointShapeExport::WritePlaceholderReferenceShape: a layout's or slide's footer, slide
   * number or date placeholder referring to the master's by its index.
   */
  private WritePlaceholderReferenceShape(ePlaceholder: PlaceholderType, nReferencedPlaceholderIdx: number, pSlide?: SdPage): string {
    const aPlaceholderID = `PlaceHolder ${this.mnShapeIdMax++}`;
    let s = `<p:sp><p:nvSpPr><p:cNvPr id="${this.mnShapeIdMax}" name="${aPlaceholderID}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>`
      + `<p:ph type="${getPlaceholderTypeName(ePlaceholder)}" idx="${nReferencedPlaceholderIdx}"/></p:nvPr></p:nvSpPr><p:spPr/>`;
    // WritePlaceholderReferenceTextBody
    s += '<p:txBody><a:bodyPr/><a:p>';
    const r = pSlide?.getHeaderFooterSettings();
    switch (ePlaceholder) {
      case PlaceholderType.Footer: s += `<a:r><a:t>${escapeXml(r ? r.maFooterText : 'Footer')}</a:t></a:r>`; break;
      case PlaceholderType.SlideNumber: s += `<a:fld id="${generateGUIDString()}" type="slidenum"><a:t>${pSlide ? CalcFieldValue(this.mpDoc, { eKind: 'page' }, pSlide) : '&lt;#&gt;'}</a:t></a:fld>`; break;
      case PlaceholderType.DateAndTime: {
        if (r?.mbDateTimeIsFixed) { s += `<a:r><a:rPr lang="en-US"/><a:t>${escapeXml(r.maDateTimeText)}</a:t></a:r>`; break; }
        let aDateTimeType = r ? GetDatetimeTypeFromDateTime(r.meDateFormat, r.meTimeFormat) : 'datetime1';
        if (aDateTimeType === 'datetime') aDateTimeType = 'datetime1';
        const aDateTimeText = r ? SvxDateTimeField_GetFormatted(ToFieldTime(new Date()), r.meDateFormat, r.meTimeFormat, this.mpDoc.maFieldInfo.eLanguage) : 'Date';
        s += `<a:fld id="${generateGUIDString()}" type="${aDateTimeType}"><a:rPr lang="en-US"/><a:t>${escapeXml(aDateTimeText)}</a:t></a:fld>`;
        break;
      }
      default: break;
    }
    return `${s}</a:p></p:txBody></p:sp>`;
  }

  /** WritePlaceholderReferenceShapes: the master's footer, slide number and date, on a slide those it shows. */
  private WritePlaceholderReferenceShapes(pMaster: SdPage, pSlide?: SdPage): string {
    let s = '';
    const r = pSlide?.getHeaderFooterSettings();
    for (const [eKind, ePlaceholder] of [[PresObjKind.Footer, PlaceholderType.Footer], [PresObjKind.SlideNumber, PlaceholderType.SlideNumber], [PresObjKind.DateTime, PlaceholderType.DateAndTime]] as const) {
      if (r && !(eKind === PresObjKind.Footer ? r.mbFooterVisible && r.maFooterText : eKind === PresObjKind.SlideNumber ? r.mbSlideNumberVisible : r.mbDateTimeVisible && (!r.mbDateTimeIsFixed || r.maDateTimeText))) continue;
      const pObj = pMaster.GetPresObj(eKind);
      const nIdx = pObj ? this.maPlaceholderShapeToIndexMap.get(pObj) : undefined;
      if (nIdx !== undefined) s += this.WritePlaceholderReferenceShape(ePlaceholder, nIdx, pSlide);
    }
    return s;
  }

  /** ShapeExport::WriteShape for a drawing object of a slide or master, its pictures related to the slide's part. */
  private WriteDrawingObject(rPage: SdPage, pObj: SdrObject): string {
    const pFS = this.mpCurFS;
    if (!pFS) return '';
    if (pObj.IsGroupObject()) return this.WriteGroupShape(rPage, pObj);
    const nId = ++this.mnShapeIdMax;
    if (pObj.mpChart) return this.WriteChartObj(rPage, pFS, pObj, nId);
    if (pObj instanceof SdrTableObj) return WriteTableShape('p', pObj, nId, nId - 1, (pCell) => this.WriteCellText(rPage, pCell), rPage.GetPresObjKind(pObj) === PresObjKind.Table ? '<p:ph type="tbl"/>' : '');
    const sV = pObj.GetMergedItemSet().SDRATTR_TEXT_VERTADJUST;
    // the shape's text anchor is its items' (as the ODF filter writes it)
    let pOut = pObj;
    if (pObj.mpShape && sV !== undefined) {
      pOut = pObj.CloneSdrObject();
      pOut.mpShape = { ...pObj.mpShape, m_eTextVertAdjust: sV === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? 'center' : sV === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? 'bottom' : 'top' };
    }
    return WriteDrawingShape(this.shapeExportContext(rPage, pFS), pOut, nId, nId - 1);
  }

  /** ShapeExport::WriteOLE2Shape and ChartExport::WriteChartObj: the graphic frame of a chart, its part with the data as literals. */
  private WriteChartObj(rPage: SdPage, pFS: Fragment, pObj: SdrObject, nId: number): string {
    const nChart = ++this.mnChartIdMax;
    this.openFragment(`ppt/charts/chart${nChart}.xml`, CHART_CONTENT_TYPE).data = ExportChartSpace(pObj.mpChart!, () => null);
    const sRelId = pFS.addRelation(`${NS_REL}/chart`, `../charts/chart${nChart}.xml`);
    const r = pObj.GetLogicRect(), emu = (n: number) => Math.round(n * 360);
    const NS_CHART = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
    return `<p:graphicFrame><p:nvGraphicFramePr>${WriteNonVisualDrawingProperties('p', pObj, nId, `Object ${nId - 1}`)}<p:cNvGraphicFramePr/>${rPage.GetPresObjKind(pObj) === PresObjKind.Chart ? '<p:nvPr><p:ph type="chart"/></p:nvPr>' : '<p:nvPr/>'}</p:nvGraphicFramePr>`
      + `<p:xfrm><a:off x="${emu(r.Left())}" y="${emu(r.Top())}"/><a:ext cx="${emu(r.GetWidth())}" cy="${emu(r.GetHeight())}"/></p:xfrm>`
      + `<a:graphic><a:graphicData uri="${NS_CHART}"><c:chart xmlns:c="${NS_CHART}" r:id="${sRelId}"/></a:graphicData></a:graphic></p:graphicFrame>`;
  }

  /** ShapeExport::WriteGroupShape: a group's objects, in the page's coordinates (chOff and chExt are off and ext). */
  private WriteGroupShape(rPage: SdPage, pObj: SdrObject): string {
    const sObjects = [...pObj.GetSubList()!].map((o) => this.WriteDrawingObject(rPage, o)).join('');
    if (!sObjects) return '';
    const nId = ++this.mnShapeIdMax;
    const r = pObj.GetSnapRect(), emu = (n: number) => Math.round(n * 360);
    const x = `x="${emu(r.Left())}" y="${emu(r.Top())}"/>`, c = `cx="${emu(r.GetWidth())}" cy="${emu(r.GetHeight())}"/>`;
    return `<p:grpSp><p:nvGrpSpPr>${WriteNonVisualDrawingProperties('p', pObj, nId, `Group ${nId - 1}`)}<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>`
      + `<p:grpSpPr><a:xfrm><a:off ${x}<a:ext ${c}<a:chOff ${x}<a:chExt ${c}</a:xfrm></p:grpSpPr>${sObjects}</p:grpSp>`;
  }

  /** WriteTextBox for a table's cell: its paragraphs, with the character items of the cell (its design's, too). */
  private WriteCellText(rPage: SdPage, pCell: Cell): string {
    const aSet = pCell.GetItemSet() as Readonly<Record<string, unknown>>, sFill = pCell.GetItemSet().XATTR_FILLCOLOR;
    // (an automatic colour is written as what it shows on the cell's fill)
    const f = sFill ? [1, 3, 5].map((i) => parseInt(sFill.slice(i, i + 2), 16)) : null;
    const sAuto = f && (f[0]! * 77 + f[1]! * 151 + f[2]! * 28) >> 8 <= 62 ? '#ffffff' : '#000000';
    const aBase = Object.fromEntries(EDIT_CHAR_ITEMS.filter((k) => aSet[k] !== undefined).map((k) => [k, aSet[k]])) as EditCharItems;
    aBase.EE_CHAR_FONTHEIGHT ??= 635;
    aBase.EE_CHAR_WEIGHT ??= false;
    aBase.EE_CHAR_ITALIC ??= false;
    aBase.EE_CHAR_COLOR ??= sAuto;
    return this.WriteParagraphs(rPage, pCell.GetOutlinerParaObject()?.GetParagraphs() ?? [{ aText: '', nDepth: -1 }], { EE_PARA_JUST: SvxAdjust.Left, ...pCell.GetMergedItemSet() }, aBase);
  }

  /** The paragraphs of a shape's or cell's text with the attributes of their own, over the object's items. */
  private WriteParagraphs(rPage: SdPage, aParas: readonly OutlinerParagraph[], own: EditParaItems, aBase: Readonly<EditCharItems> = {}): string {
    return aParas.map((p, i) => {
      const items: Record<string, unknown> = {};
      for (const k of EDIT_PARA_ITEMS) items[k] = p.maParaAttribs?.[k] ?? own[k];
      const bNumber = p.nDepth >= 0 && p.bBulletState !== false;
      return WriteParagraph({
        aText: p.aText, nLevel: p.nDepth, bNumberingIsNumber: bNumber,
        aNumbering: bNumber ? this.numberingOf(aParas, i, own.EE_PARA_NUMBULLET ?? SdStyleSheetPool.GetStandardNumRule()) : null,
        ...this.paraItemsOf(items as EditParaItems, p.maParaAttribs, p.aText), bOwnAdjust: items.EE_PARA_JUST !== undefined,
        aPortions: TextPortions(p).map(([s, e, r]) => ({ sText: p.aText.slice(s, e), ...(r.EE_FEATURE_FIELD ? this.fieldOf(rPage, r.EE_FEATURE_FIELD) : {}), aRun: this.runOf(aBase, r) })), aRun: this.runOf(aBase, {}),
      }, false, true);
    }).join('');
  }

  /** The context of the shapes of a page: their pictures and their text. */
  private shapeExportContext(rPage: SdPage, pFS: Fragment): ShapeExportContext {
    const aStandard = this.mpPool.GetResolvedItems(this.mpPool.Find(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Para));
    return {
      ns: 'p',
      bUprightFill: true,
      insets: (o) => SDR_TEXT_DIST_ITEMS.map((k) => o.GetMergedItemSet()[k] ?? aStandard[k] ?? 0) as unknown as TextInsets,
      media: (m: ShapeExportMedia) => {
        let r = this.maMedia.get(m.aData);
        if (!r) { r = { sPath: `media/image${this.maMedia.size + 1}.${m.aExt}`, aExt: m.aExt }; this.maMedia.set(m.aData, r); }
        return pFS.addRelation(`${NS_REL}/image`, `../${r.sPath}`);
      },
      // the attributes the text has of its own; its style's are what the reader takes for a shape
      text: (o) => this.WriteParagraphs(rPage, o.GetOutlinerParaObject()?.GetParagraphs() ?? [], o.GetMergedItemSet()),
    };
  }

  /**
   * ImplWriteBackground: a page's fill as p:bg/p:bgPr (DrawingML::WriteFill); nothing for none (or
   * a bitmap without a graphic).
   */
  private ImplWriteBackground(pFS: Fragment, f: Readonly<SdrPageFillItems>): string {
    let sFill = '';
    switch (f.XATTR_FILLSTYLE) {
      case FillStyle.SOLID: sFill = `<a:solidFill><a:srgbClr val="${(f.XATTR_FILLCOLOR ?? '#729fcf').replace('#', '').toUpperCase()}"/></a:solidFill>`; break;
      case FillStyle.GRADIENT: if (f.XATTR_FILLGRADIENT) sFill = ExportGradFill(f.XATTR_FILLGRADIENT); break;
      case FillStyle.BITMAP: {
        const g = f.XATTR_FILLBITMAP;
        if (!g) break;
        let r = this.maMedia.get(g.maData);
        if (!r) { const aExt = EXT_BY_MIME[g.maMimeType] ?? 'png'; r = { sPath: `media/image${this.maMedia.size + 1}.${aExt}`, aExt }; this.maMedia.set(g.maData, r); }
        const sRelId = pFS.addRelation(`${NS_REL}/image`, `../${r.sPath}`);
        const bTile = !!f.XATTR_FILLBMP_TILE && !f.XATTR_FILLBMP_STRETCH;
        sFill = `<a:blipFill rotWithShape="0"><a:blip r:embed="${sRelId}"/><a:srcRect/>${bTile ? '<a:tile tx="0" ty="0" sx="100000" sy="100000" flip="none" algn="tl"/>' : '<a:stretch><a:fillRect/></a:stretch>'}</a:blipFill>`;
        break;
      }
    }
    return sFill ? `<p:bg><p:bgPr>${sFill}<a:effectLst/></p:bgPr></p:bg>` : '';
  }

  /** PowerPointShapeExport::WriteTextShape for the presentation objects of a page, WriteShape for its drawing objects. */
  private WriteShape(rPage: SdPage, pObj: SdrObject, mePageType: PageType): string {
    const eKind = rPage.GetPresObjKind(pObj);
    const ePlaceholder = placeholderOf(eKind);
    // the presentation objects without text: an empty one stays a placeholder
    const sEmpty = pObj.IsEmptyPresObj() && mePageType === PageType.NORMAL ? { [PresObjKind.Graphic]: 'pic', [PresObjKind.Chart]: 'chart', [PresObjKind.Table]: 'tbl' }[eKind as number] : undefined;
    if (sEmpty) return `<p:sp><p:nvSpPr><p:cNvPr id="${++this.mnShapeIdMax}" name="PlaceHolder ${this.mnShapeIdMax - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${sEmpty}"/></p:nvPr></p:nvSpPr><p:spPr>${WriteShapeTransformation(pObj.GetLogicRect())}</p:spPr></p:sp>`;
    if (ePlaceholder === PlaceholderType.None) return !pObj.IsEmptyPresObj() && (mePageType === PageType.NORMAL || mePageType === PageType.MASTER || mePageType === PageType.NOTICE) ? this.WriteDrawingObject(rPage, pObj) : '';
    // MSO does not like subtitles on master slides
    if (ePlaceholder === PlaceholderType.Subtitle && mePageType === PageType.MASTER) return '';
    // the notes page's slide image (WritePageShape)
    if (ePlaceholder === PlaceholderType.SlideImage && mePageType !== PageType.NOTICE && mePageType !== PageType.MASTER) return '';
    // a slide's footer, date and slide number belong to its master
    if (mePageType === PageType.NORMAL && (ePlaceholder === PlaceholderType.Footer || ePlaceholder === PlaceholderType.DateAndTime || ePlaceholder === PlaceholderType.SlideNumber || ePlaceholder === PlaceholderType.Header)) return '';
    return this.WritePlaceholderShape(rPage, pObj, ePlaceholder, mePageType);
  }

  /** WriteShapeTree: the main group and the page's shapes (and a layout's references to the master's). */
  private WriteShapeTree(rPage: SdPage, ePageType: PageType, pMaster?: SdPage): string {
    // MS Office complains if a shape ID is duplicated, and MAIN_GROUP specified p:cNvPr id="1"
    this.mnShapeIdMax = 1;
    this.maShapeIds.clear();
    let s = `<p:spTree>${MAIN_GROUP}`;
    for (const pObj of rPage) {
      const x = this.WriteShape(rPage, pObj, ePageType);
      // the id the shape was written with (the animations' targets)
      if (x) this.maShapeIds.set(pObj, this.mnShapeIdMax);
      s += x;
    }
    if (ePageType === PageType.LAYOUT && pMaster) s += this.WritePlaceholderReferenceShapes(pMaster);
    if (ePageType === PageType.NORMAL) s += this.WritePlaceholderReferenceShapes(rPage.TRG_GetMasterPage(), rPage);
    return `${s}</p:spTree>`;
  }

  /** ContainsOtherShapeThanPlaceholders, for a notes page: whether its notes have text. */
  private ContainsOtherShapeThanPlaceholders(rPage: SdPage): boolean {
    for (const pObj of rPage) {
      const eKind = rPage.GetPresObjKind(pObj);
      if (eKind === PresObjKind.Page) continue;
      if (eKind === PresObjKind.Notes) { if (!pObj.IsEmptyPresObj() && pObj.HasText()) return true; continue; }
      if (eKind === PresObjKind.NONE) return true;
    }
    return false;
  }

  // --- the parts ---

  /** ImplWritePPTXLayout: a layout from a slide made with the AutoLayout, not added to the document. */
  private ImplWritePPTXLayout(eLayout: AutoLayout, pMaster: SdPage, nMasterNum: number, sSlideName: string): number {
    const nFileId = this.mLayoutInfo.get(`${nMasterNum}/${eLayout}`);
    if (nFileId) return nFileId;
    const xSlide = this.mpDoc.AllocSdPage(false);
    xSlide.SetSize(pMaster.GetSize());
    xSlide.SetBorder(pMaster.GetLeftBorder(), pMaster.GetUpperBorder(), pMaster.GetRightBorder(), pMaster.GetLowerBorder());
    xSlide.TRG_SetMasterPage(pMaster);
    xSlide.SetLayoutName(pMaster.GetLayoutName());
    xSlide.SetAutoLayout(eLayout, true);
    // a master with a placeholder of its own for each of the layout's (one made of a PowerPoint
    // layout: two outlines, a subtitle) has them where they belong
    for (const eKind of [PresObjKind.Title, PresObjKind.Text, PresObjKind.Outline]) {
      const count = (p: SdPage): number => p.GetPresentationShapeList().filter((o) => p.GetPresObjKind(o) === eKind).length;
      const n = count(xSlide);
      if (n && count(pMaster) >= n) for (let i = 1; i <= n; i++) xSlide.GetPresObj(eKind, i)!.SetLogicRect(pMaster.GetPresObj(eKind, i)!.GetLogicRect());
    }

    const nId = this.mnLayoutFileIdMax++;
    const pFS = this.openFragment(`ppt/slideLayouts/slideLayout${nId}.xml`, `${CT}slideLayout+xml`);
    // add implicit relation of slide layout to slide master
    pFS.addRelation(`${NS_REL}/slideMaster`, `../slideMasters/slideMaster${nMasterNum + 1}.xml`);
    const info = aLayoutInfo[eLayout] ?? aLayoutInfo[AutoLayout.AUTOLAYOUT_NONE]!;
    pFS.data = `${HEAD}<p:sldLayout ${presentationNamespaces} type="${info.sType}" preserve="1"><p:cSld name="${escapeXml(sSlideName || info.sName)}">`
      + `${this.WriteShapeTree(xSlide, PageType.LAYOUT, pMaster)}</p:cSld></p:sldLayout>`;
    this.mLayoutInfo.set(`${nMasterNum}/${eLayout}`, nId);
    return nId;
  }

  /** ImplWriteSlideMaster: the master, its theme, its layouts (those the slides use). */
  private ImplWriteSlideMaster(pPresentation: Fragment, pMaster: SdPage, nPageNum: number): string {
    const sRelId = pPresentation.addRelation(`${NS_REL}/slideMaster`, `slideMasters/slideMaster${nPageNum + 1}.xml`);
    const sMasterId = `<p:sldMasterId id="${this.GetNewSlideMasterId()}" r:id="${sRelId}"/>`;

    const pFS = this.openFragment(`ppt/slideMasters/slideMaster${nPageNum + 1}.xml`, `${CT}slideMaster+xml`);
    // write theme per master
    this.WriteTheme(nPageNum + 1, this.themeOf(pMaster));
    // add implicit relation to the presentation theme
    pFS.addRelation(`${NS_REL}/theme`, `../theme/theme${nPageNum + 1}.xml`);
    this.mpCurFS = pFS;

    const sBg = pMaster.getSdrPageProperties().HasFill() ? this.ImplWriteBackground(pFS, pMaster.getSdrPageProperties().GetItemSet()) : '';
    let s = `${HEAD}<p:sldMaster ${presentationNamespaces}><p:cSld>${sBg}${this.WriteShapeTree(pMaster, PageType.MASTER)}</p:cSld>`;
    // default clrMap to export ".odp" files to ".pptx"
    s += '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

    // use master's id type as they have same range, mso does that as well
    s += '<p:sldLayoutIdLst>';
    // getLayoutsUsedForMaster: the AutoLayouts of the slides, in their order
    const aLayouts: AutoLayout[] = [];
    for (let i = 0; i < this.mpDoc.GetSdPageCount(PageKind.Standard); i++) {
      const pSlide = this.mpDoc.GetSdPage(i, PageKind.Standard)!;
      const e = pSlide.GetAutoLayout();
      if (pSlide.TRG_GetMasterPage() === pMaster && !aLayouts.includes(e)) aLayouts.push(e);
    }
    // a master no slide uses needs a layout too (upstream's SlideLayout): that of its placeholders
    if (!aLayouts.length) aLayouts.push(!pMaster.GetPresObj(PresObjKind.Title) ? AutoLayout.AUTOLAYOUT_NONE : pMaster.GetPresObj(PresObjKind.Outline, 2) ? AutoLayout.AUTOLAYOUT_TITLE_2CONTENT : pMaster.GetPresObj(PresObjKind.Outline) ? AutoLayout.AUTOLAYOUT_TITLE_CONTENT : pMaster.GetPresObj(PresObjKind.Text) ? AutoLayout.AUTOLAYOUT_TITLE : AutoLayout.AUTOLAYOUT_TITLE_ONLY);
    const aSlideName = pMaster.GetName();
    for (const nLayout of aLayouts) {
      const nFileId = this.ImplWritePPTXLayout(nLayout, pMaster, nPageNum, aSlideName);
      // AddLayoutIdAndRelation
      const sLayoutRel = pFS.addRelation(`${NS_REL}/slideLayout`, `../slideLayouts/slideLayout${nFileId}.xml`);
      s += `<p:sldLayoutId id="${this.GetNewSlideMasterId()}" r:id="${sLayoutRel}"/>`;
    }
    s += '</p:sldLayoutIdLst></p:sldMaster>';
    pFS.data = s;
    return sMasterId;
  }

  /** The master's theme: its colours (LibreOffice's when it has none), the title's font as the major, the outline's as the minor. */
  private themeOf(pMaster: SdPage) {
    const pTheme = pMaster.getSdrPageProperties().getTheme(), pColorSet = pTheme?.getColorSet();
    return {
      aName: pTheme?.GetName() || 'Office', aColorSetName: pColorSet?.getName() || 'LibreOffice',
      aColors: pColorSet ? LIBREOFFICE_COLOR_SET.map((_, n) => pColorSet.getColor(convertToThemeColorType(n))) : LIBREOFFICE_COLOR_SET,
      aMajorLatin: this.styleItems(pMaster, PresObjKind.Title, 0).EE_CHAR_FONTINFO ?? '',
      aMinorLatin: this.styleItems(pMaster, PresObjKind.Outline, 0).EE_CHAR_FONTINFO ?? '',
    };
  }

  /** WriteTheme */
  private WriteTheme(nThemeNum: number, rTheme: ReturnType<PowerPointExport['themeOf']>): void {
    this.openFragment(`ppt/theme/theme${nThemeNum}.xml`, THEME_CONTENT_TYPE).data = ThemeExport_write(rTheme);
  }

  /** WriteNotesMaster */
  private WriteNotesMaster(pPresentation: Fragment): string {
    const sRelId = pPresentation.addRelation(`${NS_REL}/notesMaster`, 'notesMasters/notesMaster1.xml');
    const pFS = this.openFragment('ppt/notesMasters/notesMaster1.xml', `${CT}notesMaster+xml`);
    // For now just use the default theme
    const nThemeNum = this.mpDoc.GetMasterSdPageCount(PageKind.Standard) + 1;
    this.WriteTheme(nThemeNum, { ...this.themeOf(this.mpDoc.GetMasterSdPage(0, PageKind.Standard)!), aName: 'Office Theme' });
    pFS.addRelation(`${NS_REL}/theme`, `../theme/theme${nThemeNum}.xml`);
    this.mpCurFS = pFS;
    const pNotesMaster = this.mpDoc.GetMasterSdPage(0, PageKind.Notes);
    pFS.data = `${HEAD}<p:notesMaster ${presentationNamespaces}><p:cSld>${pNotesMaster ? this.WriteShapeTree(pNotesMaster, PageType.NOTICE) : `<p:spTree>${MAIN_GROUP}</p:spTree>`}</p:cSld>`
      // color map - now it uses colors from hardcoded theme, once we eventually generate theme, this might need update
      + '<p:clrMap bg1="lt1" bg2="lt2" tx1="dk1" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>';
    return `<p:notesMasterIdLst><p:notesMasterId r:id="${sRelId}"/></p:notesMasterIdLst>`;
  }

  private masters(): SdPage[] { return Array.from({ length: this.mpDoc.GetMasterSdPageCount(PageKind.Standard) }, (_, i) => this.mpDoc.GetMasterSdPage(i, PageKind.Standard)!); }

  /** PowerPointExport::WriteCustomSlideShow; rRelIds: the slides' relations. */
  private WriteCustomSlideShow(rRelIds: readonly string[]): string {
    const aShows = this.mpDoc.GetCustomShowList();
    if (!aShows.length) return '';
    return `<p:custShowLst>${aShows.map((p, n) => `<p:custShow name="${escapeXml(p.GetName())}" id="${n}"><p:sldLst>${
      p.PagesVector(this.mpDoc).map((x) => `<p:sld r:id="${rRelIds[Math.trunc((x.GetPageNum() - 1) / 2)]!}"/>`).join('')}</p:sldLst></p:custShow>`).join('')}</p:custShowLst>`;
  }

  /** PowerPointExport::WritePresentationProps's show properties. */
  private WriteShowPr(nSlides: number): string {
    const r = this.mpDoc.getPresentationSettings();
    let sRange = '';
    if (r.mbCustomShow && this.mpDoc.GetCurCustomShow()) sRange = `<p:custShow id="${this.mpDoc.GetCurCustomShowPos()}"/>`;
    else if (!r.mbAll && r.maPresPage) {
      let nStartSlide = 1;
      for (let i = 0; i < nSlides; i++) if (this.mpDoc.GetSdPage(i, PageKind.Standard)!.GetName() === r.maPresPage) { nStartSlide = i + 1; break; }
      sRange = `<p:sldRg st="${nStartSlide}" end="${nSlides}"/>`;
    }
    const sAttr = `${r.mbEndless ? ' loop="1"' : ''}${r.mbManual ? ' useTimings="0"' : ''} showNarration="1"`;
    return sRange ? `<p:showPr${sAttr}>${sRange}</p:showPr>` : `<p:showPr${sAttr}/>`;
  }

  /** ImplWriteSlide: a slide, its shapes and its layout. */
  private ImplWriteSlide(pPresentation: Fragment, nPageNum: number): { sldId: string; pFS: Fragment } {
    const pPage = this.mpDoc.GetSdPage(nPageNum, PageKind.Standard)!;
    // add explicit relation of presentation to this slide
    const sRelId = pPresentation.addRelation(`${NS_REL}/slide`, `slides/slide${nPageNum + 1}.xml`);
    const sldId = `<p:sldId id="${this.GetNewSlideId()}" r:id="${sRelId}"/>`;
    const pFS = this.openFragment(`ppt/slides/slide${nPageNum + 1}.xml`, `${CT}slide+xml`);
    const pShow = (pPage.IsExcluded() ? ' show="0"' : '') + (pPage.IsMasterObjectsVisible() ? '' : ' showMasterSp="0"');
    this.mpCurFS = pFS;
    const sShapes = this.WriteShapeTree(pPage, PageType.NORMAL);
    // the slide's custom animation (PPTXAnimationExport)
    const sTiming = pPage.hasAnimationNode() ? new PPTXAnimationExport((o) => this.maShapeIds.get(o)).WriteAnimations(pPage.getAnimationNode()) : '';
    // the slide's own background (one the master's shows through is the master's)
    const sBg = pPage.getSdrPageProperties().HasFill() ? this.ImplWriteBackground(pFS, pPage.getSdrPageProperties().GetItemSet()) : '';
    pFS.data = `${HEAD}<p:sld ${presentationNamespaces}${pShow}><p:cSld>${sBg}${sShapes}</p:cSld>${WriteTransition(pPage)}${sTiming}</p:sld>`;
    // add implicit relation to slide layout
    const aMasters = this.masters();
    pFS.addRelation(`${NS_REL}/slideLayout`, `../slideLayouts/slideLayout${this.mLayoutInfo.get(`${aMasters.indexOf(pPage.TRG_GetMasterPage())}/${pPage.GetAutoLayout()}`) ?? 1}.xml`);
    return { sldId, pFS };
  }

  /** ImplWriteNotes: a slide's notes, when they have text or drawing objects. */
  private ImplWriteNotes(nPageNum: number, pSlideFS: Fragment): void {
    const pNotes = this.mpDoc.GetSdPage(nPageNum, PageKind.Notes);
    if (!this.mbCreateNotes || !pNotes || !this.ContainsOtherShapeThanPlaceholders(pNotes)) return;
    const pFS = this.openFragment(`ppt/notesSlides/notesSlide${nPageNum + 1}.xml`, `${CT}notesSlide+xml`);
    this.mpCurFS = pFS;
    pFS.data = `${HEAD}<p:notes ${presentationNamespaces}><p:cSld>${this.WriteShapeTree(pNotes, PageType.NOTICE)}</p:cSld></p:notes>`;
    // add implicit relation to slide
    pFS.addRelation(`${NS_REL}/slide`, `../slides/slide${nPageNum + 1}.xml`);
    // add slide implicit relation to notes
    pSlideFS.addRelation(`${NS_REL}/notesSlide`, `../notesSlides/notesSlide${nPageNum + 1}.xml`);
    // add implicit relation to notes master
    pFS.addRelation(`${NS_REL}/notesMaster`, '../notesMasters/notesMaster1.xml');
  }

  /** exportDocument: the package's parts. */
  async exportDocument(): Promise<Uint8Array> {
    const nPages = this.mpDoc.GetSdPageCount(PageKind.Standard);
    const pMaster = this.mpDoc.GetMasterSdPage(0, PageKind.Standard)!;
    const pRootRels: { id: string; type: string; target: string }[] = [];
    const overrides: [string, string][] = [];
    const enc = new TextEncoder();
    const files: ZipEntry[] = [];

    // writeDocumentProperties
    this.mpDocShell.m_xDocProps.setGenerator(GetGeneratorString());
    const aProps = [writeCoreProperties(this.mpDocShell.m_xDocProps), writeAppProperties(this.mpDocShell.m_xDocProps, GetGeneratorString()), writeCustomProperties(this.mpDocShell.m_xDocProps)];
    for (const p of aProps) {
      if (!p) continue;
      files.push({ name: p.name, data: enc.encode(p.data) });
      overrides.push([`/${p.name}`, p.contentType]);
      pRootRels.push({ id: `rId${pRootRels.length + 1}`, type: p.relType, target: p.name });
    }
    pRootRels.push({ id: `rId${pRootRels.length + 1}`, type: `${NS_REL}/officeDocument`, target: 'ppt/presentation.xml' });

    const aMediaType = this.mbExportTemplate ? `${CT}template.main+xml` : `${CT}presentation.main+xml`;
    const pPresentation = this.openFragment('ppt/presentation.xml', aMediaType);
    pPresentation.addRelation(`${NS_REL}/theme`, 'theme/theme1.xml');

    // exportPPT: ImplCreateDocument, the masters, the main notes, the slides and their notes
    this.mbCreateNotes = false;
    for (let i = 0; i < nPages; i++) {
      const pNotes = this.mpDoc.GetSdPage(i, PageKind.Notes);
      if (pNotes && this.ContainsOtherShapeThanPlaceholders(pNotes)) { this.mbCreateNotes = true; break; }
    }
    const sMasterIdLst = `<p:sldMasterIdLst>${this.masters().map((p, i) => this.ImplWriteSlideMaster(pPresentation, p, i)).join('')}</p:sldMasterIdLst>`;
    const sNotesMasterIdLst = this.mbCreateNotes ? this.WriteNotesMaster(pPresentation) : '';
    const aSlides = Array.from({ length: nPages }, (_, i) => this.ImplWriteSlide(pPresentation, i));
    aSlides.forEach((r, i) => this.ImplWriteNotes(i, r.pFS));

    // clamp to minimum values supported by PPTX
    const nDestPageWidth = Math.max(914400, Math.round(pMaster.GetWidth() * 360));
    const nDestPageHeight = Math.max(914400, Math.round(pMaster.GetHeight() * 360));
    const pNotesPage = this.mpDoc.GetSdPage(0, PageKind.Notes);
    const nNotesWidth = Math.round((pNotesPage?.GetWidth() ?? 21000) * 360), nNotesHeight = Math.round((pNotesPage?.GetHeight() ?? 29700) * 360);

    // WritePresentationProps
    pPresentation.addRelation(`${NS_REL}/presProps`, 'presProps.xml');
    this.openFragment('ppt/presProps.xml', `${CT}presProps+xml`).data = `${HEAD}<p:presentationPr ${presentationNamespaces}>${this.WriteShowPr(nPages)}</p:presentationPr>`;

    pPresentation.data = `${HEAD}<p:presentation ${presentationNamespaces}>${sMasterIdLst}${sNotesMasterIdLst}`
      + (aSlides.length ? `<p:sldIdLst>${aSlides.map((r) => r.sldId).join('')}</p:sldIdLst>` : '')
      + `<p:sldSz cx="${nDestPageWidth}" cy="${nDestPageHeight}"/>`
      // for some reason if added before slides list it will not load the slides (alas with error reports) in mso
      + `<p:notesSz cx="${nNotesWidth}" cy="${nNotesHeight}"/>${this.WriteCustomSlideShow(aSlides.map((r) => /r:id="([^"]*)"/.exec(r.sldId)?.[1] ?? ''))}</p:presentation>`;

    // commitStorage: the parts, their relations and the content types
    for (const f of this.mpParts) {
      files.push({ name: f.maPath, data: enc.encode(f.data) });
      overrides.push([`/${f.maPath}`, f.maContentType]);
      if (f.maRels.length) {
        const nSlash = f.maPath.lastIndexOf('/');
        files.push({ name: `${f.maPath.slice(0, nSlash)}/_rels/${f.maPath.slice(nSlash + 1)}.rels`, data: enc.encode(relsXml(f.maRels)) });
      }
    }
    // the pictures, typed by their extension
    const aExts = new Map<string, string>();
    for (const [aData, r] of this.maMedia) {
      files.push({ name: `ppt/${r.sPath}`, data: aData });
      aExts.set(r.aExt, MIME_BY_EXT[r.aExt] ?? 'application/octet-stream');
    }
    const contentTypes = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + [...aExts].map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`).join('')
      + overrides.map(([p, t]) => `<Override PartName="${escapeXml(p)}" ContentType="${t}"/>`).join('') + '</Types>';
    return writeZip([
      { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
      { name: '_rels/.rels', data: enc.encode(relsXml(pRootRels)) },
      ...files,
    ]);
  }
}

// --- text portions ---

/** A paragraph's text portions: [nStart, nEnd) with their character items (the runs and the text between them). */
function TextPortions(p: OutlinerParagraph): [number, number, Readonly<EditCharItems>][] {
  const out: [number, number, Readonly<EditCharItems>][] = [];
  let n = 0;
  for (const a of p.maCharAttribs ?? []) {
    if (a.nStart > n) out.push([n, a.nStart, {}]);
    out.push([a.nStart, a.nEnd, a.aItems]);
    n = a.nEnd;
  }
  if (n < p.aText.length || !out.length) out.push([n, p.aText.length, {}]);
  return out;
}

// --- slide transitions (PPTWriterBase::GetTransition, PowerPointExport::WriteTransition) ---

/** sd/source/filter/ppt/pptanimations.hxx's PPT_TRANSITION_TYPE_* */
const PPT_TRANSITION_TYPE = {
  NONE: 0, RANDOM: 1, BLINDS: 2, CHECKER: 3, COVER: 4, DISSOLVE: 5, FADE: 6, PULL: 7, RANDOM_BARS: 8, STRIPS: 9, WIPE: 10,
  ZOOM: 11, SPLIT: 13, DIAMOND: 17, PLUS: 18, WEDGE: 19, PUSH: 20, COMB: 21, NEWSFLASH: 22, SMOOTHFADE: 23, WHEEL: 26,
  CIRCLE: 27, FLASH: 30,
} as const;
const COL_WHITE = 0xffffff;

/** PPTWriterBase::GetTransition (by transition type): the PowerPoint transition and its direction. */
function GetTransitionOfType(nTransitionType: string, nTransitionSubtype: string, eEffect: FadeEffect, nTransitionFadeColor: number): { nPPTTransitionType: number; nDirection: number } {
  let nPPTTransitionType = 0;
  let nDirection = 0;
  switch (nTransitionType) {
    case 'fade':
      if (nTransitionSubtype === 'crossfade') nPPTTransitionType = PPT_TRANSITION_TYPE.SMOOTHFADE;
      else if (nTransitionSubtype === 'fadeOverColor') nPPTTransitionType = nTransitionFadeColor === COL_WHITE ? PPT_TRANSITION_TYPE.FLASH : PPT_TRANSITION_TYPE.FADE;
      break;
    case 'pushWipe':
      nPPTTransitionType = nTransitionSubtype === 'combVertical' || nTransitionSubtype === 'combHorizontal' ? PPT_TRANSITION_TYPE.COMB : PPT_TRANSITION_TYPE.PUSH;
      switch (nTransitionSubtype) {
        case 'fromRight': nDirection = 0; break;
        case 'fromBottom': nDirection = 1; break;
        case 'fromLeft': nDirection = 2; break;
        case 'fromTop': nDirection = 3; break;
        case 'combHorizontal': nDirection = 0; break;
        case 'combVertical': nDirection = 1; break;
      }
      break;
    case 'pinWheelWipe':
      nPPTTransitionType = PPT_TRANSITION_TYPE.WHEEL;
      switch (nTransitionSubtype) {
        case 'oneBlade': nDirection = 1; break;
        case 'twoBladeVertical': nDirection = 2; break;
        case 'threeBlade': nDirection = 3; break;
        case 'fourBlade': nDirection = 4; break;
        case 'eightBlade': nDirection = 8; break;
      }
      break;
    case 'fanWipe': nPPTTransitionType = PPT_TRANSITION_TYPE.WEDGE; break;
    // no ellipse or oval in PPT or OOXML, fallback to circle
    case 'ellipseWipe': nPPTTransitionType = PPT_TRANSITION_TYPE.CIRCLE; break;
    case 'fourBoxWipe': nPPTTransitionType = PPT_TRANSITION_TYPE.PLUS; break;
    case 'irisWipe':
      if (nTransitionSubtype === 'rectangle') {
        nPPTTransitionType = PPT_TRANSITION_TYPE.ZOOM;
        nDirection = eEffect === 'FADE_FROM_CENTER' ? 0 : 1;
      } else nPPTTransitionType = PPT_TRANSITION_TYPE.DIAMOND;
      break;
    case 'zoom':
      if (nTransitionSubtype === 'rotateIn') nPPTTransitionType = PPT_TRANSITION_TYPE.NEWSFLASH;
      break;
  }
  return { nPPTTransitionType, nDirection };
}

/** PPTWriterBase::GetTransition (by FadeEffect): the PowerPoint transition and its direction. */
function GetTransitionOfEffect(eEffect: FadeEffect): { nPPTTransitionType: number; nDirection: number } {
  // the effects of a group in the order their direction counts up (the fallthroughs of the switch)
  const groups: [number, FadeEffect[], number?][] = [
    [PPT_TRANSITION_TYPE.BLINDS, ['VERTICAL_STRIPES', 'HORIZONTAL_STRIPES']],
    [PPT_TRANSITION_TYPE.CHECKER, ['HORIZONTAL_CHECKERBOARD', 'VERTICAL_CHECKERBOARD']],
    [PPT_TRANSITION_TYPE.COVER, ['MOVE_FROM_RIGHT', 'MOVE_FROM_BOTTOM', 'MOVE_FROM_LEFT', 'MOVE_FROM_TOP', 'MOVE_FROM_LOWERRIGHT', 'MOVE_FROM_LOWERLEFT', 'MOVE_FROM_UPPERRIGHT', 'MOVE_FROM_UPPERLEFT']],
    [PPT_TRANSITION_TYPE.DISSOLVE, ['DISSOLVE']],
    [PPT_TRANSITION_TYPE.RANDOM_BARS, ['HORIZONTAL_LINES', 'VERTICAL_LINES']],
    [PPT_TRANSITION_TYPE.SPLIT, ['OPEN_VERTICAL', 'CLOSE_VERTICAL', 'OPEN_HORIZONTAL', 'CLOSE_HORIZONTAL']],
    [PPT_TRANSITION_TYPE.STRIPS, ['FADE_FROM_LOWERRIGHT', 'FADE_FROM_LOWERLEFT', 'FADE_FROM_UPPERRIGHT', 'FADE_FROM_UPPERLEFT'], 4],
    [PPT_TRANSITION_TYPE.PULL, ['UNCOVER_TO_LEFT', 'UNCOVER_TO_TOP', 'UNCOVER_TO_RIGHT', 'UNCOVER_TO_BOTTOM', 'UNCOVER_TO_UPPERLEFT', 'UNCOVER_TO_UPPERRIGHT', 'UNCOVER_TO_LOWERLEFT', 'UNCOVER_TO_LOWERRIGHT']],
    [PPT_TRANSITION_TYPE.WIPE, ['FADE_FROM_RIGHT', 'FADE_FROM_BOTTOM', 'FADE_FROM_LEFT', 'FADE_FROM_TOP']],
    // ROLL_FROM_RIGHT wipes as FADE_FROM_RIGHT; the other rolls fall through to the zoom
    [PPT_TRANSITION_TYPE.WIPE, ['ROLL_FROM_RIGHT']],
    [PPT_TRANSITION_TYPE.ZOOM, ['FADE_FROM_CENTER', 'FADE_TO_CENTER', 'ROLL_FROM_BOTTOM', 'ROLL_FROM_LEFT', 'ROLL_FROM_TOP']],
  ];
  if (eEffect === FadeEffect_NONE) return { nPPTTransitionType: 0, nDirection: 2 };
  for (const [nType, aEffects, nBase] of groups) {
    const i = aEffects.indexOf(eEffect);
    if (i >= 0) return { nPPTTransitionType: nType, nDirection: (nBase ?? 0) + i };
  }
  return { nPPTTransitionType: PPT_TRANSITION_TYPE.RANDOM, nDirection: 0 };
}

const GetSideDirection = (nDirection: number): string | undefined => ['l', 'u', 'r', 'd'][nDirection];
const GetCornerDirection = (nDirection: number): string | undefined => ({ 4: 'lu', 5: 'ru', 6: 'ld', 7: 'rd' } as Record<number, string>)[nDirection];
const Get8Direction = (nDirection: number): string | undefined => GetSideDirection(nDirection) ?? GetCornerDirection(nDirection);

/** An element with the attributes that are set. */
const element = (sName: string, a: Record<string, string | undefined>, sContent?: string): string => {
  const sAttrs = Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${v}"`).join('');
  // an element without content is written empty, as the serializer does
  return !sContent ? `<${sName}${sAttrs}/>` : `<${sName}${sAttrs}>${sContent}</${sName}>`;
};

/** PowerPointExport::WriteTransition: the slide's p:transition (in an mc:AlternateContent for p14's and p15's transitions and durations). */
export function WriteTransition(pPage: SdPage): string {
  const eFadeEffect = EffectMigration.GetFadeEffect(pPage);
  const nTransitionType = pPage.getTransitionType(), nTransitionSubtype = pPage.getTransitionSubtype();
  let nPPTTransitionType = 0, nDirection = 0;
  if (nTransitionType) {
    // FADEOVERCOLOR with black -> fade, with white -> flash
    ({ nPPTTransitionType, nDirection } = GetTransitionOfType(nTransitionType, nTransitionSubtype, eFadeEffect, pPage.getTransitionFadeColor()));
  }
  if (!nPPTTransitionType && eFadeEffect !== FadeEffect_NONE) ({ nPPTTransitionType, nDirection } = GetTransitionOfEffect(eFadeEffect));

  let bOOXmlSpecificTransition = false;
  let nTransition = '';
  let pDirection: string | undefined, pOrientation: string | undefined, pThruBlk: string | undefined, pSpokes: string | undefined;
  // p14
  let nTransition14 = '';
  let pDirection14: string | undefined, pInverted: string | undefined, pPattern: string | undefined;
  // p15
  let pPresetTransition: string | undefined;

  if (!nPPTTransitionType) {
    switch (nTransitionType) {
      case 'barWipe':
        if (nTransitionSubtype === 'fadeOverColor') { nTransition = 'cut'; pThruBlk = 'true'; bOOXmlSpecificTransition = true; }
        break;
      case 'miscShapeWipe':
        switch (nTransitionSubtype) {
          case 'topToBottom': nTransition = 'fade'; nTransition14 = 'flip'; pDirection14 = 'l'; bOOXmlSpecificTransition = true; break; // Turn around
          case 'bottomRight': nTransition = 'fade'; nTransition14 = 'switch'; pDirection14 = 'r'; bOOXmlSpecificTransition = true; break; // Rochade
          case 'vertical': nTransition = 'fade'; nTransition14 = 'vortex'; bOOXmlSpecificTransition = true; break; // Vortex
          case 'horizontal': nTransition = 'fade'; nTransition14 = 'ripple'; bOOXmlSpecificTransition = true; break; // Ripple
          case 'leftToRight': nTransition = 'fade'; pPresetTransition = 'fallOver'; bOOXmlSpecificTransition = true; break; // Fall
          case 'cornersIn': // Inside turning cube
          case 'cornersOut': // Outside turning cube
            if (nTransitionSubtype === 'cornersIn') pInverted = 'true';
            nTransition = 'fade'; nTransition14 = 'prism'; bOOXmlSpecificTransition = true;
            break;
          case 'diamond': nTransition = 'fade'; nTransition14 = 'glitter'; pDirection14 = 'l'; pPattern = 'hexagon'; bOOXmlSpecificTransition = true; break; // Glitter
          case 'heart': nTransition = 'fade'; nTransition14 = 'honeycomb'; bOOXmlSpecificTransition = true; break; // Honeycomb
        }
        break;
    }
  }

  let speed: string | undefined;
  let advanceTiming = -1;
  let isTransitionDurationSet = false;
  // try to use TransitionDuration instead of old Speed property
  const nTransitionDuration = Math.trunc(pPage.getTransitionDuration() * 1000.0);
  if (nTransitionDuration >= 0) {
    // override values because in MS formats meaning of fast/medium/slow is different
    if (nTransitionDuration <= 500) speed = undefined; // fast is default
    else if (nTransitionDuration >= 1000) speed = 'slow';
    else speed = 'med';
    const isStandardValue = nTransitionDuration === 500 || nTransitionDuration === 750 || nTransitionDuration === 1000;
    if (!isStandardValue) isTransitionDurationSet = true;
  }

  // check if we resolved what transition to export or time is set
  if (!nPPTTransitionType && !bOOXmlSpecificTransition && !isTransitionDurationSet) return '';

  // 1 means automatic, 2 half automatic - not sure what it means - at least I don't see it in UI
  if (pPage.GetPresChange() === PresChange.Auto) advanceTiming = Math.trunc(pPage.GetTime() + 0.5);

  if (!bOOXmlSpecificTransition) {
    switch (nPPTTransitionType) {
      case PPT_TRANSITION_TYPE.BLINDS: nTransition = 'blinds'; pDirection = nDirection === 0 ? 'vert' : 'horz'; break;
      case PPT_TRANSITION_TYPE.CHECKER: nTransition = 'checker'; pDirection = nDirection === 1 ? 'vert' : 'horz'; break;
      case PPT_TRANSITION_TYPE.CIRCLE: nTransition = 'circle'; break;
      case PPT_TRANSITION_TYPE.COMB: nTransition = 'comb'; pDirection = nDirection === 1 ? 'vert' : 'horz'; break;
      case PPT_TRANSITION_TYPE.COVER: nTransition = 'cover'; pDirection = Get8Direction(nDirection); break;
      case PPT_TRANSITION_TYPE.DIAMOND: nTransition = 'diamond'; break;
      case PPT_TRANSITION_TYPE.DISSOLVE: nTransition = 'dissolve'; break;
      case PPT_TRANSITION_TYPE.FADE: nTransition = 'fade'; pThruBlk = 'true'; break;
      case PPT_TRANSITION_TYPE.SMOOTHFADE: nTransition = 'fade'; break;
      case PPT_TRANSITION_TYPE.NEWSFLASH: nTransition = 'newsflash'; break;
      case PPT_TRANSITION_TYPE.PLUS: nTransition = 'plus'; break;
      case PPT_TRANSITION_TYPE.PULL: nTransition = 'pull'; pDirection = Get8Direction(nDirection); break;
      case PPT_TRANSITION_TYPE.PUSH: nTransition = 'push'; pDirection = GetSideDirection(nDirection); break;
      case PPT_TRANSITION_TYPE.RANDOM: nTransition = 'random'; break;
      case PPT_TRANSITION_TYPE.RANDOM_BARS: nTransition = 'randomBar'; pDirection = nDirection === 1 ? 'vert' : 'horz'; break;
      case PPT_TRANSITION_TYPE.SPLIT:
        nTransition = 'split';
        pDirection = nDirection & 1 ? 'in' : 'out';
        pOrientation = nDirection < 2 ? 'horz' : 'vert';
        break;
      case PPT_TRANSITION_TYPE.STRIPS: nTransition = 'strips'; pDirection = GetCornerDirection(nDirection); break;
      case PPT_TRANSITION_TYPE.WEDGE: nTransition = 'wedge'; break;
      case PPT_TRANSITION_TYPE.WHEEL:
        nTransition = 'wheel';
        if (nDirection !== 4 && nDirection <= 9) pSpokes = String(nDirection);
        break;
      case PPT_TRANSITION_TYPE.WIPE: nTransition = 'wipe'; pDirection = GetSideDirection(nDirection); break;
      case PPT_TRANSITION_TYPE.ZOOM: nTransition = 'zoom'; pDirection = nDirection === 1 ? 'in' : 'out'; break;
      case PPT_TRANSITION_TYPE.FLASH: nTransition14 = 'flash'; nTransition = 'fade'; bOOXmlSpecificTransition = true; break;
      default: nTransition = ''; break;
    }
  }

  const isAdvanceTimingSet = advanceTiming !== -1;
  const sAdvTm = isAdvanceTimingSet ? String(advanceTiming * 1000) : undefined;
  const transitionAttrs = { dir: pDirection, orient: pOrientation, spokes: pSpokes, thruBlk: pThruBlk };
  let out = '';
  if (nTransition14 || pPresetTransition || isTransitionDurationSet) {
    const pRequiresNS = nTransition14 || isTransitionDurationSet ? 'p14' : 'p15';
    let sInner = '';
    if (nTransition14) sInner = element(`p14:${nTransition14}`, { isInverted: pInverted, dir: pDirection14, pattern: pPattern });
    else if (pPresetTransition) sInner = element('p15:prstTrans', { prst: pPresetTransition });
    else if (isTransitionDurationSet && nTransition) sInner = element(`p:${nTransition}`, transitionAttrs);
    const sChoice = element('p:transition', { spd: speed, advTm: sAdvTm, 'p14:dur': isTransitionDurationSet ? String(nTransitionDuration) : undefined }, sInner);
    out += `<mc:AlternateContent><mc:Choice Requires="${pRequiresNS}">${sChoice}</mc:Choice><mc:Fallback>`;
  }
  out += element('p:transition', { spd: speed, advTm: sAdvTm }, nTransition ? element(`p:${nTransition}`, transitionAttrs) : '');
  if (nTransition14 || pPresetTransition || isTransitionDurationSet) out += '</mc:Fallback></mc:AlternateContent>';
  return out;
}

/** The presentation as a PowerPoint file (PPTX), or its template (POTX). */
export function ExportPPTX(sh: DrawDocShell, bTemplate = false): Promise<Uint8Array> {
  return new PowerPointExport(sh, bTemplate).exportDocument();
}
