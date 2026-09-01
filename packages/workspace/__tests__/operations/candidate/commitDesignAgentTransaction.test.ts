import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { hashCanonicalJsonValue } from '@repo/shared';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspacePage } from '../../../src/doc/WorkspacePage';
import {
  bindCandidatePlacement,
  createCandidateImmutableResourceContext,
  createCandidatePlacementAuthorization,
  hashCandidateCommitCapability,
  hashCandidateCommitDependencyReadSet,
  hashCandidateCommitDependencyState,
  hashCandidateCommitPlacementState,
  hashCandidateCommitRelevantTarget,
  type CandidateCommitCapabilityV1,
  type CandidateCommitDependencyReadSetV1,
  type CandidateCommitDependencyStateV1,
  type FrontierArtifactKindV1,
} from '../../../src/operations/candidate';
import type { CommitAcceptedCandidateInput } from '../../../src/operations/candidate/commitAcceptedCandidate';
import {
  commitDesignAgentTransaction,
  commitDesignAgentTransactionForTesting,
  type CommitDesignAgentTransactionInputV1,
} from '../../../src/operations/candidate/commitDesignAgentTransaction';
import type { DesignAgentCommitAuthorizationV1 } from '../../../src/operations/candidate/designAgentCommitContracts';
import { createDesignAgentCommitReceipt } from '../../../src/operations/candidate/designAgentCommitContracts';
import { designAgentCommitLedgerFor } from '../../../src/operations/candidate/designAgentCommitLedger';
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

function pageHash(page: WorkspacePage): string {
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(page.sceneGraph, page.sceneGraph.getRootIds()),
  );
}

