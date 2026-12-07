// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/ppt/pptfilterhelpers.cxx reduced
// @upstream oox/source/ppt/commontimenodecontext.cxx partial
// @upstream sd/source/filter/eppt/pptexanimations.cxx partial
// The tables PowerPoint's animations are translated with: its preset ids and sub types and
// LibreOffice's (preset_mapping, convert_subtype, getConvertedSubType and the export's
// GetPresetID, TranslatePresetSubType), its animEffect filters and LibreOffice's transition types
// (transition::getList, find and the export's FindTransitionName), its attribute names
// (getAttributeConversionList) and the measure names of its formulas (convertMeasure and the
// export's ImplTranslateAttribute).
// Reduced: LibreOffice's values are ODF's (xmloff's attribute names and value strings), not UNO
// types, so the value conversions are string replacements.

/** preset_mapping: (preset class, PowerPoint preset id) and LibreOffice preset id */
const PRESET_MAPPING: [number, number, string][] = [
  [1, 1, 'ooo-entrance-appear'],
  [1, 2, 'ooo-entrance-fly-in'],
  [1, 3, 'ooo-entrance-venetian-blinds'],
  [1, 4, 'ooo-entrance-box'],
  [1, 5, 'ooo-entrance-checkerboard'],
  [1, 6, 'ooo-entrance-circle'],
  [1, 7, 'ooo-entrance-fly-in-slow'],
  [1, 8, 'ooo-entrance-diamond'],
  [1, 9, 'ooo-entrance-dissolve-in'],
  [1, 10, 'ooo-entrance-fade-in'],
  [1, 11, 'ooo-entrance-flash-once'],
  [1, 12, 'ooo-entrance-peek-in'],
  [1, 13, 'ooo-entrance-plus'],
  [1, 14, 'ooo-entrance-random-bars'],
  [1, 15, 'ooo-entrance-spiral-in'],
  [1, 16, 'ooo-entrance-split'],
  [1, 17, 'ooo-entrance-stretchy'],
  [1, 18, 'ooo-entrance-diagonal-squares'],
  [1, 19, 'ooo-entrance-swivel'],
  [1, 20, 'ooo-entrance-wedge'],
  [1, 21, 'ooo-entrance-wheel'],
  [1, 22, 'ooo-entrance-wipe'],
  [1, 23, 'ooo-entrance-zoom'],
  [1, 24, 'ooo-entrance-random'],
  [1, 25, 'ooo-entrance-boomerang'],
  [1, 26, 'ooo-entrance-bounce'],
  [1, 27, 'ooo-entrance-colored-lettering'],
  [1, 28, 'ooo-entrance-movie-credits'],
  [1, 29, 'ooo-entrance-ease-in'],
  [1, 30, 'ooo-entrance-float'],
  [1, 31, 'ooo-entrance-turn-and-grow'],
  [1, 34, 'ooo-entrance-breaks'],
  [1, 35, 'ooo-entrance-pinwheel'],
  [1, 37, 'ooo-entrance-rise-up'],
  [1, 38, 'ooo-entrance-falling-in'],
  [1, 39, 'ooo-entrance-thread'],
  [1, 40, 'ooo-entrance-unfold'],
  [1, 41, 'ooo-entrance-whip'],
  [1, 42, 'ooo-entrance-ascend'],
  [1, 43, 'ooo-entrance-center-revolve'],
  [1, 45, 'ooo-entrance-fade-in-and-swivel'],
  [1, 47, 'ooo-entrance-descend'],
  [1, 48, 'ooo-entrance-sling'],
  [1, 49, 'ooo-entrance-spin-in'],
  [1, 50, 'ooo-entrance-compress'],
  [1, 51, 'ooo-entrance-magnify'],
  [1, 52, 'ooo-entrance-curve-up'],
  [1, 53, 'ooo-entrance-fade-in-and-zoom'],
  [1, 54, 'ooo-entrance-glide'],
  [1, 55, 'ooo-entrance-expand'],
  [1, 56, 'ooo-entrance-flip'],
  [1, 58, 'ooo-entrance-fold'],
  [3, 1, 'ooo-emphasis-fill-color'],
  [3, 2, 'ooo-emphasis-font'],
  [3, 3, 'ooo-emphasis-font-color'],
  [3, 4, 'ooo-emphasis-font-size'],
  [3, 5, 'ooo-emphasis-font-style'],
  [3, 6, 'ooo-emphasis-grow-and-shrink'],
  [3, 7, 'ooo-emphasis-line-color'],
  [3, 8, 'ooo-emphasis-spin'],
  [3, 9, 'ooo-emphasis-transparency'],
  [3, 10, 'ooo-emphasis-bold-flash'],
  [3, 14, 'ooo-emphasis-blast'],
  [3, 15, 'ooo-emphasis-bold-reveal'],
  [3, 16, 'ooo-emphasis-color-over-by-word'],
  [3, 18, 'ooo-emphasis-reveal-underline'],
  [3, 19, 'ooo-emphasis-color-blend'],
  [3, 20, 'ooo-emphasis-color-over-by-letter'],
  [3, 21, 'ooo-emphasis-complementary-color'],
  [3, 22, 'ooo-emphasis-complementary-color-2'],
  [3, 23, 'ooo-emphasis-contrasting-color'],
  [3, 24, 'ooo-emphasis-darken'],
  [3, 25, 'ooo-emphasis-desaturate'],
  [3, 26, 'ooo-emphasis-flash-bulb'],
  [3, 27, 'ooo-emphasis-flicker'],
  [3, 28, 'ooo-emphasis-grow-with-color'],
  [3, 30, 'ooo-emphasis-lighten'],
  [3, 31, 'ooo-emphasis-style-emphasis'],
  [3, 32, 'ooo-emphasis-teeter'],
  [3, 33, 'ooo-emphasis-vertical-highlight'],
  [3, 34, 'ooo-emphasis-wave'],
  [3, 35, 'ooo-emphasis-blink'],
  [3, 36, 'ooo-emphasis-shimmer'],
  [2, 1, 'ooo-exit-disappear'],
  [2, 2, 'ooo-exit-fly-out'],
  [2, 3, 'ooo-exit-venetian-blinds'],
  [2, 4, 'ooo-exit-box'],
  [2, 5, 'ooo-exit-checkerboard'],
  [2, 6, 'ooo-exit-circle'],
  [2, 7, 'ooo-exit-crawl-out'],
  [2, 8, 'ooo-exit-diamond'],
  [2, 9, 'ooo-exit-dissolve'],
  [2, 10, 'ooo-exit-fade-out'],
  [2, 11, 'ooo-exit-flash-once'],
  [2, 12, 'ooo-exit-peek-out'],
  [2, 13, 'ooo-exit-plus'],
  [2, 14, 'ooo-exit-random-bars'],
  [2, 15, 'ooo-exit-spiral-out'],
  [2, 16, 'ooo-exit-split'],
  [2, 17, 'ooo-exit-collapse'],
  [2, 18, 'ooo-exit-diagonal-squares'],
  [2, 19, 'ooo-exit-swivel'],
  [2, 20, 'ooo-exit-wedge'],
  [2, 21, 'ooo-exit-wheel'],
  [2, 22, 'ooo-exit-wipe'],
  [2, 23, 'ooo-exit-zoom'],
  [2, 24, 'ooo-exit-random'],
  [2, 25, 'ooo-exit-boomerang'],
  [2, 26, 'ooo-exit-bounce'],
  [2, 27, 'ooo-exit-colored-lettering'],
  [2, 28, 'ooo-exit-movie-credits'],
  [2, 29, 'ooo-exit-ease-out'],
  [2, 30, 'ooo-exit-float'],
  [2, 31, 'ooo-exit-turn-and-grow'],
  [2, 34, 'ooo-exit-breaks'],
  [2, 35, 'ooo-exit-pinwheel'],
  [2, 37, 'ooo-exit-sink-down'],
  [2, 38, 'ooo-exit-swish'],
  [2, 39, 'ooo-exit-thread'],
  [2, 40, 'ooo-exit-unfold'],
  [2, 41, 'ooo-exit-whip'],
  [2, 42, 'ooo-exit-descend'],
  [2, 43, 'ooo-exit-center-revolve'],
  [2, 45, 'ooo-exit-fade-out-and-swivel'],
  [2, 47, 'ooo-exit-ascend'],
  [2, 48, 'ooo-exit-sling'],
  [2, 53, 'ooo-exit-fade-out-and-zoom'],
  [2, 55, 'ooo-exit-contract'],
  [2, 49, 'ooo-exit-spin-out'],
  [2, 50, 'ooo-exit-stretchy'],
  [2, 51, 'ooo-exit-magnify'],
  [2, 52, 'ooo-exit-curve-down'],
  [2, 54, 'ooo-exit-glide'],
  [2, 56, 'ooo-exit-flip'],
  [2, 58, 'ooo-exit-fold'],
  [4, 16, 'ooo-motionpath-4-point-star'],
  [4, 5, 'ooo-motionpath-5-point-star'],
  [4, 11, 'ooo-motionpath-6-point-star'],
  [4, 17, 'ooo-motionpath-8-point-star'],
  [4, 1, 'ooo-motionpath-circle'],
  [4, 6, 'ooo-motionpath-crescent-moon'],
  [4, 3, 'ooo-motionpath-diamond'],
  [4, 13, 'ooo-motionpath-equal-triangle'],
  [4, 12, 'ooo-motionpath-oval'],
  [4, 9, 'ooo-motionpath-heart'],
  [4, 4, 'ooo-motionpath-hexagon'],
  [4, 10, 'ooo-motionpath-octagon'],
  [4, 14, 'ooo-motionpath-parallelogram'],
  [4, 15, 'ooo-motionpath-pentagon'],
  [4, 2, 'ooo-motionpath-right-triangle'],
  [4, 7, 'ooo-motionpath-square'],
  [4, 18, 'ooo-motionpath-teardrop'],
  [4, 8, 'ooo-motionpath-trapezoid'],
  [4, 37, 'ooo-motionpath-arc-down'],
  [4, 51, 'ooo-motionpath-arc-left'],
  [4, 58, 'ooo-motionpath-arc-right'],
  [4, 44, 'ooo-motionpath-arc-up'],
  [4, 41, 'ooo-motionpath-bounce-left'],
  [4, 54, 'ooo-motionpath-bounce-right'],
  [4, 48, 'ooo-motionpath-curvy-left'],
  [4, 61, 'ooo-motionpath-curvy-right'],
  [4, 60, 'ooo-motionpath-decaying-wave'],
  [4, 49, 'ooo-motionpath-diagonal-down-right'],
  [4, 56, 'ooo-motionpath-diagonal-up-right'],
  [4, 42, 'ooo-motionpath-down'],
  [4, 52, 'ooo-motionpath-funnel'],
  [4, 53, 'ooo-motionpath-spring'],
  [4, 62, 'ooo-motionpath-stairs-down'],
  [4, 50, 'ooo-motionpath-turn-down'],
  [4, 36, 'ooo-motionpath-turn-down-right'],
  [4, 43, 'ooo-motionpath-turn-up'],
  [4, 57, 'ooo-motionpath-turn-up-right'],
  [4, 64, 'ooo-motionpath-up'],
  [4, 47, 'ooo-motionpath-wave'],
  [4, 38, 'ooo-motionpath-zigzag'],
  [4, 31, 'ooo-motionpath-bean'],
  [4, 25, 'ooo-motionpath-buzz-saw'],
  [4, 20, 'ooo-motionpath-curved-square'],
  [4, 21, 'ooo-motionpath-curved-x'],
  [4, 23, 'ooo-motionpath-curvy-star'],
  [4, 28, 'ooo-motionpath-figure-8-four'],
  [4, 26, 'ooo-motionpath-horizontal-figure-8'],
  [4, 34, 'ooo-motionpath-inverted-square'],
  [4, 33, 'ooo-motionpath-inverted-triangle'],
  [4, 24, 'ooo-motionpath-loop-de-loop'],
  [4, 29, 'ooo-motionpath-neutron'],
  [4, 27, 'ooo-motionpath-peanut'],
  [4, 32, 'ooo-motionpath-clover'],
  [4, 19, 'ooo-motionpath-pointy-star'],
  [4, 30, 'ooo-motionpath-swoosh'],
  [4, 22, 'ooo-motionpath-vertical-figure-8'],
  [4, 35, 'ooo-motionpath-left'],
  [4, 63, 'ooo-motionpath-right'],
  [4, 55, 'ooo-motionpath-spiral-left'],
  [4, 46, 'ooo-motionpath-spiral-right'],
  [4, 40, 'ooo-motionpath-sine-wave'],
  [4, 59, 'ooo-motionpath-s-curve-1'],
  [4, 39, 'ooo-motionpath-s-curve-2'],
  [4, 45, 'ooo-motionpath-heartbeat'],
];
/** convert_subtype */
const CONVERT_SUBTYPE: [number, string][] = [
  [1, 'from-top'],
  [2, 'from-right'],
  [3, 'from-top-right'],
  [4, 'from-bottom'],
  [5, 'horizontal'],
  [6, 'from-bottom-right'],
  [8, 'from-left'],
  [9, 'from-top-left'],
  [10, 'vertical'],
  [12, 'from-bottom-left'],
  [16, 'in'],
  [21, 'vertical-in'],
  [26, 'horizontal-in'],
  [32, 'out'],
  [36, 'out-from-screen-center'],
  [37, 'vertical-out'],
  [42, 'horizontal-out'],
  [272, 'in-slightly'],
  [288, 'out-slightly'],
  [528, 'in-from-screen-center'],
];
/** transition::getList: PowerPoint filter, ODF transition type, sub type, forward direction */
const TRANSITIONS: [string, string, string, boolean][] = [
  ['wipe(up)', 'barWipe', 'topToBottom', true],
  ['wipe(right)', 'barWipe', 'leftToRight', false],
  ['wipe(left)', 'barWipe', 'leftToRight', true],
  ['wipe(down)', 'barWipe', 'topToBottom', false],
  ['wheel(1)', 'pinWheelWipe', 'oneBlade', true],
  ['wheel(2)', 'pinWheelWipe', 'twoBladeVertical', true],
  ['wheel(3)', 'pinWheelWipe', 'threeBlade', true],
  ['wheel(4)', 'pinWheelWipe', 'fourBlade', true],
  ['wheel(8)', 'pinWheelWipe', 'eightBlade', true],
  ['strips(downLeft)', 'waterfallWipe', 'horizontalRight', true],
  ['strips(upLeft)', 'waterfallWipe', 'horizontalLeft', false],
  ['strips(downRight)', 'waterfallWipe', 'horizontalLeft', true],
  ['strips(upRight)', 'waterfallWipe', 'horizontalRight', false],
  ['barn(inVertical)', 'barnDoorWipe', 'vertical', false],
  ['barn(outVertical)', 'barnDoorWipe', 'vertical', true],
  ['barn(inHorizontal)', 'barnDoorWipe', 'horizontal', false],
  ['barn(outHorizontal)', 'barnDoorWipe', 'horizontal', true],
  ['randombar(vertical)', 'randomBarWipe', 'vertical', true],
  ['randombar(horizontal)', 'randomBarWipe', 'horizontal', true],
  ['checkerboard(down)', 'checkerBoardWipe', 'down', true],
  ['checkerboard(across)', 'checkerBoardWipe', 'across', true],
  ['plus(out)', 'fourBoxWipe', 'cornersIn', false],
  ['plus(in)', 'fourBoxWipe', 'cornersIn', true],
  ['diamond(out)', 'irisWipe', 'diamond', true],
  ['diamond(in)', 'irisWipe', 'diamond', false],
  ['circle(out)', 'ellipseWipe', 'horizontal', true],
  ['circle(in)', 'ellipseWipe', 'horizontal', false],
  ['box(out)', 'irisWipe', 'rectangle', true],
  ['box(in)', 'irisWipe', 'rectangle', false],
  ['wedge', 'fanWipe', 'centerTop', true],
  ['blinds(vertical)', 'blindsWipe', 'vertical', true],
  ['blinds(horizontal)', 'blindsWipe', 'horizontal', true],
  ['fade', 'fade', 'crossfade', true],
  ['slide(fromTop)', 'slideWipe', 'fromTop', true],
  ['slide(fromRight)', 'slideWipe', 'fromRight', true],
  ['slide(fromLeft)', 'slideWipe', 'fromLeft', true],
  ['slide(fromBottom)', 'slideWipe', 'fromBottom', true],
  ['dissolve', 'dissolve', 'default', true],
  ['image', 'dissolve', 'default', true],
];

