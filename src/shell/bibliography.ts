// The bibliography database (Tools > Bibliography Database, and the source of Insert > Table of
// Contents and Index > Bibliography Entry): LibreOffice's per-user database/biblio, shared by the
// suite. Here it is kept in local storage (suiteKey('bibliography')) as rows of the 34 fields of a
// bibliography entry in ToxAuthorityField order (the type as its number). Until the user changes
// it, it is the sample LibreOffice installs (generated/biblio.json from extras/source/database).
import BIBLIO from './generated/biblio.json';
import { suiteKey } from './settings.ts';

/** The number of fields of an entry (ToxAuthorityField's AUTH_FIELD_END). */
export const BIBLIO_FIELDS = 34;

const normalise = (row: readonly string[]): string[] => Array.from({ length: BIBLIO_FIELDS }, (_, i) => String(row[i] ?? ''));

/** The database's entries, sorted by short name as the database view shows them. */
export function loadBibliography(): string[][] {
  let rows: unknown = null;
  try {
    const v = localStorage.getItem(suiteKey('bibliography'));
    if (v !== null) rows = JSON.parse(v);
  } catch { /* storage may be unavailable, or the value broken */ }
  const list = Array.isArray(rows) ? (rows as unknown[]).filter(Array.isArray) as string[][] : (BIBLIO as string[][]);
  return list.map(normalise);
}

/** Stores the database's entries. */
export function saveBibliography(rows: readonly (readonly string[])[]): void {
  try { localStorage.setItem(suiteKey('bibliography'), JSON.stringify(rows.map(normalise))); } catch { /* storage may be full or unavailable */ }
}

/** The entry with the short name, if the database has it. */
export function findBibliographyEntry(rows: readonly string[][], sIdentifier: string): string[] | null {
  return rows.find((r) => r[0] === sIdentifier) ?? null;
}
