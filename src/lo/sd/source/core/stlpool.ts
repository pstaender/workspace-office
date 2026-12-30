// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/stlpool.hxx reduced
// @upstream sd/source/core/stlpool.cxx partial
// @upstream sd/inc/stlsheet.hxx reduced
// SdStyleSheetPool, reduced to the styles a presentation's text objects take: the presentation
// styles of a master page (CreateLayoutStyleSheets: outline levels 1 to 9 chained to each other,
// title, subtitle, notes, background and background objects) and the default drawing style of the
// graphics family (SdDrawDocument::CreateLayoutTemplates' "standard"). A style's items are a plain
// record of the editeng and svx items the ported code reads (font, height in 1/100 mm, weight,
// posture, colour, paragraph adjustment and upper spacing, the vertical anchor, the bullets of
// each outline level, autofit); the CJK and CTL fonts, kerning, emphasis and relief are left out.
// The default fonts are those of en-US (OutputDevice::GetDefaultFont: Liberation Sans).
import { SdrTextVertAdjust, SvxAdjust, type SdrRectAttrItems, type SdrTextDistItems } from '../../../svx/source/svdraw/svdobj.ts';
import type { EditCharItems } from '../../../editeng/source/editeng/ContentNode.ts';
import type { EditParaItems } from '../../../editeng/source/outliner/outlobj.ts';
import type { SvxNumberFormat } from '../../../editeng/source/items/numitem.ts';
import { SD_LT_SEPARATOR, STR_LAYOUT_BACKGROUND, STR_LAYOUT_BACKGROUNDOBJECTS, STR_LAYOUT_NOTES, STR_LAYOUT_OUTLINE, STR_LAYOUT_SUBTITLE, STR_LAYOUT_TITLE } from '../../inc/strings.ts';

/** SfxStyleFamily, the families sd uses. */
export const SfxStyleFamily = { Para: 2, Page: 8, Frame: 4 } as const;
export type SfxStyleFamily = (typeof SfxStyleFamily)[keyof typeof SfxStyleFamily];

export type { SvxNumberFormat };

/** The items of a style (or set on text) that the ported code reads. */
export interface SdStyleItems extends EditCharItems, EditParaItems, SdrTextDistItems, SdrRectAttrItems {
  EE_CHAR_FONTINFO?: string;
  /** 1/100 mm */
  EE_CHAR_FONTHEIGHT?: number;
  EE_CHAR_WEIGHT?: boolean;
  EE_CHAR_ITALIC?: boolean;
  EE_CHAR_UNDERLINE?: EditCharItems['EE_CHAR_UNDERLINE'];
  /** null: COL_AUTO */
  EE_CHAR_COLOR?: string | null;
  EE_PARA_JUST?: SvxAdjust;
  /** SvxULSpaceItem's upper spacing, 1/100 mm */
  EE_PARA_ULSPACE_UPPER?: number;
  /** SvxLRSpaceItem's text left, 1/100 mm */
  EE_PARA_LRSPACE_LEFT?: number;
  /** SvxNumBulletItem: the bullet of each level; null for no bullets. */
  EE_PARA_NUMBULLET?: readonly SvxNumberFormat[] | null;
  SDRATTR_TEXT_VERTADJUST?: SdrTextVertAdjust;
  /** SdrTextFitToSizeTypeItem: AUTOFIT shrinks the text into the frame. */
  SDRATTR_TEXT_FITTOSIZE_AUTOFIT?: boolean;
  SDRATTR_TEXT_AUTOGROWHEIGHT?: boolean;
  /** XFillStyleItem with XFillColorItem: null for FillStyle_NONE. */
  XATTR_FILLCOLOR?: string | null;
}

export class SdStyleSheet {
  readonly maName: string;
  readonly meFamily: SfxStyleFamily;
  private maParent = '';
  private maItems: SdStyleItems = {};

  constructor(rName: string, eFamily: SfxStyleFamily) {
    this.maName = rName;
    this.meFamily = eFamily;
  }

  GetName(): string { return this.maName; }
  GetFamily(): SfxStyleFamily { return this.meFamily; }
  GetParent(): string { return this.maParent; }
  SetParent(rParent: string): void { this.maParent = rParent; }
  GetItemSet(): Readonly<SdStyleItems> { return this.maItems; }
  /** Puts items into the style's own set. */
  PutItems(rSet: SdStyleItems): void { this.maItems = { ...this.maItems, ...rSet }; }
  /** SfxItemSet::ClearItem for some items: they come from the parent again. */
  ClearItems(aWhich: readonly (keyof SdStyleItems)[]): void {
    const aItems = { ...this.maItems };
    for (const k of aWhich) delete aItems[k];
    this.maItems = aItems;
  }
}

