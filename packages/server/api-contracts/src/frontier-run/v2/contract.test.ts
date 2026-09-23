import { describe, expect, it } from 'vitest';
import {
  AckReceiptSchema,
  AckRunEventsInputSchema,
  AuthoritativeCommitSchema,
  CompleteEvidenceUploadInputSchema,
  EvidenceUploadGrantSchema,
  LocateResumableRunInputSchema,
  PresenceTickSchema,
  ReplayableRunEventSchema,
  RequestEvidenceRefSchema,
  ResumableRunLocatorResultSchema,
  RunCommandSchema,
  RunCommandKindSchema,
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
  documentId: id('document'),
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
    documentId: id('document'),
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
  policyDefaultsHash: hash('5'),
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
  evaluationId: null,
  evaluationHash: null,
  approvalId: null,
  approvalHash: null,
  conflictId: null,
  conflictHash: null,
  authoritativeCommitId: null,
  authoritativeCommitHash: null,
  rollbackResultId: null,
  rollbackResultHash: null,
  outcomeId: null,
  outcomeHash: null,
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

const changedCanonicalTruth = () => ({
  commitId: id('commit'),
  versionId: id('version'),
  persistenceReceiptId: id('persistence-receipt'),
  contentHash: hash('1'),
  authoritativeCommitHash: hash('2'),
  receiptHash: hash('2'),
  patchHash: hash('4'),
  committedRevision: id('version'),
});

const lookupCanonicalTruth = () => ({
  kind: 'LOOKUP' as const,
  authoritativeLookupReceiptId: id('lookup-receipt'),
  checkedAt: timestamp(2),
});

const notStartedCanonicalTruth = () => ({
  kind: 'NOT_STARTED' as const,
  authoritativeNotStartedReceiptId: id('not-started-receipt'),
  phase: 'PRE_CANONICAL_COMMIT' as const,
  knownCommitState: 'NOT_STARTED' as const,
  checkedAt: timestamp(2),
});

const unknownCanonicalTruth = () => ({
  reconciliationReceiptIds: [id('reconciliation-receipt')],
  lastCheckedAt: timestamp(2),
});

const validOutcomeCommon = () => ({
  schemaVersion: 1 as const,
  outcomeId: id('outcome'),
  runId: id('run'),
  attemptId: id('attempt'),
  resultIds: [id('result')],
  candidateIds: [id('candidate')],
  conflictIds: [],
  diagnosticIds: [],
  humanReviewRequirementIds: [],
  recoveryOptions: [],
  auditEventIds: [id('audit-event')],
  resumeCommand: null,
  emittedAt: timestamp(2),
  outcomeHash: hash('3'),
});

const validCommittedOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'COMMITTED' as const,
  canonicalVersionTruth: changedCanonicalTruth(),
  derivedCanonicalVersionChanged: true as const,
  payload: {
    kind: 'DESIGN_COMMIT' as const,
    resultVersionId: id('version'),
    commitId: id('commit'),
    transactionId: id('transaction'),
    persistenceReceiptId: id('persistence-receipt'),
    authoritativeCommitHash: hash('2'),
  },
});

const validNonDesignCommittedOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'COMMITTED' as const,
  canonicalVersionTruth: lookupCanonicalTruth(),
  derivedCanonicalVersionChanged: false as const,
  payload: {
    kind: 'NON_DESIGN_RESOURCE_COMMIT' as const,
    resourceTruthRef: id('resource-truth'),
    authoritativeLookupReceiptId: id('lookup-receipt'),
  },
});

const validCanonicalPreIndeterminateOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'INDETERMINATE' as const,
  canonicalVersionTruth: notStartedCanonicalTruth(),
  derivedCanonicalVersionChanged: false as const,
  payload: {
    kind: 'CANONICAL_PRE' as const,
    authoritativeNotStartedReceiptId: id('not-started-receipt'),
  },
});

const validIndeterminateOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'INDETERMINATE' as const,
  canonicalVersionTruth: unknownCanonicalTruth(),
  derivedCanonicalVersionChanged: 'UNKNOWN' as const,
  payload: {
    kind: 'CANONICAL_UNRESOLVED' as const,
    reconciliationReceiptIds: [id('reconciliation-receipt')],
  },
});

const validBridgePartialOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'BRIDGE_PARTIAL' as const,
  canonicalVersionTruth: changedCanonicalTruth(),
  derivedCanonicalVersionChanged: true as const,
  payload: {
    resourceTruthRef: id('resource-truth'),
    phase: 'POST_C_COMMIT' as const,
    resourceIds: [id('resource')],
    causeCode: 'PARTIAL' as const,
  },
});

const validCanonicalPostIndeterminateOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'INDETERMINATE' as const,
  canonicalVersionTruth: changedCanonicalTruth(),
  derivedCanonicalVersionChanged: true as const,
  payload: {
    kind: 'CANONICAL_POST' as const,
    commitId: id('commit'),
    versionId: id('version'),
    persistenceReceiptId: id('persistence-receipt'),
    contentHash: hash('1'),
    authoritativeCommitHash: hash('2'),
  },
});

const validNonDesignIndeterminateOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'INDETERMINATE' as const,
  canonicalVersionTruth: lookupCanonicalTruth(),
  derivedCanonicalVersionChanged: false as const,
  payload: {
    kind: 'NON_DESIGN_RESOURCE' as const,
    resourceTruthRef: id('resource-truth'),
    reconciliationReceiptIds: [id('reconciliation-receipt')],
    authoritativeDesignLookupReceiptId: id('lookup-receipt'),
  },
});

const validBridgePartialOutcomes = [
  {
    ...validOutcomeCommon(),
    code: 'BRIDGE_PARTIAL' as const,
    canonicalVersionTruth: notStartedCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: {
      resourceTruthRef: id('resource-truth'),
      phase: 'NO_LOCAL_COMMIT_EFFECTS_COMMITTED' as const,
      resourceIds: [id('resource')],
      causeCode: 'COMPENSATED_PARTIAL' as const,
    },
  },
  ...(
    [
      'AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED',
      'AFTER_LOCAL_COMMIT_RESIDUAL_ONLY',
    ] as const
  ).map((phase) => ({
    ...validOutcomeCommon(),
    code: 'BRIDGE_PARTIAL' as const,
    canonicalVersionTruth: changedCanonicalTruth(),
    derivedCanonicalVersionChanged: true as const,
    payload: {
      resourceTruthRef: id('resource-truth'),
      phase,
      resourceIds: [id('resource')],
      causeCode: 'COMPENSATED_PARTIAL' as const,
    },
  })),
  ...(['PRE_CODE_COMMIT', 'POST_CODE_COMMIT'] as const).map((phase) => ({
    ...validOutcomeCommon(),
    code: 'BRIDGE_PARTIAL' as const,
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: {
      resourceTruthRef: id('resource-truth'),
      phase,
      resourceIds: [id('resource')],
      causeCode: 'PARTIAL' as const,
    },
  })),
  {
    ...validOutcomeCommon(),
    code: 'BRIDGE_PARTIAL' as const,
    canonicalVersionTruth: notStartedCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: {
      resourceTruthRef: id('resource-truth'),
      phase: 'PRE_C_COMMIT' as const,
      resourceIds: [id('resource')],
      causeCode: 'PARTIAL' as const,
    },
  },
  validBridgePartialOutcome(),
] as const;

const validNonCommitOutcomes = [
  {
    ...validOutcomeCommon(),
    code: 'PREVIEW_READY' as const,
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: { previewId: id('preview') },
  },
  {
    ...validOutcomeCommon(),
    code: 'PARTIAL_VALID' as const,
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: {
      retainedCandidateIds: [id('candidate')],
      resumeCheckpointIds: [id('checkpoint')],
    },
  },
  {
    ...validOutcomeCommon(),
    code: 'REJECTED' as const,
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: { rejectionReasonCode: 'USER_REJECTED' },
  },
  {
    ...validOutcomeCommon(),
    code: 'ABSTAINED' as const,
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: {
      abstentionReasonCode: 'POLICY_ABSTAINED',
      evidenceRefs: [id('evidence')],
    },
  },
  {
    ...validOutcomeCommon(),
    code: 'CANCELLED_NO_COMMIT' as const,
    canonicalVersionTruth: notStartedCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: { cancellationReceiptId: id('cancellation-receipt') },
  },
  {
    ...validOutcomeCommon(),
    code: 'CONFLICT_OPEN' as const,
    conflictIds: [id('conflict')],
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: { conflictWorkspaceId: id('conflict-workspace') },
  },
  {
    ...validOutcomeCommon(),
    code: 'BLOCKED' as const,
    diagnosticIds: [id('diagnostic')],
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: { blockerIds: [id('blocker')] },
  },
  {
    ...validOutcomeCommon(),
    code: 'FAILED_NO_COMMIT' as const,
    diagnosticIds: [id('diagnostic')],
    canonicalVersionTruth: lookupCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: { failureReceiptIds: [id('failure-receipt')] },
  },
  {
    ...validOutcomeCommon(),
    code: 'NEEDS_CONTEXT' as const,
    canonicalVersionTruth: notStartedCanonicalTruth(),
    derivedCanonicalVersionChanged: false as const,
    payload: {
      reasonCode: 'NEEDS_CONTEXT' as const,
      missingRequirementIds: [id('missing-requirement')],
      questionIds: [id('question')],
    },
  },
] as const;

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
  durableEventHeadHash: hash('6'),
  acknowledgedSequence: 10,
  lastCheckpointSequence: 11,
  terminalSequence: null,
  commitSequence: null,
  activeCheckpoint: {
    checkpointId: id('checkpoint'),
    checkpointHash: hash('f'),
    candidateId: id('candidate'),
    candidateHash: hash('0'),
    branchId: id('branch'),
    artifactId: id('artifact'),
    placementHash: hash('7'),
    rendererCapabilityId: 'render-core/metal@1',
  },
  candidateIds: [id('candidate')],
  pendingInteraction: null,
  rollback: null,
  allowedCommands: ['PAUSE', 'CANCEL'],
  reviewArtifacts: null,
  authoritativeCommit: null,
  outcome: null,
  capturedAt: timestamp(2),
  ...overrides,
});

