// The Slide Transition pane (Slide > Slide Transition, sd's SlideTransitionPane in Impress's
// sidebar): the transitions (None and the presets' sets) as a list of tiles, the chosen one's
// variant, its duration, the slide's advance (on a mouse click, or automatically after a time),
// "Apply Transition to All Slides", and a preview that plays the transition from the slide before
// (or black) to the current slide. Choosing applies to the selected slides at once, as Impress does.
import { useLayoutEffect, useRef, useState } from 'react';
import type { Controller } from '../controller.ts';
import { t } from '@shell/i18n.ts';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { PresChange } from '@lo/sd/inc/diadef.ts';
import { createSlideTransition, type SlideChange } from '@lo/slideshow/source/engine/transitions/slidetransitionfactory.ts';
import { dispatch } from '../commands.ts';
import { paintSlide } from '../render.ts';
import { paintSlideChange } from '../showpaint.ts';
import { applyTransition, applyTransitionToAll, noneLabel, presetOfPage, transitionSets, variantLabel } from '../transitions.ts';
import { NumberField } from './AnimationPane.tsx';

const PREVIEW_W = 220;

export function TransitionPane({ c, version }: { c: Controller; version: number }) {
  const sets = transitionSets();
  const p = c.slide(c.curPage);
  const preset = presetOfPage(p);
  const set = preset ? sets.find((s) => s.id === preset.getSetId()) ?? null : null;
  // a transition no preset is (from a file) shows as its own entry
  const bOther = !preset && !!p.getTransitionType();
  const bAuto = p.GetPresChange() === PresChange.Auto;

  // the preview: the transition from the slide before (black for the first) to this slide
  const preview = useRef<HTMLCanvasElement>(null);
  const [play, setPlay] = useState(0);
  const played = useRef(0);
  const running = useRef<{ nPlay: number; fStart: number; fDuration: number; change: SlideChange; leaving: HTMLCanvasElement; entering: HTMLCanvasElement } | null>(null);
  useLayoutEffect(() => {
    const bPlay = play !== played.current;
    played.current = play;
    if (!bPlay && running.current && running.current.entering.dataset['page'] !== String(c.curPage)) running.current = null;
    const cv = preview.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = PREVIEW_W / p.GetWidth();
    const h = Math.round(p.GetHeight() * scale);
    cv.width = Math.round(PREVIEW_W * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.width = `${PREVIEW_W}px`;
    cv.style.height = `${h}px`;
    const ctx = cv.getContext('2d')!;
    const bitmap = (n: number): HTMLCanvasElement => {
      const b = document.createElement('canvas');
      b.dataset['page'] = String(n);
      b.width = cv.width;
      b.height = cv.height;
      const x = b.getContext('2d')!;
      if (n < 0) { x.fillStyle = '#000000'; x.fillRect(0, 0, b.width, b.height); return b; }
      x.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
      paintSlide(x, c.measurer, c.doc, c.slide(n), { bEditView: false, fnGraphic: c.graphic });
      return b;
    };
    // a playback runs on through the pane's other renders (a change notifies while it plays)
    if (bPlay) {
      const change = createSlideTransition(p.getTransitionType(), p.getTransitionSubtype(), p.getTransitionDirection(), p.getTransitionFadeColor(), p.GetWidth(), p.GetHeight());
      const fDuration = p.getTransitionDuration();
      running.current = change && fDuration > 0
        ? { nPlay: play, fStart: performance.now(), fDuration, change, leaving: bitmap(c.curPage - 1), entering: bitmap(c.curPage) }
        : null;
    }
    const r = running.current;
    if (!r) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(bitmap(c.curPage), 0, 0);
      if (bPlay) cv.setAttribute('data-played', String(play));
      return;
    }
    let nFrame = 0;
    const frame = () => {
      const f = (performance.now() - r.fStart) / 1000 / r.fDuration;
      paintSlideChange(ctx, r.change(Math.min(1, f)), r.leaving, r.entering);
      if (f < 1) { nFrame = requestAnimationFrame(frame); return; }
      running.current = null;
      cv.setAttribute('data-played', String(r.nPlay));
    };
    frame();
    return () => cancelAnimationFrame(nFrame);
  }, [c, version, play, p]);

  const choose = (id: string | null) => {
    if (id === null) { applyTransition(c, { preset: null }); return; }
    const s = sets.find((x) => x.id === id);
    // a set keeps the variant of the same label where it has one (updateVariants), else its first
    const v = s?.presets.find((x) => preset && x.getVariantLabel() === preset.getVariantLabel()) ?? s?.presets[0];
    if (v) { applyTransition(c, { preset: v }); setPlay((n) => n + 1); }
  };

  // the application's shortcuts (undo, the slide show …) work in the pane; a text field keeps its own and the clipboard's
  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod && !/^F\d+$/.test(e.key)) return;
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
    if (e.target instanceof HTMLInputElement && mod && ['KeyZ', 'KeyY', 'KeyA'].includes(e.code)) return;
    const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (cmd && dispatch(c, cmd)) e.preventDefault();
  };
  const tile = (id: string | null, label: string, bSelected: boolean) => (
    <li key={id ?? ''} role="option" aria-selected={bSelected} className={bSelected ? 'selected' : undefined} data-testid={`transition-${id ?? 'none'}`}
      onClick={() => choose(id)}>{label}</li>
  );
  return (
    <aside className="animation-pane transition-pane" data-testid="transition-pane" aria-label={t('presentation.transition.title')} onKeyDown={onKeyDown}>
      <div className="animation-pane-head">
        <h2>{t('presentation.transition.title')}</h2>
        <button type="button" className="animation-pane-close" aria-label={t('presentation.animation.close')} title={t('presentation.animation.close')}
          onClick={() => { c.transitionPane = false; c.notify(); }}>×</button>
      </div>
      <ul className="transition-list" role="listbox" aria-label={t('presentation.transition.list')} data-testid="transition-list" tabIndex={0}
        onKeyDown={(e) => {
          const ids = [null, ...sets.map((s) => s.id)];
          const i = ids.indexOf(set?.id ?? null);
          if ((e.key === 'ArrowRight' || e.key === 'ArrowDown') && i < ids.length - 1) { choose(ids[i + 1]!); e.preventDefault(); }
          else if ((e.key === 'ArrowLeft' || e.key === 'ArrowUp') && i > 0) { choose(ids[i - 1]!); e.preventDefault(); }
        }}>
        {tile(null, noneLabel(), !preset && !bOther)}
        {sets.map((s) => tile(s.id, s.label, s === set))}
      </ul>
      <div className="animation-fields">
        <label>{t('presentation.transition.variant')}
          <select value={preset?.getPresetId() ?? ''} disabled={!set || set.presets.length < 2} data-testid="transition-variant"
            onChange={(e) => { const v = set?.presets.find((x) => x.getPresetId() === e.target.value); if (v) { applyTransition(c, { preset: v }); setPlay((n) => n + 1); } }}>
            {!set && <option value="">{bOther ? p.getTransitionType() : noneLabel()}</option>}
            {set?.presets.map((x) => <option key={x.getPresetId()} value={x.getPresetId()}>{variantLabel(x)}</option>)}
          </select>
        </label>
        <label>{t('presentation.transition.duration')}
          <NumberField key={`d${c.curPage}:${p.getTransitionDuration()}`} disabled={!preset && !bOther} value={Math.round(p.getTransitionDuration() * 100) / 100} min={0.01}
            label={t('presentation.transition.duration')} testId="transition-duration" onCommit={(v) => applyTransition(c, { fDuration: v })} />
        </label>
      </div>
      <fieldset className="transition-advance">
        <legend>{t('presentation.transition.advance')}</legend>
        <label><input type="radio" name="transition-advance" checked={!bAuto} data-testid="transition-onclick"
          onChange={() => applyTransition(c, { ePresChange: PresChange.Manual })} />{t('presentation.transition.onClick')}</label>
        <label><input type="radio" name="transition-advance" checked={bAuto} data-testid="transition-auto"
          onChange={() => applyTransition(c, { ePresChange: PresChange.Auto })} />{t('presentation.transition.automatically')}</label>
        <NumberField key={`t${c.curPage}:${p.GetTime()}`} disabled={!bAuto} value={Math.round(p.GetTime() * 100) / 100} min={0}
          label={t('presentation.transition.time')} testId="transition-time" onCommit={(v) => applyTransition(c, { fTime: v })} />
      </fieldset>
      <button type="button" className="transition-apply-all" data-testid="transition-apply-all" onClick={() => applyTransitionToAll(c)}>{t('presentation.transition.applyToAll')}</button>
      <div className="animation-preview">
        <canvas ref={preview} data-testid="transition-preview" aria-hidden="true" />
        <button type="button" disabled={!preset && !bOther} data-testid="transition-play" onClick={() => setPlay((n) => n + 1)}>{t('presentation.animation.play')}</button>
      </div>
    </aside>
  );
}
