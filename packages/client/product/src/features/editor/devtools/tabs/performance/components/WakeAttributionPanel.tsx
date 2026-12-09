import { Tooltip } from '@repo/ui-kit/overlays';
import type { WakeRow } from '../profilerReducers';

/**
 * WHY the frames in this window ran.
 *
 * Six wake channels exist and, until now, nothing recorded which one fired — so
 * a canvas that never sleeps was a fact with no cause attached. Three columns,
 * not one total:
 *
 * - **signalled** — the loop re-diffed the provider state.
 * - **woke** — this call ARMED a frame, i.e. the loop was asleep. A source with
 *   many signals and no wakes kept a running loop busy; it did not start it, and
 *   one number cannot say both.
 * - **resync** — a whole-scene `markAll()`. Not comparable to a signal: it
 *   re-derives every node where a signal re-runs a diff. Four callers reach for
 *   it and they are not equivalent, which is why they are listed apart.
 */
export function WakeAttributionPanel({
  rows,
  totals,
  frames,
}: {
  rows: readonly WakeRow[];
  totals: { signalled: number; woke: number; markAll: number };
  /** Samples in the window — the denominator for "per frame". */
  frames: number;
}) {
  if (frames === 0) {
    return (
      <div className='text-caption text-foreground-muted'>
        no frames observed yet
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className='text-caption text-emerald-400'>
        nothing woke the loop across {frames} sample(s) ✓
      </div>
    );
  }
  return (
    <div className='text-caption'>
      <div className='grid grid-cols-[7rem_repeat(3,3.5rem)] gap-x-2 text-foreground-muted'>
        <span />
        <span className='text-right'>signal</span>
        <span className='text-right'>woke</span>
        <span className='text-right'>resync</span>
      </div>
      <ul className='space-y-0.5'>
        {rows.map((row) => (
          <li
            key={row.source}
            className='grid grid-cols-[7rem_repeat(3,3.5rem)] gap-x-2'
          >
            <Tooltip text={row.source}>
              <span className='truncate text-foreground-muted'>
                {row.source}
              </span>
            </Tooltip>
            <span className='text-right tabular-nums'>
              {row.signalled || '·'}
            </span>
            <span className='text-right tabular-nums'>{row.woke || '·'}</span>
            {/* A whole-scene resync is the expensive one — call it out. */}
            <span
              className={`text-right tabular-nums ${row.markAll > 0 ? 'text-amber-400' : ''}`}
            >
              {row.markAll || '·'}
            </span>
          </li>
        ))}
      </ul>
      <div className='mt-1 text-foreground-muted'>
        {(totals.signalled / frames).toFixed(1)} signals ·{' '}
        {(totals.woke / frames).toFixed(1)} wakes ·{' '}
        {(totals.markAll / frames).toFixed(1)} whole-scene resyncs per sample
        {totals.markAll > frames
          ? ' — more than one full resync per frame'
          : ''}
      </div>
    </div>
  );
}
