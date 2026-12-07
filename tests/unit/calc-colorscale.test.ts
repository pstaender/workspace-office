// Colour scales, data bars, icon sets and date conditions (colorscale.ts, ScCondDateFormatEntry)
// and their results in FillInfo.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ExportXLSX } from '../../src/lo/sc/source/filter/excel/xestream.ts';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScRangeList } from '../../src/lo/sc/inc/rangelst.ts';
import { ScTableInfo } from '../../src/lo/sc/inc/fillinfo.ts';
import { FillInfo } from '../../src/lo/sc/source/core/data/fillinfo.ts';
import { ScCondDateFormatEntry, ScCondFormatDateType, ScConditionMode, ScConditionalFormat } from '../../src/lo/sc/source/core/data/conditio.ts';
import {
  ScAxisPosition, ScColorScaleEntry, ScColorScaleEntryType as E, ScColorScaleFormat, ScDataBarFormat, ScDataBarFormatData, ScIconSetFormat, ScIconSetFormatData,
  ScIconSetType,
} from '../../src/lo/sc/source/core/data/colorscale.ts';
import { ScDocFunc } from '../../src/lo/sc/source/ui/docshell/docfunc.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import type { ScFormatEntry } from '../../src/lo/sc/source/core/data/conditio.ts';

/** A1:A11 holds 0 to 10 (or the given values); the entry is the only one of a format on them. */
function setup(pEntry: (doc: ScDocument) => ScFormatEntry, values = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
  const sh = new ScDocShell();
  const doc = sh.GetDocument();
  values.forEach((v, r) => doc.SetValue(new ScAddress(0, r, 0), v));
  const pFormat = new ScConditionalFormat(0, doc);
  pFormat.AddEntry(pEntry(doc));
  new ScDocFunc(sh).ReplaceConditionalFormat(0, pFormat, 0, new ScRangeList(new ScRange(0, 0, 0, 0, values.length - 1, 0)));
  const data = (r: number) => [...doc.GetCondFormList(0)!][0]!.GetData(doc.GetRefCellValue(new ScAddress(0, r, 0)), new ScAddress(0, r, 0));
  return { sh, doc, data };
}

describe('colour scales', () => {
  const scale = (doc: ScDocument, mid?: ScColorScaleEntry) => {
    const f = new ScColorScaleFormat(doc);
    f.AddEntry(new ScColorScaleEntry(0, '#ff0000', E.COLORSCALE_MIN));
    if (mid) f.AddEntry(mid);
    f.AddEntry(new ScColorScaleEntry(0, '#00ff00', E.COLORSCALE_MAX));
    return f;
  };
  test('two colours: the value is placed between the minimum and the maximum', () => {
    const { data } = setup((doc) => scale(doc));
    expect([0, 5, 10].map((r) => data(r).mxColorScale)).toEqual(['#ff0000', '#807f00', '#00ff00']);
  });
  test('three colours with a percentile in the middle', () => {
    const { data } = setup((doc) => scale(doc, new ScColorScaleEntry(50, '#ffff00', E.COLORSCALE_PERCENTILE)));
    expect([0, 5, 10].map((r) => data(r).mxColorScale)).toEqual(['#ff0000', '#ffff00', '#00ff00']);
    expect(data(2).mxColorScale).toBe('#ff6600');
  });
  test('a text cell gets no colour; FillInfo gives the colour to the cell', () => {
    const { doc, data } = setup((doc) => scale(doc));
    doc.SetString(0, 3, 0, 'x');
    expect(data(3).mxColorScale).toBeNull();
    const aInfo = new ScTableInfo(0, 10);
    FillInfo(doc, aInfo, 0, 0, 1, 10, 0, 1, 1, false, false);
    expect(aInfo.mpRowInfo[1]!.cellInfo(0).mxColorScale).toBe('#ff0000');
    expect(aInfo.mpRowInfo[11]!.cellInfo(0).mxColorScale).toBe('#00ff00');
    expect(aInfo.mpRowInfo[4]!.cellInfo(0).mxColorScale).toBeNull();
  });
});

