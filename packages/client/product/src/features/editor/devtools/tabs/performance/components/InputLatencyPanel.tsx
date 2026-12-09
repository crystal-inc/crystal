import type { InputLatencyReadout } from '@repo/renderer';

/** Above this, a gesture is not tracking the hand any more. */
const SLOW_MS = 100;

/**
 * Input→paint latency — the metric that IS the feeling.
 *
 * Measured against PAINTED PIXELS, not frame boundaries. A frame boundary says
 * the renderer finished its work, which is a different claim from the user
 * seeing their input: the frame still has to reach the screen, and on a canvas
 * that repaints identical pixels it may never show anything at all.
 *
 * `unconfirmed` is reported beside the numbers rather than hidden, because the
 * reasons are not failures of the tool — they are the probe saying it could not
 * read the screen, or that the input produced no visible change. A window made
 * mostly of those is not a clean result, and the count is what says so.
 */
export function InputLatencyPanel({
  readout,
}: {
  readout: InputLatencyReadout;
}) {
  const {
    gestures,
    confirmedTotal,
    absoluteConfirmedTotal,
    receiptUpperBoundTotal,
    unconfirmedTotal,
    worstMs,
    boundedTotal,
  } = readout;
  if (confirmedTotal === 0 && unconfirmedTotal === 0) {
    return (
      <div className='text-caption text-foreground-muted'>
        no input measured — drag, pan or select on the canvas
      </div>
    );
  }
  return (
    <div className='text-caption'>
      <div className='grid grid-cols-[5rem_repeat(4,3.2rem)] gap-x-2 text-foreground-muted'>
        <span />
        <span className='text-right'>p50</span>
        <span className='text-right'>p95</span>
        <span className='text-right'>max</span>
        <span className='text-right'>n</span>
      </div>
      <ul className='space-y-0.5'>
        {gestures.map((row) => {
          const slow = row.stats.p95 > SLOW_MS;
          return (
            <li
              key={row.gesture}
              className='grid grid-cols-[5rem_repeat(4,3.2rem)] gap-x-2'
            >
              <span className='truncate text-foreground-muted'>
                {row.gesture}
              </span>
              <span className='text-right tabular-nums'>
                {row.stats.p50.toFixed(0)}
              </span>
              <span
                className={`text-right tabular-nums ${slow ? 'text-red-400' : ''}`}
              >
                {row.stats.p95.toFixed(0)}
              </span>
              <span className='text-right tabular-nums'>
                {row.stats.max.toFixed(0)}
              </span>
              <span className='text-right tabular-nums text-foreground-muted'>
                {row.confirmed}
                {row.unconfirmedTotal > 0 ? `+${row.unconfirmedTotal}?` : ''}
              </span>
            </li>
          );
        })}
      </ul>
      <div className='mt-1 text-foreground-muted'>
        {absoluteConfirmedTotal > 0
          ? `worst ${worstMs.toFixed(0)}ms · ${absoluteConfirmedTotal} absolute`
          : 'no absolute latency'}
        {` · ${confirmedTotal} identity confirmed`}
        {receiptUpperBoundTotal > 0
          ? ` · ${receiptUpperBoundTotal} receipt upper bound`
          : ''}
        {unconfirmedTotal > 0 ? ` · ${unconfirmedTotal} unconfirmed` : ''}
        {/* A bounded sample's reference read landed AFTER the input, so it can
            only be an upper bound. A window made of them is not a measurement. */}
        {boundedTotal > 0 ? ` · ${boundedTotal} upper-bound only` : ''}
      </div>
    </div>
  );
}
