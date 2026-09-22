import { startCheckpointObservationClient } from '../checkpoints/checkpointObservationClient';
import { createCheckpointPresentationPort } from '../checkpoints/presentedCheckpoint';
import {
  createCanonicalHandoff,
  type CanonicalHandoffV2,
  type CanonicalRendererStoreV2,
} from '../checkpoints/canonicalHandoff';
import { createCheckpointArtifactPreparer } from '../checkpoints/checkpointArtifact';
import {
  createGatewayCheckpointResourcePreparer,
  createLeasedResourceDependencyVerifier,
} from '../checkpoints/checkpointResources';
import {
  createCheckpointProjection,
  createCurrentLocalSceneProjectionTarget,
  createDocumentCheckpointProjectionTarget,
  type DesignRunProjectionTargetSourceV2,
} from '../checkpoints/checkpointProjection';
import {
  createDesignRunGateway,
  type DesignRunGatewayV2,
} from '../transport/designRunGateway';
import {
  createDesignRunProductRuntime,
  createRegistryWorkspaceHeadSource,
  type DesignRunAuthorityV2,
  type DesignRunCanonicalHandoffContextV2,
  type DesignRunDestinationOptionV2,
  type DesignRunDocumentObserverV2,
  type DesignRunEvidenceSourceV2,
} from '../runtime/designRunRuntime';
import type { DesignRunProductRuntimeV2 } from './DesignRunWorkspaceProvider';
import {
  createEditorDocumentObserver,
  createNoEvidenceAttachmentSource,
} from './editorDocumentObserver';
import { createPresentedCanonicalRenderer } from '../checkpoints/presentedCanonicalRenderer';
import { suspendAutomaticGeometry } from '@/features/editor/core/engine/automaticGeometryPolicy';

/**
 * The renderer capability this product can project a checkpoint for.
 *
 * It is a fact about the scene schema, not a guess: the checkpoint's manifest
 * names the capability its artifact was built for, and a checkpoint built for
 * another one is refused rather than approximated. Both hosts draw the same
 * native scene snapshot, so both state the same capability.
 */
export const DESIGN_AGENT_RENDERER_CAPABILITY_ID = 'native-scene-v4';

const CANONICAL_HANDOFF_TIMEOUT_MS = 30_000;

/** Whether the application currently holds an authenticated session. */
export interface DesignAgentAuthSessionProbe {
  getSnapshot(): Readonly<{ status: string }>;
}

export type DesignAgentRuntimeInput = Readonly<{
  session: DesignAgentAuthSessionProbe;
  /** The live canvas overlay a checkpoint is projected onto. */
  localScene: DesignRunProjectionTargetSourceV2;
  /**
   * What the OPEN document can say about a start request. Supplied from editor
   * state; nothing here has a local default.
   */
  documentObserver: DesignRunDocumentObserverV2;
  /** Evidence already uploaded against the pending request. */
  evidence: DesignRunEvidenceSourceV2;
  /**
   * Independent confirmation that this host is PRESENTING the committed
   * document. It is separate from the collaboration head on purpose: a handoff
   * that accepted the head as its own witness would be checking one observation
   * twice. Absent it, a commit settles as `COMMITTED_SYNCING` and reconciles.
   */
  renderer: CanonicalRendererStoreV2;
  gateway?: DesignRunGatewayV2;
}>;

export class DesignAgentCompositionError extends Error {
  readonly code:
    | 'AUTH_SESSION_MISSING'
    | 'LOCAL_SCENE_TARGET_MISSING'
    | 'DOCUMENT_OBSERVER_MISSING'
    | 'EVIDENCE_SOURCE_MISSING'
    | 'RENDERER_OBSERVATION_MISSING';

  constructor(code: DesignAgentCompositionError['code']) {
    super(code);
    this.name = 'DesignAgentCompositionError';
    this.code = code;
  }
}

/**
 * A destination list that states it knows of none.
 *
 * Kept as a named export so a caller composing an observer can be explicit that
 * this document publishes no destination, rather than reaching for `[]` and
 * leaving a reader to guess whether it meant "none" or "not looked up".
 */
export const NO_DESIGN_AGENT_DESTINATIONS: readonly DesignRunDestinationOptionV2[] =
  Object.freeze([]);

function clientCapabilities() {
  return {
    checkpointSchemaVersions: [1],
    maxCheckpointBytes: 100_000_000,
    // The projection applies a checkpoint as one LocalScene owner batch.
    supportsAtomicProjection: true,
  };
}

function assertPresent(input: DesignAgentRuntimeInput): void {
  if (input.session === undefined || input.session === null) {
    throw new DesignAgentCompositionError('AUTH_SESSION_MISSING');
  }
  if (input.localScene === undefined || input.localScene === null) {
    throw new DesignAgentCompositionError('LOCAL_SCENE_TARGET_MISSING');
  }
  if (input.documentObserver === undefined || input.documentObserver === null) {
    throw new DesignAgentCompositionError('DOCUMENT_OBSERVER_MISSING');
  }
  if (input.evidence === undefined || input.evidence === null) {
    throw new DesignAgentCompositionError('EVIDENCE_SOURCE_MISSING');
  }
  if (input.renderer === undefined || input.renderer === null) {
    throw new DesignAgentCompositionError('RENDERER_OBSERVATION_MISSING');
  }
}

