// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/cusshow.hxx reduced
// @upstream sd/source/core/cusshow.cxx reduced
// A custom slide show: a name and slides in an order, a slide any number of times. Reduced: the
// slides are kept by an identity undo keeps (SdPage::mnPageId) instead of pointers, so that a slide
// deleted leaves the show (ReplacePage) and is in it again after undo; there is no UNO object.
import type { SdPage } from './sdpage.ts';
import type { SdDrawDocument } from './drawdoc.ts';
import { PageKind } from '../../inc/pres.ts';

export class SdCustomShow {
  private maPageIds: number[] = [];
  private aName: string;

  constructor(rName = '', rPages: readonly SdPage[] = []) {
    this.aName = rName;
    this.SetPages(rPages);
  }

  /** The show's slides that are in the document. */
  PagesVector(rDoc: SdDrawDocument): SdPage[] {
    const aById = new Map<number, SdPage>();
    for (let i = 0; i < rDoc.GetSdPageCount(PageKind.Standard); i++) { const p = rDoc.GetSdPage(i, PageKind.Standard)!; aById.set(p.mnPageId, p); }
    return this.maPageIds.flatMap((n) => aById.get(n) ?? []);
  }
  SetPages(rPages: readonly SdPage[]): void { this.maPageIds = rPages.map((p) => p.mnPageId); }

  SetName(rName: string): void { this.aName = rName; }
  GetName(): string { return this.aName; }

  Clone(): SdCustomShow {
    const p = new SdCustomShow(this.aName);
    p.maPageIds = [...this.maPageIds];
    return p;
  }
}
