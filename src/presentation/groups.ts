// Format > Group in the web shell (DrawViewShell's SID_GROUP, SID_UNGROUP, SID_ENTER_GROUP and
// SID_LEAVE_GROUP on svx's edit view).
import type { CommandTable } from '@shell/commands.ts';
import type { Controller } from './controller.ts';

const marked = (c: Controller): boolean => c.showsPage() && !c.textEdit && c.view.AreObjectsMarked();

export const GROUP_COMMANDS: CommandTable<Controller> = {
  // (placeholders cannot be grouped: IsPresObjSelected)
  '.uno:FormatGroup': { exec: (c) => { c.view.GroupMarked(); c.notify(); }, enabled: (c) => marked(c) && c.view.IsGroupPossible() && !c.view.GetMarkedObjectList().some((o) => c.slide().IsPresObj(o)) },
  '.uno:FormatUngroup': { exec: (c) => { c.view.UnGroupMarked(); c.notify(); }, enabled: (c) => marked(c) && c.view.IsUnGroupPossible() },
  '.uno:EnterGroup': { exec: (c) => { c.view.EnterMarkedGroup(); c.notify(); }, enabled: (c) => marked(c) && !!c.view.GetMarkedObj()?.IsGroupObject() },
  '.uno:LeaveGroup': { exec: (c) => { c.endTextEdit(); c.view.LeaveOneGroup(); c.notify(); }, enabled: (c) => c.showsPage() && c.view.IsGroupEntered() },
};
