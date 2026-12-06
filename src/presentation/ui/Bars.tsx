// Presentation's bars: the standard bar and the slide bar (Impress's commontaskbar) with the
// commands that work, and the status bar (the slide number, the layout, the zoom).
import type { Controller } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { toolbars } from './labels.ts';
import { ToolButton, isImplemented } from '@shell/ui/Bars.tsx';
import { t } from '@shell/i18n.ts';
import { autoLayoutName } from './layouts.ts';

export { MenuBar } from '@shell/ui/Bars.tsx';

export function ToolBar({ c }: { c: Controller }) {
  // Only commands that work are shown: unlike the menus, the toolbar stays minimal.
  const items = (name: string) => toolbars[name]!.filter((tb) => tb.sep || (tb.visible && tb.cmd && isImplemented(tb.cmd)));
  const tidy = (list: typeof toolbars[string]) => list.filter((tb, i) => !tb.sep || (i > 0 && !list[i - 1]!.sep && i < list.length - 1));
  const render = (list: typeof toolbars[string]) => tidy(list).map((tb, i) => (tb.sep ? <span key={i} className="tool-sep" /> : <ToolButton key={tb.cmd} c={c} cmd={tb.cmd!} />));
  return (
    <div className="toolbar" role="toolbar" aria-label={t('presentation.toolbar')}>
      {render(items('standardbar'))}
      <span className="tool-sep" />
      {render(items('commontaskbar'))}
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
