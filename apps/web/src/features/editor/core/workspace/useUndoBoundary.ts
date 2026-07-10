import { useCallback } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * Each new pointer OR keyboard interaction is an undo boundary. Mount ONCE at
 * the editor root.
 *
 * Live property edits coalesce their per-frame writes into ONE undo entry via
 * `doc.atomicLive` (which deliberately does NOT `stopCapturing`, so a scrub is one
 * step) — correct DURING a gesture, but it would also merge two DISTINCT edits
 * that land within the UndoManager's 500ms capture window (scrub X, then scrub
 * Width → a single "X" entry). A `pointerdown` marks the start of a new
 * interaction, so closing the current coalescing group there makes the next edit
 * open its own labeled entry.
 *
 * Two window-level listeners cover every live-edit surface — panel scrubs, typed
 * fields (pointer AND keyboard via Tab), and the portaled color picker — from a
 * single place.
 */
export function useUndoBoundary(doc: WorkspaceDoc): void {
  const boundary = useCallback(() => doc.undo.stopCapturing(), [doc]);
  // `pointerdown` covers scrubs + click-to-edit; `focusin` covers KEYBOARD
  // field switches (Tab between fields) — where no pointerdown fires but a
  // distinct edit still begins. A scrub holds pointer lock and its drag-label
  // (a preventDefault'd span) never moves focus, so neither event fires
  // mid-gesture: a single scrub stays one coalesced entry. A stray boundary
  // (focus/click that starts no edit) just closes an already-finished group.
  useWindowEvent('pointerdown', boundary);
  useWindowEvent('focusin', boundary);
}
