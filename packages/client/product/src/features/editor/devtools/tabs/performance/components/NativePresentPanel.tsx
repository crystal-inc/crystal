import type { NativePresentMetrics } from '@repo/renderer';

/**
 * The canvas's OWN frame, on a host whose render loop is a thread of its own.
 *
 * Everything else on this tab describes the shell: how often it ships a frame,
 * and what it spent building one. None of it describes the rate the canvas
 * presents at, because on this host `render()` posts a frame and returns. This
 * is the number that describes what reaches the screen, and until it existed the
 * desktop app's frame rate was measured nowhere.
 *
 * The four phases TILE the interval exactly. `betweenFrames` is the loop's other
 * life — applying commits, deltas, chrome and exports — and is the largest
 * bucket on a busy canvas, which is why a three-phase split would have left the
 * biggest cost unnamed. `nextDrawable` blocking is display pacing, not slowness,
 * and the two have completely different fixes.
 */
export function NativePresentPanel({
  present,
}: {
  present: NativePresentMetrics;
}) {
  const {
    presentToPresentMs,
    betweenFramesMs,
    nextDrawableMs,
    renderMs,
    presentMs,
    presentedFrames,
    missedDrawables,
  } = present;
  const fps = presentToPresentMs > 0 ? 1000 / presentToPresentMs : 0;
  // Pacing, not jank: a drawable wait that dominates the frame means the display
  // is holding us, which is what a healthy vsync-locked canvas looks like.
  const pacedByDisplay = nextDrawableMs > renderMs + presentMs;
  const rows: { label: string; ms: number; muted?: boolean }[] = [
    { label: 'between frames', ms: betweenFramesMs },
    { label: 'next drawable', ms: nextDrawableMs },
    { label: 'render', ms: renderMs },
    { label: 'present', ms: presentMs },
  ];
  return (
    <div className='text-caption'>
      <div className='flex items-baseline gap-3'>
        <span className='text-section-label font-bold tabular-nums'>
          {presentToPresentMs > 0 ? presentToPresentMs.toFixed(1) : '—'}
          <span className='ml-0.5 font-normal text-foreground-muted'>
            ms present-to-present
          </span>
        </span>
        <span className='tabular-nums text-foreground-muted'>
          {fps > 0 ? `${fps.toFixed(0)} fps` : 'first frame'}
        </span>
      </div>
      <ul className='mt-1 space-y-0.5'>
        {rows.map((row) => (
          <li key={row.label} className='grid grid-cols-[8rem_1fr] gap-x-2'>
            <span className='text-foreground-muted'>{row.label}</span>
            <span className='text-right tabular-nums text-foreground-muted'>
              {row.ms.toFixed(2)}ms
            </span>
          </li>
        ))}
      </ul>
      <div className='mt-1 text-foreground-muted'>
        {pacedByDisplay
          ? 'most of the frame is waiting for a drawable — paced by the display, not slow'
          : `${presentedFrames} frames presented`}
        {missedDrawables > 0 ? ` · ${missedDrawables} missed drawable(s)` : ''}
      </div>
    </div>
  );
}
