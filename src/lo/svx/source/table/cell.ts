// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/table/cell.cxx reduced
// Cell: a cell of a table object with its text, its items over its cell style's, and its merging.
// Upstream it is an SdrText of the table object; here it is an SdrObject whose rectangle is the
// cell's, so that what lays out, paints, edits and formats an object's text does the same for a
// cell's. Reduced: no UNO text, property sets, formulas or values; the fill is a colour or none.
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import { SdrObjKind, SdrObject, type SdrTextItems } from '../svdraw/svdobj.ts';
import { EDIT_PARA_ITEMS, OutlinerParaObject } from '../../../editeng/source/outliner/outlobj.ts';
import { CELL_DEFAULTS, EMPTY_BOX, type CellItems, type CellStyleSheet, type SvxBoxLines } from './tabledesign.ts';
import type { SdrTableObj } from './svdotable.ts';

export class Cell extends SdrObject {
  private mrTableObj: SdrTableObj;
  private mpStyleSheet: CellStyleSheet | null = null;
  private maCellItems: Readonly<CellItems> = {};
  private mbMerged = false;
  private mnRowSpan = 1;
  private mnColSpan = 1;

  constructor(rTableObj: SdrTableObj) {
    super(SdrObjKind.Text, new Rectangle(0, 0, 0, 0));
    this.mrTableObj = rTableObj;
  }

  /** The table object (SdrText::GetObject). */
  GetObject(): SdrTableObj { return this.mrTableObj; }

  // XMergeableCell

  getRowSpan(): number { return this.mnRowSpan; }
  getColumnSpan(): number { return this.mnColSpan; }
  isMerged(): boolean { return this.mbMerged; }

  merge(nColumnSpan: number, nRowSpan: number): void {
    if (this.mnColSpan !== nColumnSpan || this.mnRowSpan !== nRowSpan || this.mbMerged) {
      this.mnColSpan = nColumnSpan;
      this.mnRowSpan = nRowSpan;
      this.mbMerged = false;
      this.notifyModified();
    }
  }

  mergeContent(xSourceCell: Cell): void {
    if (!xSourceCell.hasText()) return;
    if (this.hasText()) {
      const p = this.GetOutlinerParaObject()!;
      this.SetOutlinerParaObject(new OutlinerParaObject([...p.GetParagraphs(), ...xSourceCell.GetOutlinerParaObject()!.GetParagraphs()], p.GetOutlinerMode()));
    } else {
      this.SetOutlinerParaObject(xSourceCell.GetOutlinerParaObject());
    }
    xSourceCell.SetOutlinerParaObject(null);
  }

  cloneFrom(xCell: Cell | null): void {
    if (xCell) {
      this.replaceContentAndFormatting(xCell);
      this.mpStyleSheet = xCell.mpStyleSheet;
      this.mbMerged = xCell.mbMerged;
      this.mnRowSpan = xCell.mnRowSpan;
      this.mnColSpan = xCell.mnColSpan;
    }
    this.notifyModified();
  }

  replaceContentAndFormatting(xSourceCell: Cell | null): void {
    if (!xSourceCell) return;
    this.maCellItems = xSourceCell.maCellItems;
    if (xSourceCell.GetOutlinerParaObject()) this.SetOutlinerParaObject(xSourceCell.GetOutlinerParaObject());
    this.notifyModified();
  }

  setMerged(): void {
    if (!this.mbMerged) {
      this.mbMerged = true;
      this.notifyModified();
    }
  }

  copyFormatFrom(xSourceCell: Cell | null): void {
    if (!xSourceCell) return;
    this.maCellItems = xSourceCell.maCellItems;
    this.notifyModified();
  }

  notifyModified(): void { this.mrTableObj.setModified(); }

  hasText(): boolean {
    const p = this.GetOutlinerParaObject();
    if (!p) return false;
    return p.Count() > 1 || !!p.GetParagraph(0)?.aText;
  }

  override SetOutlinerParaObject(p: OutlinerParaObject | null): void {
    super.SetOutlinerParaObject(p);
    // (not yet set while the base is constructed)
    this.mrTableObj?.setModified();
  }

  // --- items ---

