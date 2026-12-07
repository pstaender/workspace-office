// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/animationimport.cxx reduced
// AnimationNodeContext: a page's anim: elements (the timing root and everything below it) read
// into the animation node tree, each element's attributes kept as the node's (see animcore.ts),
// smil:targetElement resolved to the shape (or paragraph) of that id.
// Reduced: the attributes are not converted to UNO values; an element of an unknown kind is
// skipped with its children; an audio's sound file is kept as its reference only.
import { childElements, type XmlElement } from '../core/xmlparse.ts';
import { AnimationNode, NodeTypeOfElement } from '../../../animations/source/animcore/animcore.ts';
import type { SdrObject } from '../../../svx/source/svdraw/svdobj.ts';

/** A target of an id: a shape, or one of its paragraphs. */
export interface AnimationTarget { pObj: SdrObject; nPara: number }

/**
 * AnimationNodeContext::init and its children: the node of an element; null when it is not an
 * animation element. Targets that cannot be resolved (shapes not imported) are counted in rMissing.
 */
export function ImportAnimationNode(el: XmlElement, fnTarget: (sId: string) => AnimationTarget | null, rMissing: { n: number } = { n: 0 }): AnimationNode | null {
  const eType = NodeTypeOfElement(el.name);
  if (eType === undefined) return null;
  const x = new AnimationNode(eType);
  for (const [k, v] of el.attrs) {
    if (k === 'smil:targetElement') {
      const t = fnTarget(v);
      if (t) { x.mxTarget = t.pObj; x.mnParagraph = t.nPara; } else rMissing.n++;
      continue;
    }
    if (k.startsWith('xmlns')) continue;
    x.maAttributes.set(k, v);
  }
  for (const c of childElements(el)) {
    const n = ImportAnimationNode(c, fnTarget, rMissing);
    if (n) x.appendChild(n);
  }
  return x;
}
