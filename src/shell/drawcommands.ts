// The drawing object bar's commands every app with drawing objects shares (svx's SvxLineStyle,
// LineWidth, LineColor, LineEnd and FillStyle, FillColor controls and their slots, the shadow, the
// Line and Area dialogs): they change
// the line and fill of the marked shapes. An app says how its marked objects are found and changed
// (Calc's ScDrawView, Presentation's SdrEditView), each change one undo action.
import type { Command, CommandTable } from './commands.ts';
import { fromColorInt } from './colors.ts';
import { SdrObjKind, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE, type SdrShape } from '@lo/sw/inc/frmfmt.ts';
import { STANDARD_DASHES } from '@lo/svx/source/xoutdev/xtabpalettes.ts';
import { DEFAULT_SHADOW, lineStyle, solidFill } from './shapedialogs.ts';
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
  /** Opens the Line or the Area dialog. */
  dialog: (c: C, id: ShapeDialogId) => void;
  /** Whether the objects may change (a protected sheet's may not). */
  editable?: (c: C) => boolean;
  /** An object's line and fill, and how they are set: its shape's without this. An app may give them to other objects too (Presentation's text boxes, placeholders and images). */
  shapeOf?: (c: C, pObj: SdrObject) => SdrShape | null;
  setShape?: (c: C, pObj: SdrObject, s: SdrShape) => void;
}

/** The dialogs of the line and the area (src/shell/ui/ShapeDialogs.tsx), an app's DialogIds for them. */
export type ShapeDialogId = 'shapeline' | 'shapearea';

const isLine = (o: SdrObject): boolean => o.GetObjIdentifier() === SdrObjKind.Line;
/** The first marked object's attributes for a dialog (the Area dialog's bFill: the first that has an area), and how it changes every marked object; null without one. */
export function shapeDialogHost<C>(h: ShapeAttributeHost<C>, c: C, bFill = false): { shape: SdrShape; bLine: boolean; apply: (fnChange: (s: SdrShape) => SdrShape) => void } | null {
  const l = h.marked(c), pFirst = (bFill && l.find((o) => !isLine(o))) || l[0], shape = pFirst && shapeOf(h, c, pFirst);
  return shape ? { shape, bLine: l.every(isLine), apply: (fn) => changeShapes(h, c, fn, bFill) } : null;
}
const shapeOf = <C>(h: ShapeAttributeHost<C>, c: C, o: SdrObject): SdrShape | null => (h.shapeOf ? h.shapeOf(c, o) : o.mpShape ?? null);
const changeShapes = <C>(h: ShapeAttributeHost<C>, c: C, fn: (s: SdrShape) => SdrShape, bFill = false): void => h.change(c, (o) => {
  // (lines marked with other objects have no area)
  if (bFill && isLine(o)) return;
  const s = shapeOf(h, c, o);
  if (s) { if (h.setShape) h.setShape(c, o, fn(s)); else o.mpShape = fn(s); }
});

/** The commands of the drawing object bar's line and fill controls for an app. */
export function shapeAttributeCommands<C>(h: ShapeAttributeHost<C>): CommandTable<C> {
  const shapeMarked = (c: C) => { const l = h.marked(c); return l.length > 0 && l.every((o) => !!shapeOf(h, c, o)) && (h.editable?.(c) ?? true); };
  const fillable = (c: C) => shapeMarked(c) && h.marked(c).some((o) => !isLine(o));
  const setShape = (c: C, change: (s: SdrShape) => Partial<SdrShape>) => changeShapes(h, c, (s) => ({ ...s, ...change(s) }));
  const setFill = (c: C, change: (s: SdrShape) => Partial<SdrShape>) => changeShapes(h, c, (s) => ({ ...s, ...change(s) }), true);
  const shadowed = (c: C) => h.marked(c).every((o) => !!shapeOf(h, c, o)?.m_aShadow);
  const cmd = (exec: Command<C>['exec'], enabled: (c: C) => boolean): Command<C> => ({ exec, enabled });
  return {
    // LineEndStyle: 0 … 3 the start, 10 … 13 the end, as LINE_END_NAMES
    '.uno:LineEndStyle': cmd((c, a) => {
      const v = a?.LineEndStyle ?? 0, bEnd = v >= 10, sName = LINE_END_NAMES[v % 10] ?? '';
      setShape(c, () => ({ [bEnd ? 'm_aLineEnd' : 'm_aLineStart']: sName ? GetLineEnd(sName) : undefined }));
    }, shapeMarked),
    '.uno:XLineColor': cmd((c, a) => setShape(c, (s) => ({ m_aLine: { width: s.m_aLine?.width ?? 0, color: fromColorInt(a?.XLineColor ?? 0x3465a4) } })), shapeMarked),
    '.uno:LineWidth': cmd((c, a) => setShape(c, (s) => ({ m_aLine: { color: s.m_aLine?.color ?? COL_DEFAULT_SHAPE_STROKE, width: a?.LineWidth === 1 ? 0 : a?.LineWidth ?? 0 } })), shapeMarked),
    // XLineStyle: none, continuous, or a dash of the standard list (from 2)
    '.uno:XLineStyle': cmd((c, a) => { const n = a?.XLineStyle ?? 0; setShape(c, (s) => lineStyle(s, n ? STANDARD_DASHES[n - 2]?.sName ?? '' : null)); }, shapeMarked),
    '.uno:FillColor': cmd((c, a) => setFill(c, () => solidFill(fromColorInt(a?.FillColor ?? 0x729fcf))), fillable),
    // FillStyle, reduced to none and a fill (the one the shape has, else a colour); the Area dialog has the others
    '.uno:FillStyle': cmd((c, a) => setFill(c, (s) => (a?.FillStyle ? { m_aFill: s.m_aFill ?? COL_DEFAULT_SHAPE_FILLING } : solidFill(null))), fillable),
    // SID_ATTR_FILL_SHADOW: the shadow on and off
    '.uno:FillShadow': {
      exec: (c) => { const b = !shadowed(c); setShape(c, (s) => ({ m_aShadow: b ? s.m_aShadow ?? DEFAULT_SHADOW : undefined })); },
      checked: (c) => shapeMarked(c) && shadowed(c),
      enabled: shapeMarked,
    },
    '.uno:FormatLine': cmd((c) => h.dialog(c, 'shapeline'), shapeMarked),
    '.uno:FormatArea': cmd((c) => h.dialog(c, 'shapearea'), fillable),
  };
}
