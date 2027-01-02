# Changelog

## 26.1.0 (unreleased)

First vertical slice of Writer, based on LibreOffice 26.2.7.3, released as Workspace Office 26
(Beta).

### Added

- Calc: Excel files keep the sort order, top or bottom items, empty lines, subtotals at the bottom and repeated labels of
  pivot table fields, and Excel's top 10 filter and sorting by values are read from them
- Calc: pivot table fields have options: sort by a data field, show only the top or bottom items, hide items, outline
  and compact layouts, repeated labels; the Filter button and Filter in the context menu filter the source data
- Presentation: View > Navigator (Ctrl+Shift+F5) lists the slides with their objects beside the slide; a click goes to a
  slide or selects an object, also one in a group, Delete deletes it and a right-click renames
- Calc: the AutoFilter filters and sorts by cell and text colours, also in the Standard Filter and in ODS and Excel files,
  and lists dates by year and month
- Calc: Multiple Operations are saved to Excel files as data tables, which Excel calculates, where their formula is
  directly above or left of the results
- Calc: View > Navigator (F5) lists the sheets, range names, database ranges, images, charts, comments and drawing
  objects beside the sheet; a click goes to one, a double-click on a comment edits it
- Calc: Manage Styles has a Page Styles tab, too: make, edit, rename, delete and apply them to the selected sheets
- Colour window: among the default colours a softer yellow replaces gold and the bright yellow, and teal is new
- Calc: the column and row headings are grey (#666666) in the light theme; those of the selection stay dark
- Calc: making or editing a cell style shows a live preview with texts and numbers, as the sheet will show them
- Calc: Styles > Manage Styles (also in the ribbon's Home tab and by its shortcut): the cell styles with a preview, to
  apply, make, edit, rename and delete; Edit Style in the context menu, New Style from Selection and Update Selected Style
- Calc: Conditional Formatting shows a preview of the chosen style, and makes a new style or edits the chosen one in place
- Calc: File > Print Preview (Ctrl+Shift+O): the pages of the selected sheets as they will print, with zoom, and margins,
  header and footer heights, column widths and the scaling factor to change in place
- Calc: in View > Page Break, page breaks and the edges of print ranges can be dragged with the mouse; a page made larger
  is scaled down to fit, and Reset Scale in the context menu undoes that
- Calc: View > Split Window divides the sheet in two or four panes that scroll by themselves; the bars between them
  can be dragged, View > Freeze Rows and Columns freezes them, and ODS and XLSX files keep them
- Calc: Ctrl+Shift+Enter (Cmd+Shift+Enter) edits the selected cell in the formula bar
- Calc: Shift+Enter inserts a line break while a cell is edited, in the cell and in the formula bar; so does Cmd+Enter
  in the formula bar on a Mac
- Start Center: the LibreOffice release the suite is based on, below the logo; the "Create:" heading is gone
- Calc: the grid lines are a more subtle gray (#E0E0E0) by default
- Presentation: Slide > Insert Slide from File, Slide Show > Rehearse Timings, and In Front of Object, Behind Object
  and Reverse among the Arrange commands
- Calc: Ctrl+[ and Ctrl+] (Cmd+[ and Cmd+]) select the precedents and the dependents of the selected cells, and a
  double-click on an arrow of Tools > Detective goes to its other end
- Calc: Data > Refresh Range sorts, filters and calculates the subtotals of a database range again; a range remembers
  how it was sorted, and ODS files keep the sorting and the subtotals
- Calc: page breaks show as dashed lines in the normal view (Tools > Options > LibreOffice Calc > View > Page breaks)
- Calc: Data > Multiple Operations and the MULTIPLE.OPERATIONS function; Excel's data tables are read as such
- Calc: Data > Consolidate, and Data > Duplicates to remove or select repeated rows or columns
- Calc: Tools > Detective: arrows to the precedents and dependents of a cell and to the source of an error, and
  circles around invalid data, on screen, in print and in ODS files
- Writer: Edit > Fields (also by double-clicking a field), Convert Field to Text, Tools > Update; Tools > Sort
  for paragraphs, by columns between tabs or another character; Tools > Calculate
- Writer: Tools > Heading Numbering, Line Numbering, and Footnotes and Endnotes (their settings), read from and
  written to ODT and DOCX
- Calc: rotated, vertical and stacked text in cells, with the reference edge, and Shrink to fit cell size, on
  screen, in print and in the PDF export, with the row heights and column widths they need
  (`DrawRotated`, `DrawEditBottomTop`, `DrawEditTopBottom` and `DrawEditStacked` in
  `src/lo/sc/source/ui/view/output.ts`); Format Cells > Alignment has Vertically stacked and Reference edge
- Calc: the HYPERLINK function, its cells opened like hyperlinks
- Calc: Data > More Filters > Advanced Filter
- Calc: Format > Text's change of case; Presentation: Cycle Case
- Presentation: Slide Properties' Slide tab (format, orientation and margins of all slides, with their objects scaled along)
- Presentation: Slide Show Settings and Custom Slide Shows, read from and written to ODP and PowerPoint files
- Presentation: Slide > Summary Slide and Expand Slide
- Calc and Presentation: Insert > Special Character and Insert > Formatting Mark, with Writer's dialog, now shared
- The colour window of the font colour, highlighting and cell background buttons shows palettes of twelve colours
  in a row below the recent and the document's colours, in every app: Default Colors (red to fuchsia), Gray, and, chosen
  from a list, Theme Colors (the document's theme in LibreOffice's lighter and darker variants) or Design Colors (the
  100, 300, 500 and 800 shades of Tailwind CSS's colours); in Calc it also opens Conditional Formatting;
  Automatic or No Highlighting is marked when it is the colour at the cursor
- The theme colours of ODF, DOCX, XLSX and PPTX files are read and kept in ODF files (`loext:theme`) and PPTX files
- Context menus show their commands' icons, in every app; the icons of upstream's context menus are
  packed by `npm run upstream:gen`
- Calc: Insert and Delete in the cells' context menu are submenus (shift cells, entire rows above or
  below, entire columns to the left or right); Insert Cells and Delete Cells have the shortcuts
  Ctrl+Alt+Plus and Ctrl+Alt+Minus, leaving Ctrl+Plus and Ctrl+Minus to the browser's zoom
- Calc: Delete and Backspace delete everything in the selected cells, formats and comments too;
  Ctrl+Backspace (Cmd+Backspace) opens the Delete Contents dialog
- Calc: Ctrl+Enter (Cmd+Enter) starts editing the selected cell, as F2 does
- Calc: the automatic font colour turns white on the same background colours as in LibreOffice
  (`Color::IsDark` with the WCAG luminance), also in wrapped cells with a conditional format and while
  a cell is edited
- Calc: the input line shows and edits the text with its font, style and colour; its Aa button switches
  to plain text
- Presentation: drawing objects. The Line, Area (with Shadow and Transparency), Position and Size,
  Text, Crop, Name and Alt Text dialogs; turning and slanting with the mouse about a movable pivot;
  cropping images with the mouse; Align Objects and Distribute Selection; gradient, hatch, pattern
  and image fills, dashes, line ends' widths, corners and caps, transparency (also as a gradient) and
  shadows with blur, painted alike in the slide view, the slide pane, the sorter, the slide show, the
  notes and in print, on shapes, text boxes, images and placeholders, and read from and written to ODP
  and PPTX (`src/lo/svx/source/svdraw/svddrgmt.ts`, `svdtrans.ts`, `src/lo/svx/source/xoutdev`,
  `src/lo/oox/source/drawingml/shapepropertiescontext.ts`). Placeholder text sits where LibreOffice has it
- Calc: the Line, Area, Name and Alt Text dialogs for shapes; dashes, transparency, shadows, line ends
  and gradient, hatch and image fills of shapes are kept in ODS and XLSX files, shown and printed
- Rectangular and ellipsoid gradients follow the shape's proportions as in LibreOffice (all apps)
- Presentation opens PowerPoint presentations (PPTX, PPTM, PPSX, POTX, POTM) as copies kept as ODP:
  a reduced port of oox's PowerPoint import (`src/lo/oox/source/ppt/pptimport.ts`, with the package
  relations in `src/lo/oox/source/core/relations.ts`) bringing the slides with their layouts, the
  placeholders' text and levels and their positions, the master's text styles and the theme's fonts,
  the notes, hidden slides, the slide size and the document properties; what it leaves out
  (pictures, shapes, tables, transitions, animations …) is listed when the file opens
- Presentation writes PowerPoint (Download As > PowerPoint 2007-365 (.pptx)): a reduced port of
  sd's PowerPoint export (`src/lo/sd/source/filter/eppt/pptx-epptooxml.ts`, with oox's DrawingML
  text export in `src/lo/oox/source/export/drawingml.ts` and its theme in `ThemeExport.ts`): the
  slides with their placeholders' text, outline levels and bullets, a slide layout per layout used,
  the slide master with the presentation styles, the theme, the notes, hidden slides, the slide size
  and the document properties
- Presentation: text features. The Format > Character and Paragraph dialogs; superscript, subscript,
  shadow, outline font, small capitals, highlighting, underline styles, overline, character spacing
  and Change Case; line spacing, paragraph spacing, indents and tab stops; numbered lists besides the
  bullets, in every text, with the Bullets and Numbering dialog; hyperlinks, opened in the edit view
  and the slide show; Find and Replace through the slides and notes. A text is laid out by a reduced
  port of editeng (`src/lo/editeng/source/editeng/impedit3.ts`, `outliner/outliner.ts`), alike in the
  slide view, the slide pane, the slide show and in print, and all of it is read from and written to
  ODP and PPTX; a PowerPoint text's lines have PowerPoint's height, and its line breaks stay line
  breaks. Writer's and Presentation's dialogs share their fields, the Bullets and Numbering dialog and
  the Find and Replace bar (`src/shell/ui/`)
- Presentation: the text of ODP placeholders is no longer 7 pt too far right and 3 pt too low: the space
  around an object's text (`SDRATTR_TEXT_LEFTDIST` …) comes from the object or its style, as in
  LibreOffice, whose presentation styles have none; it is read from and written to ODP
  (`fo:padding`) and PPTX (the insets)
- Presentation: the Outline, Notes, Slide Sorter and Master Notes views (View menu, the tabs above the
  edit view, View > Views Tab Bar; the view is kept when the presentation is opened again). The
  outline is all titles and outlines as one text (reduced port of `outlview.cxx`), whose title
  paragraphs make, move and remove slides; the notes page shows its slide and its notes text, edited
  and formatted as on a slide, found by Find and Replace and printed from the Notes view; the Slide Sorter
  (reduced ports of the slide sorter's `SlsLayouter`, `SlsPageObjectLayouter` and `SlsClipboard`,
  shared with the slide pane) selects, moves, copies, pastes, duplicates and deletes slides. Move Up
  and Move Down of outline paragraphs
- The suite layout: the repository is the monorepo of Workspace Office's apps. The shared web shell
  is in `src/shell/`, Writer in `src/writer/` (formerly `src/app/`); the build makes one page per app
  (Writer at `writer/`) and a Start Center at the root listing them; one service worker caches the
  whole suite. Installed copies open the Start Center until Writer is installed from `writer/`
- The name Workspace Office and version 26 (Beta), following the LibreOffice release 26.2; the About
  dialog, PDF producer and document generator use them (the application itself stays Writer);
  `npm run version:bump` sets the version
- The user interface in LibreOffice's 122 languages (Tools > Options > Languages, by default the
  browser's language, for every app): menus, toolbars and the ribbon from LibreOffice's translations
  (`translations` repository, `tools/upstream/gen-l10n.ts`); the web version's own texts by hand in
  English, German, French and Spanish
- The logo of Workspace Office on the Start Center and as its icon; Writer's and Calc's icons in the
  logo's blue and green, Presentation's in its orange
- Presentation (LibreOffice Impress, at `presentation/`), the start of its migration: the ported
  presentation model (`src/lo/sd`: `SdDrawDocument`, `SdPage`, the AutoLayouts, the presentation
  styles, undo), ODP and OTP import and export, the slide pane, slide commands (new, duplicate,
  delete, rename, hide, show, move, layout, navigate), editing the placeholders' text with outline
  levels, the slide show, printing, and its keyboard templates (PowerPoint for Windows and Mac)
- Presentation: slide masters. Several master pages with their own presentation styles, backgrounds and
  objects (`src/lo/sd/source/core/drawdoc3.ts`, `drawdoc4.ts`), painted behind the slides in the slide view, the
  slide pane, the slide show and printing; the master view (View > Master Slide) with New, Rename and
  Delete Master and Master Elements; Change Slide Master; date, footer and slide number placeholders with Insert > Header and
  Footer, and Insert > Field; all of it kept in ODP and PPTX files. In a PowerPoint presentation every layout of
  every slide master is a master. Theme colours and the masters' colour maps are now applied when a
  PowerPoint presentation is opened, and tiled background images are printed
- Presentation: tables on slides (`src/lo/svx/source/table`, `src/lo/sd/source/ui/table`): Insert > Table, the
  cells' text edited in place, cell selection, inserting and deleting rows and columns, merging and splitting
  cells, dragging column and row borders, table designs, borders, backgrounds and padding, with their ribbon tab, bar and context menu
- Presentation: groups (Format > Group), nested ones too, entered to edit their objects
- Presentation: charts (Insert > Chart), edited in a dialog with the chart's data table (`src/shell/ui/ChartData.tsx`,
  on `src/lo/chart2/source/controller/dialogs/DataBrowserModel.ts`); the chart dialog and the reading of charts in
  Office files are now shared with Calc (`src/shell/chart.ts`, `src/shell/ui/ChartDialog.tsx`)
