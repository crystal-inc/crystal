import type { NativeQueueReadout } from '../nativeQueueReadout';

export function NativeQueuePanel({
  readout,
  budgetMs,
}: {
  readout: NativeQueueReadout;
  budgetMs: number;
}) {
  if (
    readout.count === 0 &&
    readout.inFlightCount === 0 &&
    readout.rejectedCount === 0 &&
    readout.closedCount === 0
  ) {
    return null;
  }
  const hasFailure = readout.rejectedCount > 0 || readout.closedCount > 0;
  const overBudget = readout.totalP95 > budgetMs || hasFailure;
  return (
    <section
      className='mb-3 border-t border-border pt-2'
      aria-label='Native frame queue'
    >
      <div className='flex items-baseline justify-between'>
        <span className='font-semibold'>native frame queue</span>
        <span className={overBudget ? 'text-red-400' : 'text-foreground-muted'}>
          end-to-end p50 {readout.totalP50.toFixed(1)} · p95{' '}
          {readout.totalP95.toFixed(1)} · max {readout.totalMax.toFixed(1)} ms
        </span>
      </div>
      <div className='text-foreground-muted'>
        latest visible state: queue p50 {readout.waitP50.toFixed(1)} · p95{' '}
        {readout.waitP95.toFixed(1)} · native apply p50{' '}
        {readout.serviceP50.toFixed(1)} · p95 {readout.serviceP95.toFixed(1)} ms
      </div>
      <div className='text-foreground-muted'>
        completed: {readout.count} · pending at latest dispatch:{' '}
        {readout.latestBacklog} · stale states coalesced:{' '}
        {readout.coalescedTotal}
      </div>
      <div className={hasFailure ? 'text-red-400' : 'text-foreground-muted'}>
        in flight: {readout.inFlightCount} · rejected: {readout.rejectedCount} ·
        closed: {readout.closedCount}
      </div>
    </section>
  );
}
