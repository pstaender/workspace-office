// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/sdresid.hxx reduced
// @upstream sd/source/ui/app/sdmod.cxx reduced
// SdResId: a string of sd in the user interface's language. The ported code has the en-US texts
// (sd/inc/strings.ts); the application installs the translation (SetSdResIdTranslator), as the
// shell's i18n is not reachable from the ports.

let translate: (aId: string) => string = (aId) => aId;

export function SdResId(aId: string): string { return translate(aId); }

/** Installs the translation of sd's en-US strings (identity when none is set). */
export function SetSdResIdTranslator(f: ((aId: string) => string) | null): void { translate = f ?? ((aId) => aId); }
