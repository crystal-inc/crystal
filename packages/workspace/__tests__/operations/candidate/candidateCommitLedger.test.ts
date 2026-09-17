import { createTestNode as createNode } from '@repo/engine/testing';
import { canonicalJsonStringify } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CANDIDATE_COMMITS } from '../../../src/doc/workspaceRoots';
import {
  CandidateCommitLedgerError,
  candidateCommitLedgerFor,
  hashCandidateCommitIdempotencyKey,
} from '../../../src/operations/candidate/candidateCommitLedger';
import {
  hashCandidateCommitReceipt,
  type CandidateCommitReceiptV1,
} from '../../../src/operations/candidate';
import { WorkspaceTesting } from '../../../src/testing';
import { EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN } from '../../../src/doc/WorkspacePage';

const SHA_A = `sha256:${'a'.repeat(64)}`;
const SHA_B = `sha256:${'b'.repeat(64)}`;
const SHA_C = `sha256:${'c'.repeat(64)}`;

function receipt(
  commitIdempotencyKey = 'idempotency-1',
  overrides: Partial<CandidateCommitReceiptV1> = {},
): CandidateCommitReceiptV1 {
  return {
    commitId: `commit-${commitIdempotencyKey}`,
    commitIdempotencyKey,
    capabilityHash: SHA_A,
    decisionHash: SHA_B,
    operationHash: SHA_A,
    placementOperationHash: SHA_B,
    copyRiskDecisionHash: SHA_C,
    disciplinePolicyHash: SHA_A,
    previousSnapshotHash: SHA_B,
    committedSnapshotHash: SHA_C,
    createdRootNodeIds: ['candidate-root'],
    touchedParentNodeIds: [],
    undoGroupId: 'action-1',
    ...overrides,
  };
}

function ledgerMaps(
  workspace: Awaited<ReturnType<typeof WorkspaceTesting.open>>,
) {
  const root = workspace.ydoc.getMap<unknown>(CANDIDATE_COMMITS);
  return {
    root,
    receipts: root.get('receipts') as Y.Map<string>,
    nonces: root.get('nonces') as Y.Map<string>,
  };
}

