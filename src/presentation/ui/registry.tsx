// Presentation for the shared UI (src/shell/ui): its commands, menus and labels, and its ribbon.
import type { AppRegistry } from '@shell/ui/registry.ts';
import type { Controller } from '../controller.ts';
import { COMMANDS } from '../commands.ts';
import { presentationUi } from './labels.ts';
import { PRESENTATION_RIBBON } from './Ribbon.tsx';

export const PRESENTATION_REGISTRY: AppRegistry<Controller> = {
  commands: COMMANDS,
  ui: presentationUi,
  ribbon: PRESENTATION_RIBBON,
};
