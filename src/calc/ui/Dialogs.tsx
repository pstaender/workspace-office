// Calc's dialogs (sc/uiconfig/scalc/ui): Insert and Delete Cells, Delete Contents, Row Height and
// Column Width (and their optimal variants), the sheet dialogs (Insert, Rename, Move/Copy, Tab
// Color), Sort, Paste Special, Format Cells (Numbers, Font, Font Effects, Alignment, Borders,
// Background), and Find & Replace as a bar over the grid; the shared ones come from the shell.
import { shapeDialogHost } from '@shell/drawcommands.ts';
import { AreaDialog, LineDialog, ObjectNameDialog, ObjectTitleDescDialog } from '@shell/ui/ShapeDialogs.tsx';
import { SHAPE_HOST } from '../drawcommands.ts';
import { TextImportDialog } from './TextImportDialog.tsx';
import { PivotFilterDialog, PivotLayoutDialog, PivotSourceDialog } from './PivotDialogs.tsx';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Actions, Field, Modal, Panel, ShellDialogs, Tabs } from '@shell/ui/Dialogs.tsx';
import { FontNameField, FontSizeCombo } from '@shell/ui/FontBoxes.tsx';
import { t } from '@shell/i18n.ts';
import { DelCellCmd, InsCellCmd, InsertDeleteFlags, ScSizeMode } from '@lo/sc/inc/global.ts';
import { ScColToAlpha } from '@lo/sc/inc/address.ts';
import { ScSortParam, ScColorSortMode } from '@lo/sc/inc/sortparam.ts';
import type { ScItemSet, SvxRotateMode, SvxBorderLine, SvxBorderLineStyle, SvxCellHorJustify, SvxCellVerJustify, FontLineStyle } from '@lo/sc/inc/scitems.ts';
import { GenerateFormat, GetFormatSpecialInfo, GetOutputString, GetStandardFormat, GetType, SvNumFormatType } from '@lo/svl/source/numbers/zforlist.ts';
import { getLastClip } from '../clipboard.ts';
import type { ScSearchItem } from '@lo/sc/source/ui/view/viewfunc.ts';
import { ExportPDFDialog, HeaderFooterDialog, PageStyleDialog, PrintDialog, PrintRangesDialog } from './PrintDialogs.tsx';
import { DataDialogs } from './DataDialogs.tsx';
import { FormatCells } from './FormatCells.tsx';
import { EditStyle, ManageStyles, NewStyleByExample } from './StyleDialogs.tsx';
import { NameDialogs } from './NameDialogs.tsx';
import { SheetDialogs } from './SheetDialogs.tsx';
import { ConsolidateDialog, DuplicateRecordsDialog, TableOperationDialog } from './DataToolDialogs.tsx';
import { GoalSeekDialog } from './GoalSeekDialog.tsx';
import { FunctionWizard } from './FunctionWizard.tsx';
import { ChartDialog } from './ChartDialog.tsx';
import { ProtectPasswordDialog, ProtectSheetDialog } from './ProtectionDialogs.tsx';
import { SpellingDialog } from './SpellingDialog.tsx';
import { HyperlinkDialog } from '@shell/ui/HyperlinkDialog.tsx';
import { SpecialCharDialog } from '@shell/ui/SpecialChar.tsx';

/** Twips as centimetres for the dialogs' fields (Calc's metric default), and back. */
const toCm = (twips: number) => Math.round((twips / 1440) * 2.54 * 100) / 100;
const fromCm = (s: string): number | null => {
  const m = /^\s*([\d.,]+)\s*(cm|mm|in|"|pt)?\s*$/i.exec(s);
  if (!m) return null;
  const n = parseFloat(m[1]!.replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] ?? 'cm').toLowerCase();
  const inch = unit === 'mm' ? n / 25.4 : unit === 'in' || unit === '"' ? n : unit === 'pt' ? n / 72 : n / 2.54;
  return Math.round(inch * 1440);
};

const Radio = ({ name, value, label, checked }: { name: string; value: string; label: string; checked?: boolean }) => (
  <label className="check"><input type="radio" name={name} value={value} defaultChecked={checked} /> {label}</label>
);
const Check = ({ name, label, checked, disabled }: { name: string; label: string; checked?: boolean; disabled?: boolean }) => (
  <label className="check"><input type="checkbox" name={name} defaultChecked={checked} disabled={disabled} /> {label}</label>
);

