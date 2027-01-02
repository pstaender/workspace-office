// The print preview's commands (ScPreviewShell::Execute and GetState), and what the sheet's commands
// do while it is shown: upstream's preview has a view shell of its own, so the cell shells'
// commands are not available and the cursor keys scroll the page.
import { SHELL_COMMANDS, type Command, type CommandTable } from '@shell/commands.ts';
import type { ScPreviewShell } from '@lo/sc/source/ui/view/prevwsh.ts';
import { MAXZOOM, MINZOOM } from '@lo/sc/source/ui/view/prevwsh.ts';
import type { Controller } from './controller.ts';

/** A command of the preview: enabled only in it, and without a button elsewhere. */
const preview = (run: (sh: ScPreviewShell) => void, enabled: (sh: ScPreviewShell) => boolean = () => true, checked?: (sh: ScPreviewShell) => boolean): Command<Controller> => ({
  exec: (c) => { if (c.previewShell) { run(c.previewShell); c.notify(); } },
  enabled: (c) => !!c.previewShell && enabled(c.previewShell),
  hidden: (c) => !c.previewShell,
  ...(checked ? { checked: (c: Controller) => !!c.previewShell && checked(c.previewShell) } : {}),
});

const PREVIOUS = preview((sh) => sh.PreviousPage(), (sh) => !sh.IsFirstPage());
const NEXT = preview((sh) => sh.NextPage(), (sh) => !sh.IsLastPage());
const FIRST = preview((sh) => sh.FirstPage(), (sh) => !sh.IsFirstPage());
const LAST = preview((sh) => sh.LastPage(), (sh) => !sh.IsLastPage());
const ZOOM_IN = preview((sh) => sh.ZoomIn(), (sh) => sh.GetPreview().GetZoom() < MAXZOOM);
const ZOOM_OUT = preview((sh) => sh.ZoomOut(), (sh) => sh.GetPreview().GetZoom() > MINZOOM);

export const PREVIEW_COMMANDS: CommandTable<Controller> = {
  '.uno:FirstPage': FIRST, '.uno:PreviousPage': PREVIOUS, '.uno:NextPage': NEXT, '.uno:LastPage': LAST,
  '.uno:ZoomIn': ZOOM_IN, '.uno:ZoomOut': ZOOM_OUT,
  '.uno:ZoomPage': preview((sh) => sh.SetZoom('WHOLEPAGE'), undefined, (sh) => sh.GetZoomType() === 'WHOLEPAGE'),
  '.uno:ZoomPageWidth': preview((sh) => sh.SetZoom('PAGEWIDTH'), undefined, (sh) => sh.GetZoomType() === 'PAGEWIDTH'),
  '.uno:Margins': preview((sh) => sh.ToggleMargins(), undefined, (sh) => sh.GetPreview().GetPageMargins()),
  '.uno:ClosePreview': { exec: (c) => c.closePrintPreview(), enabled: (c) => !!c.previewShell, hidden: (c) => !c.previewShell },
};

/** The sheet's commands the preview has its own of: the accelerators of the cursor, and the zoom. */
const IN_PREVIEW: CommandTable<Controller> = {
  '.uno:GoUp': preview((sh) => sh.DoScroll('UP')), '.uno:GoDown': preview((sh) => sh.DoScroll('DOWN')),
  '.uno:GoLeft': preview((sh) => sh.DoScroll('LEFT')), '.uno:GoRight': preview((sh) => sh.DoScroll('RIGHT')),
  '.uno:GoUpBlock': preview((sh) => sh.DoScroll('PAGEUP')), '.uno:GoDownBlock': preview((sh) => sh.DoScroll('PAGEDOWN')),
  '.uno:GoToStartOfRow': preview((sh) => sh.DoScroll('HOME')), '.uno:GoToEndOfRow': preview((sh) => sh.DoScroll('END')),
  '.uno:GoToStart': FIRST, '.uno:GoToEndOfData': LAST, '.uno:JumpToPrevTable': PREVIOUS, '.uno:JumpToNextTable': NEXT,
  '.uno:ZoomPlus': ZOOM_IN, '.uno:ZoomMinus': ZOOM_OUT,
};

/** The document's and the application's commands, which stay available. */
const ALLOWED = new Set([
  ...Object.keys(SHELL_COMMANDS), ...Object.keys(PREVIEW_COMMANDS), '.uno:PrintPreview',
  '.uno:Print', '.uno:PrintDefault', '.uno:ExportToPDF', '.uno:ExportDirectToPDF', '.uno:PageFormatDialog', '.uno:EditHeaderAndFooter',
  '.uno:OpenFromCalc',
]);

/** The commands with what each does while the print preview is shown. */
export function withPreview(table: CommandTable<Controller>): CommandTable<Controller> {
  const out: CommandTable<Controller> = {};
  for (const [name, k] of Object.entries(table)) {
    const own = IN_PREVIEW[name];
    if (ALLOWED.has(name) && !own) { out[name] = k; continue; }
    out[name] = {
      ...k,
      exec: (c, args) => (c.previewShell && own ? own.exec(c, args) : k.exec(c, args)),
      enabled: (c) => (c.previewShell ? !!own && (own.enabled?.(c) ?? true) : k.enabled?.(c) ?? true),
    };
  }
  return out;
}
