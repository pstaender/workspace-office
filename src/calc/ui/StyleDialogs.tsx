// The cell styles' dialogs: Styles > Manage Styles (the Styles deck of sfx2's sidebar, as a
// dialog), a style's own dialog (paratemplatedialog.ui: sfx2's Organizer page before the pages of
// Format Cells), New Style from Selection (sfx2's newstyle.ui), and a style's preview, which the
// conditional formatting dialog shows, too.
import { useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import type { Controller } from '../controller.ts';
import { Field, Modal, Panel, Tabs } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import { IsDark } from '@lo/tools/source/generic/color.ts';
import { SfxStyleFamily, type ScStyleSheet } from '@lo/sc/inc/stlsheet.ts';
import { STR_STYLENAME_STANDARD } from '@lo/sc/inc/stlpool.ts';
import type { ScItemId, ScItems, ScItemSet, SvxBorderLine } from '@lo/sc/inc/scitems.ts';
import { ExecuteStyleDelete, ExecuteStyleEdit, ExecuteStyleNewByExample, ExecutePageStyleApply, ExecutePageStyleDelete, ExecutePageStyleEdit, IsStyleProtected } from '@lo/sc/source/ui/view/tabvwsha.ts';
import { CellAttrDialog, type BorderChoice, type CellAttrSource } from './FormatCells.tsx';
import { PageAttrDialog, paperOf, toCm } from './PrintDialogs.tsx';

const pool = (c: Controller) => c.sh.GetDocument().GetStyleSheetPool();
/** The cell styles by name (the style lists of the sidebar and of conditional formatting are sorted). */
export const cellStyles = (c: Controller): ScStyleSheet[] => [...pool(c).GetStyles(SfxStyleFamily.Para)].sort((a, b) => a.GetName().localeCompare(b.GetName(), undefined, { numeric: true }));
const findStyle = (c: Controller, name: string) => pool(c).Find(name, SfxStyleFamily.Para);

const line = (l: SvxBorderLine | null): string | undefined =>
  l ? `${Math.max(1, Math.round(l.width / 15))}px ${l.style === 'dotted' || l.style === 'double' ? l.style : l.style === 'solid' ? 'solid' : 'dashed'} ${l.color}` : undefined;

/** A style's (or cell's) look on white paper, as CSS; the font size up to nMaxPx. */
export function styleCss(p: CellAttrSource, nMaxPx: number): CSSProperties {
  const bg = p.GetItem('ATTR_BACKGROUND') ?? '#ffffff', b = p.GetItem('ATTR_BORDER');
  const under = p.GetItem('ATTR_FONT_UNDERLINE'), over = p.GetItem('ATTR_FONT_OVERLINE'), hor = p.GetItem('ATTR_HOR_JUSTIFY');
  const deco = [under !== 'none' && 'underline', over !== 'none' && 'overline', p.GetItem('ATTR_FONT_CROSSEDOUT') && 'line-through'].filter(Boolean).join(' ');
  return {
    background: bg, color: p.GetItem('ATTR_FONT_COLOR') ?? (IsDark(bg) ? '#ffffff' : '#000000'),
    fontFamily: `"${p.GetItem('ATTR_FONT').replace(/"/g, '')}", sans-serif`, fontSize: Math.min(nMaxPx, p.GetItem('ATTR_FONT_HEIGHT') / 15),
    fontWeight: p.GetItem('ATTR_FONT_WEIGHT') ? 700 : 400, fontStyle: p.GetItem('ATTR_FONT_POSTURE') ? 'italic' : undefined,
    textDecorationLine: deco || undefined, textDecorationStyle: under === 'double' ? 'double' : under === 'dotted' ? 'dotted' : under === 'dash' ? 'dashed' : under === 'wave' ? 'wavy' : undefined,
    textAlign: hor === 'Center' ? 'center' : hor === 'Right' ? 'right' : undefined,
    borderTop: line(b.top), borderBottom: line(b.bottom), borderLeft: line(b.left), borderRight: line(b.right),
  };
}

/** The preview of a style (ScCondFormatList's SvxFontPrevWindow): a cell with it. */
export function StylePreview({ c, name, testId }: { c: Controller; name: string; testId?: string }) {
  const p = findStyle(c, name);
  return (
    <div className="style-preview" role="img" aria-label={`${t('calc.preview')}: ${name}`} data-testid={testId}>
      {p && <span style={styleCss(p, 24)}>AaBbCcYyZz 123</span>}
    </div>
  );
}

/** SfxStyleDialogController::GenerateUnusedName */
function unusedName(c: Controller, eFam: SfxStyleFamily = SfxStyleFamily.Para): string {
  for (let n = 1; ; n++) {
    const s = `${t('calc.style.untitled')}${n}`;
    if (!pool(c).FindCaseIns(s, eFam)) return s;
  }
}

/** The Organizer page's name: that of a default style is fixed. */
function NameField({ value, pStyle, onInput }: { value: string; pStyle: ScStyleSheet | null; onInput: () => void }) {
  return <Field label={t('calc.style.name')}><input name="stylename" defaultValue={value} autoFocus={!pStyle} required readOnly={!!pStyle && !pStyle.IsUserDefined()} onFocus={(e) => { if (!pStyle) e.target.select(); }} onInput={onInput} /></Field>;
}

/**
 * ScStyleDlg: a new style based on `parent`, or the style `name` edited. Calls `done` with the
 * style's name after OK, with null after Cancel.
 */
export function CellStyleDialog({ c, name, parent, done }: { c: Controller; name: string | null; parent?: string; done: (name: string | null) => void }) {
  const [pStyle] = useState(() => (name === null ? null : findStyle(c, name)));
  const [title] = useState(() => (pStyle ? t('calc.style.title', { name: pStyle.GetName() }) : t('calc.style.newTitle')));
  const [err, setErr] = useState('');
  const [base, setBase] = useState(pStyle ? pStyle.GetParent() : parent ?? STR_STYLENAME_STANDARD);
  const [newName] = useState(() => pStyle?.GetName() ?? unusedName(c));
  // A new style shows what it inherits. Only what is changed here becomes its own attribute, so
  // another parent chosen in the dialog gives its attributes.
  const [source] = useState<CellAttrSource>(() => pStyle ?? findStyle(c, base) ?? pool(c).GetStandardStyle());
  const isStandard = pStyle?.GetName() === STR_STYLENAME_STANDARD;
  const parents = cellStyles(c).filter((s) => !pStyle || !s.IsBasedOn(pStyle));
  /** The style's own attributes after the changes. */
  const own = (items: ScItemSet, b: BorderChoice | null): ScItemSet => {
    const r: ScItemSet = { ...pStyle?.GetItemSet(), ...items };
    if (b) r.ATTR_BORDER = { top: b.top ? b.line : null, bottom: b.bottom ? b.line : null, left: b.left ? b.line : null, right: b.right ? b.line : null };
    return r;
  };
  /** The style as OK would make it, for the preview: its own attributes over the chosen parent's. */
  const look = (items: ScItemSet, b: BorderChoice | null): CellAttrSource => {
    const r = own(items, b), pParent = (!isStandard && findStyle(c, base)) || source;
    return { GetItem: <K extends ScItemId>(n: K) => (n in r ? r[n] : pParent.GetItem(n)) as ScItems[K] };
  };
  // The Organizer page (sfx2 managestylepage.ui)
  const organizer = (
    <>
      <NameField value={newName} pStyle={pStyle} onInput={() => setErr('')} />
      <Field label={t('calc.style.inheritFrom')}>
        <select value={isStandard ? '' : base} disabled={isStandard} onChange={(e) => setBase(e.target.value)}>
          {isStandard && <option value="">{t('linestyle.none')}</option>}
          {parents.map((s) => <option key={s.GetName()}>{s.GetName()}</option>)}
        </select>
      </Field>
      {err && <p role="alert">{err}</p>}
    </>
  );
  return (
    <CellAttrDialog c={c} title={title} p={source} lead={organizer} look={look} close={() => done(null)} onSubmit={(items, b, f) => {
      const sName = String(f.get('stylename')).trim();
      const p = ExecuteStyleEdit(c.sh, pStyle, sName, base, own(items, b));
      if (!p) { setErr(t('calc.style.nameUsed')); return false; }
      done(p.GetName());
      c.notify();
      return false;
    }} />
  );
}

/** .uno:EditStyle: the style of the cursor's cell. */
export function EditStyle({ c }: { c: Controller }) {
  return <CellStyleDialog c={c} name={c.view.GetSelectionPattern().GetStyleName() ?? STR_STYLENAME_STANDARD} done={() => { c.setDialog(null); c.focusEditor(); }} />;
}

/** .uno:StyleNewByExample (SfxNewStyleDlg): the name of a style made from the cursor's cell. */
export function NewStyleByExample({ c }: { c: Controller }) {
  const [err, setErr] = useState('');
  const [replace, setReplace] = useState('');
  const own = cellStyles(c).filter((s) => s.IsUserDefined());
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name')).trim();
    if (!name) return;
    const pOther = pool(c).FindCaseIns(name, SfxStyleFamily.Para);
    if (pOther && !pOther.IsUserDefined()) { setErr(t('calc.style.poolName')); return; }
    // STR_QUERY_OVERWRITE: a second OK replaces the style
    if (pOther && replace !== pOther.GetName()) { setReplace(pOther.GetName()); setErr(t('calc.style.overwrite')); return; }
    ExecuteStyleNewByExample(c.sh, c.view, pOther?.GetName() ?? name);
    c.setDialog(null);
    c.focusEditor();
  };
  return (
    <Modal c={c} title={t('calc.style.newFromSelection')}>
      <form onSubmit={submit} className="calc-dialog">
        <Field label={t('calc.style.name')}><input name="name" autoFocus required list="own-cell-styles" onInput={() => { setErr(''); setReplace(''); }} /></Field>
        <datalist id="own-cell-styles">{own.map((s) => <option key={s.GetName()} value={s.GetName()} />)}</datalist>
        {err && <p role="alert">{err}</p>}
        <footer><button type="button" onClick={() => c.setDialog(null)}>{t('common.cancel')}</button><button type="submit" className="primary">{replace ? t('calc.style.replace') : t('common.ok')}</button></footer>
      </form>
    </Modal>
  );
}

