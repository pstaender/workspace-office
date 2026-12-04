# LanguageTool port: status

What of LanguageTool 6.8 (`v6.8`, see `upstream.json`) runs in the browser, and what is still
missing. How the port is made is in `PORTING.md`. Keep this file up to date with every port.

LanguageTool runs in a Web Worker (`src/shell/languagetool.worker.ts`) when Tools > Options >
LanguageTool is set to "in this browser". Other languages are checked by the Hunspell spelling
dictionaries, or by a LanguageTool server if one is configured.

## Languages

| Language | Variants checked in the browser | Rules | Spelling | Status |
| --- | --- | --- | --- | --- |
| English (`en`) | en-US, en-GB, en-CA, en-AU, en-NZ, en-ZA | grammar.xml, style.xml, the variants' grammar files, disambiguation, Java rules (64 of 77 files) | Morfologik (en_US, en_GB, ...) | ported |
| German (`de`) | de-DE, de-AT, de-CH | grammar.xml, style.xml, de-CH and de-DE-AT files, disambiguation, Java rules (92 of 99 files) | Hunspell (WebAssembly) with LanguageTool's de_DE/de_AT/de_CH dictionaries | ported |

The variants are `LOCAL_LANGUAGETOOL_LOCALES` in `src/shell/languagetool.ts`. The rules' own
examples pass (`tests/unit/languagetool/`): English 6134 of 6135 rule ids (one correct example
flagged, see `english-pattern-failures.txt`), German all 5265.

### Not ported yet

The other language modules of LanguageTool, with their number of Java files (a measure of the
work; each also has its XML rules, disambiguation and dictionaries):

| Language | Module | Java files | | Language | Module | Java files |
| --- | --- | --- | --- | --- | --- | --- |
| Arabic | `ar` | 38 | | Irish | `ga` | 23 |
| Asturian | `ast` | 3 | | Italian | `it` | 8 |
| Belarusian | `be` | 5 | | Japanese | `ja` | 3 |
| Breton | `br` | 7 | | Khmer | `km` | 8 |
| Catalan (and Valencian) | `ca` | 71 | | Lithuanian | `lt` | 2 |
| Chinese | `zh` | 5 | | Malayalam | `ml` | 4 |
| Crimean Tatar | `crh` | 5 | | Persian | `fa` | 9 |
| Danish | `da` | 2 | | Polish | `pl` | 14 |
| Dutch | `nl` | 24 | | Portuguese (pt-PT, pt-BR, pt-AO, pt-MZ) | `pt` | 58 |
| Esperanto | `eo` | 4 | | Romanian | `ro` | 8 |
| French | `fr` | 31 | | Russian | `ru` | 28 |
| Galician | `gl` | 12 | | Serbian | `sr` | 20 |
| German, simple language | `de-DE-x-simple-language` | 1 | | Slovak | `sk` | 5 |
| Greek | `el` | 11 | | Slovenian | `sl` | 2 |
| Icelandic | `is` | 1 | | Spanish | `es` | 30 |
| | | | | Swedish | `sv` | 6 |
| | | | | Tagalog | `tl` | 4 |
| | | | | Tamil | `ta` | 2 |
| | | | | Ukrainian | `uk` | 42 |

## Features

### Ported

- `languagetool-core`: 199 of 345 Java files. Sentence and word tokenizers, the analysis chain
  (tagging with Morfologik, chunking, disambiguation rules and XML disambiguation), pattern rules
  (`grammar.xml`, `style.xml`, filters, suggestions and synthesis), the Java rule base classes
  (spelling, word repeat, comma and whitespace, case, coherency, simple replace, wrong word in
  context, readability and others), Hunspell and Morfologik spellers with suggestions, the
  `/v2/check` JSON answer (`RuleMatchesAsJsonSerializer`).
- Libraries: morfologik-stemming (FSA dictionaries and spelling), segment (SRX sentence
  splitting), OpenNLP (English tagger and chunker models), jwordsplitter (German compounds),
  openregex.
- Writer uses: grammar, style and spelling checking (Tools > Options > LanguageTool), and the
  German compound analysis for automatic hyphenation ("Compound characters at line end", see
  `DIFFERENCES.md`), through the worker's `/hyphenation/split`.

### Missing

