// The drawing object bar's own controls (SvxLineStyleToolBoxControl, SvxLineWidthToolBoxControl,
// SvxColorToolBoxControl, SvxLineEndToolBoxControl, SvxFillToolBoxControl) for the marked shape,
// shared by the apps with drawing objects.
import type { ReactNode } from 'react';
import type { SdrShape } from '@lo/sw/inc/frmfmt.ts';
import { ToolColor, ToolPopup } from './Bars.tsx';
import { t } from '../i18n.ts';
import { STANDARD_DASHES } from '@lo/svx/source/xoutdev/xtabpalettes.ts';
import { LINE_END_NAMES, LINE_WIDTHS } from '../drawcommands.ts';
import type { AnyController } from '../appcontroller.ts';

/** The commands that have a control of their own. */
export const DRAW_CONTROLS = new Set(['.uno:XLineStyle', '.uno:LineWidth', '.uno:XLineColor', '.uno:LineEndStyle', '.uno:FillStyle', '.uno:FillColor']);

/** The control of a drawing object bar's command, showing the marked shape's attributes; undefined for other commands. */
export function drawControl(c: AnyController, cmd: string, s: SdrShape | null | undefined): ReactNode | undefined {
  const endName = (n: string) => (n ? t(`lineend.${n}`) : t('lineend.none'));
  switch (cmd) {
    case '.uno:XLineStyle': return <ToolPopup key={cmd} c={c} cmd={cmd} options={[[0, t('linestyle.none')], [1, t('linestyle.continuous')], ...STANDARD_DASHES.map((d, i): [number, string] => [i + 2, t(`draw.preset.${d.sName}`)])]} />;
    case '.uno:LineWidth': return <ToolPopup key={cmd} c={c} cmd={cmd} options={LINE_WIDTHS} />;
    case '.uno:XLineColor': return <ToolColor key={cmd} c={c} cmd={cmd} value={s?.m_aLine?.color ?? '#3465a4'} />;
    case '.uno:LineEndStyle': return <ToolPopup key={cmd} c={c} cmd={cmd} options={[
      ...LINE_END_NAMES.map((n, i): [number, string] => [i, `${t('lineend.start')}: ${endName(n)}`]),
      ...LINE_END_NAMES.map((n, i): [number, string] => [10 + i, `${t('lineend.end')}: ${endName(n)}`]),
    ]} />;
    case '.uno:FillStyle': return <ToolPopup key={cmd} c={c} cmd={cmd} options={[[0, t('fillstyle.none')], [1, t('fillstyle.color')]]} />;
    case '.uno:FillColor': return <ToolColor key={cmd} c={c} cmd={cmd} value={s?.m_aFill ?? '#729fcf'} />;
    default: return undefined;
  }
}
