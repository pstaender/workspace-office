// Sheet > Named Ranges and Expressions (ScCellShell::ExecuteEdit's FID_DEFINE_NAME, FID_ADD_NAME,
// FID_INSERT_NAME and FID_USE_NAME, cellsh1.cxx, with their states from cellsh.cxx).
import type { CommandTable } from '@shell/commands.ts';
import type { Controller } from './controller.ts';
import { ScMarkType } from '@lo/sc/source/ui/view/viewdata.ts';

/** The names chosen in Insert Names (BTN_PASTE_NAME): "=" starts the input ("=" as a key event),
    then the names with a space after each are inserted at the caret (InsertFunction without "()"). */
export function pasteNames(c: Controller, aNames: string[]): void {
  if (!aNames.length) { c.notify(); return; }
  const aText = aNames.map((n) => n + ' ').join('');
  const e = c.edit;
  if (e) {
    c.setEditText(e.text.slice(0, e.selStart) + aText + e.text.slice(e.selEnd), e.selStart + aText.length, e.selStart + aText.length, true);
    requestAnimationFrame(() => setTimeout(() => { c.focusCellEditor(); c.notify(); }, 0)); // after the dialog closed; the caret follows on the render
  } else {
    c.startEdit('=' + aText);
    requestAnimationFrame(() => setTimeout(() => { c.focusCellEditor(); c.notify(); }, 0)); // after the dialog closed; the caret follows on the render
  }
}

export const NAME_COMMANDS: CommandTable<Controller> = {
  // FID_DEFINE_NAME: Manage Names (Ctrl+F3)
  '.uno:DefineName': { exec: (c) => { if (c.edit) c.commitEdit('none'); c.setDialog('managenames'); } },
  // FID_ADD_NAME: Define Name
  '.uno:AddName': { exec: (c) => { if (c.edit) c.commitEdit('none'); c.setDialog('definename'); } },
  // FID_INSERT_NAME: Insert Names (F3), also while typing a formula
  '.uno:InsertName': { exec: (c) => c.setDialog('insertname') },
  // the Sheet menu's entry, whose TargetURL is .uno:InsertName (CalcCommands.xcu)
  '.uno:SheetInsertName': { exec: (c) => c.setDialog('insertname') },
  // FID_USE_NAME: Create Names from labels, for a simple selection
  '.uno:CreateNames': {
    exec: (c) => { if (c.edit) c.commitEdit('none'); c.setDialog('createnames'); },
    enabled: (c) => c.view.GetViewData().GetSimpleArea().eMarkType === ScMarkType.SC_MARK_SIMPLE,
  },
};
