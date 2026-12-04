// Writer for the shared UI (src/shell/ui): its commands, menus and labels, popup menu
// controllers, its page of Tools > Options and its ribbon.
import { t } from '@shell/i18n.ts';
import type { AppRegistry, OptionsPage } from '@shell/ui/registry.ts';
import type { Controller } from '../controller.ts';
import { COMMANDS } from '../commands.ts';
import { POPUP_CONTROLLERS } from '../popupcontrollers.ts';
import { writerUi } from './labels.ts';
import { WRITER_RIBBON } from './Ribbon.tsx';
import { SwCompareMode } from '@lo/sw/source/core/doc/doccomp.ts';

/** Tools > Options' Writing page: automatic spell checking, and how hyperlinks open. */
const WRITING_PAGE: OptionsPage<Controller> = {
  id: 'writing',
  after: 'fonts',
  label: () => t('options.writing'),
  render: (c) => <>
    <h3>{t('options.writing')}</h3>
    <label className="check"><input type="checkbox" name="autospell" defaultChecked={c.onlineSpell} /> {t('options.autospell')}</label>
    <p className="muted">{t('options.autospellHint')}</p>
    <label className="check"><input type="checkbox" name="ctrlclick" defaultChecked={c.ctrlClickHyperlink} /> {t('options.ctrlClick')}</label>
  </>,
  apply: (c, f) => {
    c.onlineSpell = f.get('autospell') === 'on';
    c.ctrlClickHyperlink = f.get('ctrlclick') === 'on';
  },
};

/**
 * Tools > Options > Writer > Comparison (optcomparison.ui, SwCompareOptionsTabPage): how Compare
 * Document compares. Without RSIDs, its frame about them is left out.
 */
const COMPARISON_PAGE: OptionsPage<Controller> = {
  id: 'comparison',
  after: 'writing',
  label: () => t('options.comparison'),
  render: (c) => {
    const mode = c.compareOptions.eCmpMode;
    return <>
      <h3>{t('options.compareDocuments')}</h3>
      <label className="check"><input type="radio" name="comparemode" value={SwCompareMode.Auto} defaultChecked={mode === SwCompareMode.Auto} /> {t('options.compareAuto')}</label>
      <label className="check"><input type="radio" name="comparemode" value={SwCompareMode.ByWord} defaultChecked={mode === SwCompareMode.ByWord} /> {t('options.compareByWord')}</label>
      <label className="check"><input type="radio" name="comparemode" value={SwCompareMode.ByChar} defaultChecked={mode === SwCompareMode.ByChar} /> {t('options.compareByChar')}</label>
    </>;
  },
  apply: (c, f) => {
    const eCmpMode = Number(f.get('comparemode') ?? SwCompareMode.Auto) as SwCompareMode;
    c.compareOptions = { ...c.compareOptions, eCmpMode };
  },
};

/**
 * Tools > Options > Writer > Formatting Aids (optformataidspage.ui, SwShdwCursorOptionsTabPage),
 * reduced to its "Hidden characters": hidden text shown with View > Formatting Marks.
 */
const FORMATTING_AIDS_PAGE: OptionsPage<Controller> = {
  id: 'formattingaids',
  after: 'comparison',
  label: () => t('options.formattingAids'),
  render: (c) => <>
    <h3>{t('options.displayFormatting')}</h3>
    <label className="check"><input type="checkbox" name="hiddenchar" defaultChecked={c.viewOpt.m_nCoreOptions.bCharHidden} /> {t('options.hiddenChars')}</label>
  </>,
  apply: (c, f) => {
    const bHidden = c.viewOpt.IsShowHiddenChar();
    c.viewOpt.SetShowHiddenChar(f.get('hiddenchar') === 'on');
    c.applyViewOptions(bHidden !== c.viewOpt.IsShowHiddenChar());
  },
};

export const WRITER_REGISTRY: AppRegistry<Controller> = {
  commands: COMMANDS,
  ui: writerUi,
  popupControllers: POPUP_CONTROLLERS,
  optionsPages: [WRITING_PAGE, COMPARISON_PAGE, FORMATTING_AIDS_PAGE],
  ribbon: WRITER_RIBBON,
};
