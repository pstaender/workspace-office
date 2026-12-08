// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/animationexport.cxx reduced
// AnimationsExporter: a page's animation node tree written as anim: elements, each node's
// attributes as kept (see animcore.ts) and its target as smil:targetElement, the id the shape (or
// paragraph) is written with; the page's slide transition as the transition node the timing root
// begins with (exportTransitionNode).
// Reduced: the attributes are written as they are kept instead of from UNO values; a node whose
// target has no id is written without one; transition sounds are not written.
import { escapeXml } from '../core/xmlparse.ts';
import { NODE_ELEMENT, type AnimationNode } from '../../../animations/source/animcore/animcore.ts';
import type { SdrObject } from '../../../svx/source/svdraw/svdobj.ts';

/** AnimationsExporterImpl::exportNode: the element of a node and its children. */
export function ExportAnimationNode(x: AnimationNode, fnId: (pObj: SdrObject, nPara: number) => string | null): string {
  const sName = NODE_ELEMENT[x.getType()];
  let s = `<${sName}`;
  for (const [k, v] of x.maAttributes) s += ` ${k}="${escapeXml(v)}"`;
  if (x.mxTarget) {
    const id = fnId(x.mxTarget, x.mnParagraph);
    if (id) s += ` smil:targetElement="${escapeXml(id)}"`;
  }
  if (!x.maChildren.length) return `${s}/>`;
  return `${s}>${x.maChildren.map((c) => ExportAnimationNode(c, fnId)).join('')}</${sName}>`;
}

/** The shapes and paragraphs the nodes of a tree target, in the order of the tree. */
export function CollectAnimationTargets(x: AnimationNode, out: { pObj: SdrObject; nPara: number }[] = []): { pObj: SdrObject; nPara: number }[] {
  for (const n of x.walk()) if (n.mxTarget && !out.some((t) => t.pObj === n.mxTarget && t.nPara === n.mnParagraph)) out.push({ pObj: n.mxTarget, nPara: n.mnParagraph });
  return out;
}

/** The transition settings of a page (its TransitionType, TransitionSubtype, TransitionDirection, TransitionFadeColor and TransitionDuration). */
export interface PageTransitionProps { nTransition: string; nSubtype: string; bDirection: boolean; nFadeColor: number; fDuration: number }

/**
 * AnimationsExporterImpl::exportTransitionNode: the page's transition as the anim:par that begins
 * with the page (smil:begin "<page id>.begin") and its anim:transitionFilter; empty without one.
 */
export function ExportTransitionNode(sPageId: string, r: PageTransitionProps): string {
  if (!r.nTransition) return '';
  let s = `<anim:transitionFilter smil:dur="${Math.round(r.fDuration * 1e6) / 1e6}s" smil:type="${escapeXml(r.nTransition)}"`;
  if (r.nSubtype && r.nSubtype !== 'default') s += ` smil:subtype="${escapeXml(r.nSubtype)}"`;
  if (!r.bDirection) s += ' smil:direction="reverse"';
  if (r.nTransition === 'fade' && (r.nSubtype === 'fadeToColor' || r.nSubtype === 'fadeFromColor' || r.nSubtype === 'fadeOverColor')) {
    s += ` smil:fadeColor="#${(r.nFadeColor & 0xffffff).toString(16).padStart(6, '0')}"`;
  }
  return `<anim:par smil:begin="${escapeXml(sPageId)}.begin">${s}/></anim:par>`;
}
