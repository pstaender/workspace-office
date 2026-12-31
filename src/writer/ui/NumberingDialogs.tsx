// Tools > Heading Numbering (sw's SwOutlineTabDialog, its Numbering page), Line Numbering
// (SwLineNumberingDlg) and Footnote/Endnote Settings (SwFootNoteOptionDlg). Not offered: the
// Position page and the named formats of Heading Numbering, the styles of all three, footnotes at
// the end of the document, numbering per page and the continuation notices (a file's are kept).
import { useState } from 'react';
import { MAXLEVEL, type SwNumFormat, type SwNumRule } from '@lo/sw/inc/numrule.ts';
import { SwFootnoteNum, type SwEndNoteInfo, type SwFootnoteInfo } from '@lo/sw/inc/ftninfo.ts';
import type { LineNumberPosition } from '@lo/sw/inc/lineinfo.ts';
import { NumberingType } from '@lo/i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { t } from '@shell/i18n.ts';
import { Field, Panel, Tabs } from '@shell/ui/Dialogs.tsx';
import { NUM_TYPES } from '@shell/ui/NumBulletDialog.tsx';
import { DialogForm, NumberField, SelectField } from '@shell/ui/ShapeDialogs.tsx';
import type { Controller } from '../controller.ts';

const CM = 567;
const typeOptions = (bNone: boolean, nCurrent: number): [string, string][] => {
  const a = NUM_TYPES.filter(([n]) => n !== NumberingType.CHAR_SPECIAL && (bNone || n !== NumberingType.NUMBER_NONE)).map(([n, l]) => [String(n), l.startsWith('num.') ? t(l) : l] as [string, string]);
  return a.some(([n]) => n === String(nCurrent)) ? a : [...a, [String(nCurrent), t('numbering.otherType')]];
};

