import { useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { LOADING_PULSE_CLASS_NAME, useLoadingPulsePhase } from './LoadingBar';

/**
 * What the canvas shows before it has painted the document: a quiet field in
 * the canvas's place, pulsing gently.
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
    </div>
  );
}