/** getAttributeConversionList: PowerPoint's attribute names and the API's. */
export const ATTRIBUTE_CONVERSION: [string, string][] = [
  ['ppt_x', 'X'], ['ppt_y', 'Y'], ['ppt_w', 'Width'], ['ppt_h', 'Height'], ['ppt_c', 'DimColor'],
  ['r', 'Rotate'], ['xshear', 'SkewX'], ['fillcolor', 'FillColor'], ['fillColor', 'FillColor'],
  ['fill.type', 'FillStyle'], ['fill.on', 'FillOn'], ['stroke.color', 'LineColor'], ['stroke.on', 'LineStyle'],
  ['style.color', 'CharColor'], ['style.rotation', 'Rotate'], ['style.fontWeight', 'CharWeight'],
  ['style.textDecorationUnderline', 'CharUnderline'], ['style.fontFamily', 'CharFontName'],
  ['style.fontSize', 'CharHeight'], ['style.fontStyle', 'CharPosture'], ['style.visibility', 'Visibility'],
  ['style.opacity', 'Opacity'],
];
/** xmloff's getAnimationAttributeNamesConversionList: ODF's attribute names and the API's. */
export const ODF_ATTRIBUTE_NAMES: [string, string][] = [
  ['x', 'X'], ['y', 'Y'], ['width', 'Width'], ['height', 'Height'], ['rotate', 'Rotate'], ['skewX', 'SkewX'],
  ['fill-color', 'FillColor'], ['fill', 'FillStyle'], ['stroke-color', 'LineColor'], ['stroke', 'LineStyle'],
  ['color', 'CharColor'], ['text-rotation-angle', 'CharRotation'], ['font-weight', 'CharWeight'],
  ['text-underline', 'CharUnderline'], ['font-family', 'CharFontName'], ['font-size', 'CharHeight'],
  ['font-style', 'CharPosture'], ['visibility', 'Visibility'], ['opacity', 'Opacity'], ['dim', 'DimColor'],
];
/** A PowerPoint attribute name as ODF's (undefined when it has none). */
export const OdfAttributeOfPpt = (s: string): string | undefined => {
  const api = ATTRIBUTE_CONVERSION.find(([p]) => p === s)?.[1];
  return api && (ODF_ATTRIBUTE_NAMES.find(([, a]) => a === api)?.[0] ?? (api === 'FillOn' ? 'fill-on' : undefined));
};
/** An ODF attribute name as PowerPoint's (the first of the conversion list). */
export const PptAttributeOfOdf = (s: string): string | undefined => {
  const api = ODF_ATTRIBUTE_NAMES.find(([o]) => o === s)?.[1] ?? (s === 'fill-on' ? 'FillOn' : undefined);
  return api && ATTRIBUTE_CONVERSION.find(([, a]) => a === api)?.[0];
};

