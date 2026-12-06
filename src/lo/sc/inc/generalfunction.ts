// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/generalfunction.hxx faithful
// The functions of a pivot table field (css::sheet::GeneralFunction2's values).

export const ScGeneralFunction = {
  /** nothing is calculated. */
  NONE: 0,
  /** function is determined automatically. If the values are all numerical, SUM is used, otherwise COUNT. */
  AUTO: 1,
  /** sum of all numerical values is calculated. */
  SUM: 2,
  /** all values, including non-numerical values, are counted. */
  COUNT: 3,
  /** average of all numerical values is calculated. */
  AVERAGE: 4,
  /** maximum value of all numerical values is calculated. */
  MAX: 5,
  /** minimum value of all numerical values is calculated. */
  MIN: 6,
  /** product of all numerical values is calculated. */
  PRODUCT: 7,
  /** numerical values are counted. */
  COUNTNUMS: 8,
  /** standard deviation is calculated based on a sample. */
  STDEV: 9,
  /** standard deviation is calculated based on the entire population. */
  STDEVP: 10,
  /** variance is calculated based on a sample. */
  VAR: 11,
  /** variance is calculated based on the entire population. */
  VARP: 12,
  /** median of all numerical values is calculated. */
  MEDIAN: 13,
} as const;
export type ScGeneralFunction = (typeof ScGeneralFunction)[keyof typeof ScGeneralFunction];

/** css::sheet::DataPilotFieldGroupBy */
export const DataPilotFieldGroupBy = { SECONDS: 1, MINUTES: 2, HOURS: 4, DAYS: 8, MONTHS: 16, QUARTERS: 32, YEARS: 64 } as const;
