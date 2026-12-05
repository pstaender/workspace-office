// Tools > Spelling: cui/uiconfig/ui/spellingdialog.ui, reduced as Writer's, driven by the
// ScSpellingEngine (ScSpellDialogChildWindow): the next misspelled word of the sheet's text cells,
// its suggestions and what to do with it.
import { useMemo, useState } from 'react';
import type { Controller } from '../controller.ts';
import { Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { languageName } from '@shell/spell.ts';

export function SpellingDialog({ c }: { c: Controller }) {
  const engine = c.spellEngine;
  const [wrong, setWrong] = useState(() => engine?.FindNext() ?? null);
  const [pick, setPick] = useState(0);
  const sugg = useMemo(() => (wrong ? c.spell.getSuggestions(wrong.word, wrong.lang) : []), [wrong]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { c.spellEngine = null; c.setDialog(null); };
  const next = () => { setPick(0); setWrong(engine?.FindNext() ?? null); c.notify(); };
  const change = (text: string) => { engine?.Replace(text); next(); };
  if (!c.spell.GetLocales().length) {
    return <Modal c={c} title={t('spell.title')}><p className="muted">{t('spell.noDictionary')}</p><footer><button type="button" className="primary" onClick={close}>{t('spell.close')}</button></footer></Modal>;
  }
  return (
    <Modal c={c} title={t('spell.title')}>
      <div className="spelling">
        {wrong ? <>
          <p>{t('spell.notInDictionary', { lang: languageName(wrong.lang) })} <span className="word">{wrong.word}</span></p>
          <ul aria-label={t('spell.suggestions')}>{sugg.length ? sugg.map((s, i) => <li key={s}><button type="button" className={i === pick ? 'on' : undefined} onClick={() => setPick(i)} onDoubleClick={() => change(s)}>{s}</button></li>) : <li className="muted">{t('spell.noSuggestions')}</li>}</ul>
          <footer>
            <button type="button" onClick={next}>{t('spell.ignoreOnce')}</button>
            <button type="button" onClick={() => { c.ignoreAllSpelling(wrong.word); next(); }}>{t('spell.ignoreAll')}</button>
            <button type="button" onClick={() => { c.addToDictionary(wrong.word); next(); }}>{t('spell.addToDictionary')}</button>
            <button type="button" disabled={!sugg.length} className="primary" onClick={() => change(sugg[pick]!)}>{t('spell.correct')}</button>
            <button type="button" onClick={close}>{t('spell.close')}</button>
          </footer>
        </> : <>
          <p>{t('calc.spell.complete')}</p>
          <footer><button type="button" className="primary" onClick={close}>{t('spell.close')}</button></footer>
        </>}
      </div>
    </Modal>
  );
}
