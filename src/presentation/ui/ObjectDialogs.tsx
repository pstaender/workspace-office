// The dialogs of Presentation's drawing objects: Position and Size (cui's SvxTransformTabDialog:
// position, size and protection, the rotation about a pivot, the slant and a rounded rectangle's
// corner radius), Text Attributes (SvxTextTabDialog with SvxTextAttrPage), Crop (SvxGrfCropPage),
// and the shared Line, Area, Name and Alt Text dialogs for the marked objects.
import { useRef, useState } from 'react';
import { SdrObjKind, SdrTextVertAdjust, type SdrGrafCrop, type SdrObject, type SdrTextHorzAdjust, type SdrTextItems } from '@lo/svx/source/svdraw/svdobj.ts';
import { IsRotateAllowed, IsShearAllowed, RotateMarkedObj, SetMarkedLogicRect, ShearMarkedObj } from '@lo/svx/source/svdraw/svddrgmt.ts';
import { STR_EditPosSize, STR_EditSetAttributes } from '@lo/include/svx/strings.ts';
import { Point, Rectangle } from '@lo/tools/source/generic/gen.ts';
import { shapeDialogHost } from '@shell/drawcommands.ts';
import { AreaDialog, CheckField, DialogForm, LineDialog, NumberField, ObjectNameDialog, ObjectTitleDescDialog, SelectField } from '@shell/ui/ShapeDialogs.tsx';
import { Panel, Tabs } from '@shell/ui/Dialogs.tsx';
import { t } from '@shell/i18n.ts';
import type { Controller } from '../controller.ts';
import { adjustTextFrame, croppable, putCrop, SHAPE_HOST, textItems } from '../objectcommands.ts';
import { textDistances } from '../render.ts';

const cm = (n: number) => n / 1000, mm100 = (n: number) => Math.round(n * 1000);

/** A rounded rectangle's corner radius from its adjustment value, and back: LibreOffice's and PowerPoint's shape. */
function cornerRadius(o: SdrObject): { nRadius: number; adjust: (nRadius: number) => number[] } | null {
  const s = o.mpShape;
  const f = s?.m_sType === 'round-rectangle' ? { nMax: 21600, nDefault: 3600 } : s?.m_sType === 'ooxml-roundRect' ? { nMax: 100000, nDefault: 16667 } : null;
  if (!s || !f) return null;
  const r = o.GetLogicRect(), nMin = Math.min(r.GetWidth(), r.GetHeight());
  return { nRadius: ((s.m_aAdjust?.[0] ?? f.nDefault) * nMin) / f.nMax, adjust: (n) => [Math.round((Math.min(n, nMin / 2) * f.nMax) / Math.max(1, nMin)), ...(s.m_aAdjust?.slice(1) ?? [])] };
}

