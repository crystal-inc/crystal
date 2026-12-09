import { Tooltip } from '@repo/ui-kit/overlays';
import type { FrameBudgetSplit } from '../profilerReducers';

/** Colours for the budget bar's three buckets. */
const BUDGET_COLORS = {
  wasm: '#e74c3c',
  ts: '#8e44ad',
  gap: '#34495e',
} as const;

/** What `dt` describes, spelled out — it is not the same thing on both hosts. */
function intervalLabel(split: FrameBudgetSplit): string {
  switch (split.intervalMeaning) {
    case 'commit-cadence':
      return 'commit cadence';
    case 'present-to-present':
      return 'present-to-present';
    default:
      return 'paint interval';
  }
}

/**
 * The frame-budget stacked bar: wasm / ts / browser-gap, normalized to `dt`.
 *
 * Where the host does not measure the renderer, its segment is ABSENT rather
 * than zero-width — a zero-width red segment and a renderer that costs nothing
 * look identical, and only one of them is true.
 */
export function BudgetBar({
  label,
  split,
}: {
  label: string;
  split: FrameBudgetSplit;
}) {
  const measured = split.wasmRenderMs !== null;
  const total =
    split.dtMs > 0
      ? split.dtMs
      : (split.wasmRenderMs ?? 0) + split.tsEngineMs + split.browserGapMs;
  const pct = (ms: number): number => (total > 0 ? (ms / total) * 100 : 0);
  return (
    <div className='mb-1 flex items-center gap-2'>
      <span className='w-14 shrink-0 text-foreground-muted'>{label}</span>
      <div className='flex h-3 flex-1 overflow-hidden rounded bg-black/20'>
        {measured && (
          <Tooltip
            description={`wasm-render ${split.wasmRenderMs!.toFixed(2)}ms`}
          >
            <div
              style={{
                width: `${pct(split.wasmRenderMs!)}%`,
                backgroundColor: BUDGET_COLORS.wasm,
              }}
            />
          </Tooltip>
        )}
        <Tooltip description={`ts-engine ${split.tsEngineMs.toFixed(2)}ms`}>
          <div
            style={{
              width: `${pct(split.tsEngineMs)}%`,
              backgroundColor: BUDGET_COLORS.ts,
            }}
          />
        </Tooltip>
        <Tooltip
          description={
            measured
              ? `browser/gap ${split.browserGapMs.toFixed(2)}ms`
              : `unattributed ${split.browserGapMs.toFixed(2)}ms — includes the renderer, which this host does not measure`
          }
        >
          <div
            style={{
              width: `${pct(split.browserGapMs)}%`,
              backgroundColor: BUDGET_COLORS.gap,
            }}
          />
        </Tooltip>
      </div>
      <Tooltip description={intervalLabel(split)}>
        <span className='w-12 shrink-0 text-right tabular-nums text-foreground-muted'>
          {total.toFixed(1)}
        </span>
      </Tooltip>
    </div>
  );
}

/** A legend for the budget bar's buckets with their current-frame ms. */
export function BudgetLegend({ split }: { split: FrameBudgetSplit }) {
  const measured = split.wasmRenderMs !== null;
  const rows = [
    {
      label: 'wasm-render',
      color: BUDGET_COLORS.wasm,
      value: measured
        ? `${split.wasmRenderMs!.toFixed(1)}ms`
        : 'not measured on this host',
    },
    {
      label: 'ts-engine',
      color: BUDGET_COLORS.ts,
      value: `${split.tsEngineMs.toFixed(1)}ms`,
    },
    {
      label: measured ? 'browser/gap' : 'unattributed',
      color: BUDGET_COLORS.gap,
      value: `${split.browserGapMs.toFixed(1)}ms`,
    },
  ];
  return (
    <>
      <ul className='mt-1 flex gap-3 text-caption text-foreground-muted'>
        {rows.map((r) => (
          <li key={r.label} className='flex items-center gap-1'>
            <span
              className='inline-block h-2 w-2 rounded-sm'
              style={{ backgroundColor: r.color }}
            />
            {r.label} {r.value}
          </li>
        ))}
      </ul>
      <div className='text-caption text-foreground-muted'>
        bar total = {intervalLabel(split)}
        {split.intervalMeaning === 'commit-cadence'
          ? ' — how often this shell ships a frame, NOT the rate the canvas presents at'
          : ''}
        {split.intervalMeaning === 'present-to-present'
          ? ' — the canvas\u2019s own frame, measured on the render thread'
          : ''}
      </div>
    </>
  );
}
