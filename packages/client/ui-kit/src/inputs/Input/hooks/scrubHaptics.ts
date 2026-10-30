import type { HapticFeedback } from '../../../feedback/haptics';

/** Haptics a scrubbed field asks for beyond the steps it moves through. */
export interface ScrubHaptics {
  /** Every multiple of this value is a detent, e.g. 45 for a rotation. */
  detentEvery?: number;
}

/** Ticks closer together than this blur into a buzz, so later ones are dropped. */
export const SCRUB_TICK_INTERVAL_MS = 30;

/**
 * The feedback one scrub movement earns, from the value shown before it to the
 * value shown after it. Reaching the limit outranks a detent at the same value;
 * leaving a detent or pressing on against the limit earns nothing special.
 */
export function scrubHaptic({
  previous,
  next,
  limited,
  wasLimited,
  detentEvery,
}: Readonly<{
  previous: number;
  next: number;
  /** The movement was cut short by the field's range. */
  limited: boolean;
  /** The previous movement was already held at the range's end. */
  wasLimited: boolean;
  detentEvery?: number;
}>): HapticFeedback | null {
  if (limited && !wasLimited) return 'limit';
  if (Object.is(previous, next)) return null;
  if (detentEvery !== undefined && detentEvery > 0) {
    const passed =
      next > previous
        ? Math.floor(next / detentEvery) > Math.floor(previous / detentEvery)
        : Math.ceil(next / detentEvery) < Math.ceil(previous / detentEvery);
    if (passed) return 'detent';
  }
  return 'tick';
}
