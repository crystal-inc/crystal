import type {
  PresenceTickV1,
  ReplayableRunEventV1,
  RunEventFencesV1,
  RunSnapshotV1,
  RunStatusV1,
} from '@repo/api-contracts';

export const digest = (character: string): `sha256:${string}` =>
  `sha256:${character.repeat(64)}`;

export function fences(
  override: Partial<RunEventFencesV1> = {},
): RunEventFencesV1 {
  return {
    runEpoch: 1,
    intentRevision: 1,
    intentRevisionId: 'intent-1',
    intentHash: digest('1'),
    cancelEpoch: 0,
    baseDocumentVersion: 7,
    baseDocumentHash: digest('2'),
    contextProfileHash: digest('3'),
    policyVersion: 1,
    policyHash: digest('4'),
    branchVersion: 0,
    leaseGeneration: 1,
    checkpointHash: null,
    candidateId: null,
    candidateHash: null,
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
    ...override,
  };
}

export function snapshot(
  override: Partial<RunSnapshotV1> = {},
): RunSnapshotV1 {
  return {
    schemaVersion: 1,
    runId: 'run-1',
    requestId: 'request-1',
    workspaceId: 'workspace-1',
    documentId: 'document-1',
    ownedRootIds: [],
    lastAppliedServerSequence: null,
    status: 'CREATED',
    fences: fences(),
    snapshotSequence: 0,
    durableEventHeadSequence: 0,
    durableEventHeadHash: digest('0'),
    acknowledgedSequence: 0,
    lastCheckpointSequence: null,
    terminalSequence: null,
    commitSequence: null,
    activeCheckpoint: null,
    candidateIds: [],
    pendingInteraction: null,
    rollback: null,
    allowedCommands: [],
    reviewArtifacts: null,
    authoritativeCommit: null,
    outcome: null,
    capturedAt: '2026-08-31T12:00:00.000Z',
    ...override,
  };
}

export function statusEvent(
  sequence: number,
  status: RunStatusV1 = 'GENERATING',
  override: Partial<ReplayableRunEventV1> = {},
): ReplayableRunEventV1 {
  const character = (sequence % 10).toString();
  return {
    schemaVersion: 1,
    runId: 'run-1',
    sequence,
    eventId: `event-${sequence}`,
    eventHash: digest(character),
    causeEventIds: [],
    durable: true,
    fences: fences(),
    branchId: null,
    checkpointId: null,
    classification: 'DURABLE',
    emittedAt: '2026-08-31T12:00:00.000Z',
    payload: {
      kind: 'STATUS_CHANGED',
      previousStatus: sequence === 1 ? 'CREATED' : 'GENERATING',
      status,
      reason: 'test transition',
    },
    ...override,
  };
}

export function checkpointEvent(
  sequence: number,
): ReplayableRunEventV1 {
  const checkpointFences = fences({
    branchVersion: sequence,
    checkpointHash: digest('5'),
    candidateId: 'candidate-1',
    candidateHash: digest('6'),
  });
  return {
    ...statusEvent(sequence),
    fences: checkpointFences,
    branchId: 'branch-1',
    checkpointId: 'checkpoint-1',
    classification: 'PREVIEW',
    payload: {
      kind: 'SEMANTIC_CHECKPOINT_READY',
      checkpointId: 'checkpoint-1',
      checkpointHash: digest('5'),
      candidateId: 'candidate-1',
      candidateHash: digest('6'),
      artifactId: 'artifact-1',
    },
  };
}

export function terminalEvent(sequence: number): ReplayableRunEventV1 {
  const outcomeHash = digest('8');
  return {
    ...statusEvent(sequence),
    fences: fences({
      outcomeId: 'outcome-1',
      outcomeHash,
    }),
    payload: {
      kind: 'RUN_TERMINATED',
      outcome: {
        schemaVersion: 1,
        outcomeId: 'outcome-1',
        runId: 'run-1',
        attemptId: 'attempt-1',
        resultIds: ['result-1'],
        candidateIds: [],
        conflictIds: [],
        diagnosticIds: [],
        humanReviewRequirementIds: [],
        recoveryOptions: [],
        auditEventIds: ['audit-1'],
        resumeCommand: null,
        emittedAt: '2026-08-31T12:00:00.000Z',
        outcomeHash,
        code: 'CANCELLED_NO_COMMIT',
        canonicalVersionTruth: {
          kind: 'NOT_STARTED',
          authoritativeNotStartedReceiptId: 'not-started-1',
          phase: 'PRE_CANONICAL_COMMIT',
          knownCommitState: 'NOT_STARTED',
          checkedAt: '2026-08-31T12:00:00.000Z',
        },
        derivedCanonicalVersionChanged: false,
        payload: { cancellationReceiptId: 'cancel-1' },
      },
    },
  };
}

export function presence(
  presenceOrdinal: number,
  observedRunSequence: number,
  override: Partial<PresenceTickV1> = {},
): PresenceTickV1 {
  return {
    schemaVersion: 1,
    runId: 'run-1',
    sequence: observedRunSequence,
    eventId: `presence-${presenceOrdinal}`,
    causeEventIds: [],
    durable: false,
    connectionId: 'connection-1',
    presenceOrdinal,
    observedRunSequence,
    fences: fences(),
    branchId: null,
    checkpointId: null,
    classification: 'TELEMETRY',
    stage: 'GENERATING',
    scope: 'candidate generation',
    emittedAt: '2026-08-31T12:00:00.000Z',
    ...override,
  };
}
