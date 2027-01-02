// Calc's menus, toolbars, notebookbar and labels (the shell's createAppUi over Calc's
// upstream-ui.json) and its keymap.
import ui from '../generated/upstream-ui.json';
import { APP_REMOVED, createAppUi, isMac, type MenuEntry, type RibbonTab, type UpstreamUi } from '@shell/ui/labels.ts';
import { KeymapStore } from '../keymaps.ts';

export type { MenuEntry, RibbonTab, ToolEntry } from '@shell/ui/labels.ts';

/**
 * The context menu's Insert... and Delete... as submenus with the choices of the Insert Cells and
 * Delete Cells dialogs, which the Sheet menu and the shortcuts still open.
 */
const CELL_MENUS: Record<string, MenuEntry> = {
  '.uno:InsertCell': {
    cmd: '.uno:InsertCell',
    items: [
      { cmd: '.uno:InsertCellsDown', label: 'calc.shiftDown' }, { cmd: '.uno:InsertCellsRight', label: 'calc.shiftRight' }, { sep: true },
      { cmd: '.uno:InsertRowsBefore', label: 'calc.entireRowAbove' }, { cmd: '.uno:InsertRowsAfter', label: 'calc.entireRowBelow' }, { sep: true },
      { cmd: '.uno:InsertColumnsBefore', label: 'calc.entireColumnLeft' }, { cmd: '.uno:InsertColumnsAfter', label: 'calc.entireColumnRight' },
    ],
  },
  '.uno:DeleteCell': {
    cmd: '.uno:DeleteCell',
    items: [
      { cmd: 'app:DeleteCellsUp', label: 'calc.shiftUp' }, { cmd: 'app:DeleteCellsLeft', label: 'calc.shiftLeft' }, { sep: true },
      { cmd: '.uno:DeleteRows', label: 'calc.entireRow' }, { cmd: '.uno:DeleteColumns', label: 'calc.entireColumn' },
    ],
  },
};

/** The ribbon's styles end with Manage Styles (upstream: the sidebar's Styles deck). */
const BAD = '.uno:StyleApply?Style:string=Bad&FamilyName:string=CellStyles';
const upstream = ui as UpstreamUi;
const withStyles: UpstreamUi = {
  ...upstream,
  // The Navigator's menu of a comment (dropmenu.ui's Edit Comment and Delete Comment).
  popupmenus: { ...upstream.popupmenus, navigator: [{ cmd: '.uno:EditAnnotation' }, { cmd: '.uno:DeleteNote' }] },
  notebookbar: (upstream.notebookbar as RibbonTab[]).map((tab) => ({ ...tab, groups: tab.groups.map((g) => (g.includes(BAD) ? [...g, '.uno:DesignerDialog'] : g)) })),
};

export const calcUi = createAppUi(withStyles, new KeymapStore((() => { try { return localStorage; } catch { return null; } })()), {
  module: 'calc', popupEntries: CELL_MENUS, labels: ['.uno:DesignerDialog'],
  // Calc has a print preview of its own.
  removed: { ...APP_REMOVED, '.uno:PickList': APP_REMOVED['.uno:PickList']!.filter((s) => s !== '.uno:PrintPreview') },
});

export const { menubar, popupmenus, toolbars, notebookbar, menuLabel, buttonLabel, tooltip, keymap, commandForKeyEvent, shortcutText } = calcUi;

export { isMac };
