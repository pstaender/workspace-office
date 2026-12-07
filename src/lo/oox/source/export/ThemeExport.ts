// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/export/ThemeExport.cxx reduced
// ThemeExport::write: a theme part (a:theme) with its colour scheme (writeColorSet), font scheme
// (writeFontScheme) and format scheme. Reduced: the theme is a plain record of a name, the twelve
// colours of its colour set as RGB and the Latin typefaces of the major and minor fonts (the
// Asian and complex ones are written empty, as upstream does for a theme font without a
// typeface); the format scheme is the default one model::FormatScheme's ensure*List functions
// make (three solid placeholder-colour fills and background fills, three thin solid lines, three
// empty effect styles); transparent colours, colour transformations, gradients, patterns and
// pictures are not written.
import { escapeXml } from '../../../xmloff/source/core/xmlparse.ts';

/** model::Theme, reduced. Colours as "#rrggbb", in the order of ThemeColorType (dk1, lt1, dk2, lt2, accent1–6, hlink, folHlink). */
export interface ThemeModel {
  aName: string;
  aColorSetName: string;
  aColors: readonly string[];
  /** The major (headings) and minor (body) fonts' Latin typefaces. */
  aMajorLatin: string;
  aMinorLatin: string;
}

const constTokenArray = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'] as const;

/** svx::ColorSets' "LibreOffice" colour set, the default of a theme. */
export const LIBREOFFICE_COLOR_SET: readonly string[] = ['#000000', '#ffffff', '#000000', '#ffffff', '#18a303', '#0369a3', '#a33e03', '#8e03a3', '#c99c00', '#c9211e', '#0000ee', '#551a8b'];

const I32SHEX = (s: string): string => s.replace(/^#/, '').toUpperCase().padStart(6, '0');

/** fillAttrList: the typeface, its pitch and family and character set ('typeface' is mandatory). */
function fillAttrList(sTypeface: string): string {
  if (!sTypeface) return ' typeface=""';
  return ` typeface="${escapeXml(sTypeface)}" pitchFamily="0" charset="1"`;
}

function writeFontScheme(rTheme: ThemeModel): string {
  return `<a:majorFont><a:latin${fillAttrList(rTheme.aMajorLatin)}/><a:ea${fillAttrList('')}/><a:cs${fillAttrList('')}/></a:majorFont>`
    + `<a:minorFont><a:latin${fillAttrList(rTheme.aMinorLatin)}/><a:ea${fillAttrList('')}/><a:cs${fillAttrList('')}/></a:minorFont>`;
}

function writeColorSet(aColors: readonly string[]): string {
  return constTokenArray.map((t, i) => `<a:${t}><a:srgbClr val="${I32SHEX(aColors[i] ?? '#000000')}"/></a:${t}>`).join('');
}

function writeFormatScheme(): string {
  // Format Scheme: 3 or more per list but only 3 will be used currently
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = '<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:prstDash val="solid"/><a:miter/></a:ln>';
  const effect = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  return `<a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst>`
    + `<a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst>`;
}

export const THEME_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.theme+xml';

/** ThemeExport::write: the theme part's XML. */
export function ThemeExport_write(rTheme: ThemeModel): string {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${escapeXml(rTheme.aName)}">`
    + '<a:themeElements>'
    + `<a:clrScheme name="${escapeXml(rTheme.aColorSetName)}">${writeColorSet(rTheme.aColors)}</a:clrScheme>`
    + `<a:fontScheme name="${escapeXml(rTheme.aName)}">${writeFontScheme(rTheme)}</a:fontScheme>`
    + `<a:fmtScheme>${writeFormatScheme()}</a:fmtScheme>`
    + '</a:themeElements></a:theme>';
}
