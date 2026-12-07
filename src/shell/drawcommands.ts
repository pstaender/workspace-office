// The drawing object bar's commands every app with drawing objects shares (svx's SvxLineStyle,
// LineWidth, LineColor, LineEnd and FillStyle, FillColor controls and their slots): they change
// the line and fill of the marked shapes. An app says how its marked objects are found and changed
// (Calc's ScDrawView, Presentation's SdrEditView), each change one undo action.
import type { Command, CommandTable } from './commands.ts';
import { fromColorInt } from './colors.ts';
import { SdrObjKind, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE, type SdrShape } from '@lo/sw/inc/frmfmt.ts';
import { GetLineEnd, RID_SVXSTR_ARROW, RID_SVXSTR_CIRCLE, RID_SVXSTR_SQUARE } from '@lo/svx/source/xoutdev/xtablend.ts';

/** The line ends offered: none and the standard list (XLineEndList). */
export const LINE_END_NAMES = ['', RID_SVXSTR_ARROW, RID_SVXSTR_SQUARE, RID_SVXSTR_CIRCLE];
/** The line widths offered (twips; 1 is the hairline), with their names. */
export const LINE_WIDTHS: [number, string][] = [[1, 'Hairline (0.05 pt)'], [10, 'Very thin (0.5 pt)'], [15, 'Thin (0.75 pt)'], [30, 'Medium (1.5 pt)'], [45, 'Thick (2.25 pt)'], [90, 'Extra thick (4.5 pt)']];

/** How an app's marked objects are found and changed. */
export interface ShapeAttributeHost<C> {
  /** The marked objects (none while text is edited). */
  marked: (c: C) => readonly SdrObject[];
  /** Changes the marked objects (one undo action) and shows the change. */
  change: (c: C, fnChange: (pObj: SdrObject) => void) => void;
  /** Whether the objects may change (a protected sheet's may not). */
  editable?: (c: C) => boolean;
}

/** The commands of the drawing object bar's line and fill controls for an app. */
export function shapeAttributeCommands<C>(h: ShapeAttributeHost<C>): CommandTable<C> {
  const shapeMarked = (c: C) => { const l = h.marked(c); return l.length > 0 && l.every((o) => !!o.mpShape) && (h.editable?.(c) ?? true); };
  const fillable = (c: C) => shapeMarked(c) && h.marked(c).every((o) => o.GetObjIdentifier() !== SdrObjKind.Line);
  const setShape = (c: C, change: (s: SdrShape) => Partial<SdrShape>) => h.change(c, (o) => { if (o.mpShape) o.mpShape = { ...o.mpShape, ...change(o.mpShape) }; });
  const cmd = (exec: Command<C>['exec'], enabled: (c: C) => boolean): Command<C> => ({ exec, enabled });
  return {
    // LineEndStyle: 0 … 3 the start, 10 … 13 the end, as LINE_END_NAMES
    '.uno:LineEndStyle': cmd((c, a) => {
      const v = a?.LineEndStyle ?? 0, bEnd = v >= 10, sName = LINE_END_NAMES[v % 10] ?? '';
      setShape(c, () => ({ [bEnd ? 'm_aLineEnd' : 'm_aLineStart']: sName ? GetLineEnd(sName) : undefined }));
    }, shapeMarked),
    '.uno:XLineColor': cmd((c, a) => setShape(c, (s) => ({ m_aLine: { width: s.m_aLine?.width ?? 0, color: fromColorInt(a?.XLineColor ?? 0x3465a4) } })), shapeMarked),
    '.uno:LineWidth': cmd((c, a) => setShape(c, (s) => ({ m_aLine: { color: s.m_aLine?.color ?? COL_DEFAULT_SHAPE_STROKE, width: a?.LineWidth === 1 ? 0 : a?.LineWidth ?? 0 } })), shapeMarked),
    // XLineStyle, reduced to none and continuous (the dashes are not ported)
    '.uno:XLineStyle': cmd((c, a) => setShape(c, (s) => ({ m_aLine: a?.XLineStyle ? s.m_aLine ?? { color: COL_DEFAULT_SHAPE_STROKE, width: 0 } : null })), shapeMarked),
    '.uno:FillColor': cmd((c, a) => setShape(c, () => ({ m_aFill: fromColorInt(a?.FillColor ?? 0x729fcf), m_aGradient: undefined })), fillable),
    // FillStyle, reduced to none and colour (and a gradient the shape has)
    '.uno:FillStyle': cmd((c, a) => setShape(c, (s) => (a?.FillStyle ? { m_aFill: s.m_aFill ?? COL_DEFAULT_SHAPE_FILLING } : { m_aFill: null, m_aGradient: undefined })), fillable),
  };
}
