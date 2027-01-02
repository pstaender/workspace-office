// Filtering and sorting by a text or background colour: the cells' colours (with conditional
// formats and number formats), the popup's choices, ODS and XLSX. The file tests are upstream's
// testAutofilterColorsODF and testAutofilterColorsOOXML (subsequent_export_test2.cxx).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import type { ScItemSet } from '../../src/lo/sc/inc/scitems.ts';
import { ScRangeList } from '../../src/lo/sc/inc/rangelst.ts';
import { ScCondFormatEntry, ScConditionMode, ScConditionalFormat } from '../../src/lo/sc/source/core/data/conditio.ts';
import { ScColorScaleEntry, ScColorScaleEntryType, ScColorScaleFormat } from '../../src/lo/sc/source/core/data/colorscale.ts';
import { ScDocFunc } from '../../src/lo/sc/source/ui/docshell/docfunc.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { AutoFilterMode, FilterByColor, LaunchAutoFilterMenu, SortByColor, UpdateAutoFilterFromMenu } from '../../src/lo/sc/source/ui/view/gridwin.ts';
import { ExportFODS, ImportFODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { putAll } from './calchelper.ts';

const { BackgroundColor, TextColor } = AutoFilterMode;
const DATA = 'upstream/core/sc/qa/unit/data/';
const bytes = (f: string) => new Uint8Array(readFileSync(DATA + f));

/** A1:B6 with an AutoFilter; the colours of A2 to A6. */
function filtered(aFormats: ScItemSet[] = [{ ATTR_BACKGROUND: '#ff0000' }, {}, { ATTR_BACKGROUND: '#FF0000', ATTR_FONT_COLOR: '#0000ff' }, { ATTR_BACKGROUND: '#00ff00' }, { ATTR_FONT_COLOR: '#0000ff' }]) {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  putAll(doc, { A1: 'Name', B1: 'N', A2: 'e', A3: 'd', A4: 'c', A5: 'b', A6: 'a', B2: 1, B3: 2, B4: 3, B5: 4, B6: 5 });
  aFormats.forEach((f, i) => doc.SetPatternAreaTab(0, i + 1, 0, i + 1, 0, doc.GetPattern(0, i + 1, 0).PutItems(f)));
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  v.MarkRange(new ScRange(0, 0, 0, 1, 5, 0));
  v.ToggleAutoFilter();
  const launch = () => LaunchAutoFilterMenu(v.GetViewData(), 0, 0)!;
  const col = (c = 0) => [1, 2, 3, 4, 5].map((r) => doc.GetString(c, r, 0)).join('');
  return { sh, doc, v, launch, col, shown: () => shown(doc) };
}
const shown = (doc: ReturnType<ScDocShell['GetDocument']>, nTab = 0, n = 5) => Array.from({ length: n }, (_, i) => i + 1).filter((r) => !doc.RowHidden(r, nTab));

describe('Filter by Color', () => {
  it('offers the colours of the column, and filters by one; the active one turns it off', () => {
    const { v, launch, shown, sh } = filtered();
    expect([launch().maBackgroundColors, launch().maTextColors, launch().mpActiveColor]).toEqual([['#00ff00', '#ff0000', ''], ['#0000ff', ''], null]);
    FilterByColor(v, launch(), BackgroundColor, '#ff0000');
    expect(shown()).toEqual([1, 3]);
    // the popup still offers every colour, and all entries checked
    const af = launch();
    expect([af.maBackgroundColors.length, af.mbHasFilter, af.mpActiveColor, af.maMembers.every((m) => m.mbVisible)]).toEqual([3, true, { eMode: BackgroundColor, aColor: '#ff0000' }, true]);
    FilterByColor(v, launch(), TextColor, '#0000ff');
    expect(shown()).toEqual([3, 5]);
    FilterByColor(v, launch(), BackgroundColor, '');
    expect(shown()).toEqual([2, 5]);
    sh.GetUndoManager().Undo();
    expect(shown()).toEqual([3, 5]);
    sh.GetUndoManager().Redo();
    FilterByColor(v, launch(), BackgroundColor, '');
    expect([shown(), launch().mbHasFilter]).toEqual([[1, 2, 3, 4, 5], false]);
    FilterByColor(v, launch(), BackgroundColor, '#00ff00');
    UpdateAutoFilterFromMenu(v, launch(), AutoFilterMode.Clear);
    expect(shown()).toEqual([1, 2, 3, 4, 5]);
  });

  it('sees the colours of number formats', () => {
    const { doc, v, launch, shown } = filtered([]);
    putAll(doc, { A2: 1, A3: -1, A4: -2, A5: 3 });
    doc.SetPatternAreaTab(0, 1, 0, 4, 0, doc.GetPattern(0, 1, 0).PutItems({ ATTR_VALUE_FORMAT: '0;[RED]-0' }));
    expect(launch().maTextColors).toEqual(['#ff0000', '']);
    FilterByColor(v, launch(), TextColor, '#ff0000');
    expect(shown()).toEqual([2, 3]);
  });

  it('sees the colours of conditional formats and colour scales', () => {
    const { sh, doc, v, launch, shown } = filtered([{ ATTR_BACKGROUND: '#00ff00' }]);
    putAll(doc, { A2: 1, A3: 20, A4: 3, A5: 30 });
    const f = new ScConditionalFormat(0, doc), aRange = new ScRange(0, 1, 0, 0, 5, 0);
    f.AddEntry(new ScCondFormatEntry(ScConditionMode.Greater, '15', '', doc, new ScAddress(0, 1, 0), 'Bad'));
    new ScDocFunc(sh).ReplaceConditionalFormat(0, f, 0, new ScRangeList(aRange));
    expect([launch().maBackgroundColors, launch().maTextColors]).toEqual([['#00ff00', '#ffcccc', ''], ['#cc0000', '']]);
    FilterByColor(v, launch(), BackgroundColor, '#ffcccc');
    expect(shown()).toEqual([2, 4]);

    const g = filtered([]);
    putAll(g.doc, { A2: 1, A3: 2, A4: 3, A5: 1, A6: 3 });
    const fs = new ScConditionalFormat(0, g.doc), pScale = new ScColorScaleFormat(g.doc);
    pScale.AddEntry(new ScColorScaleEntry(0, '#ff0000', ScColorScaleEntryType.COLORSCALE_MIN));
    pScale.AddEntry(new ScColorScaleEntry(0, '#00ff00', ScColorScaleEntryType.COLORSCALE_MAX));
    fs.AddEntry(pScale);
    new ScDocFunc(g.sh).ReplaceConditionalFormat(0, fs, 0, new ScRangeList(aRange));
    FilterByColor(g.v, g.launch(), BackgroundColor, '#ff0000');
    expect(g.shown()).toEqual([1, 4]);
  });

  it('sorts the rows with a colour to the top, the others by their colour', () => {
    const { v, launch, col, sh } = filtered();
    SortByColor(v, launch(), BackgroundColor, '#00ff00');
    expect([col(), col(1)]).toEqual(['becda', '41325']);
    sh.GetUndoManager().Undo();
    expect(col()).toBe('edcba');
    SortByColor(v, launch(), BackgroundColor, '');
    expect(col()).toBe('dabec');
    SortByColor(v, launch(), TextColor, '#0000ff');
    expect(col()).toBe('acdbe');
  });

  it('is kept in ODS and XLSX files', async () => {
    for (const [eMode, aColor, aRows] of [[BackgroundColor, '#ff0000', [1, 3]], [TextColor, '#0000ff', [3, 5]], [BackgroundColor, '', [2, 5]], [TextColor, '', [1, 2, 4]]] as const) {
      const { sh, v, launch } = filtered();
      FilterByColor(v, launch(), eMode, aColor);
      for (const r of [ImportFODS(ExportFODS(sh)), await ImportXLSX(await ExportXLSX(sh))]) {
        const doc = r.doc.GetDocument();
        expect(r.lost).toEqual([]);
        expect(shown(doc)).toEqual(aRows);
        const view = new ScTabViewShell(r.doc, () => new ScInputOptions());
        expect(LaunchAutoFilterMenu(view.GetViewData(), 0, 0)!.mpActiveColor).toEqual({ eMode, aColor });
        // filtering again gives the same rows
        doc.Query(0, doc.GetAnonymousDBData(0)!.GetQueryParam(), true);
        expect(shown(doc)).toEqual(aRows);
      }
    }
  });
});

describe('Colour filters in files', () => {
  it('ODS (testAutofilterColorsODF)', async () => {
    const r = await ImportODS(bytes('ods/autofilter-colors.ods'));
    expect(r.lost).toEqual([]);
    const aConditions = [...ExportFODS(r.doc).matchAll(/<table:filter-condition loext:data-type="([\w-]+)" table:value="([^"]*)"/g)].map((m) => [m[1], m[2]]);
    expect(aConditions).toEqual([['background-color', '#e8f2a1'], ['text-color', '#3465a4'], ['background-color', 'transparent'], ['text-color', 'window-font-color']]);
  });

  it('XLSX (testAutofilterColorsOOXML)', async () => {
    for (const [f, aColor, nCell] of [['autofilter-colors', 'FFFFD7D7', 1], ['autofilter-colors-fg', 'FF3465A4', 0]] as const) {
      const r = await ImportXLSX(bytes(`xlsx/${f}.xlsx`));
      expect(r.lost).not.toContain('Filtering by colour');
      const doc = r.doc.GetDocument();
      const aHidden = Array.from({ length: 11 }, (_, i) => doc.RowHidden(i, 0));
      const pData = [...doc.GetDBCollection().getNamedDBs()][0]!;
      // the filter gives the rows Excel's file has hidden
      doc.Query(0, pData.GetQueryParam(), true);
      expect(Array.from({ length: 11 }, (_, i) => doc.RowHidden(i, 0))).toEqual(aHidden);
      expect(aHidden).toContain(true);

      const z = await readZip(await ExportXLSX(r.doc)), part = (n: string) => new TextDecoder().decode(z.get(n)!);
      const m = /<colorFilter cellColor="(\d)" dxfId="(\d+)"\/>/.exec(part('xl/tables/table1.xml'))!;
      expect(Number(m[1])).toBe(nCell);
      const aDxfs = part('xl/styles.xml').match(/<dxf>.*?<\/dxf>/g)!;
      expect(aDxfs[Number(m[2])]).toContain(`<fgColor rgb="${aColor}"/>`);
    }
  });
});
