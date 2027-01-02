// `.uno:` command dispatch. Keys are upstream's command names, so menus, toolbars and shortcuts
// generated from upstream light up as soon as a command is registered here. The commands are
// DrawViewShell's and the slide sorter's slots (drviews2.cxx, SlsSlotManager.cxx), calling the
// sd ports the way those slots do.
import { SHELL_COMMANDS, dispatchCommand, type Command as ShellCommand, type CommandTable } from '@shell/commands.ts';
import type { Controller, DialogId, MainView } from './controller.ts';
import { AutoLayout } from '@lo/include/xmloff/autolayout.ts';
import { EditMode, PresObjKind } from '@lo/sd/inc/pres.ts';
import { SvxDateFormat, SvxTimeFormat, ToFieldTime, type SvxFieldData } from '@lo/editeng/source/items/flditem.ts';
import { canDeleteMasterPages, deleteMasterPages, insertField, insertMasterPage, toggleMasterObjects } from './masterview.ts';
import { printSlides } from './print.ts';
import { OBJECT_COMMANDS } from './objectcommands.ts';
import { GetCustomShapeContent } from '@lo/svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { copySlides, isSlideClipboard, pasteSlides } from './slideclipboard.ts';
import { TABLE_COMMANDS } from './tables.ts';
import { GROUP_COMMANDS } from './groups.ts';
import { CHART_COMMANDS } from './charts.ts';
import { copyCommand, insertImageFromDisk, originalSize, pasteCommand } from './drawing.ts';
import { hasBackgroundImage, saveBackground, selectBackground, toggleMasterBackground } from './background.ts';
import {
  applyCharItems, applyParaItems, bulletsNumberingStatus, canFormatBullets, canFormatText, changeCase, changeFontSize, changeIndent, changeParaSpace, charAttribs, clearDirectFormatting,
  escapementOf, paraAdjust, paraAttribs, toggleBullets, toggleChar, toggleEscapement, toggleUnderline,
} from './textformat.ts';
import { HYPERLINK_COMMANDS } from './hyperlinks.ts';
import { insertCharCommands } from '@shell/specialchars.ts';
import { RotateTransliteration } from '@lo/unotools/source/i18n/caserotate.ts';
import { TransliterationFlags } from '@lo/i18npool/source/transliteration/transliteration_body.ts';
import type { EditLineStyle } from '@lo/editeng/source/editeng/ContentNode.ts';
import { SvxAdjust } from '@lo/svx/source/svdraw/svdobj.ts';
import { fromColorInt, lastColor, rememberColor } from '@shell/colors.ts';
import upstreamUi from './generated/upstream-ui.json';

export type Command = ShellCommand<Controller>;

const notShowing = (c: Controller) => !c.slideShow;
/** The slides are shown, not the master view. */
const onSlides = (c: Controller) => !c.slideShow && !c.isMasterView();
const onMasters = (c: Controller) => !c.slideShow && c.isMasterView();
/** The slides' own commands: not on a notes page (GetMenuStateSel, PageKind::Notes), but in the slide pane beside it. */
const onStandardPage = (c: Controller) => onSlides(c) && (c.mainView !== 'notes' || c.slidesFocused);
const onSlideMasters = (c: Controller) => onMasters(c) && c.mainView !== 'notes';
/** A page is shown for drawing (DrawViewShell): not the outline or the slide sorter. */
const onPage = (c: Controller) => c.showsPage();
/** A view of the View menu (ViewShellBase::Execute's mode slots); the master views' with EditMode::MasterPage. */
const view = (v: MainView, e: EditMode = EditMode.Page): Command => ({
  exec: (c) => c.setMainView(v, e),
  enabled: notShowing,
  checked: (c) => c.mainView === v && c.editMode === e,
});
/** The views' commands. */
export const VIEW_COMMANDS: Readonly<Record<MainView, string>> = { normal: '.uno:NormalMultiPaneGUI', outline: '.uno:OutlineMode', notes: '.uno:NotesMode', sorter: '.uno:DiaMode' };
const hasUndo = (c: Controller) => (!!c.textEdit && !c.textEdit.edit.bReadOnly) || c.sh.GetUndoManager().GetUndoActionCount() > 0;
const hasRedo = (c: Controller) => (c.textEdit && !c.textEdit.edit.bReadOnly ? c.textEdit.edit.canRedo() : c.sh.GetUndoManager().GetRedoActionCount() > 0);
/** A list is edited: an outline, or paragraphs with bullets or numbers in another text. */
const editingOutline = (c: Controller) => {
  if (c.outline) return true;
  const o = c.editedObject(), e = c.textEdit?.edit;
  if (!o || !e || e.bReadOnly) return false;
  const [a, b] = e.selection();
  return c.slide().GetPresObjKind(o) === PresObjKind.Outline || e.paras.slice(a.nPara, b.nPara + 1).some((p) => p.nDepth >= 0);
};

