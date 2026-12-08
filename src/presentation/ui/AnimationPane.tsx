// The Animation pane (View > Animation, sd's CustomAnimationPane in Impress's sidebar): the
// current slide's effects in their order, each with its start (a click, or a clock for an effect
// that follows), its label and what it animates; buttons to add an effect to the marked objects,
// remove the selected one and move it up or down; the selected effect's (or, without one, the
// next added one's) category, effect, start, direction, duration and delay; a preview of the
// slide that plays the selected effect with those of its click.
import { useLayoutEffect, useRef, useState } from 'react';
import type { Controller } from '../controller.ts';
import { EffectNodeType } from '@lo/animations/source/animcore/animcore.ts';
import { SlideAnimations } from '@lo/slideshow/source/engine/slide/slideanimations.ts';
import { t } from '@shell/i18n.ts';
import { commandForKeyEvent } from '@shell/ui/registry.ts';
import { dispatch } from '../commands.ts';
import { paintSlide } from '../render.ts';
import { animatedPaintOptions } from '../showpaint.ts';
import {
  addEffect, CATEGORIES, categoryGroups, categoryOfClass, changeEffect, getPreset, moveEffect, presetLabel, removeEffect,
  setEffectDelay, setEffectDuration, setEffectStart, slideEffects, subTypeLabel, targetLabel,
} from '../animations.ts';

const PREVIEW_W = 220;

/** The list's marks of an effect that waits for a click, and of one that follows the previous one. */
const MOUSE = <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><rect x="1" y="1" width="10" height="14" rx="5" fill="none" stroke="currentColor" /><line x1="6" y1="1" x2="6" y2="6" stroke="currentColor" /></svg>;
const CLOCK = <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" /><path d="M7 3.5V7l2.5 1.5" fill="none" stroke="currentColor" /></svg>;

/** A number field committed on change (Enter or leaving it), not on every key. */
/** (Its key is its value: a new value starts it again.) */
export function NumberField({ value, onCommit, label, testId, min, disabled }: { value: number; onCommit: (v: number) => void; label: string; testId: string; min: number; disabled: boolean }) {
  const [text, setText] = useState(String(value));
  const commit = () => { const v = Number(text.replace(',', '.')); if (Number.isFinite(v) && v >= min && v !== value) onCommit(v); else setText(String(value)); };
  return (
    <input type="number" min={min} step={0.1} value={text} aria-label={label} data-testid={testId} disabled={disabled}
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
  );
}