Most of what is missing needs a server, large data or a service, and is left out on purpose (also
by LanguageTool's own offline use). Files are named by their Java package under `org/languagetool`.

| Feature | Missing files | Why / what it needs |
| --- | --- | --- |
| n-gram confusion rules (their/there, German and English `ConfusionProbabilityRule`, `NgramProbabilityRule`, `UpperCaseNgramRule`, `ProhibitedCompoundRule`) | `rules/ngrams/*`, `languagemodel/*`, `rules/ConfusionSet*`, `rules/de/GermanConfusionProbabilityRule`, `rules/de/UpperCaseNgramRule`, `rules/de/ProhibitedCompoundRule`, `rules/en/EnglishConfusionProbabilityRule`, `rules/en/EnglishNgramProbabilityRule`, `rules/en/UpperCaseNgramRule` | LanguageTool's n-gram data (8 GB and more per language, Lucene indexes) |
| Remote and neural rules (premium, GRPC, BERT suggestion ranking) | `rules/RemoteRule*`, `rules/GRPC*`, `rules/ml/*`, `rules/BERTSuggestionRanking`, `languagemodel/bert/*`, `grpc/*` | LanguageTool's servers |
| False friends (for writers of another mother tongue) and bitext rules | `rules/patterns/FalseFriend*`, `rules/patterns/bitext/*`, `rules/bitext/*`, `bitext/*`, `rules/en/EnglishFor*FalseFriendRule` | a mother tongue setting in Writer; the rules' XML is available |
| Language identification | `language/identifier/*` | not needed: Writer gives the language |
| Translation suggestions (English for German speakers) | `rules/translation/*`, `rules/en/translation/*` | the BeoLingus dictionary |
| SymSpell speller and suggestion ordering experiments | `rules/spelling/symspell/*`, `rules/spelling/SymSpellRule`, `rules/spelling/suggestions/*`, `rules/spelling/morfologik/suggestions_ordering/*` | not used by the default configuration |
| Filters not yet ported | `rules/AbstractDateCheckFilter`, `AbstractMakeContractionsFilter`, `AbstractTextToNumberFilter`, `AdaptSuggestionsFilter`, `AddCommasFilter`, `CheckPostagsInSuggestionFilter`, `ConvertToSentenceCaseFilter`, `DictionaryMatchFilter`, `DictionarySpellMatchFilter`, `NewLineMatchFilter`, `ShortenedYearRangeChecker`, `SuggestionFilter`, `SuppressIfAnyRuleMatchesFilter`, `rules/de/AdaptSuggestionFilter`, `GermanSuppressMisspelledSuggestionsFilter`, `UppercaseNounReadingFilter`, `rules/en/AdvancedSynthesizerFilter`, `EnglishConvertToSentenceCaseFilter` | no English or German rule uses them in a way the tests show; port when one does |
| Rules not yet ported | `rules/AbstractCheckCaseRule`, `AbstractFillerWordsRule`, `AbstractPunctuationCheckRule`, `AbstractSpaceBeforeRule`, `AdvancedWordRepeatRule`, `WhitespaceBeforePunctuationRule`, `rules/de/MorfologikGermanyGermanSpellerRule`, `rules/spelling/hunspell/HunspellNoSuggestionRule`, `rules/spelling/ForeignLanguageChecker`, `VagueSpellChecker` | base classes of other languages' rules, or not used by English and German |
| Infrastructure | `MultiThreadedJLanguageTool`, `ResultCache`, `tools/Cache/*`, `tools/LtThreadPool*`, `tools/CircuitBreakers`, `tagging/ner/NERService`, `tagging/disambiguation/MultiWordChunker2`, `tokenizers/CompoundWordTokenizer`, `rules/en/GoogleStyleWordTokenizer`, dynamic languages (`DynamicLanguage`, `DynamicHunspellLanguage`, `DynamicMorfologikLanguage`), `LanguageBuilder` | threads, caches and services of the server; the worker checks one request at a time |

To see which upstream files have no port (for this table), list the module's Java files and
compare with `src/languagetool/languagetool/<module>/`:

```sh
cd upstream/languagetool/languagetool
git ls-tree -r --name-only HEAD languagetool-core/src/main/java | grep '\.java$' | while read f; do
  t=${f/src\/main\/java\//}; [ -f "../../../src/languagetool/languagetool/${t%.java}.ts" ] || echo "$f"
done
```
