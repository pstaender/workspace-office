// Owns the open presentation (DrawDocShell) and everything the React tree renders from it: the
// current slide, the slide selection, the text being edited, the slide show and the dialogs.
// The slide commands go through the sd ports (CreateOrDuplicatePage, AssignLayout, ...), as
// DrawViewShell's slots do; pages are held by their number, as undo replaces the page objects.
import type { ColorSet } from '@lo/docmodel/source/theme/ColorSet.ts';
import {
  AppController, newId, type AppDescription, type AppFileType, type FileHandle, type PackageImport, type ShellDialogId,
} from '@shell/appcontroller.ts';
import { t, uiLanguage } from '@shell/i18n.ts';
import type { ZipEntry } from '@lo/package/source/zipapi/zip.ts';
import { DateTimeNow } from '@lo/sfx2/source/doc/SfxDocumentMetaData.ts';
import { ResetFromTemplate } from '@lo/sfx2/source/doc/objcont.ts';
import { CanvasTextMeasurer, GetFontStacksGeneration } from '@lo/vcl/source/outdev/text.ts';
import { DrawDocShell } from '@lo/sd/source/ui/docshell/docshell.ts';
import { ExportODP, ImportODP, MIME_ODP, MIME_OTP } from '@lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ImportPPTX } from '@lo/oox/source/ppt/pptimport.ts';
import { ExportPPTX, MIME_PPTX } from '@lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { EditMode, PageKind, PresObjKind } from '@lo/sd/inc/pres.ts';
import { FuExpandPage } from '@lo/sd/source/ui/func/fuexpand.ts';
import { FuSummaryPage } from '@lo/sd/source/ui/func/fusumry.ts';
import type { SdCustomShow } from '@lo/sd/source/core/cusshow.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import type { SdDrawDocument } from '@lo/sd/source/core/drawdoc.ts';
import { AutoLayout } from '@lo/include/xmloff/autolayout.ts';
import { CreateOrDuplicatePage } from '@lo/sd/source/ui/view/viewshe3.ts';
import { AssignLayout } from '@lo/sd/source/ui/view/ViewShellImplementation.ts';
import { DeleteActualPage } from '@lo/sd/source/ui/view/drviews4.ts';
import { IsValidSlideName, RenameSlide } from '@lo/sd/source/ui/view/drviewsb.ts';
import { CreateSlideTransferable, PasteTransferable, SelectPageRange, type SlideTransferable } from '@lo/sd/source/ui/slidesorter/controller/SlsClipboard.ts';
import { ChangeSlideExclusionState } from '@lo/sd/source/ui/slidesorter/controller/SlsSlotManager.ts';
import { SdrEndTextEdit } from '@lo/sd/source/ui/view/sdview.ts';
import { SlideTextEdit } from './textedit.ts';
import { OutlineEdit } from './outlineedit.ts';
import { isStylePlaceholder } from './masterview.ts';
import { CalcFieldValue } from '@lo/sd/source/ui/app/sdmod2.ts';
import { SetSdResIdTranslator } from '@lo/sd/source/ui/app/sdmod.ts';
import { OutlinerMode, OutlinerParaObject, type EditParaItems } from '@lo/editeng/source/outliner/outlobj.ts';
import { SdrObjKind, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { SdrEditView } from '@lo/svx/source/svdraw/svdedtv.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { graphicImage } from '@shell/graphics.ts';
import type { SdrGraphic } from '@lo/svx/source/svdraw/svdobj.ts';
import type { ShapeDialogId } from '@shell/drawcommands.ts';
import type { SdrObject as MarkedObject } from '@lo/svx/source/svdraw/svdobj.ts';
import type { Point } from '@lo/tools/source/generic/gen.ts';
import { cellTextSize, grownHeight } from './render.ts';
import { IterTextObjects, objectAt, objectPath } from './objectpath.ts';
import type { CellPos } from '@lo/svx/source/table/tablemodel.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { IterNoGroups } from '@lo/svx/source/svdraw/svdogrp.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import { SlideTables } from './tables.ts';
import * as S from '@lo/sd/inc/strings.ts';
import { SlideAnimations } from '@lo/slideshow/source/engine/slide/slideanimations.ts';
import { createSlideTransition, type SlideChange } from '@lo/slideshow/source/engine/transitions/slidetransitionfactory.ts';
import { PresChange } from '@lo/sd/inc/diadef.ts';
import { appKey, readSetting } from '@shell/settings.ts';

export type DialogId = ShellDialogId | 'renameslide' | 'gotoslide' | 'slidesetup' | 'showsettings' | 'customshows' | 'headerfooter' | 'renamemaster' | 'masterlayouts' | 'presentationlayout' | 'character' | 'paragraph' | 'numbullet' | 'hyperlink' | 'specialchar' | 'find'
  | 'insertslides' | 'transform' | 'textattributes' | 'cropimage' | 'objname' | 'alttext' | ShapeDialogId

  | 'inserttable' | 'insertrows' | 'insertcolumns' | 'splitcell' | 'tableproperties' | 'tabledesign' | 'chart';

/** The main view (ViewTabBar's tabs): the slides, their titles and outlines as one text, the notes pages, the slide sorter. */
export type MainView = 'normal' | 'outline' | 'notes' | 'sorter';
export const MAIN_VIEWS: readonly MainView[] = ['normal', 'outline', 'notes', 'sorter'];

/** Where a presentation was left: the current slide, and the view (Normal when there is none). */
export interface ViewPosition { slide: number; view?: MainView }

/** The slide sorter's slides in a row (FrameView::GetSlidesPerRow's default), and the outline's zoom (outlnvsh.cxx). */
const DEFAULT_SLIDES_PER_ROW = 4, DEFAULT_OUTLINE_ZOOM = 0.69;
export const MAX_SLIDES_PER_ROW = 15;
const LS_SLIDES_PER_ROW = 'slides-per-row', LS_TAB_BAR = 'view-tabs';

const saveTypes: AppFileType[] = [
  { id: 'odp', label: 'ODF Presentation (.odp)', description: 'OpenDocument Presentation', mime: MIME_ODP, exts: ['odp'] },
  { id: 'otp', label: 'ODF Presentation Template (.otp)', description: 'OpenDocument Presentation Template', mime: MIME_OTP, exts: ['otp'] },
  { id: 'pptx', label: 'PowerPoint 2007-365 (.pptx)', description: 'PowerPoint Presentation', mime: MIME_PPTX, exts: ['pptx'] },
];
/** Presentation for the shell: its storage and settings, and the file types it reads and writes. */
export const PRESENTATION: AppDescription = {
  id: 'presentation',
  name: 'Presentation',
  docType: saveTypes[0]!,
  templateType: saveTypes[1]!,
  saveTypes,
  openTypes: [{ description: 'Presentations', accept: { [MIME_ODP]: ['.odp'], [MIME_OTP]: ['.otp'], [MIME_PPTX]: ['.pptx'], 'application/vnd.openxmlformats-officedocument.presentationml.template': ['.potx'], 'application/vnd.openxmlformats-officedocument.presentationml.slideshow': ['.ppsx'], 'application/vnd.ms-powerpoint.presentation.macroEnabled.12': ['.pptm'], 'application/vnd.ms-powerpoint.template.macroEnabled.12': ['.potm'] } }],
  openAccept: '.odp,.otp,.pptx,.pptm,.ppsx,.potx,.potm',
};

/** sd's strings by their English text, as the keys of the shell's catalogues (`sd.STR_PAGE`). */
const SD_KEYS = new Map<string, string>();
for (const [k, v] of Object.entries(S)) if (k.startsWith('STR_') && !k.startsWith('STR_LAYOUT_') && typeof v === 'string' && !SD_KEYS.has(v)) SD_KEYS.set(v, `sd.${k}`);
/** SdResId through the shell's i18n: LibreOffice's translation of sd's text. */
export const sdTranslate = (aId: string): string => { const k = SD_KEYS.get(aId); return k ? t(k) : aId; };

/**
 * The slide show's state: the slide shown, and the end screen after the last; the clicks given
 * on the slide's effects, and when the effects of the last one started (performance.now(), or
 * -Infinity when they are shown at their end).
 */
export interface SlideShowState {
  nPage: number; bEnd: boolean; nClicks: number; fStart: number;
  /** The show's slides in its order (a custom slide show may have one several times), and the place in it of the slide shown. */
  aSlides: readonly number[]; nPos: number;
  /** The pause screen before the show starts again (Loop and repeat after). */
  bPause?: boolean;
  /** The slide's transition while it runs: the slide it comes from (-1: black), when it started and its duration (seconds), the change it makes. */
  trans?: { nFrom: number; fStart: number; fDuration: number; change: SlideChange } | null;
  /** Whether the show came to the slide going forward (only then does a slide change automatically, SlideShowImpl::mbMovingForward). */
  bForward?: boolean;
}

/** The text being edited: the object (by page and position, as undo replaces objects), and its text, caret and selection. */
export interface TextEdit { nPage: number; ePageKind: PageKind; nObj: number; edit: SlideTextEdit; bNewObj?: boolean; /** The page is a master page. */ bMaster?: boolean; /** The object's places in the groups around it, from the group nObj. */ aPath?: number[]; /** The cell of the table. */ aCell?: CellPos }

export class Controller extends AppController<DrawDocShell, Exclude<DialogId, ShellDialogId>, ViewPosition> {
  readonly measurer = new CanvasTextMeasurer();
  sh: DrawDocShell;
  /** The current page (DrawViewShell's current page): among the slides, or in the master view among the slide masters. */
  curPage = 0;
  /** meEditMode: the slides, or in the master view (View > Master Slide) the slide masters are shown and edited. */
  editMode: EditMode = EditMode.Page;
  /** The view shown in the window's centre. In Notes the pages edited are the notes pages, in the master view their masters. */
  mainView: MainView = 'normal';
  /** View > Outline: the outline edited while it is shown. */
  outline: OutlineEdit | null = null;
  /** The slides (the slide sorter or the slide pane) have the focus, not the edit view: Cut, Copy, Paste and Select All are about slides. */
  slidesFocused = false;
  /** The slide a selection with Shift starts at (RangeSelector's anchor). */
  private selectionAnchor = 0;
  /** The Slide Sorter's slides in a row (its zoom), 1 to 15. */
  slidesPerRow = Math.min(MAX_SLIDES_PER_ROW, Math.max(1, Number(readSetting(appKey('presentation', LS_SLIDES_PER_ROW))) || DEFAULT_SLIDES_PER_ROW));
  outlineZoom = DEFAULT_OUTLINE_ZOOM;
  /** .uno:ColorView (FrameView::IsNoColors): the outline without the text's colours. */
  outlineNoColors = true;
  /** View > Views Tab Bar (Misc/TabBarVisible). */
  viewTabs = readSetting(appKey('presentation', LS_TAB_BAR)) !== 'false';
  /** The current slide while the master view is shown. */
  private nLeftSlide = 0;
  /** The text being edited. */
  textEdit: TextEdit | null = null;
  /** The slide show while it runs: the slide shown, and the end screen after the last. */
  slideShow: SlideShowState | null = null;
  /** The slide show's animations of the slide shown (made again for each show: the document does not change during one). */
  private showAnimations: { pPage: SdPage; anim: SlideAnimations } | null = null;
  /** View > Animation (.uno:CustomAnimation): the Animation pane, and the effect selected in it (an index into the slide's main sequence). */
  animationPane = false;
  animEffect = -1;
  /** Slide > Slide Transition (.uno:SlideChangeWindow): the Slide Transition pane (the sidebar shows one of the two panes). */
  transitionPane = false;
  /** View > Slide Pane (.uno:LeftPaneImpress). */
  slidePane = true;
  /** Zoom Page: the slide fitted into the window (as Impress opens a presentation); else `zoom`. */
  zoomFit = true;
  /** The edit view's size, CSS pixels (set by the view). */
  viewSize = { w: 800, h: 600 };
  /** The view of the current slide's drawing objects (sd::View): the marked objects and their edits. */
  readonly view: SdrEditView;
  /** The table worked on: its cell selection and commands (SvxTableController). */
  readonly tables: SlideTables;
  /** The chart the chart dialog inserts or edits. */
  chartEdit: import('./charts.ts').SlideChartEdit | null = null;
  /** The drawing tool chosen (FuConstruct): a shape type, "line", or "text" for a text box; null to select. */
  drawTool: string | null = null;
  /** Arrange > In Front of Object or Behind Object (FuDisplayOrder): the next click picks the object. */
  displayOrder: 'front' | 'behind' | null = null;
  /** Slide Show > Rehearse Timings: the show measures how long each slide is shown. */
  rehearsing = false;
  /** The centre of the slide's visible part (1/100 mm), where Insert > Image puts an image (set by the view). */
  visibleCenter: () => { x: number; y: number } | null = () => null;
  private unsubscribeDoc: () => void = () => {};

  constructor() {
    super(PRESENTATION);
    SetSdResIdTranslator(sdTranslate);
    this.sh = this.newDoc();
    this.view = new SdrEditView({ BegUndo: (c) => this.doc.BegUndo(c), EndUndo: () => this.doc.EndUndo(), SetChanged: () => this.doc.SetChanged() }, () => this.slide());
    this.tables = new SlideTables(this);
    this.attach();
    // The text being edited goes into the slide when the page is left, so autosave keeps it
    // (autosave itself does not end an edit in progress).
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.endTextEdit(); });
  }

  get document(): DrawDocShell { return this.sh; }
  get doc(): SdDrawDocument { return this.sh.GetDoc(); }

  /** A new presentation with its title slide, by the user. */
  protected newDoc(): DrawDocShell {
    const sh = new DrawDocShell();
    sh.m_xDocProps.setAuthor(this.userFullName);
    sh.m_xDocProps.setCreationDate(DateTimeNow());
    return sh;
  }

  protected installDocument(doc: DrawDocShell): void {
    this.sh.Dispose();
    this.textEdit = null;
    this.outline = null;
    this.mainView = 'normal';
    this.slidesFocused = false;
    this.selectionAnchor = 0;
    this.slideShow = null;
    this.drawTool = null;
    this.sh = doc;
    this.view.UnmarkAll();
    this.view.LeaveAllGroup();
    this.editMode = EditMode.Page;
    this.curPage = this.nLeftSlide = 0;
    this.updateFieldInfo();
    this.selectOnly(0);
  }

  protected attach(): void {
    this.unsubscribeDoc();
    // the tables' cells are measured with this view's fonts, the edited one with the text being edited
    const paras = (pCell: Cell) => (this.textEdit?.aCell && this.editedObject() === pCell ? this.textEdit.edit.paras : null);
    const doc = this.doc, nFonts = () => this.nFontsVersion;
    doc.SetCellOutliner({
      get nVersion() { return nFonts(); },
      GetTextHeight: (pCell, nWidth) => cellTextSize(this.measurer, doc, pCell, paras(pCell), nWidth).height,
      GetTextWidth: (pCell) => cellTextSize(this.measurer, doc, pCell, paras(pCell), 1e7).width,
    });
    this.unsubscribeDoc = this.sh.AddChangeListener(() => {
      this.edits++;
      if (this.sessionBase) { this.pendingAutoVersion = this.sessionBase; this.sessionBase = null; }
      // slides removed (by undo or delete): the current one stays in the document
      this.curPage = Math.min(this.curPage, this.slideCount() - 1);
      // a change made outside the outline's text (a slide moved or deleted, undo) is taken into it
      this.outline?.documentChanged();
      this.scheduleSave();
      this.notify();
    });
    this.restoreViewPosition(this.docId);
    const p = this.restoreView;
    this.restoreView = null;
    if (p) {
      this.setCurrentSlide(Math.min(p.slide, this.slideCount() - 1));
      if (p.view && MAIN_VIEWS.includes(p.view)) this.setMainView(p.view);
    }
  }

  // --- files: ODP and its template OTP ---

  protected readPackage(bytes: Uint8Array, bRepairPackage?: boolean): Promise<PackageImport<DrawDocShell>> {
    return ImportODP(bytes, bRepairPackage);
  }
  protected exportPackage(doc: DrawDocShell, extra: readonly ZipEntry[], template: boolean): Promise<Uint8Array> {
    return ExportODP(doc, extra, template);
  }

  /** Opens a file of a type Presentation reads (the shell's openFile); false when it is not opened. */
  protected async importFile(file: File, handle: FileHandle | null): Promise<boolean> {
    const base = file.name.replace(/\.[^.]+$/, '');
    const bTemplate = /\.otp$/i.test(file.name);
    if (/\.p(pt|ot)[xm]$|\.ppsx$/i.test(file.name)) return this.importPowerPoint(file, base);
    if (!/\.od[p]$/i.test(file.name) && !bTemplate) {
      this.setMessage(t('presentation.cantOpen', { name: file.name }));
      return false;
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const r = await this.importPackage(file.name, (repair) => this.readOwnPackage(data, file.name, repair));
    if (!r) return false;
    const { doc, lost, storage, template, encryptionData } = r.result;
    if (bTemplate) {
      // A template opens as a new, untitled document made from it (SfxObjectShell's AsTemplate).
      ResetFromTemplate(doc, doc.m_xDocProps.getTitle() || base, file.name);
      this.install(doc, base, newId(), null, null, undefined, false, encryptionData ?? null);
    } else {
      // A repaired document, or one that lost content, is a new one: saving must not overwrite the file.
      const keep = !r.repaired && !lost.length;
      this.install(doc, base, newId(), keep ? handle : null, storage ?? null, file.lastModified, template, encryptionData ?? null);
    }
    if (lost.length) this.openedAsCopy(lost);
    return true;
  }
  /**
   * PowerPoint files (PPTX, PPTM, PPSX, and the templates POTX, POTM) are never written back, as
   * Writer's Word and Calc's Excel files: they are kept in the browser as ODP, and Download As
   * writes PowerPoint again. A template opens as a new document. An encrypted presentation is an
   * OLE storage: its password is asked for first.
   */
  private async importPowerPoint(file: File, base: string): Promise<boolean> {
    const { bytes: data, encryptionData } = await this.decryptOOXML(new Uint8Array(await file.arrayBuffer()), file.name);
    const r = await this.importPackage(file.name, (repair) => ImportPPTX(data, repair));
    if (!r) return false;
    const { doc, lost, template } = r.result as Awaited<ReturnType<typeof ImportPPTX>>;
    if (template || /\.pot[xm]$/i.test(file.name)) ResetFromTemplate(doc, doc.m_xDocProps.getTitle() || base, file.name);
    this.install(doc, base, newId(), null, null, undefined, false, encryptionData);
    this.openedAsCopy(lost);
    return true;
  }
  /** The presentation in Presentation's other formats (PPTX); null for ODP and OTP. */
  protected async exportFile(filename: string): Promise<Blob | null> {
    if (/\.pptx$/i.test(filename)) return new Blob([(await ExportPPTX(this.sh)) as BlobPart], { type: MIME_PPTX });
    return null;
  }

  protected currentViewPosition(): ViewPosition | null { return { slide: this.isMasterView() ? this.nLeftSlide : this.curPage, ...(this.mainView !== 'normal' ? { view: this.mainView } : {}) }; }
  protected documentViewPosition(): ViewPosition | null { return null; }

  // --- zoom: 100% is the slide's real size ---

  /** CSS pixels per 1/100 mm at 100%. */
  static readonly PX_PER_MM100 = 96 / 2540;
  /** The space around the slide in the edit view, CSS pixels. */
  static readonly VIEW_MARGIN = 24;
  /** The zoom at which the current slide fits into the edit view. */
  fitZoom(): number {
    const p = this.slide(), m = Controller.VIEW_MARGIN;
    return Math.max(0.05, Math.min((this.viewSize.w - 2 * m) / p.GetWidth(), (this.viewSize.h - 2 * m) / p.GetHeight()) / Controller.PX_PER_MM100);
  }
  /** The zoom in use. */
  viewZoom(): number { return this.mainView === 'outline' ? this.outlineZoom : this.zoomFit ? this.fitZoom() : this.zoom; }
  override setZoom(z: number): void {
    if (this.mainView === 'outline') { this.outlineZoom = Math.min(4, Math.max(0.2, z)); this.notify(); return; }
    this.zoomFit = false;
    super.setZoom(z);
  }
  /** View > Zoom In and Zoom Out: larger slides in the Slide Sorter are fewer in a row. */
  zoomStep(bIn: boolean): void {
    if (this.mainView === 'sorter') this.setSlidesPerRow(this.slidesPerRow + (bIn ? -1 : 1));
    else this.setZoom(this.viewZoom() * (bIn ? 1.2 : 1 / 1.2));
  }
  setSlidesPerRow(n: number): void {
    this.slidesPerRow = Math.min(MAX_SLIDES_PER_ROW, Math.max(1, Math.round(n)));
    try { localStorage.setItem(appKey('presentation', LS_SLIDES_PER_ROW), String(this.slidesPerRow)); } catch { /* storage may be unavailable */ }
    this.notify();
  }
  /** View > Views Tab Bar (SID_TOGGLE_TAB_BAR_VISIBILITY). */
  toggleViewTabs(): void {
    this.viewTabs = !this.viewTabs;
    try { localStorage.setItem(appKey('presentation', LS_TAB_BAR), String(this.viewTabs)); } catch { /* storage may be unavailable */ }
    this.notify();
  }
  /** View > Zoom > Page Width and Whole Page (SID_SIZE_PAGE): the slide fitted into the window. */
  zoomPage(): void { this.zoomFit = true; this.zoom = this.fitZoom(); this.notify(); }

  // --- fonts ---

  /** The number of changes of the document (what a view keeps a layout by). */
  get changeCount(): number { return this.edits; }
  /** The fonts the texts were measured with. */
  laidOutWith = '';
  private nFontsVersion = 0;
  override fontsChanged(): void {
    let loaded = 0;
    if (typeof document !== 'undefined') document.fonts.forEach((f) => { if (f.status === 'loaded') loaded++; });
    const state = `${loaded}/${GetFontStacksGeneration()}`;
    if (state === this.laidOutWith) return;
    this.laidOutWith = state;
    this.measurer.Invalidate();
    this.nFontsVersion++;
    this.notify();
  }
  /** The font names the presentation uses (its styles' and its texts'). */
  override GetThemeColors(): ColorSet | null { return (this.slide().IsMasterPage() ? this.slide() : this.slide().TRG_GetMasterPage())?.getSdrPageProperties().getTheme()?.getColorSet() ?? null; }

  override documentFonts(): Set<string> {
    const out = new Set<string>();
    const bullets = (r: EditParaItems | undefined) => { for (const f of r?.EE_PARA_NUMBULLET ?? []) if (f.sBulletFont) out.add(f.sBulletFont); };
    for (const s of this.doc.GetStyleSheetPool().GetStyles()) { const f = s.GetItemSet().EE_CHAR_FONTINFO; if (f) out.add(f); bullets(s.GetItemSet()); }
    const pages = Array.from({ length: this.showSlideCount() }, (_, i) => this.showSlide(i));
    for (const pPage of [...pages, ...new Set(pages.map((p) => p.TRG_GetMasterPage()))]) {
      for (const o of IterTextObjects(pPage)) {
        for (const p of o.GetOutlinerParaObject()?.GetParagraphs() ?? []) bullets(p.maParaAttribs);
        for (const p of o.GetOutlinerParaObject()?.GetParagraphs() ?? []) for (const a of p.maCharAttribs ?? []) if (a.aItems.EE_CHAR_FONTINFO) out.add(a.aItems.EE_CHAR_FONTINFO);
        if (o instanceof Cell) { const f = o.GetItemSet().EE_CHAR_FONTINFO; if (f) out.add(f); }
      }
    }
    return out;
  }

  // --- slides ---

  /** The pages of the edit view and the slide pane: the slides, in the master view the slide masters. */
  slideCount(): number { return this.isMasterView() ? this.doc.GetMasterSdPageCount(PageKind.Standard) : this.showSlideCount(); }
  /**
   * A page of the slide pane by its number; without one, the page the edit view shows (GetActualPage):
   * the current slide (or master), or in the Notes view its notes page (or the notes master).
   */
  slide(n?: number): SdPage {
    const eKind = n === undefined ? this.pageKind() : PageKind.Standard;
    n ??= this.curPage;
    return (this.isMasterView() ? this.doc.GetMasterSdPage(n, eKind) : this.doc.GetSdPage(n, eKind))!;
  }
  /** The kind of the pages the edit view shows (DrawViewShell::mePageKind). */
  pageKind(): PageKind { return this.mainView === 'notes' ? PageKind.Notes : PageKind.Standard; }
  /** The slides (of the slide show and printing), whatever view is shown. */
  showSlideCount(): number { return this.doc.GetSdPageCount(PageKind.Standard); }
  showSlide(n: number): SdPage { return this.doc.GetSdPage(n, PageKind.Standard)!; }

  /** A page is shown for drawing (DrawViewShell): not the outline or the slide sorter, nor the slide show. */
  showsPage(): boolean { return !this.slideShow && (this.mainView === 'normal' || this.mainView === 'notes'); }
  isMasterView(): boolean { return this.editMode === EditMode.MasterPage; }
  /**
   * DrawViewShell::ChangeEditMode: View > Master Slide shows the master of the current slide,
   * View > Normal and Close Master View the slide shown before.
   */
  setEditMode(e: EditMode): void { this.setMainView(this.mainView === 'notes' ? 'notes' : 'normal', e); }
  /**
   * Switches the main view (ViewShellBase's SID_NORMAL_MULTI_PANE_GUI, SID_OUTLINE_MODE,
   * SID_NOTES_MODE, SID_SLIDE_SORTER_MODE and the master modes): the current slide stays.
   */
  setMainView(v: MainView, e: EditMode = EditMode.Page, bFocus = true): void {
    if (v === this.mainView && e === this.editMode) return;
    this.endTextEdit();
    this.view.UnmarkAll();
    this.view.LeaveAllGroup();
    this.drawTool = null;
    this.animEffect = -1;
    this.outline = null;
    this.mainView = v;
    this.slidesFocused = v === 'sorter';
    if (e !== this.editMode) {
      if (e === EditMode.MasterPage) {
        const pMaster = this.slide(this.curPage).TRG_GetMasterPage();
        this.nLeftSlide = this.curPage;
        this.editMode = e;
        this.curPage = Math.max(0, Array.from({ length: this.slideCount() }, (_, i) => this.slide(i)).indexOf(pMaster));
        this.selectOnly(this.curPage);
      } else {
        this.editMode = e;
        this.curPage = Math.min(this.nLeftSlide, this.slideCount() - 1);
        if (!this.slide(this.curPage).IsSelected()) this.selectOnly(this.curPage);
      }
    }
    if (v === 'outline') this.outline = new OutlineEdit(this);
    this.notify();
    if (bFocus && typeof setTimeout !== 'undefined') setTimeout(() => this.focusEditor(), 0);
  }

  /** What the texts' fields show of the application: the language, the user's name, the file's name. */
  private updateFieldInfo(): void {
    this.doc.maFieldInfo = { eLanguage: uiLanguage(), aAuthor: this.userFullName, aFileName: this.name };
  }

  /** Selects exactly one slide (the slide sorter's click). */
  selectOnly(n: number): void {
    if (this.isMasterView()) for (let i = 0; i < this.slideCount(); i++) this.slide(i).SetSelected(false);
    else this.doc.UnselectAllPages();
    const p = n < this.slideCount() ? this.slide(n) : null;
    if (p) this.doc.SetSelected(p, true);
  }
  selectedSlides(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.slideCount(); i++) if (this.slide(i).IsSelected()) out.push(i);
    return out;
  }

  /** Shows a slide (SID_SWITCHPAGE); with `extend`, the selection grows to it, with `toggle` it is toggled in it. */
  setCurrentSlide(n: number, how: 'only' | 'extend' | 'toggle' | 'keep' = 'only'): void {
    n = Math.max(0, Math.min(n, this.slideCount() - 1));
    this.endTextEdit();
    if (n !== this.curPage) { this.view.UnmarkAll(); this.view.LeaveAllGroup(); this.animEffect = -1; }
    if (how === 'only') this.selectOnly(n);
    else if (how === 'extend') {
      // the slides from the anchor to this one, and only those
      const [a, b] = [Math.min(this.selectionAnchor, n), Math.max(this.selectionAnchor, n)];
      for (let i = 0; i < this.slideCount(); i++) this.doc.SetSelected(this.slide(i), i >= a && i <= b);
    } else if (how === 'toggle') {
      const p = this.slide(n);
      this.doc.SetSelected(p, !p.IsSelected() || this.selectedSlides().length === 1);
    }
    this.curPage = n;
    if (how !== 'extend') this.selectionAnchor = n;
    // the outline's cursor goes to the slide's title
    this.outline?.showSlide(n);
    this.notify();
  }
  /** Inserts a new slide before slide nBefore (a double click between the slides of the slide sorter). */
  insertSlideAt(nBefore: number): void {
    this.endTextEdit();
    this.setCurrentSlide(CreateOrDuplicatePage(this.doc, nBefore > 0 ? this.slide(nBefore - 1) : null, false));
  }
  /** Selects the slides given and no others (a rubber band). */
  selectSlides(l: ReadonlySet<number>): void {
    for (let i = 0; i < this.slideCount(); i++) this.doc.SetSelected(this.slide(i), l.has(i));
    this.notify();
  }
  /** The slides (or the edit view) got the focus. */
  setSlidesFocused(b: boolean): void { if (b !== this.slidesFocused) { this.slidesFocused = b; this.notify(); } }
  /** Selects all slides (the slide sorter's Select All). */
  selectAllSlides(): void {
    for (let i = 0; i < this.slideCount(); i++) this.doc.SetSelected(this.slide(i), true);
    this.notify();
  }

  /** Slide > New Slide (SID_INSERTPAGE), after the current slide, with its layout; or with eLayout. */
  insertSlide(eLayout?: AutoLayout): void {
    this.endTextEdit();
    const n = CreateOrDuplicatePage(this.doc, this.slide(this.curPage), false, eLayout);
    this.setCurrentSlide(n);
  }
  /** Slide > Duplicate Slide (SID_DUPLICATE_PAGE). */
  duplicateSlide(): void {
    this.endTextEdit();
    const sel = this.selectedSlides();
    if (sel.length > 1 && this.slidesFocused) {
      // the slide sorter duplicates all selected slides, after the last of them (SlotManager::DuplicateSelectedSlides)
      const clip = CreateSlideTransferable(this.doc, sel);
      if (clip) this.insertSlidesFrom(clip, sel[sel.length - 1]! + 1);
      return;
    }
    const n = CreateOrDuplicatePage(this.doc, this.slide(this.curPage), true);
    this.setCurrentSlide(n);
  }
  /** Inserts slides of the clipboard before slide nBefore; they are selected, the first is the current one (Clipboard::DoPaste). */
  insertSlidesFrom(clip: SlideTransferable, nBefore: number): void {
    this.endTextEdit();
    const n = PasteTransferable(this.doc, clip, nBefore);
    this.setCurrentSlide(nBefore);
    SelectPageRange(this.doc, nBefore, n);
    this.notify();
  }
  /** Slide > Summary Slide: the new slide, at the end, becomes the current one. */
  summarySlide(): void {
    this.endTextEdit();
    this.takeSelection();
    const n = FuSummaryPage(this.doc);
    if (n >= 0) { this.selectOnly(n); this.setCurrentSlide(n); }
    this.notify();
  }
  /** Slide > Expand Slide */
  expandSlide(): void {
    this.endTextEdit();
    this.takeSelection();
    FuExpandPage(this.doc);
    this.notify();
  }
  /** Commands on the selected slides: the selection where the slides have the focus, else at least the current slide. */
  private takeSelection(): void {
    if (this.slidesFocused ? !this.selectedSlides().length : !this.slide(this.curPage).IsSelected()) this.selectOnly(this.curPage);
  }
  /** Whether slides are the target of slide commands: not in the Slide Sorter with no slide selected. */
  hasSlideSelection(): boolean { return this.mainView !== 'sorter' || this.selectedSlides().length > 0; }
  /** Slide > Delete Slide: the selected slides (never the last one). */
  deleteSlides(): void {
    this.endTextEdit();
    this.takeSelection();
    const first = this.selectedSlides()[0] ?? this.curPage;
    this.view.UnmarkAll();
    this.view.LeaveAllGroup();
    DeleteActualPage(this.doc);
    this.setCurrentSlide(Math.min(first, this.slideCount() - 1));
  }
  canDeleteSlides(): boolean { return this.hasSlideSelection() && this.slideCount() > Math.max(1, this.selectedSlides().length); }

  /**
   * Slide > Move (SlotManager's SID_MOVE_PAGE_*): the selected slides to the start, one up, one
   * down or to the end, as a block.
   */
  moveSlides(where: 'first' | 'up' | 'down' | 'last'): void {
    this.endTextEdit();
    this.takeSelection();
    const sel = this.selectedSlides();
    if (!sel.length) return;
    const first = sel[0]!, last = sel[sel.length - 1]!;
    const pages = sel.map((i) => this.slide(i));
    const cur = this.slide(this.curPage);
    // MovePages inserts after the target slide (-1: before the first)
    const target = where === 'first' ? -1 : where === 'up' ? Math.max(-1, first - 2) : where === 'down' ? last + 1 : this.slideCount() - 1;
    this.doc.MovePages(Math.min(target, this.slideCount() - 1), pages);
    // the current slide follows its page
    this.setCurrentSlide((cur.GetPageNum() - 1) / 2, 'keep');
  }
  canMove(where: 'first' | 'up' | 'down' | 'last'): boolean {
    const sel = this.selectedSlides();
    if (!sel.length) return false;
    const contiguous = sel[sel.length - 1]! - sel[0]! === sel.length - 1;
    if (where === 'first' || where === 'up') return sel[0]! > 0 || !contiguous;
    return sel[sel.length - 1]! < this.slideCount() - 1 || !contiguous;
  }
  /** Drags slides in the slide pane: the selected slides are put before slide nBefore, or with bCopy (Ctrl) copies of them. */
  dropSlides(nBefore: number, bCopy = false): void {
    this.endTextEdit();
    const sel = this.selectedSlides();
    if (!sel.length) return;
    if (bCopy) { const clip = CreateSlideTransferable(this.doc, sel); if (clip) this.insertSlidesFrom(clip, nBefore); return; }
    // dropped where they are
    if (sel[sel.length - 1]! - sel[0]! === sel.length - 1 && nBefore >= sel[0]! && nBefore <= sel[sel.length - 1]! + 1) return;
    const pages = sel.map((i) => this.slide(i));
    const cur = this.slide(this.curPage);
    this.doc.MovePages(nBefore - 1, pages);
    this.setCurrentSlide((cur.GetPageNum() - 1) / 2, 'keep');
  }

  /** Slide > Layout (SID_ASSIGN_LAYOUT) on the selected slides. */
  assignLayout(eLayout: AutoLayout): void {
    this.endTextEdit();
    const sel = this.selectedSlides();
    const list = sel.length ? sel : [this.curPage];
    this.doc.BegUndo(sdTranslate(S.STR_UNDO_MODIFY_PAGE));
    for (const i of list) AssignLayout(this.doc, this.slide(i), eLayout);
    this.doc.EndUndo();
    this.notify();
  }

  /** Slide > Hide Slide and Show Slide. */
  setSlidesHidden(bHide: boolean): void {
    this.takeSelection();
    ChangeSlideExclusionState(this.doc, bHide);
  }
  /** Whether the selection has a slide that is shown (bHidden false) or hidden. */
  selectionHas(bHidden: boolean): boolean {
    const sel = this.selectedSlides();
    return (sel.length ? sel : [this.curPage]).some((i) => this.slide(i).IsExcluded() === bHidden);
  }

  renameSlide(name: string): boolean {
    if (name === this.slide(this.curPage).GetName()) return true;
    if (!IsValidSlideName(this.doc, this.curPage, name)) return false;
    return RenameSlide(this.doc, this.curPage, name);
  }

  // --- undo ---

  undo(): void {
    this.endTextEdit();
    const marks = this.markedOrdNums();
    this.sh.GetUndoManager().Undo();
    this.remark(marks);
    this.notify();
  }
  redo(): void {
    this.endTextEdit();
    const marks = this.markedOrdNums();
    this.sh.GetUndoManager().Redo();
    this.remark(marks);
    this.notify();
  }
  /** The marked objects' places on the slide (undo replaces the objects: the marks go to the same places). */
  private markedOrdNums(): number[] { return this.view.GetMarkedObjectList().map((o) => this.view.GetObjList()!.GetOrdNum(o)); }
  private remark(marks: number[]): void {
    this.view.UnmarkAll();
    for (const n of marks) { const o = this.view.GetObjList()!.GetObj(n); if (o) this.view.MarkObj(o, false, true); }
  }

  // --- drawing objects ---

  /** The decoded image of a graphic, repainting when it is ready. */
  readonly graphic = (g: SdrGraphic): CanvasImageSource | null => graphicImage(g, () => this.notify());
  /** Saves a file to the browser's downloads. */
  downloadBlob(blob: Blob, filename: string): void { this.saveBlob(blob, filename); }

  /** Chooses a drawing tool (a shape, a line or a text box), or none to select objects. */
  /** FuDisplayOrder, or none (Cancel). */
  setDisplayOrder(eOrder: 'front' | 'behind' | null): void {
    this.endTextEdit();
    this.drawTool = null;
    this.displayOrder = eOrder;
    this.notify();
  }
  /** FuDisplayOrder::MouseButtonUp: the marked objects go in front of or behind the one clicked; a click elsewhere cancels. */
  applyDisplayOrder(pRefObj: SdrObject | null): void {
    const e = this.displayOrder;
    this.displayOrder = null;
    if (pRefObj) { if (e === 'front') this.view.PutMarkedInFrontOfObj(pRefObj); else this.view.PutMarkedBehindObj(pRefObj); }
    this.notify();
  }

  setDrawTool(sType: string | null): void {
    this.endTextEdit();
    this.displayOrder = null;
    this.view.UnmarkAll();
    this.drawTool = this.drawTool === sType ? null : sType;
    this.notify();
  }

  /** The handles' mode (SdrDragMode): turning (SID_OBJECT_ROTATE, about the pivot) or cropping, of the objects marked when it was chosen. */
  private maHandleMode: { eMode: 'rotate' | 'crop'; aMarked: readonly MarkedObject[]; pivot: Point | null } | null = null;
  handleMode(): 'rotate' | 'crop' | null {
    const m = this.maHandleMode, l = this.view.GetMarkedObjectList();
    return m && !this.textEdit && !this.drawTool && l.length === m.aMarked.length && l.every((o, i) => o === m.aMarked[i]) ? m.eMode : null;
  }
  setHandleMode(eMode: 'rotate' | 'crop' | null): void {
    this.maHandleMode = eMode && { eMode, aMarked: [...this.view.GetMarkedObjectList()], pivot: null };
    this.notify();
  }
  /** The point the objects turn about (SdrHdlKind::Ref1): where it was dragged to, else their centre. */
  get pivot(): Point | null { return this.maHandleMode?.pivot ?? null; }
  set pivot(p: Point | null) { if (this.maHandleMode) this.maHandleMode = { ...this.maHandleMode, pivot: p }; }

  /** Marks an object of the current slide (alone, or toggled in the marks with bToggle). */
  markObject(pObj: SdrObject | null, bToggle = false): void {
    if (!pObj) this.view.UnmarkAll();
    else if (bToggle) this.view.MarkObj(pObj, this.view.IsObjMarked(pObj), true);
    else this.view.MarkObj(pObj);
    this.notify();
  }

  // --- text editing ---

  /** The text being edited: an object's, or the outline. */
  get activeEdit(): SlideTextEdit | null { return this.textEdit?.edit ?? this.outline?.edit ?? null; }
  /** After a change of the edited text or a move in it: the outline's goes into the document at once. */
  editChanged(): void { this.outline?.commit(); this.notify(); }

  /** The object being edited. */
  editedObject(): SdrObject | null {
    const e = this.textEdit;
    if (!e) return null;
    return objectAt(this.editedPage(e), e);
  }
  private editedPage(e: TextEdit): SdPage | null {
    return e.bMaster ? this.doc.GetMasterSdPage(e.nPage, e.ePageKind) : this.doc.GetSdPage(e.nPage, e.ePageKind);
  }

  /** SdrBeginTextEdit on an object of the current slide. */
  beginTextEdit(pObj: SdrObject, bNewObj = false): void {
    const p = this.slide();
    if (!pObj.IsTextObj()) return;
    this.endTextEdit();
    this.view.UnmarkAll();
    this.maHandleMode = null;
    this.drawTool = null;
    const opo = pObj.GetOutlinerParaObject();
    // an empty placeholder starts empty: its prompt goes (as Impress's does)
    // (a master page's title and outline keep theirs: it shows their styles, which formatting it changes)
    const bPrompt = isStylePlaceholder(p, pObj);
    const paras = (pObj.IsEmptyPresObj() && !bPrompt) || !opo ? [] : opo.GetParagraphs();
    const aPlace = objectPath(p, pObj);
    if (!aPlace) return;
    const edit = new SlideTextEdit(paras, p.GetPresObjKind(pObj) === PresObjKind.Outline);
    edit.bReadOnly = bPrompt;
    edit.fnField = (f) => CalcFieldValue(this.doc, f, p);
    this.textEdit = { nPage: this.curPage, ePageKind: this.pageKind(), ...aPlace, edit, ...(bNewObj ? { bNewObj } : {}), ...(this.isMasterView() ? { bMaster: true } : {}) };
    this.notify();
  }

  /** SdrEndTextEdit: the edited text goes into the object, with undo. */
  endTextEdit(): void {
    const e = this.textEdit;
    if (!e) return;
    const paras = e.edit.paras;
    const pObj = this.editedObject();
    this.textEdit = null;
    const pPage = this.editedPage(e);
    // a master page's title or outline: its text does not change
    if (e.edit.bReadOnly) { this.notify(); return; }
    // a text frame just drawn that got no text goes again (SdrObjEditView::SdrEndTextEdit's bDelObj)
    if (e.bNewObj && pObj && pObj.GetObjIdentifier() === SdrObjKind.Text && !pObj.mpShape && !paras.some((p) => p.aText)) {
      this.sh.GetUndoManager().Undo();
      this.sh.GetUndoManager().ClearRedo();
      this.notify();
      return;
    }
    if (paras && pObj && pPage) {
      const eKind = pPage.GetPresObjKind(pObj);
      const eMode = eKind === PresObjKind.Outline ? OutlinerMode.OutlineObject : eKind === PresObjKind.Title ? OutlinerMode.TitleObject : OutlinerMode.TextObject;
      // a text frame growing with its text takes its text's height (AdjustTextFrameWidthAndHeight)
      SdrEndTextEdit(this.doc, pPage, pObj, new OutlinerParaObject(paras, eMode), (o) => {
        const h = grownHeight(this.measurer, this.doc, pPage, o);
        if (h !== null && h !== o.GetLogicRect().GetHeight()) { const r = o.GetLogicRect(); o.SetLogicRect(new Rectangle(r.Left(), r.Top(), r.Right(), r.Top() + h - 1)); }
      });
      // a drawing object stays marked
      if (e.nPage === this.curPage && this.view.GetObjList()!.GetOrdNum(pObj) >= 0 && !pPage.IsPresObj(pObj)) this.view.MarkObj(pObj);
    }
    // the table of an edited cell stays marked
    if (pObj instanceof Cell) { pObj.notifyModified(); if (e.nPage === this.curPage) this.view.MarkObj(pObj.GetObject()); }
    this.notify();
  }
  cancelTextEdit(): void {
    const pObj = this.editedObject();
    this.textEdit = null;
    if (pObj instanceof Cell) { pObj.notifyModified(); this.view.MarkObj(pObj.GetObject()); }
    this.notify();
  }

  // --- slide show ---

  protected override keepsFocus(): boolean { return !!this.slideShow; }

  /** The slides the show shows (not hidden). */
  private shownSlides(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.showSlideCount(); i++) if (!this.showSlide(i).IsExcluded()) out.push(i);
    return out;
  }
  /**
   * Slide Show > Start from First Slide (F5) or from Current Slide (Shift+F5), or a custom slide
   * show's Start. From the first slide, the settings' range is shown: all slides, those from a
   * slide on, or a custom slide show (AnimationSlideController's modes); hidden slides are left out.
   */
  /** Slide Show > Rehearse Timings: the show, with a clock on each slide whose click takes the slide's time. */
  rehearseTimings(): void {
    this.startShow(false);
    if (this.slideShow) { this.rehearsing = true; this.notify(); }
  }
  /** A click on the clock (notifySlideEnded): the slide changes automatically after the time measured (seconds) from now on; the show goes on. */
  takeRehearsedTime(fTime: number): void {
    const s = this.slideShow;
    if (!s || s.bEnd || !this.rehearsing) return;
    const p = this.showSlide(s.nPage);
    this.doc.BegUndo(sdTranslate(S.STR_UNDO_SLIDE_PARAMS));
    p.SetPresChange(PresChange.Auto);
    p.SetTime(Math.trunc(fTime));
    this.doc.EndUndo();
    this.showNext();
  }
  startShow(bFromCurrent: boolean, pCustomShow?: SdCustomShow): void {
    this.endTextEdit();
    this.displayOrder = null;
    this.rehearsing = false;
    const rSettings = this.doc.getPresentationSettings();
    let shown = this.shownSlides();
    const pShow = pCustomShow ?? (!bFromCurrent && rSettings.mbCustomShow ? this.doc.GetCurCustomShow() : null);
    if (pShow) shown = pShow.PagesVector(this.doc).filter((p) => !p.IsExcluded()).map((p) => Math.trunc((p.GetPageNum() - 1) / 2));
    else if (!bFromCurrent && !rSettings.mbAll) {
      const nFirst = Array.from({ length: this.showSlideCount() }, (_, i) => i).find((i) => this.showSlide(i).GetName() === rSettings.maPresPage) ?? 0;
      shown = shown.filter((i) => i >= nFirst);
    }
    if (!shown.length) { this.setMessage(t('presentation.noSlidesToShow')); return; }
    const nCur = this.isMasterView() ? this.nLeftSlide : this.curPage;
    const n = bFromCurrent ? (shown.find((i) => i >= nCur) ?? shown[shown.length - 1]!) : shown[0]!;
    this.showAnimations = null;
    this.slideShow = this.enterSlide(n, -1, shown, shown.indexOf(n));
    this.notify();
  }
  /**
   * The show's state on a slide it goes to forward (displaySlide): the slide's transition from the
   * slide before (or from black) runs first (createSlideTransition), its effects start after it.
   */
  private enterSlide(nPage: number, nFrom: number, aSlides: readonly number[], nPos: number): SlideShowState {
    const p = this.showSlide(nPage);
    const now = performance.now();
    const change = createSlideTransition(p.getTransitionType(), p.getTransitionSubtype(), p.getTransitionDirection(), p.getTransitionFadeColor(), p.GetWidth(), p.GetHeight());
    const fDuration = p.getTransitionDuration();
    const trans = change && fDuration > 0 ? { nFrom, fStart: now, fDuration, change } : null;
    return { nPage, aSlides, nPos, bEnd: false, nClicks: 0, fStart: trans ? now + fDuration * 1000 : now, trans, bForward: true };
  }
  /** Whether the slide show's transition still runs. */
  showTransitionRunning(): boolean {
    const tr = this.slideShow?.trans;
    return !!tr && (performance.now() - tr.fStart) / 1000 < tr.fDuration;
  }
  /**
   * The time a slide changing automatically waits after its effects (notifySlideAnimationsEnded's
   * delay, seconds), null for a slide changed by a click or reached going back.
   */
  showAutomaticNext(): number | null {
    const s = this.slideShow;
    if (!s || s.bEnd || s.bPause || !s.bForward || this.rehearsing || this.doc.getPresentationSettings().mbManual) return null;
    const p = this.showSlide(s.nPage);
    if (p.GetPresChange() !== PresChange.Auto || s.nClicks < this.slideAnimations(s.nPage).getClickCount()) return null;
    return p.GetTime();
  }
  /** The slide show engine's animations of a slide. */
  slideAnimations(nPage: number): SlideAnimations {
    const pPage = this.showSlide(nPage);
    const a = this.showAnimations;
    if (a && a.pPage === pPage) return a.anim;
    const anim = new SlideAnimations(pPage.hasAnimationNode() ? pPage.getAnimationNode() : null, {
      nWidth: pPage.GetWidth(), nHeight: pPage.GetHeight(),
      fnBounds: (o) => { const r = o.GetSnapRect(); return { x: r.Left(), y: r.Top(), w: r.GetWidth(), h: r.GetHeight() }; },
    });
    this.showAnimations = { pPage, anim };
    return anim;
  }
  /** Whether the effects of the slide show's last click still run. */
  showEffectsRunning(): boolean {
    const s = this.slideShow;
    if (!s || s.bEnd || s.bPause || s.fStart === -Infinity) return false;
    const anim = this.slideAnimations(s.nPage);
    const nGroup = anim.getGroupAfterClicks(s.nClicks);
    return nGroup >= 0 && (performance.now() - s.fStart) / 1000 < anim.getGroupDuration(nGroup);
  }
  /**
   * The slide show goes on (SlideShowImpl::nextEffect): running effects end at once; else the
   * slide's next effects start; after its last, the next slide, after the last slide the end
   * screen; from it, the show ends.
   */
  showNext(): void {
    const s = this.slideShow;
    if (!s) return;
    if (s.bEnd) { this.endShow(); return; }
    if (s.bPause) { this.showFirstOrLast(false); return; }
    // a click while the transition runs ends it, the slide's effects start
    if (this.showTransitionRunning()) { this.slideShow = { ...s, trans: null, fStart: performance.now() }; this.notify(); return; }
    if (this.showEffectsRunning()) { this.slideShow = { ...s, fStart: -Infinity }; this.notify(); return; }
    if (s.nClicks < this.slideAnimations(s.nPage).getClickCount()) {
      this.slideShow = { ...s, nClicks: s.nClicks + 1, fStart: performance.now() };
      this.notify();
      return;
    }
    const rSettings = this.doc.getPresentationSettings();
    if (s.nPos + 1 < s.aSlides.length) this.slideShow = this.enterSlide(s.aSlides[s.nPos + 1]!, s.nPage, s.aSlides, s.nPos + 1);
    // an endless show pauses, then starts again; without a pause at once
    else if (rSettings.mbEndless && !this.rehearsing) this.slideShow = rSettings.mnPauseTimeout > 0 ? { ...s, bPause: true, trans: null } : this.enterSlide(s.aSlides[0]!, s.nPage, s.aSlides, 0);
    else this.slideShow = { ...s, bEnd: true, trans: null };
    this.notify();
  }
  /** The slide show goes back: the last click's effects are undone; on a slide without, the previous slide with all its effects shown. */
  showPrevious(): void {
    const s = this.slideShow;
    if (!s) return;
    if (s.bEnd || s.bPause) { this.slideShow = { ...s, bEnd: false, bPause: false, fStart: -Infinity, trans: null, bForward: false }; this.notify(); return; }
    if (s.nClicks > 0) { this.slideShow = { ...s, nClicks: s.nClicks - 1, fStart: -Infinity, trans: null, bForward: false }; this.notify(); return; }
    const prev = s.aSlides[s.nPos - 1];
    if (prev !== undefined) { this.slideShow = { nPage: prev, aSlides: s.aSlides, nPos: s.nPos - 1, bEnd: false, nClicks: this.slideAnimations(prev).getClickCount(), fStart: -Infinity }; this.notify(); }
  }
  showFirstOrLast(bLast: boolean): void {
    const s = this.slideShow;
    if (!s) return;
    const nPos = bLast ? s.aSlides.length - 1 : 0;
    this.slideShow = this.enterSlide(s.aSlides[nPos]!, s.bEnd || s.bPause ? -1 : s.nPage, s.aSlides, nPos);
    this.notify();
  }
  /** The show goes to a slide (a link into the presentation, SlideShowImpl::jumpToBookmark). */
  showGoTo(nPage: number): void {
    const s = this.slideShow;
    if (!s) return;
    // where the show goes on from: the slide's place in it; for a slide it does not have (a
    // hidden one, or none of the custom show's), in a show in the slides' order the place before it
    let nPos = s.aSlides.indexOf(nPage);
    if (nPos < 0) nPos = s.aSlides.every((n, i) => !i || s.aSlides[i - 1]! < n) ? s.aSlides.filter((n) => n < nPage).length - 1 : s.nPos;
    this.slideShow = this.enterSlide(nPage, s.bEnd || s.bPause ? -1 : s.nPage, s.aSlides, nPos);
    this.notify();
  }
  /** The show ends on the slide it was at (as the edit view goes to it in Impress). */
  endShow(): void {
    const s = this.slideShow;
    if (!s) return;
    this.slideShow = null;
    this.rehearsing = false;
    if (document.fullscreenElement?.classList.contains('slide-show')) void document.exitFullscreen().catch(() => {});
    // (from the master view the show goes back to it)
    if (this.isMasterView()) this.nLeftSlide = s.nPage; else this.setCurrentSlide(s.nPage);
    this.notify();
    setTimeout(() => this.focusEditor(), 0);
  }

  /** The AutoLayout of the slides selected (or the current one) when they share one. */
  currentLayout(): AutoLayout | null {
    const sel = this.selectedSlides();
    const list = (sel.length ? sel : [this.curPage]).map((i) => this.slide(i).GetAutoLayout());
    return list.every((l) => l === list[0]) ? list[0]! : null;
  }
}
