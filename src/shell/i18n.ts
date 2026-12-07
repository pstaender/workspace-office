// Texts of the web shell itself (not upstream's labels, which come from LibreOffice's UI files), in
// the user interface's language (Tools > Options > Languages; by default the browser's): from the
// catalogues written by hand (src/shell/l10n), else LibreOffice's translation of the same English
// text (src/shell/generated/l10n, tools/upstream/gen-l10n.ts), else English.
import { readSetting, suiteKey } from './settings.ts';
import en from './l10n/en.ts';
import de from './l10n/de.ts';
import fr from './l10n/fr.ts';
import es from './l10n/es.ts';

/**
 * The catalogues written by hand (src/shell/l10n), which win over LibreOffice's translations: English,
 * the source; German, complete; French and Spanish, the texts LibreOffice's translations do not
 * have (the web version's own, and those it words differently). Another language's file may hold
 * texts of its own the same way.
 */
const CATALOGUES: Record<string, Catalogue> = { en, de, fr, es };

export type Catalogue = Record<string, string>;

/**
 * A language's user interface from LibreOffice's translations (src/shell/generated/l10n/<lang>.json,
 * tools/upstream/gen-l10n.ts): the shell's texts LibreOffice has the same English text for, the
 * command labels every app shares and each app's own (`modules.writer`), and the ribbons' tab labels.
 */
export interface UiTranslation {
  shell: Record<string, string>;
  commands: Record<string, { label?: string; context?: string; popup?: string; tooltip?: string }>;
  modules: Record<string, UiTranslation['commands']>;
  ribbon: Record<string, Record<string, string>>;
  /** Effects.xcu's labels (custom animation effects), by their path below Effects */
  effects?: Record<string, string>;
}

/** The setting of the user interface's language (Tools > Options > Languages): a language, or 'auto'. */
export const UI_LANGUAGE_SETTING = 'ui-language';
export const UI_LANGUAGE_AUTO = 'auto';

/** The generated translations, by language; loaded when chosen. Only in a browser (Vite's import.meta.glob). */
const TRANSLATIONS: Record<string, () => Promise<UiTranslation>> = typeof document === 'undefined' ? {} : Object.fromEntries(
  Object.entries(import.meta.glob<UiTranslation>('./generated/l10n/*.json', { import: 'default' }))
    .map(([path, load]) => [path.slice(path.lastIndexOf('/') + 1, -5), load]));

/** The languages the user interface exists in: English (upstream's own) and LibreOffice's translations. */
export function uiLanguages(): string[] {
  return ['en', ...Object.keys(TRANSLATIONS).filter((l) => l !== 'en').sort()];
}

/**
 * The language of the user interface for a setting: the language set, or with 'auto' (or a language
 * that is not there) the first of the browser's languages there is a translation for (`de-AT` takes
 * `de`, `pt` takes `pt`, `pa` takes `pa-IN`, Chinese takes zh-TW for Traditional and zh-CN otherwise);
 * English when there is none.
 */
export function resolveUiLanguage(setting: string | null, browser: readonly string[], available: readonly string[]): string {
  const has = new Map(available.map((l) => [l.toLowerCase(), l]));
  if (setting && setting !== UI_LANGUAGE_AUTO && has.has(setting.toLowerCase())) return has.get(setting.toLowerCase())!;
  for (const tag of browser) {
    const l = tag.toLowerCase();
    if (has.has(l)) return has.get(l)!;
    const primary = l.split('-')[0]!;
    if (primary === 'zh') {
      const zh = /-(hant|tw|hk|mo)\b/.test(l) ? 'zh-tw' : 'zh-cn';
      if (has.has(zh)) return has.get(zh)!;
    }
    if (has.has(primary)) return has.get(primary)!;
    const regional = available.find((a) => a.toLowerCase().startsWith(`${primary}-`));
    if (regional) return regional;
  }
  return 'en';
}

let current = 'en';
let translation: UiTranslation | undefined;

/** The setting of the user interface's language: a language, or 'auto' for the browser's. */
export function uiLanguageSetting(): string {
  return readSetting(suiteKey(UI_LANGUAGE_SETTING)) ?? UI_LANGUAGE_AUTO;
}

/** Sets the user interface's language ('auto': the browser's), for the next start of every app. */
export function setUiLanguageSetting(lang: string): void {
  try { localStorage.setItem(suiteKey(UI_LANGUAGE_SETTING), lang); } catch { /* storage unavailable */ }
}

/** The language a setting shows the user interface in, in this browser. */
export function uiLanguageFor(setting: string): string {
  const browser = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return resolveUiLanguage(setting, browser, uiLanguages());
}

/**
 * A language's name in the user interface's language (SvtLanguageTable::GetLanguageString), with its
 * own name after it where that differs, so that a language can be found again in any other one.
 */
export function languageName(lang: string): string {
  // 'standard': English (United States), as LibreOffice's English (USA), not American English.
  const name = (code: string, inLang: string) => {
    try { return new Intl.DisplayNames([inLang], { type: 'language', languageDisplay: 'standard' }).of(code) ?? code; } catch { return code; }
  };
  const tag = lang === 'en' ? 'en-US' : lang;
  const here = name(tag, current), own = name(tag, tag);
  return own && own !== here && own !== tag ? `${here} (${own})` : here;
}

/** The language the user interface is shown in. */
export function uiLanguage(): string {
  return current;
}

/** A label of Effects.xcu (`UserInterface.Effects.<preset id>` …) in the user interface's language; the English one when it has none. */
export function effectLabel(sPath: string, sEnglish: string): string {
  return translation?.effects?.[sPath] ?? sEnglish;
}

/** The loaded translation of the user interface's language; none for English. */
export function uiTranslation(): UiTranslation | undefined {
  return translation;
}

/**
 * Loads the language the setting names (or the browser's, for 'auto'). Runs when this module loads,
 * before any text is shown, and again from an app's start once defaultSettings.json is read (which
 * may set the default). A change of the setting takes effect at the next start, as in LibreOffice.
 */
export async function loadUiLanguage(): Promise<void> {
  if (typeof document === 'undefined') return;
  const lang = uiLanguageFor(uiLanguageSetting());
  if (lang === current && (lang === 'en' || translation)) return;
  try {
    translation = lang === 'en' ? undefined : await TRANSLATIONS[lang]!();
    current = lang;
  } catch (e) {
    console.warn(`The user interface in ${lang} could not be loaded:`, e);
  }
  document.documentElement.lang = current;
}
await loadUiLanguage();

/**
 * A text of the shell by key, with {name} placeholders filled in: the language's catalogue here,
 * else LibreOffice's translation of the same English text, else English.
 */
export function t(key: string, vars: Record<string, string | number> = {}, lang = current): string {
  const s = CATALOGUES[lang]?.[key] ?? (lang === current ? translation?.shell[key] : undefined) ?? en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** For tests: every key of a catalogue exists in English. */
export const catalogues = CATALOGUES;
