// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/ppt/pptimport.cxx reduced
// @upstream oox/source/ppt/presentationfragmenthandler.cxx reduced
// @upstream oox/source/ppt/slidepersist.cxx partial
// @upstream oox/source/ppt/pptshape.cxx reduced
// @upstream oox/source/ppt/slidefragmenthandler.cxx reduced
// @upstream oox/source/ppt/layoutfragmenthandler.cxx reduced
// @upstream oox/source/ppt/slidemastertextstylescontext.cxx reduced
// PowerPointImport::importDocument for the OOXML presentation formats (PPTX, PPTM, POTX, POTM,
// PPSX): presentation.xml (the slide and notes size, the slides), each slide with its layout and
// master (the layout's type becomes the slide's AutoLayout, as SlidePersist::getLayoutFromValueToken
// says), the placeholders of the slides (title, subtitle, body and object placeholders become
// presentation objects with their text and paragraph levels, placed where the slide, its layout
// or its master put them, as PPTShape::addShape finds the placeholder to inherit from), the notes
// pages' text, the slide names and hidden slides, the document properties. Every layout of every slide
// master is a master page (importMasterSlide), named as the layout, with the shapes of the master and
// the layout, the layout's placeholders (their text styles over the master's txStyles as the page's
// presentation styles) and its date, footer and slide number placeholders. A slide's footer, slide
// number and date placeholders without formatting of their own become its header and footer settings
// (PPTShape::addShape), as does a fixed date (which upstream leaves a shape); others are text boxes.
// The slides' other shapes (pictures, shapes, connectors as lines, text boxes) are read by the
// DrawingML shape contexts (oox/source/drawingml/shape.ts), with their text's paragraphs, alignment
// and anchor; a rectangular text box (txBox) becomes a text frame growing with its text
// when its body says spAutoFit. The slides' custom animations (p:timing) are read by the time
// node contexts (timenodelistcontext.ts), their targets the shapes of the ids; their transitions
// (p:transition) by slidetransition.ts. The layout's background, else the master's, is the master
// page's.
// Reduced: the import runs on parsed XML trees instead of SAX contexts, onto the ported sd model; the
// notes master is LibreOffice's own. Tables are table objects (drawingml/table), a table placeholder's
// the page's table object; groups are group objects (drawingml/shapegroupcontext.ts); charts are
// chart objects with the data cached in their parts (drawingml/chart). An empty picture,
// chart or table placeholder is an empty presentation object. Not imported, and reported through `lost`:
// diagrams, OLE and media objects, a placeholder's shape other than a
// rectangle (its fill and line are kept, shapepropertiescontext.ts), pattern backgrounds, transition sounds, sounds and media in animations,
// comments, custom shows, macros, links on objects, graphic bullets, fields of unknown types (their
// text is kept) and the text's gradient fills. The character and paragraph properties
// (textcharacterproperties.ts, textparagraphproperties.ts) where they differ from the presentation
// style's are kept as the paragraph's attributes, its bullet or number as its numbering rule, a run's
// link as a URL field (the title's and subtitle's font size, alignment and anchor on the object).
import { BrokenPackageError, readZip } from '../../../package/source/zipapi/zip.ts';
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { ReadAppProperties, ReadCoreProperties, ReadCustomProperties } from '../docprop/docprophandler.ts';
import { GetColor, ReadTheme, ReadThemeColors, type ThemeColors } from '../drawingml/color.ts';
import { localName, OoxPackage } from '../core/relations.ts';
import { ApplyTextParagraphProperties, HasBullet, ReadTextParagraphProperties, ToNumberFormat, ToParaItems, type TextParagraphProperties } from '../drawingml/textparagraphproperties.ts';
import { KeepsTextColor, ReadHyperlink, ReadTextCharacterProperties } from '../drawingml/textcharacterproperties.ts';
import { CH_LINEBR } from '../../../editeng/source/editeng/impedit3.ts';
import { EqualItemValue, EDIT_PARA_ITEMS, type EditParaItems } from '../../../editeng/source/outliner/outlobj.ts';
import { IsItemize, type SvxNumRule } from '../../../editeng/source/items/numitem.ts';
import { NumberingType } from '../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { SfxDocumentMetaData } from '../../../sfx2/source/doc/SfxDocumentMetaData.ts';
import { Point, Rectangle, Size } from '../../../tools/source/generic/gen.ts';
import { SdDrawDocument } from '../../../sd/source/core/drawdoc.ts';
import { DefaultHeaderFooterSettings, type SdPage } from '../../../sd/source/core/sdpage.ts';
import { SD_STANDARD_STYLESHEET_NAME, SdStyleSheetPool, SfxStyleFamily, type SdStyleItems, type SvxNumberFormat } from '../../../sd/source/core/stlpool.ts';
import { DrawDocShell } from '../../../sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../../sd/inc/pres.ts';
import * as S from '../../../sd/inc/strings.ts';
import { AutoLayout } from '../../../include/xmloff/autolayout.ts';
import { CleanParagraph, OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../../editeng/source/outliner/outlobj.ts';
import { EDIT_CHAR_ITEMS, ExpandAttribs, InsertField, SetAttribs, type CharAttribList, type EditCharItems } from '../../../editeng/source/editeng/ContentNode.ts';
import { CH_FEATURE, SvxDateFormat, SvxTimeFormat } from '../../../editeng/source/items/flditem.ts';
import { CreateTextFields, getLODateFormat, getLOTimeFormat } from '../drawingml/textfield.ts';
import { SdMasterPagesAccess_insertNew } from '../../../sd/source/ui/unoidl/unomodel.ts';
import { GetBaseLayoutName, KeepMasterObjects } from '../../../sd/source/core/drawdoc3.ts';
import { RenameLayoutTemplate } from '../../../sd/source/core/drawdoc4.ts';
import { FillStyle, SDR_TEXT_DIST_ITEMS, SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust, type SdrPageFillItems, type SdrTextDistItems, type SdrTextItems } from '../../../svx/source/svdraw/svdobj.ts';
import { HasShapeAttr, ImportShapeProperties, ReadFormatScheme, RectOf, type FormatScheme } from '../drawingml/shapepropertiescontext.ts';
import type { SdrShape } from '../../../sw/inc/frmfmt.ts';
import { findDeep, ImportShape as ImportDrawingMLShape, type ShapeImportContext } from '../drawingml/shape.ts';
import { ImportGradFill } from '../drawingml/fillproperties.ts';
import { ImportGraphicFrameChart } from '../drawingml/chart/chartspacefragment.ts';
import { ImportTable, type TableImportContext } from '../drawingml/table/tableproperties.ts';
import { SdrTableObj } from '../../../svx/source/table/svdotable.ts';
import type { CellItems } from '../../../svx/source/table/tabledesign.ts';
import { MIME_BY_EXT } from '../../../xmloff/source/core/xmluconv.ts';
import { ImportTiming } from './timenodelistcontext.ts';
import { FindTransitionElement, ImportSlideTransition } from './slidetransition.ts';
import { SdCustomShow } from '../../../sd/source/core/cusshow.ts';
import { PresChange } from '../../../sd/inc/diadef.ts';

export interface ImportPPTXResult { doc: DrawDocShell; lost: string[]; template: boolean }

/** The content types of the main part (filter/source/config/fragments/types). */
const MAIN_TEMPLATE = ['application/vnd.openxmlformats-officedocument.presentationml.template.main+xml', 'application/vnd.ms-powerpoint.template.macroEnabled.main+xml'];
const MAIN_MACRO = ['application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml', 'application/vnd.ms-powerpoint.template.macroEnabled.main+xml', 'application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml'];

/** EMU (English Metric Units, 1/360000 cm) in 1/100 mm (oox's convertEmuToHmm). */
const convertEmuToHmm = (n: number): number => Math.round(n / 360);
/** 1/100 pt (DrawingML's text sizes and spacings) in 1/100 mm. */
const convertPointToMm100 = (n: number): number => Math.round((n * 2540) / 7200);

// --- XML access ---

const kids = (e: XmlElement | undefined, name?: string): XmlElement[] => (e ? childElements(e).filter((c) => name === undefined || localName(c) === name) : []);
const kid = (e: XmlElement | undefined, name: string): XmlElement | undefined => kids(e, name)[0];
const path = (e: XmlElement | undefined, ...names: string[]): XmlElement | undefined => names.reduce<XmlElement | undefined>((x, n) => kid(x, n), e);
const attr = (e: XmlElement | undefined, name: string): string | undefined => e?.attrs.get(name);
const num = (e: XmlElement | undefined, name: string): number | undefined => {
  const v = attr(e, name);
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const textOf = (e: XmlElement | undefined): string => (e ? e.children.map((c) => (typeof c === 'string' ? c : '')).join('') : '');

/**
 * The children of a shape tree, with mc:AlternateContent resolved as oox's fragment handlers do
 * for the namespaces they know: its first mc:Choice for PowerPoint 2010's p14 and a14 (whose
 * content is usually what the fallback shows too), else the mc:Fallback.
 */
function treeChildren(e: XmlElement | undefined): XmlElement[] {
  const out: XmlElement[] = [];
  for (const c of kids(e)) {
    if (localName(c) !== 'AlternateContent') { out.push(c); continue; }
    const pick = kid(c, 'Fallback') ?? kid(c, 'Choice');
    out.push(...kids(pick));
  }
  return out;
}

// --- slide layouts ---

/** SlidePersist::getLayoutFromValueToken: the AutoLayout of a slide layout's type (ST_SlideLayoutType). */
export function getLayoutFromValueToken(sType: string | undefined): AutoLayout {
  let nLayout = 20; // 20 == blank (so many magic numbers :-( the description at com.sun.star.presentation.DrawPage.Layout does not help)
  switch (sType) {
    case 'blank': nLayout = 20; break;
    case 'chart': nLayout = 2; break;
    case 'chartAndTx': nLayout = 7; break;
    case 'clipArtAndTx': nLayout = 9; break;
    case 'clipArtAndVertTx': nLayout = 30; break;
    case 'fourObj': nLayout = 18; break;
    case 'obj': nLayout = 11; break;
    case 'objAndTx': nLayout = 13; break;
    case 'objOverTx': nLayout = 14; break;
    case 'tbl': nLayout = 8; break;
    case 'title': nLayout = 0; break;
    case 'titleOnly': nLayout = 19; break;
    case 'twoObj':
    case 'twoColTx': nLayout = 3; break;
    case 'twoObjAndObj':
    case 'twoObjAndTx': nLayout = 15; break;
    case 'twoObjOverTx': nLayout = 16; break;
    case 'tx': nLayout = 1; break;
    case 'txAndChart': nLayout = 4; break;
    case 'txAndClipArt':
    case 'txAndMedia': nLayout = 6; break;
    case 'txAndObj': nLayout = 10; break;
    case 'objAndTwoObj':
    case 'txAndTwoObj': nLayout = 12; break;
    case 'txOverObj': nLayout = 17; break;
    case 'vertTitleAndTx': nLayout = 28; break;
    case 'vertTitleAndTxOverChart': nLayout = 27; break;
    case 'vertTx': nLayout = 29; break;
    case 'objOnly': nLayout = 32; break;
    case 'twoTxTwoObj':
    case 'objTx':
    case 'picTx':
    case 'secHead':
    case 'mediaAndTx':
    case 'dgm':
    case 'cust':
    default:
      nLayout = 20;
  }
  return nLayout as AutoLayout;
}

// --- placeholders ---

/** A shape's placeholder (p:nvPr/p:ph): its type (ST_PlaceholderType, "obj" when not given) and index. */
interface Placeholder { type: string; idx: string | undefined; sp: XmlElement }

function placeholderOf(sp: XmlElement): Placeholder | null {
  const nv = kids(sp).find((k) => /^nv.*Pr$/.test(localName(k)));
  const ph = path(nv, 'nvPr', 'ph');
  if (!ph) return null;
  return { type: attr(ph, 'type') ?? 'obj', idx: attr(ph, 'idx'), sp };
}

/** The placeholders of a layout's or master's shape tree. */
const placeholdersOf = (root: XmlElement | undefined): Placeholder[] =>
  treeChildren(path(root, 'cSld', 'spTree')).filter((e) => localName(e) === 'sp').map(placeholderOf).filter((p): p is Placeholder => !!p);

/** Placeholder types that are titles, and the master's placeholder a type inherits from. */
const isTitle = (t: string) => t === 'title' || t === 'ctrTitle';
const masterType = (t: string): string => (isTitle(t) ? 'title' : t === 'subTitle' || t === 'obj' || t === 'body' ? 'body' : t);

/**
 * PPTShape::findPlaceholderByIndex and findPlaceholder: the placeholder of a layout (by index,
 * else by type) or of a master (by type) a slide's placeholder inherits from.
 */
function findPlaceholder(list: Placeholder[], ph: Placeholder, bMaster: boolean): Placeholder | undefined {
  if (!bMaster && ph.idx !== undefined) {
    const byIdx = list.find((p) => p.idx === ph.idx);
    if (byIdx) return byIdx;
  }
  const t = bMaster ? masterType(ph.type) : ph.type;
  return list.find((p) => (bMaster ? masterType(p.type) : p.type) === t) ?? (isTitle(t) ? list.find((p) => isTitle(p.type)) : undefined);
}

/** A shape's position and size (p:spPr/a:xfrm) in 1/100 mm. */
function xfrmRect(sp: XmlElement | undefined): Rectangle | undefined {
  const x = path(sp, 'spPr', 'xfrm');
  const off = kid(x, 'off'), ext = kid(x, 'ext');
  const nx = num(off, 'x'), ny = num(off, 'y'), cx = num(ext, 'cx'), cy = num(ext, 'cy');
  if (nx === undefined || ny === undefined || cx === undefined || cy === undefined) return undefined;
  return Rectangle.FromPointSize(new Point(convertEmuToHmm(nx), convertEmuToHmm(ny)), new Size(convertEmuToHmm(cx), convertEmuToHmm(cy)));
}

// --- text styles ---

/** The theme's fonts: a:fontScheme's major (+mj-lt) and minor (+mn-lt) Latin typefaces. */
interface ThemeFonts { major: string | undefined; minor: string | undefined }

function readThemeFonts(theme: XmlElement | undefined): ThemeFonts {
  const fs = path(theme, 'themeElements', 'fontScheme');
  return { major: attr(path(fs, 'majorFont', 'latin'), 'typeface') || undefined, minor: attr(path(fs, 'minorFont', 'latin'), 'typeface') || undefined };
}

const resolveTypeface = (s: string | undefined, fonts: ThemeFonts): string | undefined =>
  s === '+mj-lt' ? fonts.major : s === '+mn-lt' ? fonts.minor : s?.startsWith('+') ? undefined : s || undefined;

const ADJUST: Record<string, SvxAdjust> = { l: SvxAdjust.Left, ctr: SvxAdjust.Center, r: SvxAdjust.Right, just: SvxAdjust.Block, dist: SvxAdjust.Block };
const ANCHOR: Record<string, SdrTextVertAdjust> = { t: SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP, ctr: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER, b: SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM };

/**
 * TextBodyProperties::moInsets of the bodies a text takes its properties from (the first that
 * gives an inset wins), PowerPoint's 0.1 and 0.05 inches where none does (91440 and 45720 EMU).
 */
function insetsOf(...aBodyPrs: (XmlElement | undefined)[]): Required<SdrTextDistItems> {
  const ins = (k: string, d: number): number => convertEmuToHmm(aBodyPrs.map((b) => num(b, k)).find((v) => v !== undefined) ?? d);
  return { SDRATTR_TEXT_LEFTDIST: ins('lIns', 91440), SDRATTR_TEXT_UPPERDIST: ins('tIns', 45720), SDRATTR_TEXT_RIGHTDIST: ins('rIns', 91440), SDRATTR_TEXT_LOWERDIST: ins('bIns', 45720) };
}
/** The insets of a text where they are not its style's. */
function differingInsets(r: Required<SdrTextDistItems>, st: SdStyleItems): SdrTextDistItems {
  const out: SdrTextDistItems = {};
  for (const k of SDR_TEXT_DIST_ITEMS) if (r[k] !== (st[k] ?? 0)) out[k] = r[k];
  return out;
}

/** A level of a list style (a:lvlNpPr), or a paragraph's a:pPr: its alignment, its paragraph and its character properties. */
interface LevelProps { algn?: SvxAdjust; para?: TextParagraphProperties; chars?: EditCharItems }

/** TextParagraphPropertiesContext: a level's (or a paragraph's) properties. */
function readLevel(p: XmlElement | undefined, fonts: ThemeFonts, theme: ThemeColors): LevelProps {
  const out: LevelProps = {};
  if (!p) return out;
  const fnTypeface = (s: string | undefined) => resolveTypeface(s, fonts);
  const algn = attr(p, 'algn');
  if (algn && ADJUST[algn] !== undefined) out.algn = ADJUST[algn];
  out.para = ReadTextParagraphProperties(p, theme, fnTypeface);
  out.chars = ReadTextCharacterProperties(kid(p, 'defRPr'), theme, fnTypeface);
  return out;
}

/** TextParagraphProperties::apply: a level's properties under another's. */
const mergeLevel = (a: LevelProps | undefined, b: LevelProps | undefined): LevelProps => {
  const algn = b?.algn ?? a?.algn;
  return { ...(algn !== undefined ? { algn } : {}), para: ApplyTextParagraphProperties(a?.para, b?.para), chars: { ...a?.chars, ...b?.chars } };
};
/** The font size of a level's text without its own (TextRun::insertAt's default, 18 pt). */
const levelSize = (l: LevelProps): number => l.chars?.EE_CHAR_FONTHEIGHT ?? 635;

/** TextListStyle::apply: a list style's levels (a:lstStyle, p:titleStyle, p:bodyStyle …), the later ones winning. */
function readListStyle(e: XmlElement | undefined, fonts: ThemeFonts, theme: ThemeColors): LevelProps[] {
  const out: LevelProps[] = [];
  for (let i = 0; i < 9; i++) out.push(readLevel(kid(e, `lvl${i + 1}pPr`), fonts, theme));
  return out;
}
const mergeLevels = (...lists: (LevelProps[] | undefined)[]): LevelProps[] =>
  Array.from({ length: 9 }, (_, i) => lists.reduce<LevelProps>((a, l) => mergeLevel(a, l?.[i]), {}));

/** The presentation style items of a level. */
function styleItems(l: LevelProps): SdStyleItems {
  return { ...l.chars, ...(l.para ? ToParaItems(l.para, levelSize(l), l.algn) : {}) };
}
/** What the items a level does not give are, so that an outline level does not take them from the level above. */
const LEVEL_DEFAULTS: SdStyleItems = {
  EE_PARA_ULSPACE_LOWER: 0, EE_PARA_LRSPACE_RIGHT: 0, EE_PARA_LRSPACE_LEFT: 0, EE_PARA_LRSPACE_FIRST: 0, EE_PARA_SBL: { rule: 'proportional', value: 100 }, EE_PARA_TABS: [],
  EE_CHAR_UNDERLINE: false, EE_CHAR_STRIKEOUT: false, EE_CHAR_BKGCOLOR: null, EE_CHAR_OUTLINE: false, EE_CHAR_CASEMAP: 'none', EE_CHAR_ESCAPEMENT: 0, EE_CHAR_ESCAPEMENT_PROP: 100, EE_CHAR_KERNING: 0,
};

/** The levels of a master page's outline styles: the master's, its body placeholder's and those of the layout's first body placeholder. */
function outlineLevelsOf(bodyLevels: LevelProps[], masterPhs: Placeholder[], layoutPhs: Placeholder[], fonts: ThemeFonts, theme: ThemeColors): LevelProps[] {
  const lst = (p: Placeholder | undefined) => readListStyle(path(p?.sp, 'txBody', 'lstStyle'), fonts, theme);
  return mergeLevels(bodyLevels, lst(masterPhs.find((p) => p.type === 'body')), lst(layoutPhs.find((p) => layoutKindOf(p.type) === PresObjKind.Outline)));
}

/** SlideMasterTextStylesContext and setTextMasterStyles: the master's text styles, and the slide layout's placeholders' over them, as the presentation styles of the layout sLayout. */
function applyMasterStyles(rDoc: SdDrawDocument, sLayout: string, master: XmlElement, layoutPhs: Placeholder[], fonts: ThemeFonts, theme: ThemeColors): void {
  const pPool = rDoc.GetStyleSheetPool();
  const sPrefix = sLayout + S.SD_LT_SEPARATOR;
  const put = (sName: string, items: SdStyleItems) => { const p = pPool.Find(sPrefix + sName, SfxStyleFamily.Page); if (p) p.PutItems(items); };
  const tx = kid(master, 'txStyles');
  const masterPhs = placeholdersOf(master);
  const titlePh = masterPhs.find((p) => isTitle(p.type));
  const bodyPh = masterPhs.find((p) => p.type === 'body');
  const titleLayoutPh = layoutPhs.find((p) => isTitle(p.type)), subtitleLayoutPh = layoutPhs.find((p) => p.type === 'subTitle');
  const lst = (p: Placeholder | undefined) => readListStyle(path(p?.sp, 'txBody', 'lstStyle'), fonts, theme);
  // the master placeholders' own list styles and text body properties apply over txStyles
  const title = mergeLevels(readListStyle(kid(tx, 'titleStyle'), fonts, theme), lst(titlePh), lst(titleLayoutPh));
  const bodyLayoutPh = layoutPhs.find((p) => layoutKindOf(p.type) === PresObjKind.Outline);
  const body = outlineLevelsOf(readListStyle(kid(tx, 'bodyStyle'), fonts, theme), masterPhs, layoutPhs, fonts, theme);
  const sub = mergeLevels(readListStyle(kid(tx, 'bodyStyle'), fonts, theme), lst(bodyPh), lst(subtitleLayoutPh));
  const anchorOf = (...aPhs: (Placeholder | undefined)[]): string | undefined => aPhs.map((p) => attr(path(p?.sp, 'txBody', 'bodyPr'), 'anchor')).find((v) => v !== undefined);
  const notes = readListStyle(kid(tx, 'otherStyle'), fonts, theme);

  const titleItems = styleItems(title[0]!);
  const titleAnchor = anchorOf(titleLayoutPh, titlePh);
  if (titleAnchor && ANCHOR[titleAnchor] !== undefined) titleItems.SDRATTR_TEXT_VERTADJUST = ANCHOR[titleAnchor];
  const bodyPrOf = (p: Placeholder | undefined) => path(p?.sp, 'txBody', 'bodyPr');
  put(S.STR_LAYOUT_TITLE, { ...titleItems, ...insetsOf(bodyPrOf(titleLayoutPh), bodyPrOf(titlePh)) });
  // the subtitle takes the body's first level, centred as PowerPoint's title layouts place it
  const subtitle = styleItems(sub[0]!);
  delete subtitle.EE_PARA_ULSPACE_UPPER;
  const subtitleAnchor = anchorOf(subtitleLayoutPh, bodyPh);
  if (subtitleLayoutPh) subtitle.SDRATTR_TEXT_VERTADJUST = ANCHOR[subtitleAnchor ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  put(S.STR_LAYOUT_SUBTITLE, { ...subtitle, ...insetsOf(bodyPrOf(subtitleLayoutPh), bodyPrOf(bodyPh)) });

  // the outline's levels, and their bullets on the first level's style (the SvxNumBulletItem)
  const bodyPr = path(bodyPh?.sp, 'txBody', 'bodyPr');
  const aBullets: SvxNumberFormat[] = [];
  let aGiven: SdStyleItems = {};
  const prev = pPool.GetResolvedItems(pPool.Find(`${sPrefix}${S.STR_LAYOUT_OUTLINE} 1`, SfxStyleFamily.Page)).EE_PARA_NUMBULLET ?? [];
  body.forEach((l, i) => {
    const items = styleItems(l);
    if (i === 0) {
      Object.assign(items, insetsOf(bodyPrOf(bodyLayoutPh), bodyPr));
      const anchor = anchorOf(bodyLayoutPh, bodyPh);
      if (anchor && ANCHOR[anchor] !== undefined) items.SDRATTR_TEXT_VERTADJUST = ANCHOR[anchor];
      if (kid(path(bodyLayoutPh?.sp, 'txBody', 'bodyPr'), 'normAutofit') ?? kid(bodyPr, 'normAutofit')) items.SDRATTR_TEXT_FITTOSIZE_AUTOFIT = true;
    }
    for (const k of Object.keys(LEVEL_DEFAULTS) as (keyof SdStyleItems)[]) if (items[k] === undefined && aGiven[k] !== undefined) (items as Record<string, unknown>)[k] = LEVEL_DEFAULTS[k];
    aGiven = { ...aGiven, ...items };
    put(`${S.STR_LAYOUT_OUTLINE} ${i + 1}`, items);
    aBullets.push(ToNumberFormat(l.para ?? { maBulletList: {} }, levelSize(l), prev[i]));
  });
  put(`${S.STR_LAYOUT_OUTLINE} 1`, { EE_PARA_NUMBULLET: aBullets });
  put(S.STR_LAYOUT_NOTES, styleItems(notes[0]!));
}

// --- text bodies ---

/** What a run's formatting has that neither the presentation styles nor the edit engine's items keep. */
const runFormattingLost = (r: XmlElement | undefined): boolean => !!kid(r, 'gradFill');

/** What a text body's text is put on: its styles and what the object keeps itself. */
interface TextTarget {
  /** an outline object, whose paragraphs keep their level without a bullet too */
  bOutline: boolean;
  /** the style items of a level, with the object's own */
  fnStyle: (nDepth: number) => SdStyleItems;
  /** the numbering rule a paragraph without its own takes */
  aRule: SvxNumRule;
  rels: ShapeImportContext['rels'];
  fnSlide: (sPart: string) => number;
  pDoc: SdDrawDocument;
}

/** The default drawing style. */
const frameStyle = (pDoc: SdDrawDocument): SdStyleItems => { const pPool = pDoc.GetStyleSheetPool(); return pPool.GetResolvedItems(pPool.Find(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Frame)); };
/** The presentation style of a placeholder's text by level (SdPage::GetStyleSheetForPresObj), or the default drawing style. */
function presentationStyle(pDoc: SdDrawDocument, rPage: SdPage, eKind: PresObjKind, nDepth: number): SdStyleItems {
  const pPool = pDoc.GetStyleSheetPool();
  const sLayout = rPage.GetLayoutName();
  const sPrefix = sLayout.slice(0, sLayout.indexOf(S.SD_LT_SEPARATOR) + S.SD_LT_SEPARATOR.length);
  const sName = eKind === PresObjKind.Title ? S.STR_LAYOUT_TITLE : eKind === PresObjKind.Text ? S.STR_LAYOUT_SUBTITLE
    : eKind === PresObjKind.Outline ? `${S.STR_LAYOUT_OUTLINE} ${nDepth + 1}` : eKind === PresObjKind.Notes ? S.STR_LAYOUT_NOTES : eKind === PresObjKind.NONE ? null : S.STR_LAYOUT_BACKGROUNDOBJECTS;
  return pPool.GetResolvedItems((sName ? pPool.Find(sPrefix + sName, SfxStyleFamily.Page) : null) ?? pPool.Find(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Frame));
}

/**
 * PPTShape::addShape's fill, line, effects and rotation of a placeholder: its own shape properties
 * over its layout's and its master's; undefined for none.
 */
function placeholderAttr(rCxt: ShapeImportContext, aSps: readonly (XmlElement | undefined)[]): SdrShape | undefined {
  const aSpPrs = aSps.map((sp) => kid(sp, 'spPr'));
  const r = ImportShapeProperties(rCxt, aSpPrs, aSps.map((sp) => kid(sp, 'style')).find((e) => e));
  if (!HasShapeAttr(r)) return undefined;
  const geom = aSpPrs.find((p) => kid(p, 'prstGeom') || kid(p, 'custGeom'));
  if (geom && (attr(kid(geom, 'prstGeom'), 'prst') ?? '') !== 'rect') rCxt.lost.add('Shapes of placeholders (shown as rectangles)');
  return RectOf(r);
}
const placeholderRotation = (aSps: readonly (XmlElement | undefined)[]): number => ((((num(aSps.map((sp) => path(sp, 'spPr', 'xfrm')).find((x) => x), 'rot') ?? 0) / 60000) % 360) + 360) % 360;
/** The attributes and rotation as items, where they are not the style's. */
function placeholderItems(rCxt: ShapeImportContext, aSps: readonly (XmlElement | undefined)[], st: SdStyleItems): SdrTextItems {
  const aAttr = placeholderAttr(rCxt, aSps), nRotate = placeholderRotation(aSps);
  return { ...(EqualItemValue(aAttr, st.XATTR_RECT) ? {} : { XATTR_RECT: aAttr ?? { m_sType: 'rectangle', m_aFill: null, m_aLine: null } }), ...(nRotate ? { SDRATTR_ROTATEANGLE: nRotate } : {}) };
}
/** TextBodyProperties' wrap and horizontal centre, and its autofit. */
function textFrameItems(bodyPr: XmlElement | undefined): SdrTextItems {
  return { ...(attr(bodyPr, 'wrap') === 'none' ? { SDRATTR_TEXT_WORDWRAP: false } : {}), ...(attr(bodyPr, 'anchorCtr') === '1' || attr(bodyPr, 'anchorCtr') === 'true' ? { SDRATTR_TEXT_HORZADJUST: 'center' } : {}), ...(kid(bodyPr, 'normAutofit') ? { SDRATTR_TEXT_FITTOSIZE_AUTOFIT: true } : {}) };
}

/** The items of a set that differ from a style's (an item the style does not give is its default). */
function differingItems(r: EditCharItems, st: SdStyleItems): EditCharItems {
  const out: Record<string, unknown> = {};
  for (const k of EDIT_CHAR_ITEMS) {
    const v = r[k];
    if (v === undefined) continue;
    const d = k === 'EE_CHAR_COLOR' ? st.EE_CHAR_COLOR ?? '#000000' : st[k] ?? (LEVEL_DEFAULTS as EditCharItems)[k] ?? (k === 'EE_CHAR_WEIGHT' || k === 'EE_CHAR_ITALIC' ? false : undefined);
    if (k === 'EE_CHAR_FONTHEIGHT' ? d !== undefined && Math.abs((v as number) - (d as number)) <= 2 : typeof v === 'string' && typeof d === 'string' ? v.toLowerCase() === d.toLowerCase() : v === d) continue;
    out[k] = v;
  }
  // an escapement keeps its size with it
  if (out.EE_CHAR_ESCAPEMENT !== undefined && r.EE_CHAR_ESCAPEMENT_PROP !== undefined) out.EE_CHAR_ESCAPEMENT_PROP = r.EE_CHAR_ESCAPEMENT_PROP;
  return out as EditCharItems;
}

/**
 * TextBody and TextParagraph::insertAt: a text body's paragraphs with their runs, a:br being a
 * line break, a run's a:hlinkClick a URL field in the theme's hyperlink colour. A paragraph's
 * properties are its level's with its own; those its style does not give become its attributes.
 */
function readParagraphs(txBody: XmlElement | undefined, rTarget: TextTarget, levels: LevelProps[], fonts: ThemeFonts, theme: ThemeColors, lost: Set<string>): OutlinerParagraph[] {
  const out: OutlinerParagraph[] = [];
  const fnTypeface = (s: string | undefined) => resolveTypeface(s, fonts);
  // whether a numbered list goes on at a level (the list numbering mask), and whether the level had numbers before
  const aGoesOn: boolean[] = [], aNumbered: boolean[] = [];
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const nLvl = Math.min(8, Math.max(0, num(pPr, 'lvl') ?? 0));
    const own = readLevel(pPr, fonts, theme);
    const level = mergeLevel(levels[nLvl], own);
    const st = rTarget.fnStyle(nLvl);

    // the runs (TextRun::insertAt)
    let runs: CharAttribList = [];
    let s = '';
    let nCharHeight = 0;
    for (const r of kids(p)) {
      const n = localName(r);
      if (n !== 'r' && n !== 'fld' && n !== 'br') continue;
      // TextField::insertAt: the field's type makes one or two fields (a date and a time)
      const aFields = n === 'fld' ? CreateTextFields(attr(r, 'type') ?? '') : [];
      const t = n === 'br' ? CH_LINEBR : textOf(kid(r, 't')).replaceAll('\n', CH_LINEBR);
      const rPr = kid(r, 'rPr');
      const items: EditCharItems = { ...level.chars, ...ReadTextCharacterProperties(rPr, theme, fnTypeface) };
      const hlink = n === 'br' ? undefined : kid(rPr, 'hlinkClick');
      const sURL = ReadHyperlink(hlink, rTarget.rels, rTarget.fnSlide);
      nCharHeight = Math.max(nCharHeight, items.EE_CHAR_FONTHEIGHT ?? 635);
      if (sURL && theme.hlink && !KeepsTextColor(hlink)) items.EE_CHAR_COLOR = theme.hlink.toLowerCase();
      if (sURL && attr(rPr, 'u') === undefined) items.EE_CHAR_UNDERLINE = true;
      const aOwn = differingItems(items, st);
      if (sURL) {
        aOwn.EE_FEATURE_URLFIELD = sURL;
        // without a colour of its own the link would be shown in the default one
        if (items.EE_CHAR_COLOR) aOwn.EE_CHAR_COLOR = items.EE_CHAR_COLOR;
      }
      if (aFields.length) {
        aFields.forEach((pField, i) => {
          if (i) { runs = ExpandAttribs(runs, s.length, s.length, 1, {}); s += ' '; }
          runs = InsertField(runs, s.length, s.length, pField, aOwn);
          s += CH_FEATURE;
        });
        if (runFormattingLost(rPr)) lost.add('Text formatting');
        continue;
      }
      if (t) runs = SetAttribs(ExpandAttribs(runs, s.length, s.length, t.length, {}), s.length + t.length, s.length, s.length + t.length, aOwn);
      s += t;
      if (n === 'fld' && t) lost.add('Fields');
      if (runFormattingLost(rPr)) lost.add('Text formatting');
    }
    const nFontSize = nCharHeight || levelSize(level);

    // the bullet or number (TextParagraphProperties::pushToPropSet)
    const props = level.para!;
    // empty paragraphs do not have bullets in ppt
    const bHasBullet = HasBullet(props) ?? rTarget.bOutline;
    const bBullet = bHasBullet && !!s;
    if (bBullet && props.maBulletList.mnNumberingType === NumberingType.BITMAP) lost.add('Graphic bullets');
    const attribs: Record<string, unknown> = {};
    const aStyleFmt = rTarget.aRule[nLvl];
    let nNumberingStartValue: number | undefined;
    if (bBullet) {
      const fmt = ToNumberFormat(props, nFontSize, aStyleFmt);
      if (!EqualItemValue(fmt, aStyleFmt)) attribs.EE_PARA_NUMBULLET = rTarget.aRule.map((f, i) => (i === nLvl ? fmt : f));
      if (!IsItemize(fmt)) {
        // a list after something else starts again
        if (!aGoesOn[nLvl] && aNumbered[nLvl]) nNumberingStartValue = 1; // from the format's start
        aGoesOn[nLvl] = aNumbered[nLvl] = true;
      } else aGoesOn[nLvl] = false;
    } else aGoesOn[nLvl] = false;
    aGoesOn.length = nLvl + 1;
    if (bBullet) aNumbered.length = nLvl + 1;

    // the paragraph's items
    const items: EditParaItems = ToParaItems(bHasBullet && !bBullet ? { ...props, moParaLeftMargin: undefined, moFirstLineIndentation: undefined } : props, nFontSize, level.algn);
    for (const k of EDIT_PARA_ITEMS) {
      if (k === 'EE_PARA_NUMBULLET') continue;
      let v: unknown = items[k];
      // an outline's level without its bullet keeps the level's indent
      if (k === 'EE_PARA_LRSPACE_LEFT' && !bBullet && rTarget.bOutline && nLvl > 0 && v !== undefined) v = (v as number) - (aStyleFmt?.nAbsLSpace ?? 0);
      if (k === 'EE_PARA_LRSPACE_LEFT' && typeof v === 'number' && Math.abs(v - (st.EE_PARA_LRSPACE_LEFT ?? 0)) <= 1) continue;
      const d = st[k] ?? (k === 'EE_PARA_JUST' ? SvxAdjust.Left : k === 'EE_PARA_ULSPACE_UPPER' ? 0 : LEVEL_DEFAULTS[k]);
      if (v === undefined) {
        if (st[k] === undefined || EqualItemValue(st[k], k === 'EE_PARA_JUST' ? SvxAdjust.Left : k === 'EE_PARA_ULSPACE_UPPER' ? 0 : LEVEL_DEFAULTS[k])) continue;
        // the style's does not apply: the property's default
        v = k === 'EE_PARA_JUST' ? SvxAdjust.Left : k === 'EE_PARA_ULSPACE_UPPER' ? 0 : LEVEL_DEFAULTS[k];
      }
      if (!EqualItemValue(v, d)) attribs[k] = v;
    }
    // the paragraph's own adjustment where its level's differs
    if (own.algn !== undefined && own.algn !== (levels[nLvl]?.algn ?? SvxAdjust.Left)) attribs.EE_PARA_JUST = own.algn;
    if (props.moDefaultTabSize && s.includes('\t')) rTarget.pDoc.SetDefaultTabulator(props.moDefaultTabSize);

    out.push(CleanParagraph({
      aText: s, nDepth: rTarget.bOutline || bBullet ? nLvl : -1, ...(rTarget.bOutline && !bBullet ? { bBulletState: false } : {}),
      ...(nNumberingStartValue !== undefined ? { nNumberingStartValue } : {}), maCharAttribs: runs, maParaAttribs: attribs as EditParaItems,
    }));
  }
  return out;
}

// --- shapes ---

/** The presentation object kind of a placeholder type on a slide (PPTShape::addShape's service names). */
function presObjKindOf(sType: string, bNotes: boolean): PresObjKind | null {
  switch (sType) {
    case 'title':
    case 'ctrTitle': return PresObjKind.Title;
    case 'subTitle': return PresObjKind.Text;
    case 'obj': return PresObjKind.Outline;
    case 'body': return bNotes ? PresObjKind.Notes : PresObjKind.Outline;
    default: return null;
  }
}

/** The presentation object kind of a slide layout's placeholder on its master page (PPTShape::addShape for a Layout). */
function layoutKindOf(sType: string): PresObjKind | null {
  switch (sType) {
    case 'title':
    case 'ctrTitle': return PresObjKind.Title;
    case 'subTitle': return PresObjKind.Text;
    case 'dt': return PresObjKind.DateTime;
    case 'ftr': return PresObjKind.Footer;
    case 'sldNum': return PresObjKind.SlideNumber;
    case 'hdr':
    case 'sldImg': return null;
    default: return PresObjKind.Outline;
  }
}

/** The kind of content a non-placeholder shape is, for `lost`. */
function lostName(e: XmlElement): string | null {
  switch (localName(e)) {
    case 'pic': return 'Pictures';
    case 'graphicFrame': {
      const uri = attr(path(e, 'graphic', 'graphicData'), 'uri') ?? '';
      if (uri.endsWith('/table')) return 'Tables';
      if (uri.endsWith('/chart')) return 'Charts';
      if (uri.endsWith('/diagram')) return 'SmartArt diagrams';
      return 'OLE objects';
    }
    case 'sp': case 'cxnSp': case 'grpSp': return 'Drawing objects';
    case 'contentPart': return 'Ink';
    default: return null;
  }
}

/** The shape contexts' context of a page's part, with the presentation's table styles (a:tblStyleLst). */
interface PageShapeContext extends ShapeImportContext { tableStyles: XmlElement | undefined }

/** The kinds of the placeholders without text. */
const EMPTY_KIND: Record<string, PresObjKind> = { pic: PresObjKind.Graphic, clipArt: PresObjKind.Graphic, chart: PresObjKind.Chart, tbl: PresObjKind.Table };

interface SlideContext {
  /** The shape contexts' context for the page's part (its relations and the package). */
  shapes: PageShapeContext;
  /** The levels of the text of other shapes (the master's otherStyle). */
  otherLevels: LevelProps[];
  layoutPhs: Placeholder[];
  masterPhs: Placeholder[];
  layoutRoot: XmlElement | undefined;
  masterRoot: XmlElement | undefined;
  bodyLevels: LevelProps[];
  titleLevels: LevelProps[];
  fonts: ThemeFonts;
  theme: ThemeColors;
  /** the notes page's relations */
  notesRels?: ShapeImportContext['rels'];
  pDoc: SdDrawDocument;
  /** the number of a slide's part, from 1 (0: none) */
  fnSlide: (sPart: string) => number;
  themeRoot: XmlElement | undefined;
  /** the shapes of the page by their id (cNvPr), the animations' targets */
  ids?: Map<string, SdrObject>;
}

/** The id of a shape (its cNvPr's). */
const shapeIdOf = (e: XmlElement): string | undefined => {
  for (const nv of treeChildren(e)) if (localName(nv).startsWith('nv')) { const c = kid(nv, 'cNvPr'); if (c) return attr(c, 'id'); }
  return undefined;
};

/** Whether a shape is a link or a button (its cNvPr's a:hlinkClick), which it is not here. */
function isLinked(e: XmlElement): boolean {
  for (const nv of treeChildren(e)) if (localName(nv).startsWith('nv')) { const h = kid(kid(nv, 'cNvPr'), 'hlinkClick'); return !!h && !/^ppaction:\/\/(media|noaction)/.test(attr(h, 'action') ?? ''); }
  return false;
}

/**
 * SlidePersist::createXShapes for a slide or notes page: its placeholders become presentation
 * objects (PPTShape::addShape); the other shapes are reported as lost.
 */
function createShapes(rPage: SdPage, root: XmlElement | undefined, cx: SlideContext, bNotes: boolean, lost: Set<string>): void {
  const tree = path(root, 'cSld', 'spTree');
  for (const e of treeChildren(tree)) {
    const n = localName(e);
    if (n === 'nvGrpSpPr' || n === 'grpSpPr' || n === 'extLst') continue;
    const ph = n === 'sp' ? placeholderOf(e) : null;
    const eKind = ph ? presObjKindOf(ph.type, bNotes) : null;
    if (isLinked(e)) lost.add('Hyperlinks on objects');
    if (!ph || eKind === null) {
      // the notes page's slide image is its own
      if (ph?.type === 'sldImg') continue;
      if (ph && ['dt', 'ftr', 'sldNum', 'hdr'].includes(ph.type)) {
        if (!ImportHeaderFooter(rPage, e, ph.type, bNotes)) {
          const pObj = createHeaderFooterShape(e, ph, cx);
          if (pObj) rPage.InsertObject(pObj);
        }
        continue;
      }
      // PPTShape::addShape: an empty picture, chart or table placeholder of the slide is an empty presentation object
      const eEmpty = ph && !bNotes ? EMPTY_KIND[ph.type] : undefined;
      if (ph && eEmpty !== undefined) {
        const aRect = xfrmRect(e) ?? xfrmRect(findPlaceholder(cx.layoutPhs, ph, false)?.sp);
        const pObj = aRect ? rPage.CreatePresObj(eEmpty, false, aRect) : null;
        if (pObj) { pObj.SetLogicRect(aRect!); const id = shapeIdOf(e); if (id) cx.ids?.set(id, pObj); }
        continue;
      }
      // (an empty media placeholder is not content)
      if (ph) continue;
      const nLost = lost.size;
      const pObj = createDrawShape(e, cx);
      if (pObj) {
        rPage.InsertObject(pObj);
        // a table or chart in the place of a placeholder is the page's presentation object
        if (n === 'graphicFrame' && pObj.mpChart && placeholderOf(e)) rPage.InsertPresObj(pObj, PresObjKind.Chart);
        if (n === 'graphicFrame' && pObj instanceof SdrTableObj && placeholderOf(e)) rPage.InsertPresObj(pObj, PresObjKind.Table);
        const id = shapeIdOf(e); if (id) cx.ids?.set(id, pObj);
      }
      else if (lost.size === nLost) { const name = lostName(e); if (name) lost.add(name); }
      continue;
    }
    if (bNotes && eKind !== PresObjKind.Notes) continue;
    const layoutPh = bNotes ? undefined : findPlaceholder(cx.layoutPhs, ph, false);
    const masterPh = bNotes ? undefined : findPlaceholder(cx.masterPhs, ph, true);
    // the position: the slide's own, else its layout placeholder's, else its master placeholder's
    const aRect = xfrmRect(e) ?? xfrmRect(layoutPh?.sp) ?? xfrmRect(masterPh?.sp);
    const bodyPr = path(e, 'txBody', 'bodyPr');
    const vert = attr(bodyPr, 'vert') ?? attr(path(layoutPh?.sp, 'txBody', 'bodyPr'), 'vert');
    const bVertical = vert === 'vert' || vert === 'eaVert' || vert === 'vert270';
    let pObj: SdrObject | null;
    if (eKind === PresObjKind.Notes) {
      pObj = rPage.GetPresObj(PresObjKind.Notes) ?? rPage.CreatePresObj(PresObjKind.Notes, false, aRect ?? rPage.GetLayoutRect());
    } else {
      pObj = rPage.CreatePresObj(eKind, bVertical, aRect ?? (eKind === PresObjKind.Title ? rPage.GetTitleRect() : rPage.GetLayoutRect()));
    }
    if (!pObj) continue;
    if (aRect && eKind !== PresObjKind.Notes) pObj.SetLogicRect(aRect);
    { const id = shapeIdOf(e); if (id) cx.ids?.set(id, pObj); }

    // the levels: the master's text styles, then the master's, the layout's and the slide's list styles
    const lst = (sp: XmlElement | undefined) => readListStyle(path(sp, 'txBody', 'lstStyle'), cx.fonts, cx.theme);
    const base = eKind === PresObjKind.Title ? cx.titleLevels : eKind === PresObjKind.Notes ? cx.otherLevels : cx.bodyLevels;
    const levels = mergeLevels(base, lst(masterPh?.sp), lst(layoutPh?.sp), lst(e));
    // the title's and subtitle's size (of the first run) and alignment (of the first paragraph) are
    // kept on the object (below): runs of that size lose nothing
    const p0 = kid(kid(e, 'txBody'), 'p');
    const sz0 = num(kid(kids(p0).find((r) => localName(r) === 'r'), 'rPr'), 'sz');
    const nKeptSize = eKind !== PresObjKind.Outline ? (sz0 !== undefined ? convertPointToMm100(sz0) : undefined) ?? levels[0]!.chars?.EE_CHAR_FONTHEIGHT : undefined;
    const nKeptAdjust = eKind !== PresObjKind.Outline ? readLevel(kid(p0, 'pPr'), cx.fonts, cx.theme).algn ?? levels[0]!.algn : undefined;
    const aKept: SdStyleItems = eKind === PresObjKind.Notes ? {} : { ...(nKeptSize !== undefined ? { EE_CHAR_FONTHEIGHT: nKeptSize } : {}), ...(nKeptAdjust !== undefined ? { EE_PARA_JUST: nKeptAdjust } : {}) };
    const aParas = readParagraphs(kid(e, 'txBody'), {
      bOutline: eKind === PresObjKind.Outline, fnStyle: (nDepth) => ({ ...presentationStyle(cx.pDoc, rPage, eKind, nDepth), ...aKept }),
      aRule: presentationStyle(cx.pDoc, rPage, eKind, 0).EE_PARA_NUMBULLET ?? SdStyleSheetPool.GetStandardNumRule(), rels: bNotes ? cx.notesRels ?? cx.shapes.rels : cx.shapes.rels, fnSlide: cx.fnSlide, pDoc: cx.pDoc,
    }, levels, cx.fonts, cx.theme, lost);
    if (aParas.every((p) => !p.aText)) {
      // an empty placeholder shows its prompt
      if (!pObj.IsEmptyPresObj()) rPage.RestoreDefaultText(pObj);
    } else {
      const eMode = eKind === PresObjKind.Outline ? OutlinerMode.OutlineObject : eKind === PresObjKind.Title ? OutlinerMode.TitleObject : OutlinerMode.TextObject;
      pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, eMode));
      pObj.SetEmptyPresObj(false);
    }
    if (eKind !== PresObjKind.Notes) pObj.SetMergedItemSet(placeholderItems(cx.shapes, [e, layoutPh?.sp, masterPh?.sp], presentationStyle(cx.pDoc, rPage, eKind, 0)));
    pObj.SetMergedItemSet(differingInsets(insetsOf(bodyPr, path(layoutPh?.sp, 'txBody', 'bodyPr'), path(masterPh?.sp, 'txBody', 'bodyPr')), presentationStyle(cx.pDoc, rPage, eKind, 0)));
    if (eKind === PresObjKind.Notes) continue;

    // the object's own items: the title's and subtitle's size and alignment (of the first
    // paragraph), and the anchor, as the slide, its layout and master give them
    const items: SdrTextItems = {};
    const anchor = attr(bodyPr, 'anchor') ?? attr(path(layoutPh?.sp, 'txBody', 'bodyPr'), 'anchor') ?? attr(path(masterPh?.sp, 'txBody', 'bodyPr'), 'anchor');
    // TextBodyProperties: DrawingML's text is anchored at the top unless a body says otherwise
    items.SDRATTR_TEXT_VERTADJUST = ANCHOR[anchor ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
    if (eKind !== PresObjKind.Outline) {
      if (nKeptAdjust !== undefined) items.EE_PARA_JUST = nKeptAdjust;
      if (nKeptSize !== undefined) items.EE_CHAR_FONTHEIGHT = nKeptSize;
    }
    // PPTShapeContext: the lines of a p:txBody are as high as PowerPoint's
    items.SDRATTR_TEXT_USEFIXEDCELLHEIGHT = true;
    pObj.SetMergedItemSet(items);
  }
}

const HEADER_FOOTER_KIND: Record<string, PresObjKind> = { dt: PresObjKind.DateTime, ftr: PresObjKind.Footer, sldNum: PresObjKind.SlideNumber, hdr: PresObjKind.Header };

/**
 * PPTShape::addShape for a page's date, footer, slide number or header placeholder: whether it is
 * one of the page's settings (IsPlaceHolderCandidate: one paragraph of one run or field without
 * formatting, on a page whose master has the placeholder), which the master's object then shows.
 */
function ImportHeaderFooter(rPage: SdPage, e: XmlElement, sType: string, bNotes: boolean): boolean {
  const txBody = kid(e, 'txBody');
  const aParagraphs = kids(txBody, 'p');
  const aRuns = kids(aParagraphs[0]).filter((x) => ['r', 'fld', 'br'].includes(localName(x)));
  // an empty one shows nothing
  if (!aRuns.length && aParagraphs.length <= 1) return true;
  if (!rPage.TRG_GetMasterPage().GetPresObj(HEADER_FOOTER_KIND[sType]!)) return false;
  if (!bNotes) {
    if (aParagraphs.length !== 1 || aRuns.length !== 1) return false;
    // ShapeHasNoVisualPropertiesOnImport
    const spPr = kid(e, 'spPr'), rPr = kid(aRuns[0], 'rPr');
    const sPrst = attr(kid(spPr, 'prstGeom'), 'prst');
    if (kid(spPr, 'custGeom') || (sPrst !== undefined && sPrst !== 'rect') || ['solidFill', 'gradFill', 'blipFill', 'pattFill'].some((k) => kid(spPr, k)) || kid(kid(spPr, 'ln'), 'solidFill') || kid(e, 'style')) return false;
    if (['solidFill', 'gradFill', 'latin', 'highlight'].some((k) => kid(rPr, k)) || ['sz', 'b', 'i', 'u', 'strike'].some((k) => attr(rPr, k) !== undefined)) return false;
    if ((kid(aParagraphs[0], 'pPr') && attr(kid(aParagraphs[0], 'pPr'), 'algn') !== undefined)) return false;
  }
  const sText = aParagraphs.map((p) => kids(p).map((x) => textOf(kid(x, 't'))).join('')).join('\n');
  const sField = localName(aRuns[0]!) === 'fld' ? attr(aRuns[0], 'type') ?? '' : '';
  const rSettings = rPage.getHeaderFooterSettings();
  switch (sType) {
    case 'dt': {
      const eDate = sField.startsWith('datetime') ? getLODateFormat(sField) : SvxDateFormat.AppDefault;
      const eTime = sField.startsWith('datetime') ? getLOTimeFormat(sField) : SvxTimeFormat.AppDefault;
      if (eDate !== SvxDateFormat.AppDefault || eTime !== SvxTimeFormat.AppDefault) rPage.setHeaderFooterSettings({ ...rSettings, mbDateTimeVisible: true, mbDateTimeIsFixed: false, meDateFormat: eDate, meTimeFormat: eTime });
      else rPage.setHeaderFooterSettings({ ...rSettings, mbDateTimeVisible: !!sText, mbDateTimeIsFixed: true, maDateTimeText: sText });
      return true;
    }
    case 'ftr': rPage.setHeaderFooterSettings({ ...rSettings, mbFooterVisible: !!sText, maFooterText: sText }); return true;
    case 'hdr': rPage.setHeaderFooterSettings({ ...rSettings, mbHeaderVisible: !!sText, maHeaderText: sText }); return true;
    default:
      if (!sField.startsWith('slidenum')) return false;
      rPage.setHeaderFooterSettings({ ...rSettings, mbSlideNumberVisible: true });
      return true;
  }
}

/** The levels of a date, footer or slide number placeholder's text: the default text's, its master's and layout's list styles. */
const headerFooterLevel = (ph: Placeholder, cx: SlideContext): LevelProps => {
  const lst = (p: Placeholder | undefined) => readListStyle(path(p?.sp, 'txBody', 'lstStyle'), cx.fonts, cx.theme);
  return mergeLevels(cx.otherLevels, lst(cx.masterPhs.find((p) => p.type === ph.type)), lst(cx.layoutPhs.find((p) => p.type === ph.type)), lst(ph))[0]!;
};
/** The style of such a placeholder's text, with the size and alignment its object keeps. */
const headerFooterStyle = (rPage: SdPage | null, l: LevelProps, cx: SlideContext): SdStyleItems =>
  ({ ...(rPage ? presentationStyle(cx.pDoc, rPage, PresObjKind.Footer, 0) : frameStyle(cx.pDoc)), EE_CHAR_FONTHEIGHT: levelSize(l), EE_PARA_JUST: l.algn ?? SvxAdjust.Left });
/** The text of a date, footer or slide number placeholder of a master page (or, without rPage, a text frame), its level's properties where they differ from the style's as its own. */
function headerFooterParagraphs(sp: XmlElement, rPage: SdPage | null, l: LevelProps, cx: SlideContext): OutlinerParagraph[] {
  return readParagraphs(kid(sp, 'txBody'), {
    bOutline: false, fnStyle: () => headerFooterStyle(rPage, l, cx), aRule: SdStyleSheetPool.GetStandardNumRule(), rels: cx.shapes.rels, fnSlide: cx.fnSlide, pDoc: cx.pDoc,
  }, Array.from({ length: 9 }, () => l), cx.fonts, cx.theme, cx.shapes.lost);
}
/** The object's own size, alignment and anchor of such a placeholder. */
function headerFooterItems(ph: Placeholder, l: LevelProps, cx: SlideContext): SdrTextItems {
  const aBodyPrs = [ph, cx.layoutPhs.find((p) => p.type === ph.type), cx.masterPhs.find((p) => p.type === ph.type)].map((p) => path(p?.sp, 'txBody', 'bodyPr'));
  const anchor = aBodyPrs.map((b) => attr(b, 'anchor')).find((v) => v !== undefined);
  return { ...insetsOf(...aBodyPrs), EE_CHAR_FONTHEIGHT: levelSize(l), EE_PARA_JUST: l.algn ?? SvxAdjust.Left, SDRATTR_TEXT_VERTADJUST: ANCHOR[anchor ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP };
}

/** A slide's date, footer or slide number that is no setting of the page: a text frame where the slide, its layout or master has it. */
function createHeaderFooterShape(e: XmlElement, ph: Placeholder, cx: SlideContext): SdrObject | null {
  const aRect = [e, cx.layoutPhs.find((p) => p.type === ph.type)?.sp, cx.masterPhs.find((p) => p.type === ph.type)?.sp].map(xfrmRect).find((r) => r);
  const l = headerFooterLevel(ph, cx);
  const aParas = headerFooterParagraphs(e, null, l, cx);
  if (!aRect || aParas.every((p) => !p.aText)) return null;
  // one with a shape of its own stays that shape
  const spPr = kid(e, 'spPr');
  const bShape = !!xfrmRect(e) && (!!kid(spPr, 'custGeom') || !!kid(spPr, 'solidFill') || !!kid(kid(spPr, 'ln'), 'solidFill') || !['rect', undefined].includes(attr(kid(spPr, 'prstGeom'), 'prst')));
  const pObj = (bShape ? ImportDrawingMLShape(cx.shapes, e) : null) ?? new SdrObject(SdrObjKind.Text, aRect);
  if (!pObj.mpShape) pObj.SetMergedItemSet(placeholderItems(cx.shapes, [e, cx.layoutPhs.find((p) => p.type === ph.type)?.sp, cx.masterPhs.find((p) => p.type === ph.type)?.sp], {}));
  pObj.maText = '';
  pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, OutlinerMode.TextObject));
  pObj.SetMergedItemSet({ ...headerFooterItems(ph, l, cx), SDRATTR_TEXT_AUTOGROWHEIGHT: false });
  return pObj;
}

