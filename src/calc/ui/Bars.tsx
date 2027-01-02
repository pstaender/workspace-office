// Calc's bars: the classic toolbars (standardbar and formatobjectbar, with their own controls),
// the formula bar (ScInputWindow: the Name Box, the function buttons and the input line), and the
// status bar (the sheet, the selection's functions, the zoom).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { EDIT_SHELL_COMMANDS, applyChar, autoFunc, charAttr, dispatch, BORDER_PRESETS, LINE_WIDTHS } from '../commands.ts';
import { DRAW_CONTROLS, drawControl as sharedDrawControl } from '@shell/ui/DrawControls.tsx';
import { ToolButton, ToolColor, ToolPopup, isEnabled, isImplemented } from '@shell/ui/Bars.tsx';
import { SyncField, type SyncedSelection } from '../inputline.ts';
import { FontNameBox as ShellFontNameBox, FontSizeBox as ShellFontSizeBox } from '@shell/ui/FontBoxes.tsx';
import { ColorControl as ShellColorControl } from '@shell/ui/ColorWindow.tsx';
import { StyleBox } from '@shell/ui/StyleBox.tsx';
import { t } from '@shell/i18n.ts';
import { GetFilterStatus } from '../datacommands.ts';
import { menuLabel, toolbars, tooltip } from './labels.ts';
import { SfxStyleFamily } from '@lo/sc/inc/stlsheet.ts';
import { ScAddress, ScRange, ScRefFlags } from '@lo/sc/inc/address.ts';
import { ScFollowMode } from '@lo/sc/source/ui/view/viewdata.ts';
import { IsDark } from '@lo/tools/source/generic/color.ts';
import { IsFormulaText } from '@lo/sc/source/ui/app/inputhdl.ts';
import { useFormulaAssist } from './FormulaAssist.tsx';
import { RichInputLine } from './RichInputLine.tsx';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { GetStatusFunctionValues, STATUS_FUNCS } from '../status.ts';

export { ContextMenu, DocTitle, MenuBar, MenuItems, ToolButton, VisibleEntries, isEnabled, isImplemented } from '@shell/ui/Bars.tsx';

const twipsToPt = (t: number) => Math.round((t / 20) * 10) / 10;

export function FontNameBox({ c }: { c: Controller }) {
  const font = charAttr(c, 'ATTR_FONT');
  return <ShellFontNameBox c={c} font={font} families={c.fonts.listFonts([font, ...c.documentFonts()])} onApply={(name) => applyChar(c, { ATTR_FONT: name })} />;
}

export function FontSizeBox({ c }: { c: Controller }) {
  const size = twipsToPt(charAttr(c, 'ATTR_FONT_HEIGHT'));
  return <ShellFontSizeBox c={c} size={size} onApply={(pt) => applyChar(c, { ATTR_FONT_HEIGHT: Math.round(pt * 20) })} />;
}

/** The colours the spreadsheet uses: its cell styles' (for the colour window). */
function usedColors(c: Controller, kind: 'font' | 'highlight'): string[] {
  const out = new Set<string>();
  for (const s of c.sh.GetDocument().GetStyleSheetPool().GetStyles()) {
    const v = kind === 'font' ? s.GetItem('ATTR_FONT_COLOR') : s.GetItem('ATTR_BACKGROUND');
    if (v) out.add(v.toLowerCase());
  }
  return [...out].slice(0, 16);
}

/** The colour windows' way to colours that depend on the cell's content: the conditional format at the cursor, or a new one for the selected cells. */
const condFormatAction = (c: Controller) => {
  const cmd = isEnabled(c, '.uno:CurrentConditionalFormatDialog') ? '.uno:CurrentConditionalFormatDialog' : '.uno:ConditionalFormatConditionMenu';
  return { cmd, icon: '.uno:ConditionalFormatMenu', label: menuLabel('.uno:CurrentConditionalFormatDialog'), enabled: isEnabled(c, cmd) };
};

/** The font colour (.uno:Color) and the cell background (.uno:BackgroundColor) controls. */
export function FontColorPick({ c }: { c: Controller }) {
  return <ShellColorControl c={c} kind="font" value={c.view.GetSelectionPattern().GetItem('ATTR_FONT_COLOR')} used={() => usedColors(c, 'font')} action={condFormatAction(c)} />;
}
export function BackgroundColorPick({ c }: { c: Controller }) {
  return <ShellColorControl c={c} kind="highlight" value={c.view.GetSelectionPattern().GetItem('ATTR_BACKGROUND')} used={() => usedColors(c, 'highlight')}
    command={{ cmd: '.uno:BackgroundColor', arg: 'BackgroundColor' }} action={condFormatAction(c)} />;
}

