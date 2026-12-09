import {
  renderCostUs,
  summarizePaintBreakdown,
  type ProfilerFrame,
  type PaintBreakdownSummary,
} from '../profilerReducers';

/**
 * The paint-breakdown DRILL-DOWN: when the user clicks a sparkline bar (or a spike
 * row), this frozen-frame panel explains WHAT the paint pass drew that frame — the
 * per-KIND shapes (rect / frame / text / …) and the per-OP draws (fills, strokes,
 * glyph runs, shadows, clips, blur layers), each summed for that one frame. It ties
 * the cost (tile_paint ms + render cost + walk nodes) to its CAUSE, so a spike has
 * an explanation, not just a magnitude. The full (incl. zero) data rides in every
 * recorded NDJSON frame (`snapshot.paint`) for AI / offline analysis — this is the
 * on-click UI view. Empty (all-zero) frames say "nothing painted" (a pure pan/blit).
 */
export function PaintBreakdownPanel({
  frame,
  onClose,
}: {
  frame: ProfilerFrame;
  onClose: () => void;
}) {
  const s = frame.snapshot;
  const summary: PaintBreakdownSummary = summarizePaintBreakdown([s]);
  const renderMs = renderCostUs(s) / 1000;
  const tilePaintMs = s.tilePaintUs / 1000;
  const empty = summary.totalShapes === 0 && summary.totalOps === 0;
  return (
    <section
      aria-label='Paint breakdown'
      className='mt-2 rounded border border-border bg-black/30 p-2 text-caption'
    >
      <div className='mb-1 flex items-center justify-between'>
        <span className='font-semibold text-foreground'>
          paint breakdown (selected frame)
        </span>
        <button
          type='button'
          aria-label='Close paint breakdown'
          className='text-foreground-muted hover:text-foreground'
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className='mb-1 text-foreground-muted'>
        render {renderMs.toFixed(2)}ms · tile_paint {tilePaintMs.toFixed(2)}ms ·
        walk {s.paintWalkNodes} nodes · {summary.totalShapes} shapes /{' '}
        {summary.totalOps} ops
      </div>
      <PassSplit s={s} />
      {empty ? (
        <div className='text-foreground-muted'>
          nothing painted this frame (pure pan / blit)
        </div>
      ) : (
        <div className='grid grid-cols-2 gap-x-3'>
          <PaintColumn
            title='shapes (kind)'
            rows={summary.kinds}
            total={summary.totalShapes}
          />
          <PaintColumn
            title='draws (op)'
            rows={summary.ops}
            total={summary.totalOps}
          />
        </div>
      )}
    </section>
  );
}

/**
 * Per-PASS µs split of the selected frame — the "where did 100ms go when
 * tile_paint was 0.2ms" attribution (user-reported small-scene spikes). Every
 * pass the wasm frame times is listed when non-trivial, plus the residual
 * (`total − Σ passes`): a large residual means the cost sits in un-timed glue
 * and needs a new pass timer, not guesswork.
 */
function PassSplit({ s }: { s: ProfilerFrame['snapshot'] }) {
  const passes: [string, number][] = [
    ['delta_apply', s.deltaApplyUs],
    ['reindex', s.reindexUs],
    ['decode', s.decodeUs],
    ['inst_snapshot', s.instanceSnapshotUs],
    ['text_layout', s.textLayoutUs],
    ['tile_paint', s.tilePaintUs],
    ['blit_visible', s.blitVisibleUs],
    ['blit_chrome', s.blitChromeUs],
    ['flush_submit', s.flushSubmitUs],
    ['phantom', s.phantomUs],
  ];
  const sum = passes.reduce((a, [, us]) => a + us, 0);
  const residual = Math.max(0, s.totalFrameUs - sum);
  const shown = passes.filter(([, us]) => us >= 100); // ≥0.1ms — hide noise
  return (
    <div className='mb-1'>
      <div className='mb-0.5 font-semibold text-foreground-muted'>
        passes (µs)
      </div>
      <ul className='grid grid-cols-2 gap-x-3 space-y-px'>
        {shown.map(([label, us]) => (
          <li key={label} className='flex items-baseline justify-between gap-2'>
            <span className='text-foreground-muted'>{label}</span>
            <span className='tabular-nums text-foreground'>{us}</span>
          </li>
        ))}
        <li className='flex items-baseline justify-between gap-2'>
          <span
            className={
              residual > 5000
                ? 'font-semibold text-red-400'
                : 'text-foreground-muted'
            }
          >
            unattributed
          </span>
          <span className='tabular-nums text-foreground'>{residual}</span>
        </li>
      </ul>
    </div>
  );
}

/** One column of the paint drill-down: a titled list of `label … count` rows. */
function PaintColumn({
  title,
  rows,
  total,
}: {
  title: string;
  rows: { label: string; count: number }[];
  total: number;
}) {
  return (
    <div>
      <div className='mb-0.5 flex items-baseline justify-between text-foreground-muted'>
        <span className='font-semibold'>{title}</span>
        <span className='tabular-nums'>{total}</span>
      </div>
      <ul className='space-y-px'>
        {rows.length === 0 && <li className='text-foreground-muted'>—</li>}
        {rows.map((r) => (
          <li
            key={r.label}
            className='flex items-baseline justify-between gap-2'
          >
            <span className='text-foreground-muted'>{r.label}</span>
            <span className='tabular-nums text-foreground'>{r.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
