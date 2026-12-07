import { describe, expect, test } from 'vitest';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind } from '../../src/lo/sd/inc/pres.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { CustomAnimationPresets } from '../../src/lo/sd/source/core/CustomAnimationPreset.ts';
import { EffectNodeType } from '../../src/lo/animations/source/animcore/animcore.ts';
import { SlideAnimations, calcAcceleratedTime } from '../../src/lo/slideshow/source/engine/slide/slideanimations.ts';
import { parseSmilFunction } from '../../src/lo/slideshow/source/engine/smilfunctionparser.ts';
import { TransitionClipAt } from '../../src/lo/slideshow/source/engine/transitions/clippingfunctor.ts';

function slideWithShapes() {
  const sh = new DrawDocShell();
  const p = sh.GetDoc().GetSdPage(0, PageKind.Standard)!;
  const a = new SdrObject(SdrObjKind.CustomShape, new Rectangle(1000, 1000, 4999, 2999));
  a.mpShape = { m_sType: 'rectangle', m_aFill: '#ff0000', m_aLine: null };
  const b = new SdrObject(SdrObjKind.CustomShape, new Rectangle(6000, 1000, 9999, 2999));
  b.mpShape = { m_sType: 'ellipse', m_aFill: '#00ff00', m_aLine: null };
  p.InsertObject(a);
  p.InsertObject(b);
  return { sh, p, a, b };
}
const ctx = (p: { GetWidth(): number; GetHeight(): number }) => ({ nWidth: p.GetWidth(), nHeight: p.GetHeight(), fnBounds: (o: SdrObject) => { const r = o.GetSnapRect(); return { x: r.Left(), y: r.Top(), w: r.GetWidth(), h: r.GetHeight() }; } });

describe('custom animation', () => {
  test('the presets of effects.xml with their labels and categories', () => {
    const P = CustomAnimationPresets.getCustomAnimationPresets();
    const appear = P.getEffectDescriptor('ooo-entrance-appear')!;
    expect(appear.getLabel()).toBe('Appear');
    const fly = P.getEffectDescriptor('ooo-entrance-fly-in')!;
    expect(fly.getSubTypes()).toContain('from-left');
    expect(P.getEntrancePresets()[0]!.maLabel).toBe('Basic');
    expect(P.getEntrancePresets()[0]!.maEffects.length).toBe(20);
  });

  test('the main sequence: effects appended, grouped by click, after and with previous', () => {
    const { p, a, b } = slideWithShapes();
    const P = CustomAnimationPresets.getCustomAnimationPresets();
    const seq = p.getMainSequence();
    const e1 = seq.append(P.getEffectDescriptor('ooo-entrance-appear')!, a)!;
    const e2 = seq.append(P.getEffectDescriptor('ooo-entrance-fly-in')!, b, 1, 'from-left')!;
    expect(e1.getNodeType()).toBe(EffectNodeType.ON_CLICK);
    expect(e2.getDuration()).toBe(1);
    e2.setNodeType(EffectNodeType.AFTER_PREVIOUS);
    seq.rebuild();
    const root = seq.getRootNode()!;
    // one click container with two with containers, the second one after the first's effect
    expect(root.maChildren).toHaveLength(1);
    expect(root.maChildren[0]!.maChildren.map((c) => c.getBegin())).toEqual([0, 0.001]);
    // deleting the shape removes its effect
    p.RemoveObject(p.GetOrdNum(a));
    expect(seq.getSequence()).toEqual([e2]);
  });

  test('the slide show engine: initial visibility, steps, fly in and an exit', () => {
    const { p, a, b } = slideWithShapes();
    const P = CustomAnimationPresets.getCustomAnimationPresets();
    const seq = p.getMainSequence();
    seq.append(P.getEffectDescriptor('ooo-entrance-fly-in')!, a, 1, 'from-left');
    seq.append(P.getEffectDescriptor('ooo-exit-disappear')!, b);
    const anim = new SlideAnimations(p.getAnimationNode(), ctx(p));
    expect(anim.getClickCount()).toBe(2);
    // before the first click: the flying shape is hidden, the other one shown
    let s = anim.getStates(-1, 0);
    expect(s.get(a)!.maShape.bVisible).toBe(false);
    expect(s.get(b)!.maShape.bVisible).toBe(true);
    // half way: the shape is visible, left of its place
    s = anim.getStates(0, 0.5);
    const st = s.get(a)!.maShape;
    expect(st.bVisible).toBe(true);
    const x0 = 3000 / p.GetWidth();
    expect(st.fX).toBeLessThan(x0);
    // at the end it is at its place
    expect(anim.getStates(0, Infinity).get(a)!.maShape.fX).toBeCloseTo(x0, 3);
    expect(anim.getGroupDuration(0)).toBeCloseTo(1, 2);
    // the second click hides the other shape
    expect(anim.getStates(1, Infinity).get(b)!.maShape.bVisible).toBe(false);
  });

  test('SMIL helpers', () => {
    expect(parseSmilFunction('1+width/2')({ x: 0.5, y: 0.5, width: 0.2, height: 0.1 }, 0)).toBeCloseTo(1.1);
    expect(parseSmilFunction('0-height/2')({ x: 0, y: 0, width: 0, height: 0.4 }, 0)).toBeCloseTo(-0.2);
    expect(parseSmilFunction('sin(pi*$)')({ x: 0, y: 0, width: 0, height: 0 }, 0.5)).toBeCloseTo(1);
    expect(calcAcceleratedTime(0.5, 0.5, 0.5)).toBeCloseTo(0.5);
    expect(calcAcceleratedTime(1, 0.3, 0)).toBeCloseTo(1);
    // a box opening (in): a rectangle in the middle
    const c = TransitionClipAt('irisWipe', 'rectangle', true, true, 0.5);
    expect(c.maPolygons).toHaveLength(1);
    expect(c.maPolygons[0]![0]).toBeCloseTo(0.25);
    expect(TransitionClipAt('fade', 'crossfade', true, false, 0.25).mfOpacity).toBe(0.75);
  });
});