function TransformDialog({ c }: { c: Controller }) {
  const v = c.view, one = v.GetMarkedObj();
  // a turned object's own rectangle, else the rectangle around the marked objects
  const [r] = useState(() => (one && (one.GetRotateAngle() || one.GetShearAngle()) ? one.GetLogicRect() : v.GetMarkedObjRect()!));
  const objs = v.GetMarkedObjectList();
  const [x, setX] = useState(r.Left()), [y, setY] = useState(r.Top()), [w, setW] = useState(r.Right() - r.Left()), [h, setH] = useState(r.Bottom() - r.Top());
  const [bRatio, setRatio] = useState(!!one?.shouldKeepAspectRatio());
  const bPos0 = objs.every((o) => o.IsMoveProtect()), bSize0 = objs.every((o) => o.IsResizeProtect());
  const [bPos, setPos] = useState(bPos0), [bSize, setSize] = useState(bSize0);
  // counterclockwise, as LibreOffice shows it
  const nAngle0 = one ? (360 - one.GetRotateAngle()) % 360 : 0;
  const [nAngle, setAngle] = useState(nAngle0);
  const [pivot, setPivot] = useState<{ x: number; y: number } | null>(null);
  const nSlant0 = one?.GetShearAngle() ?? 0;
  const [nSlant, setSlant] = useState(nSlant0);
  const corner = one && cornerRadius(one);
  const [nRadius, setRadius] = useState(corner?.nRadius ?? 0);
  const [tab, setTab] = useState('position');
  const canRotate = IsRotateAllowed(v), canSlant = !!one && IsShearAllowed(v) && one.GetObjIdentifier() !== SdrObjKind.Line;
  const tabs = ['position', ...(canRotate ? ['rotation'] : []), ...(canSlant || corner ? ['slant'] : [])];
  const cx = x + w / 2, cy = y + h / 2;
  const size = (nW: number, nH: number, bW: boolean) => {
    const f = (r.Right() - r.Left()) / Math.max(1, r.Bottom() - r.Top());
    if (!bRatio || !f) { setW(nW); setH(nH); } else if (bW) { setW(nW); setH(Math.max(1, Math.round(nW / f))); } else { setH(nH); setW(Math.max(1, Math.round(nH * f))); }
  };
  const apply = () => {
    const bRect = x !== r.Left() || y !== r.Top() || w !== r.Right() - r.Left() || h !== r.Bottom() - r.Top();
    c.doc.BegUndo(STR_EditPosSize.replace('%1', one?.GetName() || t('draw.positionSize')));
    if (bRect) {
      const aNew = new Rectangle(x, y, x + w, y + h);
      const bResized = w !== r.Right() - r.Left() || h !== r.Bottom() - r.Top();
      if (one && (one.GetRotateAngle() || one.GetShearAngle())) SetMarkedLogicRect(v, aNew);
      else if (bResized) v.SetMarkedObjRect(aNew);
      else v.MoveMarkedObj(x - r.Left(), y - r.Top());
      if (bResized) v.SetAttrToMarked((o) => { if (textItems(c, o).SDRATTR_TEXT_AUTOGROWHEIGHT) { o.SetMergedItemSet({ SDRATTR_TEXT_MINFRAMEHEIGHT: o.GetLogicRect().GetHeight() }); adjustTextFrame(c, o); } });
    }
    // (a group's objects are slanted about its centre)
    if (nSlant !== nSlant0) { if (one!.IsGroupObject()) ShearMarkedObj(v, new Point(Math.round(cx), Math.round(cy)), nSlant, false); else v.SetAttrToMarked((o) => o.SetShearAngle(nSlant)); }
    if (corner && Math.abs(nRadius - corner.nRadius) > 0.5) v.SetAttrToMarked((o) => { if (o.mpShape) o.mpShape = { ...o.mpShape, m_aAdjust: cornerRadius(o)!.adjust(nRadius) }; });
    if (nAngle !== nAngle0) RotateMarkedObj(v, pivot ? new Point(pivot.x, pivot.y) : new Point(Math.round(cx), Math.round(cy)), nAngle0 - nAngle);
    if (bPos !== bPos0 || bSize !== bSize0) v.SetAttrToMarked((o) => { o.SetMoveProtect(bPos); o.SetResizeProtect(bSize || bPos); });
    c.doc.EndUndo();
    c.notify();
  };
  return (
    <DialogForm c={c} title={t('draw.positionSize')} wide className="shape-dialog" onSubmit={apply}>
      <Tabs ids={tabs} labels={{ position: t('draw.positionSize'), rotation: t('draw.rotation'), slant: t('draw.slantCorner') }} current={tab} onChange={setTab} label={t('draw.positionSize')} />
      <Panel id="position" current={tab}>
        <fieldset disabled={bPos}><legend>{t('draw.position')}</legend>
          <NumberField id="object-x" label={t('draw.xCm')} value={cm(x)} step="any" onChange={(n) => setX(mm100(n))} />
          <NumberField id="object-y" label={t('draw.yCm')} value={cm(y)} step="any" onChange={(n) => setY(mm100(n))} />
        </fieldset>
        <fieldset disabled={bPos || bSize}><legend>{t('draw.size')}</legend>
          <NumberField id="object-width" label={t('draw.widthCm')} value={cm(w)} min={0} step="any" onChange={(n) => size(mm100(n), h, true)} />
          <NumberField id="object-height" label={t('draw.heightCm')} value={cm(h)} min={0} step="any" onChange={(n) => size(w, mm100(n), false)} />
          <CheckField id="object-ratio" label={t('draw.keepRatio')} checked={bRatio} onChange={setRatio} />
        </fieldset>
        <fieldset><legend>{t('draw.protect')}</legend>
          <CheckField id="protect-position" label={t('draw.position')} checked={bPos} onChange={setPos} />
          <CheckField id="protect-size" label={t('draw.size')} checked={bSize || bPos} disabled={bPos} onChange={setSize} />
        </fieldset>
      </Panel>
      <Panel id="rotation" current={tab}>
        <fieldset><legend>{t('draw.pivot')}</legend>
          <NumberField id="pivot-x" label={t('draw.xCm')} value={cm(pivot?.x ?? cx)} step="any" onChange={(n) => setPivot({ x: mm100(n), y: pivot?.y ?? Math.round(cy) })} />
          <NumberField id="pivot-y" label={t('draw.yCm')} value={cm(pivot?.y ?? cy)} step="any" onChange={(n) => setPivot({ x: pivot?.x ?? Math.round(cx), y: mm100(n) })} />
        </fieldset>
        <NumberField id="object-angle" label={t('draw.angle')} value={nAngle} min={-360} max={360} step="any" onChange={(n) => setAngle(((n % 360) + 360) % 360)} />
      </Panel>
      <Panel id="slant" current={tab}>
        {corner && <NumberField id="object-radius" label={t('draw.cornerRadius')} value={cm(nRadius)} min={0} step="any" onChange={(n) => setRadius(n * 1000)} />}
        {canSlant && <NumberField id="object-slant" label={t('draw.slant')} value={nSlant} min={-89} max={89} step="any" onChange={setSlant} />}
      </Panel>
    </DialogForm>
  );
}

