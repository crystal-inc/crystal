import type {
  AuthoritativeCommitV1,
  DesignRunProgressV1,
  PendingInteractionV1,
  PresenceTickV1,
  ReplayableRunEventPayloadV1,
  ReplayableRunEventV1,
  ReviewArtifactRefsV1,
  RollbackSnapshotV1,
  RunCommandKindV1,
  RunEventFencesV1,
  RunOutcomeV1,
  RunSnapshotV1,
  RunStatusV1,
} from '@repo/api-contracts';

type PayloadKind = ReplayableRunEventPayloadV1['kind'];
type PayloadOf<Kind extends PayloadKind> = Extract<
  ReplayableRunEventPayloadV1,
  { kind: Kind }
>;

export type DurableEventIdentityV2 = Readonly<{
  eventId: string;
  eventHash: string;
}>;

export type DesignRunCheckpointViewV2 = Readonly<{
  liveApplication?: import('@repo/api-contracts').LiveCheckpointApplicationV1;
  sequence: number;
  checkpointId: string;
  checkpointHash: string;
  candidateId: string;
  candidateHash: string;
  artifactId: string;
  branchId: string | null;
}>;

export type DesignRunCommandViewV2 = Readonly<{
  sequence: number;
  commandId: string;
  commandKind: PayloadOf<'COMMAND_ACCEPTED'>['commandKind'];
  accepted: boolean;
  reason: PayloadOf<'COMMAND_REJECTED'>['reason'] | null;
}>;

/** One `.crystal` patch a crystal-authoring run wrote to the document. */
export type DesignRunStepViewV2 = Readonly<{
  sequence: number;
  stepId: string;
  tool: PayloadOf<'PATCH_APPLIED'>['tool'];
  label: string;
  affectedIds: readonly string[];
  createdRootIds: readonly string[];
  /** The canonical row the step landed as. */
  serverSequence: number;
  /** Attributes the user overrode since, which the step no longer owns. */
  overriddenByUser: readonly Readonly<{ nodeId: string; attr: string }>[];
}>;

export type DesignRunActivityV2 = Readonly<{
  progress?: DesignRunProgressV1;
  fresh: boolean;
  connectionId: string | null;
  presenceOrdinal: number | null;
  observedRunSequence: number | null;
  stage: RunStatusV1 | null;
  scope: string | null;
  emittedAt: string | null;
}>;

export type DesignRunViewStateV2 = Readonly<{
  runId: string;
  requestId: string;
  workspaceId: string;
  documentId: string;
  /**
   * `crystal` runs write their patches straight into the document; they
   * publish no checkpoint, so they never carry an active one.
   */
  authoring: 'candidate' | 'crystal';
  /** Page roots a crystal run may currently write. */
  ownedRootIds: readonly string[];
  /** The patches this view has observed, in durable order. */
  steps: readonly DesignRunStepViewV2[];
  status: RunStatusV1;
  fences: RunEventFencesV1;
  lastDurableSequence: number;
  lastDurableEventId: string | null;
  lastDurableEventHash: string;
  durableEventsBySequence: Readonly<Record<number, DurableEventIdentityV2>>;
  latestFacts: Readonly<
    Partial<Record<PayloadKind, ReplayableRunEventPayloadV1>>
  >;
  activeBranchId: string | null;
  activeCheckpoint: DesignRunCheckpointViewV2 | null;
  checkpoints: readonly DesignRunCheckpointViewV2[];
  candidateIds: readonly string[];
  candidateSetHash: string | null;
  pendingInteraction: PendingInteractionV1 | null;
  commands: readonly DesignRunCommandViewV2[];
  conflicts: readonly PayloadOf<'CONFLICT_OPENED'>[];
  commitPermit: PayloadOf<'COMMIT_PERMIT_ACQUIRED'> | null;
  authoritativeCommit: AuthoritativeCommitV1 | null;
  rollback: RollbackSnapshotV1 | null;
  /**
   * The commands the server currently accepts. Local binding availability may
   * remove one; it can never add one.
   */
  allowedCommands: readonly RunCommandKindV1[];
  /** Immutable review refs; a null member renders as a named UNKNOWN. */
  reviewArtifacts: ReviewArtifactRefsV1 | null;
  outcome: RunOutcomeV1 | null;
  activity: DesignRunActivityV2;
}>;

