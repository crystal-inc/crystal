import type { WorkspaceHeadStore } from '@/features/editor/core/workspace/workspaceHead';
import { workspaceHeadRegistry } from '@/features/editor/core/workspace/workspaceHeadRegistry';
import type {
  ClientCapabilitiesV1,
  GestureInputV1,
  ReferenceUseRequestV1,
  RequestEvidenceRefV1,
  RequestedDesignScopeV1,
  RunDestinationV1,
  RunStartPolicyV1,
  UserConstraintV1,
} from '@repo/api-contracts';
import type {
  CanonicalDependencyChangedIntentV2,
  CanonicalHandoffExpectedV2,
  CanonicalHandoffV2,
  CanonicalRunFenceStoreV2,
} from './canonicalHandoff';
import type { DesignRunCheckpointProjectionV2 } from './checkpointProjection';
import type { DesignRunGatewayV2 } from './designRunGateway';
import {
  createDesignRunSessionRegistry,
  type DesignRunDocumentScopeV2,
  type DesignRunSessionRegistryV2,
  type DesignRunSessionV2,
} from './designRunSession';
import {
  createDesignRunDependencies,
  type DesignRunDependenciesV2,
  type DesignRunProjectionLifecycleV2,
} from './designRunDependencies';
import {
  buildRunRequest,
  type DesignRunRequestSnapshotV1,
} from './runRequest';
import type {
  DesignRunProductRuntimeV2,
  DesignRunWorkspaceBindingV2,
  DesignRunWorkspaceUiSnapshotV2,
} from './DesignRunWorkspaceProvider';
import type {
  DesignRunEvidenceItemV2,
  DesignRunStartInputV2,
  DesignRunStartOptionsV2,
} from './ui/types';

/**
 * Whether an authenticated principal is present right now.
 *
 * The runtime never reads a token and never names a provider; it only asks
 * whether the application is signed in, because a design run started without a
 * principal is a run the server would refuse anyway and the surface should say
 * so before the request leaves.
 */
export interface DesignRunAuthorityV2 {
  isAuthenticated(): boolean;
}

/** One destination the OPEN document can actually accept, named for a user. */
export type DesignRunDestinationOptionV2 = Readonly<{
  optionId: string;
  label: string;
  destination: RunDestinationV1;
}>;

/**
 * Everything the open document can state about a start request.
 *
 * Each member is an observation of current state, never a default: an empty
 * gesture list means the user made no gesture, and an empty destination list
 * means this document can accept none, which blocks start rather than being
 * filled in.
 */
export type DesignRunDocumentObservationV2 = Readonly<{
  projectId?: string;
  requestedScope: RequestedDesignScopeV1;
  selectedEntityIds: readonly string[];
  gestureInputs: readonly GestureInputV1[];
  references: readonly ReferenceUseRequestV1[];
  protectedEntityIds: readonly string[];
  explicitConstraints: readonly UserConstraintV1[];
  destinations: readonly DesignRunDestinationOptionV2[];
}>;

export interface DesignRunDocumentObserverV2 {
  getSnapshot(scope: DesignRunDocumentScopeV2): DesignRunDocumentObservationV2;
  subscribe(scope: DesignRunDocumentScopeV2, listener: () => void): () => void;
}

/**
 * The evidence already uploaded against the PENDING request.
 *
 * It owns the pending request identity because an upload is owner-scoped to a
 * request and happens before the run exists. The runtime therefore takes the
 * request id from here rather than minting a second one the evidence would not
 * belong to.
 */
export type DesignRunEvidenceObservationV2 = Readonly<{
  requestId: string;
  selected: readonly DesignRunEvidenceItemV2[];
  available: readonly DesignRunEvidenceItemV2[];
  refs: readonly RequestEvidenceRefV1[];
}>;

export interface DesignRunEvidenceSourceV2 {
  getSnapshot(scope: DesignRunDocumentScopeV2): DesignRunEvidenceObservationV2;
  subscribe(scope: DesignRunDocumentScopeV2, listener: () => void): () => void;
  select(scope: DesignRunDocumentScopeV2, evidenceId: string): void;
  remove(scope: DesignRunDocumentScopeV2, evidenceId: string): void;
  /** Called only after the server accepted a run built from this evidence. */
  rotateRequest(scope: DesignRunDocumentScopeV2): void;
}