/** What a master page is made of: a slide master with one of its layouts (SlidePersist of a master). */
interface MasterParts {
  aMasterPath: string; aLayoutPath: string;
  masterRoot: XmlElement; layoutRoot: XmlElement | undefined; themeRoot: XmlElement | undefined;
  theme: ThemeColors; fonts: ThemeFonts;
  masterPhs: Placeholder[]; titleLevels: LevelProps[]; bodyLevels: LevelProps[]; otherLevels: LevelProps[];
}
interface MasterPersist extends MasterParts { pPage: SdPage }

/** ClrMap (clrmapcontext.cxx): the theme's colours by the names a p:clrMap or a:overrideClrMapping gives them (bg1, tx1 …). */
function mapColors(theme: ThemeColors, rMap: XmlElement | undefined): ThemeColors {
  const out: ThemeColors = { ...theme };
  for (const k of ['bg1', 'tx1', 'bg2', 'tx2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) {
    const c = theme[attr(rMap, k) ?? ''];
    if (c) out[k] = c;
  }
  return out;
}

/** PresentationFragmentHandler::importMasterSlide for one layout: the master page, its styles, background, shapes and placeholders. */
function importMasterSlide(pDoc: SdDrawDocument, nIndex: number, m: MasterParts, shapeContext: (sPart: string, theme: ThemeColors, themeRoot?: XmlElement) => PageShapeContext, fnSlide: SlideContext['fnSlide'], lost: Set<string>): SdPage {
  const { masterRoot, layoutRoot, fonts } = m;
  // (the layout's own colour map is the whole master page's)
  const theme = mapColors(m.theme, path(layoutRoot, 'clrMapOvr', 'overrideClrMapping'));
  // the layout's name (LayoutFragmentHandler; a name that is taken gets a number)
  const sBase = attr(kid(layoutRoot, 'cSld'), 'name') || attr(kid(masterRoot, 'cSld'), 'name') || S.STR_LAYOUT_DEFAULT_NAME;
  const aNames = Array.from({ length: nIndex }, (_, i) => GetBaseLayoutName(pDoc.GetMasterSdPage(i, PageKind.Standard)!.GetLayoutName()));
  let sName = sBase;
  for (let n = 1; aNames.includes(sName); n++) sName = `${sBase} ${n}`;
  let pPage: SdPage;
  if (nIndex === 0) {
    pPage = pDoc.GetMasterSdPage(0, PageKind.Standard)!;
    RenameLayoutTemplate(pDoc, pPage.GetLayoutName(), sName);
  } else {
    pPage = SdMasterPagesAccess_insertNew(pDoc, nIndex, sName);
    pPage.SetName(sName);
  }
  for (let i = pPage.GetObjCount() - 1; i >= 0; i--) pPage.RemoveObject(i);

  const layoutPhs = placeholdersOf(layoutRoot ?? masterRoot);
  applyMasterStyles(pDoc, sName, masterRoot, layoutRoot ? layoutPhs : [], fonts, theme);
  // createBackground: the layout's, else the master's
  const aLayoutCxt = shapeContext(m.aLayoutPath, theme, m.themeRoot), aMasterCxt = shapeContext(m.aMasterPath, theme, m.themeRoot);
  const aFill = (layoutRoot ? readBackground(layoutRoot, theme, m.themeRoot, aLayoutCxt, lost) : null) ?? readBackground(masterRoot, theme, m.themeRoot, aMasterCxt, lost);
  if (aFill) pPage.getSdrPageProperties().PutItemSet(aFill);
  pPage.getSdrPageProperties().setTheme(ReadTheme(m.themeRoot));

  // createXShapes: the master's shapes (unless the layout hides them), then the layout's
  const bHideMaster = ['0', 'false'].includes(attr(layoutRoot, 'showMasterSp') ?? '');
  for (const [root, shapes, bLayout] of [[masterRoot, aMasterCxt, !layoutRoot], [layoutRoot, aLayoutCxt, true]] as const) {
    if (!root || (root === masterRoot && bHideMaster)) continue;
    const cx: SlideContext = { shapes, otherLevels: m.otherLevels, layoutPhs: layoutRoot ? layoutPhs : [], masterPhs: m.masterPhs, layoutRoot, masterRoot, bodyLevels: m.bodyLevels, titleLevels: m.titleLevels, fonts, theme, pDoc, fnSlide, themeRoot: m.themeRoot };
    for (const e of treeChildren(path(root, 'cSld', 'spTree'))) {
      const n = localName(e);
      if (n === 'nvGrpSpPr' || n === 'grpSpPr' || n === 'extLst') continue;
      const ph = n === 'sp' ? placeholderOf(e) : null;
      if (!ph) {
        const nLost = lost.size;
        const pObj = createDrawShape(e, cx);
        if (pObj) { pObj.SetLayer(pDoc.GetLayerIDBackgroundObjects()); pPage.InsertObject(pObj); }
        else if (lost.size === nLost) { const name = lostName(e); if (name) lost.add(name); }
        continue;
      }
      // (the master's placeholders only give the layout's their position and text styles)
      if (!bLayout) continue;
      const eKind = layoutKindOf(ph.type);
      if (eKind === null) continue;
      const masterPh = findPlaceholder(m.masterPhs, ph, true);
      const vert = attr(path(e, 'txBody', 'bodyPr'), 'vert');
      const aRect = xfrmRect(e) ?? xfrmRect(masterPh?.sp);
      const pObj = pPage.CreatePresObj(eKind, vert === 'vert' || vert === 'eaVert' || vert === 'vert270', aRect ?? (eKind === PresObjKind.Title ? pPage.GetTitleRect() : pPage.GetLayoutRect()));
      if (!pObj) continue;
      if (aRect) pObj.SetLogicRect(aRect);
      const aSps = [e, masterPh?.sp];
      if ((eKind === PresObjKind.Title || eKind === PresObjKind.Text || eKind === PresObjKind.Outline) && pPage.GetPresObj(eKind) === pObj) {
        // the presentation style has the first placeholder's
        const aAttr = placeholderAttr(shapes, aSps);
        const pSheet = pObj.GetStyleSheetName() ? pDoc.GetStyleSheetPool().Find(pObj.GetStyleSheetName()!, SfxStyleFamily.Page) : null;
        if (aAttr && pSheet) pSheet.PutItems({ XATTR_RECT: aAttr });
      }
      pObj.SetMergedItemSet(placeholderItems(shapes, aSps, presentationStyle(pDoc, pPage, eKind, 0)));
      pObj.SetMergedItemSet(differingInsets(insetsOf(path(e, 'txBody', 'bodyPr'), path(masterPh?.sp, 'txBody', 'bodyPr')), presentationStyle(pDoc, pPage, eKind, 0)));
      if (eKind !== PresObjKind.DateTime && eKind !== PresObjKind.Footer && eKind !== PresObjKind.SlideNumber) continue;
      const l = headerFooterLevel(ph, cx);
      pObj.SetMergedItemSet(headerFooterItems(ph, l, cx));
      // the text: the slide number's with its field; a footer's and date's is their field alone
      let aParas = eKind === PresObjKind.SlideNumber ? headerFooterParagraphs(e, pPage, l, cx) : [];
      if (!aParas.some((p) => p.aText.includes(CH_FEATURE))) {
        const pOld = pObj.GetOutlinerParaObject()!.GetParagraphs()[0]!;
        aParas = [{ ...pOld, maCharAttribs: SetAttribs(pOld.maCharAttribs, pOld.aText.length, 0, pOld.aText.length, differingItems(l.chars ?? {}, headerFooterStyle(pPage, l, cx))) }];
      }
      pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, OutlinerMode.TextObject));
    }
  }
  return pPage;
}

