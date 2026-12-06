// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/anminfo.hxx reduced
// @upstream sd/source/core/anminfo.cxx reduced
// SdAnimationInfo, reduced to what the ported code keeps in it: the presentation object kind of a
// shape (mePresObjKind). The click action, sound, bookmark and the old (pre-2.0) effects are
// left out.
import type { SdrObjUserData } from '../../../svx/source/svdraw/svdobj.ts';
import { PresObjKind } from '../../inc/pres.ts';

/** glob.hxx */
export const SD_ANIMATIONINFO_ID = 1;

export class SdAnimationInfo implements SdrObjUserData {
  readonly mnId = SD_ANIMATIONINFO_ID;
  mePresObjKind: PresObjKind = PresObjKind.NONE;

  Clone(): SdAnimationInfo {
    const p = new SdAnimationInfo();
    p.mePresObjKind = this.mePresObjKind;
    return p;
  }
}
