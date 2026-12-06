// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/tools/ConfigColorScheme.cxx partial
// ConfigColorScheme::getColorByIndex: the default colours of the series, the Office.Chart
// DefaultColor/Series list of the configuration (officecfg's Chart.xcs) repeated modulo its size.

/** Office.Chart/DefaultColor/Series (17798 16728590 16765728 5741852 8257569 8637183 3227652 11456256 4923247 16749838 12910603 34001) */
const nDefaultColors = [0x004586, 0xff420e, 0xffd320, 0x579d1c, 0x7e0021, 0x83caff, 0x314004, 0xaecf00, 0x4b1f6f, 0xff950e, 0xc5000b, 0x0084d1];

/** The colour of the series (or the pie's data point) with this index, as #rrggbb. */
export function getColorByIndex(nIndex: number): string {
  const n = nDefaultColors[((nIndex % nDefaultColors.length) + nDefaultColors.length) % nDefaultColors.length]!;
  return `#${n.toString(16).padStart(6, '0')}`;
}
