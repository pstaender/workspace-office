import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind } from '../../src/lo/sd/inc/pres.ts';
import { PresChange } from '../../src/lo/sd/inc/diadef.ts';
import type { SdPage } from '../../src/lo/sd/source/core/sdpage.ts';
import { TransitionPreset } from '../../src/lo/sd/source/core/TransitionPreset.ts';
import { EffectMigration } from '../../src/lo/sd/source/core/EffectMigration.ts';
import { createSlideTransition } from '../../src/lo/slideshow/source/engine/transitions/slidetransitionfactory.ts';
import { ExportODP, ImportODP, convertDuration } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX, WriteTransition } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { ImportSlideTransition } from '../../src/lo/oox/source/ppt/slidetransition.ts';
import { childElements, parseXml } from '../../src/lo/xmloff/source/core/xmlparse.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';

const preset = (id: string) => TransitionPreset.getTransitionPresetList().find((p) => p.getPresetId() === id)!;
function setPreset(p: SdPage, id: string): void {
  const x = preset(id);
  p.setTransitionType(x.getTransition());
  p.setTransitionSubtype(x.getSubtype());
  p.setTransitionDirection(x.getDirection());
  p.setTransitionFadeColor(x.getFadeColor());
}
const transitionOf = (p: SdPage) => [p.getTransitionType(), p.getTransitionSubtype(), p.getTransitionDirection(), p.getTransitionFadeColor(), p.getTransitionDuration()];
function twoSlides() {
  const sh = new DrawDocShell();
  const d = sh.GetDoc();
  d.CreatePage(d.GetSdPage(0, PageKind.Standard)!, PageKind.Standard, '', '', 0, 0, true, true);
  return { sh, p0: d.GetSdPage(0, PageKind.Standard)!, p1: d.GetSdPage(1, PageKind.Standard)! };
}