describe('custom animation in ODP', () => {
  test('effects written and read again, their targets the shapes and paragraphs', async () => {
    const { ExportODP, ImportODP } = await import('../../src/lo/sd/source/filter/xml/sdxmlwrp.ts');
    const { OutlinerMode, OutlinerParaObject } = await import('../../src/lo/editeng/source/outliner/outlobj.ts');
    const { sh, p, a, b } = slideWithShapes();
    b.SetOutlinerParaObject(OutlinerParaObject.FromText('One\nTwo', OutlinerMode.TextObject));
    const P = CustomAnimationPresets.getCustomAnimationPresets();
    const seq = p.getMainSequence();
    seq.append(P.getEffectDescriptor('ooo-entrance-fly-in')!, a, 1, 'from-bottom');
    const e2 = seq.append(P.getEffectDescriptor('ooo-emphasis-spin')!, b, 2)!;
    e2.setNodeType(EffectNodeType.WITH_PREVIOUS);
    seq.append(P.getEffectDescriptor('ooo-entrance-appear')!, b, -1, '', 1);
    seq.rebuild();
    const bytes = await ExportODP(sh);
    const { doc, lost } = await ImportODP(bytes);
    expect(lost).toEqual([]);
    const q = doc.GetDoc().GetSdPage(0, PageKind.Standard)!;
    const objs = [...q];
    const effects = q.getMainSequence().getSequence();
    expect(effects.map((e) => [e.getPresetId(), e.getPresetSubType(), e.getNodeType(), e.getDuration()])).toEqual([
      ['ooo-entrance-fly-in', 'from-bottom', EffectNodeType.ON_CLICK, 1],
      ['ooo-emphasis-spin', '', EffectNodeType.WITH_PREVIOUS, 2],
      ['ooo-entrance-appear', '', EffectNodeType.ON_CLICK, expect.any(Number)],
    ]);
    expect(effects.map((e) => objs.indexOf(e.getTarget()!))).toEqual([objs.length - 2, objs.length - 1, objs.length - 1]);
    expect(effects[2]!.getTargetParagraph()).toBe(1);
  });

  test('LibreOffice\'s files with animations', async () => {
    const { ImportODP } = await import('../../src/lo/sd/source/filter/xml/sdxmlwrp.ts');
    const { readFileSync, existsSync } = await import('node:fs');
    const f = 'upstream/core/sd/qa/unit/data/odp/tdf118836.odp';
    if (!existsSync(f)) return;
    const { doc, lost } = await ImportODP(new Uint8Array(readFileSync(f)));
    expect(lost).not.toContain('Animations');
    const q = doc.GetDoc().GetSdPage(0, PageKind.Standard)!;
    const [e] = q.getMainSequence().getSequence();
    expect(e!.getPresetId()).toBe('ooo-emphasis-grow-and-shrink');
    expect(e!.getTarget()).toBe([...q].find((o) => o.mpShape));
  });
});

describe('custom animation in PPTX', () => {
  test('effects written and read again', async () => {
    const { ExportPPTX } = await import('../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts');
    const { ImportPPTX } = await import('../../src/lo/oox/source/ppt/pptimport.ts');
    const { OutlinerMode, OutlinerParaObject } = await import('../../src/lo/editeng/source/outliner/outlobj.ts');
    const { sh, p, a, b } = slideWithShapes();
    b.SetOutlinerParaObject(OutlinerParaObject.FromText('One\nTwo', OutlinerMode.TextObject));
    const P = CustomAnimationPresets.getCustomAnimationPresets();
    const seq = p.getMainSequence();
    const ids = ['ooo-entrance-fly-in', 'ooo-entrance-venetian-blinds', 'ooo-emphasis-spin', 'ooo-emphasis-grow-and-shrink', 'ooo-emphasis-fill-color', 'ooo-exit-fade-out', 'ooo-motionpath-diagonal-down-right'];
    seq.append(P.getEffectDescriptor(ids[0]!)!, a, 1, 'from-bottom');
    for (const id of ids.slice(1)) seq.append(P.getEffectDescriptor(id)!, a);
    seq.append(P.getEffectDescriptor('ooo-entrance-appear')!, b, -1, '', 1);
    const { doc, lost } = await ImportPPTX(await ExportPPTX(sh));
    expect(lost).toEqual([]);
    const q = doc.GetDoc().GetSdPage(0, PageKind.Standard)!;
    const effects = q.getMainSequence().getSequence();
    expect(effects.map((e) => e.getPresetId())).toEqual([...ids, 'ooo-entrance-appear']);
    expect(effects[0]!.getPresetSubType()).toBe('from-bottom');
    expect(effects.at(-1)!.getTargetParagraph()).toBe(1);
    // the engine plays what was read: the flying shape starts hidden
    const anim = new SlideAnimations(q.getAnimationNode(), ctx(q));
    const t = effects[0]!.getTarget()!;
    expect(anim.getStates(-1, 0).get(t)!.maShape.bVisible).toBe(false);
    expect(anim.getClickCount()).toBe(ids.length + 1);
  });
});