/** A dialog with a form; submit returns whether to close. */
function FormDialog({ c, title, children, onSubmit, wide, ok }: { c: Controller; title: string; children: ReactNode; onSubmit: (f: FormData) => boolean | void; wide?: boolean; ok?: string }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (onSubmit(new FormData(e.currentTarget)) === false) return;
    c.setDialog(null);
  };
  return (
    <Modal c={c} title={title} wide={wide}>
      <form onSubmit={submit} className="calc-dialog">
        {children}
        <Actions c={c} ok={ok} />
      </form>
    </Modal>
  );
}

/** sc/uiconfig/scalc/ui/insertcells.ui */
function InsertCells({ c }: { c: Controller }) {
  return (
    <FormDialog c={c} title={t('calc.insertCells')} onSubmit={(f) => {
      const cmd = ({ down: InsCellCmd.INS_CELLSDOWN, right: InsCellCmd.INS_CELLSRIGHT, rows: InsCellCmd.INS_INSROWS_BEFORE, cols: InsCellCmd.INS_INSCOLS_BEFORE } as Record<string, InsCellCmd>)[String(f.get('mode'))]!;
      c.view.InsertCells(cmd);
    }}>
      <fieldset><legend>{t('calc.selection')}</legend>
        <Radio name="mode" value="down" label={t('calc.shiftDown')} checked />
        <Radio name="mode" value="right" label={t('calc.shiftRight')} />
        <Radio name="mode" value="rows" label={t('calc.entireRow')} />
        <Radio name="mode" value="cols" label={t('calc.entireColumn')} />
      </fieldset>
    </FormDialog>
  );
}

/** sc/uiconfig/scalc/ui/deletecells.ui */
function DeleteCells({ c }: { c: Controller }) {
  return (
    <FormDialog c={c} title={t('calc.deleteCells')} onSubmit={(f) => {
      const cmd = ({ up: DelCellCmd.CellsUp, left: DelCellCmd.CellsLeft, rows: DelCellCmd.Rows, cols: DelCellCmd.Cols } as Record<string, DelCellCmd>)[String(f.get('mode'))]!;
      c.view.DeleteCells(cmd);
    }}>
      <fieldset><legend>{t('calc.selection')}</legend>
        <Radio name="mode" value="up" label={t('calc.shiftUp')} checked />
        <Radio name="mode" value="left" label={t('calc.shiftLeft')} />
        <Radio name="mode" value="rows" label={t('calc.deleteRows')} />
        <Radio name="mode" value="cols" label={t('calc.deleteColumns')} />
      </fieldset>
    </FormDialog>
  );
}

/** sc/uiconfig/scalc/ui/deletecontents.ui: what to delete from the selected cells. */
function DeleteContents({ c }: { c: Controller }) {
  const [all, setAll] = useState(false);
  return (
    <FormDialog c={c} title={t('calc.deleteContents')} onSubmit={(f) => {
      let n = 0;
      if (f.get('all') === 'on') n = InsertDeleteFlags.ALL;
      else {
        if (f.get('text') === 'on') n |= InsertDeleteFlags.STRING;
        if (f.get('numbers') === 'on') n |= InsertDeleteFlags.VALUE;
        if (f.get('datetime') === 'on') n |= InsertDeleteFlags.DATETIME;
        if (f.get('formulas') === 'on') n |= InsertDeleteFlags.FORMULA;
        if (f.get('comments') === 'on') n |= InsertDeleteFlags.NOTE;
        if (f.get('formats') === 'on') n |= InsertDeleteFlags.ATTRIB;
      }
      if (n) c.view.DeleteContents(n);
    }}>
      <fieldset><legend>{t('calc.selection')}</legend>
        <label className="check"><input type="checkbox" name="all" checked={all} onChange={(e) => setAll(e.target.checked)} /> {t('calc.deleteAll')}</label>
        <fieldset disabled={all} className="plain">
          <Check name="text" label={t('calc.text')} checked />
          <Check name="numbers" label={t('calc.numbers')} checked />
          <Check name="datetime" label={t('calc.dateTime')} checked />
          <Check name="formulas" label={t('calc.formulas')} checked />
          <Check name="comments" label={t('calc.comments')} />
          <Check name="formats" label={t('calc.formats')} />
        </fieldset>
      </fieldset>
    </FormDialog>
  );
}

