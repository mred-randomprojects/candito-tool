/**
 * Added before rounding a weight to a plate step. A percentage of a 1RM is not
 * exact in floating point: 350 × 0.7 is 244.99999999999997, which floored to
 * 240 instead of 245, and 162.5 × 0.7 is 113.74999999999999, which rounded to
 * 112.5 instead of 115. Real loads (1RMs in steps of 0.25, percentages with
 * three decimals) are never this close to a step without being on it.
 */
export const ROUNDING_SLACK = 1e-9;