- Tables, groups and charts are read from and written to ODP and PPTX files
- Presentation: the text features work in table cells and grouped shapes (Character and Paragraph dialogs, lists,
  links, Find and Replace); groups are turned, slanted, aligned, distributed and given a line and fill as one
- Presentation: shapes with text keep their size when LibreOffice opens the ODP (before, they shrank to the text)
- Presentation: drawing objects on notes pages are kept in ODP and PPTX files; pictures and image fills inside
  groups are printed; the shapes of a PowerPoint group that take the group's fill have it
- Document model: node array, paragraphs, character attributes, paragraph styles, page style
- Editing: insert, delete, split and join paragraphs, undo and redo
- Layout: line breaking, alignment, justification, tabs, line spacing, pagination with widow, orphan
  and keep-with-next control, page breaks
- Canvas rendering at any zoom level, with viewport-only painting
- React interface whose menus, toolbars, labels, icons and shortcuts are generated from upstream
- Dialogs for character, paragraph and page formatting, find and replace, word count
- ODT and plain text import and export
- Autosave to IndexedDB, opening and saving files on disk, printing
- Installable PWA with offline support, hostable from any directory of a static web server
- Tooling that ties each port to its upstream source and reports what a new release changes
- Lists: bullets and numbering, levels (Tab and Shift+Tab), restart, uncounted entries, the pool
  list styles, `text:list` import and export
