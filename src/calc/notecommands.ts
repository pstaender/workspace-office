// The commands of cell notes (comments): ScCellShell::ExecuteEdit and its states (cellsh1.cxx,
// cellsh.cxx) for SID_INSERT_POSTIT, SID_EDIT_POSTIT, FID_NOTE_VISIBLE, FID_SHOW_NOTE,
// FID_HIDE_NOTE, FID_SHOW_ALL_NOTES, FID_HIDE_ALL_NOTES, SID_TOGGLE_NOTES, SID_DELETE_NOTE and
// FID_DELETE_ALL_NOTES. The editable tests are reduced to sheet protection, as ScDocFunc's.
import type { CommandTable } from '@shell/commands.ts';
import type { Controller } from './controller.ts';
import { ScAddress, ScRange } from '@lo/sc/inc/address.ts';
import { ScRangeList } from '@lo/sc/inc/rangelst.ts';
import { ScMarkData } from '@lo/sc/inc/markdata.ts';
import { InsertDeleteFlags } from '@lo/sc/inc/global.ts';
import { CommentCaptionState, type NoteEntry } from '@lo/sc/source/core/data/postit.ts';

const STR_UNDO_SHOWNOTE = 'Show Comment';
const STR_UNDO_HIDENOTE = 'Hide Comment';
const STR_UNDO_SHOWALLNOTES = 'Show All Comments';
const STR_UNDO_HIDEALLNOTES = 'Hide All Comments';

const notEditing = (c: Controller) => !c.edit && !c.noteEdit;
const doc = (c: Controller) => c.sh.GetDocument();
/** The cursor's cell (on the sheet of the data). */
const curPos = (c: Controller) => { const v = c.view.GetViewData(); return new ScAddress(v.GetCurX(), v.GetCurY(), v.CurrentTabForData()); };
/** IsBlockEditable for one cell, reduced to sheet protection. */
const editable = (c: Controller, nTab: number) => !doc(c).IsTabProtected(nTab);
const marked = (c: Controller) => { const m = c.view.GetViewData().GetMarkData(); return m.IsMarked() || m.IsMultiMarked(); };
/** The selected sheets' whole ranges. */
const tabRanges = (c: Controller, bOnlyWithNotes = false): ScRangeList => {
  const rDoc = doc(c);
  const aRanges = new ScRangeList();
  for (const nTab of c.view.GetViewData().GetMarkData().GetSelectedTabs()) {
    if (!bOnlyWithNotes || rDoc.HasTabNotes(nTab)) aRanges.push_back(new ScRange(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab));
  }
  return aRanges;
};
const hasSelectedTabNotes = (c: Controller) => c.view.GetViewData().GetMarkData().GetSelectedTabs().some((nTab) => doc(c).HasTabNotes(nTab));

function done(c: Controller): void {
  const e = c.sh.GetLastError();
  if (e) { c.setMessage(e); c.sh.ClearLastError(); }
  c.notify();
}

/** FID_SHOW_NOTE / FID_HIDE_NOTE: the cursor's note, or the notes of the selection. */
function showHideNote(c: Controller, bShowNote: boolean): void {
  const rData = c.view.GetViewData();
  const rDoc = doc(c);
  const rMark = rData.GetMarkData();
  if (!rMark.IsMarked() && !rMark.IsMultiMarked()) {
    // Check current cell
    const aPos = curPos(c);
    if (rDoc.GetNote(aPos)) rData.GetDocShell().GetDocFunc().ShowNote(aPos, bShowNote);
  } else {
    // Check selection range
    const aRanges = rData.GetMultiArea();
    const aUndo = bShowNote ? STR_UNDO_SHOWNOTE : STR_UNDO_HIDENOTE;
    rData.GetDocShell().GetUndoManager().EnterListAction(aUndo, aUndo);
    for (const rTab of rMark.GetSelectedTabs()) {
      // get notes
      const aNotes: NoteEntry[] = [];
      rDoc.GetAllNoteEntries(rTab, aNotes);
      for (const rNote of aNotes) {
        // check if note is in our selection range
        const rAdr = rNote.maPos;
        const rRange = aRanges.Find(rAdr);
        if (!rRange) continue;
        // check if cell is editable
        if (editable(c, rRange.aStart.Tab())) rData.GetDocShell().GetDocFunc().ShowNote(rAdr, bShowNote);
      }
    }
    rData.GetDocShell().GetUndoManager().LeaveListAction();
  }
  c.notify();
}

/** FID_SHOW_NOTE / FID_HIDE_NOTE's state: a note that is hidden (shown) at the cursor or in the selection. */
function canShowHideNote(c: Controller, bSearchForHidden: boolean): boolean {
  const rData = c.view.GetViewData();
  const rDoc = doc(c);
  if (!marked(c)) {
    // Check current cell
    const aPos = curPos(c);
    const pNote = rDoc.GetNote(aPos);
    return !!pNote && editable(c, aPos.Tab()) && pNote.IsCaptionShown() !== bSearchForHidden;
  }
  // Check selection range
  const aNotes: NoteEntry[] = [];
  rDoc.GetNotesInRange(rData.GetMultiArea(), aNotes);
  return aNotes.some((rNote) => editable(c, rNote.maPos.Tab()) && rNote.mpNote.IsCaptionShown() !== bSearchForHidden);
}

