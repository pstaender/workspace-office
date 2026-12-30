// The fields of cui's character tabs (Font, Font Effects) and paragraph tabs (Indents & Spacing),
// reduced, shared by the apps' Character, Paragraph and style dialogs. The values are neutral
// (points, centimetres, #rrggbb), each app converts them from and to its attributes; fields only
// one app has are its children.
import type { ReactNode } from 'react';
import { t } from '../i18n.ts';
import type { AnyController as Controller } from '../appcontroller.ts';
import { Field } from './Dialogs.tsx';
import { FontNameField, FontSizeCombo } from './FontBoxes.tsx';

export type CharLineStyle = 'none' | 'single' | 'double' | 'dotted' | 'dash' | 'wave' | 'bold';
export type CharCaseMap = 'none' | 'uppercase' | 'lowercase' | 'capitalize' | 'smallcaps';
/** The character attributes the fields show; color null is automatic. */
export interface CharFieldValues {
  font: string; size: number; underline: CharLineStyle; overline: CharLineStyle; casemap: CharCaseMap; color: string | null;
  bold: boolean; italic: boolean; strike: boolean; outline: boolean; shadow: boolean;
}
/** What the fields give: no size when the size box has none in FontSizeBox's range. */
export type CharFieldResult = Omit<CharFieldValues, 'size'> & { size?: number };

function LineStyleField({ name, label, value }: { name: string; label: string; value: CharLineStyle }) {
  return (
    <Field label={label}>
      <select name={name} defaultValue={value}>
        <option value="none">{t('char.none')}</option><option value="single">{t('char.single')}</option><option value="double">{t('char.double')}</option><option value="dotted">{t('char.dotted')}</option><option value="dash">{t('char.dash')}</option>
        {/* styles a document brings, which the list does not offer */}
        {(value === 'wave' || value === 'bold') && <option value={value}>{t(value === 'wave' ? 'char.wave' : 'char.bold')}</option>}
      </select>
    </Field>
  );
}

export function CharFields({ c, value: v, children }: { c: Controller; value: CharFieldValues; children?: ReactNode }) {
  return (
    <>
      <Field label={t('char.font')}><FontNameField c={c} name="font" label={t('char.font')} value={v.font} /></Field>
      <Field label={t('char.size')}><FontSizeCombo name="size" label={t('char.size')} value={v.size} /></Field>
      <LineStyleField name="underline" label={t('char.underline')} value={v.underline} />
      <LineStyleField name="overline" label={t('char.overline')} value={v.overline} />
      <Field label={t('char.case')}><select name="casemap" defaultValue={v.casemap}><option value="none">{t('char.asTyped')}</option><option value="uppercase">{t('char.uppercase')}</option><option value="lowercase">{t('char.lowercase')}</option><option value="capitalize">{t('char.capitalize')}</option><option value="smallcaps">{t('char.smallcaps')}</option></select></Field>
      <Field label={t('char.color')}><input name="color" type="color" defaultValue={v.color ?? '#000000'} /></Field>
      <label className="check"><input name="auto" type="checkbox" defaultChecked={v.color === null} /> {t('char.autoColor')}</label>
      <label className="check"><input name="bold" type="checkbox" defaultChecked={v.bold} /> {t('char.bold')}</label>
      <label className="check"><input name="italic" type="checkbox" defaultChecked={v.italic} /> {t('char.italic')}</label>
      <label className="check"><input name="strike" type="checkbox" defaultChecked={v.strike} /> {t('char.strike')}</label>
      <label className="check"><input name="outline" type="checkbox" defaultChecked={v.outline} /> {t('char.outline')}</label>
      <label className="check"><input name="shadow" type="checkbox" defaultChecked={v.shadow} /> {t('char.shadow')}</label>
      {children}
    </>
  );
}

// The size box takes a decimal comma too; a size out of FontSizeBox's range is not applied.
const readSize = (f: FormData): { size?: number } => { const v = parseFloat(String(f.get('size')).replace(',', '.')); return v >= 1 && v <= 999.9 ? { size: v } : {}; };
export const readCharFields = (f: FormData): CharFieldResult => ({
  font: String(f.get('font')).trim(), ...readSize(f), bold: !!f.get('bold'), italic: !!f.get('italic'),
  underline: String(f.get('underline')) as CharLineStyle, overline: String(f.get('overline')) as CharLineStyle, strike: !!f.get('strike'),
  color: f.get('auto') ? null : String(f.get('color')), casemap: String(f.get('casemap')) as CharCaseMap, outline: !!f.get('outline'), shadow: !!f.get('shadow'),
});

export type ParaAdjust = 'left' | 'center' | 'right' | 'block';
export type ParaLineRule = 'proportional' | 'min' | 'fix' | 'leading';
/** The paragraph attributes the fields show, lengths in centimetres (the line spacing's value in percent or centimetres). */
export interface ParaFieldValues { adjust: ParaAdjust; left: number; right: number; first: number; upper: number; lower: number; rule: ParaLineRule; lsvalue: number }

export function ParaFields({ value: v, leading, children }: { value: ParaFieldValues; /** Whether the text engine has the Leading rule. */ leading?: boolean; children?: ReactNode }) {
  return (
    <>
      <Field label={t('para.alignment')}><select name="adjust" defaultValue={v.adjust}><option value="left">{t('para.left')}</option><option value="center">{t('para.center')}</option><option value="right">{t('para.right')}</option><option value="block">{t('para.justified')}</option></select></Field>
      <Field label={t('para.before')}><input name="left" type="number" step="any" defaultValue={v.left} /></Field>
      <Field label={t('para.after')}><input name="right" type="number" step="any" defaultValue={v.right} /></Field>
      <Field label={t('para.firstLine')}><input name="first" type="number" step="any" defaultValue={v.first} /></Field>
      <Field label={t('para.above')}><input name="upper" type="number" step="any" min="0" defaultValue={v.upper} /></Field>
      <Field label={t('para.below')}><input name="lower" type="number" step="any" min="0" defaultValue={v.lower} /></Field>
      <Field label={t('para.lineSpacing')}><select name="rule" defaultValue={v.rule}><option value="proportional">{t('para.proportional')}</option><option value="min">{t('para.atLeast')}</option>{leading && <option value="leading">{t('para.leading')}</option>}<option value="fix">{t('para.fixed')}</option></select></Field>
      <Field label={t('para.lineSpacingValue')}><input name="lsvalue" type="number" step="any" min="0" defaultValue={v.lsvalue} /></Field>
      {children}
    </>
  );
}

const cm = (f: FormData, k: string): number => parseFloat(String(f.get(k)) || '0');
export const readParaFields = (f: FormData): ParaFieldValues => ({
  adjust: String(f.get('adjust')) as ParaAdjust, left: cm(f, 'left'), right: cm(f, 'right'), first: cm(f, 'first'), upper: cm(f, 'upper'), lower: cm(f, 'lower'),
  rule: String(f.get('rule')) as ParaLineRule, lsvalue: parseFloat(String(f.get('lsvalue'))),
});