- Tables: insert dialog, typing and Tab navigation, insert and delete rows and columns, delete table,
  merged cells, nested tables, heading rows repeated on new pages, `table:table` import and export
- Hyperlinks: Hyperlink dialog (Ctrl+K), Ctrl/Cmd+click to open, `text:a` import and export
- Headers and footers with page number, page count, date and time fields
- Images anchored as character: insert from a file, paste, drop, `draw:frame` import and export
- Tab stops: left, right, centre and decimal, with fill characters
- Footnotes: insert, number, lay out above the footer with a separator, `text:note` import and export
- Comments: insert (Ctrl+Alt+C), edit, resolve and delete in a sidebar, commented ranges,
  `office:annotation` import and export, author name in Tools > Options
- DOCX import of styles, formatting, lists, tables, images, links, fields, headers, footers,
  footnotes, comments and page setup; Word files open as a copy
- PDF export (Export Directly as PDF)
- Formatting marks, Clone Formatting, Special Characters
- Paragraph borders, merged across equal neighbours
- Different headers and footers on the first page and on left pages
- Paragraph style editing (Edit Style, New Style from Selection, Update Selected Style) and
  character styles (Emphasis, Strong Emphasis, Quotation, Source Text)
- Tables of contents with Update Index
- An accessible mirror of the document for screen readers, with caret announcements
- Pinch zoom on the document zooms the document instead of the page
- Splash screen while the app and the last document load
- Images and text frames anchored to the page, a paragraph or a character, positioned by
  orientation and relation, with text wrap (none, before, after, parallel, through, optimal); they
  can be selected, moved, resized, re-anchored and edited in an Image/Frame dialog; Insert > Frame;
  ODT and DOCX import of positions, wrap, text boxes and `w:framePr` frames
- Track changes: record, show or hide, accept and reject (at the cursor, in the selection, all),
  next and previous change, Manage Changes; ODT import and export, DOCX import
- File > Compare Document (SwDoc::CompareDoc): the differences from another file
  become tracked changes and Manage Changes opens; Tools > Options > Writer > Comparison
- File > Merge Document (SwDoc::MergeDoc): the tracked changes of a copy of the same original are
  carried over
- Sections with columns, hide and protect flags (Insert Section, Edit Sections); page and section
  columns with separator lines (Format > Columns); column breaks; balanced section columns
- Several page styles with follow styles, page number restarts and their own headers and footers;
  Insert > More Breaks > Manual Break; pages of different sizes; DOCX sections become page styles
- Endnotes, collected after the text on Endnote pages
- Save as Word (.docx)
- Spell checking: a text language field in the status bar loads LibreOffice's Hunspell dictionary
  for the language on demand; red waves under unknown words, suggestions on right-click, Ignore All,
  Add to Dictionary, Tools > Spelling, Automatic Spell Checking
- Right-to-left paragraphs (Format > Text direction) and mixed-direction text
- Insert > Content from Document: an ODT, DOCX, Word 97-2003, HTML, Markdown or text file goes in
  at the cursor as LibreOffice's insert mode places it (the first paragraph joins the text before
  the cursor, the text after it joins the last one, a list at the cursor continues), with its
  footnotes, comments, bookmarks, tables, sections and objects under names of their own, and the
  styles the document lacks; one undo step
- Index entries and citations: Insert and Edit Index Entry (table of contents, alphabetical and
  user-defined indexes, keys, levels, main entries, all occurrences) and Insert and Edit Citation
  with Define Bibliography Entry; shaded with field shadings; in ODT, in DOCX (XE, TC, CITATION)
  and plain text
- Shared editing in Writer: File > Share uploads the document to a collaboration server
  (`workspace-collab-server/`, Node or Bun, no dependencies) and gives an invitation link
  (`?openSharedUrl=`); everyone with the link edits the same document and sees the others' changes, cursors
  and selections as they are made. Changes made at the same time are rebased, typing in the same
  paragraph is merged. File > Download gives the current state. A share can optionally be protected by a
  password (a generated one is six uppercase letters and digits); servers can require an account to share (`REQUIRE_LOGIN`,
  `add-user`). Leave Share keeps a copy; Stop Sharing (whoever shared, or anyone once they left)
  ends it for everyone. The server logs with `-v`, `-vv` and `-vvv`. See COLLAB.md
- Comment replies (Reply Comment, and Resolve and Delete Comment Thread): a comment card shows the
  thread with a reply field; `loext:parent-name` in ODT
- Documents with a password: encrypted ODT, OTT and ODS (per-stream AES-CBC and Blowfish with the
  StarOffice SHA-1 fallbacks, and LibreOffice 24.2's wholesome AES-GCM with Argon2id) and DOCX and
  XLSX (Standard and Agile encryption) open after the Enter Password dialog; File > Properties >
  Change Password and Download As's Save with password set one (ODF 1.3's AES-256-CBC with PBKDF2,
  and Standard encryption for OOXML, as LibreOffice writes them); the copy stored in the browser is
  encrypted too. Ports of package's encryption (ZipPackage, the manifest), oox/crypto, comphelper's
  hashes, AES and HMAC, sal's Blowfish and StarOffice SHA-1, Argon2id and a compound file writer