describe('data bars', () => {
  const bar = (doc: ScDocument, eLower: E, eUpper: E, eAxis: ScAxisPosition = ScAxisPosition.AUTOMATIC) => {
    const f = new ScDataBarFormat(doc);
    const d = new ScDataBarFormatData();
    d.maPositiveColor = '#2a6099';
    d.meAxisPosition = eAxis;
    d.mpLowerLimit = new ScColorScaleEntry(0, '#000000', eLower);
    d.mpUpperLimit = new ScColorScaleEntry(0, '#000000', eUpper);
    f.SetDataBarData(d);
    return f;
  };
  test('the bar is as long as the value between the limits', () => {
    const { data } = setup((doc) => bar(doc, E.COLORSCALE_MIN, E.COLORSCALE_MAX));
    expect([0, 5, 10].map((r) => data(r).pDataBar!.mnLength)).toEqual([0, 50, 100]);
    expect(data(5).pDataBar).toMatchObject({ mnZero: 0, maColor: '#2a6099', mbGradient: true, mbShowValue: true });
  });
  test('negative values go left of the axis, in red', () => {
    const { data } = setup((doc) => bar(doc, E.COLORSCALE_AUTO, E.COLORSCALE_AUTO), [-10, -5, 0, 5, 10]);
    expect(data(1).pDataBar).toMatchObject({ mnZero: 50, mnLength: -50, maColor: '#ff0000' });
    expect(data(4).pDataBar).toMatchObject({ mnZero: 50, mnLength: 100, maColor: '#2a6099' });
  });
  test('the axis in the middle', () => {
    const { data } = setup((doc) => bar(doc, E.COLORSCALE_MIN, E.COLORSCALE_MAX, ScAxisPosition.MIDDLE), [-10, -5, 0, 5, 20]);
    expect([0, 1, 3, 4].map((r) => data(r).pDataBar!.mnLength)).toEqual([-50, -25, 25, 100]);
  });
});

describe('icon sets', () => {
  const icons = (doc: ScDocument, bReverse = false) => {
    const f = new ScIconSetFormat(doc);
    const d = new ScIconSetFormatData(ScIconSetType.IconSet_3Arrows);
    d.mbReverse = bReverse;
    for (const n of [0, 33, 67]) d.m_Entries.push(new ScColorScaleEntry(n, '#000000', E.COLORSCALE_PERCENT));
    f.SetIconSetData(d);
    return f;
  };
  test('the icon of the highest threshold the value reaches', () => {
    const { doc, data } = setup((doc) => icons(doc));
    expect([0, 3, 4, 7, 10].map((r) => data(r).pIconSet!.nIconIndex)).toEqual([0, 0, 1, 2, 2]);
    expect(data(10).pIconSet).toMatchObject({ eIconSetType: ScIconSetType.IconSet_3Arrows, mbShowValue: true, mnHeight: 200 });
    expect(ScIconSetFormat.getIconName(ScIconSetType.IconSet_3Arrows, 2)).toBe('sc/res/icon-set-colorarrows-up.png');
    expect(ScIconSetFormat.getIconSetName(ScIconSetType.IconSet_5Ratings)).toBe('5Rating');
    void doc;
  });
  test('reversed', () => {
    const { data } = setup((doc) => icons(doc, true));
    expect([0, 10].map((r) => data(r).pIconSet!.nIconIndex)).toEqual([2, 0]);
  });
  test('a copy keeps the entries', () => {
    const { doc } = setup((doc) => icons(doc));
    const pCopy = [...doc.GetCondFormList(0)!][0]!.Clone();
    const e = pCopy.GetEntry(0) as ScIconSetFormat;
    expect(e.size()).toBe(3);
    expect(e.IsEqual([...doc.GetCondFormList(0)!][0]!.GetEntry(0)!, false)).toBe(true);
    expect(e.GetIconSetInfo(new ScAddress(0, 10, 0))!.nIconIndex).toBe(2);
  });
});