/** Tools > Heading Numbering: the numbers of each outline level, applied to the heading styles. */
export function HeadingNumbering({ c }: { c: Controller }) {
  const [rule, setRule] = useState<SwNumRule>(() => c.sh.m_pDoc.GetOutlineNumRule().Clone());
  const [nLevel, setLevel] = useState(0);
  const fmt = rule.Get(nLevel);
  const change = (fn: (f: SwNumFormat, i: number) => void) => {
    const r = rule.Clone();
    const f = r.Get(nLevel).Clone();
    fn(f, nLevel);
    r.Set(nLevel, f);
    setRule(r);
  };
  // the levels shown before a level's own number: those that have numbers
  const nNumbered = Array.from({ length: nLevel }, (_, i) => rule.Get(i)).filter((f) => f.GetNumberingType() !== NumberingType.NUMBER_NONE).length;
  const bNone = fmt.GetNumberingType() === NumberingType.NUMBER_NONE;
  const setType = (nType: number) => change((f, i) => {
    const bWasNone = f.GetNumberingType() === NumberingType.NUMBER_NONE;
    f.SetNumberingType(nType as NumberingType);
    // Transitioning from "no" numbering, also set the followed by setting to the default from "empty".
    if (bWasNone && nType !== NumberingType.NUMBER_NONE && f.GetLabelFollowedBy() === 'nothing') f.SetLabelFollowedBy('listtab');
    if (bWasNone) f.SetIncludeUpperLevels(1);
    f.SetListFormat(f.GetPrefix(), f.GetSuffix(), i);
  });
  return (
    <DialogForm c={c} title={t('numbering.heading.title')} className="numbering-dialog" onSubmit={() => { c.sh.m_pDoc.SetOutlineNumRule(c.sh.m_pCursor, rule); c.notify(); }}>
      <div className="numbering-levels">
        <Field label={t('numbering.heading.level')}>
          <select size={MAXLEVEL} data-testid="heading-level" value={nLevel} onChange={(e) => setLevel(Number(e.currentTarget.value))}>
            {Array.from({ length: MAXLEVEL }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
          </select>
        </Field>
        <fieldset>
          <legend>{t('numbering.heading.numbering')}</legend>
          <SelectField id="heading-number" label={t('numbering.heading.number')} value={String(fmt.GetNumberingType())} options={typeOptions(true, fmt.GetNumberingType())} onChange={(v) => setType(Number(v))} />
          <NumberField key={`s${nLevel}`} id="heading-sublevels" label={t('numbering.heading.sublevels')} value={Math.min(fmt.GetIncludeUpperLevels(), nNumbered + 1)} min={1} max={nNumbered + 1} digits={0} disabled={bNone || !nNumbered}
            onChange={(n) => change((f, i) => { f.SetIncludeUpperLevels(Math.round(n)); f.SetListFormat(f.GetPrefix(), f.GetSuffix(), i); })} />
          <NumberField key={`a${nLevel}`} id="heading-start" label={t('numbering.startAt')} value={fmt.GetStart()} min={1} max={9999} digits={0} disabled={bNone} onChange={(n) => change((f) => f.SetStart(Math.round(n)))} />
          <Field label={t('numbering.before')}><input data-testid="heading-before" value={fmt.GetPrefix()} onChange={(e) => { const s = e.currentTarget.value; change((f, i) => f.SetListFormat(s, f.GetSuffix(), i)); }} /></Field>
          <Field label={t('numbering.after')}><input data-testid="heading-after" value={fmt.GetSuffix()} onChange={(e) => { const s = e.currentTarget.value; change((f, i) => f.SetListFormat(f.GetPrefix(), s, i)); }} /></Field>
        </fieldset>
      </div>
      <fieldset>
        <legend>{t('numbering.preview')}</legend>
        <output className="numbering-preview" data-testid="heading-preview">
          {Array.from({ length: MAXLEVEL }, (_, i) => (
            <span key={i} style={{ paddingLeft: `${i * 0.8}em` }}>{`${rule.MakeNumString(Array.from({ length: i + 1 }, (_, k) => rule.Get(k).GetStart()))} Heading ${i + 1}`.trim()}</span>
          ))}
        </output>
      </fieldset>
    </DialogForm>
  );
}

/** Tools > Footnote/Endnote Settings */
export function FootnoteSettings({ c }: { c: Controller }) {
  const doc = c.sh.m_pDoc;
  const [tab, setTab] = useState('footnotes');
  const [aFootnote, setFootnote] = useState<SwFootnoteInfo>(doc.m_aFootnoteInfo);
  const [aEndnote, setEndnote] = useState<SwEndNoteInfo>(doc.m_aEndNoteInfo);
  // a tab character is shown as \t (fdo#65666)
  const show = (s: string) => s.replaceAll('\t', '\\t'), read = (s: string) => s.replaceAll('\\t', '\t');
  const page = <T extends SwEndNoteInfo>(id: string, r: T, set: (r: T) => void, bOffset: boolean) => (<>
    <SelectField id={`${id}-type`} label={t('numbering.note.numbering')} value={String(r.m_aFormat)} options={typeOptions(false, r.m_aFormat)} onChange={(v) => set({ ...r, m_aFormat: Number(v) })} />
    <NumberField id={`${id}-start`} label={t('numbering.startAt')} value={r.m_nFootnoteOffset + 1} min={1} max={9999} digits={0} disabled={!bOffset} onChange={(n) => set({ ...r, m_nFootnoteOffset: Math.round(n) - 1 })} />
    <Field label={t('numbering.before')}><input data-testid={`${id}-before`} value={show(r.m_sPrefix)} onChange={(e) => set({ ...r, m_sPrefix: read(e.currentTarget.value) })} /></Field>
    <Field label={t('numbering.after')}><input data-testid={`${id}-after`} value={show(r.m_sSuffix)} onChange={(e) => set({ ...r, m_sSuffix: read(e.currentTarget.value) })} /></Field>
  </>);
  return (
    <DialogForm c={c} title={t('numbering.note.title')} className="numbering-dialog" onSubmit={() => {
      if (JSON.stringify([aFootnote, aEndnote]) !== JSON.stringify([doc.m_aFootnoteInfo, doc.m_aEndNoteInfo])) doc.SetFootnoteInfos(c.sh.m_pCursor, aFootnote, aEndnote);
      c.notify();
    }}>
      <Tabs label={t('numbering.note.title')} ids={['footnotes', 'endnotes']} labels={{ footnotes: t('numbering.note.footnotes'), endnotes: t('numbering.note.endnotes') }} current={tab} onChange={setTab} />
      <Panel id="footnotes" current={tab}><fieldset>
        <legend>{t('numbering.note.auto')}</legend>
        {page('footnote', aFootnote, setFootnote, aFootnote.m_eNum === SwFootnoteNum.FTNNUM_DOC)}
        <SelectField id="footnote-count" label={t('numbering.note.counting')} value={String(aFootnote.m_eNum)}
          options={[...(doc.m_aFootnoteInfo.m_eNum === SwFootnoteNum.FTNNUM_PAGE ? [[String(SwFootnoteNum.FTNNUM_PAGE), t('numbering.note.perPage')] as const] : []), [String(SwFootnoteNum.FTNNUM_CHAPTER), t('numbering.note.perChapter')], [String(SwFootnoteNum.FTNNUM_DOC), t('numbering.note.perDocument')]]}
          onChange={(v) => { const m_eNum = Number(v) as SwFootnoteNum; setFootnote({ ...aFootnote, m_eNum, ...(m_eNum === SwFootnoteNum.FTNNUM_DOC ? {} : { m_nFootnoteOffset: 0 }) }); }} />
      </fieldset></Panel>
      <Panel id="endnotes" current={tab}><fieldset>
        <legend>{t('numbering.note.auto')}</legend>
        {page('endnote', aEndnote, setEndnote, true)}
      </fieldset></Panel>
    </DialogForm>
  );
}

/** Tools > Line Numbering */
export function LineNumbering({ c }: { c: Controller }) {
  const doc = c.sh.m_pDoc;
  const [r, set] = useState(doc.m_aLineNumberInfo);
  const b = !r.m_bPaintLineNumbers;
  const check = (k: 'm_bPaintLineNumbers' | 'm_bCountBlankLines' | 'm_bCountInFlys' | 'm_bRestartEachPage', id: string, disabled: boolean) => (
    <label className="check"><input type="checkbox" data-testid={`line-${id}`} checked={r[k]} disabled={disabled} onChange={(e) => set({ ...r, [k]: e.currentTarget.checked })} /> {t(`numbering.line.${id}`)}</label>
  );
  return (
    <DialogForm c={c} title={t('numbering.line.title')} className="numbering-dialog" onSubmit={() => { doc.SetLineNumberInfo(r); c.notify(); }}>
      {check('m_bPaintLineNumbers', 'show', false)}
      <fieldset disabled={b}>
        <legend>{t('numbering.line.view')}</legend>
        <SelectField id="line-type" label={t('numbering.line.format')} value={String(r.m_aType)} options={typeOptions(false, r.m_aType)} onChange={(v) => set({ ...r, m_aType: Number(v) })} />
        <SelectField id="line-position" label={t('numbering.line.position')} value={String(r.m_ePos)} options={(['left', 'right', 'inner', 'outer'] as const).map((k, i) => [String(i), t(`numbering.line.${k}`)] as const)} onChange={(v) => set({ ...r, m_ePos: Number(v) as LineNumberPosition })} />
        <NumberField id="line-spacing" label={t('numbering.line.spacing')} value={r.m_nPosFromLeft / CM} min={0} max={20} step="any" onChange={(n) => set({ ...r, m_nPosFromLeft: Math.round(n * CM) })} />
        <NumberField id="line-interval" label={t('numbering.line.interval')} value={r.m_nCountBy} min={1} max={999} digits={0} onChange={(n) => set({ ...r, m_nCountBy: Math.round(n) })} />
      </fieldset>
      <fieldset disabled={b}>
        <legend>{t('numbering.line.separator')}</legend>
        <Field label={t('numbering.line.text')}><input data-testid="line-divider" value={r.m_aDivider} onChange={(e) => set({ ...r, m_aDivider: e.currentTarget.value })} /></Field>
        <NumberField id="line-divider-interval" label={t('numbering.line.every')} value={r.m_nDividerCountBy} min={1} max={999} digits={0} disabled={!r.m_aDivider} onChange={(n) => set({ ...r, m_nDividerCountBy: Math.round(n) })} />
      </fieldset>
      <fieldset disabled={b}>
        <legend>{t('numbering.line.count')}</legend>
        {check('m_bCountBlankLines', 'blank', b)}{check('m_bCountInFlys', 'frames', b)}{check('m_bRestartEachPage', 'restart', b)}
      </fieldset>
    </DialogForm>
  );
}