describe('slide transitions', () => {
  test('the presets of transitions.xml in their sets', () => {
    const list = TransitionPreset.getTransitionPresetList();
    expect(list.length).toBeGreaterThan(50);
    const wipe = preset('wipe-right');
    expect([wipe.getTransition(), wipe.getSubtype(), wipe.getDirection(), wipe.getSetId(), wipe.getSetLabel(), wipe.getVariantLabel()])
      .toEqual(['barWipe', 'leftToRight', true, 'wipe', 'Wipe', 'Left to Right']);
    expect(preset('fade-through-white').getFadeColor()).toBe(0xffffff);
    // every preset the pane offers makes a slide change
    for (const p of list) expect(createSlideTransition(p.getTransition(), p.getSubtype(), p.getDirection(), p.getFadeColor(), 2, 1, () => 0), p.getPresetId()).not.toBeNull();
  });

  test('the slide changes: their layers at a time', () => {
    const fade = createSlideTransition('fade', 'crossfade', true, 0)!;
    expect(fade(0.25).map((l) => [l.meSource, l.mfAlpha])).toEqual([['leaving', 1], ['entering', 0.25]]);
    // through a colour: the leaving slide out in the first half, the entering one in in the second
    const black = createSlideTransition('fade', 'fadeOverColor', true, 0)!;
    expect(black(0.25).map((l) => [l.meSource, l.mfAlpha])).toEqual([['color', 1], ['leaving', 0.5], ['entering', 0]]);
    expect(black(0.75).map((l) => l.mfAlpha)).toEqual([1, 0, 0.5]);
    expect(black(0)[0]!.maColor).toBe('#000000');
    // a cut through black: the leaving slide for a third, black, then the entering slide
    const cut = createSlideTransition('barWipe', 'fadeOverColor', true, 0)!;
    expect(cut(0.2).map((l) => l.mfAlpha)).toEqual([1, 1, 0]);
    expect(cut(0.5).map((l) => l.mfAlpha)).toEqual([1, 0, 0]);
    expect(cut(0.8).map((l) => l.mfAlpha)).toEqual([1, 0, 1]);
    // push from the left: both slides move right
    const push = createSlideTransition('pushWipe', 'fromLeft', true, 0)!;
    expect(push(0.5).map((l) => [l.meSource, l.maOffset])).toEqual([['leaving', [0.5, 0]], ['entering', [-0.5, 0]]]);
    // cover: the leaving slide stays, the entering one comes over it; uncover: the leaving one moves off the entering one
    const cover = createSlideTransition('slideWipe', 'fromTop', true, 0)!;
    expect(cover(0.25).map((l) => [l.meSource, l.maOffset])).toEqual([['leaving', [0, 0]], ['entering', [0, -0.75]]]);
    const uncover = createSlideTransition('slideWipe', 'fromTop', false, 0)!;
    expect(uncover(0.25).map((l) => [l.meSource, l.maOffset])).toEqual([['entering', [0, 0]], ['leaving', [0, 0.25]]]);
    // a wipe clips the entering slide: half of it at the half
    const wipe = createSlideTransition('barWipe', 'leftToRight', true, 0)!;
    const [, entering] = wipe(0.5);
    expect(entering!.maClip![0]).toEqual([0, 0, 0.5, 0, 0.5, 1, 0, 1]);
    // a comb: the alternate strips of both slides
    const comb = createSlideTransition('pushWipe', 'combHorizontal', true, 0)!;
    expect(comb(0.5).map((l) => [l.meSource, l.maOffset, l.maClip!.length])).toEqual([
      ['leaving', [0.5, 0], 12], ['leaving', [-0.5, 0], 12], ['entering', [-0.5, 0], 12], ['entering', [0.5, 0], 12],
    ]);
    expect(createSlideTransition('', '', true, 0)).toBeNull();
  });

  test('a slide\'s transition and change are copied with it and undone', () => {
    const { sh, p0 } = twoSlides();
    const d = sh.GetDoc();
    d.BegUndo('x');
    setPreset(d.GetSdPage(0, PageKind.Standard)!, 'push-left');
    d.GetSdPage(0, PageKind.Standard)!.SetPresChange(PresChange.Auto);
    d.EndUndo();
    expect(d.GetSdPage(0, PageKind.Standard)!.getTransitionType()).toBe('pushWipe');
    sh.GetUndoManager().Undo();
    expect(d.GetSdPage(0, PageKind.Standard)!.getTransitionType()).toBe('');
    expect(d.GetSdPage(0, PageKind.Standard)!.GetPresChange()).toBe(PresChange.Manual);
    sh.GetUndoManager().Redo();
    expect(transitionOf(d.GetSdPage(0, PageKind.Standard)!)).toEqual(['pushWipe', 'fromRight', true, 0, 2]);
    void p0;
  });

  test('EffectMigration: a transition as an OpenOffice.org 1 effect', () => {
    const { p0 } = twoSlides();
    setPreset(p0, 'cover-left-up');
    expect(EffectMigration.GetFadeEffect(p0)).toBe('MOVE_FROM_LOWERRIGHT');
    EffectMigration.SetFadeEffect(p0, 'FADE_FROM_LEFT');
    expect(transitionOf(p0).slice(0, 3)).toEqual(['barWipe', 'leftToRight', true]);
  });
});

