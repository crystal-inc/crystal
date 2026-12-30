/** Coarse ages: startup, or work well after it. */
export const AGE_BUCKETS = [
  'under-10s',
  'under-1m',
  'under-10m',
  'under-1h',
  'over-1h',
] as const;

export function ageBucket(elapsedMs: number): (typeof AGE_BUCKETS)[number] {
  if (elapsedMs < 10_000) return 'under-10s';
  if (elapsedMs < 60_000) return 'under-1m';
  if (elapsedMs < 600_000) return 'under-10m';
  return elapsedMs < 3_600_000 ? 'under-1h' : 'over-1h';
}
