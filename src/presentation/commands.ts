// `.uno:` command dispatch. Keys are upstream's command names, so menus, toolbars and shortcuts
// generated from upstream light up as soon as a command is registered here. The commands are
// DrawViewShell's and the slide sorter's slots (drviews2.cxx, SlsSlotManager.cxx), calling the
// sd ports the way those slots do.
import { SHELL_COMMANDS, dispatchCommand, type Command as ShellCommand, type CommandTable } from '@shell/commands.ts';
import type { Controller, DialogId } from './controller.ts';
import { AutoLayout } from '@lo/include/xmloff/autolayout.ts';
import { EditMode, PresObjKind } from '@lo/sd/inc/pres.ts';
import { SvxDateFormat, SvxTimeFormat, ToFieldTime, type SvxFieldData } from '@lo/editeng/source/items/flditem.ts';
import { canDeleteMasterPages, deleteMasterPages, insertField, insertMasterPage, toggleMasterObjects } from './masterview.ts';
import { printSlides } from './print.ts';
import { shapeAttributeCommands } from '@shell/drawcommands.ts';
import { GetCustomShapeContent } from '@lo/svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { copyCommand, insertImageFromDisk, originalSize, pasteCommand } from './drawing.ts';
import { hasBackgroundImage, saveBackground, selectBackground, toggleMasterBackground } from './background.ts';
import {
  applyCharItems, applyParaItems, bulletsNumberingStatus, canFormatText, changeCase, changeFontSize, changeIndent, changeParaSpace, charAttribs, clearDirectFormatting,
  escapementOf, paraAdjust, paraAttribs, toggleBullets, toggleChar, toggleEscapement, toggleUnderline,
} from './textformat.ts';
import { HYPERLINK_COMMANDS } from './hyperlinks.ts';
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
const hasUndo = (c: Controller) => (!!c.textEdit && !c.textEdit.edit.bReadOnly) || c.sh.GetUndoManager().GetUndoActionCount() > 0;
const hasRedo = (c: Controller) => (c.textEdit && !c.textEdit.edit.bReadOnly ? c.textEdit.edit.canRedo() : c.sh.GetUndoManager().GetRedoActionCount() > 0);
/** A list is edited: an outline, or paragraphs with bullets or numbers in another text. */
const editingOutline = (c: Controller) => {
  const o = c.editedObject(), e = c.textEdit?.edit;
  if (!o || !e || e.bReadOnly) return false;
  const [a, b] = e.selection();
  return c.slide().GetPresObjKind(o) === PresObjKind.Outline || e.paras.slice(a.nPara, b.nPara + 1).some((p) => p.nDepth >= 0);
};

/** Set by the slide view: changes the outline level of the edited paragraphs (+1 demotes). */
/** Promote or demote the paragraphs of the edited outline's selection. */
const changeLevel = (c: Controller, nDelta: number) => { c.textEdit?.edit.changeLevel(nDelta); c.notify(); };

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

