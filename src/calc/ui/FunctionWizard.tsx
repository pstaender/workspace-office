// formuladialog.ui (functionpage.ui, parameter.ui, structpage.ui): Insert > Function, the Function
// Wizard. The logic is FormulaDlg_Impl (formula/source/ui/dlg/formula.ts) with Calc's side,
// ScFormulaDlg; this renders its fields and calls its handlers. OK enters the formula into the
// cell (SID_INS_FUNCTION: ScModule::ActivateInputWindow), as an array formula with Array.
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Controller } from '../controller.ts';
import { Modal, Panel, Tabs } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { ScAddress } from '@lo/sc/inc/address.ts';
import { ScFormulaDlg, type ScFormulaDlgResult } from '@lo/sc/source/ui/formdlg/formula.ts';
import type { FuncPageRow } from '@lo/formula/source/ui/dlg/funcpage.ts';
import { StructType, type StructEntry } from '@lo/formula/source/ui/dlg/structpg.ts';
import { STR_OPTIONAL, STR_REQUIRED } from '@lo/formula/source/ui/dlg/parawin.ts';

/** The height of an argument row, for the slider beside the four rows. */
const ARG_ROW = 32;

/** SID_INS_FUNCTION: OK enters the formula (ActivateInputWindow with the formula), Cancel nothing. */
function dispatchResult(c: Controller, r: ScFormulaDlgResult): void {
  c.setDialog(null);
  if (r.bOk) {
    c.startEdit(r.aFormula, 'cell');
    c.commitEdit('none', r.bMatrix ? 'matrix' : false);
  } else c.focusEditor();
}

/** The category list's own entries (functionpage|category) and the argument labels' suffixes. */
const categoryLabel = (k: number, aName: string) => (k === 0 ? t('calc.fw.lastUsed') : k === 1 ? t('calc.fw.favorites') : k === 2 ? t('calc.fw.all') : aName);
const argLabel = (s: string) => s.replace(STR_OPTIONAL, t('calc.fw.optional')).replace(STR_REQUIRED, t('calc.fw.required'));

function StructTree({ entries }: { entries: StructEntry[] }) {
  return (
    <ul role="group">
      {entries.map((e, k) => (
        <li key={k} role="treeitem" aria-expanded={e.aChildren.length ? true : undefined} className={e.eStructType === StructType.Error ? 'fw-error' : e.eStructType === StructType.Folder ? 'fw-folder' : 'fw-end'}>
          <span>{e.aText}</span>
          {e.aChildren.length > 0 && <StructTree entries={e.aChildren} />}
        </li>
      ))}
    </ul>
  );
}

