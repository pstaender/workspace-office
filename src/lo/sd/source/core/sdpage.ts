// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/sdpage.hxx reduced
// @upstream sd/source/core/sdpage.cxx partial
// @upstream sd/source/core/sdpage2.cxx partial
// @upstream sd/source/core/sdpage_animations.cxx partial
// @upstream sd/xml/objectlist.xml faithful
// @upstream sd/xml/layoutlist.xml faithful
// SdPage: a slide, notes page, handout page or one of their master pages, with its size, borders,
// master page, AutoLayout and the presentation objects (placeholders) the layout arranges.
// Ported: the presentation object list and its queries (GetPresObj, InsertPresObj, ...), the
// creation of presentation objects (CreatePresObj, CreateDefaultPresObj, CreateTitleAndLayout),
// the title and layout areas (GetTitleRect, GetLayoutRect) from objectlist.xml, SetAutoLayout with
// CalcAutoLayoutRectangles (layoutlist.xml), findAutoLayoutShapesImpl, InsertAutoLayoutShape and
// convertPresentationObjectImpl, SetObjText, RestoreDefaultText, GetPresObjText, the page names
// and the selection and exclusion (hidden slide) flags of sdpage2.cxx, and the slide's transition
// and change settings (sdpage2.cxx; the transition type and sub type by their ODF names), the header
// and footer settings, checkVisibility (as the filter of a master page's objects shown on a slide)
// and SetPresentationLayout (its style replacement lists are not needed: the text's styles follow
// from the page's layout name).
// Left out: undo inside these functions (SdDrawDocument's undo keeps snapshots of the pages
// instead), custom prompt texts, the handout's page objects (CalculateHandoutAreas), the master
// page background's style sheet (the background is the pages' SdrPageProperties), vertical text, transition sounds,
// annotations, links and the UNO page. Text objects keep a reduced OutlinerParaObject; the item sets
// CreatePresObj puts are the reduced SdrTextItems.
import { AnimationNode } from '../../../animations/source/animcore/animcore.ts';
import { CreateTimingRoot, MainSequence } from './CustomAnimationEffect.ts';
import { Point, Rectangle, Size } from '../../../tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind, SdrPage, SdrTextVertAdjust, SvxAdjust, type SdrPageFillItems } from '../../../svx/source/svdraw/svdobj.ts';
import { IterNoGroups, ResizeRect } from '../../../svx/source/svdraw/svdogrp.ts';
import { SdrTableObj } from '../../../svx/source/table/svdotable.ts';
import { OutlinerMode, OutlinerParaObject } from '../../../editeng/source/outliner/outlobj.ts';
import { InsertField } from '../../../editeng/source/editeng/ContentNode.ts';
import { CH_FEATURE, SvxDateFormat, SvxTimeFormat, type SvxFieldData } from '../../../editeng/source/items/flditem.ts';
import { AutoLayout } from '../../../include/xmloff/autolayout.ts';
import { DocumentType, PageKind, PresObjKind } from '../../inc/pres.ts';
import { PresChange } from '../../inc/diadef.ts';
import { SdAnimationInfo, SD_ANIMATIONINFO_ID } from './anminfo.ts';
import { SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily, type SdStyleSheet } from './stlpool.ts';
import { SdResId } from '../ui/app/sdmod.ts';
import * as S from '../../inc/strings.ts';
import type { SdDrawDocument } from './drawdoc.ts';

const {
  AUTOLAYOUT_START, AUTOLAYOUT_END, AUTOLAYOUT_TITLE, AUTOLAYOUT_NONE, AUTOLAYOUT_TITLE_CONTENT,
  AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT, AUTOLAYOUT_TITLE_CONTENT_2CONTENT, AUTOLAYOUT_TITLE_4CONTENT, AUTOLAYOUT_ONLY_TEXT,
  AUTOLAYOUT_TITLE_ONLY, AUTOLAYOUT_TITLE_6CONTENT, AUTOLAYOUT_TITLE_2CONTENT_CONTENT, AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT,
  AUTOLAYOUT_TITLE_2CONTENT, AUTOLAYOUT_VTITLE_VCONTENT, AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT, AUTOLAYOUT_TITLE_VCONTENT,
  AUTOLAYOUT_TITLE_2VTEXT,
} = AutoLayout;

/** A presentation object's size and position relative to the area it is in (objectlist.xml, layoutlist.xml). */
interface PresObjProp { kind: string; relHeight: number; relWidth: number; relX: number; relY: number }

const prop = (kind: string, relHeight: number, relWidth: number, relX: number, relY: number): PresObjProp => ({ kind, relHeight, relWidth, relX, relY });

/** sd/xml/objectlist.xml: the default presentation objects by page kind. */
const OBJECT_LIST: Record<string, Record<string, PresObjProp>> = {
  PRESOBJ_DATETIME: {
    'PageKind::Standard': prop('', 0.069, 0.233, 0.05, 0.911),
    'PageKind::Handout': prop('', 0.05, 0.434, 0.434, 0),
    'PageKind::Notes': prop('', 0.05, 0.434, 0.434, 0),
  },
  PRESOBJ_FOOTER: {
    'PageKind::Standard': prop('', 0.069, 0.317, 0.342, 0.911),
    'PageKind::Handout': prop('', 0.05, 0.434, 0, 0.05),
    'PageKind::Notes': prop('', 0.05, 0.434, 0, 0.05),
  },
  PRESOBJ_SLIDENUMBER: {
    'PageKind::Standard': prop('', 0.069, 0.233, 0.717, 0.911),
    'PageKind::Handout': prop('', 0.05, 0.434, 0.434, 0.05),
    'PageKind::Notes': prop('', 0.05, 0.434, 0.434, 0.05),
  },
  PRESOBJ_HEADER: {
    'PageKind::Standard': prop('', 0.069, 0.317, 0.717, 0.911),
    'PageKind::Handout': prop('', 0.05, 0.434, 0, 0),
    'PageKind::Notes': prop('', 0.05, 0.434, 0, 0),
  },
  PRESOBJ_TITLE: {
    'PageKind::Standard': prop('', 0.167, 0.9, 0.05, 0.0399),
    'PageKind::Notes': prop('', 0.375, 1, 0, 0.076),
  },
  PRESOBJ_OUTLINE: {
    'PageKind::Standard': prop('', 0.58, 0.9, 0.05, 0.234),
  },
  PRESOBJ_NOTES: {
    'PageKind::Notes': prop('', 0.45, 0.8, 0.1, 0.475),
  },
};

/** sd/xml/layoutlist.xml: the presentation objects of each layout, relative to the title and layout areas. */
const LAYOUT_LIST: Record<string, PresObjProp[]> = {
  AUTOLAYOUT_TITLE_CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 1, 1, 0, 0)],
  AUTOLAYOUT_TITLE_2CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 1, 0.488, 0, 0), prop('PRESOBJ_OUTLINE2', 1, 0.488, 1.05, 0)],
  AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 0.477, 1, 0, 0), prop('PRESOBJ_OUTLINE2', 0.477, 1, 0, 1.095)],
  AUTOLAYOUT_TITLE_CONTENT_2CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 1, 0.488, 0, 0), prop('PRESOBJ_OUTLINE2', 0.477, 0.488, 1.05, 0), prop('PRESOBJ_OUTLINE3', 0.477, 0.488, 1.05, 1.095)],
  AUTOLAYOUT_TITLE_4CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 0.477, 0.488, 0, 0), prop('PRESOBJ_OUTLINE2', 0.477, 0.488, 1.05, 0), prop('PRESOBJ_OUTLINE3', 0.477, 0.488, 0, 1.095), prop('PRESOBJ_OUTLINE4', 0.477, 0.488, 1.05, 1.095)],
  AUTOLAYOUT_ONLY_TEXT: [prop('PRESOBJ_OUTLINE1', 4.6354, 1, 0, 0)],
  AUTOLAYOUT_TITLE_ONLY: [prop('PRESOBJ_TITLE', 1, 1, 0, 0)],
  AUTOLAYOUT_TITLE_6CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 0.477, 0.322, 0, 0), prop('PRESOBJ_OUTLINE2', 0.477, 0.322, 1.05, 0), prop('PRESOBJ_OUTLINE3', 0.477, 0.322, 2.10, 0), prop('PRESOBJ_OUTLINE4', 0.477, 0.322, 0, 1.095), prop('PRESOBJ_OUTLINE5', 0.477, 0.322, 1.05, 1.095), prop('PRESOBJ_OUTLINE6', 0.477, 0.322, 2.10, 1.095)],
  AUTOLAYOUT_START: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 1, 1, 0, 0)],
  AUTOLAYOUT_TITLE_2CONTENT_CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 0.477, 0.488, 0, 0), prop('PRESOBJ_OUTLINE2', 1, 0.488, 1.05, 0), prop('PRESOBJ_OUTLINE3', 0.477, 0.488, 0, 1.095)],
  AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 0.477, 0.488, 0, 0), prop('PRESOBJ_OUTLINE2', 0.477, 0.488, 1.05, 0), prop('PRESOBJ_OUTLINE3', 0.477, 1, 0, 1.095)],
  AUTOLAYOUT_VTITLE_VCONTENT: [prop('PRESOBJ_TITLE', 4.6354, 0.139167, 6.1856, 0), prop('PRESOBJ_OUTLINE1', 1.3347, 0.777778, 0, -0.25078974)],
  AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT: [prop('PRESOBJ_TITLE', 4.6354, 0.139167, 6.1856, 0), prop('PRESOBJ_OUTLINE1', 0.6272578, 0.777778, 0, -0.53363874), prop('PRESOBJ_OUTLINE2', 0.6272578, 0.777778, 0, 0.5939791)],
  AUTOLAYOUT_TITLE_VCONTENT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 1, 1, 0, 0)],
  AUTOLAYOUT_TITLE_2VTEXT: [prop('PRESOBJ_TITLE', 1, 1, 0, 0), prop('PRESOBJ_OUTLINE1', 1, 0.488, 0, 0), prop('PRESOBJ_OUTLINE2', 1, 0.488, 1.05, 0)],
};

