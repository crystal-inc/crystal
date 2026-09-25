import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { canonicalJsonStringify } from '@repo/shared';
import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN } from '../../../src/doc/WorkspacePage';
import type { WorkspacePage } from '../../../src/doc/WorkspacePage';
import * as candidatePublicApi from '../../../src/operations/candidate';
import {
  WorkspaceActionRunner,
  type WorkspaceActionOrigin,
} from '../../../src/mutations';
import {
  bindCandidatePlacement,
  createCandidateImmutableResourceContext,
  createCandidatePlacementAuthorization,
  dependencyHashForCandidateCommit,
  hashCandidateCommitDependencyReadSet,
  hashCandidateCommitDependencyState,
  hashCandidateCommitPlacementState,
  hashCandidateCommitRelevantTarget,
  hashCandidateCommitCapability,
  parseCandidatePlacementBinding,
  type CandidateCommitCapabilityV1,
  type CandidateCommitDependencyReadSetV1,
  type CandidateCommitDependencyStateV1,
  type FrontierArtifactKindV1,
} from '../../../src/operations/candidate';
import {
  commitAcceptedCandidate,
  commitAcceptedCandidateForTesting,
  type CandidateCommitDependencyAuthority,
  type CommitAcceptedCandidateInput,
} from '../../../src/operations/candidate/commitAcceptedCandidate';
import { candidateCommitLedgerFor } from '../../../src/operations/candidate/candidateCommitLedger';
import { WorkspaceTesting } from '../../../src/testing';
import { candidateNode, EMPTY_RESOURCE_BUNDLE } from './_fixtures';

const digest = (hex: string): string => `sha256:${hex.repeat(64)}`;
const FAR_FUTURE = '2099-01-01T00:00:00.000Z';
const EMPTY_READ_SET: CandidateCommitDependencyReadSetV1 = Object.freeze({
  schemaVersion: 1,
  entries: Object.freeze([]),
});
const EMPTY_DEPENDENCY_STATE: CandidateCommitDependencyStateV1 = Object.freeze({
  schemaVersion: 1,
  entries: Object.freeze([]),
});

interface CommitFixture {
  readonly workspace: Awaited<ReturnType<typeof WorkspaceTesting.open>>;
  readonly page: WorkspacePage;
  readonly input: CommitAcceptedCandidateInput;
  readonly capability: CandidateCommitCapabilityV1;
  readonly dependencyAuthority: CandidateCommitDependencyAuthority & {
    readonly readCurrent: ReturnType<typeof vi.fn>;
  };
  readonly candidateRootId: string;
  readonly targetParentId: string | null;
  readonly unrelatedParentId: string | null;
  readonly anchorRootId: string | null;
}

function pageHash(page: WorkspacePage): string {
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(page.sceneGraph, page.sceneGraph.getRootIds()),
  );
}

function artifactRef<K extends FrontierArtifactKindV1>(input: {
  readonly kind: K;
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly sha256: string;
}) {
  return Object.freeze({
    tenantId: 'tenant-1',
    workspaceId: input.workspaceId,
    ownerId: 'owner-1',
    runId: 'run-1',
    artifactId: input.artifactId,
    kind: input.kind,
    sha256: input.sha256,
    byteLength: 128,
    expiresAt: FAR_FUTURE,
  });
}

function withAuthorizedDependency(fixture: CommitFixture): {
  readonly input: CommitAcceptedCandidateInput;
  readonly readSet: CandidateCommitDependencyReadSetV1;
  readonly state: CandidateCommitDependencyStateV1;
  readonly readCurrent: ReturnType<typeof vi.fn>;
} {
  const dependency = Object.freeze({
    kind: 'resource' as const,
    ref: artifactRef({
      kind: 'native-resources',
      workspaceId: fixture.workspace.getWorkspaceId(),
      artifactId: 'native-resources-1',
      sha256: digest('8'),
    }),
  });
  const readSet: CandidateCommitDependencyReadSetV1 = Object.freeze({
    schemaVersion: 1,
    entries: Object.freeze([dependency]),
  });
  const state: CandidateCommitDependencyStateV1 = Object.freeze({
    schemaVersion: 1,
    entries: Object.freeze([
      Object.freeze({
        dependencyHash: dependencyHashForCandidateCommit(dependency),
        authorizationEpoch: 11,
        tombstoneEpoch: 3,
        state: 'authorized' as const,
      }),
    ]),
  });
  const readCurrent = vi.fn(() => state);
  return {
    readSet,
    state,
    readCurrent,
    input: {
      ...fixture.input,
      capability: {
        ...fixture.capability,
        dependencyReadSetHash: hashCandidateCommitDependencyReadSet(readSet),
        expectedDependencyStateHash: hashCandidateCommitDependencyState(
          state,
          readSet,
        ),
      },
      dependencyReadSet: readSet,
      dependencyAuthority: { readCurrent },
    },
  };
}

