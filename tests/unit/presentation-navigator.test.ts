// The Navigator's tree of slides and objects (SdPageObjsTLV's Fill and GetObjectName).
import { describe, expect, test } from 'vitest';
import { PageKind } from '../../src/lo/sd/inc/pres.ts';
import { Fill, type SdObjectEntry } from '../../src/lo/sd/source/ui/dlg/sdtreelb.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { SdrObjGroup } from '../../src/lo/svx/source/svdraw/svdogrp.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';

const make = (k: SdrObjKind, sName = '', sText = '') => {
  const o = new SdrObject(k, new Rectangle(0, 0, 100, 100));
  o.SetName(sName);
  if (sText) o.SetOutlinerParaObject(new OutlinerParaObject([{ aText: sText, nDepth: -1 }]));
  return o;
};
const names = (l: readonly SdObjectEntry[]): unknown[] => l.map((e) => (e.aChildren.length ? [e.aName, names(e.aChildren)] : e.aName));

describe('the tree of slides and objects', () => {
  const doc = new DrawDocShell().GetDoc(), page = doc.GetSdPage(0, PageKind.Standard)!;
  while (page.GetObjCount()) page.RemoveObject(0);
  const rect = make(SdrObjKind.CustomShape);
  rect.mpShape = { m_sType: 'rectangle', m_aFill: null, m_aLine: null };
  page.InsertObject(make(SdrObjKind.TitleText, '', 'A rather long title'));
  page.InsertObject(make(SdrObjKind.OutlineText, '', 'text'));
  page.InsertObject(rect);
  page.InsertObject(make(SdrObjKind.Text, 'Note', 'named'));
  const group = new SdrObjGroup([make(SdrObjKind.Text, 'Inner'), make(SdrObjKind.Text, '', 'short')]);
  group.SetName('Group');
  page.InsertObject(group);

  test('all shapes, with names made for those without one', () => {
    const [p] = Fill(doc, PageKind.Standard, true, false);
    expect([p!.aName, p!.bExcluded]).toEqual(['Slide 1', false]);
    expect(names(p!.aChildren)).toEqual([
      "Shape 1 (Title text 'A rather...')", 'Shape 2 (Outline Text)', 'Shape 3 (Custom Shape: rectangle)', 'Note',
      ['Group', ['Inner', "Shape 2 (Text Frame 'short')"]],
    ]);
  });
  test('only the named shapes, front to back; their places stay those on the slide', () => {
    page.SetExcluded(true);
    const [p] = Fill(doc, PageKind.Standard, false, true);
    expect(p!.bExcluded).toBe(true);
    expect(names(p!.aChildren)).toEqual([['Group', ['Inner']], 'Note']);
    expect(p!.aChildren.map((e) => e.nOrdNum)).toEqual([4, 3]);
  });
  test('the notes pages have their own objects', () => {
    const l = Fill(doc, PageKind.Notes, true, false);
    expect(l).toHaveLength(1);
    expect(l[0]!.aName).toBe('Slide 1 (Notes)');
  });
});
