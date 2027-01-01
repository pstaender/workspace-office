// Presentation's dialogs: Rename Slide (sd's SvxNameDialog with STR_TITLE_RENAMESLIDE) and Go to
// Slide (sd/uiconfig/simpress/ui/gotopagedialog.ui) and Slide Properties with its Slide tab (cui's
// page tab page: the format and margins of all slides) and Background tab (cui's area tab page: none, a colour, a gradient or an image); the rest are the shell's.
import { useState, type FormEvent, type ReactNode } from 'react';
import { FillStyle, type SdrGraphic, type SdrPageFillItems } from '@lo/svx/source/svdraw/svdobj.ts';
import type { BGradient, GradientStyle } from '@lo/basegfx/source/tools/gradienttools.ts';
import { IMAGE_ACCEPT } from '@shell/graphics.ts';
import { readGraphic, setSlideBackground, slideBackground } from '../background.ts';
import type { Controller } from '../controller.ts';
import { MasterDialog } from './MasterDialogs.tsx';
import { ObjectDialog } from './ObjectDialogs.tsx';
import { TableDialog } from './TableDialogs.tsx';
import { ChartDialog } from './ChartDialog.tsx';
import { InsertSlidesDialog } from './InsertSlidesDialog.tsx';
import { CustomShows, SlideShowSettings } from './ShowDialogs.tsx';
import { SetPageSizeAndBorder } from '@lo/sd/source/ui/view/viewshe2.ts';
import { Size } from '@lo/tools/source/generic/gen.ts';
import { NumberField } from '@shell/ui/ShapeDialogs.tsx';
import { Actions, Field, Modal, Panel, ShellDialogs, Tabs } from '@shell/ui/Dialogs.tsx';
import { SpecialCharDialog } from '@shell/ui/SpecialChar.tsx';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_DESC_RENAMESLIDE, STR_GOTO_SLIDE_DLG_TITLE, STR_TITLE_RENAMESLIDE, STR_UNDO_CHANGE_PAGEFORMAT, STR_WARN_PAGE_EXISTS } from '@lo/sd/inc/strings.ts';
import { t } from '@shell/i18n.ts';
import { Character, Hyperlink, NumBullet, Paragraph } from './TextDialogs.tsx';

/** A dialog with a form; submit returns whether to close. */
function FormDialog({ c, title, children, onSubmit }: { c: Controller; title: string; children: ReactNode; onSubmit: (f: FormData) => boolean | void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (onSubmit(new FormData(e.currentTarget)) === false) return;
    c.setDialog(null);
    c.focusEditor();
  };
  return (
    <Modal c={c} title={title}>
      <form onSubmit={submit}>
        {children}
        <Actions c={c} />
      </form>
    </Modal>
  );
}

/** Slide > Rename Slide: a name no other slide has (DrawViewShell's RenameSlide, IsValidSlideName). */
function RenameSlide({ c }: { c: Controller }) {
  return (
    <FormDialog c={c} title={SdResId(STR_TITLE_RENAMESLIDE)} onSubmit={(f) => {
      const name = String(f.get('name') ?? '').trim();
      if (!c.renameSlide(name)) { c.setMessage(SdResId(STR_WARN_PAGE_EXISTS)); return false; }
    }}>
      <Field label={SdResId(STR_DESC_RENAMESLIDE)}><input name="name" data-testid="rename-slide" defaultValue={c.slide(c.curPage).GetName()} autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
    </FormDialog>
  );
}

/** Slide > Navigate > To Slide: a slide by its number. */
function GotoSlide({ c }: { c: Controller }) {
  return (
    <FormDialog c={c} title={SdResId(STR_GOTO_SLIDE_DLG_TITLE)} onSubmit={(f) => {
      const n = parseInt(String(f.get('slide')), 10);
      if (!(n >= 1 && n <= c.slideCount())) return false;
      c.setCurrentSlide(n - 1);
    }}>
      <Field label={t('presentation.gotoSlide', { count: c.slideCount() })}>
        <input name="slide" type="number" min={1} max={c.slideCount()} data-testid="goto-slide" defaultValue={c.curPage + 1} autoFocus onFocus={(e) => e.currentTarget.select()} />
      </Field>
    </FormDialog>
  );
}

const GRADIENT_STYLES: GradientStyle[] = ['linear', 'axial', 'radial', 'ellipsoid', 'square', 'rectangular'];

