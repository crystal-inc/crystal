import type {
  AuthoritativeCommitV1,
  RunEventFencesV1,
} from '@repo/api-contracts';
import type { DesignAgentCommitReceiptV1 } from '@repo/workspace';
import { canonicalJsonStringify } from '@repo/shared';
import type { WorkspaceHeadStore } from '@/features/editor/core/workspace/workspaceHead';

export type CanonicalRendererSnapshotV2 = Readonly<{
  documentId: string;
  logicalPageId?: string;
  generation: number | null;
  serverSequence: number | null;
  stateHash: string | null;
  committedRevision: string | null;
}>;

export interface CanonicalRendererStoreV2 {
  readonly requiresLogicalPageId?: boolean;
  getSnapshot(): CanonicalRendererSnapshotV2;
  subscribe(listener: () => void): () => void;
}

export interface CanonicalRunFenceStoreV2 {
  getSnapshot(): RunEventFencesV1;
  subscribe(listener: () => void): () => void;
}

export interface CanonicalHandoffTimerV2 {
  schedule(callback: () => void, delayMs: number): () => void;
}

export type CanonicalHandoffExpectedV2 = Readonly<{
  runId: string;
  documentId: string;
  logicalPageId?: string;
  documentGeneration: number;
  transactionId: string;
  receiptHash: string;
  patchHash: string;
  committedRevision: string;
  serverSequence: number;
  stateHash: string;
  checkpointId: string;
  checkpointHash: string;
  dependencyIds: readonly string[];
  fences: RunEventFencesV1;
}>;

export type CanonicalHandoffExpectedInputV2 = Readonly<{
  runId: string;
  documentId: string;
  logicalPageId?: string;
  documentGeneration: number;
  authoritativeCommit: AuthoritativeCommitV1;
  checkpointId: string;
  checkpointHash: string;
  dependencyIds: readonly string[];
  fences: RunEventFencesV1;
}>;

export function buildCanonicalHandoffExpected(
  input: CanonicalHandoffExpectedInputV2,
): CanonicalHandoffExpectedV2 {
  const commit = input.authoritativeCommit;
  const logicalPageId = commit.logicalPageId ?? input.logicalPageId;
  return Object.freeze({
    runId: input.runId,
    documentId: input.documentId,
    ...(logicalPageId === undefined ? {} : { logicalPageId }),
    documentGeneration: input.documentGeneration,
    transactionId: commit.transactionId,
    receiptHash: commit.receiptHash,
    patchHash: commit.patchHash,
    committedRevision: commit.committedRevision,
    serverSequence: commit.canonicalDocumentVersion,
    stateHash: commit.canonicalDocumentHash,
    checkpointId: input.checkpointId,
    checkpointHash: input.checkpointHash,
    dependencyIds: Object.freeze([...input.dependencyIds]),
    fences: Object.freeze({ ...input.fences }),
  });
}

export type CanonicalDependencyChangedIntentV2 = Readonly<{
  kind: 'CANONICAL_DEPENDENCY_CHANGED';
  runId: string;
  observedDocumentVersion: number;
  observedDocumentHash: string;
  changedDependencyIds: readonly string[];
  /** Exact source fences the command adapter must still bind against. */
  fences: RunEventFencesV1;
}>;

export type CanonicalHandoffResultV2 =
  | Readonly<{ kind: 'HANDED_OFF'; transactionId: string }>
  | Readonly<{ kind: 'COMMITTED_SYNCING'; transactionId: string }>
  | Readonly<{ kind: 'STALE_DEPENDENCY'; transactionId: string }>;

export type CanonicalHandoffErrorCode =
  | 'EXPECTED_HANDOFF_INVALID'
  | 'RECEIPT_MISMATCH'
  | 'OVERLAY_IDENTITY_MISMATCH';

export class CanonicalHandoffError extends Error {
  readonly code: CanonicalHandoffErrorCode;
  readonly cause: unknown;

  constructor(code: CanonicalHandoffErrorCode, cause?: unknown) {
    super(code);
    this.name = 'CanonicalHandoffError';
    this.code = code;
    this.cause = cause;
  }
}

export interface CanonicalHandoffV2 {
  /** Wake a retained syncing handoff when the renderer advances. */
  subscribe?(listener: () => void): () => void;
  wait(
    expected: CanonicalHandoffExpectedInputV2,
    signal: AbortSignal,
  ): Promise<CanonicalHandoffResultV2>;
}

const defaultTimer: CanonicalHandoffTimerV2 = Object.freeze({
  schedule(callback: () => void, delayMs: number) {
    const timeout = setTimeout(callback, delayMs);
    return () => clearTimeout(timeout);
  },
});

