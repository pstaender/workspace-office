// The drawing object dialogs the apps share: Line (cui's SvxLineTabDialog: the line, its line ends,
// corner and caps), Area (SvxAreaTabDialog: the fill, the shadow, the transparency), Name
// (SvxObjectNameDialog) and Alt Text (SvxObjectTitleDescDialog). A dialog edits a copy of the first
// marked object's attributes; OK applies what was changed to every marked object. The palettes
// are LibreOffice's standard ones, chosen from lists; entries cannot be added to them.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { GradientStyle } from '@lo/basegfx/source/tools/gradienttools.ts';
import type { HatchStyle, LineCap, LineJoint, RectPoint, XFillBitmap } from '@lo/svx/source/xoutdev/xattr.ts';
import { RECT_POINTS } from '@lo/svx/source/xoutdev/xattr.ts';
import { STANDARD_DASHES, STANDARD_GRADIENTS, STANDARD_HATCHES, STANDARD_PATTERNS } from '@lo/svx/source/xoutdev/xtabpalettes.ts';
import { PaintShape } from '@lo/svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';
import { LINE_END_WIDTH_DEFAULT } from '@lo/svx/source/xoutdev/xtablend.ts';
import type { SdrGraphic } from '@lo/svx/source/svdraw/svdobj.ts';
import type { SdrShape } from '@lo/sw/inc/frmfmt.ts';
import type { AnyController } from '../appcontroller.ts';
import { graphicImage, graphicMime, IMAGE_ACCEPT } from '../graphics.ts';
import { t } from '../i18n.ts';
import {
  applyShapeChange, chooseFill, DEFAULT_SHADOW, FILL_KINDS, fillKind, gradientFill, greyPercent, imageBitmap, imageFill, LINE_END_LIST, lineStyle, namedLineEnd,
  patternFill, patternPixels, percentGrey, placeShadow, SHADOW_SIDES, shadowSide, solidFill, TRANSPARENCE_GRADIENT, withStop,
} from '../shapedialogs.ts';
import { Actions, Field, Modal, Panel, Tabs } from './Dialogs.tsx';

/** The attributes a dialog edits and how the app applies them (one undo action over the marked objects). */
export interface ShapeDialogHost {
  shape: SdrShape;
  /** The marked objects are lines: line ends, but no fill. */
  bLine: boolean;
  apply: (fnChange: (s: SdrShape) => SdrShape) => void;
}

/** A dialog's form; submit returns false to keep it open. */
export function DialogForm({ c, title, wide, className, onSubmit, children }: { c: AnyController; title: string; wide?: boolean; className?: string; onSubmit: () => boolean | void; children: ReactNode }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (onSubmit() === false) return;
    c.setDialog(null);
    c.focusEditor();
  };
  return <Modal c={c} title={title} wide={wide}><form onSubmit={submit} className={className} noValidate>{children}<Actions c={c} /></form></Modal>;
}

