// `.uno:` command dispatch, shared by the apps: a command table is keyed by upstream's command
// names, so menus, toolbars and shortcuts generated from upstream light up as soon as a command is
// registered. SHELL_COMMANDS are the commands every app has (File, Help, zoom, the UI mode); an app
// spreads them into its own table.
import type { AnyController } from './appcontroller.ts';

export interface Command<C = AnyController> {
  /** `args` are the dispatch's arguments (a toolbar control's value), as upstream's request items. */
  exec(c: C, args?: Record<string, number>): void | Promise<void>;
  /** Toggle state for toolbar buttons and menu checkmarks. */
  checked?(c: C): boolean;
  enabled?(c: C): boolean;
  /**
   * Not upstream: shows what the command would do while the pointer (or the keyboard focus) is on
   * its menu entry, as the style list's preview does, outside undo and without modifying the
   * document; the app's `endCommandPreview` takes it back.
   */
  preview?(c: C): void;
  /** Not upstream: while true, the command has no toolbar or ribbon button (its menu entry stays, disabled or not). */
  hidden?(c: C): boolean;
  /**
   * Not upstream: while it gives a command, this command's shortcuts run that one instead, and its
   * menu entry shows them (Save's Ctrl+S runs Save Version while autosave is on).
   */
  keysTo?(c: C): string | undefined;
}

export type CommandTable<C = AnyController> = Record<string, Command<C>>;

/**
 * The numeric arguments of a command URL (`.uno:AssignLayout?WhatLayout:long=20`), as framework
 * reads a menu entry's arguments into the dispatch's request items; other types are left out.
 */
export function commandArgs(name: string): Record<string, number> | undefined {
  const q = name.split('?')[1];
  if (!q) return undefined;
  const out: Record<string, number> = {};
  for (const part of q.split('&')) {
    const m = /^(\w+):(long|short|double|bool)=(.*)$/.exec(part);
    if (m) out[m[1]!] = m[2] === 'bool' ? Number(m[3] === 'true') : Number(m[3]);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Runs a command of a table when it is enabled; false when it is not (or not registered). */
export function dispatchCommand<C extends AnyController>(table: CommandTable<C>, c: C, name: string, args?: Record<string, number>): boolean {
  const cmd = table[name.split('?')[0]!];
  if (!cmd || (cmd.enabled && !cmd.enabled(c))) return false;
  args ??= commandArgs(name);
  void Promise.resolve(cmd.exec(c, args)).catch((e: Error) => c.setMessage(e.message));
  return true;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * The commands of the shell's own part (AppController): File's storage, download and versions
 * commands, Tools > Options, Help, zoom and Menu's modes. `.uno:Open…FromWriter` and the like are
 * the app's, as are New, Print and the templates.
 */
export const SHELL_COMMANDS: CommandTable = {
  '.uno:AddDirect': { exec: (c) => c.newDocument() },
  // SID_COMMAND_POPUP: Help > Search Commands (Shift+Esc, and Ctrl+/ here), sfx2's CommandPopup.
  '.uno:CommandPopup': { exec: (c) => c.setDialog('commandpopup') },
  '.uno:Open': { exec: (c) => c.setDialog('documents') },
  // With autosave, every change is in the browser already: Save is disabled and has no button, and
  // its shortcut (Ctrl+S) saves a version (File > Save Version) instead.
  '.uno:Save': {
    exec: (c) => c.saveCommand(), enabled: (c) => !c.autoSave, hidden: (c) => c.autoSave,
    keysTo: (c) => (c.autoSave ? 'app:SaveVersion' : undefined),
  },
  // Save a Copy and Export are, in a browser, downloads: the web shell names them File > Download
  // as File (the document's own format, at once) and Download As (another format, from a dialog).
  '.uno:SaveACopy': { exec: (c) => c.download(c.name, c.fileFormat()) },
  '.uno:ExportTo': { exec: (c) => c.setDialog('download') },
  // Save As, where the browser has a save dialog: File > Save to Computer, which links the file.
  '.uno:SaveAs': { exec: (c) => c.saveToComputer() },
  // SID_VERSION: File > Versions (SfxObjectShell::ExecFile_Impl, SfxVersionDialog).
  '.uno:VersionDialog': { exec: (c) => c.setDialog('versions') },
  // The web shell's File > Save Version (Ctrl+Alt+V, and Ctrl+S with autosave on): Versions' Save New
  // Version, with its comment dialog.
  'app:SaveVersion': { exec: (c) => c.setDialog('saveversion') },
  // The web shell's File > Create Copy: store a copy of the document in the browser under a new name.
  'app:CreateCopy': { exec: (c) => c.setDialog('createcopy') },
  // The web shell's File > Share: edit the document with others on a collaboration server (or,
  // when it is shared, its invitation link and who has it open).
  'app:Share': { exec: (c) => c.setDialog('share'), checked: (c) => !!c.collabSession },
  // The web shell's Workspace menu (workspace.ts): the settings and stored documents of the suite's
  // apps as one .workspacez file (Export and Import, each with a dialog choosing what), the settings
  // as JSON, and Clear Data: delete everything stored in this browser, after a warning.
  'app:WorkspaceImport': { exec: (c) => c.importWorkspace() },
  'app:WorkspaceExport': { exec: (c) => c.setDialog('workspaceexport') },
  'app:WorkspaceExportSettings': { exec: (c) => c.exportSettingsJson() },
  'app:ClearData': { exec: (c) => c.setDialog('cleardata') },
  // The web shell's File > Autosave: store every change in the browser at once.
  'app:AutoSave': { exec: (c) => c.setAutoSave(!c.autoSave), checked: (c) => c.autoSave },
  'app:MenuClassic': { exec: (c) => c.setUiMode('classic'), checked: (c) => c.uiMode === 'classic' },
  'app:MenuRibbon': { exec: (c) => c.setUiMode('ribbon'), checked: (c) => c.uiMode === 'ribbon' },
  // SID_WIN_FULLSCREEN: View > Full Screen (Ctrl+Shift+J), and the Full Screen toolbar's button.
  '.uno:FullScreen': { exec: (c) => c.setFullScreen(!c.fullScreen), checked: (c) => c.fullScreen },
  '.uno:About': { exec: (c) => c.setDialog('about') },
  '.uno:ZoomPlus': { exec: (c) => c.setZoom(clamp(c.zoom * 1.2, 0.2, 6)) },
  '.uno:ZoomMinus': { exec: (c) => c.setZoom(clamp(c.zoom / 1.2, 0.2, 6)) },
  '.uno:Zoom50Percent': { exec: (c) => c.setZoom(0.5) },
  '.uno:Zoom75Percent': { exec: (c) => c.setZoom(0.75) },
  '.uno:Zoom100Percent': { exec: (c) => c.setZoom(1) },
  '.uno:Zoom150Percent': { exec: (c) => c.setZoom(1.5) },
  '.uno:Zoom200Percent': { exec: (c) => c.setZoom(2) },
  '.uno:OptionsTreeDialog': { exec: (c) => c.setDialog('options') },
};