/** Promote or demote the paragraphs of the edited outline's selection. */
const changeLevel = (c: Controller, nDelta: number) => { c.activeEdit?.changeLevel(nDelta); c.editChanged(); };
/** Move Up and Move Down of the selected paragraphs (OUTLINE_UP, OUTLINE_DOWN). */
const moveParagraphs = (nDiff: number): Command => ({
  exec: (c) => { c.activeEdit?.moveParagraphs(nDiff); c.editChanged(); },
  enabled: (c) => {
    if (c.outline) return notShowing(c) && c.outline.edit.canMove(nDiff);
    const e = c.textEdit?.edit;
    if (!editingOutline(c) || !e) return false;
    const [a, b] = e.selection();
    return nDiff < 0 ? a.nPara > 0 : b.nPara < e.paras.length - 1;
  },
});

const move = (where: 'first' | 'up' | 'down' | 'last'): Command => ({
  exec: (c) => c.moveSlides(where),
  enabled: (c) => onSlides(c) && c.canMove(where),
});
const go = (to: (c: Controller) => number): Command => ({
  exec: (c) => c.setCurrentSlide(to(c)),
  enabled: (c) => notShowing(c) && to(c) !== c.curPage && to(c) >= 0 && to(c) < c.slideCount(),
});
const first = go(() => 0);
const prev = go((c) => c.curPage - 1);
const next = go((c) => c.curPage + 1);
const last = go((c) => c.slideCount() - 1);

/** Drawing objects are marked (and no text is edited). */
const marked = (c: Controller) => notShowing(c) && !c.textEdit && c.view.AreObjectsMarked();
const done = (c: Controller) => c.notify();
/** The slide sorter has no search. */
const canSearch = (c: Controller) => notShowing(c) && c.mainView !== 'sorter';

/** A drawing tool (FuConstruct): drawing with the mouse until the object is drawn. */
const drawTool = (sType: string): Command => ({
  exec: (c) => c.setDrawTool(sType),
  checked: (c) => c.drawTool === sType,
  enabled: onPage,
});
/** The order of the marked objects (DrawViewShell's SID_POSITION slots). */
const order = (f: (c: Controller) => void, can: (c: Controller) => boolean): Command => ({
  exec: (c) => { f(c); done(c); },
  enabled: (c) => marked(c) && can(c),
});
/** The marked objects in front of or behind the object clicked next (SID_BEFORE_OBJ, SID_BEHIND_OBJ). */
const displayOrder = (e: 'front' | 'behind'): Command => ({
  exec: (c) => c.setDisplayOrder(c.displayOrder === e ? null : e),
  checked: (c) => c.displayOrder === e,
  enabled: marked,
});
const mirror = (bHorizontal: boolean): Command => ({
  exec: (c) => { c.view.MirrorMarkedObj(bHorizontal); done(c); },
  enabled: (c) => marked(c) && c.view.IsMirrorAllowed(),
});

/** A character attribute switched on and off (TextObjectBar's SID_ATTR_CHAR_WEIGHT …). */
const charToggle = (k: Parameters<typeof toggleChar>[1]): Command => ({
  exec: (c) => toggleChar(c, k),
  checked: (c) => canFormatText(c) && !!charAttribs(c)[k],
  enabled: canFormatText,
});
/** A paragraph adjustment (SID_ATTR_PARA_ADJUST_LEFT …). */
const adjust = (e: SvxAdjust): Command => ({
  exec: (c) => applyParaItems(c, { EE_PARA_JUST: e }),
  checked: (c) => canFormatText(c) && paraAdjust(c) === e,
  enabled: canFormatText,
});