/** GraphicalObjectFrameContext: a graphic frame's table; null for what is not read. */
function createGraphicFrame(e: XmlElement, aRect: Rectangle, cx: SlideContext): SdrObject | null {
  // ChartGraphicDataContext: a chart has the data cached in its part
  const pChart = ImportGraphicFrameChart({ ...cx.shapes, theme: cx.theme, bPresentation: true, createDataSequence: () => null }, e);
  if (pChart) {
    if (num(kid(e, 'xfrm'), 'rot')) cx.shapes.lost.add('Rotated charts (shown unrotated)');
    const pObj = new SdrObject(SdrObjKind.OLE2, aRect);
    pObj.mpChart = pChart;
    return pObj;
  }
  const tbl = path(e, 'graphic', 'graphicData', 'tbl');
  if (!tbl) return null;
  if (num(kid(e, 'xfrm'), 'rot')) cx.shapes.lost.add('Rotated tables (shown unrotated)');
  const fmt = path(cx.themeRoot, 'themeElements', 'fmtScheme');
  const rCxt: TableImportContext = {
    theme: cx.theme, lost: cx.shapes.lost, tableStyles: cx.shapes.tableStyles,
    lineStyles: kids(kid(fmt, 'lnStyleLst')), fillStyles: kids(kid(fmt, 'fillStyleLst')),
    typeface: (s) => (s === 'minor' ? cx.fonts.minor : s === 'major' ? cx.fonts.major : resolveTypeface(s, cx.fonts)),
    text: (txBody, rStyle) => {
      // TextParagraph::getCharacterStyle: the master's text style, the table style's, the text's list style
      const { EE_CHAR_COLOR, EE_CHAR_WEIGHT, EE_CHAR_ITALIC, EE_CHAR_FONTINFO } = rStyle;
      const aStyle: LevelProps = { chars: Object.fromEntries(Object.entries({ EE_CHAR_COLOR: EE_CHAR_COLOR || undefined, EE_CHAR_WEIGHT, EE_CHAR_ITALIC, EE_CHAR_FONTINFO: EE_CHAR_FONTINFO || undefined }).filter(([, v]) => v !== undefined)) };
      const levels = mergeLevels(cx.otherLevels, Array.from({ length: 9 }, () => aStyle), readListStyle(kid(txBody, 'lstStyle'), cx.fonts, cx.theme));
      // the first level's are the cell's own items, which the paragraphs differ from
      const l0 = levels[0]!;
      let aItems: CellItems = {
        ...l0.chars, EE_CHAR_FONTHEIGHT: l0.chars?.EE_CHAR_FONTHEIGHT ?? 635, EE_CHAR_COLOR: l0.chars?.EE_CHAR_COLOR ?? null,
        EE_CHAR_WEIGHT: !!l0.chars?.EE_CHAR_WEIGHT, EE_CHAR_ITALIC: !!l0.chars?.EE_CHAR_ITALIC, EE_PARA_JUST: l0.algn ?? SvxAdjust.Left,
      };
      const aStyleItems = { ...frameStyle(cx.pDoc), ...aItems };
      const aParas = readParagraphs(txBody, {
        bOutline: false, fnStyle: () => aStyleItems, aRule: SdStyleSheetPool.GetStandardNumRule(), rels: cx.shapes.rels, fnSlide: cx.fnSlide, pDoc: cx.pDoc,
      }, levels, cx.fonts, cx.theme, cx.shapes.lost);
      const bEmpty = aParas.every((p) => !p.aText);
      // tdf#144092 For empty cells push character styles & endParaRPr to the Cell's properties
      if (bEmpty) {
        const p = kid(txBody, 'p');
        const algn = readLevel(kid(p, 'pPr'), cx.fonts, cx.theme).algn;
        aItems = { ...aItems, ...ReadTextCharacterProperties(kid(p, 'endParaRPr'), cx.theme, (x) => resolveTypeface(x, cx.fonts)), ...(algn !== undefined ? { EE_PARA_JUST: algn } : {}) };
      }
      return { pText: bEmpty && aParas.length <= 1 ? null : new OutlinerParaObject(aParas, OutlinerMode.TextObject), aItems };
    },
  };
  return ImportTable(rCxt, cx.pDoc, tbl, aRect);
}

