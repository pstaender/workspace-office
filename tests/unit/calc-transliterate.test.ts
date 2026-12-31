// Format > Text's change of case on cells (ScDocFunc::TransliterateText).
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScMarkData } from '../../src/lo/sc/inc/markdata.ts';
import { EditTextObject } from '../../src/lo/editeng/source/editeng/editobj.ts';
import { TransliterationFlags } from '../../src/lo/i18npool/source/transliteration/transliteration_body.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';

describe('ScDocFunc::TransliterateText', () => {
  it('changes texts, not formulas and numbers, and can be undone', () => {
    const sh = new ScDocShell(), doc = sh.GetDocument();
    doc.SetString(0, 0, 0, 'hello big WORLD');
    doc.SetString(0, 1, 0, '=A1');
    doc.SetString(0, 2, 0, '12');
    const e = new EditTextObject([{ aText: 'straße ok', maCharAttribs: [{ nStart: 7, nEnd: 9, aAttribs: { ATTR_FONT_WEIGHT: true } }] }]);
    doc.SetEditText(new ScAddress(0, 3, 0), e);
    const mark = new ScMarkData(doc.GetSheetLimits());
    mark.SelectOneTable(0);
    mark.SetMarkArea(new ScRange(0, 0, 0, 0, 3, 0));
    const texts = () => [0, 1, 2, 3].map((r) => doc.GetString(0, r, 0));
    const fn = sh.GetDocFunc();
    expect(fn.TransliterateText(mark, TransliterationFlags.TITLE_CASE)).toBe(true);
    expect(texts()).toEqual(['Hello Big World', 'Hello Big World', '12', 'Straße Ok']);
    fn.TransliterateText(mark, TransliterationFlags.LOWERCASE_UPPERCASE);
    expect(texts()).toEqual(['HELLO BIG WORLD', 'HELLO BIG WORLD', '12', 'STRASSE OK']);
    expect(doc.GetValue(0, 2, 0)).toBe(12);
    // the bold run moved with the longer text
    expect(doc.GetEditText(new ScAddress(0, 3, 0))!.GetParagraph(0)!.maCharAttribs).toMatchObject([{ nStart: 8, nEnd: 10 }]);
    sh.GetUndoManager().Undo();
    sh.GetUndoManager().Undo();
    expect(texts()).toEqual(['hello big WORLD', 'hello big WORLD', '12', 'straße ok']);
    sh.GetUndoManager().Redo();
    expect(doc.GetString(0, 0, 0)).toBe('Hello Big World');
  });
});
