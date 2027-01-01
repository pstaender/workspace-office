// SPDX-License-Identifier: MPL-2.0
// @upstream docmodel/source/theme/Theme.cxx reduced
// A document's theme: its name and its colour set. Left out: the font scheme and the format scheme
// (the importers resolve them when they read a file), the UNO conversions and dumpAsXml.
import type { ColorSet } from './ColorSet.ts';

/** Never changed once a document has it, so that copies of a page can share it. */
export class Theme {
  private maName: string;
  private mpColorSet: ColorSet | null = null;

  constructor(rName: string) { this.maName = rName; }

  GetName(): string { return this.maName; }
  setColorSet(pColorSet: ColorSet): void { this.mpColorSet = pColorSet; }
  getColorSet(): ColorSet | null { return this.mpColorSet; }
}