async function createFixture(
  workspaceId = `commit-candidate-${crypto.randomUUID()}`,
  targetKind: 'top-level-canvas' | 'child-slot' = 'top-level-canvas',
  seedUnrelatedParent = false,
  anchorTarget = false,
): Promise<CommitFixture> {
  const workspace = await WorkspaceTesting.open({ workspaceId });
  const page = workspace.getPages()[0]!;
  const logicalPageId = page.id;
  const targetParentId =
    targetKind === 'child-slot' ? `target-parent-${crypto.randomUUID()}` : null;
  const unrelatedParentId = seedUnrelatedParent
    ? `unrelated-parent-${crypto.randomUUID()}`
    : null;
  const anchorRootId = anchorTarget
    ? `anchor-root-${crypto.randomUUID()}`
    : null;
  if (targetParentId) {
    page.sceneGraph.addNode(candidateNode(targetParentId, 'frame'));
    page.sceneGraph.addNode(
      candidateNode(
        `existing-child-${crypto.randomUUID()}`,
        'rect',
        targetParentId,
      ),
      targetParentId,
    );
  }
  if (unrelatedParentId) {
    page.sceneGraph.addNode(candidateNode(unrelatedParentId, 'frame'));
  }
  if (anchorRootId) {
    page.sceneGraph.addNode(candidateNode(anchorRootId, 'frame'));
  }
  const frozenSnapshot = encodeNativeSceneSnapshot(
    page.sceneGraph,
    page.sceneGraph.getRootIds(),
  );
  const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
  const authorization = createCandidatePlacementAuthorization({
    authorizationId: `authorization-${crypto.randomUUID()}`,
    sourceSnapshotHash: frozenSnapshotHash,
    scope: targetKind === 'child-slot' ? 'extend-section' : 'greenfield-screen',
    maxCreatedRoots: 1,
    page,
    target:
      targetKind === 'child-slot'
        ? {
            kind: 'child-slot',
            parentId: targetParentId!,
            anchorChildId: null,
            relation: 'append',
          }
        : {
            kind: 'top-level-canvas',
            anchorRootId,
            relation: anchorRootId ? 'right-of' : 'at-host-origin',
            hostOrigin: { x: 40, y: 60 },
            gap: 24,
          },
  });
  const candidateRootId = `candidate-root-${crypto.randomUUID()}`;
  const effectiveSourceHash = digest('1');
  const bound = await bindCandidatePlacement({
    candidateId: `candidate-${crypto.randomUUID()}`,
    logicalPageId,
    authorization,
    creationArtifact: {
      schemaVersion: 1,
      effectiveSourceHash,
      frozenTargetSnapshotHash: frozenSnapshotHash,
      operations: [
        {
          kind: 'insertNode',
          node: candidateNode(candidateRootId, 'frame'),
        },
      ],
    },
    sourceMap: {
      effectiveSourceHash,
      entries: [
        {
          sourceNodeId: 'source-root',
          nativeNodeIds: [candidateRootId],
          origin: 'generated',
        },
      ],
    },
    frozenSnapshot,
    frozenResources: EMPTY_RESOURCE_BUNDLE,
  });
  if (!bound.ok) throw new Error(bound.diagnostics[0]?.message);

  const operations = bound.cumulativeOperationsArtifact.operations;
  const resources = createCandidateImmutableResourceContext({
    snapshot: frozenSnapshot,
    resources: EMPTY_RESOURCE_BUNDLE,
  });
  const expectedRelevantTargetHash = hashCandidateCommitRelevantTarget({
    graph: page.sceneGraph,
    logicalPageId,
    authorization,
  });
  const expectedPlacementStateHash = hashCandidateCommitPlacementState({
    graph: page.sceneGraph,
    logicalPageId,
    authorization,
    placementBinding: bound.placementBinding,
    operations,
  });
  const capability: CandidateCommitCapabilityV1 = Object.freeze({
    schemaVersion: 1,
    capabilityId: `capability-${crypto.randomUUID()}`,
    runId: 'run-1',
    contextRef: artifactRef({
      kind: 'frontier-context',
      workspaceId,
      artifactId: 'context-1',
      sha256: digest('2'),
    }),
    portfolioContextEpoch: 4,
    finalGenerationPathManifestHash: digest('3'),
    decisionRef: artifactRef({
      kind: 'portfolio-decision',
      workspaceId,
      artifactId: 'decision-1',
      sha256: digest('4'),
    }),
    decisionHash: digest('4'),
    operationHash: bound.cumulativeOperationsHash,
    placementOperationHash: bound.placementBinding.placementOperationHash,
    placementBindingHash: bound.placementBindingHash,
    expectedRelevantTargetHash,
    dependencyReadSetHash: hashCandidateCommitDependencyReadSet(EMPTY_READ_SET),
    expectedDependencyStateHash: hashCandidateCommitDependencyState(
      EMPTY_DEPENDENCY_STATE,
      EMPTY_READ_SET,
    ),
    expectedPlacementStateHash,
    expiresAt: FAR_FUTURE,
    singleUseNonceHash: digest('5'),
  });
  const readCurrent = vi.fn(() => EMPTY_DEPENDENCY_STATE);
  const dependencyAuthority = Object.freeze({ readCurrent });
  const input: CommitAcceptedCandidateInput = {
    workspace,
    page,
    logicalPageId,
    capability,
    authorization,
    placementBinding: bound.placementBinding,
    operations,
    resources,
    dependencyReadSet: EMPTY_READ_SET,
    dependencyAuthority,
    receiptEvidence: {
      copyRiskDecisionHash: digest('6'),
      disciplinePolicyHash: digest('7'),
    },
    commitIdempotencyKey: `commit-key-${crypto.randomUUID()}`,
  };
  return {
    workspace,
    page,
    input,
    capability,
    dependencyAuthority,
    candidateRootId,
    targetParentId,
    unrelatedParentId,
    anchorRootId,
  };
}

function encodedState(fixture: CommitFixture): {
  readonly update: Uint8Array;
  readonly vector: Uint8Array;
  readonly pageHash: string;
  readonly undoDepth: number;
  readonly redoDepth: number;
} {
  return {
    update: Y.encodeStateAsUpdate(fixture.workspace.ydoc),
    vector: Y.encodeStateVector(fixture.workspace.ydoc),
    pageHash: pageHash(fixture.page),
    undoDepth: fixture.workspace.undo.undoStackLength,
    redoDepth: fixture.workspace.undo.manager.redoStack.length,
  };
}

