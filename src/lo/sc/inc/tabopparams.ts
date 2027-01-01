// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/tabopparams.hxx reduced
// ScInterpreterTableOpParams: one MULTIPLE.OPERATIONS being calculated: the cells replaced, and the
// formula cells that depend on them. Left out: aNotifiedFormulaPos, bRefresh and the comparison,
// with which upstream reuses the list of a calculation repeated with the same cells; the list is
// collected anew every time here.
import type { ScFormulaCell } from '../source/core/data/formulacell.ts';
import { ScAddress } from './address.ts';

export class ScInterpreterTableOpParams {
  aOld1 = new ScAddress();
  aNew1 = new ScAddress();
  aOld2: ScAddress | null = null;
  aNew2: ScAddress | null = null;
  aFormulaPos = new ScAddress();
  /** The notified cells, with their state before. */
  aNotifiedFormulaCells = new Map<ScFormulaCell, { bDirty: boolean; bTableOpDirty: boolean }>();
  bCollectNotifications = true;
}
