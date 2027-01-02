import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ColorSet, ThemeColorType } from '../../src/lo/docmodel/source/theme/ColorSet.ts';
import { Theme } from '../../src/lo/docmodel/source/theme/Theme.ts';
import { ReadTheme } from '../../src/lo/oox/source/drawingml/color.ts';
import { ThemeExport_write, LIBREOFFICE_COLOR_SET } from '../../src/lo/oox/source/export/ThemeExport.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { PageKind } from '../../src/lo/sd/inc/pres.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import type { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { parseXml } from '../../src/lo/xmloff/source/core/xmlparse.ts';
import { ExportThemeElement, ImportThemeElement } from '../../src/lo/xmloff/source/style/XMLThemeContext.ts';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { DEFAULT_COLORS, DESIGN_PALETTE, GRAY_PALETTE, PALETTE_COLUMNS, themePalette } from '../../src/shell/colors.ts';

function theme(): Theme {
  const pSet = new ColorSet('My <colours>');
  pSet.add(ThemeColorType.Light1, '#ffffff');
  pSet.add(ThemeColorType.Accent1, '#4472c4');
  pSet.add(ThemeColorType.FollowedHyperlink, '#954f72');
  const pTheme = new Theme('My theme');
  pTheme.setColorSet(pSet);
  return pTheme;
}

describe('theme colours', () => {
  it('makes LibreOffice\'s variants by the luminance of each colour', () => {
    const { maColors } = themePalette(theme().getColorSet());
    expect(maColors).toHaveLength(12);
    const percent = (n: number) => maColors[n]!.maEffects.map((e) => e.getPercentage());
    expect(percent(ThemeColorType.Dark1)).toEqual([0, 50, 35, 25, 15, 5]);
    expect(percent(ThemeColorType.Light1)).toEqual([0, -5, -15, -25, -35, -50]);
    expect(percent(ThemeColorType.Accent1)).toEqual([0, 80, 60, 40, -25, -50]);
    // Office's own variants of its blue accent
    expect(maColors[ThemeColorType.Accent1]!.maEffects.map((e) => e.maColor)).toEqual(['#4472c4', '#dae3f3', '#b4c7e7', '#8faadc', '#2f5597', '#203864']);
    expect(maColors[ThemeColorType.Dark1]!.maEffects[1]!.maColor).toBe('#808080');
  });

  it('uses LibreOffice\'s colours for a document without a theme', () => {
    expect(themePalette(null).maColors.map((c) => c.maBaseColor)).toEqual(LIBREOFFICE_COLOR_SET);
  });

  it('reads and writes loext:theme', () => {
    const el = parseXml(`<x>${ExportThemeElement(theme())}</x>`);
    const root = el.name === 'x' ? el : (el.children as (typeof el)[])[0]!;
    expect(ImportThemeElement(root)).toEqual(theme());
    expect(ImportThemeElement(undefined)).toBeNull();
    expect(ExportThemeElement(null)).toBe('');
  });

  it('reads an OOXML theme', () => {
    const aColors = [...LIBREOFFICE_COLOR_SET];
    aColors[4] = '#4472c4';
    const p = ReadTheme(parseXml(ThemeExport_write({ aName: 'N', aColorSetName: 'C', aColors, aMajorLatin: '', aMinorLatin: '' })))!;
    expect([p.GetName(), p.getColorSet()!.getName(), p.getColorSet()!.getColor(4), p.getColorSet()!.getColor(11)]).toEqual(['N', 'C', '#4472c4', '#551a8b']);
  });
});

describe('the theme of a document', () => {
  it('is kept in ODT', async () => {
    const doc = new SwDoc();
    expect((await ImportODT(await ExportODT(doc))).doc.m_pTheme).toBeNull();
    doc.m_pTheme = theme();
    expect((await ImportODT(await ExportODT(doc))).doc.m_pTheme).toEqual(theme());
  });

  it('is kept in ODS', async () => {
    const sh = new ScDocShell();
    sh.GetDocument().setTheme(theme());
    expect((await ImportODS(await ExportODS(sh))).doc.GetDocument().getTheme()).toEqual(theme());
  });

  it('is a master page\'s in presentations, read from PPTX and kept in PPTX, ODP and undo', async () => {
    const of = (sh: DrawDocShell) => sh.GetDoc().GetSdPage(0, PageKind.Standard)!.TRG_GetMasterPage()!.getSdrPageProperties().getTheme();
    const { doc } = await ImportPPTX(new Uint8Array(readFileSync('specs/presentation/powerpoint.pptx')));
    const pTheme = of(doc)!;
    expect(pTheme.getColorSet()!.getColor(ThemeColorType.Accent1)).toMatch(/^#[0-9a-f]{6}$/);
    expect(pTheme.getColorSet()).not.toEqual(new ColorSet(pTheme.getColorSet()!.getName()));
    expect(of((await ImportPPTX(await ExportPPTX(doc))).doc)).toEqual(pTheme);
    expect(of((await ImportODP(await ExportODP(doc))).doc)).toEqual(pTheme);
    doc.GetDoc().RestoreState(doc.GetDoc().CaptureState());
    expect(of(doc)).toEqual(pTheme);
  });
});

it('has palettes of twelve colours in a row', () => {
  for (const p of [DEFAULT_COLORS, GRAY_PALETTE]) expect(p).toHaveLength(PALETTE_COLUMNS);
  expect(DEFAULT_COLORS.map(([, c]) => c)).toEqual(['#ffccd3', '#ff0000', '#ff8000', '#ffdf20', '#81d41a', '#00a933', '#00bba7', '#53eafd', '#2b7fff', '#1447e6', '#9810fa', '#e12afb']);
  expect(DESIGN_PALETTE).toHaveLength(2 * PALETTE_COLUMNS);
});
