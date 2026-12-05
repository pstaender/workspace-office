// Cell notes (comments): ScPostIt and the document's note functions, translated from
// sc/qa/unit/ucalc.cxx (testNoteBasic, testNoteDeleteRow, testNoteDeleteCol, testNoteLifeCycle,
// testNoteContainsNotesInRange), ScDocFunc's ReplaceNote and ShowNote with undo, the caption's
// placement (ScCaptionCreator), the note marks and ODS.
import { describe, expect, it } from 'vitest';
import { ScTableProtection } from '../../src/lo/sc/inc/tabprotection.ts';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { DelCellCmd, InsertDeleteFlags } from '../../src/lo/sc/inc/global.ts';
import { ScMarkData } from '../../src/lo/sc/inc/markdata.ts';
import { ScRangeList } from '../../src/lo/sc/inc/rangelst.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { CommentCaptionState, ScCaptionCreator, ScNoteUtil, SetUserFullName } from '../../src/lo/sc/source/core/data/postit.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { newDoc } from './calchelper.ts';

function shell(): { doc: ScDocument; sh: ScDocShell } {
  const doc = newDoc(1);
  doc.RenameTab(0, 'Sheet1');
  return { doc, sh: new ScDocShell(doc) };
}
const A = (c: number, r: number, t = 0) => new ScAddress(c, r, t);