/** convertMeasure: PowerPoint's [#]ppt_x, ppt_y, ppt_w and ppt_h as x, y, width and height. */
export function convertMeasure(s: string): string {
  return s.replace(/#?ppt_([xywh])/g, (_, c: string) => ({ x: 'x', y: 'y', w: 'width', h: 'height' })[c]!);
}
/** ImplTranslateAttribute(TRANSLATE_MEASURE): x, y, width and height as #ppt_x … */
export function translateMeasure(s: string): string {
  return s.replace(/\b(x|y|width|height)\b/g, (m) => ({ x: '#ppt_x', y: '#ppt_y', width: '#ppt_w', height: '#ppt_h' })[m]!);
}

/** preset_mapping: the preset id of PowerPoint's class and id (undefined when not mapped). */
export function getPresetIdOfPpt(nPresetClass: number, nPresetId: number): string | undefined {
  return PRESET_MAPPING.find(([c, n]) => c === nPresetClass && n === nPresetId)?.[2];
}
/** AnimationExporter::GetPresetID: PowerPoint's id of a preset (ppt_<class>_<id> is one of its own). */
export function GetPresetID(aPreset: string, nAPIPresetClass: number): number | undefined {
  if (aPreset.startsWith('ppt_')) {
    const n = Number(aPreset.slice(aPreset.lastIndexOf('_') + 1));
    return Number.isFinite(n) ? n : undefined;
  }
  return PRESET_MAPPING.find(([c, , s]) => c === nAPIPresetClass && s === aPreset)?.[1];
}

/** getConvertedSubType: the sub type of PowerPoint's sub type number. */
export function getConvertedSubType(nPresetClass: number, nPresetId: number, nPresetSubType: number): string {
  let pStr: string | undefined;
  if (nPresetClass === 1 || nPresetClass === 2) {
    // skip wheel effect
    if (nPresetId !== 21) {
      if (nPresetId === 5) {
        // checkerboard
        pStr = ({ 5: 'downward', 10: 'across' } as Record<number, string>)[nPresetSubType];
      } else if (nPresetId === 17) {
        // stretch
        if (nPresetSubType === 10) pStr = 'across';
      } else if (nPresetId === 18) {
        // strips
        pStr = ({ 3: 'right-to-top', 6: 'right-to-bottom', 9: 'left-to-top', 12: 'left-to-bottom' } as Record<number, string>)[nPresetSubType];
      }
      pStr ??= CONVERT_SUBTYPE.find(([n]) => n === nPresetSubType)?.[1];
    }
  }
  return pStr ?? String(nPresetSubType);
}

/** AnimationExporter::TranslatePresetSubType: PowerPoint's number of a sub type. */
export function TranslatePresetSubType(nPresetClass: number, nPresetId: number, rPresetSubType: string): number {
  let n: number | undefined;
  if (nPresetClass === 1 || nPresetClass === 2) {
    if (nPresetId !== 21) {
      if (nPresetId === 5) n = ({ downward: 5, across: 10 } as Record<string, number>)[rPresetSubType];
      else if (nPresetId === 17) n = rPresetSubType === 'across' ? 10 : undefined;
      else if (nPresetId === 18) n = ({ 'right-to-top': 3, 'right-to-bottom': 6, 'left-to-top': 9, 'left-to-bottom': 12 } as Record<string, number>)[rPresetSubType];
      n ??= CONVERT_SUBTYPE.find(([, s]) => s === rPresetSubType)?.[0];
    }
  }
  return n ?? (parseInt(rPresetSubType, 10) || 0);
}

/** transition::find: the transition of an animEffect filter. */
export function findTransition(rName: string): { mnType: string; mnSubType: string; mbDirection: boolean } | undefined {
  const p = TRANSITIONS.find(([n]) => n === rName);
  return p && { mnType: p[1], mnSubType: p[2], mbDirection: p[3] };
}
/** AnimationExporter::FindTransitionName: the filter that fits a transition best. */
export function FindTransitionName(nType: string, nSubType: string, bDirection: boolean): string | undefined {
  let pRet: string | undefined;
  let nFit = 0;
  for (const [sName, t, s, d] of TRANSITIONS) {
    let nF = 0;
    if (nType === t) nF += 4;
    if (nSubType === s) nF += 2;
    if (bDirection === d) nF += 1;
    if (nF > nFit) { pRet = sName; nFit = nF; }
    // maximum
    if (nFit === 7) break;
  }
  return pRet;
}