describe('candidate commit ledger', () => {
  it('binds an additive known empty root for fresh v1 workspaces', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-fresh',
    });
    try {
      const root = workspace.ydoc.getMap<unknown>(CANDIDATE_COMMITS);
      expect(root).toBeInstanceOf(Y.Map);
      expect(root.size).toBe(0);
      expect(
        candidateCommitLedgerFor(workspace).readReceipt('missing'),
      ).toBeNull();
    } finally {
      await workspace.destroy();
    }
  });

  it('opens a hydrated v1 update created before the optional root has content', async () => {
    const source = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-old-update',
    });
    try {
      const update = Y.encodeStateAsUpdate(source.ydoc);
      const hydrated = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'commit-ledger-old-update' },
        update,
      );
      try {
        expect(hydrated.ydoc.share.get(CANDIDATE_COMMITS)).toBeInstanceOf(
          Y.Map,
        );
        expect(
          candidateCommitLedgerFor(hydrated).readReceipt('missing'),
        ).toBeNull();
      } finally {
        await hydrated.destroy();
      }
    } finally {
      await source.destroy();
    }
  });

  it('stores scene and receipt in one update while Undo and Redo affect only the scene', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-undo',
    });
    try {
      const page = workspace.getPages()[0]!;
      const ledger = candidateCommitLedgerFor(workspace);
      const storedReceipt = receipt();
      // Consume the page-local onboarding marker before measuring the commit.
      // The production candidate writer performs this cleanup inside its own
      // outer transaction; this ledger unit test isolates only scene+receipt.
      const existing = createNode('rect');
      existing.id = 'existing-root';
      page.sceneGraph.addNode(existing);
      let updates = 0;
      const onUpdate = (_update: Uint8Array, origin: unknown) => {
        if (origin === EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN) return;
        updates += 1;
      };
      workspace.ydoc.on('update', onUpdate);

      await workspace.atomic('Apply AI design', () => {
        workspace.ydoc.transact(() => {
          const node = createNode('rect');
          node.id = 'candidate-root';
          page.sceneGraph.addNode(node);
          ledger.writeSuccess({ receipt: storedReceipt, nonceHash: SHA_C });
        }, workspace);
      });
      workspace.ydoc.off('update', onUpdate);

      expect(updates).toBe(1);
      expect(ledgerMaps(workspace).root.get('schemaVersion')).toBe(2);
      expect(page.sceneGraph.getNode('candidate-root')).toBeDefined();
      expect(ledger.readReceipt('idempotency-1')).toEqual(storedReceipt);
      expect(ledger.readNonce(SHA_C)).toBe(
        hashCandidateCommitIdempotencyKey('idempotency-1'),
      );

      await workspace.undo.undoAsync();
      expect(page.sceneGraph.getNode('candidate-root')).toBeUndefined();
      expect(ledger.readReceipt('idempotency-1')).toEqual(storedReceipt);
      expect(ledger.readNonce(SHA_C)).not.toBeNull();

      await workspace.undo.redoAsync();
      expect(page.sceneGraph.getNode('candidate-root')).toBeDefined();
      expect(ledger.readReceipt('idempotency-1')).toEqual(storedReceipt);
    } finally {
      await workspace.destroy();
    }
  });

  it('persists a canonical receipt and exact replay across Yjs hydration', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-hydration',
    });
    try {
      const storedReceipt = receipt('hydrate-key');
      workspace.ydoc.transact(() => {
        candidateCommitLedgerFor(workspace).writeSuccess({
          receipt: storedReceipt,
          nonceHash: SHA_C,
        });
      }, workspace);
      const update = Y.encodeStateAsUpdate(workspace.ydoc);
      const hydrated = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'commit-ledger-hydration' },
        update,
      );
      try {
        const ledger = candidateCommitLedgerFor(hydrated);
        expect(ledger.readReceipt('hydrate-key')).toEqual(storedReceipt);
        expect(ledger.readNonce(SHA_C)).toBe(
          hashCandidateCommitIdempotencyKey('hydrate-key'),
        );
      } finally {
        await hydrated.destroy();
      }
    } finally {
      await workspace.destroy();
    }
  });

  it('hashes raw idempotency keys before using them as Y.Map keys', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-key-hash',
    });
    try {
      const rawKey = 'owner-visible-secret-key';
      const storedReceipt = receipt(rawKey);
      const ledger = candidateCommitLedgerFor(workspace);
      ledger.writeSuccess({ receipt: storedReceipt, nonceHash: SHA_C });
      const { receipts } = ledgerMaps(workspace);

      expect([...receipts.keys()]).toEqual([
        hashCandidateCommitIdempotencyKey(rawKey),
      ]);
      expect([...receipts.keys()]).not.toContain(rawKey);
      expect([...receipts.values()]).toEqual([
        canonicalJsonStringify(storedReceipt),
      ]);
      expect([...ledgerMaps(workspace).nonces.keys()]).not.toContain(SHA_C);
    } finally {
      await workspace.destroy();
    }
  });

  it('checkpoints and restores an initially empty ledger without harming prior entries', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-checkpoint',
    });
    try {
      const ledger = candidateCommitLedgerFor(workspace);
      const emptyCheckpoint = ledger.checkpoint({
        commitIdempotencyKey: 'temporary',
        nonceHash: SHA_A,
      });
      ledger.writeSuccess({ receipt: receipt('temporary'), nonceHash: SHA_A });
      ledger.restore(emptyCheckpoint);
      expect(ledger.readReceipt('temporary')).toBeNull();
      expect(ledger.readNonce(SHA_A)).toBeNull();
      expect(ledgerMaps(workspace).root.size).toBe(0);
      expect(() => ledger.restore(emptyCheckpoint)).toThrow(
        CandidateCommitLedgerError,
      );

      ledger.writeSuccess({ receipt: receipt('existing'), nonceHash: SHA_B });
      const initializedCheckpoint = ledger.checkpoint({
        commitIdempotencyKey: 'temporary-2',
        nonceHash: SHA_C,
      });
      ledger.writeSuccess({
        receipt: receipt('temporary-2'),
        nonceHash: SHA_C,
      });
      ledger.restore(initializedCheckpoint);

      expect(ledger.readReceipt('existing')).toEqual(receipt('existing'));
      expect(ledger.readNonce(SHA_B)).not.toBeNull();
      expect(ledger.readReceipt('temporary-2')).toBeNull();
      expect(ledger.readNonce(SHA_C)).toBeNull();
    } finally {
      await workspace.destroy();
    }
  });

  it('is idempotent for exact writes and rejects receipt or nonce conflicts', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-conflicts',
    });
    try {
      const ledger = candidateCommitLedgerFor(workspace);
      const first = receipt('key-1');
      ledger.writeSuccess({ receipt: first, nonceHash: SHA_A });
      expect(() =>
        ledger.writeSuccess({ receipt: first, nonceHash: SHA_A }),
      ).not.toThrow();
      expect(() =>
        ledger.writeSuccess({
          receipt: receipt('key-1', { capabilityHash: SHA_B }),
          nonceHash: SHA_A,
        }),
      ).toThrow(CandidateCommitLedgerError);
      expect(() =>
        ledger.writeSuccess({ receipt: receipt('key-2'), nonceHash: SHA_A }),
      ).toThrow(CandidateCommitLedgerError);
    } finally {
      await workspace.destroy();
    }
  });

  it.each([
    ['unknown root field', (root: Y.Map<unknown>) => root.set('future', true)],
    ['partial root', (root: Y.Map<unknown>) => root.set('schemaVersion', 1)],
    [
      'non-canonical receipt',
      (root: Y.Map<unknown>) => {
        root.set('schemaVersion', 2);
        const receipts = new Y.Map<string>();
        receipts.set(
          hashCandidateCommitIdempotencyKey('bad'),
          JSON.stringify(receipt('bad'), null, 2),
        );
        root.set('receipts', receipts);
        root.set('nonces', new Y.Map<string>());
      },
    ],
    [
      'receipt without nonce',
      (root: Y.Map<unknown>) => {
        root.set('schemaVersion', 2);
        const receipts = new Y.Map<string>();
        receipts.set(
          hashCandidateCommitIdempotencyKey('orphan-receipt'),
          canonicalJsonStringify(receipt('orphan-receipt')),
        );
        root.set('receipts', receipts);
        root.set('nonces', new Y.Map<string>());
      },
    ],
    [
      'orphan nonce',
      (root: Y.Map<unknown>) => {
        root.set('schemaVersion', 2);
        root.set('receipts', new Y.Map<string>());
        const nonces = new Y.Map<string>();
        nonces.set(SHA_A, hashCandidateCommitIdempotencyKey('missing'));
        root.set('nonces', nonces);
      },
    ],
  ])('fails closed for a corrupt %s', async (_label, corrupt) => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `commit-ledger-corrupt-${_label}`,
    });
    try {
      corrupt(workspace.ydoc.getMap(CANDIDATE_COMMITS));
      expect(() =>
        candidateCommitLedgerFor(workspace).readReceipt('anything'),
      ).toThrow(CandidateCommitLedgerError);
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects over-budget stored receipt JSON before parsing it', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-over-budget',
    });
    try {
      const root = workspace.ydoc.getMap<unknown>(CANDIDATE_COMMITS);
      root.set('schemaVersion', 2);
      const receipts = new Y.Map<string>();
      receipts.set(SHA_A, 'x'.repeat(4 * 1024 * 1024 + 1));
      root.set('receipts', receipts);
      root.set('nonces', new Y.Map<string>());
      expect(() =>
        candidateCommitLedgerFor(workspace).readReceipt('anything'),
      ).toThrow(CandidateCommitLedgerError);
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects a new success before crossing the exact ledger entry bound', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-entry-bound',
    });
    try {
      const root = workspace.ydoc.getMap<unknown>(CANDIDATE_COMMITS);
      const receipts = new Y.Map<string>();
      const nonces = new Y.Map<string>();
      root.set('schemaVersion', 2);
      root.set('receipts', receipts);
      root.set('nonces', nonces);
      for (let index = 0; index < 2_048; index += 1) {
        const storedReceipt = receipt(`bounded-${index}`);
        const receiptKey = hashCandidateCommitIdempotencyKey(
          storedReceipt.commitIdempotencyKey,
        );
        receipts.set(receiptKey, canonicalJsonStringify(storedReceipt));
        nonces.set(
          `sha256:${index.toString(16).padStart(64, '0')}`,
          canonicalJsonStringify({
            receiptHash: hashCandidateCommitReceipt(storedReceipt),
            receiptKey,
          }),
        );
      }
      const ledger = candidateCommitLedgerFor(workspace);

      expect(() =>
        ledger.writeSuccess({
          receipt: receipt('one-too-many'),
          nonceHash: SHA_C,
        }),
      ).toThrow(CandidateCommitLedgerError);
      expect(receipts.size).toBe(2_048);
      expect(nonces.size).toBe(2_048);
      expect(ledger.readReceipt('one-too-many')).toBeNull();
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects a new success before crossing the aggregate receipt byte bound', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'commit-ledger-aggregate-byte-bound',
    });
    try {
      const root = workspace.ydoc.getMap<unknown>(CANDIDATE_COMMITS);
      const receipts = new Y.Map<string>();
      const nonces = new Y.Map<string>();
      root.set('schemaVersion', 2);
      root.set('receipts', receipts);
      root.set('nonces', nonces);
      const largeReceipt = (key: string): CandidateCommitReceiptV1 =>
        receipt(key, {
          createdRootNodeIds: Array.from({ length: 64 }, (_, index) => {
            const prefix = `root-${index}-`;
            return `${prefix}${'x'.repeat(16_384 - prefix.length)}`;
          }),
        });
      let storedBytes = 0;
      for (let index = 0; index < 7; index += 1) {
        const storedReceipt = largeReceipt(`large-${index}`);
        const receiptKey = hashCandidateCommitIdempotencyKey(
          storedReceipt.commitIdempotencyKey,
        );
        const receiptJson = canonicalJsonStringify(storedReceipt);
        storedBytes += new TextEncoder().encode(receiptJson).byteLength;
        receipts.set(receiptKey, receiptJson);
        nonces.set(
          `sha256:${index.toString(16).padStart(64, '0')}`,
          canonicalJsonStringify({
            receiptHash: hashCandidateCommitReceipt(storedReceipt),
            receiptKey,
          }),
        );
      }
      const nextReceipt = largeReceipt('large-next');
      const nextBytes = new TextEncoder().encode(
        canonicalJsonStringify(nextReceipt),
      ).byteLength;
      expect(storedBytes).toBeLessThanOrEqual(8 * 1024 * 1024);
      expect(storedBytes + nextBytes).toBeGreaterThan(8 * 1024 * 1024);
      const ledger = candidateCommitLedgerFor(workspace);

      expect(() =>
        ledger.writeSuccess({ receipt: nextReceipt, nonceHash: SHA_C }),
      ).toThrow(CandidateCommitLedgerError);
      expect(receipts.size).toBe(7);
      expect(nonces.size).toBe(7);
      expect(ledger.readReceipt('large-next')).toBeNull();
    } finally {
      await workspace.destroy();
    }
  });
});
