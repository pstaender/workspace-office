// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/undodraw.hxx reduced
// @upstream sc/source/ui/undo/undodraw.cxx reduced
// ScUndoDraw: the undo action of a change of the drawing objects. Reduced: the drawing layer's
// change is a snapshot of its pages before and after (ScDrawUndoSnapshot) rather than SdrUndo
// actions, the comment is given by the caller, and there is no sub shell to update (the view
// drops its object selection after undo); repeating is not offered.
import { SfxUndoAction, type SfxRepeatTarget } from '../../../../svl/source/undo/undo.ts';
import type { ScDrawUndoSnapshot } from '../../core/data/drwlayer.ts';
import type { ScDocShell } from '../docshell/docsh.ts';

export class ScUndoDraw extends SfxUndoAction {
  private readonly pDrawUndo: ScDrawUndoSnapshot;
  private readonly rDocShell: ScDocShell;
  private readonly maComment: string;

  constructor(pUndo: ScDrawUndoSnapshot, rDocSh: ScDocShell, rComment = '') {
    super();
    this.pDrawUndo = pUndo;
    this.rDocShell = rDocSh;
    this.maComment = rComment;
  }

  override GetComment(): string { return this.maComment; }

  private SetModified(): void {
    this.rDocShell.SetDrawModified();
  }

  override Undo(): void {
    const pLayer = this.rDocShell.GetDocument().GetDrawLayer();
    if (pLayer) {
      this.pDrawUndo.Undo(pLayer);
      this.SetModified();
    }
  }

  override Redo(): void {
    const pLayer = this.rDocShell.GetDocument().GetDrawLayer();
    if (pLayer) {
      this.pDrawUndo.Redo(pLayer);
      this.SetModified();
    }
  }

  override Repeat(_rTarget: SfxRepeatTarget): void { /* not repeatable */ }
  override CanRepeat(_rTarget: SfxRepeatTarget): boolean { return false; }
}