/** convertPointToMm100 */
const convertPointToMm100 = (n: number): number => Math.round((n * 2540) / 72);

/** The name of the graphics family's default style ("Default Drawing Style" in the UI). */
export const SD_STANDARD_STYLESHEET_NAME = 'standard';

export class SdStyleSheetPool {
  private maStyles = new Map<string, SdStyleSheet>();

  private key(rName: string, eFamily: SfxStyleFamily): string { return `${eFamily}\u0000${rName}`; }

  Find(rName: string, eFamily: SfxStyleFamily): SdStyleSheet | null { return this.maStyles.get(this.key(rName, eFamily)) ?? null; }

  Make(rName: string, eFamily: SfxStyleFamily): SdStyleSheet {
    const p = new SdStyleSheet(rName, eFamily);
    this.maStyles.set(this.key(rName, eFamily), p);
    return p;
  }

  GetStyles(): SdStyleSheet[] { return [...this.maStyles.values()]; }

  /** An item of a style as it applies: the style's own, else its parents'. */
  GetItem<K extends keyof SdStyleItems>(pSheet: SdStyleSheet | null, k: K): SdStyleItems[K] | undefined {
    for (let p = pSheet, n = 0; p && n < 20; p = p.GetParent() ? this.Find(p.GetParent(), p.GetFamily()) : null, n++) {
      const v = p.GetItemSet()[k];
      if (v !== undefined) return v;
    }
    return undefined;
  }

  /** All items of a style with its parents' (the nearest wins). */
  GetResolvedItems(pSheet: SdStyleSheet | null): SdStyleItems {
    const aChain: SdStyleSheet[] = [];
    for (let p = pSheet, n = 0; p && n < 20; p = p.GetParent() ? this.Find(p.GetParent(), p.GetFamily()) : null, n++) aChain.unshift(p);
    return Object.assign({}, ...aChain.map((p) => p.GetItemSet())) as SdStyleItems;
  }

  /** getDefaultFonts for en-US: the Latin presentation font. */
  static GetDefaultFontName(): string { return 'Liberation Sans'; }

  /**
   * SdStyleSheetPool::setDefaultOutlineNumberFormatBulletAndIndent: the bullet and indent of an
   * outline level (0 to 8).
   */
  static setDefaultOutlineNumberFormatBulletAndIndent(i: number): SvxNumberFormat {
    let cBullet = '●'; // StarBats: 0xF000 + 34
    let nBulletRelSize = 45;
    const nLSpace = (i + 1) * 1200;
    let nFirstLineOffset = -600;
    switch (i) {
      case 0:
        nFirstLineOffset = -900;
        break;
      case 1:
        cBullet = '–'; // StarBats: 0xF000 + 150
        nBulletRelSize = 75;
        nFirstLineOffset = -900;
        break;
      case 2:
        nFirstLineOffset = -800;
        break;
      case 3:
        cBullet = '–'; // StarBats: 0xF000 + 150
        nBulletRelSize = 75;
        break;
    }
    return { cBullet, nBulletRelSize, nAbsLSpace: nLSpace, nFirstLineOffset };
  }

  /**
   * SdStyleSheetPool::PutNumBulletItem's rule of the standard template (HID_STANDARD_STYLESHEET_NAME),
   * which the title and subtitle take too: what a text object's bullets are when it has none of its own.
   */
  static GetStandardNumRule(): SvxNumberFormat[] {
    return Array.from({ length: 10 }, (_, i) => ({ cBullet: '●', nBulletRelSize: 45, nAbsLSpace: (i + 1) * 600, nFirstLineOffset: -600 }));
  }

