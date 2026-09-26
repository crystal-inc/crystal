import type { DesignAgentCommitReceiptV1 } from '@repo/workspace';

const SHA_256 = /^sha256:[0-9a-f]{64}$/;

export type WorkspaceConnectivityV1 =
  | 'connecting'
  | 'online'
  /** Connected, but the head has been behind an advertised target too long. */
  | 'degraded'
  | 'reconnecting'
  | 'offline'
  | 'revoked'
  | 'failed';

/** Why sync stopped, when the server named a reason worth telling the user. */
export type WorkspaceSyncFailureV1 = 'document-integrity' | 'protocol-retired';

/** Why sync stopped (`failed`) or was refused (`revoked`). */
export type WorkspaceSyncReasonV1 = WorkspaceSyncFailureV1 | 'session-ended';

export type AuthoritativeWorkspaceHeadV1 = Readonly<{
  serverSequence: number;
  stateHash: string;
}>;

export type WorkspaceHeadSnapshotV1 = Readonly<{
  documentId: string;
  generation: number | null;
  serverSequence: number | null;
  stateHash: string | null;
  connectivity: WorkspaceConnectivityV1;
  /** Set only while `connectivity` is `failed` or `revoked`. */
  syncFailure: WorkspaceSyncReasonV1 | null;
  lastDesignAgentReceipt: DesignAgentCommitReceiptV1 | null;
}>;

export type DesignAgentReceiptMatchV1 = Readonly<{
  runId: string;
  transactionId?: string;
  committedRevision?: string;
}>;

export interface WorkspaceHeadStore {
  getSnapshot(): WorkspaceHeadSnapshotV1;
  subscribe(listener: () => void): () => void;
  requireAuthoritativeHead(): AuthoritativeWorkspaceHeadV1;
  waitForDesignAgentReceipt(
    match: DesignAgentReceiptMatchV1,
    signal: AbortSignal,
  ): Promise<DesignAgentCommitReceiptV1>;
}

export type AppliedWorkspaceAuthorityV1 = Readonly<{
  generation: number;
  serverSequence: number;
  stateHash: string;
  lastDesignAgentReceipt: DesignAgentCommitReceiptV1 | null;
}>;

export interface WorkspaceHeadController {
  readonly store: WorkspaceHeadStore;
  publishApplied(authority: AppliedWorkspaceAuthorityV1): void;
  setConnectivity(
    connectivity: WorkspaceConnectivityV1,
    failure?: WorkspaceSyncReasonV1,
  ): void;
}

export class WorkspaceHeadUnavailableError extends Error {
  readonly code = 'WORKSPACE_HEAD_UNAVAILABLE' as const;

  constructor(documentId: string) {
    super(`Authoritative workspace head is unavailable for ${documentId}`);
    this.name = 'WorkspaceHeadUnavailableError';
  }
}

function isReceiptMatch(
  receipt: DesignAgentCommitReceiptV1 | null,
  match: DesignAgentReceiptMatchV1,
): receipt is DesignAgentCommitReceiptV1 {
  return (
    receipt !== null &&
    receipt.runId === match.runId &&
    (match.transactionId === undefined ||
      receipt.transactionId === match.transactionId) &&
    (match.committedRevision === undefined ||
      receipt.committedRevision === match.committedRevision)
  );
}

function abortError(): DOMException {
  return new DOMException(
    'The workspace receipt wait was aborted',
    'AbortError',
  );
}

function sameReceipt(
  left: DesignAgentCommitReceiptV1 | null,
  right: DesignAgentCommitReceiptV1 | null,
): boolean {
  return left?.receiptHash === right?.receiptHash;
}