const PageKindVector = ['PageKind::Standard', 'PageKind::Notes', 'PageKind::Handout'] as const;
const PresObjKindVector = [
  'PRESOBJ_NONE', 'PRESOBJ_TITLE', 'PRESOBJ_OUTLINE',
  'PRESOBJ_TEXT', 'PRESOBJ_GRAPHIC', 'PRESOBJ_OBJECT',
  'PRESOBJ_CHART', 'PRESOBJ_ORGCHART', 'PRESOBJ_TABLE',
  'PRESOBJ_PAGE', 'PRESOBJ_HANDOUT',
  'PRESOBJ_NOTES', 'PRESOBJ_HEADER', 'PRESOBJ_FOOTER',
  'PRESOBJ_DATETIME', 'PRESOBJ_SLIDENUMBER', 'PRESOBJ_CALC',
  'PRESOBJ_MEDIA',
] as const;

/** getPresObjProp: the object's relative height, width, x and y (objectlist.xml). */
function getPresObjProp(sObjKind: string, sPageKind: string): [number, number, number, number] {
  const p = OBJECT_LIST[sObjKind]?.[sPageKind];
  return p ? [p.relHeight, p.relWidth, p.relX, p.relY] : [0, 0, 0, 0];
}

const MAX_PRESOBJS = 7; // maximum number of presentation objects per layout
const VERTICAL = 0x8000;

/** LayoutDescriptor: the presentation objects of a layout, and whether each is vertical. */
interface LayoutDescriptor { meKind: PresObjKind[]; mbVertical: boolean[] }
function LayoutDescriptor(...k: number[]): LayoutDescriptor {
  const meKind: PresObjKind[] = [], mbVertical: boolean[] = [];
  for (let i = 0; i < MAX_PRESOBJS; i++) {
    const v = k[i] ?? PresObjKind.NONE;
    meKind.push((v & ~VERTICAL) as PresObjKind);
    mbVertical.push((v & VERTICAL) !== 0);
  }
  return { meKind, mbVertical };
}

const { Title, Outline, Text, Object: PObject, Page, Notes, Graphic } = PresObjKind;
const aLayouts: LayoutDescriptor[] = [
  LayoutDescriptor(Title, Text), // AUTOLAYOUT_TITLE
  LayoutDescriptor(Title, Outline), // AUTOLAYOUT_TITLE_CONTENT
  LayoutDescriptor(Title, Outline), // AUTOLAYOUT_CHART
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_TITLE_2CONTENT
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_TEXTCHART
  LayoutDescriptor(Title, Outline), // AUTOLAYOUT_ORG
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_TEXTCLbIP
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_CHARTTEXT
  LayoutDescriptor(Title, Outline), // AUTOLAYOUT_TAB
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_CLIPTEXT
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_TEXTOBJ
  LayoutDescriptor(Title, PObject), // AUTOLAYOUT_OBJ
  LayoutDescriptor(Title, Outline, Outline, Outline), // AUTOLAYOUT_TITLE_CONTENT_2CONTENT
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_TEXTOBJ
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT
  LayoutDescriptor(Title, Outline, Outline, Outline), // AUTOLAYOUT_TITLE_2CONTENT_CONTENT
  LayoutDescriptor(Title, Outline, Outline, Outline), // AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT
  LayoutDescriptor(Title, Outline, Outline), // AUTOLAYOUT_TEXTOVEROBJ
  LayoutDescriptor(Title, Outline, Outline, Outline, Outline), // AUTOLAYOUT_TITLE_4CONTENT
  LayoutDescriptor(Title, PresObjKind.NONE), // AUTOLAYOUT_TITLE_ONLY
  LayoutDescriptor(PresObjKind.NONE), // AUTOLAYOUT_NONE
  LayoutDescriptor(Page, Notes), // AUTOLAYOUT_NOTES
  LayoutDescriptor(), // AUTOLAYOUT_HANDOUT1
  LayoutDescriptor(), // AUTOLAYOUT_HANDOUT2
  LayoutDescriptor(), // AUTOLAYOUT_HANDOUT3
  LayoutDescriptor(), // AUTOLAYOUT_HANDOUT4
  LayoutDescriptor(), // AUTOLAYOUT_HANDOUT6
  LayoutDescriptor(Title | VERTICAL, Outline | VERTICAL, Outline), // AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT
  LayoutDescriptor(Title | VERTICAL, Outline | VERTICAL), // AUTOLAYOUT_VTITLE_VCONTENT
  LayoutDescriptor(Title, Outline | VERTICAL), // AUTOLAYOUT_TITLE_VCONTENT
  LayoutDescriptor(Title, Outline | VERTICAL, Outline | VERTICAL), // AUTOLAYOUT_TITLE_2VTEXT
  LayoutDescriptor(), // AUTOLAYOUT_HANDOUT9
  LayoutDescriptor(Text, PresObjKind.NONE), // AUTOLAYOUT_ONLY_TEXT
  LayoutDescriptor(Title, Outline, Outline, Graphic, Graphic), // AUTOLAYOUT_4CLIPART
  LayoutDescriptor(Title, Outline, Outline, Outline, Outline, Outline, Outline), // AUTOLAYOUT_TITLE_6CONTENT
];

function GetLayoutDescriptor(eLayout: AutoLayout): LayoutDescriptor {
  if (eLayout < AUTOLAYOUT_START || eLayout >= AUTOLAYOUT_END) eLayout = AUTOLAYOUT_NONE;
  return aLayouts[eLayout - AUTOLAYOUT_START]!;
}

function enumtoString(aut: AutoLayout): string {
  switch (aut) {
    case AUTOLAYOUT_TITLE_CONTENT: return 'AUTOLAYOUT_TITLE_CONTENT';
    case AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT: return 'AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT';
    case AUTOLAYOUT_TITLE_CONTENT_2CONTENT: return 'AUTOLAYOUT_TITLE_CONTENT_2CONTENT';
    case AUTOLAYOUT_TITLE_4CONTENT: return 'AUTOLAYOUT_TITLE_4CONTENT';
    case AUTOLAYOUT_ONLY_TEXT: return 'AUTOLAYOUT_ONLY_TEXT';
    case AUTOLAYOUT_TITLE_ONLY: return 'AUTOLAYOUT_TITLE_ONLY';
    case AUTOLAYOUT_TITLE_6CONTENT: return 'AUTOLAYOUT_TITLE_6CONTENT';
    case AUTOLAYOUT_START: return 'AUTOLAYOUT_START';
    case AUTOLAYOUT_TITLE_2CONTENT_CONTENT: return 'AUTOLAYOUT_TITLE_2CONTENT_CONTENT';
    case AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT: return 'AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT';
    case AUTOLAYOUT_TITLE_2CONTENT: return 'AUTOLAYOUT_TITLE_2CONTENT';
    case AUTOLAYOUT_VTITLE_VCONTENT: return 'AUTOLAYOUT_VTITLE_VCONTENT';
    case AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT: return 'AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT';
    case AUTOLAYOUT_TITLE_VCONTENT: return 'AUTOLAYOUT_TITLE_VCONTENT';
    case AUTOLAYOUT_TITLE_2VTEXT: return 'AUTOLAYOUT_TITLE_2VTEXT';
    default: return 'unknown';
  }
}

/** sd::HeaderFooterSettings: what a page shows of its master's header, footer, date/time and slide number. */
export interface HeaderFooterSettings {
  readonly mbHeaderVisible: boolean;
  readonly maHeaderText: string;
  readonly mbFooterVisible: boolean;
  readonly maFooterText: string;
  readonly mbSlideNumberVisible: boolean;
  readonly mbDateTimeVisible: boolean;
  readonly mbDateTimeIsFixed: boolean;
  readonly maDateTimeText: string;
  readonly meDateFormat: SvxDateFormat;
  readonly meTimeFormat: SvxTimeFormat;
}
/** HeaderFooterSettings::HeaderFooterSettings() */
export const DefaultHeaderFooterSettings: HeaderFooterSettings = {
  mbHeaderVisible: true, maHeaderText: '', mbFooterVisible: true, maFooterText: '', mbSlideNumberVisible: false,
  mbDateTimeVisible: true, mbDateTimeIsFixed: true, maDateTimeText: '', meDateFormat: SvxDateFormat.A, meTimeFormat: SvxTimeFormat.AppDefault,
};

/** Rectangle(Point, Size) */
const RectFromPosSize = (p: Point, s: Size): Rectangle => Rectangle.FromPointSize(p, s);

let nLastPageId = 0;

export class SdPage extends SdrPage {
  private mpModel: SdDrawDocument;
  private mbMaster: boolean;
  private mePageKind: PageKind = PageKind.Standard;
  private meAutoLayout: AutoLayout = AUTOLAYOUT_NONE;
  private maLayoutName = '';
  /** Not upstream: the page's identity, which its undo snapshots share (a duplicate has its own); custom shows refer to it. */
  mnPageId = ++nLastPageId;
  /** SdrPage's own name (GetRealName); empty for a generated one. */
  private maName = '';
  private maSize = new Size(0, 0);
  private mnBorderLeft = 0;
  private mnBorderUpper = 0;
  private mnBorderRight = 0;
  private mnBorderLower = 0;
  private mpMasterPage: SdPage | null = null;
  /** sd::ShapeList maPresentationShapeList */
  private maPresentationShapeList: SdrObject[] = [];
  private mbSelected = false;
  /** mbExcluded: the slide is hidden (skipped in the slide show). */
  private mbExcluded = false;
  /** mxAnimationNode: the root of the slide's timing tree (custom animations), made when asked for. */
  private mxAnimationNode: AnimationNode | null = null;
  /** mpMainSequence: the view of the timing tree's main sequence. */
  private mpMainSequence: MainSequence | null = null;
  /** mePresChange: manual / automatic / semi automatic */
  private mePresChange: PresChange = PresChange.Manual;
  /** mfTime: display time in seconds (before an automatic change) */
  private mfTime = 1.0;
  // new transition settings (the type and sub type by their ODF names: '' for no transition, sub type 'default' for TransitionSubType::DEFAULT)
  private mnTransitionType = '';
  private mnTransitionSubtype = '';
  private mbTransitionDirection = true;
  private mnTransitionFadeColor = 0;
  private mfTransitionDuration = 2.0;