function exactFences(left: RunEventFencesV1, right: RunEventFencesV1): boolean {
  try {
    // Terminal and rollback delivery facts do not change the transaction that
    // collaboration is delivering. Its authoring/authority fences stay exact.
    const provenance = (fences: RunEventFencesV1) => ({
      ...fences,
      outcomeId: null,
      outcomeHash: null,
      rollbackResultId: null,
      rollbackResultHash: null,
    });
    return (
      canonicalJsonStringify(provenance(left)) ===
      canonicalJsonStringify(provenance(right))
    );
  } catch {
    return false;
  }
}

function validateExpected(expected: CanonicalHandoffExpectedV2): void {
  const required = [
    expected.runId,
    expected.documentId,
    expected.transactionId,
    expected.receiptHash,
    expected.patchHash,
    expected.committedRevision,
    expected.stateHash,
    expected.checkpointId,
    expected.checkpointHash,
  ];
  if (
    required.some((value) => value.length === 0) ||
    !Number.isSafeInteger(expected.documentGeneration) ||
    expected.documentGeneration < 0 ||
    !Number.isSafeInteger(expected.serverSequence) ||
    expected.serverSequence < 0 ||
    new Set(expected.dependencyIds).size !== expected.dependencyIds.length ||
    expected.dependencyIds.some((id) => id.length === 0)
  ) {
    throw new CanonicalHandoffError('EXPECTED_HANDOFF_INVALID');
  }
}

function abortError(): DOMException {
  return new DOMException('Canonical handoff aborted', 'AbortError');
}

function linkedAbort(signal: AbortSignal): Readonly<{
  controller: AbortController;
  unlink(): void;
}> {
  const controller = new AbortController();
  const abort = (): void => controller.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  return Object.freeze({
    controller,
    unlink: () => signal.removeEventListener('abort', abort),
  });
}

function receiptForTransaction(
  receipt: DesignAgentCommitReceiptV1 | null,
  expected: CanonicalHandoffExpectedV2,
): boolean {
  return (
    receipt !== null &&
    receipt.runId === expected.runId &&
    receipt.transactionId === expected.transactionId
  );
}

function exactReceipt(
  receipt: DesignAgentCommitReceiptV1,
  expected: CanonicalHandoffExpectedV2,
): boolean {
  return (
    receiptForTransaction(receipt, expected) &&
    receipt.receiptHash === expected.receiptHash &&
    receipt.patchHash === expected.patchHash &&
    receipt.committedRevision === expected.committedRevision
  );
}

type HeadClassification = 'WAITING' | 'BASE' | 'COMMITTED' | 'STALE';

function classifyHead(
  workspaceHead: WorkspaceHeadStore,
  expected: CanonicalHandoffExpectedV2,
): HeadClassification {
  const snapshot = workspaceHead.getSnapshot();
  if (snapshot.documentId !== expected.documentId) return 'STALE';
  if (
    snapshot.generation === null ||
    snapshot.serverSequence === null ||
    snapshot.stateHash === null
  ) {
    return 'WAITING';
  }
  if (snapshot.generation !== expected.documentGeneration) return 'STALE';
  if (
    snapshot.serverSequence === expected.fences.baseDocumentVersion &&
    snapshot.stateHash === expected.fences.baseDocumentHash
  ) {
    return 'BASE';
  }
  if (
    snapshot.serverSequence === expected.serverSequence &&
    snapshot.stateHash === expected.stateHash
  ) {
    if (
      snapshot.lastDesignAgentReceipt !== null &&
      exactReceipt(snapshot.lastDesignAgentReceipt, expected)
    ) {
      return 'COMMITTED';
    }
    // The dedicated receipt-mismatch watcher owns a same-transaction tamper.
    // Do not let the more general stale-head race downgrade it to a rebase.
    if (receiptForTransaction(snapshot.lastDesignAgentReceipt, expected)) {
      return 'WAITING';
    }
  }
  return 'STALE';
}

function observedHead(
  workspaceHead: WorkspaceHeadStore,
  expected: CanonicalHandoffExpectedV2,
): Readonly<{ version: number; hash: string }> {
  const snapshot = workspaceHead.getSnapshot();
  return Object.freeze({
    version: snapshot.serverSequence ?? expected.fences.baseDocumentVersion,
    hash: snapshot.stateHash ?? expected.fences.baseDocumentHash,
  });
}

