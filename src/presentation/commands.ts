// `.uno:` command dispatch. Keys are upstream's command names, so menus, toolbars and shortcuts
// generated from upstream light up as soon as a command is registered here. The commands are
// DrawViewShell's and the slide sorter's slots (drviews2.cxx, SlsSlotManager.cxx), calling the
// sd ports the way those slots do.
import { SHELL_COMMANDS, dispatchCommand, type Command as ShellCommand, type CommandTable } from '@shell/commands.ts';
import type { Controller } from './controller.ts';
import { AutoLayout } from '@lo/include/xmloff/autolayout.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import { printSlides } from './print.ts';

export type Command = ShellCommand<Controller>;

const notShowing = (c: Controller) => !c.slideShow;
const hasUndo = (c: Controller) => !!c.textEdit || c.sh.GetUndoManager().GetUndoActionCount() > 0;
const hasRedo = (c: Controller) => (c.textEdit ? c.textEdit.edit.canRedo() : c.sh.GetUndoManager().GetRedoActionCount() > 0);
const editingOutline = (c: Controller) => { const o = c.editedObject(); return !!o && c.slide().GetPresObjKind(o) === PresObjKind.Outline; };

/** Set by the slide view: changes the outline level of the edited paragraphs (+1 demotes). */
/** Promote or demote the paragraphs of the edited outline's selection. */
const changeLevel = (c: Controller, nDelta: number) => { c.textEdit?.edit.changeLevel(nDelta); c.notify(); };

const move = (where: 'first' | 'up' | 'down' | 'last'): Command => ({
  exec: (c) => c.moveSlides(where),
  enabled: (c) => notShowing(c) && c.canMove(where),
});
const go = (to: (c: Controller) => number): Command => ({
  exec: (c) => c.setCurrentSlide(to(c)),
  enabled: (c) => notShowing(c) && to(c) !== c.curPage && to(c) >= 0 && to(c) < c.slideCount(),
});
const first = go(() => 0);
const prev = go((c) => c.curPage - 1);
const next = go((c) => c.curPage + 1);
const last = go((c) => c.slideCount() - 1);

const PRESENTATION_COMMANDS: CommandTable<Controller> = {
  // File
  '.uno:Print': { exec: (c) => printSlides(c) },
  // Edit
  // while editing, the edit's own undo steps back through its changes, then leaves it unchanged
  '.uno:Undo': { exec: (c) => { if (!c.textEdit) c.undo(); else if (c.textEdit.edit.undo()) c.notify(); else c.cancelTextEdit(); }, enabled: hasUndo },
  '.uno:Redo': { exec: (c) => { if (!c.textEdit) c.redo(); else if (c.textEdit.edit.redo()) c.notify(); }, enabled: hasRedo },
  // Slide: new, duplicate, delete, rename, hide and show (DrawViewShell's SID_INSERTPAGE …)
  '.uno:InsertSlide': { exec: (c) => c.insertSlide(), enabled: notShowing },
  '.uno:InsertPage': { exec: (c) => c.insertSlide(), enabled: notShowing },
  '.uno:DuplicateSlide': { exec: (c) => c.duplicateSlide(), enabled: notShowing },
  '.uno:DeleteSlide': { exec: (c) => c.deleteSlides(), enabled: (c) => notShowing(c) && c.canDeleteSlides() },
  '.uno:RenameSlide': { exec: (c) => { c.endTextEdit(); c.setDialog('renameslide'); }, enabled: notShowing },
  '.uno:HideSlide': { exec: (c) => c.setSlidesHidden(true), enabled: (c) => notShowing(c) && c.selectionHas(false) },
  '.uno:ShowSlide': { exec: (c) => c.setSlidesHidden(false), enabled: (c) => notShowing(c) && c.selectionHas(true) },
  // Slide > Layout (SID_ASSIGN_LAYOUT with ID_VAL_WHATLAYOUT); without one, the slide's own layout again
  '.uno:AssignLayout': {
    exec: (c, args) => c.assignLayout((args?.WhatLayout ?? c.slide().GetAutoLayout()) as AutoLayout),
    enabled: notShowing,
  },
  // Slide > Move
  '.uno:MoveSlideFirst': move('first'), '.uno:MoveSlideUp': move('up'), '.uno:MoveSlideDown': move('down'), '.uno:MoveSlideLast': move('last'),
  '.uno:MovePageFirst': move('first'), '.uno:MovePageUp': move('up'), '.uno:MovePageDown': move('down'), '.uno:MovePageLast': move('last'),
  // Slide > Navigate, and Page Up and Page Down
  '.uno:FirstSlide': first, '.uno:PreviousSlide': prev, '.uno:NextSlide': next, '.uno:LastSlide': last,
  '.uno:PreviousPage': prev, '.uno:NextPage': next,
  '.uno:GotoSlide': { exec: (c) => { c.endTextEdit(); c.setDialog('gotoslide'); }, enabled: notShowing },
  // Slide Show
  '.uno:Presentation': { exec: (c) => c.startShow(false), enabled: notShowing },
  '.uno:PresentationCurrentSlide': { exec: (c) => c.startShow(true), enabled: notShowing },
  // View > Zoom: the zoom steps from the zoom in use; Zoom Page fits the slide into the window
  '.uno:ZoomPlus': { exec: (c) => c.setZoom(c.viewZoom() * 1.2) },
  '.uno:ZoomMinus': { exec: (c) => c.setZoom(c.viewZoom() / 1.2) },
  '.uno:ZoomPage': { exec: (c) => c.zoomPage(), checked: (c) => c.zoomFit },
  // View > Slide Pane
  '.uno:LeftPaneImpress': { exec: (c) => { c.slidePane = !c.slidePane; c.notify(); }, checked: (c) => c.slidePane },
  // Format > Bullets and Numbering's Promote and Demote (OutlineLeft, OutlineRight) while an outline is edited
  '.uno:OutlineLeft': { exec: (c) => changeLevel(c, -1), enabled: editingOutline },
  '.uno:OutlineRight': { exec: (c) => changeLevel(c, 1), enabled: editingOutline },
};

/**
 * The shell's commands (save, download, open, print …) end the text edit first, as leaving the
 * text does in Impress, so they act on the slide's text; autosave does not end it.
 */
const SHELL: CommandTable<Controller> = Object.fromEntries(Object.entries(SHELL_COMMANDS as CommandTable<Controller>).map(([k, v]) =>
  [k, { ...v, exec: (c: Controller, args?: Record<string, number>) => { c.endTextEdit(); return v.exec(c, args); } }]));

export const COMMANDS: CommandTable<Controller> = { ...SHELL, ...PRESENTATION_COMMANDS };

export function dispatch(c: Controller, name: string, args?: Record<string, number>): boolean {
  return dispatchCommand(COMMANDS, c, name, args);
}
