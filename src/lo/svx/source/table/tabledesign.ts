// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/table/tabledesign.cxx reduced
// @upstream sd/xml/styles.xml partial
// @upstream include/editeng/borderline.hxx reduced
// The table designs (table styles) and the cell styles they are made of: TableDesignStyle names a
// cell style for the first and last row and column, the body and the odd and even rows and
// columns; TableDesignFamily holds the designs, first LibreOffice's own (Impress's styles.xml).
// Reduced: no UNO interfaces, listeners or user editing; the cell styles, which upstream are Frame
// styles of the style sheet pool, are kept here beside the designs. A border line is its width
// (1/100 mm), colour and style.
import type { EditCharItems } from '../../../editeng/source/editeng/ContentNode.ts';
import type { EditParaItems } from '../../../editeng/source/outliner/outlobj.ts';
import type { SdrTextVertAdjust } from '../svdraw/svdobj.ts';

/** SvxBorderLineStyle, as the border styles of ODF name them. */
export type SvxBorderLineStyle = 'solid' | 'dotted' | 'dashed' | 'dash-dot' | 'dash-dot-dot' | 'double';
/** SvxBorderLine */
export interface SvxBorderLine { readonly nWidth: number; readonly aColor: string; readonly eStyle: SvxBorderLineStyle }
/** SvxBoxItem's lines (SDRATTR_TABLE_BORDER) */
export interface SvxBoxLines { readonly pLeft: SvxBorderLine | null; readonly pRight: SvxBorderLine | null; readonly pTop: SvxBorderLine | null; readonly pBottom: SvxBorderLine | null }
export const EMPTY_BOX: SvxBoxLines = { pLeft: null, pRight: null, pTop: null, pBottom: null };

/** The items of a cell or a cell style: its fill, its borders, its text's distances and anchor, and its text's items. */
export interface CellItems extends Omit<EditCharItems, 'EE_FEATURE_FIELD' | 'EE_FEATURE_URLFIELD'>, EditParaItems {
  SDRATTR_TEXT_VERTADJUST?: SdrTextVertAdjust;
  SDRATTR_TEXT_LEFTDIST?: number;
  SDRATTR_TEXT_RIGHTDIST?: number;
  SDRATTR_TEXT_UPPERDIST?: number;
  SDRATTR_TEXT_LOWERDIST?: number;
  SDRATTR_TABLE_BORDER?: SvxBoxLines;
  /** The fill's colour (XFillStyleItem SOLID with XFillColorItem); null for no fill. */
  XATTR_FILLCOLOR?: string | null;
  /** Percent. */
  XATTR_FILLTRANSPARENCE?: number;
  /** SvxTextRotateItem: 0, or the text turned by 90 (bottom to top) or 270 degrees (top to bottom). */
  SDRATTR_TABLE_TEXT_ROTATION?: 0 | 90 | 270;
}

/** The pool defaults of a cell's items (svdattr.cxx, sdtditm). */
export const CELL_DEFAULTS = { SDRATTR_TEXT_LEFTDIST: 250, SDRATTR_TEXT_RIGHTDIST: 250, SDRATTR_TEXT_UPPERDIST: 125, SDRATTR_TEXT_LOWERDIST: 125 } as const;

/** A cell style (upstream a Frame style of the pool): its own items over its parent's. */
export class CellStyleSheet {
  readonly maName: string;
  readonly mpParent: CellStyleSheet | null;
  private readonly maItems: Readonly<CellItems>;
  constructor(rName: string, pParent: CellStyleSheet | null, rItems: Readonly<CellItems>) {
    this.maName = rName;
    this.mpParent = pParent;
    this.maItems = rItems;
  }
  GetName(): string { return this.maName; }
  GetOwnItems(): Readonly<CellItems> { return this.maItems; }
  /** The items with the parents' (SfxItemSet with its parent set). */
  GetItemSet(): Readonly<CellItems> { return this.mpParent ? { ...this.mpParent.GetItemSet(), ...this.maItems } : this.maItems; }
}

/** The parts of a table design, in the order of their indices (first_row_style, ...). */
export const TABLE_STYLE_ELEMENTS = ['first-row', 'last-row', 'first-column', 'last-column', 'body', 'even-rows', 'odd-rows', 'even-columns', 'odd-columns', 'background'] as const;
export type TableStyleElementName = (typeof TABLE_STYLE_ELEMENTS)[number];

export class TableDesignStyle {
  readonly msName: string;
  private readonly maCellStyles: Partial<Record<TableStyleElementName, CellStyleSheet>>;
  constructor(rName: string, rCellStyles: Partial<Record<TableStyleElementName, CellStyleSheet>>) {
    this.msName = rName;
    this.maCellStyles = rCellStyles;
  }
  getName(): string { return this.msName; }
  getByName(rName: TableStyleElementName): CellStyleSheet | null { return this.maCellStyles[rName] ?? null; }
}

export class TableDesignFamily {
  private readonly maDesigns: TableDesignStyle[] = [];
  private readonly maCellStyles = new Map<string, CellStyleSheet>();

