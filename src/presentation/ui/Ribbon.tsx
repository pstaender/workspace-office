// Presentation's part of the ribbon (Menu > Ribbon): its shells' context and New's entry; the
// ribbon is the shell's (src/shell/ui/Ribbon.tsx).
import type { RibbonConfig } from '@shell/ui/registry.ts';
import { t } from '@shell/i18n.ts';
import type { Controller } from '../controller.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';

/**
 * DrawViewShell's context (vcl::EnumContext): DrawPage for the slide, DrawText while a text is
 * edited, OutlineText while it is an outline; Table for a marked table or an edited cell.
 */
const shellContext = (c: Controller): string => {
  // (ViewShellBase's contexts of the views)
  if (c.mainView === 'outline') return 'OutlineText';
  if (c.mainView === 'sorter') return 'SlidesorterPage';
  if (c.tables.GetTable()) return 'Table';
  const o = c.editedObject();
  if (!o) return c.mainView === 'notes' ? 'NotesPage' : c.isMasterView() ? 'MasterPage' : 'DrawPage';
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