export type DesignRunProtocolErrorCode =
  | 'RUN_ID_MISMATCH'
  | 'DURABLE_SEQUENCE_GAP'
  | 'DURABLE_EVENT_CONFLICT';

export class DesignRunProtocolError extends Error {
  readonly code: DesignRunProtocolErrorCode;
  readonly expectedSequence: number | null;
  readonly receivedSequence: number | null;

  constructor(
    code: DesignRunProtocolErrorCode,
    options: Readonly<{
      expectedSequence?: number;
      receivedSequence?: number;
    }> = {},
  ) {
    super(code);
    this.name = 'DesignRunProtocolError';
    this.code = code;
    this.expectedSequence = options.expectedSequence ?? null;
    this.receivedSequence = options.receivedSequence ?? null;
  }
}

const EMPTY_ACTIVITY: DesignRunActivityV2 = Object.freeze({
  fresh: false,
  connectionId: null,
  presenceOrdinal: null,
  observedRunSequence: null,
  stage: null,
  scope: null,
  emittedAt: null,
});

function freezeState(state: DesignRunViewStateV2): DesignRunViewStateV2 {
  return Object.freeze(state);
}

function checkpointFromSnapshot(
  snapshot: RunSnapshotV1,
): DesignRunCheckpointViewV2 | null {
  if (snapshot.activeCheckpoint === null || snapshot.authoring === 'crystal')
    return null;
  return Object.freeze({
    sequence: snapshot.lastCheckpointSequence ?? snapshot.snapshotSequence,
    liveApplication: snapshot.activeCheckpoint.liveApplication,
    checkpointId: snapshot.activeCheckpoint.checkpointId,
    checkpointHash: snapshot.activeCheckpoint.checkpointHash,
    candidateId: snapshot.activeCheckpoint.candidateId,
    candidateHash: snapshot.activeCheckpoint.candidateHash,
    artifactId: snapshot.activeCheckpoint.artifactId,
    branchId: snapshot.activeCheckpoint.branchId,
  });
}

export function createDesignRunViewState(
  snapshot: RunSnapshotV1,
): DesignRunViewStateV2 {
  const activeCheckpoint = checkpointFromSnapshot(snapshot);
  return freezeState({
    runId: snapshot.runId,
    requestId: snapshot.requestId,
    workspaceId: snapshot.workspaceId,
    documentId: snapshot.documentId,
    authoring: snapshot.authoring ?? 'candidate',
    ownedRootIds: Object.freeze([...snapshot.ownedRootIds]),
    steps: Object.freeze([]),
    status: snapshot.status,
    fences: Object.freeze({ ...snapshot.fences }),
    lastDurableSequence: snapshot.snapshotSequence,
    lastDurableEventId: null,
    lastDurableEventHash: snapshot.durableEventHeadHash,
    durableEventsBySequence: Object.freeze({}),
    latestFacts: Object.freeze({}),
    activeBranchId: activeCheckpoint?.branchId ?? null,
    activeCheckpoint,
    checkpoints: Object.freeze(
      activeCheckpoint === null ? [] : [activeCheckpoint],
    ),
    candidateIds: Object.freeze([...snapshot.candidateIds]),
    candidateSetHash: null,
    pendingInteraction: snapshot.pendingInteraction,
    commands: Object.freeze([]),
    conflicts: Object.freeze([]),
    commitPermit: null,
    authoritativeCommit: snapshot.authoritativeCommit,
    rollback: snapshot.rollback,
    allowedCommands: Object.freeze([...snapshot.allowedCommands]),
    reviewArtifacts: snapshot.reviewArtifacts,
    outcome: snapshot.outcome,
    activity: EMPTY_ACTIVITY,
  });
}