  getByName(rName: string): TableDesignStyle | null { return this.maDesigns.find((p) => p.getName() === rName) ?? null; }
  getDesigns(): readonly TableDesignStyle[] { return this.maDesigns; }
  insertByName(pStyle: TableDesignStyle): void {
    const i = this.maDesigns.findIndex((p) => p.getName() === pStyle.getName());
    if (i >= 0) this.maDesigns[i] = pStyle; else this.maDesigns.push(pStyle);
  }
  getCellStyle(rName: string): CellStyleSheet | null { return this.maCellStyles.get(rName) ?? null; }
  insertCellStyle(p: CellStyleSheet): void { this.maCellStyles.set(p.GetName(), p); }
}

/** CreateTableDesignFamily with the styles SdDrawDocument::CreateDefaultCellStyles reads from Impress's styles.xml. */
export function CreateTableDesignFamily(): TableDesignFamily {
  const f = new TableDesignFamily();
  // 0.28pt
  const line = (aColor: string): SvxBorderLine => ({ nWidth: 10, aColor, eStyle: 'solid' });
  const box = (aColor: string): SvxBoxLines => { const l = line(aColor); return { pLeft: l, pRight: l, pTop: l, pBottom: l }; };
  const make = (rName: string, rItems: CellItems, pParent: CellStyleSheet | null): CellStyleSheet => { const p = new CellStyleSheet(rName, pParent, rItems); f.insertCellStyle(p); return p; };
  const pDefault = make('default', {
    XATTR_FILLCOLOR: '#ffffff', SDRATTR_TABLE_BORDER: box('#ffffff'), SDRATTR_TEXT_LEFTDIST: 100, SDRATTR_TEXT_RIGHTDIST: 100, SDRATTR_TEXT_UPPERDIST: 100, SDRATTR_TEXT_LOWERDIST: 100,
    // (the font is the document's default one, written here for programs with another default)
    SDRATTR_TEXT_VERTADJUST: 0, EE_CHAR_COLOR: null, EE_CHAR_FONTINFO: 'Liberation Sans', EE_CHAR_FONTHEIGHT: 635,
  }, null);
  const s = (rName: string, rItems: CellItems): CellStyleSheet => make(rName, rItems, pDefault);
  const pNone = s('bg-none', { XATTR_FILLCOLOR: null, SDRATTR_TABLE_BORDER: box('#000000') });
  const pGray = s('gray', { XATTR_FILLCOLOR: '#cccccc' });
  const pDarkGray = s('dark-gray', { XATTR_FILLCOLOR: '#999999' });
  const pBlack = s('black', { XATTR_FILLCOLOR: '#000000', EE_CHAR_COLOR: '#ffffff' });
  const pBlackBorder = s('black-with-border', { XATTR_FILLCOLOR: '#000000', SDRATTR_TABLE_BORDER: box('#666666'), EE_CHAR_COLOR: '#ffffff' });
  const pGrayBorder = s('gray-with-border', { XATTR_FILLCOLOR: '#cccccc', SDRATTR_TABLE_BORDER: box('#666666') });
  s('white', { XATTR_FILLCOLOR: '#ffffff' });
  const pWhiteBorder = s('white-with-border', { XATTR_FILLCOLOR: '#ffffff', SDRATTR_TABLE_BORDER: box('#666666') });
  const design = (rName: string, pTitle: CellStyleSheet, pBody: CellStyleSheet, pBanded: CellStyleSheet): void => f.insertByName(new TableDesignStyle(rName, {
    'first-row': pTitle, 'last-row': pTitle, 'first-column': pTitle, 'last-column': pTitle, body: pBody, 'odd-rows': pBanded, 'odd-columns': pBanded,
  }));
  design('default', pNone, pNone, pNone);
  design('black-dark', pBlack, pGray, pDarkGray);
  design('black-gray', pBlackBorder, pWhiteBorder, pGrayBorder);
  for (const [n, aTitle, aBanded, aNormal] of [
    ['blue', '#5983b0', '#b4c7dc', '#dee6ef'], ['orange', '#ff860d', '#ffb66c', '#ffdbb6'], ['teal', '#50938a', '#b3cac7', '#dee7e5'], ['magenta', '#d62e4e', '#ec9ba4', '#f7d1d5'],
  ] as const) {
    const pTitle = s(`${n}-title`, { XATTR_FILLCOLOR: aTitle, EE_CHAR_COLOR: '#ffffff' });
    const pTitleBorder = s(`${n}-title-with-border`, { XATTR_FILLCOLOR: aTitle, SDRATTR_TABLE_BORDER: box('#666666'), EE_CHAR_COLOR: '#ffffff' });
    const pBanded = s(`${n}-banded`, { XATTR_FILLCOLOR: aBanded });
    const pNormal = s(`${n}-normal`, { XATTR_FILLCOLOR: aNormal });
    design(`${n}-dark`, pTitle, pNormal, pBanded);
    design(`${n}-gray`, pTitleBorder, pWhiteBorder, pGrayBorder);
  }
  return f;
}
