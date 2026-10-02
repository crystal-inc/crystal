import type { Point } from '@repo/engine/geometry';

/** How far a paste lands from where its source sat, on both axes. */
export const PASTE_OFFSET = 20;

/**
 * Where a pasted item lands — the one placement policy for every pasted kind.
 * TODO(paste-placement): replace the fixed nudge with real paste placement for
 * every kind, incl. external paste in ClipboardHandler; remove this TODO then.
 */
export function pastedPosition(source: Point): Point {
  return { x: source.x + PASTE_OFFSET, y: source.y + PASTE_OFFSET };
}