/** FID_SHOW_ALL_NOTES / FID_HIDE_ALL_NOTES / SID_TOGGLE_NOTES: the notes of the selected sheets. */
function showAllNotes(c: Controller, bShowNote: boolean, aNotes: NoteEntry[]): void {
  const rData = c.view.GetViewData();
  const aUndo = bShowNote ? STR_UNDO_SHOWALLNOTES : STR_UNDO_HIDEALLNOTES;
  rData.GetDocShell().GetUndoManager().EnterListAction(aUndo, aUndo);
  for (const rNote of aNotes) rData.GetDocShell().GetDocFunc().ShowNote(rNote.maPos, bShowNote);
  rData.GetDocShell().GetUndoManager().LeaveListAction();
  c.notify();
}

export const NOTE_COMMANDS: CommandTable<Controller> = {
  // SID_INSERT_POSTIT: Insert > Comment (a cell without a note)
  '.uno:InsertAnnotation': {
    exec: (c) => c.EditNote(),
    enabled: (c) => notEditing(c) && !doc(c).GetNote(curPos(c)) && editable(c, curPos(c).Tab()),
  },
  // SID_EDIT_POSTIT: the cursor's note
  '.uno:EditAnnotation': {
    exec: (c) => c.EditNote(),
    enabled: (c) => notEditing(c) && !!doc(c).GetNote(curPos(c)) && editable(c, curPos(c).Tab()),
  },
  // FID_NOTE_VISIBLE: the cursor's note shown or hidden
  '.uno:NoteVisible': {
    exec: (c) => {
      const pNote = doc(c).GetNote(curPos(c));
      if (!pNote) return;
      c.noteOverlay = null;
      c.view.ShowNote(!pNote.IsCaptionShown());
      c.notify();
    },
    checked: (c) => !!doc(c).GetNote(curPos(c))?.IsCaptionShown(),
    enabled: (c) => notEditing(c) && !!doc(c).GetNote(curPos(c)) && editable(c, curPos(c).Tab()),
  },
  '.uno:ShowNote': { exec: (c) => showHideNote(c, true), enabled: (c) => notEditing(c) && canShowHideNote(c, true) },
  '.uno:HideNote': { exec: (c) => showHideNote(c, false), enabled: (c) => notEditing(c) && canShowHideNote(c, false) },
  '.uno:ShowAllNotes': {
    exec: (c) => { const aNotes: NoteEntry[] = []; for (const nTab of c.view.GetViewData().GetMarkData().GetSelectedTabs()) doc(c).GetAllNoteEntries(nTab, aNotes); showAllNotes(c, true, aNotes); },
    enabled: (c) => notEditing(c) && hasSelectedTabNotes(c),
  },
  '.uno:HideAllNotes': {
    exec: (c) => { const aNotes: NoteEntry[] = []; for (const nTab of c.view.GetViewData().GetMarkData().GetSelectedTabs()) doc(c).GetAllNoteEntries(nTab, aNotes); showAllNotes(c, false, aNotes); },
    enabled: (c) => notEditing(c) && hasSelectedTabNotes(c),
  },
  // SID_TOGGLE_NOTES: View > Comments, all notes of the selected sheets shown or hidden
  '.uno:ShowAnnotations': {
    exec: (c) => {
      const aRanges = tabRanges(c);
      const eState = doc(c).GetAllNoteCaptionsState(aRanges);
      const aNotes: NoteEntry[] = [];
      doc(c).GetNotesInRange(aRanges, aNotes);
      const bShowNote = eState === CommentCaptionState.ALLHIDDEN || eState === CommentCaptionState.MIXED;
      showAllNotes(c, bShowNote, aNotes);
    },
    checked: (c) => {
      const aRanges = tabRanges(c, true);
      if (!aRanges.size()) return false;
      const eState = doc(c).GetAllNoteCaptionsState(aRanges);
      return eState !== CommentCaptionState.ALLHIDDEN && eState !== CommentCaptionState.MIXED;
    },
    enabled: (c) => notEditing(c) && hasSelectedTabNotes(c),
  },
  // SID_DELETE_NOTE: the notes of the selection
  '.uno:DeleteNote': {
    exec: (c) => { c.noteOverlay = null; c.view.DeleteContents(InsertDeleteFlags.NOTE); done(c); },
    enabled: (c) => {
      if (!notEditing(c)) return false;
      const rData = c.view.GetViewData();
      if (marked(c)) {
        const rMark = rData.GetMarkData();
        if (rMark.GetSelectedTabs().some((nTab) => !editable(c, nTab))) return false;
        // look for at least one note in selection
        return doc(c).ContainsNotesInRange(rData.GetMultiArea());
      }
      return editable(c, curPos(c).Tab()) && !!doc(c).GetNote(curPos(c));
    },
  },
  // FID_DELETE_ALL_NOTES: every note of the selected sheets
  '.uno:DeleteAllNotes': {
    exec: (c) => {
      const rDoc = doc(c);
      const aNewMark = new ScMarkData(rDoc.GetSheetLimits());
      aNewMark.MarkFromRangeList(tabRanges(c), true);
      c.noteOverlay = null;
      c.view.GetViewData().GetDocShell().GetDocFunc().DeleteContents(aNewMark, InsertDeleteFlags.NOTE, true, false);
      done(c);
    },
    enabled: (c) => notEditing(c) && hasSelectedTabNotes(c),
  },
};
