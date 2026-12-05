// Calc's spelling: the SpellCheckContext the grid windows paint misspelled words with (cached by
// cell text and language, the cell's language or the Default style's), the spelling dialog's
// ScSpellingEngine (GetNextSpellingCell's order, from the cursor with wrap to the top or through
// the selection, protected cells skipped) and the replacement of a word in string and edit cells,
// and the cell language's ODS round trip.
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScTableProtection } from '../../src/lo/sc/inc/tabprotection.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { EditTextObject } from '../../src/lo/editeng/source/editeng/editobj.ts';
import { SpellChecker } from '../../src/lo/lingucomponent/source/spellcheck/spell/sspellimp.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { SpellCheckContext } from '../../src/lo/sc/source/ui/view/spellcheckcontext.ts';
import { ReplaceSpellingWord, ScSpellingEngine } from '../../src/lo/sc/source/ui/view/spelleng.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { ScFollowMode } from '../../src/lo/sc/source/ui/view/viewdata.ts';

const words = (list: string[]) => {
  const set = new Set(list);
  return { spell: (w: string) => set.has(w), suggest: (w: string) => list.filter((x) => x[0] === w[0]) };
};

function setup() {
  const sh = new ScDocShell();
  const doc = sh.GetDocument();
  const sp = new SpellChecker();
  sp.SetDictionary('en-US', words(['the', 'quick', 'brown', 'fox', 'jumps']));
  sp.SetDictionary('de-DE', words(['der', 'schnelle', 'Fuchs']));
  return { sh, doc, sp };
}

describe('SpellCheckContext', () => {
  it('finds the misspelled words of text cells in their language', () => {
    const { doc, sp } = setup();
    doc.SetString(0, 0, 0, 'the quikc fox');
    doc.SetString(0, 1, 0, 'der schnelle Fuchs');
    doc.SetString(0, 2, 0, '42');
    doc.SetEditText(new ScAddress(0, 3, 0), EditTextObject.FromText('brown\njumpz fox'));
    let lang = 'en-US';
    const cxt = new SpellCheckContext(doc, 0, sp, () => lang);
    expect(cxt.getMisspellRanges(0, 0).mpRanges).toEqual([{ mnParagraph: 0, maRanges: [{ mnStart: 4, mnEnd: 9 }] }]);
    // the Default style's language: German words are wrong in English
    expect(cxt.isMisspelled(0, 1)).toBe(true);
    expect(cxt.isMisspelled(0, 2)).toBe(false);
    expect(cxt.getMisspellRanges(0, 3).mpRanges).toEqual([{ mnParagraph: 1, maRanges: [{ mnStart: 0, mnEnd: 5 }] }]);
    // the cell's own language
    doc.ApplyAttr(0, 1, 0, { ATTR_FONT_LANGUAGE: 'de-DE' });
    expect(cxt.isMisspelled(0, 1)).toBe(false);
    // no language: not checked
    doc.ApplyAttr(0, 0, 0, { ATTR_FONT_LANGUAGE: 'zxx' });
    expect(cxt.isMisspelled(0, 0)).toBe(false);
    // another default language drops the cache
    lang = 'de-DE';
    expect(cxt.isMisspelled(0, 3)).toBe(true);
    expect(cxt.getMisspellRanges(0, 3).mpRanges!.length).toBe(2);
  });

  it('checks again after Ignore All and Add to Dictionary', () => {
    const { doc, sp } = setup();
    doc.SetString(0, 0, 0, 'quikc jumpz');
    const cxt = new SpellCheckContext(doc, 0, sp, () => 'en-US');
    expect(cxt.getMisspellRanges(0, 0).mpRanges![0]!.maRanges.length).toBe(2);
    sp.IgnoreAll('quikc');
    expect(cxt.getMisspellRanges(0, 0).mpRanges![0]!.maRanges).toEqual([{ mnStart: 6, mnEnd: 11 }]);
    sp.AddWord('jumpz');
    expect(cxt.isMisspelled(0, 0)).toBe(false);
  });

  it('records the painted words for the spelling popup', () => {
    const { doc, sp } = setup();
    const cxt = new SpellCheckContext(doc, 0, sp, () => 'en-US');
    cxt.addShownWord({ nCol: 1, nRow: 2, nPara: 0, nStart: 0, nEnd: 4, nLeft: 10, nRight: 40, nTop: 5, nBottom: 20 });
    expect(cxt.getShownWordAt(20, 10)?.nCol).toBe(1);
    expect(cxt.getShownWordAt(50, 10)).toBeNull();
    cxt.clearShownWords();
    expect(cxt.getShownWordAt(20, 10)).toBeNull();
  });
});

