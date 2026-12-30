// The Find and Replace bar (svx's SvxSearchDialog, reduced to a bar over the document), shared by
// Writer and Presentation: the text, the replacement, match case and, where the app has it, whole
// words. The app does the searching and says whether it found something.
import { useState } from 'react';
import { t } from '../i18n.ts';

export interface FindOptions { matchCase: boolean; wholeWords: boolean }

export function FindReplaceBar({ initial, wholeWords: bWholeWords, onFind, onReplace, onReplaceAll, onClose }: {
  initial: string; wholeWords?: boolean;
  /** Whether something was found, or what to say about the match. */
  onFind: (q: string, o: FindOptions, bBackward: boolean) => boolean | string;
  /** Replaces what is found where it is selected, and finds the next. */
  onReplace: (q: string, r: string, o: FindOptions) => boolean | string;
  /** Replaces all and gives how many. */
  onReplaceAll: (q: string, r: string, o: FindOptions) => number;
  onClose: () => void;
}) {
  const [q, setQ] = useState(initial);
  const [r, setR] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWords, setWholeWords] = useState(false);
  const [status, setStatus] = useState('');
  const o = { matchCase, wholeWords };
  const say = (ok: boolean | string) => setStatus(typeof ok === 'string' ? ok : ok ? '' : t('find.notFound'));
  return (
    <div className="findbar" role="dialog" aria-label={t('find.title')}>
      <input aria-label={t('find.find')} placeholder={t('find.find')} autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter') say(onFind(q, o, e.shiftKey));
        if (e.key === 'Escape') onClose();
      }} />
      <input aria-label={t('find.replaceWith')} placeholder={t('find.replaceWith')} value={r} onChange={(e) => setR(e.target.value)} />
      <label className="check"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> {t('find.matchCase')}</label>
      {bWholeWords && <label className="check"><input type="checkbox" checked={wholeWords} onChange={(e) => setWholeWords(e.target.checked)} /> {t('find.wholeWords')}</label>}
      <button onClick={() => say(onFind(q, o, true))}>{t('find.previous')}</button>
      <button onClick={() => say(onFind(q, o, false))}>{t('find.next')}</button>
      <button onClick={() => say(onReplace(q, r, o))}>{t('find.replace')}</button>
      <button onClick={() => setStatus(t('find.replaced', { n: onReplaceAll(q, r, o) }))}>{t('find.replaceAll')}</button>
      <span className="muted" role="status">{status}</span>
      <button aria-label={t('common.close')} onClick={onClose}>×</button>
    </div>
  );
}