/**
 * A slide's shape other than a placeholder (Shape::createAndInsert): the DrawingML shape contexts'
 * object, its text as paragraphs with the first paragraph's alignment and the body's anchor. A
 * rectangular text box is a text frame (TextShape), growing with its text when the body
 * says spAutoFit.
 */
function createDrawShape(e: XmlElement, cx: SlideContext): SdrObject | null {
  const pObj = ImportDrawingMLShape({ ...cx.shapes, graphicFrame: (f, r) => createGraphicFrame(f, r, cx), groupChild: (c) => { if (isLinked(c)) cx.shapes.lost.add('Hyperlinks on objects'); return createDrawShape(c, cx); } }, e);
  if (!pObj || pObj.mpGraphic || pObj.mpChart || pObj.IsGroupObject() || pObj instanceof SdrTableObj || pObj.GetObjIdentifier() === SdrObjKind.Line) return pObj;
  const txBody = kid(e, 'txBody');
  const bodyPr = kid(txBody, 'bodyPr');
  pObj.maText = '';
  // the shape style's font colour (a:fontRef) is over the master's other styles, under the shape's list style
  const fontRef = GetColor(path(e, 'style', 'fontRef'), cx.theme)?.toLowerCase();
  const levels = mergeLevels(cx.otherLevels, fontRef ? Array.from({ length: 9 }, () => ({ chars: { EE_CHAR_COLOR: fontRef } })) : undefined, readListStyle(kid(txBody, 'lstStyle'), cx.fonts, cx.theme));
  const algn = readLevel(path(txBody, 'p', 'pPr'), cx.fonts, cx.theme).algn ?? levels[0]?.algn;
  const aParas = readParagraphs(txBody, {
    bOutline: false, fnStyle: () => ({ ...frameStyle(cx.pDoc), ...(algn !== undefined ? { EE_PARA_JUST: algn } : {}) }),
    aRule: SdStyleSheetPool.GetStandardNumRule(), rels: cx.shapes.rels, fnSlide: cx.fnSlide, pDoc: cx.pDoc,
  }, levels, cx.fonts, cx.theme, cx.shapes.lost);
  if (aParas.some((p) => p.aText)) pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, OutlinerMode.TextObject));
  const items: SdrTextItems = pObj.GetOutlinerParaObject() ? { SDRATTR_TEXT_USEFIXEDCELLHEIGHT: true } : {};
  if (algn !== undefined) items.EE_PARA_JUST = algn;
  items.SDRATTR_TEXT_VERTADJUST = ANCHOR[attr(bodyPr, 'anchor') ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  Object.assign(items, insetsOf(bodyPr), textFrameItems(bodyPr));
  const bTxBox = attr(path(e, 'nvSpPr', 'cNvSpPr'), 'txBox') === '1' || attr(path(e, 'nvSpPr', 'cNvSpPr'), 'txBox') === 'true';
  const sh = pObj.mpShape;
  if (bTxBox && sh && (sh.m_sType === 'ooxml-rect' || sh.m_sType === 'rectangle')) {
    // a text frame of its own
    const pText = new SdrObject(SdrObjKind.Text, pObj.GetLogicRect());
    pText.SetName(pObj.GetName());
    pText.SetTitle(pObj.GetTitle());
    pText.SetDescription(pObj.GetDescription());
    pText.SetVisible(pObj.IsVisible());
    const pOPO = pObj.GetOutlinerParaObject();
    if (pOPO) pText.SetOutlinerParaObject(pOPO);
    const bGrow = !!kid(bodyPr, 'spAutoFit');
    const { m_sType: _t, m_nRotate, m_bFlipH: _h, m_bFlipV: _v, m_eTextVertAdjust: _a, m_aAdjust: _d, ...aAttr } = sh;
    if (m_nRotate) items.SDRATTR_ROTATEANGLE = ((m_nRotate % 360) + 360) % 360;
    if (HasShapeAttr(aAttr)) items.XATTR_RECT = RectOf(aAttr);
    pText.SetMergedItemSet({ ...items, SDRATTR_TEXT_AUTOGROWHEIGHT: bGrow, ...(bGrow ? { SDRATTR_TEXT_MINFRAMEHEIGHT: 0 } : {}) });
    return pText;
  }
  items.SDRATTR_TEXT_AUTOGROWHEIGHT = false;
  pObj.SetMergedItemSet(items);
  return pObj;
}

