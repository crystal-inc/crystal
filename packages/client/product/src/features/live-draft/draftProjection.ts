import type { Bounds } from '@repo/engine/geometry';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type { CandidateRevisionV1 } from './contract';
import type { DraftSlotPlacementV1 } from './draftSlots';

/** Exact persisted destination paired with the pixels installed by one successful projection. */
export interface DraftCommitTargetV1 {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
}

/**
 * Opaque authority proving that a projected revision still belongs to its original canvas target.
 *
 * The adapter owns what makes the lease valid. Consumers can only observe validity; they cannot
 * inspect or reconstruct the overlay generation behind it.
 */
export interface DraftProjectionLeaseV1 {
  isValid(): boolean;
  subscribeInvalidated(listener: () => void): () => void;
}

export interface DraftProjectionResultV1 {
  readonly bounds: Bounds;
  readonly rootIds: readonly string[];
  readonly target: DraftCommitTargetV1;
  readonly lease: DraftProjectionLeaseV1;
}

/** The engine-facing projection port. Its implementation remains a client detail. */
export interface DraftProjectionV1 {
  show(input: {
    readonly revision: CandidateRevisionV1;
    readonly placement: DraftSlotPlacementV1;
  }): Promise<Readonly<DraftProjectionResultV1>>;
  clear(): void;
}
