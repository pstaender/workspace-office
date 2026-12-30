// Calc's drawing object commands: Insert > Image (SID_INSERT_GRAPHIC, FuInsertGraphic), the shape
// tools of Insert > Shape and the standard bar (SID_DRAW_LINE, SID_DRAW_RECT, SID_DRAW_ELLIPSE,
// SID_DRAWTBX_CS_*: ScTabViewShell::ExecDraw), and ScDrawShell's slots for the marked objects
// (drawsh2.cxx, drawsh5.cxx): their anchor (SID_ANCHOR_PAGE, SID_ANCHOR_CELL,
// SID_ANCHOR_CELL_RESIZE), order (SID_FRAME_TO_TOP …), layer (SID_OBJECT_HEAVEN, SID_OBJECT_HELL),
// flips (SID_FLIP_HORIZONTAL, SID_FLIP_VERTICAL), fit to cell (SID_FITCELLSIZE), and the line and
// fill of shapes (the drawing object bar's SvxLineStyle/Width/Color and FillStyle/Color controls).
import type { CommandTable, Command } from '@shell/commands.ts';
import { shapeAttributeCommands, type ShapeAttributeHost } from '@shell/drawcommands.ts';
import { GetCustomShapeContent } from '@lo/svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import type { SdrShape } from '@lo/sw/inc/frmfmt.ts';
import { SdrObjKind } from '@lo/svx/source/svdraw/svdobj.ts';
import { ScAnchorType, SC_LAYER_BACK, SC_LAYER_FRONT, ScDrawLayer } from '@lo/sc/source/core/data/drwlayer.ts';
import upstreamUi from './generated/upstream-ui.json';
import type { Controller } from './controller.ts';
import { insertImageFromDisk, originalSize } from './drawing.ts';
import { insertChart } from './chart.ts';

export { LINE_END_NAMES } from '@shell/drawcommands.ts';

type C = Command<Controller>;

const dv = (c: Controller) => c.view.GetScDrawView();
const marked = (c: Controller) => !c.edit && dv(c).AreObjectsMarked();
const shapeMarked = (c: Controller) => marked(c) && dv(c).GetMarkedObjectList().every((o) => !!o.mpShape);
/** The sheet may change: not protected (ScDrawShell's slots are off on a protected sheet's objects). */
const editable = (c: Controller) => !c.sh.GetDocument().IsTabProtected(c.view.GetViewData().GetTabNo());
const done = (c: Controller) => c.notify();

/** A shape tool: drawing with the mouse until a shape is drawn (FuConstruct). */
const shapeTool = (type: string): C => ({
  exec: (c) => { if (c.edit) c.commitEdit('none'); dv(c).UnmarkAll(); c.drawShape = c.drawShape === type ? null : type; c.notify(); },
  checked: (c) => c.drawShape === type,
  enabled: editable,
});

const anchor = (eType: ScAnchorType): C => ({
  exec: (c) => {
    if (eType === ScAnchorType.SCA_PAGE) dv(c).SetPageAnchored();
    else dv(c).SetCellAnchored(eType === ScAnchorType.SCA_CELL_RESIZE);
    done(c);
  },
  checked: (c) => marked(c) && dv(c).GetAnchorType() === eType,
  enabled: (c) => marked(c) && editable(c),
});

const order = (f: (c: Controller) => void, can: (c: Controller) => boolean): C => ({
  exec: (c) => { f(c); done(c); },
  enabled: (c) => marked(c) && editable(c) && can(c),
});

const layer = (nLayer: number): C => ({
  exec: (c) => { dv(c).SetMarkedToLayer(nLayer); done(c); },
  enabled: (c) => marked(c) && editable(c) && dv(c).GetMarkedLayer() !== nLayer,
});

/** Changes the marked shapes' attributes (SetAttributes of the drawing object bar's controls). */
const setShape = (c: Controller, change: (s: SdrShape) => Partial<SdrShape>) => {
  dv(c).SetMarkedAttributes('', (o) => { if (o.mpShape) o.mpShape = { ...o.mpShape, ...change(o.mpShape) }; });
  done(c);
};

const flip = (bHorizontal: boolean): C => ({
  exec: (c) => setShape(c, (s) => (bHorizontal ? { m_bFlipH: !s.m_bFlipH } : { m_bFlipV: !s.m_bFlipV })),
  enabled: (c) => shapeMarked(c) && editable(c),
});

/** The marked shapes for the shared line and fill commands and dialogs. */
export const SHAPE_HOST: ShapeAttributeHost<Controller> = {
  marked: (c) => (c.edit ? [] : dv(c).GetMarkedObjectList()),
  change: (c, f) => { dv(c).SetMarkedAttributes('', f); done(c); },
  dialog: (c, id) => c.setDialog(id),
  editable,
};