describe('slide transitions in ODP', () => {
  test('written and read again, with the slide\'s automatic change', async () => {
    const { sh, p0, p1 } = twoSlides();
    setPreset(p0, 'uncover-right-down');
    p0.setTransitionDuration(0.75);
    p0.SetPresChange(PresChange.Auto);
    p0.SetTime(5);
    setPreset(p1, 'fade-through-white');
    const bytes = await ExportODP(sh);
    const content = new TextDecoder().decode((await readZip(bytes)).get('content.xml'));
    expect(content).toMatch(/presentation:transition-type="automatic" presentation:transition-speed="fast" presentation:duration="PT00H00M05S" smil:type="slideWipe" smil:subtype="fromTopLeft" smil:direction="reverse"/);
    expect(content).toMatch(/<anim:par smil:begin="(id\d+)\.begin"><anim:transitionFilter smil:dur="0.75s" smil:type="slideWipe" smil:subtype="fromTopLeft" smil:direction="reverse"\/><\/anim:par>/);
    expect(content).toContain('smil:fadeColor="#ffffff"');
    const { doc, lost } = await ImportODP(bytes);
    expect(lost).toEqual([]);
    const q0 = doc.GetDoc().GetSdPage(0, PageKind.Standard)!, q1 = doc.GetDoc().GetSdPage(1, PageKind.Standard)!;
    expect(transitionOf(q0)).toEqual(['slideWipe', 'fromTopLeft', false, 0, 0.75]);
    expect([q0.GetPresChange(), q0.GetTime()]).toEqual([PresChange.Auto, 5]);
    expect(transitionOf(q1)).toEqual(['fade', 'fadeOverColor', true, 0xffffff, 2]);
    expect(q1.GetPresChange()).toBe(PresChange.Manual);
    // the transition node is not left in the timing tree
    expect(q0.hasAnimationNode() ? q0.getAnimationNode().maChildren.some((c) => c.get('smil:begin')?.endsWith('.begin')) : false).toBe(false);
  });

  test('with custom animations on the slide', async () => {
    const { CustomAnimationPresets } = await import('../../src/lo/sd/source/core/CustomAnimationPreset.ts');
    const { SdrObject, SdrObjKind } = await import('../../src/lo/svx/source/svdraw/svdobj.ts');
    const { Rectangle } = await import('../../src/lo/tools/source/generic/gen.ts');
    const { sh, p0 } = twoSlides();
    const a = new SdrObject(SdrObjKind.CustomShape, new Rectangle(1000, 1000, 4999, 2999));
    a.mpShape = { m_sType: 'rectangle', m_aFill: '#ff0000', m_aLine: null };
    p0.InsertObject(a);
    p0.getMainSequence().append(CustomAnimationPresets.getCustomAnimationPresets().getEffectDescriptor('ooo-entrance-appear')!, a);
    setPreset(p0, 'wheel-clockwise-3-spokes');
    const { doc, lost } = await ImportODP(await ExportODP(sh));
    expect(lost).toEqual([]);
    const q0 = doc.GetDoc().GetSdPage(0, PageKind.Standard)!;
    expect(transitionOf(q0).slice(0, 2)).toEqual(['pinWheelWipe', 'threeBlade']);
    expect(q0.getMainSequence().getSequence().map((e) => e.getPresetId())).toEqual(['ooo-entrance-appear']);
  });

  test('LibreOffice\'s files with transitions', async () => {
    const f = 'upstream/core/sd/qa/unit/data/odp/tdf112557.odp';
    if (!existsSync(f)) return;
    const { doc, lost } = await ImportODP(new Uint8Array(readFileSync(f)));
    expect(lost).not.toContain('Slide transitions');
    expect(transitionOf(doc.GetDoc().GetSdPage(0, PageKind.Standard)!)).toEqual(['fade', 'crossfade', true, 0, 2]);
  });

  test('ISO durations', () => {
    expect(convertDuration('PT00H00M05S')).toBe(5);
    expect(convertDuration('PT1M2.5S')).toBe(62.5);
    expect(convertDuration('P1D')).toBe(86400);
    expect(convertDuration('5s')).toBeUndefined();
  });
});