export function createWorkspaceHeadController(
  documentId: string,
): WorkspaceHeadController {
  let snapshot: WorkspaceHeadSnapshotV1 = Object.freeze({
    documentId,
    generation: null,
    serverSequence: null,
    stateHash: null,
    connectivity: 'connecting',
    syncFailure: null,
    lastDesignAgentReceipt: null,
  });
  const listeners = new Set<() => void>();

  const emit = (next: WorkspaceHeadSnapshotV1): void => {
    snapshot = Object.freeze(next);
    for (const listener of [...listeners]) listener();
  };

  const store: WorkspaceHeadStore = Object.freeze({
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    requireAuthoritativeHead() {
      if (snapshot.serverSequence === null || snapshot.stateHash === null) {
        throw new WorkspaceHeadUnavailableError(documentId);
      }
      return Object.freeze({
        serverSequence: snapshot.serverSequence,
        stateHash: snapshot.stateHash,
      });
    },
    waitForDesignAgentReceipt(
      match: DesignAgentReceiptMatchV1,
      signal: AbortSignal,
    ) {
      const current = snapshot.lastDesignAgentReceipt;
      if (isReceiptMatch(current, match)) return Promise.resolve(current);
      if (signal.aborted) return Promise.reject(abortError());
      return new Promise<DesignAgentCommitReceiptV1>((resolve, reject) => {
        const cleanup = (): void => {
          unsubscribe();
          signal.removeEventListener('abort', onAbort);
        };
        const onAbort = (): void => {
          cleanup();
          reject(abortError());
        };
        const unsubscribe = store.subscribe(() => {
          const receipt = snapshot.lastDesignAgentReceipt;
          if (!isReceiptMatch(receipt, match)) return;
          cleanup();
          resolve(receipt);
        });
        signal.addEventListener('abort', onAbort, { once: true });
      });
    },
  });

  return Object.freeze({
    store,
    publishApplied(authority: AppliedWorkspaceAuthorityV1) {
      if (
        !Number.isSafeInteger(authority.generation) ||
        authority.generation < 0
      ) {
        throw new Error('WORKSPACE_GENERATION_INVALID');
      }
      if (
        !Number.isSafeInteger(authority.serverSequence) ||
        authority.serverSequence < 0
      ) {
        throw new Error('WORKSPACE_SERVER_SEQUENCE_INVALID');
      }
      if (!SHA_256.test(authority.stateHash)) {
        throw new Error('WORKSPACE_STATE_HASH_INVALID');
      }
      if (
        snapshot.generation !== null &&
        snapshot.generation !== authority.generation
      ) {
        throw new Error('WORKSPACE_GENERATION_CHANGED');
      }
      if (
        snapshot.serverSequence !== null &&
        authority.serverSequence < snapshot.serverSequence
      ) {
        throw new Error('WORKSPACE_SERVER_SEQUENCE_REGRESSION');
      }
      if (
        snapshot.serverSequence === authority.serverSequence &&
        snapshot.stateHash !== null &&
        snapshot.stateHash !== authority.stateHash
      ) {
        throw new Error('WORKSPACE_STATE_HASH_CONFLICT');
      }
      if (
        snapshot.generation === authority.generation &&
        snapshot.serverSequence === authority.serverSequence &&
        snapshot.stateHash === authority.stateHash &&
        snapshot.connectivity === 'online' &&
        sameReceipt(
          snapshot.lastDesignAgentReceipt,
          authority.lastDesignAgentReceipt,
        )
      ) {
        return;
      }
      emit({
        documentId,
        generation: authority.generation,
        serverSequence: authority.serverSequence,
        stateHash: authority.stateHash,
        connectivity: 'online',
        syncFailure: null,
        lastDesignAgentReceipt: authority.lastDesignAgentReceipt,
      });
    },
    setConnectivity(
      connectivity: WorkspaceConnectivityV1,
      failure?: WorkspaceSyncReasonV1,
    ) {
      const syncFailure =
        connectivity === 'failed' || connectivity === 'revoked'
          ? (failure ?? null)
          : null;
      if (
        snapshot.connectivity === connectivity &&
        snapshot.syncFailure === syncFailure
      )
        return;
      emit({ ...snapshot, connectivity, syncFailure });
    },
  });
}
