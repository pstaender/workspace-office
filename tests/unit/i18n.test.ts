import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalogues, resolveUiLanguage, t, type UiTranslation } from '../../src/shell/i18n.ts';

const generated = (lang: string): UiTranslation => JSON.parse(readFileSync(new URL(`../../src/shell/generated/l10n/${lang}.json`, import.meta.url), 'utf8'));
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const en = catalogues.en!;

describe('translations', () => {
  it('has every text in English and German', () => {
    expect(Object.keys(catalogues.de!).sort()).toEqual(Object.keys(en).sort());
    expect(t('fonts.copyOf', { name: 'X' }, 'de')).toBe('Kopie von X');
  });

  it('has every text in French and Spanish, by hand or from LibreOffice', () => {
    for (const lang of ['fr', 'es']) {
      const shell = generated(lang).shell;
      expect(Object.keys(en).filter((k) => !(k in catalogues[lang]!) && !(k in shell)), lang).toEqual([]);
    }
  });

  it('has no text of its own that English lacks, and the same placeholders', () => {
    for (const [lang, cat] of Object.entries(catalogues)) {
      for (const [k, v] of Object.entries(cat)) {
        expect(en[k], `${lang} ${k}`).toBeDefined();
        expect(placeholders(v), `${lang} ${k}`).toEqual(placeholders(en[k]!));
      }
    }
    for (const lang of readdirSync(new URL('../../src/shell/generated/l10n/', import.meta.url)).map((f) => f.slice(0, -5))) {
      for (const [k, v] of Object.entries(generated(lang).shell)) expect(placeholders(v), `${lang} ${k}`).toEqual(placeholders(en[k]!));
    }
    // The list of Word's custom properties keeps its entries.
    for (const cat of Object.values(catalogues)) if (cat['docinfo.names']) expect(cat['docinfo.names'].split('|')).toHaveLength(en['docinfo.names']!.split('|').length);
  });

  it('has the menus, the ribbon and the shell in LibreOffice’s languages', () => {
    const de = generated('de');
    expect(de.commands['.uno:PickList']?.label).toBe('~Datei');
    expect(de.modules.writer!['.uno:InsertFootnote']?.label).toBe('~Fußnote');
    expect(de.ribbon.calc!.Home).toBe('~Start');
    expect(generated('fr').shell['restart.now']).toBe('Redémarrer maintenant');
    expect(generated('ja').commands['.uno:PickList']?.label).toBe('ファイル(~F)');
  });
});

describe('the user interface language', () => {
  const available = ['en', 'de', 'en-GB', 'pt', 'pt-BR', 'pa-IN', 'zh-CN', 'zh-TW', 'sr', 'sr-Latn'];
  it('follows the setting, else the browser', () => {
    expect(resolveUiLanguage('de', ['fr-FR'], available)).toBe('de');
    expect(resolveUiLanguage('auto', ['de-AT', 'en'], available)).toBe('de');
    expect(resolveUiLanguage(null, ['fr-FR', 'pt-PT'], available)).toBe('pt');
    expect(resolveUiLanguage('xx', ['pt-br'], available)).toBe('pt-BR');
    expect(resolveUiLanguage('auto', ['en-GB'], available)).toBe('en-GB');
    expect(resolveUiLanguage('auto', ['en-US'], available)).toBe('en');
    expect(resolveUiLanguage('auto', ['pa'], available)).toBe('pa-IN');
    expect(resolveUiLanguage('auto', ['sr-Latn-RS'], available)).toBe('sr');
    expect(resolveUiLanguage('auto', ['zh-HK'], available)).toBe('zh-TW');
    expect(resolveUiLanguage('auto', ['zh-Hant'], available)).toBe('zh-TW');
    expect(resolveUiLanguage('auto', ['zh'], available)).toBe('zh-CN');
    expect(resolveUiLanguage('auto', ['fr'], available)).toBe('en');
  });
});
