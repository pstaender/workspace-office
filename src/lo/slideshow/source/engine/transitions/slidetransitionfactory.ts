// SPDX-License-Identifier: MPL-2.0
// @upstream slideshow/source/engine/transitions/slidetransitionfactory.cxx reduced
// @upstream slideshow/source/engine/transitions/slidechangebase.cxx reduced
// @upstream slideshow/source/engine/transitions/combtransition.cxx reduced
// TransitionFactory::createSlideTransition: the change from the leaving to the entering slide a
// slide's transition makes, as the layers to paint at a time t (0 to 1) of the transition:
// ClippedSlideChange (the entering slide clipped by the transition's poly-polygon over the
// leaving one), FadingSlideChange (cross fade, or out to a colour and in from it), CutSlideChange
// (the leaving slide, the colour, the entering slide), MovingSlideChange (push, cover and
// uncover: slides moved along a direction), CombTransition (the slides' alternate strips pushed
// in opposite directions) and RANDOM (one of the clip transitions).
// Reduced: the slides are bitmaps the caller paints (the leaving slide where nothing covers it, the
// entering one in its layers), not sprites; the clip polygons are in the slide's unit square; the
// OpenGL transitions (the plug-in factory) and sounds are not there; a type without an entry is
// shown as a cut (no transition), as upstream returns no animation for it.
import { TransitionClipAt, type TransitionClip } from './clippingfunctor.ts';

/** css::animations::TransitionType, by the names the ODF format and the presets use (smil:type). */
export const TransitionType = {
  BARWIPE: 'barWipe', BOXWIPE: 'boxWipe', FOURBOXWIPE: 'fourBoxWipe', BARNDOORWIPE: 'barnDoorWipe', IRISWIPE: 'irisWipe',
  ELLIPSEWIPE: 'ellipseWipe', CLOCKWIPE: 'clockWipe', PINWHEELWIPE: 'pinWheelWipe', FANWIPE: 'fanWipe',
  BLINDSWIPE: 'blindsWipe', CHECKERBOARDWIPE: 'checkerBoardWipe', RANDOMBARWIPE: 'randomBarWipe', DISSOLVE: 'dissolve',
  WATERFALLWIPE: 'waterfallWipe', SNAKEWIPE: 'snakeWipe', SPIRALWIPE: 'spiralWipe', PUSHWIPE: 'pushWipe',
  SLIDEWIPE: 'slideWipe', FADE: 'fade', RANDOM: 'random', ZOOM: 'zoom', MISCSHAPEWIPE: 'miscShapeWipe',
} as const;

/** The slide a layer shows: the one leaving, the one entering, or a colour. */
export type SlideLayerSource = 'leaving' | 'entering' | 'color';

/**
 * One layer of a slide change at a time: its slide (or colour), opacity, offset (in slide widths
 * and heights) and clip (polygons in the slide's unit square, filled even-odd, applied before the
 * offset moves the slide).
 */
export interface SlideLayer {
  meSource: SlideLayerSource;
  mfAlpha: number;
  maOffset: [number, number];
  maClip?: TransitionClip['maPolygons'];
  /** the colour of a 'color' layer (#rrggbb) */
  maColor?: string;
}

/** A slide change: its layers at a time of the transition (0 to 1), bottom first. */
export interface SlideChange { (t: number): SlideLayer[] }

const layer = (meSource: SlideLayerSource, mfAlpha = 1, maOffset: [number, number] = [0, 0], maClip?: number[][]): SlideLayer =>
  ({ meSource, mfAlpha, maOffset: [maOffset[0] || 0, maOffset[1] || 0], ...(maClip ? { maClip } : {}) });

/** The slide's transition colour as #rrggbb (sal_Int32 RGB). */
export const ColorToHex = (n: number): string => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;

