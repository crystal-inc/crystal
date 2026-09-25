import { describe, expect, it, vi } from 'vitest';
import type { RunEventFencesV1 } from '@repo/api-contracts';
import type { DesignAgentCommitReceiptV1 } from '@repo/workspace';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import {
  buildCanonicalHandoffExpected,
  CanonicalHandoffError,
  createCanonicalHandoff,
  type CanonicalHandoffExpectedInputV2,
  type CanonicalHandoffTimerV2,
  type CanonicalRendererSnapshotV2,
  type CanonicalRendererStoreV2,
  type CanonicalRunFenceStoreV2,
} from '@/features/design-agent/checkpoints/canonicalHandoff';
import { digest, fences } from './_eventFixtures';

function receipt(
  override: Partial<DesignAgentCommitReceiptV1> = {},
): DesignAgentCommitReceiptV1 {
  return {
    schemaVersion: 1,
    runId: 'run-1',
    transactionId: 'transaction-1',
    committedRevision: 'yjs-state:revision-12',
    patchHash: digest('a'),
    receiptHash: digest('b'),
    ...override,
  } as unknown as DesignAgentCommitReceiptV1;
}

function expected(
  override: Partial<CanonicalHandoffExpectedInputV2> = {},
): CanonicalHandoffExpectedInputV2 {
  const runFences = fences({
    baseDocumentVersion: 7,
    baseDocumentHash: digest('2'),
    checkpointHash: digest('5'),
    candidateId: 'candidate-1',
    candidateHash: digest('6'),
    authoritativeCommitId: 'commit-1',
    authoritativeCommitHash: digest('c'),
  });
  return {
    runId: 'run-1',
    documentId: 'document-1',
    documentGeneration: 1,
    authoritativeCommit: {
      transactionId: 'transaction-1',
      commitId: 'commit-1',
      resultVersionId: 'version-8',
      canonicalDocumentVersion: 8,
      canonicalDocumentHash: digest('d'),
      persistenceReceiptId: 'persistence-receipt-1',
      authoritativeCommitEventId: 'event-commit-1',
      authoritativeCommitHash: digest('c'),
      receiptHash: digest('b'),
      patchHash: digest('a'),
      committedRevision: 'yjs-state:revision-12',
    },
    checkpointId: 'checkpoint-1',
    checkpointHash: digest('5'),
    dependencyIds: ['root-1', 'font-1'],
    fences: runFences,
    ...override,
  };
}