  GetCellStyleSheet(): CellStyleSheet | null { return this.mpStyleSheet; }
  SetCellStyleSheet(p: CellStyleSheet | null): void { this.mpStyleSheet = p; }
  /** The cell's own items (without its style's). */
  GetObjectItemSet(): Readonly<CellItems> { return this.maCellItems; }
  /** The items with the style's (Cell::GetItemSet). */
  GetItemSet(): Readonly<CellItems> { return this.mpStyleSheet ? { ...this.mpStyleSheet.GetItemSet(), ...this.maCellItems } : this.maCellItems; }
  /**
   * SetMergedItemSetAndBroadcast: puts items into the cell's set. Character and paragraph items
   * set on the whole cell go through its text too (CellProperties::ItemSetChanged): the text's own
   * character attributes of those items are removed, and its paragraphs' own of those.
   */
  SetCellItems(rSet: Readonly<CellItems>, bClearAllItems = false): void {
    this.maCellItems = bClearAllItems ? { ...rSet } : { ...this.maCellItems, ...rSet };
    const aChar = Object.keys(rSet).filter((k) => k.startsWith('EE_CHAR_'));
    const aPara = EDIT_PARA_ITEMS.filter((k) => k in rSet);
    const p = this.GetOutlinerParaObject();
    if (p && (aChar.length || aPara.length) && !bClearAllItems) {
      super.SetOutlinerParaObject(new OutlinerParaObject(p.GetParagraphs().map((para) => {
        const aAttribs = para.maCharAttribs?.map((a) => {
          const aItems = { ...a.aItems } as Record<string, unknown>;
          for (const k of aChar) delete aItems[k];
          return { ...a, aItems: aItems as typeof a.aItems };
        }).filter((a) => Object.keys(a.aItems).length);
        const aParaAttribs = { ...para.maParaAttribs } as Record<string, unknown>;
        for (const k of aPara) delete aParaAttribs[k];
        const { maCharAttribs: _c, maParaAttribs: _p, ...rest } = para;
        return { ...rest, ...(aAttribs?.length ? { maCharAttribs: aAttribs } : {}), ...(Object.keys(aParaAttribs).length ? { maParaAttribs: aParaAttribs } : {}) };
      }), p.GetOutlinerMode()));
    }
    this.notifyModified();
  }

  /** The share of the items an object's text is laid out with. */
  override GetMergedItemSet(): Readonly<SdrTextItems> {
    const s = this.GetItemSet();
    return {
      ...(s.EE_CHAR_FONTHEIGHT !== undefined ? { EE_CHAR_FONTHEIGHT: s.EE_CHAR_FONTHEIGHT } : {}),
      ...Object.fromEntries(EDIT_PARA_ITEMS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])),
      SDRATTR_TEXT_VERTADJUST: this.GetTextVerticalAdjust(),
    };
  }
  override SetMergedItemSet(rSet: SdrTextItems): void {
    const { SDRATTR_TEXT_MINFRAMEHEIGHT: _m, SDRATTR_TEXT_AUTOGROWHEIGHT: _a, ...rItems } = rSet;
    this.SetCellItems(rItems);
  }

  GetTextLeftDistance(): number { return this.GetItemSet().SDRATTR_TEXT_LEFTDIST ?? CELL_DEFAULTS.SDRATTR_TEXT_LEFTDIST; }
  GetTextRightDistance(): number { return this.GetItemSet().SDRATTR_TEXT_RIGHTDIST ?? CELL_DEFAULTS.SDRATTR_TEXT_RIGHTDIST; }
  GetTextUpperDistance(): number { return this.GetItemSet().SDRATTR_TEXT_UPPERDIST ?? CELL_DEFAULTS.SDRATTR_TEXT_UPPERDIST; }
  GetTextLowerDistance(): number { return this.GetItemSet().SDRATTR_TEXT_LOWERDIST ?? CELL_DEFAULTS.SDRATTR_TEXT_LOWERDIST; }
  GetTextVerticalAdjust(): 0 | 1 | 2 | 3 { return this.GetItemSet().SDRATTR_TEXT_VERTADJUST ?? 0; }
  GetBox(): SvxBoxLines { return this.GetItemSet().SDRATTR_TABLE_BORDER ?? EMPTY_BOX; }

  // --- layout ---

  setCellRect(rCellRect: Rectangle): void { super.SetLogicRect(rCellRect); }
  /** The cell's rectangle, on the slide (after the table's layout). */
  override GetLogicRect(): Rectangle { this.mrTableObj?.ensureLayout(); return super.GetLogicRect(); }
  /** The rectangle as it is during the layout. */
  getCellRect(): Rectangle { return super.GetLogicRect(); }
  override GetSnapRect(): Rectangle { return this.GetLogicRect(); }
  override SetLogicRect(_rRect: Rectangle): void { /* the table's layout places the cells */ }

  calcPreferredWidth(): number {
    if (!this.hasText()) return this.getMinimumWidth();
    return this.GetTextLeftDistance() + this.GetTextRightDistance() + (this.mrTableObj.getOutliner()?.GetTextWidth(this) ?? 0);
  }
  getMinimumWidth(): number { return this.GetTextLeftDistance() + this.GetTextRightDistance() + 100; }
  getMinimumHeight(): number {
    const nWidth = Math.max(1, this.getCellRect().GetWidth() - this.GetTextLeftDistance() - this.GetTextRightDistance());
    const pOutliner = this.mrTableObj.getOutliner();
    const nMinimumHeight = pOutliner ? pOutliner.GetTextHeight(this, nWidth) + 1 : 0;
    return Math.round(nMinimumHeight) + this.GetTextUpperDistance() + this.GetTextLowerDistance();
  }
}
