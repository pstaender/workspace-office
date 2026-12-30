// The dialogs around slide masters: Insert > Header and Footer (headerfooterdialog.ui's Slides
// page), Slide > Master Elements (masterlayoutdlg.ui), Slide > Change Slide Master
// (slidedesigndialog.ui) and Rename Master.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Controller } from '../controller.ts';
import { applyMasterPage, masterPages, renameMasterPage } from '../masterview.ts';
import { paintSlide } from '../render.ts';
import { Actions, Field, Modal } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import * as S from '@lo/sd/inc/strings.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import type { HeaderFooterSettings, SdPage } from '@lo/sd/source/core/sdpage.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { ApplyHeaderFooter, IsNotOnTitle, nDateTimeFormats } from '@lo/sd/source/ui/dlg/headerfooterdlg.ts';
import { ApplyMasterElements, GetMasterElements } from '@lo/sd/source/ui/dlg/masterlayoutdlg.ts';
import { SvxDateTimeField_GetFormatted, ToFieldTime } from '@lo/editeng/source/items/flditem.ts';

const close = (c: Controller) => { c.setDialog(null); c.focusEditor(); };

/** PresLayoutPreview: the master's placeholders, those shown in a strong line. */
function LayoutPreview({ master, s }: { master: SdPage; s: HeaderFooterSettings }) {
  const w = master.GetWidth(), h = master.GetHeight();
  const shown = new Map<PresObjKind, boolean>([
    [PresObjKind.Title, true], [PresObjKind.Outline, true], [PresObjKind.Footer, s.mbFooterVisible],
    [PresObjKind.DateTime, s.mbDateTimeVisible], [PresObjKind.SlideNumber, s.mbSlideNumberVisible],
  ]);
  return (
    <svg className="header-footer-preview" viewBox={`0 0 ${w} ${h}`} aria-hidden data-testid="header-footer-preview">
      <rect x={0} y={0} width={w} height={h} className="page" />
      {[...shown].map(([k, on]) => {
        const r = master.GetPresObj(k)?.GetLogicRect();
        return r && <rect key={k} x={r.Left()} y={r.Top()} width={r.GetWidth()} height={r.GetHeight()} className={k === PresObjKind.Title || k === PresObjKind.Outline ? 'text' : on ? 'on' : 'off'} />;
      })}
    </svg>
  );
}

/** Insert > Header and Footer: the slides' date and time, footer and slide number. */
function HeaderFooter({ c }: { c: Controller }) {
  const page = c.slide(c.curPage);
  const [s, setS] = useState(page.getHeaderFooterSettings());
  const [bNotOnTitle, setNotOnTitle] = useState(() => IsNotOnTitle(c.doc));
  const set = (r: Partial<HeaderFooterSettings>) => setS({ ...s, ...r });
  const [now] = useState(() => ToFieldTime(new Date()));
  const nFormat = Math.max(0, nDateTimeFormats.findIndex((f) => f.meDateFormat === s.meDateFormat && f.meTimeFormat === s.meTimeFormat));
  const apply = (bAll: boolean) => {
    ApplyHeaderFooter(c.doc, bAll ? null : page, s, bNotOnTitle);
    close(c);
  };
  const auto = !s.mbDateTimeIsFixed;
  return (
    <Modal c={c} title={SdResId(S.STR_HEADER_AND_FOOTER)}>
      <form className="header-footer" data-testid="header-footer" onSubmit={(e) => { e.preventDefault(); apply(false); }}>
        <fieldset>
          <legend>{t('presentation.headerfooter.include')}</legend>
          <label><input type="checkbox" data-testid="hf-date" checked={s.mbDateTimeVisible} onChange={(e) => set({ mbDateTimeVisible: e.currentTarget.checked })} />{t('presentation.headerfooter.dateTime')}</label>
          <div className="indent">
            <label><input type="radio" name="date" data-testid="hf-date-fixed" disabled={!s.mbDateTimeVisible} checked={!auto} onChange={() => set({ mbDateTimeIsFixed: true })} />{t('presentation.headerfooter.fixed')}</label>
            <input type="text" data-testid="hf-date-text" aria-label={t('presentation.headerfooter.fixed')} disabled={!s.mbDateTimeVisible || auto} value={s.maDateTimeText} onChange={(e) => set({ maDateTimeText: e.currentTarget.value })} />
            <label><input type="radio" name="date" data-testid="hf-date-variable" disabled={!s.mbDateTimeVisible} checked={auto} onChange={() => set({ mbDateTimeIsFixed: false })} />{t('presentation.headerfooter.variable')}</label>
            <select data-testid="hf-date-format" aria-label={t('presentation.headerfooter.format')} disabled={!s.mbDateTimeVisible || !auto} value={nFormat} onChange={(e) => set(nDateTimeFormats[Number(e.currentTarget.value)]!)}>
              {nDateTimeFormats.map((f, i) => <option key={i} value={i}>{SvxDateTimeField_GetFormatted(now, f.meDateFormat, f.meTimeFormat, c.doc.maFieldInfo.eLanguage)}</option>)}
            </select>
          </div>
          <label><input type="checkbox" data-testid="hf-footer" checked={s.mbFooterVisible} onChange={(e) => set({ mbFooterVisible: e.currentTarget.checked })} />{t('presentation.headerfooter.footer')}</label>
          <div className="indent">
            <Field label={t('presentation.headerfooter.footerText')}><input type="text" data-testid="hf-footer-text" disabled={!s.mbFooterVisible} value={s.maFooterText} onChange={(e) => set({ maFooterText: e.currentTarget.value })} /></Field>
          </div>
          <label><input type="checkbox" data-testid="hf-number" checked={s.mbSlideNumberVisible} onChange={(e) => set({ mbSlideNumberVisible: e.currentTarget.checked })} />{t('presentation.headerfooter.slideNumber')}</label>
        </fieldset>
        <LayoutPreview master={page.TRG_GetMasterPage()} s={s} />
        <label><input type="checkbox" data-testid="hf-not-on-first" checked={bNotOnTitle} onChange={(e) => setNotOnTitle(e.currentTarget.checked)} />{t('presentation.headerfooter.notOnFirst')}</label>
        <footer>
          <button type="button" data-testid="hf-apply-all" onClick={() => apply(true)}>{t('presentation.headerfooter.applyAll')}</button>
          <button type="button" onClick={() => close(c)}>{t('common.cancel')}</button>
          <button type="submit" className="primary" data-testid="hf-apply">{t('presentation.headerfooter.apply')}</button>
        </footer>
      </form>
    </Modal>
  );
}

