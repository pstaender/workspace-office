// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/strings.hrc partial
// @upstream sd/inc/strings.hxx faithful
// @upstream sd/inc/glob.hxx partial
// The strings of sd the ported code uses (the en-US texts; SdResId translates them) and the style
// names that are never translated (strings.hxx), and the layout name separator (glob.hxx).

export const STR_INSERTPAGE = 'Insert Slide';
export const STR_UNDO_DELETEPAGES = 'Delete slides';
export const STR_UNDO_INSERTPAGES = 'Insert slides';
export const STR_UNDO_MOVEPAGES = 'Move slides';
export const STR_PAGE = 'Slide';
export const STR_PAGE_NAME = 'Page';
export const STR_SLIDE_NAME = 'Slide';
export const STR_NOTES = '(Notes)';
export const STR_HANDOUT = 'Handouts';
export const STR_PRESOBJ_MPTITLE = 'Click to edit the title text format';
export const STR_PRESOBJ_MPOUTLINE = 'Click to edit the outline text format';
export const STR_PRESOBJ_MPOUTLLAYER2 = 'Second Outline Level';
export const STR_PRESOBJ_MPOUTLLAYER3 = 'Third Outline Level';
export const STR_PRESOBJ_MPOUTLLAYER4 = 'Fourth Outline Level';
export const STR_PRESOBJ_MPOUTLLAYER5 = 'Fifth Outline Level';
export const STR_PRESOBJ_MPOUTLLAYER6 = 'Sixth Outline Level';
export const STR_PRESOBJ_MPOUTLLAYER7 = 'Seventh Outline Level';
export const STR_PRESOBJ_MPNOTESTITLE = 'Click to move the slide';
export const STR_PRESOBJ_MPNOTESTEXT = 'Click to edit the notes format';
export const STR_PRESOBJ_TITLE = 'Click to add Title';
export const STR_PRESOBJ_OUTLINE = 'Click to add Text';
export const STR_PRESOBJ_TEXT = 'Click to add Text';
export const STR_PRESOBJ_NOTESTEXT = 'Click to add Notes';
export const STR_PRESOBJ_GRAPHIC = 'Double-click to add an Image';
export const STR_PRESOBJ_OBJECT = 'Double-click to add an Object';
export const STR_PRESOBJ_CHART = 'Double-click to add a Chart';
export const STR_PRESOBJ_ORGCHART = 'Double-click to add an Organization Chart';
export const STR_PRESOBJ_TABLE = 'Double-click to add a Spreadsheet';
export const STR_LAYOUT_DEFAULT_NAME = 'Default';
export const STR_SLIDE_SORTER_MODE = 'Slide Sorter';
export const STR_NORMAL_MODE = 'Normal';
export const STR_SLIDE_MASTER_MODE = 'Master Slide';
export const STR_OUTLINE_MODE = 'Outline';
export const STR_NOTES_MODE = 'Notes';
export const STR_NOTES_MASTER_MODE = 'Master Notes';
export const STR_MASTERSLIDE_LABEL = 'Master Slide:';
export const STR_LEFT_PANE_IMPRESS_TITLE_MASTER = 'Master Slides';
export const STR_AVAILABLE_MASTERSLIDE = 'Available Master Slides';
export const STR_TITLE_RENAMEMASTERSLIDE = 'Rename Master Slide';
export const STR_UNDO_SET_PRESLAYOUT = 'Apply presentation layout';
export const STR_UNDO_CHANGE_PRES_OBJECT = "Modify presentation object '$'";
export const STR_PSEUDOSHEET_TITLE = 'Title';
export const STR_PSEUDOSHEET_OUTLINE = 'Outline';
export const STR_PSEUDOSHEET_NOTES = 'Notes';
export const STR_FIELD_PLACEHOLDER_HEADER = '<header>';
export const STR_FIELD_PLACEHOLDER_FOOTER = '<footer>';
export const STR_FIELD_PLACEHOLDER_DATETIME = '<date/time>';
export const STR_FIELD_PLACEHOLDER_NUMBER = '<number>';
export const STR_FIELD_PLACEHOLDER_COUNT = '<count>';
export const STR_FIELD_PLACEHOLDER_SLIDENAME = '<slide-name>';
/** headerfooterdialog.ui and masterlayoutdlg.ui: the dialogs' titles, their undo actions' names */
export const STR_HEADER_AND_FOOTER = 'Header and Footer';
export const STR_MASTER_ELEMENTS = 'Master Elements';

