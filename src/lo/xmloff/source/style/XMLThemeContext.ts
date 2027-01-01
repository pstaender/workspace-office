// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/style/XMLThemeContext.cxx reduced
// @upstream xmloff/source/core/xmlexp.cxx partial
// The loext:theme element, read (XMLThemeContext, XMLThemeColorsContext and XMLColorContext as one
// function over the parsed element) and written (SvXMLExport::ExportThemeElement).
import { ColorSet, convertToThemeColorType } from '../../../docmodel/source/theme/ColorSet.ts';
import { Theme } from '../../../docmodel/source/theme/Theme.ts';
import { child, childElements, escapeXml, type XmlElement } from '../core/xmlparse.ts';

/** In the order of ThemeColorType. */
const aColorTokens = ['dark1', 'light1', 'dark2', 'light2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hyperlink', 'followed-hyperlink'] as const;

/** The theme of an element holding a loext:theme; null without one that has colours. */
export function ImportThemeElement(pParent: XmlElement | undefined): Theme | null {
  const pTheme = child(pParent, 'loext:theme');
  const pColors = child(pTheme, 'loext:theme-colors');
  if (!pTheme || !pColors) return null;
  const aTheme = new Theme(pTheme.attrs.get('loext:name') ?? '');
  const pColorSet = new ColorSet(pColors.attrs.get('loext:name') ?? '');
  for (const e of childElements(pColors)) {
    if (e.name !== 'loext:color') continue;
    const aColor = e.attrs.get('loext:color') ?? '';
    const eType = convertToThemeColorType((aColorTokens as readonly string[]).indexOf(e.attrs.get('loext:name') ?? ''));
    if (/^#[0-9a-f]{6}$/i.test(aColor)) pColorSet.add(eType, aColor.toLowerCase());
  }
  aTheme.setColorSet(pColorSet);
  return aTheme;
}

/** SvXMLExport::ExportThemeElement */
export function ExportThemeElement(pTheme: Theme | null): string {
  if (!pTheme) return '';
  const name = (s: string) => (s ? ` loext:name="${escapeXml(s)}"` : '');
  const pColorSet = pTheme.getColorSet();
  if (!pColorSet) return `<loext:theme${name(pTheme.GetName())}/>`;
  const aColors = aColorTokens.map((s, n) => `<loext:color loext:name="${s}" loext:color="${pColorSet.getColor(convertToThemeColorType(n))}"/>`).join('');
  return `<loext:theme${name(pTheme.GetName())}><loext:theme-colors${name(pColorSet.getName())}>${aColors}</loext:theme-colors></loext:theme>`;
}
