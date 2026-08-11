import { canonicalJsonByteLength, hashCanonicalJsonValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import {
  POST_INSERT_EDIT_BATCH_CONTRACT_DESCRIPTOR,
  POST_INSERT_EDIT_BATCH_CONTRACT_HASH,
  POST_INSERT_EDIT_CAPTURE_LIMITS,
  PostInsertEditContractError,
  hashPostInsertEditBatch,
  parsePostInsertEditBatch,
  type PostInsertEditBatchV1,
} from '../../../src/operations/candidate/postInsertEditContract';

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const BATCH_DOMAIN = 'post-insert-edit-batch-v1';

function validBatch(
  overrides: Partial<PostInsertEditBatchV1> = {},
): PostInsertEditBatchV1 {
  const body = {
    schemaVersion: 1 as const,
    captureContractHash: POST_INSERT_EDIT_BATCH_CONTRACT_HASH,
    capturePolicyHash: DIGEST_A,
    sessionId: 'session-1',
    runId: 'run-1',
    decisionHash: DIGEST_A,
    receiptHash: DIGEST_B,
    createdRootNodeIdsHash: DIGEST_A,
    sequence: 0,
    transactionCount: 1,
    sourceCounts: { direct: 1, undo: 0, redo: 0 },
    nodeCounts: { added: 0, removed: 0, movedOrReparented: 0, changed: 1 },
    categoryCounts: {
      content: 0,
      geometry: 1,
      layout: 0,
      style: 0,
      component: 0,
      variable: 0,
      metadata: 0,
    },
    privacyProjectionBeforeHash: DIGEST_A,
    privacyProjectionAfterHash: DIGEST_B,
    startedElapsedMs: 0,
    endedElapsedMs: 10,
    truncated: false,
    droppedTransactionCount: 0,
    stopReason: null,
    ...overrides,
  };
  return {
    ...body,
    batchHash: hashCanonicalJsonValue({ domain: BATCH_DOMAIN, value: body }),
  };
}

describe('post-insert edit batch contract', () => {
  it('pins the exact content-free descriptor and limits used by the independent recorder', () => {
    expect(POST_INSERT_EDIT_CAPTURE_LIMITS).toEqual({
      maxAttributedNodes: 10_000,
      maxTransactions: 1_024,
      maxBatches: 64,
      transactionsPerBatch: 16,
      maxDurationMs: 30 * 60 * 1_000,
      maxBatchBytes: 64 * 1_024,
    });
    expect(POST_INSERT_EDIT_BATCH_CONTRACT_DESCRIPTOR).toEqual({
      schemaVersion: 1,
      categories: [
        'content',
        'geometry',
        'layout',
        'style',
        'component',
        'variable',
        'metadata',
      ],
      sources: ['direct', 'undo', 'redo'],
      stopReasons: [
        'explicit-close',
        'aborted',
        'workspace-destroyed',
        'root-deleted',
        'attributed-node-limit',
        'transaction-limit',
        'batch-limit',
        'duration-limit',
        'batch-byte-limit',
        'delivery-overflow',
        'invalid-clock',
        'internal-error',
      ],
      limits: POST_INSERT_EDIT_CAPTURE_LIMITS,
      fields: [
        'schemaVersion',
        'captureContractHash',
        'capturePolicyHash',
        'sessionId',
        'runId',
        'decisionHash',
        'receiptHash',
        'createdRootNodeIdsHash',
        'sequence',
        'transactionCount',
        'sourceCounts',
        'nodeCounts',
        'categoryCounts',
        'privacyProjectionBeforeHash',
        'privacyProjectionAfterHash',
        'startedElapsedMs',
        'endedElapsedMs',
        'truncated',
        'droppedTransactionCount',
        'stopReason',
        'batchHash',
      ],
    });
    expect(POST_INSERT_EDIT_BATCH_CONTRACT_HASH).toBe(
      hashCanonicalJsonValue({
        domain: 'post-insert-edit-batch-contract-v1',
        value: POST_INSERT_EDIT_BATCH_CONTRACT_DESCRIPTOR,
      }),
    );
  });

  it('strictly parses, detaches, and deeply freezes a correctly sealed batch', () => {
    const input = validBatch();
    const parsed = parsePostInsertEditBatch(input);

    expect(parsed).toEqual(input);
    expect(parsed).not.toBe(input);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.sourceCounts)).toBe(true);
    expect(Object.isFrozen(parsed.categoryCounts)).toBe(true);
  });

  it('refuses extra content, pick, thesis, order, and raw-node fields recursively', () => {
    for (const forbidden of [
      'text',
      'paint',
      'pick',
      'thesis',
      'presentationOrder',
      'nodes',
    ]) {
      const batch = validBatch() as PostInsertEditBatchV1 &
        Record<string, unknown>;
      batch[forbidden] = `sentinel-${forbidden}`;
      expect(() => parsePostInsertEditBatch(batch), forbidden).toThrow(
        /invalid post-insert edit batch/i,
      );
      expect(() => hashPostInsertEditBatch(batch), forbidden).toThrow(
        /invalid post-insert edit batch/i,
      );
    }
    const nested = validBatch();
    (nested.sourceCounts as Record<string, number>).pick = 1;
    expect(() => parsePostInsertEditBatch(nested)).toThrow(
      /invalid post-insert edit batch/i,
    );
  });

  it('refuses a forged body hash and a drifted contract hash', () => {
    expect(() =>
      parsePostInsertEditBatch({ ...validBatch(), batchHash: DIGEST_A }),
    ).toThrow(/batch hash mismatch/i);
    expect(() =>
      parsePostInsertEditBatch(validBatch({ captureContractHash: DIGEST_B })),
    ).toThrow(/contract hash mismatch/i);
  });

  it('enforces count sums, elapsed ordering, enum closure, and exact boundaries', () => {
    const invalids: unknown[] = [
      validBatch({ transactionCount: 0 }),
      validBatch({ sourceCounts: { direct: 0, undo: 0, redo: 0 } }),
      validBatch({
        transactionCount: 17,
        sourceCounts: { direct: 17, undo: 0, redo: 0 },
      }),
      validBatch({
        transactionCount: 1_025,
        sourceCounts: { direct: 1_025, undo: 0, redo: 0 },
      }),
      validBatch({ startedElapsedMs: 11, endedElapsedMs: 10 }),
      validBatch({ endedElapsedMs: 30 * 60 * 1_000 + 1 }),
      validBatch({ stopReason: 'not-closed' as never }),
      validBatch({ truncated: true }),
      validBatch({ truncated: false, stopReason: 'explicit-close' }),
    ];
    for (const input of invalids) {
      expect(() => parsePostInsertEditBatch(input)).toThrow(
        /invalid post-insert edit batch/i,
      );
    }

    expect(() =>
      parsePostInsertEditBatch(
        validBatch({
          transactionCount: 16,
          sourceCounts: { direct: 16, undo: 0, redo: 0 },
          endedElapsedMs: 30 * 60 * 1_000,
        }),
      ),
    ).not.toThrow();
  });

  it('accepts an exact 10,000-node summary from one attributed transaction', () => {
    expect(() =>
      parsePostInsertEditBatch(
        validBatch({
          nodeCounts: {
            added: 0,
            removed: 0,
            movedOrReparented: 0,
            changed: POST_INSERT_EDIT_CAPTURE_LIMITS.maxAttributedNodes,
          },
          categoryCounts: {
            content: 0,
            geometry: POST_INSERT_EDIT_CAPTURE_LIMITS.maxAttributedNodes,
            layout: 0,
            style: 0,
            component: 0,
            variable: 0,
            metadata: 0,
          },
        }),
      ),
    ).not.toThrow();
  });

  it('hashes only the strict body and refuses canonical bytes above 64 KiB', () => {
    const batch = validBatch();
    expect(hashPostInsertEditBatch(batch)).toBe(batch.batchHash);
    expect(canonicalJsonByteLength(batch)).toBeLessThanOrEqual(
      POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatchBytes,
    );

    const oversized = {
      ...validBatch(),
      sessionId: 's'.repeat(POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatchBytes),
      batchHash: DIGEST_A,
    };
    expect(() => parsePostInsertEditBatch(oversized)).toThrow(
      /byte limit|invalid post-insert edit batch/i,
    );
  });

  it.each([
    ['parser', (input: unknown) => parsePostInsertEditBatch(input)],
    ['hasher', (input: unknown) => hashPostInsertEditBatch(input)],
  ])(
    'remints caller-thrown typed errors at the public %s boundary',
    (_, invoke) => {
      const secret = 'raw-privacy-secret';
      const forged = new PostInsertEditContractError(secret);
      const input = new Proxy(validBatch(), {
        ownKeys() {
          throw forged;
        },
      });

      const error = (() => {
        try {
          invoke(input);
        } catch (cause) {
          return cause;
        }
      })();

      expect(error).toBeInstanceOf(PostInsertEditContractError);
      expect(error).not.toBe(forged);
      expect((error as Error).message).toBe('Invalid post-insert edit batch');
      expect((error as Error).stack).not.toContain(secret);
    },
  );

  it.each([
    ['parser', (input: unknown) => parsePostInsertEditBatch(input)],
    ['hasher', (input: unknown) => hashPostInsertEditBatch(input)],
  ])(
    'contains a hostile cause proxy at the public %s boundary',
    (_, invoke) => {
      const secret = 'RAW_HOSTILE_CAUSE_SECRET';
      const hostileCause = new Proxy(Object.create(null) as object, {
        getPrototypeOf() {
          throw new Error(secret);
        },
      });
      const input = new Proxy(validBatch(), {
        ownKeys() {
          throw hostileCause;
        },
      });

      const error = (() => {
        try {
          invoke(input);
        } catch (cause) {
          return cause;
        }
      })();

      expect(error).toBeInstanceOf(PostInsertEditContractError);
      expect((error as Error).message).toBe('Invalid post-insert edit batch');
      expect((error as Error).message).not.toContain(secret);
      expect((error as Error).stack).not.toContain(secret);
    },
  );
});
