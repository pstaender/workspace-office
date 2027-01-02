import { useSyncExternalStore } from 'react';
import type { Controller } from '../controller.ts';
import { MenuBar, StatusBar, ToolBar } from './Bars.tsx';
import { Ribbon } from './Ribbon.tsx';
import { Navigator } from './Navigator.tsx';
import { SlidePane } from './SlidePane.tsx';
import { SlideView } from './SlideView.tsx';
import { OutlineView } from './OutlineView.tsx';
import { ViewTabs } from './ViewTabs.tsx';
import { SlideShow } from './SlideShow.tsx';
import { AnimationPane } from './AnimationPane.tsx';
import { TransitionPane } from './TransitionPane.tsx';
import { Dialogs } from './Dialogs.tsx';
import { FindPanel } from './TextDialogs.tsx';
import { FullScreenBar, MessageBar, OpeningIndicator, useAppWindow } from '@shell/ui/AppFrame.tsx';

export function App({ c }: { c: Controller }) {
  const version = useSyncExternalStore(c.subscribe, c.getVersion);

  useAppWindow(c);

  return (
    <div className={`app${c.uiMode === 'ribbon' ? ' ribbon-mode' : ''}${c.fullScreen ? ' fullscreen' : ''}`}>
      {/* Full screen hides the bars and docked windows (SfxWorkWindow in full screen mode). */}
      {c.fullScreen ? <FullScreenBar c={c} /> : c.uiMode === 'ribbon' ? <Ribbon c={c} /> : <>
        <MenuBar c={c} />
        <ToolBar c={c} />
      </>}
      <MessageBar c={c} />
      <FindPanel c={c} />
      <div className="workspace">
        {c.slidePane && !c.fullScreen && c.mainView !== 'sorter' && <SlidePane c={c} version={version} />}
        <div className="main-view">
          {c.viewTabs && !c.fullScreen && <ViewTabs c={c} />}
          {c.mainView === 'sorter' ? <SlidePane c={c} version={version} bMain /> : c.outline ? <OutlineView c={c} /> : <SlideView c={c} version={version} />}
        </div>
        {c.animationPane && c.mainView === 'normal' && !c.isMasterView() && !c.fullScreen && <AnimationPane c={c} version={version} />}
        {c.transitionPane && c.mainView !== 'notes' && c.mainView !== 'outline' && !c.isMasterView() && !c.fullScreen && <TransitionPane c={c} version={version} />}
        {c.navigator && !c.fullScreen && <Navigator c={c} />}
      </div>
      {!c.fullScreen && <StatusBar c={c} />}
      <OpeningIndicator c={c} />
      <Dialogs c={c} />
      {c.slideShow && <SlideShow c={c} version={version} />}
    </div>
  );
}