export function FunctionWizard({ c }: { c: Controller }) {
  const [dlg] = useState(() => {
    const vd = c.view.GetViewData();
    return new ScFormulaDlg(c.sh.GetDocument(), new ScAddress(vd.GetCurX(), vd.GetCurY(), vd.GetTabNo()), c.appOptions, () => c.saveOptions(), (r) => dispatchResult(c, r));
  });
  const impl = dlg.m_pImpl;
  const page = impl.m_xFuncPage;
  const pw = impl.m_xParaWin;
  const [, setTick] = useState(0);
  const run = (f: () => void) => { f(); setTick((n) => n + 1); };
  const editRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);

  // The formula edit shows the dialog's text and selection (m_xMEdit).
  useLayoutEffect(() => {
    const el = editRef.current;
    if (!el) return;
    if (el.value !== impl.m_aMEdit) el.value = impl.m_aMEdit;
    if (el.selectionStart !== impl.m_nMEditSelStart || el.selectionEnd !== impl.m_nMEditSelEnd) el.setSelectionRange(impl.m_nMEditSelStart, impl.m_nMEditSelEnd);
    const sl = sliderRef.current;
    if (sl && Math.round(sl.scrollTop / ARG_ROW) !== pw.GetSliderPos()) sl.scrollTop = pw.GetSliderPos() * ARG_ROW;
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });

  const rows = page.VisibleRows();
  const sel = page.mpSelected;
  const choose = (r: FuncPageRow) => run(() => page.SelectRow(r));
  const onListKey = (e: ReactKeyboardEvent) => {
    const k = sel ? rows.indexOf(sel) : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = Math.max(0, Math.min(rows.length - 1, k + (e.key === 'ArrowDown' ? 1 : -1)));
      if (rows[n]) choose(rows[n]);
    } else if (e.key === 'Enter' && sel) {
      e.preventDefault();
      run(() => page.DblClkHdl());
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && sel?.aChildren) {
      e.preventDefault();
      run(() => { sel.bExpanded = e.key === 'ArrowRight'; });
    }
  };

  const tabLabels = { functiontab: t('calc.fw.functions'), structtab: t('calc.fw.structure') };
  const editing = impl.m_bParaWinBoxVisible;

  return (
    <Modal c={c} title={t('calc.fw')} wide onClose={() => { if (c.dialog === 'functionwizard') run(() => impl.BtnHdl('cancel')); }}>
      <form className="calc-dialog fw" data-testid="function-wizard" onSubmit={(e) => { e.preventDefault(); impl.BtnHdl('ok'); }}>
        <div className="fw-main">
          <div className="fw-left">
            <Tabs ids={['functiontab', 'structtab']} labels={tabLabels} current={impl.m_xTabCtrl} label={t('calc.fw')} onChange={(id) => run(() => { impl.m_xTabCtrl = id as 'functiontab' | 'structtab'; })} />
            <Panel id="functiontab" current={impl.m_xTabCtrl}>
              <label className="field"><span>{t('calc.fw.search')}</span>
                <input data-testid="fw-search" type="search" value={page.maSearch} autoFocus onChange={(e) => run(() => page.SetSearchByUser(e.target.value))}
                  onKeyDown={(e) => { if (e.key === 'ArrowDown' && rows.length) { e.preventDefault(); choose(rows[0]!); listRef.current?.focus(); } }} />
              </label>
              <label className="field"><span>{t('calc.fw.category')}</span>
                <select data-testid="fw-category" value={page.GetCategory()} onChange={(e) => run(() => page.SetCategoryByUser(Number(e.target.value)))}>
                  {page.maCategoryNames.map((n, k) => <option key={k} value={k}>{categoryLabel(k, n)}</option>)}
                </select>
              </label>
              <span className="fw-label" id="fw-function-label">{t('calc.fw.function')}</span>
              <ul ref={listRef} className="fw-list" role="tree" tabIndex={0} aria-labelledby="fw-function-label" data-testid="fw-functions" onKeyDown={onListKey}>
                {rows.map((r, k) => (
                  <li key={k} role="treeitem" aria-selected={r === sel} aria-expanded={r.aChildren ? r.bExpanded : undefined} className={r.aChildren ? 'fw-category' : r.pDesc && !r.aChildren && page.maRows.includes(r) ? '' : 'fw-child'}
                    onClick={() => choose(r)} onDoubleClick={() => run(() => { page.SelectRow(r); page.DblClkHdl(); })}>
                    {r.aChildren && <span className="fw-expander" aria-hidden onClick={(e) => { e.stopPropagation(); run(() => { r.bExpanded = !r.bExpanded; page.SelectRow(r); }); }}>{r.bExpanded ? '▾' : '▸'}</span>}
                    {r.aText}
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel id="structtab" current={impl.m_xTabCtrl}>
              <span className="fw-label">{t('calc.fw.content')}</span>
              <div className="fw-list fw-struct" role="tree" data-testid="fw-structure"><StructTree entries={impl.m_xStructPage.maEntries} /></div>
            </Panel>
          </div>
          <div className="fw-right">
            {!editing ? (
              <div className="fw-desc" data-testid="fw-description">
                <div className="fw-headline">
                  <strong>{impl.m_aFtHeadLine}</strong>
                  {impl.m_bBtnFavoritesVisible && (
                    <button type="button" className="fw-favorite" title={t('calc.fw.favorite')} aria-label={t('calc.fw.favorite')} aria-pressed={impl.m_bBtnFavoritesFull}
                      disabled={!impl.m_bBtnFavoritesSensitive} onClick={() => run(() => impl.FavToggleHdl())}>{impl.m_bBtnFavoritesFull ? '★' : '☆'}</button>
                  )}
                </div>
                <div className="fw-signature">{impl.m_aFtFuncName}</div>
                <p>{impl.m_aFtFuncDesc}</p>
              </div>
            ) : (
              <div className="fw-params" data-testid="fw-parameters">
                <strong>{impl.m_aFtEditName}</strong>
                <p className="fw-editdesc">{pw.maEditDesc || t('calc.fw.unknown')}</p>
                <strong className="fw-argname">{argLabel(pw.maArgName)}</strong>
                <p className="fw-argdesc">{pw.maArgDesc}</p>
                <div className="fw-args">
                  <div className="fw-arg-rows">
                    {pw.aArgInput.map((a, k) => a.bVisible && (
                      <div key={k} className="fw-arg">
                        <label htmlFor={`fw-arg-${k}`} className={a.bOptional ? '' : 'fw-required'}>{a.aName}</label>
                        <button type="button" className="fw-fx" title={t('calc.fw.fx')} aria-label={`${t('calc.fw.fx')}: ${a.aName}`} onClick={() => run(() => pw.GetFxHdl(k))}>𝑓x</button>
                        <input id={`fw-arg-${k}`} data-testid={`fw-arg-${k}`} value={a.aVal} spellCheck={false}
                          onFocus={() => { if (pw.GetEdFocus() !== k || pw.GetActiveLine() !== k + pw.GetSliderPos()) run(() => pw.GetEdFocusHdl(k)); }}
                          onChange={(e) => run(() => pw.ModifyHdl(k, e.target.value))} />
                      </div>
                    ))}
                  </div>
                  {pw.mbSliderVisible && (
                    <div ref={sliderRef} className="fw-slider" style={{ height: 4 * ARG_ROW }} aria-hidden
                      onScroll={(e) => { const n = Math.round(e.currentTarget.scrollTop / ARG_ROW); if (n !== pw.GetSliderPos()) run(() => pw.SliderMoved(n)); }}>
                      <div style={{ height: (pw.GetSliderMax() + 4) * ARG_ROW }} />
                    </div>
                  )}
                </div>
              </div>
            )}
            <label className="field fw-result"><span>{t('calc.fw.functionResult')}</span><input readOnly value={impl.m_aWndResult} data-testid="fw-function-result" /></label>
          </div>
        </div>
        <label className="field fw-formula"><span>{t('calc.fw.formula')}</span>
          <textarea ref={editRef} data-testid="fw-formula" rows={4} spellCheck={false} defaultValue={impl.m_aMEdit}
            onChange={(e) => { const el = e.currentTarget; run(() => { impl.m_aMEdit = el.value; impl.m_nMEditSelStart = el.selectionStart; impl.m_nMEditSelEnd = el.selectionEnd; impl.FormulaHdl(); }); }}
            onSelect={(e) => {
              const el = e.currentTarget;
              if (el.value !== impl.m_aMEdit || (el.selectionStart === impl.m_nMEditSelStart && el.selectionEnd === impl.m_nMEditSelEnd)) return;
              run(() => { impl.m_nMEditSelStart = el.selectionStart; impl.m_nMEditSelEnd = el.selectionEnd; impl.FormulaCursorHdl(); });
            }} />
        </label>
        <label className="field fw-result"><span>{t('calc.fw.result')}</span><input readOnly value={impl.m_aWndFormResult} data-testid="fw-result" /></label>
        <footer>
          <label className="check"><input type="checkbox" data-testid="fw-array" checked={impl.m_bBtnMatrixActive} disabled={!impl.m_bBtnMatrixSensitive}
            onChange={(e) => run(() => { impl.m_bBtnMatrixActive = e.target.checked; impl.MatrixHdl(); })} />{t('calc.fw.array')}</label>
          <span className="spacer" />
          <button type="button" data-testid="fw-back" disabled={!impl.m_bBtnBackwardSensitive} onClick={() => run(() => impl.BtnHdl('back'))}>{t('calc.fw.back')}</button>
          <button type="button" data-testid="fw-next" disabled={!impl.m_bBtnForwardSensitive} onClick={() => run(() => impl.BtnHdl('next'))}>{t('calc.fw.next')}</button>
          <button type="button" onClick={() => impl.BtnHdl('cancel')}>{t('common.cancel')}</button>
          <button type="submit" className="primary" disabled={!impl.m_bOkSensitive}>{t('common.ok')}</button>
        </footer>
      </form>
    </Modal>
  );
}
