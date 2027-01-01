// Slide > Insert Slide from File (sdraw's insertslidesdialog.ui, SdInsertPagesObjsDlg): the slides of
// the chosen file. Without a selection all of them are inserted, as in Impress.
import { useRef, useState } from 'react';
import { t } from '@shell/i18n.ts';
import { DialogForm } from '@shell/ui/ShapeDialogs.tsx';
import type { Controller } from '../controller.ts';
import { INSERT_SLIDES_ACCEPT, insertSlidesFromFile, readSlideSource, type SlideSource } from '../insertslides.ts';

export function InsertSlidesDialog({ c }: { c: Controller }) {
  const [src, setSrc] = useState<SlideSource | null>(null);
  const [sel, setSel] = useState<number[]>([]);
  const [bUnused, setUnused] = useState(true);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const browse = async (f: File | undefined) => {
    if (!f) return;
    setSel([]);
    try { setSrc(await readSlideSource(f.name, new Uint8Array(await f.arrayBuffer()))); setError(''); } catch { setSrc(null); setError(t('presentation.cantOpen', { name: f.name })); }
  };
  return (
    <DialogForm c={c} title={t('presentation.insertSlides')} onSubmit={() => {
      if (!src) return false;
      insertSlidesFromFile(c, src, sel.length ? sel : src.aNames.map((_, i) => i), bUnused);
    }}>
      <p>
        <button type="button" autoFocus onClick={() => file.current?.click()}>{t('presentation.insertSlides.browse')}</button> <span className="muted">{src?.name ?? ''}</span>
        <input ref={file} type="file" hidden data-testid="insert-slides-file" accept={INSERT_SLIDES_ACCEPT} onChange={(e) => void browse(e.target.files?.[0])} />
      </p>
      {error && <p role="alert">{error}</p>}
      <select multiple size={8} className="insert-slides-list" data-testid="insert-slides-list" aria-label={t('presentation.insertSlides.slides')} disabled={!src} value={sel.map(String)}
        onChange={(e) => setSel([...e.currentTarget.selectedOptions].map((o) => Number(o.value)))}>
        {src?.aNames.map((n, i) => <option key={i} value={i}>{n}</option>)}
      </select>
      {!!src?.lost.length && <p className="muted" data-testid="insert-slides-lost">{t('presentation.insertSlides.lost', { what: src.lost.join(', ') })}</p>}
      <label><input type="checkbox" checked={bUnused} onChange={(e) => setUnused(e.currentTarget.checked)} />{t('presentation.insertSlides.unused')}</label>
    </DialogForm>
  );
}
