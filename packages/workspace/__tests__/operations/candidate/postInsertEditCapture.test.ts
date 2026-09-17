import * as NativeSceneSerialization from '@repo/engine/serialization';
import { setPlainTextOnYFragment, type BaseNode } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '../../../src/testing';
import {
  createPostInsertEditCaptureSession,
  hashCreatedRootNodeIds,
  snapshotPostInsertEditAttributedNodes,
  type CreatePostInsertEditCaptureSessionInput,
  type PostInsertEditClockPort,
  type PostInsertEditSinkPort,
} from '../../../src/operations/candidate/postInsertEditCapture';
import {
  hashCandidateCommitReceipt,
  type CandidateCommitReceiptV1,
} from '../../../src/operations/candidate/candidateCommitContracts';
import type { PostInsertEditBatchV1 } from '../../../src/operations/candidate/postInsertEditContract';
import type { WorkspaceDoc } from '../../../src/doc/WorkspaceDoc';
import { candidateCommitLedgerFor } from '../../../src/operations/candidate/candidateCommitLedger';
import { issuePostInsertEditCaptureBaselineAuthority } from '../../../src/operations/candidate/postInsertEditCaptureBaseline';
import { projectPostInsertEditNode } from '../../../src/operations/candidate/postInsertEditPrivacyProjection';

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;

