// SPDX-License-Identifier: MPL-2.0
// @upstream sw/source/filter/ww8/docxexport.cxx reduced
// @upstream sw/source/filter/ww8/docxattributeoutput.cxx reduced
// @upstream sw/source/filter/ww8/docxsdrexport.cxx reduced
// @upstream sw/source/filter/ww8/docxtableexport.cxx reduced
// @upstream sw/source/filter/ww8/wrtw8nds.cxx partial
// Writes the model as WordprocessingML. Reduced: styles carry the attributes the model has;
// tables are written on a grid computed from their rows' relative widths; text frames become
// DrawingML text boxes; tables of contents are their current text; page styles become sections
// (headers and footers per page style, columns, page number restarts) and sections with columns
// continuous section breaks. Tracked changes, comments, footnotes and endnotes are written; fields
// other than page number, page count, date and time are not in the model.
import { SwFootnoteNum, type SwEndNoteInfo } from '../../../inc/ftninfo.ts';
import { WriteLineArrow } from '../../../../oox/source/drawingml/lineproperties.ts';
import { GetExpand, RefFieldFormat, ReferencesSubtype } from '../../core/fields/reffld.ts';
import { DocInfoExpandImpl, GetContent, SwDocInfoSubType, SwDocStatSubType } from '../../core/fields/docufld.ts';
import type { MarkBase } from '../../core/doc/docbm.ts';
import { SwPosition } from '../../../inc/pam.ts';
import { ExportOMML } from '../../../../starmath/source/ooxmlexport.ts';
import { ExportGradFill } from '../../../../oox/source/drawingml/fillproperties.ts';
import { WriteCustGeom } from '../../../../oox/source/drawingml/customshapegeometry.ts';
import { ShapePaths } from '../../core/view/paint.ts';
import { writeZip } from '../../../../package/source/zipapi/zip.ts';
import { GraphicDrawMode } from '../../../../drawinglayer/source/primitive2d/graphicprimitivehelper2d.ts';
import type { SvxHyphenZoneItem, SwGrfAttr } from '../../../inc/hintids.ts';
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { writeAppProperties, writeCoreProperties, writeCustomProperties } from '../../../../oox/source/core/xmlfilterbase.ts';
import { GetGeneratorString } from '../../../../unotools/source/config/docinfohelper.ts';
import type { SwDoc } from '../../../inc/doc.ts';
import type { SwTextNode } from '../../../inc/ndtxt.ts';
import type { SwNode, SwSectionNode, SwTableNode } from '../../../inc/node.ts';
import { SwStartNodeType } from '../../../inc/ndtyp.ts';
import { CH_TXTATR_BREAKWORD, ExpandFieldmark, ODF_FORMCHECKBOX, ODF_FORMCHECKBOX_RESULT, ODF_FORMDROPDOWN, ODF_FORMDROPDOWN_LISTENTRY, ODF_FORMDROPDOWN_RESULT, POOL_DEFAULTS, type SvxBorderLine, type SwAttrSet, type SwCharAttrSet, type SwField, type SwCropGrf, type SwFlyCnt, type SwRedlineData } from '../../../inc/hintids.ts';
import type { SwFormat } from '../../../inc/format.ts';
import { HoriOrientation, RelOrientation, VertOrientation, WrapTextMode, type SdrShape, type SwFlyFrameFormat, type SwMirrorGrf } from '../../../inc/frmfmt.ts';
import { GetCustomShapeContent, GetOOXMLPresetGeometry } from '../../../../svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import type { SwFormatCol } from '../../../inc/fmtclds.ts';
import type { SwPageDesc } from '../../../inc/pagedesc.ts';
import type { SwNumRule } from '../../../inc/numrule.ts';
import { NumberingType } from '../../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { ExpandSeq, GetSeqNumbers, SwGetSetExpType, UpdateExpFields } from '../../core/fields/expfld.ts';
import type { SwTOXMark } from '../../../inc/tox.ts';
import { TOXTypes, ToxAuthorityField } from '../../../inc/toxe.ts';
import { GetTextTOXMarks } from '../../core/doc/doctxm.ts';
import { ConditionalExpandAuthIdentifier, ExpandCitation } from '../../../inc/authfld.ts';
import { MAXLEVEL } from '../../../inc/numrule.ts';