export interface DesignRunWorkspaceHeadSourceV2 {
  forDocument(scope: DesignRunDocumentScopeV2): WorkspaceHeadStore;
}

/**
 * The head source a host composes when collaboration is the head's publisher.
 *
 * The store it hands back reports NO head until the realtime provider opens the
 * document, which is what makes a start before that fail closed instead of
 * proceeding against an assumed head.
 */
export function createRegistryWorkspaceHeadSource(): DesignRunWorkspaceHeadSourceV2 {
  return Object.freeze({
    forDocument: (scope: DesignRunDocumentScopeV2) =>
      workspaceHeadRegistry.storeFor(scope.documentId),
  });
}

export interface DesignRunCheckpointProjectionSourceV2 {
  forDocument(
    scope: DesignRunDocumentScopeV2,
  ): DesignRunCheckpointProjectionV2;
}

/**
 * Everything the RUNTIME already owns and the handoff needs.
 *
 * The split is deliberate: wiring the overlay, the run fences and the command
 * that reports a changed dependency belongs to the runtime, while observing
 * that the platform actually presents the committed document belongs to the
 * host. A host handed the wiring could quietly answer its own question.
 */
export type DesignRunCanonicalHandoffContextV2 = Readonly<{
  workspaceHead: WorkspaceHeadStore;
  runFences: CanonicalRunFenceStoreV2;
  overlay: Readonly<{
    markLastGoodStale(): void;
    clearAfterCanonicalHandoff(
      expected: Readonly<{
        runId: string;
        checkpointId: string;
        checkpointHash: string;
      }>,
    ): boolean;
  }>;
  sendCanonicalDependencyChanged(
    intent: CanonicalDependencyChangedIntentV2,
  ): Promise<void>;
  reconcile(expected: CanonicalHandoffExpectedV2): Promise<void>;
}>;

export interface DesignRunCanonicalHandoffSourceV2 {
  forDocument(
    scope: DesignRunDocumentScopeV2,
    context: DesignRunCanonicalHandoffContextV2,
  ): CanonicalHandoffV2;
}

export type DesignRunRuntimeCompositionErrorCode =
  | 'GATEWAY_MISSING'
  | 'AUTHORITY_MISSING'
  | 'WORKSPACE_HEAD_MISSING'
  | 'CHECKPOINT_PROJECTION_MISSING'
  | 'CANONICAL_HANDOFF_MISSING'
  | 'DOCUMENT_OBSERVER_MISSING'
  | 'EVIDENCE_SOURCE_MISSING'
  | 'CLIENT_CAPABILITIES_MISSING'
  | 'IDENTITY_FACTORY_MISSING';

export class DesignRunRuntimeCompositionError extends Error {
  readonly code: DesignRunRuntimeCompositionErrorCode;

  constructor(code: DesignRunRuntimeCompositionErrorCode) {
    super(code);
    this.name = 'DesignRunRuntimeCompositionError';
    this.code = code;
  }
}

export type DesignRunStartErrorCode =
  | 'NOT_AUTHENTICATED'
  | 'START_POLICY_UNAVAILABLE'
  | 'START_POLICY_CHANGED'
  | 'DESTINATION_REQUIRED'
  | 'EVIDENCE_NOT_READY';

/**
 * A fence bundle was asked for while no run is observed.
 *
 * Distinct from a start blocker: nothing is being started, an observer simply
 * asked a question that has no answer yet.
 */
export class DesignRunObservationError extends Error {
  readonly code = 'RUN_FENCES_UNAVAILABLE' as const;

  constructor() {
    super('RUN_FENCES_UNAVAILABLE');
    this.name = 'DesignRunObservationError';
  }
}

export class DesignRunStartBlockedError extends Error {
  readonly code: DesignRunStartErrorCode;

  constructor(code: DesignRunStartErrorCode) {
    super(code);
    this.name = 'DesignRunStartBlockedError';
    this.code = code;
  }
}

export interface DesignRunRuntimeInputV2 {
  readonly gateway: DesignRunGatewayV2;
  readonly authority: DesignRunAuthorityV2;
  readonly workspaceHead: DesignRunWorkspaceHeadSourceV2;
  readonly checkpointProjection: DesignRunCheckpointProjectionSourceV2;
  readonly canonicalHandoff: DesignRunCanonicalHandoffSourceV2;
  readonly documentObserver: DesignRunDocumentObserverV2;
  readonly evidence: DesignRunEvidenceSourceV2;
  readonly clientCapabilities: ClientCapabilitiesV1;
  readonly createRequestId: () => string;
  readonly createConnectionId: () => string;
  readonly createCommandId: () => string;
  readonly createSteeredIntentIdentity: DesignRunDependenciesV2['createSteeredIntentIdentity'];
  readonly resolveApprovalGrantId: DesignRunDependenciesV2['resolveApprovalGrantId'];
}

