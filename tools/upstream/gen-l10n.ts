// Generates src/shell/generated/l10n/<lang>.json, the user interface in every language LibreOffice is
// translated into, from LibreOffice's translations (upstream/translations, the .po files of the
// `translations` repository at core's tag; see upstream.json and tools/upstream/fetch.sh):
//
// - `commands`, `modules`: the translated labels of the commands each app's upstream-ui.json names
//   (officecfg's GenericCommands.xcu, overridden by the module's WriterCommands.xcu or CalcCommands.xcu,
//   as tools/upstream/gen-ui.ts reads the English ones). `commands` holds what every app shares,
//   `modules.<app>` what differs. Only translated fields are written: the app falls back to the
//   English one field by field, as LibreOffice shows an untranslated string in English.
// - `ribbon.<app>`: the notebookbar's tab labels (notebookbar.ui, from the module's messages.po).
// - `effects`: the labels of Effects.xcu (custom animation effects, their properties, the
//   categories of the presets, and the slide transitions' sets, variants and groups), by their node
//   path below Effects (`UserInterface.Effects.<id>`, `UserInterface.Properties.<id>`,
//   `Presets.Entrance.<id>`, `UserInterface.TransitionSets.<id>`).
// - `shell`: the web shell's own texts (src/shell/i18n.ts's English catalogue) that have the same
//   English text in LibreOffice's translations: they take LibreOffice's translation of it (the most
//   frequent one where it has several). A language's catalogue in i18n.ts, written by hand, wins over these.
//
// Run after `npm run upstream:fetch` and gen-ui.ts (part of `npm run upstream:gen`).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORE, ROOT, TRANSLATIONS, requireCore } from './lib.ts';
import { catalogues } from '../../src/shell/i18n.ts';

requireCore();
if (!existsSync(join(TRANSLATIONS, 'source'))) {
  console.error('upstream/translations is missing. Run: npm run upstream:fetch');
  process.exit(2);
}

/** The apps whose command labels and ribbon are translated: their module's files. */
const MODULES = [
  { app: 'writer', xcu: 'WriterCommands.xcu', po: 'sw/messages.po', notebookbar: 'sw/uiconfig/swriter/ui/notebookbar.ui' },
  { app: 'calc', xcu: 'CalcCommands.xcu', po: 'sc/messages.po', notebookbar: 'sc/uiconfig/scalc/ui/notebookbar.ui' },
  { app: 'presentation', xcu: 'DrawImpressCommands.xcu', po: 'sd/messages.po', notebookbar: 'sd/uiconfig/simpress/ui/notebookbar.ui' },
];

interface PoEntry { ctx: string; id: string; str: string; ui: boolean }

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' };
/** A quoted .po string; an escape gettext does not know keeps its backslash. */
const unquote = (l: string) => l.slice(1, -1).replace(/\\(.)/g, (m, c: string) => ESCAPES[c] ?? m);

/** A .po file's entries; a fuzzy or untranslated one has an empty `str`. */
function readPo(file: string): PoEntry[] {
  if (!existsSync(file)) return [];
  const out: PoEntry[] = [];
  const str = (block: string, key: string) => {
    const m = new RegExp(`^${key} ((?:".*"\\n?)+)`, 'm').exec(block);
    return m ? m[1]!.trim().split('\n').map(unquote).join('') : undefined;
  };
  for (const block of readFileSync(file, 'utf8').split(/\n\n+/)) {
    const id = str(block, 'msgid');
    if (!id) continue;
    const s = /^#, .*fuzzy/m.test(block) ? '' : str(block, 'msgstr') ?? '';
    out.push({ ctx: str(block, 'msgctxt') ?? '', id, str: s, ui: /^#: .*\.ui:\d+/m.test(block) });
  }
  return out;
}

type Fields = { label?: string; context?: string; popup?: string; tooltip?: string };
const FIELD: Record<string, keyof Fields> = { Label: 'label', ContextLabel: 'context', PopupLabel: 'popup', TooltipLabel: 'tooltip' };

/** officecfg UI.po: the command fields of one .xcu file, in file order (`[cmd, field, text]`). */
function xcuFields(entries: PoEntry[], xcu: string): [string, keyof Fields, string][] {
  const out: [string, keyof Fields, string][] = [];
  for (const e of entries) {
    const [file, path, prop] = e.ctx.split('\n');
    if (file !== xcu || !path || !prop || !FIELD[prop]) continue;
    // The node path, its names joined by dots: ..GenericCommands.UserInterface.Commands..uno:Bold.
    const at = path.includes('..uno:') ? path.indexOf('..uno:') : path.indexOf('.vnd.sun.star.');
    const cmd = at < 0 ? undefined : path.slice(at + 1);
    if (cmd) out.push([cmd, FIELD[prop]!, e.str]);  // '' when untranslated
  }
  return out;
}

/** The context of each notebookbar tab's label (`WriterNotebookbar|HomeLabel`), by tab id (`Home`). */
function ribbonContexts(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of readFileSync(join(CORE, file), 'utf8').matchAll(/<object class="GtkLabel" id="(\w+)Label">(?:\s*<property name="(?!label")[^"]*">[^<]*<\/property>)*\s*<property name="label" translatable="yes" context="([^"]+)"/g)) out[m[1]!] = m[2]!;
  return out;
}

// The shell's English texts are matched without mnemonics, with "..." as "…", and with British
// spellings as LibreOffice's American ones; a case-insensitive match is the fallback.
const stripMnemonic = (s: string, ui: boolean) => s.replace(/\((?:~|_)[^)]\)/g, '').replace(/~/g, '').replace(ui ? /_(?=\S)/g : /(?!)/g, '').trim();
const key = (s: string) => s.replace(/\.\.\.$/, '…').replace(/olour/g, 'olor').replace(/entre\b/g, 'enter');