/** The area tab page's default gradient (cui's "Pastel Bouquet" is the first preset; a plain two-colour one here). */
const DEFAULT_GRADIENT: BGradient = { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#729fcf' }, { fStopOffset: 1, aStopColor: '#ffffff' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 };

/**
 * The slide formats (svx's RID_SVXSTRARY_PAPERSIZE_DRAW, the common ones), portrait, 1/100 mm
 * (PaperInfo). The names of paper sizes are not translated.
 */
const FORMATS: readonly (readonly [string, number, number])[] = [
  ['Screen 16:9', 15750, 28000], ['Screen 4:3', 21000, 28000], ['Screen 16:10', 17500, 28000], ['Widescreen', 19050, 33866],
  ['On-screen Show (4:3)', 19050, 25400], ['On-screen Show (16:9)', 14288, 25400], ['On-screen Show (16:10)', 15875, 25400],
  ['A3', 29700, 42000], ['A4', 21000, 29700], ['A5', 14800, 21000], ['Letter', 21590, 27940], ['Legal', 21590, 35560],
];
const FORMAT_KEYS: Readonly<Record<string, string>> = {
  'Screen 16:9': 'presentation.format.screen169', 'Screen 4:3': 'presentation.format.screen43', 'Screen 16:10': 'presentation.format.screen1610', Widescreen: 'presentation.format.widescreen',
  'On-screen Show (4:3)': 'presentation.format.onscreen43', 'On-screen Show (16:9)': 'presentation.format.onscreen169', 'On-screen Show (16:10)': 'presentation.format.onscreen1610',
};
/** What SvxPageDescPage allows, 1/100 mm. */
const MIN_PAGE = 100, MAX_PAGE = 300000, MIN_AREA = 500;

/**
 * Slide > Slide Properties (FuPage): the Slide tab with the size, orientation and margins of all
 * slides (or notes pages, in the Notes view), and the slide's background, which shows the
 * master's when it is none. A tab changes the document only when something on it was changed.
 */
function SlideSetup({ c }: { c: Controller }) {
  const f = slideBackground(c);
  const [tab, setTab] = useState('slide');
  const pPage = c.slide();
  const ePageKind = pPage.GetPageKind();
  const [w, setW] = useState(pPage.GetWidth());
  const [h, setH] = useState(pPage.GetHeight());
  const [aMargins, setMargins] = useState({ left: pPage.GetLeftBorder(), right: pPage.GetRightBorder(), top: pPage.GetUpperBorder(), bottom: pPage.GetLowerBorder() });
  const [bScaleAll, setScaleAll] = useState(true);
  const bLandscape = w > h;
  const nFormat = FORMATS.findIndex(([, a, b]) => Math.abs(a - Math.min(w, h)) <= 5 && Math.abs(b - Math.max(w, h)) <= 5);
  const margin = (k: keyof typeof aMargins, nOpposite: number, nSize: number) => (
    <NumberField key={k} id={`slide-margin-${k}`} label={t(`presentation.setup.${k}`)} value={aMargins[k] / 1000} min={0} max={Math.max(0, nSize - nOpposite - MIN_AREA) / 1000} step="any" onChange={(n) => setMargins({ ...aMargins, [k]: Math.round(n * 1000) })} />
  );
  const [eStyle, setStyle] = useState<FillStyle>(f?.XATTR_FILLSTYLE ?? FillStyle.NONE);
  const [sColor, setColor] = useState(f?.XATTR_FILLCOLOR ?? '#729fcf');
  const g0 = f?.XATTR_FILLGRADIENT ?? DEFAULT_GRADIENT;
  const [aGradient, setGradient] = useState<BGradient>(g0);
  const [aBitmap, setBitmap] = useState<SdrGraphic | null>(f?.XATTR_FILLBITMAP ?? null);
  const [bTile, setTile] = useState(!!f?.XATTR_FILLBMP_TILE && !f?.XATTR_FILLBMP_STRETCH);
  const stop = (k: 0 | 1) => aGradient.aColorStops[k === 0 ? 0 : aGradient.aColorStops.length - 1]!.aStopColor;
  const setStop = (k: 0 | 1, v: string) => setGradient({ ...aGradient, aColorStops: [{ fStopOffset: 0, aStopColor: k === 0 ? v : stop(0) }, { fStopOffset: 1, aStopColor: k === 1 ? v : stop(1) }] });
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_ACCEPT;
    input.onchange = () => { const file = input.files?.[0]; if (file) void readGraphic(c, file).then((g) => { if (g) { setBitmap(g); setStyle(FillStyle.BITMAP); } }); };
    input.click();
  };
  const STYLES: [FillStyle, string][] = [[FillStyle.NONE, 'none'], [FillStyle.SOLID, 'color'], [FillStyle.GRADIENT, 'gradient'], [FillStyle.BITMAP, 'image']];
  return (
    <FormDialog c={c} title={t('presentation.background.title')} onSubmit={() => {
      const bSize = w !== pPage.GetWidth() || h !== pPage.GetHeight() || aMargins.left !== pPage.GetLeftBorder() || aMargins.right !== pPage.GetRightBorder()
        || aMargins.top !== pPage.GetUpperBorder() || aMargins.bottom !== pPage.GetLowerBorder();
      if (bSize && (w - aMargins.left - aMargins.right < MIN_AREA || h - aMargins.top - aMargins.bottom < MIN_AREA)) { c.setMessage(t('presentation.setup.marginsTooLarge')); return false; }
      const resize = () => { if (bSize) SetPageSizeAndBorder(c.doc, ePageKind, new Size(w, h), aMargins.left, aMargins.right, aMargins.top, aMargins.bottom, bScaleAll); };
      const bFill = eStyle !== (f?.XATTR_FILLSTYLE ?? FillStyle.NONE) || (eStyle === FillStyle.SOLID && sColor !== f?.XATTR_FILLCOLOR) || (eStyle === FillStyle.GRADIENT && aGradient !== g0)
        || (eStyle === FillStyle.BITMAP && (aBitmap !== f?.XATTR_FILLBITMAP || bTile !== (!!f?.XATTR_FILLBMP_TILE && !f?.XATTR_FILLBMP_STRETCH)));
      if (!bFill) { resize(); c.notify(); return; }
      let r: SdrPageFillItems | null = null;
      if (eStyle === FillStyle.SOLID) r = { XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: sColor };
      else if (eStyle === FillStyle.GRADIENT) r = { XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: aGradient };
      else if (eStyle === FillStyle.BITMAP) { if (!aBitmap) return false; r = { XATTR_FILLSTYLE: FillStyle.BITMAP, XATTR_FILLBITMAP: aBitmap, XATTR_FILLBMP_TILE: bTile, XATTR_FILLBMP_STRETCH: !bTile }; }
      c.doc.BegUndo(SdResId(STR_UNDO_CHANGE_PAGEFORMAT));
      setSlideBackground(c, r);
      resize();
      c.doc.EndUndo();
      c.notify();
    }}>
      <Tabs label={t('presentation.background.title')} ids={['slide', 'background']} labels={{ slide: t('presentation.setup.tab'), background: t('presentation.background.tab') }} current={tab} onChange={setTab} />
      <Panel id="slide" current={tab}><div className="header-footer slide-format">
        <fieldset>
          <legend>{t('presentation.setup.format')}</legend>
          <Field label={t('presentation.setup.format')}>
            <select data-testid="slide-format" value={nFormat} onChange={(e) => { const p = FORMATS[Number(e.currentTarget.value)]; if (p) { setW(bLandscape ? p[2] : p[1]); setH(bLandscape ? p[1] : p[2]); } }}>
              {FORMATS.map(([n], i) => <option key={n} value={i}>{FORMAT_KEYS[n] ? t(FORMAT_KEYS[n]) : n}</option>)}
              <option value={-1}>{t('presentation.setup.user')}</option>
            </select>
          </Field>
          <NumberField id="slide-width" label={t('presentation.setup.width')} value={w / 1000} min={MIN_PAGE / 1000} max={MAX_PAGE / 1000} step="any" onChange={(n) => setW(Math.round(n * 1000))} />
          <NumberField id="slide-height" label={t('presentation.setup.height')} value={h / 1000} min={MIN_PAGE / 1000} max={MAX_PAGE / 1000} step="any" onChange={(n) => setH(Math.round(n * 1000))} />
          <div className="orientation" role="radiogroup" aria-label={t('presentation.setup.orientation')}>
            {([['portrait', false], ['landscape', true]] as const).map(([k, b]) => (
              <label key={k}><input type="radio" name="orientation" data-testid={`slide-${k}`} checked={bLandscape === b} onChange={() => { if (bLandscape !== b) { setW(h); setH(w); } }} />{t(`presentation.setup.${k}`)}</label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>{t('presentation.setup.margins')}</legend>
          {margin('left', aMargins.right, w)}{margin('right', aMargins.left, w)}{margin('top', aMargins.bottom, h)}{margin('bottom', aMargins.top, h)}
        </fieldset>
        <label><input type="checkbox" data-testid="slide-scale" checked={bScaleAll} onChange={(e) => setScaleAll(e.currentTarget.checked)} />{t('presentation.setup.fitObjects')}</label>
      </div></Panel>
      <Panel id="background" current={tab}><fieldset className="background-fill" data-testid="background-fill">
        <legend>{t('presentation.background.tab')}</legend>
        <div className="background-styles" role="radiogroup">
          {STYLES.map(([e, k]) => (
            <label key={k}><input type="radio" name="fill" value={k} data-testid={`background-${k}`} checked={eStyle === e} onChange={() => setStyle(e)} />{t(`presentation.background.${k}`)}</label>
          ))}
        </div>
        {eStyle === FillStyle.SOLID && (
          <Field label={t('presentation.background.color')}><input type="color" data-testid="background-color-value" value={sColor} onChange={(e) => setColor(e.currentTarget.value)} /></Field>
        )}
        {eStyle === FillStyle.GRADIENT && (<>
          <Field label={t('presentation.background.gradientStyle')}>
            <select data-testid="background-gradient-style" value={aGradient.eStyle} onChange={(e) => setGradient({ ...aGradient, eStyle: e.currentTarget.value as GradientStyle })}>
              {GRADIENT_STYLES.map((k) => <option key={k} value={k}>{t(`presentation.background.gradient.${k}`)}</option>)}
            </select>
          </Field>
          <Field label={t('presentation.background.from')}><input type="color" data-testid="background-from" value={stop(0)} onChange={(e) => setStop(0, e.currentTarget.value)} /></Field>
          <Field label={t('presentation.background.to')}><input type="color" data-testid="background-to" value={stop(1)} onChange={(e) => setStop(1, e.currentTarget.value)} /></Field>
          <Field label={t('presentation.background.angle')}>
            <input type="number" min={0} max={359} data-testid="background-angle" value={Math.round(aGradient.nAngle / 10)} onChange={(e) => setGradient({ ...aGradient, nAngle: ((Math.round(Number(e.currentTarget.value) || 0) % 360 + 360) % 360) * 10 })} />
          </Field>
        </>)}
        {eStyle === FillStyle.BITMAP && (<>
          <Field label={t('presentation.background.image')}>
            <button type="button" data-testid="background-pick" onClick={pick}>{aBitmap ? t('presentation.background.replace') : t('presentation.background.choose')}</button>
          </Field>
          <Field label={t('presentation.background.imageStyle')}>
            <select data-testid="background-image-style" value={bTile ? 'tile' : 'stretch'} onChange={(e) => setTile(e.currentTarget.value === 'tile')}>
              <option value="stretch">{t('presentation.background.stretch')}</option>
              <option value="tile">{t('presentation.background.tile')}</option>
            </select>
          </Field>
        </>)}
      </fieldset></Panel>
    </FormDialog>
  );
}

export function Dialogs({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'slidesetup': return <SlideSetup c={c} />;
    case 'insertslides': return <InsertSlidesDialog c={c} />;
    case 'showsettings': return <SlideShowSettings c={c} />;
    case 'customshows': return <CustomShows c={c} />;
    case 'renameslide': return <RenameSlide c={c} />;
    case 'gotoslide': return <GotoSlide c={c} />;
    case 'headerfooter': case 'masterlayouts': case 'presentationlayout': case 'renamemaster': return <MasterDialog c={c} />;
    case 'transform': case 'textattributes': case 'cropimage': case 'objname': case 'alttext': case 'shapeline': case 'shapearea': return <ObjectDialog c={c} />;
    case 'character': return <Character c={c} />;
    case 'paragraph': return <Paragraph c={c} />;
    case 'numbullet': return <NumBullet c={c} />;
    case 'specialchar': return <SpecialCharDialog c={c} onInsert={(ch) => { c.activeEdit?.insertText(ch); c.editChanged(); }} />;
    case 'hyperlink': return <Hyperlink c={c} />;
    case 'find': return null;
    case 'inserttable': case 'insertrows': case 'insertcolumns': case 'splitcell': case 'tableproperties': case 'tabledesign': return <TableDialog c={c} />;
    case 'chart': return <ChartDialog c={c} />;
    default: return <ShellDialogs c={c} />;
  }
}
