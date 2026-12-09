import type { ReactNode } from 'react';
import type {
  GpuReadout,
  CurrentFrameSummary,
  LaneReadout,
  LoafEntry,
  LoafStats,
} from '../profilerReducers';

/**
 * Shared lane row: a fixed-width label column (never wraps) + a right-aligned,
 * wrapping metric area. The fixed first column makes every lane's label and
 * metrics line up vertically so the panel scans like a table instead of ragged
 * `·`-separated text. `warn` reddens/bolds the row when the lane is backed up.
 */
export function LaneRow({
  label,
  warn,
  accent,
  children,
}: {
  label: string;
  warn?: boolean;
  accent?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`grid grid-cols-[4.75rem_1fr] items-baseline gap-x-2 py-px text-caption ${
        warn ? 'font-semibold text-red-400' : ''
      } ${accent ?? ''}`}
    >
      <span
        className={`whitespace-nowrap ${warn || accent ? '' : 'text-foreground-muted'}`}
      >
        {label}
        {warn ? ' ⚠' : ''}
      </span>
      <div className='flex flex-wrap justify-end gap-x-2.5 gap-y-px tabular-nums'>
        {children}
      </div>
    </div>
  );
}

/** One metric chip: a muted caption + a value (value brightened when `strong`). */
export function Metric({
  name,
  value,
  strong,
}: {
  name?: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <span className={strong ? 'text-foreground' : 'text-foreground-muted'}>
      {name ? <span className='opacity-60'>{name} </span> : null}
      {value}
    </span>
  );
}

/** The Main thread lane: ts-engine + wasm render ms for the current frame. */
export function MainLane({ summary }: { summary: CurrentFrameSummary | null }) {
  return (
    <LaneRow label='main'>
      <Metric
        name='ts'
        value={`${summary ? summary.tsEngineMs.toFixed(2) : '0.00'}ms`}
      />
      <Metric
        name='wasm'
        // `n/a` where the host does not measure the renderer — a lane reading
        // 0.00ms says the renderer did nothing, which is a different claim.
        value={
          summary?.renderCostMs != null
            ? `${summary.renderCostMs.toFixed(2)}ms`
            : summary
              ? 'n/a'
              : '0.00ms'
        }
        strong
      />
    </LaneRow>
  );
}

/**
 * The GPU lane. `submitMs` is `flush_submit` — the CPU cost of handing work to
 * the driver, which is NOT how long the GPU took. `gpu` is the real thing where
 * a timer query could answer, and a labelled upper BOUND where the extension is
 * missing; a bound contains compositor and idle time as well, so it is never
 * shown as if it were a measurement.
 */
export function GpuTimingLane({ readout }: { readout: GpuReadout }) {
  const { gpuMs, measured, lagFrames, samples } = readout;
  return (
    <LaneRow label='gpu'>
      {gpuMs === null ? (
        <Metric
          value={samples > 0 ? 'pending' : 'off'}
          name={samples > 0 ? '' : 'enable with ?crystal.gpuTiming=1'}
        />
      ) : (
        <>
          <Metric value={`${gpuMs.toFixed(2)}ms`} strong />
          <Metric
            name={measured ? 'measured' : 'upper bound'}
            value={`−${lagFrames}f`}
          />
        </>
      )}
    </LaneRow>
  );
}

/** A worker lane row: queue depth + last/max ms; highlighted when backed up. */
export function WorkerLaneRow({ readout }: { readout: LaneReadout }) {
  const l = readout.lane;
  return (
    <LaneRow label={readout.label} warn={readout.backedUp}>
      <Metric
        name='queue'
        value={
          l.peakActive > l.active
            ? `${l.active} ↑${l.peakActive}`
            : `${l.active}`
        }
      />
      <Metric name='last' value={`${l.lastDurationMs.toFixed(0)}ms`} strong />
      <Metric name='max' value={`${l.maxDurationMs.toFixed(0)}ms`} />
      <Metric name='done' value={`${l.completed}`} />
    </LaneRow>
  );
}

/** The GPU lane: flush-submit ms as the submit proxy + image uploads. */
export function GpuLane({
  submitMs,
  uploads,
}: {
  submitMs: number;
  uploads: number;
}) {
  return (
    // Labelled `submit`, not `gpu`. `flush_submit` is the CPU cost of handing
    // work to the driver and says nothing about how long the GPU took —
    // calling it "gpu" is the same class of mislabel as reporting a renderer
    // cost of zero on a host that never measured it. The real number is in the
    // `gpu` lane below, where it exists.
    <LaneRow label='submit'>
      <Metric name='flush' value={`${submitMs.toFixed(2)}ms`} strong />
      <Metric name='uploads' value={`${uploads}`} />
    </LaneRow>
  );
}

/** A single recent-LoAF entry rendered as a mini bar: light track = total frame
 * time, bright fill = the blocking portion, scaled to the worst recent frame. */
function LoafBar({
  totalMs,
  blockMs,
  maxMs,
}: {
  totalMs: number;
  blockMs: number;
  maxMs: number;
}) {
  const pct = (v: number): string =>
    `${Math.min(100, (v / Math.max(maxMs, 1)) * 100)}%`;
  return (
    <li className='grid grid-cols-[1fr_auto] items-center gap-2'>
      <span className='relative h-1.5 overflow-hidden rounded-sm bg-white/10'>
        <span
          className='absolute inset-y-0 left-0 rounded-sm bg-amber-400/30'
          style={{ width: pct(totalMs) }}
        />
        <span
          className='absolute inset-y-0 left-0 rounded-sm bg-amber-400/80'
          style={{ width: pct(blockMs) }}
        />
      </span>
      <span className='tabular-nums text-foreground-muted'>
        {totalMs.toFixed(0)}
        <span className='opacity-50'>/{blockMs.toFixed(0)}</span>ms
      </span>
    </li>
  );
}

/** The LoAF lane: count + worst + total blocking, plus the recent entries as bars. */
export function LoafLane({
  stats,
  recent,
}: {
  stats: LoafStats;
  recent: LoafEntry[];
}) {
  const backedUp = stats.count > 0;
  const shown = recent.slice(-4).reverse();
  const maxMs = Math.max(
    stats.maxDurationMs,
    ...shown.map((e) => e.durationMs),
    1,
  );
  return (
    <div className='mt-0.5'>
      <LaneRow label='loaf' accent={backedUp ? 'text-amber-400' : undefined}>
        <Metric name='count' value={`${stats.count}`} strong />
        <Metric name='worst' value={`${stats.maxDurationMs.toFixed(0)}ms`} />
        <Metric name='block' value={`${stats.totalBlockingMs.toFixed(0)}ms`} />
      </LaneRow>
      {shown.length > 0 && (
        <ul className='ml-[4.75rem] mt-0.5 max-h-16 space-y-0.5 overflow-auto pl-2 text-caption'>
          {shown.map((e, i) => (
            <LoafBar
              key={i}
              totalMs={e.durationMs}
              blockMs={e.blockingDurationMs}
              maxMs={maxMs}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