function existingEvent(
  state: DesignRunViewStateV2,
  event: ReplayableRunEventV1,
): 'DUPLICATE' | 'CONFLICT' {
  const existing = state.durableEventsBySequence[event.sequence];
  if (
    existing !== undefined &&
    existing.eventId === event.eventId &&
    existing.eventHash === event.eventHash
  ) {
    return 'DUPLICATE';
  }
  if (
    event.sequence === state.lastDurableSequence &&
    state.lastDurableEventHash === event.eventHash &&
    (state.lastDurableEventId === null ||
      state.lastDurableEventId === event.eventId)
  ) {
    return 'DUPLICATE';
  }
  return 'CONFLICT';
}

function assertNever(value: never): never {
  throw new Error(`Unhandled run event payload: ${JSON.stringify(value)}`);
}

export function reduceDesignRunEvent(
  state: DesignRunViewStateV2,
  event: ReplayableRunEventV1,
): DesignRunViewStateV2 {
  if (event.runId !== state.runId) {
    throw new DesignRunProtocolError('RUN_ID_MISMATCH');
  }
  if (event.sequence <= state.lastDurableSequence) {
    if (existingEvent(state, event) === 'DUPLICATE') return state;
    throw new DesignRunProtocolError('DURABLE_EVENT_CONFLICT', {
      expectedSequence: state.lastDurableSequence,
      receivedSequence: event.sequence,
    });
  }

  const expectedSequence = state.lastDurableSequence + 1;
  if (event.sequence !== expectedSequence) {
    throw new DesignRunProtocolError('DURABLE_SEQUENCE_GAP', {
      expectedSequence,
      receivedSequence: event.sequence,
    });
  }

  const payload = event.payload;
  let status = state.status;
  let activeCheckpoint = state.activeCheckpoint;
  let checkpoints = state.checkpoints;
  let candidateIds = state.candidateIds;
  let candidateSetHash = state.candidateSetHash;
  let pendingInteraction = state.pendingInteraction;
  let commands = state.commands;
  let conflicts = state.conflicts;
  let commitPermit = state.commitPermit;
  let authoritativeCommit = state.authoritativeCommit;
  let rollback = state.rollback;
  let allowedCommands = state.allowedCommands;
  let reviewArtifacts = state.reviewArtifacts;
  let outcome = state.outcome;
  let ownedRootIds = state.ownedRootIds;
  let steps = state.steps;

  // Every carried view belongs to its published authority. Historical checkpoints
  // remain available, but an event can revoke which one is current before a new snapshot arrives.
  const inputChanged = (
    [
      'intentRevision',
      'intentRevisionId',
      'intentHash',
      'baseDocumentVersion',
      'baseDocumentHash',
      'contextProfileHash',
      'policyVersion',
      'policyHash',
    ] as const
  ).some((key) => state.fences[key] !== event.fences[key]);
  if (inputChanged) {
    candidateIds = Object.freeze([]);
    candidateSetHash = null;
  }
  if (
    activeCheckpoint !== null &&
    (inputChanged ||
      activeCheckpoint.checkpointId !== event.checkpointId ||
      activeCheckpoint.checkpointHash !== event.fences.checkpointHash ||
      activeCheckpoint.candidateId !== event.fences.candidateId ||
      activeCheckpoint.candidateHash !== event.fences.candidateHash)
  ) {
    activeCheckpoint = null;
  }
  if (!sameFences(state.fences, event.fences)) {
    pendingInteraction = null;
    reviewArtifacts = null;
    commitPermit = null;
    allowedCommands = Object.freeze([]);
  }

  switch (payload.kind) {
    case 'STATUS_CHANGED':
      status = payload.status;
      break;
    case 'SEMANTIC_CHECKPOINT_READY': {
      if (state.authoring === 'crystal') break;
      activeCheckpoint = Object.freeze({
        sequence: event.sequence,
        liveApplication: payload.liveApplication,
        checkpointId: payload.checkpointId,
        checkpointHash: payload.checkpointHash,
        candidateId: payload.candidateId,
        candidateHash: payload.candidateHash,
        artifactId: payload.artifactId,
        branchId: event.branchId,
      });
      checkpoints = Object.freeze([...checkpoints, activeCheckpoint]);
      break;
    }
    case 'CANDIDATE_SET_READY':
      candidateIds = Object.freeze([...payload.candidateIds]);
      candidateSetHash = payload.candidateSetHash;
      break;
    case 'SELECTION_REQUIRED':
      pendingInteraction = Object.freeze({
        kind: 'SELECTION',
        candidateIds: [...payload.candidateIds],
        evaluationId: payload.evaluationId,
        evaluationHash: payload.evaluationHash,
      });
      break;
    case 'MANUAL_REVIEW_REQUIRED':
      pendingInteraction = Object.freeze({
        kind: 'MANUAL_REVIEW',
        reviewId: payload.reviewId,
        evaluationId: payload.evaluationId,
        evaluationHash: payload.evaluationHash,
      });
      break;
    case 'APPROVAL_REQUIRED':
      pendingInteraction = Object.freeze({
        kind: 'APPROVAL',
        approvalId: payload.approvalId,
        approvalHash: payload.approvalHash,
        evaluationId: payload.evaluationId,
        evaluationHash: payload.evaluationHash,
        transactionHash: payload.transactionHash,
        expiresAt: payload.expiresAt,
      });
      break;
    case 'COMMAND_ACCEPTED':
      if (payload.commandKind !== 'RECONNECT')
        allowedCommands = Object.freeze([]);
      commands = Object.freeze([
        ...commands,
        Object.freeze({
          sequence: event.sequence,
          commandId: payload.commandId,
          commandKind: payload.commandKind,
          accepted: true,
          reason: null,
        }),
      ]);
      break;
    case 'COMMAND_REJECTED':
      commands = Object.freeze([
        ...commands,
        Object.freeze({
          sequence: event.sequence,
          commandId: payload.commandId,
          commandKind: payload.commandKind,
          accepted: false,
          reason: payload.reason,
        }),
      ]);
      break;
    case 'CONFLICT_OPENED':
      conflicts = Object.freeze([...conflicts, payload]);
      pendingInteraction = Object.freeze({
        kind: 'CONFLICT',
        conflictId: payload.conflictId,
        conflictHash: payload.conflictHash,
      });
      break;
    case 'COMMIT_PERMIT_ACQUIRED':
      commitPermit = payload;
      break;
    case 'AUTHORITATIVE_COMMIT_OBSERVED':
      authoritativeCommit = Object.freeze({
        ...(payload.logicalPageId === undefined
          ? {}
          : { logicalPageId: payload.logicalPageId }),
        transactionId: payload.transactionId,
        commitId: payload.commitId,
        resultVersionId: payload.resultVersionId,
        canonicalDocumentVersion: payload.canonicalDocumentVersion,
        canonicalDocumentHash: payload.canonicalDocumentHash,
        persistenceReceiptId: payload.persistenceReceiptId,
        authoritativeCommitEventId: event.eventId,
        authoritativeCommitHash: payload.authoritativeCommitHash,
        receiptHash: payload.receiptHash,
        patchHash: payload.patchHash,
        committedRevision: payload.committedRevision,
      });
      break;
    case 'ROLLBACK_RESULT':
      rollback = Object.freeze({
        kind: 'RESULT',
        originalTransactionId: payload.originalTransactionId,
        rollbackRunId: payload.rollbackRunId,
        result: payload.result,
      });
      break;
    case 'REVIEW_STATE_PUBLISHED':
      // Server-advertised command legality and the immutable review refs. The
      // client renders only what this carries; a null ref is a named UNKNOWN
      // that blocks approval rather than an empty success.
      allowedCommands = payload.allowedCommands;
      reviewArtifacts = payload.reviewArtifacts;
      break;
    case 'PATCH_APPLIED':
      steps = Object.freeze([
        ...steps,
        Object.freeze({
          sequence: event.sequence,
          stepId: payload.stepId,
          tool: payload.tool,
          label: payload.label,
          affectedIds: Object.freeze([...payload.affectedIds]),
          createdRootIds: Object.freeze([...payload.createdRootIds]),
          serverSequence: payload.serverSequence,
          overriddenByUser: Object.freeze([...payload.overriddenByUser]),
        }),
      ]);
      break;
    case 'OWNERSHIP_CHANGED':
      ownedRootIds = Object.freeze([...payload.ownedRootIds]);
      break;
    case 'RUN_TERMINATED':
      outcome = payload.outcome;
      allowedCommands = allowedCommands.filter((kind) => kind === 'RECONNECT');
      pendingInteraction = null;
      break;
    default:
      assertNever(payload);
  }

  return freezeState({
    ...state,
    status,
    activity: sameFences(state.fences, event.fences)
      ? state.activity
      : Object.freeze({ ...state.activity, fresh: false }),
    fences: Object.freeze({ ...event.fences }),
    lastDurableSequence: event.sequence,
    lastDurableEventId: event.eventId,
    lastDurableEventHash: event.eventHash,
    durableEventsBySequence: Object.freeze({
      ...state.durableEventsBySequence,
      [event.sequence]: Object.freeze({
        eventId: event.eventId,
        eventHash: event.eventHash,
      }),
    }),
    latestFacts: Object.freeze({
      ...state.latestFacts,
      [payload.kind]: payload,
    }),
    activeBranchId: event.branchId ?? activeCheckpoint?.branchId ?? null,
    activeCheckpoint,
    checkpoints,
    candidateIds,
    candidateSetHash,
    pendingInteraction,
    commands,
    conflicts,
    commitPermit,
    authoritativeCommit,
    rollback,
    allowedCommands,
    reviewArtifacts,
    outcome,
    ownedRootIds,
    steps,
  });
}

