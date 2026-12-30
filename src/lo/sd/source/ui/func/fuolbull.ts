// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/func/fuolbull.cxx partial
// @upstream svx/source/sidebar/nbdtmg.cxx partial
// FuBulletAndPosition::SetCurrentBulletsNumbering's rules for switching bullets and numbers on:
// the first bullet and the first numbering of the type managers (BulletsTypeMgr::ApplyNumRule,
// NumberingTypeMgr::ApplyNumRule) on all levels of the rule in use. Toggling is
// OutlinerView::ToggleBulletsNumbering (outlvw.ts).
import { getContinuousNumberingLevels } from '../../../../i18npool/source/localedata/data/en_US.ts';
import { GetNumberingType, SVX_MAX_NUM, type SvxNumberFormat, type SvxNumRule } from '../../../../editeng/source/items/numitem.ts';
import { NumberingType } from '../../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { SdStyleSheetPool } from '../../core/stlpool.ts';

const levels = (r: SvxNumRule, fn: (f: SvxNumberFormat, i: number) => SvxNumberFormat): SvxNumRule => {
  const aDefault = SdStyleSheetPool.GetStandardNumRule();
  return Array.from({ length: SVX_MAX_NUM }, (_, i) => fn(r[i] ?? aDefault[i]!, i));
};

/** The rule bullets are switched on with: a good default bullet and indent, similar to what the master page offers. */
export function GetBulletToggleRule(_rRule: SvxNumRule): SvxNumRule {
  return Array.from({ length: SVX_MAX_NUM }, (_, i) => SdStyleSheetPool.setDefaultOutlineNumberFormatBulletAndIndent(i));
}

/** The rule numbers are switched on with (NumberingTypeMgr::ApplyNumRule, index 0), at the indents of the rule in use. */
export function GetNumberingToggleRule(rRule: SvxNumRule): SvxNumRule {
  const pNumSetting = getContinuousNumberingLevels()[0]!;
  return levels(rRule, (f) => {
    const isResetSize = pNumSetting.NumberingType !== GetNumberingType(f);
    const { cBullet, nAbsLSpace, nFirstLineOffset, nBulletColor, eNumAdjust, nCharTextDistance } = f;
    return {
      cBullet, nAbsLSpace, nFirstLineOffset, nNumType: pNumSetting.NumberingType as NumberingType,
      nBulletRelSize: isResetSize ? 100 : f.nBulletRelSize, 
      ...(pNumSetting.Prefix.trim() ? { sPrefix: pNumSetting.Prefix.trim() } : {}), ...(pNumSetting.Suffix.trim() ? { sSuffix: pNumSetting.Suffix.trim() } : {}),
      ...(nBulletColor !== undefined ? { nBulletColor } : {}), ...(eNumAdjust !== undefined ? { eNumAdjust } : {}), ...(nCharTextDistance !== undefined ? { nCharTextDistance } : {}),
    };
  });
}