/** rowheightdialog.ui and colwidthdialog.ui */
function SizeDialog({ c, bWidth }: { c: Controller; bWidth: boolean }) {
  const v = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const cur = bWidth ? rDoc.GetColWidth(v.GetCurX(), v.GetTabNo()) : rDoc.GetRowHeight(v.GetCurY(), v.GetTabNo());
  const def = bWidth ? 1280 : 255;
  const [isDefault, setDefault] = useState(cur === def);
  return (
    <FormDialog c={c} title={t(bWidth ? 'calc.columnWidth' : 'calc.rowHeight')} onSubmit={(f) => {
      const tw = f.get('default') === 'on' ? def : fromCm(String(f.get('size')));
      if (tw === null) return false;
      c.view.SetMarkedWidthOrHeight(bWidth, ScSizeMode.SC_SIZE_DIRECT, tw);
    }}>
      <Field label={t(bWidth ? 'calc.width' : 'calc.height')}><input name="size" defaultValue={`${toCm(cur)} cm`} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={() => setDefault(false)} /></Field>
      <label className="check"><input type="checkbox" name="default" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} /> {t('calc.defaultValue')}</label>
    </FormDialog>
  );
}

/** optimalrowheightdialog.ui and optimalcolwidthdialog.ui */
function OptimalSizeDialog({ c, bWidth }: { c: Controller; bWidth: boolean }) {
  return (
    <FormDialog c={c} title={t(bWidth ? 'calc.optimalColumnWidth' : 'calc.optimalRowHeight')} onSubmit={(f) => {
      const tw = fromCm(String(f.get('add')));
      if (tw === null) return false;
      c.view.SetMarkedWidthOrHeight(bWidth, ScSizeMode.SC_SIZE_OPTIMAL, tw);
    }}>
      <Field label={t('calc.add')}><input name="add" defaultValue={`${toCm(bWidth ? 113 : 0)} cm`} autoFocus /></Field>
    </FormDialog>
  );
}

