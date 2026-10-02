import {
  loadDesignRunDecisionScene,
  renderDesignRunDecisionScene,
  type DesignRunPreviewRendererV2,
} from '../review/decisionPreview';
import { createDesignRunComposer } from '../ui/designRunComposer';
import { useDesignAuthoringMode } from '../ui/designAuthoringMode';
import {
  loadDesignRunReviewArtifact,
  designRunReviewBindingMatches,
} from '../review/reviewArtifact';
import { designRunCanvasPresentationMatches } from '../ui/reviewArtifactState';
import type { DesignRunViewStateV2 } from './designRunReducer';
import { resolveOrpcErrorMessage } from '@/shared/api/orpcError';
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
} from '../checkpoints/canonicalHandoff';
import type { DesignRunCheckpointProjectionV2 } from '../checkpoints/checkpointProjection';
import type { DesignRunGatewayV2 } from '../transport/designRunGateway';
import {
  createDesignRunSessionRegistry,
  type DesignRunDocumentScopeV2,
  type DesignRunSessionRegistryV2,
  type DesignRunSessionV2,
} from './designRunSession';
import {
  createDesignRunDependencies,
  type DesignRunDependenciesV2,
} from './designRunDependencies';
import { buildRunRequest, type DesignRunRequestSnapshotV1 } from './runRequest';
import type {
  DesignRunProductRuntimeV2,
  DesignRunWorkspaceBindingV2,
  DesignRunWorkspaceUiSnapshotV2,
} from '../composition/DesignRunWorkspaceProvider';
import type {
  DesignRunCheckpointPresentationV2,
  DesignRunEvidenceItemV2,
  DesignRunReviewStateV2,
  DesignRunStartInputV2,
  DesignRunStartOptionsV2,
} from '../ui/types';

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
  logicalPageId?: string;
  requestedScope: RequestedDesignScopeV1;
  selectedEntityIds: readonly string[];
  /** The page roots the selection lives under, in page order. */
  ownedRootIds: readonly string[];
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
  forDocument(scope: DesignRunDocumentScopeV2): DesignRunCheckpointProjectionV2;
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
  | 'DOCUMENT_NOT_SYNCED'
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
  readonly observeCheckpoints?: (
    scope: DesignRunDocumentScopeV2,
    projection: DesignRunCheckpointProjectionV2,
    session: DesignRunSessionV2,
  ) => () => void;
  readonly gateway: DesignRunGatewayV2;
  readonly suspendAutomaticGeometry?: (
    scope: DesignRunDocumentScopeV2,
  ) => () => void;
  readonly renderPreview?: DesignRunPreviewRendererV2;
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
const NO_CHECKPOINT_PRESENTATION: DesignRunCheckpointPresentationV2 =
  Object.freeze({ status: 'NONE' as const });

function canonicalSyncStatus(
  session: DesignRunSessionV2,
  handedOffTransactionId: string | null,
): DesignRunWorkspaceUiSnapshotV2['canonicalSyncStatus'] {
  const commit = session.getState().viewState?.authoritativeCommit ?? null;
  if (commit === null) return 'UNKNOWN';
  // HANDED_OFF already verified the collaboration receipt and rendered revision.
  // Later edits advance the document; they cannot undo that observed delivery.
  // A replacement run, commit or document generation resets this marker.
  return handedOffTransactionId === commit.transactionId ? 'SYNCED' : 'SYNCING';
}

