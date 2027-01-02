// Presentation's menus, toolbars, notebookbar and labels (the shell's createAppUi over Impress's
// upstream-ui.json) and its keymap.
import ui from '../generated/upstream-ui.json';
import { createAppUi, isMac, type UpstreamUi } from '@shell/ui/labels.ts';
import { KeymapStore } from '../keymaps.ts';

import type { MenuEntry } from '@shell/ui/labels.ts';

export type { MenuEntry, RibbonTab, ToolEntry } from '@shell/ui/labels.ts';

/** Align Objects, which upstream's menus name only (its alignment toolbar shown as a menu, ToolbarAsMenuController), with its entries. */
const ALIGN_ENTRIES: MenuEntry[] = ['.uno:ObjectAlignLeft', '.uno:AlignCenter', '.uno:ObjectAlignRight', '', '.uno:AlignUp', '.uno:AlignMiddle', '.uno:AlignDown'].map((cmd) => (cmd ? { cmd } : { sep: true }));
const withAlign = (l: MenuEntry[]): MenuEntry[] => l.map((e) => (e.cmd === '.uno:ObjectAlign' ? { ...e, items: ALIGN_ENTRIES } : e.items ? { ...e, items: withAlign(e.items) } : e));
const upstream = ui as UpstreamUi;
const APP_UI: UpstreamUi = { ...upstream, menubar: withAlign(upstream.menubar as MenuEntry[]), popupmenus: {
  ...Object.fromEntries(Object.entries(upstream.popupmenus).map(([k, v]) => [k, withAlign(v as MenuEntry[])])),
  // the Navigator's menu of a slide and of an object (navigatorcontextmenu.ui's Rename)
  navigatorslide: [{ cmd: '.uno:RenameSlide' }], navigatorobject: [{ cmd: '.uno:NameGroup' }],
} };

export const presentationUi = createAppUi(APP_UI, new KeymapStore((() => { try { return localStorage; } catch { return null; } })()), { module: 'presentation' });

export const { menubar, popupmenus, toolbars, notebookbar, menuLabel, buttonLabel, tooltip, keymap, commandForKeyEvent, shortcutText } = presentationUi;

export { isMac };