/** Rename Sheet (ScStringInputDlg) */
function RenameSheet({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const nTab = c.view.GetViewData().GetTabNo();
  return (
    <FormDialog c={c} title={t('calc.renameSheet')} onSubmit={(f) => {
      const name = String(f.get('name') ?? '').trim();
      if (name === rDoc.GetName(nTab)) return;
      if (!name || !c.view.RenameTable(name, nTab)) { c.setMessage(t('calc.invalidSheetName')); return false; }
    }}>
      <Field label={t('calc.name')}><input name="name" data-testid="rename-sheet" defaultValue={rDoc.GetName(nTab)} autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
    </FormDialog>
  );
}

/** movecopysheet.ui: move or copy the sheet before another (or to the end), with a new name. */
function MoveSheet({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const nTab = c.view.GetViewData().GetTabNo();
  const names = rDoc.GetAllTableNames();
  return (
    <FormDialog c={c} title={t('calc.moveSheet')} onSubmit={(f) => {
      const copy = f.get('action') === 'copy';
      const dest = parseInt(String(f.get('before')), 10);
      const name = String(f.get('name') ?? '').trim();
      if (!c.view.MoveTable(dest, copy, nTab)) return false;
      const nNew = c.view.GetViewData().GetTabNo();
      if (name && name !== rDoc.GetName(nNew) && !c.view.RenameTable(name, nNew)) c.setMessage(t('calc.invalidSheetName'));
    }}>
      <fieldset><legend>{t('calc.action')}</legend>
        <Radio name="action" value="move" label={t('calc.move')} checked />
        <Radio name="action" value="copy" label={t('calc.copy')} />
      </fieldset>
      <Field label={t('calc.insertBefore')}>
        <select name="before" size={Math.min(8, names.length + 1)} defaultValue={String(nTab)}>
          {names.map((n, i) => <option key={i} value={i}>{n}</option>)}
          <option value={names.length}>{t('calc.moveToEnd')}</option>
        </select>
      </Field>
      <Field label={t('calc.newName')}><input name="name" defaultValue={rDoc.GetName(nTab)} /></Field>
    </FormDialog>
  );
}

/** tabcolordialog.ui: the palette and No Color. */
const TAB_COLORS = ['#ff0000', '#ff8000', '#ffff00', '#81d41a', '#00a933', '#2a6099', '#5983b0', '#800080', '#a1467e', '#808080', '#c9211e', '#ff4000', '#ffbf00', '#729fcf', '#3465a4', '#ffd7d7', '#ffe994', '#dee6ef', '#e8f2a1', '#000000'];
function TabColor({ c }: { c: Controller }) {
  const nTab = c.view.GetViewData().GetTabNo();
  const cur = c.sh.GetDocument().GetTabBgColor(nTab);
  const pick = (col: string | null) => {
    for (const n of c.view.GetViewData().GetMarkData().GetSelectedTabs()) c.view.SetTabBgColor(col, n);
    c.view.SetTabBgColor(col, nTab);
    c.setDialog(null);
  };
  return (
    <Modal c={c} title={t('calc.tabColor')}>
      <div className="color-swatches tab-colors">
        {TAB_COLORS.map((col) => <button key={col} type="button" className={`color-swatch${cur === col ? ' on' : ''}`} style={{ background: col }} title={col} aria-label={col} onClick={() => pick(col)} />)}
      </div>
      <p><label className="check">{t('calc.customColor')} <input type="color" defaultValue={cur ?? '#2a6099'} onChange={(e) => pick(e.target.value)} /></label></p>
      <footer>
        <button type="button" onClick={() => pick(null)}>{t('calc.noColor')}</button>
        <button type="button" onClick={() => c.setDialog(null)}>{t('common.cancel')}</button>
      </footer>
    </Modal>
  );
}

/** sortdialog.ui with sortkey.ui and sortoptionspage.ui, reduced: three keys, header, case. */
function Sort({ c }: { c: Controller }) {
  const view = c.view;
  const v = view.GetViewData();
  const r = view.GetSortArea();
  const rDoc = c.sh.GetDocument();
  const nTab = v.GetTabNo();
  const [header, setHeader] = useState(() => {
    for (let nCol = r.aStart.Col(); nCol <= r.aEnd.Col(); nCol++) if (rDoc.HasStringData(nCol, r.aStart.Row(), nTab) && r.aEnd.Row() > r.aStart.Row() && rDoc.HasValueData(nCol, r.aStart.Row() + 1, nTab)) return true;
    return false;
  });
  const cols: { n: number; label: string }[] = [];
  for (let nCol = r.aStart.Col(); nCol <= r.aEnd.Col(); nCol++) {
    const h = header ? rDoc.GetString(nCol, r.aStart.Row(), nTab) : '';
    cols.push({ n: nCol, label: h ? `${h}` : `${t('calc.column')} ${ScColToAlpha(nCol)}` });
  }
  const key = (i: number) => (
    <fieldset key={i}><legend>{t('calc.sortKey', { n: i + 1 })}</legend>
      <select name={`key${i}`} defaultValue={i === 0 ? String(Math.min(Math.max(v.GetCurX(), r.aStart.Col()), r.aEnd.Col())) : ''}>
        {i > 0 && <option value="">{t('calc.none')}</option>}
        {cols.map((col) => <option key={col.n} value={col.n}>{col.label}</option>)}
      </select>
      <Radio name={`dir${i}`} value="asc" label={t('calc.ascending')} checked />
      <Radio name={`dir${i}`} value="desc" label={t('calc.descending')} />
    </fieldset>
  );
  return (
    <FormDialog c={c} title={t('calc.sort')} onSubmit={(f) => {
      const p = new ScSortParam();
      p.nCol1 = r.aStart.Col(); p.nRow1 = r.aStart.Row(); p.nCol2 = r.aEnd.Col(); p.nRow2 = r.aEnd.Row();
      p.nSourceTab = nTab;
      p.bHasHeader = header;
      p.bCaseSens = f.get('case') === 'on';
      p.bByRow = true;
      p.maKeyState = [0, 1, 2].flatMap((i) => {
        const k = String(f.get(`key${i}`) ?? '');
        return k === '' ? [] : [{ nField: parseInt(k, 10), bDoSort: true, bAscending: f.get(`dir${i}`) !== 'desc', aColorSortMode: ScColorSortMode.None, aColorSortColor: null }];
      });
      if (p.maKeyState.length) { view.GetDBData(false); view.Sort(p); } // the range remembers the sorting
    }}>
      {key(0)}{key(1)}{key(2)}
      <label className="check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> {t('calc.rangeHasHeaders')}</label>
      <Check name="case" label={t('calc.caseSensitive')} />
    </FormDialog>
  );
}

/** pastespecial.ui, reduced: what to paste and skip empty cells. */
function PasteSpecial({ c }: { c: Controller }) {
  const clip = getLastClip();
  return (
    <FormDialog c={c} title={t('calc.pasteSpecial')} onSubmit={(f) => {
      if (!clip) return;
      let n = 0;
      if (f.get('all') === 'on') n = InsertDeleteFlags.ALL & ~InsertDeleteFlags.OBJECTS;
      else {
        if (f.get('text') === 'on') n |= InsertDeleteFlags.STRING;
        if (f.get('numbers') === 'on') n |= InsertDeleteFlags.VALUE;
        if (f.get('datetime') === 'on') n |= InsertDeleteFlags.DATETIME;
        if (f.get('formulas') === 'on') n |= InsertDeleteFlags.FORMULA;
        if (f.get('comments') === 'on') n |= InsertDeleteFlags.NOTE;
        if (f.get('formats') === 'on') n |= InsertDeleteFlags.ATTRIB;
      }
      if (n) c.view.PasteFromClip(n, clip.doc, f.get('skip') === 'on');
    }}>
      {!clip && <p className="muted">{t('calc.pasteSpecialEmpty')}</p>}
      <fieldset disabled={!clip}><legend>{t('calc.selection')}</legend>
        <Check name="all" label={t('calc.pasteAll')} checked />
        <Check name="text" label={t('calc.text')} checked />
        <Check name="numbers" label={t('calc.numbers')} checked />
        <Check name="datetime" label={t('calc.dateTime')} checked />
        <Check name="formulas" label={t('calc.formulas')} checked />
        <Check name="comments" label={t('calc.comments')} checked />
        <Check name="formats" label={t('calc.formats')} checked />
        <Check name="skip" label={t('calc.skipEmpty')} />
      </fieldset>
    </FormDialog>
  );
}

/**
 * Find & Replace (svx's SvxSearchDialog, as a bar over the grid like Writer's): the text, the
 * replacement, match case, entire cells, and whether formulas or values are searched.
 */
function Find({ c }: { c: Controller }) {
  const [search, setSearch] = useState('');
  const [replace, setReplace] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [whole, setWhole] = useState(false);
  const [cellType, setCellType] = useState<'formulas' | 'values'>('formulas');
  const [status, setStatus] = useState('');
  const run = (nCommand: ScSearchItem['nCommand'], bBackward = false) => {
    const n = c.view.SearchAndReplace({ aSearch: search, aReplace: replace, nCommand, bMatchCase: matchCase, bWholeCell: whole, bBackward, eCellType: cellType });
    setStatus(!n ? t('calc.searchNotFound') : nCommand === 'REPLACE_ALL' ? t('calc.replacedCount', { n }) : nCommand === 'FIND_ALL' ? t('calc.foundCount', { n }) : '');
  };
  return (
    <div className="findbar" role="dialog" aria-label={t('calc.findReplace')}>
      <input aria-label={t('calc.find')} placeholder={t('calc.find')} value={search} autoFocus onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); run('FIND', e.shiftKey); } else if (e.key === 'Escape') { e.preventDefault(); c.setDialog(null); } }} />
      <button onClick={() => run('FIND', true)}>{t('calc.findPrevious')}</button>
      <button onClick={() => run('FIND')}>{t('calc.findNext')}</button>
      <button onClick={() => run('FIND_ALL')}>{t('calc.findAll')}</button>
      <input aria-label={t('calc.replaceWith')} placeholder={t('calc.replaceWith')} value={replace} onChange={(e) => setReplace(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); c.setDialog(null); } }} />
      <button onClick={() => run('REPLACE')}>{t('calc.replace')}</button>
      <button onClick={() => run('REPLACE_ALL')}>{t('calc.replaceAll')}</button>
      <label className="check"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> {t('calc.matchCase')}</label>
      <label className="check"><input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} /> {t('calc.entireCells')}</label>
      <select aria-label={t('calc.searchIn')} value={cellType} onChange={(e) => setCellType(e.target.value as 'formulas' | 'values')}>
        <option value="formulas">{t('calc.searchFormulas')}</option>
        <option value="values">{t('calc.searchValues')}</option>
      </select>
      <span role="status" className="muted">{status}</span>
      <button aria-label={t('common.close')} onClick={() => c.setDialog(null)}>✕</button>
    </div>
  );
}

