import {
  CRYSTAL_RESUME_CHECKPOINT_BINDING,
  CommandReceiptSchema,
  ResumableRunLocatorResultSchema,
  RunAcceptedSchema,
  RunCommandSchema,
  RunSnapshotSchema,
  type CommandReceiptV1,
  type CommandRunInputV1,
  type RunAcceptedV1,
  type RunSnapshotV1,
  type RunCommandV1,
  type StartRunInputV1,
} from '@repo/api-contracts';
import { publishAgentStepLabel } from '@/features/editor/core/workspace/agentStepLabels';
import { orpcErrorCode } from '@/shared/api/orpcError';
import type { DesignRunDependenciesV2 } from './designRunDependencies';
import type {
  DesignRunConnectionStatusV2,
  DesignRunEventStreamV2,
} from '../transport/eventStream';
import {
  createDesignRunViewState,
  type DesignRunCheckpointViewV2,
  type DesignRunViewStateV2,
} from './designRunReducer';

/** Server answers that no run of this principal can reach the document. */
const LOCATOR_REFUSALS: ReadonlySet<string> = new Set([
  'DESIGN_RUN_AUTHENTICATION_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'UNAUTHORIZED',
]);

export type DesignRunDocumentScopeV2 = Readonly<{
  workspaceId: string;
  documentId: string;
}>;

export type DesignRunCommandIntentV2 =
  | Readonly<{ kind: 'STEER'; userText: string }>
  | Readonly<{ kind: 'PAUSE'; reason: string }>
  | Readonly<{ kind: 'RESUME' }>
  | Readonly<{ kind: 'CANCEL'; reason: string }>
  | Readonly<{ kind: 'RECONNECT' }>
  | Readonly<{ kind: 'TAKE_OVER' }>
  | Readonly<{
      kind: 'CANONICAL_DEPENDENCY_CHANGED';
      observedDocumentVersion: number;
      observedDocumentHash: string;
      changedDependencyIds: readonly string[];
    }>
  | Readonly<{ kind: 'SELECT_CANDIDATE'; candidateId: string }>
  | Readonly<{ kind: 'ACCEPT_ALL' }>
  | Readonly<{
      kind: 'ACCEPT_PARTIAL';
      acceptedOperationIds: readonly string[];
      acceptedPatchHash: string;
    }>
  | Readonly<{ kind: 'REJECT'; reason: string }>
  | Readonly<{
      kind: 'APPROVE';
      reviewedRequirementIds?: readonly string[];
      completeReviewHash?: string;
    }>
  | Readonly<{
      kind: 'APPROVE_WITH_LIMITS';
      reviewedRequirementIds?: readonly string[];
      completeReviewHash?: string;
      limitedTransactionHash: string;
      limits: Readonly<{
        allowedEntityIds: readonly string[];
        deniedOperationKinds: readonly (
          | 'INSERT'
          | 'UPDATE'
          | 'MOVE'
          | 'DELETE'
          | 'RESOURCE_WRITE'
        )[];
      }>;
    }>
  | Readonly<{ kind: 'REAUTHORIZE' }>
  | Readonly<{
      kind: 'RESOLVE_CONFLICT';
      resolution: 'USE_REBASED_CANDIDATE' | 'KEEP_CANONICAL' | 'ABANDON_RUN';
      rebasedCandidateId?: string;
      rebasedCandidateHash?: string;
    }>
  | Readonly<{
      kind: 'REQUEST_ROLLBACK';
      requestedEntityIds: readonly string[];
      reason: string;
    }>
  | Readonly<{ kind: 'GRANT_OWNERSHIP'; rootIds: readonly string[] }>;

export type DesignRunCommandBindingReasonV2 =
  | 'RUN_UNAVAILABLE'
  | 'CHECKPOINT_BINDING_UNAVAILABLE'
  | 'CANDIDATE_BINDING_UNAVAILABLE'
  | 'EVALUATION_BINDING_UNAVAILABLE'
  | 'APPROVAL_BINDING_UNAVAILABLE'
  | 'AUTHORITY_GRANT_UNAVAILABLE'
  | 'CONFLICT_BINDING_UNAVAILABLE'
  | 'AUTHORITATIVE_COMMIT_UNAVAILABLE'
  /** Only a crystal-authoring run owns page roots. */
  | 'CRYSTAL_AUTHORING_UNAVAILABLE'
  /** The run has ended, or is committing or reconciling, and writes no more. */
  | 'RUN_NOT_WRITING'
  /** The grant would take the run past the frames one run may own. */
  | 'OWNERSHIP_LIMIT_REACHED';

/** How many page roots one crystal run may own (the contract's `ownedRootIds` bound). */
export const MAX_RUN_OWNED_ROOTS = 256;

export type DesignRunCommandAvailabilityV2 =
  | Readonly<{ enabled: true; reason: null }>
  | Readonly<{ enabled: false; reason: DesignRunCommandBindingReasonV2 }>;