/** A number field (weld::MetricSpinButton): what is typed is taken once it is a number, kept within its limits when left. */
export function NumberField({ label, value, onChange, min, max, step = 1, digits = 2, id, disabled, autoFocus }: {
  label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number | 'any'; digits?: number; id: string; disabled?: boolean; autoFocus?: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  const f = 10 ** digits;
  const limit = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
  return (
    <Field label={label}><input type="number" data-testid={id} min={min} max={max} step={step} disabled={disabled} autoFocus={autoFocus} value={text ?? String(Math.round(value * f) / f)}
      onChange={(e) => { const s = e.currentTarget.value, n = Number(s); setText(s); if (s !== '' && Number.isFinite(n)) onChange(limit(n)); }} onBlur={() => setText(null)} /></Field>
  );
}
export const ColorField = ({ label, value, onChange, id }: { label: string; value: string; onChange: (c: string) => void; id: string }) => (
  <Field label={label}><input type="color" data-testid={id} value={value} onChange={(e) => onChange(e.currentTarget.value)} /></Field>
);
export function SelectField({ label, value, onChange, options, id }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[]; id: string }) {
  return <Field label={label}><select data-testid={id} value={value} onChange={(e) => onChange(e.currentTarget.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;
}
export const CheckField = ({ label, checked, onChange, id, disabled }: { label: string; checked: boolean; onChange: (b: boolean) => void; id: string; disabled?: boolean }) => (
  <label className="check"><input type="checkbox" data-testid={id} checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} /> {label}</label>
);

/** An entry of a list, shown as "(unnamed)" and kept when the document's own is not in the standard list. */
const OWN = '\u0000';
const listOptions = (names: readonly string[], sOwn: string | null): [string, string][] => [...(sOwn === null ? [] : [[OWN, sOwn || t('draw.custom')] as [string, string]]), ...names.map((n): [string, string] => [n, t(`draw.preset.${n}`)])];
const RP = (p: RectPoint) => t(`draw.pos.${p}`);
const cm = (n: number) => n / 1000, mm100 = (n: number) => Math.round(n * 1000);
const PT = 2540 / 72;

/** The dialog's example (SvxXRectPreview, SvxXLinePreview). */
function Preview({ s, bLine }: { s: SdrShape; bLine: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = 200 * dpr; cv.height = 110 * dpr;
    // twips at 96 DPI
    ctx.setTransform(dpr / 15, 0, 0, dpr / 15, 0, 0);
    const o: SdrShape = { ...s, m_sType: bLine ? 'line' : 'rectangle', m_aAdjust: undefined, m_aGeometry: undefined, m_nRotate: undefined, m_nShear: undefined, m_bFlipH: undefined, m_bFlipV: undefined, m_bTextPath: undefined };
    PaintShape(ctx, o, 450, bLine ? 825 : 350, 2100, bLine ? 0 : 900, { eDefaultJoint: 'round', fnGraphic: (g: SdrGraphic) => graphicImage(g, () => redraw((n) => n + 1)) });
  });
  return <canvas ref={ref} className="shape-preview" role="img" aria-label={t('draw.preview')} />;
}

const JOINTS: [LineJoint, string][] = [['round', 'draw.joint.round'], ['none', 'draw.joint.none'], ['miter', 'draw.joint.miter'], ['bevel', 'draw.joint.bevel']];
const CAPS: [LineCap, string][] = [['butt', 'draw.cap.butt'], ['round', 'draw.cap.round'], ['square', 'draw.cap.square']];