const validAuthoritativeCommit = () => ({
  transactionId: id('transaction'),
  commitId: id('commit'),
  resultVersionId: id('version'),
  canonicalDocumentVersion: 9,
  canonicalDocumentHash: hash('1'),
  persistenceReceiptId: id('persistence-receipt'),
  authoritativeCommitEventId: id('commit-event'),
  authoritativeCommitHash: hash('2'),
  receiptHash: hash('2'),
  patchHash: hash('4'),
  committedRevision: id('version'),
});

const validTerminalSnapshot = (
  outcome: ReturnType<typeof validCommittedOutcome> = validCommittedOutcome(),
) => ({
  ...validSnapshot(),
  status: 'RECONCILING' as const,
  snapshotSequence: 14,
  commitSequence: 12,
  terminalSequence: 13,
  fences: fences({
    authoritativeCommitId: id('commit'),
    authoritativeCommitHash: hash('2'),
    outcomeId: outcome.outcomeId,
    outcomeHash: outcome.outcomeHash,
  }),
  authoritativeCommit: validAuthoritativeCommit(),
  outcome,
});

const replayableEvent = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1 as const,
  runId: id('run'),
  sequence: 12,
  eventId: id('event'),
  eventHash: hash('7'),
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
        documentId: id('document'),
      }),
    ).toMatchObject({ grantId: id('grant') });
    expect(() =>
      CompleteEvidenceUploadInputSchema.parse({
        schemaVersion: 1,
        grantId: id('grant'),
        requestId: id('request'),
        workspaceId: id('workspace'),
        documentId: id('document'),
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

  it.each([
    { requestId: id('foreign-request'), workspaceId: id('workspace') },
    { requestId: id('request'), workspaceId: id('foreign-workspace') },
  ])(
    'rejects attachment owner scope outside the enclosing request %#',
    (ownerScope) => {
      expect(() =>
        RunRequestSchema.parse(
          validRequest({
            attachments: [{ ...validEvidenceRef(), ownerScope }],
          }),
        ),
      ).toThrow();
    },
  );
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
      evaluationId: id('evaluation'),
      evaluationHash: hash('4'),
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
      approvalHash: hash('7'),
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
      approvalHash: hash('7'),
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

  it.each([
    [7, 'evaluationId'],
    [7, 'evaluationHash'],
    [11, 'approvalHash'],
    [12, 'approvalHash'],
  ] as const)(
    'rejects command fixture %i when exact binding %s is missing',
    (commandIndex, field) => {
      const command = { ...commands[commandIndex] } as Record<string, unknown>;
      delete command[field];
      expect(() => RunCommandSchema.parse(command)).toThrow();
    },
  );

  it('exports the exact closed command-kind vocabulary', () => {
    expect(RunCommandKindSchema.parse('CANONICAL_DEPENDENCY_CHANGED')).toBe(
      'CANONICAL_DEPENDENCY_CHANGED',
    );
    expect(() => RunCommandKindSchema.parse('UNKNOWN_COMMAND')).toThrow();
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
      'evaluationId',
      'evaluationHash',
      'approvalId',
      'approvalHash',
      'conflictId',
      'conflictHash',
      'authoritativeCommitId',
      'authoritativeCommitHash',
      'rollbackResultId',
      'rollbackResultHash',
      'outcomeId',
      'outcomeHash',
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
          commitId: id('commit'),
          resultVersionId: id('version'),
          canonicalDocumentVersion: 9,
          canonicalDocumentHash: hash('1'),
          persistenceReceiptId: id('persistence-receipt'),
          authoritativeCommitHash: hash('2'),
          receiptHash: hash('2'),
          patchHash: hash('4'),
          committedRevision: id('version'),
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

  it('requires one canonical hash on every replayable event', () => {
    const event = { ...replayableEvent() } as Record<string, unknown>;
    delete event.eventHash;
    expect(() => ReplayableRunEventSchema.parse(event)).toThrow();
  });

  it.each([
    replayableEvent({ checkpointId: null }),
    replayableEvent({
      fences: fences({ checkpointHash: null }),
    }),
    presenceTick({ checkpointId: null }),
    presenceTick({ fences: fences({ checkpointHash: null }) }),
  ])('rejects checkpoint ID/hash nullability inversion', (event) => {
    expect(() => RunEventSchema.parse(event)).toThrow();
  });

  it('binds checkpoint and candidate payload identity to header fences', () => {
    for (const mutation of [
      { checkpointId: id('foreign-checkpoint') },
      { fences: fences({ checkpointHash: hash('9') }) },
      { fences: fences({ candidateId: id('foreign-candidate') }) },
      { fences: fences({ candidateHash: hash('9') }) },
    ]) {
      expect(() =>
        ReplayableRunEventSchema.parse({
          ...replayableEvent(),
          ...mutation,
        }),
      ).toThrow();
    }
  });

  it('binds evaluation and approval payload identities to fences', () => {
    const event = replayableEvent({
      checkpointId: null,
      fences: fences({
        checkpointHash: null,
        candidateId: null,
        candidateHash: null,
        evaluationId: id('evaluation'),
        evaluationHash: hash('4'),
        approvalId: id('approval'),
        approvalHash: hash('7'),
      }),
      payload: {
        kind: 'APPROVAL_REQUIRED',
        approvalId: id('approval'),
        approvalHash: hash('7'),
        evaluationId: id('evaluation'),
        evaluationHash: hash('4'),
        transactionHash: hash('5'),
        expiresAt: timestamp(3),
      },
    });
    expect(ReplayableRunEventSchema.parse(event).payload.kind).toBe(
      'APPROVAL_REQUIRED',
    );
    for (const mutatedFences of [
      { evaluationId: id('foreign-evaluation') },
      { evaluationHash: hash('9') },
      { approvalId: id('foreign-approval') },
      { approvalHash: hash('9') },
    ]) {
      expect(() =>
        ReplayableRunEventSchema.parse({
          ...event,
          fences: { ...event.fences, ...mutatedFences },
        }),
      ).toThrow();
    }
  });

  it('binds conflict, commit, rollback, and terminal identity hashes', () => {
    const baseFences = {
      checkpointHash: null,
      candidateId: null,
      candidateHash: null,
    };
    const cases = [
      {
        event: replayableEvent({
          checkpointId: null,
          classification: 'DURABLE',
          fences: fences({
            ...baseFences,
            conflictId: id('conflict'),
            conflictHash: hash('8'),
          }),
          payload: {
            kind: 'CONFLICT_OPENED',
            conflictId: id('conflict'),
            conflictHash: hash('8'),
            affectedEntityIds: [id('entity')],
          },
        }),
        mutations: [
          { conflictId: id('foreign-conflict') },
          { conflictHash: hash('9') },
        ],
      },
      {
        event: replayableEvent({
          checkpointId: null,
          classification: 'DURABLE',
          fences: fences({
            ...baseFences,
            authoritativeCommitId: id('commit'),
            authoritativeCommitHash: hash('2'),
          }),
          payload: {
            kind: 'AUTHORITATIVE_COMMIT_OBSERVED',
            transactionId: id('transaction'),
            commitId: id('commit'),
            resultVersionId: id('version'),
            canonicalDocumentVersion: 9,
            canonicalDocumentHash: hash('1'),
            persistenceReceiptId: id('persistence-receipt'),
            authoritativeCommitHash: hash('2'),
            receiptHash: hash('2'),
            patchHash: hash('4'),
            committedRevision: id('version'),
          },
        }),
        mutations: [
          { authoritativeCommitId: id('foreign-commit') },
          { authoritativeCommitHash: hash('9') },
        ],
      },
      {
        event: replayableEvent({
          checkpointId: null,
          classification: 'DURABLE',
          fences: fences({
            ...baseFences,
            rollbackResultId: id('rollback-result'),
            rollbackResultHash: hash('6'),
          }),
          payload: {
            kind: 'ROLLBACK_RESULT',
            rollbackRunId: id('rollback-run'),
            rollbackResultId: id('rollback-result'),
            rollbackResultHash: hash('6'),
            originalTransactionId: id('transaction'),
            result: {
              kind: 'CONFLICT',
              conflictId: id('rollback-conflict'),
            },
          },
        }),
        mutations: [
          { rollbackResultId: id('foreign-rollback-result') },
          { rollbackResultHash: hash('9') },
        ],
      },
      {
        event: replayableEvent({
          checkpointId: null,
          classification: 'DURABLE',
          fences: fences({
            ...baseFences,
            authoritativeCommitId: id('commit'),
            authoritativeCommitHash: hash('2'),
            outcomeId: id('outcome'),
            outcomeHash: hash('3'),
          }),
          payload: {
            kind: 'RUN_TERMINATED',
            outcome: validCommittedOutcome(),
          },
        }),
        mutations: [
          { outcomeId: id('foreign-outcome') },
          { outcomeHash: hash('9') },
        ],
      },
    ];

    for (const { event, mutations } of cases) {
      expect(ReplayableRunEventSchema.parse(event).durable).toBe(true);
      for (const mutation of mutations) {
        expect(() =>
          ReplayableRunEventSchema.parse({
            ...event,
            fences: { ...event.fences, ...mutation },
          }),
        ).toThrow();
      }
    }
  });

  it('binds terminal run and canonical commit truth to event fences', () => {
    const changedEvent = replayableEvent({
      checkpointId: null,
      classification: 'DURABLE',
      fences: fences({
        checkpointHash: null,
        candidateId: null,
        candidateHash: null,
        authoritativeCommitId: id('commit'),
        authoritativeCommitHash: hash('2'),
        outcomeId: id('outcome'),
        outcomeHash: hash('3'),
      }),
      payload: {
        kind: 'RUN_TERMINATED',
        outcome: validCommittedOutcome(),
      },
    });
    expect(ReplayableRunEventSchema.parse(changedEvent).payload.kind).toBe(
      'RUN_TERMINATED',
    );

    expect(() =>
      ReplayableRunEventSchema.parse({
        ...changedEvent,
        payload: {
          kind: 'RUN_TERMINATED',
          outcome: {
            ...validCommittedOutcome(),
            runId: id('foreign-run'),
          },
        },
      }),
    ).toThrow();

    for (const mutation of [
      { authoritativeCommitId: id('foreign-commit') },
      { authoritativeCommitHash: hash('9') },
      { authoritativeCommitId: null, authoritativeCommitHash: null },
    ]) {
      expect(() =>
        ReplayableRunEventSchema.parse({
          ...changedEvent,
          fences: { ...changedEvent.fences, ...mutation },
        }),
      ).toThrow();
    }

    const missingCommitFences = { ...changedEvent.fences } as Record<
      string,
      unknown
    >;
    delete missingCommitFences.authoritativeCommitId;
    delete missingCommitFences.authoritativeCommitHash;
    expect(() =>
      ReplayableRunEventSchema.parse({
        ...changedEvent,
        fences: missingCommitFences,
      }),
    ).toThrow();
  });

  it('permits only null commit fences for unchanged and unknown terminal truth', () => {
    for (const outcome of [
      validNonCommitOutcomes[0],
      validIndeterminateOutcome(),
    ]) {
      const event = replayableEvent({
        checkpointId: null,
        classification: 'DURABLE',
        fences: fences({
          checkpointHash: null,
          candidateId: null,
          candidateHash: null,
          outcomeId: outcome.outcomeId,
          outcomeHash: outcome.outcomeHash,
        }),
        payload: { kind: 'RUN_TERMINATED', outcome },
      });
      expect(ReplayableRunEventSchema.parse(event).payload.kind).toBe(
        'RUN_TERMINATED',
      );
      expect(() =>
        ReplayableRunEventSchema.parse({
          ...event,
          fences: {
            ...event.fences,
            authoritativeCommitId: id('commit'),
            authoritativeCommitHash: hash('2'),
          },
        }),
      ).toThrow();
    }
  });

  it('rejects unknown command kinds in durable command receipts', () => {
    expect(
      ReplayableRunEventSchema.parse({
        ...replayableEvent(),
        classification: 'DURABLE',
        payload: {
          kind: 'COMMAND_ACCEPTED',
          commandId: id('command'),
          commandKind: 'SELECT_CANDIDATE',
        },
      }).payload.kind,
    ).toBe('COMMAND_ACCEPTED');
    expect(() =>
      ReplayableRunEventSchema.parse({
        ...replayableEvent(),
        classification: 'DURABLE',
        payload: {
          kind: 'COMMAND_REJECTED',
          commandId: id('command'),
          commandKind: 'UNKNOWN_COMMAND',
          reason: 'STALE_FENCE',
        },
      }),
    ).toThrow();
  });
});

describe('terminal outcomes and rollback facts', () => {
  it.each(validNonCommitOutcomes)(
    'accepts exact noncommitting M outcome $code',
    (outcome) => {
      expect(RunOutcomeSchema.parse(outcome).code).toBe(outcome.code);
    },
  );

  it.each(validNonCommitOutcomes)(
    'rejects foreign and missing payload fields for $code',
    (outcome) => {
      expect(() =>
        RunOutcomeSchema.parse({
          ...outcome,
          payload: { ...outcome.payload, foreign: true },
        }),
      ).toThrow();
      const [requiredField] = Object.keys(outcome.payload);
      const payload = { ...outcome.payload } as Record<string, unknown>;
      delete payload[requiredField!];
      expect(() => RunOutcomeSchema.parse({ ...outcome, payload })).toThrow();
    },
  );

  it.each(validNonCommitOutcomes)(
    'rejects canonical changed truth for noncommitting $code',
    (outcome) => {
      expect(() =>
        RunOutcomeSchema.parse({
          ...outcome,
          canonicalVersionTruth: changedCanonicalTruth(),
          derivedCanonicalVersionChanged: true,
        }),
      ).toThrow();
    },
  );

  it('requires the complete frozen common outcome identity and hash fields', () => {
    for (const field of [
      'runId',
      'attemptId',
      'canonicalVersionTruth',
      'derivedCanonicalVersionChanged',
      'resultIds',
      'candidateIds',
      'conflictIds',
      'diagnosticIds',
      'humanReviewRequirementIds',
      'recoveryOptions',
      'auditEventIds',
      'payload',
      'emittedAt',
      'outcomeHash',
    ]) {
      const outcome = { ...validNonCommitOutcomes[0] } as Record<
        string,
        unknown
      >;
      delete outcome[field];
      expect(() => RunOutcomeSchema.parse(outcome)).toThrow();
    }
  });

  it.each([
    [validCommittedOutcome(), 'transactionId'],
    [validNonDesignCommittedOutcome(), 'resourceTruthRef'],
  ] as const)(
    'accepts exact COMMITTED payload form $0.payload.kind',
    (outcome, requiredField) => {
      expect(RunOutcomeSchema.parse(outcome).code).toBe('COMMITTED');
      expect(() =>
        RunOutcomeSchema.parse({
          ...outcome,
          payload: { ...outcome.payload, foreignReceiptId: id('foreign') },
        }),
      ).toThrow();
      const incompletePayload = { ...outcome.payload } as Record<
        string,
        unknown
      >;
      delete incompletePayload[requiredField];
      expect(() =>
        RunOutcomeSchema.parse({ ...outcome, payload: incompletePayload }),
      ).toThrow();
    },
  );

  it.each([
    [
      validCanonicalPreIndeterminateOutcome(),
      'authoritativeNotStartedReceiptId',
    ],
    [validIndeterminateOutcome(), 'reconciliationReceiptIds'],
    [validCanonicalPostIndeterminateOutcome(), 'contentHash'],
    [validNonDesignIndeterminateOutcome(), 'resourceTruthRef'],
  ] as const)(
    'accepts exact INDETERMINATE payload form $0.payload.kind',
    (outcome, requiredField) => {
      expect(RunOutcomeSchema.parse(outcome).code).toBe('INDETERMINATE');
      expect(() =>
        RunOutcomeSchema.parse({
          ...outcome,
          payload: { ...outcome.payload, foreignReceiptId: id('foreign') },
        }),
      ).toThrow();
      const incompletePayload = { ...outcome.payload } as Record<
        string,
        unknown
      >;
      delete incompletePayload[requiredField];
      expect(() =>
        RunOutcomeSchema.parse({ ...outcome, payload: incompletePayload }),
      ).toThrow();
    },
  );

  it.each(validBridgePartialOutcomes)(
    'accepts only the exact BRIDGE_PARTIAL correlation $payload.phase',
    (outcome) => {
      expect(RunOutcomeSchema.parse(outcome).code).toBe('BRIDGE_PARTIAL');
      const usesLookupTruth =
        outcome.payload.phase === 'PRE_CODE_COMMIT' ||
        outcome.payload.phase === 'POST_CODE_COMMIT';
      expect(() =>
        RunOutcomeSchema.parse({
          ...outcome,
          canonicalVersionTruth: usesLookupTruth
            ? notStartedCanonicalTruth()
            : lookupCanonicalTruth(),
          derivedCanonicalVersionChanged: false,
        }),
      ).toThrow();
      expect(() =>
        RunOutcomeSchema.parse({
          ...outcome,
          payload: { ...outcome.payload, fallbackTruth: 'UNKNOWN' },
        }),
      ).toThrow();
      const incompletePayload = { ...outcome.payload } as Record<
        string,
        unknown
      >;
      delete incompletePayload.resourceTruthRef;
      expect(() =>
        RunOutcomeSchema.parse({ ...outcome, payload: incompletePayload }),
      ).toThrow();
    },
  );

  it('keeps authoritative commit identity on COMMITTED', () => {
    expect(RunOutcomeSchema.parse(validCommittedOutcome())).toMatchObject({
      code: 'COMMITTED',
      derivedCanonicalVersionChanged: true,
      payload: {
        transactionId: id('transaction'),
        authoritativeCommitHash: hash('2'),
      },
    });
    expect(() =>
      RunOutcomeSchema.parse({
        ...validCommittedOutcome(),
        canonicalVersionTruth: lookupCanonicalTruth(),
        derivedCanonicalVersionChanged: false,
      }),
    ).toThrow();
    expect(() =>
      RunOutcomeSchema.parse({
        ...validCommittedOutcome(),
        payload: {
          ...validCommittedOutcome().payload,
          commitId: id('foreign-commit'),
        },
      }),
    ).toThrow();
  });

  it('retains exact INDETERMINATE authoritative reconciliation truth', () => {
    expect(
      RunOutcomeSchema.parse(validIndeterminateOutcome())
        .derivedCanonicalVersionChanged,
    ).toBe('UNKNOWN');
    expect(() =>
      RunOutcomeSchema.parse({
        ...validIndeterminateOutcome(),
        canonicalVersionTruth: lookupCanonicalTruth(),
        derivedCanonicalVersionChanged: false,
      }),
    ).toThrow();
  });

  it('retains exact BRIDGE_PARTIAL resource and canonical truth', () => {
    expect(RunOutcomeSchema.parse(validBridgePartialOutcome()).code).toBe(
      'BRIDGE_PARTIAL',
    );
    expect(() =>
      RunOutcomeSchema.parse({
        ...validBridgePartialOutcome(),
        payload: {
          ...validBridgePartialOutcome().payload,
          phase: 'FORGED',
        },
      }),
    ).toThrow();
  });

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
      revertedEffectIds: [id('reverted')],
      preservedHumanEditIds: [id('human-edit')],
      unresolvedConflictIds: [],
      rollbackTransactionId: id('rollback-transaction'),
      canonicalDocumentVersion: 10,
      canonicalDocumentHash: hash('2'),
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
        checkpointId: null,
        fences: fences({
          checkpointHash: null,
          candidateId: null,
          candidateHash: null,
          rollbackResultId: id('rollback-result'),
          rollbackResultHash: hash('6'),
        }),
        payload: {
          kind: 'ROLLBACK_RESULT',
          rollbackRunId: id('rollback-run'),
          rollbackResultId: id('rollback-result'),
          rollbackResultHash: hash('6'),
          originalTransactionId: id('transaction'),
          result,
        },
      }).payload.kind,
    ).toBe('ROLLBACK_RESULT');
  });
});