  /**
   * SdStyleSheetPool::CreateLayoutStyleSheets: the presentation styles of a layout (a master
   * page), unless they exist; returns whether any was created.
   */
  CreateLayoutStyleSheets(rLayoutName: string): boolean {
    let bCreated = false;
    const aPrefix = rLayoutName + SD_LT_SEPARATOR;
    const aFont = SdStyleSheetPool.GetDefaultFontName();

    /**************************************************************************
    * outline levels
    **************************************************************************/
    const aName = STR_LAYOUT_OUTLINE;
    for (let nLevel = 1; nLevel < 10; nLevel++) {
      const aLevelName = `${aPrefix}${aName} ${nLevel}`;
      if (!this.Find(aLevelName, SfxStyleFamily.Page)) {
        bCreated = true;
        const pSheet = this.Make(aLevelName, SfxStyleFamily.Page);
        pSheet.SetParent('');
        // attributing for level 1, the others levels inherit
        if (nLevel === 1) {
          pSheet.PutItems({
            EE_CHAR_FONTINFO: aFont, EE_CHAR_ITALIC: false, EE_CHAR_WEIGHT: false, EE_CHAR_UNDERLINE: false, EE_CHAR_COLOR: null,
            XATTR_FILLCOLOR: null, SDRATTR_TEXT_FITTOSIZE_AUTOFIT: true, SDRATTR_TEXT_AUTOGROWHEIGHT: false,
            // PutNumBulletItem for HID_PSEUDOSHEET_OUTLINE + 1
            EE_PARA_NUMBULLET: Array.from({ length: 10 }, (_, i) => SdStyleSheetPool.setDefaultOutlineNumberFormatBulletAndIndent(i)),
          });
        }
        let nFontSize = 20;
        let nUpper = 100;
        switch (nLevel) {
          case 1: nFontSize = 32; nUpper = 500; break;
          case 2: nFontSize = 28; nUpper = 400; break;
          case 3: nFontSize = 24; nUpper = 300; break;
          case 4: nUpper = 200; break;
        }
        // FontSize
        pSheet.PutItems({ EE_CHAR_FONTHEIGHT: convertPointToMm100(nFontSize), EE_PARA_ULSPACE_UPPER: nUpper });
      }
    }
    // if we created outline styles, we need to chain them
    if (bCreated) {
      let pParent: SdStyleSheet | null = null;
      for (let nLevel = 1; nLevel < 10; nLevel++) {
        const pSheet = this.Find(`${aPrefix}${aName} ${nLevel}`, SfxStyleFamily.Page);
        if (pSheet) {
          if (pParent) pSheet.SetParent(pParent.GetName());
          pParent = pSheet;
        }
      }
    }

    /**************************************************************************
    * Title
    **************************************************************************/
    if (!this.Find(aPrefix + STR_LAYOUT_TITLE, SfxStyleFamily.Page)) {
      bCreated = true;
      this.Make(aPrefix + STR_LAYOUT_TITLE, SfxStyleFamily.Page).PutItems({
        XATTR_FILLCOLOR: null, EE_CHAR_FONTINFO: aFont, EE_CHAR_ITALIC: false, EE_CHAR_WEIGHT: false,
        EE_CHAR_FONTHEIGHT: 1552, // 44 pt
        EE_CHAR_UNDERLINE: false, EE_CHAR_COLOR: null,
        EE_PARA_JUST: SvxAdjust.Center, SDRATTR_TEXT_VERTADJUST: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER,
        EE_PARA_NUMBULLET: null,
      });
    }

    /**************************************************************************
    * Subtitle
    **************************************************************************/
    if (!this.Find(aPrefix + STR_LAYOUT_SUBTITLE, SfxStyleFamily.Page)) {
      bCreated = true;
      this.Make(aPrefix + STR_LAYOUT_SUBTITLE, SfxStyleFamily.Page).PutItems({
        XATTR_FILLCOLOR: null, EE_CHAR_FONTINFO: aFont, EE_CHAR_ITALIC: false, EE_CHAR_WEIGHT: false,
        EE_CHAR_FONTHEIGHT: 1129, // 32 pt
        EE_CHAR_UNDERLINE: false, EE_CHAR_COLOR: null,
        EE_PARA_JUST: SvxAdjust.Center, SDRATTR_TEXT_VERTADJUST: SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER,
        EE_PARA_LRSPACE_LEFT: 0, EE_PARA_NUMBULLET: null,
      });
    }

    /**************************************************************************
    * Notes
    **************************************************************************/
    if (!this.Find(aPrefix + STR_LAYOUT_NOTES, SfxStyleFamily.Page)) {
      bCreated = true;
      this.Make(aPrefix + STR_LAYOUT_NOTES, SfxStyleFamily.Page).PutItems({
        XATTR_FILLCOLOR: null, EE_CHAR_FONTINFO: aFont, EE_CHAR_ITALIC: false, EE_CHAR_WEIGHT: false,
        EE_CHAR_FONTHEIGHT: 705, // 20 pt
        EE_CHAR_UNDERLINE: false, EE_CHAR_COLOR: null, EE_PARA_LRSPACE_LEFT: 0, EE_PARA_NUMBULLET: null,
      });
    }

    /**************************************************************************
    * Background objects
    **************************************************************************/
    if (!this.Find(aPrefix + STR_LAYOUT_BACKGROUNDOBJECTS, SfxStyleFamily.Page)) {
      bCreated = true;
      this.Make(aPrefix + STR_LAYOUT_BACKGROUNDOBJECTS, SfxStyleFamily.Page).PutItems({ EE_CHAR_FONTINFO: aFont, EE_CHAR_FONTHEIGHT: 635, EE_CHAR_COLOR: null, XATTR_FILLCOLOR: null });
    }

    /**************************************************************************
    * Background
    **************************************************************************/
    if (!this.Find(aPrefix + STR_LAYOUT_BACKGROUND, SfxStyleFamily.Page)) {
      bCreated = true;
      this.Make(aPrefix + STR_LAYOUT_BACKGROUND, SfxStyleFamily.Page).PutItems({ XATTR_FILLCOLOR: null });
    }

    return bCreated;
  }

