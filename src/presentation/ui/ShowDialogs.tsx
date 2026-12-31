// The slide show's dialogs: Slide Show Settings (sd's SdStartPresentationDlg,
// presentationdialog.ui) and Custom Slide Shows (SdCustomShowDlg, customslideshows.ui) with
// Define Custom Slide Show (SdDefineCustomShowDlg, definecustomslideshow.ui). The settings a
// browser cannot follow (displays, always on top, the pen, the remote control) are not offered; a
// file's own are kept.
import { useState } from 'react';
import { SdCustomShow } from '@lo/sd/source/core/cusshow.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_COPY_CUSTOMSHOW, STR_NEW_CUSTOMSHOW, STR_WARN_NAME_DUPLICATE } from '@lo/sd/inc/strings.ts';
import { t } from '@shell/i18n.ts';
import { Field, Modal } from '@shell/ui/Dialogs.tsx';
import { DialogForm, NumberField } from '@shell/ui/ShapeDialogs.tsx';
import type { Controller } from '../controller.ts';

const slides = (c: Controller): SdPage[] => Array.from({ length: c.showSlideCount() }, (_, i) => c.showSlide(i));

export function SlideShowSettings({ c }: { c: Controller }) {
  const s = c.doc.getPresentationSettings();
  const aShows = c.doc.GetCustomShowList();
  const aNames = slides(c).map((p) => p.GetName());
  const [eRange, setRange] = useState<'all' | 'from' | 'custom'>(s.mbCustomShow && aShows.length ? 'custom' : s.mbAll || !aNames.includes(s.maPresPage) ? 'all' : 'from');
  const [nFrom, setFrom] = useState(Math.max(0, aNames.indexOf(s.maPresPage)));
  const [nShow, setShow] = useState(c.doc.GetCurCustomShowPos());
  const [eType, setType] = useState<'full' | 'window' | 'auto'>(s.mbEndless ? 'auto' : s.mbFullScreen ? 'full' : 'window');
  const [nPause, setPause] = useState(s.mnPauseTimeout);
  const [bManual, setManual] = useState(s.mbManual);
  const [bClick, setClick] = useState(!s.mbLockedPages);
  const [bMouse, setMouse] = useState(s.mbMouseVisible);
  const radio = <T extends string>(name: string, v: T, cur: T, set: (v: T) => void, label: string, disabled = false) => (
    <label><input type="radio" name={name} data-testid={`show-${v}`} checked={cur === v} disabled={disabled} onChange={() => set(v)} />{label}</label>
  );
  const check = (id: string, b: boolean, set: (b: boolean) => void, label: string) => (
    <label><input type="checkbox" data-testid={`show-${id}`} checked={b} onChange={(e) => set(e.currentTarget.checked)} />{label}</label>
  );
  return (
    <DialogForm c={c} title={t('presentation.show.settings')} className="header-footer show-settings" onSubmit={() => {
      Object.assign(s, {
        mbAll: eRange === 'all', mbCustomShow: eRange === 'custom', maPresPage: eRange === 'from' ? aNames[nFrom] : s.maPresPage,
        // (Loop and repeat after is in full screen, SdStartPresentationDlg::GetAttr)
        mbEndless: eType === 'auto', mbFullScreen: eType !== 'window', mnPauseTimeout: eType === 'auto' ? nPause : s.mnPauseTimeout,
        mbManual: bManual, mbLockedPages: !bClick, mbMouseVisible: bMouse,
      });
      if (eRange === 'custom') c.doc.SeekCustomShow(nShow);
      c.sh.SetModified();
      c.notify();
    }}>
      <fieldset>
        <legend>{t('presentation.show.range')}</legend>
        {radio('range', 'all', eRange, setRange, t('presentation.show.allSlides'))}
        {radio('range', 'from', eRange, setRange, t('presentation.show.from'))}
        <div className="indent"><select data-testid="show-from-slide" aria-label={t('presentation.show.startingSlide')} disabled={eRange !== 'from'} value={nFrom} onChange={(e) => setFrom(Number(e.currentTarget.value))}>{aNames.map((n, i) => <option key={i} value={i}>{n}</option>)}</select></div>
        {radio('range', 'custom', eRange, setRange, t('presentation.show.custom'), !aShows.length)}
        <div className="indent"><select data-testid="show-custom-show" aria-label={t('presentation.show.custom')} disabled={eRange !== 'custom'} value={nShow} onChange={(e) => setShow(Number(e.currentTarget.value))}>{aShows.map((p, i) => <option key={i} value={i}>{p.GetName()}</option>)}</select></div>
      </fieldset>
      <fieldset>
        <legend>{t('presentation.show.mode')}</legend>
        {radio('type', 'full', eType, setType, t('presentation.show.fullScreen'))}
        {radio('type', 'window', eType, setType, t('presentation.show.window'))}
        {radio('type', 'auto', eType, setType, t('presentation.show.loop'))}
        <div className="indent"><NumberField id="show-pause" label={t('presentation.show.pause')} value={nPause} min={0} max={86399} digits={0} disabled={eType !== 'auto'} onChange={(n) => setPause(Math.round(n))} /></div>
      </fieldset>
      <fieldset>
        <legend>{t('presentation.show.options')}</legend>
        {check('manual', bManual, setManual, t('presentation.show.manual'))}
        {check('click', bClick, setClick, t('presentation.show.click'))}
        {check('mouse', bMouse, setMouse, t('presentation.show.mouse'))}
      </fieldset>
    </DialogForm>
  );
}

