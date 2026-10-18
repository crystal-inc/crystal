import { create } from 'zustand';

/** Where an agent rewrite of one behavior entry stands; absent = idle. */
export type BehaviorRewriteStatus =
  | { readonly kind: 'running' }
  | { readonly kind: 'failed'; readonly message: string };

interface BehaviorRewriteState {
  /** Keyed by {@link behaviorRewriteKey}. */
  readonly byEntry: Readonly<Record<string, BehaviorRewriteStatus>>;
  setStatus(key: string, status: BehaviorRewriteStatus | null): void;
}

/** One entry of one layer of one document — a rewrite outlives the panel row that started it. */
export function behaviorRewriteKey(
  documentId: string,
  nodeId: string,
  entryId: string,
): string {
  return JSON.stringify([documentId, nodeId, entryId]);
}

/**
 * Agent rewrites of behavior entries in flight (and briefly, how one failed).
 * Session state of the editor, not document state: it lives as long as the
 * turn it watches, so a row re-selected mid-turn still shows it working.
 */
export const useBehaviorRewriteStore = create<BehaviorRewriteState>((set) => ({
  byEntry: {},
  setStatus: (key, status) =>
    set(({ byEntry }) => {
      if (status === null) {
        if (!(key in byEntry)) return {};
        const next = { ...byEntry };
        delete next[key];
        return { byEntry: next };
      }
      return { byEntry: { ...byEntry, [key]: status } };
    }),
}));