  /**
   * SdDrawDocument::CreateLayoutTemplates, reduced to the default drawing style: the font and
   * its 18 pt, black text, the default shape's blue fill, the text distances.
   */
  CreateLayoutTemplates(): void {
    if (this.Find(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Para)) return;
    this.Make(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Para).PutItems({
      EE_CHAR_FONTINFO: SdStyleSheetPool.GetDefaultFontName(), EE_CHAR_FONTHEIGHT: 635, EE_CHAR_WEIGHT: false, EE_CHAR_ITALIC: false,
      EE_CHAR_COLOR: null, XATTR_FILLCOLOR: '#729fcf', EE_PARA_NUMBULLET: null,
      // (only the default drawing style has text distances: the presentation styles take the pool's defaults, 0)
      SDRATTR_TEXT_LEFTDIST: 250, SDRATTR_TEXT_RIGHTDIST: 250, SDRATTR_TEXT_UPPERDIST: 125, SDRATTR_TEXT_LOWERDIST: 125,
    });
  }

  /** The styles of a layout (for copying a document's or removing a master page's). */
  GetLayoutStyles(rLayoutName: string): SdStyleSheet[] {
    const aPrefix = rLayoutName + SD_LT_SEPARATOR;
    return this.GetStyles().filter((s) => s.GetFamily() === SfxStyleFamily.Page && s.GetName().startsWith(aPrefix));
  }

  /**
   * SdStyleSheetPool::CopyLayoutSheets: the styles of a layout of another pool (or this one) copied,
   * as those of the layout rNewName; styles that exist stay as they are.
   */
  CopyLayoutSheets(rLayoutName: string, rSourcePool: SdStyleSheetPool, rNewName = rLayoutName): SdStyleSheet[] {
    const aCreated: SdStyleSheet[] = [];
    const map = (s: string): string => (s.startsWith(rLayoutName + SD_LT_SEPARATOR) ? rNewName + s.slice(rLayoutName.length) : s);
    for (const pSheet of rSourcePool.GetLayoutStyles(rLayoutName)) {
      const aName = map(pSheet.GetName());
      if (this.Find(aName, pSheet.GetFamily())) continue;
      const pNew = this.Make(aName, pSheet.GetFamily());
      pNew.PutItems(pSheet.GetItemSet());
      pNew.SetParent(map(pSheet.GetParent()));
      aCreated.push(pNew);
    }
    return aCreated;
  }

  /** SfxStyleSheetPool::Remove */
  Remove(pSheet: SdStyleSheet): void { this.maStyles.delete(this.key(pSheet.GetName(), pSheet.GetFamily())); }

  /** A copy of the pool (the undo's snapshot): styles are copied, their items shared (replaced, not changed). */
  Clone(): SdStyleSheetPool {
    const p = new SdStyleSheetPool();
    for (const s of this.maStyles.values()) {
      const n = p.Make(s.GetName(), s.GetFamily());
      n.SetParent(s.GetParent());
      n.PutItems(s.GetItemSet());
    }
    return p;
  }
}
