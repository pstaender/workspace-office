// The views' tabs above the edit view (sd's ViewTabBar, View > Views Tab Bar): Normal, Outline,
// Notes and Slide Sorter. In a master view the first tab is the Master Slide, Notes the Master Notes.
import type { Controller, MainView } from '../controller.ts';
import { dispatch } from '../commands.ts';
import { STR_NORMAL_MODE, STR_NOTES_MASTER_MODE, STR_NOTES_MODE, STR_OUTLINE_MODE, STR_SLIDE_MASTER_MODE, STR_SLIDE_SORTER_MODE } from '@lo/sd/inc/strings.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { tooltip } from './labels.ts';
import { VIEW_COMMANDS } from '../commands.ts';

export function ViewTabs({ c }: { c: Controller }) {
  const bMaster = c.isMasterView();
  const tabs: [MainView, string][] = [
    ['normal', bMaster && c.mainView === 'normal' ? STR_SLIDE_MASTER_MODE : STR_NORMAL_MODE], ['outline', STR_OUTLINE_MODE],
    ['notes', bMaster && c.mainView === 'notes' ? STR_NOTES_MASTER_MODE : STR_NOTES_MODE], ['sorter', STR_SLIDE_SORTER_MODE],
  ];
  const go = (v: MainView) => { if (v !== c.mainView) dispatch(c, VIEW_COMMANDS[v]); };
  return (
    <div className="view-tabs" role="tablist" aria-label={tooltip('.uno:ToggleTabBarVisibility')} data-testid="view-tabs"
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const l = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')];
        l[(l.indexOf(document.activeElement as HTMLElement) + d + l.length) % l.length]!.focus();
      }}>
      {tabs.map(([v, name]) => (
        <button key={v} role="tab" data-testid={`view-tab-${v}`} aria-selected={v === c.mainView} tabIndex={v === c.mainView ? 0 : -1} className={v === c.mainView ? 'on' : ''}
          disabled={!!c.slideShow} onClick={() => go(v)}>{SdResId(name)}</button>
      ))}
    </div>
  );
}
