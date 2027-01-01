// Edit > Fields, Tools > Sort on paragraphs, Tools > Calculate, Convert Field to Text.
import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { InsertField, SwFieldTypesEnum } from '../../src/lo/sw/source/uibase/fldui/fldmgr.ts';
import { SwGetSetExpType } from '../../src/lo/sw/source/core/fields/expfld.ts';
import { SwSortDirection, SwSortOrder } from '../../src/lo/sw/source/core/doc/docsort.ts';
import type { SwTextNode } from '../../src/lo/sw/inc/ndtxt.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
const shell = () => new SwWrtShell(new SwDoc(), mono);
const paras = (sh: SwWrtShell) => { const out: SwTextNode[] = []; const nodes = sh.m_pDoc.GetNodes(); for (let n: SwTextNode | null = nodes.FirstTextNode(); n; n = nodes.GoNext(n.GetIndex())) out.push(n); return out; };
const texts = (sh: SwWrtShell) => paras(sh).map((n) => n.GetText());
const write = (sh: SwWrtShell, a: string[]) => a.forEach((s, i) => { if (i) sh.SplitNode(); sh.Insert(s); });
const key = (nColumnId = 1, bIsNumeric = false, eSortOrder: 0 | 1 = SwSortOrder.Ascending) => ({ nColumnId, bIsNumeric, eSortOrder });
const opt = (...aKeys: ReturnType<typeof key>[]) => ({ aKeys, eDirection: SwSortDirection.Rows, bIgnoreCase: true, nLanguage: 'en-US' });

describe('sorting paragraphs', () => {
  it('sorts alphabetically, keeps attributes with their paragraph, and undoes', () => {
    const sh = shell();
    write(sh, ['pear', 'Apple', 'fig']);
    paras(sh)[0]!.m_aSet = { ...paras(sh)[0]!.m_aSet, RES_PARATR_ADJUST: 'right' } as never;
    sh.SelAll();
    expect(sh.Sort(opt(key()))).toBe(true);
    expect(texts(sh)).toEqual(['Apple', 'fig', 'pear']);
    expect(paras(sh)[2]!.GetAttr('RES_PARATR_ADJUST')).toBe('right');
    sh.Undo();
    expect(texts(sh)).toEqual(['pear', 'Apple', 'fig']);
    sh.Redo();
    expect(texts(sh)).toEqual(['Apple', 'fig', 'pear']);
  });
  it('sorts by columns, as numbers, descending, with a second key; missing and empty columns come as empty', () => {
    const sh = shell();
    write(sh, ['b\t10', 'a\t9', 'c\t10', 'd', 'e\t']);
    sh.SelAll();
    sh.Sort(opt(key(2, true, SwSortOrder.Descending), key(1, false, SwSortOrder.Descending)));
    expect(texts(sh)).toEqual(['c\t10', 'b\t10', 'a\t9', 'e\t', 'd']);
  });
  it('sorts only the paragraphs selected and refuses while changes are tracked', () => {
    const sh = shell();
    write(sh, ['z', 'c', 'b', 'a']);
    const p = paras(sh);
    sh.m_pCursor.GetPoint().Assign(p[1]!, 0);
    sh.m_pCursor.GetMark().Assign(p[1]!, 0);
    sh.m_pCursor.GetPoint().Assign(p[2]!, 1);
    sh.Sort(opt(key()));
    expect(texts(sh)).toEqual(['z', 'b', 'c', 'a']);
    sh.SetRedlineOn(true);
    sh.SelAll();
    expect(sh.Sort(opt(key()))).toBe(false);
    expect(texts(sh)).toEqual(['z', 'b', 'c', 'a']);
  });
});

