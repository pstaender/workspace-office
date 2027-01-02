# Workspace Office

Workspace Office is a browser-native port of LibreOffice, as a suite of apps: Writer, Calc, and
Presentation (LibreOffice Impress), whose migration has started.
It runs entirely in the browser. There is no server: the document model, layout and file filters are TypeScript translated from the LibreOffice C++ sources,
and text is painted on a `<canvas>`. The only WebAssembly is Hunspell, LibreOffice's spell checker,
which loads with the first spelling dictionary. Grammar checking is LanguageTool, ported from Java to
TypeScript as well (`src/languagetool/`), running in a Web Worker.

Version **26.1**, based on **LibreOffice 26.2.7.3** (`08dfbf04dcac895fc3a8d30dbf5a00de1b9dda5e`).

## Status: early vertical slice

This is a working editor, but **not yet feature-equivalent to desktop Writer**. Run
`npm run upstream:report` for current numbers. At the time of writing:

- 289 of the 706 commands in Writer's menu work. The rest are shown greyed out.
- About 1.7 million lines of upstream C++ are in scope. 371 upstream files have a TypeScript
  counterpart, and most of those are deliberately *reduced* translations covering part of the file.

| Works today | Not ported yet |
| --- | --- |
| Typing, IME input, selection, clipboard (plain text, pasted images, and selected objects: images, formulas, shapes, frames), undo/redo | Of drawing shapes: grouping, connectors, callouts and dimension lines drawn with the mouse, editing a shape's points, dashed lines, Fontwork and 3D |
| Paragraph and character formatting (with small capitals, shadow, outline, overline, Change Case), tab stops, borders, clone formatting; automatic hyphenation (Format > Paragraph and paragraph styles, with LibreOffice's hyphenation patterns of 107 locales downloaded on demand; also in ODT, DOCX and Word 97-2003) | Tables of figures, tables and objects; indexes from additional paragraph styles, per chapter, or with a concordance file; the Entries and Styles pages of the index dialog (an index's entry pattern); indexes in DOCX other than a table of contents |
| Paragraph and character styles: apply, edit, new and update from selection | Fields other than page number, page count, date, time, number ranges, cross-references, document information, statistics and variables; date and time formats of fields; the Fields dialog's Functions and Database pages; a number range's chapter level |
| Heading Numbering (Tools; in ODT, and in DOCX as the headings' lists), bullets and numbering with levels, restarts, the pool list styles, moving items with sub-items, the Bullets and Numbering dialog; number types such as 1st, One, First, 01, ①, Greek, Cyrillic and CJK counting | Heading Numbering's Position page and saved formats, heading styles other than Heading 1 to 10, list style editing, image bullets; number names only in English, German and Chinese |
| Tables: insert, rows, columns, cell selection, merging and splitting cells and tables, sizes (also by dragging borders), Table Properties, AutoFormat styles, sorting (Tools > Sort also sorts paragraphs), converting text, number formats and recognition, formulas and AutoSum, rows across pages, captions | Captions of objects anchored as characters |
| Headers and footers (on or off per page style or for all of them, the header/footer button on the page with its menu, borders and background), the page number wizard, footnotes and endnotes (numbered, or with a mark of their own: Insert > Footnote or Endnote, Edit > Footnote or Endnote; also in ODT, DOCX and HTML) and their settings (Tools > Footnotes and Endnotes: number type, start, text before and after, per chapter), line numbering (Tools > Line Numbering; also in ODT and DOCX), comments, tables of contents (from headings and index entries; their entries link to the headings), alphabetical indexes (keys, combined entries with f./ff. or ranges, alphabetical delimiters, main entries), user-defined indexes and bibliographies, made and edited with the Table of Contents, Index or Bibliography dialog (also in ODT); the bibliography database (Tools > Bibliography Database, LibreOffice's sample at first, kept in the browser), index entries (Insert and Edit Index Entry, for the table of contents, the alphabetical index and user-defined indexes; also in ODT, and in DOCX as XE and TC fields), citations (Insert and Edit Citation with the bibliography database's or the document's entries, numbered or by short name; also in ODT, and in DOCX as CITATION), bookmarks (the Bookmark dialog: insert, go to, delete, rename, edit their text) and links into the document, cross-references (to reference marks, headings, numbered paragraphs, bookmarks, notes and captions; a click on one goes to its target as on a hyperlink), protecting fields and bookmarks (Tools > Protect Document), document information fields (title, subject, keywords, comments, author, dates, custom properties; fixed or updated) and statistics fields (pages in a numbering range, words, characters, paragraphs, tables, images, objects), variables (set and show variables, formulas, input fields with their dialog, number ranges with formulas, page variables, user fields; also in headers and footers, and in ODT and DOCX), the Fields dialog | Tools > Language > Hyphenation (hyphenating interactively), thesaurus; hidden bookmarks and their conditions; of a header's or footer's format: left and right margins, a fixed height (AutoFit off), line styles other than solid, shadows and backgrounds other than a colour |
| Images and text frames anchored to page, paragraph or character, with text wrap; image mode, transparency and colour adjustments; captions of images, frames, formulas and shapes; text boxes and vertical text; drawing shapes (Insert > Shape and the Drawing toolbar of the standard bar's Show Draw Functions: the preset shapes, lines with arrowheads, polygons, curves and freeform lines, arcs, pies and circle segments; their line, line ends, fill and rotation in the Drawing Object Properties bar and dialog; also in ODT and DOCX); signature lines (not signing) | Tracked paragraph formatting changes |
| Sections and columns (balanced), page styles with follow styles and renumbering, Insert > Content from Document (ODT, DOCX, Word 97-2003, HTML, Markdown and text files, with their footnotes, comments, bookmarks, objects and missing styles); hidden text (Format > Character, shown with formatting marks; also in ODT, DOCX, Word 97-2003 and HTML); drop caps (Format > Paragraph and paragraph styles; also in ODT and from DOCX) | Of the footnote settings: numbering per page (counted per document), footnotes at the end of the document, continuation notices, the styles; the paragraph dialog's line numbering options (a file's are kept); hidden paragraphs (fields and conditions), drop caps in DOCX and Word 97-2003 export, the Drop Caps preview and its replacement text |
| Track changes: record, show, accept, reject, manage, also of character formatting (rejecting restores the formatting before, also from DOCX); Compare Document, Merge Document | RTF export |
| The user interface in LibreOffice's 122 languages (Tools > Options > Languages; by default the browser's): menus, toolbars and the ribbon from LibreOffice's translations, the web version's own texts in English, German, French and Spanish and, for other languages, where LibreOffice has the same text | Text the document model makes (style names, undo descriptions, Calc's function names and messages, field names) is in English; right-to-left languages are not mirrored |
| Spell checking in 152 languages, dictionaries downloaded on demand; spelling and grammar checking with LanguageTool (Tools > Options > LanguageTool) in the browser for English and German, or on a LanguageTool server for its languages | Vertical text, Asian layout |
| Right-to-left and mixed-direction text | Encrypted Word 97-2003 (.doc) files; the password to modify (open read-only) |
| Line breaking, justification, line spacing, pagination with widows, orphans, keep-with-next | |
| Find and replace, word count, zoom (also by pinching), View > Full Screen (also in Calc), page setup, context menus, Help > Search Commands (Ctrl+/ or Shift+Esc) | |
| The Navigator (F5): headings, tables, frames, images, objects, bookmarks, sections, hyperlinks, indexes, comments, fields, footnotes and endnotes; Navigate By with Previous and Next; Go to Page; promoting, demoting and moving headings with their text | Dragging headings, the Navigator's context menu and its buttons for content other than headings, headings in frames, headers and footers, the global document view |
| View > Paper View and Screen View (LibreOffice's Normal and Web view), rulers (page margins, paragraph indents and tab stops, dragged as in Writer; vertical ruler with the top and bottom margins), Grid and Helplines (display grid, snap to grid, helplines while moving) | Table columns and text columns on the rulers, the rulers' context menus, Screen View saved with the document, the grid's options under Tools > Options |
| Icon themes: Fluent UI System Icons (outline, the default, or colour), Colibre, Keyline Icons, Material Line Icons (Tools > Options > View) | Other LibreOffice icon themes |
| A ribbon (Writer's tabbed notebookbar with contextual tabs, the default) or the classic menus and toolbars, chosen under Menu | The other notebookbar variants, customising toolbars |
| Document properties (title, subject, keywords, dates, revision, editing time, custom properties of every type, statistics) in ODT and DOCX, Graphic Size Check | The CMIS, Security and Font pages of File > Properties |
| ODT, DOCX, HTML, Markdown and TXT open and save, printing (and PDF through the print dialog), autosave (File > Autosave), offline PWA | A document's theme (its colours are in the colour window, and kept in ODT) in DOCX files, links to theme colours, Format > Theme |
| Documents with a password: ODT (every encryption LibreOffice and OpenOffice.org wrote, including LibreOffice 24.2's AES-GCM with Argon2id) and DOCX (Office 2007's Standard and Office 2010 and later's Agile encryption) open after asking for the password; a password is set in File > Properties (Change Password) or with Download As's Save with password, and the copy stored in the browser is encrypted too (also ODS and XLSX in Calc) | |
| File > Versions: versions stored in the ODT as LibreOffice does (save with a comment, show, open, delete, save on closing); with autosave, Save makes a version (see DIFFERENCES.md) | Comparing versions |
| Templates: the template manager (categories, search, thumbnails, open, edit, default template for new documents, rename, move, import, export), Save as Template, Edit Template, Load Styles from Template, and LibreOffice's own Writer templates | Frame styles; Load Styles does not bring the content of page styles' headers and footers; the query to update a document's styles from its changed template |
| Word 6.0, 95 and 97-2003 (.doc, .dot) open: text, styles, character and paragraph formatting, tables (nested too), lists, headers and footers, page size and margins, pictures, floating objects and text boxes, footnotes and endnotes, comments, tracked changes, hyperlinks, tables of contents and form fields (text, check boxes, drop-downs; a click toggles a check box) | In .doc files: editing a text form field's text in place or choosing a drop-down entry; fields other than page numbers, page counts, sequences, links, tables of contents and form fields (their last result is kept as text), arcs and freeforms, OLE objects, Word 6 drawn objects; Word 2.0 and older |
| Formulas (LibreOffice Math): the formula language, layout, the formula editor, Word equations and ODT formula objects | The visual formula editor, user symbols, formulas anchored other than as character |

**Calc** (at `calc/`) is the second app: a spreadsheet view on the ported core (`src/lo/sc`: the
document model, the formula compiler and interpreter with most built-in functions, recalculation,
and the document functions with undo). Working: the grid painted on a canvas from the ported
`ScViewData`, `ScDocument::FillInfo` and `ScOutputData` (backgrounds, grid, borders, text alignment,
overflow into empty neighbours and clipping, wrapped and multi-line text, rotated, vertical and stacked text, shrink to fit, number format colours,
`###` for numbers that do not fit, merged cells), column and row headers with resizing by dragging
and double-click for the optimal size, sheet tabs (insert, delete, rename, move/copy by dragging or
dialog, tab colour, hide/show, insert at end, from a file, go to sheet, right-to-left), Fill Sheets, Fill
Series, random numbers, frozen panes, zoom; selection and navigation (Shift and Ctrl
selections, whole rows and columns, Ctrl+arrows to data edges, Home/End, Page Up/Down, Ctrl+Page
Up/Down, Enter and Tab as the input options say, the Name Box); ODS (with its view settings), OTS, flat FODS and CSV open and save (text files through the Text Import dialog: character set, separators, fixed widths, column types), autosave and versions as in Writer;
cell input in the cell and the formula
bar (formula references in colour, pointing at cells to insert references, function name completion
with each function's syntax and description, and argument tips with the current argument's description, in the cell and the formula bar, AutoInput, AutoSum and the sum menu, F4 for absolute references); clipboard (text
and HTML tables, text with more than one line through the Text Import dialog; within the app with formulas and formats), Paste Special basics; insert and delete
cells, rows and columns; fill down/right/up/left and the AutoFill handle; merging; formatting from the
toolbar, ribbon and Format Cells dialog (numbers, font, effects, alignment, borders, background); cell
styles; sort; find and replace; the status bar's selection functions; database ranges (Define and
Select Range; Excel's tables open as named database ranges, and structured references to them such as
`Table1[[#This Row],[Price]]` are calculated), AutoFilter with its popup (sort, search, values, Top 10, empty and not empty, Standard
Filter; in ODS and XLSX), the Standard Filter dialog, Advanced Filter with its criteria in cells, Reset Filter and the filtered records in the status bar;
subtotals; pivot tables (Insert or Edit with the layout dialog and its field dialogs with their options (sort, layout, top or bottom items, hidden items), on a new sheet or in place, Refresh, Delete, Filter, the field buttons' popup to filter and sort members, GETPIVOTDATA, with undo; in ODS and XLSX); Group and Outline (Group, Ungroup, AutoOutline, Remove Outline, Show and Hide Details, the outline
bars with their level and +/− buttons; in ODS and XLSX); validity (the dialog, the list, input help and error alerts; in ODS and XLSX); comments (insert, edit, show
and hide one or all, delete, the comment marks and the caption under the mouse, with undo, in ODS
and XLSX); named ranges and expressions (Manage, Define, Insert with Paste All, Create from
labels, global and sheet-local names, with undo, in ODS and XLSX); conditional formatting with cell value, formula and date conditions, colour scales, data bars and icon sets (Format > Conditional; painted on screen, in print and in the PDF export; in ODS and XLSX); cell and page styles (Styles > Manage Styles: make, edit, rename, delete, apply; also from the selection and in Conditional Formatting); the Analysis and Date add-in functions; Tools > Options pages
(General, View, Calculate, Formula) and Excel keyboard templates; printing (the browser's print dialog
with the pages as SVG) and PDF export, with Format > Page Style (paper, margins, centring, scaling and
fitting to pages, page order, headers and footers with their fields, grid and headers), print ranges and
repeated rows and columns, manual page breaks and View > Page Break, where breaks and print ranges can be dragged; File > Print Preview, where margins and column widths can be; View > Value Highlighting,
Data > Calculate > Formula to Value, Data > Text to Columns, Edit > Select > Select Visible Rows and Columns, Tools > Goal Seek;
Tools > Detective (tracing precedents, dependents and errors, marking invalid data), kept in ODS, selecting precedents
and dependents (Ctrl+[ and Ctrl+]) and following an arrow by double-click; Data > Refresh Range; page breaks in the normal view; Data > Consolidate (by position or labels, linked to the source
data if wanted; its settings kept in ODS) and Data > Duplicates (removing or selecting repeated rows or columns);
Data > Multiple Operations (a formula for a series of values of one or two of its cells), in ODS, and read from and written to Excel's data tables;
the Function Wizard (Insert > Function and the fx button: categories, last used functions and favourites,
search, the arguments with their results, nested functions, the structure tree, array formulas);
array formulas (Ctrl+Shift+Enter);
sheet and document protection (Tools > Protect Sheet with its password and options, Protect
Spreadsheet Structure, Format Cells > Cell Protection and the Cell Protection toggle, Edit > Select >
Select Unprotected Cells; protected cells refuse editing, the cursor skips cells the options do not
allow selecting, hidden formulas stay out of the formula bar; in ODS and XLSX);
spelling (automatic spell checking with the misspelled words marked in the cells and their suggestions on a
right-click, Tools > Spelling through the sheet or the selection), with Writer's dictionaries and user dictionary;
rich text in cells (bold, italic, underline, strikeout, colour, font, size, superscript and subscript for part of the
text, kept when the text is edited) and hyperlinks (Insert > Hyperlink, edit, remove, copy and open them, Ctrl+click,
links to cells and named ranges), in ODS and XLSX;
images and drawing objects (Insert > Image, the basic, arrow, symbol, star, callout and flowchart shapes, lines;
moving and resizing them with the mouse or the arrow keys, anchoring to the page, the cell or the cell resizing with it,
arrange, flip, the background layer, line and fill colour, line width and style; cell anchored objects follow inserted
and deleted rows and columns), shown, printed and exported as PDF, in ODS and XLSX;
charts (Insert > Chart with the data area around the cursor and its headers detected, column, bar, pie, donut, area,
line and XY charts with their stacked variants, titles, legend, grids and data labels; a dialog to edit them on a
double-click; they follow their cells, also when rows and columns are inserted or deleted), shown, printed and
exported as PDF, in ODS and XLSX;
the Navigator (F5): sheets, range names, database ranges, images, charts, comments and drawing objects to go to, the
column and row to go to, Data Range, Start and End.

| Calc: not ported yet | |
| --- | --- |
| Protection | the Retype Password dialog: a sheet protected in Excel with a SHA-512 password keeps its password in XLSX, but is saved to ODS (also the copy kept in the browser) protected without a password; Excel's protected ranges with their own passwords do not move when rows or columns are inserted |
| Files | the Text Import dialog for Insert Sheet from File (a text file is read with its separators detected); printing notes pages, the PDF export's options and embedded fonts; in XLSX, content the model lacks (table styles, pivot table field groups, calculated fields, label and value filters other than top 10 and formatting, macros) is reported and left out; the theme's colours are read but not written; a pivot table's filter on its source data, grand totals switched off, the displayed value of data fields (% of row, ...) and items without data are not written to XLSX |
| Cells | Slanted borders and backgrounds of cells with rotated text (they stay upright), Asian vertical text, Format > Character for part of a cell's text; moving, resizing and formatting comment captions; in validity, macros on errors; in conditional formatting, the easy-condition submenu, the style preview and the presets of the sidebar |
| Data | Pivot tables from a database or an external source (Select Source offers the selection and named ranges), field groups (Group and Show Details), in the table the compact layout's multi-field popup, the expand/collapse buttons and dragging fields, the table styles of pivot tables in XLSX, the output of a filter elsewhere keeping the formats and sizing the range, import settings of database ranges in ODS |
| Sheet | Define Label Range (and labels in formulas), Insert External Data, Sheet Events (macros); Insert Sheet from File cannot link the sheets to the file; Fill Sheets without its operations and Skip empty cells |
| View | The sidebar; the Navigator's linked areas, scenarios, list of open documents and dragging its entries into the sheet; the Function Wizard's similarity search, its Help button and selecting references in the sheet while it is open |
| Excel's data tables | Multiple Operations Excel has no data table for (the formula is not directly above or left of the results, in the corner with two variables, or is on another sheet) are written to XLSX as `TABLE(…)` formulas, as LibreOffice does, which Excel does not know |
| Charts | The chart edit mode with its element dialogs (fonts, colours, axis scales, number formats, positions), 3D, net, stock and bubble charts, combined chart types and secondary axes (a file's are shown as one type on one axis and reported), trend lines, error bars, data tables, the chart types new in Excel 2016; charts in Writer |
| Drawing objects | Text editing in shapes (their text is shown, kept and saved), groups, text boxes, form controls, OLE objects other than charts, cropped or turned images (reported as lost when a file has them), rotating with the mouse, the Position and Size dialog, the sidebar's properties; in XLSX, rich text in shapes |
| Formula options | Other separators than Calc's own (the formula syntax can be chosen) |
| Spelling | Spell checking while a cell is edited (the browser's own applies there), Tools > Thesaurus, Hangul/Hanja and Chinese conversion, the cell language in the status bar |

**Presentation** (at `presentation/`) is the third app, LibreOffice Impress, whose migration has just
started: the ported core (`src/lo/sd`: `SdDrawDocument` and `SdPage` with the presentation objects,
the AutoLayouts and their geometry, the presentation styles, undo) and a first shell. Working: a new
presentation with its title slide (16:9); the slide pane (thumbnails, Ctrl and Shift selection,
dragging slides to another place, its context menu); Slide > New Slide (Ctrl+M), Duplicate, Delete,
Rename, Hide and Show Slide, the Move and Navigate submenus and Go to Slide; Slide > Layout with
Impress's layouts (Blank, Title Only, Centered Text, Title and Subtitle, Title and Content, Two
Content, and the others of the menu); the placeholders' text edited in place on the canvas, as in Writer and Calc (caret and selection
by mouse and keyboard, words, lines, the clipboard, input methods, the edit's own undo), with the
outline's levels (Tab, Shift+Tab, Promote and Demote) and their bullets, autofit shrinking the
outline; drawing objects (`src/presentation/drawing.ts` on svx's `SdrEditView`): images inserted from a
file, pasted or dropped, shapes of every Impress shape menu and toolbox, lines and text boxes drawn with
the mouse, selected (by clicking, Tab, a rectangle dragged around them, Select All), moved with the
mouse or the arrow keys, resized at their handles, deleted, copied and pasted, arranged (Bring to
Front, Forward, Backward, Send to Back), aligned and distributed, flipped, protected, an image set to
its original size, turned and slanted with the mouse (a click on a selected object shows the rotation
handles and the pivot; Shift turns in steps of 15 degrees), images cropped with the mouse or in
the Crop dialog, their line and fill set from the drawing object bar and in the Line and Area dialogs
(dashes, widths, transparency, arrows and their widths, corners and caps; colour, gradient, image,
pattern and hatch fills, shadows with blur, transparency and transparency gradients), the Position
and Size (position, size, rotation, slant, corner radius, protection) and Text dialogs, Name and Alt Text,
the same attributes on the placeholders, and the text of shapes and text boxes edited
as the placeholders' is; groups (Format > Group: Group, Ungroup, Enter and Exit Group, moved, resized,
flipped, turned, slanted, given a line and fill, aligned and distributed as one; `src/lo/svx/source/svdraw/svdogrp.ts`); tables (Insert > Table, `src/presentation/tables.ts` on
`src/lo/svx/source/table`: cell text edited in place with Tab going through the cells and with all the text features below, cells, rows and columns
selected and deleted or inserted, cells merged and split, column widths and row heights dragged, the table designs,
borders, backgrounds and padding, optimal and equal sizes); charts (Insert > Chart, a double click edits one:
its type, data table, title, legend and labels; `src/presentation/charts.ts`, the chart model, its painting and the dialog
shared with Calc); custom animations (View > Animation, the Animation pane: effects of
Impress's Entrance, Emphasis, Exit, Motion Paths and Misc categories added to the marked objects,
their effect, direction, start, duration and delay changed, removed and reordered, previewed in the
pane; `src/lo/sd/source/core/CustomAnimation*.ts`, `src/lo/animations`); slide transitions (Slide >
Slide Transition, the Slide Transition pane: Impress's transitions and their variants, the duration,
advancing on a click or automatically after a time, Apply Transition to All Slides, a preview;
`src/lo/slideshow/source/engine/transitions`); character and paragraph formatting of the text of
placeholders, text boxes and shapes (the Text Formatting bar while editing, the Format menu and
the shortcuts, on the edit's selection or the marked objects' text: font, size, Grow and Shrink,
bold, italic, underline, strikeout, colour, left, centred, right and justified, Clear Direct
Formatting; superscript and subscript, shadow, outline font, small capitals, highlighting, character
spacing, Change Case; line spacing (proportional, fixed, at least, leading), the spacing above and
below, indents and tab stops; the Format > Character and Paragraph dialogs; `src/lo/editeng`); bulleted
and numbered lists in all these texts with the Bullets and Numbering dialog; hyperlinks (Insert >
Hyperlink: to the web, or to a slide as `#Slide 2`; opened in the edit view and the slide show); Find
and Replace through all slides and their notes; the views of the View menu and the tabs above the edit
view: Outline (the titles and outlines of all slides as one text, `src/presentation/outlineedit.ts`:
Enter in a title makes a slide, Tab and Shift+Tab change the level, Move Up and Down, formatting),
Notes (the notes page with its slide and the notes text), Slide Sorter (the slides in rows: selecting
with the mouse, the keyboard and a rubber band, dragging to move or with Ctrl to copy, Cut, Copy and
Paste of slides, also in the slide pane) and Master Notes; slide masters (View > Master Slide, `src/presentation/masterview.ts`:
the slide pane lists them; New, Rename and Delete Master, Master Elements, their text styles
edited through the placeholders, their objects with the drawing tools, their backgrounds; Slide >
Change Slide Master assigns one to the selected slides; Master Objects and Master Background show or hide
them on a slide), whose shapes, pictures, date, footer and slide number are shown behind the slides
everywhere; Insert > Header and Footer and Insert > Field (date, time, slide number, title and count,
author, file name); undo and redo; the slide show from the first or the current slide (F5, Shift+F5) in full screen,
skipping hidden slides, playing the animations click by click (`src/lo/slideshow`: their timing,
the shapes' and paragraphs' visibility, position, size, rotation, opacity, colours and the
transition filters' wipes), the slides' transitions (wipes, fades, cuts, push, cover, uncover, comb, random)
and their automatic advance; Slide Show Settings (the range, in a window, looping with a pause, no automatic
change, clicks, the mouse pointer), Rehearse Timings and custom slide shows, in ODP and PowerPoint files; the slides' size, orientation and margins
(Slide Properties, their objects scaled along); Summary Slide and Expand Slide; Slide > Insert Slide from File (from ODP and PowerPoint files); the objects' order (also In Front of Object, Behind Object and Reverse); printing the slides, or from the Notes view the notes pages; zoom; the Navigator (Ctrl+Shift+F5): the slides with
their objects and groups to go to, First, Previous, Next and Last Slide, all or only the named shapes, in either order; ODP and OTP open and save (slides, their names,
layouts, hidden state, the placeholders' text and paragraph levels, the slide size, the presentation
styles, notes text and the text's formatting, the drawing objects with their pictures, the groups, tables and charts, the animations, the transitions, the slide masters with their styles, objects, backgrounds, fields and the header and footer declarations), autosave and versions as in Writer; PowerPoint presentations (PPTX, PPTM, PPSX,
and the templates POTX and POTM) open as copies kept as ODP (`src/lo/oox/source/ppt`: the slides
with their layouts, the placeholders' text, its formatting, lists, links and levels where the slide, its layout or master place
them, every layout of every slide master as a master of its own with its text styles, the theme's fonts and colours, its shapes, pictures, date, footer and slide number, the notes, hidden
slides, pictures, shapes, connectors (as lines) and text boxes, groups, tables, charts, the animations, the transitions and their advance times, the backgrounds (colour, gradient and picture), the slide size and the document properties; what is left out is listed when the file opens),
and Download As writes PowerPoint (.pptx) with the same content (`src/lo/sd/source/filter/eppt`).

| Presentation: not ported yet | |
| --- | --- |
| Views | The Handout view and its master, collapsing slides in the Outline view and showing it without formatting, dragging text in it, dragging entries of the Navigator, slides copied to another window or application (their text is), the sidebar (Layouts, Master Slides; the Animation and Slide Transition panes are there, see below) |
| Content | Media, connectors and embedded objects other than charts (an ODP with them opens as a copy listing what was left out); SmartArt; loading masters from other files (Load... in Change Slide Master), headers and footers of notes and handouts, hatch and pattern backgrounds |
| Drawing objects | Point editing, adjusting shapes at their yellow handles, own entries in the lists of gradients, hatches, patterns, dashes and arrow styles (Add and Modify in the dialogs), glow, soft edges and 3D effects, gradient lines, the Image filters |
| Groups | A PowerPoint group's gradient or picture fill running through all its shapes (each shape shows the whole of it), and effects of a whole group (both reported when a file has them) |
| Tables | Rotated tables, cells with gradient, pattern or picture fills, diagonal borders and stacked text (reported when a file has them), defining own table styles, the table designs of a PowerPoint file as designs (their look becomes the cells' own formatting) |
| Charts | Rotated charts (reported when a PowerPoint file has them); the chart edit mode with its element dialogs, and the types and features Calc's charts lack too (see there); one text colour and typeface per chart, exploded pie slices, slanted axis labels; error bars and hierarchical categories in the data table; the embedded workbook of a PowerPoint chart (PowerPoint shows a chart written here, but cannot edit its data); replacement images of charts in ODP |
| Text | The Styles dialogs of the presentation styles, links on objects and buttons (Interaction), graphic bullets, rotated and scaled characters, emphasis marks and relief, gradient-filled text, the Asian Typography page, spelling while editing in the edit view, Rotate Case; in Find and Replace regular expressions, formats and similarity search |
| Slide show | The OpenGL transitions (3D, Fall, Vortex …: not offered, shown as a cut when a file has them), transition sounds, the presenter console, the navigation bar, the mouse pointer as a pen, animated GIFs, the remote control, and of the settings the display, always on top and the logo in the pause (kept in the file) |
| Animations | Effects on events (a shape's click: interactive sequences are kept but not played), sounds and media in effects, physics effects, text animated by word or letter (it is animated as a whole), changes of character attributes (colour, size, weight, posture, underline are kept but not shown), formulas of values, the effect options dialog (sound, after-effect dimming, text grouping, repeat), motion path editing, automatic preview |
| Files | The PowerPoint template and macro formats as export targets (POTX, PPTM, PPSX), the old binary format (PPT), PowerPoint content beyond the above (see Content and Text; shadowed text is not written, as in LibreOffice), PDF export, ODP features beyond the above (the handout master is not read), drawing objects on the notes master of a PowerPoint file (reported) |

**Opening a file with unsupported content:** the missing content is listed in a notice, and the
document opens as a copy, so saving can never overwrite your original file. Word documents always
open as a copy; Download As writes them as Word or OpenDocument.

**Shared editing:** File > Share puts a document on a collaboration server
([workspace-collab-server](workspace-collab-server/README.md), Node or Bun, no dependencies) and
gives an invitation link, optionally protected by a password; the server can require an account
to share. Everyone who opens the link edits the same document in real time, with the others'
cursors and comment threads; File > Download gives the current state. See [COLLAB.md](COLLAB.md),
which also lists what is not there yet (finer permissions, Calc, comment threads in DOCX).

**Differences from desktop Writer** that come from running in a browser (storage and autosave,
Download instead of Save a Copy, the ribbon by default, printing, fonts) are listed in
[DIFFERENCES.md](DIFFERENCES.md).

**Robustness:** the filters are exercised against the 1483 DOCX and 189 ODT test documents in
LibreOffice's own test data (import, layout, and round trips through ODT and DOCX). All open except
deliberately malformed files (encrypted ones after their password), and the DOCX round trip keeps their text.

## Run it

Requires Node 24 or newer.

```sh
npm install
npm run dev          # development server: the Start Center at /, Writer at /writer/
npm run dev:writer   # the same, opening Writer
npm run build        # type-checks, then writes dist/ (every app)
npm test             # unit tests
npx playwright install chromium && npm run test:e2e   # browser tests (needs a build)
npm run test:e2e:writer                                # only Writer's browser tests
npm run collab:server                                  # the collaboration server on :8787 (File > Share)
```

### Repository layout

This repository is the monorepo of the whole suite. LibreOffice's modules are ported once and shared,
and each app is a page of its own in one multi-page build:

| Path | What | Built to |
| --- | --- | --- |
| `src/lo/` | The LibreOffice port, mirroring LibreOffice's tree (`sw` is Writer, `sc` Calc, `sd` Impress) | (shared chunks) |
| `src/languagetool/` | The LanguageTool port | (a Web Worker) |
| `src/shell/` | The web shell all apps share: texts, storage and settings, fonts, icons, spelling, the base controller, the shared menus, toolbars, ribbon and dialogs, service worker, the list of apps | (shared chunks) |
| `src/startcenter/`, `src/index.html` | The Start Center, listing the apps | `dist/index.html` |
| `src/writer/` | Writer: its interface, commands and entry page | `dist/writer/` |
| `src/calc/` | Calc: its interface, commands and entry page | `dist/calc/` |
| `src/presentation/` | Presentation (LibreOffice Impress): its interface, commands and entry page | `dist/presentation/` |
| `public/` | Fonts, LanguageTool's data, icons; `public/<app>/` an app's web manifest | `dist/` |
| `tests/unit/`, `tests/e2e/<app>/`, `specs/<app>/` | Unit tests, browser tests per app, reference documents per app | |
| `workspace-collab-server/` | The collaboration server for shared editing (deployed on its own) | |

How to add an app is described in [CLAUDE.md](CLAUDE.md) ("Adding an app").

## Deploy

Copy `dist/` to any static web server, in any directory. No rewrites or special headers are needed.
The directory's own address shows the Start Center; Writer is at `writer/` below it, Calc at `calc/`,
Presentation at `presentation/`.

GitHub Pages: `.github/workflows/pages.yml` builds and publishes the suite on every push to `main`
(or by hand, Actions > Publish to GitHub Pages > Run workflow). Set the repository's Settings > Pages >
Source to "GitHub Actions" once.

### Default settings

`defaultSettings.json` at the suite's root (`public/defaultSettings.json`, copied to `dist/`) holds the
defaults of every setting the user has not changed. Edit it before building, or in `dist/` afterwards
(the service worker fetches it from the network first). A name at the top level is suite-wide and the
default of every app; in an app's object (`"writer": { … }`) it is that app's own:

```json
{
  "menuBarStyle": "ribbon",
  "iconTheme": "fluent",
  "author": "Jane Doe",
  "writer": { "menuBarStyle": "classic" },
  "calc": { "autoSave": false }
}
```

The friendly names are `menuBarStyle` (`"ribbon"` or `"classic"`), `uiLanguage` (`"auto"`, the
browser's language, or a language as in `src/shell/generated/l10n`: `"de"`, `"pt-BR"`), `iconTheme`, `autoSave`,
`autoSpellcheck`, `ctrlClickHyperlink`, `languageTool`, `userDictionary`, `viewOptions`,
`fontProfiles` and `fontProfile` (`src/shell/settings.ts`, `SETTING_ALIASES`); any other setting goes by
its storage name (`navigator`, `keymap`, …). The easiest way to get a file to start from is
**Workspace > Export Settings as JSON**, which writes the user's settings in this form.
Keys starting with `//` are comments.

**Workspace > Export…** downloads the workspace as one `.workspacez` file (a zip): the settings and/or
the documents and templates stored in the browser (with their versions), of every app or only the
current one, as its dialog chooses, showing each app's documents and their size. **Workspace >
Import…** shows what such a file (or a settings JSON file) holds and imports what is chosen of it.

Offline use and installation need a service worker, which browsers only allow on **HTTPS or
localhost**. Over plain HTTP the app still runs, but only while online. File System Access (saving
directly to a file on disk) is also limited to secure contexts and Chromium-based browsers; other
browsers download the file instead.

## Known limitations

- **Objects:** pictures and text frames are positioned and wrapped as Writer does, but a character
  anchor is positioned like a paragraph anchor, and text continued on another page only wraps
  around that page's objects. Drawing shapes cannot be grouped, and connectors are not ported.
- **WMF and EMF** pictures are drawn as SVG: EMF+ records, raster operations other than copy
  (except the XOR trick of old logos), pattern brushes and font metrics are approximated or skipped.
- **Columns** balance only when a section fits on one page.
- **Word layout:** Word's paragraph spacing, line spacing and table rules are followed where
  LibreOffice follows them, but fonts that are missing on the system (or the fallback font a
  symbol comes from) have other metrics, so lines can still differ by a point or two.
- **Spelling** dictionaries come from LibreOffice's dictionaries repository (through the jsDelivr
  CDN, large ones from GitHub) the first time a language is chosen in the status bar, and are then
  kept in the browser for offline use. The user dictionary is kept in this browser only.
- **LanguageTool** in the browser is LanguageTool 6.8 ported to TypeScript (see
  `src/languagetool/PORTING.md`): its own rules, word lists and dictionaries, loaded from the pinned
  release the first time a language is checked and then kept offline. What needs a server is left
  out: n-gram and neural rules, premium rules, remote rules. English and German are ported (German
  spelling runs on Hunspell in WebAssembly); other languages use the spelling dictionaries, or a
  LanguageTool server if one is configured. The first check of a language in a session takes a few
  seconds (German about ten) while LanguageTool builds its data; later checks take milliseconds.
  Which languages and features are ported, and which are missing, is in
  `src/languagetool/STATUS.md`.
- **Hyphenation** patterns (libhyphen's `hyph_*.dic`) come from the same dictionaries repository
  when a hyphenated paragraph of their language is laid out, and are kept offline. Patterns with
  non-standard hyphenation (Hungarian `ssz/sz=sz` and the like) are left out.
- **Right-to-left text** follows a reduced Unicode Bidirectional Algorithm (no explicit embeddings
  or isolates); justification is not applied to lines with mixed directions.
- **Track changes** records insertions, deletions, paragraph breaks and changes of character
  formatting, not changes of paragraph formatting, nor formatting of tracked insertions and deletions.
- **Merge Document** (File) carries over the tracked changes of a copy of the same original edited
  elsewhere, as in LibreOffice; an insertion or deletion of a whole table cannot be carried over.
- **Compare Document** (File > Compare Document, and the Track Changes toolbar) follows
  LibreOffice's comparison (by word, or by character), with these limits: there are no RSIDs, so
  they cannot make the comparison more accurate; an inserted or deleted table has its text marked,
  not the table itself; text of the other document's paragraphs that are copied only in part leaves
  out its bookmarks and objects anchored to a character. As in LibreOffice, paragraphs deleted where the
  documents first differ are shown at the end of the document.
- **AutoCorrect** (Tools > AutoCorrect: while typing, Apply, the options dialog and word completion)
  follows Writer, but the transliteration to Old Hungarian is not ported, Apply and Edit Changes
  records only text changes (not new styles and formatting), tables drawn with `+---+` get columns
  of equal width, and text blocks with formatting in the replacement table are not supported.
  URL, DOI and ordinal-suffix recognition cover the common cases (ordinal suffixes in English,
  French, Spanish, Italian, Portuguese, Galician and Catalan).

- **Accessibility:** canvas text is invisible to screen readers, so a visually hidden mirror of the
  document (headings, lists, tables, image descriptions, footnotes, comments) is kept in the page,
  and the line or character the caret moves over is announced. Editing feedback is still basic
  compared with desktop Writer's accessibility layer.
- **Fonts:** a font the system lacks is drawn with its replacement from the font profile in
  Tools > Options: *LibreOffice* (LibreOffice's metric-compatible table, e.g. Calibri → Carlito,
  with Arimo, Tinos and Cousine standing in for the Liberation fonts), *Google Fonts* (the default:
  Office fonts → open Google Fonts, Inter, TeX Gyre Termes and Fira Code as defaults) or your own
  copies, which can be exported and imported as JSON. Web fonts come from the Fontsource packages
  of all Google Fonts on the jsDelivr CDN (TeX Gyre Termes from the app itself) when a document
  uses them, and are kept for offline use. The font list shows a selection unless "Show all
  available fonts" is on. With font previews on (the default, unavailable with all fonts listed),
  the list shows each name in its font, loading only the Latin regular face of the entries in view,
  and lists the five fonts chosen last first.
- **Line breaking** approximates ICU rules, because browsers expose no line-break iterator.
- **Printing** paints every page as SVG: vector graphics, with the text as text in the document's
  fonts. The print dialog's "Save as PDF" gives a PDF with those fonts embedded. Writer's own PDF
  export is switched off for now (its port is kept): it only knew the 14 standard PDF fonts. Calc
  prints the same way, and its File > Export as PDF uses that PDF writer (the standard fonts, which
  Calc's default font Liberation Sans matches in metrics).
- **Long documents** (a thousand pages and more) take a few seconds to open, behind a loading
  indicator: the whole document is laid out at once, after its web fonts have loaded (for at
  most three seconds), where Writer lays out the pages in view first and the rest while idle.
  A change lays out again from a page before it until the pages are as before; undo and redo,
  style and page style changes, linked frames and objects positioned on the page lay out the
  whole document.
- **HTML** is read and written as LibreOffice's "HTML Document (Writer)" filter does, with images
  embedded in the page. Images linked by URL, forms, scripts, frames, embedded objects and image
  maps are not read (the document opens as a copy); images are always anchored as characters, and
  DIVs do not become sections. Drawing shapes, formulas and comments are not written, nor the
  headers and footers of first and left pages.
- **Screen View** follows the visible width, but does not widen for tables or objects wider than
  the window, and is not stored with the document: documents always open in Paper View.
- **Rulers:** in a table cell or a text frame the cell's or frame's edges are shown but cannot be
  dragged; table columns and rows are not shown on the rulers, and dragging with Ctrl
  (proportionally) is not ported.
- **Desktop only** for now.

## Tracking upstream

Every port declares its C++ origin, and `ports.lock.json` records the exact upstream blob.
LibreOffice's translations (the `translations` repository, pinned in `upstream.json` at the commit
of the same tag) are fetched sparsely into `upstream/translations` by `npm run upstream:fetch`;
`npm run upstream:gen` (`tools/upstream/gen-l10n.ts`) turns them into `src/shell/generated/l10n/<lang>.json`. To move
to a new LibreOffice release, see "Upgrading to a new LibreOffice release" in [CLAUDE.md](CLAUDE.md).

## Versioning

Workspace Office's major version follows the LibreOffice release it is based on: 26 for LibreOffice 26.2.
The version lives in `package.json` (`26.1.0`; a beta such as `26.1.0-beta` is shown as "26 (Beta)"). Change it with

```sh
npm run version:bump -- minor           # 26.0.0-beta -> 26.1.0-beta
npm run version:bump -- release         # 26.0.0-beta -> 26.0.0
npm run version:bump -- major --beta    # 26.0.0 -> 27.0.0-beta
npm run version:bump -- 26.0.1 --dry-run
```

which updates `package.json`, `package-lock.json` and the unreleased heading of `changelog.md`.

## License

Mozilla Public License 2.0, see [LICENSE](LICENSE); this is a derivative work of LibreOffice.
Toolbar icons are from LibreOffice's Colibre theme (CC0); the alternative Material Line Icons theme
is [line-md](https://github.com/cyberalien/line-md) by Vjacheslav Trushkin (MIT), completed with Google's
[Material Symbols](https://fonts.google.com/icons) (Apache 2.0), and Keyline Icons are
from [Iconify](https://icon-sets.iconify.design/keyline-icons/) (MIT), completed with this project's own icons
in their style (`tools/build/keyline-own.ts`). Fluent UI System Icons are by
[Microsoft](https://github.com/microsoft/fluentui-system-icons) (MIT).