  /** maHeaderFooterSettings (replaced, never changed) */
  private maHeaderFooterSettings: HeaderFooterSettings = DefaultHeaderFooterSettings;
  /** mbPrecious: an unused master page that is kept (RemoveUnnecessaryMasterPages) */
  private mbPrecious = true;

  constructor(rNewDoc: SdDrawDocument, bMasterPage: boolean) {
    super();
    this.mpModel = rNewDoc;
    this.mbMaster = bMasterPage;
    // The name of the layout of the page is used by SVDRAW to determine the
    // presentation template of the outline objects. Therefore, it already
    // contains the designator for the outline (STR_LAYOUT_OUTLINE).
    this.maLayoutName = S.STR_LAYOUT_DEFAULT_NAME + S.SD_LT_SEPARATOR + S.STR_LAYOUT_OUTLINE;
    if (bMasterPage) this.SetName(S.STR_LAYOUT_DEFAULT_NAME);
  }

  getSdrModelFromSdrPage(): SdDrawDocument { return this.mpModel; }

  IsMasterPage(): boolean { return this.mbMaster; }
  GetPageKind(): PageKind { return this.mePageKind; }
  SetPageKind(ePgType: PageKind): void { this.mePageKind = ePgType; }
  GetAutoLayout(): AutoLayout { return this.meAutoLayout; }

  // --- SdrPage's size, borders and master page ---

  GetSize(): Size { return new Size(this.maSize.Width(), this.maSize.Height()); }
  SetSize(aSize: Size): void { this.maSize = new Size(aSize.Width(), aSize.Height()); }
  GetWidth(): number { return this.maSize.Width(); }
  GetHeight(): number { return this.maSize.Height(); }
  SetBorder(nLft: number, nUpp: number, nRgt: number, nLwr: number): void {
    this.mnBorderLeft = nLft; this.mnBorderUpper = nUpp; this.mnBorderRight = nRgt; this.mnBorderLower = nLwr;
  }
  GetLeftBorder(): number { return this.mnBorderLeft; }
  GetUpperBorder(): number { return this.mnBorderUpper; }
  GetRightBorder(): number { return this.mnBorderRight; }
  GetLowerBorder(): number { return this.mnBorderLower; }

  TRG_SetMasterPage(rNew: SdPage): void { this.mpMasterPage = rNew; }
  TRG_HasMasterPage(): boolean { return !!this.mpMasterPage; }
  TRG_GetMasterPage(): SdPage { return this.mpMasterPage!; }
  /**
   * Whether the master page's background shows (its "background" layer among
   * TRG_GetMasterPageVisibleLayers; Slide > Master Background).
   */
  private mbMasterBackgroundVisible = true;
  IsMasterBackgroundVisible(): boolean { return this.mbMasterBackgroundVisible; }
  SetMasterBackgroundVisible(b: boolean): void { this.mbMasterBackgroundVisible = b; }
  /** Whether the master page's objects show (its "background objects" layer; Slide > Master Objects). */
  private mbMasterObjectsVisible = true;
  IsMasterObjectsVisible(): boolean { return this.mbMasterObjectsVisible; }
  SetMasterObjectsVisible(b: boolean): void { this.mbMasterObjectsVisible = b; }
  /**
   * The fill the page shows behind its objects (ViewContactOfMasterPageDescriptor's background):
   * its own, else its master page's where the master's background layer is visible; null for none.
   */
  GetBackgroundFill(): Readonly<SdrPageFillItems> | null {
    if (this.getSdrPageProperties().HasFill()) return this.getSdrPageProperties().GetItemSet();
    const pMaster = this.mbMaster ? null : this.mpMasterPage;
    if (pMaster && this.mbMasterBackgroundVisible && pMaster.getSdrPageProperties().HasFill()) return pMaster.getSdrPageProperties().GetItemSet();
    return null;
  }

  /** SdrPage::GetPageNum: the page's position in the model's pages (or master pages). */
  GetPageNum(): number { return this.mbMaster ? this.mpModel.GetMasterPageNum(this) : this.mpModel.GetPageNum(this); }
  /** SdrPage::IsInserted */
  IsInserted(): boolean { return this.GetPageNum() >= 0; }

  // --- sdpage2.cxx: names, selection, exclusion ---

  /** SdrPage::GetName (the name set, empty for a generated one) */
  GetRealName(): string { return this.maName; }
  SetName(rName: string): void { this.maName = rName; }

  /** SdPage::GetName: the page name, generated ("Slide 3") when it has none. */
  GetName(): string {
    let aCreatedPageName: string;
    if (!this.GetRealName()) {
      if ((this.mePageKind === PageKind.Standard || this.mePageKind === PageKind.Notes) && !this.mbMaster) {
        // default name for handout pages
        const nNum = Math.trunc((this.GetPageNum() + 1) / 2);
        if (this.mpModel.GetDocumentType() === DocumentType.Draw) aCreatedPageName = SdResId(S.STR_PAGE_NAME) + ' ';
        else aCreatedPageName = SdResId(S.STR_PAGE) + ' ';
        aCreatedPageName += String(nNum);
      } else {
        /******************************************************************
        * default name for note pages
        ******************************************************************/
        aCreatedPageName = SdResId(S.STR_LAYOUT_DEFAULT_NAME);
      }
    } else {
      aCreatedPageName = this.GetRealName();
    }
    if (this.mePageKind === PageKind.Notes) aCreatedPageName += ' ' + SdResId(S.STR_NOTES);
    else if (this.mePageKind === PageKind.Handout && this.mbMaster) aCreatedPageName += ' (' + SdResId(S.STR_HANDOUT) + ')';
    return aCreatedPageName;
  }

  SetSelected(bSel: boolean): void { this.mbSelected = bSel; }
  IsSelected(): boolean { return this.mbSelected; }
  SetExcluded(bNewExcluded: boolean): void { this.mbExcluded = bNewExcluded; }
  IsExcluded(): boolean { return this.mbExcluded; }

  // --- the slide's change in the slide show (sdpage2.cxx) ---

  SetPresChange(eChange: PresChange): void { this.mePresChange = eChange; }
  GetPresChange(): PresChange { return this.mePresChange; }
  SetTime(fNewTime: number): void { this.mfTime = fNewTime; }
  GetTime(): number { return this.mfTime; }
  getTransitionType(): string { return this.mnTransitionType; }
  setTransitionType(nTransitionType: string): void { this.mnTransitionType = nTransitionType; }
  getTransitionSubtype(): string { return this.mnTransitionSubtype; }
  setTransitionSubtype(nTransitionSubtype: string): void { this.mnTransitionSubtype = nTransitionSubtype; }
  getTransitionDirection(): boolean { return this.mbTransitionDirection; }
  setTransitionDirection(bTransitionbDirection: boolean): void { this.mbTransitionDirection = bTransitionbDirection; }
  getTransitionFadeColor(): number { return this.mnTransitionFadeColor; }
  setTransitionFadeColor(nTransitionFadeColor: number): void { this.mnTransitionFadeColor = nTransitionFadeColor; }
  getTransitionDuration(): number { return this.mfTransitionDuration; }
  setTransitionDuration(fTransitionDuration: number): void { this.mfTransitionDuration = fTransitionDuration; }

  SetLayoutName(aName: string): void {
    this.maLayoutName = aName;
    if (this.mbMaster) {
      const nPos = this.maLayoutName.indexOf(S.SD_LT_SEPARATOR);
      if (nPos !== -1) this.SetName(this.maLayoutName.slice(0, nPos));
    }
  }
  GetLayoutName(): string { return this.maLayoutName; }

  SetPrecious(bPrecious: boolean): void { this.mbPrecious = bPrecious; }
  IsPrecious(): boolean { return this.mbPrecious; }

  // --- header and footer settings ---

  getHeaderFooterSettings(): HeaderFooterSettings {
    if (this.mePageKind === PageKind.Handout && !this.mbMaster && this.mpMasterPage) return this.mpMasterPage.maHeaderFooterSettings;
    return this.maHeaderFooterSettings;
  }
  setHeaderFooterSettings(rNewSettings: HeaderFooterSettings): void {
    if (this.mePageKind === PageKind.Handout && !this.mbMaster && this.mpMasterPage) this.mpMasterPage.maHeaderFooterSettings = rNewSettings;
    else this.maHeaderFooterSettings = rNewSettings;
    this.mpModel.SetChanged();
  }

  /**
   * checkVisibility for an object of this master page while the page pVisualizedPage is shown: the
   * header, footer, date/time and slide number as that page's settings say, never the other
   * presentation objects.
   */
  checkVisibility(pObj: SdrObject, pVisualizedPage: SdPage): boolean {
    // empty presentation objects only visible during edit mode
    if (pObj.IsEmptyPresObj()) return false;
    if (pObj.IsNotVisibleAsMaster()) return false;
    const eKind = this.GetPresObjKind(pObj);
    // if we are not on a masterpage, see if we have to draw this header&footer object at all
    const rSettings = pVisualizedPage.getHeaderFooterSettings();
    switch (eKind) {
      case PresObjKind.Footer: return rSettings.mbFooterVisible;
      case PresObjKind.Header: return rSettings.mbHeaderVisible;
      case PresObjKind.DateTime: return rSettings.mbDateTimeVisible;
      case PresObjKind.SlideNumber: return rSettings.mbSlideNumberVisible;
      // presentation objects on master slide are always invisible if slide is shown.
      default: return eKind === PresObjKind.NONE;
    }
  }

  /** The master page's objects this page shows behind its own (ViewObjectContactOfMasterPage). */
  GetVisibleMasterObjects(): SdrObject[] {
    const pMaster = this.mbMaster ? null : this.mpMasterPage;
    if (!pMaster || !this.mbMasterObjectsVisible) return [];
    return [...pMaster].filter((o) => o.IsVisible() && pMaster.checkVisibility(o, this));
  }