function sameFences(left: RunEventFencesV1, right: RunEventFencesV1): boolean {
  for (const key of Object.keys(left) as (keyof RunEventFencesV1)[]) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

export function reduceDesignRunPresence(
  state: DesignRunViewStateV2,
  presence: PresenceTickV1,
  lastPresenceOrdinalByConnection: Readonly<Record<string, number>>,
): DesignRunViewStateV2 {
  const previousOrdinal =
    lastPresenceOrdinalByConnection[presence.connectionId] ?? -1;
  const valid =
    presence.runId === state.runId &&
    presence.sequence === presence.observedRunSequence &&
    presence.observedRunSequence <= state.lastDurableSequence &&
    presence.presenceOrdinal > previousOrdinal &&
    sameFences(state.fences, presence.fences);

  if (!valid) {
    return freezeState({
      ...state,
      activity: Object.freeze({ ...state.activity, fresh: false }),
    });
  }

  return freezeState({
    ...state,
    activity: Object.freeze({
      fresh: true,
      connectionId: presence.connectionId,
      presenceOrdinal: presence.presenceOrdinal,
      observedRunSequence: presence.observedRunSequence,
      stage: presence.stage,
      progress: presence.progress,
      scope: presence.scope,
      emittedAt: presence.emittedAt,
    }),
  });
}

export function markDesignRunActivityStale(
  state: DesignRunViewStateV2,
): DesignRunViewStateV2 {
  if (!state.activity.fresh) return state;
  return freezeState({
    ...state,
    activity: Object.freeze({ ...state.activity, fresh: false }),
  });
}
