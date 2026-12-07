// The Text Import dialog (sc/uiconfig/scalc/ui/textimportcsv.ui, ScImportAsciiDlg): the import
// options, the separator and other options, and the preview with its column types (ScCsvTableBox:
// the ruler in fixed width mode and the grid). The dialog's state is the port's
// (scuiasciiopt.ts); a change sets the control and calls the handler upstream connects.
import { useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Modal } from '@shell/ui/Dialogs.tsx';
import { t, uiLanguage } from '@shell/i18n.ts';
import { LanguageTypeToTag, LANGUAGE_SYSTEM } from '@lo/sc/source/ui/dbgui/asciiopt.ts';
import { KEY_MOD1, KEY_SHIFT } from '@lo/sc/source/ui/dbgui/csvgrid.ts';
import type { ScImportAsciiDlg } from '@lo/sc/source/ui/dbgui/scuiasciiopt.ts';
import type { CheckButton, ComboBox, RadioButton, Widget } from '@lo/include/vcl/weld.ts';

/** The height of a preview line and of the header, in pixels. */
const LINE_H = 20;
const HDR_H = 22;
/** The preview's height in pixels (scrolledwindow in the .ui file: 10 text lines). */
const GRID_H = 220;

/** The name of a LanguageType in the user interface's language. */
function languageLabel(eLang: number): string {
  if (eLang === LANGUAGE_SYSTEM) return t('calc.ti.system');
  const aTag = LanguageTypeToTag(eLang);
  try {
    return new Intl.DisplayNames([uiLanguage()], { type: 'language' }).of(aTag) ?? aTag;
  } catch {
    return aTag;
  }
}