const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DOC_NS = `xmlns:w="${NS_W}" xmlns:r="${NS_R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word" mc:Ignorable="w14"`;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Twips to EMU: 635 EMU per twip. */
const emu = (t: number) => Math.round(t * 635);
const attr = (k: string, v: string | number) => ` w:${k}="${escapeXml(String(v))}"`;
const color = (c: string) => c.replace(/^#/, '').toUpperCase();

/** MSWordStyles::GetWWId: Writer pool styles to Word's built-in style ids and names. */
function wordStyle(name: string): { id: string; name: string } {
  const h = /^Heading (\d)$/.exec(name);
  if (h) return { id: `Heading${h[1]}`, name: `heading ${h[1]}` };
  const toc = /^Contents (\d+)$/.exec(name);
  if (toc) return { id: `TOC${toc[1]}`, name: `toc ${toc[1]}` };
  const map: Record<string, [string, string]> = {
    Standard: ['Normal', 'Normal'], 'Text Body': ['BodyText', 'Body Text'], Footnote: ['FootnoteText', 'footnote text'], Endnote: ['EndnoteText', 'endnote text'],
    Header: ['Header', 'header'], Footer: ['Footer', 'footer'], Title: ['Title', 'Title'], Subtitle: ['Subtitle', 'Subtitle'], Quotations: ['Quote', 'Quote'],
    'Contents Heading': ['TOCHeading', 'TOC Heading'], 'Default Character Style': ['DefaultParagraphFont', 'Default Paragraph Font'],
  };
  const m = map[name];
  return m ? { id: m[0], name: m[1] } : { id: name.replace(/[^A-Za-z0-9]/g, '') || 'Style', name };
}

/** DocxAttributeOutput's lcl_ConvertNumberingType; ARABIC_ZERO3 to 5 are CUSTOM_FMT. */
const NUM_FMT: Partial<Record<NumberingType, string>> = {
  [NumberingType.CHARS_UPPER_LETTER]: 'upperLetter', [NumberingType.CHARS_UPPER_LETTER_N]: 'upperLetter',
  [NumberingType.CHARS_LOWER_LETTER]: 'lowerLetter', [NumberingType.CHARS_LOWER_LETTER_N]: 'lowerLetter',
  [NumberingType.ROMAN_UPPER]: 'upperRoman', [NumberingType.ROMAN_LOWER]: 'lowerRoman', [NumberingType.ARABIC]: 'decimal',
  [NumberingType.BITMAP]: 'bullet', [NumberingType.CHAR_SPECIAL]: 'bullet',
  [NumberingType.CHARS_HEBREW]: 'hebrew2', [NumberingType.NUMBER_HEBREW]: 'hebrew1', [NumberingType.NUMBER_NONE]: 'none',
  [NumberingType.FULLWIDTH_ARABIC]: 'decimalFullWidth', [NumberingType.TIAN_GAN_ZH]: 'ideographTraditional',
  [NumberingType.DI_ZI_ZH]: 'ideographZodiac', [NumberingType.NUMBER_LOWER_ZH]: 'taiwaneseCountingThousand',
  [NumberingType.NUMBER_UPPER_ZH_TW]: 'ideographLegalTraditional', [NumberingType.NUMBER_UPPER_ZH]: 'chineseLegalSimplified',
  [NumberingType.NUMBER_TRADITIONAL_JA]: 'japaneseLegal', [NumberingType.AIU_FULLWIDTH_JA]: 'aiueoFullWidth',
  [NumberingType.AIU_HALFWIDTH_JA]: 'aiueo', [NumberingType.IROHA_FULLWIDTH_JA]: 'iroha', [NumberingType.IROHA_HALFWIDTH_JA]: 'irohaFullWidth',
  [NumberingType.HANGUL_SYLLABLE_KO]: 'ganada', [NumberingType.HANGUL_JAMO_KO]: 'chosung', [NumberingType.NUMBER_HANGUL_KO]: 'koreanCounting',
  [NumberingType.NUMBER_LEGAL_KO]: 'koreanLegal', [NumberingType.NUMBER_DIGITAL_KO]: 'koreanDigital', [NumberingType.NUMBER_DIGITAL2_KO]: 'koreanDigital2',
  [NumberingType.CIRCLE_NUMBER]: 'decimalEnclosedCircle', [NumberingType.CHARS_ARABIC]: 'arabicAlpha', [NumberingType.CHARS_ARABIC_ABJAD]: 'arabicAbjad',
  [NumberingType.CHARS_THAI]: 'thaiLetters', [NumberingType.CHARS_PERSIAN]: 'hindiVowels', [NumberingType.CHARS_NEPALI]: 'hindiVowels',
  [NumberingType.CHARS_CYRILLIC_UPPER_LETTER_RU]: 'russianUpper', [NumberingType.CHARS_CYRILLIC_UPPER_LETTER_N_RU]: 'russianUpper',
  [NumberingType.CHARS_CYRILLIC_LOWER_LETTER_RU]: 'russianLower', [NumberingType.CHARS_CYRILLIC_LOWER_LETTER_N_RU]: 'russianLower',
  [NumberingType.TEXT_NUMBER]: 'ordinal', [NumberingType.TEXT_CARDINAL]: 'cardinalText', [NumberingType.TEXT_ORDINAL]: 'ordinalText',
  [NumberingType.SYMBOL_CHICAGO]: 'chicago', [NumberingType.ARABIC_ZERO]: 'decimalZero',
};
const CUSTOM_FMT: Partial<Record<NumberingType, string>> = {
  [NumberingType.ARABIC_ZERO3]: '001, 002, 003, ...', [NumberingType.ARABIC_ZERO4]: '0001, 0002, 0003, ...', [NumberingType.ARABIC_ZERO5]: '00001, 00002, 00003, ...',
};
/** DocxAttributeOutput::NumberingLevel's w:numFmt: a custom format in w14's mc:AlternateContent, with a decimal fallback. */
const numFmtXml = (t: NumberingType): string => {
  const custom = CUSTOM_FMT[t];
  if (custom) return `<mc:AlternateContent><mc:Choice Requires="w14"><w:numFmt${attr('val', 'custom')}${attr('format', custom)}/></mc:Choice><mc:Fallback><w:numFmt${attr('val', 'decimal')}/></mc:Fallback></mc:AlternateContent>`;
  return `<w:numFmt${attr('val', NUM_FMT[t] ?? 'decimal')}/>`;
};

/** DocxAttributeOutput's run properties for a set of character attributes. */
function rPrXml(s: SwCharAttrSet, charStyle?: string): string {
  let o = charStyle ? `<w:rStyle${attr('val', charStyle)}/>` : '';
  if (s.RES_CHRATR_FONT) o += `<w:rFonts${attr('ascii', s.RES_CHRATR_FONT)}${attr('hAnsi', s.RES_CHRATR_FONT)}${attr('cs', s.RES_CHRATR_FONT)}/>`;
  if (s.RES_CHRATR_WEIGHT !== undefined) o += s.RES_CHRATR_WEIGHT ? '<w:b/><w:bCs/>' : '<w:b w:val="false"/><w:bCs w:val="false"/>';
  if (s.RES_CHRATR_POSTURE !== undefined) o += s.RES_CHRATR_POSTURE ? '<w:i/><w:iCs/>' : '<w:i w:val="false"/><w:iCs w:val="false"/>';
  // DocxAttributeOutput::CharCaseMap (Capitalize and Lowercase have no DOCX form).
  if (s.RES_CHRATR_CASEMAP === 'uppercase') o += '<w:caps/>';
  else if (s.RES_CHRATR_CASEMAP === 'smallcaps') o += '<w:smallCaps/>';
  else if (s.RES_CHRATR_CASEMAP) o += '<w:caps w:val="false"/><w:smallCaps w:val="false"/>';
  if (s.RES_CHRATR_CROSSEDOUT !== undefined) o += s.RES_CHRATR_CROSSEDOUT ? '<w:strike/>' : '<w:strike w:val="false"/>';
  if (s.RES_CHRATR_CONTOUR !== undefined) o += s.RES_CHRATR_CONTOUR ? '<w:outline/>' : '<w:outline w:val="false"/>';
  if (s.RES_CHRATR_SHADOWED !== undefined) o += s.RES_CHRATR_SHADOWED ? '<w:shadow/>' : '<w:shadow w:val="false"/>';
  // DocxAttributeOutput::CharHidden
  if (s.RES_CHRATR_HIDDEN !== undefined) o += s.RES_CHRATR_HIDDEN ? '<w:vanish/>' : '<w:vanish w:val="false"/>';
  if (s.RES_CHRATR_COLOR !== undefined) o += `<w:color${attr('val', s.RES_CHRATR_COLOR ? color(s.RES_CHRATR_COLOR) : 'auto')}/>`;
  if (s.RES_CHRATR_FONTSIZE !== undefined) { const hp = Math.round(s.RES_CHRATR_FONTSIZE / 10); o += `<w:sz${attr('val', hp)}/><w:szCs${attr('val', hp)}/>`; }
  if (s.RES_CHRATR_UNDERLINE !== undefined) o += `<w:u${attr('val', { none: 'none', single: 'single', double: 'double', dotted: 'dotted', dash: 'dash', wave: 'wave' }[s.RES_CHRATR_UNDERLINE])}/>`;
  if (s.RES_CHRATR_BOX) o += `<w:bdr w:val="single"${attr('sz', Math.max(2, Math.round((s.RES_CHRATR_BOX.width * 8) / 20)))} w:space="0"${attr('color', color(s.RES_CHRATR_BOX.color))}/>`;
  if (s.RES_CHRATR_BACKGROUND) o += `<w:shd w:val="clear" w:color="auto"${attr('fill', color(s.RES_CHRATR_BACKGROUND))}/>`;
  if (s.RES_CHRATR_ESCAPEMENT) o += `<w:vertAlign${attr('val', s.RES_CHRATR_ESCAPEMENT > 0 ? 'superscript' : 'subscript')}/>`;
  if (s.RES_CHRATR_LANGUAGE) o += `<w:lang${attr('val', s.RES_CHRATR_LANGUAGE === 'zxx' ? 'zxx' : s.RES_CHRATR_LANGUAGE)}/>`;
  return o ? `<w:rPr>${o}</w:rPr>` : '';
}

const borderXml = (tag: string, b: SvxBorderLine | null | undefined, space = 0) =>
  b ? `<w:${tag} w:val="single"${attr('sz', Math.max(2, Math.round((b.width * 8) / 20)))}${attr('space', Math.round(space / 20))}${attr('color', color(b.color))}/>` : `<w:${tag} w:val="nil"/>`;

/**
 * DocxExport::WriteSettings: automatic hyphenation is a document setting in Word and a paragraph
 * one in Writer, so it is on, and paragraphs without it suppress it; its details come from the
 * default paragraph style, else Text Body.
 */
function hyphenationSettings(doc: SwDoc): string {
  let o = '<w:autoHyphenation w:val="true"/>';
  const std = doc.FindTextFormatCollByName('Standard');
  const coll = std?.m_aSet.RES_PARATR_HYPHENZONE ? std : doc.FindTextFormatCollByName('Text Body');
  const hz = coll?.m_aSet.RES_PARATR_HYPHENZONE;
  if (hz?.nMaxHyphens) o += `<w:consecutiveHyphenLimit w:val="${hz.nMaxHyphens}"/>`;
  // export 0, if hyphenation zone is not defined (otherwise it would be the default 360 twips)
  o += `<w:hyphenationZone w:val="${hz?.nTextHyphenZone ?? 0}"/>`;
  if (hz?.bNoCapsHyphenation) o += '<w:doNotHyphenateCaps/>';
  return o;
}

/** DocxAttributeOutput's paragraph properties (without style, numbering and section). */
function pPrInner(s: SwAttrSet): string {
  let o = '';
  if (s.RES_KEEP) o += '<w:keepNext/>';
  if (s.RES_BREAK === 'page-before') o += '<w:pageBreakBefore/>';
  if (s.RES_PARATR_WIDOWS !== undefined || s.RES_PARATR_ORPHANS !== undefined) o += (s.RES_PARATR_WIDOWS ?? 2) > 1 ? '<w:widowControl/>' : '<w:widowControl w:val="false"/>';
  if (s.RES_LINENUMBER) o += `<w:suppressLineNumbers w:val="${!s.RES_LINENUMBER.bCount}"/>`;
  const box = s.RES_BOX;
  if (box) o += `<w:pBdr>${box.top ? borderXml('top', box.top, box.padding) : ''}${box.left ? borderXml('left', box.left, box.padding) : ''}${box.bottom ? borderXml('bottom', box.bottom, box.padding) : ''}${box.right ? borderXml('right', box.right, box.padding) : ''}</w:pBdr>`;
  if (s.RES_BACKGROUND) o += `<w:shd w:val="clear" w:color="auto"${attr('fill', color(s.RES_BACKGROUND))}/>`;
  if (s.RES_PARATR_TABSTOP?.length) {
    o += `<w:tabs>${s.RES_PARATR_TABSTOP.map((t) => `<w:tab${attr('val', t.adjust === 'decimal' ? 'decimal' : t.adjust === 'center' ? 'center' : t.adjust === 'right' ? 'right' : 'left')}${t.fill === '.' ? ' w:leader="dot"' : t.fill === '-' ? ' w:leader="hyphen"' : t.fill === '_' ? ' w:leader="underscore"' : ''}${attr('pos', t.pos)}/>`).join('')}</w:tabs>`;
  }
  // DocxAttributeOutput::ParaHyphenZone
  if (s.RES_PARATR_HYPHENZONE) o += `<w:suppressAutoHyphens w:val="${!s.RES_PARATR_HYPHENZONE.bHyphen}"/>`;
  const ul = s.RES_UL_SPACE, ls = s.RES_PARATR_LINESPACING;
  if (ul || ls) {
    let sp = '';
    if (ul) sp += attr('before', ul.upper) + attr('after', ul.lower);
    if (ls) sp += ls.rule === 'proportional' ? attr('line', Math.round((ls.value * 240) / 100)) + attr('lineRule', 'auto') : attr('line', ls.value) + attr('lineRule', ls.rule === 'fix' ? 'exact' : 'atLeast');
    o += `<w:spacing${sp}/>`;
  }
  const lr = s.RES_LR_SPACE;
  if (lr) o += `<w:ind${attr('left', lr.left)}${attr('right', lr.right)}${lr.firstLine < 0 ? attr('hanging', -lr.firstLine) : attr('firstLine', lr.firstLine)}/>`;
  if (ul?.context) o += '<w:contextualSpacing/>';
  const bidi = s.RES_FRAMEDIR === 'rl-tb';
  if (s.RES_FRAMEDIR) o += bidi ? '<w:bidi/>' : '<w:bidi w:val="0"/>';
  // Word mirrors left and right in right-to-left paragraphs.
  if (s.RES_PARATR_ADJUST) o += `<w:jc${attr('val', { left: bidi ? 'right' : 'left', right: bidi ? 'left' : 'right', center: 'center', block: 'both' }[s.RES_PARATR_ADJUST])}/>`;
  return o;
}

const charOnly = (s: SwAttrSet): SwCharAttrSet => Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith('RES_CHRATR_'))) as SwCharAttrSet;

/** The table's columns: every distinct cell edge over all rows, in twips of the table width. */
function tableGrid(t: SwTableNode, width: number): { grid: number[]; rows: { edges: number[] }[] } {
  const rows = t.m_pTable.GetTabLines().map((line) => {
    const total = line.m_aBoxes.reduce((a, b) => a + b.m_aAttrs.width, 0) || 1;
    let x = 0;
    const edges = [0];
    for (const b of line.m_aBoxes) { x += (b.m_aAttrs.width / total) * width; edges.push(Math.round(x)); }
    return { edges };
  });
  const all = [...new Set(rows.flatMap((r) => r.edges))].sort((a, b) => a - b);
  // Edges closer than 20 twips are one.
  const merged: number[] = [];
  for (const e of all) if (!merged.length || e - merged[merged.length - 1]! > 20) merged.push(e);
  for (const r of rows) r.edges = r.edges.map((e) => merged.reduce((best, m) => (Math.abs(m - e) < Math.abs(best - e) ? m : best), merged[0]!));
  return { grid: merged.slice(1).map((e, i) => e - merged[i]!), rows };
}

