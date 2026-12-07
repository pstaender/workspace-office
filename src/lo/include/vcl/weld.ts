// SPDX-License-Identifier: MPL-2.0
// @upstream include/vcl/weld.hxx reduced
// The weld controls a ported dialog uses, as their state only: sensitivity, visibility, the
// toggle state, the entry text, the list entries and the active one, the spin button value.
// The web shell draws the controls from this state and writes the user's changes back through
// the same setters; the connect_* handlers are the dialog's methods, which the shell calls after
// a change, so there is no signal machinery. Everything else of weld.hxx (widgets, containers,
// events, the builder) is the shell's.

export class Widget {
  private mbSensitive = true;
  private mbVisible = true;
  set_sensitive(bSensitive: boolean): void { this.mbSensitive = bSensitive; }
  get_sensitive(): boolean { return this.mbSensitive; }
  show(): void { this.mbVisible = true; }
  hide(): void { this.mbVisible = false; }
  set_visible(bVisible: boolean): void { this.mbVisible = bVisible; }
  get_visible(): boolean { return this.mbVisible; }
}

export class Label extends Widget {
  private maLabel: string;
  constructor(rLabel = '') {
    super();
    this.maLabel = rLabel;
  }
  set_label(rText: string): void { this.maLabel = rText; }
  get_label(): string { return this.maLabel; }
}

/** weld::Toggleable: CheckButton and RadioButton. */
export class Toggleable extends Widget {
  private mbActive = false;
  private maLabel = '';
  set_active(bActive: boolean): void { this.mbActive = bActive; }
  get_active(): boolean { return this.mbActive; }
  set_label(rText: string): void { this.maLabel = rText; }
  get_label(): string { return this.maLabel; }
}
export class CheckButton extends Toggleable {}
/** A radio button; activating one deactivates the others of its group (the .ui file's group). */
export class RadioButton extends Toggleable {
  private mpGroup: RadioButton[] = [this];
  /** Joins the group of another radio button. */
  set_group(rOther: RadioButton): void {
    this.mpGroup = rOther.mpGroup;
    this.mpGroup.push(this);
  }
  override set_active(bActive: boolean): void {
    if (bActive) for (const o of this.mpGroup) if (o !== this) o.set_active(false);
    super.set_active(bActive);
  }
}

export class Entry extends Widget {
  private maText = '';
  set_text(rText: string): void { this.maText = rText; }
  get_text(): string { return this.maText; }
}

export class SpinButton extends Widget {
  private mnValue = 0;
  private mnMin = 0;
  private mnMax = 0x7FFFFFFF;
  set_range(nMin: number, nMax: number): void {
    this.mnMin = nMin;
    this.mnMax = nMax;
    this.set_value(this.mnValue);
  }
  get_range(): { min: number; max: number } { return { min: this.mnMin, max: this.mnMax }; }
  set_value(nValue: number): void { this.mnValue = Math.max(this.mnMin, Math.min(this.mnMax, Math.trunc(nValue))); }
  get_value(): number { return this.mnValue; }
}

/** weld::ComboBox, with an entry when it has one (has_entry). */
export class ComboBox extends Widget {
  private maEntries: { text: string; id: string }[] = [];
  private mnActive = -1;
  private maEntryText = '';
  readonly mbHasEntry: boolean;
  constructor(bHasEntry = false) {
    super();
    this.mbHasEntry = bHasEntry;
  }
  append_text(rText: string): void { this.maEntries.push({ text: rText, id: '' }); }
  append(rId: string, rText: string): void { this.maEntries.push({ text: rText, id: rId }); }
  insert(nPos: number, rText: string, rId: string): void {
    if (nPos < 0 || nPos > this.maEntries.length) nPos = this.maEntries.length;
    this.maEntries.splice(nPos, 0, { text: rText, id: rId });
    if (this.mnActive >= nPos) this.mnActive++;
  }
  clear(): void {
    this.maEntries = [];
    this.mnActive = -1;
  }
  get_count(): number { return this.maEntries.length; }
  get_text(nPos: number): string { return this.maEntries[nPos]?.text ?? ''; }
  get_id(nPos: number): string { return this.maEntries[nPos]?.id ?? ''; }
  find_text(rText: string): number { return this.maEntries.findIndex((e) => e.text === rText); }
  find_id(rId: string): number { return this.maEntries.findIndex((e) => e.id === rId); }
  set_active(nPos: number): void {
    this.mnActive = nPos >= 0 && nPos < this.maEntries.length ? nPos : -1;
    if (this.mbHasEntry && this.mnActive >= 0) this.maEntryText = this.maEntries[this.mnActive]!.text;
  }
  get_active(): number { return this.mnActive; }
  set_active_id(rId: string): void { this.set_active(this.find_id(rId)); }
  get_active_id(): string { return this.mnActive >= 0 ? this.maEntries[this.mnActive]!.id : ''; }
  /** The entry's text with an entry, else the active entry's. */
  get_active_text(): string {
    if (this.mbHasEntry) return this.maEntryText;
    return this.mnActive >= 0 ? this.maEntries[this.mnActive]!.text : '';
  }
  set_entry_text(rText: string): void {
    this.maEntryText = rText;
    this.mnActive = this.find_text(rText);
  }
  /** The entries, for the shell to show. */
  get_entries(): readonly { text: string; id: string }[] { return this.maEntries; }
}
