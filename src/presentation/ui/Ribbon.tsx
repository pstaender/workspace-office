// Presentation's part of the ribbon (Menu > Ribbon): its shells' context and New's entry; the
// ribbon is the shell's (src/shell/ui/Ribbon.tsx).
import type { RibbonConfig } from '@shell/ui/registry.ts';
import { t } from '@shell/i18n.ts';
import type { Controller } from '../controller.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';

/**
 * DrawViewShell's context (vcl::EnumContext): DrawPage for the slide, DrawText while a text is
 * edited, OutlineText while it is an outline.
 */
const shellContext = (c: Controller): string => {
  const o = c.editedObject();
  if (!o) return c.isMasterView() ? 'MasterPage' : 'DrawPage';
  return c.slide().GetPresObjKind(o) === PresObjKind.Outline ? 'OutlineText' : 'DrawText';
};

export const PRESENTATION_RIBBON: RibbonConfig<Controller> = {
  context: shellContext,
  special: new Set(),
  control: () => undefined,
  newBefore: '.uno:Open',
  newEntries: () => [{ cmd: '.uno:AddDirect', label: t('ribbon.newPresentation') }],
};

export { Ribbon } from '@shell/ui/Ribbon.tsx';