/** Format > Object and Shape > Line (SvxLineTabPage). */
export function LineDialog({ c, host }: { c: AnyController; host: ShapeDialogHost }) {
  const [s, setS] = useState(host.shape);
  const put = (p: Partial<SdrShape>) => setS((x) => ({ ...x, ...p }));
  const [bSync, setSync] = useState(false);
  const aLine = s.m_aLine;
  const sDash = s.m_aLineDash;
  const bListed = !sDash || STANDARD_DASHES.some((d) => d.sName === sDash.sName);
  const end = (k: 'm_aLineStart' | 'm_aLineEnd', p: { sName?: string; nWidth?: number; bCenter?: boolean }) => {
    const change = (o: SdrShape['m_aLineStart']) => (p.sName !== undefined ? (p.sName === OWN ? o : p.sName ? { ...namedLineEnd(p.sName, o?.nWidth)!, ...(o?.bCenter ? { bCenter: true } : {}) } : undefined) : o && { ...o, ...p });
    put({ [k]: change(s[k]), ...(bSync ? { [k === 'm_aLineStart' ? 'm_aLineEnd' : 'm_aLineStart']: change(s[k]) } : {}) });
  };
  return (
    <DialogForm c={c} title={t('draw.line')} wide className="shape-dialog" onSubmit={() => host.apply((o) => applyShapeChange(o, host.shape, s))}>
      <Preview s={s} bLine={host.bLine} />
      <fieldset><legend>{t('draw.line.properties')}</legend>
        <SelectField id="line-style" label={t('draw.line.style')} value={!aLine ? '-' : !sDash ? '' : bListed ? sDash.sName! : OWN}
          onChange={(v) => { if (v !== OWN) put(lineStyle(s, v === '-' ? null : v)); }}
          options={[['-', t('linestyle.none')], ['', t('linestyle.continuous')], ...listOptions(STANDARD_DASHES.map((d) => d.sName), bListed ? null : sDash?.sName ?? '')]} />
        {aLine && <>
          <ColorField id="line-color" label={t('draw.color')} value={aLine.color} onChange={(color) => put({ m_aLine: { ...aLine, color } })} />
          <NumberField id="line-width" label={t('draw.line.width')} value={aLine.width / 20} min={0} max={1000} step="any" onChange={(n) => put({ m_aLine: { ...aLine, width: Math.round(n * 20) } })} />
          <NumberField id="line-transparency" label={t('draw.transparencyPercent')} value={s.m_nLineTransparence ?? 0} min={0} max={100} digits={0} onChange={(n) => put({ m_nLineTransparence: Math.round(n) || undefined })} />
        </>}
      </fieldset>
      {aLine && <fieldset><legend>{t('draw.line.ends')}</legend>
        {(['m_aLineStart', 'm_aLineEnd'] as const).map((k) => {
          const e = s[k], id = k === 'm_aLineStart' ? 'start' : 'end';
          const bOwn = !!e && !LINE_END_LIST.includes(e.sName);
          return (
            <div key={k} role="group" aria-label={t(`draw.line.${id}`)}>
              <SelectField id={`line-${id}`} label={t(`draw.line.${id}`)} value={!e ? '' : bOwn ? OWN : e.sName} onChange={(v) => end(k, { sName: v })} options={[['', t('lineend.none')], ...listOptions(LINE_END_LIST, bOwn ? e.sName : null)]} />
              <NumberField id={`line-${id}-width`} label={t('draw.widthCm')} value={((e?.nWidth ?? LINE_END_WIDTH_DEFAULT) * 2.54) / 1440} disabled={!e} min={0} max={5} step="any" onChange={(n) => end(k, { nWidth: Math.round((n * 1440) / 2.54) })} />
              <CheckField id={`line-${id}-center`} label={t('draw.line.center')} checked={!!e?.bCenter} disabled={!e} onChange={(b) => end(k, { bCenter: b || undefined })} />
            </div>
          );
        })}
        <CheckField id="line-sync" label={t('draw.line.sync')} checked={bSync} onChange={setSync} />
      </fieldset>}
      {aLine && <fieldset><legend>{t('draw.line.cornerCap')}</legend>
        <SelectField id="line-joint" label={t('draw.line.corner')} value={s.m_eLineJoint ?? 'round'} onChange={(v) => put({ m_eLineJoint: v as LineJoint })} options={JOINTS.map(([v, k]) => [v, t(k)])} />
        <SelectField id="line-cap" label={t('draw.line.cap')} value={s.m_eLineCap ?? 'butt'} onChange={(v) => put({ m_eLineCap: v as LineCap })} options={CAPS.map(([v, k]) => [v, t(k)])} />
      </fieldset>}
    </DialogForm>
  );
}

const GRADIENT_STYLES: GradientStyle[] = ['linear', 'axial', 'radial', 'ellipsoid', 'square', 'rectangular'];
type Gradient = NonNullable<SdrShape['m_aGradient']>;

/** The fields a colour gradient and a transparency gradient share: type, angle, border and centre. */
function GradientFields({ g, onChange, id }: { g: Gradient; onChange: (g: Gradient) => void; id: string }) {
  const bCenter = g.eStyle !== 'linear' && g.eStyle !== 'axial';
  return (<>
    <SelectField id={`${id}-type`} label={t('draw.gradient.type')} value={g.eStyle} onChange={(v) => onChange({ ...g, eStyle: v as GradientStyle })} options={GRADIENT_STYLES.map((k) => [k, t(`draw.gradient.${k}`)])} />
    {g.eStyle !== 'radial' && <NumberField id={`${id}-angle`} label={t('draw.angle')} value={g.nAngle / 10} min={-360} max={360} step="any" digits={1} onChange={(n) => onChange({ ...g, nAngle: ((Math.round(n * 10) % 3600) + 3600) % 3600 })} />}
    <NumberField id={`${id}-border`} label={t('draw.gradient.border')} value={g.nBorder} min={0} max={100} digits={0} onChange={(n) => onChange({ ...g, nBorder: Math.round(n) })} />
    {bCenter && <NumberField id={`${id}-x`} label={t('draw.gradient.centerX')} value={g.nOffsetX} min={0} max={100} digits={0} onChange={(n) => onChange({ ...g, nOffsetX: Math.round(n) })} />}
    {bCenter && <NumberField id={`${id}-y`} label={t('draw.gradient.centerY')} value={g.nOffsetY} min={0} max={100} digits={0} onChange={(n) => onChange({ ...g, nOffsetY: Math.round(n) })} />}
  </>);
}