export function TextImportDialog({ c }: { c: Controller }) {
  const q = c.textImportQuery;
  const [, setTick] = useState(0);
  const update = () => setTick((n) => n + 1);
  if (!q) return null;
  const d = q.dlg;

  const check = (w: CheckButton, label: string, testid: string, onToggle: () => void) => w.get_visible() && (
    <label className="check">
      <input type="checkbox" data-testid={testid} checked={w.get_active()} disabled={!w.get_sensitive()} onChange={(e) => { w.set_active(e.target.checked); onToggle(); update(); }} />
      {label}
    </label>
  );
  const radio = (w: RadioButton, label: string, testid: string) => (
    <label className="check">
      <input type="radio" name="ti-sep" data-testid={testid} checked={w.get_active()} disabled={!w.get_sensitive()} onChange={(e) => { if (!e.target.checked) return; w.set_active(true); d.RbSepFixHdl(w); update(); }} />
      {label}
    </label>
  );
  const combo = (w: ComboBox, testid: string, onChange: () => void, label: (e: { text: string; id: string }) => string = (e) => e.text) => (
    <select data-testid={testid} value={w.get_active()} disabled={!w.get_sensitive()} onChange={(e) => { w.set_active(Number(e.target.value)); onChange(); update(); }}>
      {w.get_active() < 0 && <option value={-1} />}
      {w.get_entries().map((e, i) => <option key={i} value={i}>{label(e)}</option>)}
    </select>
  );
  const sepHdl = (w: Widget) => () => d.SeparatorHdl(w);
  const otherHdl = (w: CheckButton) => () => d.OtherOptionsClickHdl(w);

  return (
    <Modal c={c} title={d.maTitle} wide onClose={() => c.answerTextImport(false)}>
      <form className="calc-dialog calc-ti" data-testid="text-import-dialog" onSubmit={(e) => { e.preventDefault(); c.answerTextImport(true); }}>
        {d.mxFrameImport.get_visible() && (
          <fieldset>
            <legend>{t('calc.ti.import')}</legend>
            <div className="calc-ti-import">
              <span>{t('calc.ti.charset')}</span>
              {combo(d.mxLbCharSet, 'ti-charset', () => d.CharSetHdl())}
              <span className="calc-ti-detected">{d.mxFtDetectedCharSet.get_label()}</span>
              <span>{t('calc.ti.locale')}</span>
              {combo(d.mxLbCustomLang, 'ti-language', () => {}, (e) => languageLabel(Number(e.id)))}
              <span />
              <span>{t('calc.ti.fromRow')}</span>
              <input type="number" data-testid="ti-fromrow" min={d.mxNfRow.get_range().min} value={d.mxNfRow.get_value()} disabled={!d.mxNfRow.get_sensitive()}
                onChange={(e) => { d.mxNfRow.set_value(Number(e.target.value) || 1); d.FirstRowHdl(); update(); }} />
            </div>
          </fieldset>
        )}
        <fieldset>
          <legend>{t('calc.ti.separatorOptions')}</legend>
          <div className="calc-ti-modes">
            {radio(d.mxRbFixed, t('calc.ti.fixedWidth'), 'ti-fixed')}
            {radio(d.mxRbSeparated, t('calc.ti.separatedBy'), 'ti-separated')}
            {radio(d.mxRbDetectSep, d.mxRbDetectSep.get_label(), 'ti-detect')}
          </div>
          <div className="calc-ti-seps">
            {check(d.mxCkbTab, t('calc.ti.tab'), 'ti-tab', sepHdl(d.mxCkbTab))}
            {check(d.mxCkbComma, t('calc.ti.comma'), 'ti-comma', sepHdl(d.mxCkbComma))}
            {check(d.mxCkbSemicolon, t('calc.ti.semicolon'), 'ti-semicolon', sepHdl(d.mxCkbSemicolon))}
            {check(d.mxCkbSpace, t('calc.ti.space'), 'ti-space', sepHdl(d.mxCkbSpace))}
            <span className="calc-ti-other">
              {check(d.mxCkbOther, t('calc.ti.other'), 'ti-other', sepHdl(d.mxCkbOther))}
              <input type="text" data-testid="ti-other-text" aria-label={t('calc.ti.other')} value={d.mxEdOther.get_text()} disabled={!d.mxEdOther.get_sensitive()}
                onChange={(e) => { d.mxEdOther.set_text(e.target.value); d.SeparatorHdl(d.mxEdOther); update(); }} />
            </span>
          </div>
          <div className="calc-ti-seps">
            {check(d.mxCkbMergeDelimiters, t('calc.ti.mergeDelimiters'), 'ti-merge', sepHdl(d.mxCkbMergeDelimiters))}
            {check(d.mxCkbRemoveSpace, t('calc.ti.trimSpaces'), 'ti-trim', sepHdl(d.mxCkbRemoveSpace))}
            <label className="calc-ti-textsep">
              <span>{t('calc.ti.stringDelimiter')}</span>
              <input type="text" list="ti-textseps" data-testid="ti-textsep" value={d.mxCbTextSep.get_active_text()} disabled={!d.mxCbTextSep.get_sensitive()}
                onChange={(e) => { d.mxCbTextSep.set_entry_text(e.target.value); d.SeparatorHdl(d.mxCbTextSep); update(); }} />
              <datalist id="ti-textseps">{d.mxCbTextSep.get_entries().map((e, i) => <option key={i} value={e.text} />)}</datalist>
            </label>
          </div>
        </fieldset>
        <fieldset>
          <legend>{t('calc.ti.otherOptions')}</legend>
          <div className="calc-ti-seps">
            {check(d.mxCkbQuotedAsText, t('calc.ti.quotedAsText'), 'ti-quoted', otherHdl(d.mxCkbQuotedAsText))}
            {check(d.mxCkbDetectNumber, t('calc.ti.detectSpecial'), 'ti-detectnumber', otherHdl(d.mxCkbDetectNumber))}
            {check(d.mxCkbDetectScientificNumber, t('calc.ti.detectScientific'), 'ti-detectscientific', otherHdl(d.mxCkbDetectScientificNumber))}
            {check(d.mxCkbEvaluateFormulas, t('calc.ti.evaluateFormulas'), 'ti-formulas', otherHdl(d.mxCkbEvaluateFormulas))}
            {check(d.mxCkbSkipEmptyCells, t('calc.ti.skipEmpty'), 'ti-skipempty', otherHdl(d.mxCkbSkipEmptyCells))}
          </div>
        </fieldset>
        <fieldset>
          <legend>{t('calc.ti.fields')}</legend>
          <label className="calc-ti-coltype">
            <span>{t('calc.ti.columnType')}</span>
            {combo(d.mxLbType, 'ti-columntype', () => d.LbColTypeHdl())}
          </label>
          <CsvTableBox d={d} update={update} />
        </fieldset>
        <footer>
          {check(d.mxCkbAlwaysShowOnImport, t('calc.ti.alwaysShow'), 'ti-alwaysshow', () => {})}
          <span className="spacer" />
          <button type="button" onClick={() => c.answerTextImport(false)}>{t('common.cancel')}</button>
          <button type="submit" className="primary" data-testid="ti-ok">{t('common.ok')}</button>
        </footer>
      </form>
    </Modal>
  );
}

