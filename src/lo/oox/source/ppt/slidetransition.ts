// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/ppt/slidetransition.cxx reduced
// @upstream oox/source/ppt/slidetransitioncontext.cxx reduced
// A PowerPoint slide's p:transition read into the page's transition settings: SlideTransition
// (the transition type, sub type and direction of each PowerPoint transition, its speed or
// p14:dur, the advance time) and SlideTransitionContext (the transition's element, the first of
// them winning). An mc:AlternateContent takes its mc:Choice for p14 and p15, which oox
// understands, else its mc:Fallback.
// Reduced: the types are LibreOffice's transition names (smil:type) instead of the UNO
// constants; the transition sound (p:sndAc) is reported as lost instead of read.
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { localName } from '../core/relations.ts';

/** The page's transition settings a p:transition sets (setSlideProperties). */
export interface SlideTransitionProps {
  mnTransitionType: string;
  mnTransitionSubType: string;
  mbTransitionDirectionNormal: boolean;
  mnTransitionFadeColor: number;
  /** TransitionDuration (seconds), when the speed or p14:dur gave one */
  mfTransitionDurationInSeconds: number;
  /** Change 1 (automatic) and Duration (seconds) for an advance time; -1 for none */
  mnAdvanceTime: number;
  /** a sound the transition plays (not imported) */
  mbSound: boolean;
}

const COL_WHITE = 0xffffff;

export class SlideTransition {
  mnTransitionType = '';
  mnTransitionSubType = '';
  mbTransitionDirectionNormal = true;
  mfTransitionDurationInSeconds = -1.0;
  mnAdvanceTime = -1;
  mnTransitionFadeColor = 0;

  /** setOoxTransitionSpeed: the speed token (the PPT97 importer's values), or a duration in seconds. */
  setOoxTransitionSpeed(v: string | number): void {
    if (typeof v === 'number') { this.mfTransitionDurationInSeconds = v; return; }
    switch (v) {
      case 'fast': this.mfTransitionDurationInSeconds = 0.5; break;
      case 'med': this.mfTransitionDurationInSeconds = 0.75; break;
      case 'slow': this.mfTransitionDurationInSeconds = 1.0; break;
      default: break; // should not happen. just ignore
    }
  }
  setOoxAdvanceTime(nAdvanceTime: number): void { this.mnAdvanceTime = nAdvanceTime; }

  static ooxToOdpEightDirections(nOoxType: string | undefined): string {
    const nOdpDirection = SlideTransition.ooxToOdpBorderDirections(nOoxType);
    return nOdpDirection || SlideTransition.ooxToOdpCornerDirections(nOoxType);
  }
  static ooxToOdpBorderDirections(nOoxType: string | undefined): string {
    switch (nOoxType) {
      case 'd': return 'fromTop';
      case 'l': return 'fromLeft';
      case 'r': return 'fromRight';
      case 'u': return 'fromBottom';
      default: return '';
    }
  }
  static ooxToOdpSideDirections(nOoxType: string | undefined): string {
    switch (nOoxType) {
      case 'd': case 'u': return 'topToBottom';
      case 'l': case 'r': return 'leftToRight';
      default: return '';
    }
  }
  static ooxToOdpSideDirectionsDirectionNormal(nOoxType: string | undefined): boolean {
    return !(nOoxType === 'u' || nOoxType === 'l');
  }
  static ooxToOdpCornerDirections(nOoxType: string | undefined): string {
    switch (nOoxType) {
      case 'lu': return 'fromBottomRight';
      case 'ru': return 'fromBottomLeft';
      case 'ld': return 'fromTopRight';
      case 'rd': return 'fromTopLeft';
      default: return '';
    }
  }
  static ooxToOdpDirection(nOoxType: string | undefined): string {
    switch (nOoxType) {
      case 'vert': return 'vertical';
      case 'horz': return 'horizontal';
      default: return '';
    }
  }