describe('ScSpellingEngine', () => {
  const view = (sh: ScDocShell) => new ScTabViewShell(sh, () => new ScInputOptions());

  it('goes through the text cells column by column from the cursor, then from the top', () => {
    const { sh, doc, sp } = setup();
    doc.SetString(0, 0, 0, 'quikc');
    doc.SetString(0, 5, 0, 'the fox');
    doc.SetValue(0, 6, 0, 3);
    doc.SetString(1, 1, 0, 'brwn foks');
    doc.SetString(2, 0, 0, 'jumpz');
    const v = view(sh);
    v.MoveCursorAbs(0, 3, ScFollowMode.SC_FOLLOW_NONE, false, false);
    const e = new ScSpellingEngine(v, sh, sp, () => 'en-US');
    const seen: string[] = [];
    for (let w = e.FindNext(); w; w = e.FindNext()) seen.push(`${w.word}@${w.nCol},${w.nRow}`);
    // B2's two words, C1, then A1 after the wrap; the cursor's cell is where it ends
    expect(seen).toEqual(['brwn@1,1', 'foks@1,1', 'jumpz@2,0', 'quikc@0,0']);
    expect(e.IsFinished()).toBe(true);
  });

  it('moves the cursor to the word and replaces it with undo', () => {
    const { sh, doc, sp } = setup();
    doc.SetString(0, 0, 0, 'the quikc brwn fox');
    const v = view(sh);
    const e = new ScSpellingEngine(v, sh, sp, () => 'en-US');
    const w = e.FindNext()!;
    expect(w.word).toBe('quikc');
    expect([v.GetViewData().GetCurX(), v.GetViewData().GetCurY()]).toEqual([0, 0]);
    e.Replace('quick');
    expect(doc.GetString(0, 0, 0)).toBe('the quick brwn fox');
    expect(e.FindNext()!.word).toBe('brwn');
    e.Replace('brown');
    expect(doc.GetString(0, 0, 0)).toBe('the quick brown fox');
    expect(e.FindNext()).toBeNull();
    sh.GetUndoManager().Undo();
    expect(doc.GetString(0, 0, 0)).toBe('the quick brwn fox');
  });

  it('checks only the selection, and skips protected cells of a protected sheet', () => {
    const { sh, doc, sp } = setup();
    doc.SetString(0, 0, 0, 'aaaa');
    doc.SetString(0, 1, 0, 'bbbb');
    doc.SetString(0, 2, 0, 'cccc');
    doc.SetString(1, 0, 0, 'dddd');
    // A2:A3 selected: only they are checked
    const v = view(sh);
    v.MarkRange(new ScRange(0, 1, 0, 0, 2, 0));
    const e = new ScSpellingEngine(v, sh, sp, () => 'en-US');
    expect([e.FindNext()?.word, e.FindNext()?.word, e.FindNext()]).toEqual(['bbbb', 'cccc', null]);
    // on a protected sheet only the unprotected cells
    const p = new ScTableProtection();
    p.setProtected(true);
    doc.SetTabProtection(0, p);
    doc.ApplyAttr(0, 1, 0, { ATTR_PROTECTION: { bProtection: false, bHideFormula: false, bHideCell: false, bHidePrint: false } });
    const e2 = new ScSpellingEngine(view(sh), sh, sp, () => 'en-US');
    expect(e2.FindNext()?.word).toBe('bbbb');
    expect(e2.FindNext()).toBeNull();
  });

  it('replaces a word in an edit cell, keeping its formatting', () => {
    const { sh, doc } = setup();
    const aPos = new ScAddress(0, 0, 0);
    const obj = new EditTextObject([{ aText: 'one twoo three', maCharAttribs: [{ nStart: 4, nEnd: 8, aAttribs: { ATTR_FONT_WEIGHT: true } }, { nStart: 9, nEnd: 14, aAttribs: { ATTR_FONT_POSTURE: true } }] }, { aText: 'second', maCharAttribs: [] }]);
    doc.SetEditText(aPos, obj);
    ReplaceSpellingWord(sh, aPos, 0, 4, 8, 'two');
    const pEdit = doc.GetRefCellValue(aPos).getEditText()!;
    expect(pEdit.GetText(0)).toBe('one two three');
    expect(pEdit.GetParagraph(0)!.maCharAttribs.map((a) => [a.nStart, a.nEnd])).toEqual([[4, 7], [8, 13]]);
    expect(pEdit.GetText(1)).toBe('second');
  });
});

describe('cell language in ODS', () => {
  it('keeps the Default style\'s and a cell\'s language, and None', async () => {
    const { sh, doc } = setup();
    const pStandard = doc.GetStyleSheetPool().GetStandardStyle();
    pStandard.SetItemSet({ ...pStandard.GetItemSet(), ATTR_FONT_LANGUAGE: 'de-DE' });
    doc.SetString(0, 0, 0, 'x');
    doc.SetString(0, 1, 0, 'y');
    doc.ApplyAttr(0, 0, 0, { ATTR_FONT_LANGUAGE: 'fr-FR' });
    doc.ApplyAttr(0, 1, 0, { ATTR_FONT_LANGUAGE: 'zxx' });
    const r = await ImportODS(await ExportODS(sh, [], false));
    const d2 = r.doc.GetDocument();
    expect(d2.GetStyleSheetPool().GetStandardStyle().GetItemSet().ATTR_FONT_LANGUAGE).toBe('de-DE');
    expect(d2.GetPattern(0, 0, 0).GetItem('ATTR_FONT_LANGUAGE')).toBe('fr-FR');
    expect(d2.GetPattern(0, 1, 0).GetItem('ATTR_FONT_LANGUAGE')).toBe('zxx');
  });
});