export type DesignRunSessionPhaseV2 =
  | 'IDLE'
  | 'LOCATING'
  | 'CONNECTING'
  | 'ACTIVE'
  | 'TERMINAL'
  | 'FAILED'
  | 'DISPOSED';

export type DesignRunSessionStateV2 = Readonly<{
  scope: DesignRunDocumentScopeV2;
  phase: DesignRunSessionPhaseV2;
  requestId: string | null;
  runId: string | null;
  viewState: DesignRunViewStateV2 | null;
  connectionStatus: DesignRunConnectionStatusV2 | null;
  pendingCommandIds: readonly string[];
  retryableCommandIds: readonly string[];
  lastCommandReceipt: CommandReceiptV1 | null;
  viewCount: number;
  viewReady: boolean;
  failure: string | null;
}>;

export class DesignRunSessionError extends Error {
  readonly code:
    | 'SESSION_DISPOSED'
    | 'RUN_ALREADY_ACTIVE'
    | 'REQUEST_SCOPE_MISMATCH'
    | 'LOCATOR_SCOPE_MISMATCH';

  constructor(code: DesignRunSessionError['code']) {
    super(code);
    this.name = 'DesignRunSessionError';
    this.code = code;
  }
}

export class DesignRunCommandBindingError extends Error {
  readonly code = 'COMMAND_BINDING_UNAVAILABLE';
  readonly reason: DesignRunCommandBindingReasonV2;

  constructor(reason: DesignRunCommandBindingReasonV2) {
    super(reason);
    this.name = 'DesignRunCommandBindingError';
    this.reason = reason;
  }
}

export class DesignRunCommandDispatchError extends Error {
  readonly code = 'COMMAND_DISPATCH_FAILED';
  readonly commandId: string;

  constructor(commandId: string, cause: unknown) {
    super('COMMAND_DISPATCH_FAILED', { cause });
    this.name = 'DesignRunCommandDispatchError';
    this.commandId = commandId;
  }
}

export interface DesignRunSessionV2 {
  getState(): DesignRunSessionStateV2;
  subscribe(listener: () => void): () => void;
  start(request: StartRunInputV1): Promise<DesignRunSessionStateV2>;
  restore(): Promise<DesignRunSessionStateV2>;
  commandAvailability(
    intent: DesignRunCommandIntentV2,
  ): DesignRunCommandAvailabilityV2;
  dispatchCommand(intent: DesignRunCommandIntentV2): Promise<CommandReceiptV1>;
  retryCommand(commandId: string): Promise<CommandReceiptV1>;
  acquireView(viewId: string): Promise<void>;
  disposeView(viewId: string): void;
  disposeApplication(): Promise<void>;
}

export interface DesignRunSessionRegistryV2 {
  disposeApplication(): Promise<void>;
  forDocument(scope: DesignRunDocumentScopeV2): DesignRunSessionV2;
}

const ENABLED: DesignRunCommandAvailabilityV2 = Object.freeze({
  enabled: true,
  reason: null,
});

const disabled = (
  reason: DesignRunCommandBindingReasonV2,
): DesignRunCommandAvailabilityV2 => Object.freeze({ enabled: false, reason });

function latestCheckpointFor(
  view: DesignRunViewStateV2,
  candidateId?: string,
): DesignRunCheckpointViewV2 | null {
  for (let index = view.checkpoints.length - 1; index >= 0; index -= 1) {
    const checkpoint = view.checkpoints[index];
    if (
      checkpoint !== undefined &&
      (candidateId === undefined || checkpoint.candidateId === candidateId)
    ) {
      return checkpoint;
    }
  }
  return null;
}