describe('date conditions', () => {
  // Sunday, 6 December 2026
  const serial = (y: number, m: number, d: number) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5;
  const dates = [serial(2026, 12, 6), serial(2026, 12, 5), serial(2026, 12, 7), serial(2026, 12, 12), serial(2026, 12, 13), serial(2026, 11, 30), serial(2026, 11, 29), serial(2025, 6, 1)];
  const check = (eType: ScCondFormatDateType) => {
    const { doc, data } = setup((doc) => {
      const e = new ScCondDateFormatEntry(doc);
      e.SetDateType(eType);
      e.SetStyleName('Good');
      return e;
    }, dates);
    doc.SetCalcNow(new Date(2026, 11, 6, 12));
    return dates.map((_, r) => data(r).aStyleName === 'Good');
  };
  test.each([
    [ScCondFormatDateType.TODAY, [true, false, false, false, false, false, false, false]],
    [ScCondFormatDateType.YESTERDAY, [false, true, false, false, false, false, false, false]],
    [ScCondFormatDateType.TOMORROW, [false, false, true, false, false, false, false, false]],
    [ScCondFormatDateType.LAST7DAYS, [true, true, false, false, false, true, false, false]],
    [ScCondFormatDateType.THISWEEK, [true, false, true, true, false, false, false, false]],
    [ScCondFormatDateType.LASTWEEK, [false, true, false, false, false, true, true, false]],
    [ScCondFormatDateType.NEXTWEEK, [false, false, false, false, true, false, false, false]],
    [ScCondFormatDateType.THISMONTH, [true, true, true, true, true, false, false, false]],
    [ScCondFormatDateType.LASTMONTH, [false, false, false, false, false, true, true, false]],
    [ScCondFormatDateType.LASTYEAR, [false, false, false, false, false, false, false, true]],
    [ScCondFormatDateType.THISYEAR, [true, true, true, true, true, true, true, false]],
  ])('type %i', (eType, expected) => {
    expect(check(eType)).toEqual(expected);
  });
  test('GetCellStyle', () => {
    const { doc } = setup((doc) => { const e = new ScCondDateFormatEntry(doc); e.SetStyleName('Bad'); return e; }, dates);
    doc.SetCalcNow(new Date(2026, 11, 6, 12));
    expect(doc.GetCondResult(0, 0, 0)).toBe('Bad');
    expect(doc.GetCondResult(0, 1, 0)).toBe('');
    void ScConditionMode;
  });
});