  /** setOoxTransitionType: the transition of an element (its local name, p14's prefixed) and its parameters. */
  setOoxTransitionType(OoxType: string, param1: string | number | undefined, param2?: string): void {
    switch (OoxType) {
      case 'blinds':
        this.mnTransitionType = 'blindsWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpDirection(param1 as string);
        break;
      case 'checker':
        this.mnTransitionType = 'checkerBoardWipe';
        if (param1 === 'vert') this.mnTransitionSubType = 'down';
        else if (param1 === 'horz') this.mnTransitionSubType = 'across';
        break;
      case 'comb':
        this.mnTransitionType = 'pushWipe';
        if (param1 === 'vert') this.mnTransitionSubType = 'combVertical';
        else if (param1 === 'horz') this.mnTransitionSubType = 'combHorizontal';
        break;
      case 'cover':
        this.mnTransitionType = 'slideWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpEightDirections(param1 as string);
        break;
      case 'pull': // uncover
        this.mnTransitionType = 'slideWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpEightDirections(param1 as string);
        this.mbTransitionDirectionNormal = false;
        break;
      case 'cut':
        if (param1) {
          this.mnTransitionType = 'barWipe';
          this.mnTransitionSubType = 'fadeOverColor';
        }
        break;
      case 'fade':
        this.mnTransitionType = 'fade';
        this.mnTransitionSubType = param1 ? 'fadeOverColor' : 'crossfade';
        break;
      case 'push':
        this.mnTransitionType = 'pushWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpBorderDirections(param1 as string);
        break;
      case 'wipe':
        this.mnTransitionType = 'barWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpSideDirections(param1 as string);
        this.mbTransitionDirectionNormal = SlideTransition.ooxToOdpSideDirectionsDirectionNormal(param1 as string);
        break;
      case 'split':
        this.mnTransitionType = 'barnDoorWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpDirection(param1 as string);
        // reverse
        if (param2 === 'in') this.mbTransitionDirectionNormal = false;
        break;
      case 'wheel': {
        this.mnTransitionType = 'pinWheelWipe';
        const n = Number(param1);
        switch (n) {
          case 1: this.mnTransitionSubType = 'oneBlade'; break;
          case 2: this.mnTransitionSubType = 'twoBladeVertical'; break;
          case 3: this.mnTransitionSubType = 'threeBlade'; break;
          case 4: this.mnTransitionSubType = 'fourBlade'; break;
          case 8: this.mnTransitionSubType = 'eightBlade'; break;
          default:
            if (n > 8) this.mnTransitionSubType = 'eightBlade';
            else if (n > 4) this.mnTransitionSubType = 'fourBlade';
            else if (n === 0) this.mnTransitionSubType = 'oneBlade';
            break;
        }
        break;
      }
      case 'randomBar':
        this.mnTransitionType = 'randomBarWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpDirection(param1 as string);
        break;
      case 'circle': this.mnTransitionType = 'ellipseWipe'; this.mnTransitionSubType = 'circle'; break;
      case 'diamond': this.mnTransitionType = 'irisWipe'; this.mnTransitionSubType = 'diamond'; break;
      case 'dissolve': this.mnTransitionType = 'dissolve'; this.mnTransitionSubType = 'default'; break;
      case 'newsflash': this.mnTransitionType = 'zoom'; this.mnTransitionSubType = 'rotateIn'; break;
      case 'plus': this.mnTransitionType = 'fourBoxWipe'; this.mnTransitionSubType = 'cornersOut'; break;
      case 'random': this.mnTransitionType = 'random'; this.mnTransitionSubType = 'default'; break;
      case 'wedge': this.mnTransitionType = 'fanWipe'; this.mnTransitionSubType = 'centerTop'; break;
      case 'zoom': this.mnTransitionType = 'zoom'; this.mnTransitionSubType = 'default'; break;
      case 'p14:prism':
        this.mnTransitionType = 'miscShapeWipe';
        this.mnTransitionSubType = param1 ? 'cornersIn' : 'cornersOut';
        break;
      case 'p14:vortex': this.mnTransitionType = 'miscShapeWipe'; this.mnTransitionSubType = 'vertical'; break;
      case 'p14:ripple': this.mnTransitionType = 'miscShapeWipe'; this.mnTransitionSubType = 'horizontal'; break;
      case 'p14:glitter': this.mnTransitionType = 'miscShapeWipe'; this.mnTransitionSubType = 'diamond'; break;
      case 'p14:honeycomb': this.mnTransitionType = 'miscShapeWipe'; this.mnTransitionSubType = 'heart'; break;
      case 'p14:flash':
        this.mnTransitionType = 'fade';
        this.mnTransitionSubType = 'fadeOverColor';
        this.mnTransitionFadeColor = COL_WHITE;
        break;
      case 'strips':
        this.mnTransitionType = 'slideWipe';
        this.mnTransitionSubType = SlideTransition.ooxToOdpCornerDirections(param1 as string);
        break;
      default:
        this.mnTransitionType = '';
        break;
    }
  }

  /** setPresetTransition: p15:prstTrans. */
  setPresetTransition(sPresetTransition: string | undefined): void {
    if (sPresetTransition === 'fallOver') {
      this.mnTransitionType = 'miscShapeWipe';
      this.mnTransitionSubType = 'leftToRight';
    } else {
      this.mnTransitionType = '';
    }
  }
}

const attr = (e: XmlElement, name: string): string | undefined => e.attrs.get(name);
const bool = (s: string | undefined): boolean => s === '1' || s === 'true';