/** SdCustomShowDlg's name of a copy: "Name (Copy 1)", with the next number no other show has. */
export function copyName(sName: string, aNames: readonly string[]): string {
  const sCopy = SdResId(STR_COPY_CUSTOMSHOW);
  const nPos = sName.indexOf(sCopy);
  const sBase = nPos < 0 ? `${sName} (${sCopy}` : sName.slice(0, nPos + sCopy.length);
  for (let n = 1; ; n++) if (!aNames.includes(`${sBase}${n})`)) return `${sBase}${n})`;
}

/** The shows as the dialog has them; what it changes applies at once, as in Impress. */
export function CustomShows({ c }: { c: Controller }) {
  const [nSel, setSel] = useState(c.doc.GetCurCustomShowPos());
  const [edited, setEdited] = useState<{ n: number; show: SdCustomShow } | null>(null);
  const aList = c.doc.GetCustomShowList();
  const change = (a: SdCustomShow[], n: number): void => {
    const s = c.doc.getPresentationSettings();
    c.doc.SetCustomShowList(a, n);
    if (!a.length && s.mbCustomShow) { s.mbCustomShow = false; s.mbAll = true; }
    setSel(Math.max(0, Math.min(n, a.length - 1)));
    c.sh.SetModified();
    c.notify();
  };
  if (edited) {
    return <DefineCustomShow c={c} show={edited.show} aOthers={aList.filter((_, i) => i !== edited.n).map((p) => p.GetName())} onDone={(p) => {
      if (p) change(edited.n < aList.length ? aList.map((x, i) => (i === edited.n ? p : x)) : [...aList, p], edited.n);
      setEdited(null);
    }} />;
  }
  const cur = aList[nSel];
  const close = () => { c.setDialog(null); c.focusEditor(); };
  return (
    <Modal c={c} title={t('presentation.show.customShows')}>
      <div className="custom-shows">
        <select size={8} data-testid="custom-shows" aria-label={t('presentation.show.customShows')} value={cur ? nSel : -1} onChange={(e) => setSel(Number(e.currentTarget.value))} onDoubleClick={() => { if (cur) setEdited({ n: nSel, show: cur }); }}>
          {aList.map((p, i) => <option key={i} value={i}>{p.GetName()}</option>)}
        </select>
        <div className="buttons">
          <button type="button" data-testid="custom-show-new" onClick={() => setEdited({ n: aList.length, show: new SdCustomShow(SdResId(STR_NEW_CUSTOMSHOW)) })}>{t('presentation.show.new')}</button>
          <button type="button" data-testid="custom-show-edit" disabled={!cur} onClick={() => setEdited({ n: nSel, show: cur! })}>{t('presentation.show.edit')}</button>
          <button type="button" data-testid="custom-show-copy" disabled={!cur} onClick={() => { const p = cur!.Clone(); p.SetName(copyName(p.GetName(), aList.map((x) => x.GetName()))); change([...aList, p], aList.length); }}>{t('presentation.show.copy')}</button>
          <button type="button" data-testid="custom-show-delete" disabled={!cur} onClick={() => change(aList.filter((_, i) => i !== nSel), nSel)}>{t('presentation.show.delete')}</button>
        </div>
      </div>
      <footer>
        <button type="button" data-testid="custom-show-start" disabled={!cur} onClick={() => { c.setDialog(null); c.startShow(false, cur); }}>{t('presentation.show.start')}</button>
        <button type="button" className="primary" onClick={close}>{t('common.close')}</button>
      </footer>
    </Modal>
  );
}

