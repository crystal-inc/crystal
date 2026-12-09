import type { PresenceProvider } from './PresenceProvider';
import {
  readKeyedPresenceSlot,
  CANVAS_BACKGROUND_GESTURE_SLOT,
} from './PresenceProvider';
import type { CanvasBackgroundState } from '../types';

/**
 * Read the live canvas-background gesture override from the keyed awareness slot
 * (`gesture/canvasBackground`, written by the property-panel background scrub via
 * local canvas-preference live-edit preview), validated.
 *
 * `null` when unset or malformed → the caller falls through to the stored
 * background rather than a half-applied preview. Shared by every renderer backend
 * so the "which background wins during a drag" rule lives in ONE place: on
 * release commits the local preference and clears the slot.
 */
export function readCanvasBackgroundGesture(
  presence: Pick<PresenceProvider, 'getKeyedPresences'>,
): CanvasBackgroundState | null {
  const v = readKeyedPresenceSlot(presence, CANVAS_BACKGROUND_GESTURE_SLOT);
  if (v === null || typeof v !== 'object') return null;
  const bg = v as Partial<CanvasBackgroundState>;
  return typeof bg.color === 'string' &&
    (bg.pattern === 'dots' || bg.pattern === 'plain')
    ? (v as CanvasBackgroundState)
    : null;
}
