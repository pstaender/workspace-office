// SPDX-License-Identifier: MPL-2.0
// @upstream extras/source/palettes/standard.sod faithful
// @upstream extras/source/palettes/standard.soh faithful
// @upstream extras/source/palettes/standard.sog faithful
// @upstream extras/source/palettes/standard.soe faithful
// @upstream extras/source/palettes/standard.sop faithful
// The standard palettes every document's lists start with, as tables: the line styles (XDashList),
// hatches (XHatchList), gradients (XGradientList), arrow styles (XLineEndList, their outlines as
// svg:d) and patterns (XPatternList, their 8 × 8 pixels, a hexadecimal byte a row, black on white).
// Upstream reads them from the palette files at run time (XPropertyList::Load).
import type { BGradient } from '../../../basegfx/source/tools/gradienttools.ts';
import type { XDash, XHatch } from './xattr.ts';

/** The names are LibreOffice's; the user interface translates them (RID_SVXSTR_…). */
export const STANDARD_DASHES: readonly (XDash & { sName: string })[] = [
  { sName: "Dot", eDash: 'rectrelative', nDots: 1, nDotLen: 100, nDashes: 0, nDashLen: 0, nDistance: 100 },
  { sName: "Dot (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 1, nDashes: 0, nDashLen: 0, nDistance: 199 },
  { sName: "Long Dot", eDash: 'rectrelative', nDots: 1, nDotLen: 100, nDashes: 0, nDashLen: 0, nDistance: 300 },
  { sName: "Long Dot (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 1, nDashes: 0, nDashLen: 0, nDistance: 399 },
  { sName: "Dash", eDash: 'rectrelative', nDots: 1, nDotLen: 300, nDashes: 0, nDashLen: 0, nDistance: 100 },
  { sName: "Dash (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 201, nDashes: 0, nDashLen: 0, nDistance: 199 },
  { sName: "Long Dash", eDash: 'rectrelative', nDots: 1, nDotLen: 400, nDashes: 0, nDashLen: 0, nDistance: 300 },
  { sName: "Long Dash (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 301, nDashes: 0, nDashLen: 0, nDistance: 399 },
  { sName: "Double Dash", eDash: 'rectrelative', nDots: 1, nDotLen: 800, nDashes: 0, nDashLen: 0, nDistance: 300 },
  { sName: "Double Dash (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 701, nDashes: 0, nDashLen: 0, nDistance: 399 },
  { sName: "Dash Dot", eDash: 'rectrelative', nDots: 1, nDotLen: 300, nDashes: 1, nDashLen: 100, nDistance: 100 },
  { sName: "Dash Dot (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 201, nDashes: 1, nDashLen: 1, nDistance: 199 },
  { sName: "Long Dash Dot", eDash: 'rectrelative', nDots: 1, nDotLen: 400, nDashes: 1, nDashLen: 100, nDistance: 300 },
  { sName: "Long Dash Dot (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 301, nDashes: 1, nDashLen: 1, nDistance: 399 },
  { sName: "Double Dash Dot", eDash: 'rectrelative', nDots: 1, nDotLen: 800, nDashes: 1, nDashLen: 100, nDistance: 300 },
  { sName: "Double Dash Dot (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 701, nDashes: 1, nDashLen: 1, nDistance: 399 },
  { sName: "Dash Dot Dot", eDash: 'rectrelative', nDots: 1, nDotLen: 300, nDashes: 2, nDashLen: 100, nDistance: 100 },
  { sName: "Dash Dot Dot (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 201, nDashes: 2, nDashLen: 1, nDistance: 199 },
  { sName: "Double Dash Dot Dot", eDash: 'rectrelative', nDots: 1, nDotLen: 800, nDashes: 2, nDashLen: 100, nDistance: 300 },
  { sName: "Double Dash Dot Dot (Rounded)", eDash: 'roundrelative', nDots: 1, nDotLen: 701, nDashes: 2, nDashLen: 1, nDistance: 399 },
  { sName: "Ultrafine Dotted (var)", eDash: 'rectrelative', nDots: 1, nDotLen: 0, nDashes: 0, nDashLen: 0, nDistance: 50 },
  { sName: "Fine Dotted", eDash: 'rect', nDots: 1, nDotLen: 0, nDashes: 0, nDashLen: 0, nDistance: 457 },
  { sName: "Ultrafine Dashed", eDash: 'rect', nDots: 1, nDotLen: 51, nDashes: 1, nDashLen: 51, nDistance: 51 },
  { sName: "Fine Dashed", eDash: 'rect', nDots: 1, nDotLen: 508, nDashes: 1, nDashLen: 508, nDistance: 508 },
  { sName: "Fine Dashed (var)", eDash: 'rectrelative', nDots: 1, nDotLen: 197, nDashes: 0, nDashLen: 0, nDistance: 197 },
  { sName: "Dashed (var)", eDash: 'rectrelative', nDots: 1, nDotLen: 197, nDashes: 0, nDashLen: 0, nDistance: 127 },
  { sName: "Sparse Dash", eDash: 'rectrelative', nDots: 1, nDotLen: 197, nDashes: 0, nDashLen: 0, nDistance: 120 },
  { sName: "3 Dashes 3 Dots (var)", eDash: 'rectrelative', nDots: 3, nDotLen: 197, nDashes: 3, nDashLen: 0, nDistance: 100 },
  { sName: "Ultrafine 2 Dots 3 Dashes", eDash: 'rect', nDots: 2, nDotLen: 51, nDashes: 3, nDashLen: 254, nDistance: 127 },
  { sName: "2 Dots 1 Dash", eDash: 'rect', nDots: 2, nDotLen: 0, nDashes: 1, nDashLen: 203, nDistance: 203 },
  { sName: "Line with Fine Dots", eDash: 'rect', nDots: 1, nDotLen: 2007, nDashes: 10, nDashLen: 0, nDistance: 152 },
];

export const STANDARD_HATCHES: readonly (XHatch & { sName: string })[] = [
  { sName: "Black 0 Degrees", eStyle: 'single', aColor: '#000000', nDistance: 102, nAngle: 0 },
  { sName: "Black 90 Degrees", eStyle: 'single', aColor: '#000000', nDistance: 102, nAngle: 900 },
  { sName: "Black 180 Degrees Crossed", eStyle: 'double', aColor: '#000000', nDistance: 102, nAngle: 1800 },
  { sName: "Blue 45 Degrees", eStyle: 'single', aColor: '#2a6099', nDistance: 203, nAngle: 450 },
  { sName: "Blue -45 Degrees", eStyle: 'single', aColor: '#2a6099', nDistance: 203, nAngle: 3150 },
  { sName: "Blue 45 Degrees Crossed", eStyle: 'double', aColor: '#2a6099', nDistance: 203, nAngle: 450 },
  { sName: "Green 30 Degrees", eStyle: 'single', aColor: '#00a933', nDistance: 203, nAngle: 300 },
  { sName: "Green 60 Degrees", eStyle: 'single', aColor: '#00a933', nDistance: 203, nAngle: 600 },
  { sName: "Green 90 Degrees Triple", eStyle: 'triple', aColor: '#00a933', nDistance: 203, nAngle: 900 },
  { sName: "Red 45 Degrees", eStyle: 'single', aColor: '#ff0000', nDistance: 305, nAngle: 450 },
  { sName: "Red 90 Degrees Crossed", eStyle: 'double', aColor: '#ff0000', nDistance: 305, nAngle: 900 },
  { sName: "Red -45 Degrees Triple", eStyle: 'triple', aColor: '#ff0000', nDistance: 305, nAngle: 1350 },
  { sName: "Yellow 45 Degrees", eStyle: 'single', aColor: '#ffbf00', nDistance: 410, nAngle: 450 },
  { sName: "Yellow 45 Degrees Crossed", eStyle: 'double', aColor: '#ffbf00', nDistance: 410, nAngle: 450 },
  { sName: "Yellow 45 Degrees Triple", eStyle: 'triple', aColor: '#ffbf00', nDistance: 410, nAngle: 450 },
];

export const STANDARD_GRADIENTS: readonly { sName: string; aGradient: BGradient }[] = [
  { sName: "Pastel Bouquet", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#dde8cb' }, { fStopOffset: 1, aStopColor: '#ffd7d7' }], nAngle: 300, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Pastel Dream", aGradient: { eStyle: 'rectangular', aColorStops: [{ fStopOffset: 0, aStopColor: '#ffd7d7' }, { fStopOffset: 1, aStopColor: '#b4c7dc' }], nAngle: 450, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Blue Touch", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#b4c7dc' }, { fStopOffset: 1, aStopColor: '#dee6ef' }], nAngle: 10, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Blank with Gray", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#ffffff' }, { fStopOffset: 1, aStopColor: '#dddddd' }], nAngle: 900, nBorder: 75, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "London Mist", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#cccccc' }, { fStopOffset: 1, aStopColor: '#666666' }], nAngle: 300, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Submarine", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#dde8cb' }, { fStopOffset: 1, aStopColor: '#b4c7dc' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Midnight", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#000000' }, { fStopOffset: 1, aStopColor: '#2a6099' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Deep Ocean", aGradient: { eStyle: 'radial', aColorStops: [{ fStopOffset: 0, aStopColor: '#000000' }, { fStopOffset: 1, aStopColor: '#729fcf' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Mahogany", aGradient: { eStyle: 'square', aColorStops: [{ fStopOffset: 0, aStopColor: '#000000' }, { fStopOffset: 1, aStopColor: '#8d281e' }], nAngle: 450, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Green Grass", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#ffff00' }, { fStopOffset: 1, aStopColor: '#81d41a' }], nAngle: 300, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Neon Light", aGradient: { eStyle: 'ellipsoid', aColorStops: [{ fStopOffset: 0, aStopColor: '#127622' }, { fStopOffset: 1, aStopColor: '#ffffff' }], nAngle: 0, nBorder: 15, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Sunshine", aGradient: { eStyle: 'radial', aColorStops: [{ fStopOffset: 0, aStopColor: '#ffbf00' }, { fStopOffset: 1, aStopColor: '#ffff00' }], nAngle: 0, nBorder: 33, nOffsetX: 66, nOffsetY: 33, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Rainbow", aGradient: { eStyle: 'radial', aColorStops: [{ fStopOffset: 0.2, aStopColor: '#ffffff' }, { fStopOffset: 0.2, aStopColor: '#ff0000' }, { fStopOffset: 0.4, aStopColor: '#ffff00' }, { fStopOffset: 0.5, aStopColor: '#00ff00' }, { fStopOffset: 0.65, aStopColor: '#00ffff' }, { fStopOffset: 0.8, aStopColor: '#ff00ff' }, { fStopOffset: 0.8, aStopColor: '#ffffff' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 100, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Sunrise", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#38a8b6' }, { fStopOffset: 0.5, aStopColor: '#81c8c4' }, { fStopOffset: 0.75, aStopColor: '#b7ceb2' }, { fStopOffset: 1, aStopColor: '#d6a085' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
  { sName: "Sundown", aGradient: { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#0f0b57' }, { fStopOffset: 0.3, aStopColor: '#644eb0' }, { fStopOffset: 0.5, aStopColor: '#d392d6' }, { fStopOffset: 0.75, aStopColor: '#febbc2' }, { fStopOffset: 1, aStopColor: '#ffbb70' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 } },
];

export const STANDARD_LINE_ENDS: readonly { sName: string; sSvgD: string }[] = [
  { sName: "Arrow short", sSvgD: "M 0,20 10,7 20,20 Z" },
  { sName: "Concave short", sSvgD: "M 565.5 826.01953 L 0 1580 L 114 1495 L 250 1427 L 398 1381 L 559 1364 L 720 1377 L 873 1423 L 1013 1491 L 1131 1580 L 565.5 826.01953 z" },
  { sName: "Arrow", sSvgD: "M 0,20 10,0 20,20 Z" },
  { sName: "Triangle", sSvgD: "M1009 1050l-449-1008-22-30-29-12-34 12-21 26-449 1012-5 13v8l5 21 12 21 17 13 21 4h903l21-4 21-13 9-21 4-21v-8z" },
  { sName: "Concave", sSvgD: "M1013 1491l118 89-567-1580-564 1580 114-85 136-68 148-46 161-17 161 13 153 46z" },
  { sName: "Arrow large", sSvgD: "M 0,40 10,0 20,40 Z" },
  { sName: "Circle", sSvgD: "M462 1118l-102-29-102-51-93-72-72-93-51-102-29-102-13-105 13-102 29-106 51-102 72-89 93-72 102-50 102-34 106-9 101 9 106 34 98 50 93 72 72 89 51 102 29 106 13 102-13 105-29 102-51 102-72 93-93 72-98 51-106 29-101 13z" },
  { sName: "Square", sSvgD: "M0 0h10v10h-10z" },
  { sName: "Square 45", sSvgD: "M0 564l564 567 567-567-567-564z" },
  { sName: "Diamond", sSvgD: "M1500 0l1500 3000-1500 3000-1500-3000z" },
  { sName: "Half Circle", sSvgD: "M 29 600 L 0 1253 L 244 3196 L 1005 5000 L 2188 6560 L 3750 7742 L 5556 8502 L 7450 8746 L 9444 8502 L 11250 7742 L 12812 6560 L 13995 5000 L 14756 3196 L 15000 1253 L 14971 600 L 29 600 z" },
  { sName: "Dimension Lines", sSvgD: "M0 0h278 278 280v36 36 38h-278-278-280v-36-36z" },
  { sName: "Dimension Line Arrow", sSvgD: "M 0 0 L 0 110 L 418 110 L 836 110 L 836 0 L 0 0 z M 418 110 L 0 946 L 836 946 L 418 110 z" },
  { sName: "Dimension Line", sSvgD: "M 0 0 L 0 110 L 418 110 L 413.51953 110.74609 L 408.66602 111.86719 L 402.69141 114.48047 L 397.46484 117.8418 L 392.98438 121.57422 L 388.87695 126.42969 L 12.921875 639.08008 L 7.28125 649.53516 L 4.6679688 659.24414 L 4.2929688 665.2168 L 5.4140625 674.55273 L 8.7753906 683.88672 L 13.255859 690.98047 L 17.361328 695.46094 L 21.84375 699.19531 L 28.9375 703.30273 L 36.404297 705.91602 L 46.486328 707.41016 L 55.447266 706.66211 L 65.154297 703.67578 L 74.115234 698.07422 L 81.957031 689.48633 L 422.48047 224.62891 L 763.00391 689.48633 L 767.85742 695.46094 L 772.33789 699.19531 L 778.3125 702.55469 L 783.91406 704.79492 L 791.00781 706.66211 L 798.10156 707.03711 L 802.95508 706.66211 L 811.16992 704.79492 L 816.39844 702.92969 L 823.11914 698.82227 L 829.0918 693.59375 L 833.19922 688.36719 L 837.30664 680.52539 L 839.54688 672.68555 L 840.29297 664.09766 L 839.91992 657.75 L 838.42773 651.40234 L 835.8125 645.42773 L 831.70703 639.08008 L 456.45898 126.80273 L 452.72461 122.32227 L 449.36328 119.33398 L 445.25586 116.34766 L 439.2832 113.36133 L 433.30859 111.49414 L 428.08203 110.37305 L 426.40234 110 L 836 110 L 836 0 L 0 0 z" },
  { sName: "Line short", sSvgD: "m 1126,641 -18,1 -12,2 -13,3 -16,7 -14,9 -12,10 -11,13 L 23.11,2059 8,2087 1,2113 0,2129 l 3,25 9,25 12,19 11,12 12,10 19,11 20,7 27,4 24,-2 26,-8 24,-15 21,-23 912,-1245 912,1245 13,16 12,10 16,9 15,6 19,5 19,1 13,-1 22,-5 14,-5 18,-11 16,-14 c 0,0 11,-14 11,-14 l 11,-21 6,-21 2,-23 -1,-17 -4,-17 -7,-16 -11,-17 -1005,-1372 -10,-12 -9,-8 -11,-8 -16,-8 -16,-5 -14,-3 z" },
  { sName: "Line", sSvgD: "M 1125,0 1080,9 1042,34 1021,64 12,2074 1,2108 0,2142 l 12,41 27,32 23,15 23,9 26,4 37,-5 31,-15 23,-21 15,-23 905,-1804 899,1804 10,17 c 0,0 12,14 12,14 l 15,13 15,9 21,8 30,4 20,-2 15,-4 17,-7 16,-10 12,-10 13,-15 12,-21 7,-22 3,-27 -2,-20 -11,-30 L 1228,64 1204,31 1168,8 Z" },
  { sName: "Triangle unfilled", sSvgD: "M1500 0l1500 3000h-3000zM1500 447l-1176 2353h2353z" },
  { sName: "Diamond unfilled", sSvgD: "M1500 0l1500 3000-1500 3000-1500-3000zM1500 447l-1276 2553 1276 2553 1276-2553z" },
  { sName: "Circle unfilled", sSvgD: "M1500 3000c-276 0-511-63-750-201s-411-310-549-549-201-474-201-750 63-511 201-750 310-411 549-549 474-201 750-201 511 63 750 201 411 310 549 549 201 474 201 750-63 511-201 750-310 411-549 549-474 201-750 201zM1500 2800c-239 0-443-55-650-174s-356-269-476-476-174-411-174-650 55-443 174-650 269-356 476-476c207-119 411-174 650-174s443 55 650 174c207 120 356 269 476 476s174 411 174 650-55 443-174 650-269 356-476 476c-207 119-411 174-650 174z" },
  { sName: "Square 45 unfilled", sSvgD: "M1500 3000l-1500-1500 1500-1500 1500 1500zM1500 2715l-1215-1215 1215-1215 1215 1215z" },
  { sName: "Square unfilled", sSvgD: "M0 0h300v300h-300zM20 20h260v260h-260z" },
  { sName: "Half Circle unfilled", sSvgD: "M14971 0c21 229 29 423 29 653 0 690-79 1328-244 1943-165 614-416 1206-761 1804-345 597-733 1110-1183 1560-451 450-964 837-1562 1182s-1190 596-1806 760c-600 161-1223 240-1894 244v600h-100v-600c-671-4-1294-83-1894-244-616-164-1208-415-1806-760s-1111-732-1562-1182c-450-450-838-963-1183-1560-345-598-596-1190-761-1804-165-615-244-1253-244-1943 0-230 8-424 29-653l298 26 299 26c-18 211-26 390-26 601 0 635 72 1222 224 1787 151 566 383 1110 700 1659 318 550 674 1022 1088 1437 415 414 888 769 1438 1087 550 317 1095 548 1661 700 566 151 1154 223 1789 223s1223-72 1789-223c566-152 1111-383 1661-700 550-318 1023-673 1438-1087 414-415 770-887 1088-1437 317-549 549-1093 700-1659 152-565 224-1152 224-1787 0-211-8-390-26-601l299-26z" },
  { sName: "Half Arrow left", sSvgD: "M0 0m-5 0 l-5 15h5z" },
  { sName: "Half Arrow right", sSvgD: "M0 0m5 0 l5 15h-5z" },
  { sName: "Reversed Arrow", sSvgD: "M10 30l-10 -30h20z" },
  { sName: "Double Arrow", sSvgD: "M737 1131h394l-564-1131-567 1131h398l-398 787h1131z" },
  { sName: "CF One", sSvgD: "M0 0 h1 v-40 h-2 v40 h1 M1 0 h-20 v-2 h20 v2 M-1 0 h20 v-2 h-20 v2z" },
  { sName: "CF Only One", sSvgD: "M0 0 h1 v-40 h-2 v40 h1 M1 0 h-20 v-2 h20 v2 M-1 0 h20 v-2 h-20 v2 M1 -18 h-20 v-2 h20 v2 M-1 -18 h20 v-2 h-20 v2z" },
  { sName: "CF Many", sSvgD: "M1500 0l1500 -2789v-211h-114l-1286 2392v-2392h-200v2392l-1286 -2392h-114v211z" },
  { sName: "CF Many One", sSvgD: "M1500 0 h1500 v-200 h-3000 v200 M1500 -200l1500 -2789v-211h-114l-1286 2392v-2392h-200v2392l-1286 -2392h-114v211z" },
  { sName: "CF Zero One", sSvgD: "M-1500 0 A1500,1500 0 1 1 -1500,1 M-1350 0 A1350,1350 0 1 1 -1350,1 M0 -1500 h100 v-2800 h-200 v2800 h100 M100 -2900 v100 h1500 v-200 h-1500 v100z M-100 -2900 v100 h-1500 v-200 h1500 v100z" },
  { sName: "CF Zero Many", sSvgD: "M-1500 0 A1500,1500 0 1 1 -1500,1 M-1350 0 A1350,1350 0 1 1 -1350,1 M0 -1500l1500 -2789v-211h-114l-1286 2392v-2392h-200v2392l-1286 -2392h-114v211z" },
];

export const STANDARD_PATTERNS: readonly { sName: string; sRows: string }[] = [
  { sName: "5 Percent", sRows: '0000200000000200' },
  { sName: "10 Percent", sRows: '0002002000020020' },
  { sName: "20 Percent", sRows: '0044001100440011' },
  { sName: "Dashed Downward Diagonal", sRows: '0088442211000000' },
  { sName: "Dotted Grid", sRows: '000200aa00020002' },
  { sName: "Dashed Dotted Upward Diagonal", sRows: '0002000010204000' },
  { sName: "Horizontal Brick", sRows: '0202ff202020ff02' },
  { sName: "Diagonal Brick", sRows: 'bf7ffefc7bb7cfdf' },
  { sName: "Shingle", sRows: 'f7fbfbf3edde3fcf' },
  { sName: "Zig Zag", sRows: '4884033048840330' },
  { sName: "Weave", sRows: '0000000000000000' },
  { sName: "Sphere", sRows: '9d1c1c22d9c1c122' },
  { sName: "Dashed Horizontal", sRows: '00001e000000e100' },
  { sName: "Large Confetti", sRows: '0000000000000000' },
  { sName: "Divot", sRows: '0000000000000000' },
];
