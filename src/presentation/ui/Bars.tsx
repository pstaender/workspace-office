// Presentation's bars: the standard bar and the slide bar (Impress's commontaskbar) with the
// commands that work, the Drawing toolbar (its shape toolboxes as popups) followed, while drawing
// objects are marked, by the drawing object bar (Line and Filling: their line and fill controls),
// or while a text is edited (as sd's ToolBarRules switch them), by the Text Formatting bar (the font name,
// size and colour controls, the character and paragraph attributes); and the status bar (the
// slide number, the layout, the zoom).
import { MAX_SLIDES_PER_ROW, type Controller } from '../controller.ts';
import { dispatch, LINE_SPACINGS, ToolboxTools } from '../commands.ts';
import { IterTextObjects } from '../objectpath.ts';
import { ALIGN_COMMANDS, objectShape, SHAPE_HOST } from '../objectcommands.ts';
import { toolbars, tooltip } from './labels.ts';
import { ToolButton, ToolPopup, isImplemented } from '@shell/ui/Bars.tsx';
import { FontNameBox, FontSizeBox } from '@shell/ui/FontBoxes.tsx';
import { ColorControl } from '@shell/ui/ColorWindow.tsx';
import { applyCharItems, canFormatText, charAttribs } from '../textformat.ts';
import type { ReactNode } from 'react';
import { DRAW_CONTROLS, drawControl } from '@shell/ui/DrawControls.tsx';
import { t } from '@shell/i18n.ts';
import { autoLayoutName } from './layouts.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_MASTERSLIDE_LABEL, STR_OUTLINE_MODE, STR_SLIDE_MASTER_MODE } from '@lo/sd/inc/strings.ts';

export { MenuBar } from '@shell/ui/Bars.tsx';

/** A toolbox of the drawing toolbar: its tools in a popup (SvxTbxCtlCustomShapes). */
const ToolboxPopup = ({ c, cmd }: { c: Controller; cmd: string }) => <ToolPopup key={cmd} c={c} cmd={cmd} options={ToolboxTools(cmd).map((x, i): [number, string] => [i, tooltip(x)])} />;

/** 1/100 mm in points, to a tenth */
const mm100ToPt = (n: number) => Math.round((n * 72 / 2540) * 10) / 10;

/** The Text Formatting bar's own controls: the font name and size boxes and the font colour. */
function textControl(c: Controller, cmd: string): ReactNode | undefined {
  const r = charAttribs(c);
  switch (cmd) {
    case '.uno:CharFontName': {
      const font = r.EE_CHAR_FONTINFO ?? '';
      return <FontNameBox key={cmd} c={c} font={font} families={c.fonts.listFonts([...(font ? [font] : []), ...c.documentFonts()])} onApply={(name) => applyCharItems(c, { EE_CHAR_FONTINFO: name })} />;
    }
    case '.uno:FontHeight':
      return <FontSizeBox key={cmd} c={c} size={r.EE_CHAR_FONTHEIGHT !== undefined ? mm100ToPt(r.EE_CHAR_FONTHEIGHT) : NaN} onApply={(pt) => applyCharItems(c, { EE_CHAR_FONTHEIGHT: Math.round(pt * 2540 / 72) })} />;
    case '.uno:Color':
      return <ColorControl key={cmd} c={c} kind="font" value={'EE_CHAR_COLOR' in r ? r.EE_CHAR_COLOR ?? null : undefined} used={() => [...usedColors(c)]} />;
    case '.uno:CharBackColor':
      return <ColorControl key={cmd} c={c} kind="highlight" value={'EE_CHAR_BKGCOLOR' in r ? r.EE_CHAR_BKGCOLOR ?? null : undefined} used={() => [...usedColors(c)]} />;
    case '.uno:LineSpacing':
      return <ToolPopup key={cmd} c={c} cmd={cmd} options={LINE_SPACINGS.map((n): [number, string] => [n, `${n}%`])} />;
    default: return undefined;
  }
}
const TEXT_CONTROLS = new Set(['.uno:CharFontName', '.uno:FontHeight', '.uno:Color', '.uno:CharBackColor', '.uno:LineSpacing']);

/** The colours the presentation's texts and styles use (for the colour window). */
function usedColors(c: Controller): Set<string> {
  const out = new Set<string>();
  for (const s of c.doc.GetStyleSheetPool().GetStyles()) { const v = s.GetItemSet().EE_CHAR_COLOR; if (v) out.add(v.toLowerCase()); }
  for (const o of IterTextObjects(c.slide())) for (const p of o.GetOutlinerParaObject()?.GetParagraphs() ?? []) for (const a of p.maCharAttribs ?? []) if (a.aItems.EE_CHAR_COLOR) out.add(a.aItems.EE_CHAR_COLOR.toLowerCase());
  for (const o of IterTextObjects(c.slide())) for (const p of o.GetOutlinerParaObject()?.GetParagraphs() ?? []) for (const a of p.maCharAttribs ?? []) if (a.aItems.EE_CHAR_BKGCOLOR) out.add(a.aItems.EE_CHAR_BKGCOLOR.toLowerCase());
  return new Set([...out].slice(0, 16));
}

