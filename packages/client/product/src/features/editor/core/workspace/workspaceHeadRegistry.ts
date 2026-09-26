import type {
  AuthoritativeWorkspaceHeadV1,
  DesignAgentReceiptMatchV1,
  WorkspaceHeadSnapshotV1,
  WorkspaceHeadStore,
} from './workspaceHead';
import { WorkspaceHeadUnavailableError } from './workspaceHead';
import type { DesignAgentCommitReceiptV1 } from '@repo/workspace';

/**
 * Application-lifetime access to the collaboration head of an open document.
 *
 * The head controller is created by the route-owned realtime provider, which
 * mounts BELOW anything composed at application startup. A runtime built once
 * for the whole application therefore cannot be handed the store directly, so
 * it takes a stable facade from here and the provider publishes the real store
 * into it when the socket opens.
 *
 * The facade reports NO head until a real one is published. That is the honest
 * state — the document's authoritative head is genuinely unverified until
 * collaboration delivers it — and it is what makes a start fail closed rather
 * than proceed against a locally assumed head.
 */
export interface WorkspaceHeadRegistry {
  /** A stable store for this document, valid before and after publication. */
  storeFor(documentId: string): WorkspaceHeadStore;
  /** Publish the live store; the returned function retracts it. */
  publish(documentId: string, store: WorkspaceHeadStore): () => void;
}

function unpublishedSnapshot(documentId: string): WorkspaceHeadSnapshotV1 {
  return Object.freeze({
    documentId,
    generation: null,
    serverSequence: null,
    stateHash: null,
    connectivity: 'connecting' as const,
    syncFailure: null,
    lastDesignAgentReceipt: null,
  });
}

export function createWorkspaceHeadRegistry(): WorkspaceHeadRegistry {
  const published = new Map<string, WorkspaceHeadStore>();
  const listeners = new Map<string, Set<() => void>>();
  const facades = new Map<string, WorkspaceHeadStore>();
  const attached = new Map<string, () => void>();

  const notify = (documentId: string): void => {
    for (const listener of [...(listeners.get(documentId) ?? [])]) listener();
  };

  const attach = (documentId: string): void => {
    const live = published.get(documentId);
    attached.get(documentId)?.();
    attached.delete(documentId);
    if (live === undefined) return;
    attached.set(documentId, live.subscribe(() => notify(documentId)));
  };

  return Object.freeze({
    storeFor(documentId: string): WorkspaceHeadStore {
      const existing = facades.get(documentId);
      if (existing !== undefined) return existing;
      const facade: WorkspaceHeadStore = Object.freeze({
        getSnapshot: (): WorkspaceHeadSnapshotV1 =>
          published.get(documentId)?.getSnapshot() ??
          unpublishedSnapshot(documentId),
        subscribe(listener: () => void) {
          const set = listeners.get(documentId) ?? new Set<() => void>();
          set.add(listener);
          listeners.set(documentId, set);
          return () => set.delete(listener);
        },
        requireAuthoritativeHead(): AuthoritativeWorkspaceHeadV1 {
          const live = published.get(documentId);
          if (live === undefined) {
            throw new WorkspaceHeadUnavailableError(documentId);
          }
          return live.requireAuthoritativeHead();
        },
        waitForDesignAgentReceipt(
          match: DesignAgentReceiptMatchV1,
          signal: AbortSignal,
        ): Promise<DesignAgentCommitReceiptV1> {
          const live = published.get(documentId);
          if (live === undefined) {
            return Promise.reject(
              new WorkspaceHeadUnavailableError(documentId),
            );
          }
          return live.waitForDesignAgentReceipt(match, signal);
        },
      });
      facades.set(documentId, facade);
      return facade;
    },
    publish(documentId: string, store: WorkspaceHeadStore) {
      published.set(documentId, store);
      attach(documentId);
      notify(documentId);
      return () => {
        if (published.get(documentId) !== store) return;
        published.delete(documentId);
        attach(documentId);
        notify(documentId);
      };
    },
  });
}

/**
 * The one registry for this JavaScript realm.
 *
 * It is a module singleton for the same reason the client host is installed
 * once: the publisher is a React provider and the consumer is composed before
 * React renders, so they can only meet through a value that outlives both.
 */
export const workspaceHeadRegistry: WorkspaceHeadRegistry =
  createWorkspaceHeadRegistry();
