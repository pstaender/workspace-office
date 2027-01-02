// Format Cells (sc/uiconfig/scalc/ui/formatcellsdialog.ui: Numbers, Font, Font Effects, Alignment,
// Borders, Background, Cell Protection), its pages shared with the cell styles' dialog
// (paratemplatedialog.ui, in StyleDialogs.tsx).
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Field, Modal, Panel, Tabs } from '@shell/ui/Dialogs.tsx';
import { FontNameField, FontSizeCombo } from '@shell/ui/FontBoxes.tsx';
import { SamplePreview } from './SamplePreview.tsx';
import { t } from '@shell/i18n.ts';
import type { ScItemId, ScItems, ScItemSet, SvxRotateMode, SvxBorderLine, SvxBorderLineStyle, SvxCellHorJustify, SvxCellVerJustify, FontLineStyle } from '@lo/sc/inc/scitems.ts';
import { GenerateFormat, GetFormatSpecialInfo, GetOutputString, GetStandardFormat, GetType, SvNumFormatType } from '@lo/svl/source/numbers/zforlist.ts';

const Check = ({ name, label, checked, disabled }: { name: string; label: string; checked?: boolean; disabled?: boolean }) => (
  <label className="check"><input type="checkbox" name={name} defaultChecked={checked} disabled={disabled} /> {label}</label>
);

const CATEGORIES: [string, SvNumFormatType | 0][] = [['general', 0], ['number', SvNumFormatType.NUMBER], ['percent', SvNumFormatType.PERCENT], ['currency', SvNumFormatType.CURRENCY], ['date', SvNumFormatType.DATE], ['time', SvNumFormatType.TIME], ['scientific', SvNumFormatType.SCIENTIFIC], ['boolean', SvNumFormatType.LOGICAL], ['text', SvNumFormatType.TEXT]];
const LINE_STYLES: SvxBorderLineStyle[] = ['solid', 'dotted', 'dashed', 'double', 'dash-dot', 'dash-dot-dot', 'fine-dashed'];
const WIDTHS: [number, string][] = [[1, '0.05 pt'], [10, '0.50 pt'], [15, '0.75 pt'], [30, '1.50 pt'], [45, '2.25 pt'], [90, '4.50 pt']];

/** cui's number format page (SvxNumberFormatTabPage), reduced: category, options and the code. */
function NumbersPage({ c, code, setCode }: { c: Controller; code: string; setCode: (s: string) => void }) {
  const v = c.view.GetViewData();
  const fVal = c.sh.GetDocument().GetValue(v.GetCurX(), v.GetCurY(), v.GetTabNo());
  const eType = /^\s*General\s*$/i.test(code) ? 0 : GetType(code, 'en-US');
  const info = GetFormatSpecialInfo(code, 'en-US');
  const sample = (() => { try { return GetOutputString(fVal || 1234.5678, code, 'en-US').text; } catch { return ''; } })();
  const regen = (o: Partial<typeof info>) => {
    const i = { ...info, ...o };
    setCode(GenerateFormat(eType ? code : '0', 'en-US', i.bThousand, i.bNegRed, i.nPrecision, Math.max(1, i.nLeadingZeros)));
  };
  const numeric = eType === 0 || eType === SvNumFormatType.NUMBER || eType === SvNumFormatType.PERCENT || eType === SvNumFormatType.CURRENCY || eType === SvNumFormatType.SCIENTIFIC;
  return (
    <>
      <Field label={t('calc.category')}>
        <select value={CATEGORIES.find(([, ty]) => ty === eType)?.[0] ?? 'general'} onChange={(e) => {
          const ty = CATEGORIES.find(([k]) => k === e.target.value)![1];
          setCode(ty === 0 ? 'General' : ty === SvNumFormatType.NUMBER ? '0.00' : ty === SvNumFormatType.LOGICAL ? 'BOOLEAN' : GetStandardFormat(ty, 'en-US'));
        }}>
          {CATEGORIES.map(([k]) => <option key={k} value={k}>{t(`calc.cat.${k}`)}</option>)}
        </select>
      </Field>
      {numeric && <div className="row">
        <Field label={t('calc.decimalPlaces')}><input type="number" min={0} max={20} value={info.nPrecision} onChange={(e) => regen({ nPrecision: Math.max(0, parseInt(e.target.value, 10) || 0) })} /></Field>
        <Field label={t('calc.leadingZeros')}><input type="number" min={0} max={20} value={Math.max(info.nLeadingZeros, eType ? 0 : 1)} onChange={(e) => regen({ nLeadingZeros: Math.max(0, parseInt(e.target.value, 10) || 0) })} /></Field>
      </div>}
      {numeric && <>
        <label className="check"><input type="checkbox" checked={info.bNegRed} onChange={(e) => regen({ bNegRed: e.target.checked })} /> {t('calc.negativeRed')}</label>
        <label className="check"><input type="checkbox" checked={info.bThousand} onChange={(e) => regen({ bThousand: e.target.checked })} /> {t('calc.thousandsSeparator')}</label>
      </>}
      <Field label={t('calc.formatCode')}><input name="numfmt" value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} /></Field>
      <p className="format-preview" aria-label={t('calc.preview')}>{sample}</p>
    </>
  );
}

