import { describe, expect, it } from 'vitest';
import ui from '../../src/calc/generated/upstream-ui.json';
import { DEFAULT_KEYMAP, EXCEL_MAC_KEYMAP, EXCEL_WINDOWS_KEYMAP, KEYMAPS, KEYMAP_TEMPLATES, commandForEvent, isKeyName, keymapChoice } from '../../src/calc/keymaps.ts';

describe("Calc's keymap templates", () => {
  it('are all different and recognised', () => {
    for (const id of KEYMAP_TEMPLATES) expect(keymapChoice({ ...KEYMAPS[id] })).toBe(id);
  });

  it('bind only key names and upstream or application commands', () => {
    // upstream's commands with labels, and those without (SID_AUTO_SUM) that Calc registers
    const known = new Set([...Object.keys(ui.labels), '.uno:AutoSum']);
    for (const id of KEYMAP_TEMPLATES) for (const [k, cmd] of Object.entries(KEYMAPS[id])) {
      expect(isKeyName(k), k).toBe(true);
      expect(cmd.startsWith('app:') || known.has(cmd), `${id} ${k} ${cmd}`).toBe(true);
    }
  });

  it("leaves the browser's zoom keys alone by default", () => {
    for (const k of ['ADD_MOD1', 'ADD_SHIFT_MOD1', 'SUBTRACT_MOD1', 'EQUAL_MOD1']) expect(DEFAULT_KEYMAP[k]).toBeUndefined();
    const ev = (code: string, key: string, m: object) => ({ code, key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: true, ...m });
    const mac = { metaKey: true }, pc = { ctrlKey: true };
    const cmd = (code: string, key: string, m: object, bMac: boolean) => commandForEvent(DEFAULT_KEYMAP, ev(code, key, m), bMac)?.cmd;
    // US and German keyboards, on a Mac (Option's characters) and elsewhere (AltGr's)
    for (const [code, key, bMac] of [['Equal', '≠', true], ['Equal', '=', false], ['BracketRight', '±', true], ['BracketRight', '~', false], ['NumpadAdd', '+', true]] as const) {
      expect(cmd(code, key, bMac ? mac : pc, bMac), `${code} ${key}`).toBe('.uno:InsertCell');
    }
    for (const [code, key, bMac] of [['Minus', '–', true], ['Minus', '-', false], ['Slash', '–', true], ['Slash', '-', false]] as const) {
      expect(cmd(code, key, bMac ? mac : pc, bMac), `${code} ${key}`).toBe('.uno:DeleteCell');
    }
  });

  it('delete everything with Delete and Backspace by default, and ask with Ctrl+Backspace', () => {
    expect([DEFAULT_KEYMAP.DELETE, DEFAULT_KEYMAP.BACKSPACE, DEFAULT_KEYMAP.BACKSPACE_MOD1]).toEqual(['app:DeleteAll', 'app:DeleteAll', '.uno:Delete']);
    for (const m of [KEYMAPS.libreoffice, EXCEL_WINDOWS_KEYMAP, EXCEL_MAC_KEYMAP]) {
      expect([m.DELETE, m.BACKSPACE, m.BACKSPACE_MOD1]).toEqual(['.uno:ClearContents', '.uno:Delete', '.uno:GoToCurrentCell']);
    }
  });

  it("have Calc's navigation keys and Excel's own", () => {
    expect(DEFAULT_KEYMAP.DOWN_MOD1).toBe('.uno:GoDownToEndOfData');
    expect(DEFAULT_KEYMAP.DIVIDE_MOD1).toBe('.uno:CommandPopup');
    expect(EXCEL_WINDOWS_KEYMAP.EQUAL_MOD2).toBe('.uno:AutoSum');
    expect(EXCEL_WINDOWS_KEYMAP.R_MOD1).toBe('.uno:FillRight');
    expect(EXCEL_WINDOWS_KEYMAP['9_MOD1']).toBe('.uno:HideRow');
    expect(EXCEL_MAC_KEYMAP.T_SHIFT_MOD1).toBe('.uno:AutoSum');
    expect(EXCEL_MAC_KEYMAP.D_MOD1).toBe('.uno:FillDown');
  });
});
