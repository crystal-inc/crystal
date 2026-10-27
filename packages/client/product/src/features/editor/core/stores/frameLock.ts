import { create } from 'zustand';

/**
 * Frame Lock — generic store for node-frame locking.
 *
 * One lock per node at a time (most recent operation wins).
 *
 * kind='escape' — node was dragged OUT of a frame via the layers panel.
 *   Canvas drag must not pull it back in until the cursor leaves the frame body.
 *   Checked by findDropTargetContainer via isEscapeBlocked().
 *
 * kind='enter'  — node was dragged INTO a frame via the layers panel.
 *   Canvas drag must not pull it back out until the cursor enters the frame body.
 *   Checked by NodeDragInteraction via isEnterBlocked().
 */

export type LockKind = 'escape' | 'enter';

interface FrameLockEntry {
  frameId: string;
  kind: LockKind;
}

interface FrameLockState {
  locks: Map<string, FrameLockEntry>;
  setLock: (nodeId: string, frameId: string, kind: LockKind) => void;
  clearLock: (nodeId: string) => void;
  clearLocks: (nodeIds: readonly string[]) => void;
  /** Generic check — true when node has a lock of the given kind for frameId */
  isLocked: (nodeId: string, frameId: string, kind: LockKind) => boolean;
  /** Node has escaped frameId and is locked out of re-entering (used by findDropTargetContainer) */
  isEscapeLocked: (nodeId: string, frameId: string) => boolean;
  /** Node has entered frameId and is locked inside (used by NodeDragInteraction) */
  isEnterLocked: (nodeId: string, frameId: string) => boolean;
}

export const createFrameLockStore = () =>
  create<FrameLockState>((set, get) => ({
    locks: new Map(),

    setLock: (nodeId, frameId, kind) =>
      set((s) => ({ locks: new Map(s.locks).set(nodeId, { frameId, kind }) })),

    clearLock: (nodeId) => get().clearLocks([nodeId]),

    clearLocks: (nodeIds) =>
      set((s) => {
        let next: Map<string, FrameLockEntry> | undefined;
        for (const nodeId of nodeIds) {
          if (!s.locks.has(nodeId)) continue;
          next ??= new Map(s.locks);
          next.delete(nodeId);
        }
        return next ? { locks: next } : s;
      }),

    isLocked: (nodeId, frameId, kind) => {
      const lock = get().locks.get(nodeId);
      return lock?.kind === kind && lock.frameId === frameId;
    },

    isEscapeLocked: (nodeId, frameId) =>
      get().isLocked(nodeId, frameId, 'escape'),
    isEnterLocked: (nodeId, frameId) =>
      get().isLocked(nodeId, frameId, 'enter'),
  }));

export const useFrameLockStore = createFrameLockStore();
