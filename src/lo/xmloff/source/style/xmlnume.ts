// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/style/xmlnume.cxx reduced
// @upstream xmloff/source/style/xmlnumi.cxx reduced
// List styles (text:list-style) as the outliner's numbering rules: SvxXMLNumRuleExport::
// exportLevelStyle and SvxXMLListStyleContext with its level contexts. Reduced to what
// SvxNumberFormat keeps: bullets and numbers in the label width and position mode (a label
// alignment is read as its margins); graphic bullets are read as plain ones, which the caller
// reports, and list formats, display levels and character styles are left out. Writer's list
// styles, with all of these, are read and written by its own filter.
import { child, childElements, escapeXml, type XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100, convertMm100ToMeasure } from '../core/xmluconv.ts';
import { getNumberingType, makeNumberingIdentifier, NumberingType } from '../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { GetNumberingType, SVX_MAX_NUM, type SvxNumberFormat, type SvxNumRule } from '../../../editeng/source/items/numitem.ts';
import { RecodeBullet } from '../../../unotools/source/misc/fontcvt.ts';
import { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';

/** SvxXMLNumRuleExport::exportLevelStyle: a level of a list style. */
function exportLevelStyle(f: SvxNumberFormat, nLevel: number): string {
  const eType = GetNumberingType(f);
  const nMinLabelWidth = -f.nFirstLineOffset, nSpaceBefore = f.nAbsLSpace - nMinLabelWidth;
  const sAffix = `${f.sPrefix ? ` style:num-prefix="${escapeXml(f.sPrefix)}"` : ''}${f.sSuffix ? ` style:num-suffix="${escapeXml(f.sSuffix)}"` : ''}`;
  const sAdjust = f.eNumAdjust === SvxAdjust.Right ? 'end' : f.eNumAdjust === SvxAdjust.Center ? 'center' : '';
  const sProps = `<style:list-level-properties${nSpaceBefore ? ` text:space-before="${convertMm100ToMeasure(nSpaceBefore)}"` : ''}${nMinLabelWidth ? ` text:min-label-width="${convertMm100ToMeasure(nMinLabelWidth)}"` : ''}${f.nCharTextDistance ? ` text:min-label-distance="${convertMm100ToMeasure(f.nCharTextDistance)}"` : ''}${sAdjust ? ` fo:text-align="${sAdjust}"` : ''}/>`;
  const bBullet = eType === NumberingType.CHAR_SPECIAL || eType === NumberingType.BITMAP;
  const sFont = f.sBulletFont ?? (bBullet ? 'OpenSymbol' : '');
  const sText = `<style:text-properties${sFont ? ` fo:font-family="${escapeXml(sFont)}"` : ''} ${f.nBulletColor ? `fo:color="${f.nBulletColor}"` : 'style:use-window-font-color="true"'} fo:font-size="${f.nBulletRelSize}%"/>`;
  if (bBullet) return `<text:list-level-style-bullet text:level="${nLevel + 1}"${sAffix} text:bullet-char="${escapeXml(f.cBullet)}">${sProps}${sText}</text:list-level-style-bullet>`;
  // text:num-format="...", style:num-letter-sync
  const bSync = eType === NumberingType.CHARS_UPPER_LETTER_N || eType === NumberingType.CHARS_LOWER_LETTER_N;
  const sFormat = eType === NumberingType.NUMBER_NONE ? '' : eType === NumberingType.CHARS_UPPER_LETTER_N ? 'A' : eType === NumberingType.CHARS_LOWER_LETTER_N ? 'a' : makeNumberingIdentifier(eType) ?? '1';
  return `<text:list-level-style-number text:level="${nLevel + 1}"${sAffix} style:num-format="${escapeXml(sFormat)}"${bSync ? ' style:num-letter-sync="true"' : ''}${(f.nStart ?? 1) !== 1 ? ` text:start-value="${f.nStart}"` : ''}>${sProps}${sText}</text:list-level-style-number>`;
}

/** SvxXMLNumRuleExport::exportNumberingRule: a rule as the content of a text:list-style. */
export const ExportLevelStyles = (aRule: SvxNumRule): string => aRule.map(exportLevelStyle).join('');
export const ExportListStyle = (rName: string, aRule: SvxNumRule): string => `<text:list-style style:name="${escapeXml(rName)}">${ExportLevelStyles(aRule)}</text:list-style>`;

/** SvxXMLListStyleContext::CreateAndInsertLate's rule of a text:list-style; the levels it does not have are the default's. */
export function ImportListStyle(e: XmlElement, rDefault: SvxNumRule, lost?: Set<string>): SvxNumRule {
  const out = Array.from({ length: SVX_MAX_NUM }, (_, i): SvxNumberFormat => rDefault[i] ?? rDefault.at(-1)!);
  for (const l of childElements(e)) {
    const n = Number(l.attrs.get('text:level') ?? 0) - 1;
    if (!(n >= 0 && n < SVX_MAX_NUM) || !/^text:list-level-style-(bullet|number|image)$/.test(l.name)) continue;
    const props = child(l, 'style:list-level-properties'), t = child(l, 'style:text-properties');
    const m = (k: string) => convertMeasureToMm100(props?.attrs.get(k)) ?? 0;
    const label = child(props, 'style:list-level-label-alignment');
    const nMinLabelWidth = m('text:min-label-width');
    let nAbsLSpace = m('text:space-before') + nMinLabelWidth, nFirstLineOffset = nMinLabelWidth ? -nMinLabelWidth : 0;
    if (label && props?.attrs.get('text:list-level-position-and-space-mode') === 'label-alignment') {
      nAbsLSpace = convertMeasureToMm100(label.attrs.get('fo:margin-left')) ?? 0;
      nFirstLineOffset = convertMeasureToMm100(label.attrs.get('fo:text-indent')) ?? 0;
    }
    const nSize = /^\s*([\d.]+)%/.exec(t?.attrs.get('fo:font-size') ?? '');
    const f: SvxNumberFormat = { cBullet: '', nBulletRelSize: nSize ? Math.round(Number(nSize[1])) : 100, nAbsLSpace, nFirstLineOffset };
    const sColor = t?.attrs.get('fo:color');
    if (sColor && t?.attrs.get('style:use-window-font-color') !== 'true') f.nBulletColor = sColor.toLowerCase();
    const sPrefix = l.attrs.get('style:num-prefix'), sSuffix = l.attrs.get('style:num-suffix');
    if (sPrefix) f.sPrefix = sPrefix;
    if (sSuffix) f.sSuffix = sSuffix;
    const sAlign = props?.attrs.get('fo:text-align');
    if (sAlign === 'end' || sAlign === 'right') f.eNumAdjust = SvxAdjust.Right;
    else if (sAlign === 'center') f.eNumAdjust = SvxAdjust.Center;
    const nDist = m('text:min-label-distance');
    if (nDist) f.nCharTextDistance = nDist;
    const sFont = (t?.attrs.get('fo:font-family') ?? t?.attrs.get('style:font-name'))?.replace(/^'(.*)'$/, '$1');
    if (l.name === 'text:list-level-style-number') {
      const sFormat = l.attrs.get('style:num-format') ?? '';
      let nType: NumberingType = sFormat === '' ? NumberingType.NUMBER_NONE : getNumberingType(sFormat) ?? NumberingType.ARABIC;
      if (l.attrs.get('style:num-letter-sync') === 'true') {
        if (nType === NumberingType.CHARS_UPPER_LETTER) nType = NumberingType.CHARS_UPPER_LETTER_N;
        else if (nType === NumberingType.CHARS_LOWER_LETTER) nType = NumberingType.CHARS_LOWER_LETTER_N;
      }
      f.nNumType = nType;
      const nStart = Number(l.attrs.get('text:start-value') ?? 1);
      if (nStart >= 0 && nStart !== 1) f.nStart = nStart;
      if (sFont) f.sBulletFont = sFont;
    } else if (l.name === 'text:list-level-style-bullet') {
      const cBullet = l.attrs.get('text:bullet-char') ?? '';
      f.cBullet = RecodeBullet(cBullet);
      // a symbol font's character that OpenSymbol shows has that font
      if (sFont && f.cBullet === cBullet && !/^(OpenSymbol|StarSymbol)$/i.test(sFont)) f.sBulletFont = sFont;
    } else {
      f.cBullet = '•';
      lost?.add('Graphic bullets');
    }
    out[n] = f;
  }
  return out;
}
