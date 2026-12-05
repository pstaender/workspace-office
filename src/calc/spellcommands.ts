// Calc's spelling commands: Tools > Automatic Spell Checking (SID_AUTOSPELL_CHECK, ScTabViewShell::
// Execute in tabvwsh3.cxx) and Tools > Spelling (SID_SPELL_DIALOG, ScSpellDialogChildWindow).
// The spell checker, its dictionaries and the setting are the shell's, shared with Writer.
import type { CommandTable } from '@shell/commands.ts';
import type { Controller } from './controller.ts';

export const SPELL_COMMANDS: CommandTable<Controller> = {
  '.uno:SpellOnline': { exec: (c) => { c.onlineSpell = !c.onlineSpell; }, checked: (c) => c.onlineSpell },
  '.uno:SpellDialog': { exec: (c) => c.startSpelling() },
};