export function FindBar({ c }: { c: Controller }) { return c.dialog === 'find' ? <Find c={c} /> : null; }

/** Name and Alt Text of the marked drawing object. */
function DrawObjectDialog({ c }: { c: Controller }) {
  const o = c.view.GetScDrawView().GetMarkedObj();
  if (!o) return null;
  const doc = c.sh.GetDocument();
  const taken = (n: string) => Array.from({ length: doc.GetTableCount() }, (_, i) => [...(doc.GetDrawLayer()?.GetPage(i) ?? [])]).flat().some((x) => x.GetName() === n);
  if (c.dialog === 'objname') return <ObjectNameDialog c={c} name={o.GetName()} isTaken={taken} onApply={(n) => SHAPE_HOST.change(c, (x) => x.SetName(n))} />;
  return <ObjectTitleDescDialog c={c} title={o.GetTitle()} description={o.GetDescription()} onApply={(a, b) => { if (a !== o.GetTitle() || b !== o.GetDescription()) SHAPE_HOST.change(c, (x) => { x.SetTitle(a); x.SetDescription(b); }); }} />;
}

export function Dialogs({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'insertcells': return <InsertCells c={c} />;
    case 'deletecells': return <DeleteCells c={c} />;
    case 'deletecontents': return <DeleteContents c={c} />;
    case 'rowheight': return <SizeDialog c={c} bWidth={false} />;
    case 'colwidth': return <SizeDialog c={c} bWidth />;
    case 'optimalrowheight': return <OptimalSizeDialog c={c} bWidth={false} />;
    case 'optimalcolwidth': return <OptimalSizeDialog c={c} bWidth />;
    case 'appendsheet': case 'gototab': case 'filltable': case 'fillseries': case 'randomnumber': case 'insertsheet': case 'insertsheetfile': return <SheetDialogs c={c} />;
    case 'renamesheet': return <RenameSheet c={c} />;
    case 'movesheet': return <MoveSheet c={c} />;
    case 'tabcolor': return <TabColor c={c} />;
    case 'sort': return <Sort c={c} />;
    case 'pastespecial': return <PasteSpecial c={c} />;
    case 'formatcells': return <FormatCells c={c} />;
    case 'managestyles': return <ManageStyles c={c} />;
    case 'editstyle': return <EditStyle c={c} />;
    case 'newstyle': return <NewStyleByExample c={c} />;
    case 'find': return null;
    case 'objname': case 'alttext': return <DrawObjectDialog c={c} />;
    case 'shapeline': case 'shapearea': { const h = shapeDialogHost(SHAPE_HOST, c); return h && (c.dialog === 'shapeline' ? <LineDialog c={c} host={h} /> : <AreaDialog c={c} host={h} />); }
    case 'print': return <PrintDialog c={c} />;
    case 'exportpdf': return <ExportPDFDialog c={c} />;
    case 'pagestyle': return <PageStyleDialog c={c} />;
    case 'headerfooter': return <HeaderFooterDialog c={c} />;
    case 'printranges': return <PrintRangesDialog c={c} />;
    case 'standardfilter': case 'advancedfilter': case 'definedb': case 'selectdb': case 'subtotals': case 'validation': case 'condformat': case 'condformatmanager': case 'validityerror': case 'group': case 'ungroup': return <DataDialogs c={c} />;
    case 'managenames': case 'definename': case 'insertname': case 'createnames': return <NameDialogs c={c} />;
    case 'goalseek': return <GoalSeekDialog c={c} />;
    case 'tableoperation': return <TableOperationDialog c={c} />;
    case 'consolidate': return <ConsolidateDialog c={c} />;
    case 'duplicaterecords': return <DuplicateRecordsDialog c={c} />;
    case 'functionwizard': return <FunctionWizard c={c} />;
    case 'pivotsource': return <PivotSourceDialog c={c} />;
    case 'pivotlayout': return <PivotLayoutDialog c={c} />;
    case 'pivotfilter': return <PivotFilterDialog c={c} />;
    case 'chart': return <ChartDialog c={c} />;
    case 'protectsheet': return <ProtectSheetDialog c={c} />;
    case 'protectpassword': return <ProtectPasswordDialog c={c} />;
    case 'textimport': return <TextImportDialog c={c} />;
    case 'spelling': return <SpellingDialog c={c} />;
    case 'specialchar': return <SpecialCharDialog c={c} onInsert={(ch) => c.insertInInput(ch)} />;
    case 'hyperlink': return <HyperlinkDialog c={c} url={c.linkAtCursor()?.url ?? ''} text={c.linkDialogText()} onApply={(url, text) => c.insertURL(url, text)} />;
    default: return <ShellDialogs c={c} />;
  }
}