const english = catalogues.en as Record<string, string>;
const OUT = join(ROOT, 'src/shell/generated/l10n');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const uis = Object.fromEntries(MODULES.map((m) => [m.app, JSON.parse(readFileSync(join(ROOT, `src/${m.app}/generated/upstream-ui.json`), 'utf8')) as { labels: Record<string, Fields>; notebookbar: { id: string }[] }]));
const contexts = Object.fromEntries(MODULES.map((m) => [m.app, ribbonContexts(m.notebookbar)]));
const POS = JSON.parse(readFileSync(join(ROOT, 'upstream.json'), 'utf8')).translations.sparse
  .map((p: string) => p.replace('source/*/', '')).filter((p: string) => p.endsWith('messages.po'));

// The languages LibreOffice is localised into (solenv/inc/langlist.mk's completelangiso; the
// translations repository also has some it does not build), but en-US, the source.
const SUPPORTED = new Set(/^completelangiso=((?:.*\\\n)*.*)/m.exec(readFileSync(join(CORE, 'solenv/inc/langlist.mk'), 'utf8'))![1]!.replace(/\\/g, ' ').split(/\s+/).filter(Boolean));
const languages = readdirSync(join(TRANSLATIONS, 'source'))
  .filter((l) => SUPPORTED.has(l) && l !== 'en-US' && statSync(join(TRANSLATIONS, 'source', l)).isDirectory()).sort();
