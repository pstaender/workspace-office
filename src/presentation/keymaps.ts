// Presentation's keyboard shortcut templates (Tools > Options > Keyboard Shortcuts): the
// application's keys, LibreOffice Impress's, and PowerPoint's for Windows and for Mac; and the
// store of the user's map, kept under Presentation's own key. The machinery is the suite's, in
// src/shell/keymaps.ts.
import ui from './generated/upstream-ui.json';
import {
  KeymapStore as ShellKeymapStore, SHELL_KEYMAP_EDITS, keymapChoiceOf, overlayKeymap,
  type KeyValueStorage, type Keymap, type KeymapChoice, type KeymapTemplates,
} from '@shell/keymaps.ts';

export * from '@shell/keymaps.ts';

export const KEYMAP_TEMPLATES = ['default', 'libreoffice', 'powerpointWindows', 'powerpointMac'] as const;
export type KeymapTemplate = (typeof KEYMAP_TEMPLATES)[number];

export const LIBREOFFICE_KEYMAP: Keymap = { ...(ui.shortcuts as Keymap) };

/**
 * The application's keys: LibreOffice Impress's, with the shell's changes (SHELL_KEYMAP_EDITS):
 * Ctrl+/ (Cmd+/) opens Search Commands, Ctrl+F (Cmd+F) Find & Replace, Shift+Ctrl+R is left to the
 * browser.
 */
export const DEFAULT_KEYMAP: Keymap = overlayKeymap(LIBREOFFICE_KEYMAP, SHELL_KEYMAP_EDITS);

const overlay = (o: Record<string, string | null>): Keymap => overlayKeymap(DEFAULT_KEYMAP, o);

/**
 * Microsoft PowerPoint for Windows ("Use keyboard shortcuts to create PowerPoint presentations",
 * support.microsoft.com, Windows tab), for the commands Presentation has, over the application's
 * keys: Ctrl+D duplicates the slide (Ctrl+M, F5, Shift+F5, Alt+Shift+Left and Right are Impress's too).
 */
export const POWERPOINT_WINDOWS_KEYMAP: Keymap = overlay({ D_MOD1: '.uno:DuplicateSlide' });

/**
 * Microsoft PowerPoint for Mac (the same page, macOS tab), over the application's keys (Cmd is
 * MOD1): Shift+Cmd+N inserts a slide, Shift+Cmd+D duplicates it, Shift+Cmd+Return starts the
 * show from the first slide and Cmd+Return from the current one.
 */
export const POWERPOINT_MAC_KEYMAP: Keymap = overlay({
  N_SHIFT_MOD1: '.uno:InsertSlide', D_SHIFT_MOD1: '.uno:DuplicateSlide',
  RETURN_SHIFT_MOD1: '.uno:Presentation', RETURN_MOD1: '.uno:PresentationCurrentSlide',
});

export const KEYMAPS: Record<KeymapTemplate, Keymap> = { default: DEFAULT_KEYMAP, libreoffice: LIBREOFFICE_KEYMAP, powerpointWindows: POWERPOINT_WINDOWS_KEYMAP, powerpointMac: POWERPOINT_MAC_KEYMAP };

export const PRESENTATION_KEYMAP_TEMPLATES: KeymapTemplates = { ids: KEYMAP_TEMPLATES, maps: KEYMAPS };

export const keymapChoice = (m: Keymap): KeymapChoice => keymapChoiceOf(PRESENTATION_KEYMAP_TEMPLATES, m);

/** Presentation's map in use, kept under `presentation:keymap` (LibreOffice keeps shortcuts per module). */
export class KeymapStore extends ShellKeymapStore {
  constructor(storage: KeyValueStorage | null) { super(storage, PRESENTATION_KEYMAP_TEMPLATES, 'presentation:keymap'); }
}