  /**
   * SdPage::SetPresentationLayout: the page takes the layout (master page) named rLayoutName; its
   * presentation objects take the layout's styles.
   */
  SetPresentationLayout(rLayoutName: string, bSetMasterPage = true): void {
    this.maLayoutName = rLayoutName + S.SD_LT_SEPARATOR + S.STR_LAYOUT_OUTLINE;
    /*********************************************************************
    |* search and replace master page if necessary
    \********************************************************************/
    if (bSetMasterPage && !this.mbMaster) {
      let pFoundMaster: SdPage | null = null;
      const nMasterCount = this.mpModel.GetMasterPageCount();
      for (let nMaster = 0; nMaster < nMasterCount; nMaster++) {
        const pMaster = this.mpModel.GetMasterPage(nMaster)!;
        if (pMaster.GetPageKind() === this.mePageKind && pMaster.GetLayoutName() === this.maLayoutName) {
          pFoundMaster = pMaster;
          break;
        }
      }
      if (pFoundMaster) this.TRG_SetMasterPage(pFoundMaster);
    }
    /*********************************************************************
    |* templates for presentation objects
    \********************************************************************/
    for (const pObj of this) {
      const eKind = pObj.GetObjIdentifier() === SdrObjKind.TitleText ? PresObjKind.Title
        : pObj.GetObjIdentifier() === SdrObjKind.OutlineText ? PresObjKind.Outline : this.GetPresObjKind(pObj);
      if (eKind === PresObjKind.NONE) continue;
      const pSheet = this.GetStyleSheetForPresObj(eKind);
      if (pSheet) pObj.SetStyleSheet(pSheet.GetName());
    }
  }

  /** SdPage::DestroyDefaultPresObj */
  DestroyDefaultPresObj(eObjKind: PresObjKind): void {
    const pObject = this.GetPresObj(eObjKind);
    if (pObject) this.RemoveObject(this.GetOrdNum(pObject));
  }

  // --- objects ---

  /** SdPage::RemoveObject: a removed presentation object leaves the list. */
  override RemoveObject(nObjNum: number): SdrObject | null {
    const pObj = super.RemoveObject(nObjNum);
    if (pObj) this.onRemoveObject(pObj);
    return pObj;
  }

  private onRemoveObject(pObject: SdrObject): void {
    this.RemovePresObj(pObject);
    this.removeAnimations(pObject);
    if (pObject.GetUserCall() === this) pObject.SetUserCall(null);
  }

  // --- custom animations (sdpage_animations.cxx) ---

  /** getMainSequence: the main sequence of the slide's custom animation. */
  getMainSequence(): MainSequence {
    return (this.mpMainSequence ??= new MainSequence(this.getAnimationNode()));
  }

  /** getAnimationNode: the root of the timing tree (a par with the node type timing-root). */
  getAnimationNode(): AnimationNode {
    return (this.mxAnimationNode ??= CreateTimingRoot());
  }

  setAnimationNode(xNode: AnimationNode | null): void {
    this.mxAnimationNode = xNode;
    if (this.mpMainSequence) {
      if (xNode) this.mpMainSequence.reset(xNode);
      else this.mpMainSequence = null;
    }
  }

  /** removes all custom animations for the given shape */
  removeAnimations(pObj: SdrObject): void {
    if (this.mxAnimationNode) {
      const pMainSequence = this.getMainSequence();
      if (pMainSequence.hasEffect(pObj)) pMainSequence.disposeShape(pObj);
    }
  }

  hasAnimationNode(): boolean { return this.mxAnimationNode !== null; }

  /** The presentation objects (sd::ShapeList), in the order they were added. */
  GetPresentationShapeList(): readonly SdrObject[] { return this.maPresentationShapeList; }

  /** returns the nIndex'th object from the given PresObjKind, index starts with 1 */
  GetPresObj(eObjKind: PresObjKind, nIndex = 1, bFuzzySearch = false): SdrObject | null {
    // first sort all matching shapes with z-order
    const aMatches: SdrObject[] = [];
    for (const pObj of this.maPresentationShapeList) {
      const pInfo = GetShapeUserData(pObj);
      if (pInfo) {
        let bFound = false;
        if (pInfo.mePresObjKind === eObjKind) {
          bFound = true;
        } else if (bFuzzySearch && eObjKind === PresObjKind.Outline) {
          switch (pInfo.mePresObjKind) {
            case PresObjKind.Graphic:
            case PresObjKind.Object:
            case PresObjKind.Chart:
            case PresObjKind.OrgChart:
            case PresObjKind.Table:
            case PresObjKind.Calc:
            case PresObjKind.Media:
              bFound = true;
              break;
            default:
              break;
          }
        }
        if (bFound) aMatches.push(pObj);
      }
    }
    if (nIndex > 0) nIndex--;
    if (nIndex >= 0 && aMatches.length > nIndex) {
      if (aMatches.length > 1) aMatches.sort((a, b) => this.GetOrdNum(a) - this.GetOrdNum(b));
      return aMatches[nIndex]!;
    }
    return null;
  }

  /** creates a presentation object with the given PresObjKind on this page. A user call will be set */
  CreatePresObj(eObjKind: PresObjKind, bVertical: boolean, rRect: Rectangle): SdrObject | null {
    let pSdrObj: SdrObject | null = null;
    let bForceText = false; // forces the shape text to be set even if it's empty
    let bEmptyPresObj = true;

    switch (eObjKind) {
      case PresObjKind.Title:
        pSdrObj = new SdrObject(SdrObjKind.TitleText, new Rectangle());
        if (this.mbMaster) pSdrObj.SetNotVisibleAsMaster(true);
        break;
      case PresObjKind.Outline:
        pSdrObj = new SdrObject(SdrObjKind.OutlineText, new Rectangle());
        if (this.mbMaster) pSdrObj.SetNotVisibleAsMaster(true);
        break;
      case PresObjKind.Notes:
        pSdrObj = new SdrObject(SdrObjKind.Text, new Rectangle());
        if (this.mbMaster) pSdrObj.SetNotVisibleAsMaster(true);
        break;
      case PresObjKind.Text:
        pSdrObj = new SdrObject(SdrObjKind.Text, new Rectangle());
        break;
      case PresObjKind.Graphic:
        pSdrObj = new SdrObject(SdrObjKind.Graphic, new Rectangle(0, 0, 0, 0));
        break;
      case PresObjKind.Media:
      case PresObjKind.Object:
      case PresObjKind.Chart:
      case PresObjKind.OrgChart:
      case PresObjKind.Table:
      case PresObjKind.Calc:
        pSdrObj = new SdrObject(SdrObjKind.OLE2, new Rectangle());
        break;
      case PresObjKind.Handout:
      case PresObjKind.Page:
        // Save note pages at SdrPageObj (the slide shown is the one before this notes page)
        pSdrObj = new SdrObject(SdrObjKind.Page, new Rectangle());
        if (eObjKind === PresObjKind.Page) pSdrObj.SetResizeProtect(true);
        break;
      case PresObjKind.Header:
      case PresObjKind.Footer:
      case PresObjKind.DateTime:
      case PresObjKind.SlideNumber:
        pSdrObj = new SdrObject(SdrObjKind.Text, new Rectangle());
        bEmptyPresObj = false;
        bForceText = true;
        break;
      default:
        break;
    }

    if (pSdrObj) {
      pSdrObj.SetEmptyPresObj(bEmptyPresObj);
      pSdrObj.SetLogicRect(rRect);
      this.InsertObject(pSdrObj);

      if (pSdrObj.IsTextObj()) {
        if (!bVertical) pSdrObj.SetMergedItemSet({ SDRATTR_TEXT_MINFRAMEHEIGHT: rRect.GetSize().Height() });
        if (eObjKind === PresObjKind.Notes) pSdrObj.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: false });
        // The size of presentation objects on the master page have to be freely selectable by the user.
        if (this.mbMaster) pSdrObj.SetMergedItemSet({ SDRATTR_TEXT_AUTOGROWHEIGHT: false });

        // check if we need another vertical adjustment than the default
        let eV: SdrTextVertAdjust = SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
        if (eObjKind === PresObjKind.Footer && this.mePageKind !== PageKind.Standard) eV = SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM;
        else if (eObjKind === PresObjKind.SlideNumber && this.mePageKind !== PageKind.Standard) eV = SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM;
        if (eV !== SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP) pSdrObj.SetMergedItemSet({ SDRATTR_TEXT_VERTADJUST: eV });

        pSdrObj.SetLogicRect(rRect);
      }

      const aString = this.GetPresObjText(eObjKind);
      if ((aString || bForceText) && pSdrObj.IsTextObj()) this.SetObjText(pSdrObj, eObjKind, aString);

      if (eObjKind === PresObjKind.Header || eObjKind === PresObjKind.Footer || eObjKind === PresObjKind.SlideNumber || eObjKind === PresObjKind.DateTime) {
        let eH: SvxAdjust = SvxAdjust.Left;
        if (eObjKind === PresObjKind.DateTime && this.mePageKind !== PageKind.Standard) eH = SvxAdjust.Right;
        else if (eObjKind === PresObjKind.Footer && this.mePageKind === PageKind.Standard) eH = SvxAdjust.Center;
        else if (eObjKind === PresObjKind.SlideNumber) eH = SvxAdjust.Right;
        pSdrObj.SetMergedItemSet({ EE_CHAR_FONTHEIGHT: 493, ...(eH !== SvxAdjust.Left ? { EE_PARA_JUST: eH } : {}) });
      }

      // background objects of the master page
      if (this.mbMaster) pSdrObj.SetLayer(this.mpModel.GetLayerIDBackgroundObjects());

      // Subscribe object at the style sheet
      if (this.mePageKind !== PageKind.Handout) {
        const pSheetForPresObj = this.GetStyleSheetForPresObj(eObjKind);
        if (pSheetForPresObj) pSdrObj.SetStyleSheet(pSheetForPresObj.GetName());
      }

