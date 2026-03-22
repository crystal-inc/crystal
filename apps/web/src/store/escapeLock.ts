import { create } from 'zustand';

/**
 * Escape Lock — prevents a node from re-entering the frame it was dragged out of via the layers panel.
 *
 * Problem being solved:
 *   When you drag a node out of a frame using the layers panel, the canvas automatically
 *   re-absorbs it back into the same frame if the node's bounds still overlap the frame
 *   (because InteractionHandler.findDropTargetFrame runs on every pointer move).
 *   This makes it impossible to "escape" a frame by layers-panel reorder alone.
 *
 * How it works:
 *   1. LayerTree sets a lock when a node is moved out of a frame via drag-and-drop in the panel.
 *      The lock records: "node X must not become a child of frame Y".
 *   2. InteractionHandler skips the locked frame when scanning for a drop target during canvas drag,
 *      so the node can be freely moved around without snapping back into that frame.
 *   3. The lock is cleared in onPointerUp when the node has been dragged far enough away that it
 *      no longer overlaps the frame by the DROP_OVERLAP_THRESHOLD (55%).
 *      After that point the frame can absorb the node again via normal canvas drag behaviour.
 *
 * What the lock does NOT do:
 *   - It does not prevent the node from moving on the canvas.
 *   - It does not block the node from entering a different frame.
 *   - It is not persisted — reloading the app clears all locks.
 *
 * One lock per node at a time. setLock overwrites the previous value, so the lock always
 * refers to the most recently escaped frame.
 */

interface EscapeLockState {
  locks: Map<string, string>; // nodeId → frameId it cannot re-enter
  setLock: (nodeId: string, frameId: string) => void;
  clearLock: (nodeId: string) => void;
  isBlocked: (nodeId: string, frameId: string) => boolean;
}

export const useEscapeLockStore = create<EscapeLockState>((set, get) => ({
  locks: new Map(),
  setLock: (nodeId, frameId) =>
    set((s) => ({ locks: new Map(s.locks).set(nodeId, frameId) })),
  clearLock: (nodeId) =>
    set((s) => {
      const next = new Map(s.locks);
      next.delete(nodeId);
      return { locks: next };
    }),
  isBlocked: (nodeId, frameId) => get().locks.get(nodeId) === frameId,
}));
