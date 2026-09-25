import { describe, expect, it, vi } from 'vitest';
import type { DesignAgentCommitReceiptV1 } from '@repo/workspace';
import {
  WorkspaceHeadUnavailableError,
  createWorkspaceHeadController,
} from '@/features/editor/core/workspace/workspaceHead';

const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

function receipt(
  runId: string,
  transactionId: string,
  committedRevision: string,
): DesignAgentCommitReceiptV1 {
  return {
    runId,
    transactionId,
    committedRevision,
    receiptHash: digest('c'),
  } as unknown as DesignAgentCommitReceiptV1;
}

describe('workspace authoritative head store', () => {
  it('does not manufacture authority from the local IndexedDB document', () => {
    const { store } = createWorkspaceHeadController('document-1');

    expect(store.getSnapshot()).toEqual({
      documentId: 'document-1',
      generation: null,
      serverSequence: null,
      stateHash: null,
      connectivity: 'connecting',
      syncFailure: null,
      lastDesignAgentReceipt: null,
    });
    expect(() => store.requireAuthoritativeHead()).toThrow(
      WorkspaceHeadUnavailableError,
    );
  });

  it('publishes one coherent verified snapshot after the document update is applied', () => {
    const { store, publishApplied } =
      createWorkspaceHeadController('document-1');
    const listener = vi.fn();
    store.subscribe(listener);
    const observedReceipt = receipt('run-1', 'transaction-1', 'revision-2');

    publishApplied({
      generation: 4,
      serverSequence: 12,
      stateHash: digest('a'),
      lastDesignAgentReceipt: observedReceipt,
    });

    expect(store.getSnapshot()).toEqual({
      documentId: 'document-1',
      generation: 4,
      serverSequence: 12,
      stateHash: digest('a'),
      connectivity: 'online',
      syncFailure: null,
      lastDesignAgentReceipt: observedReceipt,
    });
    expect(store.requireAuthoritativeHead()).toEqual({
      serverSequence: 12,
      stateHash: digest('a'),
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reports degraded sync until the next applied head returns it online', () => {
    const { store, setConnectivity, publishApplied } =
      createWorkspaceHeadController('document-1');
    const authority = {
      generation: 1,
      serverSequence: 1,
      stateHash: digest('a'),
      lastDesignAgentReceipt: null,
    };
    publishApplied(authority);
    const listener = vi.fn();
    store.subscribe(listener);
    setConnectivity('degraded');
    expect(store.getSnapshot().connectivity).toBe('degraded');
    publishApplied(authority);
    expect(store.getSnapshot().connectivity).toBe('online');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('records an ended session while revoked', () => {
    const { store, setConnectivity } =
      createWorkspaceHeadController('document-1');
    setConnectivity('revoked', 'session-ended');
    expect(store.getSnapshot()).toMatchObject({
      connectivity: 'revoked',
      syncFailure: 'session-ended',
    });
    setConnectivity('revoked');
    expect(store.getSnapshot().syncFailure).toBeNull();
  });

  it('records why sync stopped only while failed', () => {
    const { store, setConnectivity, publishApplied } =
      createWorkspaceHeadController('document-1');
    const listener = vi.fn();
    store.subscribe(listener);
    setConnectivity('failed', 'document-integrity');
    expect(store.getSnapshot()).toMatchObject({
      connectivity: 'failed',
      syncFailure: 'document-integrity',
    });
    setConnectivity('failed');
    expect(store.getSnapshot().syncFailure).toBeNull();
    setConnectivity('failed', 'document-integrity');
    setConnectivity('reconnecting', 'document-integrity');
    expect(store.getSnapshot()).toMatchObject({
      connectivity: 'reconnecting',
      syncFailure: null,
    });
    setConnectivity('failed', 'document-integrity');
    publishApplied({
      generation: 1,
      serverSequence: 1,
      stateHash: digest('a'),
      lastDesignAgentReceipt: null,
    });
    expect(store.getSnapshot()).toMatchObject({
      connectivity: 'online',
      syncFailure: null,
    });
    expect(listener).toHaveBeenCalledTimes(6);
  });

  it('waits for the exact run/transaction/revision receipt and supports abort', async () => {
    const { store, publishApplied } =
      createWorkspaceHeadController('document-1');
    const matching = receipt('run-1', 'transaction-2', 'revision-3');
    const pending = store.waitForDesignAgentReceipt(
      {
        runId: 'run-1',
        transactionId: 'transaction-2',
        committedRevision: 'revision-3',
      },
      new AbortController().signal,
    );

    publishApplied({
      generation: 1,
      serverSequence: 1,
      stateHash: digest('a'),
      lastDesignAgentReceipt: receipt(
        'run-1',
        'different-transaction',
        'revision-3',
      ),
    });
    publishApplied({
      generation: 1,
      serverSequence: 2,
      stateHash: digest('b'),
      lastDesignAgentReceipt: matching,
    });
    await expect(pending).resolves.toBe(matching);

    const abort = new AbortController();
    const aborted = store.waitForDesignAgentReceipt(
      { runId: 'never' },
      abort.signal,
    );
    abort.abort('route disposed');
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects generation changes and non-monotonic or conflicting authority', () => {
    const { publishApplied } = createWorkspaceHeadController('document-1');
    expect(() =>
      publishApplied({
        generation: 3,
        serverSequence: 7,
        stateHash: 'not-a-digest',
        lastDesignAgentReceipt: null,
      }),
    ).toThrow(/hash/i);
    publishApplied({
      generation: 3,
      serverSequence: 7,
      stateHash: digest('a'),
      lastDesignAgentReceipt: null,
    });

    expect(() =>
      publishApplied({
        generation: 4,
        serverSequence: 8,
        stateHash: digest('b'),
        lastDesignAgentReceipt: null,
      }),
    ).toThrow(/generation/i);
    expect(() =>
      publishApplied({
        generation: 3,
        serverSequence: 6,
        stateHash: digest('b'),
        lastDesignAgentReceipt: null,
      }),
    ).toThrow(/sequence/i);
    expect(() =>
      publishApplied({
        generation: 3,
        serverSequence: 7,
        stateHash: digest('b'),
        lastDesignAgentReceipt: null,
      }),
    ).toThrow(/hash/i);
  });

  it('changes connectivity without erasing the last verified authority', () => {
    const { store, publishApplied, setConnectivity } =
      createWorkspaceHeadController('document-1');
    publishApplied({
      generation: 1,
      serverSequence: 2,
      stateHash: digest('a'),
      lastDesignAgentReceipt: null,
    });

    setConnectivity('reconnecting');

    expect(store.getSnapshot()).toMatchObject({
      generation: 1,
      serverSequence: 2,
      stateHash: digest('a'),
      connectivity: 'reconnecting',
    });
  });
});
