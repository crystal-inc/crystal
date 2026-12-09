import { Tooltip } from '@repo/ui-kit/overlays';
import type { PassBreakdown, TsStageBreakdown } from '../profilerReducers';

/** A horizontal stacked bar of the per-pass µs (DOM flex, fraction-widthed). */
export function StackedBar({ breakdown }: { breakdown: PassBreakdown }) {
  return (
    <div className='flex h-3 w-full overflow-hidden rounded bg-black/20'>
      {breakdown.segments
        .filter((s) => s.fraction > 0)
        .map((s) => (
          <Tooltip
            key={s.label}
            description={`${s.label}: ${(s.micros / 1000).toFixed(2)}ms (${(s.fraction * 100).toFixed(1)}%)`}
          >
            <div
              style={{
                width: `${s.fraction * 100}%`,
                backgroundColor: s.color,
              }}
            />
          </Tooltip>
        ))}
    </div>
  );
}

/** A compact legend listing the non-zero passes with their µs + %. */
export function PassLegend({ breakdown }: { breakdown: PassBreakdown }) {
  const rows = breakdown.segments
    .filter((s) => s.micros > 0)
    .sort((a, b) => b.micros - a.micros);
  return (
    <ul className='mt-1 grid grid-cols-2 gap-x-2 text-caption text-foreground-muted'>
      {rows.map((s) => (
        <li key={s.label} className='flex items-center gap-1'>
          <span
            className='inline-block h-2 w-2 rounded-sm'
            style={{ backgroundColor: s.color }}
          />
          {s.label} {(s.micros / 1000).toFixed(2)}ms (
          {(s.fraction * 100).toFixed(0)}%)
        </li>
      ))}
    </ul>
  );
}

/** The ts-engine per-stage stacked bar (fraction-widthed, ms). */
export function TsStackedBar({ breakdown }: { breakdown: TsStageBreakdown }) {
  return (
    <div className='flex h-3 w-full overflow-hidden rounded bg-black/20'>
      {breakdown.segments
        .filter((s) => s.fraction > 0)
        .map((s) => (
          <Tooltip
            key={s.label}
            description={`${s.label}: ${s.ms.toFixed(2)}ms (${(s.fraction * 100).toFixed(1)}%)`}
          >
            <div
              style={{
                width: `${s.fraction * 100}%`,
                backgroundColor: s.color,
              }}
            />
          </Tooltip>
        ))}
    </div>
  );
}

/** A compact legend for the ts-engine stages with their ms + %. */
export function TsLegend({ breakdown }: { breakdown: TsStageBreakdown }) {
  const rows = breakdown.segments
    .filter((s) => s.ms > 0)
    .sort((a, b) => b.ms - a.ms);
  return (
    <ul className='mt-1 grid grid-cols-2 gap-x-2 text-caption text-foreground-muted'>
      {rows.length === 0 && <li>ts: idle</li>}
      {rows.map((s) => (
        <li key={s.label} className='flex items-center gap-1'>
          <span
            className='inline-block h-2 w-2 rounded-sm'
            style={{ backgroundColor: s.color }}
          />
          {s.label} {s.ms.toFixed(2)}ms ({(s.fraction * 100).toFixed(0)}%)
        </li>
      ))}
    </ul>
  );
}
