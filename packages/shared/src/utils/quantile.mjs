/** Hyndman & Fan (1996) type-7 sample quantile, R's default: linear
 * interpolation between order statistics at h = (n − 1)·fraction.
 * @param {readonly number[]} sorted Ascending sample.
 * @param {number} fraction Clamped to [0, 1]. An empty sample answers NaN. */
export function sortedQuantile(sorted, fraction) {
  if (sorted.length === 0) return Number.NaN;
  const h = (sorted.length - 1) * Math.min(1, Math.max(0, fraction));
  const lo = Math.floor(h);
  const below = sorted[lo];
  return lo + 1 < sorted.length
    ? below + (h - lo) * (sorted[lo + 1] - below)
    : below;
}
