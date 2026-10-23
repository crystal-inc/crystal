import { useState, type CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

/** Tailwind's `animate-pulse` period. */
const PULSE_PERIOD_MS = 2000;

/**
 * The pulse classes every loading placeholder shares. The delay reads a phase
 * set by the nearest {@link useLoadingPulsePhase} owner, so placeholders that
 * mount at different moments — the route's loading surface, then the
 * workspace's, then the editor's canvas placeholder — pulse in step instead of
 * restarting the animation at every hand-off.
 */
export const LOADING_PULSE_CLASS_NAME =
  'animate-pulse motion-reduce:animate-none [animation-delay:var(--loading-pulse-delay,0ms)]';

/**
 * A style that pins the pulse of everything inside to the page clock. Frozen at
 * mount: the animation then keeps time on its own.
 */
export function useLoadingPulsePhase(): CSSProperties {
  const [phase] = useState(
    () =>
      ({
        '--loading-pulse-delay': `-${Math.round(performance.now() % PULSE_PERIOD_MS)}ms`,
      }) as CSSProperties,
  );
  return phase;
}

/**
 * One placeholder stroke standing in for text or a control that is not known
 * yet — a file name, a layer row, a toolbar button. Decorative: whatever owns
 * the region announces the loading state, so the bar itself is hidden from
 * assistive technology. It pulses unless the reader asked for reduced motion.
 */
export function LoadingBar({
  className,
  style,
}: {
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden='true'
      className={cn(
        'block shrink-0 rounded-full bg-foreground/[0.09]',
        LOADING_PULSE_CLASS_NAME,
        className,
      )}
      style={style}
    />
  );
}
