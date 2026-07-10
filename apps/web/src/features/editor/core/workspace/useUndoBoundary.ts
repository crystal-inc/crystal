import { useCallback } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * Each new pointer interaction is an undo boundary. Mount ONCE at the editor root.
 *
 * Live property edits coalesce their per-frame writes into ONE undo entry via
 * `doc.liveEdit` (which deliberately does NOT `stopCapturing`, so a scrub is one
 * step) — correct DURING a gesture, but it would also merge two DISTINCT edits
 * that land within the UndoManager's 500ms capture window (scrub X, then scrub
 * Width → a single "X" entry). A `pointerdown` marks the start of a new
 * interaction, so closing the current coalescing group there makes the next edit
 * open its own labeled entry.
 *
 * One window-level listener covers every live-edit surface — panel scrubs, typed
 * fields, and the portaled color picker — from a single place. A scrub holds
 * pointer lock, so no stray pointerdown fires mid-gesture; a pointerdown that
 * starts no edit (a button click) just closes an already-finished group, a no-op.
 */
export function useUndoBoundary(doc: WorkspaceDoc): void {
  useWindowEvent(
    'pointerdown',
    useCallback(() => doc.undo.stopCapturing(), [doc]),
  );
}
