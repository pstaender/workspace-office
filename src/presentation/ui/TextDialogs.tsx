// The text dialogs: Format > Character and Paragraph (sd's SdCharDlg and SdParagraphDlg with cui's
// tab pages, reduced to the fields shared with Writer and the ones only the outliner has), Bullets
// and Numbering (sd's OutlineBulletDlg, the shared dialog), Hyperlink and the Find and Replace bar.
// They show the selection's attributes; only fields that were changed are applied, so that what a
// mixed selection differs in stays as it is.
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Actions, Field, Modal } from '@shell/ui/Dialogs.tsx';
import { CharFields, ParaFields, readCharFields, readParaFields, type CharLineStyle, type ParaAdjust } from '@shell/ui/CharParaFields.tsx';
import { NumBulletDialog } from '@shell/ui/NumBulletDialog.tsx';
import { HyperlinkDialog } from '@shell/ui/HyperlinkDialog.tsx';
import { FindReplaceBar } from '@shell/ui/FindReplaceBar.tsx';
import { t } from '@shell/i18n.ts';
import type { EditCharItems, EditLineStyle } from '@lo/editeng/source/editeng/ContentNode.ts';
import type { EditParaItems } from '@lo/editeng/source/outliner/outlobj.ts';
import type { SvxTabAdjust, SvxTabStop } from '@lo/editeng/source/items/paraitem.ts';
import { DFLT_ESC_AUTO_SUB, DFLT_ESC_AUTO_SUPER, DFLT_ESC_PROP, DFLT_ESC_SUB, DFLT_ESC_SUPER, MAX_ESC_POS } from '@lo/editeng/source/items/svxfont.ts';
import { SvxAdjust } from '@lo/svx/source/svdraw/svdobj.ts';
import { ALL_LEVELS } from '@lo/cui/source/tabpages/numpages.ts';
import { applyCharItems, applyNumRule, applyParaItems, charAttribs, currentNumRule, escapementOf, paraAttribs } from '../textformat.ts';
import { fromNumRule, toNumRule } from '../numrules.ts';
import { insertHyperlink, linkAtCursor } from '../hyperlinks.ts';
import { findNext, replaceAll, replaceNext } from '../search.ts';

/** 1/100 mm in points, to a tenth, and in centimetres. */
const toPt = (n: number) => Math.round((n * 72 / 2540) * 10) / 10;
const fromPt = (pt: number) => Math.round(pt * 2540 / 72);
const toCm = (n: number) => Math.round(n) / 1000;
const fromCm = (cm: number) => Math.round(cm * 1000);

/** The dialogs' form: apply gets the fields as they were shown and as they are now. */
function AttributeDialog({ c, title, children, apply }: { c: Controller; title: string; children: ReactNode; apply: (shown: FormData, now: FormData) => void }) {
  const shown = useRef<FormData | null>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    c.setDialog(null);
    apply(shown.current ?? new FormData(), new FormData(e.currentTarget));
    c.focusEditor();
  };
  return (
    <Modal c={c} title={title}>
      <form method="dialog" onSubmit={submit}>
        {children}
        <span hidden ref={(el) => { const f = el?.closest('form'); if (f && !shown.current) shown.current = new FormData(f); }} />
        <Actions c={c} />
      </form>
    </Modal>
  );
}
/** The values that differ from the ones shown. */
function changed<T extends object>(shown: T, now: T): Partial<T> {
  return Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((shown as Record<string, unknown>)[k]))) as Partial<T>;
}

const lineStyle = (e: EditLineStyle | undefined): CharLineStyle => (e === true ? 'single' : e || 'none');
const toLineStyle = (e: CharLineStyle): EditLineStyle => (e === 'single' ? true : e === 'none' ? false : e);