/** A drawing tool (FuConstruct): drawing with the mouse until the object is drawn. */
const drawTool = (sType: string): Command => ({
  exec: (c) => c.setDrawTool(sType),
  checked: (c) => c.drawTool === sType,
  enabled: notShowing,
});
/** The order of the marked objects (DrawViewShell's SID_POSITION slots). */
const order = (f: (c: Controller) => void, can: (c: Controller) => boolean): Command => ({
  exec: (c) => { f(c); done(c); },
  enabled: (c) => marked(c) && can(c),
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

/** A command that opens a dialog. */
const dialog = (id: DialogId, enabled: (c: Controller) => boolean): Command => ({ exec: (c) => { c.endTextEdit(); c.setDialog(id); }, enabled });
/** Insert > Field: a field at the caret of the edited text. */
const field = (fn: (c: Controller) => SvxFieldData): Command => ({
  exec: (c) => insertField(c, fn(c)),
  enabled: (c) => notShowing(c) && !!c.textEdit && !c.textEdit.edit.bReadOnly,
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
const transliterate = (e: TransliterationFlags): Command => ({ exec: (c) => changeCase(c, e), enabled: canFormatText });
/** A proportional line spacing (SID_ATTR_PARA_LINESPACE_10 …). */
const lineSpace = (nPercent: number): Command => ({
  exec: (c) => applyParaItems(c, { EE_PARA_SBL: { rule: 'proportional', value: nPercent } }),
  checked: (c) => { const l = canFormatText(c) ? paraAttribs(c).EE_PARA_SBL : undefined; return l?.rule === 'proportional' && l.value === nPercent; },
  enabled: canFormatText,
});
const bullets = (bHandleBullets: boolean): Command => ({
  exec: (c) => toggleBullets(c, bHandleBullets),
  checked: (c) => canFormatText(c) && bulletsNumberingStatus(c) === (bHandleBullets ? 0 : 1),
  enabled: canFormatText,
});
const textDialog = (d: 'character' | 'paragraph' | 'numbullet'): Command => ({ exec: (c) => c.setDialog(d), enabled: canFormatText });
/** The line spacings of the Line Spacing button's list, in percent. */
export const LINE_SPACINGS = [100, 115, 150, 200] as const;

const PRESENTATION_COMMANDS: CommandTable<Controller> = {
  // File
  '.uno:Print': { exec: (c) => printSlides(c) },
  // Edit
  // while editing, the edit's own undo steps back through its changes, then leaves it unchanged
  '.uno:Undo': { exec: (c) => { if (!c.textEdit || c.textEdit.edit.bReadOnly) c.undo(); else if (c.textEdit.edit.undo()) c.notify(); else c.cancelTextEdit(); }, enabled: hasUndo },
  '.uno:Redo': { exec: (c) => { if (!c.textEdit || c.textEdit.edit.bReadOnly) c.redo(); else if (c.textEdit.edit.redo()) c.notify(); }, enabled: hasRedo },
  // Slide: new, duplicate, delete, rename, hide and show (DrawViewShell's SID_INSERTPAGE …)
  '.uno:InsertSlide': { exec: (c) => c.insertSlide(), enabled: onSlides },
  '.uno:InsertPage': { exec: (c) => c.insertSlide(), enabled: onSlides },
  '.uno:DuplicateSlide': { exec: (c) => c.duplicateSlide(), enabled: onSlides },
  '.uno:DeleteSlide': { exec: (c) => c.deleteSlides(), enabled: (c) => onSlides(c) && c.canDeleteSlides() },
  '.uno:RenameSlide': { exec: (c) => { c.endTextEdit(); c.setDialog('renameslide'); }, enabled: onSlides },
  // the slide's background (FuPage, SID_DISPLAY_MASTER_BACKGROUND)
  '.uno:SlideSetup': { exec: (c) => { c.endTextEdit(); c.setDialog('slidesetup'); }, enabled: notShowing },
  '.uno:SelectBackground': { exec: (c) => selectBackground(c), enabled: notShowing },
  '.uno:SaveBackground': { exec: (c) => saveBackground(c), enabled: (c) => notShowing(c) && hasBackgroundImage(c) },
  '.uno:DisplayMasterBackground': { exec: (c) => toggleMasterBackground(c), enabled: onSlides, checked: (c) => !c.isMasterView() && c.slide().IsMasterBackgroundVisible() },
  '.uno:DisplayMasterObjects': { exec: (c) => toggleMasterObjects(c), enabled: onSlides, checked: (c) => !c.isMasterView() && c.slide().IsMasterObjectsVisible() },
  // the master view (DrawViewShell::ChangeEditMode) and the slide masters
  '.uno:NormalMultiPaneGUI': { exec: (c) => c.setEditMode(EditMode.Page), enabled: notShowing, checked: (c) => !c.isMasterView() },
  '.uno:SlideMasterPage': { exec: (c) => c.setEditMode(EditMode.MasterPage), enabled: notShowing, checked: (c) => c.isMasterView() },
  '.uno:CloseMasterView': { exec: (c) => c.setEditMode(EditMode.Page), enabled: onMasters },
  '.uno:InsertMasterPage': { exec: insertMasterPage, enabled: onMasters },
  '.uno:DeleteMasterPage': { exec: deleteMasterPages, enabled: (c) => notShowing(c) && canDeleteMasterPages(c) },
  '.uno:RenameMasterPage': dialog('renamemaster', onMasters),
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
    exec: (c, args) => c.assignLayout((args?.WhatLayout ?? c.slide().GetAutoLayout()) as AutoLayout),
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
  // View > Zoom: the zoom steps from the zoom in use; Zoom Page fits the slide into the window
  '.uno:ZoomPlus': { exec: (c) => c.setZoom(c.viewZoom() * 1.2) },
  '.uno:ZoomMinus': { exec: (c) => c.setZoom(c.viewZoom() / 1.2) },
  '.uno:ZoomPage': { exec: (c) => c.zoomPage(), checked: (c) => c.zoomFit },
  // View > Slide Pane
  '.uno:LeftPaneImpress': { exec: (c) => { c.slidePane = !c.slidePane; c.notify(); }, checked: (c) => c.slidePane },
  // View > Animation (the Animation pane), and Format's (and the context menu's) Animation, which shows it
  '.uno:CustomAnimation': { exec: (c) => { c.animationPane = !c.animationPane; if (c.animationPane) c.transitionPane = false; c.notify(); }, checked: (c) => c.animationPane },
  '.uno:AnimationEffects': { exec: (c) => { c.animationPane = true; c.transitionPane = false; c.notify(); }, enabled: onSlides },
  // Slide > Slide Transition (the Slide Transition pane)
  '.uno:SlideChangeWindow': { exec: (c) => { c.transitionPane = !c.transitionPane; if (c.transitionPane) c.animationPane = false; c.notify(); }, checked: (c) => c.transitionPane, enabled: onSlides },
  // Insert > Image, Text Box and the shapes; the select tool
  '.uno:InsertGraphic': { exec: (c) => insertImageFromDisk(c), enabled: notShowing },
  '.uno:Text': drawTool('text'),
  '.uno:Line': drawTool('line'),
  '.uno:Rect': drawTool('rectangle'),
  '.uno:Ellipse': drawTool('ellipse'),
  '.uno:SelectObject': { exec: (c) => c.setDrawTool(null), checked: (c) => !c.drawTool, enabled: notShowing },
  // Edit: the marked objects or the edited text
  '.uno:SelectAll': {
    exec: (c) => { if (c.textEdit) { c.textEdit.edit.selectAll(); c.notify(); } else { c.view.MarkAllObj(); c.notify(); } },
    enabled: notShowing,
  },
  '.uno:Delete': { exec: (c) => { c.view.DeleteMarked(); done(c); }, enabled: marked },
  // Clipboard from the menus (the keys stay native)
  '.uno:Cut': { exec: (c) => copyCommand(c, true), enabled: marked },
  '.uno:Copy': { exec: (c) => copyCommand(c, false), enabled: marked },
  '.uno:Paste': { exec: (c) => pasteCommand(c), enabled: (c) => notShowing(c) && !c.textEdit },
  // Format > Arrange, Flip, Image > Original Size
  '.uno:BringToFront': order((c) => c.view.PutMarkedToTop(), (c) => c.view.IsToTopPossible()),
  '.uno:Forward': order((c) => c.view.MovMarkedToTop(), (c) => c.view.IsToTopPossible()),
  '.uno:Backward': order((c) => c.view.MovMarkedToBtm(), (c) => c.view.IsToBtmPossible()),
  '.uno:SendToBack': order((c) => c.view.PutMarkedToBtm(), (c) => c.view.IsToBtmPossible()),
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
  // the drawing object bar's line and fill controls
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
  // Edit > Find and Find and Replace: the bar for both
  '.uno:SearchDialog': { exec: (c) => c.setDialog('find'), enabled: notShowing },
  'vnd.sun.star.findbar:FocusToFindbar': { exec: (c) => c.setDialog('find'), enabled: notShowing },
  '.uno:SetDefault': { exec: clearDirectFormatting, enabled: canFormatText },
  '.uno:LeftPara': adjust(SvxAdjust.Left),
  '.uno:CenterPara': adjust(SvxAdjust.Center),
  '.uno:RightPara': adjust(SvxAdjust.Right),
  '.uno:JustifyPara': adjust(SvxAdjust.Block),
  ...shapeAttributeCommands<Controller>({
    marked: (c) => (c.textEdit || c.slideShow ? [] : c.view.GetMarkedObjectList()),
    change: (c, f) => { c.view.SetAttrToMarked(f); done(c); },
  }),
  // Format > Bullets and Numbering's Promote and Demote (OutlineLeft, OutlineRight) while an outline is edited
  '.uno:OutlineLeft': { exec: (c) => changeLevel(c, -1), enabled: editingOutline },
  '.uno:OutlineRight': { exec: (c) => changeLevel(c, 1), enabled: editingOutline },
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
    enabled: notShowing,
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