export function ToolBar({ c }: { c: Controller }) {
  const marked = !c.textEdit && !c.outline && !c.slideShow ? c.view.GetMarkedObjectList() : [];
  // the line and fill the controls show: a single object's, or a group's first
  const pShaped = marked.length === 1 ? SHAPE_HOST.marked(c)[0] : undefined, shape = pShaped ? objectShape(c, pShaped) : null;
  const bShapes = marked.length > 0;
  // Only commands that work are shown: unlike the menus, the toolbar stays minimal.
  const shown = (cmd: string) => isImplemented(cmd) || ToolboxTools(cmd).length > 0 || (bShapes && DRAW_CONTROLS.has(cmd));
  const items = (name: string) => toolbars[name]!.filter((tb) => tb.sep || (tb.visible && tb.cmd && shown(tb.cmd)));
  const tidy = (list: typeof toolbars[string]) => list.filter((tb, i) => !tb.sep || (i > 0 && !list[i - 1]!.sep && i < list.length - 1));
  const render = (list: typeof toolbars[string]) => tidy(list).map((tb, i) => (tb.sep ? <span key={i} className="tool-sep" />
    : tb.cmd === '.uno:ObjectAlign' ? <ToolPopup key={tb.cmd} c={c} cmd={tb.cmd} options={ALIGN_COMMANDS.map((x, k): [number, string] => [k, tooltip(x)])} />
    : ToolboxTools(tb.cmd!).length ? <ToolboxPopup key={tb.cmd} c={c} cmd={tb.cmd!} />
    : (bShapes ? drawControl(c, tb.cmd!, shape) : undefined) ?? <ToolButton key={tb.cmd} c={c} cmd={tb.cmd!} />));
  // the Text Formatting bar while a text is edited (its commands that work)
  const bText = !!c.activeEdit && canFormatText(c);
  const textItems = bText ? toolbars['textobjectbar']!.filter((tb) => tb.sep || (tb.visible && tb.cmd && (isImplemented(tb.cmd) || TEXT_CONTROLS.has(tb.cmd)))) : [];
  const renderText = (list: typeof toolbars[string]) => tidy(list).map((tb, i) => (tb.sep ? <span key={i} className="tool-sep" /> : textControl(c, tb.cmd!) ?? <ToolButton key={tb.cmd} c={c} cmd={tb.cmd!} />));
  // the drawing toolbar's colour controls only for shapes (they set the marked shapes' line and fill)
  // (what the object bar beside it has as well, while objects are marked, only there)
  const objectBar = marked.length > 0 && !bText ? items('drawingobjectbar') : [];
  const drawing = items('toolbar').filter((tb) => tb.sep || (!DRAW_CONTROLS.has(tb.cmd!) && !objectBar.some((x) => x.cmd === tb.cmd)));
  return (
    <div className="toolbar" role="toolbar" aria-label={t('presentation.toolbar')}>
      {render(items('standardbar'))}
      <span className="tool-sep" />
      {/* the master view's toolbar in place of the slides' (DrawViewShell::ChangeEditMode) */}
      {c.isMasterView() ? <span role="group" aria-label={SdResId(STR_SLIDE_MASTER_MODE)} data-testid="master-view-bar" className="master-view-bar">{render(toolbars['masterviewtoolbar']!)}</span> : render(items('commontaskbar'))}
      {/* the outline has its own toolbar in place of the drawing one (OutlineViewShell), the slide sorter none */}
      {c.outline && <div className="tool-break" role="group" aria-label={SdResId(STR_OUTLINE_MODE)} data-testid="outline-toolbar">{render(items('outlinetoolbar'))}</div>}
      {!c.outline && c.mainView !== 'sorter' && <div className="tool-break" role="group" aria-label={tooltip('.uno:InsertDraw')}>
        {render(drawing)}
        {objectBar.length > 0 && <><span className="tool-sep" />{render(objectBar)}{drawControl(c, '.uno:FillColor', shape)}</>}
      </div>}
      {!c.slideShow && !c.outline && c.mainView !== 'sorter' && c.tables.GetTable() && <div className="tool-break" role="group" aria-label={tooltip('.uno:TableMenu')} data-testid="table-bar">{render(items('tableobjectbar').filter((tb) => tb.cmd !== '.uno:InsertTable' && !DRAW_CONTROLS.has(tb.cmd ?? '')))}</div>}
      {bText && <div className="tool-break" role="group" aria-label={tooltip('.uno:FontDialog')} data-testid="text-formatting-bar">{renderText(textItems)}</div>}
    </div>
  );
}

export function StatusBar({ c }: { c: Controller }) {
  const layout = c.currentLayout();
  // the slide sorter's zoom is its slides in a row (its slider goes from many to few)
  const bSorter = c.mainView === 'sorter';
  return (
    <div className="statusbar" role="status">
      <span data-testid="slide-status">{c.isMasterView() ? `${SdResId(STR_MASTERSLIDE_LABEL)} ${c.slide().GetName()}` : t('presentation.slideOf', { n: c.curPage + 1, count: c.slideCount() })}</span>
      {layout !== null && !c.isMasterView() && <span>{autoLayoutName(layout)}</span>}
      {c.slide(c.curPage).IsExcluded() && <span>{t('presentation.hidden')}</span>}
      <span className="spacer" />
      <button aria-label={t('presentation.zoomOut')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomMinus')}>−</button>
      {bSorter ? <input aria-label={t('presentation.slidesPerRow')} data-testid="zoom-slider" type="range" min={1} max={MAX_SLIDES_PER_ROW} value={MAX_SLIDES_PER_ROW + 1 - c.slidesPerRow} onChange={(e) => c.setSlidesPerRow(MAX_SLIDES_PER_ROW + 1 - Number(e.target.value))} />
        : <input aria-label={t('presentation.zoom')} data-testid="zoom-slider" type="range" min={20} max={400} value={Math.round(c.viewZoom() * 100)} onChange={(e) => c.setZoom(Number(e.target.value) / 100)} />}
      <button aria-label={t('presentation.zoomIn')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomPlus')}>+</button>
      <span className="zoom-value">{bSorter ? t('presentation.perRow', { n: c.slidesPerRow }) : `${Math.round(c.viewZoom() * 100)}%`}</span>
    </div>
  );
}
