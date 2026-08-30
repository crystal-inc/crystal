import { describe, expect, it } from 'vitest';
import {
  AckRunEventsInputSchema,
  CompleteEvidenceUploadInputSchema,
  EvidenceUploadGrantSchema,
  LocateResumableRunInputSchema,
  PresenceTickSchema,
  ReplayableRunEventSchema,
  RequestEvidenceRefSchema,
  ResumableRunLocatorResultSchema,
  RunCommandSchema,
  RunEventFencesSchema,
  RunEventSchema,
  RunOutcomeSchema,
  RunRequestSchema,
  RunSnapshotSchema,
  SemanticCheckpointManifestSchema,
  StartRunInputSchema,
  PrepareEvidenceUploadInputSchema,
  frontierRunContractV2,
} from './index';

const id = (name = 'id') => `${name}-0001`;
const hash = (digit = 'a') => `sha256:${digit.repeat(64)}`;
const timestamp = (day = 1) =>
  `2026-08-${String(day).padStart(2, '0')}T12:00:00.000Z`;

const evidenceUse = (
  kind: 'INPUT_CONTEXT' | 'DIRECTION' | 'ELEMENT_TREATMENT' = 'INPUT_CONTEXT',
) => ({
  kind,
});

const validEvidenceUpload = () => ({
  schemaVersion: 1 as const,
  requestId: id('request'),
  workspaceId: id('workspace'),
  claimedSha256: hash('a'),
  mediaType: 'image/png',
  byteLength: 1_024,
  displayName: 'reference.png',
  intendedUse: evidenceUse(),
});

const validEvidenceRef = () => ({
  schemaVersion: 1 as const,
  evidenceId: id('evidence'),
  ownerScope: {
    requestId: id('request'),
    workspaceId: id('workspace'),
  },
  sha256: hash('a'),
  mediaType: 'image/png',
  byteLength: 1_024,
  displayName: 'reference.png',
  intendedUse: evidenceUse(),
  policyBinding: {
    policyVersion: 4,
    policyHash: hash('b'),
  },
  artifact: {
    artifactId: id('artifact'),
    artifactVersion: 1,
    contentHash: hash('a'),
  },
});

const validRequest = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1 as const,
  requestId: id('request'),
  workspaceId: id('workspace'),
  documentId: id('document'),
  destination: {
    kind: 'NEW_ARTBOARD' as const,
    parentId: null,
  },
  observedDocumentHead: {
    serverSequence: 8,
    stateHash: hash('c'),
  },
  requestedScope: {
    mode: 'GREENFIELD' as const,
    entityIds: [],
  },
  userText: 'Create a settings screen',
  selectedEntityIds: [],
  gestureInputs: [],
  attachments: [],
  references: [],
  protectedEntityIds: [],
  explicitConstraints: [],
  autonomy: 'SUGGEST' as const,
  latencyPriority: 'BALANCED' as const,
  requestedDiversity: 'MEDIUM' as const,
  explanationDepth: 'BASIC' as const,
  budget: {
    wallClockMs: 60_000,
    providerAttempts: 4,
    generatedCandidates: 3,
    outputBytes: 10_000_000,
  },
  clientCapabilities: {
    checkpointSchemaVersions: [1],
    maxCheckpointBytes: 10_000_000,
    supportsAtomicProjection: true,
  },
  ...overrides,
});

const fences = (overrides: Record<string, unknown> = {}) => ({
  runEpoch: 2,
  intentRevision: 3,
  intentRevisionId: id('intent-revision'),
  intentHash: hash('d'),
  cancelEpoch: 1,
  baseDocumentVersion: 8,
  baseDocumentHash: hash('c'),
  contextProfileHash: hash('e'),
  policyVersion: 4,
  policyHash: hash('b'),
  branchVersion: 7,
  leaseGeneration: 5,
  checkpointHash: hash('f'),
  candidateId: id('candidate'),
  candidateHash: hash('0'),
  ...overrides,
});