/** Whether the current slide's presentation object of a kind has text (DrawViewShell::GetMenuState's SID_SUMMARY_PAGE and SID_EXPAND_PAGE). */
const hasText = (c: Controller, eKind: PresObjKind): boolean => {
  const o = c.showSlide(c.curPage).GetPresObj(eKind);
  return !!o && !o.IsEmptyPresObj();
};
/** A command that opens a dialog. */
const dialog = (id: DialogId, enabled: (c: Controller) => boolean): Command => ({ exec: (c) => { c.endTextEdit(); c.setDialog(id); }, enabled });
/** Insert > Field: a field at the caret of the edited text. */
const field = (fn: (c: Controller) => SvxFieldData): Command => ({
  exec: (c) => insertField(c, fn(c)),
  enabled: (c) => notShowing(c) && !!c.activeEdit && !c.activeEdit.bReadOnly,
});
/** An underline style (SID_ULINE_VAL_SINGLE …). */
const underline = (e: EditLineStyle): Command => ({
  exec: (c) => toggleUnderline(c, e),
  checked: (c) => canFormatText(c) && charAttribs(c).EE_CHAR_UNDERLINE === e,
  enabled: canFormatText,
});
const escapement = (e: 'super' | 'sub'): Command => ({
  exec: (c) => toggleEscapement(c, e),
  checked: (c) => canFormatText(c) && escapementOf(charAttribs(c)) === e,
  enabled: canFormatText,
});
/** DrawViewShell's m_aRotateCase. */
const aRotateCase = new RotateTransliteration();
const transliterate = (e: TransliterationFlags): Command => ({ exec: (c) => changeCase(c, e), enabled: canFormatText });
/** A proportional line spacing (SID_ATTR_PARA_LINESPACE_10 …). */
const lineSpace = (nPercent: number): Command => ({
  exec: (c) => applyParaItems(c, { EE_PARA_SBL: { rule: 'proportional', value: nPercent } }),
  checked: (c) => { const l = canFormatText(c) ? paraAttribs(c).EE_PARA_SBL : undefined; return l?.rule === 'proportional' && l.value === nPercent; },
  enabled: canFormatText,
});
const bullets = (bHandleBullets: boolean): Command => ({
  exec: (c) => toggleBullets(c, bHandleBullets),
  checked: (c) => canFormatBullets(c) && bulletsNumberingStatus(c) === (bHandleBullets ? 0 : 1),
  enabled: canFormatBullets,
});
const textDialog = (d: 'character' | 'paragraph' | 'numbullet'): Command => ({ exec: (c) => c.setDialog(d), enabled: d === 'numbullet' ? canFormatBullets : canFormatText });
/** The line spacings of the Line Spacing button's list, in percent. */
export const LINE_SPACINGS = [100, 115, 150, 200] as const;