const summary: string[] = [];
for (const lang of languages) {
  const dir = join(TRANSLATIONS, 'source', lang);
  const officecfg = readPo(join(dir, 'officecfg/registry/data/org/openoffice/Office/UI.po'));
  const generic = xcuFields(officecfg, 'GenericCommands.xcu');

  // Each app's labels: the generic fields, then the module's (an untranslated module field drops the
  // generic translation, whose English text the module replaced).
  const perApp: Record<string, Record<string, Fields>> = {};
  for (const m of MODULES) {
    const used = uis[m.app]!.labels;
    const out: Record<string, Fields> = {};
    for (const [cmd, f, text] of generic) if (used[cmd] && text) (out[cmd] ??= {})[f] = text;
    const own = xcuFields(officecfg, m.xcu);
    for (const [cmd, f, text] of own) {
      if (!used[cmd]) continue;
      if (text) (out[cmd] ??= {})[f] = text;
      else if (out[cmd]) delete out[cmd][f];
    }
    // Translations equal to the English text add nothing.
    for (const [cmd, fields] of Object.entries(out)) {
      for (const f of Object.keys(fields) as (keyof Fields)[]) if (fields[f] === used[cmd]?.[f]) delete fields[f];
      if (!Object.keys(fields).length) delete out[cmd];
    }
    perApp[m.app] = out;
  }
  // What every app has alike goes to `commands`, the rest to `modules.<app>`.
  const commands: Record<string, Fields> = {};
  const modules: Record<string, Record<string, Fields>> = Object.fromEntries(MODULES.map((m) => [m.app, {}]));
  const allCmds = new Set(MODULES.flatMap((m) => Object.keys(perApp[m.app]!)));
  for (const cmd of [...allCmds].sort()) {
    const vals = MODULES.map((m) => perApp[m.app]![cmd]);
    const same = vals.every((v) => v && JSON.stringify(v) === JSON.stringify(vals[0]))
      && MODULES.every((m) => JSON.stringify(uis[m.app]!.labels[cmd]) === JSON.stringify(uis[MODULES[0]!.app]!.labels[cmd]));
    if (same) commands[cmd] = vals[0]!;
    else MODULES.forEach((m, k) => { if (vals[k]) modules[m.app]![cmd] = vals[k]!; });
  }

  // Effects.xcu's labels.
  const effects: Record<string, string> = {};
  for (const e of officecfg) {
    const [file, path, prop] = e.ctx.split('\n');
    if (file !== 'Effects.xcu' || prop !== 'Label' || !e.str || !path?.startsWith('..Effects.')) continue;
    if (/^\.\.Effects\.(UserInterface\.(Effects|Properties|TransitionSets|TransitionVariants|TransitionGroups)|Presets)\./.test(path) && e.str !== e.id) effects[path.slice('..Effects.'.length)] = e.str;
  }

  // The ribbons' tab labels.
  const ribbon: Record<string, Record<string, string>> = {};
  const messages: Record<string, PoEntry[]> = {};
  for (const p of POS) messages[p] = readPo(join(dir, p));
  for (const m of MODULES) {
    const byCtx = new Map(messages[m.po]!.filter((e) => e.str).map((e) => [e.ctx, e.str]));
    ribbon[m.app] = {};
    for (const tab of uis[m.app]!.notebookbar) {
      const s = byCtx.get(contexts[m.app]![tab.id] ?? '');
      if (s) ribbon[m.app]![tab.id] = s;
    }
  }

  // The shell's texts: LibreOffice's translations of the same English text.
  const counts = new Map<string, Map<string, number>>();
  const add = (en: string, tr: string, ui: boolean) => {
    if (!tr) return;
    // %PRODUCTNAME is the shell's {product}, and the theme colours' placeholders are {theme} and {percentage}.
    const holes = (x: string) => x.replace(/%PRODUCTNAME/g, '{product}').replace(/\$THEME_NAME/g, '{theme}').replace(/\$PERCENTAGE/g, '{percentage}');
    const a = holes(key(stripMnemonic(en, ui))), b = holes(stripMnemonic(tr, ui));
    if (!a || !b) return;
    const count = (x: string, y: string) => {
      if (!x || !y) return;
      let m = counts.get(x);
      if (!m) counts.set(x, (m = new Map()));
      m.set(y, (m.get(y) ?? 0) + 1);
    };
    count(a, b);
    // A field's label ("_User interface:") is the shell's without the colon.
    if (/:$/.test(a)) count(a.slice(0, -1).trimEnd(), b.replace(/\s*[:：]$/, ''));
  };
  for (const e of officecfg) add(e.id, e.str, false);
  for (const p of POS) for (const e of messages[p]!) add(e.id, e.str, e.ui);
  const lower = new Map<string, string>();
  for (const k of counts.keys()) if (!lower.has(k.toLowerCase())) lower.set(k.toLowerCase(), k);
  const shell: Record<string, string> = {};
  for (const [k, en] of Object.entries(english)) {
    const n = key(en);
    const ci = lower.get(n.toLowerCase());
    const m = counts.get(n) ?? (ci === undefined ? undefined : counts.get(ci));
    if (!m) continue;
    let best = '', most = 0;
    for (const [tr, c] of m) if (c > most) { best = tr; most = c; }
    if (en.endsWith('…')) best = best.replace(/\.\.\.$/, '…');
    // The English text's punctuation at the end and case at the start, which a translation may
    // have from a label of LibreOffice's that matched apart from them.
    if (!/[:：]$/.test(en)) best = best.replace(/\s*[:：]$/, '');
    const first = en.charAt(0);
    if (first !== first.toLowerCase()) best = best.charAt(0).toLocaleUpperCase(lang) + best.slice(1);
    else if (first !== first.toUpperCase()) best = best.charAt(0).toLocaleLowerCase(lang) + best.slice(1);
    // A translation that lost or added a placeholder (a translator's %PRODUCTNAME left out) is not used.
    const holes = (x: string) => [...x.matchAll(/\{(\w+)\}/g)].map((h) => h[1]).sort().join();
    if (holes(best) !== holes(en)) continue;
    // Also when the same as English (French "Page"): the text is translated, not missing.
    shell[k] = best;
  }

  writeFileSync(join(OUT, `${lang}.json`), `${JSON.stringify({ shell, commands, modules, ribbon, effects })}\n`);
  summary.push(`${lang} ${Object.keys(shell).length}/${Object.keys(commands).length + Object.values(modules).reduce((n, x) => n + Object.keys(x).length, 0)}`);
}
console.log(`src/shell/generated/l10n: ${languages.length} languages (shell texts/commands): ${summary.join(', ')}`);