### Fixed

- Calc: the grid lines are a dark gray in the dark theme instead of almost white
- Writer: in the Navigator, Ctrl (Cmd) with the arrow keys promotes, demotes and moves the selected heading again, where it
  only moved the selection
- Escape in the colour window, a menu or a ribbon popup closes only that: it no longer ends the text editing in
  Presentation or drops the cell's input in Calc
- Calc: cells in frozen panes can be clicked, and the mouse wheel works over them; the horizontal position of a sheet
  is restored on reload; XLSX files keep the first visible row
- Calc: undoing Data > Subtotals also restores the references to cells below the range
- Calc: Bold and the other font attributes set on a cell also apply to parts of its text that were formatted by
  themselves, and Clear Direct Formatting clears those parts
- Calc: the Standard and Advanced Filter dialogs accept a single cell for "Copy results to", on the current sheet
- Calc: the area beyond the last column and row is painted in the application's background colour; old cells
  and cursors used to stay visible there
- The dot for unsaved changes is shown only with autosave off
- Calc: text typed right after Home (or another caret key) goes where the caret is; it sometimes went to
  the old place
- A dialog that closes no longer takes the focus from a field the user is already in
- Calc: a cell edited in the formula bar shows what is typed there, with its formatting; it was empty
  until Enter
- Presentation: text typed in Firefox no longer splits into one paragraph per character. The edit
  view's text, its caret and selection, the slide pane and the slide show's end screen are now
  painted on canvases, as Writer and Calc paint theirs, the keyboard going to a hidden input at the
  caret (`src/presentation/textedit.ts`)
- Tools > Spelling checks with LanguageTool also when Automatic Spell Checking is off; it used to
  report the document as correct without checking it
- Dialogs now return keyboard focus to the document when they close
- Printing now includes table borders and backgrounds
- ODT export no longer writes an extra nested list for siblings at deeper list levels
- Splitting a paragraph keeps its page break on the first part
- DOCX import survives styles whose `basedOn` chain loops
- Word documents lay out like Word's own output (checked against `specs/writer/exam.docx` and
  Word's PDF of it): paragraphs inherit the spacing they do not set; the space between paragraphs
  is the larger of the two unless `w:doNotUseHTMLParagraphAutoSpacing` (`PARA_SPACE_MAX`);
  contextual spacing; the proportional line spacing of a paragraph's last line goes above the next
  paragraph, and below the last paragraph of a table cell or header; no upper spacing at the top of
  later pages in Word 2013 layout (`IsCollapseUpper`); footers sit at the bottom of their area
  (dynamic spacing); bottom-only paragraph borders keep their distance; table cells keep separate
  top and bottom margins; bullet labels use their level's font; inline pictures no longer scale
  the line spacing
- Cropped pictures (`a:srcRect`, `fo:clip`) show only their cropped part, in DOCX and ODT
- Frames in content controls of headers (Word's "Page X of Y" boxes) are no longer lost, and
  auto-width frames no longer wrap their last word
- A paragraph that starts with a page break now starts the new page
- Selecting an image no longer scrolls the view to the cursor
- Pressing a key repeatedly (holding Enter) no longer stops the app with a React update loop
- ODT import: the default paragraph style (`style:default-style`) applies, through document
  defaults (`SwDoc::SetDefault`); each margin inherits on its own (also indents in DOCX); a header
  without `fo:margin-bottom` has no spacing; text boxes without a width grow with their text; symbol
  font bullets (U+F0B7) become "•" (shared `fontcvt` recoding). `exam.odt` and `exam.docx` now lay
  out within 3 pt of LibreOffice's own PDFs of them
- A paragraph at the top of a page keeps its upper spacing only on the first page or after a break,
  and only with "Add paragraph and table spacing at tops of pages" (`PARA_SPACE_MAX_AT_PAGES`), as
  in Writer; ODF files without the setting have it off
- Drawing shapes: LibreOffice's custom shape engine (`EnhancedCustomShape2d` with its formula
  parser) draws the 199 LibreOffice and 187 OOXML preset shapes generated from upstream, on screen,
  in print and PDF. Word shapes (`wps:wsp`, with theme colours, adjustments, rotation, mirroring and
  text) and ODF shapes (`draw:custom-shape` with `draw:enhanced-geometry`, `draw:rect`,
  `draw:ellipse`, `draw:line`) are imported and exported, anchored or in the line. Groups,
  polygons, curves, connectors, gradients and shape text in the line are not ported yet
- Insert > Shape: the Basic, Symbol, Arrow, Star, Callout and Flowchart shape submenus (generated
  from upstream's shape toolbars) and Line; drag on the page to draw the shape (Shift keeps it
  square, a click gives the default size, Escape cancels). Shapes are shaded as in Writer
  (`nColorData`)
