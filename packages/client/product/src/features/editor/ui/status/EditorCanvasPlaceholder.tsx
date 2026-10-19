import { useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { LOADING_PULSE_CLASS_NAME, useLoadingPulsePhase } from './LoadingBar';

/**
 * Where the loading bar centres: the canvas OPENING when the placeholder is
 * drawn on the editor's window-pinned canvas surface (which publishes the
 * opening as `--canvas-opening-*`), else the placeholder's own box — which on
 * the loading surface IS the pane. Either way the bar sits on the pane's
 * centre, so it does not move when the editor takes over.
 */
const OPENING_BOX_STYLE: CSSProperties = {
  left: 'var(--canvas-opening-x, 0px)',
  top: 'var(--canvas-opening-y, 0px)',
  width: 'var(--canvas-opening-width, 100%)',
  height: 'var(--canvas-opening-height, 100%)',
};

/**
 * What the canvas shows before it has painted the document: a quiet field in
 * the canvas's place, pulsing gently, with a loading bar at its centre.
 *
 * ONE component on both sides of the editor mounting. The loading surface draws
 * it in its canvas pane while the file opens; the mounted editor keeps it over
 * its canvas until the renderer reports the first painted frame, so the canvas
 * region never changes appearance between the two — it goes from this
 * placeholder straight to the document.
 *
 * `lifted` fades it out (150 ms, none under reduced motion) and it then leaves
 * the tree. Purely presentational: whoever renders it decides when it lifts.
 */
export function EditorCanvasPlaceholder({
  lifted = false,
  className,
  style,
  children,
}: {
  readonly lifted?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** Drawn over the pulse: a picture of the file, when one is known. */
  readonly children?: ReactNode;
}) {
  const [gone, setGone] = useState(false);
  const phase = useLoadingPulsePhase();
  if (gone) return null;
  return (
    <div
      role={lifted ? undefined : 'status'}
      aria-label={lifted ? undefined : 'Loading canvas'}
      aria-busy={lifted ? undefined : true}
      aria-hidden={lifted || undefined}
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden bg-bg transition-opacity duration-150 ease-out motion-reduce:transition-none',
        lifted && 'opacity-0',
        className,
      )}
      style={{ ...phase, ...style }}
      onTransitionEnd={(event) => {
        if (lifted && event.target === event.currentTarget) setGone(true);
      }}
    >
      <div
        aria-hidden='true'
        className={cn(
          'absolute inset-0 bg-foreground/[0.025]',
          LOADING_PULSE_CLASS_NAME,
        )}
      />
      {children}
      <div
        aria-hidden='true'
        className='absolute flex items-center justify-center'
        style={OPENING_BOX_STYLE}
      >
        <CanvasLoadingBar />
      </div>
    </div>
  );
}

/**
 * The indeterminate loading bar: a thin black pill crossing a faint track.
 * Decorative — the placeholder announces the loading state — and it keeps the
 * loading pulse's clock, so the bar does not restart when the editor mounts.
 * Under reduced motion the indicator rests at the track's centre.
 */
function CanvasLoadingBar() {
  return (
    <span className='block h-1 w-40 overflow-hidden rounded-full bg-black/10'>
      <span className='block h-full w-2/5 rounded-full bg-black animate-canvas-loading-progress [animation-delay:var(--loading-pulse-delay,0ms)] motion-reduce:translate-x-[75%] motion-reduce:animate-none' />
    </span>
  );
}
