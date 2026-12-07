// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/animationexport.cxx reduced
// AnimationsExporter: a page's animation node tree written as anim: elements, each node's
// attributes as kept (see animcore.ts) and its target as smil:targetElement, the id the shape (or
// paragraph) is written with.
// Reduced: the attributes are written as they are kept instead of from UNO values; a node whose
// target has no id is written without one.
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