/** Whether cells or conditional formats use a style. */
function isUsed(c: Controller, p: ScStyleSheet): boolean {
  const rDoc = c.sh.GetDocument();
  if (rDoc.IsStyleSheetUsed(p)) return true;
  for (let i = 0; i < rDoc.GetTableCount(); i++) for (const f of rDoc.GetCondFormList(i) ?? []) if (f.IsCellStyleUsed(p.GetName())) return true;
  return false;
}

/** Manage Styles: the cell styles as a tree of inheritance, to apply, make, edit and delete. */
function ManageCellStyles({ c }: { c: Controller }) {
  const [sel, setSel] = useState(() => c.view.GetSelectionPattern().GetStyleName() ?? STR_STYLENAME_STANDARD);
  const [edit, setEdit] = useState<{ name: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const all = cellStyles(c);
  const tree: { p: ScStyleSheet; depth: number }[] = [];
  const add = (p: ScStyleSheet, depth: number) => {
    tree.push({ p, depth });
    for (const s of all) if (s !== p && s.GetParent() === p.GetName()) add(s, depth + 1);
  };
  for (const s of all) if (!s.GetParent() || !findStyle(c, s.GetParent())) add(s, 0);
  const cur = findStyle(c, sel) ?? pool(c).GetStandardStyle();
  const locked = IsStyleProtected(c.sh);
  const pick = (name: string) => { setSel(name); setAsking(false); };
  const remove = () => {
    if (!asking && isUsed(c, cur)) { setAsking(true); return; }
    const sParent = cur.GetParent();
    ExecuteStyleDelete(c.sh, cur);
    pick(sParent);
    c.notify();
    list.current?.focus();
  };
  const key = (e: KeyboardEvent) => {
    const i = tree.findIndex((x) => x.p === cur);
    const n = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tree.length - 1 : -1;
    if (e.key === 'Enter' && !locked) { e.preventDefault(); setEdit({ name: cur.GetName() }); return; }
    if (!tree[n]) return;
    e.preventDefault();
    pick(tree[n].p.GetName());
    list.current?.children[n]?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <>
      <div className="calc-styles-main">
        <div ref={list} className="calc-styles-list" role="listbox" tabIndex={0} aria-label={t('cellstyle.list')} aria-activedescendant={`style-${all.indexOf(cur)}`} onKeyDown={key}>
          {tree.map(({ p, depth }) => (
            <div key={p.GetName()} id={`style-${all.indexOf(p)}`} role="option" aria-selected={p === cur} style={{ paddingInlineStart: 8 + depth * 16 }}
              onClick={() => pick(p.GetName())} onDoubleClick={() => { if (!locked) setEdit({ name: p.GetName() }); }}>
              <span style={styleCss(p, 15)}>{p.GetName()}</span>
            </div>
          ))}
        </div>
        <div className="calc-styles-side">
          <StylePreview c={c} name={cur.GetName()} testId="style-preview" />
          <p>{cur.GetParent() && `${t('calc.style.inheritFrom')} ${cur.GetParent()}`}</p>
          <button type="button" disabled={locked} onClick={() => setEdit({ name: null })}>{t('calc.style.new')}</button>
          <button type="button" disabled={locked} onClick={() => setEdit({ name: cur.GetName() })}>{t('calc.style.edit')}</button>
          <button type="button" disabled={locked || !cur.IsUserDefined()} onClick={remove}>{t('calc.delete')}</button>
          <button type="button" onClick={() => { c.view.SetStyleSheetToMarked(cur.GetName()); c.notify(); }}>{t('calc.applyStyle')}</button>
          {asking && <p role="alert">{t('calc.style.inUse')} <button type="button" onClick={remove}>{t('calc.style.deleteAnyway')}</button></p>}
          {locked && <p className="muted">{t('calc.style.protected')}</p>}
        </div>
      </div>
      {edit && <CellStyleDialog c={c} name={edit.name} parent={cur.GetName()} done={(name) => { setEdit(null); if (name) pick(name); }} />}
    </>
  );
}

// --- page styles ---

const pageStyles = (c: Controller): ScStyleSheet[] => [...pool(c).GetStyles(SfxStyleFamily.Page)].sort((a, b) => a.GetName().localeCompare(b.GetName(), undefined, { numeric: true }));
const findPageStyle = (c: Controller, name: string) => pool(c).Find(name, SfxStyleFamily.Page);

/** A page style at a glance: the paper with its margins, header and footer, and what they are. */
function PageStylePreview({ p }: { p: ScStyleSheet }) {
  const size = p.GetItem('ATTR_PAGE_SIZE'), lr = p.GetItem('ATTR_LRSPACE'), ul = p.GetItem('ATTR_ULSPACE');
  const head = p.GetItem('ATTR_PAGE_HEADERSET'), foot = p.GetItem('ATTR_PAGE_FOOTERSET');
  const paper = paperOf(size.nWidth, size.nHeight), name = paper === 'user' ? `${toCm(size.nWidth)} × ${toCm(size.nHeight)} cm` : paper;
  const text = `${name}, ${t(size.nWidth > size.nHeight ? 'calc.page.landscape' : 'calc.page.portrait')}`;
  const w = Math.max(0, size.nWidth - lr.nLeft - lr.nRight), h = Math.max(0, size.nHeight - ul.nUpper - ul.nLower);
  const nHead = head.bOn ? Math.min(h / 2, Math.max(head.nHeight, 400)) : 0, nFoot = foot.bOn ? Math.min(h / 2, Math.max(foot.nHeight, 400)) : 0;
  const rect = (y: number, nHeight: number) => <rect x={lr.nLeft} y={y} width={w} height={nHeight} />;
  return (
    <div className="calc-page-preview" data-testid="page-style-preview">
      <svg viewBox={`-60 -60 ${size.nWidth + 120} ${size.nHeight + 120}`} role="img" aria-label={`${t('calc.preview')}: ${p.GetName()}`}>
        <rect className="paper" x={0} y={0} width={size.nWidth} height={size.nHeight} />
        {nHead > 0 && rect(ul.nUpper, nHead)}
        {rect(ul.nUpper + nHead, Math.max(0, h - nHead - nFoot))}
        {nFoot > 0 && rect(ul.nUpper + h - nFoot, nFoot)}
      </svg>
      <p>{text}</p>
    </div>
  );
}

/** ScStyleDlg with bPage: the page style `name` edited, or a new one with the settings of `like`. Calls `done` as CellStyleDialog does. */
function PageStyleEditDialog({ c, name, like, done }: { c: Controller; name: string | null; like: ScStyleSheet; done: (name: string | null) => void }) {
  const [pStyle] = useState(() => (name === null ? null : findPageStyle(c, name)));
  const [newName] = useState(() => pStyle?.GetName() ?? unusedName(c, SfxStyleFamily.Page));
  const [source] = useState(pStyle ?? like);
  const [err, setErr] = useState('');
  return (
    <PageAttrDialog c={c} title={pStyle ? t('calc.page.title', { style: newName }) : t('calc.style.newPageTitle')} s={source} close={() => done(null)}
      lead={<><NameField value={newName} pStyle={pStyle} onInput={() => setErr('')} />{err && <p role="alert">{err}</p>}</>}
      onSubmit={(items, f) => {
        const p = ExecutePageStyleEdit(c.sh, pStyle, String(f.get('stylename')).trim(), { ...source.GetItemSet(), ...items });
        if (!p) { setErr(t('calc.style.nameUsed')); return false; }
        done(p.GetName());
        c.notify();
        return false;
      }} />
  );
}

/** Manage Styles: the page styles; Apply gives one to the selected sheets. */
function ManagePageStyles({ c }: { c: Controller }) {
  const rDoc = c.sh.GetDocument();
  const [sel, setSel] = useState(() => rDoc.GetPageStyle(c.pageStyleSheet()));
  const [edit, setEdit] = useState<{ name: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const all = pageStyles(c);
  const cur = findPageStyle(c, sel) ?? findPageStyle(c, STR_STYLENAME_STANDARD) ?? all[0]!;
  const sheets = Array.from({ length: rDoc.GetTableCount() }, (_, i) => i).filter((i) => rDoc.GetPageStyle(i) === cur.GetName()).map((i) => rDoc.GetName(i));
  const pick = (name: string) => { setSel(name); setAsking(false); };
  const remove = () => {
    if (!asking && sheets.length) { setAsking(true); return; }
    ExecutePageStyleDelete(c.sh, cur);
    pick(STR_STYLENAME_STANDARD);
    c.notify();
    list.current?.focus();
  };
  const key = (e: KeyboardEvent) => {
    const i = all.indexOf(cur);
    const n = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
    if (e.key === 'Enter') { e.preventDefault(); setEdit({ name: cur.GetName() }); return; }
    if (!all[n]) return;
    e.preventDefault();
    pick(all[n].GetName());
    list.current?.children[n]?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <>
      <div className="calc-styles-main">
        <div ref={list} className="calc-styles-list" role="listbox" tabIndex={0} aria-label={t('calc.style.pageStyles')} aria-activedescendant={`pagestyle-${all.indexOf(cur)}`} onKeyDown={key}>
          {all.map((p, i) => (
            <div key={p.GetName()} id={`pagestyle-${i}`} role="option" aria-selected={p === cur} onClick={() => pick(p.GetName())} onDoubleClick={() => setEdit({ name: p.GetName() })}>{p.GetName()}</div>
          ))}
        </div>
        <div className="calc-styles-side">
          <PageStylePreview p={cur} />
          <p>{sheets.length ? t('calc.style.usedBy', { sheets: sheets.join(', ') }) : t('calc.style.notUsed')}</p>
          <button type="button" onClick={() => setEdit({ name: null })}>{t('calc.style.new')}</button>
          <button type="button" onClick={() => setEdit({ name: cur.GetName() })}>{t('calc.style.edit')}</button>
          <button type="button" disabled={!cur.IsUserDefined()} onClick={remove}>{t('calc.delete')}</button>
          <button type="button" onClick={() => { ExecutePageStyleApply(c.sh, c.view.GetViewData().GetMarkData(), cur.GetName()); c.notify(); }}>{t('calc.applyStyle')}</button>
          {asking && <p role="alert">{t('calc.style.pageInUse')} <button type="button" onClick={remove}>{t('calc.style.deleteAnyway')}</button></p>}
        </div>
      </div>
      {edit && <PageStyleEditDialog c={c} name={edit.name} like={cur} done={(name) => { setEdit(null); if (name) pick(name); }} />}
    </>
  );
}

/** .uno:DesignerDialog, Manage Styles: the document's cell styles and page styles. */
export function ManageStyles({ c }: { c: Controller }) {
  const [family, setFamily] = useState('cell');
  return (
    <Modal c={c} title={t('menu.DesignerDialog')} wide>
      <div className="calc-dialog calc-styles">
        <Tabs ids={['cell', 'page']} labels={{ cell: t('calc.style.cellStyles'), page: t('calc.style.pageStyles') }} current={family} onChange={setFamily} label={t('menu.DesignerDialog')} />
        <Panel id={family} current={family}>{family === 'cell' ? <ManageCellStyles c={c} /> : <ManagePageStyles c={c} />}</Panel>
        <footer><button type="button" className="primary" onClick={() => { c.setDialog(null); c.focusEditor(); }}>{t('common.close')}</button></footer>
      </div>
    </Modal>
  );
}