/**
 * The cell style box (StyleApply's box of the formatting bar), its list previewing the style under
 * the pointer or the keyboard in the selected cells, as the Styles menu does.
 */
export function CellStyleBox({ c }: { c: Controller }) {
  const styles = c.sh.GetDocument().GetStyleSheetPool().GetStyles(SfxStyleFamily.Para).map((s) => s.GetName());
  const cur = c.view.GetSelectionPattern().GetStyleName() ?? 'Default';
  return (
    <StyleBox className="cell-style-box" label={tooltip('.uno:StyleApply')} title={tooltip('.uno:StyleApply')} listLabel={t('cellstyle.list')}
      testId="cell-style-select" names={styles} current={cur}
      apply={(name) => c.view.SetStyleSheetToMarked(name)} preview={(name) => c.previewCellStyle(name)}
      endPreview={() => c.endCellStylePreview()} focusDocument={() => c.focusEditor()} />
  );
}

/** A ribbon or toolbar entry `.uno:StyleApply?Style:string=Good&…`: a button applying that cell style, previewed in the selected cells while the pointer is on it. */
export function StyleApplyButton({ c, cmd }: { c: Controller; cmd: string }) {
  const style = decodeURIComponent(/Style:string=([^&]*)/.exec(cmd)?.[1] ?? 'Default');
  const cur = c.view.GetSelectionPattern().GetStyleName();
  const s = c.sh.GetDocument().GetStyleSheetPool().Find(style);
  return (
    <button className={`tool style-apply${cur === style ? ' on' : ''}`} aria-pressed={cur === style} title={style}
      style={{ background: s?.GetItem('ATTR_BACKGROUND') ?? undefined, color: s?.GetItem('ATTR_FONT_COLOR') ?? (s?.GetItem('ATTR_BACKGROUND') ? IsDark(s.GetItem('ATTR_BACKGROUND')!) ? '#ffffff' : '#000000' : undefined), fontWeight: s?.GetItem('ATTR_FONT_WEIGHT') ? 600 : undefined }}
      onMouseEnter={() => c.previewCellStyle(style)} onMouseLeave={() => c.endCellStylePreview()}
      onMouseDown={(e) => e.preventDefault()} onClick={() => { c.endCellStylePreview(); c.view.SetStyleSheetToMarked(style); c.focusEditor(); }}>{style}</button>
  );
}

/** Toolbar commands drawn as their own controls rather than buttons. */
export function toolControl(c: Controller, cmd: string): ReactNode | undefined {
  switch (cmd) {
    case '.uno:CharFontName': return <FontNameBox key={cmd} c={c} />;
    case '.uno:FontHeight': return <FontSizeBox key={cmd} c={c} />;
    case '.uno:Color': return <FontColorPick key={cmd} c={c} />;
    case '.uno:BackgroundColor': return <BackgroundColorPick key={cmd} c={c} />;
    case '.uno:StyleApply': return <CellStyleBox key={cmd} c={c} />;
    case '.uno:SetBorderStyle': return <ToolPopup key={cmd} c={c} cmd={cmd} options={BORDER_PRESETS} />;
    case '.uno:LineStyle': return <ToolPopup key={cmd} c={c} cmd={cmd} options={LINE_WIDTHS} />;
    case '.uno:FrameLineColor': return <ToolColor key={cmd} c={c} cmd={cmd} value="#000000" />;
    default:
      if (cmd.startsWith('.uno:StyleApply?')) return <StyleApplyButton key={cmd} c={c} cmd={cmd} />;
      return undefined;
  }
}
export const TOOL_CONTROLS = new Set(['.uno:CharFontName', '.uno:FontHeight', '.uno:Color', '.uno:BackgroundColor', '.uno:StyleApply', '.uno:SetBorderStyle', '.uno:LineStyle', '.uno:FrameLineColor']);

/** The drawing object bar's own controls for the marked shape (the shell's). */
const drawControl = (c: Controller, cmd: string): ReactNode | undefined => sharedDrawControl(c, cmd, c.view.GetScDrawView().GetMarkedObj()?.mpShape);
/** The anchor menu's entries, in the order of ScAnchorType (cell, cell resizing, page). */
const ANCHORS = ['.uno:SetAnchorToCell', '.uno:SetAnchorToCellResize', '.uno:SetAnchorToPage'];