- The web shell's own texts can be translated (`src/app/i18n.ts`, English and German so far)
- Fonts: font replacement profiles in Tools > Options (LibreOffice's metric-compatible table, a
  Google Fonts profile with Inter, TeX Gyre Termes and Fira Code without ligatures as defaults, and
  the user's own, cloned, imported or exported as JSON; optionally used even for installed fonts).
  All Google Fonts (about 2000, Fontsource on jsDelivr) load when a document uses them, by
  script; the font list offers a selection and, on request, all of them. Fonts are cached for
  offline use
- Tools > Options lists its pages (User Data, Fonts, Writing Aids) beside the selected page; the
  Fonts page has tabs for replacement profiles, default fonts and the font list
- Primary dialog buttons keep their colour when hovered
- Shapes: Area and Line (fill and line colour, line width) and rotation in the shape's dialog
  (Format > Position and Size, Area, Line); a double click edits a shape's text, Escape selects the
  shape again
- Markdown: open (.md, .markdown) and Save As, ported from LibreOffice's own Markdown filter
  (sw/source/filter/md): headings, emphasis, strikethrough, code spans and blocks, links, lists
  with nesting, start numbers and task items, tables with column alignment, block quotes,
  horizontal rules, images as data: URLs, and tracked changes as `<ins>`/`<del>` on export.
  markdown-it (CommonMark with GitHub tables) stands in for md4c; raw HTML keeps its text
- DOCX shapes with their own geometry (a:custGeom: guides, arcs, curves, path coordinate
  spaces) are read instead of shown as rectangles; shapes without an OOXML preset are written as
  a:custGeom
- Dialogs accept measurements off the spinner step (4.23 cm was rejected)
- Open dialog: Delete all removes every document stored in the browser except the open one
- Printing offers the document's paper and orientation (A4 landscape, Letter, ...) to the print dialog
- ODT polygons, polylines and paths (draw:polygon, draw:polyline, draw:path with lines, curves and
  arcs) are read instead of dropped; they save as custom shapes in ODT and as a:custGeom in DOCX
- Gradient fills of shapes (linear, axial, radial, ellipsoid, square, rectangular, with several
  colours): read from DOCX (a:gradFill) and ODT (draw:gradient), painted and exported to PDF in
  steps as LibreOffice does, and saved in both formats
- Word documents closer to Word's own layout (checked with `specs/writer/course_schedule_template.docx`):
  styles without basedOn use the document defaults instead of Normal's font, table cells with
  vertical text (btLr, tbRl) and vertical alignment, footnote numbers superscript once and
  followed directly by their text, no empty paragraph before a leading table, empty paragraphs
  as high as their paragraph mark
- Word templates (.dotx) open as new documents
- Word's ODT exports: style:writing-mode sideways-lr/sideways-rl and the page margin Word writes
  as a negative header or footer height are read; DOCX table borders inherit side by side from
  the table style
- A document opened as a copy says that it can be edited right away, with Edit document and
  Save As buttons
- Printing paints pages as SVG (vector graphics, text in the document's fonts) instead of 200 DPI
  images; "Save as PDF" in the print dialog embeds those fonts. The own PDF export is switched off
- Format > Text: overline, shadow, outline font effect and small capitals (painted as upstream,
  in the Character dialog, read and written in ODT and DOCX), and Change Case: UPPERCASE,
  lowercase, Sentence case, Capitalize Every Word, tOGGLE cASE, Cycle Case, half-width,
  full-width, Hiragana and Katakana, keeping the text's formatting
- Format > Lists: promote and demote with subpoints, move items up and down (with or without
  subpoints), jump to the next or previous item on the same level, insert unnumbered entry and
  add to list
- Format > Align Text > Top, Center, Bottom: the vertical alignment of table cells, or of the
  selected object
- Format > Image: Crop (the handles crop instead of resizing), Replace Image, Save Image and
  Compress Image (JPEG quality or lossless, new resolution)
- Format > Rotate or Flip: images rotate in quarter turns about their centre (laid out by their
  rotated bounds) and flip; shapes flip. Rotation, mirroring and the Alt Text dialog's title and
  description are kept in ODT and DOCX. Format > Name and Alt Text dialogs
- Format > Wrap: Wrap First Paragraph (`style:number-wrapped-paragraphs`) and Text Wrap
- Format > Image > Filter: Invert, Smooth, Sharpen, Remove Noise, Charcoal Sketch, Mosaic, Relief,
  Posterize, Pop Art, Aging and Solarization, ported from vcl's bitmap filters with the cui
  dialogs' parameters
- Format > Rotate or Flip > Rotate: the handles of a shape or image turn it about its centre
- Format > Spotlight: character direct formatting, paragraph styles and character styles marked
  in their style's colour (sfx2's ColorHash) with the style's number, and named in the tooltip
- Format > Bullets and Numbering: the Unordered, Ordered and Outline examples (the bullet library
  and the en_US locale's numberings and outlines), Position (followed by, tab stop, alignment,
  aligned at, indent at) and Customize (number, start, before, after, sublevels, character) for one
  level or all; Remove takes the selection out of its list
- Format > Title Page: convert existing pages or insert new ones at the document start or a page,
  a second title page with the Index page style, page numbering reset after the title pages and
  set on the first; one undo step. Radio buttons in dialogs no longer stretch to full width
- Format > Watermark: a turned, transparent Fontwork text centred on every page, in each page
  style's headers; kept in ODT (`draw:text-path`) and DOCX (VML text path, so Word's own text
  watermarks open too). Shapes draw their fill transparency on screen and in print
- File > Properties: the General page (type, size, created, modified, last printed, editing time,
  revision, Apply user data, Reset Properties, preferred image resolution) and the Description
  page. Document properties are kept in ODT `meta.xml` and DOCX `docProps/core.xml` and `app.xml`
  (they were dropped before); saving records the modification, revision and editing time, and
  printing the print date, as LibreOffice does. Images are inserted at the preferred resolution
- Format > Image > Graphic Size Check: lists the images with too few or too many pixels for their
  size at the preferred resolution, to mark or open their properties. BMP and WebP image sizes are
  now read from their headers