/** The area tab page: the kind of the fill and its options. */
export function AreaFields({ s, rInit, put, c }: { s: SdrShape; rInit: SdrShape; put: (p: Partial<SdrShape>) => void; c: AnyController }) {
  const [eKind, setKind] = useState(fillKind(s));
  const g = s.m_aGradient, h = s.m_aHatch, b = s.m_aFillBitmap, p = b?.aPattern;
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const bitmap = (x: Partial<XFillBitmap>) => { if (b) put({ m_aFillBitmap: { ...b, ...x } }); };
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_ACCEPT;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void file.arrayBuffer().then((a) => {
        const maData = new Uint8Array(a), aGraphic = { maData, maMimeType: graphicMime(maData, file.type) };
        put(imageFill(b && !p ? { ...b, sName: undefined, aGraphic } : imageBitmap(aGraphic)));
      }).catch(() => c.setMessage(t('draw.image.unreadable')));
    };
    input.click();
  };
  const choose = (k: typeof eKind) => { setKind(k); if (k !== 'image' || fillKind(rInit) === 'image') put(chooseFill(k, s, rInit)); };
  const eSize = !b ? 'tile' : b.eMode;
  const sGradient = g && STANDARD_GRADIENTS.find((x) => same(x.aGradient, g))?.sName;
  const sHatch = h && STANDARD_HATCHES.find((x) => x.eStyle === h.eStyle && x.aColor === h.aColor && x.nAngle === h.nAngle && x.nDistance === h.nDistance)?.sName;
  const sPattern = p && STANDARD_PATTERNS.find((x) => same(patternPixels(x.sRows), p.aPixels))?.sName;
  return (<>
    <div className="fill-kinds" role="radiogroup" aria-label={t('draw.area')}>
      {FILL_KINDS.map((k) => <label key={k} className="check"><input type="radio" name="fillkind" data-testid={`fill-${k}`} checked={eKind === k} onChange={() => choose(k)} /> {t(`draw.fill.${k}`)}</label>)}
    </div>
    {eKind === 'color' && <ColorField id="fill-color-value" label={t('draw.color')} value={s.m_aFill ?? '#ffffff'} onChange={(v) => put(solidFill(v))} />}
    {eKind === 'gradient' && g && <>
      <SelectField id="gradient-preset" label={t('draw.fill.gradient')} value={sGradient ?? OWN} onChange={(v) => { const x = STANDARD_GRADIENTS.find((y) => y.sName === v); if (x) put(gradientFill(x.aGradient)); }} options={listOptions(STANDARD_GRADIENTS.map((x) => x.sName), sGradient ? null : '')} />
      <ColorField id="gradient-from" label={t('draw.gradient.from')} value={g.aColorStops[0]!.aStopColor} onChange={(v) => put(gradientFill(withStop(g, false, v)))} />
      <ColorField id="gradient-to" label={t('draw.gradient.to')} value={g.aColorStops[g.aColorStops.length - 1]!.aStopColor} onChange={(v) => put(gradientFill(withStop(g, true, v)))} />
      <GradientFields id="gradient" g={g} onChange={(x) => put(gradientFill(x))} />
    </>}
    {eKind === 'hatch' && h && <>
      <SelectField id="hatch-preset" label={t('draw.fill.hatch')} value={sHatch ?? OWN} onChange={(v) => { const x = STANDARD_HATCHES.find((y) => y.sName === v); if (x) put({ m_aHatch: x }); }} options={listOptions(STANDARD_HATCHES.map((x) => x.sName), sHatch ? null : h.sName ?? '')} />
      <SelectField id="hatch-type" label={t('draw.hatch.type')} value={h.eStyle} onChange={(v) => put({ m_aHatch: { ...h, sName: undefined, eStyle: v as HatchStyle } })} options={(['single', 'double', 'triple'] as const).map((k) => [k, t(`draw.hatch.${k}`)])} />
      <NumberField id="hatch-spacing" label={t('draw.hatch.spacing')} value={cm(h.nDistance)} min={0.01} step="any" onChange={(n) => put({ m_aHatch: { ...h, sName: undefined, nDistance: Math.max(10, mm100(n)) } })} />
      <NumberField id="hatch-angle" label={t('draw.angle')} value={h.nAngle / 10} min={-360} max={360} step="any" digits={1} onChange={(n) => put({ m_aHatch: { ...h, sName: undefined, nAngle: ((Math.round(n * 10) % 3600) + 3600) % 3600 } })} />
      <ColorField id="hatch-color" label={t('draw.line.color')} value={h.aColor} onChange={(v) => put({ m_aHatch: { ...h, sName: undefined, aColor: v } })} />
      <CheckField id="hatch-background" label={t('draw.hatch.background')} checked={!!s.m_bFillBackground} onChange={(v) => put({ m_bFillBackground: v || undefined })} />
      {s.m_bFillBackground && <ColorField id="hatch-background-color" label={t('draw.backgroundColor')} value={s.m_aFill ?? '#ffffff'} onChange={(v) => put({ m_aFill: v })} />}
    </>}
    {eKind === 'pattern' && p && <>
      <SelectField id="pattern-preset" label={t('draw.fill.pattern')} value={sPattern ?? OWN} onChange={(v) => { const x = STANDARD_PATTERNS.find((y) => y.sName === v); if (x) put(patternFill({ ...p, aPixels: patternPixels(x.sRows) }, v)); }} options={listOptions(STANDARD_PATTERNS.map((x) => x.sName), sPattern ? null : '')} />
      <div className="pattern-editor" role="group" aria-label={t('draw.pattern.editor')}>
        {p.aPixels.map((v, i) => <button key={i} type="button" aria-pressed={!!v} aria-label={`${(i >> 3) + 1}, ${(i & 7) + 1}`} data-testid={`pattern-${i}`} style={{ background: v ? p.aColor : p.aBackColor }} onClick={() => put(patternFill({ ...p, aPixels: p.aPixels.map((q, k) => (k === i ? 1 - q : q)) }))} />)}
      </div>
      <ColorField id="pattern-color" label={t('draw.pattern.color')} value={p.aColor} onChange={(v) => put(patternFill({ ...p, aColor: v }, b!.sName))} />
      <ColorField id="pattern-background" label={t('draw.backgroundColor')} value={p.aBackColor} onChange={(v) => put(patternFill({ ...p, aBackColor: v }, b!.sName))} />
    </>}
    {eKind === 'image' && <>
      <button type="button" data-testid="image-pick" onClick={pick}>{t('draw.image.choose')}</button>
      {b && !p && <>
        <SelectField id="image-mode" label={t('draw.line.style')} value={eSize} onChange={(v) => bitmap({ eMode: v as XFillBitmap['eMode'] })} options={[['none', t('draw.image.custom')], ['tile', t('draw.image.tile')], ['stretch', t('draw.image.stretch')]]} />
        {eSize !== 'stretch' && <>
          {/* (a size of 0 is the image's own) */}
          <NumberField id="image-width" label={t('draw.image.width')} value={cm(Math.max(0, b.nSizeX ?? 0))} min={0} step="any" onChange={(n) => bitmap({ nSizeX: mm100(n) || undefined })} />
          <NumberField id="image-height" label={t('draw.image.height')} value={cm(Math.max(0, b.nSizeY ?? 0))} min={0} step="any" onChange={(n) => bitmap({ nSizeY: mm100(n) || undefined })} />
          <SelectField id="image-position" label={t('draw.position')} value={b.ePos ?? 'MM'} onChange={(v) => bitmap({ ePos: v as RectPoint })} options={RECT_POINTS.map((x) => [x, RP(x)])} />
        </>}
        {eSize === 'tile' && <>
          <NumberField id="image-offset-x" label={t('draw.image.offsetX')} value={b.nPosOffsetX ?? 0} min={0} max={100} digits={0} onChange={(n) => bitmap({ nPosOffsetX: Math.round(n) || undefined })} />
          <NumberField id="image-offset-y" label={t('draw.image.offsetY')} value={b.nPosOffsetY ?? 0} min={0} max={100} digits={0} onChange={(n) => bitmap({ nPosOffsetY: Math.round(n) || undefined })} />
          <NumberField id="image-row-offset" label={t('draw.image.rowOffset')} value={b.nTileOffsetX ?? 0} min={0} max={100} digits={0} onChange={(n) => bitmap({ nTileOffsetX: Math.round(n) || undefined, nTileOffsetY: undefined })} />
          <NumberField id="image-column-offset" label={t('draw.image.columnOffset')} value={b.nTileOffsetY ?? 0} min={0} max={100} digits={0} onChange={(n) => bitmap({ nTileOffsetY: Math.round(n) || undefined, nTileOffsetX: undefined })} />
        </>}
      </>}
    </>}
  </>);
}

