import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind } from '../../src/lo/sd/inc/pres.ts';
import { FillStyle, type SdrPageFillItems } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import type { BGradient } from '../../src/lo/basegfx/source/tools/gradienttools.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { paintBackground } from '../../src/presentation/render.ts';

const PNG = new Uint8Array(readFileSync('public/writer/icon-192.png'));
const GRADIENT: BGradient = { eStyle: 'radial', aColorStops: [{ fStopOffset: 0, aStopColor: '#ff0000' }, { fStopOffset: 1, aStopColor: '#0000ff' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 };

function threeSlides() {
  const sh = new DrawDocShell();
  const d = sh.GetDoc();
  for (let i = 0; i < 2; i++) d.CreatePage(d.GetSdPage(i, PageKind.Standard)!, PageKind.Standard, '', '', 0, 0, true, true);
  return { sh, d, pMaster: d.GetMasterSdPage(0, PageKind.Standard)!, p: [0, 1, 2].map((i) => d.GetSdPage(i, PageKind.Standard)!) };
}
const fillOf = (sh: DrawDocShell, n: number) => sh.GetDoc().GetSdPage(n, PageKind.Standard)!.getSdrPageProperties().GetItemSet();
const masterFillOf = (sh: DrawDocShell) => sh.GetDoc().GetMasterSdPage(0, PageKind.Standard)!.getSdrPageProperties().GetItemSet();

describe('slide backgrounds', () => {
  test('a slide shows its own fill, else its master\'s where the master background is visible', () => {
    const { pMaster, p } = threeSlides();
    expect(p[0]!.GetBackgroundFill()).toBeNull();
    pMaster.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#112233' });
    p[1]!.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: GRADIENT });
    p[2]!.SetMasterBackgroundVisible(false);
    expect(p[0]!.GetBackgroundFill()?.XATTR_FILLCOLOR).toBe('#112233');
    expect(p[1]!.GetBackgroundFill()?.XATTR_FILLSTYLE).toBe(FillStyle.GRADIENT);
    expect(p[2]!.GetBackgroundFill()).toBeNull();
    // a fill style of none is no fill of its own
    p[1]!.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.NONE });
    expect(p[1]!.GetBackgroundFill()?.XATTR_FILLCOLOR).toBe('#112233');
  });

  test('undo restores a slide\'s background and the master background\'s visibility', () => {
    const { sh, d } = threeSlides();
    const um = sh.GetUndoManager();
    d.BegUndo('x');
    d.GetSdPage(0, PageKind.Standard)!.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#abcdef' });
    d.GetSdPage(1, PageKind.Standard)!.SetMasterBackgroundVisible(false);
    d.EndUndo();
    um.Undo();
    expect(fillOf(sh, 0)).toEqual({});
    expect(d.GetSdPage(1, PageKind.Standard)!.IsMasterBackgroundVisible()).toBe(true);
    um.Redo();
    expect(fillOf(sh, 0).XATTR_FILLCOLOR).toBe('#abcdef');
    expect(d.GetSdPage(1, PageKind.Standard)!.IsMasterBackgroundVisible()).toBe(false);
  });

  test('ODP: the master\'s and the slides\' colour, gradient and image backgrounds round-trip', async () => {
    const { sh, pMaster, p } = threeSlides();
    pMaster.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#112233' });
    p[0]!.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: GRADIENT });
    p[1]!.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.BITMAP, XATTR_FILLBITMAP: { maData: PNG, maMimeType: 'image/png' }, XATTR_FILLBMP_TILE: true, XATTR_FILLBMP_STRETCH: false });
    p[2]!.SetMasterBackgroundVisible(false);
    const bytes = await ExportODP(sh);
    const files = await readZip(bytes);
    const styles = new TextDecoder().decode(files.get('styles.xml'));
    expect(styles).toContain('<draw:gradient draw:name="Gradient_1"');
    expect(styles).toMatch(/<draw:fill-image draw:name="Bitmap_1" xlink:href="Pictures\/0001\.png"/);
    expect(styles).toMatch(/style:name="Mdp1"[^>]*>[^<]*<style:drawing-page-properties [^>]*draw:fill="solid" draw:fill-color="#112233"/);
    const { doc, lost } = await ImportODP(bytes);
    expect(lost).not.toContain('Slide backgrounds');
    expect(masterFillOf(doc)).toEqual({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#112233' });
    expect(fillOf(doc, 0)).toEqual({ XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: GRADIENT });
    const b = fillOf(doc, 1);
    expect([b.XATTR_FILLSTYLE, b.XATTR_FILLBITMAP?.maMimeType, b.XATTR_FILLBITMAP?.maData.length, b.XATTR_FILLBMP_TILE, b.XATTR_FILLBMP_STRETCH]).toEqual([FillStyle.BITMAP, 'image/png', PNG.length, true, false]);
    expect(fillOf(doc, 2)).toEqual({});
    expect(doc.GetDoc().GetSdPage(2, PageKind.Standard)!.IsMasterBackgroundVisible()).toBe(false);
    expect(doc.GetDoc().GetSdPage(0, PageKind.Standard)!.IsMasterBackgroundVisible()).toBe(true);
  });

  test('PPTX: p:bg/p:bgPr of the master and the slides round-trips', async () => {
    const { sh, pMaster, p } = threeSlides();
    pMaster.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#112233' });
    const linear: BGradient = { ...GRADIENT, eStyle: 'linear', nAngle: 900 };
    p[0]!.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: linear });
    p[1]!.getSdrPageProperties().PutItemSet({ XATTR_FILLSTYLE: FillStyle.BITMAP, XATTR_FILLBITMAP: { maData: PNG, maMimeType: 'image/png' }, XATTR_FILLBMP_STRETCH: true, XATTR_FILLBMP_TILE: false });
    const bytes = await ExportPPTX(sh);
    const files = await readZip(bytes);
    const master = new TextDecoder().decode(files.get('ppt/slideMasters/slideMaster1.xml'));
    expect(master).toContain('<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="112233"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>');
    expect(new TextDecoder().decode(files.get('ppt/slides/slide3.xml'))).not.toContain('<p:bg>');
    const { doc, lost } = await ImportPPTX(bytes);
    expect(lost).not.toContain('Slide backgrounds');
    expect(masterFillOf(doc)).toEqual({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#112233' });
    const g = fillOf(doc, 0);
    expect(g.XATTR_FILLSTYLE).toBe(FillStyle.GRADIENT);
    expect([g.XATTR_FILLGRADIENT?.eStyle, g.XATTR_FILLGRADIENT?.nAngle, g.XATTR_FILLGRADIENT?.aColorStops.map((s) => s.aStopColor)]).toEqual(['linear', 900, ['#ff0000', '#0000ff']]);
    const b = fillOf(doc, 1);
    expect([b.XATTR_FILLSTYLE, b.XATTR_FILLBITMAP?.maData.length, b.XATTR_FILLBMP_STRETCH]).toEqual([FillStyle.BITMAP, PNG.length, true]);
    expect(fillOf(doc, 2)).toEqual({});
  });

  test('PPTX: p:bgRef takes the theme\'s background fill style with the reference\'s colour as phClr', async () => {
    // tdf93868: the master's background is the theme's gradient (bgRef idx 1003)
    const { doc, lost } = await ImportPPTX(new Uint8Array(readFileSync('upstream/core/sd/qa/unit/data/pptx/tdf93868.pptx')));
    expect(lost).not.toContain('Slide backgrounds');
    expect(masterFillOf(doc).XATTR_FILLSTYLE).toBe(FillStyle.GRADIENT);
  });

  test('painting: white, then the colour or the gradient\'s steps over the page', () => {
    const { pMaster, p } = threeSlides();
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k) => (k in o ? o[k as string] : (...a: unknown[]) => { if (k === 'fillRect' || k === 'fill') calls.push(`${String(k)} ${String(o.fillStyle)}`); return a; }),
      set: (o, k, v) => { o[k as string] = v; return true; },
    }) as unknown as CanvasRenderingContext2D;
    const fill = (r: SdrPageFillItems) => { pMaster.getSdrPageProperties().ClearItem(); pMaster.getSdrPageProperties().PutItemSet(r); };
    fill({ XATTR_FILLSTYLE: FillStyle.SOLID, XATTR_FILLCOLOR: '#112233' });
    paintBackground(ctx, p[0]!, {});
    expect(calls).toEqual(['fillRect #ffffff', 'fillRect #112233']);
    calls.length = 0;
    fill({ XATTR_FILLSTYLE: FillStyle.GRADIENT, XATTR_FILLGRADIENT: GRADIENT });
    paintBackground(ctx, p[0]!, {});
    expect(calls[0]).toBe('fillRect #ffffff');
    expect(calls[1]).toBe('fill #ff0000');
    expect(calls.at(-1)).toBe('fill #0000ff');
  });
});
