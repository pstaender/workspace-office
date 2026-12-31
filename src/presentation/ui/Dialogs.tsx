// Presentation's dialogs: Rename Slide (sd's SvxNameDialog with STR_TITLE_RENAMESLIDE) and Go to
// Slide (sd/uiconfig/simpress/ui/gotopagedialog.ui) and Slide Properties' Background tab (cui's
// area tab page: none, a colour, a gradient or an image); the rest are the shell's.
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
import { Actions, Field, Modal, ShellDialogs } from '@shell/ui/Dialogs.tsx';
import { SpecialCharDialog } from '@shell/ui/SpecialChar.tsx';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_DESC_RENAMESLIDE, STR_GOTO_SLIDE_DLG_TITLE, STR_TITLE_RENAMESLIDE, STR_WARN_PAGE_EXISTS } from '@lo/sd/inc/strings.ts';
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
 * Slide > Slide Properties (FuPage with the Background tab): the slide's background, which shows
 * the master's when it is none.
 */
function SlideSetup({ c }: { c: Controller }) {
  const f = slideBackground(c);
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
      let r: SdrPageFillItems | null = null;
      if (eStyle === FillStyle.SOLID) r = { XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: sColor };
      else if (eStyle === FillStyle.GRADIENT) r = { XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: aGradient };
      else if (eStyle === FillStyle.BITMAP) { if (!aBitmap) return false; r = { XATTR_FILLSTYLE: FillStyle.BITMAP, XATTR_FILLBITMAP: aBitmap, XATTR_FILLBMP_TILE: bTile, XATTR_FILLBMP_STRETCH: !bTile }; }
      setSlideBackground(c, r);
    }}>
      <fieldset className="background-fill" data-testid="background-fill">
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
      </fieldset>
    </FormDialog>
  );
}

export function Dialogs({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'slidesetup': return <SlideSetup c={c} />;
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