/** The clip transitions RANDOM chooses from (getRandomTransitionInfo, the table's clip transitions). */
const RANDOM_CHOICES: [string, string][] = [
  ['barWipe', 'leftToRight'], ['blindsWipe', 'vertical'], ['checkerBoardWipe', 'across'], ['irisWipe', 'rectangle'],
  ['ellipseWipe', 'circle'], ['fourBoxWipe', 'cornersOut'], ['barnDoorWipe', 'vertical'], ['randomBarWipe', 'horizontal'],
  ['dissolve', 'default'], ['clockWipe', 'clockwiseTwelve'], ['pinWheelWipe', 'fourBlade'], ['fanWipe', 'centerTop'],
  ['waterfallWipe', 'horizontalLeft'], ['snakeWipe', 'topLeftHorizontal'], ['spiralWipe', 'topLeftClockwise'],
];

/** The types the clipping functor makes a clip polygon of (TransitionInfo::TRANSITION_CLIP_POLYPOLYGON). */
const CLIP_TYPES = new Set(['barWipe', 'blindsWipe', 'fourBoxWipe', 'barnDoorWipe', 'irisWipe', 'ellipseWipe', 'checkerBoardWipe',
  'randomBarWipe', 'dissolve', 'clockWipe', 'pinWheelWipe', 'fanWipe', 'waterfallWipe', 'snakeWipe', 'spiralWipe']);

/** The 'in' direction of a slide or push wipe's sub type (createPushWipeTransition, createSlideWipeTransition). */
const DIRECTIONS: Record<string, [number, number]> = {
  fromTop: [0, 1], fromBottom: [0, -1], fromLeft: [1, 0], fromRight: [-1, 0],
  fromBottomRight: [-1, -1], fromBottomLeft: [1, -1], fromTopRight: [-1, 1], fromTopLeft: [1, 1],
};

/** ClippedSlideChange: the entering slide clipped by the transition (the leaving one still shown below it). */
function ClippedSlideChange(sType: string, sSubType: string, bDirectionForward: boolean, fWidth: number, fHeight: number): SlideChange {
  return (t) => [layer('leaving'), layer('entering', 1, [0, 0], TransitionClipAt(sType, sSubType, bDirectionForward, true, t, fWidth, fHeight).maPolygons)];
}

/** FadingSlideChange: a cross fade, or with a colour the leaving slide out to it in the first half and the entering one in from it in the second. */
function FadingSlideChange(aFadeColor: string | undefined): SlideChange {
  if (aFadeColor === undefined) return (t) => [layer('leaving'), layer('entering', t)];
  return (t) => [{ ...layer('color'), maColor: aFadeColor }, layer('leaving', t > 0.5 ? 0 : 2 * (0.5 - t)), layer('entering', t > 0.5 ? 2 * (t - 0.5) : 0)];
}

/** CutSlideChange: the leaving slide until a third of the time, the colour, the entering slide after two thirds. */
function CutSlideChange(aFadeColor: string): SlideChange {
  return (t) => [{ ...layer('color'), maColor: aFadeColor }, layer('leaving', t > 1 / 3 ? 0 : 1), layer('entering', t > 2 / 3 ? 1 : 0)];
}

/**
 * MovingSlideChange: the leaving slide moved along its direction (out of view at the end), the
 * entering one along its own (into place at the end); a slide that does not move is the background.
 */
function MovingSlideChange(aLeaving: [number, number] | null, aEntering: [number, number] | null): SlideChange {
  return (t) => {
    const out: SlideLayer[] = [];
    // prepareForRun: the slide that does not move is painted once, below the moving ones
    if (!aLeaving) out.push(layer('leaving'));
    else if (!aEntering) out.push(layer('entering'));
    if (aLeaving) out.push(layer('leaving', 1, [t * aLeaving[0], t * aLeaving[1]]));
    if (aEntering) out.push(layer('entering', 1, [(t - 1) * aEntering[0], (t - 1) * aEntering[1]]));
    return out;
  };
}