/**
 * A slide's or master's background (SlideFragmentHandler's p:bg, SlidePersist::createBackground):
 * p:bgPr's fill, or p:bgRef's background fill style of the theme (idx 1001 and up, its phClr the
 * reference's colour). Solid, gradient and picture fills; a pattern is lost. null for none.
 */
function readBackground(root: XmlElement | undefined, theme: ThemeColors, themeRoot: XmlElement | undefined, rCxt: Pick<ShapeImportContext, 'bytes' | 'rels'>, lost: Set<string>): SdrPageFillItems | null {
  const bg = path(root, 'cSld', 'bg');
  if (!bg) return null;
  let fill: XmlElement | undefined;
  let aTheme = theme;
  const pr = kid(bg, 'bgPr');
  if (pr) fill = childElements(pr).find((e) => /Fill$/.test(localName(e)));
  else {
    const ref = kid(bg, 'bgRef');
    const nIdx = Number(attr(ref, 'idx') ?? 0);
    const lst = nIdx >= 1001 ? kids(path(themeRoot, 'themeElements', 'fmtScheme', 'bgFillStyleLst')) : nIdx >= 1 ? kids(path(themeRoot, 'themeElements', 'fmtScheme', 'fillStyleLst')) : [];
    fill = lst[nIdx >= 1001 ? nIdx - 1001 : nIdx - 1];
    const sPh = GetColor(ref, theme);
    if (sPh) aTheme = { ...theme, phClr: sPh };
  }
  switch (fill ? localName(fill) : '') {
    case '': case 'noFill': return null;
    case 'solidFill': {
      const c = GetColor(fill, aTheme);
      return c ? { XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: c.toLowerCase() } : null;
    }
    case 'gradFill': {
      const g = ImportGradFill(fill!, aTheme);
      if (g) return { XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: g };
      break;
    }
    case 'blipFill': {
      const rid = attr(findDeep(fill, 'blip'), 'r:embed');
      const rel = rid ? rCxt.rels.get(rid) : undefined;
      const data = rel && !rel.external ? rCxt.bytes(rel.target) : undefined;
      if (data) {
        const ext = /\.([a-z0-9]+)$/i.exec(rel!.target)?.[1]?.toLowerCase() ?? '';
        const bTile = !!kid(fill, 'tile');
        return { XATTR_FILLSTYLE: FillStyle.BITMAP, XATTR_FILLBITMAP: { maData: data, maMimeType: MIME_BY_EXT[ext] ?? 'image/png' }, XATTR_FILLBMP_TILE: bTile, XATTR_FILLBMP_STRETCH: !bTile };
      }
      break;
    }
  }
  lost.add('Slide backgrounds');
  return null;
}