const PRESENTATION_COMMANDS: CommandTable<Controller> = {
  ...TABLE_COMMANDS,
  ...GROUP_COMMANDS,
  ...CHART_COMMANDS,
  // File
  '.uno:Print': { exec: (c) => printSlides(c) },
  // Edit
  // while editing, the edit's own undo steps back through its changes, then leaves it unchanged
  '.uno:Undo': { exec: (c) => { if (!c.textEdit || c.textEdit.edit.bReadOnly) c.undo(); else if (c.textEdit.edit.undo()) c.notify(); else c.cancelTextEdit(); }, enabled: hasUndo },
  '.uno:Redo': { exec: (c) => { if (!c.textEdit || c.textEdit.edit.bReadOnly) c.redo(); else if (c.textEdit.edit.redo()) c.notify(); }, enabled: hasRedo },
  // Slide: new, duplicate, delete, rename, hide and show (DrawViewShell's SID_INSERTPAGE …)
  '.uno:InsertSlide': { exec: (c) => c.insertSlide(), enabled: onStandardPage },
  '.uno:InsertPage': { exec: (c) => c.insertSlide(), enabled: onStandardPage },
  '.uno:ImportSlideFromFile': dialog('insertslides', onStandardPage),
  '.uno:DuplicateSlide': { exec: (c) => c.duplicateSlide(), enabled: onStandardPage },
  '.uno:DeleteSlide': { exec: (c) => c.deleteSlides(), enabled: (c) => onStandardPage(c) && c.canDeleteSlides() },
  '.uno:RenameSlide': { exec: (c) => { c.endTextEdit(); c.setDialog('renameslide'); }, enabled: (c) => onStandardPage(c) && (c.mainView !== 'sorter' || c.selectedSlides().length === 1) },
  // the slide's background (FuPage, SID_DISPLAY_MASTER_BACKGROUND)
  '.uno:SlideSetup': { exec: (c) => { c.endTextEdit(); c.setDialog('slidesetup'); }, enabled: (c) => notShowing(c) && !(c.isMasterView() && c.mainView === 'notes') },
  // Slide > Summary Slide (the current slide has a title) and Expand Slide (it has an outline)
  '.uno:SummaryPage': { exec: (c) => c.summarySlide(), enabled: (c) => onStandardPage(c) && hasText(c, PresObjKind.Title) },
  '.uno:ExpandPage': { exec: (c) => c.expandSlide(), enabled: (c) => onStandardPage(c) && hasText(c, PresObjKind.Outline) },
  '.uno:SelectBackground': { exec: (c) => selectBackground(c), enabled: (c) => notShowing(c) && c.mainView !== 'notes' },
  '.uno:SaveBackground': { exec: (c) => saveBackground(c), enabled: (c) => notShowing(c) && c.mainView !== 'notes' && hasBackgroundImage(c) },
  '.uno:DisplayMasterBackground': { exec: (c) => toggleMasterBackground(c), enabled: onSlides, checked: (c) => !c.isMasterView() && c.slide().IsMasterBackgroundVisible() },
  '.uno:DisplayMasterObjects': { exec: (c) => toggleMasterObjects(c), enabled: onSlides, checked: (c) => !c.isMasterView() && c.slide().IsMasterObjectsVisible() },
  // the master view (DrawViewShell::ChangeEditMode) and the slide masters
  '.uno:NormalMultiPaneGUI': view('normal'),
  '.uno:OutlineMode': view('outline'),
  '.uno:NotesMode': view('notes'),
  '.uno:DiaMode': view('sorter'),
  '.uno:SlideMasterPage': view('normal', EditMode.MasterPage),
  '.uno:NotesMasterPage': view('notes', EditMode.MasterPage),
  '.uno:ToggleTabBarVisibility': { exec: (c) => c.toggleViewTabs(), checked: (c) => c.viewTabs },
  '.uno:CloseMasterView': { exec: (c) => c.setEditMode(EditMode.Page), enabled: onMasters },
  '.uno:InsertMasterPage': { exec: insertMasterPage, enabled: onSlideMasters },
  '.uno:DeleteMasterPage': { exec: deleteMasterPages, enabled: (c) => onSlideMasters(c) && canDeleteMasterPages(c) },
  '.uno:RenameMasterPage': dialog('renamemaster', onSlideMasters),
  '.uno:MasterLayouts': dialog('masterlayouts', onMasters),
  '.uno:PresentationLayout': dialog('presentationlayout', onSlides),
  // Insert > Header and Footer, and the fields of the edited text
  '.uno:HeaderAndFooter': dialog('headerfooter', onSlides),
  '.uno:InsertDateFieldFix': field(() => ({ eKind: 'date', eFormat: SvxDateFormat.StdSmall, nFixDate: ToFieldTime(new Date()) })),
  '.uno:InsertDateFieldVar': field(() => ({ eKind: 'date', eFormat: SvxDateFormat.StdSmall })),
  '.uno:InsertTimeFieldFix': field(() => ({ eKind: 'time', eFormat: SvxTimeFormat.Standard, nFixTime: ToFieldTime(new Date()) })),
  '.uno:InsertTimeFieldVar': field(() => ({ eKind: 'time', eFormat: SvxTimeFormat.Standard })),
  '.uno:InsertAuthorField': field((c) => ({ eKind: 'author', aFix: c.userFullName })),
  '.uno:InsertSlideField': field(() => ({ eKind: 'page' })),
  '.uno:InsertSlideTitleField': field(() => ({ eKind: 'pagetitle' })),
  '.uno:InsertSlidesField': field(() => ({ eKind: 'pages' })),
  '.uno:InsertFileField': field((c) => ({ eKind: 'file', aFix: c.name })),
  '.uno:HideSlide': { exec: (c) => c.setSlidesHidden(true), enabled: (c) => onSlides(c) && c.selectionHas(false) },
  '.uno:ShowSlide': { exec: (c) => c.setSlidesHidden(false), enabled: (c) => onSlides(c) && c.selectionHas(true) },
  // Slide > Layout (SID_ASSIGN_LAYOUT with ID_VAL_WHATLAYOUT); without one, the slide's own layout again
  '.uno:AssignLayout': {
    exec: (c, args) => c.assignLayout((args?.WhatLayout ?? c.slide(c.curPage).GetAutoLayout()) as AutoLayout),
    enabled: onSlides,
  },
  // Slide > Move
  '.uno:MoveSlideFirst': move('first'), '.uno:MoveSlideUp': move('up'), '.uno:MoveSlideDown': move('down'), '.uno:MoveSlideLast': move('last'),
  '.uno:MovePageFirst': move('first'), '.uno:MovePageUp': move('up'), '.uno:MovePageDown': move('down'), '.uno:MovePageLast': move('last'),
  // Slide > Navigate, and Page Up and Page Down
  '.uno:FirstSlide': first, '.uno:PreviousSlide': prev, '.uno:NextSlide': next, '.uno:LastSlide': last,
  '.uno:PreviousPage': prev, '.uno:NextPage': next,
  '.uno:GotoSlide': { exec: (c) => { c.endTextEdit(); c.setDialog('gotoslide'); }, enabled: notShowing },
  // Slide Show
  '.uno:Presentation': { exec: (c) => c.startShow(false), enabled: notShowing },
  '.uno:PresentationCurrentSlide': { exec: (c) => c.startShow(true), enabled: notShowing },
  '.uno:RehearseTimings': { exec: (c) => c.rehearseTimings(), enabled: notShowing },
  '.uno:PresentationDialog': dialog('showsettings', notShowing),
  '.uno:CustomShowDialog': dialog('customshows', notShowing),
  // View > Zoom: the zoom steps from the zoom in use; Zoom Page fits the slide into the window
  '.uno:ZoomPlus': { exec: (c) => c.zoomStep(true) },
  '.uno:ZoomMinus': { exec: (c) => c.zoomStep(false) },
  '.uno:ZoomPage': { exec: (c) => c.zoomPage(), checked: (c) => c.zoomFit, enabled: onPage },
  // View > Slide Pane
  '.uno:LeftPaneImpress': { exec: (c) => { c.slidePane = !c.slidePane; c.notify(); }, checked: (c) => c.slidePane && c.mainView !== 'sorter', enabled: (c) => c.mainView !== 'sorter' },
  // View > Navigator: the Navigator beside the slide (SdNavigatorWin)
  '.uno:Navigator': { exec: (c) => c.toggleNavigator(), checked: (c) => c.navigator, enabled: notShowing },
  // View > Animation (the Animation pane), and Format's (and the context menu's) Animation, which shows it
  '.uno:CustomAnimation': { exec: (c) => { c.animationPane = !c.animationPane; if (c.animationPane) c.transitionPane = false; c.notify(); }, checked: (c) => c.animationPane, enabled: (c) => notShowing(c) && c.mainView === 'normal' },
  '.uno:AnimationEffects': { exec: (c) => { c.animationPane = true; c.transitionPane = false; c.notify(); }, enabled: (c) => onSlides(c) && c.mainView === 'normal' },
  // Slide > Slide Transition (the Slide Transition pane)
  '.uno:SlideChangeWindow': { exec: (c) => { c.transitionPane = !c.transitionPane; if (c.transitionPane) c.animationPane = false; c.notify(); }, checked: (c) => c.transitionPane, enabled: (c) => onSlides(c) && (c.mainView === 'normal' || c.mainView === 'sorter') },
  // Insert > Image, Text Box and the shapes; the select tool
  '.uno:InsertGraphic': { exec: (c) => insertImageFromDisk(c), enabled: onPage },
  '.uno:Text': drawTool('text'),
  '.uno:Line': drawTool('line'),
  '.uno:Rect': drawTool('rectangle'),
  '.uno:Ellipse': drawTool('ellipse'),
  '.uno:SelectObject': { exec: (c) => c.setDrawTool(null), checked: (c) => !c.drawTool, enabled: onPage },
  // Edit: the marked objects or the edited text
  '.uno:SelectAll': {
    exec: (c) => { if (c.activeEdit && !(c.outline && c.slidesFocused)) { c.activeEdit.selectAll(); c.editChanged(); } else if (isSlideClipboard(c)) c.selectAllSlides(); else if (c.tables.GetTable()) { c.tables.controller.selectAll(); c.notify(); } else { c.view.MarkAllObj(); c.notify(); } },
    enabled: notShowing,
  },
  '.uno:Delete': {
    exec: (c) => { if (isSlideClipboard(c)) c.deleteSlides(); else { if (!c.tables.controller.DeleteMarked()) c.view.DeleteMarked(); done(c); } },
    enabled: (c) => (isSlideClipboard(c) ? c.canDeleteSlides() : marked(c)),
  },
  // Clipboard from the menus (the keys stay native)
  '.uno:Cut': { exec: (c) => copyCommand(c, true, isSlideClipboard(c) ? copySlides : undefined), enabled: (c) => (isSlideClipboard(c) ? c.canDeleteSlides() : marked(c)) },
  '.uno:Copy': { exec: (c) => copyCommand(c, false, isSlideClipboard(c) ? copySlides : undefined), enabled: (c) => (isSlideClipboard(c) ? c.hasSlideSelection() : marked(c)) },
  '.uno:Paste': { exec: (c) => pasteCommand(c, isSlideClipboard(c) ? pasteSlides : undefined), enabled: (c) => (isSlideClipboard(c) || onPage(c)) && !c.textEdit },
  // Format > Arrange, Flip, Image > Original Size
  '.uno:BringToFront': order((c) => c.view.PutMarkedToTop(), (c) => c.view.IsToTopPossible()),
  '.uno:Forward': order((c) => c.view.MovMarkedToTop(), (c) => c.view.IsToTopPossible()),
  '.uno:Backward': order((c) => c.view.MovMarkedToBtm(), (c) => c.view.IsToBtmPossible()),
  '.uno:SendToBack': order((c) => c.view.PutMarkedToBtm(), (c) => c.view.IsToBtmPossible()),
  '.uno:BeforeObject': displayOrder('front'),
  '.uno:BehindObject': displayOrder('behind'),
  '.uno:ReverseOrder': order((c) => c.view.ReverseOrderOfMarked(), (c) => c.view.IsReverseOrderPossible()),
  '.uno:MirrorHorz': mirror(true),
  '.uno:MirrorVert': mirror(false),
  '.uno:OriginalSize': {
    exec: (c) => { void originalSize(c); },
    enabled: (c) => marked(c) && !!c.view.GetMarkedObj()?.mpGraphic && !c.view.GetMarkedObj()!.IsResizeProtect(),
  },
  // Format > Image > Protect: position and size (SID_PROTECTPOS, SID_PROTECTSIZE)
  '.uno:ProtectPos': {
    exec: (c) => { const b = !c.view.GetMarkedObjectList().every((o) => o.IsMoveProtect()); c.view.SetAttrToMarked((o) => o.SetMoveProtect(b)); done(c); },
    checked: (c) => c.view.AreObjectsMarked() && c.view.GetMarkedObjectList().every((o) => o.IsMoveProtect()),
    enabled: marked,
  },
  '.uno:ProtectSize': {
    exec: (c) => { const b = !c.view.GetMarkedObjectList().every((o) => o.IsResizeProtect()); c.view.SetAttrToMarked((o) => o.SetResizeProtect(b)); done(c); },
    checked: (c) => c.view.AreObjectsMarked() && c.view.GetMarkedObjectList().every((o) => o.IsResizeProtect()),
    enabled: (c) => marked(c) && c.view.GetMarkedObjectList().every((o) => !o.IsMoveProtect()),
  },
  // Format > Text, the Text Formatting bar: the edited text's selection, or the marked objects' text
  '.uno:Bold': charToggle('EE_CHAR_WEIGHT'),
  '.uno:Italic': charToggle('EE_CHAR_ITALIC'),
  '.uno:Underline': charToggle('EE_CHAR_UNDERLINE'),
  '.uno:Strikeout': charToggle('EE_CHAR_STRIKEOUT'),
  '.uno:UnderlineSingle': underline(true),
  '.uno:UnderlineDouble': underline('double'),
  '.uno:UnderlineDotted': underline('dotted'),
  '.uno:Overline': charToggle('EE_CHAR_OVERLINE'),
  '.uno:Shadowed': charToggle('EE_CHAR_SHADOW'),
  '.uno:OutlineFont': charToggle('EE_CHAR_OUTLINE'),
  '.uno:SuperScript': escapement('super'),
  '.uno:SubScript': escapement('sub'),
  '.uno:SmallCaps': {
    exec: (c) => applyCharItems(c, { EE_CHAR_CASEMAP: charAttribs(c).EE_CHAR_CASEMAP === 'smallcaps' ? 'none' : 'smallcaps' }),
    checked: (c) => canFormatText(c) && charAttribs(c).EE_CHAR_CASEMAP === 'smallcaps',
    enabled: canFormatText,
  },
  // SID_TRANSLITERATE_ROTATE_CASE (DrawViewShell::FuSupportRotate): sentence case needs more than one word
  '.uno:ChangeCaseRotateCase': {
    exec: (c) => {
      let transFlags = aRotateCase.getNextMode();
      if (transFlags === TransliterationFlags.SENTENCE_CASE) {
        const sel = c.activeEdit!.selectedText().trim();
        if (sel.length <= 2 || !/[ \t]/.test(sel)) transFlags = aRotateCase.getNextMode();
      }
      changeCase(c, transFlags);
    },
    enabled: (c) => notShowing(c) && !!c.activeEdit,
  },
  '.uno:ChangeCaseToUpper': transliterate(TransliterationFlags.LOWERCASE_UPPERCASE),
  '.uno:ChangeCaseToLower': transliterate(TransliterationFlags.UPPERCASE_LOWERCASE),
  '.uno:ChangeCaseToSentenceCase': transliterate(TransliterationFlags.SENTENCE_CASE),
  '.uno:ChangeCaseToTitleCase': transliterate(TransliterationFlags.TITLE_CASE),
  '.uno:ChangeCaseToToggleCase': transliterate(TransliterationFlags.TOGGLE_CASE),
  '.uno:ChangeCaseToHalfWidth': transliterate(TransliterationFlags.FULLWIDTH_HALFWIDTH),
  '.uno:ChangeCaseToFullWidth': transliterate(TransliterationFlags.HALFWIDTH_FULLWIDTH),
  '.uno:ChangeCaseToHiragana': transliterate(TransliterationFlags.KATAKANA_HIRAGANA),
  '.uno:ChangeCaseToKatakana': transliterate(TransliterationFlags.HIRAGANA_KATAKANA),
  '.uno:Grow': { exec: (c) => changeFontSize(c, true), enabled: canFormatText },
  '.uno:Shrink': { exec: (c) => changeFontSize(c, false), enabled: canFormatText },
  // the font colour (its control's colours; without one the colour chosen last)
  '.uno:Color': {
    exec: (c, a) => {
      const v = a?.Color;
      const color = v === undefined ? lastColor('font') : v < 0 ? null : fromColorInt(v);
      if (color) rememberColor('font', color);
      applyCharItems(c, { EE_CHAR_COLOR: color });
    },
    enabled: canFormatText,
  },
  '.uno:CharBackColor': {
    exec: (c, a) => {
      const v = a?.CharBackColor;
      const color = v === undefined ? lastColor('highlight') : v < 0 ? null : fromColorInt(v);
      if (color) rememberColor('highlight', color);
      applyCharItems(c, { EE_CHAR_BKGCOLOR: color });
    },
    enabled: canFormatText,
  },
  '.uno:FontDialog': textDialog('character'),
  '.uno:ParagraphDialog': textDialog('paragraph'),
  '.uno:OutlineBullet': textDialog('numbullet'),
  '.uno:DefaultBullet': bullets(true),
  '.uno:DefaultNumbering': bullets(false),
  '.uno:SpacePara1': lineSpace(100),
  '.uno:SpacePara115': lineSpace(115),
  '.uno:SpacePara15': lineSpace(150),
  '.uno:SpacePara2': lineSpace(200),
  '.uno:LineSpacing': { exec: (c, a) => applyParaItems(c, { EE_PARA_SBL: { rule: 'proportional', value: a?.LineSpacing ?? 100 } }), enabled: canFormatText },
  '.uno:ParaspaceIncrease': { exec: (c) => changeParaSpace(c, true), enabled: canFormatText },
  '.uno:ParaspaceDecrease': { exec: (c) => changeParaSpace(c, false), enabled: canFormatText },
  '.uno:IncrementIndent': { exec: (c) => changeIndent(c, true), enabled: canFormatText },
  '.uno:DecrementIndent': { exec: (c) => changeIndent(c, false), enabled: canFormatText },
  // Insert > Hyperlink and the context menu's hyperlink commands
  ...HYPERLINK_COMMANDS,
  ...insertCharCommands<Controller>((c, s) => { c.activeEdit?.insertText(s); c.editChanged(); }, (c) => notShowing(c) && !!c.activeEdit),
  // Edit > Find and Find and Replace: the bar for both
  '.uno:SearchDialog': { exec: (c) => c.setDialog('find'), enabled: canSearch },
  'vnd.sun.star.findbar:FocusToFindbar': { exec: (c) => c.setDialog('find'), enabled: canSearch },
  '.uno:SetDefault': { exec: clearDirectFormatting, enabled: canFormatText },
  '.uno:LeftPara': adjust(SvxAdjust.Left),
  '.uno:CenterPara': adjust(SvxAdjust.Center),
  '.uno:RightPara': adjust(SvxAdjust.Right),
  '.uno:JustifyPara': adjust(SvxAdjust.Block),
  // the objects' dialogs, line, fill and shadow, Align and Distribute, Rotate and Crop
  ...OBJECT_COMMANDS,
  // Format > Bullets and Numbering's Promote and Demote (OutlineLeft, OutlineRight) while an outline is edited
  '.uno:OutlineLeft': { exec: (c) => changeLevel(c, -1), enabled: (c) => (c.outline ? notShowing(c) && c.outline.edit.canChangeLevel(-1) : editingOutline(c)) },
  '.uno:OutlineRight': { exec: (c) => changeLevel(c, 1), enabled: (c) => (c.outline ? notShowing(c) && c.outline.edit.canChangeLevel(1) : editingOutline(c)) },
  '.uno:OutlineUp': moveParagraphs(-1),
  '.uno:OutlineDown': moveParagraphs(1),
  // the outline's text without its colours
  '.uno:ColorView': { exec: (c) => { c.outlineNoColors = !c.outlineNoColors; c.notify(); }, checked: (c) => c.outlineNoColors, enabled: (c) => !!c.outline },
};