- Image colour: the image toolbar (graphicobjectbar) with Image Mode (grayscale, black/white,
  watermark) and Transparency, and Format > Image > Color's colorbar (red, green, blue, brightness,
  contrast, gamma). Painted with drawinglayer's colour modifiers on screen and in print; kept in ODT
  (`draw:color-mode`, `draw:luminance`, … `draw:image-opacity`) and DOCX (`a:grayscl`, `a:biLevel`,
  `a:lum`, `a:alphaModFix`, Word's washout as the watermark mode)
- Tables, cell selection and structure: a selection from one cell to another selects the
  rectangle of cells between them (SwTable::CreateSelection), painted as whole cells; formatting,
  paragraph styles, deleting and copying act on the selected cells. Table > Select > Cell, Row and
  Column; Merge Cells (with vertical merges, PrepareMerge); Split Cells into rows or columns; Merge
  Table and Split Table (with the four heading options); Insert > Rows and Columns dialogs
- Tables, sizes and properties: Table > Size (row height, minimal, optimal and distributed rows;
  column width, minimal, optimal and distributed columns, ported from AdjustCellWidth over the
  table's column borders), fixed row heights (content is clipped), Repeat Heading Rows, Allow Row
  to Break, Protect Cells and Unprotect (protected cells refuse edits), and Table Properties with
  its Table, Text Flow, Columns, Borders (SetTabBorders) and Background pages. The table toolbar
  shows in tables. Fixed heights, row split, table spacing and flow, and cell protection are kept
  in ODT; fixed heights and row split in DOCX
- Tables, converting, sorting and styles: Table > Convert > Text to Table (tabs, semicolons,
  paragraphs or another character; heading rows, don't split) and Table to Text; Table > Sort
  (up to three keys, numeric or alphanumeric, ascending or descending, rows or columns, below a
  repeated heading); Table > AutoFormat Styles with LibreOffice's built-in styles, read from
  `autotbl.fmt` at build time by a port of SwTableAutoFormatTable::Load (`npm run upstream:gen`).
  The applied style's name is kept in ODT (`table:template-name`)
- Tables, numbers and formulas: number formats for cells (a reduced SvNumberFormatter working on
  format codes: numbers, currency, percent, scientific, dates, times, booleans and text, with the
  language's notation through Intl), Table > Number Format with categories, options and the code,
  the number format toolbar buttons, Number Recognition (typed numbers, dates, percentages and
  currency amounts become values once the cursor leaves the cell), and table formulas: Edit
  Formula and AutoSum in the formula bar, SwCalc's operators and functions, cell references and
  ranges, also of other tables, recalculated when a cell changes. Values, number formats (as ODF
  data styles) and formulas are kept in ODT
- Tables across pages: a row that does not fit breaks at the page bottom and continues on the next
  page below the repeated heading rows (a follow row), unless it may not break, has a fixed
  height or is part of a vertical merge; a table that may not split moves to the next page whole
  when it fits there
- The table toolbar's Optimize, Borders, Border Style and Border Color popups
- Insert > Caption for tables: the caption paragraph above or below the table in the category's
  paragraph style (Caption, Illustration, Table, Text, Drawing, Figure), with a number range field
  numbered in document order in the chosen numbering; number ranges are kept in ODT
  (`text:sequence`) and DOCX (`SEQ`), and imported from both
- TIFF images: a reduced port of vcl's TIFF import (its own baseline decoder in place of libtiff:
  strips and tiles, uncompressed, LZW, PackBits and Deflate, the horizontal predictor, bilevel,
  grey, RGB, palette and CMYK with alpha), shown, printed and saved unchanged in DOCX and ODT
- DOCX: text boxes take theme colours for fill and outline, and their outline is centred on the
  shape's edge; pictures anchored to a character are placed beside it; objects positioned against
  the paragraph start below the previous paragraph's spacing (GetTopForObjPos); text without a size
  in the styles is 10 pt as in Word; cells' own margins (`w:tcMar`) are read
- Fonts: a name without a replacement of its own uses its family's (getMapName: "Cambria Math" is
  drawn with Cambria's replacement, Caladea)
- Text frames with vertical text (bottom to top or top to bottom): laid out along the frame's
  height and turned onto the page, with caret and mouse; from DOCX `wps:bodyPr vert` and ODT
  `style:writing-mode`, and saved in both
- Printing: content clipped and then rotated (vertical text in cells and frames) keeps its clip;
  the SVG clip goes on a group, since an element's own clip-path turns with its transform
- Formulas (LibreOffice Math): a port of starmath's parser (SmParser5), node tree and layout
  (Prepare and Arrange, SmRect), drawing (SmDrawingVisitor) and filters. Formulas are objects
  anchored as characters, aligned to the line's baseline (MathBaselineAlignment). Word equations
  (`m:oMath`, `m:oMathPara` with its justification) are read with SmOoxmlImport and written with
  SmOoxmlExport; ODT keeps them as embedded formula objects, read from their MathML (the StarMath
  annotation, or the presentation MathML Word writes) and written by SmXMLExport.
  Insert > Object > Formula Object opens a formula editor with the commands, a preview and the
  common elements; a double click on a formula edits it. OpenSymbol is drawn with STIX Two Math
- Linked text frames: Format > Frame and Object > Link Frames (then a click on an empty frame)
  and Unlink Frames, with SwDoc::Chainable's rules; the first frame's text flows through the
  chain, each frame taking the lines that fit (the first frame gets a fixed height). Chains are
  kept through renaming and deleting frames, in ODT (`draw:chain-next-name`) and DOCX
  (`wps:txbx` ids and `wps:linkedTxbx`)
- Contour wrap: Format > Wrap > Contour (and the object dialog's Contour and Outside only) wraps
  text around a graphic's contour, traced from it the first time (Bitmap::GetContour from the alpha
  mask, or from its edges, CreateAutoContour); Edit Contour edits it (AutoContour, moving, adding
  and deleting points). Contours are kept in ODT (`draw:contour-polygon`) and DOCX (`wp:wrapTight`
  and `wp:wrapThrough` with `wp:wrapPolygon`)
- Bookmarks (a reduced port of the MarkManager): positions that follow editing, with undo; kept in
  ODT (`text:bookmark`, `-start`, `-end`) and DOCX (`w:bookmarkStart`, `w:bookmarkEnd`, names as
  Word allows them). Ctrl/Cmd+click on a link into the document (`#name`) jumps to its bookmark,
  heading (`|outline`), table or frame (SwView::JumpToSwMark).
- Insert > Bookmark (SwInsertBookmarkDlg): the bookmarks with page, name and text, sortable by
  column; insert with a proposed name, go to, delete several at once, rename (SwRenameXNamedDlg)
  and edit a bookmark's text in place. Tools > Protect Document > Protect Fields and Protect
  Bookmarks (SwPaM::HasReadonlySel, MarkManager::isBookmarkDeleted), kept in ODT settings. A click
  on a cross-reference, as on a hyperlink, goes to what it refers to (SwCursorShell::GotoRefMark).
- Table of contents: entries link to their headings' cross-reference bookmarks in the "Index Link"
  style, as Writer's default index does. A Word index imports as an index (Update Index works), its
  entries without Word's Hyperlink character style, so they are black and not underlined.
- DOCX: a page break alone in its paragraph moves to the next paragraph, which loses its upper
  spacing (deferred breaks, as writerfilter does); table styles' shading and cell borders, with
  their banded rows and columns and first and last row and column formats (tblLook); tables with an
  automatic width are as wide as their grid, aligned as `w:jc` says.
- DOCX, checked against two sample documents: page and column breaks inside a paragraph split it
  there (the rest breaking before); a table style's paragraph and character properties, also those
  of its conditional formats, apply to cell paragraphs whose own style does not set them
  (ApplyParagraphPropertiesFromTableStyle); percentage table widths are relative widths (also in
  ODT and DOCX export); a continuous section break stays on the page unless the orientation
  changes, and an empty paragraph holding only section properties goes
- Layout: proportional line spacing below 100% shrinks a paragraph's first line too
  (PROP_LINE_SPACING_SHRINKS_FIRST_LINE, kept in ODT settings); objects positioned from the page or
  its margins are in place for all of their page's text, also above their anchor paragraph
- Character borders (`w:bdr`, `fo:border` on text): one line around the text, merged between
  neighbouring runs
- Hyperlinks: hovering one shows "Ctrl-click to open hyperlink" with its target, and Tools >
  Options > Writing has LibreOffice's "Ctrl-click required to open hyperlinks" (off: a plain click
  follows links)
- DOCX: up to Word 2010, a table's indent is to its first cell's text (the table starts that
  cell's margin further left); `overrideTableStyleFontSizeAndJustification` is honoured
- Font size box: Enter applies the typed size and returns to the text without a new paragraph;
  its list offers LibreOffice's standard sizes (FontList::aStdSizeAry, 6 to 96 pt) with the same
  arrow and popup as the font name box, and the chosen size shows at once; Up and Down step
  through the sizes, Alt+Down opens the list, Escape restores the size
- Font name box: previews of fonts (Tools > Options > Fonts), each name drawn in its font, with the
  five fonts chosen last at the top, type-ahead and keyboard navigation; off with all fonts listed
- The font name and size boxes, with their lists and previews, also in Format > Character, the
  paragraph style dialog, Format > Watermark and the font replacement options
- Tables are resized with the mouse, as in Writer: over a column border or the table's right edge
  the pointer becomes a column resizer, over a row's bottom border a row resizer, and dragging
  shows a guide line. A column border moves on its own; with Shift the columns to its right move
  with it, with Ctrl (Cmd on macOS) they are resized proportionally. A row gets the dragged height
  as its minimum. Escape cancels, and Edit > Undo takes it back. The table's left edge cannot be
  dragged yet
- File > Autosave: on (the default), every change is stored in the browser at once instead of
  after a pause; off, only File > Save stores it, and opening or creating another document first
  asks to save the changes (sfx2's "Save Document?" query), as does closing the tab. The setting is
  kept for every document opened later
- File menu without Print Preview, Printer Settings and Exit, which the browser provides itself
- Insert > Formatting Mark complete: non-breaking hyphen, soft hyphen, narrow no-break space,
  zero-width space, word joiner and the left-to-right and right-to-left marks besides the no-break
  space. Line breaking follows them (SwTextFormatter::NewPortion): a soft hyphen has no width and
  shows as a shaded hyphen where the line breaks, a non-breaking hyphen shows as a hyphen and never
  breaks, a zero-width space allows a break (shown as a small slash with formatting marks on), a
  word joiner forbids one. DOCX writes them as `w:noBreakHyphen` and `w:softHyphen`
- Table borders: a wider area around a column or row border turns the pointer into a resizer
- Menu (in place of Window, which a browser tab does not need) chooses between Classic, the menu
  bar and toolbars, and Ribbon: Writer's tabbed notebookbar (`notebookbar.ui`, generated like the
  menus) as one row of commands per tab, with LibreOffice's quick access buttons (Save, Undo, Redo,
  Print) beside the tabs and the classic menus behind a menu button. The Table, Image, Draw and
  Object tabs appear with their context and are selected as NotebookbarTabControl::SetContext does.
  A tab with fewer than 20 commands names them beside their icons; commands that do not fit scroll
  sideways, also with the mouse wheel, and fade out at the edge where more are hidden. The choice is
  kept for later sessions
- The document name is a field beside the tabs (or in the menu bar): always shown, renamed by typing
  in it
- The shell's own texts and language names follow the language the menus exist in (English), not the
  browser's first language, so a German browser no longer mixes German dialogs into English menus
- Icon themes (Tools > Options > View > Icon theme): Colibre or Material Line Icons (line-md, MIT),
  generated by `tools/build/gen-icon-themes.ts` with each icon frozen at the end of its drawing
  animation. Commands line-md has no fitting icon for keep Colibre's, shown in grey
- Keyline Icons (MIT) as a third icon theme, with icons for 115 commands, the character formatting
  and table commands among them
- Keyline Icons completed with 37 icons of this project's own in its style (paragraph marks, sub- and
  superscript, page break, notes, text wrap, paragraph spacing, number formats and more), so the
  toolbar no longer shows Colibre stand-ins
- Material Line Icons completed with Google's Material Symbols (Apache 2.0, rounded outline style)
  for the 97 commands line-md has no icon for, so it no longer shows Colibre stand-ins either
- The ribbon's command bar has a thin border instead of a shadow
- The editor starts with the ribbon and Fluent UI System Icons (outline) until another choice is made
- Fixed: a submenu closed while the pointer crossed the small gap to it (menus, the ribbon's menu
  button, context menus)
- Font colour and character highlighting open a colour window: Automatic or No Highlighting (as in
  LibreOffice, Automatic also overrides a style's colour), the recent colours, the colours the
  document uses, and Custom Color… with the browser's colour picker, which applies the colour as
  soon as it is chosen. ODT keeps Automatic as `style:use-window-font-color` (XMLIsAutoColorPropHdl)
- The font colour and highlighting buttons use the icon theme's icons, with the colour at the cursor
  in the icon's colour area (also in dark mode); the colour window's entries have icons of the
  theme too, aligned with its swatches. Keyline Icons got the icons it still lacked (double
  underline, overline, lowercase, small capitals, paragraph, rotate 180°, font colour, highlighting)
- DOCX: anchored groups (wpg:wgp) are split into their pictures, text boxes and shapes, each placed
  where the group puts it (oox Shape::createAndInsert's child coordinates), nested groups included.
  Before, only one picture or text box was kept, stretched to the group's size (a header's round logo
  became a page-wide ellipse). Inline, rotated and aligned groups are still reduced to one object
- Objects anchored in table cells make the cell's text wrap around them by their wrap mode (only the
  objects anchored in the same cell count, as with "Follow text flow"); before, every object in a
  cell behaved as wrap through. Row heights are measured with the wrapped lines
- A section that begins with a table puts its page style and page number restart on the table
  (SwFormatPageDesc of the table's format, as writerfilter's dummy paragraph handover does);
  before, they went to the first paragraph after the table, so the table stayed on the previous
  page style and was numbered on. Kept by ODT (style:master-page-name on the table style) and DOCX
- Word layout: the empty paragraph carrying a section break before a new page stays on its page even
  below the bottom margin, as in Word, instead of taking a blank page of its own (a cover page ending
  in a table was followed by an empty page)
- Word 97-2003 documents (.doc, .dot) open, first milestone: the compound document (sot's
  storage), the FIB, the piece table, the character and paragraph FKPs and their common sprms,
  the style sheet, the fonts and the sections' page geometry (sw/source/filter/ww8, reduced).
  Tables (their cells become paragraphs), lists, fields (their results are kept), pictures,
  footnotes, endnotes, headers and footers, comments and text boxes are reported as missing;
  Word 6/95 and older formats are refused with a message. 260 of LibreOffice's 339 test .doc
  files open (the others are older formats or not Word files)
- Word 97-2003 documents, second milestone: tables (WW8TabDesc: cell widths from sprmTDefTable,
  borders, shading, vertical alignment, horizontal and vertical merges, row heights, heading rows;
  differently positioned tables kept apart) and headers and footers per section (first page and
  even pages, linked to the previous section when empty, the margins holding them), with PAGE and
  NUMPAGES as fields. Nested tables are flattened into the outer cell
- Word 97-2003 documents, third milestone: lists (WW8ListManager: one numbering rule per list
  override, the levels' numbering types, number texts with their placeholders, bullets with their
  fonts, alignment, label separation and indents; styles' lists too). Overrides of single levels
  are not read
- Font families: a document's fonts keep their family (SvxFontItem's FontFamily) from the .doc
  font table and ODT's style:font-family-generic, and a font the system lacks falls back to a font
  of that family (a serif for "Bitstream Charter", not the default sans-serif)
- Word 97-2003 documents, fourth milestone: inline pictures (ImportGraf: the PICF's goal size,
  scaling and cropping; the image from the shape's BLIP or the drawing group's BLIP store, with
  msdffimp's GetBLIPDirect: PNG, JPEG, DIB as BMP, TIFF, EMF and WMF inflated); form field data
  is not mistaken for pictures. Also: sprmPHugePapx (row definitions too large for their FKP page,
  in the Data stream), row definitions in the piece's Prm, and a first section's own start page
  number
- Word 97-2003 documents, fifth milestone: floating objects. The FSPAs of the main text and the
  headers place each object (rectangle, page or text relation, posh/posv alignment, wrap mode and
  side, wrap distances, behind the text); its shape comes from the drawing (msdffimp: FSP, FOPT,
  group rectangles and child anchors): pictures from the BLIP store, text boxes as text frames
  with their story's text, fill, line and insets, custom shapes by their MSO type
  (EnhancedCustomShapeTypeNames, now generated by gen-shapes as mso-spt-names.json) with fill,
  line and flips, groups split into their shapes. OfficeArt property values are signed, so
  damaged distances no longer blow up the layout
- Word 97-2003 documents: footnotes and endnotes (Read_Ftn: the reference marks' PLCs and each
  note's text range in its story, built into note sections as for DOCX)
- Word 97-2003 documents: fields. HYPERLINK (with \l bookmarks) becomes a link on its result,
  TOC marks its result's paragraphs as the index (with its outline levels), SEQ becomes a number
  range field as for DOCX (DomainMapper's SimpleField is shared)
- Word 97-2003 documents: comments (Read_And: the ATRDs' authors from GrpXstAtnOwners, the dates
  of Word 2002 and later from AtrdExtra, the text from the comment story, and the commented range
  from the annotation bookmarks)
- Word 97-2003 documents: nested tables. Tables are built per nesting level (sprmPItap); nested
  tables end their cells with sprmPFInnerTableCell and their rows with sprmPFInnerTtp, and are
  built inside their outer cell
- Word 97-2003 documents: tracked changes. Revision marks (sprmCFRMarkIns, sprmCFRMarkDel with
  their authors from SttbfRMark and DTTM times) become insertions and deletions, of text and of
  paragraph marks; the DOP's fRevMarking turns recording on. Before, deleted text showed as normal
  text
- Word 6.0 and 95 documents open (nFib 101 to 105, bVer67): the Word 6 FIB layout (rgfclcb at
  0x58, bin table pages and counts), 8-bit text in the character set of each run's font
  (GetCurrentCharSet, GetFIBCharset), the 16-bit text of the Asian versions (fExtChar: double-byte
  codes from 0x3000 on), two-byte bin table entries with GeneratePLCF's consecutive pages, 7-byte
  BXs, 8-bit style, font and author names, the sparse header and footer table (grpfIhdt of the DOP
  and of each section), Word 6 pictures (a metafile after the PICF) and comments (WW67_ATRD). The
  one-byte sprms are sized as GetWW6SprmSearcher does (with the CJK variant's font sprms) and
  translated into the Word 97 sprms the reader handles, BRCVer6 borders and Ver6 table cells
  converted. Not yet: drawn objects (Plcfdoa)
- Word documents: a field nested in another's instruction no longer shows its result, and SET
  fields show nothing, as in Word; damaged FIBs can no longer claim tables larger than the file
- Word 6 automatic numbering: paragraphs numbered by sprmPNLvlAnm with their ANLDs (and the
  section's OLST for outline levels) become lists, as ww8par2's StartAnl, NextAnlLine and
  StopAnlToRestart build them: consecutive numbered paragraphs share a rule, a new run restarts,
  an outline continues across numbered runs, pauses are not counted; styles with outline levels
  or numbering (Read_ANLevelNo, Read_ANLevelDesc) carry their rule; symbol font bullets become
  Unicode
- Word tables: sprmTInsert, sprmTDelete and sprmTDxaCol change a row's cells as WW8TabBandDesc's
  ProcessSprmTInsert, ProcessSprmTDelete and ProcessSprmTDxaCol do (no document in LibreOffice's
  test set needs them: where they occur, a later sprmTDefTable redefines the row)
- List number types beyond 1, A, a, I and i, from i18npool's DefaultNumberingProvider and
  NativeNumberSupplier: ordinals (1st), number names (One, First), zero-padded numbers (01, 001),
  circled numbers, Chicago footnote symbols, Greek, Cyrillic, Hebrew, Arabic, Persian, Thai and
  other alphabets, and the Chinese, Japanese and Korean counting systems. Word documents (.doc and
  .docx) keep them, and ODT and DOCX save them (ODF names them by the provider's identifiers, as
  LibreOffice does). Number names follow the paragraph's language: English, German and Chinese;
  upstream's libnumbertext covers more languages, the others fall back to English here
- Form fields: Word's text form fields, check boxes and drop-downs become fieldmarks, as
  LibreOffice imports them (ODF_FORMTEXT, ODF_FORMCHECKBOX, ODF_FORMDROPDOWN) with their parameters:
  from .doc files (the FFData that WW8FormulaControl::FormulaRead reads, named after the bookmark
  around the field, as WW8PLCFx_Book::GetBookmark finds it), from DOCX `w:ffData`
  (FormControlHelper) and from ODT `field:fieldmark`. They are shown as Writer's ExpandFieldmark
  shows them (☐ or ☒, the selected entry, the text field's result), a click toggles a check box
  (undoable), and ODT and DOCX save them. Reduced: a text form field is one placeholder whose text
  cannot yet be edited in place, and a drop-down's entry cannot yet be chosen
- Fluent UI System Icons (Microsoft, MIT) as icon themes: the outline (regular) style for 167
  commands, and a colour version of the same outlines in the style of Office on the web: grey, with
  coloured badges (a green plus, a red cross), pencils, inserted rows and columns, brush head and
  eraser, and a few icons wholly in a muted colour (accept, reject, page numbers). Icon themes other
  than Colibre load only when chosen
- Context menus: right-click (or Shift+F10 and the menu key) opens the context menu of what is
  under the pointer, generated from Writer's own popup menus (`sw/uiconfig/swriter/popupmenu`): the
  text's, a table's, an image's, a frame's, a shape's, a shape's text and a formula's. As in
  Writer, the object under the pointer is selected first, the cursor moves there unless it is over
  the selection, misspelled words keep their spelling menu, and disabled entries are hidden
- Windows metafiles: WMF and EMF pictures display, print and are saved as they are. emfio's
  WmfReader and EmfReader (reduced) read them through MtfTools into a GDIMetaFile, which is drawn
  as SVG (vector in print), with the XOR paint trick of old WMF logos recognised. DOCX pictures
  and VML pictures (`v:imagedata`, also the preview of an embedded object) of `.wmf` and `.emf`,
  ODT pictures of `image/x-wmf` and `image/x-emf`; EMF+ records are skipped in favour of the EMF
  ones. Found with the header logo and licence badge of `specs/writer/math.docx`. SVG pictures now
  also decode in browsers whose `createImageBitmap` does not read SVG