/** The shadow tab page. */
function ShadowFields({ s, put }: { s: SdrShape; put: (p: Partial<SdrShape>) => void }) {
  const r = s.m_aShadow;
  const { eSide, nDist } = shadowSide(r ?? DEFAULT_SHADOW);
  return (<>
    <CheckField id="shadow" label={t('draw.shadow.use')} checked={!!r} onChange={(b) => put({ m_aShadow: b ? DEFAULT_SHADOW : undefined })} />
    {r && <>
      <ColorField id="shadow-color" label={t('draw.color')} value={r.aColor} onChange={(v) => put({ m_aShadow: { ...r, aColor: v } })} />
      <NumberField id="shadow-distance" label={t('draw.shadow.distance')} value={cm(nDist)} min={0} step="any" onChange={(n) => put({ m_aShadow: { ...r, ...placeShadow(eSide, mm100(n)) } })} />
      <SelectField id="shadow-side" label={t('draw.position')} value={eSide} onChange={(v) => put({ m_aShadow: { ...r, ...placeShadow(v as RectPoint, nDist) } })} options={SHADOW_SIDES.map((x) => [x, RP(x)])} />
      <NumberField id="shadow-blur" label={t('draw.shadow.blur')} value={r.nBlur / PT} min={0} max={150} step="any" digits={1} onChange={(n) => put({ m_aShadow: { ...r, nBlur: Math.round(n * PT) } })} />
      <NumberField id="shadow-transparency" label={t('draw.transparencyPercent')} value={r.nTransparence} min={0} max={100} digits={0} onChange={(n) => put({ m_aShadow: { ...r, nTransparence: Math.round(n) } })} />
    </>}
  </>);
}

