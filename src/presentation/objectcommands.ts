// Commands of Presentation's drawing objects beyond their order (src/presentation/commands.ts):
// the rotation and crop modes of the handles (SID_OBJECT_ROTATE, SID_OBJECT_CROP), Align Objects
// and Distribute, the object dialogs, and the line and fill of any object: a shape's own, or the
// XATTR_ items of a text box, placeholder or image (which a placeholder else takes from its
// presentation style).
import type { Command, CommandTable } from '@shell/commands.ts';
import { shapeAttributeCommands, type ShapeAttributeHost } from '@shell/drawcommands.ts';
import { GraphicLogicSize } from '@lo/drawinglayer/source/attribute/sdrfillgraphicattribute.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import type { SdrShape } from '@lo/sw/inc/frmfmt.ts';
import { AlignMarkedObjects, DistributeMarkedObjects, type SdrHorAlign, type SdrVertAlign, type SvxDistribute } from '@lo/svx/source/svdraw/svdedtv2.ts';
import { IterNoGroups } from '@lo/svx/source/svdraw/svdogrp.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import { IsRotateAllowed } from '@lo/svx/source/svdraw/svddrgmt.ts';
import type { SdrGrafCrop, SdrObject, SdrTextItems } from '@lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import type { Controller } from './controller.ts';
import { grownHeight, paragraphStyle, rectAttr } from './render.ts';

type C = Command<Controller>;

/** Drawing objects are marked (and no text is edited). */
const marked = (c: Controller) => !c.slideShow && !c.outline && !c.textEdit && c.view.AreObjectsMarked();
const pageOf = (c: Controller): SdPage => c.slide();

/** An object's line, fill and shadow, for the commands and dialogs. */
export const objectShape = (c: Controller, o: SdrObject): SdrShape => o.mpShape ?? rectAttr(c.doc, pageOf(c), o) ?? { m_sType: 'rectangle', m_aFill: null, m_aLine: null };
const setObjectShape = (_c: Controller, o: SdrObject, s: SdrShape) => { if (o.mpShape) o.mpShape = s; else o.SetMergedItemSet({ XATTR_RECT: s }); };

const hasShape = (o: SdrObject): boolean => !(o instanceof SdrTableObj) && !o.mpChart;
/**
 * The marked objects for the shared line and fill commands and dialogs: those of a group in its
 * place. Tables and charts have none (a table's cells have their borders and background in Table
 * Properties); with one marked the commands are disabled, in a group it stays as it is.
 */
export const SHAPE_HOST: ShapeAttributeHost<Controller> = {
  marked: (c) => (marked(c) && c.view.GetMarkedObjectList().every(hasShape) ? [...IterNoGroups(c.view.GetMarkedObjectList())].filter(hasShape) : []),
  change: (c, f) => { c.view.SetAttrToMarked((o) => { for (const x of IterNoGroups([o])) if (hasShape(x)) f(x); }); c.notify(); },
  dialog: (c, id) => c.setDialog(id),
  shapeOf: objectShape,
  setShape: setObjectShape,
};

/** An object's text items with its presentation style's. */
export function textItems(c: Controller, o: SdrObject): SdrTextItems {
  const eKind = pageOf(c).GetPresObjKind(o);
  return { ...(eKind === PresObjKind.NONE ? {} : paragraphStyle(c.doc, pageOf(c), eKind, 0)), ...o.GetMergedItemSet() };
}

/** AdjustTextFrameWidthAndHeight: a text frame that grows with its text gets its text's height. */
export function adjustTextFrame(c: Controller, o: SdrObject): void {
  const h = grownHeight(c.measurer, c.doc, pageOf(c), o);
  if (h === null) return;
  const r = o.GetLogicRect();
  if (h !== r.GetHeight()) o.SetLogicRect(new Rectangle(r.Left(), r.Top(), r.Right(), r.Top() + h - 1));
}

/** The marked image that can be cropped, with its size and its crop (1/100 mm). */
export function croppable(c: Controller): { pObj: SdrObject; aSize: { width: number; height: number }; aCrop: SdrGrafCrop } | null {
  const pObj = marked(c) ? c.view.GetMarkedObj() : null;
  if (!pObj?.mpGraphic || pObj.IsResizeProtect()) return null;
  const aSize = GraphicLogicSize(pObj.mpGraphic);
  return aSize && { pObj, aSize, aCrop: pObj.GetMergedItemSet().SDRATTR_GRAFCROP ?? { nLeft: 0, nTop: 0, nRight: 0, nBottom: 0 } };
}
/** Sets a crop (SDRATTR_GRAFCROP), no item without one. */
export const putCrop = (o: SdrObject, r: SdrGrafCrop): void => o.SetMergedItemSet({ SDRATTR_GRAFCROP: r.nLeft || r.nTop || r.nRight || r.nBottom ? r : undefined });

/**
 * SdrDragCrop: the crop an image gets when its frame becomes rNew: the image itself stays where
 * and as large as it is.
 */
