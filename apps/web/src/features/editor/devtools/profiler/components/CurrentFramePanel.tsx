import type { CurrentFrameSummary } from '../profilerReducers';

/**
 * The current-frame headline. THE value to watch is `render` (renderCostMs = Σ of
 * every pass = real main-thread work) — it is the hero number and turns red over
 * budget, because spike / over-budget detection keys off exactly this. `dt` (wall-
 * clock since the last frame) and `wall` (render() wall-to-wall timer) are tiny and
 * muted: under render-on-demand the loop SLEEPS when idle, so a large `dt`/`wall` is
 * just an idle gap, NOT jank — they must never read as the headline number (that's
 * the "5-second frame" illusion). p50/p95/max are over `render` cost, not `dt`.
 */
export function CurrentFramePanel({
  summary,
  p50,
  p95,
  max,
  budgetMs,
}: {
  summary: CurrentFrameSummary | null;
  p50: number;
  p95: number;
  max: number;
  budgetMs: number;
}) {
  const renderMs = summary?.renderCostMs ?? null;
  const overBudget = renderMs !== null && renderMs > budgetMs;
  const idleGap = summary !== null && summary.dtMs > 100;
  return (
    <section className="mb-3" aria-label="Current frame">
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">current frame</span>
        <span className="text-foreground-muted">
          render p50 {p50.toFixed(1)} · p95 {p95.toFixed(1)} · max {max.toFixed(1)} ms
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-4">
        {/* HERO — the real render work this frame. THE jank signal; red over budget. */}
        <span
          className={`text-display font-bold tabular-nums ${overBudget ? 'text-red-400' : ''}`}
          title="render() main-thread work this frame (sum of every pass) — THE value to watch; red when over the frame budget"
        >
          {renderMs !== null ? renderMs.toFixed(1) : '—'}
          <span className="ml-0.5 text-title font-normal text-foreground-muted">ms render</span>
        </span>
        {/* Muted cadence. Large = idle gap (the loop slept) — informational, not jank. */}
        <span
          className="text-section-label tabular-nums text-foreground-muted"
          title="wall-clock since the last frame. Render-on-demand sleeps when idle, so a large value is just an idle gap — NOT jank."
        >
          {summary ? summary.dtMs.toFixed(0) : '—'}
          <span className="ml-0.5">ms since{idleGap ? ' · idle' : ''}</span>
        </span>
        <span
          className="text-section-label tabular-nums text-foreground-muted"
          title="render() wall-to-wall timer — counts the idle gap before a wake frame; not jank"
        >
          {summary ? summary.totalFrameMs.toFixed(0) : '—'}
          <span className="ml-0.5">ms wall</span>
        </span>
      </div>
      <div className="text-foreground-muted">
        dominant:{' '}
        <span className="text-foreground">
          {summary ? `${summary.dominant.label} ${summary.dominant.ms.toFixed(1)}ms` : '—'}
        </span>
      </div>
    </section>
  );
}
