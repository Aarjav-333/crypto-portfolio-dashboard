/** Rounds to a fixed number of decimals (avoids float noise like 0.30000000000000004 in API output). */
export const round = (value: number, decimals = 2): number => {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

/** Sensible decimals for a USD price: more precision for sub-dollar assets. */
export const priceDecimals = (price: number): number => (price >= 100 ? 2 : price >= 1 ? 4 : 6);

export const pctChange = (from: number, to: number): number => (from === 0 ? 0 : ((to - from) / from) * 100);

export const sum = (values: number[]): number => values.reduce((acc, v) => acc + v, 0);
