// Calc's hyperlink commands: Insert > Hyperlink (SID_HYPERLINK_DIALOG, then SID_HYPERLINK_SETLINK:
// ScTabViewShell::InsertURL) and the context menu's Edit, Remove, Copy and Open Hyperlink
// (ScEditShell's and ScCellShell's SID_EDIT_HYPERLINK, SID_REMOVE_HYPERLINK,
// SID_COPY_HYPERLINK_LOCATION, SID_OPEN_HYPERLINK) for the URL fields of cells.
import type { CommandTable } from '@shell/commands.ts';
import type { Controller } from './controller.ts';
import { IsFormulaText } from '@lo/sc/source/ui/app/inputhdl.ts';

const hasLink = (c: Controller) => c.linkAtCursor() !== null;
const hasUrl = (c: Controller) => c.urlAtCursor() !== null;

export const HYPERLINK_COMMANDS: CommandTable<Controller> = {
  '.uno:HyperlinkDialog': { exec: (c) => c.setDialog('hyperlink'), enabled: (c) => !c.edit || !IsFormulaText(c.edit.text) },
  '.uno:EditHyperlink': { exec: (c) => c.setDialog('hyperlink'), enabled: hasLink },
  '.uno:RemoveHyperlink': { exec: (c) => c.removeHyperlink(), enabled: hasLink },
  '.uno:CopyHyperlinkLocation': { exec: (c) => { void navigator.clipboard.writeText(c.urlAtCursor()!); }, enabled: hasUrl },
  '.uno:OpenHyperlinkOnCursor': { exec: (c) => c.openURL(c.urlAtCursor()!), enabled: hasUrl },
};