const commandFence = {
  schemaVersion: 1 as const,
  commandId: id('command'),
  runId: id('run'),
  expectedRunEpoch: 2,
  expectedIntentRevision: 3,
  expectedIntentRevisionId: id('intent-revision'),
  expectedIntentHash: hash('d'),
  expectedCancelEpoch: 1,
  expectedBaseDocumentVersion: 8,
  expectedBaseDocumentHash: hash('c'),
  expectedContextProfileHash: hash('e'),
  expectedPolicyVersion: 4,
  expectedPolicyHash: hash('b'),
  expectedBranchVersion: 7,
  expectedLeaseGeneration: 5,
};

const checkpointBinding = {
  checkpointId: id('checkpoint'),
  checkpointHash: hash('f'),
};

const candidateBinding = {
  candidateId: id('candidate'),
  candidateHash: hash('0'),
};

const validOutcomeBase = {
  schemaVersion: 1 as const,
  outcomeId: id('outcome'),
  resultId: id('result'),
  candidateIds: [id('candidate')],
  conflictId: null,
  diagnosticIds: [],
  reviewId: null,
  recoveryOptions: [],
  auditEventIds: [id('audit-event')],
  resume: null,
};

const validCommittedOutcome = () => ({
  ...validOutcomeBase,
  kind: 'COMMITTED' as const,
  canonicalVersionChanged: true as const,
  transactionId: id('transaction'),
  canonicalDocumentVersion: 9,
  canonicalDocumentHash: hash('1'),
  authoritativeCommitEventId: id('commit-event'),
});

const validSnapshot = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1 as const,
  runId: id('run'),
  requestId: id('request'),
  workspaceId: id('workspace'),
  documentId: id('document'),
  status: 'PREVIEWING' as const,
  fences: fences(),
  snapshotSequence: 12,
  durableEventHeadSequence: 14,
  acknowledgedSequence: 10,
  lastCheckpointSequence: 11,
  terminalSequence: null,
  commitSequence: null,
  activeCheckpoint: {
    checkpointId: id('checkpoint'),
    checkpointHash: hash('f'),
    candidateId: id('candidate'),
    candidateHash: hash('0'),
  },
  candidateIds: [id('candidate')],
  pendingInteraction: null,
  rollback: null,
  authoritativeCommit: null,
  outcome: null,
  capturedAt: timestamp(2),
  ...overrides,
});

const replayableEvent = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1 as const,
  runId: id('run'),
  sequence: 12,
  eventId: id('event'),
  causeEventIds: [id('cause-a'), id('cause-b')],
  durable: true as const,
  fences: fences(),
  branchId: id('branch'),
  checkpointId: id('checkpoint'),
  classification: 'PREVIEW' as const,
  emittedAt: timestamp(2),
  payload: {
    kind: 'SEMANTIC_CHECKPOINT_READY' as const,
    checkpointId: id('checkpoint'),
    checkpointHash: hash('f'),
    candidateId: id('candidate'),
    candidateHash: hash('0'),
    artifactId: id('artifact'),
  },
  ...overrides,
});

const presenceTick = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1 as const,
  runId: id('run'),
  sequence: 12,
  eventId: id('presence-event'),
  causeEventIds: [id('event')],
  durable: false as const,
  connectionId: id('connection'),
  presenceOrdinal: 7,
  observedRunSequence: 12,
  fences: fences(),
  branchId: id('branch'),
  checkpointId: id('checkpoint'),
  classification: 'TELEMETRY' as const,
  stage: 'GENERATING' as const,
  scope: 'settings artboard',
  emittedAt: timestamp(2),
  ...overrides,
});

