import { describe, expect, it } from 'vitest';
import { SlideTextEdit } from '../../src/presentation/textedit.ts';

const texts = (e: SlideTextEdit) => e.paras.map((p) => `${'\t'.repeat(Math.max(0, p.nDepth))}${p.aText}${p.bBulletState === false ? ' (no bullet)' : ''}`);

describe('the slide text edit', () => {
  it('types, splits and joins paragraphs, the caret following', () => {
    const e = new SlideTextEdit([], false);
    e.insertText('Hello world');
    e.setCaret({ nPara: 0, nIndex: 5 }, false);
    e.insertParagraph();
    expect(texts(e)).toEqual(['Hello', ' world']);
    expect(e.caret).toEqual({ nPara: 1, nIndex: 0 });
    e.deleteBackward();
    expect(texts(e)).toEqual(['Hello world']);
    expect(e.caret).toEqual({ nPara: 0, nIndex: 5 });
    e.deleteForward(true);
    expect(texts(e)).toEqual(['Helloworld']);
  });

  it('replaces the selection, copies it across paragraphs and pastes lines as paragraphs', () => {
    const e = new SlideTextEdit([{ aText: 'one two', nDepth: 0 }, { aText: 'three', nDepth: 1 }], true);
    e.setCaret({ nPara: 0, nIndex: 4 }, false);
    e.setCaret({ nPara: 1, nIndex: 2 }, true);
    expect(e.selectedText()).toBe('two\nth');
    e.insertText('a\nb');
    expect(texts(e)).toEqual(['one a', 'bree']);
    expect(e.caret).toEqual({ nPara: 1, nIndex: 1 });
  });

  it('changes the selected paragraphs\' level, switching their bullet on', () => {
    const e = new SlideTextEdit([{ aText: 'a', nDepth: 0, bBulletState: false }, { aText: 'b', nDepth: 0 }, { aText: 'c', nDepth: 0 }], true);
    e.setCaret({ nPara: 0, nIndex: 0 }, false);
    e.setCaret({ nPara: 1, nIndex: 1 }, true);
    e.changeLevel(1);
    expect(texts(e)).toEqual(['\ta', '\tb', 'c']);
    e.changeLevel(-3);
    expect(texts(e)).toEqual(['a', 'b', 'c']);
  });

  it('moves and deletes by words, and selects a word and a paragraph', () => {
    const e = new SlideTextEdit([{ aText: 'The quick fox', nDepth: -1 }], false);
    expect(e.caret).toEqual({ nPara: 0, nIndex: 13 });
    expect(e.prevWord()).toEqual({ nPara: 0, nIndex: 10 });
    e.setCaret({ nPara: 0, nIndex: 0 }, false);
    expect(e.nextWord()).toEqual({ nPara: 0, nIndex: 4 });
    e.selectWord({ nPara: 0, nIndex: 6 });
    expect(e.selectedText()).toBe('quick');
    e.selectParagraph(0);
    expect(e.selectedText()).toBe('The quick fox');
    e.setCaret({ nPara: 0, nIndex: 13 }, false);
    e.deleteBackward(true);
    expect(texts(e)).toEqual(['The quick ']);
  });

  it('undoes typing as one step and other changes one by one, and redoes them', () => {
    const e = new SlideTextEdit([], true);
    e.insertText('a'); e.insertText('b'); e.insertText('c');
    e.insertParagraph();
    e.changeLevel(1);
    e.insertText('d');
    expect(texts(e)).toEqual(['abc', '\td']);
    e.undo();
    expect(texts(e)).toEqual(['abc', '\t']);
    e.undo(); e.undo();
    expect(texts(e)).toEqual(['abc']);
    e.undo();
    expect(texts(e)).toEqual(['']);
    expect(e.canUndo()).toBe(false);
    e.redo();
    expect(texts(e)).toEqual(['abc']);
    // a change after an undo drops what could be redone
    e.insertText('!');
    expect(e.canRedo()).toBe(false);
  });
});
