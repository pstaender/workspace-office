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
// and anchor; a text box (txBox) without fill and line becomes a text frame growing with its text
// when its body says spAutoFit. The slides' custom animations (p:timing) are read by the time
// node contexts (timenodelistcontext.ts), their targets the shapes of the ids; their transitions
// (p:transition) by slidetransition.ts. The layout's background, else the master's, is the master
// page's.
// Reduced: the import runs on parsed XML trees instead of SAX contexts, onto the ported sd model; the
// notes master is LibreOffice's own. Tables are table objects (drawingml/table), a table placeholder's
// the page's table object; groups are group objects (drawingml/shapegroupcontext.ts); charts are
// chart objects with the data cached in their parts (drawingml/chart). An empty picture,
// chart or table placeholder is an empty presentation object. Not imported, and reported through `lost`:
// diagrams, OLE and media objects, fills and lines of a master's
// placeholders, pattern backgrounds, transition sounds, sounds and media in animations,
// comments, custom shows, macros, hyperlinks, fields of unknown types (their text is kept), the character formatting
// the edit engine's items do not keep (superscript, highlighting, gradient fills) and the line
// spacing the presentation styles do not give. A run's font, size, weight, posture, underline,
// strikeout and colour where they differ from its level's, and a paragraph's own alignment, are
// kept as the paragraph's attributes (the title's and subtitle's font size, alignment and anchor on
// the object).
import { BrokenPackageError, readZip } from '../../../package/source/zipapi/zip.ts';
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { ReadAppProperties, ReadCoreProperties, ReadCustomProperties } from '../docprop/docprophandler.ts';
import { GetColor, ReadThemeColors, type ThemeColors } from '../drawingml/color.ts';
import { localName, OoxPackage } from '../core/relations.ts';
import { RecodeBullet } from '../../../unotools/source/misc/fontcvt.ts';
import { SfxDocumentMetaData } from '../../../sfx2/source/doc/SfxDocumentMetaData.ts';
import { Point, Rectangle, Size } from '../../../tools/source/generic/gen.ts';
import { SdDrawDocument } from '../../../sd/source/core/drawdoc.ts';
import { DefaultHeaderFooterSettings, type SdPage } from '../../../sd/source/core/sdpage.ts';
import { SfxStyleFamily, type SdStyleItems, type SvxNumberFormat } from '../../../sd/source/core/stlpool.ts';
import { DrawDocShell } from '../../../sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../../sd/inc/pres.ts';
import * as S from '../../../sd/inc/strings.ts';
import { AutoLayout } from '../../../include/xmloff/autolayout.ts';
import { CleanParagraph, OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../../editeng/source/outliner/outlobj.ts';
import { ExpandAttribs, InsertField, SetAttribs, type CharAttribList, type EditCharItems } from '../../../editeng/source/editeng/ContentNode.ts';
import { CH_FEATURE, SvxDateFormat, SvxTimeFormat } from '../../../editeng/source/items/flditem.ts';
import { CreateTextFields, getLODateFormat, getLOTimeFormat } from '../drawingml/textfield.ts';
import { SdMasterPagesAccess_insertNew } from '../../../sd/source/ui/unoidl/unomodel.ts';
import { GetBaseLayoutName, KeepMasterObjects } from '../../../sd/source/core/drawdoc3.ts';
import { RenameLayoutTemplate } from '../../../sd/source/core/drawdoc4.ts';
import { FillStyle, SdrObject, SdrObjKind, SdrTextVertAdjust, SvxAdjust, type SdrPageFillItems, type SdrTextItems } from '../../../svx/source/svdraw/svdobj.ts';
import { findDeep, ImportShape as ImportDrawingMLShape, type ShapeImportContext } from '../drawingml/shape.ts';
import { ImportGradFill } from '../drawingml/fillproperties.ts';
import { ImportGraphicFrameChart } from '../drawingml/chart/chartspacefragment.ts';
import { ImportTable, type TableImportContext } from '../drawingml/table/tableproperties.ts';
import { SdrTableObj } from '../../../svx/source/table/svdotable.ts';
import type { CellItems } from '../../../svx/source/table/tabledesign.ts';
import { MIME_BY_EXT } from '../../../xmloff/source/core/xmluconv.ts';
import { ImportTiming } from './timenodelistcontext.ts';
import { FindTransitionElement, ImportSlideTransition } from './slidetransition.ts';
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

/** A level of a list style (a:lvlNpPr, or a paragraph's a:pPr): what the presentation styles keep. */
interface LevelProps { sz?: number; font?: string; algn?: SvxAdjust; bold?: boolean; italic?: boolean; color?: string; spcBef?: number; marL?: number; indent?: number; bullet?: string | null; buSzPct?: number }

/** TextParagraphPropertiesContext, as far as kept: a level's (or a paragraph's) properties. */
function readLevel(p: XmlElement | undefined, fonts: ThemeFonts, theme: ThemeColors): LevelProps {
  const out: LevelProps = {};
  if (!p) return out;
  const algn = attr(p, 'algn');
  if (algn && ADJUST[algn] !== undefined) out.algn = ADJUST[algn];
  const marL = num(p, 'marL'), indent = num(p, 'indent');
  if (marL !== undefined) out.marL = convertEmuToHmm(marL);
  if (indent !== undefined) out.indent = convertEmuToHmm(indent);
  const pts = num(path(p, 'spcBef', 'spcPts'), 'val');
  if (pts !== undefined) out.spcBef = convertPointToMm100(pts);
  if (kid(p, 'buNone')) out.bullet = null;
  const buChar = attr(kid(p, 'buChar'), 'char');
  if (buChar !== undefined) out.bullet = RecodeBullet(buChar);
  else if (kid(p, 'buAutoNum')) out.bullet = '•';
  const pct = num(kid(p, 'buSzPct'), 'val');
  if (pct !== undefined) out.buSzPct = Math.round(pct / 1000);
  const r = kid(p, 'defRPr');
  if (r) {
    const sz = num(r, 'sz');
    if (sz !== undefined) out.sz = convertPointToMm100(sz);
    const font = resolveTypeface(attr(kid(r, 'latin'), 'typeface'), fonts);
    if (font) out.font = font;
    if (attr(r, 'b') !== undefined) out.bold = attr(r, 'b') === '1' || attr(r, 'b') === 'true';
    if (attr(r, 'i') !== undefined) out.italic = attr(r, 'i') === '1' || attr(r, 'i') === 'true';
    const color = GetColor(kid(r, 'solidFill'), theme);
    if (color) out.color = color;
  }
  return out;
}

/** TextListStyle::apply: a list style's levels (a:lstStyle, p:titleStyle, p:bodyStyle …), the later ones winning. */
function readListStyle(e: XmlElement | undefined, fonts: ThemeFonts, theme: ThemeColors): LevelProps[] {
  const out: LevelProps[] = [];
  for (let i = 0; i < 9; i++) out.push(readLevel(kid(e, `lvl${i + 1}pPr`), fonts, theme));
  return out;
}
const mergeLevels = (...lists: (LevelProps[] | undefined)[]): LevelProps[] =>
  Array.from({ length: 9 }, (_, i) => Object.assign({}, ...lists.map((l) => l?.[i] ?? {})) as LevelProps);

/** The presentation style items of a level. */
function styleItems(l: LevelProps): SdStyleItems {
  const s: SdStyleItems = {};
  if (l.font) s.EE_CHAR_FONTINFO = l.font;
  if (l.sz !== undefined) s.EE_CHAR_FONTHEIGHT = l.sz;
  if (l.bold !== undefined) s.EE_CHAR_WEIGHT = l.bold;
  if (l.italic !== undefined) s.EE_CHAR_ITALIC = l.italic;
  if (l.color) s.EE_CHAR_COLOR = l.color;
  if (l.algn !== undefined) s.EE_PARA_JUST = l.algn;
  if (l.spcBef !== undefined) s.EE_PARA_ULSPACE_UPPER = l.spcBef;
  return s;
}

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
  put(S.STR_LAYOUT_TITLE, titleItems);
  // the subtitle takes the body's first level, centred as PowerPoint's title layouts place it
  const subtitle = styleItems(sub[0]!);
  delete subtitle.EE_PARA_ULSPACE_UPPER;
  const subtitleAnchor = anchorOf(subtitleLayoutPh, bodyPh);
  if (subtitleLayoutPh) subtitle.SDRATTR_TEXT_VERTADJUST = ANCHOR[subtitleAnchor ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  put(S.STR_LAYOUT_SUBTITLE, subtitle);

  // the outline's levels, and their bullets on the first level's style (the SvxNumBulletItem)
  const bodyPr = path(bodyPh?.sp, 'txBody', 'bodyPr');
  const aBullets: SvxNumberFormat[] = [];
  const prev = pPool.GetResolvedItems(pPool.Find(`${sPrefix}${S.STR_LAYOUT_OUTLINE} 1`, SfxStyleFamily.Page)).EE_PARA_NUMBULLET ?? [];
  body.forEach((l, i) => {
    const items = styleItems(l);
    if (i === 0) {
      const anchor = anchorOf(bodyLayoutPh, bodyPh);
      if (anchor && ANCHOR[anchor] !== undefined) items.SDRATTR_TEXT_VERTADJUST = ANCHOR[anchor];
      if (kid(path(bodyLayoutPh?.sp, 'txBody', 'bodyPr'), 'normAutofit') ?? kid(bodyPr, 'normAutofit')) items.SDRATTR_TEXT_FITTOSIZE_AUTOFIT = true;
    }
    put(`${S.STR_LAYOUT_OUTLINE} ${i + 1}`, items);
    const d = prev[i];
    aBullets.push({
      cBullet: l.bullet === null ? '' : l.bullet ?? d?.cBullet ?? '•',
      nBulletRelSize: l.buSzPct ?? 100,
      nAbsLSpace: l.marL ?? d?.nAbsLSpace ?? 0,
      nFirstLineOffset: l.indent ?? d?.nFirstLineOffset ?? 0,
    });
  });
  put(`${S.STR_LAYOUT_OUTLINE} 1`, { EE_PARA_NUMBULLET: aBullets });
  put(S.STR_LAYOUT_NOTES, styleItems(notes[0]!));
}

// --- text bodies ---

/**
 * TextCharacterPropertiesContext, as far as kept: a run's character properties (a:rPr) as the
 * edit engine's items, those the presentation styles (the run's level) give left out.
 */
function runItems(r: XmlElement | undefined, level: LevelProps, fonts: ThemeFonts, theme: ThemeColors): EditCharItems {
  const out: EditCharItems = {};
  if (!r) return out;
  const on = (n: string) => { const v = attr(r, n); return v === '1' || v === 'true'; };
  if (attr(r, 'b') !== undefined && on('b') !== !!level.bold) out.EE_CHAR_WEIGHT = on('b');
  if (attr(r, 'i') !== undefined && on('i') !== !!level.italic) out.EE_CHAR_ITALIC = on('i');
  if ((attr(r, 'u') ?? 'none') !== 'none') out.EE_CHAR_UNDERLINE = true;
  if ((attr(r, 'strike') ?? 'noStrike') !== 'noStrike') out.EE_CHAR_STRIKEOUT = true;
  const sz = num(r, 'sz');
  if (sz !== undefined && (level.sz === undefined || Math.abs(convertPointToMm100(sz) - level.sz) > 2)) out.EE_CHAR_FONTHEIGHT = convertPointToMm100(sz);
  const font = resolveTypeface(attr(kid(r, 'latin'), 'typeface'), fonts);
  if (font && font !== level.font) out.EE_CHAR_FONTINFO = font;
  const color = GetColor(kid(r, 'solidFill'), theme);
  if (color && color.toLowerCase() !== (level.color ?? '#000000').toLowerCase()) out.EE_CHAR_COLOR = color.toLowerCase();
  return out;
}

/** What a run's formatting has that neither the presentation styles nor the edit engine's items keep. */
function runFormattingLost(r: XmlElement | undefined): boolean {
  if (!r) return false;
  return !!num(r, 'baseline') || !!kid(r, 'highlight') || !!kid(r, 'gradFill');
}

/**
 * TextBody and TextParagraph: a text body's paragraphs, each a:br starting a new paragraph of the
 * same level (as the ODF import does with line breaks); in an outline, the level and whether
 * the paragraph has its bullet. Where a level differs from the object's presentation style (rStyle:
 * a layout's second body placeholder) the paragraphs carry the difference.
 */
function readParagraphs(txBody: XmlElement | undefined, bOutline: boolean, levels: LevelProps[], fonts: ThemeFonts, theme: ThemeColors, lost: Set<string>, rStyle: LevelProps[] = levels): OutlinerParagraph[] {
  const out: OutlinerParagraph[] = [];
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const nLvl = Math.min(8, Math.max(0, num(pPr, 'lvl') ?? 0));
    const level = levels[nLvl] ?? {};
    const own = readLevel(pPr, fonts, theme);
    const bBullet = own.bullet !== undefined ? own.bullet !== null : level.bullet !== null;
    // the paragraph's own adjustment where its level's differs
    const style = rStyle[nLvl] ?? {};
    const algn = own.algn ?? level.algn;
    const maParaAttribs = algn !== undefined && algn !== (style.algn ?? SvxAdjust.Left) ? { EE_PARA_JUST: algn } : undefined;
    const base: EditCharItems = {
      ...(level.sz !== undefined && level.sz !== style.sz ? { EE_CHAR_FONTHEIGHT: level.sz } : {}), ...(level.font && level.font !== style.font ? { EE_CHAR_FONTINFO: level.font } : {}),
      ...(!!level.bold !== !!style.bold ? { EE_CHAR_WEIGHT: !!level.bold } : {}), ...(!!level.italic !== !!style.italic ? { EE_CHAR_ITALIC: !!level.italic } : {}),
      ...(level.color && level.color !== style.color ? { EE_CHAR_COLOR: level.color.toLowerCase() } : {}),
    };
    let runs: CharAttribList = [];
    const push = (aText: string) => {
      if (Object.keys(base).length && aText) runs = runs.reduce((l, a) => SetAttribs(l, aText.length, a.nStart, a.nEnd, a.aItems), SetAttribs([], aText.length, 0, aText.length, base));
      out.push(CleanParagraph({ aText, nDepth: bOutline ? nLvl : -1, ...(bOutline && !bBullet ? { bBulletState: false } : {}), maCharAttribs: runs, maParaAttribs }));
      runs = [];
    };
    let s = '';
    for (const r of kids(p)) {
      const n = localName(r);
      if (n === 'r' || n === 'fld') {
        const t = textOf(kid(r, 't'));
        const rPr = kid(r, 'rPr');
        // TextField::insertAt: the field's type makes one or two fields (a date and a time)
        const aFields = n === 'fld' ? CreateTextFields(attr(r, 'type') ?? '') : [];
        aFields.forEach((pField, i) => {
          if (i) { runs = ExpandAttribs(runs, s.length, s.length, 1, {}); s += ' '; }
          runs = InsertField(runs, s.length, s.length, pField, runItems(rPr, level, fonts, theme));
          s += CH_FEATURE;
        });
        if (aFields.length) continue;
        if (t) runs = SetAttribs(ExpandAttribs(runs, s.length, s.length, t.length, {}), s.length + t.length, s.length, s.length + t.length, runItems(rPr, level, fonts, theme));
        s += t;
        if (n === 'fld' && t) lost.add('Fields');
        if (runFormattingLost(rPr)) lost.add('Text formatting');
        if (kid(rPr, 'hlinkClick')) lost.add('Hyperlinks');
      } else if (n === 'br') { push(s); s = ''; }
    }
    push(s);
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
  bodyLevels: LevelProps[]; outlineLevels: LevelProps[];
  titleLevels: LevelProps[];
  fonts: ThemeFonts;
  theme: ThemeColors;
  doc: SdDrawDocument;
  themeRoot: XmlElement | undefined;
  /** the shapes of the page by their id (cNvPr), the animations' targets */
  ids?: Map<string, SdrObject>;
}

/** The id of a shape (its cNvPr's). */
const shapeIdOf = (e: XmlElement): string | undefined => {
  for (const nv of treeChildren(e)) if (localName(nv).startsWith('nv')) { const c = kid(nv, 'cNvPr'); if (c) return attr(c, 'id'); }
  return undefined;
};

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
      if (ph || bNotes) { const name = ph ? null : lostName(e); if (name) lost.add(name); continue; }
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
    const base = eKind === PresObjKind.Title ? cx.titleLevels : cx.bodyLevels;
    const levels = mergeLevels(base, lst(masterPh?.sp), lst(layoutPh?.sp), lst(e));
    // the title's and subtitle's size (of the first run) is kept on the object (below): runs of that size lose nothing
    const p0 = kid(kid(e, 'txBody'), 'p');
    const sz0 = num(kid(kids(p0).find((r) => localName(r) === 'r'), 'rPr'), 'sz');
    const nKeptSize = eKind !== PresObjKind.Outline && sz0 !== undefined ? convertPointToMm100(sz0) : undefined;
    const aParas = readParagraphs(kid(e, 'txBody'), eKind === PresObjKind.Outline, nKeptSize === undefined ? levels : levels.map((l) => ({ ...l, sz: nKeptSize })), cx.fonts, cx.theme, lost, eKind === PresObjKind.Outline ? cx.outlineLevels : undefined);
    if (aParas.every((p) => !p.aText)) {
      // an empty placeholder shows its prompt
      if (!pObj.IsEmptyPresObj()) rPage.RestoreDefaultText(pObj);
    } else {
      const eMode = eKind === PresObjKind.Outline ? OutlinerMode.OutlineObject : eKind === PresObjKind.Title ? OutlinerMode.TitleObject : OutlinerMode.TextObject;
      pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, eMode));
      pObj.SetEmptyPresObj(false);
    }
    if (eKind === PresObjKind.Notes) continue;

    // the object's own items: the title's and subtitle's size and alignment (of the first
    // paragraph), and the anchor, as the slide, its layout and master give them
    const items: SdrTextItems = {};
    const anchor = attr(bodyPr, 'anchor') ?? attr(path(layoutPh?.sp, 'txBody', 'bodyPr'), 'anchor') ?? attr(path(masterPh?.sp, 'txBody', 'bodyPr'), 'anchor');
    // TextBodyProperties: DrawingML's text is anchored at the top unless a body says otherwise
    items.SDRATTR_TEXT_VERTADJUST = ANCHOR[anchor ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
    if (eKind !== PresObjKind.Outline) {
      const own = readLevel(kid(p0, 'pPr'), cx.fonts, cx.theme);
      const algn = own.algn ?? levels[0]!.algn;
      if (algn !== undefined) items.EE_PARA_JUST = algn;
      const nSize = nKeptSize ?? levels[0]!.sz;
      if (nSize !== undefined) items.EE_CHAR_FONTHEIGHT = nSize;
    }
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
/** A level's font, weight, posture and colour as character items. */
const levelItems = (l: LevelProps): EditCharItems => ({ ...(l.font ? { EE_CHAR_FONTINFO: l.font } : {}), ...(l.bold ? { EE_CHAR_WEIGHT: true } : {}), ...(l.italic ? { EE_CHAR_ITALIC: true } : {}), ...(l.color ? { EE_CHAR_COLOR: l.color.toLowerCase() } : {}) });
/** The text of a date, footer or slide number placeholder, its level's character properties as its runs' own. */
function headerFooterParagraphs(sp: XmlElement, l: LevelProps, cx: SlideContext): OutlinerParagraph[] {
  const base = levelItems(l);
  return readParagraphs(kid(sp, 'txBody'), false, [], cx.fonts, cx.theme, cx.shapes.lost).map((p) => {
    let runs = SetAttribs([], p.aText.length, 0, p.aText.length, base);
    for (const a of p.maCharAttribs ?? []) runs = SetAttribs(runs, p.aText.length, a.nStart, a.nEnd, a.aItems);
    return CleanParagraph({ ...p, maCharAttribs: runs });
  });
}
/** The object's own size, alignment and anchor of such a placeholder. */
function headerFooterItems(ph: Placeholder, l: LevelProps, cx: SlideContext): SdrTextItems {
  const anchor = [ph, cx.layoutPhs.find((p) => p.type === ph.type), cx.masterPhs.find((p) => p.type === ph.type)].map((p) => attr(path(p?.sp, 'txBody', 'bodyPr'), 'anchor')).find((v) => v !== undefined);
  return { EE_CHAR_FONTHEIGHT: l.sz ?? 635, EE_PARA_JUST: l.algn ?? SvxAdjust.Left, SDRATTR_TEXT_VERTADJUST: ANCHOR[anchor ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP };
}

/** A slide's date, footer or slide number that is no setting of the page: a text frame where the slide, its layout or master has it. */
function createHeaderFooterShape(e: XmlElement, ph: Placeholder, cx: SlideContext): SdrObject | null {
  const aRect = [e, cx.layoutPhs.find((p) => p.type === ph.type)?.sp, cx.masterPhs.find((p) => p.type === ph.type)?.sp].map(xfrmRect).find((r) => r);
  const l = headerFooterLevel(ph, cx);
  const aParas = headerFooterParagraphs(e, l, cx);
  if (!aRect || aParas.every((p) => !p.aText)) return null;
  // one with a shape of its own stays that shape
  const spPr = kid(e, 'spPr');
  const bShape = !!xfrmRect(e) && (!!kid(spPr, 'custGeom') || !!kid(spPr, 'solidFill') || !!kid(kid(spPr, 'ln'), 'solidFill') || !['rect', undefined].includes(attr(kid(spPr, 'prstGeom'), 'prst')));
  const pObj = (bShape ? ImportDrawingMLShape(cx.shapes, e) : null) ?? new SdrObject(SdrObjKind.Text, aRect);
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
function importMasterSlide(pDoc: SdDrawDocument, nIndex: number, m: MasterParts, shapeContext: (sPart: string, theme: ThemeColors) => PageShapeContext, lost: Set<string>): SdPage {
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
  const aLayoutCxt = shapeContext(m.aLayoutPath, theme), aMasterCxt = shapeContext(m.aMasterPath, theme);
  const aFill = (layoutRoot ? readBackground(layoutRoot, theme, m.themeRoot, aLayoutCxt, lost) : null) ?? readBackground(masterRoot, theme, m.themeRoot, aMasterCxt, lost);
  if (aFill) pPage.getSdrPageProperties().PutItemSet(aFill);

  // createXShapes: the master's shapes (unless the layout hides them), then the layout's
  const bHideMaster = ['0', 'false'].includes(attr(layoutRoot, 'showMasterSp') ?? '');
  for (const [root, shapes, bLayout] of [[masterRoot, aMasterCxt, !layoutRoot], [layoutRoot, aLayoutCxt, true]] as const) {
    if (!root || (root === masterRoot && bHideMaster)) continue;
    const cx: SlideContext = { shapes, otherLevels: m.otherLevels, layoutPhs: layoutRoot ? layoutPhs : [], masterPhs: m.masterPhs, layoutRoot, masterRoot, bodyLevels: m.bodyLevels, outlineLevels: m.bodyLevels, titleLevels: m.titleLevels, fonts, theme, doc: pDoc, themeRoot: m.themeRoot };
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
      const spPr = kid(e, 'spPr') ?? undefined, masterSpPr = kid(masterPh?.sp, 'spPr');
      if ([spPr, masterSpPr].some((x) => ['solidFill', 'gradFill', 'blipFill', 'pattFill'].some((k) => kid(x, k)) || kid(kid(x, 'ln'), 'solidFill'))) lost.add('Fills and lines of placeholders');
      if (eKind !== PresObjKind.DateTime && eKind !== PresObjKind.Footer && eKind !== PresObjKind.SlideNumber) continue;
      const l = headerFooterLevel(ph, cx);
      pObj.SetMergedItemSet(headerFooterItems(ph, l, cx));
      // the text: the slide number's with its field; a footer's and date's is their field alone
      let aParas = eKind === PresObjKind.SlideNumber ? headerFooterParagraphs(e, l, cx) : [];
      if (!aParas.some((p) => p.aText.includes(CH_FEATURE))) {
        const pOld = pObj.GetOutlinerParaObject()!.GetParagraphs()[0]!;
        aParas = [{ ...pOld, maCharAttribs: SetAttribs(pOld.maCharAttribs, pOld.aText.length, 0, pOld.aText.length, levelItems(l)) }];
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
      const aStyle: LevelProps = {
        ...(rStyle.EE_CHAR_COLOR ? { color: rStyle.EE_CHAR_COLOR } : {}), ...(rStyle.EE_CHAR_WEIGHT !== undefined ? { bold: rStyle.EE_CHAR_WEIGHT } : {}),
        ...(rStyle.EE_CHAR_ITALIC !== undefined ? { italic: rStyle.EE_CHAR_ITALIC } : {}), ...(rStyle.EE_CHAR_FONTINFO ? { font: rStyle.EE_CHAR_FONTINFO } : {}),
      };
      const levels = mergeLevels(cx.otherLevels, Array.from({ length: 9 }, () => aStyle), readListStyle(kid(txBody, 'lstStyle'), cx.fonts, cx.theme));
      // the first level's are the cell's own items, which the paragraphs differ from
      const l0 = levels[0]!;
      const aParas = readParagraphs(txBody, false, levels, cx.fonts, cx.theme, cx.shapes.lost, Array.from({ length: 9 }, () => l0));
      const bEmpty = aParas.every((p) => !p.aText);
      const aItems: CellItems = {
        EE_CHAR_FONTHEIGHT: l0.sz ?? 635, EE_CHAR_COLOR: l0.color?.toLowerCase() ?? null, EE_CHAR_WEIGHT: !!l0.bold, EE_CHAR_ITALIC: !!l0.italic,
        ...(l0.font ? { EE_CHAR_FONTINFO: l0.font } : {}), EE_PARA_JUST: l0.algn ?? SvxAdjust.Left,
      };
      // tdf#144092 For empty cells push character styles & endParaRPr to the Cell's properties
      if (bEmpty) {
        const p = kid(txBody, 'p');
        Object.assign(aItems, runItems(kid(p, 'endParaRPr'), l0, cx.fonts, cx.theme));
        const algn = readLevel(kid(p, 'pPr'), cx.fonts, cx.theme).algn;
        if (algn !== undefined) aItems.EE_PARA_JUST = algn;
      }
      return { pText: bEmpty && aParas.length <= 1 ? null : new OutlinerParaObject(aParas, OutlinerMode.TextObject), aItems };
    },
  };
  return ImportTable(rCxt, cx.doc, tbl, aRect);
}

/**
 * A slide's shape other than a placeholder (Shape::createAndInsert): the DrawingML shape contexts'
 * object, its text as paragraphs with the first paragraph's alignment and the body's anchor. A
 * text box without fill and line is a text frame (TextShape), growing with its text when the body
 * says spAutoFit.
 */
function createDrawShape(e: XmlElement, cx: SlideContext): SdrObject | null {
  const pObj = ImportDrawingMLShape({ ...cx.shapes, graphicFrame: (f, r) => createGraphicFrame(f, r, cx), groupChild: (c) => createDrawShape(c, cx) }, e);
  if (!pObj || pObj.mpGraphic || pObj.mpChart || pObj.IsGroupObject() || pObj instanceof SdrTableObj || pObj.GetObjIdentifier() === SdrObjKind.Line) return pObj;
  const txBody = kid(e, 'txBody');
  const bodyPr = kid(txBody, 'bodyPr');
  pObj.maText = '';
  // (what the shape's own list style gives, its paragraphs carry)
  const levels = mergeLevels(cx.otherLevels, readListStyle(kid(txBody, 'lstStyle'), cx.fonts, cx.theme));
  const aParas = readParagraphs(txBody, false, levels, cx.fonts, cx.theme, cx.shapes.lost, cx.otherLevels);
  if (aParas.some((p) => p.aText)) pObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, OutlinerMode.TextObject));
  const items: SdrTextItems = {};
  const algn = readLevel(path(txBody, 'p', 'pPr'), cx.fonts, cx.theme).algn ?? levels[0]?.algn;
  if (algn !== undefined) items.EE_PARA_JUST = algn;
  items.SDRATTR_TEXT_VERTADJUST = ANCHOR[attr(bodyPr, 'anchor') ?? 't'] ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  const bTxBox = attr(path(e, 'nvSpPr', 'cNvSpPr'), 'txBox') === '1' || attr(path(e, 'nvSpPr', 'cNvSpPr'), 'txBox') === 'true';
  const sh = pObj.mpShape;
  if (bTxBox && sh && !sh.m_aFill && !sh.m_aLine && !sh.m_nRotate && (sh.m_sType === 'ooxml-rect' || sh.m_sType === 'rectangle')) {
    // a text frame of its own
    const pText = new SdrObject(SdrObjKind.Text, pObj.GetLogicRect());
    pText.SetName(pObj.GetName());
    pText.SetTitle(pObj.GetTitle());
    pText.SetDescription(pObj.GetDescription());
    pText.SetVisible(pObj.IsVisible());
    const pOPO = pObj.GetOutlinerParaObject();
    if (pOPO) pText.SetOutlinerParaObject(pOPO);
    const bGrow = !!kid(bodyPr, 'spAutoFit');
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
  if (kid(presentation, 'custShowLst') && kids(kid(presentation, 'custShowLst')).length) lost.add('Custom slide shows');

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
  // the table styles (TableStyleListFragmentHandler)
  const tableStyles = pkg.getRoot(pkg.getFragmentPathFromFirstType(aMainPath, 'tableStyles'));
  const shapeContext = (sPart: string, theme: ThemeColors): PageShapeContext => ({ theme, bytes: bytesOf, rels: pkg.getRelations(sPart), lost, tableStyles });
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
      titleLevels: readListStyle(kid(tx, 'titleStyle'), fonts, theme), bodyLevels: readListStyle(kid(tx, 'bodyStyle'), fonts, theme), otherLevels: readListStyle(kid(tx, 'otherStyle'), fonts, theme),
    };
    // (the layouts in the order the master lists them)
    const aLayoutPaths = kids(kid(masterRoot, 'sldLayoutIdLst'), 'sldLayoutId').map((l) => pkg.getFragmentPathFromRelId(aMasterPath, attr(l, 'r:id') ?? '')).filter((x) => x);
    // a master without layouts still is one
    for (const aLayoutPath of aLayoutPaths.length ? aLayoutPaths : ['']) {
      const layoutRoot = aLayoutPath ? pkg.getRoot(aLayoutPath) : undefined;
      const pPage = importMasterSlide(pDoc, aMasterPages.length, { ...aShared, aLayoutPath, layoutRoot }, shapeContext, lost);
      aMasterPages.push({ ...aShared, aLayoutPath, layoutRoot, pPage });
    }
  }

  // the slides (PresentationFragmentHandler::finalizeImport, importSlide)
  const slideIds = kids(kid(presentation, 'sldIdLst'), 'sldId');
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

    const layoutPhs = placeholdersOf(layoutRoot);
    const outlineLevels = outlineLevelsOf(bodyLevels, masterPhs, pMasterPersist?.layoutRoot ? placeholdersOf(pMasterPersist.layoutRoot) : [], fonts, theme);
    const cxt: SlideContext = { shapes: shapeContext(aSlidePath, theme), otherLevels, layoutPhs, masterPhs, layoutRoot, masterRoot, bodyLevels, outlineLevels, titleLevels, fonts, theme, doc: pDoc, themeRoot, ids: new Map() };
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
    if (aNotesPath && pNotes) createShapes(pNotes, pkg.getRoot(aNotesPath), cxt, true, lost);
    pPrev = pPage;
    nSlide++;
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