describe('run request and immutable evidence', () => {
  it.each(['SUGGEST', 'DRAFT', 'DELEGATED_SCOPED'] as const)(
    'accepts autonomy %s',
    (autonomy) => {
      expect(RunRequestSchema.parse(validRequest({ autonomy })).autonomy).toBe(
        autonomy,
      );
    },
  );

  it('preserves existing-design targeting for the profile gate', () => {
    expect(
      RunRequestSchema.parse(validRequest({ selectedEntityIds: ['existing'] }))
        .selectedEntityIds,
    ).toEqual(['existing']);
  });

  it('rejects unknown keys at the top level and in nested request members', () => {
    expect(() =>
      RunRequestSchema.parse(validRequest({ actorId: id('actor') })),
    ).toThrow();
    expect(() =>
      RunRequestSchema.parse({
        ...validRequest(),
        observedDocumentHead: {
          serverSequence: 8,
          stateHash: hash('c'),
          surprise: true,
        },
      }),
    ).toThrow();
  });

  it('starts directly from the frozen request without a transport wrapper', () => {
    expect(StartRunInputSchema.parse(validRequest()).requestId).toBe(
      id('request'),
    );
    expect(() =>
      StartRunInputSchema.parse({
        schemaVersion: 1,
        request: validRequest(),
      }),
    ).toThrow();
  });

  it('requires an explicit policy purpose for exact reproduction', () => {
    const exactReference = {
      referenceId: id('reference'),
      use: 'EXACT_REPRODUCTION',
      regionScope: [id('region')],
      attributeScope: ['layout'],
      negativeScope: [],
    };
    expect(() =>
      RunRequestSchema.parse(validRequest({ references: [exactReference] })),
    ).toThrow();
    expect(
      RunRequestSchema.parse(
        validRequest({
          references: [
            {
              ...exactReference,
              policyPurpose: 'User owns the referenced asset',
            },
          ],
        }),
      ).references[0]?.use,
    ).toBe('EXACT_REPRODUCTION');
  });

  it('binds upload preparation without accepting browser authority', () => {
    expect(
      PrepareEvidenceUploadInputSchema.parse(validEvidenceUpload()),
    ).toMatchObject({ schemaVersion: 1 });
    expect(() =>
      PrepareEvidenceUploadInputSchema.parse({
        ...validEvidenceUpload(),
        actorId: id('actor'),
      }),
    ).toThrow();
    expect(() =>
      PrepareEvidenceUploadInputSchema.parse({
        ...validEvidenceUpload(),
        objectStoreKey: 'private/key',
      }),
    ).toThrow();
  });

  it('completes an upload only by opaque grant and matching request scope', () => {
    expect(
      CompleteEvidenceUploadInputSchema.parse({
        schemaVersion: 1,
        grantId: id('grant'),
        requestId: id('request'),
        workspaceId: id('workspace'),
      }),
    ).toMatchObject({ grantId: id('grant') });
    expect(() =>
      CompleteEvidenceUploadInputSchema.parse({
        schemaVersion: 1,
        grantId: id('grant'),
        requestId: id('request'),
        workspaceId: id('workspace'),
        actorId: id('actor'),
      }),
    ).toThrow();
  });

  it('keeps grants and evidence references immutable and policy bound', () => {
    expect(
      EvidenceUploadGrantSchema.parse({
        ...validEvidenceUpload(),
        grantId: id('grant'),
        uploadUrl: 'https://uploads.example.test/grant',
        method: 'PUT',
        requiredHeaders: [{ name: 'content-type', value: 'image/png' }],
        expiresAt: timestamp(3),
      }).claimedSha256,
    ).toBe(hash('a'));
    expect(RequestEvidenceRefSchema.parse(validEvidenceRef()).artifact).toEqual(
      {
        artifactId: id('artifact'),
        artifactVersion: 1,
        contentHash: hash('a'),
      },
    );
    expect(() =>
      RequestEvidenceRefSchema.parse({
        ...validEvidenceRef(),
        artifact: {
          artifactId: id('artifact'),
          artifactVersion: 1,
          contentHash: hash('9'),
        },
      }),
    ).toThrow();
  });
});