function frontierArtifactRef<K extends FrontierArtifactKindV1>(input: {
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

function designArtifactRef(
  workspaceId: string,
  kind: 'design-agent-inverse' | 'design-agent-outbox-payload',
  artifactId: string,
  sha256: string,
) {
  return Object.freeze({
    tenantId: 'tenant-1',
    workspaceId,
    ownerId: 'owner-1',
    runId: 'run-1',
    artifactId,
    kind,
    sha256,
    byteLength: 128,
    expiresAt: FAR_FUTURE,
  });
}

interface DesignCommitFixture {
  readonly workspace: Awaited<ReturnType<typeof WorkspaceTesting.open>>;
  readonly page: WorkspacePage;
  readonly candidateRootId: string;
  readonly input: CommitDesignAgentTransactionInputV1;
}

function changeAuthorization(
  input: CommitDesignAgentTransactionInputV1,
  change: (authorization: Record<string, unknown>) => void,
): CommitDesignAgentTransactionInputV1 {
  const authorization = structuredClone(
    input.authorization,
  ) as unknown as Record<string, unknown>;
  change(authorization);
  return {
    candidate: input.candidate,
    authorization: authorization as unknown as DesignAgentCommitAuthorizationV1,
  };
}

async function createFixture(): Promise<DesignCommitFixture> {
  const workspaceId = `design-agent-commit-${crypto.randomUUID()}`;
  const workspace = await WorkspaceTesting.open({ workspaceId });
  const page = workspace.getPages()[0]!;
  const frozenSnapshot = encodeNativeSceneSnapshot(
    page.sceneGraph,
    page.sceneGraph.getRootIds(),
  );
  const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
  const authorization = createCandidatePlacementAuthorization({
    authorizationId: `authorization-${crypto.randomUUID()}`,
    sourceSnapshotHash: frozenSnapshotHash,
    scope: 'greenfield-screen',
    maxCreatedRoots: 1,
    page,
    target: {
      kind: 'top-level-canvas',
      anchorRootId: null,
      relation: 'at-host-origin',
      hostOrigin: { x: 40, y: 60 },
      gap: 24,
    },
  });
  const candidateRootId = `candidate-root-${crypto.randomUUID()}`;
  const effectiveSourceHash = digest('1');
  const bound = await bindCandidatePlacement({
    candidateId: `candidate-${crypto.randomUUID()}`,
    logicalPageId: page.id,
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
  const capability: CandidateCommitCapabilityV1 = Object.freeze({
    schemaVersion: 1,
    capabilityId: `capability-${crypto.randomUUID()}`,
    runId: 'run-1',
    contextRef: frontierArtifactRef({
      kind: 'frontier-context',
      workspaceId,
      artifactId: 'context-1',
      sha256: digest('2'),
    }),
    portfolioContextEpoch: 4,
    finalGenerationPathManifestHash: digest('3'),
    decisionRef: frontierArtifactRef({
      kind: 'portfolio-decision',
      workspaceId,
      artifactId: 'decision-1',
      sha256: digest('4'),
    }),
    decisionHash: digest('4'),
    operationHash: bound.cumulativeOperationsHash,
    placementOperationHash: bound.placementBinding.placementOperationHash,
    placementBindingHash: bound.placementBindingHash,
    expectedRelevantTargetHash: hashCandidateCommitRelevantTarget({
      graph: page.sceneGraph,
      logicalPageId: page.id,
      authorization,
    }),
    dependencyReadSetHash: hashCandidateCommitDependencyReadSet(EMPTY_READ_SET),
    expectedDependencyStateHash: hashCandidateCommitDependencyState(
      EMPTY_DEPENDENCY_STATE,
      EMPTY_READ_SET,
    ),
    expectedPlacementStateHash: hashCandidateCommitPlacementState({
      graph: page.sceneGraph,
      logicalPageId: page.id,
      authorization,
      placementBinding: bound.placementBinding,
      operations,
    }),
    expiresAt: FAR_FUTURE,
    singleUseNonceHash: digest('5'),
  });
  const idempotencyKey = `design-idempotency-${crypto.randomUUID()}`;
  const candidate: CommitAcceptedCandidateInput = {
    workspace,
    page,
    logicalPageId: page.id,
    capability,
    authorization,
    placementBinding: bound.placementBinding,
    operations,
    resources,
    dependencyReadSet: EMPTY_READ_SET,
    dependencyAuthority: {
      readCurrent: vi.fn(() => EMPTY_DEPENDENCY_STATE),
    },
    receiptEvidence: {
      copyRiskDecisionHash: digest('6'),
      disciplinePolicyHash: digest('7'),
    },
    commitIdempotencyKey: idempotencyKey,
  };
  const transactionId = `transaction-${crypto.randomUUID()}`;
  const auditPreimage = {
    schemaVersion: 1 as const,
    auditId: `audit-${crypto.randomUUID()}`,
    eventKind: 'CANONICAL_COMMIT_PERSISTED' as const,
    transactionId,
    runId: 'run-1',
    actorId: 'actor-1',
  };
  const payloadRef = designArtifactRef(
    workspaceId,
    'design-agent-outbox-payload',
    'notification-payload-1',
    digest('c'),
  );
  const input: CommitDesignAgentTransactionInputV1 = {
    candidate,
    authorization: {
      schemaVersion: 1,
      transactionId,
      idempotencyKey,
      runId: 'run-1',
      intentRevision: 3,
      cancelEpoch: 2,
      baseRevision: pageHash(page),
      patchHash: capability.operationHash,
      inverseArtifactRef: designArtifactRef(
        workspaceId,
        'design-agent-inverse',
        'inverse-1',
        digest('8'),
      ),
      approvalHash: digest('9'),
      permitHash: digest('a'),
      actor: {
        actorId: 'actor-1',
        principalId: 'principal-1',
        workspaceId,
      },
      audit: {
        ...auditPreimage,
        eventHash: hashCanonicalJsonValue(auditPreimage),
      },
      enabledOutbox: [
        {
          schemaVersion: 1,
          outboxId: 'outbox-notification-1',
          effectKey: 'effect-notification-1',
          kind: 'NOTIFICATION',
          payloadRef,
          payloadHash: payloadRef.sha256,
        },
      ],
      disabledObligations: [
        {
          schemaVersion: 1,
          kind: 'LONG_TERM_MEMORY',
          disposition: 'DISABLED_BY_PROFILE',
          profileId: 'GREENFIELD_NO_CONTEXT',
        },
        {
          schemaVersion: 1,
          kind: 'DESIGN_TO_CODE_BRIDGE',
          disposition: 'DISABLED_BY_PROFILE',
          profileId: 'GREENFIELD_NO_CONTEXT',
        },
        {
          schemaVersion: 1,
          kind: 'CODE_TO_DESIGN_BRIDGE',
          disposition: 'DISABLED_BY_PROFILE',
          profileId: 'GREENFIELD_NO_CONTEXT',
        },
      ],
    },
  };
  return { workspace, page, candidateRootId, input };
}

describe('commitDesignAgentTransaction', () => {
  it('writes canonical nodes, receipt, audit, and enabled outbox in one Yjs transaction', async () => {
    const fixture = await createFixture();
    try {
      let transactions = 0;
      const observeTransaction = (transaction: {
        readonly changed: ReadonlyMap<unknown, unknown>;
      }) => {
        if (transaction.changed.size === 0) return;
        transactions += 1;
      };
      fixture.workspace.ydoc.on('afterTransaction', observeTransaction);

      const result = await commitDesignAgentTransaction(fixture.input);

      fixture.workspace.ydoc.off('afterTransaction', observeTransaction);
      expect(result.kind).toBe('COMMIT_PERSISTED');
      if (result.kind !== 'COMMIT_PERSISTED') return;
      expect(transactions).toBe(1);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeDefined();
      expect(result.receipt).toMatchObject({
        state: 'PERSISTED',
        transactionId: fixture.input.authorization.transactionId,
        idempotencyKey: fixture.input.authorization.idempotencyKey,
        runId: 'run-1',
        audit: { eventKind: 'CANONICAL_COMMIT_PERSISTED' },
        enabledOutbox: [{ kind: 'NOTIFICATION' }],
      });
      expect(
        designAgentCommitLedgerFor(fixture.workspace).readReceipt({
          transactionId: fixture.input.authorization.transactionId,
        }),
      ).toEqual(result.receipt);
      expect(
        designAgentCommitLedgerFor(fixture.workspace).readReceipt({
          idempotencyKey: fixture.input.authorization.idempotencyKey,
        }),
      ).toEqual(result.receipt);
      expect(
        fixture.workspace.ydoc.getMap<unknown>('designAgentCommits').toJSON(),
      ).toMatchObject({
        receipts: {
          [result.receipt.receiptHash]: expect.stringContaining(
            '"outboxId":"outbox-notification-1"',
          ),
        },
      });
      expect(
        hashCandidateCommitCapability(fixture.input.candidate.capability),
      ).toBe(result.receipt.candidateCommitReceipt.capabilityHash);
      expect(() =>
        createDesignAgentCommitReceipt({
          authorization: fixture.input.authorization,
          committedRevision: digest('e'),
          persistedAt: result.receipt.persistedAt,
          candidateCommitReceipt: result.receipt.candidateCommitReceipt,
        }),
      ).toThrow(/committed revision/i);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('returns one immutable receipt for concurrent retries and rejects changed bytes under either identity', async () => {
    const fixture = await createFixture();
    try {
      let transactions = 0;
      const observeTransaction = (transaction: {
        readonly changed: ReadonlyMap<unknown, unknown>;
      }) => {
        if (transaction.changed.size > 0) transactions += 1;
      };
      fixture.workspace.ydoc.on('afterTransaction', observeTransaction);

      const [left, right] = await Promise.all([
        commitDesignAgentTransaction(fixture.input),
        commitDesignAgentTransaction(fixture.input),
      ]);

      fixture.workspace.ydoc.off('afterTransaction', observeTransaction);
      expect(transactions).toBe(1);
      expect(left.kind).toBe('COMMIT_PERSISTED');
      expect(right.kind).toBe('COMMIT_PERSISTED');
      if (
        left.kind !== 'COMMIT_PERSISTED' ||
        right.kind !== 'COMMIT_PERSISTED'
      ) {
        return;
      }
      expect(left.receipt).toEqual(right.receipt);
      expect([left.replayed, right.replayed].sort()).toEqual([false, true]);

      const changedPermit = changeAuthorization(
        fixture.input,
        (authorization) => {
          authorization.permitHash = digest('f');
        },
      );
      expect(await commitDesignAgentTransaction(changedPermit)).toMatchObject({
        kind: 'COMMIT_REJECTED',
        reason: { code: 'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT' },
      });
      expect(transactions).toBe(1);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeDefined();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it.each([
    {
      name: 'inline artifact bytes',
      change: (authorization: Record<string, unknown>) => {
        const inverse = authorization.inverseArtifactRef as Record<
          string,
          unknown
        >;
        inverse.bytes = 'inline material is never a ledger field';
      },
    },
    {
      name: 'artifact size above the closed bound',
      change: (authorization: Record<string, unknown>) => {
        const inverse = authorization.inverseArtifactRef as Record<
          string,
          unknown
        >;
        inverse.byteLength = 64 * 1024 * 1024 + 1;
      },
    },
    {
      name: 'mismatched payload hash',
      change: (authorization: Record<string, unknown>) => {
        const outbox = authorization.enabledOutbox as Record<string, unknown>[];
        outbox[0]!.payloadHash = digest('d');
      },
    },
    {
      name: 'artifact from a different owner',
      change: (authorization: Record<string, unknown>) => {
        const outbox = authorization.enabledOutbox as Record<string, unknown>[];
        const payload = outbox[0]!.payloadRef as Record<string, unknown>;
        payload.ownerId = 'different-owner';
      },
    },
    {
      name: 'unknown enabled outbox kind',
      change: (authorization: Record<string, unknown>) => {
        const outbox = authorization.enabledOutbox as Record<string, unknown>[];
        outbox[0]!.kind = 'LONG_TERM_MEMORY';
      },
    },
  ])('rejects $name before any canonical mutation', async ({ change }) => {
    const fixture = await createFixture();
    try {
      let transactions = 0;
      const observeTransaction = (transaction: {
        readonly changed: ReadonlyMap<unknown, unknown>;
      }) => {
        if (transaction.changed.size > 0) transactions += 1;
      };
      fixture.workspace.ydoc.on('afterTransaction', observeTransaction);
      const result = await commitDesignAgentTransaction(
        changeAuthorization(fixture.input, change),
      );
      fixture.workspace.ydoc.off('afterTransaction', observeTransaction);

      expect(result).toMatchObject({
        kind: 'COMMIT_REJECTED',
        reason: { code: 'INVALID_DESIGN_AGENT_COMMIT' },
      });
      expect(transactions).toBe(0);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();
      expect(
        designAgentCommitLedgerFor(fixture.workspace).readReceipt({
          transactionId: fixture.input.authorization.transactionId,
        }),
      ).toBeNull();
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('restores nodes and both ledgers when any in-transaction operation throws', async () => {
    const fixture = await createFixture();
    try {
      const beforePageHash = pageHash(fixture.page);
      const beforeUndoDepth = fixture.workspace.undo.undoStackLength;

      const result = await commitDesignAgentTransactionForTesting(
        fixture.input,
        {
          afterTargetOperationApplied: () => {
            throw new Error('injected atomic failure');
          },
        },
      );

      expect(result).toMatchObject({
        kind: 'COMMIT_REJECTED',
        reason: { code: 'CANDIDATE_COMMIT_REJECTED' },
      });
      expect(pageHash(fixture.page)).toBe(beforePageHash);
      expect(fixture.workspace.undo.undoStackLength).toBe(beforeUndoDepth);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();
      expect(
        designAgentCommitLedgerFor(fixture.workspace).readReceipt({
          transactionId: fixture.input.authorization.transactionId,
        }),
      ).toBeNull();
      expect(
        candidateCommitLedgerFor(fixture.workspace).readReceipt(
          fixture.input.authorization.idempotencyKey,
        ),
      ).toBeNull();
    } finally {
      await fixture.workspace.destroy();
    }
  });
});
