import { Tooltip } from '@repo/ui-kit/overlays';
import type { NamedStageRow } from '../profilerReducers';

/**
 * A named-stage drill-down: one row per system (or per geometry-fixpoint
 * stage), descending by cost, with a proportion bar.
 *
 * Rows rather than a stacked coloured bar, because the set is not fixed — the
 * systems are whatever the composition root registered, so a palette keyed by
 * position would recolour every row the day one is added or reordered. The
 * question these answer is "which one", and a sorted list answers it.
 */
export function NamedStageRows({
  rows,
  empty,
}: {
  rows: readonly NamedStageRow[];
  /** What to say when nothing ran — never an empty box. */
  empty: string;
}) {
  if (rows.length === 0) {
    return <div className='text-caption text-foreground-muted'>{empty}</div>;
  }
  return (
    <ul className='space-y-0.5 text-caption'>
      {rows.map((row) => (
        <li
          key={row.name}
          className='grid grid-cols-[8rem_1fr_3.5rem] items-center gap-x-2'
        >
          <Tooltip text={row.name}>
            <span className='truncate text-foreground-muted'>{row.name}</span>
          </Tooltip>
          <span className='h-1.5 overflow-hidden rounded bg-black/20'>
            <span
              className='block h-full bg-emerald-500/70'
              style={{ width: `${Math.round(row.fraction * 100)}%` }}
            />
          </span>
          <span className='text-right tabular-nums text-foreground-muted'>
            {row.ms.toFixed(2)}ms
          </span>
        </li>
      ))}
    </ul>
  );
}
