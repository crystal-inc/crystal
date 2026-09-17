// Deliberately no re-export of `./contract`: those types belong to
// `@repo/api-contracts`, and republishing them through this package's public
// subpath would give consumers a second name for a symbol another workspace
// owns. Import them from the owning package at the call site.
export {
  createDesignRunGateway,
  createRpcDesignRunTransport,
  type DesignRunGatewayV2,
  type DesignRunTransportV2,
} from './designRunGateway';
export {
  createDefaultEvidenceUploader,
  createEvidenceUploader,
  EvidenceUploadError,
} from './evidenceUpload';
export {
  buildRunRequest,
  DesignRunRequestError,
  type DesignRunRequestSnapshotV1,
} from './runRequest';
export {
  createDesignRunViewState,
  reduceDesignRunEvent,
  DesignRunProtocolError,
  type DesignRunViewStateV2,
} from './designRunReducer';
export {
  createDesignRunEventConsumer,
  createDesignRunEventStream,
  DesignRunEventStreamError,
  type DesignRunConnectionStatusV2,
  type DesignRunEventConsumerV2,
  type DesignRunEventStreamV2,
  type DesignRunStreamCursorsV2,
} from './eventStream';
export {
  createDesignRunDependencies,
  type DesignRunDependenciesV2,
  type DesignRunProjectionLifecycleV2,
} from './designRunDependencies';
export {
  createDesignRunSessionRegistry,
  DesignRunCommandBindingError,
  DesignRunCommandDispatchError,
  DesignRunSessionError,
  type DesignRunCommandIntentV2,
  type DesignRunSessionStateV2,
  type DesignRunSessionV2,
} from './designRunSession';
export { useDesignRun } from './useDesignRun';
export {
  createEditorDocumentObserver,
  createNoEvidenceAttachmentSource,
  createUnobservedCanonicalRenderer,
} from './editorDocumentObserver';
export {
  createGatewayCheckpointResourcePreparer,
  createLeasedResourceDependencyVerifier,
} from './checkpointResources';
export {
  createDesignRunProductRuntime,
  createRegistryWorkspaceHeadSource,
  DesignRunObservationError,
  DesignRunRuntimeCompositionError,
  DesignRunStartBlockedError,
  type DesignRunAuthorityV2,
  type DesignRunCanonicalHandoffContextV2,
  type DesignRunCanonicalHandoffSourceV2,
  type DesignRunCheckpointProjectionSourceV2,
  type DesignRunDestinationOptionV2,
  type DesignRunDocumentObservationV2,
  type DesignRunDocumentObserverV2,
  type DesignRunEvidenceObservationV2,
  type DesignRunEvidenceSourceV2,
  type DesignRunRuntimeInputV2,
  type DesignRunWorkspaceHeadSourceV2,
} from './designRunRuntime';
export {
  createCheckpointProjection,
  createCurrentLocalSceneProjectionTarget,
  createDocumentCheckpointProjectionTarget,
  CheckpointProjectionError,
  type CheckpointPublicationV2,
  type DesignRunCheckpointProjectionV2,
  type DesignRunProjectionTargetSourceV2,
  type DesignRunProjectionTargetV2,
} from './checkpointProjection';
export {
  createCheckpointArtifactPreparer,
  CheckpointArtifactError,
  checkpointManifestHash,
  type CheckpointArtifactExpectationsV2,
  type CheckpointDependencyVerifierV2,
  type CheckpointRendererCapabilityV2,
  type CheckpointResourcePreparerV2,
  type PreparedCheckpointResourcesV2,
} from './checkpointArtifact';
export {
  createCanonicalHandoff,
  CanonicalHandoffError,
  type CanonicalHandoffV2,
  type CanonicalRendererStoreV2,
  type CanonicalRunFenceStoreV2,
} from './canonicalHandoff';
export {
  designRunApprovalReviewGate,
  designRunReviewFactStates,
  unknownDesignRunReviewFacts,
  DESIGN_RUN_REVIEW_FACTS,
  DESIGN_RUN_UNKNOWN_REVIEW_FACT_TEXT,
  type DesignRunReviewFactStateV2,
  type DesignRunReviewFactV2,
} from './ui/reviewArtifactState';
export type {
  DesignRunStartInputV2,
  DesignRunStartOptionsV2,
} from './ui/types';
export {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  useDesignRunWorkspacePanel,
  type DesignRunProductRuntimeV2,
  type DesignRunWorkspaceBindingV2,
  type DesignRunWorkspaceUiSnapshotV2,
} from './DesignRunWorkspaceProvider';

export { createPresentedCanonicalRenderer } from './presentedCanonicalRenderer';
export {
  createDesignAgentRuntime,
  createEditorDesignAgentRuntime,
  DesignAgentCompositionError,
  DESIGN_AGENT_RENDERER_CAPABILITY_ID,
  NO_DESIGN_AGENT_DESTINATIONS,
  type DesignAgentAuthSessionProbe,
  type DesignAgentRuntimeInput,
} from './createDesignAgentRuntime';
export { createDesignRunCanvasGeneration } from './canvas-work/designRunCanvasGeneration';
export { DesignRunConversationReview } from './ui/DesignRunConversationReview';
export { DesignRunPanel, type DesignRunPanelProps } from './ui/DesignRunPanel';
export type { DesignRunWorkspacePanelV2 } from './DesignRunWorkspaceProvider';