      if (eObjKind === PresObjKind.Object || eObjKind === PresObjKind.Chart || eObjKind === PresObjKind.OrgChart || eObjKind === PresObjKind.Calc || eObjKind === PresObjKind.Graphic) {
        pSdrObj.SetMergedItemSet({ EE_PARA_JUST: SvxAdjust.Center });
      }

      this.InsertPresObj(pSdrObj, eObjKind);
      pSdrObj.SetUserCall(this);
    }
    return pSdrObj;
  }

  /** The style a presentation object of a kind takes on this page: its master page's. */
  GetStyleSheetForPresObj(eObjKind: PresObjKind): SdStyleSheet | null {
    let aName = this.GetLayoutName();
    const aSep = S.SD_LT_SEPARATOR;
    let nPos = aName.indexOf(aSep);
    if (nPos !== -1) {
      nPos = nPos + aSep.length;
      aName = aName.slice(0, nPos);
    }
    switch (eObjKind) {
      case PresObjKind.Outline:
        aName = this.GetLayoutName() + ' ' + String(1);
        break;
      case PresObjKind.Title:
        aName += S.STR_LAYOUT_TITLE;
        break;
      case PresObjKind.Notes:
        aName += S.STR_LAYOUT_NOTES;
        break;
      case PresObjKind.Text:
        aName += S.STR_LAYOUT_SUBTITLE;
        break;
      case PresObjKind.Header:
      case PresObjKind.Footer:
      case PresObjKind.DateTime:
      case PresObjKind.SlideNumber:
        aName += S.STR_LAYOUT_BACKGROUNDOBJECTS;
        break;
      default:
        break;
    }
    return this.mpModel.GetStyleSheetPool().Find(aName, SfxStyleFamily.Page);
  }

  /** Creates on a master page: background, title- and layout area */
  CreateTitleAndLayout(bInit = false, bCreate = false): void {
    let pMasterPage: SdPage | null = this;
    if (!this.mbMaster) pMasterPage = this.mpMasterPage;
    if (!pMasterPage) return;

    if (this.mpModel.GetDocumentType() !== DocumentType.Impress) return;

    // (the handout's page objects, CalculateHandoutAreas, are not created)
    void bInit;

    if (this.mePageKind !== PageKind.Handout) {
      const pMasterTitle = pMasterPage.GetPresObj(PresObjKind.Title);
      if (!pMasterTitle) pMasterPage.CreateDefaultPresObj(PresObjKind.Title);

      const pMasterOutline = pMasterPage.GetPresObj(this.mePageKind === PageKind.Notes ? PresObjKind.Notes : PresObjKind.Outline);
      if (!pMasterOutline) pMasterPage.CreateDefaultPresObj(this.mePageKind === PageKind.Standard ? PresObjKind.Outline : PresObjKind.Notes);
    }

    // create header&footer objects
    if (!bCreate) return;

    if (this.mePageKind !== PageKind.Standard) {
      const pHeader = pMasterPage.GetPresObj(PresObjKind.Header);
      if (!pHeader) pMasterPage.CreateDefaultPresObj(PresObjKind.Header);
    }
    if (!pMasterPage.GetPresObj(PresObjKind.DateTime)) pMasterPage.CreateDefaultPresObj(PresObjKind.DateTime);
    if (!pMasterPage.GetPresObj(PresObjKind.Footer)) pMasterPage.CreateDefaultPresObj(PresObjKind.Footer);
    if (!pMasterPage.GetPresObj(PresObjKind.SlideNumber)) pMasterPage.CreateDefaultPresObj(PresObjKind.SlideNumber);
  }

  CreateDefaultPresObj(eObjKind: PresObjKind): SdrObject | null {
    if (eObjKind === PresObjKind.Title) {
      return this.CreatePresObj(PresObjKind.Title, false, this.GetTitleRect());
    } else if (eObjKind === PresObjKind.Outline) {
      return this.CreatePresObj(PresObjKind.Outline, false, this.GetLayoutRect());
    } else if (eObjKind === PresObjKind.Notes) {
      return this.CreatePresObj(PresObjKind.Notes, false, this.GetLayoutRect());
    } else if (eObjKind === PresObjKind.Footer || eObjKind === PresObjKind.DateTime || eObjKind === PresObjKind.SlideNumber || eObjKind === PresObjKind.Header) {
      const sObjKind = PresObjKindVector[eObjKind];
      const sPageKind = PageKindVector[this.mePageKind];
      // create footer objects for standard master page
      if (this.mePageKind === PageKind.Standard) {
        const nLftBorder = this.GetLeftBorder();
        const nUppBorder = this.GetUpperBorder();
        const aPos = new Point(nLftBorder, nUppBorder);
        const aSize = this.GetSize();
        aSize.AdjustWidth(-(nLftBorder + this.GetRightBorder()));
        aSize.AdjustHeight(-(nUppBorder + this.GetLowerBorder()));
        const propvalue = getPresObjProp(sObjKind, sPageKind);
        aPos.AdjustX(Math.trunc(aSize.Width() * propvalue[2]));
        aPos.AdjustY(Math.trunc(aSize.Height() * propvalue[3]));
        const aObjSize = new Size(Math.trunc(aSize.Width() * propvalue[1]), Math.trunc(aSize.Height() * propvalue[0]));
        if (eObjKind === PresObjKind.Header) {
          // SdPage::CreateDefaultPresObj() - can't create a header placeholder for a master slide
          return null;
        }
        return this.CreatePresObj(eObjKind, false, RectFromPosSize(aPos, aObjSize));
      } else {
        // create header&footer objects for handout and notes master
        const aPageSize = this.GetSize();
        aPageSize.AdjustWidth(-(this.GetLeftBorder() + this.GetRightBorder()));
        aPageSize.AdjustHeight(-(this.GetUpperBorder() + this.GetLowerBorder()));
        const aPosition = new Point(this.GetLeftBorder(), this.GetUpperBorder());
        const propvalue = getPresObjProp(sObjKind, sPageKind);
        const NOTES_HEADER_FOOTER_WIDTH = Math.trunc(aPageSize.Width() * propvalue[1]);
        const NOTES_HEADER_FOOTER_HEIGHT = Math.trunc(aPageSize.Height() * propvalue[0]);
        const aSize = new Size(NOTES_HEADER_FOOTER_WIDTH, NOTES_HEADER_FOOTER_HEIGHT);
        const aPos = new Point(0, 0);
        aPos.setX(propvalue[2] === 0 ? aPosition.X() : aPosition.X() + Math.trunc(aPageSize.Width() - NOTES_HEADER_FOOTER_WIDTH));
        aPos.setY(propvalue[3] === 0 ? aPosition.Y() : aPosition.Y() + Math.trunc(aPageSize.Height() - NOTES_HEADER_FOOTER_HEIGHT));
        return this.CreatePresObj(eObjKind, false, RectFromPosSize(aPos, aSize));
      }
    }
    // SdPage::CreateDefaultPresObj() - unknown PRESOBJ kind
    return null;
  }

  /** return title area */
  GetTitleRect(): Rectangle {
    let aTitleRect = new Rectangle();
    if (this.mePageKind !== PageKind.Handout) {
      /******************************************************************
      * standard- or note page: title area
      ******************************************************************/
      let aTitlePos = new Point(this.GetLeftBorder(), this.GetUpperBorder());
      let aTitleSize = this.GetSize();
      aTitleSize.AdjustWidth(-(this.GetLeftBorder() + this.GetRightBorder()));
      aTitleSize.AdjustHeight(-(this.GetUpperBorder() + this.GetLowerBorder()));
      const sPageKind = PageKindVector[this.mePageKind];

      if (this.mePageKind === PageKind.Standard) {
        const propvalue = getPresObjProp('PRESOBJ_TITLE', sPageKind);
        aTitlePos.AdjustX(Math.trunc(aTitleSize.Width() * propvalue[2]));
        aTitlePos.AdjustY(Math.trunc(aTitleSize.Height() * propvalue[3]));
        aTitleSize = new Size(Math.trunc(aTitleSize.Width() * propvalue[1]), Math.trunc(aTitleSize.Height() * propvalue[0]));
      } else if (this.mePageKind === PageKind.Notes) {
        const aPos = new Point(aTitlePos.X(), aTitlePos.Y());
        const propvalue = getPresObjProp('PRESOBJ_TITLE', sPageKind);
        aPos.AdjustX(Math.trunc(aTitleSize.Width() * propvalue[2]));
        aPos.AdjustY(Math.trunc(aTitleSize.Height() * propvalue[3]));

        // limit height
        aTitleSize = new Size(Math.trunc(aTitleSize.Width() * propvalue[1]), Math.trunc(aTitleSize.Height() * propvalue[0]));

        const aPartArea = aTitleSize;
        const aSize = new Size();
        let nDestPageNum = this.GetPageNum();
        let pRefPage: SdPage | null = null;
        // only decrement if != 0, else we get 0xffff
        if (nDestPageNum) nDestPageNum -= 1;
        if (nDestPageNum >= 0 && nDestPageNum < this.mpModel.GetPageCount()) pRefPage = this.mpModel.GetPage(nDestPageNum);

        if (pRefPage) {
          // scale actually page size into handout rectangle
          let fH = pRefPage.GetWidth() === 0 ? 0 : aPartArea.Width() / pRefPage.GetWidth();
          const fV = pRefPage.GetHeight() === 0 ? 0 : aPartArea.Height() / pRefPage.GetHeight();
          if (fH > fV) fH = fV;
          aSize.setWidth(Math.trunc(fH * pRefPage.GetWidth()));
          aSize.setHeight(Math.trunc(fH * pRefPage.GetHeight()));
          aPos.AdjustX(Math.trunc((aPartArea.Width() - aSize.Width()) / 2));
          aPos.AdjustY(Math.trunc((aPartArea.Height() - aSize.Height()) / 2));
        }
        aTitlePos = aPos;
        aTitleSize = aSize;
      }
      aTitleRect = RectFromPosSize(aTitlePos, aTitleSize);
    }
    return aTitleRect;
  }

  /** return outline area */
  GetLayoutRect(): Rectangle {
    let aLayoutRect = new Rectangle();
    if (this.mePageKind !== PageKind.Handout) {
      const aLayoutPos = new Point(this.GetLeftBorder(), this.GetUpperBorder());
      const aLayoutSize = this.GetSize();
      aLayoutSize.AdjustWidth(-(this.GetLeftBorder() + this.GetRightBorder()));
      aLayoutSize.AdjustHeight(-(this.GetUpperBorder() + this.GetLowerBorder()));
      const sPageKind = PageKindVector[this.mePageKind];
      const sKind = this.mePageKind === PageKind.Standard ? 'PRESOBJ_OUTLINE' : this.mePageKind === PageKind.Notes ? 'PRESOBJ_NOTES' : '';
      if (sKind) {
        const propvalue = getPresObjProp(sKind, sPageKind);
        aLayoutPos.AdjustX(Math.trunc(aLayoutSize.Width() * propvalue[2]));
        aLayoutPos.AdjustY(Math.trunc(aLayoutSize.Height() * propvalue[3]));
        aLayoutRect = RectFromPosSize(aLayoutPos, new Size(Math.trunc(aLayoutSize.Width() * propvalue[1]), Math.trunc(aLayoutSize.Height() * propvalue[0])));
      }
    }
    return aLayoutRect;
  }

  /**
   * Scales the objects to a new page size and borders (negative values: those of the page).
   * Reduced: the CJK and CTL font heights are the Latin one here; an outline level's height that
   * comes from its parent is scaled there; AdjustToFontHeight is the scaling of the paragraph
   * indents and spacing with the height.
   */
  ScaleObjects(rNewPageSize: Size, rNewBorder: { nLeft: number; nRight: number; nUpper: number; nLower: number }, bScaleAllObj: boolean): void {
    let { nLeft, nRight, nUpper, nLower } = rNewBorder;
    const aNewPageSize = new Size(rNewPageSize.Width(), rNewPageSize.Height());

    // negative values are fixed values
    // -> use up to date values
    if (aNewPageSize.Width() < 0) aNewPageSize.setWidth(this.GetWidth());
    if (aNewPageSize.Height() < 0) aNewPageSize.setHeight(this.GetHeight());
    if (nLeft < 0) nLeft = this.GetLeftBorder();
    if (nRight < 0) nRight = this.GetRightBorder();
    if (nUpper < 0) nUpper = this.GetUpperBorder();
    if (nLower < 0) nLower = this.GetLowerBorder();

    if (!bScaleAllObj) return;

    const nOldWidth = this.GetWidth() - this.GetLeftBorder() - this.GetRightBorder();
    const nOldHeight = this.GetHeight() - this.GetUpperBorder() - this.GetLowerBorder();
    const aFractX = (aNewPageSize.Width() - (nLeft + nRight)) / nOldWidth;
    const aFractY = (aNewPageSize.Height() - (nUpper + nLower)) / nOldHeight;
    const pPool = this.mpModel.GetStyleSheetPool();

    for (const pObj of [...this]) {
      // There is a presentation object on the master page
      const bIsPresObjOnMaster = this.mbMaster && this.IsPresObj(pObj);

      // remember aTopLeft as original TopLeft
      const aSnap = pObj.GetSnapRect();
      const aTopLeft = aSnap.TopLeft();
      pObj.SetSnapRect(ResizeRect(aSnap, aTopLeft, aFractX, aFractY));

      const eObjKind = pObj.GetObjIdentifier();
      if (bIsPresObjOnMaster) {
        // presentation template: adjust test height
        if (pObj === this.GetPresObj(PresObjKind.Title)) {
          const pTitleSheet = this.GetStyleSheetForPresObj(PresObjKind.Title);
          const nHeight = pPool.GetItem(pTitleSheet, 'EE_CHAR_FONTHEIGHT');
          if (pTitleSheet && nHeight) pTitleSheet.PutItems({ EE_CHAR_FONTHEIGHT: Math.trunc(nHeight * aFractY) });
        } else if (pObj === this.GetPresObj(PresObjKind.Outline)) {
          const aName = this.GetLayoutName() + ' ';
          for (let i = 1; i <= 9; i++) {
            const pOutlineSheet = pPool.Find(aName + String(i), SfxStyleFamily.Page);
            const rSet = pOutlineSheet?.GetItemSet();
            if (!pOutlineSheet || !rSet?.EE_CHAR_FONTHEIGHT) continue;
            // Calculate new font height, adjust bullet
            const scale = (n: number | undefined) => (n === undefined ? undefined : Math.trunc(n * aFractY));
            const aTempSet = { ...rSet, EE_CHAR_FONTHEIGHT: Math.trunc(rSet.EE_CHAR_FONTHEIGHT * aFractY) };
            for (const k of ['EE_PARA_LRSPACE_LEFT', 'EE_PARA_LRSPACE_FIRST', 'EE_PARA_ULSPACE_UPPER', 'EE_PARA_ULSPACE_LOWER'] as const) if (aTempSet[k] !== undefined) aTempSet[k] = scale(aTempSet[k]);
            pOutlineSheet.PutItems(aTempSet);
          }
        } else if (pObj === this.GetPresObj(PresObjKind.Notes)) {
          this.GetStyleSheetForPresObj(PresObjKind.Notes)?.PutItems({ EE_CHAR_FONTHEIGHT: Math.trunc(pObj.GetLogicRect().GetSize().Height() * 0.0741) });
        }
      } else if (eObjKind !== SdrObjKind.TitleText && eObjKind !== SdrObjKind.OutlineText && this.mePageKind !== PageKind.Notes
        && pObj.IsTextObj() && pObj.GetOutlinerParaObject()) {
        // normal text object: adjust text height
        const sStyle = pObj.GetStyleSheetName();
        const pSheet = sStyle ? pPool.Find(sStyle, SfxStyleFamily.Para) ?? pPool.Find(sStyle, SfxStyleFamily.Page) : null;
        const nFontHeight = pObj.GetMergedItemSet().EE_CHAR_FONTHEIGHT ?? pPool.GetItem(pSheet ?? pPool.Find(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Para), 'EE_CHAR_FONTHEIGHT') ?? 635;
        pObj.SetMergedItemSet({ EE_CHAR_FONTHEIGHT: Math.trunc(nFontHeight * aFractY) });
      }

      // scale object position
      // corrected scaling; only distances may be scaled
      // use aTopLeft as original TopLeft
      const nNewX = Math.trunc((aTopLeft.X() - this.GetLeftBorder()) * aFractX) + nLeft;
      const nNewY = Math.trunc((aTopLeft.Y() - this.GetUpperBorder()) * aFractY) + nUpper;
      if (nNewX !== aTopLeft.X() || nNewY !== aTopLeft.Y()) pObj.NbcMove(nNewX - aTopLeft.X(), nNewY - aTopLeft.Y());
    }
  }

  /** assign an AutoLayout */
  SetAutoLayout(eLayout: AutoLayout, bInit = false, bCreate = false): void {
    const bSwitchLayout = eLayout !== this.GetAutoLayout();
    this.meAutoLayout = eLayout;

    // if needed, creates and initialises the presentation shapes on this slides master page
    this.CreateTitleAndLayout(bInit, bCreate);

    if ((this.meAutoLayout === AUTOLAYOUT_NONE && this.maPresentationShapeList.length === 0) || this.mbMaster) {
      // MasterPage or no layout and no presentation shapes available, nothing to do
      return;
    }

    const aRectangle: Rectangle[] = Array.from({ length: MAX_PRESOBJS }, () => new Rectangle());
    const aDescriptor = GetLayoutDescriptor(this.meAutoLayout);
    const sLayoutName = enumtoString(this.meAutoLayout);
    CalcAutoLayoutRectangles(this, aRectangle, sLayoutName);

    const aUsedPresentationObjects = new Set<SdrObject>();
    const aLayoutShapes: (SdrObject | null)[] = Array.from({ length: MAX_PRESOBJS }, () => null);
    findAutoLayoutShapesImpl(this, aDescriptor, aLayoutShapes, bInit, bSwitchLayout);

    // for each entry in the layoutdescriptor, arrange a presentation shape
    for (let i = 0; i < MAX_PRESOBJS && aDescriptor.meKind[i] !== PresObjKind.NONE; i++) {
      const eKind = aDescriptor.meKind[i]!;
      const pObj = this.InsertAutoLayoutShape(aLayoutShapes[i]!, eKind, aDescriptor.mbVertical[i]!, aRectangle[i]!, bInit);
      if (pObj) aUsedPresentationObjects.add(pObj); // remember that we used this empty shape
    }

    // now delete all empty presentation objects that are no longer used by the new layout
    if (!bInit) return;
    for (const pObj of [...this.maPresentationShapeList]) {
      if (!aUsedPresentationObjects.has(pObj)) {
        if (pObj.IsEmptyPresObj()) this.RemoveObject(this.GetOrdNum(pObj));
        /* #i108541# keep non empty pres obj as pres obj even if they are not part of the current layout */
      }
    }
  }

  /** reuses or creates a presentation shape for an auto layout that fits the given parameter */
  InsertAutoLayoutShape(pObj1: SdrObject | null, eObjKind: PresObjKind, bVertical: boolean, rRect: Rectangle, bInit: boolean): SdrObject | null {
    let pObj = pObj1;
    if (!pObj && bInit) {
      pObj = this.CreatePresObj(eObjKind, bVertical, rRect);
    } else if (pObj && (pObj.GetUserCall() || bInit)) {
      // convert object if shape type does not match kind (f.e. converting outline text to subtitle text)
      if (bInit) {
        const r = convertPresentationObjectImpl(this, pObj, eObjKind, bVertical, rRect);
        pObj = r.pObj;
        eObjKind = r.eObjKind;
      }
      pObj.AdjustToMaxRect(rRect);
      pObj.SetUserCall(this);
      if (pObj.IsTextObj() && !this.mbMaster && pObj.GetObjIdentifier() !== SdrObjKind.Table) {
        // switch off AutoGrowHeight, set new MinHeight
        if (pObj.GetMergedItemSet().SDRATTR_TEXT_AUTOGROWHEIGHT !== false) pObj.SetMergedItemSet({ SDRATTR_TEXT_MINFRAMEHEIGHT: rRect.GetSize().Height() });
        pObj.SetLogicRect(rRect);
      }
    }

    if (pObj && bInit) {
      if (!this.IsPresObj(pObj)) this.InsertPresObj(pObj, eObjKind);
    }

    if (pObj && (pObj.GetUserCall() || bInit) && (pObj.IsEmptyPresObj() || pObj.GetObjIdentifier() !== SdrObjKind.Graphic)) pObj.AdjustToMaxRect(rRect);

    return pObj;
  }

  /** Returns the PresObjKind of an object */
  GetPresObjKind(pObj: SdrObject | null): PresObjKind {
    let eKind: PresObjKind = PresObjKind.NONE;
    if (pObj && this.maPresentationShapeList.includes(pObj)) {
      const pInfo = GetShapeUserData(pObj);
      if (pInfo) eKind = pInfo.mePresObjKind;
    }
    return eKind;
  }

  IsPresObj(pObj: SdrObject | null): boolean { return !!pObj && this.maPresentationShapeList.includes(pObj); }

  RemovePresObj(pObj: SdrObject | null): void {
    if (pObj && this.maPresentationShapeList.includes(pObj)) {
      const pInfo = GetShapeUserData(pObj);
      if (pInfo) pInfo.mePresObjKind = PresObjKind.NONE;
      this.maPresentationShapeList.splice(this.maPresentationShapeList.indexOf(pObj), 1);
    }
  }

  InsertPresObj(pObj: SdrObject | null, eKind: PresObjKind): void {
    if (pObj) {
      const pInfo = GetShapeUserData(pObj, true);
      if (pInfo) pInfo.mePresObjKind = eKind;
      this.maPresentationShapeList.push(pObj);
    }
  }

  /** Set the text of an object */
  SetObjText(pObj: SdrObject, eObjKind: PresObjKind, rString: string): void {
    let aString = '';
    let eMode: OutlinerMode;
    let pData: SvxFieldData | null = null;
    switch (eObjKind) {
      case PresObjKind.Outline:
        eMode = OutlinerMode.OutlineObject;
        aString += '\t' + rString;
        if (this.mbMaster) {
          aString += '\n\t\t' + SdResId(S.STR_PRESOBJ_MPOUTLLAYER2)
            + '\n\t\t\t' + SdResId(S.STR_PRESOBJ_MPOUTLLAYER3)
            + '\n\t\t\t\t' + SdResId(S.STR_PRESOBJ_MPOUTLLAYER4)
            + '\n\t\t\t\t\t' + SdResId(S.STR_PRESOBJ_MPOUTLLAYER5)
            + '\n\t\t\t\t\t\t' + SdResId(S.STR_PRESOBJ_MPOUTLLAYER6)
            + '\n\t\t\t\t\t\t\t' + SdResId(S.STR_PRESOBJ_MPOUTLLAYER7);
        }
        break;
      case PresObjKind.Title:
        eMode = OutlinerMode.TitleObject;
        aString += rString;
        break;
      default:
        eMode = OutlinerMode.TextObject;
        aString += rString;
        // check if we need to add a text field
        switch (eObjKind) {
          case PresObjKind.Header: pData = { eKind: 'header' }; break;
          case PresObjKind.Footer: pData = { eKind: 'footer' }; break;
          case PresObjKind.SlideNumber: pData = { eKind: 'page' }; break;
          case PresObjKind.DateTime: pData = { eKind: 'datetime' }; break;
          default: break;
        }
        break;
    }
    if (pData) pObj.SetOutlinerParaObject(new OutlinerParaObject([{ aText: CH_FEATURE + aString, nDepth: -1, maCharAttribs: InsertField([], aString.length, 0, pData) }], eMode));
    else pObj.SetOutlinerParaObject(OutlinerParaObject.FromText(aString, eMode));
  }

  /** The prompt text of a presentation object of a kind. */
  GetPresObjText(eObjKind: PresObjKind): string {
    let aString = '';
    if (eObjKind === PresObjKind.Title) {
      if (this.mbMaster) aString = SdResId(this.mePageKind !== PageKind.Notes ? S.STR_PRESOBJ_MPTITLE : S.STR_PRESOBJ_MPNOTESTITLE);
      else aString = SdResId(S.STR_PRESOBJ_TITLE);
    } else if (eObjKind === PresObjKind.Outline) {
      aString = SdResId(this.mbMaster ? S.STR_PRESOBJ_MPOUTLINE : S.STR_PRESOBJ_OUTLINE);
    } else if (eObjKind === PresObjKind.Notes) {
      aString = SdResId(this.mbMaster ? S.STR_PRESOBJ_MPNOTESTEXT : S.STR_PRESOBJ_NOTESTEXT);
    } else if (eObjKind === PresObjKind.Text) {
      aString = SdResId(S.STR_PRESOBJ_TEXT);
    } else if (eObjKind === PresObjKind.Graphic) {
      aString = SdResId(S.STR_PRESOBJ_GRAPHIC);
    } else if (eObjKind === PresObjKind.Object) {
      aString = SdResId(S.STR_PRESOBJ_OBJECT);
    } else if (eObjKind === PresObjKind.Chart) {
      aString = SdResId(S.STR_PRESOBJ_CHART);
    } else if (eObjKind === PresObjKind.OrgChart) {
      aString = SdResId(S.STR_PRESOBJ_ORGCHART);
    } else if (eObjKind === PresObjKind.Calc) {
      aString = SdResId(S.STR_PRESOBJ_TABLE);
    }
    return aString;
  }

  /** The text object gets its prompt again (its text was removed while editing it). */
  RestoreDefaultText(pObj: SdrObject, rStr = ''): boolean {
    let bRet = false;
    if (pObj.IsTextObj()) {
      const ePresObjKind = this.GetPresObjKind(pObj);
      if (ePresObjKind === PresObjKind.Title || ePresObjKind === PresObjKind.Outline || ePresObjKind === PresObjKind.Notes || ePresObjKind === PresObjKind.Text) {
        const aString = rStr || this.GetPresObjText(ePresObjKind);
        if (aString) {
          this.SetObjText(pObj, ePresObjKind, aString);
          pObj.SetStyleSheet(this.GetStyleSheetForPresObj(ePresObjKind)?.GetName() ?? null);
          pObj.SetEmptyPresObj(true);
          bRet = true;
        }
      }
    }
    return bRet;
  }

  /**
   * SdrPage::CloneSdrPage: a copy of the page for a model, its objects cloned and its presentation
   * objects the clones (their user call the new page).
   */
  CloneSdrPage(rTargetModel: SdDrawDocument): SdPage {
    const p = new SdPage(rTargetModel, this.mbMaster);
    p.mePageKind = this.mePageKind;
    p.meAutoLayout = this.meAutoLayout;
    p.maLayoutName = this.maLayoutName;
    p.maName = this.maName;
    p.maSize = this.GetSize();
    p.SetBorder(this.mnBorderLeft, this.mnBorderUpper, this.mnBorderRight, this.mnBorderLower);
    p.mpMasterPage = this.mpMasterPage;
    p.mbSelected = this.mbSelected;
    p.mbExcluded = this.mbExcluded;
    p.mnTransitionType = this.mnTransitionType;
    p.mnTransitionSubtype = this.mnTransitionSubtype;
    p.mbTransitionDirection = this.mbTransitionDirection;
    p.mnTransitionFadeColor = this.mnTransitionFadeColor;
    p.mfTransitionDuration = this.mfTransitionDuration;
    p.mePresChange = this.mePresChange;
    p.mfTime = this.mfTime;
    p.getSdrPageProperties().PutItemSet(this.getSdrPageProperties().GetItemSet());
    p.getSdrPageProperties().setTheme(this.getSdrPageProperties().getTheme());
    p.mbMasterBackgroundVisible = this.mbMasterBackgroundVisible;
    p.mbMasterObjectsVisible = this.mbMasterObjectsVisible;
    p.maHeaderFooterSettings = this.maHeaderFooterSettings;
    p.mbPrecious = this.mbPrecious;
    const aMap = new Map<SdrObject, SdrObject>();
    for (const pObj of this) {
      const pNew = pObj.CloneSdrObject();
      if (rTargetModel !== this.mpModel) for (const x of IterNoGroups([pNew])) if (x instanceof SdrTableObj) x.SetSdrModel(rTargetModel);
      if (pNew.GetUserCall() === this) pNew.SetUserCall(p);
      aMap.set(pObj, pNew);
      p.InsertObject(pNew);
    }
    p.maPresentationShapeList = this.maPresentationShapeList.map((o) => aMap.get(o)!).filter(Boolean);
    // the timing tree, its targets the clones
    if (this.mxAnimationNode) p.mxAnimationNode = this.mxAnimationNode.createClone(aMap);
    return p;
  }

  /** Points the page at another master page (after the master pages were cloned). */
  ReplaceMasterPage(aMap: ReadonlyMap<SdPage, SdPage>): void {
    if (this.mpMasterPage) this.mpMasterPage = aMap.get(this.mpMasterPage) ?? this.mpMasterPage;
  }

  static stringToAutoLayout(rLayoutName: string): AutoLayout {
    for (let i = AUTOLAYOUT_START; i < AUTOLAYOUT_END; i++) {
      if (SdPage.autoLayoutToString(i as AutoLayout) === rLayoutName) return i as AutoLayout;
    }
    return AUTOLAYOUT_END;
  }

  static autoLayoutToString(nLayoutId: AutoLayout): string {
    if (nLayoutId === AUTOLAYOUT_TITLE) return 'AUTOLAYOUT_TITLE';
    return enumtoString(nLayoutId);
  }
}

