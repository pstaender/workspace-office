// Generates src/shell/generated/biblio.json: the sample bibliography database LibreOffice installs
// for every user (extras/source/database/biblio.dbf and its memo file biblio.dbt, dBASE III), as
// rows of the 34 fields of a bibliography entry in ToxAuthorityField order, the type as its number.
// Deleted records are left out.
import { readFileSync, writeFileSync } from 'node:fs';

const dir = 'upstream/core/extras/source/database';
const dbf = readFileSync(`${dir}/biblio.dbf`);
const dbt = readFileSync(`${dir}/biblio.dbt`);
const nRecords = dbf.readUInt32LE(4), nHeader = dbf.readUInt16LE(8), nRecLen = dbf.readUInt16LE(10);

interface Field { name: string; type: string; len: number; offset: number }
const fields: Field[] = [];
for (let i = 32, offset = 1; dbf[i] !== 0x0d; i += 32) {
  const name = dbf.subarray(i, i + 11).toString('latin1').replace(/\0.*$/, '');
  const len = dbf[i + 16]!;
  fields.push({ name, type: String.fromCharCode(dbf[i + 11]!), len, offset });
  offset += len;
}

// The database's code page byte (0x1d: not set) - the text is UTF-8 since LibreOffice writes it so.
const decode = (b: Buffer) => new TextDecoder('utf-8').decode(b);
/** A dBASE III memo: 512 byte blocks from the block number, up to 0x1a 0x1a. */
function memo(block: number): string {
  if (!block) return '';
  const start = block * 512;
  let end = dbt.indexOf(Buffer.from([0x1a, 0x1a]), start);
  if (end < 0) end = dbt.length;
  return decode(dbt.subarray(start, end));
}

// The columns of the database in ToxAuthorityField order (bibconfig.cxx's default mapping:
// Identifier, Type, Address, Annote, Author, Booktitle, ... ISBN, LocalURL).
const COLUMNS = ['Identifier', 'Type', 'Address', 'Annote', 'Author', 'Booktitle', 'Chapter', 'Edition', 'Editor', 'Howpublish',
  'Institutn', 'Journal', 'Month', 'Note', 'Number', 'Organizat', 'Pages', 'Publisher', 'School', 'Series', 'Title', 'RepType',
  'Volume', 'Year', 'URL', 'Custom1', 'Custom2', 'Custom3', 'Custom4', 'Custom5', 'ISBN', 'LocalURL'];
const AUTH_FIELD_END = 34;

const rows: string[][] = [];
for (let r = 0; r < nRecords; r++) {
  const rec = dbf.subarray(nHeader + r * nRecLen, nHeader + (r + 1) * nRecLen);
  if (rec[0] === 0x2a) continue; // deleted
  const value = (name: string): string => {
    const f = fields.find((x) => x.name === name);
    if (!f) return '';
    const raw = rec.subarray(f.offset, f.offset + f.len);
    if (f.type === 'M') return memo(parseInt(raw.toString('latin1').trim() || '0', 10)).trim();
    return decode(raw).trimEnd();
  };
  const row = Array.from({ length: AUTH_FIELD_END }, (_, i) => (COLUMNS[i] ? value(COLUMNS[i]) : ''));
  if (!row[0]) continue;
  rows.push(row);
}

writeFileSync('src/shell/generated/biblio.json', JSON.stringify(rows, null, 0).replace(/\],\[/g, '],\n[') + '\n');
console.log(`biblio.json: ${rows.length} entries`);