export function createDesignRunProductRuntime(
  input: DesignRunRuntimeInputV2,
): DesignRunProductRuntimeV2 {
  validateComposition(input);

  const verifiedApprovalReviews = new Map<
    string,
    Extract<DesignRunReviewStateV2, { status: 'READY' }>
  >();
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

  // A session receives its document's projection capability. View operations
  // cannot broadcast another document's checkpoint or release its overlay.
  const registry: DesignRunSessionRegistryV2 = createDesignRunSessionRegistry(
    (scope) =>
      createDesignRunDependencies({
        gateway: input.gateway,
        createConnectionId: input.createConnectionId,
        createCommandId: input.createCommandId,
        createSteeredIntentIdentity: input.createSteeredIntentIdentity,
        resolveApprovalGrantId: (view) => {
          const verified = verifiedApprovalReviews.get(scopeKey(scope));
          if (
            verified &&
            verified.artifactHash ===
              view.reviewArtifacts?.completeReviewRef?.artifactHash &&
            designRunReviewBindingMatches(verified.artifact.binding, view) &&
            view.pendingInteraction?.kind === 'APPROVAL' &&
            verified.artifact.review.approval?.approvalId ===
              view.pendingInteraction.approvalId &&
            verified.artifact.review.approval.approvalHash ===
              view.pendingInteraction.approvalHash
          ) {
            return (
              verified.artifact.review.approval.grantId ??
              input.resolveApprovalGrantId(view)
            );
          }
          return input.resolveApprovalGrantId(view);
        },
        projection: projectionFor(scope),
        suspendAutomaticGeometry: input.suspendAutomaticGeometry
          ? () => input.suspendAutomaticGeometry!(scope)
          : undefined,
      }),
  );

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
        const view = session.getState().viewState;
        if (
          view?.runId !== intent.runId ||
          Object.keys(intent.fences).some(
            (key) =>
              view.fences[key as keyof typeof intent.fences] !==
              intent.fences[key as keyof typeof intent.fences],
          )
        )
          return;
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
          handoffController?.signal ?? AbortSignal.abort(),
        );
        await projection.reconcileSnapshot(
          runSnapshot,
          handoffController?.signal ?? AbortSignal.abort(),
        );
      },
    });
    const listeners = new Set<() => void>();
    let startPolicy: RunStartPolicyV1 | null = null;
    let policyLoading = true;
    let policyFailure: string | null = null;
    let policyRequest: Promise<RunStartPolicyV1> | null = null;
    let handedOffTransactionId: string | null = null;
    let handoffIdentity: string | null = null;
    let handoffPending = false;
    let handoffFailed = false;
    let handoffController: AbortController | null = null;
    let reviewState: DesignRunReviewStateV2 = { status: 'UNAVAILABLE' };
    let previewState: import('../ui/types').DesignRunPreviewStateV2 = {
      status: 'UNAVAILABLE',
    };
    let reviewIdentity: string | null = null;
    let reviewController: AbortController | null = null;
    let snapshot: DesignRunWorkspaceUiSnapshotV2 = buildSnapshot();

    function evidenceState(): DesignRunWorkspaceUiSnapshotV2['evidence'] {
      const observed = input.evidence.getSnapshot(scope);
      return Object.freeze({
        selected: observed.selected,
        available: observed.available,
        onSelect: (evidenceId: string) =>
          input.evidence.select(scope, evidenceId),
        onRemove: (evidenceId: string) =>
          input.evidence.remove(scope, evidenceId),
      });
    }

    function startOptions(): DesignRunStartOptionsV2 | null {
      if (startPolicy === null) return NO_START_OPTIONS;
      return Object.freeze({
        policy: startPolicy,
        destinations: input.documentObserver.getSnapshot(scope).destinations,
      });
    }

    function startReadiness(): DesignRunWorkspaceUiSnapshotV2['startReadiness'] {
      if (policyLoading)
        return { status: 'LOADING', message: 'Connecting to AI…' };
      if (policyFailure !== null)
        return { status: 'POLICY_FAILED', message: policyFailure };
      const observedHead = head.getSnapshot();
      if (
        observedHead.connectivity !== 'online' ||
        observedHead.generation === null ||
        observedHead.stateHash === null ||
        observedHead.serverSequence === null
      ) {
        return {
          status: 'DOCUMENT_UNAVAILABLE',
          message:
            observedHead.connectivity === 'revoked'
              ? 'You no longer have access to this document. Reopen a document you can edit.'
              : observedHead.connectivity === 'failed'
                ? 'This document could not connect to the server. Reopen it to retry.'
                : 'Waiting for this document to sync with the server before AI can start.',
        };
      }
      return { status: 'READY', message: null };
    }

    /**
     * The checkpoint the canvas overlay currently carries, named by identity.
     * The projection retains the last GOOD checkpoint of the run it belongs to;
     * a retained checkpoint from another run is not this run's presentation.
     */
    function checkpointPresentation(
      view: DesignRunViewStateV2 | null,
    ): DesignRunCheckpointPresentationV2 {
      const projected = projection.getSnapshot();
      const blocked = projected.blockedCheckpoint;
      const good = projected.lastGoodCheckpoint;
      if (
        good !== null &&
        view !== null &&
        good.runId === view.runId &&
        projected.viewProjected
      ) {
        if (projected.presentationError)
          return Object.freeze({
            status: 'BLOCKED',
            runId: good.runId,
            checkpointId: good.checkpointId,
            checkpointHash: good.checkpointHash,
            candidateId: good.candidateId,
            candidateHash: good.candidateHash,
            errorCode: projected.presentationError,
          });
        return Object.freeze({
          status: good.stale ? ('STALE' as const) : ('PROJECTED' as const),
          nativePresented:
            projected.presentationProof?.runId === good.runId &&
            projected.presentationProof.checkpointHash === good.checkpointHash,
          bounds: projected.bounds,
          regionBounds: projected.regionBounds,
          activityTargets: projected.activityTargets,
          runId: good.runId,
          checkpointId: good.checkpointId,
          checkpointHash: good.checkpointHash,
          candidateId: good.candidateId,
          candidateHash: good.candidateHash,
        });
      }
      if (blocked !== null && view !== null && blocked.runId === view.runId) {
        return Object.freeze({
          status: 'BLOCKED' as const,
          runId: blocked.runId,
          checkpointId: blocked.checkpointId,
          checkpointHash: blocked.checkpointHash,
          candidateId: blocked.candidateId,
          candidateHash: blocked.candidateHash,
          errorCode: blocked.errorCode,
        });
      }
      return NO_CHECKPOINT_PRESENTATION;
    }

    function buildSnapshot(): DesignRunWorkspaceUiSnapshotV2 {
      const view = session.getState().viewState;
      return Object.freeze({
        startReadiness: startReadiness(),
        onRetryStartPolicy: () => {
          void refreshPolicy().catch(() => undefined);
        },
        allowedCommands: view?.allowedCommands ?? Object.freeze([]),
        evidence: evidenceState(),
        review:
          reviewState.status === 'READY' ? reviewState.artifact.review : null,
        reviewState,
        previewState,
        onPreviewPresented: (sceneHash: string) => {
          const view = session.getState().viewState;
          if (
            previewState.status !== 'READY' ||
            previewState.sceneArtifactHash !== sceneHash ||
            reviewState.status !== 'READY' ||
            !view ||
            !designRunReviewBindingMatches(
              reviewState.artifact.binding,
              view,
            ) ||
            previewState.reviewArtifactHash !== reviewState.artifactHash
          )
            return;
          previewState = { ...previewState, status: 'PRESENTED' };
          verifiedApprovalReviews.set(key, reviewState);
          publish();
        },
        onPreviewFailed: (sceneHash: string) => {
          if (
            (previewState.status === 'READY' ||
              previewState.status === 'PRESENTED') &&
            previewState.sceneArtifactHash === sceneHash
          ) {
            previewState = {
              status: 'FAILED',
              message:
                'The preview image could not be displayed. Please retry.',
            };
            verifiedApprovalReviews.delete(key);
            publish();
          }
        },
        onRetryReview: () => {
          observeReview(true);
          publish();
        },
        checkpointPresentation: checkpointPresentation(view),
        reviewArtifacts: view?.reviewArtifacts ?? null,
        canonicalSyncStatus: canonicalSyncStatus(
          session,
          handedOffTransactionId,
        ),
        startOptions: startOptions(),
      });
    }

    const publish = (): void => {
      const current = session.getState().viewState;
      if (
        reviewState.status === 'READY' &&
        current &&
        designRunReviewBindingMatches(reviewState.artifact.binding, current) &&
        designRunCanvasPresentationMatches(
          checkpointPresentation(current),
          reviewState,
          current,
        )
      ) {
        verifiedApprovalReviews.set(key, reviewState);
      } else if (previewState.status !== 'PRESENTED') {
        verifiedApprovalReviews.delete(key);
      }
      snapshot = buildSnapshot();
      for (const listener of [...listeners]) listener();
    };

    const refreshPolicy = (): Promise<RunStartPolicyV1> => {
      if (policyRequest !== null) return policyRequest;
      policyLoading = true;
      policyFailure = null;
      publish();
      policyRequest = input.gateway
        .readStartPolicy(
          {
            schemaVersion: 1,
            workspaceId: scope.workspaceId,
            documentId: scope.documentId,
          },
          new AbortController().signal,
        )
        .then((published) => {
          const changed =
            startPolicy !== null &&
            startPolicy.policyDefaultsHash !== published.policyDefaultsHash;
          startPolicy = published;
          if (changed)
            throw new DesignRunStartBlockedError('START_POLICY_CHANGED');
          return published;
        })
        .catch((error: unknown) => {
          if (
            error instanceof DesignRunStartBlockedError &&
            error.code === 'START_POLICY_CHANGED'
          )
            throw error;
          policyFailure = resolveOrpcErrorMessage(
            error,
            {
              DESIGN_RUN_AUTHENTICATION_REQUIRED:
                'AI cannot access this document. Sign in again, then check that the document is connected to the server and you have edit access.',
              FORBIDDEN:
                'AI cannot access this document on the server. Check your edit access.',
              NOT_FOUND: 'This document is not available on the server.',
              UNAUTHORIZED: 'Sign in again to connect to AI.',
              AUTH_REQUEST_FORBIDDEN:
                'Your session could not authorize the AI connection. Sign in again and retry.',
            },
            'Could not connect to AI. Check your connection and try again.',
          );
          startPolicy = null;
          throw error;
        })
        .finally(() => {
          policyLoading = false;
          policyRequest = null;
          publish();
        });
      return policyRequest;
    };

    /**
     * The canonical handoff is an INDEPENDENT observation: it waits for
     * collaboration to deliver the exact transaction, receipt hash and
     * workspace revision before the preview overlay is released.
     */
    const observeCanonicalHandoff = (): void => {
      const view = session.getState().viewState;
      const commit = view?.authoritativeCommit;
      const checkpoint = view?.activeCheckpoint;
      const generation = head.getSnapshot().generation;
      const logicalPageId =
        commit?.logicalPageId ??
        (reviewState.status === 'READY' &&
        reviewState.artifact.binding.runId === view?.runId &&
        reviewState.artifactHash ===
          view?.reviewArtifacts?.completeReviewRef?.artifactHash
          ? reviewState.artifact.review.preview?.logicalPageId
          : undefined);
      const identity =
        view && commit && checkpoint && generation !== null
          ? JSON.stringify([
              view.runId,
              commit.transactionId,
              commit.receiptHash,
              logicalPageId,
              checkpoint.checkpointId,
              checkpoint.checkpointHash,
              generation,
            ])
          : null;
      if (identity !== handoffIdentity) {
        handoffController?.abort(
          new DOMException('commit observation replaced', 'AbortError'),
        );
        handoffController = null;
        handoffIdentity = identity;
        handedOffTransactionId = null;
        handoffPending = false;
        handoffFailed = false;
      }
      if (
        identity === null ||
        !view ||
        !commit ||
        !checkpoint ||
        generation === null ||
        handoffPending ||
        handoffFailed ||
        handedOffTransactionId === commit.transactionId
      )
        return;
      const controller = new AbortController();
      handoffController = controller;
      handoffPending = true;
      void handoff
        .wait(
          {
            runId: view.runId,
            documentId: scope.documentId,
            documentGeneration: generation,
            ...(logicalPageId === undefined ? {} : { logicalPageId }),
            authoritativeCommit: commit,
            checkpointId: checkpoint.checkpointId,
            checkpointHash: checkpoint.checkpointHash,
            dependencyIds: Object.freeze([]),
            fences: view.fences,
          },
          controller.signal,
        )
        .then((result) => {
          if (handoffController !== controller || controller.signal.aborted)
            return;
          if (result.kind === 'HANDED_OFF')
            handedOffTransactionId = result.transactionId;
          if (result.kind === 'STALE_DEPENDENCY') handoffFailed = true;
          // COMMITTED_SYNCING remains a pending delivery. A later collaboration
          // or renderer observation retries the same immutable transaction.
        })
        .catch((error: unknown) => {
          if (handoffController !== controller || controller.signal.aborted)
            return;
          // An authority mismatch must stay visible; transient I/O can be retried
          // on the next document/renderer observation.
          handoffFailed =
            error instanceof Error && error.name === 'CanonicalHandoffError';
        })
        .finally(() => {
          if (handoffController !== controller || controller.signal.aborted)
            return;
          handoffPending = false;
          publish();
        });
    };

    function observeReview(force = false): void {
      const view = session.getState().viewState;
      const ref = view?.reviewArtifacts?.completeReviewRef;
      const approval = view?.pendingInteraction;
      const identity =
        view && ref && approval?.kind === 'APPROVAL'
          ? JSON.stringify([
              view.runId,
              ref.artifactId,
              ref.artifactHash,
              view.fences.candidateId,
              view.fences.candidateHash,
              approval.evaluationId,
              approval.evaluationHash,
              approval.transactionHash,
            ])
          : null;
      if (!force && identity === reviewIdentity) return;
      // Retain the actual proposal image while canonical delivery is pending.
      // It cannot authorize a command once the invitation binding has changed.
      if (
        !force &&
        identity === null &&
        view &&
        ref &&
        reviewState.status === 'READY' &&
        view.runId === reviewState.artifact.binding.runId &&
        ref.artifactHash === reviewState.artifactHash
      ) {
        reviewIdentity = null;
        verifiedApprovalReviews.delete(key);
        return;
      }
      reviewController?.abort();
      previewState = { status: 'UNAVAILABLE' };
      verifiedApprovalReviews.delete(key);
      reviewIdentity = identity;
      if (!identity || !view || !ref) {
        reviewState = { status: 'UNAVAILABLE' };
        return;
      }
      const controller = new AbortController();
      reviewController = controller;
      reviewState = { status: 'LOADING' };
      void loadDesignRunReviewArtifact(input.gateway, view, controller.signal)
        .then(async (artifact) => {
          const current = session.getState().viewState;
          if (controller.signal.aborted || reviewController !== controller)
            return;
          if (
            !current ||
            !designRunReviewBindingMatches(artifact.binding, current) ||
            current.reviewArtifacts?.completeReviewRef?.artifactHash !==
              ref.artifactHash
          )
            return;
          reviewState = {
            status: 'READY',
            artifact,
            artifactHash: ref.artifactHash,
          };
          previewState = { status: 'LOADING' };
          publish();
          try {
            const scene = await loadDesignRunDecisionScene(
              input.gateway,
              artifact,
              current,
              controller.signal,
            );
            const image = await (
              input.renderPreview ?? renderDesignRunDecisionScene
            )(scene, controller.signal);
            if (controller.signal.aborted || reviewController !== controller)
              return;
            previewState = {
              status: 'READY',
              reviewArtifactHash: ref.artifactHash,
              sceneArtifactHash:
                artifact.review.preview!.sceneSnapshotRef.artifactHash,
              image,
            };
          } catch (error) {
            if (controller.signal.aborted || reviewController !== controller)
              return;
            previewState = {
              status: 'FAILED',
              message:
                error instanceof Error
                  ? error.message
                  : 'The visual preview could not be rendered. Please retry.',
            };
          }
          publish();
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || reviewController !== controller)
            return;
          reviewState = {
            status: 'FAILED',
            message:
              error instanceof Error
                ? error.message
                : 'The review could not be loaded. Please retry.',
          };
          publish();
        });
    }

    const ownedSubscriptions: Array<() => void> = [];
    const stopObservations = input.observeCheckpoints?.(
      scope,
      projection,
      session,
    );
    if (stopObservations) ownedSubscriptions.push(stopObservations);
    const observeSession = (): void => {
      if (session.getState().phase === 'DISPOSED') {
        handoffController?.abort(
          new DOMException('document session disposed', 'AbortError'),
        );
        reviewController?.abort();
        for (const off of unsubscribe.splice(0)) off();
        listeners.clear();
        verifiedApprovalReviews.delete(key);
        for (const off of ownedSubscriptions.splice(0)) off();
        return;
      }
      observeCanonicalHandoff();
      observeReview();
      publish();
    };
    ownedSubscriptions.push(
      session.subscribe(observeSession),
      head.subscribe(observeSession),
      // The canvas presentation is a projection fact, not a session fact: the
      // overlay lands a frame after the event that published its checkpoint.
      projection.subscribe(publish),
    );
    const unsubscribeRenderer = handoff.subscribe?.(observeSession);
    if (unsubscribeRenderer) ownedSubscriptions.push(unsubscribeRenderer);
    observeSession();

    let unsubscribe: Array<() => void> = [];
    const attachSources = (): void => {
      unsubscribe = [
        input.evidence.subscribe(scope, publish),
        input.documentObserver.subscribe(scope, publish),
      ];
      snapshot = buildSnapshot();
    };

    // Read the server's start policy once per bound document. A failure leaves
    // `startOptions` null, which is what blocks start with a named reason.
    void refreshPolicy().catch(() => {
      publish();
    });

    const start = async (
      startInput: DesignRunStartInputV2,
    ): Promise<boolean> => {
      const authoringMode =
        startInput.authoringMode ?? useDesignAuthoringMode.getState().preferred;
      if (!input.authority.isAuthenticated()) {
        throw new DesignRunStartBlockedError('NOT_AUTHENTICATED');
      }
      const observation = input.documentObserver.getSnapshot(scope);
      if (
        observation.destinations.length === 0 ||
        (startInput.logicalPageId !== undefined &&
          observation.logicalPageId !== startInput.logicalPageId)
      ) {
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
      const latestObservation = input.documentObserver.getSnapshot(scope);
      if (
        latestObservation.logicalPageId !== observation.logicalPageId ||
        !latestObservation.destinations.some(
          (option) =>
            JSON.stringify(option.destination) ===
            JSON.stringify(startInput.destination),
        )
      ) {
        throw new DesignRunStartBlockedError('DESTINATION_REQUIRED');
      }
      // A retained hash does not prove connectivity survived the policy await.
      const currentHead = head.getSnapshot();
      if (currentHead.connectivity !== 'online') {
        throw new DesignRunStartBlockedError('DOCUMENT_NOT_SYNCED');
      }

      const request = buildRunRequest(
        {
          authoringMode,
          requestId: evidence.requestId,
          canvasInvocation: startInput.canvasInvocation,
          applicationMode: startInput.applicationMode,
          ...(startInput.authoring === 'crystal'
            ? {
                authoring: 'crystal' as const,
                ownedRootIds: observation.ownedRootIds,
              }
            : {}),
          workspaceId: scope.workspaceId,
          ...(observation.projectId === undefined
            ? {}
            : { projectId: observation.projectId }),
          documentId: scope.documentId,
          ...(observation.logicalPageId === undefined
            ? {}
            : { logicalPageId: observation.logicalPageId }),
          destination: startInput.destination,
          authoritativeHead:
            currentHead.generation === null ||
            currentHead.serverSequence === null ||
            currentHead.stateHash === null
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
          requestedDiversity:
            authoringMode === 'SINGLE' || authoringMode === 'ROOT'
              ? 'NONE'
              : startInput.requestedDiversity,
          explanationDepth: startInput.explanationDepth,
          ...(startInput.requestedModel === undefined
            ? {}
            : { requestedModel: startInput.requestedModel }),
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

    const composer = createDesignRunComposer({
      session,
      context: () => snapshot,
      start,
    });
    const binding: DesignRunWorkspaceBindingV2 = Object.freeze({
      composer,
      getSnapshot: () => snapshot,
      subscribe(listener: () => void) {
        if (listeners.size === 0) attachSources();
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
          if (listeners.size === 0) {
            for (const off of unsubscribe.splice(0)) off();
            // React can subscribe to this SAME binding again after cleanup.
            // Keep its identity cached and reattach sources on the next view.
          }
        };
      },
      start,
    });
    bindings.set(key, binding);
    return binding;
  };

  return Object.freeze({
    registry,
    bindDocument,
    async disposeApplication() {
      const closing = registry.disposeApplication();
      for (const projection of projections.values()) projection.dispose();
      projections.clear();
      bindings.clear();
      verifiedApprovalReviews.clear();
      await closing;
    },
  });
}
