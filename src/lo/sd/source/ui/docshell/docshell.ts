// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/inc/DrawDocShell.hxx reduced
// @upstream sd/source/ui/docshell/docshell.cxx reduced
// @upstream sd/source/ui/docshell/docshel4.cxx partial
// @upstream sfx2/source/doc/objxtor.cxx partial
// DrawDocShell, reduced to its model side: it owns the document (mpDoc) and the undo manager
// (mpUndoManager), and keeps SfxObjectShell's document properties and modified flag. A change
// of the document (SdrModel::SetChanged) sets the modified flag, which is broadcast to the
// listeners registered with AddChangeListener (the web shell repaints from them). Views,
// dialogs, printing, OLE and the filters (sd/source/filter) are not here.
import { SfxUndoManager } from '../../../../svl/source/undo/undo.ts';
import { SfxDocumentMetaData } from '../../../../sfx2/source/doc/SfxDocumentMetaData.ts';
import { SdDrawDocument } from '../../core/drawdoc.ts';
import { DocumentType } from '../../../inc/pres.ts';

/** The default number of undo steps (Tools - Options - LibreOffice - Advanced - Undo). */
const DEFAULT_UNDO_COUNT = 100;

export class DrawDocShell {
  private mpDoc: SdDrawDocument;
  private mpUndoManager: SfxUndoManager;
  private meDocType: DocumentType;
  private maChangeListeners: (() => void)[] = [];
  private mbIsModified = false;
  private mfnUnlisten: () => void;

  // SfxObjectShell: the document properties, user data, editing time and versions on closing.
  m_xDocProps = new SfxDocumentMetaData();
  m_bUseUserData = true;
  m_nTime = new Date();
  m_bSaveVersionOnClose = false;

  /** Over a document; without one, a new document with its first pages (InitNew). */
  constructor(pDoc?: SdDrawDocument, eDocumentType: DocumentType = DocumentType.Impress) {
    this.meDocType = eDocumentType;
    this.mpUndoManager = new SfxUndoManager(DEFAULT_UNDO_COUNT);
    if (!pDoc) {
      pDoc = new SdDrawDocument(eDocumentType);
      this.InitNewDoc(pDoc);
    }
    this.mpDoc = pDoc;
    pDoc.SetUndoManager(this.mpUndoManager);
    this.mfnUnlisten = pDoc.AddChangeListener(() => this.SetModified());
  }

  /** InitNew: the new document's first pages. */
  private InitNewDoc(pDoc: SdDrawDocument): void {
    pDoc.CreateFirstPages();
    pDoc.StopWorkStartupDelay();
  }

  GetDoc(): SdDrawDocument { return this.mpDoc; }
  GetDocumentType(): DocumentType { return this.meDocType; }
  GetUndoManager(): SfxUndoManager { return this.mpUndoManager; }

  /** SfxObjectShell::IsModified */
  IsModified(): boolean { return this.mbIsModified; }
  /** SfxObjectShell::SetModified: with bModified, the change is broadcast (SfxHintId::DocChanged). */
  SetModified(bModified = true): void {
    if (this.mbIsModified === bModified && !bModified) return;
    this.mbIsModified = bModified;
    if (bModified) for (const f of [...this.maChangeListeners]) f();
  }
  /** SetModified(false): the document as saved. */
  SetUnmodified(): void { this.SetModified(false); }

  /** Register a listener for document modifications; returns the function that removes it. */
  AddChangeListener(f: () => void): () => void {
    this.maChangeListeners.push(f);
    return () => { this.maChangeListeners = this.maChangeListeners.filter((g) => g !== f); };
  }

  /** The shell lets go of its document (the shell is closed). */
  Dispose(): void { this.mfnUnlisten(); this.mpDoc.SetUndoManager(null); }
}
