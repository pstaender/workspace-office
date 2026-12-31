// Insert > Special Character and Insert > Formatting Mark for every app: the commands of a table are
// made with the app's way of inserting a text (SwTextShell::ExecInsert, ScCellShell's and
// DrawViewShell's SID_CHARMAP and SID_INSERT_RLM ... SID_INSERT_WJ, with the characters of
// svx's CHAR_* constants).
import type { CommandTable } from './commands.ts';
import type { AppController } from './appcontroller.ts';

const MARKS: Record<string, string> = {
  '.uno:InsertNonBreakingSpace': '\u00a0',
  '.uno:InsertHardHyphen': '\u2011',
  '.uno:InsertSoftHyphen': '\u00ad',
  '.uno:InsertNarrowNobreakSpace': '\u202f',
  '.uno:InsertZWSP': '\u200b',
  '.uno:InsertWJ': '\u2060',
  '.uno:InsertLRM': '\u200e',
  '.uno:InsertRLM': '\u200f',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function insertCharCommands<C extends AppController<any, any, any>>(insert: (c: C, s: string) => void, enabled?: (c: C) => boolean): CommandTable<C> {
  const out: CommandTable<C> = { '.uno:InsertSymbol': { exec: (c) => c.setDialog('specialchar'), enabled } };
  for (const [k, s] of Object.entries(MARKS)) out[k] = { exec: (c) => insert(c, s), enabled };
  return out;
}