/** The fields of the Character dialog only Impress has here: highlighting and the Position page. */
function readExtra(f: FormData) {
  const position = String(f.get('position'));
  return {
    highlight: f.get('nohighlight') ? null : String(f.get('highlight')),
    position: position === 'normal' ? { position } : { position, auto: !!f.get('escauto'), raise: parseFloat(String(f.get('raise'))) || 0, relSize: parseFloat(String(f.get('relsize'))) || DFLT_ESC_PROP },
    spacing: parseFloat(String(f.get('spacing')).replace(',', '.')) || 0,
  };
}

export function Character({ c }: { c: Controller }) {
  const r = useMemo(() => charAttribs(c), [c]);
  const esc = escapementOf(r), nEsc = r.EE_CHAR_ESCAPEMENT ?? 0;
  const [position, setPosition] = useState<'normal' | 'super' | 'sub'>(esc === 'off' ? 'normal' : esc);
  const [auto, setAuto] = useState(esc === 'off' || Math.abs(nEsc) > MAX_ESC_POS);
  const [none, setNone] = useState(!r.EE_CHAR_BKGCOLOR);
  return (
    <AttributeDialog c={c} title={t('presentation.character')} apply={(a, b) => {
      const v = changed(readCharFields(a), readCharFields(b)), x = changed(readExtra(a), readExtra(b));
      const out: Record<string, unknown> = {};
      if (v.font) out.EE_CHAR_FONTINFO = v.font;
      if (v.size !== undefined) out.EE_CHAR_FONTHEIGHT = fromPt(v.size);
      if (v.bold !== undefined) out.EE_CHAR_WEIGHT = v.bold;
      if (v.italic !== undefined) out.EE_CHAR_ITALIC = v.italic;
      if (v.strike !== undefined) out.EE_CHAR_STRIKEOUT = v.strike;
      if (v.outline !== undefined) out.EE_CHAR_OUTLINE = v.outline;
      if (v.shadow !== undefined) out.EE_CHAR_SHADOW = v.shadow;
      if (v.underline !== undefined) out.EE_CHAR_UNDERLINE = toLineStyle(v.underline);
      if (v.overline !== undefined) out.EE_CHAR_OVERLINE = toLineStyle(v.overline);
      if (v.casemap !== undefined) out.EE_CHAR_CASEMAP = v.casemap;
      if (v.color !== undefined) out.EE_CHAR_COLOR = v.color;
      if (x.highlight !== undefined) out.EE_CHAR_BKGCOLOR = x.highlight;
      if (x.spacing !== undefined) out.EE_CHAR_KERNING = fromPt(x.spacing);
      const p = x.position;
      if (p) {
        const bSuper = p.position === 'super';
        out.EE_CHAR_ESCAPEMENT = p.position === 'normal' ? 0 : p.auto ? (bSuper ? DFLT_ESC_AUTO_SUPER : DFLT_ESC_AUTO_SUB) : (bSuper ? 1 : -1) * Math.min(MAX_ESC_POS, Math.max(1, Math.round(p.raise!)));
        out.EE_CHAR_ESCAPEMENT_PROP = p.position === 'normal' ? 100 : Math.min(100, Math.max(1, Math.round(p.relSize!)));
      }
      if (Object.keys(out).length) applyCharItems(c, out as EditCharItems);
    }}>
      <CharFields c={c} value={{
        font: r.EE_CHAR_FONTINFO ?? '', size: r.EE_CHAR_FONTHEIGHT !== undefined ? toPt(r.EE_CHAR_FONTHEIGHT) : NaN, underline: lineStyle(r.EE_CHAR_UNDERLINE), overline: lineStyle(r.EE_CHAR_OVERLINE),
        casemap: r.EE_CHAR_CASEMAP ?? 'none', color: r.EE_CHAR_COLOR ?? null, bold: !!r.EE_CHAR_WEIGHT, italic: !!r.EE_CHAR_ITALIC, strike: !!r.EE_CHAR_STRIKEOUT, outline: !!r.EE_CHAR_OUTLINE, shadow: !!r.EE_CHAR_SHADOW,
      }}>
        <Field label={t('char.highlight')}><input name="highlight" type="color" defaultValue={r.EE_CHAR_BKGCOLOR || '#ffff00'} onChange={() => setNone(false)} /></Field>
        <label className="check"><input name="nohighlight" type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} /> {t('char.noHighlight')}</label>
        <Field label={t('char.position')}>
          <select name="position" value={position} onChange={(e) => setPosition(e.target.value as typeof position)}>
            <option value="normal">{t('char.normal')}</option><option value="super">{t('char.superscript')}</option><option value="sub">{t('char.subscript')}</option>
          </select>
        </Field>
        {position !== 'normal' && <>
          <label className="check"><input name="escauto" type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> {t('char.automatic')}</label>
          <Field label={t('char.raise')}><input name="raise" type="number" min={1} max={MAX_ESC_POS} readOnly={auto} key={position} defaultValue={nEsc && Math.abs(nEsc) <= MAX_ESC_POS ? Math.abs(nEsc) : Math.abs(position === 'super' ? DFLT_ESC_SUPER : DFLT_ESC_SUB)} /></Field>
          <Field label={t('char.relSize')}><input name="relsize" type="number" min={1} max={100} defaultValue={nEsc ? r.EE_CHAR_ESCAPEMENT_PROP ?? DFLT_ESC_PROP : DFLT_ESC_PROP} /></Field>
        </>}
        <Field label={t('char.spacing')}><input name="spacing" type="number" step="0.1" defaultValue={toPt(r.EE_CHAR_KERNING ?? 0)} /></Field>
      </CharFields>
    </AttributeDialog>
  );
}