/** svx's frame selector, reduced: the sides of the cell (or of each cell of the selection) to line. */
function BordersPage({ init, inner }: { inner: boolean; init: { top: boolean; bottom: boolean; left: boolean; right: boolean; style: SvxBorderLineStyle; width: number; color: string } }) {
  const [sides, setSides] = useState({ top: init.top, bottom: init.bottom, left: init.left, right: init.right, innerH: false, innerV: false });
  const preset = (s: Partial<typeof sides>) => setSides({ top: false, bottom: false, left: false, right: false, innerH: false, innerV: false, ...s });
  const box = (k: keyof typeof sides) => <label className="check"><input type="checkbox" name={`b_${k}`} checked={sides[k]} onChange={(e) => setSides({ ...sides, [k]: e.target.checked })} /> {t(`calc.border.${k}`)}</label>;
  return (
    <>
      <div className="border-presets">
        <button type="button" onClick={() => preset({})}>{t('calc.border.none')}</button>
        <button type="button" onClick={() => preset({ top: true, bottom: true, left: true, right: true })}>{t('calc.border.box')}</button>
        {inner && <button type="button" onClick={() => preset({ top: true, bottom: true, left: true, right: true, innerH: true, innerV: true })}>{t('calc.border.all')}</button>}
        <button type="button" onClick={() => preset({ top: true, bottom: true })}>{t('calc.border.topBottom')}</button>
      </div>
      <div className="border-preview" aria-hidden="true" style={{
        borderTop: sides.top ? '2px solid currentColor' : '1px dashed var(--line)', borderBottom: sides.bottom ? '2px solid currentColor' : '1px dashed var(--line)',
        borderLeft: sides.left ? '2px solid currentColor' : '1px dashed var(--line)', borderRight: sides.right ? '2px solid currentColor' : '1px dashed var(--line)',
      }} />
      <div className="grid2">{box('top')}{box('bottom')}{box('left')}{box('right')}{inner && box('innerH')}{inner && box('innerV')}</div>
      <div className="row">
        <Field label={t('calc.lineStyle')}><select name="b_style" defaultValue={init.style}>{LINE_STYLES.map((s) => <option key={s} value={s}>{t(`calc.line.${s}`)}</option>)}</select></Field>
        <Field label={t('calc.lineWidth')}><select name="b_width" defaultValue={String(init.width)}>{WIDTHS.map(([w, l]) => <option key={w} value={w}>{l}</option>)}</select></Field>
        <Field label={t('calc.lineColor')}><input type="color" name="b_color" defaultValue={init.color} /></Field>
      </div>
    </>
  );
}

/** What the pages show: a cell's pattern or a cell style. */
export interface CellAttrSource { GetItem<K extends ScItemId>(nWhich: K): ScItems[K] }
/** The Borders page's choice: the sides and inner lines, and their line. */
export interface BorderChoice { line: SvxBorderLine; top: boolean; bottom: boolean; left: boolean; right: boolean; innerH: boolean; innerV: boolean }

