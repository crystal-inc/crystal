import type { GeometryReadout } from '../profilerReducers';

/** Above this share of the window, a scene that keeps patching is a loop. */
const LOOP_FRACTION = 0.5;

/**
 * What the geometry fixpoint produced. Not a timing — the counters answer a
 * question the milliseconds cannot: whether the frame should have happened.
 *
 * A settled scene runs the fixpoint, finds nothing, and writes nothing. A scene
 * that writes a patch on frame after frame is feeding itself: the write bumps
 * the graph version, the next poll reads that as dirty, and the fixpoint runs
 * again — which is a canvas that can never prove it should sleep.
 */
export function GeometryFixpoint({ readout }: { readout: GeometryReadout }) {
  const { patches, passes, nonConvergence, patchFrames, frames } = readout;
  const fraction = frames > 0 ? patchFrames / frames : 0;
  const looping = frames > 0 && fraction > LOOP_FRACTION;
  const color =
    nonConvergence > 0 || looping
      ? 'text-red-400'
      : patches > 0
        ? 'text-amber-400'
        : 'text-emerald-400';
  return (
    <div className='grid grid-cols-[1fr_1fr] gap-x-3 gap-y-0.5 text-caption'>
      <div
        className={`grid grid-cols-[3.25rem_1fr] items-baseline gap-x-2 ${color}`}
      >
        <span className='whitespace-nowrap'>patches</span>
        <span className='flex justify-end tabular-nums'>{patches}</span>
      </div>
      <div className='grid grid-cols-[3.25rem_1fr] items-baseline gap-x-2 text-foreground-muted'>
        <span className='whitespace-nowrap'>passes</span>
        <span className='flex justify-end tabular-nums'>{passes}</span>
      </div>
      <div className='col-span-2 text-foreground-muted'>
        {nonConvergence > 0
          ? `⚠ the plan was still moving at the pass cap — ${nonConvergence} diagnostic(s), nothing written`
          : looping
            ? `⚠ patched on ${patchFrames}/${frames} recent frames — the fixpoint is feeding its own next poll`
            : patchFrames > 0
              ? `patched on ${patchFrames}/${frames} recent frames`
              : frames > 0
                ? 'settled — nothing written across the window ✓'
                : 'no frames observed yet'}
      </div>
    </div>
  );
}