describe('exhaustive command contract', () => {
  const commands = [
    {
      ...commandFence,
      kind: 'STEER',
      userText: 'Make it denser',
      nextIntentRevisionId: id('intent-revision-next'),
      nextIntentHash: hash('2'),
    },
    { ...commandFence, kind: 'PAUSE', reason: 'User requested pause' },
    { ...commandFence, ...checkpointBinding, kind: 'RESUME' },
    { ...commandFence, kind: 'CANCEL', reason: 'No longer needed' },
    {
      ...commandFence,
      kind: 'RECONNECT',
      connectionId: id('connection'),
      afterSequence: 12,
    },
    {
      ...commandFence,
      ...checkpointBinding,
      kind: 'TAKE_OVER',
      connectionId: id('connection'),
    },
    {
      ...commandFence,
      kind: 'CANONICAL_DEPENDENCY_CHANGED',
      observedDocumentVersion: 9,
      observedDocumentHash: hash('1'),
      changedDependencyIds: [id('dependency')],
    },
    {
      ...commandFence,
      ...checkpointBinding,
      ...candidateBinding,
      kind: 'SELECT_CANDIDATE',
    },
    {
      ...commandFence,
      ...checkpointBinding,
      ...candidateBinding,
      kind: 'ACCEPT_ALL',
    },
    {
      ...commandFence,
      ...checkpointBinding,
      ...candidateBinding,
      kind: 'ACCEPT_PARTIAL',
      acceptedOperationIds: [id('operation')],
      acceptedPatchHash: hash('3'),
    },
    {
      ...commandFence,
      ...checkpointBinding,
      ...candidateBinding,
      kind: 'REJECT',
      reason: 'Wrong direction',
    },
    {
      ...commandFence,
      ...checkpointBinding,
      ...candidateBinding,
      kind: 'APPROVE',
      approvalId: id('approval'),
      evaluationId: id('evaluation'),
      evaluationHash: hash('4'),
      transactionHash: hash('5'),
      grantId: id('grant'),
    },
    {
      ...commandFence,
      ...checkpointBinding,
      ...candidateBinding,
      kind: 'APPROVE_WITH_LIMITS',
      approvalId: id('approval'),
      evaluationId: id('evaluation'),
      evaluationHash: hash('4'),
      previousTransactionHash: hash('5'),
      limitedTransactionHash: hash('6'),
      grantId: id('grant'),
      limits: {
        allowedEntityIds: [id('entity')],
        deniedOperationKinds: ['DELETE'],
      },
    },
    {
      ...commandFence,
      kind: 'REAUTHORIZE',
      approvalId: id('approval'),
      approvalHash: hash('7'),
      evaluationId: id('evaluation'),
      evaluationHash: hash('4'),
      transactionHash: hash('5'),
    },
    {
      ...commandFence,
      kind: 'RESOLVE_CONFLICT',
      conflictId: id('conflict'),
      conflictHash: hash('8'),
      resolution: 'USE_REBASED_CANDIDATE',
      rebasedCandidateId: id('candidate-rebased'),
      rebasedCandidateHash: hash('9'),
    },
    {
      ...commandFence,
      kind: 'REQUEST_ROLLBACK',
      transactionId: id('transaction'),
      authoritativeCommitEventId: id('commit-event'),
      authoritativeCommitHash: hash('1'),
      requestedEntityIds: [id('entity')],
      reason: 'Undo the generated settings screen',
    },
  ] as const;

  it.each(commands)('accepts complete $kind fences', (command) => {
    expect(RunCommandSchema.parse(command).kind).toBe(command.kind);
  });

  it.each(commands)('rejects unknown keys in $kind', (command) => {
    expect(() =>
      RunCommandSchema.parse({ ...command, surprise: true }),
    ).toThrow();
  });

  it.each([
    'expectedRunEpoch',
    'expectedIntentRevision',
    'expectedIntentRevisionId',
    'expectedIntentHash',
    'expectedCancelEpoch',
    'expectedBaseDocumentVersion',
    'expectedBaseDocumentHash',
    'expectedContextProfileHash',
    'expectedPolicyVersion',
    'expectedPolicyHash',
    'expectedBranchVersion',
    'expectedLeaseGeneration',
  ])('rejects a command missing the stale-result fence %s', (field) => {
    const command = { ...commands[1] } as Record<string, unknown>;
    delete command[field];
    expect(() => RunCommandSchema.parse(command)).toThrow();
  });

  it('rejects empty partial acceptance and mutable intent identity reuse', () => {
    expect(() =>
      RunCommandSchema.parse({
        ...commands[9],
        acceptedOperationIds: [],
      }),
    ).toThrow();
    expect(() =>
      RunCommandSchema.parse({
        ...commands[0],
        nextIntentRevisionId: commandFence.expectedIntentRevisionId,
      }),
    ).toThrow();
    expect(() =>
      RunCommandSchema.parse({
        ...commands[12],
        limitedTransactionHash: commands[12].previousTransactionHash,
      }),
    ).toThrow();
  });
});