const DISTS = [['left', 'SDRATTR_TEXT_LEFTDIST'], ['right', 'SDRATTR_TEXT_RIGHTDIST'], ['upper', 'SDRATTR_TEXT_UPPERDIST'], ['lower', 'SDRATTR_TEXT_LOWERDIST']] as const;
const VERT: [string, number][] = [['top', SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP], ['center', SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER], ['bottom', SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM]];

function TextAttributes({ c }: { c: Controller }) {
  const [init] = useState(() => {
    const o = c.view.GetMarkedObjectList()[0]!, s = textItems(c, o), r = o.GetLogicRect(), d = textDistances(c.doc, c.slide(), o, r.GetWidth(), r.GetHeight());
    const nDefault = o.mpShape && o.GetObjIdentifier() !== SdrObjKind.Text ? { top: 0, center: 1, bottom: 2 }[o.mpShape.m_eTextVertAdjust ?? 'center'] : 0;
    return { ...d, bGrow: !!s.SDRATTR_TEXT_AUTOGROWHEIGHT, bWrap: s.SDRATTR_TEXT_WORDWRAP !== false, bFit: !!s.SDRATTR_TEXT_FITTOSIZE_AUTOFIT, eVert: s.SDRATTR_TEXT_VERTADJUST ?? nDefault, eHorz: s.SDRATTR_TEXT_HORZADJUST ?? 'block' };
  });
  const [s, setS] = useState(init);
  const put = (p: Partial<typeof init>) => setS((x) => ({ ...x, ...p }));
  // (only a text frame's height follows its text here; upstream's shapes can too)
  const bFrame = c.view.GetMarkedObjectList().every((o) => o.GetObjIdentifier() === SdrObjKind.Text);
  const apply = () => {
    const aSet: SdrTextItems = {};
    for (const [k, n] of DISTS) if (s[k] !== init[k]) aSet[n] = s[k];
    if (s.bGrow !== init.bGrow) aSet.SDRATTR_TEXT_AUTOGROWHEIGHT = s.bGrow;
    if (s.bWrap !== init.bWrap) aSet.SDRATTR_TEXT_WORDWRAP = s.bWrap;
    if (s.bFit !== init.bFit) aSet.SDRATTR_TEXT_FITTOSIZE_AUTOFIT = s.bFit;
    if (s.eVert !== init.eVert) aSet.SDRATTR_TEXT_VERTADJUST = s.eVert as SdrTextVertAdjust;
    if (s.eHorz !== init.eHorz) aSet.SDRATTR_TEXT_HORZADJUST = s.eHorz;
    if (!Object.keys(aSet).length) return;
    c.view.SetAttrToMarked((o) => { o.SetMergedItemSet(aSet); adjustTextFrame(c, o); }, STR_EditSetAttributes);
    c.notify();
  };
  return (
    <DialogForm c={c} title={t('draw.text')} wide className="shape-dialog" onSubmit={apply}>
      <fieldset><legend>{t('draw.text')}</legend>
        <CheckField id="text-wrap" label={t('draw.text.wrap')} checked={s.bWrap} onChange={(b) => put({ bWrap: b })} />
        {bFrame && <CheckField id="text-grow" label={t('draw.text.grow')} checked={s.bGrow} disabled={s.bFit} onChange={(b) => put({ bGrow: b })} />}
        <CheckField id="text-autofit" label={t('draw.text.autofit')} checked={s.bFit} disabled={s.bGrow} onChange={(b) => put({ bFit: b })} />
      </fieldset>
      <fieldset><legend>{t('draw.text.spacing')}</legend>
        {DISTS.map(([k]) => <NumberField key={k} id={`text-${k}`} label={t(`draw.text.${k}`)} value={cm(s[k])} step="any" onChange={(n) => put({ [k]: mm100(n) })} />)}
      </fieldset>
      <fieldset><legend>{t('draw.text.anchor')}</legend>
        <SelectField id="text-vertical" label={t('draw.text.vertical')} value={String(s.eVert)} onChange={(v) => put({ eVert: Number(v) as SdrTextVertAdjust })} options={VERT.map(([k, n]) => [String(n), t(`draw.text.${k}`)])} />
        <SelectField id="text-horizontal" label={t('draw.text.horizontal')} value={s.eHorz} onChange={(v) => put({ eHorz: v as SdrTextHorzAdjust })} options={(['block', 'left', 'center', 'right'] as const).map((k) => [k, t(k === 'block' ? 'draw.text.fullWidth' : k === 'center' ? 'draw.text.center' : `draw.text.h${k}`)])} />
      </fieldset>
    </DialogForm>
  );
}