const ADJUST: [SvxAdjust, ParaAdjust][] = [[SvxAdjust.Left, 'left'], [SvxAdjust.Center, 'center'], [SvxAdjust.Right, 'right'], [SvxAdjust.Block, 'block']];

/** The Tabs page: the tab stops with their types, one added or removed at a time. */
function TabStops({ value }: { value: readonly SvxTabStop[] }) {
  const [tabs, setTabs] = useState<readonly SvxTabStop[]>(value);
  const [pos, setPos] = useState('');
  const [type, setType] = useState<SvxTabAdjust>('left');
  const TYPES: [SvxTabAdjust, string][] = [['left', t('para.left')], ['center', t('para.center')], ['right', t('para.right')], ['decimal', t('para.tabDecimal')]];
  const add = () => {
    const n = fromCm(parseFloat(pos.replace(',', '.')));
    if (!Number.isFinite(n)) return;
    setTabs([...tabs.filter((x) => x.nTabPos !== n), { nTabPos: n, ...(type !== 'left' ? { eAdjustment: type } : {}) }].sort((a, b) => a.nTabPos - b.nTabPos));
    setPos('');
  };
  return (
    <fieldset className="tab-stops">
      <legend>{t('para.tabs')}</legend>
      <input type="hidden" name="tabs" value={JSON.stringify(tabs)} />
      <ul>
        {tabs.map((x) => (
          <li key={x.nTabPos}>{toCm(x.nTabPos)} cm, {TYPES.find(([e]) => e === (x.eAdjustment ?? 'left'))?.[1]}
            <button type="button" aria-label={`${t('para.tabRemove')} ${toCm(x.nTabPos)}`} onClick={() => setTabs(tabs.filter((y) => y !== x))}>×</button></li>
        ))}
      </ul>
      <Field label={t('para.tabPosition')}><input type="number" step="any" value={pos} onChange={(e) => setPos(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} /></Field>
      <Field label={t('para.tabType')}><select value={type} onChange={(e) => setType(e.target.value as SvxTabAdjust)}>{TYPES.map(([e, l]) => <option key={e} value={e}>{l}</option>)}</select></Field>
      <button type="button" onClick={add}>{t('para.tabAdd')}</button>
    </fieldset>
  );
}

export function Paragraph({ c }: { c: Controller }) {
  const r = useMemo(() => paraAttribs(c), [c]);
  const ls = r.EE_PARA_SBL ?? { rule: 'proportional' as const, value: 100 };
  return (
    <AttributeDialog c={c} title={t('presentation.paragraph')} apply={(a, b) => {
      const s0 = readParaFields(a), s1 = readParaFields(b), v = changed(s0, s1);
      const out: { -readonly [K in keyof EditParaItems]: EditParaItems[K] } = {};
      if (v.adjust) out.EE_PARA_JUST = ADJUST.find(([, k]) => k === v.adjust)![0];
      if (v.left !== undefined) out.EE_PARA_LRSPACE_LEFT = fromCm(v.left);
      if (v.right !== undefined) out.EE_PARA_LRSPACE_RIGHT = fromCm(v.right);
      if (v.first !== undefined) out.EE_PARA_LRSPACE_FIRST = fromCm(v.first);
      if (v.upper !== undefined) out.EE_PARA_ULSPACE_UPPER = fromCm(v.upper);
      if (v.lower !== undefined) out.EE_PARA_ULSPACE_LOWER = fromCm(v.lower);
      if ((v.rule !== undefined || v.lsvalue !== undefined) && s1.lsvalue > 0) out.EE_PARA_SBL = { rule: s1.rule, value: s1.rule === 'proportional' ? Math.round(s1.lsvalue) : fromCm(s1.lsvalue) };
      if (a.get('tabs') !== b.get('tabs')) out.EE_PARA_TABS = JSON.parse(String(b.get('tabs'))) as SvxTabStop[];
      if (Object.keys(out).length) applyParaItems(c, out);
    }}>
      <ParaFields leading value={{
        adjust: ADJUST.find(([e]) => e === r.EE_PARA_JUST)?.[1] ?? 'left', left: toCm(r.EE_PARA_LRSPACE_LEFT ?? 0), right: toCm(r.EE_PARA_LRSPACE_RIGHT ?? 0), first: toCm(r.EE_PARA_LRSPACE_FIRST ?? 0),
        upper: toCm(r.EE_PARA_ULSPACE_UPPER ?? 0), lower: toCm(r.EE_PARA_ULSPACE_LOWER ?? 0), rule: ls.rule, lsvalue: ls.rule === 'proportional' ? ls.value : toCm(ls.value),
      }}>
        <TabStops value={r.EE_PARA_TABS ?? []} />
      </ParaFields>
    </AttributeDialog>
  );
}

export function NumBullet({ c }: { c: Controller }) {
  const cur = useMemo(() => currentNumRule(c), [c]);
  const init = useMemo(() => toNumRule(cur?.aRule ?? []), [cur]);
  if (!cur) return null;
  return (
    <NumBulletDialog c={c} init={init} initMask={cur.bHas ? 1 << cur.nDepth : ALL_LEVELS} bExisting={cur.bHas} bOutliner
      onApply={(r) => { applyNumRule(c, fromNumRule(r, cur.aRule, init)); setTimeout(() => c.focusEditor(), 0); }}
      onRemove={() => { applyNumRule(c, null); setTimeout(() => c.focusEditor(), 0); }} />
  );
}

export function Hyperlink({ c }: { c: Controller }) {
  const f = linkAtCursor(c);
  const sel = c.textEdit?.edit.selectedText() ?? '';
  return <HyperlinkDialog c={c} url={f?.aURL ?? ''} text={f?.aText ?? sel.replace(/[\n\v]/g, ' ')} onApply={(url, text) => { insertHyperlink(c, url, text); setTimeout(() => c.focusEditor(), 0); }} />;
}

/** The Find and Replace bar under the toolbars. */
export function FindPanel({ c }: { c: Controller }) {
  if (c.dialog !== 'find') return null;
  const sel = c.textEdit?.edit.selectedText() ?? '';
  return (
    <FindReplaceBar wholeWords initial={/[\n\v]/.test(sel) ? '' : sel}
      onFind={(q, o, bBackward) => findNext(c, q, o, bBackward)}
      onReplace={(q, r, o) => replaceNext(c, q, r, o)}
      onReplaceAll={(q, r, o) => replaceAll(c, q, r, o)}
      onClose={() => { c.setDialog(null); c.focusEditor(); }} />
  );
}