export const DRAW_COMMANDS: CommandTable<Controller> = {
  '.uno:InsertGraphic': { exec: (c) => insertImageFromDisk(c), enabled: (c) => editable(c) },
  // SID_INSERT_DIAGRAM: FuInsertChart
  '.uno:InsertObjectChart': { exec: (c) => insertChart(c), enabled: (c) => editable(c) },
  '.uno:Line': shapeTool('line'),
  '.uno:Rect': shapeTool('rectangle'),
  '.uno:Ellipse': shapeTool('ellipse'),
  // SID_OBJECT_SELECT: no draw function
  '.uno:SelectObject': { exec: (c) => { c.drawShape = null; c.notify(); }, checked: (c) => !c.drawShape },

  '.uno:SetAnchorToPage': anchor(ScAnchorType.SCA_PAGE),
  '.uno:SetAnchorToCell': anchor(ScAnchorType.SCA_CELL),
  '.uno:SetAnchorToCellResize': anchor(ScAnchorType.SCA_CELL_RESIZE),
  '.uno:FitCellSize': {
    exec: (c) => { dv(c).FitToCellSize(); done(c); },
    enabled: (c) => marked(c) && editable(c) && !!dv(c).GetMarkedObj() && ScDrawLayer.IsCellAnchored(dv(c).GetMarkedObj()!),
  },

  '.uno:BringToFront': order((c) => dv(c).PutMarkedToTop(), (c) => dv(c).IsToTopPossible()),
  '.uno:ObjectForwardOne': order((c) => dv(c).MovMarkedToTop(), (c) => dv(c).IsToTopPossible()),
  '.uno:ObjectBackOne': order((c) => dv(c).MovMarkedToBtm(), (c) => dv(c).IsToBtmPossible()),
  '.uno:SendToBack': order((c) => dv(c).PutMarkedToBtm(), (c) => dv(c).IsToBtmPossible()),
  '.uno:SetObjectToForeground': layer(SC_LAYER_FRONT),
  '.uno:SetObjectToBackground': layer(SC_LAYER_BACK),

  '.uno:FlipHorizontal': flip(true),
  '.uno:FlipVertical': flip(false),
  // the context menus' Flip entries (SID_OBJECT_MIRROR): the same slots
  '.uno:ObjectMirrorHorizontal': flip(true),
  '.uno:ObjectMirrorVertical': flip(false),
  // SID_ORIGINALSIZE: the graphic in its size at 96 DPI, its top left kept
  '.uno:OriginalSize': {
    exec: (c) => { void originalSize(c); },
    enabled: (c) => marked(c) && editable(c) && dv(c).HasMarkedGraphics() && dv(c).GetMarkedObjectList().length === 1,
  },
  // LineEndStyle: 0 … 3 the start, 10 … 13 the end, as LINE_END_NAMES
  // the drawing object bar's line and fill controls
  ...shapeAttributeCommands<Controller>(SHAPE_HOST),
  // SID_RENAME_OBJECT and SID_TITLE_DESCRIPTION_OBJECT
  '.uno:RenameObject': { exec: (c) => c.setDialog('objname'), enabled: (c) => marked(c) && editable(c) && !!dv(c).GetMarkedObj() },
  '.uno:ObjectTitleDescription': { exec: (c) => c.setDialog('alttext'), enabled: (c) => marked(c) && editable(c) && !!dv(c).GetMarkedObj() },
};

// Insert > Shape: every shape command of the shape submenus whose type has a preset geometry.
const SHAPE_MENUS = /^\.uno:(BasicShapes|ArrowShapes|SymbolShapes|StarShapes|CalloutShapes|FlowChartShapes)\.(.+)$/;
const collectShapeCommands = (items: readonly { cmd?: string; items?: readonly unknown[] }[]) => {
  for (const it of items) {
    const m = it.cmd && SHAPE_MENUS.exec(it.cmd);
    if (m && GetCustomShapeContent(m[2]!)) DRAW_COMMANDS[it.cmd!] = shapeTool(m[2]!);
    if (it.items) collectShapeCommands(it.items as { cmd?: string; items?: unknown[] }[]);
  }
};
collectShapeCommands(upstreamUi.menubar as { cmd?: string; items?: unknown[] }[]);
// The standard bar's Basic Shapes toolbox: the submenu's shapes, the one chosen by its index.
const BASIC_SHAPES = Object.keys(DRAW_COMMANDS).filter((k) => k.startsWith('.uno:BasicShapes.'));
if (BASIC_SHAPES.length) {
  DRAW_COMMANDS['.uno:BasicShapes'] = {
    exec: (c, args) => { const cmd = BASIC_SHAPES[args?.BasicShapes ?? 0]; if (cmd) DRAW_COMMANDS[cmd]!.exec(c); },
    checked: (c) => BASIC_SHAPES.some((x) => DRAW_COMMANDS[x]!.checked?.(c)),
    enabled: editable,
  };
}