export async function ExportDOCX(doc: SwDoc): Promise<Uint8Array> {
  const nodes = doc.GetNodes();
  /** The marks of each paragraph, gathered once (the document does not change while it is written). */
  let marksByNode: Map<SwTextNode, MarkBase[]> | undefined;
  const enc = new TextEncoder();
  // MSWordStyles::BuildStylesTable: every style gets an id of its own.
  const styleIds = new Map<string, string>();
  const usedIds = new Set<string>();
  for (const name of [...doc.m_aTextFormatColls.keys(), ...doc.m_aCharFormats.keys()]) {
    const base = wordStyle(name).id;
    let id = base;
    for (let k = 1; usedIds.has(id.toLowerCase()); k++) id = `${base}${k}`;
    usedIds.add(id.toLowerCase());
    styleIds.set(name, id);
  }
  const sid = (name: string): string => styleIds.get(name) ?? wordStyle(name).id;
  const files: { name: string; data: Uint8Array }[] = [];
  const overrides: [string, string][] = [];
  const mediaTypes = new Set<string>();

  // Relationships of document.xml (headers, footers and media from every part share it).
  const docRels: string[] = [];
  let relId = 0;
  const addRel = (type: string, target: string, external = false): string => {
    const id = `rId${++relId + 10}`;
    docRels.push(`<Relationship Id="${id}" Type="${REL_TYPE}/${type}" Target="${escapeXml(target)}"${external ? ' TargetMode="External"' : ''}/>`);
    return id;
  };
  // Every part's relationships: images and links are written per part.
  let partRels: string[] = docRels;
  const partRel = (type: string, target: string, external = false): string => {
    if (partRels === docRels) return addRel(type, target, external);
    const id = `rId${partRels.length + 1}`;
    partRels.push(`<Relationship Id="${id}" Type="${REL_TYPE}/${type}" Target="${escapeXml(target)}"${external ? ' TargetMode="External"' : ''}/>`);
    return id;
  };
  const media = new Map<string, string>();
  const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/tiff': 'tiff', 'image/x-wmf': 'wmf', 'image/x-emf': 'emf' };
  const mediaPath = (key: string): string | null => {
    const g = doc.m_aGraphics.get(key);
    if (!g) return null;
    let p = media.get(key);
    if (!p) {
      const ext = EXT[g.mime] ?? 'bin';
      p = `media/image${media.size + 1}.${ext}`;
      media.set(key, p);
      files.push({ name: `word/${p}`, data: g.data });
      mediaTypes.add(`${ext}|${g.mime}`);
    }
    return p;
  };
  let drawingId = 0;

  // --- numbering (DocxAttributeOutput::NumberingDefinition, AbstractNumberingDefinition) ---
  const abstractOf = new Map<SwNumRule, number>();
  const nums: { id: number; abs: number; restart?: { level: number; start: number } }[] = [];
  const numOfList = new Map<string, number>();
  const numIdFor = (n: SwTextNode, rule: SwNumRule): number => {
    let abs = abstractOf.get(rule);
    if (abs === undefined) { abs = abstractOf.size; abstractOf.set(rule, abs); }
    const listKey = `${rule.GetName()}|${n.GetAttr('RES_PARATR_LIST_ID')}`;
    let id = numOfList.get(listKey);
    // A restart is a new w:num with a start override, which the list then goes on with.
    if (id === undefined || (n.GetAttr('RES_PARATR_LIST_ISRESTART') && n.GetAttr('RES_PARATR_LIST_ISCOUNTED'))) {
      id = nums.length + 1;
      const level = n.GetAttr('RES_PARATR_LIST_LEVEL');
      const rv = n.GetAttr('RES_PARATR_LIST_RESTARTVALUE');
      nums.push({ id, abs, ...(numOfList.has(listKey) ? { restart: { level, start: rv >= 0 ? rv : rule.Get(level).GetStart() } } : {}) });
      numOfList.set(listKey, id);
    }
    return id;
  };

  // --- comments, footnotes, endnotes ---
  const comments: string[] = [];
  const commentIds = new Map<string, number>();
  // MSWordExportBase::BookmarkToWord: no spaces, at most 40 characters, unique.
  const bookmarkToWord = new Map<string, string>(), wordBookmarks = new Set<string>();
  const BookmarkToWord = (rBookmark: string): string => {
    const got = bookmarkToWord.get(rBookmark);
    if (got !== undefined) return got;
    let sRet = rBookmark.replaceAll(' ', '_');
    if (sRet.length > 40) {
      sRet = sRet.slice(0, 40);
      for (let n = 1; wordBookmarks.has(sRet); n++) { const num = n.toString(36); sRet = sRet.slice(0, 40 - num.length) + num; }
    }
    bookmarkToWord.set(rBookmark, sRet);
    wordBookmarks.add(sRet);
    return sRet;
  };
  const bookmarkIds = new Map<MarkBase, number>();
  const footnotes: string[] = [];
  const endnotes: string[] = [];
  let redlineId = 0;
  const redlineAttrs = (r: SwRedlineData) => `${attr('id', ++redlineId)}${attr('author', r.author)}${r.date ? attr('date', r.date) : ''}`;

  /** DocxAttributeOutput::StartParagraph ... EndParagraph */
  const paraXml = (n: SwTextNode, extraPPr = '', noteRef?: 'footnote' | 'endnote', noteLabel = ''): string => {
    const coll = n.GetTextColl();
    let pPr = coll.GetName() !== 'Standard' ? `<w:pStyle${attr('val', sid(coll.GetName()))}/>` : '';
    const rule = doc.FindNumRulePtr(n.GetAttr('RES_PARATR_NUMRULE'));
    if (rule) pPr += `<w:numPr><w:ilvl${attr('val', Math.min(8, n.GetAttr('RES_PARATR_LIST_LEVEL')))}/><w:numId${attr('val', n.GetAttr('RES_PARATR_LIST_ISCOUNTED') ? numIdFor(n, rule) : 0)}/></w:numPr>`;
    const own = { ...n.m_aSet };
    // A list's indents come from the numbering unless the paragraph sets its own.
    pPr += pPrInner(own) + extraPPr;
    const mark = n.m_aSet.RES_PARATR_REDLINE;
    const markRPr = mark ? `<w:rPr><w:${mark.type === 'Insert' ? 'ins' : 'del'}${redlineAttrs(mark)}/></w:rPr>` : '';
    let body = '';
    // DocxAttributeOutput::FootnoteEndnoteRefTag: the note's number, or its own mark (m_footnoteCustomLabel).
    if (noteRef) body += `<w:r><w:rPr><w:rStyle${attr('val', noteRef === 'footnote' ? 'FootnoteReference' : 'EndnoteReference')}/></w:rPr>${noteLabel ? `<w:t xml:space="preserve">${escapeXml(noteLabel)}</w:t>` : `<w:${noteRef}Ref/>`}</w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>`;
    // Anchored objects go at their anchor position, at the start of the run there.
    // DocxAttributeOutput::DoWriteBookmarkTagStart/End: the bookmarks at a position, ends first.
    const marks = (marksByNode ??= doc.getIDocumentMarkAccess().getMarksByNode()).get(n) ?? [];
    const marksAt = (pos: number) => {
      const at = (p: SwPosition) => p.GetNode() === n && Math.min(p.GetContentIndex(), n.Len()) === pos;
      let x = '';
      for (const m of marks) if (m.IsExpanded() && at(m.GetMarkEnd()) && bookmarkIds.has(m)) x += `<w:bookmarkEnd${attr('id', bookmarkIds.get(m)!)}/>`;
      for (const m of marks) {
        if (!at(m.GetMarkStart())) continue;
        const id = bookmarkIds.size;
        bookmarkIds.set(m, id);
        x += `<w:bookmarkStart${attr('id', id)}${attr('name', BookmarkToWord(m.GetName()))}/>`;
        if (!m.IsExpanded()) x += `<w:bookmarkEnd${attr('id', id)}/>`;
      }
      return x;
    };
    const anchored = (pos: number) => marksAt(pos) + n.m_aAnchoredFlys.filter((f) => Math.min(f.nContent, n.Len()) === pos).map((f) => `<w:r>${drawingXml(f.fmt)}</w:r>`).join('');
    const text = n.GetText();
    const cuts = new Set([0, text.length]);
    for (const m of marks) for (const p of [m.GetMarkStart(), m.GetMarkEnd()]) if (p.GetNode() === n) cuts.add(Math.min(p.GetContentIndex(), text.length));
    for (const h of n.m_aHints) { cuts.add(h.nStart); cuts.add(h.nEnd); }
    for (const f of n.m_aAnchoredFlys) cuts.add(Math.min(f.nContent, text.length));
    const sorted = [...cuts].sort((a, b) => a - b);
    let openLink: string | null = null, openRedline: SwRedlineData | null = null;
    let out = '';
    const closeLink = () => { if (openLink !== null) { out += '</w:hyperlink>'; openLink = null; } };
    const closeRedline = () => { if (openRedline) { out += `</w:${openRedline.type === 'Insert' ? 'ins' : 'del'}>`; openRedline = null; } };
    if (!text.length) out += anchored(0);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i]!, b = sorted[i + 1]!;
      out += anchored(a);
      if (a === b) continue;
      const h = n.m_aHints.find((x) => x.nStart <= a && a < x.nEnd);
      // A format change is no w:ins or w:del but the run's w:rPrChange (DocxAttributeOutput::Redline).
      const rlAny = h?.aAttrs.RES_TXTATR_REDLINE ?? null;
      const rl = rlAny?.type === 'Format' ? null : rlAny;
      if (rl !== openRedline) { closeLink(); closeRedline(); if (rl) { out += `<w:${rl.type === 'Insert' ? 'ins' : 'del'}${redlineAttrs(rl)}>`; openRedline = rl; } }
      const url = h?.aAttrs.RES_TXTATR_INETFMT ?? null;
      if (url !== openLink) {
        closeLink();
        if (url !== null) { out += url.startsWith('#') ? `<w:hyperlink${attr('anchor', BookmarkToWord(url.slice(1)))}>` : `<w:hyperlink r:id="${partRel('hyperlink', url, true)}">`; openLink = url; }
      }
      const own: SwCharAttrSet = h ? (Object.fromEntries(Object.entries(h.aAttrs).filter(([k]) => k.startsWith('RES_CHRATR_'))) as SwCharAttrSet) : {};
      const cf = h?.aAttrs.RES_TXTATR_CHARFMT;
      let rPr = rPrXml(own, cf ? sid(cf.GetName()) : undefined);
      if (rlAny?.type === 'Format') {
        const old = rlAny.pExtraData ?? {};
        const oldCf = old.RES_TXTATR_CHARFMT;
        const change = `<w:rPrChange${redlineAttrs(rlAny)}>${rPrXml(old, oldCf ? sid(oldCf.GetName()) : undefined) || '<w:rPr/>'}</w:rPrChange>`;
        rPr = rPr ? rPr.replace(/<\/w:rPr>$/, `${change}</w:rPr>`) : `<w:rPr>${change}</w:rPr>`;
      }
      const del = rl?.type === 'Delete';
      const fld = h?.aAttrs.RES_TXTATR_FIELD, fly = h?.aAttrs.RES_TXTATR_FLYCNT, ftn = h?.aAttrs.RES_TXTATR_FTN, ann = h?.aAttrs.RES_TXTATR_ANNOTATION;
      const mark = h?.aAttrs.RES_TXTATR_ANNOTMARK;
      const seg = text.slice(a, b);
      // SwWW8AttrIter::OutAttrWithRange: an index mark at its start (AttributeOutputBase::TOXMark).
      const toxMarks = h?.aAttrs.RES_TXTATR_TOXMARK ?? [];
      const prevTox = a > 0 ? n.GetCharAttrAt('RES_TXTATR_TOXMARK', a - 1) ?? [] : [];
      for (const m of toxMarks) if (m.IsAlternativeText() || !prevTox.includes(m)) out += TOXMark(n, m, rPr);
      // A mark's own placeholder has nothing to show.
      if (!fld && !fly && !ftn && !ann && toxMarks.length && seg === CH_TXTATR_BREAKWORD) continue;
      if (ann) {
        for (let k = 0; k < seg.length; k++) {
          const cid = commentIds.get(ann.id) ?? commentIds.size;
          commentIds.set(ann.id, cid);
          const hasRange = n.m_aHints.some((x) => x.aAttrs.RES_TXTATR_ANNOTMARK === ann.id);
          if (hasRange) out += `<w:commentRangeStart${attr('id', cid)}/>`;
          else out += `<w:r><w:commentReference${attr('id', cid)}/></w:r>`;
          comments.push(`<w:comment${attr('id', cid)}${attr('author', ann.author)}${ann.date ? attr('date', ann.date) : ''}${attr('initials', ann.author.split(/\s+/).map((w) => w[0] ?? '').join(''))}>${ann.text.split('\n').map((t) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(t)}</w:t></w:r></w:p>`).join('')}</w:comment>`);
        }
      } else if (ftn) {
        for (let k = 0; k < seg.length; k++) {
          const list = ftn.endnote ? endnotes : footnotes;
          const id = list.length + 1;
          const tag = ftn.endnote ? 'endnote' : 'footnote';
          const sec = nodes.FindFootnoteSection(ftn.id);
          let content = '';
          if (sec) {
            let first = true;
            for (let j = sec.GetIndex() + 1; j < sec.EndOfSectionNode().GetIndex(); j++) {
              const m = nodes.node(j);
              if (m.IsTextNode()) { content += paraXml(m, '', first ? tag : undefined, ftn.numStr ?? ''); first = false; }
            }
          }
          list.push(`<w:${tag}${attr('id', id)}>${content || '<w:p/>'}</w:${tag}>`);
          // DocxAttributeOutput::FootnoteEndnoteReference: a mark of its own follows the reference (customMarkFollows).
          const ref = ftn.numStr ? `<w:${tag}Reference${attr('customMarkFollows', 1)}${attr('id', id)}/><w:t xml:space="preserve">${escapeXml(ftn.numStr)}</w:t>` : `<w:${tag}Reference${attr('id', id)}/>`;
          out += `<w:r><w:rPr><w:rStyle${attr('val', ftn.endnote ? 'EndnoteReference' : 'FootnoteReference')}/></w:rPr>${ref}</w:r>`;
        }
      } else if (fly?.math) {
        // DocxAttributeOutput::WritePostponedFormula: the formula as m:oMath in the paragraph (SmOoxmlExport).
        for (let k = 0; k < seg.length; k++) out += ExportOMML(fly.math.m_sText);
      } else if (fly) {
        for (let k = 0; k < seg.length; k++) out += `<w:r>${rPr}${inlineXml(fly)}</w:r>`;
      } else if (fld) {
        for (let k = 0; k < seg.length; k++) out += fieldXml(fld, rPr);
      } else {
        // Text: tabs, line breaks and (DocxAttributeOutput::RunText) non-breaking and soft hyphens
        // are their own run content.
        let runs = '';
        for (const part of seg.split(del ? /(\t|\n)/ : /(\t|\n|\u2011|\u00ad)/)) {
          if (!part) continue;
          if (part === '\t') runs += '<w:tab/>';
          else if (part === '\n') runs += '<w:br/>';
          else if (part === '\u2011') runs += '<w:noBreakHyphen/>';
          else if (part === '\u00ad') runs += '<w:softHyphen/>';
          else runs += del ? `<w:delText xml:space="preserve">${escapeXml(part.replaceAll(CH_TXTATR_BREAKWORD, ''))}</w:delText>` : `<w:t xml:space="preserve">${escapeXml(part.replaceAll(CH_TXTATR_BREAKWORD, ''))}</w:t>`;
        }
        out += `<w:r>${rPr}${runs}</w:r>`;
      }
      if (mark) {
        const next = n.m_aHints.find((x) => x.nStart <= b && b < x.nEnd);
        if (next?.aAttrs.RES_TXTATR_ANNOTMARK !== mark) {
          const cid = commentIds.get(mark);
          if (cid !== undefined) out += `<w:commentRangeEnd${attr('id', cid)}/><w:r><w:commentReference${attr('id', cid)}/></w:r>`;
        }
      }
    }
    closeLink(); closeRedline();
    if (text.length) out += anchored(text.length);
    body += out;
    const pPrAll = pPr + markRPr;
    return `<w:p>${pPrAll ? `<w:pPr>${pPrAll}</w:pPr>` : ''}${body}</w:p>`;
  };

  /**
   * DocxAttributeOutput::WriteFFData (FFDataWriterHelper, DocxExport::DoComboBox) in a form field's
   * begin run, its instruction, and a text form field's or drop-down's result.
   */
  const fieldmarkXml = (f: SwField, rPr: string): string => {
    const p = f.params ?? {};
    const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '');
    const sHint = str('Hint') || str('Description');
    const common = (name: string) => `<w:name${attr('val', name)}/><w:enabled/><w:calcOnExit${attr('val', '0')}/>`
      + (str('EntryMacro') ? `<w:entryMacro${attr('val', str('EntryMacro'))}/>` : '') + (str('ExitMacro') ? `<w:exitMacro${attr('val', str('ExitMacro'))}/>` : '');
    const texts = (help: string, hint: string, typed: boolean) => (help ? `<w:helpText${typed ? attr('type', 'text') : ''}${attr('val', help)}/>` : '') + (hint ? `<w:statusText${typed ? attr('type', 'text') : ''}${attr('val', hint)}/>` : '');
    let ffData: string, instr: string, result: string | null;
    if (f.fieldType === ODF_FORMDROPDOWN) {
      // Word refuses more than 25 entries (ODF_FORMDROPDOWN_ENTRY_COUNT_LIMIT).
      const entries = (Array.isArray(p[ODF_FORMDROPDOWN_LISTENTRY]) ? (p[ODF_FORMDROPDOWN_LISTENTRY] as string[]) : []).slice(0, 25);
      const idx = typeof p[ODF_FORMDROPDOWN_RESULT] === 'number' && (p[ODF_FORMDROPDOWN_RESULT] as number) < entries.length ? (p[ODF_FORMDROPDOWN_RESULT] as number) : 0;
      ffData = `<w:ffData><w:name${attr('val', f.name ?? '')}/><w:enabled/><w:ddList><w:result${attr('val', idx)}/>${entries.map((e) => `<w:listEntry${attr('val', e)}/>`).join('')}</w:ddList></w:ffData>`;
      instr = ' FORMDROPDOWN ';
      result = ExpandFieldmark(f);
    } else if (f.fieldType === ODF_FORMCHECKBOX) {
      ffData = `<w:ffData>${common(f.name ?? '')}${texts(str('Help'), sHint, true)}<w:checkBox><w:sizeAuto/>${p[ODF_FORMCHECKBOX_RESULT] === true ? '<w:checked/>' : ''}</w:checkBox></w:ffData>`;
      instr = ' FORMCHECKBOX ';
      result = null;
    } else {
      const maxLen = typeof p.MaxLength === 'number' ? p.MaxLength : parseInt(str('MaxLength'), 10) || 0;
      ffData = `<w:ffData>${common(f.name ?? '')}${texts(str('Help'), sHint, true)}<w:textInput>${str('Type') ? `<w:type${attr('val', str('Type'))}/>` : ''}${str('Content') ? `<w:default${attr('val', str('Content'))}/>` : ''}${maxLen ? `<w:maxLength${attr('val', maxLen)}/>` : ''}${str('Format') ? `<w:format${attr('val', str('Format'))}/>` : ''}</w:textInput></w:ffData>`;
      instr = ' FORMTEXT ';
      result = ExpandFieldmark(f);
    }
    return `<w:r>${rPr}<w:fldChar w:fldCharType="begin">${ffData}</w:fldChar></w:r><w:r>${rPr}<w:instrText xml:space="preserve">${instr}</w:instrText></w:r>`
      + (result !== null ? `<w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(result)}</w:t></w:r>` : '')
      + `<w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`;
  };

  /**
   * AttributeOutputBase::TOXMark: a field of the mark's text (or alternative text), XE for the
   * alphabetical and named user-defined indexes, TC with the level for the table of contents.
   */
  const TOXMark = (rNode: SwTextNode, rAttr: SwTOXMark, rPr: string): string => {
    let sText: string;
    if (!rAttr.IsAlternativeText()) { // has range?
      const t = GetTextTOXMarks(rNode).find((x) => x.pMark === rAttr);
      sText = t ? rAttr.GetText(rNode.GetText(), t.nStart, t.nEnd) : '';
    } else sText = rAttr.GetAlternativeText();
    let sUserTypeName = '';
    let aType = rAttr.GetTOXType().GetType();
    // user index mark, it needs XE with \f
    if (aType === TOXTypes.TOX_USER) {
      sUserTypeName = rAttr.GetTOXType().GetTypeName();
      if (sUserTypeName) aType = TOXTypes.TOX_INDEX;
    }
    if (aType === TOXTypes.TOX_INDEX) {
      if (rAttr.GetPrimaryKey()) {
        if (rAttr.GetSecondaryKey()) sText = `${rAttr.GetSecondaryKey()}:${sText}`;
        sText = `${rAttr.GetPrimaryKey()}:${sText}`;
      }
      sText = ` XE "${sText}" `;
      if (sUserTypeName) sText += `\\f "${sUserTypeName}" `;
    } else {
      // TOX_CONTENT (and a user index without a name, whose \f letter is left out)
      sText = ` TC "${sText}" \\l ${Math.min(rAttr.GetLevel(), MAXLEVEL - 1 /* WW8ListManager::nMaxLevel */)} `;
    }
    // FieldVanish: a field without a result.
    return `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr}<w:instrText xml:space="preserve">${escapeXml(sText)}</w:instrText></w:r><w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`;
  };

  /** DocxAttributeOutput::WriteField_Impl for the field types in the model. */
  const seqNums = GetSeqNumbers(doc);
  const expFields = UpdateExpFields(doc, seqNums);
  /** The ids of the bookmarks of SET fields' results, after those of the document's bookmarks. */
  let nFieldBkmId = 1 << 20;
  const fieldXml = (f: SwField, rPr: string): string => {
    // DocxAttributeOutput for SwSetExpField of a number range: SEQ with the numbering's switch.
    const seqFormat = (t: number | undefined) => ({ [NumberingType.ROMAN_UPPER]: 'ROMAN', [NumberingType.ROMAN_LOWER]: 'roman', [NumberingType.CHARS_UPPER_LETTER]: 'ALPHABETIC', [NumberingType.CHARS_LOWER_LETTER]: 'alphabetic' } as Record<number, string>)[t ?? NumberingType.ARABIC] ?? 'ARABIC';
    const complex = (instr: string, shown: string) => `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr}<w:instrText xml:space="preserve">${escapeXml(instr)}</w:instrText></w:r><w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(shown)}</w:t></w:r><w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`;
    const text = (shown: string) => `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(shown)}</w:t></w:r>`;
    // AttributeOutputBase::TextField for SwFieldIds::DocInfo: the property's field, its text when
    // fixed (except the creator, the creation time, the last author and custom properties).
    if (f.type === 'DocInfo') {
      const nSubType = f.subType ?? 0;
      let bWriteExpand = f.fixed !== undefined;
      let sStr = '';
      let eField: string | null = null;
      switch (nSubType & SwDocInfoSubType.LowerMask) {
        case SwDocInfoSubType.Title: eField = 'TITLE'; break;
        case SwDocInfoSubType.Subject: eField = 'SUBJECT'; break;
        case SwDocInfoSubType.Keys: eField = 'KEYWORDS'; break;
        case SwDocInfoSubType.Comment: eField = 'COMMENTS'; break;
        case SwDocInfoSubType.DocNo: eField = 'REVNUM'; break;
        case SwDocInfoSubType.Edit: eField = 'EDITTIME'; break;
        case SwDocInfoSubType.Create:
          eField = (nSubType & SwDocInfoSubType.SubMask) === SwDocInfoSubType.SubAuthor ? 'AUTHOR' : 'CREATEDATE';
          // Create author/time are always imported as fixed. Safe to ignore on export
          bWriteExpand = false;
          break;
        case SwDocInfoSubType.Change:
          if ((nSubType & SwDocInfoSubType.SubMask) === SwDocInfoSubType.SubAuthor) { eField = 'LASTSAVEDBY'; bWriteExpand = false; }
          else eField = 'SAVEDATE';
          break;
        case SwDocInfoSubType.Print:
          if ((nSubType & SwDocInfoSubType.SubMask) !== SwDocInfoSubType.SubAuthor) eField = 'PRINTDATE';
          break;
        case SwDocInfoSubType.Custom:
          eField = 'DOCPROPERTY';
          sStr = `"${f.name ?? ''}"`;
          bWriteExpand = false;
          break;
      }
      const shown = DocInfoExpandImpl(f, doc.m_xDocProps);
      return !bWriteExpand && eField ? complex(` ${eField} ${sStr}${sStr ? ' ' : ''}`, shown) : text(shown);
    }
    // SwFieldIds::DocStat: NUMPAGES, NUMWORDS and NUMCHARS with their number format; others their text.
    if (f.type === 'DocStat') {
      const eField = ({ [SwDocStatSubType.Page]: 'NUMPAGES', [SwDocStatSubType.Word]: 'NUMWORDS', [SwDocStatSubType.Character]: 'NUMCHARS' } as Record<number, string>)[f.subType ?? 0];
      const shown = GetContent(f) ?? '';
      return eField ? complex(` ${eField} ${f.numType !== undefined ? `\\* ${seqFormat(f.numType)} ` : ''}`, shown) : text(shown);
    }
    if (f.fixed !== undefined) return text(f.fixed);
    if (f.type === 'Fieldmark') return fieldmarkXml(f, rPr);
    if (f.type === 'GetRef') {
      // DocxAttributeOutput::GetRefField: REF and PAGEREF to a bookmark (reference marks are
      // written as bookmarks); references to number ranges and notes are their text.
      const shown = GetExpand(f) ?? '';
      const mark = f.subType === ReferencesSubtype.Bookmark || f.subType === ReferencesSubtype.SetRefAttr ? doc.getIDocumentMarkAccess().findMark(f.name ?? '') : undefined;
      const sw = ({ [RefFieldFormat.UpDown]: ' \\p', [RefFieldFormat.Number]: ' \\r', [RefFieldFormat.NumberNoContext]: ' \\n', [RefFieldFormat.NumberFullContext]: ' \\w' } as Record<number, string>)[f.format ?? RefFieldFormat.Content] ?? '';
      const page = f.format === RefFieldFormat.Page || f.format === RefFieldFormat.AsPageStyle;
      if (!mark || f.format === RefFieldFormat.Chapter) return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(shown)}</w:t></w:r>`;
      const refInstr = ` ${page ? 'PAGEREF' : 'REF'} ${BookmarkToWord(mark.GetName())}${page ? '' : sw} \\h `;
      return `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr}<w:instrText xml:space="preserve">${escapeXml(refInstr)}</w:instrText></w:r><w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(shown)}</w:t></w:r><w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`;
    }
    // AttributeOutputBase::TextField for SwFieldIds::TableOfAuthorities: CITATION, as imported or
    // with the identifier in quotes.
    if (f.type === 'TableOfAuthorities') {
      let sRet = ExpandCitation(f, ToxAuthorityField.AUTH_FIELD_IDENTIFIER, doc.m_pAuthorityFieldType);
      if (!sRet.trim().startsWith('CITATION')) sRet = ` CITATION "${sRet}"`;
      return complex(sRet, ConditionalExpandAuthIdentifier(f, doc.m_pAuthorityFieldType));
    }
    // AttributeOutputBase::TextField for the fields of variables: a string variable as SET (or ASK
    // for its input field), showing one as REF, a user field as DOCVARIABLE, an input field as
    // FILLIN; the others (expressions, formulas, page variables) as their text (WriteExpand).
    if (f.type === 'SetExp' || f.type === 'GetExp' || f.type === 'User' || f.type === 'Input' || f.type === 'RefPageSet' || f.type === 'RefPageGet') {
      const shown = f.type === 'RefPageGet' ? GetContent(f) ?? '' : f.type === 'RefPageSet' ? '' : expFields.m_aTexts.get(f) ?? '';
      const nSub = f.subType ?? 0;
      switch (f.type) {
        case 'SetExp':
          if ((doc.m_aSetExpFieldTypes.get(f.name ?? '')?.GetType() ?? 0) & SwGetSetExpType.String) {
            if (f.input) return complex(` ASK "${f.name ?? ''}" ${f.prompt ?? ''} \\d ${f.formula ?? ''}`, shown);
            // DocxAttributeOutput::EndField_Impl: a visible SET's result is a bookmark of the
            // variable, which a REF after it shows (m_sFieldBkm).
            if (nSub & SwGetSetExpType.Invisible) return complex(` SET ${f.name ?? ''} "${f.formula ?? ''}" `, '');
            const nId = nFieldBkmId++;
            const instrSet = escapeXml(` SET ${f.name ?? ''} "${f.formula ?? ''}" `);
            return `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr}<w:instrText xml:space="preserve">${instrSet}</w:instrText></w:r><w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r><w:bookmarkStart w:id="${nId}" w:name="${escapeXml(f.name ?? '')}"/><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(shown)}</w:t></w:r><w:bookmarkEnd w:id="${nId}"/><w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`
              + complex(` REF "${f.name ?? ''}" `, shown);
          }
          break;
        case 'GetExp':
          if (nSub === SwGetSetExpType.String) return complex(` REF "${f.formula ?? ''}" `, shown);
          break;
        case 'User': return complex(` DOCVARIABLE ${f.name ?? ''} `, shown);
        case 'Input': return complex(` FILLIN "${f.prompt ?? ''}"`, shown);
        default: break;
      }
      return text(shown);
    }
    const instr = f.type === 'Sequence' ? ` SEQ ${f.name ?? ''} \\* ${seqFormat(f.numType)} ` : { PageNumber: ' PAGE ', PageCount: ' NUMPAGES ', Date: ' DATE \\@ "d. MMM. yyyy" ', Time: ' TIME \\@ "HH:mm" ' }[f.type as 'PageNumber' | 'PageCount' | 'Date' | 'Time'];
    const shown = f.type === 'Sequence' ? ExpandSeq(f, seqNums.get(f) ?? 1) : f.type === 'PageNumber' || f.type === 'PageCount' ? '1' : f.type === 'Date' ? new Date().toLocaleDateString() : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr}<w:instrText xml:space="preserve">${escapeXml(instr)}</w:instrText></w:r><w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rPr}<w:t>${escapeXml(shown)}</w:t></w:r><w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`;
  };

  /**
   * DrawingML::WriteImageBrightnessContrastTransparence: the image mode, brightness, contrast and
   * transparency as a:blip effects (gamma, the colour channels and inversion have none).
   */
  const blipEffects = (a: SwGrfAttr | undefined): string => {
    if (!a) return '';
    let nBright = a.m_nLuminance ?? 0, nContrast = a.m_nContrast ?? 0, s = '';
    if (a.m_eDrawMode === GraphicDrawMode.Greys) s += '<a:grayscl/>';
    // black/white has a 0,5 threshold in LibreOffice
    else if (a.m_eDrawMode === GraphicDrawMode.Mono) s += '<a:biLevel thresh="50000"/>';
    // map watermark with mso washout
    else if (a.m_eDrawMode === GraphicDrawMode.Watermark) { nBright = 70; nContrast = -70; }
    if (nBright || nContrast) s += `<a:lum${nBright ? ` bright="${nBright * 1000}"` : ''}${nContrast ? ` contrast="${nContrast * 1000}"` : ''}/>`;
    if (a.m_nTransparency) s += `<a:alphaModFix amt="${(100 - a.m_nTransparency) * 1000}"/>`;
    return s;
  };

  const graphicXml = (key: string, w: number, h: number, name: string, id: number, crop?: SwCropGrf, rotation?: number, mirror?: SwMirrorGrf, grfAttr?: SwGrfAttr): string => {
    const path = mediaPath(key);
    if (!path) return '';
    const rid = partRel('image', path);
    const pc = (v: number) => Math.round(v * 100000);
    const src = crop ? `<a:srcRect l="${pc(crop.left)}" t="${pc(crop.top)}" r="${pc(crop.right)}" b="${pc(crop.bottom)}"/>` : '';
    return `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${escapeXml(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill>${(() => { const fx = blipEffects(grfAttr); return fx ? `<a:blip r:embed="${rid}">${fx}</a:blip>` : `<a:blip r:embed="${rid}"/>`; })()}${src}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm${rotation ? ` rot="${((3600 - rotation) % 3600) * 6000}"` : ''}${mirror === 'vertical' || mirror === 'both' ? ' flipH="1"' : ''}${mirror === 'horizontal' || mirror === 'both' ? ' flipV="1"' : ''}><a:off x="0" y="0"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
  };

  /**
   * ShapeExport::WriteCustomShape: a wps:wsp graphic with the OOXML preset (adjustment values only for
   * OOXML types, whose values mean the same), fill, outline, mirroring, rotation and text.
   */
  const wspXml = (sh: SdrShape, w: number, h: number, text: string, inset: number, bAutoGrow = false): string => {
    const prst = GetOOXMLPresetGeometry(sh.m_sType);
    const names = GetCustomShapeContent(sh.m_sType)?.adjustNames ?? [];
    const av = sh.m_sType.startsWith('ooxml-') && sh.m_aAdjust ? sh.m_aAdjust.map((v, k) => (v === undefined || !names[k] ? '' : `<a:gd name="${names[k]}" fmla="val ${Math.round(v)}"/>`)).join('') : '';
    const xf = `${sh.m_nRotate ? ` rot="${Math.round(sh.m_nRotate * 60000)}"` : ''}${sh.m_bFlipH ? ' flipH="1"' : ''}${sh.m_bFlipV ? ' flipV="1"' : ''}`;
    const fill = sh.m_aFill && sh.m_aGradient ? ExportGradFill(sh.m_aGradient) : sh.m_aFill ? `<a:solidFill><a:srgbClr val="${color(sh.m_aFill)}"/></a:solidFill>` : '<a:noFill/>';
    const ln = sh.m_aLine ? `<a:ln w="${emu(sh.m_aLine.width)}"><a:solidFill><a:srgbClr val="${color(sh.m_aLine.color)}"/></a:solidFill>${WriteLineArrow(sh.m_aLineStart, true)}${WriteLineArrow(sh.m_aLineEnd, false)}</a:ln>` : '<a:ln><a:noFill/></a:ln>';
    const ins = emu(inset);
    const anchor = sh.m_eTextVertAdjust === 'top' ? 't' : sh.m_eTextVertAdjust === 'bottom' ? 'b' : 'ctr';
    // A shape without an OOXML preset (its own geometry, or a type with no equivalent) is written
    // as its outline (ShapeExport::WriteCustomPolygon).
    const own = !!sh.m_aGeometry || (prst === 'rect' && !['rectangle', 'ooxml-rect', 'rect'].includes(sh.m_sType));
    const geomXml = own ? WriteCustGeom(ShapePaths(sh, emu(w), emu(h)), emu(w), emu(h)) : `<a:prstGeom prst="${prst}"><a:avLst>${av}</a:avLst></a:prstGeom>`;
    return `<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm${xf}><a:off x="0" y="0"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>${geomXml}${fill}${ln}</wps:spPr>${text}<wps:bodyPr${sh.m_bVerticalWriting ? ' vert="vert"' : ''} wrap="square" lIns="${ins}" tIns="${ins}" rIns="${ins}" bIns="${ins}" anchor="${anchor}">${bAutoGrow ? '<a:spAutoFit/>' : '<a:noAutofit/>'}</wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`;
  };

  /** DocxSdrExport::writeInlineGraphic */
  const inlineXml = (f: SwFlyCnt): string => {
    const id = ++drawingId;
    if (f.shape) {
      return `<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(f.width)}" cy="${emu(f.height)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="${escapeXml(f.name)}"/><wp:cNvGraphicFramePr/>${wspXml(f.shape, f.width, f.height, '', 0)}</wp:inline></w:drawing></mc:Choice></mc:AlternateContent>`;
    }
    return `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(f.width)}" cy="${emu(f.height)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="${escapeXml(f.name)}"${f.alt ? ` descr="${escapeXml(f.alt)}"` : ''}${f.title ? ` title="${escapeXml(f.title)}"` : ''}/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${graphicXml(f.graphic, f.width, f.height, f.name, id, f.crop, f.rotation, f.mirror, f.m_aGrfAttr)}</wp:inline></w:drawing>`;
  };

  // DocxSdrExport::startDMLAnchorInline: the inverse of the import's PositionHandler mappings.
  const REL_H: Record<number, string> = { [RelOrientation.PAGE_PRINT_AREA]: 'margin', [RelOrientation.PAGE_FRAME]: 'page', [RelOrientation.FRAME]: 'column', [RelOrientation.PRINT_AREA]: 'column', [RelOrientation.CHAR]: 'character', [RelOrientation.PAGE_LEFT]: 'leftMargin', [RelOrientation.PAGE_RIGHT]: 'rightMargin', [RelOrientation.FRAME_LEFT]: 'column', [RelOrientation.FRAME_RIGHT]: 'column' };
  const REL_V: Record<number, string> = { [RelOrientation.PAGE_PRINT_AREA]: 'margin', [RelOrientation.PAGE_FRAME]: 'page', [RelOrientation.PAGE_PRINT_AREA_TOP]: 'topMargin', [RelOrientation.PAGE_PRINT_AREA_BOTTOM]: 'bottomMargin', [RelOrientation.FRAME]: 'paragraph', [RelOrientation.PRINT_AREA]: 'paragraph', [RelOrientation.TEXT_LINE]: 'line', [RelOrientation.CHAR]: 'line' };
  const ALIGN_H: Record<number, string> = { [HoriOrientation.LEFT]: 'left', [HoriOrientation.CENTER]: 'center', [HoriOrientation.RIGHT]: 'right', [HoriOrientation.INSIDE]: 'inside', [HoriOrientation.OUTSIDE]: 'outside' };
  const ALIGN_V: Record<number, string> = { [VertOrientation.TOP]: 'top', [VertOrientation.CENTER]: 'center', [VertOrientation.BOTTOM]: 'bottom' };

  /** DocxSdrExport::writeDMLDrawing / writeDMLTextFrame: an anchored picture or text box. */
  /**
   * VMLExport for a Fontwork shape (DocxAttributeOutput writes watermarks as VML text paths, which
   * is what Word reads as a watermark): the plain text shape type 136 with its text path.
   */
  const textPathXml = (f: SwFlyFrameFormat): string => {
    const sh = f.m_pShape!, h = f.m_aHoriOrient, v = f.m_aVertOrient;
    const pt = (t: number) => `${Math.round(t / 2) / 10}pt`;
    const VREL: Record<number, string> = { [RelOrientation.PAGE_PRINT_AREA]: 'margin', [RelOrientation.PAGE_FRAME]: 'page' };
    const VALIGN: Record<number, string> = { [HoriOrientation.CENTER]: 'center', [HoriOrientation.LEFT]: 'left', [HoriOrientation.RIGHT]: 'right' };
    const VALIGNV: Record<number, string> = { [VertOrientation.CENTER]: 'center', [VertOrientation.TOP]: 'top', [VertOrientation.BOTTOM]: 'bottom' };
    const style = [
      'position:absolute', `margin-left:${h.m_eOrient === HoriOrientation.NONE ? pt(h.m_nPos) : '0'}`, `margin-top:${v.m_eOrient === VertOrientation.NONE ? pt(v.m_nPos) : '0'}`,
      `width:${pt(f.m_nWidth)}`, `height:${pt(f.m_nHeight)}`, ...(sh.m_nRotate ? [`rotation:${Math.round(sh.m_nRotate)}`] : []),
      `z-index:${f.m_bOpaque ? 251659264 : -251654144}`,
      ...(VALIGN[h.m_eOrient] ? [`mso-position-horizontal:${VALIGN[h.m_eOrient]}`] : []), `mso-position-horizontal-relative:${VREL[h.m_eRelation] ?? 'text'}`,
      ...(VALIGNV[v.m_eOrient] ? [`mso-position-vertical:${VALIGNV[v.m_eOrient]}`] : []), `mso-position-vertical-relative:${VREL[v.m_eRelation] ?? 'text'}`,
    ].join(';');
    const opacity = sh.m_nFillTransparence ? `<v:fill opacity="${Math.round(100 - sh.m_nFillTransparence) / 100}"/>` : '';
    const font = sh.m_sFontName ? `font-family:&quot;${escapeXml(sh.m_sFontName)}&quot;;font-size:1pt` : 'font-size:1pt';
    return `<w:pict><v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:path textpathok="t" o:connecttype="custom"/><v:textpath on="t" fitshape="t"/><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype>`
      + `<v:shape id="${escapeXml(f.m_aName)}" o:spid="_x0000_s${1025 + ++drawingId}" type="#_x0000_t136" style="${style}" fillcolor="${sh.m_aFill ?? '#c0c0c0'}" stroked="f">${opacity}<v:textpath style="${font}" string="${escapeXml(sh.m_sText ?? '')}"/><w10:wrap anchorx="margin" anchory="margin"/></v:shape></w:pict>`;
  };

  /** The text box chains: each frame's chain id and place in its chain. */
  const chainIds = new Map<string, { id: number; seq: number }>();
  let nChains = 0;
  for (const loc of doc.GetFlyFormats()) {
    const f = loc.fmt;
    if (!f?.m_aChain?.m_sNext || f.m_aChain.m_sPrev) continue;
    const id = ++nChains;
    for (let n: SwFlyFrameFormat | undefined = f, seq = 0; n && !chainIds.has(n.m_aName); n = n.m_aChain?.m_sNext ? doc.FindFlyByName(n.m_aChain.m_sNext)?.fmt : undefined, seq++) chainIds.set(n.m_aName, { id, seq });
  }
  const drawingXml = (f: SwFlyFrameFormat): string => {
    if (f.m_pShape?.m_bTextPath) return textPathXml(f);
    const id = ++drawingId;
    // A text frame's border is the text box's outline, centred on the shape's edge (as imported):
    // the shape is half a line smaller on each side than the frame.
    const half = f.graphic === undefined && !f.m_pShape && f.m_aBox?.top ? Math.round(f.m_aBox.top.width / 2) : 0;
    const h = half && f.m_aHoriOrient.m_eOrient === HoriOrientation.NONE ? { ...f.m_aHoriOrient, m_nPos: f.m_aHoriOrient.m_nPos + half } : f.m_aHoriOrient;
    const v = half && f.m_aVertOrient.m_eOrient === VertOrientation.NONE ? { ...f.m_aVertOrient, m_nPos: f.m_aVertOrient.m_nPos + half } : f.m_aVertOrient;
    const posH = `<wp:positionH relativeFrom="${REL_H[h.m_eRelation] ?? 'column'}">${ALIGN_H[h.m_eOrient] ? `<wp:align>${ALIGN_H[h.m_eOrient]}</wp:align>` : `<wp:posOffset>${emu(h.m_nPos)}</wp:posOffset>`}</wp:positionH>`;
    const posV = `<wp:positionV relativeFrom="${REL_V[v.m_eRelation] ?? 'paragraph'}">${ALIGN_V[v.m_eOrient] ? `<wp:align>${ALIGN_V[v.m_eOrient]}</wp:align>` : `<wp:posOffset>${emu(v.m_nPos)}</wp:posOffset>`}</wp:positionV>`;
    const wrapText = { [WrapTextMode.LEFT]: 'left', [WrapTextMode.RIGHT]: 'right', [WrapTextMode.DYNAMIC]: 'largest' }[f.m_aSurround.m_eSurround as number] ?? 'bothSides';
    // DocxSdrExport::writeDMLWrap: a contour as wrapTight (outside only) or wrapThrough with its
    // polygon in 21600ths of the graphic (sw::util::CorrectWordWrapPolygonForExport).
    const contourWrap = (): string | null => {
      const poly = f.m_aContour?.[0];
      if (!f.m_aSurround.m_bContour || f.graphic === undefined || !poly || poly.length < 3) return null;
      const nWrap100Percent = 21600, nMove = Math.trunc((nWrap100Percent * 15) / Math.max(1, f.m_nWidth));
      const pts = poly.map(([x, y]) => [Math.round(x * (nWrap100Percent + nMove) - nMove), Math.round(y * (nWrap100Percent - nMove))]);
      const tag = f.m_aSurround.m_bOutside ? 'wrapTight' : 'wrapThrough';
      return `<wp:${tag} wrapText="${wrapText}"><wp:wrapPolygon edited="0">${pts.map(([x, y], i) => `<wp:${i ? 'lineTo' : 'start'} x="${x}" y="${y}"/>`).join('')}</wp:wrapPolygon></wp:${tag}>`;
    };
    const wrap = f.m_aSurround.m_eSurround === WrapTextMode.THROUGH ? '<wp:wrapNone/>' : f.m_aSurround.m_eSurround === WrapTextMode.NONE ? '<wp:wrapTopAndBottom/>' : contourWrap() ?? `<wp:wrapSquare wrapText="${wrapText}"/>`;
    const head = `<wp:anchor distT="${emu(f.m_nUpperSpace)}" distB="${emu(f.m_nLowerSpace)}" distL="${emu(f.m_nLeftSpace)}" distR="${emu(f.m_nRightSpace)}" simplePos="0" relativeHeight="${251659264 + (f.m_nZOrder ?? 0) + id}" behindDoc="${f.m_bOpaque ? 0 : 1}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>${posH}${posV}`;
    const docPr = `<wp:docPr id="${id}" name="${escapeXml(f.m_aName)}"${f.alt ? ` descr="${escapeXml(f.alt)}"` : ''}${f.m_sTitle ? ` title="${escapeXml(f.m_sTitle)}"` : ''}/>`;
    if (f.graphic !== undefined) {
      return `<w:drawing>${head}<wp:extent cx="${emu(f.m_nWidth)}" cy="${emu(f.m_nHeight)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${wrap}${docPr}<wp:cNvGraphicFramePr/>${graphicXml(f.graphic, f.m_nWidth, f.m_nHeight, f.m_aName, id, f.crop, f.m_nGrfRotation, f.m_eMirror, f.m_aGrfAttr)}</wp:anchor></w:drawing>`;
    }
    // A text frame: a wps text box with its fill, outline and insets.
    // DocxAttributeOutput::TextBoxes in a chain: the first has the text and an id, the others a
    // wps:linkedTxbx with that id and their place in the chain.
    const txbxXml = (f: SwFlyFrameFormat, content: string): string => {
      const c = chainIds.get(f.m_aName);
      if (c && c.seq > 0) return `<wps:linkedTxbx id="${c.id}" seq="${c.seq}"/>`;
      return `<wps:txbx${c ? ` id="${c.id}"` : ''}><w:txbxContent>${content || '<w:p/>'}</w:txbxContent></wps:txbx>`;
    };
    const sec = f.m_sContentId ? nodes.FindFlySection(f.m_sContentId) : null;
    let content = '';
    if (sec) content = sectionXml(sec.GetIndex() + 1, sec.EndOfSectionNode().GetIndex());
    if (f.m_pShape) {
      const text = sec ? `<wps:txbx><w:txbxContent>${content || '<w:p/>'}</w:txbxContent></wps:txbx>` : '';
      return `<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${head}<wp:extent cx="${emu(f.m_nWidth)}" cy="${emu(f.m_nHeight)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${wrap}${docPr}<wp:cNvGraphicFramePr/>${wspXml(f.m_pShape, f.m_nWidth, f.m_nHeight, text, f.m_aBox?.padding ?? 0, !!(f.m_bAutoHeight || f.m_bAutoWidth))}</wp:anchor></w:drawing></mc:Choice></mc:AlternateContent>`;
    }
    const line = f.m_aBox?.top;
    const ln = line ? `<a:ln w="${emu(line.width)}"><a:solidFill><a:srgbClr val="${color(line.color)}"/></a:solidFill></a:ln>` : '<a:ln><a:noFill/></a:ln>';
    const fill = f.m_aBackground ? `<a:solidFill><a:srgbClr val="${color(f.m_aBackground)}"/></a:solidFill>` : '<a:noFill/>';
    const ins = emu(f.m_aBox?.padding ?? 0);
    const sw = f.m_nWidth - 2 * half, shh = f.m_nHeight - 2 * half;
    return `<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${head}<wp:extent cx="${emu(sw)}" cy="${emu(shh)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${wrap}${docPr}<wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(sw)}" cy="${emu(shh)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}${ln}</wps:spPr>${txbxXml(f, content)}<wps:bodyPr${f.m_eFrameDir ? ` vert="${f.m_eFrameDir === 'bt-lr' ? 'vert270' : 'vert'}"` : ''} wrap="square" lIns="${ins}" tIns="${ins}" rIns="${ins}" bIns="${ins}" anchor="t">${f.m_bAutoHeight ? '<a:spAutoFit/>' : '<a:noAutofit/>'}</wps:bodyPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice></mc:AlternateContent>`;
  };

  /** DocxAttributeOutput::TableDefinition and friends: grid, rows, cells, merges, borders. */
  const tableXml = (t: SwTableNode, areaWidth: number): string => {
    const a = t.m_pTable.m_aAttrs;
    const width = a.adjust === 'full' || (!a.width && !a.relWidth) ? areaWidth : a.relWidth ? Math.round((areaWidth * a.relWidth) / 100) : a.width;
    const { grid, rows } = tableGrid(t, width);
    const lines = t.m_pTable.GetTabLines();
    let out = `<w:tbl><w:tblPr>${a.relWidth && a.adjust !== 'full' ? `<w:tblW${attr('w', a.relWidth * 50)} w:type="pct"/>` : `<w:tblW${attr('w', width)} w:type="dxa"/>`}${a.adjust === 'center' ? '<w:jc w:val="center"/>' : a.adjust === 'right' ? '<w:jc w:val="right"/>' : ''}${a.adjust === 'left' || a.adjust === 'none' ? `<w:tblInd${attr('w', a.leftSpace)} w:type="dxa"/>` : ''}<w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0"/></w:tblPr>`;
    out += `<w:tblGrid>${grid.map((g) => `<w:gridCol${attr('w', g)}/>`).join('')}</w:tblGrid>`;
    lines.forEach((line, li) => {
      out += `<w:tr><w:trPr>${li < t.m_pTable.GetRowsToRepeat() ? '<w:tblHeader/>' : ''}${line.m_aAttrs.cantSplit ? '<w:cantSplit/>' : ''}${line.m_aAttrs.minHeight ? `<w:trHeight${attr('val', line.m_aAttrs.minHeight)} w:hRule="${line.m_aAttrs.fixHeight ? 'exact' : 'atLeast'}"/>` : ''}</w:trPr>`;
      const edges = rows[li]!.edges;
      line.m_aBoxes.forEach((box, bi) => {
        const from = edges[bi]!, to = edges[bi + 1]!;
        const span = Math.max(1, grid.reduce((acc, _g, gi) => { const gx = grid.slice(0, gi).reduce((s, x) => s + x, 0); return acc + (gx >= from && gx < to ? 1 : 0); }, 0));
        const b = box.m_aAttrs;
        const rs = box.getRowSpan();
        const vMerge = rs > 1 ? '<w:vMerge w:val="restart"/>' : rs < 0 ? '<w:vMerge/>' : '';
        out += `<w:tc><w:tcPr><w:tcW${attr('w', to - from)} w:type="dxa"/>${span > 1 ? `<w:gridSpan${attr('val', span)}/>` : ''}${vMerge}<w:tcBorders>${borderXml('top', b.box.top)}${borderXml('left', b.box.left)}${borderXml('bottom', b.box.bottom)}${borderXml('right', b.box.right)}</w:tcBorders>${b.background ? `<w:shd w:val="clear" w:color="auto"${attr('fill', color(b.background))}/>` : ''}<w:tcMar><w:top${attr('w', b.dist?.top ?? b.padding)} w:type="dxa"/><w:left${attr('w', b.padding)} w:type="dxa"/><w:bottom${attr('w', b.dist?.bottom ?? b.padding)} w:type="dxa"/><w:right${attr('w', b.padding)} w:type="dxa"/></w:tcMar>${b.frameDir ? `<w:textDirection w:val="${b.frameDir === 'bt-lr' ? 'btLr' : 'tbRl'}"/>` : ''}${b.vertOrient ? `<w:vAlign w:val="${b.vertOrient}"/>` : ''}</w:tcPr>`;
        const sn = box.GetSttNd();
        const inner = sn && rs >= 0 ? sectionXml(sn.GetIndex() + 1, sn.EndOfSectionNode().GetIndex(), to - from - 2 * b.padding) : '';
        // A cell must end with a paragraph.
        out += `${inner && inner.endsWith('</w:p>') ? inner : `${inner}<w:p/>`}</w:tc>`;
      });
      out += '</w:tr>';
    });
    return `${out}</w:tbl>`;
  };

  /** The blocks of a node range (a cell, a header, a note, a text box): paragraphs and tables. */
  function sectionXml(from: number, to: number, width = doc.m_aPageDesc.PrintWidth()): string {
    let out = '';
    for (let i = from; i < to;) {
      const n = nodes.node(i);
      if (n.IsTextNode()) { out += paraXml(n); i++; }
      else if (n.IsTableNode()) { out += tableXml(n as SwTableNode, width); i = (n as SwTableNode).EndOfSectionNode().GetIndex() + 1; }
      else i++;
    }
    return out;
  }

  // --- headers and footers per page style (DocxExport::WriteHeadersFooters) ---
  const hfRefs = new Map<string, string>();
  let hfCount = 0;
  let anyLeft = false;
  const headerFooterRefs = (desc: SwPageDesc): string => {
    let out = '';
    for (const [eTyp, part, kind, wordType] of [
      [SwStartNodeType.SwHeaderStartNode, 'header', 'default', 'default'], [SwStartNodeType.SwHeaderStartNode, 'header', 'first', 'first'], [SwStartNodeType.SwHeaderStartNode, 'header', 'left', 'even'],
      [SwStartNodeType.SwFooterStartNode, 'footer', 'default', 'default'], [SwStartNodeType.SwFooterStartNode, 'footer', 'first', 'first'], [SwStartNodeType.SwFooterStartNode, 'footer', 'left', 'even'],
    ] as const) {
      const sec = nodes.FindAreaSection(eTyp, kind, desc.m_aName);
      if (!sec) continue;
      if (kind === 'left') anyLeft = true;
      const key = `${desc.m_aName}|${part}|${kind}`;
      let rid = hfRefs.get(key);
      if (!rid) {
        const name = `${part}${++hfCount}.xml`;
        const saved = partRels;
        partRels = [];
        const content = sectionXml(sec.GetIndex() + 1, sec.EndOfSectionNode().GetIndex(), desc.PrintWidth());
        const rels = partRels;
        partRels = saved;
        const tag = part === 'header' ? 'w:hdr' : 'w:ftr';
        files.push({ name: `word/${name}`, data: enc.encode(`${HEAD}<${tag} ${DOC_NS}>${content || '<w:p/>'}</${tag}>`) });
        if (rels.length) files.push({ name: `word/_rels/${name}.rels`, data: enc.encode(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`) });
        overrides.push([`/word/${name}`, `application/vnd.openxmlformats-officedocument.wordprocessingml.${part}+xml`]);
        rid = addRel(part, name);
        hfRefs.set(key, rid);
      }
      out += `<w:${part}Reference w:type="${wordType}" r:id="${rid}"/>`;
    }
    return out;
  };

  /** DocxAttributeOutput::SectionProperties: one section of the body. */
  const sectPrXml = (desc: SwPageDesc, type: 'nextPage' | 'continuous', cols: SwFormatCol | null, numStart: number | null): string => {
    const refs = headerFooterRefs(desc);
    const hasFirst = !!nodes.FindAreaSection(SwStartNodeType.SwHeaderStartNode, 'first', desc.m_aName) || !!nodes.FindAreaSection(SwStartNodeType.SwFooterStartNode, 'first', desc.m_aName);
    const hasHeader = !!nodes.FindAreaSection(SwStartNodeType.SwHeaderStartNode, 'default', desc.m_aName);
    const hasFooter = !!nodes.FindAreaSection(SwStartNodeType.SwFooterStartNode, 'default', desc.m_aName);
    // Word measures the header from the page edge and the body from the top margin.
    const top = hasHeader ? desc.nTop + Math.max(desc.nHeaderMinHeight, 0) + desc.nHeaderSpacing : desc.nTop;
    const bottom = hasFooter ? desc.nBottom + Math.max(desc.nFooterMinHeight, 0) + desc.nFooterSpacing : desc.nBottom;
    const pgFmt = desc.m_nNumType !== NumberingType.ARABIC ? NUM_FMT[desc.m_nNumType as NumberingType] : undefined;
    const colsXml = cols && cols.m_nCount > 1 ? `<w:cols${attr('num', cols.m_nCount)}${attr('space', cols.m_nGutterWidth)}${cols.m_bLine ? ' w:sep="1"' : ''}/>` : '<w:cols w:space="720"/>';
    // DocxAttributeOutput::SectionLineNumbering
    const rLn = doc.m_aLineNumberInfo;
    const lineNumbers = !rLn.m_bPaintLineNumbers ? '' : `<w:lnNumType${attr('countBy', rLn.m_nCountBy)}${rLn.m_nPosFromLeft ? attr('distance', rLn.m_nPosFromLeft) : ''} w:restart="${rLn.m_bRestartEachPage ? 'newPage' : 'continuous'}"/>`;
    return `<w:sectPr>${refs}${type === 'continuous' ? '<w:type w:val="continuous"/>' : ''}<w:pgSz${attr('w', desc.nWidth)}${attr('h', desc.nHeight)}${desc.nWidth > desc.nHeight ? ' w:orient="landscape"' : ''}/><w:pgMar${attr('top', top)}${attr('right', desc.nRight)}${attr('bottom', bottom)}${attr('left', desc.nLeft)}${attr('header', desc.nTop)}${attr('footer', desc.nBottom)} w:gutter="0"/>${lineNumbers}${numStart !== null || pgFmt ? `<w:pgNumType${pgFmt ? ` w:fmt="${pgFmt}"` : ''}${numStart !== null ? attr('start', numStart) : ''}/>` : ''}${colsXml}${hasFirst ? '<w:titlePg/>' : ''}</w:sectPr>`;
  };

  // --- the body: blocks grouped into sections by page style and by sections with columns ---
  interface Run { desc: SwPageDesc; type: 'nextPage' | 'continuous'; cols: SwFormatCol | null; numStart: number | null }
  const blocks: { node: SwNode; sec: SwSectionNode | null }[] = [];
  const secStack: SwSectionNode[] = [];
  for (let i = nodes.BodyStart(); i < nodes.GetEndOfContent().GetIndex();) {
    const n = nodes.node(i);
    while (secStack.length && i > secStack[secStack.length - 1]!.EndOfSectionNode().GetIndex()) secStack.pop();
    if (n.IsSectionNode()) { secStack.push(n as SwSectionNode); i++; continue; }
    const flow = [...secStack].reverse().find((x) => (x.m_pSection.m_aCol?.m_nCount ?? 1) > 1) ?? null;
    if (n.IsTextNode()) { blocks.push({ node: n, sec: flow }); i++; }
    else if (n.IsTableNode()) { blocks.push({ node: n, sec: flow }); i = (n as SwTableNode).EndOfSectionNode().GetIndex() + 1; }
    else i++;
  }
  // A paragraph's or a table's page style (SwFormatPageDesc) starts a section.
  const pageDescOf = (n: SwNode) => n.IsTextNode() ? (n as SwTextNode).GetAttr('RES_PAGEDESC') : n.IsTableNode() ? (n as SwTableNode).m_pTable.GetFrameFormat().pageDesc ?? null : null;
  const firstPd = blocks[0] ? pageDescOf(blocks[0].node) : null;
  let run: Run = { desc: (firstPd && doc.FindPageDesc(firstPd.name)) || doc.m_aPageDesc, type: 'nextPage', cols: null, numStart: firstPd?.numOffset ?? null };
  run.cols = blocks[0]?.sec?.m_pSection.m_aCol ?? run.desc.m_aCol;
  let body = '';
  blocks.forEach((b, k) => {
    // The run after this block, if it starts a new section.
    const next = blocks[k + 1];
    let nextRun: Run | null = null;
    if (next) {
      const pd = pageDescOf(next.node);
      if (pd) {
        const d = doc.FindPageDesc(pd.name) ?? doc.m_aPageDesc;
        nextRun = { desc: d, type: 'nextPage', cols: next.sec?.m_pSection.m_aCol ?? d.m_aCol, numStart: pd.numOffset };
      } else if (next.sec !== b.sec) nextRun = { desc: run.desc, type: 'continuous', cols: next.sec?.m_pSection.m_aCol ?? run.desc.m_aCol, numStart: null };
    }
    const sect = nextRun ? sectPrXml(run.desc, run.type, run.cols, run.numStart) : '';
    if (b.node.IsTextNode()) {
      const n = b.node as SwTextNode;
      // A page style break is the previous section's end; Word has no break attribute for it.
      body += paraXml(n, sect);
    } else {
      body += tableXml(b.node as SwTableNode, run.desc.PrintWidth());
      // A section cannot end in a table: an empty paragraph carries the break.
      if (sect) body += `<w:p><w:pPr>${sect}</w:pPr></w:p>`;
    }
    if (nextRun) run = nextRun;
  });
  // Page anchored objects are anchored in the first paragraph in Word.
  if (doc.m_aPageFlys.length) {
    const flys = doc.m_aPageFlys.map((f) => `<w:r>${drawingXml({ ...f, m_aHoriOrient: { ...f.m_aHoriOrient, m_eRelation: f.m_aHoriOrient.m_eRelation === RelOrientation.FRAME ? RelOrientation.PAGE_FRAME : f.m_aHoriOrient.m_eRelation }, m_aVertOrient: { ...f.m_aVertOrient, m_eRelation: f.m_aVertOrient.m_eRelation === RelOrientation.FRAME ? RelOrientation.PAGE_FRAME : f.m_aVertOrient.m_eRelation } })}</w:r>`).join('');
    body = body.replace(/^<w:p>(<w:pPr>.*?<\/w:pPr>)?/, (m) => m + flys);
    if (!body.startsWith('<w:p>')) body = `<w:p>${flys}</w:p>${body}`;
  }
  const finalSect = sectPrXml(run.desc, run.type, run.cols, run.numStart);
  const documentXml = `${HEAD}<w:document ${DOC_NS}><w:body>${body}${finalSect}</w:body></w:document>`;

  // --- styles (DocxAttributeOutput::StartStyle ... EndStyle) ---
  const styleXml = (type: 'paragraph' | 'character', f: SwFormat, extra = '', pPrFirst = ''): string => {
    const ws = { ...wordStyle(f.GetName()), id: sid(f.GetName()) };
    const parent = f.DerivedFrom();
    let set = f.m_aSet as SwAttrSet;
    // MSWordStyles::GetStyleData: static defaults that differ between Word and Writer, such as
    // the hyphenation (off in Writer, on with w:autoHyphenation in Word), go into Normal.
    if (ws.id === 'Normal' && !set.RES_PARATR_HYPHENZONE) set = { ...set, RES_PARATR_HYPHENZONE: (f.GetFormatAttr('RES_PARATR_HYPHENZONE') as SvxHyphenZoneItem) };
    const pPr = type === 'paragraph' ? pPrFirst + pPrInner(set) : '';
    const rPr = rPrXml(charOnly(set));
    return `<w:style w:type="${type}"${ws.id === 'Normal' || ws.id === 'DefaultParagraphFont' ? ' w:default="1"' : ''}${attr('styleId', ws.id)}><w:name${attr('val', ws.name)}/>${parent && parent.GetName() !== 'Default Character Style' ? `<w:basedOn${attr('val', sid(parent.GetName()))}/>` : ''}${extra}<w:qFormat/>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${rPr}</w:style>`;
  };
  let styles = `<w:docDefaults><w:rPrDefault>${rPrXml({ RES_CHRATR_FONT: POOL_DEFAULTS.RES_CHRATR_FONT, RES_CHRATR_FONTSIZE: POOL_DEFAULTS.RES_CHRATR_FONTSIZE })}</w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`;
  for (const c of doc.m_aTextFormatColls.values()) {
    const next = c.m_pNextTextFormatColl && c.m_pNextTextFormatColl !== c ? `<w:next${attr('val', sid(c.m_pNextTextFormatColl.GetName()))}/>` : '';
    // Headings carry their outline level, which Word's navigation and tables of contents use.
    const outline = /^Heading (\d)$/.exec(c.GetName());
    styles += styleXml('paragraph', c, next, outline ? `<w:outlineLvl${attr('val', Number(outline[1]) - 1)}/>` : '');
  }
  for (const cf of doc.m_aCharFormats.values()) styles += styleXml('character', cf);
  styles += '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style><w:style w:type="character" w:styleId="EndnoteReference"><w:name w:val="endnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>';
  const stylesXml = `${HEAD}<w:styles xmlns:w="${NS_W}">${styles}</w:styles>`;

  // --- numbering ---
  let numbering = '';
  for (const [rule, abs] of abstractOf) {
    numbering += `<w:abstractNum${attr('abstractNumId', abs)}><w:multiLevelType w:val="hybridMultilevel"/>`;
    for (let l = 0; l < 9; l++) {
      const f = rule.Get(l);
      const bullet = f.GetNumberingType() === NumberingType.CHAR_SPECIAL;
      const lvlText = bullet ? f.GetBulletChar() : f.GetListFormat().replace(/%(\d+)%/g, '%$1');
      const suff = f.GetLabelFollowedBy() === 'space' ? 'space' : f.GetLabelFollowedBy() === 'listtab' ? 'tab' : 'nothing';
      const ind = `<w:ind${attr('left', f.GetIndentAt())}${f.GetFirstLineIndent() < 0 ? attr('hanging', -f.GetFirstLineIndent()) : attr('firstLine', f.GetFirstLineIndent())}/>`;
      const tabs = suff === 'tab' ? `<w:tabs><w:tab w:val="num"${attr('pos', f.GetListtabPos())}/></w:tabs>` : '';
      numbering += `<w:lvl${attr('ilvl', l)}><w:start${attr('val', f.GetStart())}/>${numFmtXml(f.GetNumberingType())}${suff !== 'tab' ? `<w:suff${attr('val', suff)}/>` : ''}<w:lvlText${attr('val', lvlText)}/><w:lvlJc${attr('val', f.GetNumAdjust() === 'right' ? 'right' : f.GetNumAdjust() === 'center' ? 'center' : 'left')}/><w:pPr>${tabs}${ind}</w:pPr>${bullet ? ((bf) => `<w:rPr><w:rFonts${attr('ascii', bf)}${attr('hAnsi', bf)}${attr('cs', bf)} w:hint="default"/></w:rPr>`)(f.GetBulletFont() ?? 'OpenSymbol') : ''}</w:lvl>`;
    }
    numbering += '</w:abstractNum>';
  }
  for (const n of nums) numbering += `<w:num${attr('numId', n.id)}><w:abstractNumId${attr('val', n.abs)}/>${n.restart ? `<w:lvlOverride${attr('ilvl', n.restart.level)}><w:startOverride${attr('val', n.restart.start)}/></w:lvlOverride>` : ''}</w:num>`;

  // --- the package ---
  // DocxExport::WriteDocVars: the user fields with their contents.
  const docVars = doc.m_aUserFieldTypes.size ? `<w:docVars>${[...doc.m_aUserFieldTypes.values()].filter((t) => t.GetName()).map((t) => `<w:docVar w:name="${escapeXml(t.GetName())}" w:val="${escapeXml(t.GetContent())}"/>`).join('')}</w:docVars>` : '';
  // DocxExport's WriteFootnoteEndnotePr
  const notePr = (sKind: 'footnote' | 'endnote', r: SwEndNoteInfo, eNum: SwFootnoteNum): string => {
    const nDefault = sKind === 'footnote' ? NumberingType.ARABIC : NumberingType.ROMAN_LOWER;
    const s = `${r.m_aFormat !== nDefault && NUM_FMT[r.m_aFormat as NumberingType] ? `<w:numFmt${attr('val', NUM_FMT[r.m_aFormat as NumberingType]!)}/>` : ''}${r.m_nFootnoteOffset ? `<w:numStart${attr('val', r.m_nFootnoteOffset + 1)}/>` : ''}`
      + (eNum === SwFootnoteNum.FTNNUM_DOC ? '' : `<w:numRestart w:val="${eNum === SwFootnoteNum.FTNNUM_PAGE ? 'eachPage' : 'eachSect'}"/>`);
    return s ? `<w:${sKind}Pr>${s}</w:${sKind}Pr>` : '';
  };
  const settings = `${HEAD}<w:settings xmlns:w="${NS_W}">${doc.m_pDocumentRedlineManager.m_bRecord ? '<w:trackRevisions/>' : ''}<w:defaultTabStop w:val="709"/>${hyphenationSettings(doc)}${anyLeft ? '<w:evenAndOddHeaders/>' : ''}${notePr('footnote', doc.m_aFootnoteInfo, doc.m_aFootnoteInfo.m_eNum)}${notePr('endnote', doc.m_aEndNoteInfo, SwFootnoteNum.FTNNUM_DOC)}<w:compat>${doc.m_bParaSpaceMax ? '<w:doNotUseHTMLParagraphAutoSpacing/>' : ''}<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>${docVars}</w:settings>`;
  files.push({ name: 'word/document.xml', data: enc.encode(documentXml) });
  files.push({ name: 'word/styles.xml', data: enc.encode(stylesXml) });
  files.push({ name: 'word/settings.xml', data: enc.encode(settings) });
  addRel('styles', 'styles.xml');
  addRel('settings', 'settings.xml');
  overrides.push(['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'], ['/word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'], ['/word/settings.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml']);
  if (numbering) {
    files.push({ name: 'word/numbering.xml', data: enc.encode(`${HEAD}<w:numbering xmlns:w="${NS_W}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14">${numbering}</w:numbering>`) });
    addRel('numbering', 'numbering.xml');
    overrides.push(['/word/numbering.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml']);
  }
  const SEP = (tag: string) => `<w:${tag} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:${tag}><w:${tag} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:${tag}>`;
  if (footnotes.length) {
    files.push({ name: 'word/footnotes.xml', data: enc.encode(`${HEAD}<w:footnotes ${DOC_NS}>${SEP('footnote')}${footnotes.join('')}</w:footnotes>`) });
    addRel('footnotes', 'footnotes.xml');
    overrides.push(['/word/footnotes.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml']);
  }
  if (endnotes.length) {
    files.push({ name: 'word/endnotes.xml', data: enc.encode(`${HEAD}<w:endnotes ${DOC_NS}>${SEP('endnote')}${endnotes.join('')}</w:endnotes>`) });
    addRel('endnotes', 'endnotes.xml');
    overrides.push(['/word/endnotes.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml']);
  }
  if (comments.length) {
    files.push({ name: 'word/comments.xml', data: enc.encode(`${HEAD}<w:comments xmlns:w="${NS_W}">${comments.join('')}</w:comments>`) });
    addRel('comments', 'comments.xml');
    overrides.push(['/word/comments.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml']);
  }
  files.push({ name: 'word/_rels/document.xml.rels', data: enc.encode(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${docRels.join('')}</Relationships>`) });
  // XmlFilterBase::exportDocumentProperties
  const pkgRels = [`<Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="word/document.xml"/>`];
  for (const part of [writeCoreProperties(doc.m_xDocProps), writeAppProperties(doc.m_xDocProps, GetGeneratorString()), writeCustomProperties(doc.m_xDocProps)]) {
    if (!part) continue;
    files.push({ name: part.name, data: enc.encode(part.data) });
    overrides.push([`/${part.name}`, part.contentType]);
    pkgRels.push(`<Relationship Id="rId${pkgRels.length + 1}" Type="${part.relType}" Target="${part.name}"/>`);
  }
  files.push({ name: '_rels/.rels', data: enc.encode(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pkgRels.join('')}</Relationships>`) });
  const defaults = [...mediaTypes].map((m) => { const [ext, mime] = m.split('|'); return `<Default Extension="${ext}" ContentType="${mime}"/>`; }).join('');
  const contentTypes = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${defaults}${overrides.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('')}</Types>`;
  return writeZip([{ name: '[Content_Types].xml', data: enc.encode(contentTypes) }, ...files]);
}