/** createClipPolygon: every other of n strips (from nOffset), parallel to the direction. */
function CombStrips(aDirection: [number, number], nNumStrips: number, nOffset: number): number[][] {
  const out: number[][] = [];
  const bHorizontal = aDirection[1] === 0;
  for (let i = nOffset; i < nNumStrips; i += 2) {
    const a = i / nNumStrips, b = (i + 1) / nNumStrips;
    // the vertical strips turned by the angle between the up vector and the direction
    out.push(bHorizontal ? [0, a, 1, a, 1, b, 0, b] : [a, 0, b, 0, b, 1, a, 1]);
  }
  return out;
}

/** CombTransition: the odd strips of both slides pushed along the direction, the even ones against it. */
function CombTransition(aDirection: [number, number], nNumStripes: number): SlideChange {
  const aClip1 = CombStrips(aDirection, nNumStripes, 0), aClip2 = CombStrips(aDirection, nNumStripes, 1);
  const [dx, dy] = aDirection;
  return (t) => [
    layer('leaving', 1, [t * dx, t * dy], aClip1),
    layer('leaving', 1, [-t * dx, -t * dy], aClip2),
    layer('entering', 1, [(t - 1) * dx, (t - 1) * dy], aClip1),
    layer('entering', 1, [(1 - t) * dx, (1 - t) * dy], aClip2),
  ];
}

/**
 * TransitionFactory::createSlideTransition: the slide change of a transition (type, sub type,
 * direction and fade colour), for a slide of a size; null for no transition (type none) or one
 * that is not there (the slide simply appears).
 */
export function createSlideTransition(nTransitionType: string, nTransitionSubType: string, bTransitionDirection: boolean, nTransitionFadeColor: number, fWidth = 1, fHeight = 1, fnRandom: () => number = Math.random): SlideChange | null {
  if (!nTransitionType) return null;
  if (CLIP_TYPES.has(nTransitionType) && nTransitionSubType !== 'fadeOverColor') {
    return ClippedSlideChange(nTransitionType, nTransitionSubType, bTransitionDirection, fWidth, fHeight);
  }
  switch (nTransitionType) {
    case TransitionType.RANDOM: {
      // select randomly one of the effects from the TransitionFactoryTable, and recurse
      const [sType, sSub] = RANDOM_CHOICES[Math.floor(fnRandom() * RANDOM_CHOICES.length) % RANDOM_CHOICES.length]!;
      return createSlideTransition(sType, sSub, bTransitionDirection, nTransitionFadeColor, fWidth, fHeight, fnRandom);
    }
    case TransitionType.PUSHWIPE: {
      if (nTransitionSubType === 'combHorizontal') return CombTransition([1, 0], 24 /* comb with 12 stripes */);
      if (nTransitionSubType === 'combVertical') return CombTransition([0, 1], 24);
      const aDirection = DIRECTIONS[nTransitionSubType];
      return aDirection ? MovingSlideChange(aDirection, aDirection) : null;
    }
    case TransitionType.SLIDEWIPE: {
      const aInDirection = DIRECTIONS[nTransitionSubType];
      if (!aInDirection) return null;
      // normal, 'forward' slide wipe effect: the old content is still on screen and does not move;
      // 'reversed': the new slide is in the back, statically, and the old one moves off in the foreground
      return bTransitionDirection ? MovingSlideChange(null, aInDirection) : MovingSlideChange(aInDirection, null);
    }
    case TransitionType.BARWIPE:
    case TransitionType.FADE: {
      let aFadeColor: string | undefined;
      switch (nTransitionSubType) {
        case 'crossfade':
          // crossfade needs no further setup, just blend new slide over current slide
          break;
        case 'fadeToColor':
        case 'fadeFromColor':
        case 'fadeOverColor':
          aFadeColor = ColorToHex(nTransitionFadeColor);
          break;
        default:
          return null;
      }
      if (nTransitionType === TransitionType.FADE) return FadingSlideChange(aFadeColor);
      return CutSlideChange(ColorToHex(nTransitionFadeColor));
    }
    default:
      return null;
  }
}
