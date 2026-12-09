import { LaneRow, Metric } from './Lanes';

/**
 * Tile correctness signals — what the timing lanes can't show: how much of the
 * visible canvas is BLANK (no cached texture → the user sees nothing there until
 * a frame paints it, the "tiles wait for interaction" symptom) and the tile cache
 * HIT-RATE (low = eviction churn / constant re-raster). Coloured by severity so a
 * glance tells you whether the renderer is actually showing the scene.
 */
export function TileHealth({
  blankNow,
  blankPeak,
  hitRate,
  evictions,
  stretchNow,
  stretchPeak,
}: {
  blankNow: number;
  blankPeak: number;
  hitRate: number;
  evictions: number;
  stretchNow: number;
  stretchPeak: number;
}) {
  const hitPct = Math.round(hitRate * 100);
  const hitColor =
    hitPct < 85
      ? 'text-red-400'
      : hitPct < 95
        ? 'text-amber-400'
        : 'text-emerald-400';
  // Blur signal: 1.0 = baked at the live scale (sharp); >1 = upscaled stale tiles.
  const stretchColor =
    stretchNow > 1.5
      ? 'text-red-400'
      : stretchNow > 1.08
        ? 'text-amber-400'
        : 'text-emerald-400';
  return (
    <div className='grid grid-cols-[1fr_1fr] gap-x-3 gap-y-0.5 text-caption'>
      <LaneRow label='blank' warn={blankNow > 0}>
        <Metric value={`${blankNow}`} strong />
        <Metric name='peak' value={`${blankPeak}`} />
      </LaneRow>
      <div
        className={`grid grid-cols-[3.25rem_1fr] items-baseline gap-x-2 ${hitColor}`}
      >
        <span className='whitespace-nowrap'>cache hit</span>
        <span className='flex justify-end tabular-nums'>{hitPct}%</span>
      </div>
      <div
        className={`grid grid-cols-[3.25rem_1fr] items-baseline gap-x-2 ${stretchColor}`}
      >
        <span className='whitespace-nowrap'>sharpness</span>
        <span className='flex justify-end tabular-nums'>
          {stretchNow.toFixed(2)}×{' '}
          <span className='text-foreground-muted'>
            pk {stretchPeak.toFixed(2)}×
          </span>
        </span>
      </div>
      <div className='col-span-2 text-foreground-muted'>
        {blankNow > 0
          ? `⚠ ${blankNow} visible tile(s) painting blank THIS frame`
          : stretchNow > 1.08
            ? `⚠ tiles upscaled ${stretchNow.toFixed(2)}× — blurry (re-tile not caught up)`
            : blankPeak > 0
              ? `recently saw ${blankPeak} blank tile(s) — content waited for a frame`
              : hitPct < 95
                ? `eviction churn: ${evictions} evicted this frame, re-rastering`
                : 'sharp + all visible tiles cached ✓'}
      </div>
    </div>
  );
}