/** The transparency tab page. */
function TransparencyFields({ s, put }: { s: SdrShape; put: (p: Partial<SdrShape>) => void }) {
  const g = s.m_aFillTransparenceGradient;
  const [e, setE] = useState<'none' | 'linear' | 'gradient'>(g ? 'gradient' : s.m_nFillTransparence ? 'linear' : 'none');
  const choose = (k: typeof e) => { setE(k); put({ m_nFillTransparence: k === 'linear' ? s.m_nFillTransparence || 50 : undefined, m_aFillTransparenceGradient: k === 'gradient' ? g ?? TRANSPARENCE_GRADIENT : undefined }); };
  return (<>
    <div className="fill-kinds" role="radiogroup" aria-label={t('draw.transparency')}>
      {(['none', 'linear', 'gradient'] as const).map((k) => <label key={k} className="check"><input type="radio" name="transparency" data-testid={`transparency-${k}`} checked={e === k} onChange={() => choose(k)} /> {t(`draw.transparency.${k}`)}</label>)}
    </div>
    {e === 'linear' && <NumberField id="transparency-value" label={t('draw.transparencyPercent')} value={s.m_nFillTransparence ?? 0} min={0} max={100} digits={0} onChange={(n) => put({ m_nFillTransparence: Math.round(n) || undefined })} />}
    {e === 'gradient' && g && <>
      <NumberField id="transparency-start" label={t('draw.transparency.start')} value={greyPercent(g.aColorStops[0]!.aStopColor)} min={0} max={100} digits={0} onChange={(n) => put({ m_aFillTransparenceGradient: withStop(g, false, percentGrey(n)) })} />
      <NumberField id="transparency-end" label={t('draw.transparency.end')} value={greyPercent(g.aColorStops[g.aColorStops.length - 1]!.aStopColor)} min={0} max={100} digits={0} onChange={(n) => put({ m_aFillTransparenceGradient: withStop(g, true, percentGrey(n)) })} />
      <GradientFields id="transparency-gradient" g={g} onChange={(x) => put({ m_aFillTransparenceGradient: x })} />
    </>}
  </>);
}

