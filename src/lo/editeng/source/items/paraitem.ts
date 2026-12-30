// SPDX-License-Identifier: MPL-2.0
// @upstream include/editeng/lspcitem.hxx reduced
// @upstream include/editeng/tstpitem.hxx reduced
// SvxLineSpacingItem and SvxTabStopItem as plain records. A line spacing is one rule with its
// value where upstream keeps two rules side by side (SvxLineSpaceRule and SvxInterLineSpaceRule);
// 100 percent is SvxInterLineSpaceRule::Off.

/**
 * proportional: percent (SvxInterLineSpaceRule::Prop); min and fix: the line's height
 * (SvxLineSpaceRule); leading: the space added between the lines (SvxInterLineSpaceRule::Fix).
 * Heights are in 1/100 mm.
 */
export interface SvxLineSpacing { readonly rule: 'proportional' | 'min' | 'fix' | 'leading'; readonly value: number }

export type SvxTabAdjust = 'left' | 'right' | 'center' | 'decimal';
/** SvxTabStop: its position (1/100 mm from the paragraph's indent), adjustment, decimal and fill character. */
export interface SvxTabStop { readonly nTabPos: number; readonly eAdjustment?: SvxTabAdjust; readonly cDecimal?: string; readonly cFill?: string }