describe('ScPostIt in the document (ucalc.cxx)', () => {
  it('testNoteBasic: notes move with inserted and deleted rows, columns and sheets', () => {
    const doc = newDoc(1);
    expect(doc.HasNotes()).toBe(false);
    expect(doc.HasTabNotes(0)).toBe(false);

    let aAddr = A(2, 2); // cell C3
    const pNote = doc.GetOrCreateNote(aAddr);
    pNote.SetText(aAddr, 'Hello world');
    pNote.SetAuthor('Jim Bob');
    expect(doc.GetNote(aAddr)).toBe(pNote);
    expect(doc.HasNotes()).toBe(true);

    // Insert one row at row 1.
    expect(doc.InsertRow(0, 0, doc.MaxCol(), 0, 0, 1)).toBe(true);
    expect(doc.GetNote(aAddr)).toBeNull();
    aAddr = A(2, 3); // cell C4
    expect(doc.GetNote(aAddr)).toBe(pNote);

    // Insert column at column A.
    expect(doc.InsertCol(0, 0, doc.MaxRow(), 0, 0, 1)).toBe(true);
    expect(doc.GetNote(aAddr)).toBeNull();
    aAddr = A(3, 3); // cell D4
    expect(doc.GetNote(aAddr)).toBe(pNote);

    // Insert a new sheet to shift the current sheet to the right.
    doc.InsertTab(0, 'Table2');
    expect(doc.GetNote(aAddr)).toBeNull();
    aAddr = A(3, 3, 1);
    expect(doc.GetNote(aAddr)).toBe(pNote);
    doc.DeleteTab(0);
    aAddr = A(3, 3, 0);
    expect(doc.GetNote(aAddr)).toBe(pNote);

    // Now, with the note at D4, delete cell D3. This should shift the note one cell up.
    doc.DeleteRow(3, 0, 3, 0, 2, 1);
    aAddr = A(3, 2); // cell D3
    expect(doc.GetNote(aAddr)).toBe(pNote);

    // Delete column C. This should shift the note one cell left.
    doc.DeleteCol(0, 0, doc.MaxRow(), 0, 2, 1);
    aAddr = A(2, 2); // cell C3
    expect(doc.GetNote(aAddr)).toBe(pNote);

    // Insert a text where the note is, delete row 1: the note goes from C3 to C2.
    doc.SetString(aAddr, 'Note is here.');
    doc.DeleteRow(0, 0, doc.MaxCol(), 0, 0, 1);
    expect(doc.GetNote(A(2, 1))?.GetText()).toBe('Hello world');
  });

  it('testNoteDeleteRow: deleting rows with ScDocFunc moves notes, undo brings them back', () => {
    const { doc, sh } = shell();
    const pNote = doc.GetOrCreateNote(A(1, 1));
    pNote.SetText(A(1, 1), 'Hello');
    expect(doc.HasNote(0, 1, 1, 1, 1)).toBe(true);
    doc.DeleteRow(0, 0, doc.MaxCol(), 0, 1, 1);
    expect(doc.GetNote(A(1, 1))).toBeNull();

    // Set values and notes into B3:B4.
    doc.SetString(A(1, 2), 'First');
    ScNoteUtil.CreateNoteFromString(doc, A(1, 2), 'First Note', false, false);
    doc.SetString(A(1, 3), 'Second');
    ScNoteUtil.CreateNoteFromString(doc, A(1, 3), 'Second Note', false, false);

    // Delete row 2.
    const rDocFunc = sh.GetDocFunc();
    const aMark = new ScMarkData(doc.GetSheetLimits());
    aMark.SelectOneTable(0);
    rDocFunc.DeleteCells(new ScRange(0, 1, 0, doc.MaxCol(), 1, 0), aMark, DelCellCmd.CellsUp, true);
    expect(doc.GetNote(A(1, 1))?.GetText()).toBe('First Note');
    expect(doc.GetNote(A(1, 2))?.GetText()).toBe('Second Note');
    expect(doc.GetNote(A(1, 3))).toBeNull();

    sh.GetUndoManager().Undo();
    expect(doc.GetNote(A(1, 1))).toBeNull();
    expect(doc.GetNote(A(1, 2))?.GetText()).toBe('First Note');
    expect(doc.GetNote(A(1, 3))?.GetText()).toBe('Second Note');

    // Delete row 3, and undo.
    rDocFunc.DeleteCells(new ScRange(0, 2, 0, doc.MaxCol(), 2, 0), aMark, DelCellCmd.CellsUp, true);
    expect(doc.GetNote(A(1, 2))?.GetText()).toBe('Second Note');
    expect(doc.GetNote(A(1, 3))).toBeNull();
    sh.GetUndoManager().Undo();
    expect(doc.GetNote(A(1, 2))?.GetText()).toBe('First Note');
    expect(doc.GetNote(A(1, 3))?.GetText()).toBe('Second Note');
  });

  it('testNoteDeleteCol and testNoteLifeCycle: ReleaseNote takes the same instance out', () => {
    const doc = newDoc(1);
    doc.GetOrCreateNote(A(1, 1)).SetText(A(1, 1), 'Hello');
    doc.DeleteCol(0, 0, doc.MaxRow(), 0, 1, 1);
    expect(doc.GetNote(A(1, 1))).toBeNull();

    const aPos = A(1, 1);
    const pNote = doc.GetOrCreateNote(aPos);
    pNote.SetText(aPos, 'New note');
    const pNote2 = doc.ReleaseNote(aPos);
    expect(pNote2).toBe(pNote);
    expect(doc.HasNoteAt(aPos)).toBe(false);
    doc.SetNote(aPos, pNote2);
    expect(doc.GetNote(aPos)?.GetText()).toBe('New note');
  });

  it('testNoteContainsNotesInRange', () => {
    const doc = newDoc(1);
    const aAddr = A(2, 2); // cell C3
    expect(doc.ContainsNotesInRange(new ScRangeList(new ScRange(A(0, 0), aAddr)))).toBe(false);
    doc.GetOrCreateNote(aAddr);
    expect(doc.ContainsNotesInRange(new ScRangeList(new ScRange(A(0, 0), A(0, 1))))).toBe(false);
    expect(doc.ContainsNotesInRange(new ScRangeList(new ScRange(A(0, 0), aAddr)))).toBe(true);
    expect(doc.ContainsNotesInRange(new ScRangeList(new ScRange(A(0, 0), A(3, 3))))).toBe(true);
  });

  it('stamps new notes with the user and a date, and tells the captions\' state', () => {
    const doc = newDoc(1);
    SetUserFullName('Ann');
    const p = ScNoteUtil.CreateNoteFromString(doc, A(0, 0), 'x', false, false)!;
    SetUserFullName('');
    expect(p.GetAuthor()).toBe('Ann');
    expect(p.GetDate()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(ScNoteUtil.CreateNoteFromString(doc, A(0, 1), '', false, false)).toBeNull();
    expect(ScNoteUtil.CreateNoteFromString(doc, A(0, 2), 'y', false, false)!.GetAuthor()).toBe('Unknown Author');
    const all = new ScRangeList(new ScRange(0, 0, 0, doc.MaxCol(), doc.MaxRow(), 0));
    expect(doc.GetAllNoteCaptionsState(all)).toBe(CommentCaptionState.ALLHIDDEN);
    p.ShowCaption(A(0, 0), true);
    expect(doc.GetAllNoteCaptionsState(all)).toBe(CommentCaptionState.MIXED);
    doc.GetNote(A(0, 2))!.ShowCaption(A(0, 2), true);
    expect(doc.GetAllNoteCaptionsState(all)).toBe(CommentCaptionState.ALLSHOWN);
  });
});

describe('ScDocFunc: notes with undo', () => {
  it('ReplaceNote inserts, edits and deletes a note; undo and redo follow', () => {
    const { doc, sh } = shell();
    const f = sh.GetDocFunc();
    const um = sh.GetUndoManager();
    f.ReplaceNote(A(1, 1), 'first', 'Me', '2024-05-06', false);
    expect(doc.GetNote(A(1, 1))?.GetText()).toBe('first');
    expect(doc.GetNote(A(1, 1))?.GetAuthor()).toBe('Me');
    expect(um.GetUndoActionComment()).toBe('Insert Comment');
    f.ReplaceNote(A(1, 1), 'second', 'Me', null, false);
    expect(um.GetUndoActionComment()).toBe('Edit Comment');
    f.ReplaceNote(A(1, 1), '', null, null, false);
    expect(doc.GetNote(A(1, 1))).toBeNull();
    expect(um.GetUndoActionComment()).toBe('Delete Comment');
    um.Undo();
    expect(doc.GetNote(A(1, 1))?.GetText()).toBe('second');
    um.Undo();
    expect(doc.GetNote(A(1, 1))?.GetText()).toBe('first');
    expect(doc.GetNote(A(1, 1))?.GetDate()).toBe('2024-05-06');
    um.Undo();
    expect(doc.GetNote(A(1, 1))).toBeNull();
    um.Redo();
    um.Redo();
    expect(doc.GetNote(A(1, 1))?.GetText()).toBe('second');
    // nothing to replace, no undo
    const n = um.GetUndoActionCount();
    f.ReplaceNote(A(5, 5), '', null, null, false);
    expect(um.GetUndoActionCount()).toBe(n);
  });

  it('ShowNote shows and hides a caption with undo, and refuses a protected sheet\'s note', () => {
    const { doc, sh } = shell();
    const f = sh.GetDocFunc();
    f.ReplaceNote(A(0, 0), 'note', null, null, false);
    expect(f.ShowNote(A(0, 0), true)).toBe(true);
    expect(doc.GetNote(A(0, 0))!.IsCaptionShown()).toBe(true);
    expect(f.ShowNote(A(0, 0), true)).toBe(false);
    expect(sh.GetUndoManager().GetUndoActionComment()).toBe('Show Comment');
    sh.GetUndoManager().Undo();
    expect(doc.GetNote(A(0, 0))!.IsCaptionShown()).toBe(false);
    sh.GetUndoManager().Redo();
    expect(doc.GetNote(A(0, 0))!.IsCaptionShown()).toBe(true);
    expect(f.ShowNote(A(3, 3), true)).toBe(false);

    const aProt = new ScTableProtection();
    aProt.setProtected(true);
    doc.SetTabProtection(0, aProt);
    f.ReplaceNote(A(1, 1), 'no', null, null, false);
    expect(doc.GetNote(A(1, 1))).toBeNull();
  });

  it('DeleteContents with NOTE removes the selection\'s notes only, undo restores them', () => {
    const { doc, sh } = shell();
    const f = sh.GetDocFunc();
    doc.SetString(A(0, 0), 'keep');
    f.ReplaceNote(A(0, 0), 'a', null, null, false);
    f.ReplaceNote(A(0, 1), 'b', null, null, false);
    f.ReplaceNote(A(4, 4), 'c', null, null, false);
    const aMark = new ScMarkData(doc.GetSheetLimits());
    aMark.SelectOneTable(0);
    aMark.SetMarkArea(new ScRange(0, 0, 0, 1, 1, 0));
    aMark.MarkToMulti();
    f.DeleteContents(aMark, InsertDeleteFlags.NOTE, true, false);
    expect(doc.GetNote(A(0, 0))).toBeNull();
    expect(doc.GetNote(A(0, 1))).toBeNull();
    expect(doc.GetNote(A(4, 4))?.GetText()).toBe('c');
    expect(doc.GetString(A(0, 0))).toBe('keep');
    sh.GetUndoManager().Undo();
    expect(doc.GetNote(A(0, 0))?.GetText()).toBe('a');
    expect(doc.GetNote(A(0, 1))?.GetText()).toBe('b');
  });
});

describe('ScCaptionCreator', () => {
  const cell = { Left: 100, Top: 100, Right: 179, Bottom: 117 };
  const page = { Left: 0, Top: 0, Right: 100000, Bottom: 100000 };
  it('places a caption right of its cell, raised by the default offset, with the tail in the cell\'s top right corner', () => {
    const c = new ScCaptionCreator(cell, false, 2900, 1800);
    c.AutoPlaceCaption(page);
    expect(c.maCaptRect.Left).toBe(179 + 600);
    expect(c.maCaptRect.Top).toBe(0); // 100 - 1500, kept inside the page
    expect(c.maTailPos).toEqual({ X: 169, Y: 110 });
  });
  it('places it left of the cell when the right does not fit, and in an RTL sheet', () => {
    const c = new ScCaptionCreator(cell, false, 50, 20);
    c.AutoPlaceCaption({ Left: 0, Top: 0, Right: 200, Bottom: 400 });
    expect(c.maCaptRect.Right).toBeLessThan(cell.Left);
    const r = new ScCaptionCreator({ Left: 2000, Top: 100, Right: 2079, Bottom: 117 }, true, 50, 20);
    r.AutoPlaceCaption(page);
    expect(r.maCaptRect.Right).toBeLessThan(2000);
  });
});

describe('notes in ODS', () => {
  it('keeps text, author, ISO and other dates, and the shown state', async () => {
    const { doc, sh } = shell();
    sh.GetDocFunc().ReplaceNote(A(0, 0), 'line one\nline two', 'Ann', '2024-01-02T03:04:05', false);
    sh.GetDocFunc().ReplaceNote(A(2, 3), 'other', 'Bob', '02/03/2024', false);
    sh.GetDocFunc().ShowNote(A(2, 3), true);
    const bytes = await ExportODS(sh);
    const r = await ImportODS(bytes);
    const d2 = r.doc.GetDocument();
    const n1 = d2.GetNote(A(0, 0))!;
    expect([n1.GetText(), n1.GetAuthor(), n1.GetDate(), n1.IsCaptionShown()]).toEqual(['line one\nline two', 'Ann', '2024-01-02T03:04:05', false]);
    const n2 = d2.GetNote(A(2, 3))!;
    expect([n2.GetText(), n2.GetAuthor(), n2.GetDate(), n2.IsCaptionShown()]).toEqual(['other', 'Bob', '02/03/2024', true]);
    void doc;
  });
});
