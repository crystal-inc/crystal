/**
 * Test-only fixtures for the crystal-authoring contract tests: the smallest
 * valid request, snapshot, command fence and outcome envelope, lifted from
 * `contract.test.ts` so the crystal suite does not import another test file.
 */
const id = (name = 'id') => `${name}-0001`;
const hash = (digit = 'a') => `sha256:${digit.repeat(64)}`;
const timestamp = (day = 1) =>
  `2026-08-${String(day).padStart(2, '0')}T12:00:00.000Z`;

export const validRunRequest = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1 as const,
  requestId: id('request'),
  workspaceId: id('workspace'),
  documentId: id('document'),
  logicalPageId: id('page'),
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

const snapshotFences = (overrides: Record<string, unknown> = {}) => ({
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
  ...overrides,
});

/** The command fence a client echoes back from the snapshot it observed. */
export const validSnapshotFences = () => ({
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
});

export const validSnapshot = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1 as const,
  runId: id('run'),
  requestId: id('request'),
  workspaceId: id('workspace'),
  documentId: id('document'),
  status: 'GENERATING' as const,
  fences: snapshotFences(),
  snapshotSequence: 12,
  durableEventHeadSequence: 14,
  durableEventHeadHash: hash('6'),
  acknowledgedSequence: 10,
  lastCheckpointSequence: null,
  terminalSequence: null,
  commitSequence: null,
  activeCheckpoint: null,
  candidateIds: [],
  pendingInteraction: null,
  rollback: null,
  allowedCommands: ['PAUSE', 'CANCEL'],
  reviewArtifacts: null,
  authoritativeCommit: null,
  outcome: null,
  capturedAt: timestamp(2),
  ...overrides,
});

export const validOutcomeCommon = () => ({
  schemaVersion: 1 as const,
  outcomeId: id('outcome'),
  runId: id('run'),
  attemptId: id('attempt'),
  resultIds: [id('result')],
  candidateIds: [],
  conflictIds: [],
  diagnosticIds: [],
  humanReviewRequirementIds: [],
  recoveryOptions: [],
  auditEventIds: [id('audit-event')],
  resumeCommand: null,
  emittedAt: timestamp(2),
  outcomeHash: hash('3'),
});

/** A durable replayable event envelope around `payload`. */
export const validReplayableEvent = (
  payload: Record<string, unknown>,
  classification: 'PREVIEW' | 'DURABLE' = 'DURABLE',
) => ({
  schemaVersion: 1 as const,
  runId: id('run'),
  sequence: 12,
  eventId: id('event'),
  eventHash: hash('7'),
  causeEventIds: [],
  durable: true as const,
  fences: snapshotFences(),
  branchId: null,
  checkpointId: null,
  classification,
  emittedAt: timestamp(2),
  payload,
});

/** A snapshot whose run ended with `outcome`, fenced to that outcome. */
export const validTerminalSnapshot = (outcome: {
  outcomeId: string;
  outcomeHash: string;
}) =>
  validSnapshot({
    status: 'RECONCILING' as const,
    snapshotSequence: 14,
    terminalSequence: 13,
    fences: snapshotFences({
      outcomeId: outcome.outcomeId,
      outcomeHash: outcome.outcomeHash,
    }),
    outcome,
  });