// --- the document ---

/** bRepairPackage: the MediaDescriptor's RepairPackage, which reads a broken package's entries from their local headers. */
export async function ImportPPTX(bytes: Uint8Array, bRepairPackage = false): Promise<ImportPPTXResult> {
  // An encrypted document is an OLE compound file, not a zip; so is the binary PowerPoint format.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) throw new Error('This presentation is password-protected or in the old binary PowerPoint format (.ppt), which cannot be opened yet.');
  let files = await readZip(bytes, bRepairPackage);
  if ([...files.keys()].some((n) => n.includes('\\'))) {
    if (!bRepairPackage) throw new BrokenPackageError('Invalid part names in the package');
    files = new Map([...files].map(([k, v]) => [k.replace(/\\/g, '/'), v]));
  }
  const pkg = new OoxPackage(files);
  const lost = new Set<string>();

  // the main part: the package's officeDocument relationship, usually ppt/presentation.xml
  const aMainPath = pkg.getFragmentPathFromFirstType('', 'officeDocument') || 'ppt/presentation.xml';
  const presentation = pkg.getRoot(aMainPath);
  if (!presentation || localName(presentation) !== 'presentation') throw new Error('This file has no presentation part, so it is not a PowerPoint presentation.');
  const aMainType = pkg.getContentType(aMainPath);
  const bTemplate = MAIN_TEMPLATE.includes(aMainType);
  if (MAIN_MACRO.includes(aMainType) || pkg.hasRelationOfType(aMainPath, 'vbaProject')) lost.add('Macros');

  // OOXMLDocumentPropertiesImporter
  const aDocProps = new SfxDocumentMetaData();
  const props = (t: string) => { const p = pkg.getFragmentPathFromFirstType('', t); return p ? pkg.getRoot(p) : undefined; };
  const core = props('core-properties'), app = props('extended-properties'), custom = props('custom-properties');
  if (core) ReadCoreProperties(aDocProps, core);
  if (app) ReadAppProperties(aDocProps, app);
  if (custom) ReadCustomProperties(aDocProps, custom);

  const pDoc = new SdDrawDocument();
  pDoc.CreateFirstPages();
  pDoc.StopWorkStartupDelay();
  // set by the document shell for a PowerPoint document (docshel4.cxx's ConvertFrom)
  pDoc.SetSummationOfParagraphs();
  pDoc.SetDefaultTabulator(2540);
  const pMaster = pDoc.GetMasterSdPage(0, PageKind.Standard)!;
  const pFirst = pDoc.GetSdPage(0, PageKind.Standard)!;

  // the slide size (p:sldSz)
  const sldSz = kid(presentation, 'sldSz');
  const cx = num(sldSz, 'cx'), cy = num(sldSz, 'cy');
  if (cx && cy) {
    const aSize = new Size(convertEmuToHmm(cx), convertEmuToHmm(cy));
    if (aSize.Width() !== pFirst.GetWidth() || aSize.Height() !== pFirst.GetHeight()) {
      // a slide size of its own: the master's presentation objects are made again for it
      for (const p of [pMaster, pFirst]) p.SetSize(aSize);
      for (let i = pMaster.GetObjCount() - 1; i >= 0; i--) pMaster.RemoveObject(i);
      pFirst.SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE, true, true);
    }
  }

  // the masters: a master page for every layout of every slide master (PresentationFragmentHandler::importMasterSlides)
  const bytesOf = (p: string): Uint8Array | undefined => files.get(p.replace(/^\//, ''));
  const aSchemes = new Map<XmlElement | undefined, FormatScheme>();
  const formatScheme = (themeRoot: XmlElement | undefined): FormatScheme => { let f = aSchemes.get(themeRoot); if (!f) aSchemes.set(themeRoot, f = ReadFormatScheme(themeRoot)); return f; };
  const shapeContext = (sPart: string, theme: ThemeColors, themeRoot?: XmlElement): PageShapeContext => ({ theme, bytes: bytesOf, rels: pkg.getRelations(sPart), lost, bObjectAttributes: true, bUprightFill: true, fmtScheme: formatScheme(themeRoot), tableStyles });
  // the table styles (TableStyleListFragmentHandler)
  const tableStyles = pkg.getRoot(pkg.getFragmentPathFromFirstType(aMainPath, 'tableStyles'));
  const slideIds = kids(kid(presentation, 'sldIdLst'), 'sldId');
  const aSlidePaths = slideIds.map((sld) => pkg.getFragmentPathFromRelId(aMainPath, attr(sld, 'r:id') ?? '')).filter((p) => p && pkg.getRoot(p));
  const fnSlide = (sPart: string): number => aSlidePaths.indexOf(sPart) + 1;
  const aMasterPages: MasterPersist[] = [];
  for (const m of kids(kid(presentation, 'sldMasterIdLst'), 'sldMasterId')) {
    const aMasterPath = pkg.getFragmentPathFromRelId(aMainPath, attr(m, 'r:id') ?? '');
    const masterRoot = aMasterPath ? pkg.getRoot(aMasterPath) : undefined;
    if (!masterRoot) continue;
    const themeRoot = pkg.getRoot(pkg.getFragmentPathFromFirstType(aMasterPath, 'theme'));
    const theme = mapColors(ReadThemeColors(themeRoot), kid(masterRoot, 'clrMap')), fonts = readThemeFonts(themeRoot);
    const tx = kid(masterRoot, 'txStyles');
    const aShared = {
      aMasterPath, masterRoot, themeRoot, theme, fonts, masterPhs: placeholdersOf(masterRoot),
      titleLevels: readListStyle(kid(tx, 'titleStyle'), fonts, theme), bodyLevels: readListStyle(kid(tx, 'bodyStyle'), fonts, theme), otherLevels: mergeLevels(readListStyle(kid(presentation, 'defaultTextStyle'), fonts, theme), readListStyle(kid(tx, 'otherStyle'), fonts, theme)),
    };
    // (the layouts in the order the master lists them)
    const aLayoutPaths = kids(kid(masterRoot, 'sldLayoutIdLst'), 'sldLayoutId').map((l) => pkg.getFragmentPathFromRelId(aMasterPath, attr(l, 'r:id') ?? '')).filter((x) => x);
    // a master without layouts still is one
    for (const aLayoutPath of aLayoutPaths.length ? aLayoutPaths : ['']) {
      const layoutRoot = aLayoutPath ? pkg.getRoot(aLayoutPath) : undefined;
      const pPage = importMasterSlide(pDoc, aMasterPages.length, { ...aShared, aLayoutPath, layoutRoot }, shapeContext, fnSlide, lost);
      aMasterPages.push({ ...aShared, aLayoutPath, layoutRoot, pPage });
    }
  }

  // the slides (PresentationFragmentHandler::finalizeImport, importSlide)
  let pPrev: SdPage | null = null;
  let nSlide = 0;
  for (const sld of slideIds) {
    const aSlidePath = pkg.getFragmentPathFromRelId(aMainPath, attr(sld, 'r:id') ?? '');
    const slide = aSlidePath ? pkg.getRoot(aSlidePath) : undefined;
    if (!slide) continue;
    const aLayoutPath = pkg.getFragmentPathFromFirstType(aSlidePath, 'slideLayout');
    const layoutRoot = aLayoutPath ? pkg.getRoot(aLayoutPath) : undefined;
    const aSlideMaster = aLayoutPath ? pkg.getFragmentPathFromFirstType(aLayoutPath, 'slideMaster') : '';
    const pMasterPersist = aMasterPages.find((m) => m.aMasterPath === aSlideMaster && m.aLayoutPath === aLayoutPath) ?? aMasterPages.find((m) => m.aMasterPath === aSlideMaster) ?? aMasterPages[0];
    const { masterRoot, themeRoot, masterPhs, titleLevels, bodyLevels, otherLevels } = pMasterPersist ?? { masterRoot: undefined, themeRoot: undefined, masterPhs: [], titleLevels: [], bodyLevels: [], otherLevels: [] };
    const theme = mapColors(pMasterPersist?.theme ?? {}, path(slide, 'clrMapOvr', 'overrideClrMapping') ?? path(layoutRoot, 'clrMapOvr', 'overrideClrMapping')), fonts = pMasterPersist?.fonts ?? readThemeFonts(undefined);
    // LayoutFragmentHandler: the layout's type (ST_SlideLayoutType, "cust" when not given)
    const eLayout = getLayoutFromValueToken(attr(layoutRoot, 'type') ?? 'cust');
    const pPage = nSlide === 0 ? pFirst : KeepMasterObjects(pDoc, () => pDoc.GetSdPage(pDoc.CreatePage(pPrev!, PageKind.Standard, '', '', eLayout, AutoLayout.AUTOLAYOUT_NOTES, true, true), PageKind.Standard)!);
    const pNotes = pDoc.GetSdPage(nSlide, PageKind.Notes);
    if (pMasterPersist) for (const p of [pPage, pNotes]) p?.SetPresentationLayout(GetBaseLayoutName(pMasterPersist.pPage.GetLayoutName()));
    // nothing of the header and footer shows but what the slide's placeholders say
    for (const p of [pPage, pNotes]) p?.setHeaderFooterSettings({ ...DefaultHeaderFooterSettings, mbHeaderVisible: false, mbFooterVisible: false, mbDateTimeVisible: false, mbSlideNumberVisible: false });
    if (attr(slide, 'showMasterSp') === '0' || attr(slide, 'showMasterSp') === 'false') pPage.SetMasterObjectsVisible(false);
    // importSlide: setting the layout adds its presentation objects, then every shape is removed
    // and the slide's own are created
    KeepMasterObjects(pDoc, () => pPage.SetAutoLayout(eLayout, true));
    for (let i = pPage.GetObjCount() - 1; i >= 0; i--) pPage.RemoveObject(i);

    const sName = attr(kid(slide, 'cSld'), 'name');
    if (sName) {
      pPage.SetName(sName);
      pDoc.GetSdPage(nSlide, PageKind.Notes)?.SetName(sName);
    }
    if (attr(slide, 'show') === '0' || attr(slide, 'show') === 'false') pPage.SetExcluded(true);
    // SlideTransitionContext: the slide's transition and its advance
    const xTransition = FindTransitionElement(slide);
    const rTransition = xTransition ? ImportSlideTransition(xTransition) : null;
    if (rTransition) {
      pPage.setTransitionType(rTransition.mnTransitionType);
      pPage.setTransitionSubtype(rTransition.mnTransitionSubType);
      pPage.setTransitionDirection(rTransition.mbTransitionDirectionNormal);
      pPage.setTransitionFadeColor(rTransition.mnTransitionFadeColor);
      if (rTransition.mfTransitionDurationInSeconds >= 0) pPage.setTransitionDuration(rTransition.mfTransitionDurationInSeconds);
      if (rTransition.mnAdvanceTime !== -1) {
        pPage.SetTime(Math.trunc(rTransition.mnAdvanceTime / 1000));
        pPage.SetPresChange(PresChange.Auto);
      }
      if (rTransition.mbSound) lost.add('Slide transition sounds');
    }
    // the slide's background (its layout's and master's are the master page's)
    const aFill = readBackground(slide, theme, themeRoot, shapeContext(aSlidePath, theme), lost);
    if (aFill) pPage.getSdrPageProperties().PutItemSet(aFill);
    if (pkg.hasRelationOfType(aSlidePath, 'comments')) lost.add('Comments');

    const cxt: SlideContext = { shapes: shapeContext(aSlidePath, theme, themeRoot), otherLevels, layoutPhs: placeholdersOf(layoutRoot), masterPhs, layoutRoot, masterRoot, bodyLevels, titleLevels, fonts, theme, ids: new Map(), pDoc, fnSlide, themeRoot };
    createShapes(pPage, slide, cxt, false, lost);
    // SlideTimingContext: the slide's custom animation, its targets the shapes read
    const timing = kid(slide, 'timing');
    if (timing) {
      let nMissing = 0;
      const xRoot = ImportTiming(timing, { lost, fnColor: (el) => GetColor(el, theme), fnShape: (id) => { const o = cxt.ids!.get(id) ?? null; if (!o) nMissing++; return o; } });
      if (nMissing) lost.add('Animations of objects not imported');
      if (xRoot) pPage.setAnimationNode(xRoot);
    }

    // the notes page
    const aNotesPath = pkg.getFragmentPathFromFirstType(aSlidePath, 'notesSlide');
    if (aNotesPath && pNotes) {
      const aNotesContext = { ...cxt, shapes: shapeContext(aNotesPath, theme, themeRoot), notesRels: pkg.getRelations(aNotesPath), ids: undefined };
      createShapes(pNotes, pkg.getRoot(aNotesPath), aNotesContext, true, lost);
      const aNotesMaster = pkg.getFragmentPathFromFirstType(aNotesPath, 'notesMaster');
      if (aNotesMaster && treeChildren(path(pkg.getRoot(aNotesMaster), 'cSld', 'spTree')).some((e) => ['sp', 'pic', 'cxnSp', 'graphicFrame', 'grpSp'].includes(localName(e)) && !placeholderOf(e))) lost.add('Objects on the notes master');
    }
    pPrev = pPage;
    nSlide++;
  }

  // CustomShowListContext and importCustomSlideShow: the custom shows, their slides by relation
  const aShows = kids(kid(presentation, 'custShowLst'), 'custShow').map((e) => ({
    sId: attr(e, 'id') ?? '',
    pShow: new SdCustomShow(attr(e, 'name') ?? '', kids(kid(e, 'sldLst'), 'sld').flatMap((x) => {
      const n = aSlidePaths.indexOf(pkg.getFragmentPathFromRelId(aMainPath, attr(x, 'r:id') ?? ''));
      return n < 0 ? [] : [pDoc.GetSdPage(n, PageKind.Standard)!];
    })),
  }));
  // PresPropsFragmentHandler: the slide show's settings
  const aPresPropsPath = pkg.getFragmentPathFromFirstType(aMainPath, 'presProps');
  const showPr = kid(aPresPropsPath ? pkg.getRoot(aPresPropsPath) : undefined, 'showPr');
  const rSettings = pDoc.getPresentationSettings();
  const bool = (v: string | undefined, b: boolean) => (v === undefined ? b : v === '1' || v === 'true');
  rSettings.mbEndless = bool(attr(showPr, 'loop'), false);
  rSettings.mbManual = !bool(attr(showPr, 'useTimings'), true);
  // (the show by its id; upstream takes the id as an index)
  const nShow = aShows.findIndex((x) => x.sId === attr(kid(showPr, 'custShow'), 'id'));
  pDoc.SetCustomShowList(aShows.map((x) => x.pShow), nShow);
  const nStart = Number(attr(kid(showPr, 'sldRg'), 'st'));
  if (nShow >= 0) { rSettings.mbCustomShow = true; rSettings.mbAll = false; } else if (nStart > 1 && nStart <= nSlide) {
    rSettings.maPresPage = pDoc.GetSdPage(nStart - 1, PageKind.Standard)!.GetName();
    rSettings.mbAll = false;
  }
  pDoc.UnselectAllPages();
  if (nSlide) pDoc.SetSelected(pFirst, true);

  const sh = new DrawDocShell(pDoc);
  sh.m_xDocProps = aDocProps;
  // the undo of building the document is not the user's
  sh.GetUndoManager().Clear();
  sh.SetUnmodified();
  return { doc: sh, lost: [...lost], template: bTemplate };
}
