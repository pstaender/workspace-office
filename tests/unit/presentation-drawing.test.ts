import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { CanvasTextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { readZip, writeZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { layoutText, textDistances } from '../../src/presentation/render.ts';

/** A measurer with a fixed width per character (0.5 em) and a line height of 1 em. */
const measurer = {
  GetTextWidth: (font: { size: number }, text: string) => text.length * font.size * 0.5,
  GetFontMetric: (font: { size: number }) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
} as unknown as CanvasTextMeasurer;
const slide = (sh: DrawDocShell, n = 0) => sh.GetDoc().GetSdPage(n, PageKind.Standard)!;
const text = (s: string) => new OutlinerParaObject([{ aText: s, nDepth: -1 }], OutlinerMode.TextObject);
const part = async (b: Uint8Array, name: string) => new TextDecoder().decode((await readZip(b)).get(name)!);

function newSlide(): DrawDocShell {
  const sh = new DrawDocShell();
  slide(sh).SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE_CONTENT, true);
  const o = slide(sh).GetPresObj(PresObjKind.Outline)!;
  o.SetOutlinerParaObject(new OutlinerParaObject([{ aText: 'Point', nDepth: 0 }], OutlinerMode.OutlineObject));
  o.SetEmptyPresObj(false);
  return sh;
}

describe('the space around an object\'s text', () => {
  test('LibreOffice\'s placeholders have none (its PDF of basic.odp)', async () => {
    const { doc } = await ImportODP(new Uint8Array(readFileSync('specs/presentation/basic.odp')));
    const p = slide(doc, 1), o = p.GetPresObj(PresObjKind.Outline)!;
    const lay = layoutText(measurer, doc.GetDoc(), p, o);
    // "First" starts at 39.685 pt, the frame's 1.4 cm
    expect(lay.frame.Left() + lay.lines[0]!.x).toBe(1400);
    expect(lay.lines[0]!.y - lay.lines[0]!.ascent).toBeCloseTo(0, 5);
  });

  test('the default drawing style\'s for shapes and text boxes, an object\'s own over it, halved where they do not fit', () => {
    const sh = newSlide(), p = slide(sh);
    const o = new SdrObject(SdrObjKind.Text, new Rectangle(0, 0, 4999, 1999));
    p.InsertObject(o);
    expect(textDistances(sh.GetDoc(), p, o, 5000, 2000)).toEqual({ left: 250, right: 250, upper: 125, lower: 125 });
    o.SetMergedItemSet({ SDRATTR_TEXT_LEFTDIST: 700, SDRATTR_TEXT_UPPERDIST: 0 });
    expect(textDistances(sh.GetDoc(), p, o, 5000, 2000)).toEqual({ left: 700, right: 250, upper: 0, lower: 125 });
    expect(textDistances(sh.GetDoc(), p, o, 750, 2000)).toMatchObject({ left: 600, right: 150 });
    expect(textDistances(sh.GetDoc(), p, p.GetPresObj(PresObjKind.Outline)!, 5000, 2000)).toEqual({ left: 0, right: 0, upper: 0, lower: 0 });
  });

  test('kept in ODP and PPTX files', async () => {
    const sh = newSlide(), p = slide(sh);
    const o = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 1000, 5999, 2999));
    o.SetOutlinerParaObject(text('Box'));
    p.InsertObject(o);
    const q = o.CloneSdrObject();
    q.SetMergedItemSet({ SDRATTR_TEXT_LEFTDIST: 700, SDRATTR_TEXT_RIGHTDIST: 0, SDRATTR_TEXT_UPPERDIST: 300, SDRATTR_TEXT_LOWERDIST: 0 });
    p.InsertObject(q);
    p.GetPresObj(PresObjKind.Outline)!.SetMergedItemSet({ SDRATTR_TEXT_LEFTDIST: 500 });
    const dist = (s: DrawDocShell) => [slide(s).GetPresObj(PresObjKind.Title)!, slide(s).GetPresObj(PresObjKind.Outline)!, ...[...slide(s)].slice(-2)].map((x) => { const d = textDistances(s.GetDoc(), slide(s), x, 9000, 9000); return [d.left, d.upper, d.right, d.lower]; });
    const want = [[0, 0, 0, 0], [500, 0, 0, 0], [250, 125, 250, 125], [700, 300, 0, 0]];
    expect(dist(sh)).toEqual(want);
    const odp = await ExportODP(sh);
    expect(await part(odp, 'styles.xml')).toContain('<style:style style:name="standard" style:family="graphic">');
    expect(dist((await ImportODP(odp)).doc)).toEqual(want);
    const r = await ImportPPTX(await ExportPPTX(sh));
    expect(dist(r.doc)).toEqual(want);
    // and from there to ODP again
    expect(dist((await ImportODP(await ExportODP(r.doc))).doc)).toEqual(want);
  });

  test('a graphic style without padding has none; without a style "standard" the document\'s own applies', async () => {
    const sh = newSlide();
    const o = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 1000, 5999, 2999));
    o.SetOutlinerParaObject(text('Box'));
    slide(sh).InsertObject(o);
    const files = await readZip(await ExportODP(sh));
    const styles = new TextDecoder().decode(files.get('styles.xml')!);
    const left = async (s: string) => {
      const { doc } = await ImportODP(await writeZip([...files].map(([name, data]) => ({ name, data: name === 'styles.xml' ? new TextEncoder().encode(s) : data }))));
      return textDistances(doc.GetDoc(), slide(doc), [...slide(doc)].at(-1)!, 5000, 2000).left;
    };
    expect(await left(styles)).toBe(250);
    expect(await left(styles.replace(/<style:style style:name="standard".*?<\/style:style>/, ''))).toBe(250);
    expect(await left(styles.replace(/ fo:padding-[a-z]+="[^"]*"/g, ''))).toBe(0);
  });

  test('PowerPoint\'s placeholders have its insets', async () => {
    const { doc } = await ImportPPTX(new Uint8Array(readFileSync('specs/presentation/powerpoint.pptx')));
    const p = slide(doc), o = p.GetPresObj(PresObjKind.Title)!;
    expect(textDistances(doc.GetDoc(), p, o, 9000, 9000)).toEqual({ left: 254, right: 254, upper: 127, lower: 127 });
  });
});