/** The object bars' AnchorMenu (SvxToolboxController's popup of the anchor slots), as a list. */
function AnchorBox({ c }: { c: Controller }) {
  const eType = c.view.GetScDrawView().GetAnchorType();
  return (
    <select className="tool-select" aria-label={tooltip('.uno:AnchorMenu')} title={tooltip('.uno:AnchorMenu')} value={ANCHORS[eType] ?? ''}
      disabled={!isEnabled(c, ANCHORS[0]!)} onChange={(e) => { dispatch(c, e.target.value); c.focusEditor(); }}>
      {eType > 2 && <option value="" />}
      {ANCHORS.map((cmd) => <option key={cmd} value={cmd}>{tooltip(cmd)}</option>)}
    </select>
  );
}

export function ToolBar({ c }: { c: Controller }) {
  // While drawing objects are marked, their bar replaces the format bar (ScDrawShell's object bar):
  // the graphic object bar for images, the drawing object bar for shapes.
  const pView = c.view.GetScDrawView();
  const objectBar = !c.edit && pView.AreObjectsMarked() ? (pView.HasMarkedGraphics() ? 'graphicobjectbar' : 'drawobjectbar') : null;
  const bDraw = objectBar === 'drawobjectbar';
  // Only commands that work are shown: unlike the menus, the toolbar stays minimal.
  const items = (name: string) => toolbars[name]!
    .filter((tb) => tb.sep || (tb.visible && tb.cmd && (TOOL_CONTROLS.has(tb.cmd) || (bDraw && DRAW_CONTROLS.has(tb.cmd)) || (objectBar && tb.cmd === '.uno:AnchorMenu') || isImplemented(tb.cmd))));
  const tidy = (list: typeof toolbars[string]) => list.filter((tb, i) => !tb.sep || (i > 0 && !list[i - 1]!.sep && i < list.length - 1));
  const render = (list: typeof toolbars[string]) => tidy(list).map((tb, i) => (tb.sep ? <span key={i} className="tool-sep" />
    : tb.cmd === '.uno:AnchorMenu' ? <AnchorBox key={tb.cmd} c={c} />
    : (bDraw ? drawControl(c, tb.cmd!) : undefined) ?? toolControl(c, tb.cmd!) ?? <ToolButton key={tb.cmd} c={c} cmd={tb.cmd!} />));
  return (
    <div className="toolbar" role="toolbar" aria-label={t('calc.toolbar')}>
      {render(items('standardbar'))}
      <span className="tool-sep" />
      {render(items(objectBar ?? 'formatobjectbar'))}
      {bDraw && drawControl(c, '.uno:FillColor')}
    </div>
  );
}

/** ScPosWnd: the Name Box, showing the cursor or the selection, and going to a reference or name typed. */
function NameBox({ c }: { c: Controller }) {
  const ref = useRef<HTMLInputElement>(null);
  const v = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const { rRange } = v.GetSimpleArea();
  const text = (() => {
    if (c.edit) return new ScAddress(c.edit.nCol, c.edit.nRow, c.edit.nTab).Format(ScRefFlags.VALID, rDoc);
    const r = rRange;
    if (r.aStart.equals(r.aEnd) || !v.GetMarkData().IsMarked()) return new ScAddress(v.GetCurX(), v.GetCurY(), v.GetTabNo()).Format(ScRefFlags.VALID, rDoc);
    return `${r.aStart.Format(ScRefFlags.VALID, rDoc)}:${r.aEnd.Format(ScRefFlags.VALID, rDoc)}`;
  })();
  useEffect(() => { c.focusNameBox = () => { ref.current?.focus(); ref.current?.select(); }; }, [c]);
  /** ScPosWnd::DoEnter: a reference, a sheet's reference, or a named range. */
  const go = (s: string) => {
    if (!s.trim()) return;
    if (c.gotoName(s)) c.focusEditor();
  };
  return (
    <input ref={ref} className="name-box" data-testid="name-box" aria-label={t('calc.nameBox')} title={t('calc.nameBox')} key={text} defaultValue={text} spellCheck={false}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); go(e.currentTarget.value); }
        else if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.value = text; c.focusEditor(); }
      }}
      onBlur={(e) => { e.currentTarget.value = text; }} />
  );
}

/** The functions of the sum button's menu (ScInputWindow's SID_INPUT_SUM drop-down). */
const SUM_FUNCS: [string, string][] = [['SUM', 'Sum'], ['AVERAGE', 'Average'], ['MIN', 'Min'], ['MAX', 'Max'], ['COUNT', 'Count'], ['COUNTA', 'CountA'], ['PRODUCT', 'Product'], ['STDEV', 'Stdev'], ['VAR', 'Var']];

