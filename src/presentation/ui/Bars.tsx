// Presentation's bars: the standard bar and the slide bar (Impress's commontaskbar) with the
// commands that work, the Drawing toolbar (its shape toolboxes as popups) followed, while drawing
// objects are marked, by the drawing object bar (Line and Filling: their line and fill controls),
// and the status bar (the slide number, the layout, the zoom).
import type { Controller } from '../controller.ts';
import { dispatch, ToolboxTools } from '../commands.ts';
import { toolbars, tooltip } from './labels.ts';
import { ToolButton, ToolPopup, isImplemented } from '@shell/ui/Bars.tsx';
import { DRAW_CONTROLS, drawControl } from '@shell/ui/DrawControls.tsx';
import { t } from '@shell/i18n.ts';
import { autoLayoutName } from './layouts.ts';

export { MenuBar } from '@shell/ui/Bars.tsx';

/** A toolbox of the drawing toolbar: its tools in a popup (SvxTbxCtlCustomShapes). */
const ToolboxPopup = ({ c, cmd }: { c: Controller; cmd: string }) => <ToolPopup key={cmd} c={c} cmd={cmd} options={ToolboxTools(cmd).map((x, i): [number, string] => [i, tooltip(x)])} />;

export function ToolBar({ c }: { c: Controller }) {
  const marked = !c.textEdit && !c.slideShow ? c.view.GetMarkedObjectList() : [];
  const bShapes = marked.length > 0 && marked.every((o) => !!o.mpShape);
  // Only commands that work are shown: unlike the menus, the toolbar stays minimal.
  const shown = (cmd: string) => isImplemented(cmd) || ToolboxTools(cmd).length > 0 || (bShapes && DRAW_CONTROLS.has(cmd));
  const items = (name: string) => toolbars[name]!.filter((tb) => tb.sep || (tb.visible && tb.cmd && shown(tb.cmd)));
  const tidy = (list: typeof toolbars[string]) => list.filter((tb, i) => !tb.sep || (i > 0 && !list[i - 1]!.sep && i < list.length - 1));
  const render = (list: typeof toolbars[string]) => tidy(list).map((tb, i) => (tb.sep ? <span key={i} className="tool-sep" />
    : ToolboxTools(tb.cmd!).length ? <ToolboxPopup key={tb.cmd} c={c} cmd={tb.cmd!} />
    : (bShapes ? drawControl(c, tb.cmd!, marked.length === 1 ? marked[0]!.mpShape : null) : undefined) ?? <ToolButton key={tb.cmd} c={c} cmd={tb.cmd!} />));
  // the drawing toolbar's colour controls only for shapes (they set the marked shapes' line and fill)
  const drawing = items('toolbar').filter((tb) => tb.sep || !DRAW_CONTROLS.has(tb.cmd!) || bShapes);
  return (
    <div className="toolbar" role="toolbar" aria-label={t('presentation.toolbar')}>
      {render(items('standardbar'))}
      <span className="tool-sep" />
      {render(items('commontaskbar'))}
      <div className="tool-break" role="group" aria-label={tooltip('.uno:InsertDraw')}>
        {render(drawing.filter((tb) => tb.sep || !DRAW_CONTROLS.has(tb.cmd!)))}
        {marked.length > 0 && <><span className="tool-sep" />{render(items('drawingobjectbar'))}</>}
      </div>
    </div>
  );
}

export function StatusBar({ c }: { c: Controller }) {
  const layout = c.currentLayout();
  return (
    <div className="statusbar" role="status">
      <span data-testid="slide-status">{t('presentation.slideOf', { n: c.curPage + 1, count: c.slideCount() })}</span>
      {layout !== null && <span>{autoLayoutName(layout)}</span>}
      {c.slide().IsExcluded() && <span>{t('presentation.hidden')}</span>}
      <span className="spacer" />
      <button aria-label={t('presentation.zoomOut')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomMinus')}>−</button>
      <input aria-label={t('presentation.zoom')} data-testid="zoom-slider" type="range" min={20} max={400} value={Math.round(c.viewZoom() * 100)} onChange={(e) => c.setZoom(Number(e.target.value) / 100)} />
      <button aria-label={t('presentation.zoomIn')} onMouseDown={(e) => e.preventDefault()} onClick={() => dispatch(c, '.uno:ZoomPlus')}>+</button>
      <span className="zoom-value">{Math.round(c.viewZoom() * 100)}%</span>
    </div>
  );
}