function waitForReceiptMismatch(
  workspaceHead: WorkspaceHeadStore,
  expected: CanonicalHandoffExpectedV2,
  signal: AbortSignal,
): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    const inspect = (): void => {
      const receipt = workspaceHead.getSnapshot().lastDesignAgentReceipt;
      if (receipt === null || !receiptForTransaction(receipt, expected)) return;
      if (exactReceipt(receipt, expected)) return;
      cleanup();
      reject(new CanonicalHandoffError('RECEIPT_MISMATCH'));
    };
    const aborted = (): void => {
      cleanup();
      reject(abortError());
    };
    const unsubscribe = workspaceHead.subscribe(inspect);
    const cleanup = (): void => {
      unsubscribe();
      signal.removeEventListener('abort', aborted);
    };
    signal.addEventListener('abort', aborted, { once: true });
    inspect();
  });
}

function waitForExactReceipt(
  workspaceHead: WorkspaceHeadStore,
  expected: CanonicalHandoffExpectedV2,
  signal: AbortSignal,
): Promise<DesignAgentCommitReceiptV1> {
  return Promise.race([
    workspaceHead.waitForDesignAgentReceipt(
      {
        runId: expected.runId,
        transactionId: expected.transactionId,
        committedRevision: expected.committedRevision,
      },
      signal,
    ),
    waitForReceiptMismatch(workspaceHead, expected, signal),
  ]).then((receipt) => {
    if (!exactReceipt(receipt, expected)) {
      throw new CanonicalHandoffError('RECEIPT_MISMATCH');
    }
    return receipt;
  });
}

function rendererMatches(
  renderer: CanonicalRendererStoreV2,
  expected: CanonicalHandoffExpectedV2,
): boolean {
  const snapshot = renderer.getSnapshot();
  return (
    (!renderer.requiresLogicalPageId || expected.logicalPageId !== undefined) &&
    snapshot.documentId === expected.documentId &&
    (expected.logicalPageId === undefined ||
      snapshot.logicalPageId === expected.logicalPageId) &&
    snapshot.generation === expected.documentGeneration &&
    snapshot.serverSequence === expected.serverSequence &&
    snapshot.stateHash === expected.stateHash &&
    snapshot.committedRevision === expected.committedRevision
  );
}

function waitForRenderer(
  renderer: CanonicalRendererStoreV2,
  expected: CanonicalHandoffExpectedV2,
  signal: AbortSignal,
): Promise<void> {
  if (rendererMatches(renderer, expected)) return Promise.resolve();
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<void>((resolve, reject) => {
    const inspect = (): void => {
      if (!rendererMatches(renderer, expected)) return;
      cleanup();
      resolve();
    };
    const aborted = (): void => {
      cleanup();
      reject(abortError());
    };
    const unsubscribe = renderer.subscribe(inspect);
    const cleanup = (): void => {
      unsubscribe();
      signal.removeEventListener('abort', aborted);
    };
    signal.addEventListener('abort', aborted, { once: true });
    inspect();
  });
}

function waitForStaleDependency(
  workspaceHead: WorkspaceHeadStore,
  runFences: CanonicalRunFenceStoreV2,
  expected: CanonicalHandoffExpectedV2,
  signal: AbortSignal,
): Promise<'STALE_HEAD' | 'STALE_FENCE'> {
  return new Promise<'STALE_HEAD' | 'STALE_FENCE'>((resolve, reject) => {
    const inspect = (): void => {
      if (signal.aborted) return;
      const fencesChanged = !exactFences(
        runFences.getSnapshot(),
        expected.fences,
      );
      const staleHead = classifyHead(workspaceHead, expected) === 'STALE';
      if (!fencesChanged && !staleHead) return;
      cleanup();
      resolve(staleHead ? 'STALE_HEAD' : 'STALE_FENCE');
    };
    const aborted = (): void => {
      cleanup();
      reject(abortError());
    };
    const unsubscribeHead = workspaceHead.subscribe(inspect);
    const unsubscribeFences = runFences.subscribe(inspect);
    const cleanup = (): void => {
      unsubscribeHead();
      unsubscribeFences();
      signal.removeEventListener('abort', aborted);
    };
    signal.addEventListener('abort', aborted, { once: true });
    inspect();
  });
}

function waitForAbort(signal: AbortSignal): Promise<never> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(abortError()), {
      once: true,
    });
  });
}