describe('snapshot, checkpoint and recovery locator bounds', () => {
  it('preserves explicit application mode while leaving historical snapshots unknown', () => {
    for (const applicationMode of ['LIVE', 'REVIEW'] as const) {
      expect(
        RunSnapshotSchema.parse({ ...validSnapshot(), applicationMode }),
      ).toMatchObject({ applicationMode });
    }
    expect(RunSnapshotSchema.parse(validSnapshot())).not.toHaveProperty(
      'applicationMode',
    );
    expect(() =>
      RunSnapshotSchema.parse({
        ...validSnapshot(),
        applicationMode: 'UNKNOWN',
      }),
    ).toThrow();
  });

  it('requires snapshot checkpoint identity sufficient for unseen remount projection', () => {
    expect(() =>
      RunSnapshotSchema.parse({
        ...validSnapshot(),
        activeCheckpoint: {
          checkpointId: id('checkpoint'),
          checkpointHash: hash('f'),
          candidateId: id('candidate'),
          candidateHash: hash('0'),
          branchId: id('branch'),
          artifactId: id('checkpoint-artifact'),
          placementHash: hash('7'),
          rendererCapabilityId: 'render-core/metal@1',
        },
      }),
    ).not.toThrow();
  });

  it('carries the exact receipt, patch and revision identity needed for canonical handoff', () => {
    expect(() =>
      AuthoritativeCommitSchema.parse({
        ...validAuthoritativeCommit(),
        receiptHash: hash('2'),
        patchHash: hash('3'),
        committedRevision: id('version'),
      }),
    ).not.toThrow();
  });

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
            ...validAuthoritativeCommit(),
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

  it('accepts authoritative commit truth for committed and post-commit partial outcomes', () => {
    expect(RunSnapshotSchema.parse(validTerminalSnapshot()).outcome?.code).toBe(
      'COMMITTED',
    );

    const indeterminate = validCanonicalPostIndeterminateOutcome();
    expect(
      RunSnapshotSchema.parse({
        ...validTerminalSnapshot(),
        fences: fences({
          authoritativeCommitId: id('commit'),
          authoritativeCommitHash: hash('2'),
          outcomeId: indeterminate.outcomeId,
          outcomeHash: indeterminate.outcomeHash,
        }),
        outcome: indeterminate,
      }).outcome?.code,
    ).toBe('INDETERMINATE');

    const bridge = validBridgePartialOutcome();
    expect(
      RunSnapshotSchema.parse({
        ...validTerminalSnapshot(),
        fences: fences({
          authoritativeCommitId: id('commit'),
          authoritativeCommitHash: hash('2'),
          outcomeId: bridge.outcomeId,
          outcomeHash: bridge.outcomeHash,
        }),
        outcome: bridge,
      }).outcome?.code,
    ).toBe('BRIDGE_PARTIAL');
  });

  it('rejects authoritative commit truth for outcomes that forbid commit', () => {
    const outcome = validNonCommitOutcomes[0];
    expect(() =>
      RunSnapshotSchema.parse({
        ...validTerminalSnapshot(),
        fences: fences({
          authoritativeCommitId: id('commit'),
          authoritativeCommitHash: hash('2'),
          outcomeId: outcome.outcomeId,
          outcomeHash: outcome.outcomeHash,
        }),
        outcome,
      }),
    ).toThrow();

    const unresolved = validIndeterminateOutcome();
    expect(() =>
      RunSnapshotSchema.parse({
        ...validTerminalSnapshot(),
        fences: fences({
          authoritativeCommitId: id('commit'),
          authoritativeCommitHash: hash('2'),
          outcomeId: unresolved.outcomeId,
          outcomeHash: unresolved.outcomeHash,
        }),
        outcome: unresolved,
      }),
    ).toThrow();
  });

  it.each([
    { commitSequence: 13, terminalSequence: 13 },
    { commitSequence: 14, terminalSequence: 13 },
  ])(
    'requires the observed commit event to precede the terminal event %#',
    (override) => {
      expect(() =>
        RunSnapshotSchema.parse({ ...validTerminalSnapshot(), ...override }),
      ).toThrow();
    },
  );

  it('binds authoritative commit and terminal hashes to snapshot fences', () => {
    for (const mutation of [
      { authoritativeCommitId: id('foreign-commit') },
      { authoritativeCommitHash: hash('9') },
      { outcomeId: id('foreign-outcome') },
      { outcomeHash: hash('9') },
    ]) {
      expect(() =>
        RunSnapshotSchema.parse({
          ...validTerminalSnapshot(),
          fences: fences({
            authoritativeCommitId: id('commit'),
            authoritativeCommitHash: hash('2'),
            outcomeId: id('outcome'),
            outcomeHash: hash('3'),
            ...mutation,
          }),
        }),
      ).toThrow();
    }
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
        branchId: id('branch'),
        artifactId: id('artifact'),
        artifactHash: hash('3'),
        placementHash: hash('7'),
        rendererCapabilityId: 'render-core/metal@1',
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
          durableEventHeadHash: hash('9'),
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

  it('rejects active/terminal locator inversions', () => {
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
          snapshot: validTerminalSnapshot(),
          durableEventHeadSequence: 14,
          durableEventHeadHash: hash('6'),
          acknowledgedSequence: 10,
          authoritativeCommit: validAuthoritativeCommit(),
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
          kind: 'RECENT_ACTIONABLE',
          runId: id('run'),
          requestId: id('request'),
          workspaceId: id('workspace'),
          documentId: id('document'),
          actionableReasons: ['TERMINAL_DELIVERY_UNREAD'],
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
  });

  it('accepts only a terminal recent actionable locator record', () => {
    expect(
      ResumableRunLocatorResultSchema.parse({
        kind: 'FOUND',
        schemaVersion: 1,
        record: {
          kind: 'RECENT_ACTIONABLE',
          runId: id('run'),
          requestId: id('request'),
          workspaceId: id('workspace'),
          documentId: id('document'),
          actionableReasons: ['TERMINAL_DELIVERY_UNREAD'],
          snapshot: validTerminalSnapshot(),
          durableEventHeadSequence: 14,
          durableEventHeadHash: hash('6'),
          acknowledgedSequence: 10,
          authoritativeCommit: validAuthoritativeCommit(),
          retainedFrom: timestamp(1),
          retentionExpiresAt: timestamp(20),
        },
      }),
    ).toMatchObject({
      kind: 'FOUND',
      record: { kind: 'RECENT_ACTIONABLE' },
    });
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

    expect(
      AckReceiptSchema.parse({
        schemaVersion: 1,
        runId: id('run'),
        acknowledgedSequence: 12,
        durableEventHeadSequence: 14,
        eventId: id('event'),
        eventHash: hash('7'),
      }).eventHash,
    ).toBe(hash('7'));
  });
});

describe('frontier run v2 namespace', () => {
  it('exposes exactly the authenticated upload and run procedures', () => {
    expect(Object.keys(frontierRunContractV2).sort()).toEqual([
      'acknowledge',
      'command',
      'completeCheckpointObservation',
      'completeEvidenceUpload',
      'events',
      'locateResumable',
      'prepareEvidenceUpload',
      'prepareSteer',
      'readCheckpoint',
      'readCheckpointObservations',
      'readRunArtifact',
      'readStartPolicy',
      'snapshot',
      'start',
    ]);
  });
});