describe('editing fields', () => {
  const setVar = (sh: SwWrtShell, name: string, value: string) => InsertField(sh, { m_nTypeId: SwFieldTypesEnum.Set, m_nSubType: SwGetSetExpType.Expr, m_sPar1: name, m_sPar2: value });
  it('replaces the field at the cursor as one undo step and moves between fields of a type', () => {
    const sh = shell();
    setVar(sh, 'x', '2');
    sh.Insert(' ');
    InsertField(sh, { m_nTypeId: SwFieldTypesEnum.Formel, m_nSubType: SwGetSetExpType.Formula, m_sPar1: '', m_sPar2: 'x*3' });
    sh.SplitNode();
    sh.InsertField('Date');
    sh.InsertField('PageNumber');
    setVar(sh, 'x', '5');
    sh.SttDoc();
    expect(sh.GetCurField()).toMatchObject({ type: 'SetExp', formula: '2' });
    expect(sh.GoNextPrevField(false, false)).toBe(false);
    InsertField(sh, { m_nTypeId: SwFieldTypesEnum.Set, m_nSubType: SwGetSetExpType.Expr, m_sPar1: 'x', m_sPar2: '4' }, sh.GetCurField());
    const n = paras(sh)[0]!;
    expect(texts(sh)).toEqual(['\u0001 \u0001', '\u0001\u0001\u0001']);
    expect(sh.ExpandFieldAt(n, 2)).toBe('12');
    expect(sh.GoNextPrevField(true)).toBe(true);
    expect(sh.GetCurField()).toMatchObject({ type: 'SetExp', formula: '5' });
    expect(sh.GoNextPrevField(true)).toBe(false);
    expect(sh.GoNextPrevField(false)).toBe(true);
    sh.Undo();
    expect(sh.ExpandFieldAt(paras(sh)[0]!, 2)).toBe('6');
  });
  it('changing nothing makes no undo step; a number range keeps the number references find it by', () => {
    const sh = shell();
    sh.InsertFormatField({ type: 'Sequence', name: 'Figure', seqNo: 7 });
    sh.SttDoc();
    const f = sh.GetCurField()!;
    sh.UpdateCurField({ ...f });
    sh.SttDoc();
    InsertField(sh, { m_nTypeId: SwFieldTypesEnum.Sequence, m_nSubType: 0, m_sPar1: 'Figure', m_sPar2: 'Figure+1', m_nNumType: 2 }, f);
    expect(sh.GetCurField()).toMatchObject({ seqNo: 7, numType: 2 });
    sh.Undo();
    expect(sh.GetCurField() ?? paras(sh)[0]!.m_aHints[0]!.aAttrs.RES_TXTATR_FIELD).toEqual(f);
    sh.Undo();
    expect(texts(sh)).toEqual(['']);
  });
  it('converts a field to the text it shows, with its formatting', () => {
    const sh = shell();
    sh.Insert('a');
    sh.InsertField('PageNumber');
    sh.Insert('b');
    const n = paras(sh)[0]!;
    sh.SelectRange(n, 1, 2);
    sh.SetCharAttr({ RES_CHRATR_WEIGHT: true });
    sh.SelectRange(n, 1, 2);
    sh.ConvertOneFieldToText();
    expect(texts(sh)).toEqual(['a1b']);
    expect([0, 1, 2].map((i) => paras(sh)[0]!.GetCharAttrAt('RES_CHRATR_WEIGHT', i))).toEqual([false, true, false]);
    sh.Undo();
    expect(texts(sh)).toEqual(['a\u0001b']);
  });
});

describe('calculating the selection', () => {
  it('evaluates formulas, functions, variables and fields', () => {
    const sh = shell();
    InsertField(sh, { m_nTypeId: SwFieldTypesEnum.Set, m_nSubType: SwGetSetExpType.Expr, m_sPar1: 'rate', m_sPar2: '2' });
    sh.SplitNode();
    sh.Insert('(1+2)*Rate');
    const calc = (i: number) => { const n = paras(sh)[i]!; sh.SelectRange(n, 0, n.Len()); return sh.Calculate(); };
    expect(calc(1)).toBe('6');
    sh.EndDoc(); sh.SplitNode(); sh.Insert('sqrt 16 + 0.5');
    expect(calc(2)).toBe('4.5');
    sh.EndDoc(); sh.SplitNode(); sh.InsertFormatField({ type: 'GetExp', subType: SwGetSetExpType.Formula, formula: 'rate*10' }); sh.Insert('/4');
    expect(calc(3)).toBe('5');
    sh.EndDoc(); sh.SplitNode(); sh.Insert('1'); sh.SplitNode(); sh.Insert('2');
    const [x, y] = paras(sh).slice(-2);
    sh.m_pCursor.GetMark().Assign(x!, 0); sh.m_pCursor.GetPoint().Assign(y!, 1);
    expect(sh.Calculate()).toBe('3');
    sh.EndDoc(); sh.Insert('*'); sh.SplitNode(); sh.Insert('4');
    const [p, q] = paras(sh).slice(-2);
    sh.m_pCursor.GetMark().Assign(p!, 0); sh.m_pCursor.GetPoint().Assign(q!, 1);
    expect(sh.Calculate()).toBe('8');
    sh.EndDoc(); sh.SplitNode(); sh.Insert('1/0');
    expect(calc(7)).toBe('** Division by zero **');
  });
});
