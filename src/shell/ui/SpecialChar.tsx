// Insert > Special Character (cui's SvxCharacterMap, reduced to a grid of common characters without
// the font and the recent and favourite characters), for every app, and the grid itself.
import { useState } from 'react';
import type { AppController } from '../appcontroller.ts';
import { t } from '../i18n.ts';
import { Modal } from './Dialogs.tsx';

// The characters offered first by the Special Characters dropdown, then common symbols.
const SPECIAL_CHARS = [...'“”‘’„«»‹›–—…•·€£¥¢$©®™§¶†‡°±×÷≠≈≤≥∞√∑∏∫π∆µΩαβγδελσφ→←↑↓↔⇒⇔✓✗★☆♥♦♣♠½¼¾¹²³‰′″№℃'];

/** The grid of special characters (SvxCharacterMap's), with the code point of the one under the pointer. */
export function CharMap({ onPick, hint }: { onPick: (ch: string) => void; hint: string }) {
  const [hover, setHover] = useState('');
  return (
    <>
      <div className="charmap" role="grid" aria-label={t('specialchar.characters')}>
        {SPECIAL_CHARS.map((ch) => (
          <button key={ch} type="button" title={`U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`}
            onMouseEnter={() => setHover(ch)} onFocus={() => setHover(ch)} onClick={() => onPick(ch)}>{ch}</button>
        ))}
      </div>
      <p className="muted">{hover ? `U+${hover.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` : hint}</p>
    </>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function SpecialCharDialog({ c, onInsert }: { c: AppController<any, any, any>; onInsert: (ch: string) => void }) {
  return (
    <Modal c={c} title={t('specialchar.title')} wide>
      <CharMap onPick={(ch) => { onInsert(ch); c.setDialog(null); c.focusEditor(); }} hint={t('specialchar.hint')} />
      <footer><button onClick={() => c.setDialog(null)}>{t('common.close')}</button></footer>
    </Modal>
  );
}