// sc/qa/unit/cond_format.cxx: testDataBar_Impl, testColorScale2Entry_Impl, testColorScale3Entry_Impl
describe('files (cond_format.cxx)', () => {
  const UP = 'upstream/core/sc/qa/unit/data';
  type Doc = ScDocument;
  const find = (doc: Doc, nTab: number, r: ScRange) => [...doc.GetCondFormList(nTab)!].find((f) => f.GetRange().Combine().equals(r));
  const testDataBar_Impl = (doc: Doc) => {
    const aData: [ScRange, number, number, number][] = [
      [new ScRange(1, 2, 0, 1, 5, 0), E.COLORSCALE_AUTO, E.COLORSCALE_AUTO, ScAxisPosition.AUTOMATIC],
      [new ScRange(3, 2, 0, 3, 5, 0), E.COLORSCALE_MIN, E.COLORSCALE_MAX, ScAxisPosition.AUTOMATIC],
      [new ScRange(5, 2, 0, 5, 5, 0), E.COLORSCALE_PERCENTILE, E.COLORSCALE_PERCENT, ScAxisPosition.AUTOMATIC],
      [new ScRange(7, 2, 0, 7, 5, 0), E.COLORSCALE_VALUE, E.COLORSCALE_FORMULA, ScAxisPosition.AUTOMATIC],
      [new ScRange(1, 9, 0, 1, 12, 0), E.COLORSCALE_AUTO, E.COLORSCALE_AUTO, ScAxisPosition.MIDDLE],
    ];
    for (const [r, eLower, eUpper, eAxis] of aData) {
      const f = find(doc, 0, r)!;
      expect(f.size()).toBe(1);
      const d = (f.GetEntry(0) as ScDataBarFormat).GetDataBarData();
      expect([d.mpLowerLimit.GetType(), d.mpUpperLimit.GetType(), d.meAxisPosition]).toEqual([eLower, eUpper, eAxis]);
    }
  };
  const testColorScale_Impl = (doc: Doc) => {
    const a2: [ScRange, number[]][] = [
      [new ScRange(1, 2, 0, 1, 5, 0), [E.COLORSCALE_MIN, E.COLORSCALE_MAX]],
      [new ScRange(3, 2, 0, 3, 5, 0), [E.COLORSCALE_PERCENTILE, E.COLORSCALE_PERCENT]],
      [new ScRange(5, 2, 0, 5, 5, 0), [E.COLORSCALE_VALUE, E.COLORSCALE_FORMULA]],
      [new ScRange(1, 1, 1, 1, 6, 1), [E.COLORSCALE_MIN, E.COLORSCALE_PERCENTILE, E.COLORSCALE_MAX]],
      [new ScRange(3, 1, 1, 3, 6, 1), [E.COLORSCALE_PERCENTILE, E.COLORSCALE_VALUE, E.COLORSCALE_PERCENT]],
      [new ScRange(5, 1, 1, 5, 6, 1), [E.COLORSCALE_VALUE, E.COLORSCALE_VALUE, E.COLORSCALE_FORMULA]],
    ];
    for (const [r, types] of a2) {
      const f = find(doc, r.aStart.Tab(), r)!;
      expect(f.size()).toBe(1);
      expect([...(f.GetEntry(0) as ScColorScaleFormat)].map((e) => e.GetType())).toEqual(types);
    }
  };
  const ods = async (f: string) => (await ImportODS(new Uint8Array(readFileSync(`${UP}/ods/${f}`)))).doc;
  const odsAgain = async (f: string) => (await ImportODS(await ExportODS(await ods(f)))).doc;

  test('testDataBarODS, testDataBarExportODS', async () => {
    testDataBar_Impl((await ods('databar.ods')).GetDocument());
    testDataBar_Impl((await odsAgain('databar.ods')).GetDocument());
  });
  test('testColorScaleODS, testColorScaleExportODS', async () => {
    const sh = await ods('colorscale.ods');
    testColorScale_Impl(sh.GetDocument());
    testColorScale_Impl((await odsAgain('colorscale.ods')).GetDocument());
    // the colours are painted: the minimum and maximum of B3:B6
    const doc = sh.GetDocument();
    const aInfo = new ScTableInfo(0, 6);
    FillInfo(doc, aInfo, 0, 0, 2, 6, 0, 1, 1, false, false);
    const colors = [3, 4, 5, 6].map((r) => aInfo.mpRowInfo[r]!.cellInfo(1).mxColorScale);
    expect(colors.every((c) => c !== null)).toBe(true);
  });
  const xlsx = async (f: string) => { const r = await ImportXLSX(new Uint8Array(readFileSync(`${UP}/xlsx/${f}`))); expect(r.lost).toEqual([]); return r.doc; };
  const xlsxAgain = async (f: string) => (await ImportXLSX(await ExportXLSX(await xlsx(f)))).doc;
  const entry = (doc: Doc, c: number, r: number, t = 0) => doc.GetCondFormat(c, r, t)!.GetEntry(0)!;
  const rgb = (r: number, g: number, b: number) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;

  test('testDataBarXLSX, testDataBarExportXLSX', async () => {
    testDataBar_Impl((await xlsx('databar.xlsx')).GetDocument());
    testDataBar_Impl((await xlsxAgain('databar.xlsx')).GetDocument());
  });
  test('testColorScaleXLSX, testColorScaleExportXLSX', async () => {
    testColorScale_Impl((await xlsx('colorscale.xlsx')).GetDocument());
    testColorScale_Impl((await xlsxAgain('colorscale.xlsx')).GetDocument());
  });
  test('testTdf162948 (XLSX and ODS)', async () => {
    const verify = (doc: Doc) => {
      expect(doc.GetCondFormList(0)!.size()).toBe(2);
      const idx = (c: number, r: number) => (doc.GetCondFormat(c, r, 0)!.GetEntry(0) as ScIconSetFormat).GetIconSetInfo(new ScAddress(c, r, 0))!.nIconIndex;
      expect([0, 1, 2, 3].map((r) => idx(0, r))).toEqual([1, 1, 1, 1]);
      expect([0, 1, 2, 3].map((r) => idx(1, r))).toEqual([2, 1, 1, 1]);
    };
    const sh = await xlsx('tdf162948.xlsx');
    verify(sh.GetDocument());
    verify((await xlsxAgain('tdf162948.xlsx')).GetDocument());
    verify((await ImportODS(await ExportODS(sh))).doc.GetDocument());
  });
  test('date conditions in XLSX', async () => {
    const sh = await xlsx('databar.xlsx');
    const doc = sh.GetDocument();
    const f = new ScConditionalFormat(0, doc);
    const l = new ScRangeList(); l.push_back(new ScRange(0, 20, 0, 0, 22, 0)); f.SetRange(l);
    const d = new ScCondDateFormatEntry(doc); d.SetDateType(ScCondFormatDateType.LAST7DAYS); d.SetStyleName('Accent'); f.AddEntry(d);
    const d2 = new ScCondDateFormatEntry(doc); d2.SetDateType(ScCondFormatDateType.NEXTYEAR); f.AddEntry(d2); // not in OOXML
    doc.AddCondFormatData([new ScRange(0, 20, 0, 0, 22, 0)], 0, doc.AddCondFormat(f, 0));
    const xml = new TextDecoder().decode((await readZip(await ExportXLSX(sh))).get('xl/worksheets/sheet1.xml')!);
    expect(xml).toMatch(/<cfRule type="timePeriod" priority="\d+" timePeriod="last7Days" dxfId="\d+"><\/cfRule>/);
    expect(xml).toContain('<cfvo type="formula" val="3*A1+2"></cfvo>');
    expect(xml).toContain('<x14:dataBar minLength="10" maxLength="90" axisPosition="middle" gradient="true">');
    const again = (await ImportXLSX(await ExportXLSX(sh))).doc.GetDocument();
    const e = again.GetCondFormat(0, 20, 0)!;
    expect(e.size()).toBe(1);
    // the style comes back as the dxf's style
    expect([(e.GetEntry(0) as ScCondDateFormatEntry).GetDateType(), (e.GetEntry(0) as ScCondDateFormatEntry).GetStyleName()]).toEqual([ScCondFormatDateType.LAST7DAYS, 'ConditionalStyle_1']);
  });
  test('testCondFormatThemeColorXLSX', async () => {
    const doc = (await xlsx('condformat_theme_color.xlsx')).GetDocument();
    const d = (entry(doc, 0, 0) as ScDataBarFormat).GetDataBarData();
    expect(d.maPositiveColor).toBe(rgb(157, 195, 230));
    expect(d.mxNegativeColor).toBe('#ff0000');
    expect(doc.GetCondFormList(1)!.size()).toBe(1);
    const cs = entry(doc, 0, 0, 1) as ScColorScaleFormat;
    expect([cs.GetEntry(0)!.GetColor(), cs.GetEntry(1)!.GetColor()]).toEqual([rgb(255, 230, 153), rgb(157, 195, 230)]);
  });
  test('testCondFormatThemeColor2XLSX', async () => {
    const d = (entry((await xlsx('cond_format_theme_color2.xlsx')).GetDocument(), 5, 5) as ScDataBarFormat).GetDataBarData();
    expect([d.maPositiveColor, d.mxNegativeColor, d.maAxisColor]).toEqual([rgb(99, 142, 198), rgb(217, 217, 217), rgb(197, 90, 17)]);
  });
  test('testCondFormatThemeColor3XLSX', async () => {
    const doc = (await xlsx('cond_format_theme_color3.xlsx')).GetDocument();
    const cs = entry(doc, 1, 3) as ScColorScaleFormat;
    expect([cs.GetEntry(0)!.GetColor(), cs.GetEntry(1)!.GetColor()]).toEqual([rgb(175, 171, 171), rgb(51, 63, 80)]);
    const pos = (c: number) => (entry(doc, c, 3) as ScDataBarFormat).GetDataBarData().maPositiveColor;
    expect([pos(3), pos(5), pos(7), pos(9)]).toEqual([rgb(59, 56, 56), rgb(173, 185, 202), rgb(89, 89, 89), rgb(217, 217, 217)]);
  });
  test('testCondFormatImportDataBar (condformat_databar.xlsx)', async () => {
    const d = (entry((await xlsx('condformat_databar.xlsx')).GetDocument(), 0, 0) as ScDataBarFormat).GetDataBarData();
    expect([d.mpLowerLimit.GetType(), d.mpUpperLimit.GetType(), d.mpLowerLimit.GetValue(), d.mpUpperLimit.GetValue()]).toEqual([E.COLORSCALE_VALUE, E.COLORSCALE_VALUE, 0, 1]);
  });
  test('testComplexIconSetsXLSX', async () => {
    const verify = (doc: Doc) => {
      expect(doc.GetCondFormList(0)!.size()).toBe(3);
      const type = (c: number) => (entry(doc, c, 1) as ScIconSetFormat).GetIconSetData().eIconSetType;
      expect([type(1), type(3), type(5)]).toEqual([ScIconSetType.IconSet_3Triangles, ScIconSetType.IconSet_3Stars, ScIconSetType.IconSet_5Boxes]);
      expect(doc.GetCondFormList(1)!.size()).toBe(2);
      const custom = (c: number, r: number) => {
        const p = (doc.GetCondFormat(c, r, 1)!.GetEntry(0) as ScIconSetFormat).GetIconSetInfo(new ScAddress(c, r, 1));
        return p ? [p.eIconSetType, p.nIconIndex] : -1;
      };
      expect([custom(1, 1), custom(1, 2), custom(1, 3), custom(1, 4), custom(1, 5), custom(3, 1), custom(3, 2), custom(3, 3)]).toEqual([
        [ScIconSetType.IconSet_3ArrowsGray, 0], -1, [ScIconSetType.IconSet_3Arrows, 1], -1, [ScIconSetType.IconSet_3Arrows, 2],
        [ScIconSetType.IconSet_4RedToBlack, 3], [ScIconSetType.IconSet_3TrafficLights1, 1], [ScIconSetType.IconSet_3Arrows, 2],
      ]);
    };
    verify((await xlsx('complex_icon_set.xlsx')).GetDocument());
    verify((await xlsxAgain('complex_icon_set.xlsx')).GetDocument());
  });
  test('testTdf64401, testTdf101104', async () => {
    const doc = (await ods('tdf64401.ods')).GetDocument();
    const p = entry(doc, 0, 0) as ScIconSetFormat;
    expect([...Array(10).keys()].map((i) => p.GetIconSetInfo(new ScAddress(0, i, 0))!.nIconIndex)).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2, 2]);
    const d2 = (await ods('tdf101104.ods')).GetDocument();
    const q = entry(d2, 1, 1) as ScIconSetFormat;
    expect([...Array(9).keys()].map((i) => q.GetIconSetInfo(new ScAddress(1, i + 1, 0))!.nIconIndex)).toEqual(Array(9).fill(2));
  });
  test('the ODS of the entries', async () => {
    const xml = new TextDecoder().decode((await readZip(await ExportODS(await ods('databar.ods')))).get('content.xml')!);
    expect(xml).toContain('<calcext:data-bar calcext:max-length="100" calcext:negative-color="#ff0000" calcext:positive-color="#0000ff" calcext:axis-color="#000000"><calcext:formatting-entry calcext:value="0" calcext:type="auto-minimum"/><calcext:formatting-entry calcext:value="0" calcext:type="auto-maximum"/></calcext:data-bar>');
  });
});
