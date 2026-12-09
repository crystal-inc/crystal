import { Tooltip } from '@repo/ui-kit/overlays';
import type { InteractionCostRow } from '../profilerReducers';

/** Above this many derivations per event, something is repeating work. */
const REPEATED_WORK = 1.5;

/**
 * What each pointer event DID.
 *
 * The latency panel above says a gesture felt slow; this says why. Mostly
 * counts, because the finding on this path was a count rather than a duration:
 * an idle `pointermove` deriving the effective scene graph more than once costs
 * little enough per event to look unremarkable in milliseconds, and is a plain
 * defect when you can see it happen three times.
 *
 * Averaged PER EVENT, never summed per frame — a per-frame total would hide a
 * handler repeating itself behind a frame that happened to route one event.
 */
export function InteractionCostPanel({
  rows,
}: {
  rows: readonly InteractionCostRow[];
}) {
  if (rows.length === 0) {
    return (
      <div className='text-caption text-foreground-muted'>
        no pointer events routed in this window
      </div>
    );
  }
  return (
    <div className='text-caption'>
      <div className='grid grid-cols-[10rem_repeat(3,3rem)] gap-x-2 text-foreground-muted'>
        <span />
        <span className='text-right'>p50</span>
        <span className='text-right'>p95</span>
        <span className='text-right'>n</span>
      </div>
      <ul className='space-y-0.5'>
        {rows.map((row) => {
          const repeated = Object.values(row.opsPerEvent).some(
            (perEvent) => perEvent > REPEATED_WORK,
          );
          return (
            <li key={row.label}>
              <div className='grid grid-cols-[10rem_repeat(3,3rem)] gap-x-2'>
                <Tooltip text={row.label}>
                  <span className='truncate text-foreground-muted'>
                    {row.label}
                  </span>
                </Tooltip>
                <span className='text-right tabular-nums'>
                  {row.stats.p50.toFixed(2)}
                </span>
                <span className='text-right tabular-nums'>
                  {row.stats.p95.toFixed(2)}
                </span>
                <span className='text-right tabular-nums text-foreground-muted'>
                  {row.events}
                </span>
              </div>
              <div
                className={`pl-2 ${repeated ? 'text-amber-400' : 'text-foreground-muted'}`}
              >
                {Object.entries(row.opsPerEvent)
                  .map(([op, perEvent]) => `${op} ×${perEvent.toFixed(1)}`)
                  .join(' · ') || 'no counted operation ran'}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