describe('slide transitions in PPTX', () => {
  const read = (xml: string) => ImportSlideTransition(childElements(parseXml(`<p:transition xmlns:p="p" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" ${xml}`))[0]!);
  test('p:transition read as oox does', () => {
    expect(read('spd="med"><p:push dir="u"/></p:transition>')).toMatchObject({ mnTransitionType: 'pushWipe', mnTransitionSubType: 'fromBottom', mfTransitionDurationInSeconds: 0.75, mnAdvanceTime: -1 });
    expect(read('><p:wipe dir="l"/></p:transition>')).toMatchObject({ mnTransitionType: 'barWipe', mnTransitionSubType: 'leftToRight', mbTransitionDirectionNormal: false, mfTransitionDurationInSeconds: 0.5 });
    expect(read('><p:split orient="vert" dir="in"/></p:transition>')).toMatchObject({ mnTransitionType: 'barnDoorWipe', mnTransitionSubType: 'vertical', mbTransitionDirectionNormal: false });
    expect(read('><p:wheel spokes="3"/></p:transition>')).toMatchObject({ mnTransitionType: 'pinWheelWipe', mnTransitionSubType: 'threeBlade' });
    expect(read('><p:fade thruBlk="1"/></p:transition>')).toMatchObject({ mnTransitionType: 'fade', mnTransitionSubType: 'fadeOverColor' });
    expect(read('p14:dur="1250" advTm="3000"><p:cover dir="rd"/></p:transition>')).toMatchObject({ mnTransitionType: 'slideWipe', mnTransitionSubType: 'fromTopLeft', mfTransitionDurationInSeconds: 1.25, mnAdvanceTime: 3000 });
    expect(read('><p14:flash/></p:transition>')).toMatchObject({ mnTransitionType: 'fade', mnTransitionSubType: 'fadeOverColor', mnTransitionFadeColor: 0xffffff });
    // the first transition element wins; none and no duration sets nothing
    expect(read('><p:circle/><p:diamond/></p:transition>')).toMatchObject({ mnTransitionType: 'ellipseWipe', mnTransitionSubType: 'circle' });
    expect(read('advTm="1000"/>')).toBeNull();
  });

  test('WriteTransition', () => {
    const { p0 } = twoSlides();
    // no transition: only the duration that is not one of PowerPoint's three
    expect(WriteTransition(p0)).toBe('<mc:AlternateContent><mc:Choice Requires="p14"><p:transition spd="slow" p14:dur="2000"/></mc:Choice><mc:Fallback><p:transition spd="slow"/></mc:Fallback></mc:AlternateContent>');
    setPreset(p0, 'push-up');
    p0.setTransitionDuration(0.5);
    p0.SetPresChange(PresChange.Auto);
    p0.SetTime(4);
    expect(WriteTransition(p0)).toBe('<p:transition advTm="4000"><p:push dir="u"/></p:transition>');
    setPreset(p0, 'split-vertical-in');
    expect(WriteTransition(p0)).toBe('<p:transition advTm="4000"><p:split dir="in" orient="vert"/></p:transition>');
    setPreset(p0, 'cut-through-black');
    p0.SetPresChange(PresChange.Manual);
    expect(WriteTransition(p0)).toBe('<p:transition><p:cut thruBlk="true"/></p:transition>');
  });

  test('every preset written and read again', async () => {
    const { sh, p0 } = twoSlides();
    // the presets PowerPoint has a transition for come back as they were
    // (uncover-left, -right, -up and -down and push-left and -right come back mirrored, as in
    // LibreOffice: its export writes p:pull and p:push with the direction the slide moves to, its
    // import reads it as the one it comes from;
    // box-in and -out become PowerPoint's zoom, read as a zoom)
    const ids = ['wipe-up', 'wipe-right', 'wheel-clockwise-1-spoke', 'wheel-clockwise-8-spokes', 'uncover-right-up', 'random-bars-vertical',
      'checkerboard-down', 'shape-plus', 'shape-diamond', 'shape-circle', 'wedge', 'venetian-blinds-vertical', 'venetian-blinds-horizontal',
      'fade-through-black', 'fade-through-white', 'cut-through-black', 'cover-down', 'cover-right-down', 'dissolve', 'random-transition', 'comb-horizontal',
      'comb-vertical', 'fade-smoothly', 'push-down', 'push-up', 'split-horizontal-in', 'split-vertical-out'];
    for (const id of ids) {
      setPreset(p0, id);
      p0.setTransitionDuration(1.5);
      const { doc, lost } = await ImportPPTX(await ExportPPTX(sh));
      expect(lost, id).toEqual([]);
      const q = doc.GetDoc().GetSdPage(0, PageKind.Standard)!;
      const x = preset(id);
      expect(transitionOf(q), id).toEqual([x.getTransition(), x.getSubtype(), x.getDirection(), x.getFadeColor(), 1.5]);
    }
  });
});
