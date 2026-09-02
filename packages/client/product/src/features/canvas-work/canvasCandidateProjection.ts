import type { Bounds } from '@repo/engine/geometry';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type { PreparedCanvasCandidate } from './applyCanvasCandidate';
import type { PreparedCandidateResourcesV1 } from './candidateResourcePreparer';
import type { CanvasCandidateRevision } from './canvasGenerationContract';
import type { CanvasGenerationPlacement } from './canvasGenerationPlacement';

export interface CanvasCandidateCommitTarget {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
}

export interface CanvasCandidateProjectionLease {
  isValid(): boolean;
  subscribeInvalidated(listener: () => void): () => void;
}

export interface CanvasCandidateProjectionResult {
  readonly bounds: Bounds;
  readonly rootIds: readonly string[];
  readonly target: CanvasCandidateCommitTarget;
  readonly lease: CanvasCandidateProjectionLease;
  readonly preparedResources: PreparedCandidateResourcesV1;
  readonly preparedCandidate: PreparedCanvasCandidate;
  readonly documentRevision: string;
}

export interface CanvasCandidateProjection {
  show(input: {
    readonly revision: CanvasCandidateRevision;
    readonly placement: CanvasGenerationPlacement;
    readonly signal: AbortSignal;
  }): Promise<Readonly<CanvasCandidateProjectionResult>>;
  clear(): void;
}