export function croppedTo(o: SdrObject, aSize: { width: number; height: number }, aCrop: SdrGrafCrop, rNew: Rectangle): SdrGrafCrop {
  const r = o.GetLogicRect(), m = o.GetMergedItemSet().SDRATTR_GRAFMIRROR;
  const fx = (aSize.width - aCrop.nLeft - aCrop.nRight) / Math.max(1, r.GetWidth()), fy = (aSize.height - aCrop.nTop - aCrop.nBottom) / Math.max(1, r.GetHeight());
  const l = (rNew.Left() - r.Left()) * fx, rt = (r.Right() - rNew.Right()) * fx, t = (rNew.Top() - r.Top()) * fy, b = (r.Bottom() - rNew.Bottom()) * fy;
  const n = Math.round;
  return {
    nLeft: n(aCrop.nLeft + (m?.bHori ? rt : l)), nRight: n(aCrop.nRight + (m?.bHori ? l : rt)),
    nTop: n(aCrop.nTop + (m?.bVert ? b : t)), nBottom: n(aCrop.nBottom + (m?.bVert ? t : b)),
  };
}

const align = (eHor: SdrHorAlign, eVert: SdrVertAlign): C => ({
  exec: (c) => {
    const p = pageOf(c);
    AlignMarkedObjects(c.view, eHor, eVert, new Rectangle(p.GetLeftBorder(), p.GetUpperBorder(), p.GetWidth() - p.GetRightBorder(), p.GetHeight() - p.GetLowerBorder()));
    c.notify();
  },
  enabled: (c) => marked(c) && c.view.GetMarkedObjectList().some((o) => !o.IsMoveProtect()),
});
const distribute = (e: SvxDistribute): C => ({ exec: (c) => { DistributeMarkedObjects(c.view, e); c.notify(); }, enabled: (c) => marked(c) && c.view.GetMarkedObjectList().length > 2 && c.view.IsMoveAllowed() });
const dialog = (id: Parameters<Controller['setDialog']>[0], enabled: (c: Controller) => boolean): C => ({ exec: (c) => c.setDialog(id), enabled });
const oneMarked = (c: Controller) => marked(c) && !!c.view.GetMarkedObj();

/** Align Objects' entries, in the order of the alignment toolbar. */
export const ALIGN_COMMANDS = ['.uno:ObjectAlignLeft', '.uno:AlignCenter', '.uno:ObjectAlignRight', '.uno:AlignUp', '.uno:AlignMiddle', '.uno:AlignDown'] as const;
const ALIGN: Record<string, C> = {
  '.uno:ObjectAlignLeft': align('Left', 'None'),
  '.uno:AlignCenter': align('Center', 'None'),
  '.uno:ObjectAlignRight': align('Right', 'None'),
  '.uno:AlignUp': align('None', 'Top'),
  '.uno:AlignMiddle': align('None', 'Center'),
  '.uno:AlignDown': align('None', 'Bottom'),
};

export const OBJECT_COMMANDS: CommandTable<Controller> = {
  ...ALIGN,
  // the toolbox: the alignment chosen by its index
  '.uno:ObjectAlign': { exec: (c, a) => ALIGN[ALIGN_COMMANDS[a?.ObjectAlign ?? 0]!]?.exec(c), enabled: ALIGN['.uno:AlignUp']!.enabled! },
  '.uno:DistributeHorzLeft': distribute('Left'),
  '.uno:DistributeHorzCenter': distribute('Center'),
  '.uno:DistributeHorzDistance': distribute('Distance'),
  '.uno:DistributeHorzRight': distribute('Right'),
  '.uno:DistributeVertTop': distribute('Top'),
  '.uno:DistributeVertCenter': distribute('VCenter'),
  '.uno:DistributeVertDistance': distribute('VDistance'),
  '.uno:DistributeVertBottom': distribute('Bottom'),
  '.uno:ToggleObjectRotateMode': { exec: (c) => c.setHandleMode(c.handleMode() === 'rotate' ? null : 'rotate'), checked: (c) => c.handleMode() === 'rotate', enabled: (c) => marked(c) && IsRotateAllowed(c.view) },
  '.uno:Crop': { exec: (c) => c.setHandleMode(c.handleMode() === 'crop' ? null : 'crop'), checked: (c) => c.handleMode() === 'crop', enabled: (c) => !!croppable(c) },
  '.uno:GrafAttrCrop': dialog('cropimage', (c) => !!croppable(c)),
  '.uno:TransformDialog': dialog('transform', marked),
  '.uno:TextAttributes': dialog('textattributes', (c) => marked(c) && c.view.GetMarkedObjectList().every((o) => o.IsTextObj() && !o.mpGraphic)),
  '.uno:NameGroup': dialog('objname', oneMarked),
  '.uno:ObjectTitleDescription': dialog('alttext', oneMarked),
  ...shapeAttributeCommands<Controller>(SHAPE_HOST),
};
