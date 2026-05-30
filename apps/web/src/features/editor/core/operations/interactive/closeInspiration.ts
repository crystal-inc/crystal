import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';

/** Keyed-presence marker the renderer reads to draw the inspiration rail. */
export const INSPIRATION_RAIL_KEY = 'ai/inspiration/rail';

/**
 * Inspiration teardown — clears the keyed-presence rail marker so the renderer
 * stops drawing thumbnails. The main design frame is the user's own work and is
 * NOT touched; nothing in the document changes (no `doc.atomic`, no removals).
 *
 * Idempotent — safe to call when no rail is present. Belt-and-suspenders with
 * the agent's own finally-clear.
 */
export function closeInspiration(): void {
  presenceProvider.setLocalKey(INSPIRATION_RAIL_KEY, null);
}