function requirePresent<Key extends keyof DesignRunRuntimeInputV2>(
  input: DesignRunRuntimeInputV2,
  key: Key,
  code: DesignRunRuntimeCompositionErrorCode,
): void {
  const value = input[key];
  if (value === undefined || value === null) {
    throw new DesignRunRuntimeCompositionError(code);
  }
}

function validateComposition(input: DesignRunRuntimeInputV2): void {
  requirePresent(input, 'gateway', 'GATEWAY_MISSING');
  requirePresent(input, 'authority', 'AUTHORITY_MISSING');
  requirePresent(input, 'workspaceHead', 'WORKSPACE_HEAD_MISSING');
  requirePresent(
    input,
    'checkpointProjection',
    'CHECKPOINT_PROJECTION_MISSING',
  );
  requirePresent(input, 'canonicalHandoff', 'CANONICAL_HANDOFF_MISSING');
  requirePresent(input, 'documentObserver', 'DOCUMENT_OBSERVER_MISSING');
  requirePresent(input, 'evidence', 'EVIDENCE_SOURCE_MISSING');
  requirePresent(input, 'clientCapabilities', 'CLIENT_CAPABILITIES_MISSING');
  for (const key of [
    'createRequestId',
    'createConnectionId',
    'createCommandId',
    'createSteeredIntentIdentity',
    'resolveApprovalGrantId',
  ] as const) {
    if (typeof input[key] !== 'function') {
      throw new DesignRunRuntimeCompositionError('IDENTITY_FACTORY_MISSING');
    }
  }
}

const NO_START_OPTIONS: DesignRunStartOptionsV2 | null = null;

function canonicalSyncStatus(
  head: WorkspaceHeadStore,
  session: DesignRunSessionV2,
): DesignRunWorkspaceUiSnapshotV2['canonicalSyncStatus'] {
  const commit = session.getState().viewState?.authoritativeCommit ?? null;
  if (commit === null) return 'UNKNOWN';
  const observed = head.getSnapshot();
  // A control-plane copy of the commit is not an observation of it. Only the
  // collaboration head this client actually received can report SYNCED.
  return observed.serverSequence === commit.canonicalDocumentVersion &&
    observed.stateHash === commit.canonicalDocumentHash
    ? 'SYNCED'
    : 'SYNCING';
}