export function AnimationPane({ c, version }: { c: Controller; version: number }) {
  const effects = slideEffects(c);
  const nSel = c.animEffect >= 0 && c.animEffect < effects.length ? c.animEffect : -1;
  const sel = nSel >= 0 ? effects[nSel]! : null;
  // the effect the next Add adds, while no effect is selected
  const [next, setNext] = useState({ category: 'Entrance', preset: 'ooo-entrance-appear', subType: '' });
  const category = sel ? categoryOfClass(sel.getPresetClass()) : next.category;
  const presetId = sel ? sel.getPresetId() : next.preset;
  const subType = sel ? sel.getPresetSubType() : next.subType;
  const pPreset = getPreset(presetId);
  const groups = categoryGroups(category);
  const subTypes = pPreset?.getSubTypes() ?? [];
  const bMarked = c.view.AreObjectsMarked() && !c.slideShow;

  const choose = (sCategory: string, sPreset: string, sSub: string) => {
    if (sel) changeEffect(c, nSel, sPreset, sSub);
    else setNext({ category: sCategory, preset: sPreset, subType: sSub });
  };
  const onCategory = (sCategory: string) => {
    const first = categoryGroups(sCategory)[0]?.effects[0];
    if (!first) return;
    if (sel) changeEffect(c, nSel, first.getPresetId(), '');
    else setNext({ category: sCategory, preset: first.getPresetId(), subType: '' });
  };
  const select = (n: number) => {
    c.animEffect = n;
    // the effect's object is marked, as Impress selects it
    const o = effects[n]?.getTarget();
    if (o) c.view.MarkObj(o);
    c.notify();
  };

  // the preview: the slide at the end of the effects before the selected one's click, playing that click
  const preview = useRef<HTMLCanvasElement>(null);
  const [play, setPlay] = useState(0);
  const played = useRef(0);
  useLayoutEffect(() => {
    // Play plays once (a later change shows the end again)
    const bPlay = play !== played.current;
    played.current = play;
    const cv = preview.current;
    if (!cv) return;
    const p = c.slide();
    const dpr = window.devicePixelRatio || 1;
    const scale = PREVIEW_W / p.GetWidth();
    const h = Math.round(p.GetHeight() * scale);
    cv.width = Math.round(PREVIEW_W * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.width = `${PREVIEW_W}px`;
    cv.style.height = `${h}px`;
    const ctx = cv.getContext('2d')!;
    const anim = new SlideAnimations(p.hasAnimationNode() ? p.getAnimationNode() : null, {
      nWidth: p.GetWidth(), nHeight: p.GetHeight(),
      fnBounds: (o) => { const r = o.GetSnapRect(); return { x: r.Left(), y: r.Top(), w: r.GetWidth(), h: r.GetHeight() }; },
    });
    // the click container of the selected effect
    const root = p.hasAnimationNode() ? p.getMainSequence().getRootNode() : null;
    const click = sel?.getNode().mxParent?.mxParent ?? null;
    const nGroup = root && click ? root.maChildren.indexOf(click) : -1;
    const paint = (nG: number, fTime: number) => {
      ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
      ctx.globalAlpha = 1;
      paintSlide(ctx, c.measurer, c.doc, p, { bEditView: false, fnGraphic: c.graphic, ...(anim.hasEffects() ? animatedPaintOptions(p, anim.getStates(nG, fTime)) : {}) });
    };
    if (!bPlay || nGroup < 0) { paint(nGroup >= 0 ? nGroup : anim.getGroupCount() - 1, Infinity); return; }
    const fStart = performance.now();
    const fDuration = anim.getGroupDuration(nGroup);
    let nFrame = 0;
    const frame = () => {
      const f = (performance.now() - fStart) / 1000;
      paint(nGroup, f >= fDuration ? Infinity : f);
      if (f < fDuration) nFrame = requestAnimationFrame(frame);
    };
    frame();
    return () => cancelAnimationFrame(nFrame);
  }, [c, version, play, nSel, sel]);

  const nodeType = sel?.getNodeType() ?? EffectNodeType.ON_CLICK;
  // the application's shortcuts (undo, the slide show …) work in the pane; a text field keeps its own and the clipboard's
  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod && !/^F\d+$/.test(e.key)) return;
    if (mod && !e.altKey && ['KeyC', 'KeyX', 'KeyV'].includes(e.code)) return;
    if (e.target instanceof HTMLInputElement && mod && ['KeyZ', 'KeyY', 'KeyA'].includes(e.code)) return;
    const cmd = commandForKeyEvent(e.nativeEvent, c)?.cmd;
    if (cmd && dispatch(c, cmd)) e.preventDefault();
  };
  return (
    <aside className="animation-pane" data-testid="animation-pane" aria-label={t('presentation.animation.title')} onKeyDown={onKeyDown}>
      <div className="animation-pane-head">
        <h2>{t('presentation.animation.title')}</h2>
        <button type="button" className="animation-pane-close" aria-label={t('presentation.animation.close')} title={t('presentation.animation.close')}
          onClick={() => { c.animationPane = false; c.notify(); }}>×</button>
      </div>
      <ul className="animation-list" role="listbox" aria-label={t('presentation.animation.list')} data-testid="animation-list" tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && nSel < effects.length - 1) { select(nSel + 1); e.preventDefault(); }
          else if (e.key === 'ArrowUp' && nSel > 0) { select(nSel - 1); e.preventDefault(); }
          else if (e.key === 'Delete' && nSel >= 0) { removeEffect(c, nSel); e.preventDefault(); }
        }}>
        {effects.map((e, i) => {
          const bClick = e.getNodeType() === EffectNodeType.ON_CLICK;
          return (
            <li key={i} role="option" aria-selected={i === nSel} className={i === nSel ? 'selected' : undefined} onClick={() => select(i)}>
              <span className="animation-start" title={bClick ? t('presentation.animation.onClick') : e.getNodeType() === EffectNodeType.WITH_PREVIOUS ? t('presentation.animation.withPrevious') : t('presentation.animation.afterPrevious')}>
                {bClick ? MOUSE : e.getNodeType() === EffectNodeType.AFTER_PREVIOUS ? CLOCK : null}
              </span>
              <span className="animation-label">{presetLabel(e.getPresetId())}</span>
              <span className="animation-target">{targetLabel(c, e)}</span>
            </li>
          );
        })}
        {!effects.length && <li className="animation-empty">{t('presentation.animation.empty')}</li>}
      </ul>
      <div className="animation-buttons">
        <button type="button" data-testid="animation-add" disabled={!bMarked} title={t('presentation.animation.add')} aria-label={t('presentation.animation.add')}
          onClick={() => addEffect(c, presetId, subType)}>+</button>
        <button type="button" data-testid="animation-remove" disabled={nSel < 0} title={t('presentation.animation.remove')} aria-label={t('presentation.animation.remove')}
          onClick={() => removeEffect(c, nSel)}>−</button>
        <button type="button" disabled={nSel <= 0} title={t('presentation.animation.moveUp')} aria-label={t('presentation.animation.moveUp')}
          onClick={() => moveEffect(c, nSel, -1)}>↑</button>
        <button type="button" disabled={nSel < 0 || nSel >= effects.length - 1} title={t('presentation.animation.moveDown')} aria-label={t('presentation.animation.moveDown')}
          onClick={() => moveEffect(c, nSel, 1)}>↓</button>
      </div>
      <div className="animation-fields">
        <label>{t('presentation.animation.category')}
          <select value={category} data-testid="animation-category" onChange={(e) => onCategory(e.target.value)}>
            {CATEGORIES.filter((k) => categoryGroups(k.id).length).map((k) => <option key={k.id} value={k.id}>{k.label()}</option>)}
          </select>
        </label>
        <label>{t('presentation.animation.effect')}
          <select value={presetId} data-testid="animation-effect" onChange={(e) => choose(category, e.target.value, '')}>
            {!groups.some((g) => g.effects.some((p) => p.getPresetId() === presetId)) && <option value={presetId}>{presetLabel(presetId)}</option>}
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.effects.map((p) => <option key={p.getPresetId()} value={p.getPresetId()}>{presetLabel(p.getPresetId())}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label>{t('presentation.animation.start')}
          <select value={nodeType} disabled={!sel} data-testid="animation-start" onChange={(e) => setEffectStart(c, nSel, Number(e.target.value) as EffectNodeType)}>
            <option value={EffectNodeType.ON_CLICK}>{t('presentation.animation.onClick')}</option>
            <option value={EffectNodeType.WITH_PREVIOUS}>{t('presentation.animation.withPrevious')}</option>
            <option value={EffectNodeType.AFTER_PREVIOUS}>{t('presentation.animation.afterPrevious')}</option>
          </select>
        </label>
        {subTypes.length > 0 && (
          <label>{t('presentation.animation.direction')}
            <select value={subType || pPreset?.maDefaultSubTyp || ''} data-testid="animation-direction" onChange={(e) => choose(category, presetId, e.target.value)}>
              {subTypes.map((s) => <option key={s} value={s}>{subTypeLabel(s)}</option>)}
            </select>
          </label>
        )}
        <label>{t('presentation.animation.duration')}
          <NumberField key={`d${nSel}:${sel?.getDuration()}`} disabled={!sel} value={sel ? Math.round(sel.getDuration() * 100) / 100 : pPreset?.getDuration() ?? 1} min={0.01} label={t('presentation.animation.duration')} testId="animation-duration"
            onCommit={(v) => { if (sel) setEffectDuration(c, nSel, v); }} />
        </label>
        <label>{t('presentation.animation.delay')}
          <NumberField key={`b${nSel}:${String(sel?.getBegin())}`} disabled={!sel} value={sel ? Math.round((typeof sel.getBegin() === 'number' ? sel.getBegin() as number : 0) * 100) / 100 : 0} min={0} label={t('presentation.animation.delay')} testId="animation-delay"
            onCommit={(v) => { if (sel) setEffectDelay(c, nSel, v); }} />
        </label>
      </div>
      <div className="animation-preview">
        <canvas ref={preview} data-testid="animation-preview" aria-hidden="true" />
        <button type="button" disabled={!sel} data-testid="animation-play" onClick={() => setPlay((n) => n + 1)}>{t('presentation.animation.play')}</button>
      </div>
    </aside>
  );
}
