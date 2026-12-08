// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/animationimport.cxx reduced
// AnimationNodeContext: a page's anim: elements (the timing root and everything below it) read
// into the animation node tree, each element's attributes kept as the node's (see animcore.ts),
// smil:targetElement resolved to the shape (or paragraph) of that id; the page's slide transition
// read from the transition node the timing root begins with (importTransitionNode).
// Reduced: the attributes are not converted to UNO values; an element of an unknown kind is
// skipped with its children; an audio's sound file is kept as its reference only.
import { childElements, type XmlElement } from '../core/xmlparse.ts';
import { AnimationNode, AnimationNodeType, NodeTypeOfElement } from '../../../animations/source/animcore/animcore.ts';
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

/** The transition settings of a page read from its timing root (the TransitionType … properties AnimationsImport sets). */
export interface PageTransitionImport { nTransition: string; nSubtype: string; bDirection: boolean; nFadeColor: number; fDuration?: number; /** an anim:audio (the transition's sound) or a command (stop the sound) */ bSound: boolean }

/**
 * AnimationsImport::importTransitionNode: the transition of the timing root's first child, a par
 * beginning with the page (a begin event) holding an anim:transitionFilter; null without one.
 * The par is taken out of the tree: the page's transition settings keep it.
 */
export function ImportTransitionNode(xRoot: AnimationNode): PageTransitionImport | null {
  const xNode = xRoot.maChildren[0];
  if (!xNode || xNode.getType() !== AnimationNodeType.PAR || !/\.begin$/.test(xNode.get('smil:begin') ?? '')) return null;
  let r: PageTransitionImport = { nTransition: '', nSubtype: '', bDirection: true, nFadeColor: 0, bSound: false };
  for (const xChild of xNode.maChildren) {
    if (xChild.getType() === AnimationNodeType.AUDIO || xChild.getType() === AnimationNodeType.COMMAND) r.bSound = true;
    if (xChild.getType() !== AnimationNodeType.TRANSITIONFILTER) continue;
    const sColor = xChild.get('smil:fadeColor');
    const fDuration = xChild.getDuration();
    r = {
      ...r, nTransition: xChild.get('smil:type') ?? '', nSubtype: xChild.get('smil:subtype') ?? 'default',
      bDirection: xChild.get('smil:direction') !== 'reverse', nFadeColor: sColor ? parseInt(sColor.slice(1), 16) || 0 : 0,
      ...(typeof fDuration === 'number' ? { fDuration } : {}),
    };
  }
  xRoot.removeChild(xNode);
  return r;
}