/**
 * The cell attributes' pages (ScAttrDlg for cells, ScStyleDlg with its Organizer page `lead` for a
 * style). OK gives the attributes that were changed, and the borders if they were; false keeps
 * the dialog open. With `look`, a preview shows what it makes of the changes so far.
 */
export function CellAttrDialog({ c, title, p, lead, look, close, onSubmit }: {
  c: Controller; title: string; p: CellAttrSource; lead?: ReactNode; look?: (items: ScItemSet, borders: BorderChoice | null) => CellAttrSource; close: () => void;
  onSubmit: (items: ScItemSet, borders: BorderChoice | null, f: FormData) => boolean | void;
}) {
  const [tab, setTab] = useState(() => { if (lead) return 'organizer'; try { return sessionStorage.getItem('calc:formatcells') ?? 'numbers'; } catch { return 'numbers'; } });
  const [code, setCode] = useState(p.GetItem('ATTR_VALUE_FORMAT'));
  const [bgNone, setBgNone] = useState(!p.GetItem('ATTR_BACKGROUND'));
  const [fontAuto, setFontAuto] = useState(!p.GetItem('ATTR_FONT_COLOR'));
  const b = p.GetItem('ATTR_BORDER');
  const anyLine = b.top ?? b.bottom ?? b.left ?? b.right;
  const tabs = [...(lead ? ['organizer'] : []), 'numbers', 'font', 'effects', 'alignment', 'borders', 'background', 'protection'];
  // ScTabPageProtection: Hide all disables Protected and Hide formula (UpdateButtons)
  const rProt = p.GetItem('ATTR_PROTECTION');
  const [hideCell, setHideCell] = useState(rProt.bHideCell);
  const labels = Object.fromEntries(tabs.map((k) => [k, t(`calc.fmt.${k}`)]));
  const choose = (k: string) => { setTab(k); if (!lead) try { sessionStorage.setItem('calc:formatcells', k); } catch { /* storage unavailable */ } };
  const form = useRef<HTMLFormElement>(null);
  // The fields keep their values themselves: after anything done in the dialog, the preview reads them.
  const [, setDone] = useState(0);
  const touched = look && (() => setDone((n) => n + 1));
  /** What the pages say, where it differs from `p`. */
  const read = (f: FormData): { items: ScItemSet; borders: BorderChoice | null } => {
      const items: ScItemSet = {};
      // Numbers
      if (code !== p.GetItem('ATTR_VALUE_FORMAT')) items.ATTR_VALUE_FORMAT = code.trim() || 'General';
      // Font
      const font = String(f.get('font') ?? '').trim();
      if (font && font !== p.GetItem('ATTR_FONT')) items.ATTR_FONT = font;
      const size = parseFloat(String(f.get('size')));
      if (Number.isFinite(size) && Math.round(size * 20) !== p.GetItem('ATTR_FONT_HEIGHT')) items.ATTR_FONT_HEIGHT = Math.round(size * 20);
      const style = String(f.get('style'));
      const bold = style === 'bold' || style === 'bolditalic', italic = style === 'italic' || style === 'bolditalic';
      if (bold !== p.GetItem('ATTR_FONT_WEIGHT')) items.ATTR_FONT_WEIGHT = bold;
      if (italic !== p.GetItem('ATTR_FONT_POSTURE')) items.ATTR_FONT_POSTURE = italic;
      // Font Effects
      const color = fontAuto ? null : String(f.get('color'));
      if (color !== p.GetItem('ATTR_FONT_COLOR')) items.ATTR_FONT_COLOR = color;
      const under = String(f.get('underline')) as FontLineStyle, over = String(f.get('overline')) as FontLineStyle;
      if (under !== p.GetItem('ATTR_FONT_UNDERLINE')) items.ATTR_FONT_UNDERLINE = under;
      if (over !== p.GetItem('ATTR_FONT_OVERLINE')) items.ATTR_FONT_OVERLINE = over;
      const strike = f.get('strike') === 'on';
      if (strike !== p.GetItem('ATTR_FONT_CROSSEDOUT')) items.ATTR_FONT_CROSSEDOUT = strike;
      const outline = f.get('outline') === 'on', shadow = f.get('shadow') === 'on';
      if (outline !== p.GetItem('ATTR_FONT_CONTOUR')) items.ATTR_FONT_CONTOUR = outline;
      if (shadow !== p.GetItem('ATTR_FONT_SHADOWED')) items.ATTR_FONT_SHADOWED = shadow;
      // Alignment
      const hor = String(f.get('hor')) as SvxCellHorJustify, ver = String(f.get('ver')) as SvxCellVerJustify;
      if (hor !== p.GetItem('ATTR_HOR_JUSTIFY')) items.ATTR_HOR_JUSTIFY = hor;
      if (ver !== p.GetItem('ATTR_VER_JUSTIFY')) items.ATTR_VER_JUSTIFY = ver;
      const indent = Math.round(parseFloat(String(f.get('indent'))) * 20);
      if (Number.isFinite(indent) && indent !== p.GetItem('ATTR_INDENT')) items.ATTR_INDENT = Math.max(0, indent);
      const wrap = f.get('wrap') === 'on', shrink = f.get('shrink') === 'on';
      if (wrap !== p.GetItem('ATTR_LINEBREAK')) items.ATTR_LINEBREAK = wrap;
      if (shrink !== p.GetItem('ATTR_SHRINKTOFIT')) items.ATTR_SHRINKTOFIT = shrink;
      const rot = Math.round(parseFloat(String(f.get('rotate'))) * 100);
      if (Number.isFinite(rot) && rot !== p.GetItem('ATTR_ROTATE_VALUE')) items.ATTR_ROTATE_VALUE = ((rot % 36000) + 36000) % 36000;
      const stacked = f.get('stacked') === 'on', edge = String(f.get('rotatemode')) as SvxRotateMode;
      if (stacked !== p.GetItem('ATTR_STACKED')) items.ATTR_STACKED = stacked;
      if (edge !== p.GetItem('ATTR_ROTATE_MODE')) items.ATTR_ROTATE_MODE = edge;
      // Background
      const bg = bgNone ? null : String(f.get('bg'));
      if (bg !== p.GetItem('ATTR_BACKGROUND')) items.ATTR_BACKGROUND = bg;
      // Cell Protection
      const prot = { bProtection: f.get('protected') === 'on', bHideFormula: f.get('hideformula') === 'on', bHideCell: hideCell, bHidePrint: f.get('hideprint') === 'on' };
      if (prot.bProtection !== rProt.bProtection || prot.bHideFormula !== rProt.bHideFormula || prot.bHideCell !== rProt.bHideCell || prot.bHidePrint !== rProt.bHidePrint) items.ATTR_PROTECTION = prot;
      // Borders
      const on = (k: string) => f.get(`b_${k}`) === 'on';
      const line: SvxBorderLine = { style: String(f.get('b_style')) as SvxBorderLineStyle, width: parseInt(String(f.get('b_width')), 10) || 15, color: String(f.get('b_color')) };
      const choice: BorderChoice = { line, top: on('top'), bottom: on('bottom'), left: on('left'), right: on('right'), innerH: on('innerH'), innerV: on('innerV') };
      const changedLine = anyLine && (anyLine.style !== line.style || anyLine.width !== line.width || anyLine.color !== line.color);
      const changed = choice.top !== !!b.top || choice.bottom !== !!b.bottom || choice.left !== !!b.left || choice.right !== !!b.right || choice.innerH || choice.innerV || changedLine;
      return { items, borders: changed ? choice : null };
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), { items, borders } = read(f);
    if (onSubmit(items, borders, f) !== false) close();
  };
  return (
    <Modal c={c} title={title} wide onClose={close}>
    <form ref={form} onSubmit={submit} onInput={touched} onChange={touched} onClick={touched} onKeyUp={touched} className={lead ? 'calc-dialog calc-style-edit' : 'calc-dialog'}>
      <Tabs ids={tabs} labels={labels} current={tab} onChange={choose} label={title} />
      <div className="tab-pages">
        {lead && <Panel id="organizer" current={tab}>{lead}</Panel>}
        <Panel id="numbers" current={tab}><NumbersPage c={c} code={code} setCode={setCode} /></Panel>
        <Panel id="font" current={tab}>
          <Field label={t('calc.family')}><FontNameField c={c} name="font" value={p.GetItem('ATTR_FONT')} label={t('calc.family')} /></Field>
          <div className="row">
            <Field label={t('calc.style')}>
              <select name="style" defaultValue={p.GetItem('ATTR_FONT_WEIGHT') ? (p.GetItem('ATTR_FONT_POSTURE') ? 'bolditalic' : 'bold') : p.GetItem('ATTR_FONT_POSTURE') ? 'italic' : 'regular'}>
                {['regular', 'italic', 'bold', 'bolditalic'].map((s) => <option key={s} value={s}>{t(`calc.fontstyle.${s}`)}</option>)}
              </select>
            </Field>
            <Field label={t('calc.size')}><FontSizeCombo name="size" value={p.GetItem('ATTR_FONT_HEIGHT') / 20} label={t('calc.size')} /></Field>
          </div>
        </Panel>
        <Panel id="effects" current={tab}>
          <div className="row">
            <Field label={t('calc.fontColor')}><input type="color" name="color" defaultValue={p.GetItem('ATTR_FONT_COLOR') ?? '#000000'} disabled={fontAuto} /></Field>
            <label className="check"><input type="checkbox" checked={fontAuto} onChange={(e) => setFontAuto(e.target.checked)} /> {t('calc.automatic')}</label>
          </div>
          <div className="row">
            <Field label={t('calc.underline')}><select name="underline" defaultValue={p.GetItem('ATTR_FONT_UNDERLINE')}>{(['none', 'single', 'double', 'dotted', 'dash', 'wave'] as const).map((s) => <option key={s} value={s}>{t(`calc.uline.${s}`)}</option>)}</select></Field>
            <Field label={t('calc.overline')}><select name="overline" defaultValue={p.GetItem('ATTR_FONT_OVERLINE')}>{(['none', 'single', 'double'] as const).map((s) => <option key={s} value={s}>{t(`calc.uline.${s}`)}</option>)}</select></Field>
          </div>
          <Check name="strike" label={t('calc.strikethrough')} checked={p.GetItem('ATTR_FONT_CROSSEDOUT')} />
          <Check name="outline" label={t('calc.outline')} checked={p.GetItem('ATTR_FONT_CONTOUR')} />
          <Check name="shadow" label={t('calc.shadow')} checked={p.GetItem('ATTR_FONT_SHADOWED')} />
        </Panel>
        <Panel id="alignment" current={tab}>
          <div className="row">
            <Field label={t('calc.horizontal')}>
              <select name="hor" defaultValue={p.GetItem('ATTR_HOR_JUSTIFY')}>{(['Standard', 'Left', 'Center', 'Right', 'Block', 'Repeat'] as const).map((s) => <option key={s} value={s}>{t(`calc.hor.${s}`)}</option>)}</select>
            </Field>
            <Field label={t('calc.indent')}><input type="number" name="indent" min={0} step={1} defaultValue={p.GetItem('ATTR_INDENT') / 20} /></Field>
            <Field label={t('calc.vertical')}>
              <select name="ver" defaultValue={p.GetItem('ATTR_VER_JUSTIFY')}>{(['Standard', 'Top', 'Center', 'Bottom'] as const).map((s) => <option key={s} value={s}>{t(`calc.ver.${s}`)}</option>)}</select>
            </Field>
          </div>
          <div className="row">
            <Field label={t('calc.rotation')}><input type="number" name="rotate" min={0} max={359} defaultValue={p.GetItem('ATTR_ROTATE_VALUE') / 100} /></Field>
            <Field label={t('calc.referenceEdge')}>
              <select name="rotatemode" defaultValue={p.GetItem('ATTR_ROTATE_MODE')}>{(['BOTTOM', 'TOP', ...(p.GetItem('ATTR_ROTATE_MODE') === 'CENTER' ? ['CENTER' as const] : []), 'STANDARD'] as const).map((s) => <option key={s} value={s}>{t(`calc.refedge.${s}`)}</option>)}</select>
            </Field>
          </div>
          <Check name="stacked" label={t('calc.stacked')} checked={p.GetItem('ATTR_STACKED')} />
          <Check name="wrap" label={t('calc.wrapText')} checked={p.GetItem('ATTR_LINEBREAK')} />
          <Check name="shrink" label={t('calc.shrinkToFit')} checked={p.GetItem('ATTR_SHRINKTOFIT')} />
        </Panel>
        <Panel id="borders" current={tab}>
          <BordersPage inner={!lead} init={{ top: !!b.top, bottom: !!b.bottom, left: !!b.left, right: !!b.right, style: anyLine?.style ?? 'solid', width: anyLine?.width ?? 15, color: anyLine?.color ?? '#000000' }} />
        </Panel>
        <Panel id="background" current={tab}>
          <label className="check"><input type="checkbox" checked={bgNone} onChange={(e) => setBgNone(e.target.checked)} /> {t('calc.noBackground')}</label>
          <Field label={t('calc.backgroundColor')}><input type="color" name="bg" defaultValue={p.GetItem('ATTR_BACKGROUND') ?? '#ffff00'} disabled={bgNone} /></Field>
        </Panel>
        <Panel id="protection" current={tab}>
          <fieldset><legend>{t('calc.cellprot.protection')}</legend>
            {/* disabled controls are not submitted: hidden fields keep their values */}
            {hideCell && rProt.bProtection && <input type="hidden" name="protected" value="on" />}
            {hideCell && rProt.bHideFormula && <input type="hidden" name="hideformula" value="on" />}
            <Check name="protected" label={t('calc.cellprot.protected')} checked={rProt.bProtection} disabled={hideCell} />
            <Check name="hideformula" label={t('calc.cellprot.hideFormula')} checked={rProt.bHideFormula} disabled={hideCell} />
            <label className="check"><input type="checkbox" checked={hideCell} onChange={(e) => setHideCell(e.target.checked)} /> {t('calc.cellprot.hideAll')}</label>
            <p className="muted">{t('calc.cellprot.note')}</p>
          </fieldset>
          <fieldset><legend>{t('calc.cellprot.print')}</legend>
            <Check name="hideprint" label={t('calc.cellprot.hidePrint')} checked={rProt.bHidePrint} />
            <p className="muted">{t('calc.cellprot.printNote')}</p>
          </fieldset>
        </Panel>
      </div>
      {look && <SamplePreview c={c} look={() => {
        if (!form.current) return null;
        const { items, borders } = read(new FormData(form.current));
        return look(items, borders);
      }} />}
      <footer><button type="button" onClick={close}>{t('common.cancel')}</button><button type="submit" className="primary">{t('common.ok')}</button></footer>
    </form>
    </Modal>
  );
}

/** Format > Cells: the selection's attributes, those of the cursor's cell shown. */
export function FormatCells({ c }: { c: Controller }) {
  return (
    <CellAttrDialog c={c} title={t('calc.formatCells')} p={c.view.GetSelectionPattern()} close={() => { c.setDialog(null); c.focusEditor(); }} onSubmit={(items, b) => {
      const rDocFunc = c.view.GetViewData().GetDocFunc();
      rDocFunc.EnterListAction(t('calc.formatCells'));
      if (Object.keys(items).length) c.view.ApplyAttributes(items);
      // Borders: applied to the selection's edges and inner lines
      if (b) {
        c.view.ApplyFrameLines(null, false, false, false, false, false, false, true);
        if (b.top || b.bottom || b.left || b.right || b.innerH || b.innerV) c.view.ApplyFrameLines(b.line, b.left, b.right, b.top, b.bottom, b.innerH, b.innerV);
      }
      rDocFunc.EndListAction();
    }} />
  );
}