/** SdDrawDocument::GetShapeUserData: the shape's SdAnimationInfo, created if asked for. */
export function GetShapeUserData(rObject: SdrObject, bCreate = false): SdAnimationInfo | null {
  const nUDCount = rObject.GetUserDataCount();
  let pRet: SdAnimationInfo | null = null;
  // Can we find animation information within the user data?
  for (let nUD = 0; nUD < nUDCount; nUD++) {
    const pUD = rObject.GetUserData(nUD);
    if (pUD && pUD.mnId === SD_ANIMATIONINFO_ID && pUD instanceof SdAnimationInfo) {
      pRet = pUD;
      break;
    }
  }
  if (!pRet && bCreate) {
    pRet = new SdAnimationInfo();
    rObject.AppendUserData(pRet);
  }
  return pRet;
}

function CalcAutoLayoutRectangles(rPage: SdPage, rRectangle: Rectangle[], sLayoutType: string): void {
  let aTitleRect = new Rectangle();
  let aLayoutRect = new Rectangle();

  if (rPage.GetPageKind() !== PageKind.Handout) {
    const rMasterPage = rPage.TRG_GetMasterPage();
    const pMasterTitle = rMasterPage.GetPresObj(PresObjKind.Title);
    const pMasterSubTitle = rMasterPage.GetPresObj(PresObjKind.Text);
    const pMasterOutline = rMasterPage.GetPresObj(rPage.GetPageKind() === PageKind.Notes ? PresObjKind.Notes : PresObjKind.Outline);

    if (pMasterTitle) aTitleRect = pMasterTitle.GetLogicRect();
    if (aTitleRect.IsEmpty()) aTitleRect = rPage.GetTitleRect();
    if (pMasterSubTitle) aLayoutRect = pMasterSubTitle.GetLogicRect();
    else if (pMasterOutline) aLayoutRect = pMasterOutline.GetLogicRect();
    if (aLayoutRect.IsEmpty()) aLayoutRect = rPage.GetLayoutRect();
  }

  rRectangle[0] = aTitleRect.clone();
  for (let i = 1; i < MAX_PRESOBJS; i++) rRectangle[i] = aLayoutRect.clone();

  const aTitlePos = aTitleRect.TopLeft();
  const aLayoutSize = aLayoutRect.GetSize();
  const aLayoutPos = aLayoutRect.TopLeft();

  const layoutNode = LAYOUT_LIST[sLayoutType];
  if (!layoutNode) return;

  let count = 0;
  for (const presobj of layoutNode) {
    const propvalue = [presobj.relHeight, presobj.relWidth, presobj.relX, presobj.relY];
    if (count === 0) {
      const aSize = aTitleRect.GetSize();
      aSize.setHeight(Math.round(aSize.Height() * propvalue[0]!));
      aSize.setWidth(Math.round(aSize.Width() * propvalue[1]!));
      const aPos = new Point(Math.round(aTitlePos.X() + aSize.Width() * propvalue[2]!), Math.round(aTitlePos.Y() + aSize.Height() * propvalue[3]!));
      rRectangle[count] = RectFromPosSize(aPos, aSize);
      count = count + 1;
    } else {
      const aSize = new Size(Math.round(aLayoutSize.Width() * propvalue[1]!), Math.round(aLayoutSize.Height() * propvalue[0]!));
      const aPos = new Point(Math.round(aLayoutPos.X() + aSize.Width() * propvalue[2]!), Math.round(aLayoutPos.Y() + aSize.Height() * propvalue[3]!));
      rRectangle[count] = RectFromPosSize(aPos, aSize);
      count = count + 1;
    }
  }
}