/**
 * ScInputWindow: the Name Box, the Function Wizard's place (here: inserting "="), the sum
 * button with its functions, and the input line, which edits the cell together with the cell's
 * editor (both show the same text).
 */
export function FormulaBar({ c }: { c: Controller }) {
  const synced = useRef<SyncedSelection | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const richRef = useRef<HTMLElement>(null);
  const rich = c.richInputLine;
  const [expanded, setExpanded] = useState(false);
  const [sumOpen, setSumOpen] = useState(false);
  const assist = useFormulaAssist(c, 'bar');
  const e = c.edit;
  const shown = e ? e.text : c.inputLineText();
  useEffect(() => { c.focusInputLine = () => (richRef.current ?? inputRef.current)?.focus(); }, [c]);
  // The other editor has taken the place of the one with the focus.
  useEffect(() => { if (c.edit?.where === 'bar') c.focusInputLine(); }, [c, rich]);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (e?.where === 'bar') synced.current = SyncField(el, shown, { edit: e, nStart: e.selStart, nEnd: e.selEnd }, synced.current);
    else {
      synced.current = null;
      if (el.value !== shown) el.value = shown;
    }
  });
  const sum = (name: string) => {
    setSumOpen(false);
    if (c.edit) c.commitEdit('none');
    autoFunc(c, name);
  };
  const onKeyDown = (ev: ReactKeyboardEvent<HTMLElement>) => {
    if (assist.onKeyDown(ev)) return;
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey) { ev.preventDefault(); c.commitEdit('none', 'matrix'); } // an array formula
    else if (ev.key === 'Enter' && !ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); c.commitEdit('enter'); }
    else if (ev.key === 'Enter') {
      // a line break, as in the cell
      ev.preventDefault();
      assist.close();
      const ed = c.edit;
      if (ed) c.setEditText(ed.text.slice(0, ed.selStart) + '\n' + ed.text.slice(ed.selEnd), ed.selStart + 1);
    } else if (ev.key === 'Tab') { ev.preventDefault(); c.commitEdit(ev.shiftKey ? 'shift-tab' : 'tab'); }
    else if (ev.key === 'Escape') { ev.preventDefault(); c.cancelEdit(); }
    else if (ev.key === 'F4' && c.edit && IsFormulaText(c.edit.text)) { ev.preventDefault(); dispatch(c, '.uno:ToggleRelative'); }
    else if (ev.ctrlKey || ev.metaKey || ev.altKey) {
      // the character formatting of the selected text, as in the cell
      const cmd = commandForKeyEvent(ev.nativeEvent, c)?.cmd;
      if (cmd && EDIT_SHELL_COMMANDS.has(cmd) && c.editAttribs() && dispatch(c, cmd)) ev.preventDefault();
    }
  };
  return (
    <div className="formula-bar" role="toolbar" aria-label={t('calc.formulaBar')}>
      <NameBox c={c} />
      <div className="formula-buttons">
        <button className="tool fx-button" data-testid="function-wizard-button" title={tooltip('.uno:FunctionDialog')} aria-label={tooltip('.uno:FunctionDialog')} disabled={!isEnabled(c, '.uno:FunctionDialog')}
          onMouseDown={(ev) => ev.preventDefault()} onClick={() => dispatch(c, '.uno:FunctionDialog')}>𝑓x</button>
        <div className="sum-button">
          <button className="tool" title={tooltip('.uno:AutoSum')} aria-label={tooltip('.uno:AutoSum')} onMouseDown={(ev) => ev.preventDefault()} onClick={() => sum('SUM')}>Σ</button>
          <button className="tool sum-caret" aria-label={t('calc.functions')} aria-haspopup="menu" aria-expanded={sumOpen} onMouseDown={(ev) => ev.preventDefault()} onClick={() => setSumOpen(!sumOpen)}>▾</button>
          {sumOpen && (
            <ul className="menu-popup" role="menu">
              {SUM_FUNCS.map(([f, label]) => (
                <li key={f} role="menuitem" tabIndex={-1} className="menu-item" onMouseDown={(ev) => ev.preventDefault()} onClick={() => sum(f)}>
                  <span className="menu-check" /><span className="menu-label">{label}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {e ? <>
          <button className="tool" title={t('common.cancel')} aria-label={t('common.cancel')} onMouseDown={(ev) => ev.preventDefault()} onClick={() => c.cancelEdit()}>✕</button>
          <button className="tool" title={t('calc.accept')} aria-label={t('calc.accept')} onMouseDown={(ev) => ev.preventDefault()} onClick={() => c.commitEdit('none')}>✓</button>
        </> : (
          <button className="tool" title={t('calc.formula')} aria-label={t('calc.formula')} onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => { c.startEdit('=', 'bar'); c.focusInputLine(); }}>=</button>
        )}
      </div>
      {rich ? <RichInputLine c={c} lineRef={richRef} expanded={expanded} assist={assist} onKeyDown={onKeyDown} /> : <textarea ref={inputRef} className={`input-line${expanded ? ' expanded' : ''}`} data-testid="input-line" aria-label={t('calc.inputLine')} spellCheck={false} rows={1}
        onFocus={(ev) => { if (!c.edit) { c.startEdit(undefined, 'bar', ev.currentTarget.selectionStart); } else if (c.edit.where !== 'bar') { c.edit.where = 'bar'; c.notify(); } }}
        onInput={(ev) => {
          const el = ev.currentTarget;
          if (!c.edit) c.startEdit(el.value, 'bar', el.selectionStart); else c.setEditText(el.value, el.selectionStart, el.selectionEnd, (ev.nativeEvent as InputEvent).inputType === 'insertText');
          if (IsFormulaText(el.value)) assist.update(el.value, el.selectionStart); else assist.close();
        }}
        onBlur={() => assist.close()}
        onSelect={(ev) => { const el = ev.currentTarget; if (c.edit && c.edit.where === 'bar' && el.value === c.edit.text) { c.edit.selStart = el.selectionStart; c.edit.selEnd = el.selectionEnd; c.edit.refSel = null; synced.current = { edit: c.edit, nStart: c.edit.selStart, nEnd: c.edit.selEnd }; } }}
        onKeyDown={onKeyDown} />}
      {assist.popup(rich ? richRef.current : inputRef.current)}
      <button className={`tool rich-toggle${rich ? ' on' : ''}`} data-testid="rich-input-line" title={t('calc.richInputLine')} aria-label={t('calc.richInputLine')} aria-pressed={rich}
        onMouseDown={(ev) => ev.preventDefault()} onClick={() => c.toggleRichInputLine()}>Aa</button>
      <button className="tool expand" title={t('calc.expandInputLine')} aria-label={t('calc.expandInputLine')} aria-expanded={expanded} onMouseDown={(ev) => ev.preventDefault()} onClick={() => setExpanded(!expanded)}>{expanded ? '▴' : '▾'}</button>
    </div>
  );
}

/** The status bar: the sheet, the selection's functions (StatusBarFunc, chosen in its menu), the zoom. */
export function StatusBar({ c }: { c: Controller }) {
  const v = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const values = GetStatusFunctionValues(c);
  const mask = c.appOptions.GetStatusFunc();
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);
  return (
    <div className="statusbar" role="status">
      <span data-testid="sheet-status">{t('calc.sheetOf', { n: v.GetTabNo() + 1, count: rDoc.GetTableCount() })}</span>
      <span>{c.view.GetSelectionPattern().GetStyleName() ?? 'Default'}</span>
      {GetFilterStatus(c) && <span data-testid="filter-status">{GetFilterStatus(c)}</span>}
      <span className="spacer" />
      <button className="status-link status-funcs" data-testid="status-funcs" title={t('calc.statusFuncs')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => setMenu({ x: e.clientX, y: e.clientY })} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
        {values.length ? values.map((x) => `${x.label}: ${x.value}`).join('; ') : t('calc.statusFuncsNone')}
      </button>
      {menu && (
        <ul className="menu-popup status-menu" role="menu" style={{ position: 'fixed', left: menu.x, bottom: window.innerHeight - menu.y + 6 }} onMouseDown={(e) => e.stopPropagation()}>
          {STATUS_FUNCS.map((f) => {
            const on = (mask & (1 << f.id)) !== 0;
            return (
              <li key={f.id} role="menuitemcheckbox" aria-checked={on} tabIndex={-1} className="menu-item"
                onClick={() => { c.appOptions.SetStatusFunc(f.id === 0 ? (on ? 0 : 1) : (mask & ~1) ^ (1 << f.id)); c.saveOptions(); }}>
                <span className="menu-check">{on ? '✓' : ''}</span><span className="menu-label">{t(`calc.func.${f.key}`)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <button aria-label={t('calc.zoomOut')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomMinus')}>−</button>
      <input aria-label={t('calc.zoom')} data-testid="zoom-slider" type="range" min={20} max={400} value={Math.round(v.GetZoomX() * 100)} onChange={(e) => c.setZoom(Number(e.target.value) / 100)} />
      <button aria-label={t('calc.zoomIn')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomPlus')}>+</button>
      <span className="zoom-value">{Math.round(v.GetZoomX() * 100)}%</span>
    </div>
  );
}
