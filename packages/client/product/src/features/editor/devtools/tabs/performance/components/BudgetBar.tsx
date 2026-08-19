import type { FrameBudgetSplit } from '../profilerReducers';

/** Colours for the budget bar's three buckets. */
const BUDGET_COLORS = {
  wasm: '#e74c3c',
  ts: '#8e44ad',
  gap: '#34495e',
} as const;

/** The frame-budget stacked bar: wasm / ts / browser-gap, normalized to `dt`. */
export function BudgetBar({ label, split }: { label: string; split: FrameBudgetSplit }) {
  const total = split.dtMs > 0 ? split.dtMs : split.wasmRenderMs + split.tsEngineMs + split.browserGapMs;
  const pct = (ms: number): number => (total > 0 ? (ms / total) * 100 : 0);
  return (
    <div className="mb-1 flex items-center gap-2">
      <span className="w-14 shrink-0 text-foreground-muted">{label}</span>
      <div className="flex h-3 flex-1 overflow-hidden rounded-sm bg-black/20">
        <div
          title={`wasm-render ${split.wasmRenderMs.toFixed(2)}ms`}
          style={{ width: `${pct(split.wasmRenderMs)}%`, backgroundColor: BUDGET_COLORS.wasm }}
        />
        <div
          title={`ts-engine ${split.tsEngineMs.toFixed(2)}ms`}
          style={{ width: `${pct(split.tsEngineMs)}%`, backgroundColor: BUDGET_COLORS.ts }}
        />
        <div
          title={`browser/gap ${split.browserGapMs.toFixed(2)}ms`}
          style={{ width: `${pct(split.browserGapMs)}%`, backgroundColor: BUDGET_COLORS.gap }}
        />
      </div>
      <span className="w-12 shrink-0 text-right tabular-nums text-foreground-muted">
        {total.toFixed(1)}
      </span>
    </div>
  );
}

/** A legend for the budget bar's three buckets with their current-frame ms. */
export function BudgetLegend({ split }: { split: FrameBudgetSplit }) {
  const rows = [
    { label: 'wasm-render', color: BUDGET_COLORS.wasm, ms: split.wasmRenderMs },
    { label: 'ts-engine', color: BUDGET_COLORS.ts, ms: split.tsEngineMs },
    { label: 'browser/gap', color: BUDGET_COLORS.gap, ms: split.browserGapMs },
  ];
  return (
    <ul className="mt-1 flex gap-3 text-caption text-foreground-muted">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: r.color }} />
          {r.label} {r.ms.toFixed(1)}ms
        </li>
      ))}
    </ul>
  );
}