/** Format > Object and Shape > Area: the area, shadow and transparency tab pages. */
export function AreaDialog({ c, host }: { c: AnyController; host: ShapeDialogHost }) {
  const [s, setS] = useState(host.shape);
  const [tab, setTab] = useState('area');
  const put = (p: Partial<SdrShape>) => setS((x) => ({ ...x, ...p }));
  const tabs = ['area', 'shadow', 'transparency'];
  return (
    <DialogForm c={c} title={t('draw.area')} wide className="shape-dialog" onSubmit={() => host.apply((o) => applyShapeChange(o, host.shape, s))}>
      <Tabs ids={tabs} labels={Object.fromEntries(tabs.map((k) => [k, t(`draw.${k}`)]))} current={tab} onChange={setTab} label={t('draw.area')} />
      <Preview s={s} bLine={false} />
      <Panel id="area" current={tab}><AreaFields c={c} s={s} rInit={host.shape} put={put} /></Panel>
      <Panel id="shadow" current={tab}><ShadowFields s={s} put={put} /></Panel>
      <Panel id="transparency" current={tab}><TransparencyFields s={s} put={put} /></Panel>
    </DialogForm>
  );
}

/** cui's SvxObjectNameDialog: an object's name, no other object's. */
export function ObjectNameDialog({ c, name: sOld, isTaken, onApply }: { c: AnyController; name: string; isTaken: (sName: string) => boolean; onApply: (sName: string) => void }) {
  const [name, setName] = useState(sOld);
  const n = name.trim();
  const taken = !!n && n !== sOld && isTaken(n);
  return (
    <DialogForm c={c} title={t('draw.name')} onSubmit={() => { if (!n || taken) return false; if (n !== sOld) onApply(n); }}>
      <Field label={t('draw.name')}><input data-testid="object-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-invalid={taken} /></Field>
      {taken && <p role="alert">{t('draw.name.taken', { name: n })}</p>}
    </DialogForm>
  );
}

/** cui's SvxObjectTitleDescDialog: an object's title and description. */
export function ObjectTitleDescDialog({ c, title: sTitle, description, onApply }: { c: AnyController; title: string; description: string; onApply: (sTitle: string, sDescription: string) => void }) {
  const [a, setTitle] = useState(sTitle), [b, setDesc] = useState(description);
  return (
    <DialogForm c={c} title={t('draw.altText')} onSubmit={() => onApply(a, b)}>
      <p>{t('draw.altText.hint')}</p>
      <Field label={t('draw.altText.title')}><input data-testid="object-title" value={a} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label={t('draw.altText')}><textarea data-testid="object-description" rows={5} value={b} onChange={(e) => setDesc(e.target.value)} /></Field>
    </DialogForm>
  );
}