function DefineCustomShow({ c, show, aOthers, onDone }: { c: Controller; show: SdCustomShow; aOthers: readonly string[]; onDone: (p: SdCustomShow | null) => void }) {
  const aPages = slides(c);
  const [sName, setName] = useState(show.GetName());
  const [aChosen, setChosen] = useState<SdPage[]>(() => show.PagesVector(c.doc));
  const [aFrom, setFrom] = useState<number[]>([]);
  const [nSel, setSel] = useState(-1);
  const [bDuplicate, setDuplicate] = useState(false);
  const add = (a: readonly number[]) => {
    const nAt = nSel < 0 ? aChosen.length : nSel + 1;
    setChosen([...aChosen.slice(0, nAt), ...a.map((i) => aPages[i]!), ...aChosen.slice(nAt)]);
    if (nSel >= 0) setSel(nSel + a.length);
  };
  const remove = () => { const a = aChosen.filter((_, i) => i !== nSel); setChosen(a); setSel(Math.min(nSel, a.length - 1)); };
  const move = (d: -1 | 1) => { const a = [...aChosen]; [a[nSel], a[nSel + d]] = [a[nSel + d]!, a[nSel]!]; setChosen(a); setSel(nSel + d); };
  return (
    <Modal key="define" c={c} title={t('presentation.show.define')} wide onClose={() => onDone(null)}>
      <form onSubmit={(e) => {
        e.preventDefault();
        const sNew = sName.trim();
        if (!sNew || !aChosen.length) return;
        if (aOthers.includes(sNew)) { setDuplicate(true); return; }
        onDone(new SdCustomShow(sNew, aChosen));
      }}>
        <Field label={t('presentation.show.name')}><input data-testid="custom-show-name" value={sName} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => { setName(e.currentTarget.value); setDuplicate(false); }} /></Field>
        {bDuplicate && <p role="alert" className="error">{SdResId(STR_WARN_NAME_DUPLICATE)}</p>}
        <div className="define-show">
          <label>{t('presentation.show.existing')}
            <select multiple size={10} data-testid="custom-show-existing" value={aFrom.map(String)} onChange={(e) => setFrom([...e.currentTarget.selectedOptions].map((o) => Number(o.value)))} onDoubleClick={() => add(aFrom)}>
              {aPages.map((p, i) => <option key={i} value={i}>{p.GetName()}</option>)}
            </select>
          </label>
          <div className="buttons">
            <button type="button" data-testid="custom-show-add" aria-label={t('presentation.show.add')} title={t('presentation.show.add')} disabled={!aFrom.length} onClick={() => add(aFrom)}>&gt;&gt;</button>
            <button type="button" data-testid="custom-show-remove" aria-label={t('presentation.show.remove')} title={t('presentation.show.remove')} disabled={nSel < 0} onClick={remove}>&lt;&lt;</button>
          </div>
          <label>{t('presentation.show.selected')}
            <select size={10} data-testid="custom-show-selected" value={nSel} onChange={(e) => setSel(Number(e.currentTarget.value))} onDoubleClick={() => { if (nSel >= 0) remove(); }}>
              {aChosen.map((p, i) => <option key={i} value={i}>{p.GetName()}</option>)}
            </select>
          </label>
          <div className="buttons">
            <button type="button" data-testid="custom-show-up" disabled={nSel < 1} onClick={() => move(-1)}>{t('presentation.show.moveUp')}</button>
            <button type="button" data-testid="custom-show-down" disabled={nSel < 0 || nSel >= aChosen.length - 1} onClick={() => move(1)}>{t('presentation.show.moveDown')}</button>
          </div>
        </div>
        <footer><button type="button" onClick={() => onDone(null)}>{t('common.cancel')}</button><button type="submit" className="primary" disabled={!aChosen.length || !sName.trim()}>{t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}