/** Slide > Master Elements: the placeholders of the current master. */
function MasterElementsDialog({ c }: { c: Controller }) {
  const page = c.slide();
  const [r, setR] = useState(() => GetMasterElements(page));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    c.view.UnmarkAll();
    ApplyMasterElements(c.doc, page, r);
    close(c);
  };
  const box = (k: 'bDate' | 'bFooter' | 'bPageNumber', label: string) => (
    <label key={k}><input type="checkbox" data-testid={`master-${k}`} checked={r[k]} onChange={(e) => setR({ ...r, [k]: e.currentTarget.checked })} />{label}</label>
  );
  return (
    <Modal c={c} title={SdResId(S.STR_MASTER_ELEMENTS)}>
      <form className="header-footer" onSubmit={submit}>
        <fieldset>
          <legend>{t('presentation.master.placeholders')}</legend>
          {box('bDate', t('presentation.master.dateTime'))}
          {box('bFooter', t('presentation.headerfooter.footer'))}
          {box('bPageNumber', t('presentation.headerfooter.slideNumber'))}
        </fieldset>
        <Actions c={c} />
      </form>
    </Modal>
  );
}

/** A master's thumbnail with its prompts. */
function MasterThumb({ c, page }: { c: Controller; page: SdPage }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 160, H = Math.round((W * page.GetHeight()) / page.GetWidth());
  useEffect(() => {
    const cv = ref.current!, dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr;
    const k = (W * dpr) / page.GetWidth();
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    paintSlide(ctx, c.measurer, c.doc, page, { bEditView: false, fnGraphic: c.graphic });
  });
  return <canvas ref={ref} style={{ width: W, height: H }} />;
}

/** Slide > Change Slide Master: a master of the document for the selected slides. */
function PresentationLayout({ c }: { c: Controller }) {
  const pages = masterPages(c);
  const [n, setN] = useState(() => Math.max(0, pages.indexOf(c.slide(c.curPage).TRG_GetMasterPage())));
  const [bExchange, setExchange] = useState(false);
  const [bDelete, setDelete] = useState(false);
  const submit = (e: FormEvent) => { e.preventDefault(); if (pages[n]) applyMasterPage(c, pages[n], bExchange, bDelete); close(c); };
  return (
    <Modal c={c} title={SdResId(S.STR_AVAILABLE_MASTERSLIDE)}>
      <form className="header-footer" onSubmit={submit}>
        <fieldset>
          <legend>{t('presentation.master.select')}</legend>
          <div className="master-list" data-testid="master-list">
            {pages.map((p, i) => (
              <label key={i} className={i === n ? 'on' : ''}><input type="radio" name="master" value={i} checked={i === n} onChange={() => setN(i)} /><MasterThumb c={c} page={p} /><span>{p.GetName()}</span></label>
            ))}
          </div>
        </fieldset>
        <label><input type="checkbox" data-testid="master-exchange" checked={bExchange} onChange={(e) => setExchange(e.currentTarget.checked)} />{t('presentation.master.exchange')}</label>
        <label><input type="checkbox" data-testid="master-delete-unused" checked={bDelete} onChange={(e) => setDelete(e.currentTarget.checked)} />{t('presentation.master.deleteUnused')}</label>
        <Actions c={c} />
      </form>
    </Modal>
  );
}

function RenameMaster({ c }: { c: Controller }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    if (!renameMasterPage(c, name)) { c.setMessage(SdResId(S.STR_WARN_PAGE_EXISTS)); return; }
    close(c);
  };
  return (
    <Modal c={c} title={SdResId(S.STR_TITLE_RENAMEMASTERSLIDE)}>
      <form onSubmit={submit}>
        <Field label={SdResId(S.STR_DESC_RENAMESLIDE)}><input name="name" data-testid="rename-master" defaultValue={c.slide(c.curPage).GetName()} autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
        <Actions c={c} />
      </form>
    </Modal>
  );
}

export function MasterDialog({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'headerfooter': return <HeaderFooter c={c} />;
    case 'masterlayouts': return <MasterElementsDialog c={c} />;
    case 'presentationlayout': return <PresentationLayout c={c} />;
    case 'renamemaster': return <RenameMaster c={c} />;
    default: return null;
  }
}