/**
 * Build the ONE authenticated design-run runtime for an application.
 *
 * Everything below is created once at application lifetime — the gateway, the
 * event-stream wiring, the per-document checkpoint projector and the canonical
 * handoff. The runtime is a read-and-request surface: it holds no
 * `WorkspaceDoc`, mints no transaction and can perform no canonical mutation.
 */
export function createDesignAgentRuntime(
  input: DesignAgentRuntimeInput,
): DesignRunProductRuntimeV2 {
  assertPresent(input);
  const gateway = input.gateway ?? createDesignRunGateway();

  const authority: DesignRunAuthorityV2 = Object.freeze({
    isAuthenticated: () =>
      input.session.getSnapshot().status === 'authenticated',
  });

  return createDesignRunProductRuntime({
    gateway,
    observeCheckpoints: (scope, projection, session) =>
      startCheckpointObservationClient({
        projection,
        presentation: createCheckpointPresentationPort(),
        documentId: scope.documentId,
        readRunId: () => {
          const view = session.getState().viewState;
          return view && view.outcome === null ? view.runId : null;
        },
        pending: (runId, signal) =>
          gateway.readCheckpointObservations?.(runId, signal) ??
          Promise.resolve([]),
        complete: (value, signal) =>
          gateway.completeCheckpointObservation?.(value, signal) ??
          Promise.resolve({
            status: 'UNAVAILABLE',
            reason: 'CLIENT_UNAVAILABLE',
          }),
      }),
    suspendAutomaticGeometry: (scope) =>
      suspendAutomaticGeometry(scope.documentId),
    authority,
    workspaceHead: createRegistryWorkspaceHeadSource(),
    checkpointProjection: {
      forDocument(scope) {
        const target = createDocumentCheckpointProjectionTarget(
          input.localScene,
          scope.documentId,
        );
        return createCheckpointProjection({
          gateway,
          artifactPreparer: createCheckpointArtifactPreparer({
            resourcePreparer: createGatewayCheckpointResourcePreparer(gateway),
            dependencyVerifier: createLeasedResourceDependencyVerifier(),
            renderer: {
              capabilityId: DESIGN_AGENT_RENDERER_CAPABILITY_ID,
              assertSupported: (snapshot) => {
                if (snapshot.schemaVersion !== 4) {
                  throw new Error('CHECKPOINT_SCHEMA_UNSUPPORTED');
                }
              },
            },
          }),
          getTarget: target.getTarget,
          subscribeTarget: target.subscribeTarget,
          requirePageIdentity: true,
          presentation: createCheckpointPresentationPort(),
        });
      },
    },
    canonicalHandoff: {
      forDocument(
        _scope,
        context: DesignRunCanonicalHandoffContextV2,
      ): CanonicalHandoffV2 {
        return createCanonicalHandoff({
          workspaceHead: context.workspaceHead,
          renderer: input.renderer,
          runFences: context.runFences,
          overlay: context.overlay,
          sendCanonicalDependencyChanged:
            context.sendCanonicalDependencyChanged,
          reconcile: context.reconcile,
          timeoutMs: CANONICAL_HANDOFF_TIMEOUT_MS,
        });
      },
    },
    documentObserver: input.documentObserver,
    evidence: input.evidence,
    clientCapabilities: clientCapabilities(),
    createRequestId: () => `request:${crypto.randomUUID()}`,
    createConnectionId: () => `connection:${crypto.randomUUID()}`,
    createCommandId: () => `command:${crypto.randomUUID()}`,
    createSteeredIntentIdentity: async (userText, state, signal) => {
      if (!gateway.prepareSteer)
        throw new Error('DESIGN_RUN_STEER_PREPARATION_UNAVAILABLE');
      return gateway.prepareSteer(
        { runId: state.runId, expectedFences: state.fences, userText },
        signal ?? AbortSignal.timeout(15_000),
      );
    },
    // Only the verified, displayed review can supply its server-issued grant.
    resolveApprovalGrantId: () => null,
  });
}

/**
 * The runtime as the EDITOR observes it: the current canvas overlay, the open
 * document's own start facts, no pre-attached evidence, and the renderer's
 * presented-frame receipt. This is what a composition root composes when it
 * has an authenticated session; it is the same on every host.
 */
export function createEditorDesignAgentRuntime(
  input: Readonly<{
    session: DesignAgentAuthSessionProbe;
    gateway?: DesignRunGatewayV2;
  }>,
): DesignRunProductRuntimeV2 {
  return createDesignAgentRuntime({
    session: input.session,
    localScene: createCurrentLocalSceneProjectionTarget(),
    documentObserver: createEditorDocumentObserver(),
    evidence: createNoEvidenceAttachmentSource(
      () => `request:${crypto.randomUUID()}`,
    ),
    renderer: createPresentedCanonicalRenderer(),
    gateway: input.gateway,
  });
}