describe('replayable and ephemeral event envelopes', () => {
  it('accepts durable semantic previews with multi-cause ancestry', () => {
    const parsed = ReplayableRunEventSchema.parse(replayableEvent());
    expect(parsed.durable).toBe(true);
    expect(parsed.classification).toBe('PREVIEW');
    expect(parsed.causeEventIds).toEqual([id('cause-a'), id('cause-b')]);
  });

  it('requires the complete immutable event fence bundle', () => {
    expect(RunEventFencesSchema.parse(fences()).intentRevisionId).toBe(
      id('intent-revision'),
    );
    for (const field of [
      'runEpoch',
      'intentRevision',
      'intentRevisionId',
      'intentHash',
      'cancelEpoch',
      'baseDocumentVersion',
      'baseDocumentHash',
      'contextProfileHash',
      'policyVersion',
      'policyHash',
      'branchVersion',
      'leaseGeneration',
      'checkpointHash',
      'candidateId',
      'candidateHash',
    ]) {
      const incomplete = { ...fences() } as Record<string, unknown>;
      delete incomplete[field];
      expect(() => RunEventFencesSchema.parse(incomplete)).toThrow();
    }
  });

  it('rejects illegal preview/durable payload classifications', () => {
    expect(() =>
      ReplayableRunEventSchema.parse(
        replayableEvent({ classification: 'DURABLE' }),
      ),
    ).toThrow();
    expect(() =>
      ReplayableRunEventSchema.parse({
        ...replayableEvent(),
        classification: 'PREVIEW',
        payload: {
          kind: 'AUTHORITATIVE_COMMIT_OBSERVED',
          transactionId: id('transaction'),
          canonicalDocumentVersion: 9,
          canonicalDocumentHash: hash('1'),
          commitReceiptHash: hash('2'),
        },
      }),
    ).toThrow();
    expect(() =>
      ReplayableRunEventSchema.parse({
        ...replayableEvent(),
        classification: 'PREVIEW',
        payload: {
          kind: 'RUN_TERMINATED',
          outcome: validCommittedOutcome(),
        },
      }),
    ).toThrow();
  });

  it('requires presence to retain the header and repeat the observed durable head', () => {
    const parsed = PresenceTickSchema.parse(presenceTick());
    expect(parsed.sequence).toBe(parsed.observedRunSequence);
    expect(parsed.durable).toBe(false);
    expect(parsed.classification).toBe('TELEMETRY');
    expect(parsed.presenceOrdinal).toBe(7);
    expect(() =>
      PresenceTickSchema.parse(presenceTick({ durable: true })),
    ).toThrow();
    expect(() =>
      PresenceTickSchema.parse(presenceTick({ sequence: 13 })),
    ).toThrow();
    expect(() =>
      PresenceTickSchema.parse(presenceTick({ fences: undefined })),
    ).toThrow();
  });

  it('keeps presence in the public event union without making it replayable', () => {
    expect(RunEventSchema.parse(presenceTick()).durable).toBe(false);
    expect(RunEventSchema.parse(replayableEvent()).durable).toBe(true);
  });
});

