// The outliner's list rules (SvxNumRule, 1/100 mm) as the rule the shared Bullets and Numbering
// dialog edits (SwNumRule, twips), and back.
import { NumberingType } from '@lo/i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { GetNumberingType, SVX_MAX_NUM, type SvxNumRule, type SvxNumberFormat } from '@lo/editeng/source/items/numitem.ts';
import { MAXLEVEL, SwNumRule } from '@lo/sw/inc/numrule.ts';
import { SdStyleSheetPool } from '@lo/sd/source/core/stlpool.ts';
import { SvxAdjust } from '@lo/svx/source/svdraw/svdobj.ts';

const toTwips = (n: number) => Math.round(n * 1440 / 2540);
const fromTwips = (n: number) => Math.round(n * 2540 / 1440);

export function toNumRule(rRule: SvxNumRule): SwNumRule {
  const out = new SwNumRule('');
  const aDefault = SdStyleSheetPool.GetStandardNumRule();
  for (let i = 0; i < MAXLEVEL; i++) {
    const f = rRule[i] ?? aDefault[i]!, r = out.Get(i).Clone();
    r.SetNumberingType(GetNumberingType(f));
    r.SetListFormat(f.sPrefix ?? '', f.sSuffix ?? '', i);
    r.SetBulletChar(f.cBullet);
    r.SetBulletFont(f.sBulletFont ?? (r.IsItemize() ? 'OpenSymbol' : null));
    r.SetBulletRelSize(f.nBulletRelSize);
    r.SetBulletColor(f.nBulletColor ?? null);
    r.SetStart(f.nStart ?? 1);
    r.SetNumAdjust(f.eNumAdjust === SvxAdjust.Right ? 'right' : f.eNumAdjust === SvxAdjust.Center ? 'center' : 'left');
    r.SetIndentAt(toTwips(f.nAbsLSpace));
    r.SetFirstLineIndent(toTwips(f.nFirstLineOffset));
    out.Set(i, r);
  }
  return out;
}

/** The edited rule; an indent the dialog did not change keeps its exact value from the old rule. */
export function fromNumRule(rRule: SwNumRule, rOld: SvxNumRule, rShown: SwNumRule): SvxNumRule {
  const aDefault = SdStyleSheetPool.GetStandardNumRule();
  return Array.from({ length: SVX_MAX_NUM }, (_, i): SvxNumberFormat => {
    const f = rRule.Get(i), s = rShown.Get(i), o = rOld[i] ?? aDefault[i]!;
    const eType = f.GetNumberingType(), bItemize = f.IsItemize();
    // a number is as large as the text, a new bullet as the old one was
    const nRel = bItemize === s.IsItemize() || f.GetBulletRelSize() !== s.GetBulletRelSize() ? f.GetBulletRelSize() : bItemize ? 45 : 100;
    return {
      cBullet: f.GetBulletChar(), nBulletRelSize: nRel,
      nAbsLSpace: f.GetIndentAt() === s.GetIndentAt() ? o.nAbsLSpace : fromTwips(f.GetIndentAt()),
      nFirstLineOffset: f.GetFirstLineIndent() === s.GetFirstLineIndent() ? o.nFirstLineOffset : fromTwips(f.GetFirstLineIndent()),
      ...(eType !== NumberingType.CHAR_SPECIAL ? { nNumType: eType } : {}),
      ...(!bItemize && f.GetPrefix() ? { sPrefix: f.GetPrefix() } : {}), ...(!bItemize && f.GetSuffix() ? { sSuffix: f.GetSuffix() } : {}),
      ...(f.GetStart() !== 1 ? { nStart: f.GetStart() } : {}),
      ...(bItemize && f.GetBulletFont() && f.GetBulletFont() !== 'OpenSymbol' ? { sBulletFont: f.GetBulletFont()! } : {}),
      ...(f.GetBulletColor() ? { nBulletColor: f.GetBulletColor() } : {}),
      ...(f.GetNumAdjust() !== 'left' ? { eNumAdjust: f.GetNumAdjust() === 'right' ? SvxAdjust.Right : SvxAdjust.Center } : {}),
      ...(o.nCharTextDistance !== undefined ? { nCharTextDistance: o.nCharTextDistance } : {}),
    };
  });
}