function rect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: `Rect ${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

function textNode(id: string, text: string): BaseNode {
  const node = createNode('text');
  node.id = id;
  node.name = `Text ${id}`;
  setPlainTextOnYFragment(node.components.text!.doc, text);
  return node;
}

function committedSnapshotHash(workspace: WorkspaceDoc): string {
  const page = workspace.getPages()[0]!;
  return NativeSceneSerialization.hashNativeSceneSnapshot(
    NativeSceneSerialization.encodeNativeSceneSnapshot(
      page.sceneGraph,
      page.sceneGraph.getRootIds(),
    ),
  );
}

function receipt(
  workspace: WorkspaceDoc,
  roots = ['generated-root'],
): CandidateCommitReceiptV1 {
  return {
    commitId: 'commit-1',
    commitIdempotencyKey: 'commit-key-1',
    capabilityHash: DIGEST_A,
    decisionHash: DIGEST_B,
    operationHash: DIGEST_A,
    placementOperationHash: DIGEST_B,
    copyRiskDecisionHash: DIGEST_A,
    disciplinePolicyHash: DIGEST_B,
    previousSnapshotHash: DIGEST_A,
    committedSnapshotHash: committedSnapshotHash(workspace),
    createdRootNodeIds: roots,
    touchedParentNodeIds: [],
    undoGroupId: 'undo-group-1',
  };
}

function clock(initial = 0): PostInsertEditClockPort & { value: number } {
  return {
    value: initial,
    now() {
      return this.value;
    },
  };
}

function reverseOrderedChain(length: number) {
  const nodes = new Map<string, BaseNode>();
  const children = new Map<string, string[]>();
  for (let index = length - 1; index >= 0; index -= 1) {
    const id = `chain-${index}`;
    const parentId = index === 0 ? null : `chain-${index - 1}`;
    nodes.set(id, rect(id, parentId));
    if (parentId !== null) children.set(parentId, [id]);
  }
  let nodeReads = 0;
  let childReads = 0;
  return {
    graph: {
      getNode(id: string) {
        nodeReads += 1;
        return nodes.get(id);
      },
      getChildIds(id: string) {
        childReads += 1;
        return children.get(id) ?? [];
      },
    },
    reads: () => ({ nodeReads, childReads }),
  };
}

async function fixture(
  root: BaseNode = rect('generated-root'),
  includeGeneratedChild = true,
) {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `capture-${crypto.randomUUID()}`,
  });
  const graph = workspace.getPages()[0]!.sceneGraph;
  await workspace.atomic('candidate commit', () => {
    graph.addNode(root);
    if (includeGeneratedChild) {
      graph.addNode(
        rect('generated-child', 'generated-root'),
        'generated-root',
      );
    }
    graph.addNode(rect('outside-root'));
  });
  const committedReceipt = receipt(workspace);
  workspace.ydoc.transact(() => {
    candidateCommitLedgerFor(workspace).writeSuccess({
      receipt: committedReceipt,
      nonceHash: DIGEST_A,
    });
  }, workspace);
  const baselineAuthority = issuePostInsertEditCaptureBaselineAuthority(
    workspace,
    committedReceipt,
  );
  workspace.undo.clear();
  const batches: PostInsertEditBatchV1[] = [];
  const sink: PostInsertEditSinkPort = {
    async write(batch) {
      batches.push(batch);
    },
  };
  return {
    workspace,
    graph,
    batches,
    sink,
    clock: clock(),
    receipt: committedReceipt,
    baselineAuthority,
  };
}

function captureInput(
  input: Awaited<ReturnType<typeof fixture>>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> & CreatePostInsertEditCaptureSessionInput {
  return {
    consent: 'granted',
    workspace: input.workspace,
    runId: 'run-1',
    decisionHash: DIGEST_B,
    receipt: input.receipt,
    baselineAuthority: input.baselineAuthority,
    capturePolicyHash: DIGEST_A,
    sessionId: 'session-1',
    clock: input.clock,
    sink: input.sink,
    ...overrides,
  } as Record<string, unknown> & CreatePostInsertEditCaptureSessionInput;
}

function start(
  input: Awaited<ReturnType<typeof fixture>>,
  overrides: Record<string, unknown> = {},
) {
  return createPostInsertEditCaptureSession(captureInput(input, overrides));
}

describe('post-insert edit capture session', () => {
  it('traverses a reverse-ordered 10,000-node chain linearly and refuses node 10,001 before reading it', () => {
    const allowed = reverseOrderedChain(10_000);
    expect(
      snapshotPostInsertEditAttributedNodes(allowed.graph, ['chain-0']).nodes
        .size,
    ).toBe(10_000);
    expect(allowed.reads()).toEqual({
      nodeReads: 10_000,
      childReads: 10_000,
    });

    const overflow = reverseOrderedChain(10_001);
    expect(() =>
      snapshotPostInsertEditAttributedNodes(overflow.graph, ['chain-0']),
    ).toThrow(/attributed node limit/i);
    expect(overflow.reads()).toEqual({
      nodeReads: 10_000,
      childReads: 10_000,
    });
  });

  it('denied consent attaches no observer, reads no workspace snapshot, and never calls the sink', async () => {
    const sink = { write: vi.fn() };
    const workspace = new Proxy(
      {},
      {
        get() {
          throw new Error('workspace must not be read');
        },
      },
    ) as WorkspaceDoc;

    const session = createPostInsertEditCaptureSession({
      consent: 'denied',
      workspace,
      runId: 'run-1',
      decisionHash: DIGEST_B,
      receipt: {} as CandidateCommitReceiptV1,
      baselineAuthority: {} as never,
      capturePolicyHash: DIGEST_A,
      sessionId: 'session-1',
      clock: new Proxy({} as PostInsertEditClockPort, {
        get() {
          throw new Error('clock must not be read');
        },
      }),
      sink,
    });

    expect(session.enabled).toBe(false);
    await expect(session.flush()).resolves.toEqual({
      status: 'disabled',
      pendingBatchCount: 0,
      droppedTransactionCount: 0,
      stopReason: null,
    });
    await expect(session.close()).resolves.toEqual({
      status: 'disabled',
      pendingBatchCount: 0,
      droppedTransactionCount: 0,
      stopReason: null,
    });
    expect(sink.write).not.toHaveBeenCalled();
  });

  it('rejects a TOCTOU accessor input envelope without invoking the accessor', async () => {
    const input = await fixture();
    let decisionHashReads = 0;
    const accessorEnvelope = captureInput(input);
    Object.defineProperty(accessorEnvelope, 'decisionHash', {
      configurable: true,
      enumerable: true,
      get() {
        decisionHashReads += 1;
        return decisionHashReads <= 2 ? DIGEST_B : DIGEST_A;
      },
    });
    expect(() => createPostInsertEditCaptureSession(accessorEnvelope)).toThrow(
      /invalid post-insert edit capture authority/i,
    );
    expect(decisionHashReads).toBe(0);

    await input.workspace.destroy();
  });

  it('rejects an extra-key input envelope with a sanitized authority error', async () => {
    const input = await fixture();

    expect(() =>
      createPostInsertEditCaptureSession(
        captureInput(input, { unexpected: 'raw-extra-key-sentinel' }),
      ),
    ).toThrow(/invalid post-insert edit capture authority/i);

    await input.workspace.destroy();
  });

  it('rejects a hostile-prototype input envelope without touching its prototype', async () => {
    const input = await fixture();

    const hostilePrototypeEnvelope = captureInput(input);
    Object.setPrototypeOf(
      hostilePrototypeEnvelope,
      new Proxy(Object.create(null) as object, {
        get() {
          throw new Error('raw-hostile-prototype-sentinel');
        },
      }),
    );
    expect(() =>
      createPostInsertEditCaptureSession(hostilePrototypeEnvelope),
    ).toThrow(/invalid post-insert edit capture authority/i);
    await input.workspace.destroy();
  });

  it('verifies receipt decision, root set, and committed snapshot before attaching', async () => {
    const input = await fixture();
    const on = vi.spyOn(input.workspace.ydoc, 'on');
    const badReceipt = { ...input.receipt, committedSnapshotHash: DIGEST_A };

    expect(() => start(input, { receipt: badReceipt })).toThrow(
      /invalid post-insert edit capture authority/i,
    );
    expect(() => start(input, { decisionHash: DIGEST_A })).toThrow(
      /invalid post-insert edit capture authority/i,
    );
    expect(on).not.toHaveBeenCalledWith(
      'afterTransaction',
      expect.any(Function),
    );
    await input.workspace.destroy();
  });

  it('requires the exact ledger receipt instead of trusting a live-snapshot-compatible receipt', async () => {
    const input = await fixture();
    const untrustedReceipt = { ...input.receipt, commitId: 'commit-forged' };

    expect(() => start(input, { receipt: untrustedReceipt })).toThrow(
      /invalid post-insert edit capture authority/i,
    );
    await input.workspace.destroy();
  });

  it('fails closed when the live page has drifted from the committed receipt snapshot', async () => {
    const input = await fixture();
    const on = vi.spyOn(input.workspace.ydoc, 'on');
    input.graph.updateNode('generated-root', {
      name: 'raw-post-commit-name-sentinel',
    });

    expect(() => start(input)).toThrow(
      /invalid post-insert edit capture authority/i,
    );
    expect(on).not.toHaveBeenCalledWith(
      'afterTransaction',
      expect.any(Function),
    );
    await input.workspace.destroy();
  });

  it('rejects an opaque baseline forged for no commit or issued by another workspace', async () => {
    const first = await fixture();
    const second = await fixture();
    const on = vi.spyOn(second.workspace.ydoc, 'on');

    expect(Object.isFrozen(first.baselineAuthority)).toBe(true);
    expect(Reflect.ownKeys(first.baselineAuthority as object)).toEqual([]);
    expect(() =>
      start(second, { baselineAuthority: Object.freeze({}) }),
    ).toThrow(/invalid post-insert edit capture authority/i);
    expect(() =>
      start(second, { baselineAuthority: first.baselineAuthority }),
    ).toThrow(/invalid post-insert edit capture authority/i);
    expect(on).not.toHaveBeenCalledWith(
      'afterTransaction',
      expect.any(Function),
    );

    await first.workspace.destroy();
    await second.workspace.destroy();
  });

  it('fails closed on an intervening workspace transaction outside the committed roots', async () => {
    const input = await fixture();
    const on = vi.spyOn(input.workspace.ydoc, 'on');
    await input.workspace.atomic('unrelated post-commit edit', () => {
      input.graph.updateNode('outside-root', {
        name: 'raw-unrelated-post-commit-sentinel',
      });
    });

    expect(() => start(input)).toThrow(
      /invalid post-insert edit capture authority/i,
    );
    expect(on).not.toHaveBeenCalledWith(
      'afterTransaction',
      expect.any(Function),
    );
    await input.workspace.destroy();
  });

  it('starts from a commit-issued content-free baseline without full-scene serialization or hashing', async () => {
    const input = await fixture();
    const encode = vi.spyOn(
      NativeSceneSerialization,
      'encodeNativeSceneSnapshot',
    );
    const hash = vi.spyOn(NativeSceneSerialization, 'hashNativeSceneSnapshot');

    const session = start(input);

    expect(encode).not.toHaveBeenCalled();
    expect(hash).not.toHaveBeenCalled();
    await expect(session.flush()).resolves.toMatchObject({ status: 'empty' });
    await session.close();
    encode.mockRestore();
    hash.mockRestore();
    await input.workspace.destroy();
  });

  it('initializes from the exact receipt once and excludes the candidate commit itself', async () => {
    const input = await fixture();
    const getAllNodes = vi.spyOn(input.graph, 'getAllNodes');
    const session = start(input);

    await expect(session.flush()).resolves.toMatchObject({ status: 'empty' });
    expect(input.batches).toHaveLength(0);
    expect(getAllNodes).not.toHaveBeenCalled();
    expect(hashCreatedRootNodeIds(input.receipt.createdRootNodeIds)).toMatch(
      /^sha256:[a-f0-9]{64}$/,
    );

    await session.close();
    await input.workspace.destroy();
  });

  it('captures only attributable local tracked changes from mixed transactions', async () => {
    const input = await fixture();
    const session = start(input);

    await input.workspace.atomic('mixed edit', () => {
      input.graph.updateComponent('generated-child', 'transform', { x: 20 });
      input.graph.updateComponent('outside-root', 'transform', { x: 30 });
    });
    input.workspace.ephemeralLive(() => {
      input.graph.updateComponent('generated-child', 'transform', { x: 40 });
    });
    await input.workspace.atomic('outside only', () => {
      input.graph.updateComponent('outside-root', 'transform', { x: 50 });
    });
    await session.flush();

    expect(input.batches).toHaveLength(1);
    expect(input.batches[0]).toMatchObject({
      transactionCount: 1,
      sourceCounts: { direct: 1, undo: 0, redo: 0 },
      nodeCounts: { added: 0, removed: 0, movedOrReparented: 0, changed: 1 },
      categoryCounts: { geometry: 1 },
      receiptHash: hashCandidateCommitReceipt(input.receipt),
      createdRootNodeIdsHash: hashCreatedRootNodeIds(['generated-root']),
    });
    await session.close();
    await input.workspace.destroy();
  });

  it('includes added descendants and keeps deleted or reparented attributed identities accountable', async () => {
    const input = await fixture();
    const session = start(input);

    await input.workspace.atomic('add child', () => {
      input.graph.addNode(
        rect('late-child', 'generated-root'),
        'generated-root',
      );
    });
    await input.workspace.atomic('move child outside', () => {
      input.graph.moveNode('late-child', null);
    });
    await input.workspace.atomic('remove original child', () => {
      input.graph.removeNode('generated-child');
    });
    await session.flush();

    expect(input.batches[0]!.transactionCount).toBe(3);
    expect(input.batches[0]!.nodeCounts).toEqual({
      added: 1,
      removed: 1,
      movedOrReparented: 1,
      changed: 0,
    });
    await session.close();
    await input.workspace.destroy();
  });

  it('captures a real mutable text edit from 1 to 21 characters against an immutable privacy baseline', async () => {
    const input = await fixture(textNode('generated-root', 'x'), false);
    const initialProjection = projectPostInsertEditNode(
      input.graph.getNode('generated-root')!,
    );
    const session = start(input);
    const liveText =
      input.graph.getNode('generated-root')!.components.text!.doc;
    expect(initialProjection.textLengthBucket).toBe('1-16');

    await input.workspace.atomic('text edit', () => {
      input.workspace.ydoc.transact(() => {
        setPlainTextOnYFragment(liveText, 'x'.repeat(21));
      }, input.workspace);
    });
    expect(
      projectPostInsertEditNode(input.graph.getNode('generated-root')!)
        .textLengthBucket,
    ).toBe('17-64');
    await session.flush();

    expect(input.batches).toHaveLength(1);
    expect(input.batches[0]).toMatchObject({
      transactionCount: 1,
      nodeCounts: { added: 0, removed: 0, movedOrReparented: 0, changed: 1 },
      categoryCounts: { content: 1 },
    });
    expect(input.batches[0]!.privacyProjectionBeforeHash).not.toBe(
      input.batches[0]!.privacyProjectionAfterHash,
    );
    await session.close();
    await input.workspace.destroy();
  });

  it('includes one coalesced same-bucket text transaction using only a content-change marker', async () => {
    const input = await fixture(textNode('generated-root', 'cat'), false);
    const session = start(input);
    const liveText =
      input.graph.getNode('generated-root')!.components.text!.doc;

    await input.workspace.atomic('same bucket text edit', () => {
      input.workspace.ydoc.transact(() => {
        setPlainTextOnYFragment(liveText, 'owl');
        setPlainTextOnYFragment(liveText, 'dog');
      }, input.workspace);
    });
    await session.flush();

    expect(input.batches).toHaveLength(1);
    expect(input.batches[0]).toMatchObject({
      transactionCount: 1,
      nodeCounts: { added: 0, removed: 0, movedOrReparented: 0, changed: 1 },
      categoryCounts: { content: 1 },
    });
    expect(input.batches[0]!.privacyProjectionBeforeHash).toBe(
      input.batches[0]!.privacyProjectionAfterHash,
    );
    const serialized = JSON.stringify(input.batches[0]);
    for (const rawText of ['cat', 'owl', 'dog']) {
      expect(serialized).not.toContain(`"${rawText}"`);
    }
    await session.close();
    await input.workspace.destroy();
  });

  it('classifies undo and redo synchronously instead of guessing from labels', async () => {
    const input = await fixture();
    const session = start(input);

    await input.workspace.atomic('label contains undo but is direct', () => {
      input.graph.updateComponent('generated-root', 'transform', { x: 11 });
    });
    await input.workspace.undo.undoAsync();
    await input.workspace.undo.redoAsync();
    await session.flush();

    expect(input.batches[0]!.sourceCounts).toEqual({
      direct: 1,
      undo: 1,
      redo: 1,
    });
    await session.close();
    await input.workspace.destroy();
  });

  it('cancels staged forward observations when a real workspace atomic rolls back', async () => {
    const input = await fixture();
    const session = start(input);

    await expect(
      input.workspace.atomic('doomed edit', async () => {
        input.graph.updateComponent('generated-root', 'transform', { x: 10 });
        await Promise.resolve();
        input.graph.updateComponent('generated-root', 'transform', { x: 20 });
        throw new Error('atomic-failure-sentinel');
      }),
    ).rejects.toThrow('doomed edit');
    await session.flush();
    expect(input.batches).toHaveLength(0);

    await input.workspace.atomic('committed edit', () => {
      input.graph.updateComponent('generated-root', 'transform', { x: 30 });
    });
    await input.workspace.undo.undoAsync();
    await input.workspace.undo.redoAsync();
    await session.flush();
    expect(input.batches).toHaveLength(1);
    expect(input.batches[0]).toMatchObject({
      transactionCount: 3,
      sourceCounts: { direct: 1, undo: 1, redo: 1 },
      droppedTransactionCount: 0,
    });
    await session.close();
    await input.workspace.destroy();
  });

  it('excludes a remote update even when it changes an attributed node', async () => {
    const input = await fixture();
    const session = start(input);
    const remote = await WorkspaceTesting.openFromUpdate(
      { workspaceId: input.workspace.getWorkspaceId() },
      Y.encodeStateAsUpdate(input.workspace.ydoc),
    );
    let remoteUpdate: Uint8Array | undefined;
    remote.ydoc.on('update', (update) => {
      remoteUpdate = update;
    });
    await remote.atomic('remote edit', () => {
      remote
        .getPages()[0]!
        .sceneGraph.updateComponent('generated-root', 'transform', { x: 99 });
    });
    Y.applyUpdate(input.workspace.ydoc, remoteUpdate!);

    await session.flush();
    expect(input.batches).toHaveLength(0);
    await session.close();
    await remote.destroy();
    await input.workspace.destroy();
  });

  it('closes deterministic batches at 16 transactions and flushes the final partial batch', async () => {
    const input = await fixture();
    const session = start(input);
    for (let index = 1; index <= 17; index += 1) {
      input.clock.value += index % 2 === 0 ? 100 : 1;
      input.graph.updateComponent('generated-root', 'transform', { x: index });
    }
    await session.flush();

    expect(
      input.batches.map(({ transactionCount }) => transactionCount),
    ).toEqual([16, 1]);
    expect(input.batches.map(({ sequence }) => sequence)).toEqual([0, 1]);
    await session.close();
    await input.workspace.destroy();
  });

  it('makes successful batch 64 terminal with batch-limit and ignores batch 65', async () => {
    const input = await fixture();
    const observers = (
      input.workspace.ydoc as unknown as {
        _observers: Map<string, Set<unknown>>;
      }
    )._observers;
    const observerCountBefore = observers.get('afterTransaction')?.size ?? 0;
    const session = start(input);
    for (let batch = 1; batch <= 64; batch += 1) {
      input.graph.updateComponent('generated-root', 'transform', { x: batch });
      await session.flush();
    }

    expect(input.batches).toHaveLength(64);
    expect(input.batches.at(-1)).toMatchObject({
      sequence: 63,
      transactionCount: 1,
      truncated: true,
      droppedTransactionCount: 0,
      stopReason: 'batch-limit',
    });
    expect(observers.get('afterTransaction')?.size ?? 0).toBe(
      observerCountBefore,
    );
    input.graph.updateComponent('generated-root', 'transform', { x: 65 });
    await expect(session.flush()).resolves.toMatchObject({
      stopReason: 'batch-limit',
      droppedTransactionCount: 0,
    });
    expect(input.batches).toHaveLength(64);
    await input.workspace.destroy();
  });

  it('makes retry batch 64 terminal with delivery-overflow and never allocates batch 65', async () => {
    const input = await fixture();
    const delivered: PostInsertEditBatchV1[] = [];
    let failing = true;
    input.sink = {
      async write(batch) {
        if (failing) throw new Error('raw-delivery-failure-sentinel');
        delivered.push(batch);
      },
    };
    const session = start(input);
    for (let batch = 1; batch <= 64; batch += 1) {
      input.graph.updateComponent('generated-root', 'transform', { x: batch });
      await session.flush();
    }

    await expect(session.flush()).resolves.toEqual({
      status: 'retry-pending',
      pendingBatchCount: 64,
      droppedTransactionCount: 0,
      stopReason: 'delivery-overflow',
    });
    input.graph.updateComponent('generated-root', 'transform', { x: 65 });
    await expect(session.flush()).resolves.toMatchObject({
      pendingBatchCount: 64,
      droppedTransactionCount: 0,
      stopReason: 'delivery-overflow',
    });
    failing = false;
    await expect(session.flush()).resolves.toEqual({
      status: 'stopped',
      pendingBatchCount: 0,
      droppedTransactionCount: 0,
      stopReason: 'delivery-overflow',
    });
    expect(delivered).toHaveLength(64);
    expect(delivered.at(-1)).toMatchObject({
      sequence: 63,
      transactionCount: 1,
      truncated: true,
      droppedTransactionCount: 0,
      stopReason: 'delivery-overflow',
    });
    await input.workspace.destroy();
  });

  it('delivers an automatically closed full batch only after the Yjs transaction returns', async () => {
    const input = await fixture();
    let calls = 0;
    let workspaceMutationInProgress = false;
    input.sink = {
      write() {
        expect(
          (input.workspace.ydoc as unknown as { _transaction: unknown })
            ._transaction,
        ).toBeNull();
        expect(workspaceMutationInProgress).toBe(false);
        calls += 1;
        return Promise.resolve();
      },
    };
    const session = start(input);
    for (let index = 1; index <= 16; index += 1) {
      workspaceMutationInProgress = true;
      input.graph.updateComponent('generated-root', 'transform', { x: index });
      workspaceMutationInProgress = false;
    }
    await Promise.resolve();
    await session.flush();
    await session.flush();

    expect(calls).toBe(1);
    await session.close();
    await input.workspace.destroy();
  });

  it('never awaits the sink inside a Yjs transaction and retries an exact failed batch', async () => {
    const input = await fixture();
    const seen: PostInsertEditBatchV1[] = [];
    let attempts = 0;
    input.sink = {
      async write(batch) {
        expect(
          (input.workspace.ydoc as unknown as { _transaction: unknown })
            ._transaction,
        ).toBeNull();
        attempts += 1;
        if (attempts === 1) throw new Error('raw-content-sentinel');
        seen.push(batch);
      },
    };
    const session = start(input);
    input.graph.updateComponent('generated-root', 'transform', { x: 10 });

    await expect(session.flush()).resolves.toMatchObject({
      status: 'retry-pending',
    });
    await expect(session.flush()).resolves.toMatchObject({
      status: 'delivered',
    });
    expect(attempts).toBe(2);
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen[0])).not.toContain('raw-content-sentinel');
    await session.close();
    await input.workspace.destroy();
  });

  it('makes the 1,024th transaction in batch 64 terminal and ignores the 1,025th', async () => {
    const input = await fixture();
    const session = start(input);
    for (let index = 1; index <= 1_025; index += 1) {
      input.graph.updateComponent('generated-root', 'transform', { x: index });
    }
    const result = await session.flush();

    expect(input.batches).toHaveLength(64);
    expect(
      input.batches.reduce((sum, batch) => sum + batch.transactionCount, 0),
    ).toBe(1_024);
    expect(input.batches.at(-1)).toMatchObject({
      truncated: true,
      droppedTransactionCount: 0,
      stopReason: 'batch-limit',
    });
    expect(result.stopReason).toBe('batch-limit');
    await input.workspace.destroy();
  });

  it('accepts the 30-minute boundary and stops sanitized after it or on backwards time', async () => {
    const atBoundary = await fixture();
    const boundarySession = start(atBoundary);
    atBoundary.clock.value = 30 * 60 * 1_000;
    atBoundary.graph.updateComponent('generated-root', 'transform', { x: 1 });
    atBoundary.clock.value += 1;
    await boundarySession.flush();
    expect(atBoundary.batches[0]).toMatchObject({
      transactionCount: 1,
      truncated: true,
      stopReason: 'duration-limit',
    });
    await atBoundary.workspace.destroy();

    const backwards = await fixture();
    backwards.clock.value = 100;
    const backwardsSession = start(backwards);
    backwards.clock.value = 99;
    backwards.graph.updateComponent('generated-root', 'transform', { x: 1 });
    const result = await backwardsSession.flush();
    expect(result.stopReason).toBe('invalid-clock');
    expect(JSON.stringify(result)).not.toContain('raw');
    await backwards.workspace.destroy();
  });

  it('sanitizes a hostile clock proxy during setup without attaching', async () => {
    const input = await fixture();
    const observers = (
      input.workspace.ydoc as unknown as {
        _observers: Map<string, Set<unknown>>;
      }
    )._observers;
    const observerCountBefore = observers.get('afterTransaction')?.size ?? 0;
    const hostileClock = new Proxy({} as PostInsertEditClockPort, {
      get() {
        throw new Error('raw-clock-proxy-sentinel');
      },
    });
    let session: ReturnType<typeof start> | undefined;

    expect(() => {
      session = start(input, { clock: hostileClock });
    }).not.toThrow();
    await expect(session!.flush()).resolves.toEqual({
      status: 'stopped',
      pendingBatchCount: 0,
      droppedTransactionCount: 0,
      stopReason: 'invalid-clock',
    });
    expect(JSON.stringify(await session!.flush())).not.toContain(
      'raw-clock-proxy-sentinel',
    );
    expect(observers.get('afterTransaction')?.size ?? 0).toBe(
      observerCountBefore,
    );
    await input.workspace.destroy();
  });

  it('captures AbortSignal getters and receiver-bound methods once before hostile mutation', async () => {
    const input = await fixture();
    const listeners = new Set<EventListenerOrEventListenerObject>();
    const reads = { aborted: 0, add: 0, remove: 0 };
    const calls = { add: 0, remove: 0 };
    let hostile = false;
    const signal = Object.defineProperties(
      {},
      {
        aborted: {
          get() {
            reads.aborted += 1;
            if (hostile) throw new Error('raw-aborted-getter-sentinel');
            return false;
          },
        },
        addEventListener: {
          get() {
            reads.add += 1;
            if (hostile) throw new Error('raw-add-getter-sentinel');
            return function addEventListener(
              this: AbortSignal,
              type: string,
              listener: EventListenerOrEventListenerObject,
            ) {
              if (this !== signal) throw new Error('raw-add-receiver-sentinel');
              calls.add += 1;
              if (type === 'abort') listeners.add(listener);
            };
          },
        },
        removeEventListener: {
          get() {
            reads.remove += 1;
            if (hostile) throw new Error('raw-remove-getter-sentinel');
            return function removeEventListener(
              this: AbortSignal,
              type: string,
              listener: EventListenerOrEventListenerObject,
            ) {
              if (this !== signal)
                throw new Error('raw-remove-receiver-sentinel');
              calls.remove += 1;
              if (type === 'abort') listeners.delete(listener);
            };
          },
        },
      },
    ) as AbortSignal;

    const session = start(input, { signal });
    const constructionReads = { ...reads };
    hostile = true;

    const firstClose = await session.close();
    await expect(session.close()).resolves.toEqual(firstClose);
    expect(constructionReads).toEqual({ aborted: 1, add: 1, remove: 1 });
    expect(reads).toEqual(constructionReads);
    expect(calls).toEqual({ add: 1, remove: 1 });
    expect(listeners).toHaveLength(0);
    expect(firstClose).toMatchObject({
      status: 'stopped',
      stopReason: 'explicit-close',
    });
    expect(JSON.stringify(firstClose)).not.toContain('raw-');
    await input.workspace.destroy();
  });

  it('captures an initially aborted signal without invoking its listener methods', async () => {
    const input = await fixture();
    const reads = { aborted: 0, add: 0, remove: 0 };
    const calls = { add: 0, remove: 0 };
    const signal = Object.defineProperties(
      {},
      {
        aborted: {
          get() {
            reads.aborted += 1;
            return true;
          },
        },
        addEventListener: {
          get() {
            reads.add += 1;
            return function addEventListener() {
              calls.add += 1;
            };
          },
        },
        removeEventListener: {
          get() {
            reads.remove += 1;
            return function removeEventListener() {
              calls.remove += 1;
            };
          },
        },
      },
    ) as AbortSignal;

    const session = start(input, { signal });

    await expect(session.flush()).resolves.toMatchObject({
      status: 'stopped',
      stopReason: 'aborted',
    });
    await expect(session.close()).resolves.toMatchObject({
      status: 'stopped',
      stopReason: 'aborted',
    });
    expect(reads).toEqual({ aborted: 1, add: 1, remove: 1 });
    expect(calls).toEqual({ add: 0, remove: 0 });
    await input.workspace.destroy();
  });

  it('contains an observer failure without rejecting the workspace edit', async () => {
    const input = await fixture();
    const session = start(input);
    // Every observer that reads the hostile graph must see the failure. A
    // one-shot mock is consumed by the engine's contained registry hook before
    // the capture observer runs and therefore does not exercise this seam.
    vi.spyOn(input.graph, 'getNode').mockImplementation(() => {
      throw new Error('raw-observer-failure-sentinel');
    });

    expect(() =>
      input.graph.updateComponent('generated-root', 'transform', { x: 1 }),
    ).not.toThrow();
    const result = await session.flush();
    expect(result).toEqual({
      status: 'stopped',
      pendingBatchCount: 0,
      droppedTransactionCount: 1,
      stopReason: 'internal-error',
    });
    expect(JSON.stringify(result)).not.toContain(
      'raw-observer-failure-sentinel',
    );
    await input.workspace.destroy();
  });

  it('contains an excluded remote observer failure without recording a dropped transaction', async () => {
    const input = await fixture();
    const session = start(input);
    const remote = await WorkspaceTesting.openFromUpdate(
      { workspaceId: input.workspace.getWorkspaceId() },
      Y.encodeStateAsUpdate(input.workspace.ydoc),
    );
    let update: Uint8Array | undefined;
    remote.ydoc.on('update', (next) => {
      update = next;
    });
    remote
      .getPages()[0]!
      .sceneGraph.updateComponent('generated-root', 'transform', { x: 1 });
    vi.spyOn(input.graph, 'getNode').mockImplementation(() => {
      throw new Error('raw-remote-observer-failure-sentinel');
    });

    expect(() => Y.applyUpdate(input.workspace.ydoc, update!)).not.toThrow();
    const result = await session.flush();
    expect(result).toEqual({
      status: 'stopped',
      pendingBatchCount: 0,
      droppedTransactionCount: 0,
      stopReason: 'internal-error',
    });
    expect(JSON.stringify(result)).not.toContain(
      'raw-remote-observer-failure-sentinel',
    );
    await remote.destroy();
    await input.workspace.destroy();
  });

  it('contains a source-classification failure before recording a dropped transaction', async () => {
    const input = await fixture();
    const session = start(input);
    vi.spyOn(
      input.workspace.undo,
      'activeHistoryAction',
      'get',
    ).mockImplementationOnce(() => {
      throw new Error('raw-source-classification-failure-sentinel');
    });

    expect(() =>
      input.graph.updateComponent('generated-root', 'transform', { x: 1 }),
    ).not.toThrow();
    const result = await session.flush();
    expect(result).toEqual({
      status: 'stopped',
      pendingBatchCount: 0,
      droppedTransactionCount: 0,
      stopReason: 'internal-error',
    });
    expect(JSON.stringify(result)).not.toContain(
      'raw-source-classification-failure-sentinel',
    );
    await input.workspace.destroy();
  });

  it.each(['remote', 'ephemeral', 'outside-large'] as const)(
    'keeps a partial batch intact when an excluded %s transaction sees a hostile clock',
    async (excluded) => {
      const input = await fixture();
      const session = start(input);
      const getAllNodes = vi.spyOn(input.graph, 'getAllNodes');
      getAllNodes.mockClear();
      input.graph.updateComponent('generated-root', 'transform', { x: 1 });
      getAllNodes.mockClear();
      input.clock.value = Number.NaN;
      let remote: WorkspaceDoc | null = null;

      if (excluded === 'ephemeral') {
        input.workspace.ephemeralLive(() => {
          input.graph.updateComponent('generated-root', 'transform', { x: 2 });
        });
      } else if (excluded === 'outside-large') {
        await input.workspace.atomic('large outside edit', () => {
          for (let index = 0; index < 256; index += 1) {
            input.graph.addNode(rect(`outside-${index}`));
          }
        });
      } else {
        remote = await WorkspaceTesting.openFromUpdate(
          { workspaceId: input.workspace.getWorkspaceId() },
          Y.encodeStateAsUpdate(input.workspace.ydoc),
        );
        let update: Uint8Array | undefined;
        remote.ydoc.on('update', (next) => {
          update = next;
        });
        remote
          .getPages()[0]!
          .sceneGraph.updateComponent('generated-root', 'transform', { x: 2 });
        Y.applyUpdate(input.workspace.ydoc, update!);
      }

      expect(getAllNodes).not.toHaveBeenCalled();
      expect(input.batches).toHaveLength(0);
      input.clock.value = 0;
      await expect(session.flush()).resolves.toMatchObject({
        stopReason: null,
        droppedTransactionCount: 0,
      });
      expect(input.batches).toHaveLength(1);
      expect(input.batches[0]).toMatchObject({
        transactionCount: 1,
        sourceCounts: { direct: 1, undo: 0, redo: 0 },
        droppedTransactionCount: 0,
        stopReason: null,
      });
      await session.close();
      if (remote) await remote.destroy();
      await input.workspace.destroy();
    },
  );

  it.each(['abort', 'destroy'] as const)(
    'automatically delivers a terminal partial batch on %s without a later flush',
    async (lifecycle) => {
      const input = await fixture();
      const controller = new AbortController();
      start(input, { signal: controller.signal });
      input.graph.updateComponent('generated-root', 'transform', { x: 1 });

      if (lifecycle === 'abort') controller.abort();
      else await input.workspace.destroy();

      await vi.waitFor(() => expect(input.batches).toHaveLength(1));
      expect(input.batches[0]).toMatchObject({
        transactionCount: 1,
        truncated: true,
        stopReason: lifecycle === 'abort' ? 'aborted' : 'workspace-destroyed',
      });
      if (lifecycle === 'abort') await input.workspace.destroy();
    },
  );

  it('makes transaction 16 a terminal root-deleted batch and delivers it automatically', async () => {
    const input = await fixture();
    start(input);
    for (let index = 1; index < 16; index += 1) {
      input.graph.updateComponent('generated-root', 'transform', { x: index });
    }

    input.graph.removeNode('generated-root');

    await vi.waitFor(() => expect(input.batches).toHaveLength(1));
    expect(input.batches[0]).toMatchObject({
      transactionCount: 16,
      truncated: true,
      stopReason: 'root-deleted',
    });
    await input.workspace.destroy();
  });

  it('close, abort, workspace destruction, and root deletion detach exactly once with exact reasons', async () => {
    for (const lifecycle of [
      'close',
      'abort',
      'destroy',
      'root-delete',
    ] as const) {
      const input = await fixture();
      const controller = new AbortController();
      const observers = (
        input.workspace.ydoc as unknown as {
          _observers: Map<string, Set<unknown>>;
        }
      )._observers;
      const observerCountBefore = observers.get('afterTransaction')?.size ?? 0;
      const session = start(input, { signal: controller.signal });
      expect(observers.get('afterTransaction')?.size ?? 0).toBe(
        observerCountBefore + 1,
      );
      input.graph.updateComponent('generated-root', 'transform', { x: 1 });

      if (lifecycle === 'close') await session.close();
      if (lifecycle === 'abort') controller.abort();
      if (lifecycle === 'destroy') await input.workspace.destroy();
      if (lifecycle === 'root-delete') input.graph.removeNode('generated-root');
      const result =
        lifecycle === 'close' ? await session.close() : await session.flush();

      expect(result.stopReason).toBe(
        lifecycle === 'close'
          ? 'explicit-close'
          : lifecycle === 'abort'
            ? 'aborted'
            : lifecycle === 'destroy'
              ? 'workspace-destroyed'
              : 'root-deleted',
      );
      if (lifecycle !== 'destroy') {
        expect(observers.get('afterTransaction')?.size ?? 0).toBe(
          observerCountBefore,
        );
      }
      await session.close();
      if (lifecycle !== 'destroy') {
        expect(observers.get('afterTransaction')?.size ?? 0).toBe(
          observerCountBefore,
        );
      }
      await input.workspace.destroy();
    }
  });
});