/**
 * The shell's commands (save, download, open, print …) end the text edit first, as leaving the
 * text does in Impress, so they act on the slide's text; autosave does not end it.
 */
const SHELL: CommandTable<Controller> = Object.fromEntries(Object.entries(SHELL_COMMANDS as CommandTable<Controller>).map(([k, v]) =>
  [k, { ...v, exec: (c: Controller, args?: Record<string, number>) => { c.endTextEdit(); return v.exec(c, args); } }]));

// Insert > Shape: every shape command of the shape submenus whose type has a preset geometry, and
// the toolboxes of the drawing bar (the shape chosen by its index).
const SHAPE_MENUS = /^\.uno:(BasicShapes|ArrowShapes|SymbolShapes|StarShapes|CalloutShapes|FlowChartShapes)\.(.+)$/;
const collectShapeCommands = (items: readonly { cmd?: string; items?: readonly unknown[] }[]) => {
  for (const it of items) {
    const m = it.cmd && SHAPE_MENUS.exec(it.cmd);
    if (m && GetCustomShapeContent(m[2]!)) PRESENTATION_COMMANDS[it.cmd!] = drawTool(m[2]!);
    if (it.items) collectShapeCommands(it.items as { cmd?: string; items?: unknown[] }[]);
  }
};
collectShapeCommands(upstreamUi.menubar as { cmd?: string; items?: unknown[] }[]);
for (const box of ['BasicShapes', 'ArrowShapes', 'SymbolShapes', 'StarShapes', 'CalloutShapes', 'FlowChartShapes']) {
  const list = Object.keys(PRESENTATION_COMMANDS).filter((k) => k.startsWith(`.uno:${box}.`));
  if (!list.length) continue;
  PRESENTATION_COMMANDS[`.uno:${box}`] = {
    exec: (c, args) => { const cmd = list[args?.[box] ?? 0]; if (cmd) PRESENTATION_COMMANDS[cmd]!.exec(c); },
    checked: (c) => list.some((x) => PRESENTATION_COMMANDS[x]!.checked?.(c)),
    enabled: onPage,
  };
}

export const COMMANDS: CommandTable<Controller> = { ...SHELL, ...PRESENTATION_COMMANDS };

/** The tools of a shape toolbox command (.uno:BasicShapes …), for its popup. */
export function ToolboxTools(cmd: string): string[] {
  return /^\.uno:(BasicShapes|ArrowShapes|SymbolShapes|StarShapes|CalloutShapes|FlowChartShapes)$/.test(cmd) ? Object.keys(PRESENTATION_COMMANDS).filter((k) => k.startsWith(`${cmd}.`)) : [];
}

export function dispatch(c: Controller, name: string, args?: Record<string, number>): boolean {
  return dispatchCommand(COMMANDS, c, name, args);
}