export function createDesignRunProductRuntime(
  input: DesignRunRuntimeInputV2,
): DesignRunProductRuntimeV2 {
  validateComposition(input);

  const projections = new Map<string, DesignRunCheckpointProjectionV2>();
  const scopeKey = (scope: DesignRunDocumentScopeV2): string =>
    JSON.stringify([scope.workspaceId, scope.documentId]);
  const projectionFor = (
    scope: DesignRunDocumentScopeV2,
  ): DesignRunCheckpointProjectionV2 => {
    const key = scopeKey(scope);
    const existing = projections.get(key);
    if (existing !== undefined) return existing;
    const created = input.checkpointProjection.forDocument(scope);
    projections.set(key, created);
    return created;
  };

  const lifecycle: DesignRunProjectionLifecycleV2 = Object.freeze({
    applyReplayableEvent: (event, nextState, signal) =>
      projectionFor({
        workspaceId: nextState.workspaceId,
        documentId: nextState.documentId,
      }).applyReplayableEvent(event, nextState, signal),
    reconcileSnapshot: (runSnapshot, signal) =>
      projectionFor({
        workspaceId: runSnapshot.workspaceId,
        documentId: runSnapshot.documentId,
      }).reconcileSnapshot(runSnapshot, signal),
    reprojectLastGood: async (checkpoint, signal) => {
      for (const projection of projections.values()) {
        await projection.reprojectLastGood(checkpoint, signal);
      }
    },
    releaseViews: () => {
      for (const projection of projections.values()) {
        projection.releaseViews();
      }
    },
  } satisfies DesignRunProjectionLifecycleV2);

  const dependencies: DesignRunDependenciesV2 = createDesignRunDependencies({
    gateway: input.gateway,
    createConnectionId: input.createConnectionId,
    createCommandId: input.createCommandId,
    createSteeredIntentIdentity: input.createSteeredIntentIdentity,
    resolveApprovalGrantId: input.resolveApprovalGrantId,
    projection: lifecycle,
  });

  const registry: DesignRunSessionRegistryV2 =
    createDesignRunSessionRegistry(dependencies);

  const bindings = new Map<string, DesignRunWorkspaceBindingV2>();

  const bindDocument = (
    scope: DesignRunDocumentScopeV2,
    session: DesignRunSessionV2,
  ): DesignRunWorkspaceBindingV2 => {
    const key = scopeKey(scope);
    const existing = bindings.get(key);
    if (existing !== undefined) return existing;

    const head = input.workspaceHead.forDocument(scope);
    const projection = projectionFor(scope);
    const runFences: CanonicalRunFenceStoreV2 = Object.freeze({
      getSnapshot: () => {
        const view = session.getState().viewState;
        if (view === null) throw new DesignRunObservationError();
        return view.fences;
      },
      subscribe: (listener: () => void) => session.subscribe(listener),
    });
    const handoff = input.canonicalHandoff.forDocument(scope, {
      workspaceHead: head,
      runFences,
      overlay: {
        markLastGoodStale: () => projection.markLastGoodStale(),
        clearAfterCanonicalHandoff: (expected) =>
          projection.clearAfterCanonicalHandoff(expected),
      },
      sendCanonicalDependencyChanged: async (intent) => {
        await session.dispatchCommand({
          kind: 'CANONICAL_DEPENDENCY_CHANGED',
          observedDocumentVersion: intent.observedDocumentVersion,
          observedDocumentHash: intent.observedDocumentHash,
          changedDependencyIds: intent.changedDependencyIds,
        });
      },
      reconcile: async (expected) => {
        const runSnapshot = await input.gateway.snapshot(
          { schemaVersion: 1, runId: expected.runId },
          new AbortController().signal,
        );
        await projection.reconcileSnapshot(
          runSnapshot,
          new AbortController().signal,
        );
      },
    });
    const listeners = new Set<() => void>();
    let startPolicy: RunStartPolicyV1 | null = null;
    let snapshot: DesignRunWorkspaceUiSnapshotV2 = buildSnapshot();
    let handedOffTransactionId: string | null = null;

    function evidenceState(): DesignRunWorkspaceUiSnapshotV2['evidence'] {
      const observed = input.evidence.getSnapshot(scope);
      return Object.freeze({
        selected: observed.selected,
        available: observed.available,
        onSelect: (evidenceId: string) => input.evidence.select(scope, evidenceId),
        onRemove: (evidenceId: string) => input.evidence.remove(scope, evidenceId),
      });
    }

    function startOptions(): DesignRunStartOptionsV2 | null {
      if (startPolicy === null) return NO_START_OPTIONS;
      return Object.freeze({
        policy: startPolicy,
        destinations: input.documentObserver.getSnapshot(scope).destinations,
      });
    }

    function buildSnapshot(): DesignRunWorkspaceUiSnapshotV2 {
      const view = session.getState().viewState;
      return Object.freeze({
        allowedCommands: view?.allowedCommands ?? Object.freeze([]),
        evidence: evidenceState(),
        // Materialized review bodies are fetched through `readRunArtifact`;
        // until one is, the surface shows the server's own refs and calls
        // every unfetched fact UNKNOWN rather than inventing a body.
        review: null,
        reviewArtifacts: view?.reviewArtifacts ?? null,
        canonicalSyncStatus: canonicalSyncStatus(head, session),
        startOptions: startOptions(),
      });
    }

    const publish = (): void => {
      snapshot = buildSnapshot();
      for (const listener of [...listeners]) listener();
    };

    const refreshPolicy = async (): Promise<RunStartPolicyV1> => {
      const published = await input.gateway.readStartPolicy(
        {
          schemaVersion: 1,
          workspaceId: scope.workspaceId,
          documentId: scope.documentId,
        },
        new AbortController().signal,
      );
      const changed =
        startPolicy !== null &&
        startPolicy.policyDefaultsHash !== published.policyDefaultsHash;
      startPolicy = published;
      publish();
      if (changed) {
        throw new DesignRunStartBlockedError('START_POLICY_CHANGED');
      }
      return published;
    };

    /**
     * The canonical handoff is an INDEPENDENT observation: it waits for
     * collaboration to deliver the exact transaction, receipt hash and
     * workspace revision before the preview overlay is released.
     */
    const observeCanonicalHandoff = (): void => {
      const view = session.getState().viewState;
      if (view === null) return;
      const commit = view.authoritativeCommit;
      const checkpoint = view.activeCheckpoint;
      if (commit === null || checkpoint === null) return;
      if (handedOffTransactionId === commit.transactionId) return;
      handedOffTransactionId = commit.transactionId;
      void handoff
        .wait(
          {
            runId: view.runId,
            documentId: scope.documentId,
            documentGeneration: head.getSnapshot().generation ?? 0,
            authoritativeCommit: commit,
            checkpointId: checkpoint.checkpointId,
            checkpointHash: checkpoint.checkpointHash,
            dependencyIds: Object.freeze([]),
            fences: view.fences,
          },
          new AbortController().signal,
        )
        .catch(() => {
          // A rejected wait is a typed authority failure — a receipt that does
          // not match, an overlay that is no longer this checkpoint's. Retrying
          // it cannot change the answer, so the transaction stays marked and
          // the surface keeps reporting SYNCING rather than looping.
        })
        .finally(publish);
    };

    const unsubscribe = [
      session.subscribe(() => {
        publish();
        observeCanonicalHandoff();
      }),
      head.subscribe(publish),
      input.evidence.subscribe(scope, publish),
      input.documentObserver.subscribe(scope, publish),
    ];

    // Read the server's start policy once per bound document. A failure leaves
    // `startOptions` null, which is what blocks start with a named reason.
    void refreshPolicy().catch(() => {
      publish();
    });

    const start = async (
      startInput: DesignRunStartInputV2,
    ): Promise<boolean> => {
      if (!input.authority.isAuthenticated()) {
        throw new DesignRunStartBlockedError('NOT_AUTHENTICATED');
      }
      const observation = input.documentObserver.getSnapshot(scope);
      if (observation.destinations.length === 0) {
        throw new DesignRunStartBlockedError('DESTINATION_REQUIRED');
      }
      const evidence = input.evidence.getSnapshot(scope);
      const selectedIds = new Set(startInput.evidenceIds);
      if (
        evidence.selected.some(
          (item) => selectedIds.has(item.evidenceId) && item.status !== 'READY',
        )
      ) {
        throw new DesignRunStartBlockedError('EVIDENCE_NOT_READY');
      }
      // Re-read the policy immediately before assembling: a request built
      // against a policy the deployment has since replaced is refused here
      // rather than being sent and rejected.
      const policy = await refreshPolicy();

      const request = buildRunRequest(
        {
          requestId: evidence.requestId,
          workspaceId: scope.workspaceId,
          ...(observation.projectId === undefined
            ? {}
            : { projectId: observation.projectId }),
          documentId: scope.documentId,
          destination: startInput.destination,
          authoritativeHead: head.getSnapshot().stateHash === null
            ? null
            : head.requireAuthoritativeHead(),
          requestedScope: observation.requestedScope,
          selectedEntityIds: observation.selectedEntityIds,
          gestureInputs: observation.gestureInputs,
          attachments: evidence.refs.filter((ref) =>
            selectedIds.has(ref.evidenceId),
          ),
          references: observation.references,
          protectedEntityIds: observation.protectedEntityIds,
          explicitConstraints: observation.explicitConstraints,
          autonomy: startInput.autonomy,
          latencyPriority: startInput.latencyPriority,
          requestedDiversity: startInput.requestedDiversity,
          explanationDepth: startInput.explanationDepth,
          startPolicy: policy,
          clientCapabilities: input.clientCapabilities,
        } satisfies DesignRunRequestSnapshotV1,
        startInput.prompt,
      );

      await session.start(request);
      input.evidence.rotateRequest(scope);
      publish();
      return true;
    };

    const binding: DesignRunWorkspaceBindingV2 = Object.freeze({
      getSnapshot: () => snapshot,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
          if (listeners.size === 0) {
            for (const off of unsubscribe) off();
            bindings.delete(key);
          }
        };
      },
      start,
    });
    bindings.set(key, binding);
    return binding;
  };

  return Object.freeze({ registry, bindDocument });
}