export function createCanonicalHandoff(
  input: Readonly<{
    workspaceHead: WorkspaceHeadStore;
    renderer: CanonicalRendererStoreV2;
    runFences: CanonicalRunFenceStoreV2;
    overlay: Readonly<{
      markLastGoodStale(): void;
      clearAfterCanonicalHandoff(
        expected: Readonly<{
          runId: string;
          checkpointId: string;
          checkpointHash: string;
        }>,
      ): boolean;
    }>;
    sendCanonicalDependencyChanged(
      intent: CanonicalDependencyChangedIntentV2,
    ): Promise<void>;
    reconcile(expected: CanonicalHandoffExpectedV2): Promise<void>;
    timer?: CanonicalHandoffTimerV2;
    timeoutMs: number;
  }>,
): CanonicalHandoffV2 {
  if (!Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) {
    throw new CanonicalHandoffError('EXPECTED_HANDOFF_INVALID');
  }
  const timer = input.timer ?? defaultTimer;

  const stale = async (
    expected: CanonicalHandoffExpectedV2,
    reason: 'HEAD' | 'FENCE',
  ): Promise<CanonicalHandoffResultV2> => {
    input.overlay.markLastGoodStale();
    if (reason === 'HEAD') {
      const observed = observedHead(input.workspaceHead, expected);
      await input.sendCanonicalDependencyChanged({
        kind: 'CANONICAL_DEPENDENCY_CHANGED',
        runId: expected.runId,
        observedDocumentVersion: observed.version,
        observedDocumentHash: observed.hash,
        changedDependencyIds: Object.freeze([...expected.dependencyIds]),
        fences: expected.fences,
      });
    }
    return Object.freeze({
      kind: 'STALE_DEPENDENCY',
      transactionId: expected.transactionId,
    });
  };

  return Object.freeze({
    subscribe: (listener: () => void) => input.renderer.subscribe(listener),
    async wait(
      expectedInput: CanonicalHandoffExpectedInputV2,
      signal: AbortSignal,
    ) {
      const expected = buildCanonicalHandoffExpected(expectedInput);
      validateExpected(expected);
      if (signal.aborted) throw abortError();
      if (!exactFences(input.runFences.getSnapshot(), expected.fences)) {
        return stale(expected, 'FENCE');
      }
      if (classifyHead(input.workspaceHead, expected) === 'STALE') {
        return stale(expected, 'HEAD');
      }

      const linked = linkedAbort(signal);
      let cancelTimer = () => {};
      const timeout = new Promise<'TIMEOUT'>((resolve) => {
        cancelTimer = timer.schedule(() => resolve('TIMEOUT'), input.timeoutMs);
      });
      const synchronized = (async (): Promise<
        'SYNCHRONIZED' | 'STALE_HEAD' | 'STALE_FENCE'
      > => {
        await waitForExactReceipt(
          input.workspaceHead,
          expected,
          linked.controller.signal,
        );
        const head = input.workspaceHead.requireAuthoritativeHead();
        if (
          head.serverSequence !== expected.serverSequence ||
          head.stateHash !== expected.stateHash
        ) {
          return 'STALE_HEAD';
        }
        await waitForRenderer(
          input.renderer,
          expected,
          linked.controller.signal,
        );
        if (!exactFences(input.runFences.getSnapshot(), expected.fences))
          return 'STALE_FENCE';
        if (classifyHead(input.workspaceHead, expected) !== 'COMMITTED')
          return 'STALE_HEAD';
        return 'SYNCHRONIZED';
      })();

      try {
        const result = await Promise.race([
          synchronized,
          waitForStaleDependency(
            input.workspaceHead,
            input.runFences,
            expected,
            linked.controller.signal,
          ),
          timeout,
          waitForAbort(linked.controller.signal),
        ]);
        if (result === 'TIMEOUT') {
          linked.controller.abort('canonical handoff timeout');
          await input.reconcile(expected);
          return Object.freeze({
            kind: 'COMMITTED_SYNCING',
            transactionId: expected.transactionId,
          });
        }
        if (result === 'STALE_HEAD' || result === 'STALE_FENCE') {
          linked.controller.abort('canonical dependency changed');
          return stale(expected, result === 'STALE_HEAD' ? 'HEAD' : 'FENCE');
        }
        const cleared = input.overlay.clearAfterCanonicalHandoff({
          runId: expected.runId,
          checkpointId: expected.checkpointId,
          checkpointHash: expected.checkpointHash,
        });
        if (!cleared) {
          throw new CanonicalHandoffError('OVERLAY_IDENTITY_MISMATCH');
        }
        return Object.freeze({
          kind: 'HANDED_OFF',
          transactionId: expected.transactionId,
        });
      } catch (error) {
        if (error instanceof CanonicalHandoffError) throw error;
        if (signal.aborted) throw abortError();
        throw error;
      } finally {
        cancelTimer();
        linked.controller.abort('canonical handoff settled');
        linked.unlink();
      }
    },
  });
}