function findAutoLayoutShapesImpl(rPage: SdPage, rDescriptor: LayoutDescriptor, rShapes: (SdrObject | null)[], bInit: boolean, bSwitchLayout: boolean): void {
  // init list of indexes for each presentation shape kind
  // this is used to find subsequent shapes with the same presentation shape kind
  const PresObjIndex = new Array<number>(PresObjKind.LAST + 1).fill(1);
  let bMissing = false;

  // for each entry in the layoutdescriptor, arrange a presentation shape
  for (let i = 0; i < MAX_PRESOBJS && rDescriptor.meKind[i] !== PresObjKind.NONE; i++) {
    const eKind = rDescriptor.meKind[i]!;
    let pObj: SdrObject | null = null;
    while ((pObj = rPage.GetPresObj(eKind, PresObjIndex[eKind], true)) !== null) {
      PresObjIndex[eKind]!++; // on next search for eKind, find next shape with same eKind
      if (!bSwitchLayout || !pObj.IsEmptyPresObj()) {
        rShapes[i] = pObj;
        break;
      }
    }
    if (!pObj) bMissing = true;
  }

  if (!(bMissing && bInit)) return;

  // for each entry in the layoutdescriptor, look for an alternative shape
  for (let i = 0; i < MAX_PRESOBJS && rDescriptor.meKind[i] !== PresObjKind.NONE; i++) {
    if (rShapes[i]) continue;
    const eKind = rDescriptor.meKind[i]!;
    let pObj: SdrObject | null = null;
    let bFound = false;
    const nShapeCount = rPage.GetObjCount();
    for (let nShapeIndex = 0; nShapeIndex < nShapeCount && !bFound; ++nShapeIndex) {
      pObj = rPage.GetObj(nShapeIndex)!;
      if (pObj.IsEmptyPresObj()) continue;
      // do not reuse shapes that are already part of the layout
      if (rShapes.includes(pObj)) continue;

      const pSheet = pObj.GetStyleSheetName();
      const bPresStyle = !!pSheet && !!rPage.getSdrModelFromSdrPage().GetStyleSheetPool().Find(pSheet, SfxStyleFamily.Page);
      const eSdrObjKind = pObj.GetObjIdentifier();

      switch (eKind) {
        case PresObjKind.Title:
          bFound = eSdrObjKind === SdrObjKind.TitleText;
          break;
        case PresObjKind.Table:
          bFound = eSdrObjKind === SdrObjKind.Table;
          break;
        case PresObjKind.Media:
          bFound = eSdrObjKind === SdrObjKind.Media;
          break;
        case PresObjKind.Outline:
          bFound = eSdrObjKind === SdrObjKind.OutlineText || (eSdrObjKind === SdrObjKind.Text && bPresStyle)
            || eSdrObjKind === SdrObjKind.Table || eSdrObjKind === SdrObjKind.Media || eSdrObjKind === SdrObjKind.Graphic || eSdrObjKind === SdrObjKind.OLE2;
          break;
        case PresObjKind.Graphic:
          bFound = eSdrObjKind === SdrObjKind.Graphic;
          break;
        case PresObjKind.Object:
          bFound = eSdrObjKind === SdrObjKind.OLE2;
          break;
        case PresObjKind.Chart:
        case PresObjKind.Calc:
          bFound = (eSdrObjKind === SdrObjKind.OLE2 && (eKind === PresObjKind.Chart) === pObj.IsChart()) || eSdrObjKind === SdrObjKind.Table;
          break;
        case PresObjKind.Page:
        case PresObjKind.Handout:
          bFound = eSdrObjKind === SdrObjKind.Page;
          break;
        case PresObjKind.Notes:
        case PresObjKind.Text:
          bFound = (bPresStyle && eSdrObjKind === SdrObjKind.Text) || eSdrObjKind === SdrObjKind.OutlineText;
          break;
        default:
          break;
      }
    }
    if (bFound) rShapes[i] = pObj;
  }
}