function expectState(
  fixture: CommitFixture,
  expected: ReturnType<typeof encodedState>,
): void {
  expect(Y.encodeStateAsUpdate(fixture.workspace.ydoc)).toEqual(
    expected.update,
  );
  expect(Y.encodeStateVector(fixture.workspace.ydoc)).toEqual(expected.vector);
  expect(pageHash(fixture.page)).toBe(expected.pageHash);
  expect(fixture.workspace.undo.undoStackLength).toBe(expected.undoDepth);
  expect(fixture.workspace.undo.manager.redoStack.length).toBe(
    expected.redoDepth,
  );
}

describe('commitAcceptedCandidate', () => {
  it('keeps fault and clock seams out of the public commit boundary', () => {
    expect(commitAcceptedCandidate).toHaveLength(1);
    expect(candidatePublicApi).not.toHaveProperty(
      'commitAcceptedCandidateForTesting',
    );
  });

  it('commits one P4a cumulative batch and durable receipt as one update and one undo item', async () => {
    const fixture = await createFixture('commit-candidate-success');
    try {
      const beforeHash = pageHash(fixture.page);
      const beforeUndo = fixture.workspace.undo.undoStackLength;
      const updates: Uint8Array[] = [];
      const onUpdate = (update: Uint8Array, origin: unknown) => {
        if (origin !== EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN)
          updates.push(update);
      };
      fixture.workspace.ydoc.on('update', onUpdate);
      const runner = new WorkspaceActionRunner(fixture.workspace, {
        ownerId: 'commit-test-owner',
      });
      let committedOrigin: WorkspaceActionOrigin | undefined;
      runner.subscribeCommitted(({ origin }) => {
        committedOrigin = origin;
      });

      const result = await commitAcceptedCandidate({
        ...fixture.input,
        runner,
      });
      fixture.workspace.ydoc.off('update', onUpdate);

      if (!result.ok) {
        throw new Error(
          `${result.diagnostic.code}: ${result.diagnostic.message}`,
        );
      }
      expect(result.ok).toBe(true);
      expect(result.replayed).toBe(false);
      expect(result.captureBaselineAuthority).not.toBeNull();
      expect(Object.keys(result).sort()).toEqual(
        ['ok', 'receipt', 'replayed'].sort(),
      );
      expect(updates).toHaveLength(1);
      expect(fixture.workspace.undo.undoStackLength).toBe(beforeUndo + 1);
      expect(fixture.workspace.undo.peekUndoLabel()).toBe('Apply AI design');
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeDefined();
      expect(result.receipt).toMatchObject({
        commitIdempotencyKey: fixture.input.commitIdempotencyKey,
        capabilityHash: hashCandidateCommitCapability(fixture.capability),
        decisionHash: fixture.capability.decisionHash,
        operationHash: fixture.capability.operationHash,
        placementOperationHash: fixture.capability.placementOperationHash,
        previousSnapshotHash: beforeHash,
        committedSnapshotHash: pageHash(fixture.page),
        createdRootNodeIds: [fixture.candidateRootId],
        touchedParentNodeIds: [],
        undoGroupId: committedOrigin?.actionId,
      });
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.receipt)).toBe(true);
      expect(fixture.dependencyAuthority.readCurrent).toHaveBeenCalledOnce();

      const ledger = candidateCommitLedgerFor(fixture.workspace);
      expect(ledger.readReceipt(fixture.input.commitIdempotencyKey)).toEqual(
        result.receipt,
      );
      expect(
        ledger.readNonce(fixture.capability.singleUseNonceHash),
      ).not.toBeNull();

      await fixture.workspace.undo.undoAsync();
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();
      expect(ledger.readReceipt(fixture.input.commitIdempotencyKey)).toEqual(
        result.receipt,
      );
      const redoDepthWhileUndone =
        fixture.workspace.undo.manager.redoStack.length;
      const authorityCallsWhileUndone =
        fixture.dependencyAuthority.readCurrent.mock.calls.length;
      const replayWhileUndone = await commitAcceptedCandidate(fixture.input);
      expect(replayWhileUndone).toEqual({
        ok: true,
        receipt: result.receipt,
        replayed: true,
      });
      if (replayWhileUndone.ok) {
        expect(replayWhileUndone.captureBaselineAuthority).toBe(
          result.captureBaselineAuthority,
        );
      }
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();
      expect(fixture.workspace.undo.manager.redoStack.length).toBe(
        redoDepthWhileUndone,
      );
      expect(fixture.dependencyAuthority.readCurrent).toHaveBeenCalledTimes(
        authorityCallsWhileUndone,
      );
      await fixture.workspace.undo.redoAsync();
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeDefined();

      const updateCount = updates.length;
      const undoDepth = fixture.workspace.undo.undoStackLength;
      const authorityCalls =
        fixture.dependencyAuthority.readCurrent.mock.calls.length;
      const replay = await commitAcceptedCandidate(fixture.input);
      expect(replay).toEqual({
        ok: true,
        receipt: result.receipt,
        replayed: true,
      });
      if (replay.ok) {
        expect(replay.captureBaselineAuthority).toBe(
          result.captureBaselineAuthority,
        );
      }
      expect(updates).toHaveLength(updateCount);
      expect(fixture.workspace.undo.undoStackLength).toBe(undoDepth);
      expect(fixture.dependencyAuthority.readCurrent).toHaveBeenCalledTimes(
        authorityCalls,
      );

      const hydrated = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'commit-candidate-success' },
        Y.encodeStateAsUpdate(fixture.workspace.ydoc),
      );
      try {
        const hydratedPage = hydrated.getPage(fixture.page.id)!;
        const hydratedUpdates: Uint8Array[] = [];
        hydrated.ydoc.on('update', (update) => hydratedUpdates.push(update));
        const hydratedReplay = await commitAcceptedCandidate({
          ...fixture.input,
          workspace: hydrated,
          page: hydratedPage,
        });
        expect(hydratedReplay).toEqual({
          ok: true,
          receipt: result.receipt,
          replayed: true,
        });
        expect(hydratedUpdates).toEqual([]);
        expect(hydrated.undo.undoStackLength).toBe(0);
      } finally {
        await hydrated.destroy();
      }
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('commits a child-slot candidate and records its touched parent', async () => {
    const fixture = await createFixture(
      'commit-candidate-child-slot',
      'child-slot',
    );
    try {
      const beforeUndo = fixture.workspace.undo.undoStackLength;
      const updates: Uint8Array[] = [];
      fixture.workspace.ydoc.on('update', (update, origin) => {
        if (origin !== EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN)
          updates.push(update);
      });

      const result = await commitAcceptedCandidate(fixture.input);

      if (!result.ok) {
        throw new Error(
          `${result.diagnostic.code}: ${result.diagnostic.message}`,
        );
      }
      expect(result.replayed).toBe(false);
      expect(result.receipt.createdRootNodeIds).toEqual([
        fixture.candidateRootId,
      ]);
      expect(result.receipt.touchedParentNodeIds).toEqual([
        fixture.targetParentId,
      ]);
      expect(
        fixture.page.sceneGraph.getChildIds(fixture.targetParentId!),
      ).toContain(fixture.candidateRootId);
      expect(updates).toHaveLength(1);
      expect(fixture.workspace.undo.undoStackLength).toBe(beforeUndo + 1);
      expect(fixture.workspace.undo.peekUndoLabel()).toBe('Apply AI design');
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it.each([
    ['operation-hash-mismatch', 'operationHash'],
    ['placement-operation-hash-mismatch', 'placementOperationHash'],
    ['placement-binding-hash-mismatch', 'placementBindingHash'],
    ['dependency-read-set-hash-mismatch', 'dependencyReadSetHash'],
  ] as const)(
    'rejects static %s before dry-run with exact zero writes',
    async (code, field) => {
      const fixture = await createFixture(`commit-static-${field}`);
      try {
        const before = encodedState(fixture);
        const onDryRunWorkspaceCreated = vi.fn();
        const capability = { ...fixture.capability, [field]: digest('f') };

        const result = await commitAcceptedCandidateForTesting(
          { ...fixture.input, capability },
          { onDryRunWorkspaceCreated },
        );

        expect(result).toMatchObject({
          ok: false,
          stale: false,
          diagnostic: { code },
        });
        expect(onDryRunWorkspaceCreated).not.toHaveBeenCalled();
        expect(fixture.dependencyAuthority.readCurrent).not.toHaveBeenCalled();
        expectState(fixture, before);
      } finally {
        await fixture.workspace.destroy();
      }
    },
  );

  it('rejects expiry and live CAS mismatches without consuming the nonce', async () => {
    const fixture = await createFixture('commit-candidate-stale');
    try {
      const cases = [
        {
          code: 'capability-expired',
          capability: {
            ...fixture.capability,
            expiresAt: '2020-01-01T00:00:00.000Z',
          },
        },
        {
          code: 'relevant-target-stale',
          capability: {
            ...fixture.capability,
            expectedRelevantTargetHash: digest('e'),
          },
        },
        {
          code: 'placement-state-stale',
          capability: {
            ...fixture.capability,
            expectedPlacementStateHash: digest('d'),
          },
        },
      ] as const;
      for (const entry of cases) {
        const before = encodedState(fixture);
        const result = await commitAcceptedCandidate({
          ...fixture.input,
          capability: entry.capability,
        });
        expect(result).toMatchObject({
          ok: false,
          stale: true,
          diagnostic: { code: entry.code },
        });
        expectState(fixture, before);
        expect(
          candidateCommitLedgerFor(fixture.workspace).readReceipt(
            fixture.input.commitIdempotencyKey,
          ),
        ).toBeNull();
      }
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('classifies a placement target already stale at dry-run as stale', async () => {
    const fixture = await createFixture('commit-candidate-preexisting-stale');
    try {
      fixture.page.sceneGraph.addNode(candidateNode('preexisting-user-root'));
      const afterUserEdit = encodedState(fixture);

      const result = await commitAcceptedCandidate(fixture.input);

      expect(result).toMatchObject({
        ok: false,
        stale: true,
        diagnostic: { code: 'stale-placement-target' },
      });
      expectState(fixture, afterUserEdit);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('enforces idempotency conflicts and nonce single use without new writes', async () => {
    const fixture = await createFixture('commit-candidate-conflicts');
    try {
      const first = await commitAcceptedCandidate(fixture.input);
      if (!first.ok) {
        throw new Error(
          `${first.diagnostic.code}: ${first.diagnostic.message}`,
        );
      }
      expect(first.ok).toBe(true);

      const beforeConflict = encodedState(fixture);
      const conflict = await commitAcceptedCandidate({
        ...fixture.input,
        capability: {
          ...fixture.capability,
          capabilityId: `other-${crypto.randomUUID()}`,
        },
      });
      expect(conflict).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'idempotency-conflict' },
      });
      expectState(fixture, beforeConflict);

      const used = await commitAcceptedCandidate({
        ...fixture.input,
        commitIdempotencyKey: `other-key-${crypto.randomUUID()}`,
      });
      expect(used).toMatchObject({
        ok: false,
        stale: true,
        diagnostic: { code: 'capability-used' },
      });
      expectState(fixture, beforeConflict);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('fails replay closed when receipt placement evidence is tampered', async () => {
    const fixture = await createFixture('commit-candidate-receipt-tamper');
    try {
      const first = await commitAcceptedCandidate(fixture.input);
      if (!first.ok) {
        throw new Error(
          `${first.diagnostic.code}: ${first.diagnostic.message}`,
        );
      }
      const root = fixture.workspace.ydoc.getMap<unknown>('candidateCommits');
      const receipts = root.get('receipts');
      if (!(receipts instanceof Y.Map)) throw new Error('missing receipt map');
      const [receiptKey, receiptJson] = [...receipts.entries()][0] as [
        string,
        string,
      ];
      const receipt = JSON.parse(receiptJson) as Record<string, unknown>;
      receipts.set(
        receiptKey,
        canonicalJsonStringify({
          ...receipt,
          committedSnapshotHash: digest('a'),
          createdRootNodeIds: ['tampered-root'],
        }),
      );

      const replay = await commitAcceptedCandidate(fixture.input);

      expect(replay).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'corrupt-commit-ledger' },
      });
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('fails replay closed when only the live snapshot evidence is tampered', async () => {
    const fixture = await createFixture(
      'commit-candidate-snapshot-evidence-tamper',
    );
    try {
      const first = await commitAcceptedCandidate(fixture.input);
      if (!first.ok) {
        throw new Error(
          `${first.diagnostic.code}: ${first.diagnostic.message}`,
        );
      }
      const root = fixture.workspace.ydoc.getMap<unknown>('candidateCommits');
      const receipts = root.get('receipts');
      if (!(receipts instanceof Y.Map)) throw new Error('missing receipt map');
      const [receiptKey, receiptJson] = [...receipts.entries()][0] as [
        string,
        string,
      ];
      const receipt = JSON.parse(receiptJson) as Record<string, unknown>;
      receipts.set(
        receiptKey,
        canonicalJsonStringify({
          ...receipt,
          committedSnapshotHash: digest('a'),
        }),
      );

      const replay = await commitAcceptedCandidate(fixture.input);

      expect(replay).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'corrupt-commit-ledger' },
      });
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('serializes concurrent identical calls into one commit and one replay', async () => {
    const fixture = await createFixture('commit-candidate-concurrent');
    try {
      const updates: Uint8Array[] = [];
      fixture.workspace.ydoc.on('update', (update, origin) => {
        if (origin !== EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN)
          updates.push(update);
      });

      const results = await Promise.all([
        commitAcceptedCandidate(fixture.input),
        commitAcceptedCandidate(fixture.input),
      ]);

      expect(
        results.filter((result) => result.ok && !result.replayed),
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.ok && result.replayed),
      ).toHaveLength(1);
      expect(updates).toHaveLength(1);
      expect(fixture.workspace.undo.undoStackLength).toBe(1);
      expect(fixture.dependencyAuthority.readCurrent).toHaveBeenCalledOnce();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('serializes different keys sharing one nonce into one commit and one used-capability failure', async () => {
    const fixture = await createFixture('commit-candidate-concurrent-nonce');
    try {
      const updates: Uint8Array[] = [];
      fixture.workspace.ydoc.on('update', (update, origin) => {
        if (origin !== EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN)
          updates.push(update);
      });

      const results = await Promise.all([
        commitAcceptedCandidate(fixture.input),
        commitAcceptedCandidate({
          ...fixture.input,
          commitIdempotencyKey: `other-key-${crypto.randomUUID()}`,
        }),
      ]);

      expect(
        results.filter((result) => result.ok && !result.replayed),
      ).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([
        expect.objectContaining({
          stale: true,
          diagnostic: expect.objectContaining({ code: 'capability-used' }),
        }),
      ]);
      expect(updates).toHaveLength(1);
      expect(fixture.workspace.undo.undoStackLength).toBe(1);
      expect(fixture.dependencyAuthority.readCurrent).toHaveBeenCalledOnce();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it.each([
    ['revoked', 11, 3],
    ['tombstoned', 11, 4],
    ['authorized', 12, 3],
  ] as const)(
    'rejects dependency state %s at authorization epoch %s and tombstone epoch %s',
    async (stateName, authorizationEpoch, tombstoneEpoch) => {
      const fixture = await createFixture(
        `commit-candidate-dependency-${stateName}-${authorizationEpoch}-${tombstoneEpoch}`,
      );
      try {
        const dependent = withAuthorizedDependency(fixture);
        const observed: CandidateCommitDependencyStateV1 = {
          schemaVersion: 1,
          entries: [
            {
              ...dependent.state.entries[0]!,
              authorizationEpoch,
              tombstoneEpoch,
              state: stateName,
            },
          ],
        };
        const readCurrent = vi.fn(() => observed);
        const before = encodedState(fixture);

        const result = await commitAcceptedCandidate({
          ...dependent.input,
          dependencyAuthority: { readCurrent },
        });

        expect(result).toMatchObject({
          ok: false,
          stale: true,
          diagnostic: { code: 'dependency-state-stale' },
        });
        expect(readCurrent).toHaveBeenCalledOnce();
        expectState(fixture, before);
      } finally {
        await fixture.workspace.destroy();
      }
    },
  );

  it.each([
    [
      'throws',
      () => {
        throw new Error('authority offline');
      },
    ],
    ['malformed', () => ({ schemaVersion: 1, entries: [] })],
    [
      'async',
      (state: CandidateCommitDependencyStateV1) => Promise.resolve(state),
    ],
  ] as const)(
    'fails closed when dependency authority %s',
    async (_caseName, behavior) => {
      const fixture = await createFixture(
        `commit-candidate-authority-${_caseName}`,
      );
      try {
        const dependent = withAuthorizedDependency(fixture);
        const readCurrent = vi.fn(() => behavior(dependent.state));
        const before = encodedState(fixture);

        const result = await commitAcceptedCandidate({
          ...dependent.input,
          dependencyAuthority: { readCurrent },
        });

        expect(result).toMatchObject({
          ok: false,
          stale: false,
          diagnostic: { code: 'dependency-authority-unavailable' },
        });
        expect(readCurrent).toHaveBeenCalledOnce();
        expectState(fixture, before);
      } finally {
        await fixture.workspace.destroy();
      }
    },
  );

  it('rejects an accessor-backed authority result without invoking then', async () => {
    const fixture = await createFixture(
      'commit-candidate-authority-then-accessor',
    );
    try {
      const dependent = withAuthorizedDependency(fixture);
      let thenReads = 0;
      const readCurrent = vi.fn(() =>
        Object.defineProperty({}, 'then', {
          enumerable: true,
          get() {
            thenReads += 1;
            return () => undefined;
          },
        }),
      );
      const before = encodedState(fixture);

      const result = await commitAcceptedCandidate({
        ...dependent.input,
        dependencyAuthority: { readCurrent },
      });

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'dependency-authority-unavailable' },
      });
      expect(thenReads).toBe(0);
      expect(readCurrent).toHaveBeenCalledOnce();
      expectState(fixture, before);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rejects a dependency read set outside the capability owner scope', async () => {
    const fixture = await createFixture('commit-candidate-dependency-owner');
    try {
      const dependent = withAuthorizedDependency(fixture);
      const dependency = {
        ...dependent.readSet.entries[0]!,
        ref: {
          ...dependent.readSet.entries[0]!.ref,
          ownerId: 'another-owner',
        },
      };
      const readSet: CandidateCommitDependencyReadSetV1 = {
        schemaVersion: 1,
        entries: [dependency],
      };
      const state: CandidateCommitDependencyStateV1 = {
        schemaVersion: 1,
        entries: [
          {
            ...dependent.state.entries[0]!,
            dependencyHash: dependencyHashForCandidateCommit(dependency),
          },
        ],
      };
      const before = encodedState(fixture);
      const onDryRunWorkspaceCreated = vi.fn();

      const result = await commitAcceptedCandidateForTesting(
        {
          ...dependent.input,
          capability: {
            ...fixture.capability,
            dependencyReadSetHash:
              hashCandidateCommitDependencyReadSet(readSet),
            expectedDependencyStateHash: hashCandidateCommitDependencyState(
              state,
              readSet,
            ),
          },
          dependencyReadSet: readSet,
          dependencyAuthority: { readCurrent: () => state },
        },
        { onDryRunWorkspaceCreated },
      );

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'invalid-commit-contract' },
      });
      expect(onDryRunWorkspaceCreated).not.toHaveBeenCalled();
      expectState(fixture, before);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rejects a workspace-scoped capability against another workspace', async () => {
    const fixture = await createFixture('commit-candidate-workspace-mismatch');
    try {
      const before = encodedState(fixture);
      const capability = {
        ...fixture.capability,
        contextRef: {
          ...fixture.capability.contextRef,
          workspaceId: 'another-workspace',
        },
        decisionRef: {
          ...fixture.capability.decisionRef,
          workspaceId: 'another-workspace',
        },
      };

      const result = await commitAcceptedCandidate({
        ...fixture.input,
        capability,
      });

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'workspace-mismatch' },
      });
      expectState(fixture, before);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rechecks the relevant target after dry-run and preserves the intervening user edit', async () => {
    const fixture = await createFixture('commit-candidate-target-seam');
    try {
      let afterUserEdit: ReturnType<typeof encodedState> | undefined;

      const result = await commitAcceptedCandidateForTesting(fixture.input, {
        beforeTargetCommit: () => {
          fixture.page.sceneGraph.addNode(candidateNode('user-root', 'frame'));
          afterUserEdit = encodedState(fixture);
        },
      });

      expect(result).toMatchObject({
        ok: false,
        stale: true,
        diagnostic: { code: 'relevant-target-stale' },
      });
      expect(afterUserEdit).toBeDefined();
      expectState(fixture, afterUserEdit!);
      expect(fixture.page.sceneGraph.getNode('user-root')).toBeDefined();
      expect(
        candidateCommitLedgerFor(fixture.workspace).readReceipt(
          fixture.input.commitIdempotencyKey,
        ),
      ).toBeNull();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rejects a moved placement anchor after dry-run', async () => {
    const fixture = await createFixture(
      'commit-candidate-anchor-move',
      'top-level-canvas',
      false,
      true,
    );
    try {
      let afterAnchorMove: ReturnType<typeof encodedState> | undefined;

      const result = await commitAcceptedCandidateForTesting(fixture.input, {
        beforeTargetCommit: () => {
          fixture.page.sceneGraph.updateComponent(
            fixture.anchorRootId!,
            'transform',
            { x: 100 },
          );
          afterAnchorMove = encodedState(fixture);
        },
      });

      expect(result).toMatchObject({
        ok: false,
        stale: true,
        diagnostic: { code: 'relevant-target-stale' },
      });
      expect(afterAnchorMove).toBeDefined();
      expectState(fixture, afterAnchorMove!);
      expect(
        fixture.page.sceneGraph.getNode(fixture.anchorRootId!)?.components
          .transform.x,
      ).toBe(100);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it.each(['child-order', 'layout'] as const)(
    'rejects a changed child-slot %s after dry-run',
    async (change) => {
      const fixture = await createFixture(
        `commit-candidate-child-${change}`,
        'child-slot',
      );
      try {
        let afterEdit: ReturnType<typeof encodedState> | undefined;

        const result = await commitAcceptedCandidateForTesting(fixture.input, {
          beforeTargetCommit: () => {
            if (change === 'child-order') {
              fixture.page.sceneGraph.addNode(
                candidateNode(
                  `intervening-child-${crypto.randomUUID()}`,
                  'rect',
                  fixture.targetParentId,
                ),
                fixture.targetParentId,
              );
            } else {
              fixture.page.sceneGraph.updateComponent(
                fixture.targetParentId!,
                'children',
                {
                  flexLayout: {
                    ...DEFAULT_FLEX_LAYOUT,
                    direction: 'horizontal',
                  },
                },
              );
            }
            afterEdit = encodedState(fixture);
          },
        });

        expect(result).toMatchObject({
          ok: false,
          stale: true,
          diagnostic: { code: 'relevant-target-stale' },
        });
        expect(afterEdit).toBeDefined();
        expectState(fixture, afterEdit!);
      } finally {
        await fixture.workspace.destroy();
      }
    },
  );

  it('detects a candidate id collision outside the relevant target slice', async () => {
    const fixture = await createFixture(
      'commit-candidate-id-collision',
      'top-level-canvas',
      true,
    );
    try {
      let afterCollision: ReturnType<typeof encodedState> | undefined;

      const result = await commitAcceptedCandidateForTesting(fixture.input, {
        beforeTargetCommit: () => {
          fixture.page.sceneGraph.addNode(
            candidateNode(
              fixture.candidateRootId,
              'rect',
              fixture.unrelatedParentId,
            ),
            fixture.unrelatedParentId,
          );
          afterCollision = encodedState(fixture);
        },
      });

      expect(result).toMatchObject({
        ok: false,
        stale: true,
        diagnostic: { code: 'placement-state-stale' },
      });
      expect(afterCollision).toBeDefined();
      expectState(fixture, afterCollision!);
      expect(
        fixture.page.sceneGraph.getParent(fixture.candidateRootId)?.id,
      ).toBe(fixture.unrelatedParentId);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('keeps a truly unrelated edit on another page eligible', async () => {
    const fixture = await createFixture('commit-candidate-unrelated-page');
    try {
      let unrelatedPageId: string | undefined;

      const result = await commitAcceptedCandidateForTesting(fixture.input, {
        beforeTargetCommit: () => {
          unrelatedPageId = fixture.workspace.addPage('Unrelated page');
          const unrelatedPage = fixture.workspace.getPage(unrelatedPageId)!;
          unrelatedPage.sceneGraph.addNode(
            candidateNode('unrelated-page-root'),
          );
        },
      });

      if (!result.ok) {
        throw new Error(
          `${result.diagnostic.code}: ${result.diagnostic.message}`,
        );
      }
      expect(result.replayed).toBe(false);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeDefined();
      expect(
        fixture.workspace
          .getPage(unrelatedPageId!)
          ?.sceneGraph.getNode('unrelated-page-root'),
      ).toBeDefined();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('keeps an unrelated same-page edit eligible and records the live snapshot transition', async () => {
    const fixture = await createFixture(
      'commit-candidate-unrelated-same-page',
      'top-level-canvas',
      true,
    );
    try {
      let previousSnapshotHash: string | undefined;

      const result = await commitAcceptedCandidateForTesting(fixture.input, {
        beforeTargetCommit: () => {
          fixture.page.sceneGraph.updateNode(fixture.unrelatedParentId!, {
            name: 'Unrelated concurrent edit',
          });
          previousSnapshotHash = pageHash(fixture.page);
        },
      });

      if (!result.ok) {
        throw new Error(
          `${result.diagnostic.code}: ${result.diagnostic.message}`,
        );
      }
      expect(result.replayed).toBe(false);
      expect(result.receipt.previousSnapshotHash).toBe(previousSnapshotHash);
      expect(result.receipt.committedSnapshotHash).toBe(pageHash(fixture.page));
      expect(result.receipt.committedSnapshotHash).not.toBe(
        parseCandidatePlacementBinding(fixture.input.placementBinding)
          .postPlacementSnapshotHash,
      );
      expect(
        fixture.page.sceneGraph.getNode(fixture.unrelatedParentId!)?.name,
      ).toBe('Unrelated concurrent edit');
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeDefined();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rolls back the scene and ledger when execution fails after a partial target write', async () => {
    const fixture = await createFixture('commit-candidate-partial-execution');
    try {
      const before = encodedState(fixture);

      const result = await commitAcceptedCandidateForTesting(fixture.input, {
        afterTargetOperationApplied: (operationIndex) => {
          if (operationIndex === 0) throw new Error('injected target failure');
        },
      });

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'apply-failed' },
      });
      expect(pageHash(fixture.page)).toBe(before.pageHash);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();
      expect(fixture.workspace.undo.undoStackLength).toBe(before.undoDepth);
      expect(fixture.workspace.undo.manager.redoStack.length).toBe(
        before.redoDepth,
      );
      const ledger = candidateCommitLedgerFor(fixture.workspace);
      expect(ledger.readReceipt(fixture.input.commitIdempotencyKey)).toBeNull();
      expect(
        ledger.readNonce(fixture.capability.singleUseNonceHash),
      ).toBeNull();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('restores receipt and nonce state when the ledger write fails after mutating', async () => {
    const fixture = await createFixture(
      'commit-candidate-ledger-write-failure',
    );
    const ledger = candidateCommitLedgerFor(fixture.workspace);
    const originalWrite = ledger.writeSuccess.bind(ledger);
    const writeSpy = vi
      .spyOn(ledger, 'writeSuccess')
      .mockImplementation((input) => {
        originalWrite(input);
        throw new Error('injected ledger write failure');
      });
    try {
      const before = encodedState(fixture);

      const result = await commitAcceptedCandidate(fixture.input);

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'apply-failed' },
      });
      expect(pageHash(fixture.page)).toBe(before.pageHash);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();
      expect(fixture.workspace.undo.undoStackLength).toBe(before.undoDepth);
      expect(fixture.workspace.undo.manager.redoStack.length).toBe(
        before.redoDepth,
      );
      expect(ledger.readReceipt(fixture.input.commitIdempotencyKey)).toBeNull();
      expect(
        ledger.readNonce(fixture.capability.singleUseNonceHash),
      ).toBeNull();
    } finally {
      writeSpy.mockRestore();
      await fixture.workspace.destroy();
    }
  });

  it('restores scene and ledger when action commit cleanup fails', async () => {
    const fixture = await createFixture('commit-candidate-cleanup-failure');
    const originalRemove = fixture.workspace.undo.removeTrackedOrigin.bind(
      fixture.workspace.undo,
    );
    let injected = false;
    const removeSpy = vi
      .spyOn(fixture.workspace.undo, 'removeTrackedOrigin')
      .mockImplementation((origin) => {
        if (!injected) {
          injected = true;
          throw new Error('injected commit cleanup failure');
        }
        originalRemove(origin);
      });
    try {
      const before = encodedState(fixture);

      const result = await commitAcceptedCandidate(fixture.input);

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'apply-failed' },
      });
      expect(pageHash(fixture.page)).toBe(before.pageHash);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();
      expect(fixture.workspace.undo.undoStackLength).toBe(before.undoDepth);
      expect(fixture.workspace.undo.manager.redoStack.length).toBe(
        before.redoDepth,
      );
      const ledger = candidateCommitLedgerFor(fixture.workspace);
      expect(ledger.readReceipt(fixture.input.commitIdempotencyKey)).toBeNull();
      expect(
        ledger.readNonce(fixture.capability.singleUseNonceHash),
      ).toBeNull();
    } finally {
      removeSpy.mockRestore();
      await fixture.workspace.destroy();
    }
  });

  it('rejects an action runner attached to another workspace before dry-run', async () => {
    const fixture = await createFixture('commit-candidate-runner-owner');
    const other = await WorkspaceTesting.open({
      workspaceId: 'commit-candidate-other-runner-owner',
    });
    try {
      const before = encodedState(fixture);
      const otherBefore = Y.encodeStateAsUpdate(other.ydoc);
      const onDryRunWorkspaceCreated = vi.fn();

      const result = await commitAcceptedCandidateForTesting(
        {
          ...fixture.input,
          runner: new WorkspaceActionRunner(other),
        },
        { onDryRunWorkspaceCreated },
      );

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'invalid-commit-contract' },
      });
      expect(onDryRunWorkspaceCreated).not.toHaveBeenCalled();
      expectState(fixture, before);
      expect(Y.encodeStateAsUpdate(other.ydoc)).toEqual(otherBefore);
    } finally {
      await other.destroy();
      await fixture.workspace.destroy();
    }
  });

  it('rejects a runner that shadows its workspace ownership check', async () => {
    const fixture = await createFixture('commit-candidate-shadowed-runner');
    const other = await WorkspaceTesting.open({
      workspaceId: 'commit-candidate-shadowed-runner-other',
    });
    try {
      const runner = new WorkspaceActionRunner(other);
      Object.defineProperty(runner, 'isForWorkspace', {
        value: () => true,
      });
      const before = encodedState(fixture);
      const onDryRunWorkspaceCreated = vi.fn();

      const result = await commitAcceptedCandidateForTesting(
        { ...fixture.input, runner },
        { onDryRunWorkspaceCreated },
      );

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'invalid-commit-contract' },
      });
      expect(onDryRunWorkspaceCreated).not.toHaveBeenCalled();
      expectState(fixture, before);
    } finally {
      await other.destroy();
      await fixture.workspace.destroy();
    }
  });

  it('rejects accessor-backed outer command fields without invoking them', async () => {
    const fixture = await createFixture('commit-candidate-command-accessor');
    try {
      let reads = 0;
      const hostile = { ...fixture.input } as CommitAcceptedCandidateInput;
      Object.defineProperty(hostile, 'capability', {
        configurable: true,
        enumerable: true,
        get() {
          reads += 1;
          return fixture.capability;
        },
      });
      const before = encodedState(fixture);
      const onDryRunWorkspaceCreated = vi.fn();

      const result = await commitAcceptedCandidateForTesting(hostile, {
        onDryRunWorkspaceCreated,
      });

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'invalid-commit-contract' },
      });
      expect(reads).toBe(0);
      expect(onDryRunWorkspaceCreated).not.toHaveBeenCalled();
      expectState(fixture, before);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rejects an accessor-backed dependency authority without invoking it', async () => {
    const fixture = await createFixture('commit-candidate-authority-accessor');
    try {
      let reads = 0;
      const dependencyAuthority = Object.defineProperty({}, 'readCurrent', {
        enumerable: true,
        get() {
          reads += 1;
          return () => EMPTY_DEPENDENCY_STATE;
        },
      }) as CandidateCommitDependencyAuthority;
      const before = encodedState(fixture);
      const onDryRunWorkspaceCreated = vi.fn();

      const result = await commitAcceptedCandidateForTesting(
        { ...fixture.input, dependencyAuthority },
        { onDryRunWorkspaceCreated },
      );

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'invalid-commit-contract' },
      });
      expect(reads).toBe(0);
      expect(onDryRunWorkspaceCreated).not.toHaveBeenCalled();
      expectState(fixture, before);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rejects accessor-backed immutable resource fields without invoking them', async () => {
    const fixture = await createFixture('commit-candidate-resource-accessor');
    try {
      let reads = 0;
      const resources = { ...fixture.input.resources };
      Object.defineProperty(resources, 'snapshot', {
        configurable: true,
        enumerable: true,
        get() {
          reads += 1;
          return fixture.input.resources.snapshot;
        },
      });
      const before = encodedState(fixture);
      const onDryRunWorkspaceCreated = vi.fn();

      const result = await commitAcceptedCandidateForTesting(
        { ...fixture.input, resources },
        { onDryRunWorkspaceCreated },
      );

      expect(result).toMatchObject({
        ok: false,
        stale: false,
        diagnostic: { code: 'invalid-commit-contract' },
      });
      expect(reads).toBe(0);
      expect(onDryRunWorkspaceCreated).not.toHaveBeenCalled();
      expectState(fixture, before);
    } finally {
      await fixture.workspace.destroy();
    }
  });
});
