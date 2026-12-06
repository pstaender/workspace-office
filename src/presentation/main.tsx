import { createRoot } from 'react-dom/client';
import { App } from './ui/App.tsx';
import { Controller } from './controller.ts';
import { dispatch } from './commands.ts';
import { suiteUrl } from '@shell/paths.ts';
import { APPS } from '@shell/apps.ts';
import { loadDefaultSettings } from '@shell/settings.ts';
import { loadUiLanguage } from '@shell/i18n.ts';
import { setAppRegistry } from '@shell/ui/registry.ts';
import { installMovableDialogs } from '@shell/ui/movable.ts';
import { PRESENTATION_REGISTRY } from './ui/registry.tsx';
import '@shell/ui/shell.css';
import './ui/app.css';

const splash = document.getElementById('splash');
const splashStatus = document.getElementById('splash-status');
if (splashStatus) splashStatus.textContent = 'Opening presentation…';

// The shared UI (src/shell/ui) shows Presentation's commands, menus and pages.
setAppRegistry(PRESENTATION_REGISTRY);
installMovableDialogs();

// The defaults of defaultSettings.json (settings.ts), before the controller reads the settings.
await loadDefaultSettings(suiteUrl('defaultSettings.json'), 'presentation', APPS.map((a) => a.id));
// The user interface's language, which defaultSettings.json may set (uiLanguage).
await loadUiLanguage();

const controller = new Controller();
// Canvas content is invisible to the DOM, so end-to-end tests and debugging read the model here.
(globalThis as { __presentation?: Controller }).__presentation = controller;
(globalThis as { __dispatch?: (cmd: string, args?: Record<string, number>) => boolean }).__dispatch = (cmd, args) => dispatch(controller, cmd, args);

const fontsReady = document.fonts.ready.then(() => controller.fontsChanged());

// Service workers need a secure context (HTTPS or localhost); elsewhere the app simply runs online.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(suiteUrl('sw.js')).catch((e) => console.warn('Offline support unavailable:', e));
}

createRoot(document.getElementById('root')!).render(<App c={controller} />);

void Promise.allSettled([controller.restore(), fontsReady]).then(() => {
  requestAnimationFrame(() => {
    splash?.classList.add('done');
    splash?.addEventListener('transitionend', () => splash.remove(), { once: true });
    controller.focusEditor();
  });
});
