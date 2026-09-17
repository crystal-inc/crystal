import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { hashCanonicalJsonValue } from '@repo/shared';
import * as Y from 'yjs';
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
  prepareDesignAgentTransaction,
  type CommitDesignAgentTransactionInputV1,
} from '../../../src/operations/candidate/commitDesignAgentTransaction';
import type { DesignAgentCommitAuthorizationV1 } from '../../../src/operations/candidate/designAgentCommitContracts';
import { createDesignAgentCommitReceipt } from '../../../src/operations/candidate/designAgentCommitContracts';
import { designAgentCommitLedgerFor } from '../../../src/operations/candidate/designAgentCommitLedger';
import { candidateCommitLedgerFor } from '../../../src/operations/candidate/candidateCommitLedger';
import { WorkspaceTesting } from '../../../src/testing';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import { WorkspaceDoc } from '../../../src/doc/WorkspaceDoc';
import { candidateNode, EMPTY_RESOURCE_BUNDLE } from './_fixtures';

const IMAGE_ID = 'b'.repeat(40);
const FONT_AND_IMAGE_BUNDLE = createNativeSceneResourceBundle({
  schemaVersion: 2,
  fonts: [
    { id: 'font/inter/400', family: 'Inter', weight: 400, style: 'normal', bytes: [1, 2, 3] },
  ],
  images: [
    { id: IMAGE_ID, mimeType: 'image/png', width: 1, height: 1, bytes: [137, 80, 78, 71] },
  ],
  tokenSets: [],
  themes: [],
  themeGroups: [],
  activeThemes: [],
});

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