function availabilityFor(
  state: DesignRunSessionStateV2,
  intent: DesignRunCommandIntentV2,
  dependencies: DesignRunDependenciesV2,
): DesignRunCommandAvailabilityV2 {
  const view = state.viewState;
  if (state.runId === null || view === null) return disabled('RUN_UNAVAILABLE');

  switch (intent.kind) {
    case 'RESUME':
      // A crystal run writes straight into the document and has no checkpoint
      // to name; the server restarts its agent from the journal.
      if (view.authoring === 'crystal') return ENABLED;
      return view.activeCheckpoint === null
        ? disabled('CHECKPOINT_BINDING_UNAVAILABLE')
        : ENABLED;
    case 'TAKE_OVER':
    case 'ACCEPT_ALL':
    case 'ACCEPT_PARTIAL':
    case 'REJECT':
      return view.activeCheckpoint === null
        ? disabled('CHECKPOINT_BINDING_UNAVAILABLE')
        : ENABLED;
    case 'SELECT_CANDIDATE':
      if (latestCheckpointFor(view, intent.candidateId) === null) {
        return disabled('CANDIDATE_BINDING_UNAVAILABLE');
      }
      return view.fences.evaluationId === null ||
        view.fences.evaluationHash === null
        ? disabled('EVALUATION_BINDING_UNAVAILABLE')
        : ENABLED;
    case 'APPROVE':
    case 'APPROVE_WITH_LIMITS':
      if (view.activeCheckpoint === null) {
        return disabled('CHECKPOINT_BINDING_UNAVAILABLE');
      }
      if (view.pendingInteraction?.kind !== 'APPROVAL') {
        return disabled('APPROVAL_BINDING_UNAVAILABLE');
      }
      return dependencies.resolveApprovalGrantId(view) === null
        ? disabled('AUTHORITY_GRANT_UNAVAILABLE')
        : ENABLED;
    case 'REAUTHORIZE':
      return view.pendingInteraction?.kind === 'APPROVAL'
        ? ENABLED
        : disabled('APPROVAL_BINDING_UNAVAILABLE');
    case 'RESOLVE_CONFLICT':
      return view.fences.conflictId === null ||
        view.fences.conflictHash === null
        ? disabled('CONFLICT_BINDING_UNAVAILABLE')
        : ENABLED;
    case 'REQUEST_ROLLBACK':
      return view.authoritativeCommit === null
        ? disabled('AUTHORITATIVE_COMMIT_UNAVAILABLE')
        : ENABLED;
    case 'STEER':
    case 'PAUSE':
    case 'CANCEL':
    case 'RECONNECT':
    case 'CANONICAL_DEPENDENCY_CHANGED':
      return ENABLED;
    case 'GRANT_OWNERSHIP':
      if (view.authoring !== 'crystal')
        return disabled('CRYSTAL_AUTHORING_UNAVAILABLE');
      if (
        view.outcome !== null ||
        view.status === 'COMMITTING' ||
        view.status === 'RECONCILING'
      )
        return disabled('RUN_NOT_WRITING');
      // The server refuses the whole grant past the bound; say so before sending it.
      return new Set([...view.ownedRootIds, ...intent.rootIds]).size >
        MAX_RUN_OWNED_ROOTS
        ? disabled('OWNERSHIP_LIMIT_REACHED')
        : ENABLED;
    default:
      return assertNever(intent);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled design run command: ${JSON.stringify(value)}`);
}

function commandFence(view: DesignRunViewStateV2, commandId: string) {
  return {
    schemaVersion: 1 as const,
    commandId,
    runId: view.runId,
    expectedRunEpoch: view.fences.runEpoch,
    expectedIntentRevision: view.fences.intentRevision,
    expectedIntentRevisionId: view.fences.intentRevisionId,
    expectedIntentHash: view.fences.intentHash,
    expectedCancelEpoch: view.fences.cancelEpoch,
    expectedBaseDocumentVersion: view.fences.baseDocumentVersion,
    expectedBaseDocumentHash: view.fences.baseDocumentHash,
    expectedContextProfileHash: view.fences.contextProfileHash,
    expectedPolicyVersion: view.fences.policyVersion,
    expectedPolicyHash: view.fences.policyHash,
    expectedBranchVersion: view.fences.branchVersion,
    expectedLeaseGeneration: view.fences.leaseGeneration,
  };
}

function checkpointOnlyBinding(checkpoint: DesignRunCheckpointViewV2) {
  return {
    checkpointId: checkpoint.checkpointId,
    checkpointHash: checkpoint.checkpointHash,
  };
}

function checkpointBinding(checkpoint: DesignRunCheckpointViewV2) {
  return {
    ...checkpointOnlyBinding(checkpoint),
    candidateId: checkpoint.candidateId,
    candidateHash: checkpoint.candidateHash,
  };
}

async function buildCommand(
  intent: DesignRunCommandIntentV2,
  commandId: string,
  view: DesignRunViewStateV2,
  stream: DesignRunEventStreamV2,
  dependencies: DesignRunDependenciesV2,
  connectionId: string,
  signal: AbortSignal,
): Promise<RunCommandV1> {
  const common = commandFence(view, commandId);
  const active = view.activeCheckpoint;
  const approval =
    view.pendingInteraction?.kind === 'APPROVAL'
      ? view.pendingInteraction
      : null;

  let candidate: unknown;
  switch (intent.kind) {
    case 'STEER': {
      const identity = await dependencies.createSteeredIntentIdentity(
        intent.userText,
        view,
        signal,
      );
      candidate = {
        ...common,
        kind: intent.kind,
        userText: intent.userText,
        nextIntentRevisionId: identity.intentRevisionId,
        nextIntentHash: identity.intentHash,
      };
      break;
    }
    case 'PAUSE':
    case 'CANCEL':
      candidate = { ...common, ...intent };
      break;
    case 'RESUME':
      candidate = {
        ...common,
        kind: intent.kind,
        ...(view.authoring === 'crystal'
          ? CRYSTAL_RESUME_CHECKPOINT_BINDING
          : checkpointOnlyBinding(active!)),
      };
      break;
    case 'RECONNECT':
      candidate = {
        ...common,
        kind: intent.kind,
        connectionId,
        afterSequence: stream.getCursors().lastAcknowledgedRunSequence,
      };
      break;
    case 'TAKE_OVER':
      candidate = {
        ...common,
        kind: intent.kind,
        ...checkpointOnlyBinding(active!),
        connectionId,
      };
      break;
    case 'CANONICAL_DEPENDENCY_CHANGED':
      candidate = {
        ...common,
        ...intent,
        changedDependencyIds: [...intent.changedDependencyIds],
      };
      break;
    case 'SELECT_CANDIDATE': {
      const checkpoint = latestCheckpointFor(view, intent.candidateId)!;
      candidate = {
        ...common,
        kind: intent.kind,
        ...checkpointBinding(checkpoint),
        evaluationId: view.fences.evaluationId,
        evaluationHash: view.fences.evaluationHash,
      };
      break;
    }
    case 'ACCEPT_ALL':
      candidate = {
        ...common,
        kind: intent.kind,
        ...checkpointBinding(active!),
      };
      break;
    case 'ACCEPT_PARTIAL':
      candidate = {
        ...common,
        kind: intent.kind,
        ...checkpointBinding(active!),
        acceptedOperationIds: [...intent.acceptedOperationIds],
        acceptedPatchHash: intent.acceptedPatchHash,
      };
      break;
    case 'REJECT':
      candidate = {
        ...common,
        kind: intent.kind,
        ...checkpointBinding(active!),
        reason: intent.reason,
      };
      break;
    case 'APPROVE':
      candidate = {
        ...common,
        kind: intent.kind,
        ...checkpointBinding(active!),
        approvalId: approval!.approvalId,
        approvalHash: approval!.approvalHash,
        evaluationId: approval!.evaluationId,
        evaluationHash: approval!.evaluationHash,
        ...(intent.reviewedRequirementIds !== undefined
          ? { reviewedRequirementIds: [...intent.reviewedRequirementIds] }
          : {}),
        ...(intent.completeReviewHash !== undefined
          ? { completeReviewHash: intent.completeReviewHash }
          : {}),
        grantId: dependencies.resolveApprovalGrantId(view),
        transactionHash: approval!.transactionHash,
      };
      break;
    case 'APPROVE_WITH_LIMITS':
      candidate = {
        ...common,
        kind: intent.kind,
        ...checkpointBinding(active!),
        approvalId: approval!.approvalId,
        approvalHash: approval!.approvalHash,
        evaluationId: approval!.evaluationId,
        evaluationHash: approval!.evaluationHash,
        ...(intent.reviewedRequirementIds !== undefined
          ? { reviewedRequirementIds: [...intent.reviewedRequirementIds] }
          : {}),
        ...(intent.completeReviewHash !== undefined
          ? { completeReviewHash: intent.completeReviewHash }
          : {}),
        grantId: dependencies.resolveApprovalGrantId(view),
        previousTransactionHash: approval!.transactionHash,
        limitedTransactionHash: intent.limitedTransactionHash,
        limits: {
          allowedEntityIds: [...intent.limits.allowedEntityIds],
          deniedOperationKinds: [...intent.limits.deniedOperationKinds],
        },
      };
      break;
    case 'REAUTHORIZE':
      candidate = {
        ...common,
        kind: intent.kind,
        approvalId: approval!.approvalId,
        approvalHash: approval!.approvalHash,
        evaluationId: approval!.evaluationId,
        evaluationHash: approval!.evaluationHash,
        transactionHash: approval!.transactionHash,
      };
      break;
    case 'RESOLVE_CONFLICT':
      candidate = {
        ...common,
        ...intent,
        conflictId: view.fences.conflictId,
        conflictHash: view.fences.conflictHash,
      };
      break;
    case 'REQUEST_ROLLBACK':
      candidate = {
        ...common,
        kind: intent.kind,
        transactionId: view.authoritativeCommit!.transactionId,
        authoritativeCommitEventId:
          view.authoritativeCommit!.authoritativeCommitEventId,
        authoritativeCommitHash:
          view.authoritativeCommit!.authoritativeCommitHash,
        requestedEntityIds: [...intent.requestedEntityIds],
        reason: intent.reason,
      };
      break;
    case 'GRANT_OWNERSHIP':
      candidate = {
        ...common,
        kind: intent.kind,
        rootIds: [...intent.rootIds],
      };
      break;
    default:
      return assertNever(intent);
  }
  return RunCommandSchema.parse(candidate);
}

function createSession(
  scope: DesignRunDocumentScopeV2,
  dependencies: DesignRunDependenciesV2,
): DesignRunSessionV2 {
  let state: DesignRunSessionStateV2 = Object.freeze({
    scope: Object.freeze({ ...scope }),
    phase: 'IDLE',
    requestId: null,
    runId: null,
    viewState: null,
    connectionStatus: null,
    pendingCommandIds: Object.freeze([]),
    retryableCommandIds: Object.freeze([]),
    lastCommandReceipt: null,
    viewCount: 0,
    viewReady: false,
    failure: null,
  });
  const listeners = new Set<() => void>();
  const applicationController = new AbortController();
  const connectionId = dependencies.createConnectionId();
  const views = new Set<string>();
  const commands = new Map<string, CommandRunInputV1>();
  const dispatches = new Map<string, Promise<CommandReceiptV1>>();
  const receipts = new Map<string, CommandReceiptV1>();
  type Attachment = {
    controller: AbortController;
    signal: AbortSignal;
    stream: DesignRunEventStreamV2 | null;
    deliveryController: AbortController | null;
    delivery: Promise<void> | null;
    retainedCheckpoint: Readonly<{
      checkpointId: string;
      checkpointHash: string;
      sequence: number;
    }> | null;
  };
  let attachment: Attachment | null = null;
  let startRequestId: string | null = null;
  let startPromise: Promise<DesignRunSessionStateV2> | null = null;
  let restorePromise: Promise<DesignRunSessionStateV2> | null = null;
  let applicationMode: 'LIVE' | 'REVIEW' | null = null;
  let liveApplicationObserved = false;
  let terminalObserved = false;
  // The server refused the locator for a session that never requested a run.
  let locatorRefused = false;
  let releaseAutomaticGeometry: (() => void) | null = null;

  const reconcileAutomaticGeometry = () => {
    // Transport failure cannot prove that an admitted run stopped writing.
    // An unknown restored run stays protected until its mode or terminal truth arrives.
    // A server refusal is not a transport failure: no run of ours can write here.
    const suspended =
      !locatorRefused &&
      (liveApplicationObserved || applicationMode !== 'REVIEW') &&
      !terminalObserved &&
      state.phase !== 'IDLE' &&
      state.phase !== 'TERMINAL' &&
      state.phase !== 'DISPOSED' &&
      state.viewState?.outcome == null;
    if (suspended) {
      releaseAutomaticGeometry ??=
        dependencies.suspendAutomaticGeometry?.() ?? null;
    } else if (releaseAutomaticGeometry) {
      const release = releaseAutomaticGeometry;
      releaseAutomaticGeometry = null;
      release();
    }
  };
  const observeSnapshotMode = (snapshot: RunSnapshotV1) => {
    applicationMode = snapshot.applicationMode ?? applicationMode;
    liveApplicationObserved ||=
      snapshot.activeCheckpoint?.liveApplication != null;
    // Canonical terminal truth does not depend on successful canvas projection.
    terminalObserved ||= snapshot.outcome !== null;
    reconcileAutomaticGeometry();
  };

  const publish = (patch: Partial<DesignRunSessionStateV2>) => {
    if (applicationController.signal.aborted && patch.phase !== 'DISPOSED')
      return;
    state = Object.freeze({ ...state, ...patch });
    reconcileAutomaticGeometry();
    for (const listener of [...listeners]) listener();
  };
  const requireLive = () => {
    if (applicationController.signal.aborted)
      throw new DesignRunSessionError('SESSION_DISPOSED');
  };
  const current = (owner: Attachment) =>
    attachment === owner && !owner.signal.aborted;
  const requireOwner = (owner: Attachment) => {
    requireLive();
    if (!current(owner))
      throw new DesignRunCommandBindingError('RUN_UNAVAILABLE');
  };
  const beginAttachment = (): Attachment => {
    attachment?.controller.abort(
      new DOMException('run attachment replaced', 'AbortError'),
    );
    const controller = new AbortController();
    const owner: Attachment = {
      controller,
      signal: AbortSignal.any([
        applicationController.signal,
        controller.signal,
      ]),
      stream: null,
      deliveryController: null,
      delivery: null,
      retainedCheckpoint: null,
    };
    attachment = owner;
    liveApplicationObserved = false;
    terminalObserved = false;
    locatorRefused = false;
    commands.clear();
    dispatches.clear();
    receipts.clear();
    publish({
      runId: null,
      viewState: null,
      pendingCommandIds: Object.freeze([]),
      retryableCommandIds: Object.freeze([]),
      lastCommandReceipt: null,
      viewReady: false,
    });
    return owner;
  };

  const projectForCurrentViews = async (owner = attachment): Promise<void> => {
    if (views.size === 0 || owner?.stream == null) return;
    publish({ viewReady: false });
    await dependencies.projection.reprojectLastGood(
      owner.stream.getCursors().lastAppliedCheckpoint ??
        owner.retainedCheckpoint,
      owner.signal,
    );
    if (current(owner)) publish({ viewReady: views.size > 0 });
  };

  const runDelivery = (owner: Attachment): void => {
    if (!current(owner) || owner.stream === null || owner.delivery !== null)
      return;
    const controller = new AbortController();
    owner.deliveryController = controller;
    owner.delivery = owner.stream
      .run(AbortSignal.any([owner.signal, controller.signal]))
      .catch((error: unknown) => {
        if (current(owner))
          publish({ connectionStatus: 'FATAL', failure: String(error) });
      })
      .finally(() => {
        owner.delivery = null;
      });
  };

  const attach = async (
    owner: Attachment,
    initialSnapshot: RunAcceptedV1['snapshot'],
  ) => {
    requireOwner(owner);
    if (
      initialSnapshot.workspaceId !== scope.workspaceId ||
      initialSnapshot.documentId !== scope.documentId
    ) {
      throw new DesignRunSessionError('LOCATOR_SCOPE_MISMATCH');
    }
    observeSnapshotMode(initialSnapshot);
    await dependencies.projection.reconcileSnapshot(
      initialSnapshot,
      owner.signal,
    );
    requireOwner(owner);
    const viewState = createDesignRunViewState(initialSnapshot);
    owner.retainedCheckpoint =
      initialSnapshot.activeCheckpoint === null
        ? null
        : Object.freeze({
            checkpointId: initialSnapshot.activeCheckpoint.checkpointId,
            checkpointHash: initialSnapshot.activeCheckpoint.checkpointHash,
            sequence:
              initialSnapshot.lastCheckpointSequence ??
              initialSnapshot.snapshotSequence,
          });
    owner.stream = dependencies.createEventStream({
      gateway: dependencies.gateway,
      initialSnapshot,
      connectionId,
      onReplayableEvent: (event, nextState, signal) => {
        // The realtime client labels the undo entry of an agent-authored row
        // from here, so the label is published before anything else observes
        // the step.
        if (event.payload.kind === 'PATCH_APPLIED')
          publishAgentStepLabel(
            scope.documentId,
            event.payload.serverSequence,
            event.payload.label,
          );
        return dependencies.projection.applyReplayableEvent(
          event,
          nextState,
          signal,
        );
      },
      onSnapshot: async (snapshot, signal) => {
        if (current(owner)) observeSnapshotMode(snapshot);
        await dependencies.projection.reconcileSnapshot(snapshot, signal);
      },
      onViewStateChange: (view) => {
        if (current(owner)) {
          liveApplicationObserved ||=
            view.activeCheckpoint?.liveApplication != null;
          terminalObserved ||= view.outcome !== null;
          publish({
            viewState: view,
            phase: view.outcome === null ? 'ACTIVE' : 'TERMINAL',
          });
        }
      },
      onConnectionStatus: (connectionStatus) => {
        if (current(owner))
          publish({
            connectionStatus,
            failure:
              connectionStatus === 'FATAL'
                ? 'Event delivery disconnected. Reconnect to recover.'
                : null,
          });
      },
    });
    publish({
      phase: viewState.outcome === null ? 'ACTIVE' : 'TERMINAL',
      requestId: initialSnapshot.requestId,
      runId: initialSnapshot.runId,
      viewState,
      connectionStatus: 'CONNECTING',
      failure: null,
    });
    runDelivery(owner);
    await projectForCurrentViews(owner);
    requireOwner(owner);
  };

  const recoverDelivery = async (owner: Attachment) => {
    requireOwner(owner);
    owner.deliveryController?.abort(
      new DOMException('reconnecting delivery', 'AbortError'),
    );
    await owner.delivery;
    requireOwner(owner);
    publish({ connectionStatus: 'CONNECTING', failure: null });
    runDelivery(owner);
  };

  const sendStored = (
    input: CommandRunInputV1,
    owner: Attachment,
  ): Promise<CommandReceiptV1> => {
    const commandId = input.command.commandId;
    const pending = dispatches.get(commandId);
    if (pending !== undefined) return pending;
    requireOwner(owner);
    const sending = (async () => {
      publish({
        pendingCommandIds: Object.freeze([
          ...state.pendingCommandIds.filter((id) => id !== commandId),
          commandId,
        ]),
        retryableCommandIds: Object.freeze(
          state.retryableCommandIds.filter((id) => id !== commandId),
        ),
      });
      try {
        let receipt = receipts.get(commandId);
        if (receipt === undefined) {
          receipt = CommandReceiptSchema.parse(
            await dependencies.gateway.command(input, owner.signal),
          );
          if (receipt.runId !== input.runId || receipt.commandId !== commandId)
            throw new Error('COMMAND_RECEIPT_IDENTITY_MISMATCH');
          if (!current(owner)) return receipt;
          receipts.set(commandId, receipt);
          dependencies.onCommandReceipt?.(receipt);
        }
        if (!current(owner)) return receipt;
        publish({ lastCommandReceipt: receipt });
        if (receipt.accepted && input.command.kind === 'RECONNECT')
          await recoverDelivery(owner);
        if (receipt.accepted && receipt.linkedRunId !== null) {
          const linked = RunSnapshotSchema.parse(
            await dependencies.gateway.snapshot(
              { schemaVersion: 1, runId: receipt.linkedRunId },
              owner.signal,
            ),
          );
          requireOwner(owner);
          if (
            linked.runId !== receipt.linkedRunId ||
            linked.workspaceId !== scope.workspaceId ||
            linked.documentId !== scope.documentId
          ) {
            throw new Error('LINKED_RUN_IDENTITY_MISMATCH');
          }
          // Keep the accepted command available for delivery retry until the
          // linked snapshot has been verified/prepared for this document.
          await dependencies.projection.reconcileSnapshot(linked, owner.signal);
          requireOwner(owner);
          await attach(beginAttachment(), linked);
        }
        if (current(owner))
          publish({
            pendingCommandIds: Object.freeze(
              state.pendingCommandIds.filter((id) => id !== commandId),
            ),
            retryableCommandIds: Object.freeze(
              state.retryableCommandIds.filter((id) => id !== commandId),
            ),
          });
        return receipt;
      } catch (error) {
        if (current(owner))
          publish({
            pendingCommandIds: Object.freeze(
              state.pendingCommandIds.filter((id) => id !== commandId),
            ),
            retryableCommandIds: Object.freeze([
              ...state.retryableCommandIds.filter((id) => id !== commandId),
              commandId,
            ]),
          });
        throw new DesignRunCommandDispatchError(commandId, error);
      }
    })().finally(() => {
      if (dispatches.get(commandId) === sending) dispatches.delete(commandId);
    });
    dispatches.set(commandId, sending);
    return sending;
  };

  const session: DesignRunSessionV2 = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start(request) {
      requireLive();
      if (
        request.workspaceId !== scope.workspaceId ||
        request.documentId !== scope.documentId
      ) {
        return Promise.reject(
          new DesignRunSessionError('REQUEST_SCOPE_MISMATCH'),
        );
      }
      if (restorePromise !== null)
        return restorePromise.then(() => session.start(request));
      if (startPromise !== null)
        return startRequestId === request.requestId
          ? startPromise
          : Promise.reject(new DesignRunSessionError('RUN_ALREADY_ACTIVE'));
      if (
        state.phase === 'FAILED' &&
        state.runId === null &&
        !terminalObserved &&
        (liveApplicationObserved || applicationMode !== 'REVIEW')
      ) {
        // A lost admission response can leave the server writing. Locate that
        // run before a replacement request can change the document policy.
        return session.restore().then(() => session.start(request));
      }
      if (
        state.runId !== null &&
        (state.requestId === request.requestId || state.phase !== 'TERMINAL')
      ) {
        return state.requestId === request.requestId
          ? Promise.resolve(state)
          : Promise.reject(new DesignRunSessionError('RUN_ALREADY_ACTIVE'));
      }
      startRequestId = request.requestId;
      applicationMode = request.applicationMode ?? 'REVIEW';
      const owner = beginAttachment();
      publish({
        phase: 'CONNECTING',
        requestId: request.requestId,
        connectionStatus: 'CONNECTING',
        failure: null,
      });
      startPromise = (async () => {
        try {
          const raw = await dependencies.gateway.start(request, owner.signal);
          requireOwner(owner);
          const response = RunAcceptedSchema.parse(raw);
          if (
            response.requestId !== request.requestId ||
            response.snapshot.workspaceId !== scope.workspaceId ||
            response.snapshot.documentId !== scope.documentId
          )
            throw new DesignRunSessionError('REQUEST_SCOPE_MISMATCH');
          await attach(owner, response.snapshot);
          return state;
        } catch (error) {
          if (current(owner))
            publish({ phase: 'FAILED', failure: String(error) });
          throw error;
        } finally {
          startPromise = null;
          startRequestId = null;
        }
      })();
      return startPromise;
    },
    restore() {
      requireLive();
      if (startPromise !== null) return startPromise;
      if (restorePromise !== null) return restorePromise;
      if (state.runId !== null) {
        if (
          attachment?.stream &&
          (state.connectionStatus === 'FATAL' ||
            (state.connectionStatus === 'CLOSED' && state.phase !== 'TERMINAL'))
        ) {
          restorePromise = recoverDelivery(attachment)
            .then(() => state)
            .finally(() => {
              restorePromise = null;
            });
          return restorePromise;
        }
        return Promise.resolve(state);
      }
      applicationMode = null;
      const owner = beginAttachment();
      publish({ phase: 'LOCATING', failure: null });
      restorePromise = (async () => {
        try {
          const raw = await dependencies.gateway
            .locateResumable(
              {
                schemaVersion: 1,
                workspaceId: scope.workspaceId,
                documentId: scope.documentId,
              },
              owner.signal,
            )
            .catch((error: unknown) => {
              locatorRefused =
                state.requestId === null &&
                LOCATOR_REFUSALS.has(orpcErrorCode(error) ?? '');
              throw error;
            });
          requireOwner(owner);
          const result = ResumableRunLocatorResultSchema.parse(raw);
          if (result.kind === 'NONE') {
            publish({ phase: 'IDLE' });
            return state;
          }
          if (
            result.record.workspaceId !== scope.workspaceId ||
            result.record.documentId !== scope.documentId
          ) {
            throw new DesignRunSessionError('LOCATOR_SCOPE_MISMATCH');
          }
          await attach(owner, result.record.snapshot);
          return state;
        } catch (error) {
          if (current(owner))
            publish({ phase: 'FAILED', failure: String(error) });
          throw error;
        } finally {
          restorePromise = null;
        }
      })();
      return restorePromise;
    },
    commandAvailability(intent) {
      if (applicationController.signal.aborted)
        return disabled('RUN_UNAVAILABLE');
      return availabilityFor(state, intent, dependencies);
    },
    async dispatchCommand(intent) {
      requireLive();
      const availability = availabilityFor(state, intent, dependencies);
      if (!availability.enabled)
        throw new DesignRunCommandBindingError(availability.reason);
      const owner = attachment;
      const view = state.viewState;
      if (view === null || owner?.stream == null)
        throw new DesignRunCommandBindingError('RUN_UNAVAILABLE');
      const commandId = dependencies.createCommandId();
      publish({
        pendingCommandIds: Object.freeze([
          ...state.pendingCommandIds,
          commandId,
        ]),
      });
      try {
        let command = await buildCommand(
          intent,
          commandId,
          view,
          owner.stream,
          dependencies,
          connectionId,
          owner.controller.signal,
        );
        requireOwner(owner);
        const latest = state.viewState;
        if (
          latest === null ||
          Object.keys(view.fences).some(
            (key) =>
              view.fences[key as keyof typeof view.fences] !==
              latest.fences[key as keyof typeof view.fences],
          )
        ) {
          if (
            intent.kind !== 'CANCEL' ||
            latest === null ||
            latest.runId !== view.runId ||
            latest.outcome !== null
          ) {
            throw new DesignRunCommandBindingError('RUN_UNAVAILABLE');
          }
          // This command has not entered sendStored or the transport. Rebind
          // this same Stop intent synchronously; never recreate a sent command.
          command = RunCommandSchema.parse({
            ...commandFence(latest, commandId),
            ...intent,
          });
        }
        const input: CommandRunInputV1 = Object.freeze({
          schemaVersion: 1,
          runId: view.runId,
          command,
        });
        commands.set(commandId, input);
        return await sendStored(input, owner);
      } finally {
        if (current(owner))
          publish({
            pendingCommandIds: Object.freeze(
              state.pendingCommandIds.filter((id) => id !== commandId),
            ),
          });
      }
    },
    retryCommand(commandId) {
      requireLive();
      const input = commands.get(commandId);
      if (input === undefined || attachment === null)
        return Promise.reject(
          new DesignRunCommandDispatchError(commandId, 'COMMAND_NOT_FOUND'),
        );
      return sendStored(input, attachment);
    },
    async acquireView(viewId) {
      requireLive();
      views.add(viewId);
      publish({ viewCount: views.size });
      if (!state.viewReady) await projectForCurrentViews();
    },
    disposeView(viewId) {
      if (!views.delete(viewId)) return;
      if (views.size === 0) dependencies.projection.releaseViews();
      publish({
        viewCount: views.size,
        viewReady: views.size > 0 && state.viewReady,
      });
    },
    async disposeApplication() {
      const delivery = attachment?.delivery;
      applicationController.abort(
        new DOMException('application disposed', 'AbortError'),
      );
      if (views.size > 0) dependencies.projection.releaseViews();
      views.clear();
      publish({
        phase: 'DISPOSED',
        viewCount: 0,
        viewReady: false,
        pendingCommandIds: Object.freeze([]),
        retryableCommandIds: Object.freeze([]),
      });
      listeners.clear();
      await delivery;
    },
  };
  return Object.freeze(session);
}

export function createDesignRunSessionRegistry(
  dependencies:
    | DesignRunDependenciesV2
    | ((scope: DesignRunDocumentScopeV2) => DesignRunDependenciesV2),
): DesignRunSessionRegistryV2 {
  const sessions = new Map<string, DesignRunSessionV2>();
  const registry: DesignRunSessionRegistryV2 = {
    async disposeApplication() {
      const owned = [...sessions.values()];
      sessions.clear();
      await Promise.all(owned.map((session) => session.disposeApplication()));
    },
    forDocument(scope) {
      const key = JSON.stringify([scope.workspaceId, scope.documentId]);
      const existing = sessions.get(key);
      if (existing !== undefined) return existing;
      const session = createSession(
        Object.freeze({ ...scope }),
        typeof dependencies === 'function' ? dependencies(scope) : dependencies,
      );
      sessions.set(key, session);
      return session;
    },
  };
  return Object.freeze(registry);
}