function createExternalStore<T>(initial: T) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(next: T) {
      snapshot = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function setup() {
  const authority = createWorkspaceHeadController('document-1');
  const rendererStore = createExternalStore<CanonicalRendererSnapshotV2>({
    documentId: 'document-1',
    generation: null,
    serverSequence: null,
    stateHash: null,
    committedRevision: null,
  });
  const fenceStore = createExternalStore<RunEventFencesV1>(expected().fences);
  const renderer: CanonicalRendererStoreV2 = rendererStore;
  const runFences: CanonicalRunFenceStoreV2 = fenceStore;
  const timers: Array<() => void> = [];
  const timer: CanonicalHandoffTimerV2 = {
    schedule: vi.fn((callback) => {
      timers.push(callback);
      return () => {
        const index = timers.indexOf(callback);
        if (index >= 0) timers.splice(index, 1);
      };
    }),
  };
  const overlay = {
    markLastGoodStale: vi.fn(),
    clearAfterCanonicalHandoff: vi.fn(() => true),
  };
  const sendCanonicalDependencyChanged = vi.fn(async () => {});
  const reconcile = vi.fn(async () => {});
  const handoff = createCanonicalHandoff({
    workspaceHead: authority.store,
    renderer,
    runFences,
    overlay,
    sendCanonicalDependencyChanged,
    reconcile,
    timer,
    timeoutMs: 5_000,
  });
  return {
    authority,
    rendererStore,
    fenceStore,
    timers,
    overlay,
    sendCanonicalDependencyChanged,
    reconcile,
    handoff,
  };
}

function publishBase(
  authority: ReturnType<typeof createWorkspaceHeadController>,
): void {
  authority.publishApplied({
    generation: 1,
    serverSequence: 7,
    stateHash: digest('2'),
    lastDesignAgentReceipt: null,
  });
}

describe('authoritative canonical handoff', () => {
  it('builds the canonical target from the exact authoritative commit observation', () => {
    const runFences = expected().fences;

    expect(
      buildCanonicalHandoffExpected({
        runId: 'run-1',
        documentId: 'document-1',
        documentGeneration: 1,
        authoritativeCommit: {
          transactionId: 'transaction-observed',
          commitId: 'commit-1',
          resultVersionId: 'version-8',
          canonicalDocumentVersion: 18,
          canonicalDocumentHash: digest('e'),
          persistenceReceiptId: 'persistence-receipt-1',
          authoritativeCommitEventId: 'event-commit-1',
          authoritativeCommitHash: digest('c'),
          receiptHash: digest('b'),
          patchHash: digest('a'),
          committedRevision: 'yjs-state:revision-18',
        },
        checkpointId: 'checkpoint-1',
        checkpointHash: digest('5'),
        dependencyIds: ['root-1'],
        fences: runFences,
      }),
    ).toEqual({
      runId: 'run-1',
      documentId: 'document-1',
      documentGeneration: 1,
      transactionId: 'transaction-observed',
      receiptHash: digest('b'),
      patchHash: digest('a'),
      committedRevision: 'yjs-state:revision-18',
      serverSequence: 18,
      stateHash: digest('e'),
      checkpointId: 'checkpoint-1',
      checkpointHash: digest('5'),
      dependencyIds: ['root-1'],
      fences: runFences,
    });
  });

  it('clears only after exact collaboration receipt/head and renderer acknowledgement', async () => {
    const { authority, rendererStore, overlay, handoff } = setup();
    publishBase(authority);
    let settled = false;
    const pending = handoff
      .wait(expected(), new AbortController().signal)
      .then((result) => {
        settled = true;
        return result;
      });

    authority.publishApplied({
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      lastDesignAgentReceipt: receipt(),
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(overlay.clearAfterCanonicalHandoff).not.toHaveBeenCalled();

    rendererStore.publish({
      documentId: 'document-1',
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      committedRevision: 'yjs-state:revision-12',
    });

    await expect(pending).resolves.toMatchObject({
      kind: 'HANDED_OFF',
      transactionId: 'transaction-1',
    });
    expect(overlay.clearAfterCanonicalHandoff).toHaveBeenCalledWith({
      runId: 'run-1',
      checkpointId: 'checkpoint-1',
      checkpointHash: digest('5'),
    });
  });

  it('requires the canonical target page even when another page presented the same document head', async () => {
    const { authority, rendererStore, overlay, handoff } = setup();
    publishBase(authority);
    const input = expected();
    input.authoritativeCommit.logicalPageId = 'target-page';
    let settled = false;
    const pending = handoff
      .wait(input, new AbortController().signal)
      .then((result) => {
        settled = true;
        return result;
      });
    authority.publishApplied({
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      lastDesignAgentReceipt: receipt(),
    });
    const displayed = {
      documentId: 'document-1',
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      committedRevision: 'yjs-state:revision-12',
      logicalPageId: 'other-page',
    };
    rendererStore.publish(displayed);
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(overlay.clearAfterCanonicalHandoff).not.toHaveBeenCalled();
    rendererStore.publish({ ...displayed, logicalPageId: 'target-page' });
    expect(await pending).toMatchObject({ kind: 'HANDED_OFF' });
  });

  it('keeps committed overlay visible and reconciles on renderer timeout', async () => {
    const { authority, timers, overlay, reconcile, handoff } = setup();
    publishBase(authority);
    const pending = handoff.wait(expected(), new AbortController().signal);
    authority.publishApplied({
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      lastDesignAgentReceipt: receipt(),
    });
    await Promise.resolve();
    timers[0]!();

    await expect(pending).resolves.toEqual({
      kind: 'COMMITTED_SYNCING',
      transactionId: 'transaction-1',
    });
    expect(reconcile).toHaveBeenCalledWith(
      expect.objectContaining({ transactionId: 'transaction-1' }),
    );
    expect(overlay.clearAfterCanonicalHandoff).not.toHaveBeenCalled();
  });

  it('fails closed on an exact-transaction receipt with a different patch hash', async () => {
    const { authority, overlay, handoff } = setup();
    publishBase(authority);
    const pending = handoff.wait(expected(), new AbortController().signal);
    authority.publishApplied({
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      lastDesignAgentReceipt: receipt({ patchHash: digest('0') }),
    });

    await expect(pending).rejects.toMatchObject({
      code: 'RECEIPT_MISMATCH',
    } satisfies Partial<CanonicalHandoffError>);
    expect(overlay.clearAfterCanonicalHandoff).not.toHaveBeenCalled();
  });

  it('fails closed when transaction, patch, and revision match but the authoritative receipt hash differs', async () => {
    const { authority, overlay, handoff } = setup();
    publishBase(authority);
    const pending = handoff.wait(expected(), new AbortController().signal);
    authority.publishApplied({
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      lastDesignAgentReceipt: receipt({ receiptHash: digest('0') }),
    });

    await expect(pending).rejects.toMatchObject({
      code: 'RECEIPT_MISMATCH',
    } satisfies Partial<CanonicalHandoffError>);
    expect(overlay.clearAfterCanonicalHandoff).not.toHaveBeenCalled();
  });

  it('rejects a stale canonical head and emits the fence-bound dependency command', async () => {
    const { authority, overlay, sendCanonicalDependencyChanged, handoff } =
      setup();
    authority.publishApplied({
      generation: 1,
      serverSequence: 9,
      stateHash: digest('e'),
      lastDesignAgentReceipt: null,
    });

    await expect(
      handoff.wait(expected(), new AbortController().signal),
    ).resolves.toEqual({
      kind: 'STALE_DEPENDENCY',
      transactionId: 'transaction-1',
    });
    expect(overlay.markLastGoodStale).toHaveBeenCalledTimes(1);
    expect(sendCanonicalDependencyChanged).toHaveBeenCalledWith({
      kind: 'CANONICAL_DEPENDENCY_CHANGED',
      runId: 'run-1',
      observedDocumentVersion: 9,
      observedDocumentHash: digest('e'),
      changedDependencyIds: ['root-1', 'font-1'],
      fences: expected().fences,
    });
    expect(overlay.clearAfterCanonicalHandoff).not.toHaveBeenCalled();
  });

  it('stops a pending handoff when the complete run fence bundle changes', async () => {
    const {
      authority,
      fenceStore,
      overlay,
      sendCanonicalDependencyChanged,
      handoff,
    } = setup();
    publishBase(authority);
    const pending = handoff.wait(expected(), new AbortController().signal);
    const changed: RunEventFencesV1 = {
      ...expected().fences,
      cancelEpoch: expected().fences.cancelEpoch + 1,
    };
    fenceStore.publish(changed);

    await expect(pending).resolves.toEqual({
      kind: 'STALE_DEPENDENCY',
      transactionId: 'transaction-1',
    });
    expect(overlay.markLastGoodStale).toHaveBeenCalledTimes(1);
    expect(sendCanonicalDependencyChanged).not.toHaveBeenCalled();
  });

  it('treats op-log stateHash and Yjs committedRevision as independent exact fences', async () => {
    const { authority, rendererStore, handoff } = setup();
    publishBase(authority);
    const pending = handoff.wait(expected(), new AbortController().signal);
    authority.publishApplied({
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      lastDesignAgentReceipt: receipt({
        committedRevision: 'yjs-state:revision-12',
      }),
    });
    rendererStore.publish({
      documentId: 'document-1',
      generation: 1,
      serverSequence: 8,
      stateHash: digest('d'),
      committedRevision: 'yjs-state:revision-12',
    });

    await expect(pending).resolves.toMatchObject({ kind: 'HANDED_OFF' });
    expect(digest('d')).not.toBe('yjs-state:revision-12');
  });
});

it('keeps observing an immutable commit when the terminal outcome fence arrives', async () => {
  const context = setup();
  publishBase(context.authority);
  const pending = context.handoff.wait(
    expected(),
    new AbortController().signal,
  );
  context.fenceStore.publish({
    ...expected().fences,
    outcomeId: 'outcome-1',
    outcomeHash: digest('8'),
  });
  context.authority.publishApplied({
    generation: 1,
    serverSequence: 8,
    stateHash: digest('d'),
    lastDesignAgentReceipt: receipt(),
  });
  context.rendererStore.publish({
    documentId: 'document-1',
    generation: 1,
    serverSequence: 8,
    stateHash: digest('d'),
    committedRevision: 'yjs-state:revision-12',
  });
  await expect(pending).resolves.toEqual({
    kind: 'HANDED_OFF',
    transactionId: 'transaction-1',
  });
  expect(context.overlay.markLastGoodStale).not.toHaveBeenCalled();
  expect(context.overlay.clearAfterCanonicalHandoff).toHaveBeenCalledOnce();
});

it('ignores an already queued fence callback after its owner is disposed', async () => {
  const context = setup();
  publishBase(context.authority);
  const controller = new AbortController();
  context.fenceStore.subscribe(() => controller.abort());
  const pending = context.handoff
    .wait(expected(), controller.signal)
    .catch((error: unknown) => error);
  context.fenceStore.getSnapshot = () => {
    throw new Error('run attachment released');
  };
  expect(() => context.fenceStore.publish(expected().fences)).not.toThrow();
  expect(await pending).toMatchObject({ name: 'AbortError' });
});