/** ScCsvTableBox: the ruler (fixed width mode) and the grid, scrolled by the box's scroll bars. */
function CsvTableBox({ d, update }: { d: ScImportAsciiDlg; update: () => void }) {
  const box = d.mxTableBox;
  const grid = box.GetGrid();
  const scrollRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ nPos: number; bMoved: boolean } | null>(null);

  // the visible line count from the window's height (ScCsvControl::GetVisLineCount)
  box.SetVisLineCount(Math.floor((GRID_H - HDR_H - 2) / LINE_H) + 1);

  const bFixed = box.IsFixedWidthMode();
  const nCols = grid.GetColumnCount();
  const nPosCount = grid.GetPosCount();
  const nFirst = grid.GetFirstVisLine();
  const nLast = grid.GetLastVisLine();
  const aLines: number[] = [];
  for (let nLine = nFirst; nLine <= nLast; nLine++) aLines.push(nLine);
  const nWidthCh = nPosCount + 1;

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nLine = Math.floor(el.scrollTop / LINE_H);
    if (nLine !== grid.GetFirstVisLine()) {
      box.SetLineOffset(nLine);
      update();
    }
  };
  const mods = (e: ReactMouseEvent | KeyboardEvent) => (e.shiftKey ? KEY_SHIFT : 0) | (e.ctrlKey || e.metaKey ? KEY_MOD1 : 0);
  const selectColumn = (nCol: number, e: ReactMouseEvent | KeyboardEvent) => { grid.DoSelectAction(nCol, mods(e)); update(); };

  // the ruler: the position under the mouse
  const posAt = (e: ReactMouseEvent): number => {
    const r = rulerRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(nPosCount, Math.round(((e.clientX - r.left) / r.width) * nWidthCh)));
  };
  const onRulerDown = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    const nPos = posAt(e);
    if (grid.HasSplit(nPos) && grid.IsValidSplitPos(nPos)) drag.current = { nPos, bMoved: false };
    else if (grid.IsValidSplitPos(nPos)) { box.InsertSplit(nPos); update(); }
  };
  const onRulerMove = (e: ReactMouseEvent) => {
    const g = drag.current;
    if (!g) return;
    const nPos = posAt(e);
    if (nPos !== g.nPos && grid.IsValidSplitPos(nPos) && !grid.HasSplit(nPos)) {
      box.MoveSplit(g.nPos, nPos);
      drag.current = { nPos, bMoved: true };
      update();
    }
  };
  const onRulerUp = () => {
    const g = drag.current;
    drag.current = null;
    // a click on a split without moving it removes it
    if (g && !g.bMoved) { box.RemoveSplit(g.nPos); update(); }
  };

  const colWidth = (nCol: number) => `${grid.GetColumnWidth(nCol)}ch`;
  const cols: ReactNode[] = [];
  for (let nCol = 0; nCol < nCols; nCol++) cols.push(<col key={nCol} style={{ width: colWidth(nCol) }} />);

  return (
    <div className="calc-ti-preview" data-testid="ti-preview">
      <div className="calc-ti-scroll" ref={scrollRef} onScroll={onScroll} style={{ height: GRID_H }}>
        <div style={{ height: HDR_H + (bFixed ? HDR_H : 0) + grid.GetLineCount() * LINE_H + 2, width: 'max-content', minWidth: '100%' }}>
          <div className="calc-ti-sticky">
            {bFixed && (
              <div className="calc-ti-ruler" data-testid="ti-ruler" title={t('calc.ti.ruler')}>
                <span className="calc-ti-rowhdr" />
                <div ref={rulerRef} className="calc-ti-ruler-scale" style={{ width: `${nWidthCh}ch` }}
                  onMouseDown={onRulerDown} onMouseMove={onRulerMove} onMouseUp={onRulerUp} onMouseLeave={() => { drag.current = null; }}>
                  {Array.from({ length: Math.floor(nPosCount / 10) + 1 }, (_, i) => <span key={i} className="calc-ti-tick" style={{ left: `${i * 10}ch` }}>{i * 10 || ''}</span>)}
                  {grid.GetSplits() && Array.from({ length: grid.GetSplitCount() }, (_, i) => grid.GetSplits().at(i)).filter((p) => grid.IsValidSplitPos(p)).map((p) => (
                    <span key={p} className="calc-ti-split" data-pos={p} style={{ left: `${p}ch` }} />
                  ))}
                </div>
              </div>
            )}
            <table className="calc-ti-grid" data-testid="ti-grid">
              <colgroup><col className="calc-ti-rowhdr-col" />{cols}</colgroup>
              <thead>
                <tr>
                  <th />
                  {Array.from({ length: nCols }, (_, nCol) => (
                    <th key={nCol} className={grid.IsSelected(nCol) ? 'sel' : undefined} data-testid={`ti-col-${nCol}`} tabIndex={0}
                      onMouseDown={(e) => selectColumn(nCol, e)} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); selectColumn(nCol, e); } }}>
                      {grid.GetColumnTypeName(nCol)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {aLines.map((nLine) => (
                  <tr key={nLine} className={nLine < grid.GetFirstImportedLine() ? 'skipped' : undefined}>
                    <th>{nLine + 1}</th>
                    {Array.from({ length: nCols }, (_, nCol) => (
                      <td key={nCol} className={grid.IsSelected(nCol) ? 'sel' : undefined} onMouseDown={(e) => selectColumn(nCol, e)}>{grid.GetCellText(nCol, nLine)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