function convertPresentationObjectImpl(rPage: SdPage, pSourceObj: SdrObject, eObjKind: PresObjKind, bVertical: boolean, rRect: Rectangle): { pObj: SdrObject; eObjKind: PresObjKind } {
  let pNewObj = pSourceObj;
  if (eObjKind === PresObjKind.Outline && pSourceObj.GetObjIdentifier() === SdrObjKind.Text) {
    pNewObj = rPage.CreatePresObj(PresObjKind.Outline, bVertical, rRect)!;
    // Set text of the subtitle into PRESOBJ_OUTLINE
    const pOutlParaObj = pSourceObj.GetOutlinerParaObject();
    if (pOutlParaObj) {
      // assign text: the subtitle's paragraphs become the first outline level
      pNewObj.SetOutlinerParaObject(new OutlinerParaObject(pOutlParaObj.GetParagraphs().map((p) => ({ aText: p.aText, nDepth: Math.max(0, p.nDepth) })), OutlinerMode.OutlineObject));
      pNewObj.SetEmptyPresObj(false);
      // Remove outline shape from page
      rPage.RemoveObject(rPage.GetOrdNum(pSourceObj));
    }
  } else if (eObjKind === PresObjKind.Text && pSourceObj.GetObjIdentifier() === SdrObjKind.OutlineText) {
    // is there an outline shape we can use to replace empty subtitle shape?
    pNewObj = rPage.CreatePresObj(PresObjKind.Text, bVertical, rRect)!;
    // Set text of the outline object into PRESOBJ_TITLE
    const pOutlParaObj = pSourceObj.GetOutlinerParaObject();
    if (pOutlParaObj) {
      // assign text
      pNewObj.SetOutlinerParaObject(new OutlinerParaObject(pOutlParaObj.GetParagraphs().map((p) => ({ aText: p.aText, nDepth: -1 })), OutlinerMode.TextObject));
      pNewObj.SetEmptyPresObj(false);
      const pSheet = rPage.GetStyleSheetForPresObj(PresObjKind.Text);
      if (pSheet) pNewObj.SetStyleSheet(pSheet.GetName());
      // Remove subtitle shape from page
      rPage.RemoveObject(rPage.GetOrdNum(pSourceObj));
    }
  } else if (eObjKind === PresObjKind.Outline && pSourceObj.GetObjIdentifier() !== SdrObjKind.OutlineText) {
    switch (pSourceObj.GetObjIdentifier()) {
      case SdrObjKind.Table: eObjKind = PresObjKind.Table; break;
      case SdrObjKind.Media: eObjKind = PresObjKind.Media; break;
      case SdrObjKind.Graphic: eObjKind = PresObjKind.Graphic; break;
      case SdrObjKind.OLE2: eObjKind = PresObjKind.Object; break;
      default: break;
    }
  }
  return { pObj: pNewObj, eObjKind };
}