describe('terminal outcomes and rollback facts', () => {
  it.each([
    'PREVIEW_READY',
    'PARTIAL_VALID',
    'REJECTED',
    'ABSTAINED',
    'CANCELLED_NO_COMMIT',
    'CONFLICT_OPEN',
    'BLOCKED',
    'FAILED_NO_COMMIT',
    'NEEDS_CONTEXT',
  ] as const)('accepts noncommitting M outcome %s', (kind) => {
    expect(
      RunOutcomeSchema.parse({
        ...validOutcomeBase,
        kind,
        canonicalVersionChanged: false,
      }).kind,
    ).toBe(kind);
  });

  it('keeps authoritative commit identity on COMMITTED', () => {
    expect(RunOutcomeSchema.parse(validCommittedOutcome())).toMatchObject({
      kind: 'COMMITTED',
      canonicalVersionChanged: true,
      transactionId: id('transaction'),
    });
    expect(() =>
      RunOutcomeSchema.parse({
        ...validCommittedOutcome(),
        canonicalVersionChanged: false,
      }),
    ).toThrow();
  });

  it.each(['INDETERMINATE', 'BRIDGE_PARTIAL'] as const)(
    'retains uncertain canonical truth for %s',
    (kind) => {
      expect(
        RunOutcomeSchema.parse({
          ...validOutcomeBase,
          kind,
          canonicalVersionChanged: true,
        }).canonicalVersionChanged,
      ).toBe(true);
    },
  );

  const rollbackResults = [
    {
      kind: 'COMMITTED',
      rollbackTransactionId: id('rollback-transaction'),
      canonicalDocumentVersion: 10,
      canonicalDocumentHash: hash('2'),
    },
    {
      kind: 'PARTIAL_COMPENSATION',
      compensationReceiptIds: [id('receipt')],
      residualEffectIds: [id('residual')],
    },
    { kind: 'CONFLICT', conflictId: id('rollback-conflict') },
    { kind: 'IMPOSSIBLE', irreversibleEffectIds: [id('effect')] },
    { kind: 'INDETERMINATE', reconciliationId: id('reconciliation') },
    {
      kind: 'ALREADY_REVERSED',
      rollbackTransactionId: id('rollback-transaction'),
    },
    { kind: 'DENIED', reason: 'Policy denied rollback' },
  ] as const;

  it.each(rollbackResults)('preserves rollback result $kind', (result) => {
    expect(
      ReplayableRunEventSchema.parse({
        ...replayableEvent(),
        classification: 'DURABLE',
        payload: {
          kind: 'ROLLBACK_RESULT',
          originalTransactionId: id('transaction'),
          result,
        },
      }).payload.kind,
    ).toBe('ROLLBACK_RESULT');
  });
});

