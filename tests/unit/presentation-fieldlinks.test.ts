import { describe, expect, test } from 'vitest';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { CH_FEATURE } from '../../src/lo/editeng/source/items/flditem.ts';
import { NumberingType } from '../../src/lo/i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { SdStyleSheetPool } from '../../src/lo/sd/source/core/stlpool.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';

// a slide number field inside a link, next to numbered paragraphs
const rule = SdStyleSheetPool.GetStandardNumRule().map((f) => ({ ...f, nNumType: NumberingType.ARABIC, sSuffix: '.', cBullet: '' }));
const PARAS: OutlinerParagraph[] = [
  { aText: `see ${CH_FEATURE} now`, nDepth: -1, maCharAttribs: [
    { nStart: 0, nEnd: 4, aItems: { EE_FEATURE_URLFIELD: 'https://example.org/' } },
    { nStart: 4, nEnd: 5, aItems: { EE_FEATURE_FIELD: { eKind: 'page' } } },
    { nStart: 6, nEnd: 9, aItems: { EE_CHAR_WEIGHT: true } }] },
  { aText: 'one', nDepth: 0, maParaAttribs: { EE_PARA_NUMBULLET: rule } },
  { aText: 'two', nDepth: 0, maParaAttribs: { EE_PARA_NUMBULLET: rule } },
];
function make() {
  const sh = new DrawDocShell(), d = sh.GetDoc();
  for (const p of [d.GetSdPage(0, PageKind.Standard)!, d.GetMasterSdPage(0, PageKind.Standard)!]) {
    const o = new SdrObject(SdrObjKind.Text, new Rectangle(1000, 9000, 20000, 12000));
    o.SetOutlinerParaObject(new OutlinerParaObject(PARAS, OutlinerMode.TextObject));
    p.InsertObject(o);
  }
  return sh;
}
const boxes = (sh: DrawDocShell) => {
  const p = sh.GetDoc().GetSdPage(0, PageKind.Standard)!;
  return [p, p.TRG_GetMasterPage()].map((q) => [...q].find((o) => q.GetPresObjKind(o) === PresObjKind.NONE)!.GetOutlinerParaObject()!.GetParagraphs());
};

describe('fields, links and lists together, on a slide and on its master', () => {
  test('ODP', async () => {
    const { doc, lost } = await ImportODP(await ExportODP(make()));
    expect(lost).toEqual([]);
    for (const b of boxes(doc)) expect(b).toEqual(PARAS);
  });
  test('PPTX', async () => {
    const { doc, lost } = await ImportPPTX(await ExportPPTX(make()));
    expect(lost).toEqual([]);
    for (const b of boxes(doc)) {
      expect(b.map((p) => p.aText)).toEqual(PARAS.map((p) => p.aText));
      expect(b[0]!.maCharAttribs!.map((a) => [a.nStart, a.nEnd, a.aItems.EE_FEATURE_URLFIELD, a.aItems.EE_FEATURE_FIELD])).toEqual(
        expect.arrayContaining([[0, 4, 'https://example.org/', undefined], [4, 5, undefined, { eKind: 'page' }]]));
      expect(b[1]!.maParaAttribs!.EE_PARA_NUMBULLET![0]!.nNumType).toBe(NumberingType.ARABIC);
    }
  });
});