export const STR_AUTOLAYOUT_NONE = 'Blank Slide';
export const STR_AUTOLAYOUT_ONLY_TITLE = 'Title Only';
export const STR_AUTOLAYOUT_ONLY_TEXT = 'Centered Text';
export const STR_AUTOLAYOUT_TITLE = 'Title and Subtitle';
export const STR_AUTOLAYOUT_CONTENT = 'One Box';
export const STR_AUTOLAYOUT_2CONTENT = 'Two Boxes';
export const STR_AUTOLAYOUT_CONTENT_2CONTENT = 'Three Boxes (1 Left, 2 Right)';
export const STR_AUTOLAYOUT_2CONTENT_CONTENT = 'Three Boxes (2 Left, 1 Right)';
export const STR_AUTOLAYOUT_2CONTENT_OVER_CONTENT = 'Three Boxes (2 on Top over 1)';
export const STR_AUTOLAYOUT_CONTENT_OVER_CONTENT = 'Two Boxes (1 over 1)';
export const STR_AUTOLAYOUT_4CONTENT = 'Four Boxes';
export const STR_AUTOLAYOUT_6CONTENT = 'Six Boxes';
export const STR_AL_TITLE_VERT_OUTLINE = 'Title, Vertical Text';
export const STR_AL_TITLE_VERT_OUTLINE_CLIPART = 'Title, Two Vertical Boxes';
export const STR_AL_VERT_TITLE_TEXT_CHART = 'Vertical Title, Text, Chart';
export const STR_AL_VERT_TITLE_VERT_OUTLINE = 'Vertical Title, Vertical Text';

/* do not translate */
export const STR_LAYOUT_TITLE = 'Titel';
export const STR_LAYOUT_OUTLINE = 'Gliederung';
export const STR_LAYOUT_BACKGROUND = 'Hintergrund';
export const STR_LAYOUT_BACKGROUNDOBJECTS = 'Hintergrundobjekte';
export const STR_LAYOUT_NOTES = 'Notizen';
export const STR_LAYOUT_SUBTITLE = 'Untertitel';

/** glob.hxx: the separator of a master page's name and its styles' names. */
export const SD_LT_SEPARATOR = '~LT~';
export const STR_UNDO_MODIFY_PAGE = 'Slide layout';
export const STR_UNDO_ANIMATION = 'Animation parameters';
export const STR_UNDO_SLIDE_PARAMS = 'Slide parameter';
export const STR_SET_BACKGROUND_PICTURE = 'Set Background Image';
export const STR_UNDO_CHANGE_TITLE_AND_LAYOUT = 'Modify title and outline';
export const STR_UNDO_HIDE_SLIDE = 'Hide slide';
export const STR_UNDO_SHOW_SLIDE = 'Show slide';
export const STR_TITLE_RENAMESLIDE = 'Rename Slide';
export const STR_DESC_RENAMESLIDE = 'Name';
export const STR_WARN_PAGE_EXISTS = 'The slide name already exists or is invalid. Please enter another name.';
export const STR_PRES_PAUSE = 'Pause...';
export const STR_UNDO_CHANGE_PAGEFORMAT = 'Modify page format';
export const STR_UNDO_EXPAND_PAGE = 'Expand Slide';
export const STR_UNDO_SUMMARY_PAGE = 'Table of Contents Slide';
export const STR_NEW_CUSTOMSHOW = 'New Custom Slide Show';
export const STR_COPY_CUSTOMSHOW = 'Copy ';
export const STR_WARN_NAME_DUPLICATE = 'The name chosen already exists. \nPlease enter another name.';
export const STR_PRES_SOFTEND = 'Click to exit presentation...';
export const STR_GOTO_SLIDE_DLG_TITLE = 'Go to Slide';
export const STR_NAVIGATOR_SHAPE_BASE_NAME = 'Shape %1';
export const STR_NAVIGATOR_CUSTOMSHAPE = 'Custom Shape';

/** svx/strings.hrc */
export const STR_ObjNameSingulLINE = 'Line';
export const STR_ObjNameSingulGRAF = 'Image';
export const STR_ObjNameSingulCUSTOMSHAPE = 'Shape';
export const STR_ObjNameSingulGRUP = 'Group object';
export const STR_ObjNameSingulTable = 'Table';
export const STR_ObjNameSingulCHART = 'Chart';
export const STR_UndoObjSetText = 'Edit text of %1';
export const STR_ObjNameSingulTEXT = 'Text Frame';
export const STR_ObjNameSingulTITLETEXT = 'Title text';
export const STR_ObjNameSingulOUTLINETEXT = 'Outline Text';