describe('snapshot, checkpoint and recovery locator bounds', () => {
  it('accepts a monotonic snapshot with independent durable cursors', () => {
    expect(RunSnapshotSchema.parse(validSnapshot())).toMatchObject({
      snapshotSequence: 12,
      durableEventHeadSequence: 14,
      acknowledgedSequence: 10,
    });
  });

  it.each([
    { snapshotSequence: 15 },
    { acknowledgedSequence: 15 },
    { lastCheckpointSequence: 13 },
    { terminalSequence: 13 },
    { commitSequence: 13 },
  ])('rejects non-monotonic snapshot cursors %#', (override) => {
    expect(() => RunSnapshotSchema.parse(validSnapshot(override))).toThrow();
  });

  it('requires snapshot terminal and commit facts to agree with their cursors', () => {
    expect(() =>
      RunSnapshotSchema.parse(
        validSnapshot({
          outcome: validCommittedOutcome(),
          terminalSequence: null,
        }),
      ),
    ).toThrow();
    expect(() =>
      RunSnapshotSchema.parse(
        validSnapshot({
          authoritativeCommit: {
            transactionId: id('transaction'),
            canonicalDocumentVersion: 9,
            canonicalDocumentHash: hash('1'),
            authoritativeCommitEventId: id('commit-event'),
          },
          commitSequence: null,
        }),
      ),
    ).toThrow();
    expect(() =>
      RunSnapshotSchema.parse(
        validSnapshot({
          outcome: validCommittedOutcome(),
          terminalSequence: 12,
        }),
      ),
    ).toThrow();
  });

  it('binds immutable checkpoint artifacts to complete run fences', () => {
    expect(
      SemanticCheckpointManifestSchema.parse({
        schemaVersion: 1,
        runId: id('run'),
        checkpointId: id('checkpoint'),
        checkpointHash: hash('f'),
        candidateId: id('candidate'),
        candidateHash: hash('0'),
        artifactId: id('artifact'),
        artifactHash: hash('3'),
        rootIds: [id('root')],
        dependencyHashes: [hash('4')],
        validationHash: hash('5'),
        fences: fences(),
        createdAt: timestamp(2),
      }).fences.intentHash,
    ).toBe(hash('d'));
  });

  it('locates at most one principal-scoped record without accepting actor authority', () => {
    expect(
      LocateResumableRunInputSchema.parse({
        schemaVersion: 1,
        workspaceId: id('workspace'),
        documentId: id('document'),
      }),
    ).toMatchObject({ workspaceId: id('workspace') });
    expect(() =>
      LocateResumableRunInputSchema.parse({
        schemaVersion: 1,
        workspaceId: id('workspace'),
        documentId: id('document'),
        actorId: id('actor'),
      }),
    ).toThrow();
  });

  it('bounds a resumable record and binds all cursor and commit identities', () => {
    expect(
      ResumableRunLocatorResultSchema.parse({
        kind: 'FOUND',
        schemaVersion: 1,
        record: {
          kind: 'ACTIVE',
          runId: id('run'),
          requestId: id('request'),
          workspaceId: id('workspace'),
          documentId: id('document'),
          actionableReasons: [],
          snapshot: validSnapshot(),
          durableEventHeadSequence: 14,
          durableEventHeadHash: hash('6'),
          acknowledgedSequence: 10,
          authoritativeCommit: null,
          retainedFrom: timestamp(1),
          retentionExpiresAt: timestamp(20),
        },
      }).kind,
    ).toBe('FOUND');
    expect(() =>
      ResumableRunLocatorResultSchema.parse({
        kind: 'FOUND',
        schemaVersion: 1,
        record: {
          kind: 'ACTIVE',
          runId: id('other-run'),
          requestId: id('request'),
          workspaceId: id('workspace'),
          documentId: id('document'),
          actionableReasons: [],
          snapshot: validSnapshot(),
          durableEventHeadSequence: 14,
          durableEventHeadHash: hash('6'),
          acknowledgedSequence: 10,
          authoritativeCommit: null,
          retainedFrom: timestamp(1),
          retentionExpiresAt: timestamp(20),
        },
      }),
    ).toThrow();
    expect(() =>
      ResumableRunLocatorResultSchema.parse({
        kind: 'FOUND',
        schemaVersion: 1,
        record: {
          kind: 'ACTIVE',
          runId: id('run'),
          requestId: id('request'),
          workspaceId: id('workspace'),
          documentId: id('document'),
          actionableReasons: [],
          snapshot: validSnapshot(),
          durableEventHeadSequence: 14,
          durableEventHeadHash: hash('6'),
          acknowledgedSequence: 10,
          authoritativeCommit: null,
          retainedFrom: timestamp(1),
          retentionExpiresAt: '2026-10-01T12:00:00.000Z',
        },
      }),
    ).toThrow();
  });

  it('ACKs only a processed replayable event identity', () => {
    expect(
      AckRunEventsInputSchema.parse({
        schemaVersion: 1,
        runId: id('run'),
        acknowledgedSequence: 12,
        eventId: id('event'),
        eventHash: hash('7'),
      }).acknowledgedSequence,
    ).toBe(12);
    expect(() =>
      AckRunEventsInputSchema.parse({
        schemaVersion: 1,
        runId: id('run'),
        acknowledgedSequence: 12,
        eventId: id('event'),
        eventHash: hash('7'),
        presenceOrdinal: 7,
      }),
    ).toThrow();
  });
});

describe('frontier run v2 namespace', () => {
  it('exposes exactly the authenticated upload and run procedures', () => {
    expect(Object.keys(frontierRunContractV2).sort()).toEqual([
      'acknowledge',
      'command',
      'completeEvidenceUpload',
      'events',
      'locateResumable',
      'prepareEvidenceUpload',
      'readCheckpoint',
      'snapshot',
      'start',
    ]);
  });
});