/** The p:transition of a slide's children, mc:AlternateContent resolved (its mc:Choice for p14 or p15, else mc:Fallback). */
export function FindTransitionElement(rSlide: XmlElement): XmlElement | undefined {
  for (const c of childElements(rSlide)) {
    if (localName(c) === 'transition') return c;
    if (localName(c) !== 'AlternateContent') continue;
    const kids = childElements(c);
    const pick = kids.find((k) => localName(k) === 'Choice' && /^(p14|p15)$/.test((attr(k, 'Requires') ?? '').trim())) ?? kids.find((k) => localName(k) === 'Fallback');
    const t = pick && childElements(pick).find((k) => localName(k) === 'transition');
    if (t) return t;
  }
  return undefined;
}

/**
 * SlideTransitionContext: a p:transition's settings, null when it has neither a transition nor a
 * duration of its own.
 */
export function ImportSlideTransition(rTransition: XmlElement): SlideTransitionProps | null {
  const maTransition = new SlideTransition();
  let mbHasTransition = false, mbHasTransitionDuration = false, mbSound = false;
  // ST_TransitionSpeed
  maTransition.setOoxTransitionSpeed(attr(rTransition, 'spd') ?? 'fast');
  // p14:dur
  let nDurationInMs = Number(attr(rTransition, 'p14:dur') ?? -1);
  if (Number.isFinite(nDurationInMs) && nDurationInMs > -1) {
    // In MSO 0 is visible as 0.01s
    if (nDurationInMs === 0) nDurationInMs = 10;
    maTransition.setOoxTransitionSpeed(nDurationInMs / 1000.0);
    mbHasTransitionDuration = true;
  }
  // careful. if missing, no auto advance... 0 looks like a valid value for auto advance
  const sAdvTm = attr(rTransition, 'advTm');
  if (sAdvTm !== undefined && Number.isFinite(Number(sAdvTm))) maTransition.setOoxAdvanceTime(Number(sAdvTm));

  for (const e of childElements(rTransition)) {
    const ln = localName(e);
    // p14's elements are told apart by their prefix, as the tokens are
    const sToken = e.name.startsWith('p14:') ? `p14:${ln}` : e.name.startsWith('p15:') ? `p15:${ln}` : ln;
    const set = (p1: string | number | undefined, p2?: string) => {
      if (mbHasTransition) return;
      mbHasTransition = true;
      maTransition.setOoxTransitionType(sToken, p1, p2);
    };
    switch (sToken) {
      case 'blinds': case 'checker': case 'comb': case 'randomBar': set(attr(e, 'dir') ?? 'horz'); break;
      case 'cover': case 'pull': case 'push': case 'wipe': set(attr(e, 'dir') ?? 'l'); break;
      case 'cut': case 'fade': set(bool(attr(e, 'thruBlk')) ? 1 : 0); break;
      case 'split': set(attr(e, 'orient') ?? 'horz', attr(e, 'dir') ?? 'out'); break;
      case 'zoom': set(attr(e, 'dir') ?? 'out'); break;
      case 'wheel': set(Number(attr(e, 'spokes') ?? 4)); break;
      case 'circle': case 'diamond': case 'dissolve': case 'newsflash': case 'plus': case 'random': case 'wedge':
      case 'p14:vortex': case 'p14:ripple': case 'p14:glitter': case 'p14:honeycomb': case 'p14:flash':
        set(0); break;
      case 'p14:prism': set(bool(attr(e, 'isInverted')) ? 1 : 0); break;
      case 'p15:prstTrans':
        if (!mbHasTransition) { mbHasTransition = true; maTransition.setPresetTransition(attr(e, 'prst')); }
        break;
      case 'strips': set(attr(e, 'dir') ?? 'ld'); break;
      case 'sndAc': mbSound = true; break;
      default: break;
    }
  }
  // onEndElement: the slide's properties are set only when there is a transition or a duration
  if (!mbHasTransition && !mbHasTransitionDuration) return mbSound ? { ...props(new SlideTransition()), mbSound } : null;
  return { ...props(maTransition), mbSound };
}

/** setSlideProperties */
function props(t: SlideTransition): Omit<SlideTransitionProps, 'mbSound'> {
  return {
    // a sub type left 0 is TransitionSubType::DEFAULT
    mnTransitionType: t.mnTransitionType, mnTransitionSubType: t.mnTransitionType ? t.mnTransitionSubType || 'default' : '',
    mbTransitionDirectionNormal: t.mbTransitionDirectionNormal, mnTransitionFadeColor: t.mnTransitionFadeColor,
    mfTransitionDurationInSeconds: t.mfTransitionDurationInSeconds, mnAdvanceTime: t.mnAdvanceTime,
  };
}