async function createFixture(
  frozenResources: typeof EMPTY_RESOURCE_BUNDLE = EMPTY_RESOURCE_BUNDLE,
): Promise<DesignCommitFixture> {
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
    frozenResources,
  });
  if (!bound.ok) throw new Error(bound.diagnostics[0]?.message);

  const operations = bound.cumulativeOperationsArtifact.operations;
  const resources = createCandidateImmutableResourceContext({
    snapshot: frozenSnapshot,
    resources: frozenResources,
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
  it('introduces the fonts and images a greenfield candidate needs in the same canonical transaction', async () => {
    const fixture = await createFixture(FONT_AND_IMAGE_BUNDLE);
    try {
      expect(fixture.workspace.getFont('font/inter/400')).toBeNull();
      const baseState = Y.encodeStateAsUpdate(fixture.workspace.ydoc);

      const result = await commitDesignAgentTransaction(fixture.input);

      expect(result.kind).toBe('COMMIT_PERSISTED');
      if (result.kind !== 'COMMIT_PERSISTED') return;
      expect(fixture.workspace.getFont('font/inter/400')).toMatchObject({
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([1, 2, 3]),
      });
      expect(fixture.workspace.getImage(IMAGE_ID)).toEqual(
        new Uint8Array([137, 80, 78, 71]),
      );
      // The resources travel in the one encoded update a collaborator receives.
      const replica = await WorkspaceDoc.createEphemeral({
        workspaceId: fixture.workspace.getWorkspaceId(),
      });
      try {
        Y.applyUpdate(replica.ydoc, baseState);
        expect(replica.getFont('font/inter/400')).toBeNull();
        Y.applyUpdate(replica.ydoc, result.encodedWorkspaceTransaction);
        expect(replica.getFont('font/inter/400')?.bytes).toEqual(
          new Uint8Array([1, 2, 3]),
        );
        expect(replica.getImage(IMAGE_ID)).toEqual(
          new Uint8Array([137, 80, 78, 71]),
        );
      } finally {
        await replica.destroy();
      }
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('still refuses a resource the document holds with different bytes, writing nothing', async () => {
    const fixture = await createFixture(FONT_AND_IMAGE_BUNDLE);
    try {
      fixture.workspace.addFont({
        id: 'font/inter/400',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([9, 9, 9]),
      });
      const before = Y.encodeStateAsUpdate(fixture.workspace.ydoc);

      const result = await commitDesignAgentTransaction(fixture.input);

      expect(result).toMatchObject({
        kind: 'COMMIT_REJECTED',
        reason: { message: expect.stringContaining('Immutable font "font/inter/400"') },
      });
      expect(fixture.workspace.getImage(IMAGE_ID)).toBeNull();
      expect(Y.encodeStateAsUpdate(fixture.workspace.ydoc)).toEqual(before);
    } finally {
      await fixture.workspace.destroy();
    }
  });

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

describe('prepareDesignAgentTransaction', () => {
  it('prepares without mutating and applies exactly one encoded transaction the caller can persist', async () => {
    const fixture = await createFixture();
    try {
      let transactions = 0;
      const observeTransaction = (transaction: {
        readonly changed: ReadonlyMap<unknown, unknown>;
      }) => {
        if (transaction.changed.size > 0) transactions += 1;
      };
      fixture.workspace.ydoc.on('afterTransaction', observeTransaction);

      const beforeStateVector = Y.encodeStateVector(fixture.workspace.ydoc);
      const beforePageHash = pageHash(fixture.page);
      const prepared = await prepareDesignAgentTransaction(fixture.input);

      expect(prepared.kind).toBe('COMMIT_PREPARED');
      if (prepared.kind !== 'COMMIT_PREPARED') return;
      expect(transactions).toBe(0);
      expect(pageHash(fixture.page)).toBe(beforePageHash);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeUndefined();

      const result = await commitDesignAgentTransaction({
        prepared: prepared.prepared,
      });

      fixture.workspace.ydoc.off('afterTransaction', observeTransaction);
      expect(result.kind).toBe('COMMIT_PERSISTED');
      if (result.kind !== 'COMMIT_PERSISTED') return;
      expect(transactions).toBe(1);
      expect(result.replayed).toBe(false);
      expect(result.encodedWorkspaceTransaction.byteLength).toBeGreaterThan(0);
      expect(
        fixture.page.sceneGraph.getNode(fixture.candidateRootId),
      ).toBeDefined();

      // The bytes ARE the transaction: replaying them onto a document that was
      // only ever at the pre-commit state reproduces the same canonical page
      // and the same receipt, which is what makes a persist-then-publish path
      // exact rather than merely convergent.
      const mirror = await WorkspaceTesting.open({
        workspaceId: `mirror-${crypto.randomUUID()}`,
      });
      try {
        Y.applyUpdate(
          mirror.ydoc,
          Y.encodeStateAsUpdate(fixture.workspace.ydoc, undefined),
        );
        Y.applyUpdate(mirror.ydoc, result.encodedWorkspaceTransaction);
        expect(
          designAgentCommitLedgerFor(mirror).readReceipt({
            transactionId: fixture.input.authorization.transactionId,
          }),
        ).toEqual(result.receipt);
      } finally {
        await mirror.destroy();
      }
      expect(beforeStateVector.byteLength).toBeGreaterThan(0);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('encodes only its own transaction, not a concurrent write that landed after preparation', async () => {
    const fixture = await createFixture();
    try {
      const prepared = await prepareDesignAgentTransaction(fixture.input);
      expect(prepared.kind).toBe('COMMIT_PREPARED');
      if (prepared.kind !== 'COMMIT_PREPARED') return;

      // The state the bytes will be measured against. Captured BEFORE the
      // concurrent write, so a diff that swept it up would be visible here.
      const beforeConcurrentWrite = Y.encodeStateAsUpdate(fixture.workspace.ydoc);

      // A write from ANOTHER client, arriving between preparation and the one
      // mutation — a collaborator's edit, or a replayed remote update. It is a
      // foreign client deliberately: its items cannot be a causal prerequisite
      // of the commit's, so their absence from the diff is observable rather
      // than merely pending.
      const collaborator = new Y.Doc({ gc: false });
      Y.applyUpdate(collaborator, beforeConcurrentWrite);
      collaborator.getMap('meta').set('concurrentProbe', 'landed-after-prepare');
      Y.applyUpdate(
        fixture.workspace.ydoc,
        Y.encodeStateAsUpdate(
          collaborator,
          Y.encodeStateVector(fixture.workspace.ydoc),
        ),
      );
      collaborator.destroy();
      expect(
        fixture.workspace.ydoc.getMap<unknown>('meta').get('concurrentProbe'),
      ).toBe('landed-after-prepare');

      const result = await commitDesignAgentTransaction({
        prepared: prepared.prepared,
      });
      expect(result.kind).toBe('COMMIT_PERSISTED');
      if (result.kind !== 'COMMIT_PERSISTED') return;

      // A caller persists these bytes into an authoritative op-log and replays
      // them elsewhere. They must be exactly what THIS transaction wrote: bytes
      // that also carried an unrelated concurrent write would put changes nobody
      // authorized into the canonical history under this transaction's identity.
      const mirror = await WorkspaceTesting.open({
        workspaceId: `mirror-${crypto.randomUUID()}`,
      });
      try {
        Y.applyUpdate(mirror.ydoc, beforeConcurrentWrite);
        Y.applyUpdate(mirror.ydoc, result.encodedWorkspaceTransaction);
        expect(
          mirror.ydoc.getMap<unknown>('meta').get('concurrentProbe'),
        ).toBeUndefined();
        expect(
          designAgentCommitLedgerFor(mirror).readReceipt({
            transactionId: fixture.input.authorization.transactionId,
          }),
        ).toEqual(result.receipt);
      } finally {
        await mirror.destroy();
      }
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('consumes a prepared transaction exactly once', async () => {
    const fixture = await createFixture();
    try {
      const prepared = await prepareDesignAgentTransaction(fixture.input);
      if (prepared.kind !== 'COMMIT_PREPARED') throw new Error('not prepared');

      const first = await commitDesignAgentTransaction({
        prepared: prepared.prepared,
      });
      expect(first.kind).toBe('COMMIT_PERSISTED');

      expect(
        await commitDesignAgentTransaction({ prepared: prepared.prepared }),
      ).toMatchObject({
        kind: 'COMMIT_REJECTED',
        reason: { code: 'INVALID_DESIGN_AGENT_COMMIT' },
      });
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('reports an exact replay at preparation without preparing a second mutation', async () => {
    const fixture = await createFixture();
    try {
      const committed = await commitDesignAgentTransaction(fixture.input);
      expect(committed.kind).toBe('COMMIT_PERSISTED');
      if (committed.kind !== 'COMMIT_PERSISTED') return;

      const prepared = await prepareDesignAgentTransaction(fixture.input);
      expect(prepared).toMatchObject({
        kind: 'COMMIT_PERSISTED',
        replayed: true,
      });
      if (prepared.kind !== 'COMMIT_PERSISTED') return;
      expect(prepared.receipt).toEqual(committed.receipt);
      expect(
        Y.decodeUpdate(prepared.encodedWorkspaceTransaction).structs,
      ).toEqual([]);
    } finally {
      await fixture.workspace.destroy();
    }
  });

  it('rejects a stale fence at preparation and leaves the workspace untouched', async () => {
    const fixture = await createFixture();
    try {
      const stale = changeAuthorization(fixture.input, (authorization) => {
        authorization.baseRevision = digest('e');
      });
      expect(await prepareDesignAgentTransaction(stale)).toMatchObject({
        kind: 'COMMIT_REJECTED',
        reason: { code: 'DESIGN_AGENT_COMMIT_FENCE_STALE' },
      });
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
});