const SIDES = [['nLeft', 'left'], ['nRight', 'right'], ['nTop', 'upper'], ['nBottom', 'lower']] as const;

function CropImage({ c }: { c: Controller }) {
  const g = useRef(croppable(c)).current;
  const [aCrop, setCrop] = useState<SdrGrafCrop>(g?.aCrop ?? { nLeft: 0, nTop: 0, nRight: 0, nBottom: 0 });
  const [bScale, setScale] = useState(true);
  if (!g) return null;
  const { pObj, aSize } = g, r = pObj.GetLogicRect();
  const apply = () => {
    const w = aSize.width - aCrop.nLeft - aCrop.nRight, h = aSize.height - aCrop.nTop - aCrop.nBottom;
    if (w < 1 || h < 1) return false;
    if (SIDES.every(([k]) => aCrop[k] === g.aCrop[k])) return;
    // Keep scale: the frame shrinks by what is cut off; Keep image size: the rest fills the frame
    const fx = r.GetWidth() / (aSize.width - g.aCrop.nLeft - g.aCrop.nRight), fy = r.GetHeight() / (aSize.height - g.aCrop.nTop - g.aCrop.nBottom);
    c.view.SetAttrToMarked((o) => {
      putCrop(o, aCrop);
      if (bScale) o.SetLogicRect(new Rectangle(r.Left(), r.Top(), r.Left() + Math.max(1, Math.round(w * fx)) - 1, r.Top() + Math.max(1, Math.round(h * fy)) - 1));
    });
    c.notify();
  };
  return (
    <DialogForm c={c} title={t('draw.crop')} onSubmit={apply}>
      <CheckField id="crop-keep-scale" label={t('draw.crop.keepScale')} checked={bScale} onChange={setScale} />
      {SIDES.map(([k, l]) => <NumberField key={k} id={`crop-${l}`} label={t(`draw.text.${l}`)} value={cm(aCrop[k])} step="any" onChange={(n) => setCrop({ ...aCrop, [k]: mm100(n) })} />)}
      <button type="button" data-testid="crop-reset" onClick={() => setCrop({ nLeft: 0, nTop: 0, nRight: 0, nBottom: 0 })}>{t('draw.crop.reset')}</button>
    </DialogForm>
  );
}

/** Whether an object of the presentation has a name (SdDrawDocument::GetObj). */
const nameTaken = (c: Controller, sName: string): boolean => {
  for (const get of [(i: number) => c.doc.GetPage(i), (i: number) => c.doc.GetMasterPage(i)]) for (let i = 0; ; i++) { const p = get(i); if (!p) break; if ([...p].some((o) => o.GetName() === sName)) return true; }
  return false;
};

export function ObjectDialog({ c }: { c: Controller }) {
  const o = c.view.GetMarkedObjectList()[0];
  const change = (fn: (o: SdrObject) => void) => { c.view.SetAttrToMarked(fn); c.notify(); };
  if (!o) return null;
  switch (c.dialog) {
    case 'transform': return <TransformDialog c={c} />;
    case 'textattributes': return <TextAttributes c={c} />;
    case 'cropimage': return <CropImage c={c} />;
    case 'objname': return <ObjectNameDialog c={c} name={o.GetName()} isTaken={(n) => nameTaken(c, n)} onApply={(n) => change((x) => x.SetName(n))} />;
    case 'alttext': return <ObjectTitleDescDialog c={c} title={o.GetTitle()} description={o.GetDescription()} onApply={(a, b) => { if (a !== o.GetTitle() || b !== o.GetDescription()) change((x) => { x.SetTitle(a); x.SetDescription(b); }); }} />;
    default: {
      const h = shapeDialogHost(SHAPE_HOST, c, c.dialog === 'shapearea');
      return h && (c.dialog === 'shapeline' ? <LineDialog c={c} host={h} /> : <AreaDialog c={c} host={h} />);
    }
  }
}
