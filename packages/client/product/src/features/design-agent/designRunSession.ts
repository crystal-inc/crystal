import {
  CommandReceiptSchema,
  ResumableRunLocatorResultSchema,
  RunAcceptedSchema,
  RunCommandSchema,
  type CommandReceiptV1,
  type CommandRunInputV1,
  type RunAcceptedV1,
  type RunCommandV1,
  type StartRunInputV1,
} from '@repo/api-contracts';
import type { DesignRunDependenciesV2 } from './designRunDependencies';
import type {
  DesignRunConnectionStatusV2,
  DesignRunEventStreamV2,
} from './eventStream';
import {
  createDesignRunViewState,
  type DesignRunCheckpointViewV2,
  type DesignRunViewStateV2,
} from './designRunReducer';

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
  | Readonly<{ kind: 'APPROVE' }>
  | Readonly<{
      kind: 'APPROVE_WITH_LIMITS';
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
    }>;

export type DesignRunCommandBindingReasonV2 =
  | 'RUN_UNAVAILABLE'
  | 'CHECKPOINT_BINDING_UNAVAILABLE'
  | 'CANDIDATE_BINDING_UNAVAILABLE'
  | 'EVALUATION_BINDING_UNAVAILABLE'
  | 'APPROVAL_BINDING_UNAVAILABLE'
  | 'AUTHORITY_GRANT_UNAVAILABLE'
  | 'CONFLICT_BINDING_UNAVAILABLE'
  | 'AUTHORITATIVE_COMMIT_UNAVAILABLE';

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
        ...checkpointOnlyBinding(active!),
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
  let stream: DesignRunEventStreamV2 | null = null;
  let streamRun: Promise<void> | null = null;
  let retainedCheckpoint: Readonly<{
    checkpointId: string;
    checkpointHash: string;
    sequence: number;
  }> | null = null;
  let startRequestId: string | null = null;
  let startPromise: Promise<DesignRunSessionStateV2> | null = null;
  let restorePromise: Promise<DesignRunSessionStateV2> | null = null;

  const publish = (patch: Partial<DesignRunSessionStateV2>) => {
    state = Object.freeze({ ...state, ...patch });
    for (const listener of [...listeners]) listener();
  };

  const requireLive = () => {
    if (applicationController.signal.aborted) {
      throw new DesignRunSessionError('SESSION_DISPOSED');
    }
  };

  const projectForCurrentViews = async (): Promise<void> => {
    if (views.size === 0 || stream === null) return;
    publish({ viewReady: false });
    await dependencies.projection.reprojectLastGood(
      stream.getCursors().lastAppliedCheckpoint ?? retainedCheckpoint,
      applicationController.signal,
    );
    publish({ viewReady: true });
  };

  const attach = async (initialSnapshot: RunAcceptedV1['snapshot']) => {
    await dependencies.projection.reconcileSnapshot(
      initialSnapshot,
      applicationController.signal,
    );
    const viewState = createDesignRunViewState(initialSnapshot);
    retainedCheckpoint =
      initialSnapshot.activeCheckpoint === null
        ? null
        : Object.freeze({
            checkpointId: initialSnapshot.activeCheckpoint.checkpointId,
            checkpointHash: initialSnapshot.activeCheckpoint.checkpointHash,
            sequence:
              initialSnapshot.lastCheckpointSequence ??
              initialSnapshot.snapshotSequence,
          });
    publish({
      phase: viewState.outcome === null ? 'ACTIVE' : 'TERMINAL',
      requestId: initialSnapshot.requestId,
      runId: initialSnapshot.runId,
      viewState,
      connectionStatus: 'CONNECTING',
      failure: null,
    });
    stream = dependencies.createEventStream({
      gateway: dependencies.gateway,
      initialSnapshot,
      connectionId,
      onReplayableEvent: dependencies.projection.applyReplayableEvent,
      onSnapshot: dependencies.projection.reconcileSnapshot,
      onViewStateChange: (nextView) => {
        publish({
          viewState: nextView,
          phase: nextView.outcome === null ? 'ACTIVE' : 'TERMINAL',
        });
      },
      onConnectionStatus: (connectionStatus) => publish({ connectionStatus }),
    });
    streamRun = stream
      .run(applicationController.signal)
      .catch((error: unknown) => {
        if (applicationController.signal.aborted) return;
        publish({ phase: 'FAILED', failure: String(error) });
      });
    await projectForCurrentViews();
  };

  const sendStored = async (
    input: CommandRunInputV1,
  ): Promise<CommandReceiptV1> => {
    const commandId = input.command.commandId;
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
      const rawReceipt = await dependencies.gateway.command(
        input,
        applicationController.signal,
      );
      const receipt = CommandReceiptSchema.parse(rawReceipt);
      if (receipt.runId !== input.runId || receipt.commandId !== commandId) {
        throw new Error('COMMAND_RECEIPT_IDENTITY_MISMATCH');
      }
      publish({
        pendingCommandIds: Object.freeze(
          state.pendingCommandIds.filter((id) => id !== commandId),
        ),
        retryableCommandIds: Object.freeze(
          state.retryableCommandIds.filter((id) => id !== commandId),
        ),
        lastCommandReceipt: receipt,
      });
      dependencies.onCommandReceipt?.(receipt);
      return receipt;
    } catch (error) {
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
      if (startPromise !== null) {
        return startRequestId === request.requestId
          ? startPromise
          : Promise.reject(new DesignRunSessionError('RUN_ALREADY_ACTIVE'));
      }
      if (state.runId !== null) {
        return state.requestId === request.requestId
          ? Promise.resolve(state)
          : Promise.reject(new DesignRunSessionError('RUN_ALREADY_ACTIVE'));
      }
      startRequestId = request.requestId;
      publish({
        phase: 'CONNECTING',
        requestId: request.requestId,
        runId: null,
        connectionStatus: 'CONNECTING',
        failure: null,
      });
      startPromise = (async () => {
        try {
          const response = RunAcceptedSchema.parse(
            await dependencies.gateway.start(
              request,
              applicationController.signal,
            ),
          );
          if (
            response.requestId !== request.requestId ||
            response.snapshot.workspaceId !== scope.workspaceId ||
            response.snapshot.documentId !== scope.documentId
          ) {
            throw new DesignRunSessionError('REQUEST_SCOPE_MISMATCH');
          }
          await attach(response.snapshot);
          return state;
        } catch (error) {
          startPromise = null;
          startRequestId = null;
          publish({ phase: 'FAILED', failure: String(error) });
          throw error;
        }
      })();
      return startPromise;
    },
    restore() {
      requireLive();
      if (restorePromise !== null) return restorePromise;
      if (state.runId !== null) return Promise.resolve(state);
      publish({ phase: 'LOCATING', failure: null });
      restorePromise = (async () => {
        try {
          const result = ResumableRunLocatorResultSchema.parse(
            await dependencies.gateway.locateResumable(
              {
                schemaVersion: 1,
                workspaceId: scope.workspaceId,
                documentId: scope.documentId,
              },
              applicationController.signal,
            ),
          );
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
          await attach(result.record.snapshot);
          return state;
        } catch (error) {
          restorePromise = null;
          publish({ phase: 'FAILED', failure: String(error) });
          throw error;
        }
      })();
      return restorePromise;
    },
    commandAvailability(intent) {
      return availabilityFor(state, intent, dependencies);
    },
    async dispatchCommand(intent) {
      requireLive();
      const availability = availabilityFor(state, intent, dependencies);
      if (!availability.enabled) {
        throw new DesignRunCommandBindingError(availability.reason);
      }
      if (state.viewState === null || state.runId === null || stream === null) {
        throw new DesignRunCommandBindingError('RUN_UNAVAILABLE');
      }
      const commandId = dependencies.createCommandId();
      const command = await buildCommand(
        intent,
        commandId,
        state.viewState,
        stream,
        dependencies,
        connectionId,
      );
      const input: CommandRunInputV1 = Object.freeze({
        schemaVersion: 1,
        runId: state.runId,
        command,
      });
      commands.set(commandId, input);
      return sendStored(input);
    },
    retryCommand(commandId) {
      requireLive();
      const input = commands.get(commandId);
      if (input === undefined) {
        return Promise.reject(
          new DesignRunCommandDispatchError(commandId, 'COMMAND_NOT_FOUND'),
        );
      }
      return sendStored(input);
    },
    async acquireView(viewId) {
      requireLive();
      if (views.has(viewId)) {
        if (!state.viewReady) await projectForCurrentViews();
        return;
      }
      const wasEmpty = views.size === 0;
      views.add(viewId);
      publish({ viewCount: views.size, viewReady: false });
      if (wasEmpty) await projectForCurrentViews();
      else publish({ viewReady: true });
    },
    disposeView(viewId) {
      if (!views.delete(viewId)) return;
      if (views.size === 0) dependencies.projection.releaseViews();
      publish({ viewCount: views.size, viewReady: views.size > 0 });
    },
    async disposeApplication() {
      if (!applicationController.signal.aborted) {
        applicationController.abort(
          new DOMException('application disposed', 'AbortError'),
        );
      }
      if (views.size > 0) dependencies.projection.releaseViews();
      views.clear();
      await streamRun;
      publish({ phase: 'DISPOSED', viewCount: 0, viewReady: false });
      listeners.clear();
    },
  };
  return Object.freeze(session);
}

export function createDesignRunSessionRegistry(
  dependencies: DesignRunDependenciesV2,
): DesignRunSessionRegistryV2 {
  const sessions = new Map<string, DesignRunSessionV2>();
  const registry: DesignRunSessionRegistryV2 = {
    forDocument(scope) {
      const key = JSON.stringify([scope.workspaceId, scope.documentId]);
      const existing = sessions.get(key);
      if (existing !== undefined) return existing;
      const session = createSession(Object.freeze({ ...scope }), dependencies);
      sessions.set(key, session);
      return session;
    },
  };
  return Object.freeze(registry);
}
